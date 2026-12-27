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
  isFamilyPolicyEnabled,
  resolveFamilyPolicy,
  resolveWorkloadThinking,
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
    envOverride: ['PI_MODULATOR_REVIEW_WALKTHROUGH', 'MODULATOR_REVIEW_WALKTHROUGH'],
    summary: 'Require a concise pre-verdict diff walkthrough before JSON verdict.',
    evidence: 'PR #438',
  },
  {
    id: 'meta-daubert-gate',
    families: ['Meta'],
    setting: 'witness_daubert_gate',
    value: true,
    envOverride: ['PI_MODULATOR_WITNESS_DAUBERT'],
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

test('resolveFamilyPolicy activates matching family policies automatically and respects opt-outs and env overrides', () => {
  const hy = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', { env: {}, registry: SAMPLE_REGISTRY });
  assert.equal(hy.family, 'Hy');
  assert.equal(hy.enabled, true);
  assert.deepEqual(hy.settings, { review_diff_walkthrough: true });
  assert.equal(hy.active.length, 1);
  assert.equal(hy.active[0].source, 'family:Hy');

  // Non-matching family receives nothing from Hy/DeepSeek/Meta policies.
  const mistral = resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', { env: {}, registry: SAMPLE_REGISTRY });
  assert.equal(mistral.family, 'Mistral');
  assert.deepEqual(mistral.settings, {});
  assert.deepEqual(mistral.active, []);

  // Global opt-out turns off automatic family policies.
  assert.equal(isFamilyPolicyEnabled({ MODULATOR_FAMILY_POLICY: 'off' }), false);
  const off = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', {
    env: { MODULATOR_FAMILY_POLICY: 'off' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(off.enabled, false);
  assert.deepEqual(off.settings, {});

  // Explicit per-feature env overrides take precedence over both family defaults and global opt-out.
  const forcedOff = resolveFamilyPolicy('openrouter-tencent/tencent/hy4.1-flash', {
    env: { PI_MODULATOR_REVIEW_WALKTHROUGH: '0' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(forcedOff.settings.review_diff_walkthrough, false);
  assert.equal(forcedOff.active.length, 0);

  const forcedOn = resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', {
    env: { MODULATOR_FAMILY_POLICY: 'off', PI_MODULATOR_REVIEW_WALKTHROUGH: '1' },
    registry: SAMPLE_REGISTRY,
  });
  assert.equal(forcedOn.settings.review_diff_walkthrough, true);
  assert.equal(forcedOn.active[0].source, 'env:PI_MODULATOR_REVIEW_WALKTHROUGH');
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
  assert.equal(parsed.family_policy.enabled, true);
  assert.ok(Array.isArray(parsed.family_policy.workload_thinking));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'build' && p.rule === 'min=high'));
  assert.ok(parsed.family_policy.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'min=low'));

  stdout = '';
  stderr = '';
  const textCode = await runCli(['explain', '--model', 'openrouter-tencent/tencent/hy4.1-flash'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(textCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Hy\): build:min=high \(family:Hy\), review:min=low \(family:Hy\), second_look:min=low \(family:Hy\)/);

  stdout = '';
  stderr = '';
  const metaCode = await runCli(['explain', '--model', 'openrouter-meta/meta/muse-ember-1.1'], {
    stdout: (s) => { stdout += s; },
    stderr: (s) => { stderr += s; },
  });
  assert.equal(metaCode, 0, stderr);
  assert.match(stdout, /Model family policy \(Meta\): meta-uv-explicit-policy \(family:Meta\)/);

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

async function ledgerSession(t, model = 'mistralai/mistral-5-nano') {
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

test('stuck-repair-tabu-ledger activates automatically for Mistral and DeepSeek on oscillation/stuck cycles and respects opt-outs', async (t) => {
  assert.ok(DEFAULT_FAMILY_POLICIES.some((p) => p.id === 'stuck-repair-tabu-ledger'));
  assert.equal(resolveFamilyPolicy('openrouter-mistral-contributor/mistralai/mistral-5-nano', { env: {} }).settings.stuck_repair_tabu_ledger, true);
  assert.equal(resolveFamilyPolicy('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', { env: {} }).settings.stuck_repair_tabu_ledger, true);
  assert.equal(resolveFamilyPolicy('openrouter-meta/meta/muse-ember-1.1', { env: {} }).settings.stuck_repair_tabu_ledger, undefined);

  const runOscillation = async (model) => {
    const session = await ledgerSession(t, model);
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

  const prevOff = process.env.MODULATOR_TABU_LEDGER;
  try {
    process.env.MODULATOR_TABU_LEDGER = '0';
    const disabledSteers = await runOscillation('openrouter-mistral-contributor/mistralai/mistral-5-nano');
    assert.equal(disabledSteers.length, 0);
  } finally {
    if (prevOff === undefined) delete process.env.MODULATOR_TABU_LEDGER;
    else process.env.MODULATOR_TABU_LEDGER = prevOff;
  }
});

test('meta-uv-explicit-policy replaces bundled uv python-env wording only for Meta while preserving overrides and opt-outs', () => {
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
      familyPolicyEnv: engineOptions.env ?? {},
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

  // Explicit opt-outs revert Ember to shipped wording; explicit env opt-in applies to other families.
  assert.equal(
    runUvRead('openrouter-meta/meta/muse-ember-1.1', { env: { MODULATOR_FAMILY_POLICY: 'off' } }).actions[0].message,
    shippedTell,
  );
  assert.equal(
    runUvRead('openrouter-meta/meta/muse-ember-1.1', { env: { MODULATOR_UV_EXPLICIT_POLICY: '0' } }).actions[0].message,
    shippedTell,
  );
  assert.equal(
    runUvRead('openrouter-tencent/tencent/hy4.1-flash', { env: { MODULATOR_UV_EXPLICIT_POLICY: '1' } }).actions[0].message,
    META_UV_EXPLICIT_POLICY_TELL,
  );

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

test('resolveWorkloadThinking enforces default DeepSeek and Hy review floors while respecting explicit and env overrides', () => {
  assert.ok(DEFAULT_WORKLOAD_THINKING_POLICIES.length >= 2);

  // DeepSeek review/second_look lift from off -> low (PR #445: 12/12 at low vs 1/12 at none).
  const dsReviewOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', { env: {} });
  assert.equal(dsReviewOff.thinking, 'low');
  assert.equal(dsReviewOff.changed, true);
  assert.equal(dsReviewOff.source, 'family:DeepSeek');
  assert.equal(dsReviewOff.policyId, 'deepseek-review-min-low');

  // Already >= low stays untouched.
  const dsReviewHigh = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'high', { env: {} });
  assert.equal(dsReviewHigh.thinking, 'high');
  assert.equal(dsReviewHigh.changed, false);

  // Build workload on DeepSeek lifts from off -> low (M39 6-repo build curve), while high stays untouched and explicit :off wins.
  const dsBuildOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off', { env: {} });
  assert.equal(dsBuildOff.thinking, 'low');
  assert.equal(dsBuildOff.changed, true);
  assert.equal(dsBuildOff.source, 'family:DeepSeek');
  assert.equal(dsBuildOff.policyId, 'deepseek-build-min-low');
  const dsBuildHigh = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'high', { env: {} });
  assert.equal(dsBuildHigh.thinking, 'high');
  assert.equal(dsBuildHigh.changed, false);
  const dsBuildExplicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'build', 'off', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(dsBuildExplicitOff.thinking, 'off');
  assert.equal(dsBuildExplicitOff.source, 'explicit');

  // Hy build lifts from low/medium/off -> high (M36 6-repo build curve), while explicit :off wins.
  const hyBuildLow = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low', { env: {} });
  assert.equal(hyBuildLow.thinking, 'high');
  assert.equal(hyBuildLow.changed, true);
  assert.equal(hyBuildLow.policyId, 'hy-build-min-high');
  const hyBuildExplicitOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'low', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(hyBuildExplicitOff.thinking, 'off');
  assert.equal(hyBuildExplicitOff.source, 'explicit');

  // Mistral build caps high/medium -> low (M40 6-repo build curve), keeps minimal/low untouched, and explicit :high wins.
  const mistralBuildHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high', { env: {} });
  assert.equal(mistralBuildHigh.thinking, 'low');
  assert.equal(mistralBuildHigh.changed, true);
  assert.equal(mistralBuildHigh.source, 'family:Mistral');
  assert.equal(mistralBuildHigh.policyId, 'mistral-build-max-low');
  const mistralBuildMinimal = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'minimal', { env: {} });
  assert.equal(mistralBuildMinimal.thinking, 'minimal');
  assert.equal(mistralBuildMinimal.changed, false);
  const mistralBuildExplicitHigh = resolveWorkloadThinking('openrouter-mistral-contributor/mistralai/mistral-5-nano', 'build', 'high', {
    env: {},
    explicitThinking: 'high',
  });
  assert.equal(mistralBuildExplicitHigh.thinking, 'high');
  assert.equal(mistralBuildExplicitHigh.source, 'explicit');

  // Hy review/second_look lift from off -> low (PR #445: 11/12 at low vs 5/12 at none).
  const hySecondLookOff = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'second_look', 'off', { env: {} });
  assert.equal(hySecondLookOff.thinking, 'low');
  assert.equal(hySecondLookOff.changed, true);
  assert.equal(hySecondLookOff.policyId, 'hy-review-min-low');

  // Explicit :off suffix always wins over family floor.
  const explicitOff = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: {},
    explicitThinking: 'off',
  });
  assert.equal(explicitOff.thinking, 'off');
  assert.equal(explicitOff.source, 'explicit');

  // Workload env override always wins over family defaults and global opt-out.
  const envRepair = resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'repair', 'high', {
    env: { MODULATOR_FAMILY_POLICY: 'off', MODULATOR_REPAIR_THINKING: 'off' },
  });
  assert.equal(envRepair.thinking, 'off');
  assert.equal(envRepair.changed, true);
  assert.equal(envRepair.source, 'env:MODULATOR_REPAIR_THINKING');

  // Global opt-out disables automatic family workload thinking.
  const disabled = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: { MODULATOR_FAMILY_POLICY: 'off' },
  });
  assert.equal(disabled.thinking, 'off');
  assert.equal(disabled.changed, false);
  assert.equal(disabled.source, 'disabled');

  // Missing currentThinking is not synthesized by min/max bounds (only by explicit target).
  const nullCurrent = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', null, { env: {} });
  assert.equal(nullCurrent.thinking, null);
  assert.equal(nullCurrent.changed, false);

  // Custom ceiling (max) and exact target policies behave as specified.
  const custom = [
    { id: 'hy-build-cap', families: ['Hy'], workloads: ['build'], max: 'low', summary: 'Cap Hy build', evidence: 'test' },
    { id: 'hy-repair-off', families: ['Hy'], workloads: ['repair'], target: 'off', summary: 'Hy repair off', evidence: 'test' },
  ];
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'high', { env: {}, registry: custom }).thinking,
    'low',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'build', 'off', { env: {}, registry: custom }).thinking,
    'off',
  );
  assert.equal(
    resolveWorkloadThinking('openrouter-tencent/tencent/hy4.1-flash', 'repair', null, { env: {}, registry: custom }).thinking,
    'off',
  );
});

test('extraCheckModel applies workload reasoning policies without exceeding high cap', () => {
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'off', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'low' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214:off', 'high', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'off' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'max', { workload: 'second_look', env: {} }),
    { model: 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', thinking: 'high' },
  );
  assert.deepEqual(
    extraCheckModel('openrouter-tencent/tencent/hy4.1-flash', 'high', {
      workload: 'witness',
      env: { MODULATOR_WITNESS_THINKING: 'low' },
    }),
    { model: 'openrouter-tencent/tencent/hy4.1-flash', thinking: 'low' },
  );
});

test('resolveWorkloadThinking handles all supported workloads and unknown workloads safely', () => {
  const unknown = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'other', 'off', { env: {} });
  assert.equal(unknown.thinking, 'off');
  assert.equal(unknown.changed, false);
  assert.equal(unknown.source, 'inherited');

  const reviewEnv = resolveWorkloadThinking('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', 'review', 'off', {
    env: { PI_MODULATOR_REVIEW_THINKING: 'high' },
  });
  assert.equal(reviewEnv.thinking, 'high');
  assert.equal(reviewEnv.changed, true);
  assert.equal(reviewEnv.source, 'env:PI_MODULATOR_REVIEW_THINKING');

  const explainWithEnv = resolveFamilyPolicy('openrouter-pareto/deepseek/deepseek-v4.1-flash-1214', {
    env: { MODULATOR_REPAIR_THINKING: 'off' },
  });
  assert.ok(explainWithEnv.workload_thinking.some((p) => p.workload === 'repair' && p.rule === 'target=off' && p.source === 'env:MODULATOR_REPAIR_THINKING'));
  assert.ok(explainWithEnv.workload_thinking.some((p) => p.workload === 'review' && p.rule === 'min=low'));
});
