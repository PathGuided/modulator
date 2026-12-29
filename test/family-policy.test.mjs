import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { modelFamily } from '../src/config/model-family.mjs';
import {
  DEFAULT_FAMILY_POLICIES,
  DEFAULT_WORKLOAD_THINKING_POLICIES,
  META_UV_EXPLICIT_POLICY_TELL,
  resolveFamilyPolicy,
  resolveWorkloadThinking,
  stripStrictFromProviderPayload,
} from '../src/config/family-policy.mjs';
import { computePackDigest, createStubAdapter } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { extraCheckModel } from '../src/adapters/pi/spawn-review.mjs';
import { runCli } from '../src/cli/modulator.mjs';

const SAMPLE_REGISTRY = Object.freeze([
  {
    id: 'hy-review-walkthrough',
    families: ['Hy', 'DeepSeek'],
    setting: 'review_diff_walkthrough',
    value: true,
    summary: 'Require a concise pre-verdict diff walkthrough before JSON verdict.',
    evidence: 'PR #438',
  },
  {
    id: 'meta-daubert-gate',
    families: ['Meta'],
    setting: 'witness_daubert_gate',
    value: true,
    summary: 'Filter witness probes through a C0-blinded spec admissibility gate.',
    evidence: 'PR #426',
  },
]);

test('modelFamily classifies all four pinned OpenRouter routes and standard provider prefixes', () => {
  assert.equal(modelFamily('openrouter-meta/meta/muse-ember-1.1'), 'Meta');
  assert.equal(modelFamily('openrouter-tencent/tencent/hy4.1-flash'), 'Hy');
  assert.equal(modelFamily('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214'), 'DeepSeek');
  assert.equal(modelFamily('openrouter-mistral-contributor/mistralai/mistral-5-nano'), 'Mistral');
  assert.equal(modelFamily('subq/subq-savant-1.5'), 'SubQ');
  assert.equal(modelFamily('anthropic/claude-opus-5-6'), 'Claude');
  assert.equal(modelFamily(''), null);
  assert.equal(modelFamily(null), null);
});

test('resolveFamilyPolicy activates matching family policies automatically', () => {
  const hy = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', { registry: SAMPLE_REGISTRY });
  assert.equal(hy.family, 'Hy');
  assert.deepEqual(hy.settings, { review_diff_walkthrough: true });
  assert.equal(hy.active.length, 1);
  assert.equal(hy.active[0].source, 'family:Hy');

  // Non-matching family receives nothing from Hy/DeepSeek/Meta policies.
  const mistral = resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', { registry: SAMPLE_REGISTRY });
  assert.equal(mistral.family, 'Mistral');
  assert.deepEqual(mistral.settings, {});
  assert.deepEqual(mistral.active, []);
});

test('modulator explain --model reports resolved family policy in JSON and text output', async () => {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash', '--json'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(code, 0, stderr);
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.family_policy.family, 'Hy');
  assert.ok(Array.isArray(parsed.family_policy.workload_thinking));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'build' && p.rule === 'min=high'));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'target=low'));

  stdout = '';
  stderr = '';
  const textCode = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(textCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Hy\): build:min=high \(family:Hy\), review:target=low \(family:Hy\), witness:target=low \(family:Hy\), second_look:target=low \(family:Hy\)/);

  stdout = '';
  stderr = '';
  const metaCode = await runCli(['explain', '--model', 'openrouter-meta/meta/muse-ember-1.1'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(metaCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Meta\): meta-uv-explicit-policy \(family:Meta\), meta-strip-strict-tool-mode \(family:Meta\)/);

  stdout = '';
  stderr = '';
  const mistralCode = await runCli(['explain', '--model', 'openrouter-mistral-contributor/mistralai/mistral-5-nano'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(mistralCode, 0, stderr);
  assert.match(
    stdout,
    /Model family policy \(Mistral\): stuck-repair-tabu-ledger \(family:Mistral\), hoare-shared-mutable-export-guard \(family:Mistral\), gray-async-toctou-guard \(family:Mistral\), build:max=low \(family:Mistral\)/,
  );

  stdout = '';
  stderr = '';
  const qwenCode = await runCli(['explain', '--model', 'qwen/qwen3-coder'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(qwenCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Qwen\): none/);
});

async function ledgerSession(t, model = 'mistralai/mistral-5-nano', disabledRules = []) {
  const cwd = mkdtempSync(join(tmpdir(), 'tabu-policy-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'app.mjs'), 'export const x = 1;\n');
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '.'], { cwd });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd });

  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({ mode: 'active', cwd, scratchDir: join(cwd, '.scratch') });
  const engine = createEngine({ packs: [], registry, capabilities: adapter.getCapabilities() });
  const steers = [];
  const controller = createPiHookController({
    engine,
    adapter,
    cwd,
    role: 'build',
    disabledRules,
    onUserSteer: (content) => steers.push(content),
  });
  let seq = 0;
  async function start(session_id) {
    await controller.onSessionStart({ model, session_id });
    await controller.onBeforeAgentStart({});
  }
  async function tool(toolName, input, text, isError) {
    const event = { toolCallId: `c${++seq}`, toolName, input };
    await controller.onToolCall(event);
    await controller.onToolResult({
      ...event, isError, details: { exitCode: isError ? 1 : 0 }, content: [{ type: 'text', text }],
    });
  }
  await start('first');
  return {
    steers, start,
    begin: () => controller.onTurnStart(),
    end: () => controller.onTurnEnd(),
    edit: (path = 'app.mjs') => tool('edit', { path, oldText: '1', newText: '2' }, 'ok', false),
    check: (text, isError = true, command = 'node --test') => tool('bash', { command }, text, isError),
  };
}

// node --test --test-name-pattern='tabu ledger' test/family-policy.test.mjs
test('tabu ledger stays silent during a first-turn regression and isolates new sessions', async (t) => {
  const session = await ledgerSession(t);
  await session.begin();
  await session.check('✔ login (2ms)', false);
  await session.edit('previous.mjs');
  await session.check('✖ login (1ms)');
  session.end();
  assert.deepEqual(session.steers, []);

  await session.start('second');
  await session.begin();
  await session.check('PASS src/a.test.js\n  ✓ logout (2 ms)', false, 'npm test');
  session.end();
  await session.begin();
  await session.edit();
  await session.check('FAIL src/a.test.js\n  ✕ login (1 s)', true, 'npm test');
  session.end();
  assert.deepEqual(session.steers, [], 'neither a file nor a test from another session regressed');
  await session.begin();
  await session.edit();
  await session.check('FAIL src/a.test.js\n  ✕ logout (1 s)', true, 'npm test');
  session.end();
  assert.equal(session.steers.length, 1);
  assert.match(session.steers[0], /REGRESSED: logout/);
  assert.doesNotMatch(session.steers[0], /previous\.mjs/);
});

test('tabu ledger counts only edited attempts toward three distinct failures', async (t) => {
  const session = await ledgerSession(t);
  await session.begin();
  await session.check('✖ baseline');
  session.end();
  for (const name of ['one', 'two', 'three']) {
    await session.begin();
    await session.edit();
    await session.check('✖ ' + name);
    session.end();
    assert.equal(session.steers.length, name === 'three' ? 1 : 0, name);
  }
});

for (const [command, error] of [['go run .', 'panic: boom'], ['cargo check', 'error[E0308]: mismatched types']]) {
  test(`tabu ledger recognizes repeated inline failures from ${command}`, async (t) => {
    const session = await ledgerSession(t);
    for (let i = 0; i < 2; i++) {
      await session.begin();
      await session.edit();
      await session.check(error, true, command);
      session.end();
    }
    assert.equal(session.steers.length, 1);
    assert.ok(session.steers[0].includes(error));
  });
}

// node --test --test-name-pattern='what an uncaught Node error says' test/family-policy.test.mjs
test('tabu ledger compares what an uncaught Node error says, not the line above it', async (t) => {
  const uncaught = (error) =>
    `node:internal/modules/run_main:107\n    triggerUncaughtException(\n    ^\n\n${error}\n    at file:///repo/check.mjs:1:1`;
  const run = async (...outputs) => {
    const session = await ledgerSession(t);
    for (const output of outputs) {
      await session.begin();
      await session.edit();
      await session.check(output, true, 'node check.mjs');
      session.end();
    }
    return session.steers;
  };
  const equal = uncaught('AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n2 !== 1\n');
  const type = uncaught('TypeError: a.b is not a function');
  assert.deepEqual(await run(equal, type), []);
  const [repeated] = await run(equal, equal);
  assert.match(repeated, /strictly equal: 2 !== 1/);
  const [counted] = await run(type, `ℹ tests 3\nℹ fail 0\n${type}`);
  assert.doesNotMatch(counted, /fail 0/);
});

test('stuck-repair-tabu-ledger activates automatically for Mistral and DeepSeek on oscillation/stuck cycles and respects opt-outs', async (t) => {
  assert.ok(DEFAULT_FAMILY_POLICIES.some((p) => p.id === 'stuck-repair-tabu-ledger'));
  assert.equal(resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano').settings.stuck_repair_tabu_ledger, true);
  assert.equal(resolveFamilyPolicy('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214').settings.stuck_repair_tabu_ledger, true);
  assert.equal(resolveFamilyPolicy('openrouter-meta/meta/muse-ember-1.1').settings.stuck_repair_tabu_ledger, undefined);

  const runOscillation = async (model, disabledRules) => {
    const session = await ledgerSession(t, model, disabledRules);
    await session.begin();
    await session.check('✔ case B (1ms)\n✖ case A (2ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n');
    session.end();
    assert.equal(session.steers.length, 0, 'must never fire on first failed run');

    await session.begin();
    await session.edit();
    await session.check('✔ case A (1ms)\n✖ case B (2ms)\nℹ tests 2\nℹ pass 1\nℹ fail 1\n');
    session.end();
    return session.steers;
  };

  const mistralSteers = await runOscillation('openrouter-mistral-contributor/mistralai/mistral-5-nano');
  assert.equal(mistralSteers.length, 1);
  assert.match(mistralSteers[0], /Stuck-repair tabu ledger/);
  assert.match(mistralSteers[0], /REGRESSED: case B/);

  const emberSteers = await runOscillation('openrouter-meta/meta/muse-ember-1.1');
  assert.equal(emberSteers.length, 0);

  const disabledSteers = await runOscillation('openrouter-mistral-contributor/mistralai/mistral-5-nano', ['stuck-repair-tabu-ledger']);
  assert.equal(disabledSteers.length, 0);
});

test('meta-uv-explicit-policy replaces bundled uv python-env wording only for Meta while preserving overrides', () => {
  assert.ok(DEFAULT_FAMILY_POLICIES.some((p) => p.id === 'meta-uv-explicit-policy'));

  const uvPack = JSON.parse(readFileSync(join(process.cwd(), 'packs/stack/uv/pack.json'), 'utf8'));
  const shippedTell = uvPack.rules.find((r) => r.id === 'python-env').do.tell;
  const registry = createDefaultRegistry();
  const capabilities = createStubAdapter().getCapabilities();

  const runUvRead = (model, engineOptions = {}) => {
    const engine = createEngine({
      packs: [uvPack, ...(engineOptions.extraPacks ?? [])],
      approvedTeamDigests: engineOptions.approvedTeamDigests ?? [],
      disabledRules: engineOptions.disabledRules ?? [],
      registry,
      capabilities,
    });
    engine.evaluate({
      schema_version: 'pathguided-modulator-event/v2',
      session_id: 'uv-policy-session',
      phase: 'build-1',
      seq: 0,
      turn: 0,
      type: 'start',
      role: 'build',
      model,
      call_id: null,
    });
    return engine.evaluate({
      schema_version: 'pathguided-modulator-event/v2',
      session_id: 'uv-policy-session',
      phase: 'build-1',
      seq: 1,
      turn: 1,
      type: 'tool_result',
      role: 'build',
      model,
      call_id: 'call-read-1',
      tool: 'read',
      path: 'pyproject.toml',
      is_error: false,
      observations: { facts: { stack_signals: ['python-env'] } },
    });
  };

  // Meta / Ember gets the validated explicit-exception uv wording.
  const emberRes = runUvRead('openrouter-meta/meta/muse-ember-1.1');
  assert.equal(emberRes.actions.length, 1);
  assert.equal(emberRes.actions[0].rule_id, 'python-env');
  assert.equal(emberRes.actions[0].message, META_UV_EXPLICIT_POLICY_TELL);

  // Hy and DeepSeek keep the concise shipped wording.
  const hyRes = runUvRead('openrouter-tencent/tencent/hy4.1-flash');
  assert.equal(hyRes.actions.length, 1);
  assert.equal(hyRes.actions[0].message, shippedTell);

  const dsRes = runUvRead('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214');
  assert.equal(dsRes.actions.length, 1);
  assert.equal(dsRes.actions[0].message, shippedTell);

  // Disabling python-env disables it on Ember too (single canonical rule ID preserved).
  assert.equal(
    runUvRead('openrouter-meta/meta/muse-ember-1.1', { disabledRules: ['python-env'] }).actions.length,
    0,
  );

  // A repository team override of python-env always wins over the bundled Meta wording.
  const teamPack = {
    schema_version: 'pathguided-modulator-rule-pack/v2',
    pack_id: 'repo-team-uv',
    layer: 'team',
    version: '1.0.0',
    owner: 'team',
    description: 'Custom repo uv rule.',
    rules: [
      {
        id: 'python-env',
        pack: 'team',
        description: 'Custom uv guidance.',
        when: {
          event: 'tool_result',
          role: 'build',
          tool: ['read'],
          detector: 'stack_signal',
          params: { signal: 'python-env' },
        },
        do: { tell: 'Use repo-specific uv check command.' },
        limit: { per_session: 1 },
      },
    ],
  };
  teamPack.digest = computePackDigest(teamPack);
  const teamRes = runUvRead('openrouter-meta/meta/muse-ember-1.1', {
    extraPacks: [teamPack],
    approvedTeamDigests: [teamPack.digest],
  });
  assert.equal(teamRes.actions.length, 1);
  assert.equal(teamRes.actions[0].message, 'Use repo-specific uv check command.');
});

test('only Ember 1.1 gets the non-default option probe for shell reviews', () => {
  assert.equal(resolveFamilyPolicy('openrouter-meta/meta/muse-ember-1.1').settings.review_option_probe, true);
  for (const model of ['meta/muse-ember-1.10', 'deepseek/deepseek-flash', 'tencent/hy4.1-flash']) {
    assert.equal(resolveFamilyPolicy(model).settings.review_option_probe, undefined, model);
  }
});

test('review targets follow the reviewer and leave other roles and neighboring models alone', () => {
  for (const [model, target, clampedRoles, untouchedRoles] of [
    ['deepseek/deepseek-flash', 'low', ['review', 'second_look', 'witness'], ['build', 'repair']],
    ['openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'low', ['review', 'second_look', 'witness'], ['build', 'repair']],
    ['openrouter-meta/meta/muse-ember-1.1', 'high', ['review'], ['build', 'second_look', 'witness', 'repair']],
    ['openrouter-tencent/tencent/hy4.1-flash', 'low', ['review', 'second_look', 'witness'], ['build', 'repair']],
  ]) {
    for (const role of clampedRoles) {
      const rules = resolveFamilyPolicy(model).workload_thinking.filter(p => p.workload === role);
      assert.deepEqual(rules.map(p => p.rule), ['target=' + target], `${model}:${role}`);
      for (const current of [null, 'off', 'low', 'high', 'max']) {
        const result = resolveWorkloadThinking(model, role, current);
        assert.equal(result.thinking, target, `${model}:${role}`);
        assert.equal(result.changed, current !== target, `${model}:${role}`);
        assert.equal(resolveWorkloadThinking(model, role, current, { explicitThinking: 'max' }).thinking, 'max');
      }
    }
    for (const role of untouchedRoles) {
      assert.equal(resolveWorkloadThinking(model, role, 'max').thinking, 'max', `${model}:${role}`);
    }
  }
  for (const model of ['deepseek/deepseek-v4-pro', 'meta/muse-ember-1.10', 'tencent/hy4-flash', 'tencent/hy4.1-flash-pro']) {
    assert.equal(resolveWorkloadThinking(model, 'review', 'max').thinking, 'max', model);
  }
});

test('resolveWorkloadThinking enforces default DeepSeek and Hy review floors while respecting explicit levels', () => {
  assert.ok(DEFAULT_WORKLOAD_THINKING_POLICIES.length >= 2);

  // DeepSeek review/second_look lift from off -> low (PR #445: 12/12 at low vs 1/12 at none).
  const dsReviewOff = resolveWorkloadThinking('deepseek/deepseek-v4-pro', 'review', 'off');
  assert.equal(dsReviewOff.thinking, 'low');
  assert.equal(dsReviewOff.changed, true);
  assert.equal(dsReviewOff.source, 'family:DeepSeek');
  assert.equal(dsReviewOff.policyId, 'deepseek-review-min-low');

  // Already >= low stays untouched.
  const dsReviewHigh = resolveWorkloadThinking('deepseek/deepseek-v4-pro', 'review', 'high');
  assert.equal(dsReviewHigh.thinking, 'high');
  assert.equal(dsReviewHigh.changed, false);

  // Build workload on DeepSeek lifts from off -> low (M39 6-repo build curve), while high stays untouched and explicit :off wins.
  const dsBuildOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off');
  assert.equal(dsBuildOff.thinking, 'low');
  assert.equal(dsBuildOff.changed, true);
  assert.equal(dsBuildOff.source, 'family:DeepSeek');
  assert.equal(dsBuildOff.policyId, 'deepseek-build-min-low');
  const dsBuildHigh = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'high');
  assert.equal(dsBuildHigh.thinking, 'high');
  assert.equal(dsBuildHigh.changed, false);
  const dsBuildExplicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off', {
    explicitThinking: 'off',
  });
  assert.equal(dsBuildExplicitOff.thinking, 'off');
  assert.equal(dsBuildExplicitOff.source, 'explicit');

  // Hy build lifts from low/medium/off -> high (M36 6-repo build curve), while explicit :off wins.
  const hyBuildLow = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low');
  assert.equal(hyBuildLow.thinking, 'high');
  assert.equal(hyBuildLow.changed, true);
  assert.equal(hyBuildLow.policyId, 'hy-build-min-high');
  const hyBuildExplicitOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low', {
    explicitThinking: 'off',
  });
  assert.equal(hyBuildExplicitOff.thinking, 'off');
  assert.equal(hyBuildExplicitOff.source, 'explicit');

  // Mistral build caps high/medium -> low (M40 6-repo build curve), keeps minimal/low untouched, and explicit :high wins.
  const mistralBuildHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high');
  assert.equal(mistralBuildHigh.thinking, 'low');
  assert.equal(mistralBuildHigh.changed, true);
  assert.equal(mistralBuildHigh.source, 'family:Mistral');
  assert.equal(mistralBuildHigh.policyId, 'mistral-build-max-low');
  const mistralBuildMinimal = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'minimal');
  assert.equal(mistralBuildMinimal.thinking, 'minimal');
  assert.equal(mistralBuildMinimal.changed, false);
  const mistralBuildExplicitHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high', {
    explicitThinking: 'high',
  });
  assert.equal(mistralBuildExplicitHigh.thinking, 'high');
  assert.equal(mistralBuildExplicitHigh.source, 'explicit');

  // Neighboring Hy models lift review/second_look from off -> low (PR #445: 11/12 at low vs 5/12 at none), while HY4.1 Flash clamps second_look/witness directly to low.
  const hyNeighborSecondLookOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4-flash', 'second_look', 'off');
  assert.equal(hyNeighborSecondLookOff.thinking, 'low');
  assert.equal(hyNeighborSecondLookOff.changed, true);
  assert.equal(hyNeighborSecondLookOff.policyId, 'hy-review-min-low');
  const hy41WitnessHigh = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'witness', 'high');
  assert.equal(hy41WitnessHigh.thinking, 'low');
  assert.equal(hy41WitnessHigh.changed, true);
  assert.equal(hy41WitnessHigh.policyId, 'hy4.1-flash-review');

  // Explicit :off suffix always wins over family floor.
  const explicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    explicitThinking: 'off',
  });
  assert.equal(explicitOff.thinking, 'off');
  assert.equal(explicitOff.source, 'explicit');

  // Missing currentThinking is not synthesized by min/max bounds (only by explicit target).
  const nullCurrent = resolveWorkloadThinking('deepseek/deepseek-v4-pro', 'review', null);
  assert.equal(nullCurrent.thinking, null);
  assert.equal(nullCurrent.changed, false);

  // Custom ceiling (max) and exact target policies behave as specified.
  const custom = [
    { id: 'hy-build-cap', families: ['Hy'], workloads: ['build'], max: 'low', summary: 'Cap Hy build', evidence: 'test' },
    { id: 'hy-repair-off', families: ['Hy'], workloads: ['repair'], target: 'off', summary: 'Hy repair off', evidence: 'test' },
  ];
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'high', { registry: custom }).thinking,
    'low',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'off', { registry: custom }).thinking,
    'off',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'repair', null, { registry: custom }).thinking,
    'off',
  );
});

test('extraCheckModel applies workload reasoning policies without exceeding high cap', () => {
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'off', { workload: 'second_look' }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'low' },
  );
  assert.deepEqual(
    extraCheckModel('deepseek/deepseek-flash', 'high', { workload: 'witness' }),
    { model: 'deepseek/deepseek-flash', thinking: 'low' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214:off', 'high', { workload: 'second_look' }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'off' },
  );
  assert.deepEqual(
    extraCheckModel('deepseek/deepseek-v4-pro', 'max', { workload: 'second_look' }),
    { model: 'deepseek/deepseek-v4-pro', thinking: 'high' },
  );
});

test('resolveWorkloadThinking handles all supported workloads and unknown workloads safely', () => {
  const unknown = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'other', 'off');
  assert.equal(unknown.thinking, 'off');
  assert.equal(unknown.changed, false);
  assert.equal(unknown.source, 'inherited');

  const explained = resolveFamilyPolicy('deepseek/deepseek-v4-pro');
  assert.ok(explained.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'min=low'));
});

test('meta-strip-strict-tool-mode targets Muse Ember only and strips strict fields without mutating the input', () => {
  assert.equal(resolveFamilyPolicy('openrouter-meta/meta/muse-ember-1.1').settings.strip_strict_tool_mode, true);
  assert.equal(resolveFamilyPolicy('meta/muse-ember-1.1').settings.strip_strict_tool_mode, true);
  assert.equal(resolveFamilyPolicy('meta-llama/llama-3.3-70b-instruct').settings.strip_strict_tool_mode, undefined);
  assert.equal(resolveFamilyPolicy('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214').settings.strip_strict_tool_mode, undefined);

  const chatPayload = {
    model: 'meta/muse-ember-1.1',
    tools: [
      { type: 'function', function: { name: 'write', parameters: { type: 'object' }, strict: true } },
      { type: 'function', function: { name: 'read', parameters: { type: 'object' } } },
    ],
  };
  const strippedChat = stripStrictFromProviderPayload(chatPayload);
  assert.notEqual(strippedChat, chatPayload);
  assert.equal(Object.hasOwn(strippedChat.tools[0].function, 'strict'), false);
  assert.equal(strippedChat.tools[0].function.name, 'write');
  assert.equal(chatPayload.tools[0].function.strict, true, 'input payload is not mutated');

  const responsesPayload = {
    model: 'meta/muse-ember-1.1',
    tools: [{ type: 'function', name: 'edit', strict: true }],
    input: [{ type: 'additional_tools', additional_tools: [{ type: 'function', name: 'bash', strict: false }] }],
  };
  const strippedResponses = stripStrictFromProviderPayload(responsesPayload);
  assert.equal(Object.hasOwn(strippedResponses.tools[0], 'strict'), false);
  assert.equal(Object.hasOwn(strippedResponses.input[0].additional_tools[0], 'strict'), false);

  const cleanPayload = {
    model: 'meta/muse-ember-1.1',
    tools: [{ type: 'function', function: { name: 'read', parameters: { type: 'object' } } }],
  };
  assert.equal(stripStrictFromProviderPayload(cleanPayload), cleanPayload);
});
