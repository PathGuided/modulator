import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadHostPi } from '../demo/run-demo.mjs';
import { metricsFromEvents } from '../src/run-metrics.mjs';

const EXTENSION = fileURLToPath(new URL('../extensions/modulator.ts', import.meta.url));
const CLI = fileURLToPath(new URL('../src/cli/modulator.mjs', import.meta.url));
const SKILLS_DIR = fileURLToPath(new URL('../skills', import.meta.url));

const { piAgent, piAi } = await loadHostPi();

function makeComplexSpecMarkdown() {
  const reqs = Array.from({ length: 6 }, (_, i) => [
    `### REQ-${i + 1}: Invariant ${i + 1}`,
    `The module MUST uphold deterministic behavior for requirement ${i + 1} across empty, boundary, `
      + `and fault inputs while preserving caller-owned state and reporting structured errors. `.repeat(8),
  ].join('\n'));
  return [
    '# Cache Module Spec',
    '',
    '## Overview & Scope',
    'Implement `src/cache.mjs` and tests in `test/cache.test.mjs`.',
    '',
    '## Shared Contracts',
    '- Export `createCache()`.',
    '',
    '## Requirements',
    ...reqs,
    '',
    '## Acceptance & Verification',
    '- `node --test test/cache.test.mjs`',
  ].join('\n');
}

function makeWorkspace() {
  const outer = mkdtempSync(join(tmpdir(), 'pi-mod-int-'));
  const dir = join(outer, 'repo');
  mkdirSync(dir, { recursive: true });
  const files = {
    'package.json': '{ "name": "int-test", "type": "module" }\n',
    'README.md': '# Integration Fixture\n',
    'spec.md': makeComplexSpecMarkdown(),
    'src/routes.mjs': "export const routes = [\n  '/',\n  '/login',\n];\n",
    'src/cache.mjs': 'export function createCache() {\n  return { get: () => undefined, set: () => {} };\n}\n',
    'test/routes.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => assert.ok(true));\n",
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  return { outer, dir };
}

async function runInProcessPi({
  provider = 'deepseek',
  modelId = 'deepseek-flash',
  prompt,
  responses,
  env = {},
  queue,
  setup,
}) {
  const { outer, dir } = makeWorkspace();
  const agentDir = mkdtempSync(join(tmpdir(), 'pi-mod-int-agent-'));
  const studyLog = join(agentDir, 'ab-build.jsonl');
  const schedule = join(agentDir, 'schedule.json');
  const envPatch = {
    PI_MODULATOR_YOKED_SCHEDULE: queue ? schedule : '',
    PI_MODULATOR_STATE_DIR: agentDir,
    MODULATOR_TRUST_STORE: '',
    PI_MODULATOR_TRUST_STORE: '',
    PI_MODULATOR_RECORDS_DIR: join(agentDir, 'records'),
    MODULATOR_SHADOW: '',
    MODULATOR_DISABLE_RULES: '',
    PI_MODULATOR_DISABLE_RULES: '',
    PI_MODULATOR_PROFILE: 'deepseek-official-v2',
    PI_MODULATOR_ROLE: 'ambient',
    PI_MODULATOR_SPEC: '',
    PI_MODULATOR_OFF: '',
    PI_MODULATOR_PRESERVE_TOOLS: '',
    ...env,
  };
  const prevEnv = {};
  for (const [k, v] of Object.entries(envPatch)) {
    prevEnv[k] = process.env[k];
    if (v === '') delete process.env[k];
    else process.env[k] = v;
  }

  try {
    setup?.({ dir, stateDir: agentDir });
    if (queue) writeFileSync(schedule, JSON.stringify({ queue }));
    const faux = piAi.fauxProvider({
      provider,
      models: [{ id: modelId, reasoning: true }],
    });
    const contexts = [];
    faux.setResponses(responses.map(fn => ctx => {
      contexts.push(ctx);
      return fn(ctx);
    }));

    const modelRuntime = await piAgent.ModelRuntime.create({
      authPath: join(agentDir, 'auth.json'),
      modelsPath: null,
      allowModelNetwork: false,
    });
    modelRuntime.registerNativeProvider(faux.provider);
    const model = modelRuntime.getModel(provider, modelId);

    const resourceLoader = new piAgent.DefaultResourceLoader({
      cwd: dir,
      agentDir,
      noExtensions: true,
      noSkills: true,
      additionalExtensionPaths: [EXTENSION],
      additionalSkillPaths: [SKILLS_DIR],
    });
    await resourceLoader.reload();
    assert.deepEqual(resourceLoader.getExtensions().errors, []);

    const { session } = await piAgent.createAgentSession({
      cwd: dir,
      agentDir,
      modelRuntime,
      resourceLoader,
      model,
      sessionManager: piAgent.SessionManager.inMemory(),
    });
    await session.bindExtensions({});

    const events = [];
    const toolResults = [];
    const reminderMessages = [];
    session.subscribe(event => {
      events.push(event);
      if (event.type === 'message_end' && event.message.role === 'toolResult') {
        const texts = (event.message.content ?? []).filter(b => b?.type === 'text').map(b => String(b.text ?? ''));
        toolResults.push({
          toolName: event.message.toolName,
          isError: Boolean(event.message.isError),
          firstText: texts[0] ?? '',
          appendedTexts: texts.slice(1),
          details: event.message.details ?? {},
        });
      } else if (event.type === 'message_end' && event.message.role === 'custom' && event.message.customType === 'modulator-reminder') {
        const text = typeof event.message.content === 'string'
          ? event.message.content
          : (event.message.content ?? []).filter(b => b?.type === 'text').map(b => String(b.text ?? '')).join('\n');
        reminderMessages.push({
          turnIndex: toolResults.length - 1,
          text,
          details: event.message.details ?? {},
        });
      }
    });

    await session.prompt(prompt);

    return {
      cwd: dir,
      agentDir,
      contexts,
      observations: existsSync(studyLog) ? readFileSync(studyLog, 'utf8').trim().split('\n').map(JSON.parse) : [],
      events,
      toolResults,
      reminderMessages,
      metrics: metricsFromEvents(events),
      activeTools: session.getActiveToolNames(),
      gitStatus: execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }),
    };
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    // On Windows, Pi does not wait for a stopped command to exit, and it still holds its folder.
    rmSync(outer, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    rmSync(agentDir, { recursive: true, force: true });
  }
}

test('Pi integration: ambient hooks fire on habits, stay zero-byte when silent, and respect shadow & model match', async t => {
  const steps = [
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'README.md' })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: "cat > src/tmp.mjs <<'EOF'\nexport const x = 1;\nEOF" })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'test/missing.test.mjs' })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
      path: 'src/routes.mjs',
      edits: [
        { oldText: 'export const routes = [', newText: '// Routes\nexport const routes = [' },
        { oldText: "export const routes = [\n  '/',", newText: "export const routes = [\n  '/',\n  '/health'," },
      ],
    })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', { path: 'src/trunc.mjs', content: 'export function broken() {\n  return 1;\n' })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'grep -rn routes ..' })], { stopReason: 'toolUse' }),
    () => piAi.fauxAssistantMessage('Done.'),
  ];

  const profiled = await runInProcessPi({ prompt: 'Inspect and edit routes.', responses: steps });
  assert.ok(profiled.activeTools.includes('grep'));
  assert.ok(profiled.activeTools.includes('find'));
  assert.ok(profiled.activeTools.includes('ls'));
  assert.ok(JSON.stringify(profiled.contexts[0]).includes('[env-fact-sheet]'));

  // Clean read injects 0 notes
  assert.deepEqual(profiled.toolResults[0].appendedTexts, []);
  // Shell heredoc guard fires
  assert.ok(profiled.toolResults[1].appendedTexts.some(t => t.includes('[edit-tool notice]')));
  // Missing path inventory fires
  assert.ok(profiled.toolResults[2].appendedTexts.some(t => t.includes('[path inventory]')));
  // Overlapping multi-hunk edit folded in place and succeeded
  assert.equal(profiled.toolResults[3].isError, false);
  // Partial write truncation detected
  assert.ok(profiled.toolResults[4].appendedTexts.some(t => t.includes('[partial-write check]')));
  // Broad traversal blocked
  assert.equal(profiled.toolResults[5].isError, true);
  assert.ok(profiled.toolResults[5].firstText.includes('Refused broad recursive traversal'));

  for (const id of ['env_fact_sheet', 'stop_shell_patching', 'fix_missing_path', 'fix_edit_anchor', 'recover_partial_write', 'broad_traversal_guard']) {
    assert.ok((profiled.metrics.acted[id] ?? 0) >= 1, `expected ${id} in acted metrics`);
  }

  // Shadow mode: 0 bytes injected on every tool result, no blocks, telemetry recorded in wouldHaveFired
  const shadow = await runInProcessPi({
    prompt: 'Inspect and edit routes.',
    responses: steps,
    env: { MODULATOR_SHADOW: '1' },
  });
  assert.equal(JSON.stringify(shadow.contexts[0]).includes('[env-fact-sheet]'), false);
  assert.ok(shadow.toolResults.every(r => r.appendedTexts.length === 0));
  assert.equal(shadow.toolResults[5].isError, false, 'shadow mode must not block traversal');
  for (const id of ['stop_shell_patching', 'fix_missing_path', 'fix_edit_anchor', 'recover_partial_write', 'broad_traversal_guard']) {
    assert.ok((shadow.metrics.wouldHaveFired[id] ?? 0) >= 1, `expected ${id} in wouldHaveFired`);
  }

  // Unmatched model: profile stays inactive. Without a UI the reason goes to stderr,
  // because stdout carries the JSON event stream.
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  const unmatched = await runInProcessPi({
    provider: 'anthropic',
    modelId: 'claude-opus-4-6',
    prompt: 'Read README.',
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: "cat > src/tmp.mjs <<'EOF'\nexport const x = 1;\nEOF" })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  const warnings = stderr.mock.calls.map(call => String(call.arguments[0])).filter(text => /does not match/.test(text));
  stderr.mock.restore();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /anthropic\/claude-opus-4-6.*deepseek\/deepseek-flash/);
  assert.equal(JSON.stringify(unmatched.contexts[0]).includes('[env-fact-sheet]'), false);
  assert.deepEqual(unmatched.toolResults[0].appendedTexts, []);
  assert.deepEqual(unmatched.metrics.acted, {});
});

test('Pi integration: /skill:modulator-build blocks pre-edit without matrix, records artifact outside repo, and completes build cleanly', async () => {
  const matrix = JSON.stringify({
    requirements: [
      { id: 'REQ-1', clause: 'Enforce invariant 1 across boundary inputs', edge_or_fault_cases: ['empty key'], planned_test_file: 'test/cache.test.mjs' },
      { id: 'REQ-2', clause: 'Enforce invariant 2 across fault inputs', edge_or_fault_cases: ['negative ttl'], planned_test_file: 'test/cache.test.mjs' },
      { id: 'REQ-3', clause: 'Preserve caller-owned state without mutation', edge_or_fault_cases: ['frozen input'], planned_test_file: 'test/cache.test.mjs' },
    ],
  });
  const cert = JSON.stringify({
    verified_requirements: [
      { req_id: 'REQ-1', status: 'verified', last_run_command: 'node --test test/cache.test.mjs', last_run_passed: true },
      { req_id: 'REQ-2', status: 'verified', last_run_command: 'node --test test/cache.test.mjs', last_run_passed: true },
      { req_id: 'REQ-3', status: 'verified', last_run_command: 'node --test test/cache.test.mjs', last_run_passed: true },
    ],
    self_review: {
      baseline_tests_intact: true,
      no_untested_clauses: true,
      boundary_and_fault_paths_checked: true,
    },
  });

  const run = await runInProcessPi({
    prompt: '/skill:modulator-build spec.md',
    responses: [
      // Attempt production edit before matrix -> BLOCKED
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', { path: 'src/cache.mjs', edits: [{ oldText: 'undefined', newText: 'null' }] })], { stopReason: 'toolUse' }),
      // Submit matrix via modulator_artifact
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_artifact', { kind: 'matrix', payload: matrix })], { stopReason: 'toolUse' }),
      // Now edit production file & add test file
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('write', { path: 'src/cache.mjs', content: 'export function createCache() {\n  const m = new Map();\n  return { get: k => m.get(k), set: (k, v) => m.set(k, v) };\n}\n' }),
        piAi.fauxToolCall('write', { path: 'test/cache.test.mjs', content: "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { createCache } from '../src/cache.mjs';\ntest('cache', () => { const c = createCache(); c.set('k', 42); assert.equal(c.get('k'), 42); });\n" }),
      ], { stopReason: 'toolUse' }),
      // Run tests & commit cleanly
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/cache.test.mjs && git add src/cache.mjs test/cache.test.mjs && git commit -q -m "feat: cache"' })], { stopReason: 'toolUse' }),
      // Record certification & complete build
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_artifact', { kind: 'certification', payload: cert }),
        piAi.fauxToolCall('modulator_complete_build', { summary: 'Implemented cache and verified all requirements.', tests_run: ['node --test test/cache.test.mjs'] }),
      ], { stopReason: 'toolUse' }),
    ],
  });

  assert.ok(run.activeTools.includes('modulator_artifact'));
  assert.ok(run.activeTools.includes('modulator_complete_build'));
  assert.ok(!run.activeTools.includes('modulator_complete_review'));
  assert.ok(JSON.stringify(run.contexts[0]).includes('Read the specification and target source files in parallel batches.'));

  // Step 1 blocked
  assert.equal(run.toolResults[0].isError, true);
  assert.ok(run.toolResults[0].firstText.includes('[junior-protocol pre-edit matrix]'));

  // Artifact recorded outside git checkout
  assert.equal(run.toolResults[1].isError, false);
  assert.ok(String(run.toolResults[1].details.path).includes('modulator-scratch'));
  assert.equal(run.gitStatus.trim(), '', 'git checkout must remain clean (no artifacts written inside repo)');

  // Production edit succeeded after matrix
  assert.equal(run.toolResults[2].isError, false);

  // Build completed cleanly via terminate: true
  assert.equal(run.metrics.buildCompleted, true);
  assert.ok((run.metrics.acted.structured_junior_protocol ?? 0) >= 1);
});

test('Pi integration: /skill:modulator-review enforces verdict refusal and accepts grounded resubmission', async () => {
  const run = await runInProcessPi({
    prompt: '/skill:modulator-review spec.md',
    responses: [
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('read', { path: 'src/cache.mjs' }),
        piAi.fauxToolCall('read', { path: 'test/routes.test.mjs' }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_review', {
          verdict: 'needs-fix',
          summary: 'Test-only flaw.',
          findings: [{ id: 'F1', severity: 'MED', category: 'evidence', file: 'test/routes.test.mjs', actionable: true, title: 'Vacuous test' }],
        }),
      ], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_review', {
          verdict: 'needs-fix',
          summary: 'Production bug traced from test flaw.',
          findings: [{ id: 'F1', severity: 'HIGH', category: 'correctness', file: 'src/cache.mjs', symbol: 'createCache', actionable: true, title: 'get() always returns undefined' }],
        }),
      ], { stopReason: 'toolUse' }),
    ],
  });

  assert.ok(run.activeTools.includes('modulator_complete_review'));
  assert.ok(!run.activeTools.includes('modulator_complete_build'));
  assert.ok(JSON.stringify(run.contexts[0]).includes('review_fs: checkout=read-only'));

  // Seam audit nudge fired on the 2nd completed parallel read
  assert.ok(
    run.toolResults.slice(0, 2).some(r => r.appendedTexts.some(t => t.includes('[Review seam audit]'))),
    'expected [Review seam audit] nudge on one of the two parallel read results',
  );

  // First completion refused by trace_prod_from_test_flaw
  const firstComplete = run.toolResults[2];
  assert.equal(firstComplete.toolName, 'modulator_complete_review');
  assert.equal(firstComplete.isError, true);
  assert.ok(firstComplete.firstText.includes('tests or evidence'));
  assert.ok(firstComplete.details.modulator.some(e => e.ruleId === 'trace_prod_from_test_flaw' && e.action === 'refuse_completion'));

  // Resubmission accepted cleanly
  const secondComplete = run.toolResults[3];
  assert.equal(secondComplete.toolName, 'modulator_complete_review');
  assert.equal(secondComplete.isError, false);
  assert.equal(run.metrics.reviewVerdict, 'needs-fix');
  assert.equal(run.metrics.reviewFindingsCount, 1);
  assert.equal(run.metrics.acted.trace_prod_from_test_flaw, 1);
});

test('Pi integration: agent_before_settle forces one continuation turn when model stops without calling completion tool', async () => {
  const run = await runInProcessPi({
    prompt: '/skill:modulator-review',
    responses: [
      // Turn 1: model tries to stop with prose only
      () => piAi.fauxAssistantMessage('Looks good to me!'),
      // Turn 2 (forced by agent_before_settle): model calls modulator_complete_review
      () => piAi.fauxAssistantMessage([
        piAi.fauxToolCall('modulator_complete_review', {
          verdict: 'pass',
          summary: 'Audited files; no defects found.',
          findings: [],
          limitations: [],
        }),
      ], { stopReason: 'toolUse' }),
    ],
  });

  assert.equal(run.contexts.length, 2, 'agent_before_settle must force a second turn');
  assert.ok(JSON.stringify(run.contexts[1]).includes('modulator_complete_review'));
  assert.equal(run.metrics.acted.before_settle_contract, 1);
  assert.equal(run.metrics.reviewVerdict, 'pass');
});

// node --test --test-name-pattern='harness tool' test/pi-integration.test.mjs
test('Pi integration: the harness tool selection survives activation of review contract tools', async () => {
  const result = await runInProcessPi({
    prompt: 'Review the change.',
    env: { PI_MODULATOR_ROLE: 'review', PI_MODULATOR_PRESERVE_TOOLS: '1' },
    responses: [() => piAi.fauxAssistantMessage([piAi.fauxToolCall('modulator_complete_review', {
      verdict: 'pass', findings: [], summary: 'Reviewed.',
    })], { stopReason: 'toolUse' })],
  });
  assert.ok(result.activeTools.includes('modulator_complete_review'));
  for (const name of ['grep', 'find', 'ls']) assert.ok(!result.activeTools.includes(name));
});

// node --test --test-name-pattern='Pi integration: study' test/pi-integration.test.mjs
test('Pi integration: study replays exact trigger text after the current and previous match clear', async () => {
  const read = path => () => piAi.fauxAssistantMessage(
    [piAi.fauxToolCall('read', { path })], { stopReason: 'toolUse' });
  const responses = [read('missing.mjs'), read('README.md'), read('README.md'), () => piAi.fauxAssistantMessage('Done')];
  const run = (arm, queue) => runInProcessPi({
    responses, prompt: 'Read files.', queue,
    env: {
      PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build',
      PI_MODULATOR_NO_REVIEW: '1', PI_MODULATOR_AB_STAGE: 'build', PI_MODULATOR_TIMING_ARM: arm,
    },
  });
  const trigger = await run('t2-trigger');
  const msg = trigger.observations.find(row => row.rule_id === 'missing-path');
  assert.equal(msg?.status, 'delivered');
  assert.equal(msg.text, 'That path does not exist.');
  assert.deepEqual(trigger.toolResults[0].appendedTexts, []);
  assert.deepEqual(trigger.reminderMessages.map(m => [m.turnIndex, m.text]), [[0, `[Modulator] ${msg.text}`]]);
  const replay = await run('t4-yoked-reminder', [{ ...msg, due_turn: msg.source_turn }]);
  assert.deepEqual(replay.toolResults.map(r => r.appendedTexts), [[], [], []]);
  assert.deepEqual(replay.reminderMessages.map(m => [m.turnIndex, m.text]), [[2, `[Modulator] ${msg.text}`]]);
  assert.equal(replay.observations.find(row => row.rule_id === 'missing-path').source_turn, 3);
  const live = await run('t2-live-facts');
  assert.deepEqual(live.toolResults[0].appendedTexts, []);
  assert.match(live.reminderMessages[0]?.text ?? '', /Nearby entries/);
  const passive = await run('t0-none');
  assert.deepEqual(passive.toolResults.map(r => r.appendedTexts), [[], [], []]);
  assert.deepEqual(passive.reminderMessages, []);
  assert.deepEqual(trigger.activeTools, passive.activeTools);
});

test('Pi integration: study silences only the chosen rule', async () => {
  const result = await runInProcessPi({
    prompt: 'Update a file.',
    env: {
      PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build',
      PI_MODULATOR_NO_REVIEW: '1', PI_MODULATOR_AB_STAGE: 'build', PI_MODULATOR_SILENT_RULES: 'use-edit-tools',
    },
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: "cat > src/tmp.mjs <<'EOF'\nexport const x = 1;\nEOF" })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'missing.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Done'),
      () => piAi.fauxAssistantMessage('Done'),
    ],
  });
  assert.deepEqual(result.toolResults[0].appendedTexts, []);
  assert.deepEqual(result.toolResults[1].appendedTexts, []);
  assert.equal(result.reminderMessages.length, 1);
  assert.equal(result.reminderMessages[0].turnIndex, 1);
  assert.match(result.reminderMessages[0].text, /Nearby entries/);
});

// node --test --test-name-pattern='candidate pack' test/pi-integration.test.mjs
test('Pi integration: a study candidate pack applies as an approved team pack and is deleted before the model starts', async () => {
  const cli = (...args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  const packDir = mkdtempSync(join(tmpdir(), 'pi-mod-int-pack-'));
  const packPath = join(packDir, 'candidate-pack.json');
  const tell = 'Check the callers of the changed routes.';
  let presentAtFirstCall;
  try {
    const result = await runInProcessPi({
      prompt: 'Update the routes.',
      env: {
        PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_NO_REVIEW: '1',
        PI_MODULATOR_AB_STAGE: 'build', PI_MODULATOR_TIMING_ARM: 't2-trigger', PI_MODULATOR_AB_CANDIDATE_PACK: packPath,
      },
      setup: ({ dir, stateDir }) => {
        const repoPack = join(dir, '.modulator', 'pack.json');
        mkdirSync(join(dir, '.modulator'));
        writeFileSync(repoPack, JSON.stringify({
          schema_version: 'pathguided-modulator-rule-pack/v2', pack_id: 'test-candidate', layer: 'team', version: '0.1.0', owner: 'test',
          rules: [{
            id: 'check-callers', pack: 'team', description: 'Check callers after an edit.',
            when: { event: 'tool_result', role: 'build', tool: ['edit'], detector: 'edit_applied' },
            do: { tell }, limit: { per_session: 1 }, tags: [],
          }],
        }));
        cli('rule', 'digest', repoPack, '--write');
        cli('trust', 'approve', '--repo', dir, '--state-dir', stateDir);
        renameSync(repoPack, packPath);
      },
      responses: [
        () => {
          presentAtFirstCall = existsSync(packPath);
          return piAi.fauxAssistantMessage([piAi.fauxToolCall('edit', {
            path: 'src/routes.mjs', edits: [{ oldText: "'/login'", newText: "'/signin'" }],
          })], { stopReason: 'toolUse' });
        },
        () => piAi.fauxAssistantMessage('Done'),
      ],
    });
    assert.equal(presentAtFirstCall, false);
    assert.deepEqual(result.toolResults[0].appendedTexts, []);
    assert.deepEqual(result.reminderMessages.map(m => m.text), [`[Modulator] ${tell}`]);
  } finally {
    rmSync(packDir, { recursive: true, force: true });
  }
});

// node --test --test-name-pattern='hanging commands' test/pi-integration.test.mjs
test('Pi integration: hanging commands are stopped at the limits a team pack sets', async () => {
  const cli = (...args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  const result = await runInProcessPi({
    prompt: 'Run the tests.',
    env: { PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_NO_REVIEW: '1' },
    // Raise or lower the limit the documented way: override the bundled rules by ID, then approve the pack.
    setup: ({ dir, stateDir }) => {
      const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
      const rules = universal.rules.filter(({ id }) => ['limit-root-search-time', 'limit-test-time', 'limit-command-time'].includes(id));
      for (const rule of rules) {
        rule.pack = 'team';
        rule.do.change.params.seconds = rule.id === 'limit-root-search-time' ? 1 : 2;
      }
      const packPath = join(dir, '.modulator', 'pack.json');
      mkdirSync(join(dir, '.modulator'));
      writeFileSync(packPath, JSON.stringify({ ...universal, pack_id: 'test-limit', layer: 'team', rules }));
      cli('rule', 'digest', packPath, '--write');
      cli('trust', 'approve', '--repo', dir, '--state-dir', stateDir);
      // The runner exits by itself long after the limit, so a failure cannot hang this test.
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node hang.mjs' } }));
      writeFileSync(join(dir, 'hang.mjs'), `
        for (let i = 0; i < 3000; i += 1) console.log('Error: case ' + i + ' failed');
        setTimeout(() => {}, 20000);
      `);
      writeFileSync(join(dir, 'server.mjs'), "console.log('listening'); setTimeout(() => {}, 20000);\n");
      // Stands in for a search of the whole disk that finds one file and then hangs.
      mkdirSync(join(dir, 'bin'));
      writeFileSync(join(dir, 'bin/find'), '#!/bin/sh\necho /opt/tsc\nsleep 20\n', { mode: 0o755 });
    },
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'npm test' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node server.mjs' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'PATH="$PWD/bin:$PATH" find / -name tsc' })], { stopReason: 'toolUse' }),
      ...Array.from({ length: 3 }, () => () => piAi.fauxAssistantMessage('Done')),
    ],
  });
  const [tests, server, search] = result.toolResults;
  assert.equal(tests.isError, true);
  // The noisy output is shortened, but the model must still learn why the command ended.
  assert.match(tests.firstText, /Command timed out after 2 seconds/);
  assert.equal(server.isError, true);
  assert.match(server.firstText, /^listening\s+Command timed out after 2 seconds/);
  assert.equal(search.isError, true);
  assert.match(search.firstText, /^\/opt\/tsc\s+Command timed out after 1 seconds/);
});

// node --test --test-name-pattern='unread diff' test/pi-integration.test.mjs
test('Pi integration: an unread diff holds a build open only when a team pack turns inspect-diff on', async () => {
  const cli = (...args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  const run = setup => runInProcessPi({
    prompt: 'Add tests.',
    env: { PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_NO_REVIEW: '1' },
    setup,
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('write', {
        path: 'test/more.test.mjs', content: `import test from 'node:test';\ntest('more', () => {});\n${'// case\n'.repeat(50)}`,
      })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('bash', { command: 'node --test test/more.test.mjs' })], { stopReason: 'toolUse' }),
      ...Array.from({ length: 3 }, () => () => piAi.fauxAssistantMessage('Done')),
    ],
  });
  const reminder = /your current diff has not been inspected/;
  const refusal = /Inspect your current diff against the task requirements/;

  const byDefault = await run();
  assert.equal(byDefault.toolResults[1].isError, false, byDefault.toolResults[1].firstText);
  assert.doesNotMatch(JSON.stringify(byDefault.contexts.at(-1).messages), reminder);
  assert.equal(byDefault.contexts.length, 3, 'the first finish was accepted');

  const optedIn = await run(({ dir, stateDir }) => {
    const universal = JSON.parse(readFileSync(new URL('../packs/universal/pack.json', import.meta.url), 'utf8'));
    const { enabled, ...rule } = universal.rules.find(({ id }) => id === 'inspect-diff');
    const packPath = join(dir, '.modulator', 'pack.json');
    mkdirSync(join(dir, '.modulator'));
    writeFileSync(packPath, JSON.stringify({ ...universal, pack_id: 'test-team', layer: 'team', rules: [{ ...rule, pack: 'team' }] }));
    cli('rule', 'digest', packPath, '--write');
    cli('trust', 'approve', '--repo', dir, '--state-dir', stateDir);
  });
  assert.deepEqual(optedIn.toolResults[1].appendedTexts, []);
  assert.match(optedIn.reminderMessages.map(m => m.text).join('\n'), reminder);
  assert.equal(optedIn.contexts.length, 4, 'the first finish was refused once');
  assert.match(JSON.stringify(optedIn.contexts.at(-1).messages), refusal);
});

// node --test --test-name-pattern='team file check' test/pi-integration.test.mjs
test('Pi integration: a team file check refuses a finish until its command has passed', async () => {
  const cli = (...args) => execFileSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  const use = (name, args) => () => piAi.fauxAssistantMessage([piAi.fauxToolCall(name, args)], { stopReason: 'toolUse' });
  const run = await runInProcessPi({
    prompt: 'Add a file.',
    env: { PI_MODULATOR_ENGINE: 'v2', PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_NO_REVIEW: '1' },
    setup: ({ dir, stateDir }) => {
      const pack = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(readFileSync(new URL('../packs/README.md', import.meta.url), 'utf8'))[1]);
      pack.rules[0].when.params.globs = ['src/**'];
      pack.rules[0].expect.params.command_patterns = ['node --check *'];
      mkdirSync(join(dir, '.modulator'));
      writeFileSync(join(dir, '.modulator', 'pack.json'), JSON.stringify(pack));
      cli('trust', 'approve', '--repo', dir, '--state-dir', stateDir);
    },
    responses: [
      use('bash', { command: 'mkdir -p src && echo "export {};" > src/new.mjs' }),
      () => piAi.fauxAssistantMessage('Done'),
      use('bash', { command: 'node --check src/new.mjs' }),
      () => piAi.fauxAssistantMessage('Done'),
    ],
  });
  assert.match(JSON.stringify(run.contexts[2].messages), /The code changed after the last passing/);
  assert.equal(run.contexts.length, 4, 'the finish after the check was accepted');
});

// node --test --test-name-pattern='without a UI' test/pi-integration.test.mjs
test('Pi integration: a session without a UI warns once on stderr when records cannot be saved', async t => {
  const written = [];
  let file;
  t.mock.method(process.stderr, 'write', text => written.push(String(text)));
  const run = await runInProcessPi({
    prompt: 'Read a missing file',
    env: { PI_MODULATOR_PROFILE: '', PI_MODULATOR_ROLE: 'build', PI_MODULATOR_NO_REVIEW: '1' },
    // Replace the records folder with a file, which fails on every platform and for every user.
    setup: ({ stateDir }) => writeFileSync(file = join(stateDir, 'records'), ''),
    responses: [
      () => piAi.fauxAssistantMessage([piAi.fauxToolCall('read', { path: 'missing.txt' })], { stopReason: 'toolUse' }),
      () => piAi.fauxAssistantMessage('Done.'),
    ],
  });
  t.mock.restoreAll();
  assert.deepEqual(run.toolResults[0].appendedTexts, []);
  assert.ok(run.reminderMessages.some(m => m.text.includes('That path does not exist')));
  const warnings = written.filter(text => text.includes('records are not being saved'));
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes(file));
});
