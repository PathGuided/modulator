import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  LATE_SPEC_RECALL_MARK,
  buildPiAdapterCapabilities,
  createLateSpecRecallTracker,
  createPiAdapter,
  createPiHookController,
  extractSpecPathsFromCommand,
  formatReviewFindingsForBuilder,
  isCandidateSpecPath,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled, resolveQuietBuildDisabledRules } from '../src/config/builtin-guards.mjs';
import { getCustomBehavioralOverrides, setCustomBehavioralOverrides } from '../src/config/family-policy.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  FOLLOW_UP_AUDIT_GUIDE,
  LEGACY_FOLLOW_UP_AUDIT_GUIDE,
  REVIEW_AUDIT_GUIDE,
  formatFollowUpReviewGuidance,
} from '../src/harness/review.mjs';
import { runSession } from '../src/harness/session.mjs';
import { formatCertificationAuditBlock } from '../src/junior-protocol.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';
import { metricsFromEvents } from '../src/run-metrics.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-spec-recall-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'work');
  const evalDir = join(outer, 'eval');
  const workbenchDir = join(outer, 'workbench');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(evalDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  const write = (relPath, text) => {
    const abs = join(cwd, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  };
  for (const [relPath, text] of Object.entries(files)) {
    write(relPath, text);
  }
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '--allow-empty', '-qm', 'init'], { cwd });
  return { outer, cwd, evalDir, workbenchDir, write };
}

test('isCandidateSpecPath and extractSpecPathsFromCommand detect real spec reads and ignore grep/non-spec docs', (t) => {
  const { cwd, evalDir, workbenchDir } = makeRepo(t);
  const externalSpec = join(evalDir, 'spec.md');
  const wbSpec = join(workbenchDir, 'spec.md');
  writeFileSync(externalSpec, '# Spec\n');
  writeFileSync(wbSpec, '# Scratch\n');

  assert.equal(isCandidateSpecPath(externalSpec, { cwd, workbenchDir }), true);
  assert.equal(isCandidateSpecPath('SPEC.md', { cwd, workbenchDir }), true);
  assert.equal(isCandidateSpecPath('docs/task-spec-v2.md', { cwd, workbenchDir }), true);
  assert.equal(isCandidateSpecPath('requirements.md', { cwd, workbenchDir }), true);
  assert.equal(isCandidateSpecPath('requirements.txt', { cwd, workbenchDir }), false);
  assert.equal(isCandidateSpecPath('requirements-dev.txt', { cwd, workbenchDir }), false);

  assert.equal(isCandidateSpecPath('README.md', { cwd, workbenchDir }), false);
  assert.equal(isCandidateSpecPath('AGENTS.md', { cwd, workbenchDir }), false);
  assert.equal(isCandidateSpecPath('research/STATUS.md', { cwd, workbenchDir }), false);
  assert.equal(isCandidateSpecPath('node_modules/pkg/spec.md', { cwd, workbenchDir }), false);
  assert.equal(isCandidateSpecPath(wbSpec, { cwd, workbenchDir }), false);

  assert.deepEqual(
    extractSpecPathsFromCommand(`cat ${externalSpec}`, { cwd, workbenchDir }),
    [externalSpec],
  );
  assert.deepEqual(
    extractSpecPathsFromCommand(`sed -n '1,120p' docs/spec.md && npm test`, { cwd, workbenchDir }),
    ['docs/spec.md'],
  );
  // Search-only or metadata commands do not count as reading the specification.
  assert.deepEqual(
    extractSpecPathsFromCommand(`rg "budget" ${externalSpec}`, { cwd, workbenchDir }),
    [],
  );
  assert.deepEqual(
    extractSpecPathsFromCommand(`ls -la ${externalSpec}`, { cwd, workbenchDir }),
    [],
  );
});

test('Pi hook controller discovers out-of-checkout /run/eval/spec.md, emits post-green recall note, and clears hold on re-read', async (t) => {
  const { outer, cwd, evalDir, write } = makeRepo(t, {
    'package.json': JSON.stringify({ name: 'demo', type: 'module', scripts: { test: 'node --test' } }),
    'src/calc.mjs': 'export const calc = (x) => x;\n',
    'test/calc.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { calc } from '../src/calc.mjs';\ntest('calc', () => assert.equal(calc(2), 4));\n",
  });
  const externalSpec = join(evalDir, 'spec.md');
  writeFileSync(externalSpec, '# Evaluation Specification\n1. Multiply input by 2.\n2. Reject NaN with RangeError.\n');

  let reviewCalls = 0;
  const registry = createDefaultRegistry();
  const adapter = createPiAdapter({
    cwd,
    scratchDir: join(outer, 'scratch'),
    registry,
    mode: 'active',
    allowReviewCalls: true,
    reviewRunner: async () => {
      reviewCalls += 1;
      return { verdict: 'pass', findings: [], summary: 'Looks good.' };
    },
  });
  const engine = createEngine({ packs: [], registry, capabilities: buildPiAdapterCapabilities() });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    role: 'build',
    mode: 'active',
    disabledRules: ['rothermel-verify'],
  });

  await controller.onSessionStart(
    { session_id: 'deepseek-recall-e2e', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash' },
    { cwd },
  );

  // Turn 1: Read external `/run/eval/spec.md` outside `/work` (`inCheckout === false`).
  await controller.onTurnStart({ turnIndex: 1 });
  const readCall1 = { toolCallId: 'c1', toolName: 'read', input: { path: externalSpec } };
  await controller.onToolCall(readCall1);
  await controller.onToolResult({
    ...readCall1,
    isError: false,
    content: [{ type: 'text', text: '# Evaluation Specification\n...' }],
  });
  assert.equal(controller.getState().lateSpecRecall.specPath, externalSpec);
  assert.equal(controller.getState().lateSpecRecall.lastSpecReadTurn, 1);

  // Turn 4: Edit production file `src/calc.mjs`.
  for (let i = 2; i <= 4; i += 1) await controller.onTurnStart({ turnIndex: i });
  const editCall = {
    toolCallId: 'c2',
    toolName: 'edit',
    input: { path: 'src/calc.mjs', oldText: 'x', newText: 'x * 2' },
  };
  await controller.onToolCall(editCall);
  write('src/calc.mjs', 'export const calc = (x) => x * 2;\n');
  await controller.onToolResult({
    ...editCall,
    isError: false,
    content: [{ type: 'text', text: 'Edited src/calc.mjs' }],
  });

  // Turn 13: Passing test run (>= 12 turns and 12 turns since Turn 1 spec read) emits `[late-spec-recall]` note once!
  for (let i = 5; i <= 13; i += 1) await controller.onTurnStart({ turnIndex: i });
  const testCall = { toolCallId: 'c3', toolName: 'bash', input: { command: 'node --test test/calc.test.mjs' } };
  await controller.onToolCall(testCall);
  const testRes = await controller.onToolResult({
    ...testCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ calc (1.1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const noteText = (testRes?.content ?? []).map((b) => b.text).join('\n');
  assert.ok(noteText.includes(LATE_SPEC_RECALL_MARK), 'post-green passing test should trigger late-spec-recall note');
  assert.ok(noteText.includes(externalSpec), 'recall note should name the external spec path');

  // Turn 17: If the builder ignores the note and tries to finish without re-reading `spec.md`,
  // the 1-shot pre-finish hold intercepts BEFORE burning a review pass.
  for (let i = 14; i <= 17; i += 1) await controller.onTurnStart({ turnIndex: i });
  const heldFinish = await controller.onFinishAttempt({ finish_kind: 'completion_tool', review_brief: 'Done' });
  assert.equal(heldFinish.accepted, false);
  assert.equal(heldFinish.refused, true);
  assert.equal(heldFinish.hold, 'spec_recall');
  assert.ok(heldFinish.reason.includes(LATE_SPEC_RECALL_MARK));
  assert.equal(reviewCalls, 0, 'pre-finish spec-recall hold must reserve isolated review allowance');

  // Turn 18: Builder re-reads externalSpec and finishes cleanly.
  await controller.onTurnStart({ turnIndex: 18 });
  const readCall2 = { toolCallId: 'c4', toolName: 'read', input: { path: externalSpec } };
  await controller.onToolCall(readCall2);
  await controller.onToolResult({
    ...readCall2,
    isError: false,
    content: [{ type: 'text', text: '# Evaluation Specification\n...' }],
  });
  assert.equal(controller.getState().lateSpecRecall.lastSpecReadTurn, 18);

  const acceptedFinish = await controller.onFinishAttempt({ finish_kind: 'completion_tool', review_brief: 'Done' });
  assert.equal(acceptedFinish.accepted, true);
  assert.equal(acceptedFinish.refused, false);
});

test('early spec reads do not satisfy closeout and attachment changes retire the previous spec', (t) => {
  const { cwd } = makeRepo(t, { 'spec.md': '# A', 'replacement.md': '# B' });
  let attached = 'spec.md';
  const tracker = createLateSpecRecallTracker({ getSpecPath: () => attached });
  const read = turn => tracker.observeToolResult({ cwd, turn, toolName: 'read', pathVal: attached });
  read(1);
  read(2);
  tracker.observeToolResult({ cwd, turn: 3, toolName: 'edit', pathVal: 'src/index.mjs', directEdit: true });
  assert.match(tracker.evaluateFinishHold({ cwd, turn: 17 }), /spec\.md/);
  tracker.markFinishHoldDelivered();

  attached = 'replacement.md';
  read(18);
  assert.equal(tracker.evaluateFinishHold({ cwd, turn: 19 }), null);
  tracker.onCompaction();
  assert.match(tracker.evaluateFinishHold({ cwd, turn: 20 }), /replacement\.md/);
  attached = null;
  assert.equal(tracker.evaluateFinishHold({ cwd, turn: 21 }), null);
});

test('late-spec-recall stays silent on sprinter Ember and triggers after compaction on marathoners', (t) => {
  const { cwd, evalDir } = makeRepo(t, { 'src/index.mjs': 'export const ok = true;\n' });
  const specFile = join(evalDir, 'spec.md');
  writeFileSync(specFile, '# Spec\n');

  assert.equal(isGuardEnabled('late-spec-recall', { model: 'openrouter-meta/meta/muse-ember-1.1' }), false);
  assert.ok(resolveQuietBuildDisabledRules([]).includes('late-spec-recall'));

  const tracker = createLateSpecRecallTracker();
  tracker.observeToolResult({ cwd, turn: 2, toolName: 'read', pathVal: specFile });
  tracker.observeToolResult({ cwd, turn: 3, toolName: 'edit', pathVal: 'src/index.mjs', directEdit: true });
  // Not stale yet at turn 6 without compaction.
  assert.equal(tracker.evaluatePostGreen({ cwd, turn: 6 }), null);

  // Compaction summarizes away earlier tool results -> immediately eligible for recall at turn 6.
  tracker.onCompaction();
  const postCompact = tracker.evaluatePostGreen({ cwd, turn: 6 });
  assert.ok(postCompact?.text.includes('context compaction'));
  assert.ok(postCompact?.text.includes(LATE_SPEC_RECALL_MARK));

  // Re-reading after compaction clears staleness AND marks lateRereadSatisfied so even a long
  // subsequent repair (e.g. 20 turns later without another compaction) does not double-hold finish.
  tracker.observeToolResult({ cwd, turn: 7, toolName: 'bash', command: `cat "${specFile}"` });
  assert.equal(tracker.getState().lateRereadSatisfied, true);
  assert.equal(tracker.evaluateFinishHold({ cwd, turn: 7 }), null);
  assert.equal(tracker.evaluateFinishHold({ cwd, turn: 28 }), null);

  // A subsequent compaction re-arms the finish backstop if not re-read again.
  tracker.onCompaction();
  assert.equal(tracker.getState().lateRereadSatisfied, false);
  assert.match(tracker.evaluateFinishHold({ cwd, turn: 29 }), /Hold before review/);
});

test('independent-followup-review withholds prior findings for a fresh audit and can be disabled for ablation', async (t) => {
  const guidanceDefault = formatFollowUpReviewGuidance({
    priorFindings: [{ number: 1, path: 'src/policy.mjs', line: 42, summary: 'Reject global chains' }],
    isFinalReviewPass: true,
  });
  assert.match(guidanceDefault, /independent follow-up audit after a repair round/);
  assert.doesNotMatch(guidanceDefault, /Reject global chains/, 'prior findings must be withheld in independent mode');
  assert.ok(FOLLOW_UP_AUDIT_GUIDE.includes(REVIEW_AUDIT_GUIDE));

  const guidanceLegacy = formatFollowUpReviewGuidance({
    priorFindings: [{ number: 1, path: 'src/policy.mjs', line: 42, summary: 'Reject global chains' }],
    isFinalReviewPass: true,
    independent: false,
  });
  assert.match(guidanceLegacy, /Reject global chains/);
  assert.match(guidanceLegacy, /do not reopen settled areas or raise speculative objections/);
  assert.match(LEGACY_FOLLOW_UP_AUDIT_GUIDE, /Limit this review to the findings, latest changes and affected callers/);

  // Verify counter-derivation repair guidance & certification semantic audit block
  const { outer, cwd } = makeRepo(t, {
    'add.mjs': 'export const add = (a, b) => a - b;\n',
    'test/prefix.test.mjs': "import test from 'node:test';\ntest('testPrefix', () => {\n  // only checks single prefix\n  const x = 'a_1';\n});\n",
  });
  const certBlock = formatCertificationAuditBlock(
    {
      verified_requirements: [
        {
          req_id: 'REQ-3',
          status: 'verified',
          last_run_passed: true,
          last_run_command: 'node --test',
          verified_cases: [
            {
              case: 'nested serialization accumulates outer and inner prefixes',
              test_file: 'test/prefix.test.mjs',
              test_name: 'testPrefix',
            },
          ],
        },
      ],
    },
    [{ id: 'REQ-3', clause: 'Accumulate outer and inner prefixes on nested objects' }],
    cwd,
  );
  assert.match(certBlock, /REQ-3 \(Accumulate outer and inner prefixes on nested objects\)/);
  assert.match(certBlock, /test\/prefix\.test\.mjs :: testPrefix/);
  assert.match(certBlock, /only checks single prefix/);

  const counterPrompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-1',
      verdict: 'needs-fix',
      findings: [{ severity: 'blocking', path: 'add.mjs', line: 1, summary: 'Usequeue reservation', correction: 'Keep slot' }],
    },
    { cwd, counterDerivation: true },
  );
  assert.match(counterPrompt, /independently derive what outcome the specification requires/);
  assert.match(counterPrompt, /Never weaken or rewrite existing baseline\/regression test expectations/);
  let step = 0;
  const contexts = [];
  const replies = [
    {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'b1', name: 'bash', arguments: { command: "printf 'export const add = (a, b) => a * b;\\n' > add.mjs" } }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
    {
      role: 'assistant',
      stopReason: 'stop',
      content: [{ type: 'text', text: 'Updated add.mjs.' }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
    {
      role: 'assistant',
      stopReason: 'stop',
      content: [{
        type: 'text',
        text: JSON.stringify({
          verdict: 'needs-fix',
          summary: 'Still wrong.',
          findings: [{
            severity: 'blocking',
            file: 'add.mjs',
            line: 1,
            summary: 'Multiplies instead of adding',
            evidence: 'a * b',
            harm: 'add(2, 3) returns 6 instead of 5',
            correction: 'Use a + b',
          }],
        }),
      }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
    {
      role: 'assistant',
      stopReason: 'toolUse',
      content: [{ type: 'toolCall', id: 'b2', name: 'bash', arguments: { command: "printf 'export const add = (a, b) => a + b;\\n' > add.mjs" } }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
    {
      role: 'assistant',
      stopReason: 'stop',
      content: [{ type: 'text', text: 'Fixed add.mjs to add.' }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
    {
      role: 'assistant',
      stopReason: 'stop',
      content: [{ type: 'text', text: JSON.stringify({ verdict: 'pass', summary: 'Passes.', findings: [] }) }],
      usage: { input: 10, output: 10, cost: { total: 0.001 } },
    },
  ];
  const res = await runSession({
    role: 'build',
    task: 'Make add(a, b) return a + b.',
    cwd,
    model: 'deepseek/deepseek-flash',
    disabledRules: ['independent-followup-review', 'rothermel-verify'],
    stateDir: join(outer, 'state'),
    runDir: join(outer, 'run'),
    signal: new AbortController().signal,
    spend: { usd: 0, limit: 1 },
    minutes: 5,
    complete: async (ctx) => {
      contexts.push(ctx);
      return replies[step++];
    },
  });
  assert.equal(res.outcome, 'finished', res.reason);
  const followUpUserMsg = String(contexts[5].messages[0].content);
  assert.match(followUpUserMsg, /Fixed add\.mjs to add\./);
  assert.ok(
    followUpUserMsg.indexOf('[add.mjs:1] Multiplies instead of adding') <
      followUpUserMsg.indexOf('Make add(a, b) return a + b.'),
    'disabling independent-followup-review restores legacy priorFindings-before-task ordering',
  );
});

// node --test --test-name-pattern='Pi counts a stale spec refusal' test/late-spec-recall.test.mjs
test('Pi counts a stale spec refusal and its UTF-8 bytes once before review', async (t) => {
  const previous = getCustomBehavioralOverrides();
  t.after(() => setCustomBehavioralOverrides(previous));
  setCustomBehavioralOverrides([{
    pattern: '*',
    traits: { buildTempo: 'marathoner', contextDecayProfile: 'constraint_dropper' },
  }]);

  const spec = 'café/spec.md';
  const { cwd, outer, write } = makeRepo(t, { [spec]: 'Export a constant.', 'src/value.js': '' });
  const registry = createDefaultRegistry();
  const reviewRunner = t.mock.fn(async () => ({ verdict: 'pass', findings: [] }));
  const adapter = createPiAdapter({
    cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active', allowReviewCalls: true, reviewRunner,
  });
  const trustStore = createTrustStore({ stateDir: join(outer, 'state') });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'sprinter-recall',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter, engine, cwd, role: 'build', mode: 'active', disabledRules: ['rothermel-verify'],
  });
  await controller.onSessionStart();
  await controller.onTurnStart({ turnIndex: 1 });
  const read = { toolCallId: 'read', toolName: 'read', input: { path: spec } };
  await controller.onToolCall(read);
  await controller.onToolResult({ ...read, isError: false, content: [{ type: 'text', text: 'Export a constant.' }] });
  await controller.onTurnStart({ turnIndex: 2 });
  const edit = {
    toolCallId: 'write',
    toolName: 'write',
    input: { path: 'src/value.js', content: 'export const value = 1;' },
  };
  await controller.onToolCall(edit);
  write(edit.input.path, edit.input.content);
  await controller.onToolResult({ ...edit, isError: false, content: [] });
  for (let turnIndex = 3; turnIndex <= 17; turnIndex++) await controller.onTurnStart({ turnIndex });

  const result = await controller.onFinishAttempt({ finish_kind: 'completion_tool', review_brief: 'Done' });
  assert.equal(result.hold, 'spec_recall');
  assert.equal(reviewRunner.mock.callCount(), 0);
  assert.ok(result.reason.includes(spec));

  const metrics = metricsFromEvents([{
    type: 'message_end',
    message: {
      role: 'toolResult',
      toolName: 'modulator_complete_build',
      isError: true,
      details: { ok: false, refused: result.refused, ruleIds: result.ruleIds ?? [] },
      content: [{ type: 'text', text: result.reason }],
    },
  }]);
  assert.deepEqual(metrics.acted, { 'late-spec-recall': 1 });
  assert.equal(metrics.interventionCount, 1);
  assert.equal(metrics.injectedBytes, Buffer.byteLength(result.reason, 'utf8'));
});

test('sprinter-closeout-spec-recall stays silent mid-build on Ember, holds once at closeout on >=18-turn stale builds, and re-arms rothermel-verify per repair round', async (t) => {
  const { cwd, outer, write } = makeRepo(t, {
    'spec.md': '# Spec\nExport `compute`.\n',
    'src/app.mjs': 'export function compute(x) { return x; }\n',
    'test/app.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compute } from '../src/app.mjs';\ntest('ok', () => assert.equal(compute(1), 1));\n",
  });
  const registry = createDefaultRegistry();
  let reviewCalls = 0;
  const reviewRunner = async () => {
    reviewCalls += 1;
    if (reviewCalls === 1) {
      return {
        verdict: 'needs-fix',
        findings: [{ severity: 'blocking', path: 'src/app.mjs', line: 1, summary: 'Double input' }],
      };
    }
    return { verdict: 'pass', findings: [] };
  };
  const adapter = createPiAdapter({
    cwd, scratchDir: join(outer, 'scratch'), registry, mode: 'active', allowReviewCalls: true, reviewRunner,
  });
  const trustStore = createTrustStore({ stateDir: join(outer, 'state') });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'openrouter-meta/meta/muse-ember-1.1',
    sessionId: 'sprinter-recall',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter, engine, cwd, scratchDir: join(outer, 'scratch'), role: 'build', mode: 'active',
  });
  await controller.onSessionStart(
    { session_id: 'sprinter-recall', role: 'build', mode: 'active', model: 'openrouter-meta/meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );

  // Turn 1: Read spec.md
  await controller.onTurnStart({ turnIndex: 1 });
  const r1 = { toolCallId: 'r1', toolName: 'read', input: { path: 'spec.md' } };
  await controller.onToolCall(r1);
  await controller.onToolResult({ ...r1, isError: false, content: [{ type: 'text', text: '# Spec' }] });

  // Turn 2: Edit src/app.mjs
  await controller.onTurnStart({ turnIndex: 2 });
  const e1 = { toolCallId: 'e1', toolName: 'edit', input: { path: 'src/app.mjs', oldText: 'return x;', newText: 'return x + 1;' } };
  await controller.onToolCall(e1);
  write('src/app.mjs', 'export function compute(x) { return x + 1; }\n');
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // Advance to turn 18 and run passing tests: mid-build post-green spec recall MUST stay silent on sprinter Ember,
  // and workbench-falsification-check fires at most once across multiple edits/test runs.
  for (let turnIndex = 3; turnIndex <= 18; turnIndex++) await controller.onTurnStart({ turnIndex });
  const b1 = { toolCallId: 'b1', toolName: 'bash', input: { command: 'node --test test/app.test.mjs' } };
  await controller.onToolCall(b1);
  const b1Res = await controller.onToolResult({
    ...b1, isError: false, exitCode: 0, content: [{ type: 'text', text: '✔ ok\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });
  const b1Text = b1Res?.content?.map((c) => c.text).join('\n') ?? '';
  assert.doesNotMatch(b1Text, /\[late-spec-recall\]/);
  assert.match(b1Text, /\[workbench-falsification-check\]/);

  // Second edit without running tests: first finish holds on rothermel-verify (`rothermelRefusals` -> 1)
  await controller.onTurnStart({ turnIndex: 19 });
  const e2 = { toolCallId: 'e2', toolName: 'edit', input: { path: 'src/app.mjs', oldText: 'x + 1', newText: 'x + 2' } };
  await controller.onToolCall(e2);
  write('src/app.mjs', 'export function compute(x) { return x + 2; }\n');
  await controller.onToolResult({ ...e2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const fRothermel1 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fRothermel1.hold, 'verify');

  // Run tests again -> `[workbench-falsification-check]` must NOT fire a second time!
  const b2 = { toolCallId: 'b2', toolName: 'bash', input: { command: 'node --test test/app.test.mjs' } };
  await controller.onToolCall(b2);
  const b2Res = await controller.onToolResult({
    ...b2, isError: false, exitCode: 0, content: [{ type: 'text', text: '✔ ok\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });
  const b2Text = b2Res?.content?.map((c) => c.text).join('\n') ?? '';
  assert.doesNotMatch(b2Text, /\[workbench-falsification-check\]/);

  // Next finish holds ONCE on sprinter-closeout-spec-recall before Review #1!
  const fRecall = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fRecall.hold, 'spec_recall');
  assert.deepEqual(fRecall.ruleIds, ['sprinter-closeout-spec-recall']);
  assert.equal(reviewCalls, 0);

  // Re-read spec.md -> Review #1 runs and returns `needs-fix` (re-arming `rothermelRefusals` to 0!)
  const r2 = { toolCallId: 'r2', toolName: 'read', input: { path: 'spec.md' } };
  await controller.onToolCall(r2);
  await controller.onToolResult({ ...r2, isError: false, content: [{ type: 'text', text: '# Spec' }] });

  const fRev1 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fRev1.refused, true);
  assert.equal(reviewCalls, 1);

  // Post-review repair edit WITHOUT re-running tests MUST be caught by re-armed rothermel-verify!
  await controller.onTurnStart({ turnIndex: 20 });
  const e3 = { toolCallId: 'e3', toolName: 'edit', input: { path: 'src/app.mjs', oldText: 'x + 2', newText: 'x * 2' } };
  await controller.onToolCall(e3);
  write('src/app.mjs', 'export function compute(x) { return x * 2; }\n');
  await controller.onToolResult({ ...e3, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const fPostRepairUnchecked = await controller.onFinishAttempt({ finish_kind: 'completion_tool', fixed_findings: [1] }, { cwd });
  assert.equal(fPostRepairUnchecked.hold, 'verify');
  assert.equal(reviewCalls, 1);

  // Run tests after repair -> Review #2 approves!
  const b3 = { toolCallId: 'b3', toolName: 'bash', input: { command: 'node --test test/app.test.mjs' } };
  await controller.onToolCall(b3);
  await controller.onToolResult({
    ...b3, isError: false, exitCode: 0, content: [{ type: 'text', text: '✔ ok\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });

  const fAccepted = await controller.onFinishAttempt({ finish_kind: 'completion_tool', fixed_findings: [1] }, { cwd });
  assert.equal(fAccepted.accepted, true);
  assert.equal(reviewCalls, 2);
});
