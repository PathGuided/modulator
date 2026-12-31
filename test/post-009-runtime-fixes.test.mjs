import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeExpectedOutputFormat,
  citesSource,
  createPiAdapter,
  createPiHookController,
  explainSourceCitationFailure,
} from '../src/adapters/pi/index.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  auditCommand,
  extractVerificationCommandFacts,
  evaluateReconstructedObligationGate,
  formatObligationEvidenceAuditBlock,
  reconstructVerificationLedger,
} from '../src/junior-protocol.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p009-')));
  const cwd = join(root, 'repo');
  const scratchDir = join(root, 'scratch');
  const stateDir = join(root, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);

  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });

  return { root, cwd, scratchDir, stateDir, write };
}

function buildController(
  cwd,
  scratchDir,
  stateDir,
  { model = 'meta/muse-ember-1.1', disabledRules = [], reviewRunner = null, studyHooks = null, getSpecText = null } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-009-test',
    disabledRules,
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
    disabledRules,
    ...(getSpecText ? { getSpecText } : {}),
    ...(studyHooks
      ? {
          onEvent: studyHooks.onEvent,
          onFirstFinishAttempt: studyHooks.onFirstFinishAttempt,
          onFinishResult: studyHooks.onFinishResult,
        }
      : {}),
  });
  return { controller, adapter, engine };
}

function buildTabularExplainBlock(idx, trailingBug = true) {
  const close = trailingBug ? ']})' : ']}';
  return [
    `EXPLAIN (POLICY, FORMAT JSON) SELECT * FROM tbl_${idx};`,
    '                        QUERY PLAN                        ',
    '----------------------------------------------------------',
    ' [                                                       +',
    '   {                                                     +',
    `     "Plan": { "Node Type": "Seq Scan", "Index": ${idx} },+`,
    `     "Policy": {"active": true, "violations": [${close}+`,
    '   }                                                     +',
    ' ]',
    '(1 row)',
    '',
  ].join('\n');
}

test('Priority 1 (PostgreSQL ]}) expected-output format parser): catches all 9 malformed payloads, accepts all 9 corrected twins, ignores deliberately invalid fixtures and untouched baseline blocks, and requires a producer-verified rerun', async (t) => {
  assert.equal(isGuardEnabled('expected-output-format-validity', { model: 'meta/muse-ember-1.1' }), true);
  assert.equal(isGuardEnabled('expected-output-format-validity', { model: 'deepseek/deepseek-flash' }), true);

  // Pre-existing untouched baseline block in `legacy.out` + deliberately invalid fixtures must be ignored
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/test/regress/expected/legacy.out': [
      'EXPLAIN (FORMAT JSON) SELECT 1;',
      '   QUERY PLAN   ',
      '----------------',
      ' [{"untouched": 1})]',
      '(1 row)',
      '',
    ].join('\n'),
    'src/emitter.mjs': 'export function emitJson() { return "[{\\"ok\\": true})]"; }\n',
  });

  // Add 9 malformed blocks in `policy_budget.out` + 1 plain non-JSON table + 1 ERROR block + 2 deliberately invalid fixtures
  const nineBrokenBlocks = Array.from({ length: 9 }, (_, i) => buildTabularExplainBlock(i + 1, true)).join('\n');
  const nonJsonAndErrorBlocks = [
    'SELECT * FROM pg_policy_status();',
    ' active | local_budgets ',
    '--------+---------------',
    ' f      | {}',
    '(1 row)',
    '',
    '-- malformed JSON syntax error check',
    'EXPLAIN (FORMAT JSON) SELECT bad;',
    '   QUERY PLAN   ',
    '----------------',
    'ERROR:  invalid input syntax',
    '',
  ].join('\n');

  write('src/test/regress/expected/policy_budget.out', `${nonJsonAndErrorBlocks}\n${nineBrokenBlocks}`);
  write('src/test/regress/expected/invalid_payload.json', '{ broken json on purpose ');
  write(
    'tests/__snapshots__/explain.test.ts.snap',
    [
      'exports[`CanonicalJSON rejects invalid malformed input 1`] = `"{not json"` ;',
      'exports[`plain text banner 1`] = `hello {not json` ;',
    ].join('\n'),
  );
  // Touch only a harmless trailing comment on `legacy.out` so its untouched baseline block stays out of diff ranges
  write(
    'src/test/regress/expected/legacy.out',
    `${readFileSync(join(cwd, 'src/test/regress/expected/legacy.out'), 'utf8')}-- trailing comment\n`,
  );

  const brokenSnap = analyzeExpectedOutputFormat({ cwd });
  assert.equal(brokenSnap.triggered, true);
  assert.equal(brokenSnap.failureCount, 9);
  assert.equal(brokenSnap.validPayloadsChecked, 0);
  assert.ok(brokenSnap.failures.every((f) => f.path === 'src/test/regress/expected/policy_budget.out'));

  // Corrected twins: removing only the stray `)` makes all 9 payloads parse cleanly!
  const nineValidBlocks = Array.from({ length: 9 }, (_, i) => buildTabularExplainBlock(i + 1, false)).join('\n');
  write('src/test/regress/expected/policy_budget.out', `${nonJsonAndErrorBlocks}\n${nineValidBlocks}`);
  const validSnap = analyzeExpectedOutputFormat({ cwd });
  assert.equal(validSnap.triggered, false);
  assert.equal(validSnap.failureCount, 0);
  assert.equal(validSnap.validPayloadsChecked, 9);

  // End-to-end standalone first-green note + producer-fix verification check:
  // Hand-editing ONLY the golden file after a parse failure without re-running tests holds finish!
  const otherFirstGreen = [
    'test-setup-weakening-audit',
    'falsification-contract-audit',
    'representation-consumer-sweep',
    'context-variation-falsification',
    'convergent-path-agreement',
    'snapshot-rollback-fidelity',
    'evaluator-registration-parity',
    'recursion-cutoff-audit',
    'rothermel-verify',
  ];
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: otherFirstGreen,
  });
  await controller.onSessionStart(
    { session_id: 'eof-e2e', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );

  const badOut = buildTabularExplainBlock(1, true);
  const e1 = { toolName: 'write', toolCallId: 'eof-w1', input: { path: 'src/test/regress/expected/policy_budget.out', content: badOut } };
  await controller.onToolCall(e1);
  write('src/test/regress/expected/policy_budget.out', badOut);
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // Self-confirming test run passes against malformed golden output -> standalone first-green warning fires!
  const t1 = { toolName: 'bash', toolCallId: 'eof-t1', input: { command: 'node --test' } };
  await controller.onToolCall(t1);
  const res1 = await controller.onToolResult({
    ...t1,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ regress (2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const notes1 = (res1?.content ?? []).map((c) => c.text).join('\n');
  assert.match(notes1, /expected-output-format-validity/);

  // Attempt finish while golden output is still malformed -> held before review!
  const d1 = { toolName: 'bash', toolCallId: 'eof-d1', input: { command: 'git diff' } };
  await controller.onToolCall(d1);
  await controller.onToolResult({ ...d1, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  const holdMalformed = await controller.onFinishAttempt({ summary: 'Malformed golden' });
  assert.equal(holdMalformed.accepted, false);
  assert.equal(holdMalformed.hold, 'expected_output_format');
  assert.match(holdMalformed.reason, /Fix the producer\/emitter code/);

  // Builder lazily hand-edits ONLY `policy_budget.out` without fixing producer + re-running tests -> held!
  const goodOut = buildTabularExplainBlock(1, false);
  const e2 = { toolName: 'write', toolCallId: 'eof-w2', input: { path: 'src/test/regress/expected/policy_budget.out', content: goodOut } };
  await controller.onToolCall(e2);
  write('src/test/regress/expected/policy_budget.out', goodOut);
  await controller.onToolResult({ ...e2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const inspect = { ...d1, toolCallId: 'eof-inspect' };
  await controller.onToolCall(inspect);
  await controller.onToolResult({ ...inspect, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  const holdHandEdit = await controller.onFinishAttempt({ summary: 'Hand-edited golden without test rerun' });
  assert.equal(holdHandEdit.accepted, false);
  assert.equal(holdHandEdit.hold, 'expected_output_format');
  assert.match(holdHandEdit.reason, /no passing test run has verified the producer/);

  // Builder fixes producer `src/emitter.mjs`, re-runs test suite cleanly, reads diff, and finishes -> accepted!
  const fixedProducer = 'export function emitJson() { return "[{\\"ok\\": true}]"; }\n';
  const e3 = { toolName: 'write', toolCallId: 'eof-w3', input: { path: 'src/emitter.mjs', content: fixedProducer } };
  await controller.onToolCall(e3);
  write('src/emitter.mjs', fixedProducer);
  await controller.onToolResult({ ...e3, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const t2 = { toolName: 'bash', toolCallId: 'eof-t2', input: { command: 'node --test' } };
  await controller.onToolCall(t2);
  await controller.onToolResult({
    ...t2,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ regress (2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });

  const d2 = { toolName: 'bash', toolCallId: 'eof-d2', input: { command: 'git diff' } };
  await controller.onToolCall(d2);
  await controller.onToolResult({ ...d2, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  const accepted = await controller.onFinishAttempt({ summary: 'Producer fixed and verified' });
  assert.equal(accepted.accepted, true);
});

// node --test --test-name-pattern='golden edits|provider facts|recursive race' test/post-009-runtime-fixes.test.mjs
test('golden edits include nested JSON and deletion-only changes, excluding adjacent snapshots', t => {
  const { cwd, write } = makeRepo(t, {
    'expected/api/response.json': '{\n  "ok": true\n}\n',
    'view.snap': 'exports[`json response`] = `{broken}`;\n',
  });
  write('expected/api/response.json', '{\n  "ok": true\n');
  write('golden/api/response.json', '{"ok": true}\n');
  write('view.snap', 'exports[`json response`] = `{broken}`;\nexports[`json update`] = `[1]`;\n');
  const result = analyzeExpectedOutputFormat({ cwd });
  assert.deepEqual(result.failures.map(f => f.path), ['expected/api/response.json']);
  assert.equal(result.validPayloadsChecked, 2);
});

test('provider facts omit opaque arguments and unfiltered selectors', () => {
  for (const command of [
    'go test ./pkg -args -token privateValue',
    'go test ./pkg --custom-token privateValue',
    'go test ./pkg -run "privateValue with spaces"',
    'pytest --custom-token privateValue/file tests/test_api.py',
    'node --test -x privateValue',
    'python -m unittest --custom-token privateValue',
    'mix test --token privateValue',
    'ctest --token privateValue',
  ]) {
    assert.doesNotMatch(auditCommand(command), /privateValue/, command);
    assert.doesNotMatch(JSON.stringify(extractVerificationCommandFacts(command)), /privateValue/, command);
  }
  assert.equal(auditCommand('go test -race ./pkg -args -token privateValue'), 'go test | targets=./pkg | modes=race');
});

test('recursive race evidence covers the module root only from the checkout root', () => {
  const gaps = command => reconstructVerificationLedger({
    initialMatrixRows: [{ id: 'R', verification_command: 'go test -race .', edge_or_fault_cases: ['queue'] }],
    specText: 'Support queue updates.',
    passingCommandsSinceLastEdit: [command],
  }).unsatisfiedModeScopeObligations.map(gap => gap.packageScope);
  assert.deepEqual(gaps('go test .'), ['.']);
  assert.deepEqual(gaps('cd pkg && go test -race ./...'), ['.']);
  assert.deepEqual(gaps('go test -race ./...'), []);
});

test('Priority 2 & Section 5 (Kubernetes -race scope & structured command facts): separates non-race scheduler + race subpackage from race scheduler, honors covering wildcards, rejects empty/skipped selectors, avoids broad reruns, and redacts secrets', async (t) => {
  // 1. Structured command fact extraction & redaction
  assert.equal(
    auditCommand('GOPROXY=off GOTOOLCHAIN=local go test -mod=vendor ./pkg/scheduler/ -count=1 -run "TestExplain|TestPolicy"'),
    'go test | targets=./pkg/scheduler/ | selectors=run=TestExplain|TestPolicy',
  );
  assert.equal(
    auditCommand('GOTOOLCHAIN=local go test -race -count=1 -skip TestFlaky ./modules/caddyhttp'),
    'go test | targets=./modules/caddyhttp | modes=race | selectors=skip=TestFlaky',
  );
  assert.equal(
    auditCommand('PATH="$HOME/.cargo/bin:$PATH" CARGO_NET_OFFLINE=true cargo test --offline -p oxc_parser --lib --test node_ids'),
    'cargo test | targets=oxc_parser test:node_ids | modes=lib',
  );
  assert.equal(
    auditCommand('PYTHONPATH=/work .venv/bin/python tests/runtests.py policyprobe -v 1 (21 tests OK)'),
    'django runtests.py | targets=policyprobe',
  );
  assert.equal(
    auditCommand('make -C src/test/regress check (All 230 tests passed)'),
    'make check | targets=src/test/regress',
  );
  // Strict redaction of env values, unknown --option values, and arbitrary shell commands
  assert.doesNotMatch(auditCommand('EXAMPLE=privateValue npx tsc --noEmit'), /privateValue/);
  assert.doesNotMatch(auditCommand('API_TOKEN=superSecret pytest --custom-token hiddenSecret tests/test_api.py -q'), /superSecret|hiddenSecret/);
  assert.equal(auditCommand('curl -H "Authorization: Bearer secret" https://example.com'), '[command omitted]');
  assert.equal(auditCommand('python3 -c "import os; print(os.environ)"'), '[command omitted]');

  // 2. Planned `(package × detector-mode)` gap check on a multi-package Go repo with an untouched subpackage
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'go.mod': 'module example.com/k8s\n\ngo 1.22\n',
    'pkg/scheduler/queue.go': 'package scheduler\nfunc Promote() int { return 1 }\n',
    'pkg/scheduler/policy_explain_test.go': 'package scheduler\nimport "testing"\n// concurrent wakeup and explain\nfunc TestExplain(t *testing.T) {}\nfunc TestPolicyQueue(t *testing.T) {}\n',
    'pkg/scheduler/policy/engine.go': 'package policy\nfunc Evaluate() bool { return true }\n',
    'pkg/scheduler/policy/policy_test.go': 'package policy\nimport "testing"\n// concurrent reserve and unreserve\nfunc TestPolicy(t *testing.T) {}\n',
    'pkg/scheduler/untouched_plugin/plugin.go': 'package untouched_plugin\nfunc Name() string { return "noop" }\n',
    'pkg/scheduler/untouched_plugin/plugin_test.go': 'package untouched_plugin\nimport "testing"\nfunc TestNoop(t *testing.T) {}\n',
  });

  const matrixRows = [
    {
      id: 'R3',
      clause: 'Placement and budget checks thread-safe under -race',
      edge_or_fault_cases: ['concurrent reserve and unreserve'],
      planned_test_file: 'pkg/scheduler/policy/policy_test.go',
      verification_command: 'GOPROXY=off go test -mod=vendor ./pkg/scheduler/... -run "TestPolicy" -count=1 -race',
    },
    {
      id: 'R7',
      clause: 'ExplainSchedule and queue promotion race-clean',
      edge_or_fault_cases: ['concurrent wakeup and explain'],
      planned_test_file: 'pkg/scheduler/policy_explain_test.go',
      verification_command: 'GOPROXY=off go test -mod=vendor ./pkg/scheduler/ -run "TestExplain" -count=1 -race',
    },
  ];
  const editedPaths = ['pkg/scheduler/queue.go', 'pkg/scheduler/policy_explain_test.go', 'pkg/scheduler/policy/engine.go', 'pkg/scheduler/policy/policy_test.go'];
  const specText = 'All concurrent scheduler and policy paths must pass `go test -race`.';

  // Case A: ordinary `pkg/scheduler/` (no `-race`) + `-race` only on `pkg/scheduler/policy/` -> flags `./pkg/scheduler/` ONLY (no broad untouched_plugin demand!)
  const splitCmds = [
    'GOPROXY=off go test ./pkg/scheduler/ -count=1 -run "TestExplain|TestPolicyQueue"',
    'GOPROXY=off go test ./pkg/scheduler/policy/ -count=1 -race',
  ];
  const gapLedger = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: splitCmds,
    passingCommandsSinceLastEdit: splitCmds,
    editedPaths,
    specText,
    patchRevision: 'sha256:abc123',
  });
  assert.equal(gapLedger.unsatisfiedModeScopeObligations.length, 1);
  assert.equal(gapLedger.unsatisfiedModeScopeObligations[0].packageScope, 'pkg/scheduler');
  assert.equal(gapLedger.unsatisfiedModeScopeObligations[0].ranWithoutMode, true);
  assert.deepEqual(gapLedger.unsatisfiedModeScopeObligations[0].modeOnlyPackages, ['./pkg/scheduler/policy/']);

  const gateGap = evaluateReconstructedObligationGate(gapLedger, { hasEditedFile: true });
  assert.equal(gateGap.ok, false);
  assert.match(gateGap.reason, /-race verification on \.\/pkg\/scheduler\//);
  assert.doesNotMatch(gateGap.reason, /untouched_plugin/);

  const auditText = formatObligationEvidenceAuditBlock(gapLedger, { cwd });
  assert.match(auditText, /revision: sha256:abc123/);
  assert.match(auditText, /PLANNED EXECUTION MODE \/ PACKAGE SCOPE GAP:.*-race on \.\/pkg\/scheduler\//);

  // Case B: skipped or empty selectors (`-count=0`, `-run '^$'`, `-run 'TestDoesNotExist'`, `-skip 'TestExplain|TestPolicyQueue'`) MUST NOT clear the gap!
  for (const bogusCmd of [
    'go test -race -count=0 ./pkg/scheduler/',
    'go test -race -c ./pkg/scheduler/',
    'go test -race ./pkg/scheduler/ -list .',
    'go test ./pkg/scheduler/ -args -race',
    'cd pkg/scheduler/policy && go test -race ./...',
    'go test -race ./pkg/scheduler/ -run "^$"',
    'go test -race ./pkg/scheduler/ -run "TestDoesNotExist"',
    'go test -race ./pkg/scheduler/ -skip "TestExplain|TestPolicyQueue"',
    'go test -race -race=false ./pkg/scheduler/',
  ]) {
    const stillMissing = reconstructVerificationLedger({
      initialMatrixRows: matrixRows,
      cwd,
      passingCommands: [...splitCmds, bogusCmd],
      passingCommandsSinceLastEdit: [...splitCmds, bogusCmd],
      editedPaths,
      specText,
    });
    assert.equal(
      stillMissing.unsatisfiedModeScopeObligations.length,
      1,
      `Expected ${bogusCmd} NOT to satisfy -race on pkg/scheduler`,
    );
  }

  // Case C: targeted `-race` on `./pkg/scheduler/` (`-run 'TestExplain'`) clears WITHOUT needing untouched_plugin!
  const targetedRaceCmds = [
    ...splitCmds,
    'GOPROXY=off go test ./pkg/scheduler/ -count=1 -run "TestExplain" -race',
  ];
  const targetedClean = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: targetedRaceCmds,
    passingCommandsSinceLastEdit: targetedRaceCmds,
    editedPaths,
    specText,
  });
  assert.equal(targetedClean.unsatisfiedModeScopeObligations.length, 0);
  assert.equal(evaluateReconstructedObligationGate(targetedClean, { hasEditedFile: true }).ok, true);

  // Case D: covering recursive wildcard `go test -race ./pkg/scheduler/...` ALSO clears both packages!
  const wildcardClean = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: ['GOPROXY=off go test -race -count=1 ./pkg/scheduler/...'],
    passingCommandsSinceLastEdit: ['GOPROXY=off go test -race -count=1 ./pkg/scheduler/...'],
    editedPaths,
    specText,
  });
  assert.equal(wildcardClean.unsatisfiedModeScopeObligations.length, 0);

  // Case E: in `pi-hooks`, a `go test -race ./pkg/scheduler/ -run TestNothing` run that outputs `testing: warning: no tests to run`
  // is NOT recorded in `passingCommandsSinceLastEdit`, so the 1-shot pre-review `planned_mode_scope` hold still fires!
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    getSpecText: () => specText,
  });
  await controller.onSessionStart(
    { session_id: 'k8s-mode-e2e', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );
  const editCall = { toolName: 'write', toolCallId: 'k8s-w1', input: { path: 'pkg/scheduler/queue.go', content: 'package scheduler\nfunc Promote() int { return 2 }\n' } };
  await controller.onToolCall(editCall);
  write('pkg/scheduler/queue.go', editCall.input.content);
  await controller.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  for (const [id, cmd, out] of [
    ['k8s-t1', 'go test ./pkg/scheduler/ -count=1', 'ok  \texample.com/k8s/pkg/scheduler\t0.02s\n'],
    ['k8s-t2', 'go test -race ./pkg/scheduler/policy/ -count=1', 'ok  \texample.com/k8s/pkg/scheduler/policy\t0.03s\n'],
    ['k8s-t3', 'go test -race ./pkg/scheduler/ -run TestNothing', 'testing: warning: no tests to run\nPASS\nok  \texample.com/k8s/pkg/scheduler\t0.01s\n'],
    ['k8s-d1', 'git diff', 'diff --git a/pkg/scheduler/queue.go b/pkg/scheduler/queue.go\n'],
  ]) {
    const call = { toolName: 'bash', toolCallId: id, input: { command: cmd } };
    await controller.onToolCall(call);
    await controller.onToolResult({ ...call, isError: false, exitCode: 0, content: [{ type: 'text', text: out }] });
  }

  const fresh = controller.getState().verificationEvidence.passingCommandsSinceLastEdit;
  assert.ok(!fresh.includes('go test -race ./pkg/scheduler/ -run TestNothing'));
  assert.ok(fresh.includes('go test -race ./pkg/scheduler/policy/ -count=1'));

  const modeHeld = await controller.onFinishAttempt({ summary: 'Ready', matrix_rows: matrixRows });
  assert.equal(modeHeld.accepted, false);
  assert.equal(modeHeld.hold, 'planned_mode_scope');
  assert.match(modeHeld.reason, /-race verification on \.\/pkg\/scheduler\//);
});

test('Section 4 (PostgreSQL T341-T343 review citation diagnostics & terminal record deduplication): keeps citesSource exact, explains unquoted -- commentary on near-line and exact citations while rejecting wrong citations, and deduplicates terminal stopped records', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'src/backend/utils/misc/policy_budget.c': [
      '/* line 1 */',
      'static void count_joins(PolicyCtx *ctx, int n) {',
      '    if (n > 1)',
      '        ctx->m->joins += n - 1;',
      '}',
    ].join('\n'),
  });

  // Line 4 on disk is `        ctx->m->joins += n - 1;`.
  // 1. Exact source validation remains strict: unquoted `-- explanation` MUST NOT pass `citesSource`!
  const unquotedNearLine =
    'src/backend/utils/misc/policy_budget.c:3: ctx->m->joins += n - 1; -- For UPDATE/DELETE target relation is in jointree->fromlist';
  assert.equal(citesSource(cwd, unquotedNearLine), false);

  // 2. `explainSourceCitationFailure` recognizes that the code prefix matches line 4 (within ±maxDrift of line 3!)
  const explainedNear = explainSourceCitationFailure(cwd, unquotedNearLine, { number: 1 });
  assert.equal(explainedNear.reason, 'trailing_commentary');
  assert.match(explainedNear.message, /Finding 1: put only the exact source fragment in evidence/);
  assert.match(explainedNear.message, /move your explanation after "--" into notes/);

  // 3. Exact source alone (or backtick-quoted source) passes `citesSource` at both line 3 (near-line) and line 4!
  assert.equal(citesSource(cwd, 'src/backend/utils/misc/policy_budget.c:3: ctx->m->joins += n - 1;'), true);
  assert.equal(citesSource(cwd, 'src/backend/utils/misc/policy_budget.c:4: `ctx->m->joins += n - 1;` -- explanation'), true);

  // 4. Genuinely wrong citation with `--` commentary does NOT get trailing_commentary hint and stays rejected!
  const genuinelyWrong =
    'src/backend/utils/misc/policy_budget.c:3: ctx->m->joins += 999; -- claiming something absent from disk';
  assert.equal(citesSource(cwd, genuinelyWrong), false);
  const explainedWrong = explainSourceCitationFailure(cwd, genuinelyWrong, { number: 1 });
  assert.equal(explainedWrong.reason, 'mismatch');
  assert.match(explainedWrong.message, /cite a repository-relative path, line number and at least 8 exact characters/);

  // 5. End-to-end Pi hook + study telemetry replay of T341 -> T343:
  //    - T341: unquoted `--` citation gets actionable `put only the exact source fragment in evidence` guidance;
  //    - T343: genuinely wrong citation stops the build with Finding 1 STILL open, and `modulator_complete_build`
  //      followed immediately by `onAgentBeforeSettle` on the same turn & revision writes ONLY ONE terminal record in `ab-build.jsonl`!
  const study = piStudyOptions({
    stateDir,
    cwd,
    env: { PI_MODULATOR_AB_STAGE: 'build' },
  });
  study.activated();

  const { controller } = buildController(cwd, scratchDir, stateDir, {
    studyHooks: study.hooks,
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'src/backend/utils/misc/policy_budget.c',
          line: 4,
          summary: 'UPDATE/DELETE missing +1 target join',
          evidence: 'ctx->m->joins += n - 1;',
          correction: 'Add +1 for UPDATE and DELETE.',
        },
      ],
    }),
  });

  await controller.onSessionStart(
    { session_id: 'pg-t341-e2e', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );
  await controller.onTurnStart({ turnCallCount: 1 }, { cwd });

  const editCall = {
    toolName: 'write',
    toolCallId: 'pg-e1',
    input: {
      path: 'src/backend/utils/misc/policy_budget.c',
      content: [
        '/* updated header */',
        'static void count_joins(PolicyCtx *ctx, int n) {',
        '    if (n > 1)',
        '        ctx->m->joins += n - 1;',
        '}',
      ].join('\n'),
    },
  };
  await controller.onToolCall(editCall);
  write('src/backend/utils/misc/policy_budget.c', editCall.input.content);
  await controller.onToolResult({ ...editCall, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const testCall = { toolName: 'bash', toolCallId: 'pg-t1', input: { command: 'node --test' } };
  await controller.onToolCall(testCall);
  await controller.onToolResult({
    ...testCall,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ joins (1ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });

  const diffCall = { toolName: 'bash', toolCallId: 'pg-d1', input: { command: 'git diff' } };
  await controller.onToolCall(diffCall);
  await controller.onToolResult({ ...diffCall, isError: false, exitCode: 0, content: [{ type: 'text', text: 'diff' }] });

  // Review 1 returns needs-fix with Finding 1
  const r1 = await controller.onFinishAttempt({ summary: 'Initial finish' });
  assert.equal(r1.accepted, false);
  assert.equal(r1.reviewResult?.verdict, 'needs-fix');

  // Turn 2 (T341 analog): builder disputes Finding 1 with unquoted `--` commentary -> refused once with specific guidance!
  await controller.onTurnStart({ turnCallCount: 1 }, { cwd });
  const t341 = await controller.onFinishAttempt({
    summary: 'Disputing F1 with unquoted prose',
    rejected_findings: [{ finding: 1, evidence: unquotedNearLine }],
  });
  assert.equal(t341.accepted, false);
  assert.equal(t341.stopped ?? false, false);
  assert.deepEqual(t341.openFindings, [1]);
  assert.match(t341.reason, /put only the exact source fragment in evidence/);

  // Turn 3 (T343 analog): builder submits a genuinely wrong citation -> stops with Finding 1 STILL open,
  // and subsequent `onAgentBeforeSettle` on the same turn & revision produces NO duplicate terminal record!
  await controller.onTurnStart({ turnCallCount: 1 }, { cwd });
  const t343 = await controller.onFinishAttempt({
    summary: 'Disputing F1 with wrong source',
    rejected_findings: [{ finding: 1, evidence: genuinelyWrong }],
  });
  assert.equal(t343.accepted, false);
  assert.equal(t343.stopped, true);
  assert.deepEqual(t343.openFindings, [1]);

  await controller.onAgentBeforeSettle({ outcome: 'settled', entries: [] }, { cwd });

  const abRows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const stoppedRows = abRows.filter((row) => row.type === 'finish' && row.stopped === true);
  assert.equal(stoppedRows.length, 1, `Expected exactly 1 deduplicated stopped terminal record, got ${stoppedRows.length}`);
});
