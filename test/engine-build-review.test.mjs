import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createModulatorSession } from '../src/engine.mjs';
import { checkProtocolArtifact } from '../src/junior-protocol.mjs';

const DEEPSEEK_PROFILE = JSON.parse(
  readFileSync(new URL('../profiles/deepseek-official-v2.profile.json', import.meta.url), 'utf8'),
);

function makeTempDir(prefix = 'pi-mod-br-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeComplexSpec() {
  return {
    path: '.modulator/specs/cache/spec.md',
    title: 'TTL Cache Engine',
    charCount: 5200,
    requirementCount: 6,
    requirements: Array.from({ length: 6 }, (_, i) => ({
      id: `REQ-${i + 1}`,
      title: `Requirement ${i + 1}`,
      body: `Detailed behavioral clause ${i + 1}`,
    })),
    targetFiles: ['src/cache.mjs', 'test/cache.test.mjs'],
    verifyCommands: ['node --test test/cache.test.mjs'],
    difficulty: 'hard',
  };
}

function makeValidMatrixPayload() {
  return JSON.stringify({
    requirements: [
      { id: 'REQ-1', clause: 'Store entries with explicit TTL expiry', edge_or_fault_cases: ['ttl <= 0 rejects'], planned_test_file: 'test/cache.test.mjs' },
      { id: 'REQ-2', clause: 'Evict expired entries before returning', edge_or_fault_cases: ['exact boundary expiry'], planned_test_file: 'test/cache.test.mjs' },
      { id: 'REQ-3', clause: 'Enforce maxEntries LRU eviction cap', edge_or_fault_cases: ['exact N vs N+1 eviction'], planned_test_file: 'test/cache.test.mjs' },
    ],
  });
}

function makeValidCertificationPayload() {
  return JSON.stringify({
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
}

test('build task-contract mode: Turn-0 contract, junior_protocol pre-edit matrix block, artifact isolation, Done-Done gate & refusal cap', () => {
  const cwd = makeTempDir('pi-mod-build-cwd-');
  const scratchDir = makeTempDir('pi-mod-build-scratch-');
  try {
    mkdirSync(join(cwd, 'src'), { recursive: true });
    mkdirSync(join(cwd, 'test'), { recursive: true });
    writeFileSync(join(cwd, 'src/cache.mjs'), 'export class Cache {}\n');

    // Small spec does NOT trigger junior_protocol_gate pre-edit block
    const smallSession = createModulatorSession({
      cwd,
      scratchDir,
      role: 'build',
      profile: DEEPSEEK_PROFILE,
      spec: { path: 'spec.md', title: 'Small fix', charCount: 900, requirementCount: 2, difficulty: 'easy', targetFiles: ['src/cache.mjs'], verifyCommands: [] },
    });
    assert.ok(smallSession.systemSections().modulator_build_contract);
    const smallCall = smallSession.toolCall('edit', { path: 'src/cache.mjs', edits: [{ oldText: 'Cache', newText: 'FastCache' }] });
    assert.equal(smallCall.block, undefined);

    // Complex spec DOES trigger junior_protocol_gate pre-edit block on production edits
    const session = createModulatorSession({
      cwd,
      scratchDir,
      role: 'build',
      profile: DEEPSEEK_PROFILE,
      spec: makeComplexSpec(),
    });

    assert.ok(session.systemSections().modulator_build_contract.includes('modulator_complete_build'));
    const turn1 = session.turn1Message();
    assert.ok(turn1 && turn1.length <= 480);

    // 1. Production file edit before matrix -> BLOCKED
    session.startTurn();
    const blockedEdit = session.toolCall('edit', { path: 'src/cache.mjs', edits: [{ oldText: 'Cache', newText: 'TtlCache' }] });
    assert.ok(blockedEdit.block?.reason.includes('Requirements-to-Test Matrix'));

    // Test file edit is allowed even before matrix
    const testEdit = session.toolCall('write', { path: 'test/cache.test.mjs', content: '// test\n' });
    assert.equal(testEdit.block, undefined);

    // 2. Record valid matrix artifact strictly outside cwd in scratchDir
    const matRes = session.recordArtifact({ kind: 'matrix', payload: makeValidMatrixPayload() });
    assert.equal(matRes.ok, true);
    assert.ok(matRes.path.startsWith(scratchDir), 'artifact must live inside scratchDir, outside git checkout');
    assert.ok(existsSync(matRes.path));
    assert.equal(existsSync(join(cwd, 'junior-protocol')), false);

    // Now production edit succeeds!
    const allowedEdit = session.toolCall('edit', { path: 'src/cache.mjs', edits: [{ oldText: 'Cache', newText: 'TtlCache' }] });
    assert.equal(allowedEdit.block, undefined);
    session.toolResult({ toolName: 'edit', input: { path: 'src/cache.mjs' }, content: 'ok', isError: false });

    // 3. Premature completion without certification/tests -> refused ONCE
    const refuse1 = session.evaluateBuildCompletion({ summary: 'done', tests_run: [] });
    assert.equal(refuse1.ok, false);
    assert.ok(refuse1.refusal.includes('done-done') || refuse1.refusal.includes('Done-Done') || refuse1.refusal.includes('certification'));

    // 4. Shared completion refusals cap (1) guarantees 2nd call never deadlocks
    const accept2 = session.evaluateBuildCompletion({ summary: 'done', tests_run: ['node --test'] });
    assert.equal(accept2.ok, true);
    assert.equal(session.summary().completed, true);

    // beforeSettle stays silent after completion
    assert.equal(session.beforeSettle().nudge, undefined);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(scratchDir, { recursive: true, force: true });
  }
});

test('build task-contract mode: happy path with Markdown matrix, certification, test file, and green run passes on 1st attempt', () => {
  const cwd = makeTempDir('pi-mod-happy-cwd-');
  const scratchDir = makeTempDir('pi-mod-happy-scratch-');
  try {
    const session = createModulatorSession({
      cwd,
      scratchDir,
      role: 'build',
      profile: DEEPSEEK_PROFILE,
      spec: makeComplexSpec(),
    });

    // Markdown table payload works seamlessly for modulator_artifact({ kind: 'matrix', ... })
    const mdMatrix = [
      '| ID | Clause | Edge Cases | Test File |',
      '| --- | --- | --- | --- |',
      '| REQ-1 | Store entries with explicit TTL expiry | ttl <= 0 rejects | test/cache.test.mjs |',
      '| REQ-2 | Evict expired entries before returning | exact boundary expiry | test/cache.test.mjs |',
      '| REQ-3 | Enforce maxEntries LRU eviction cap | exact N vs N+1 | test/cache.test.mjs |',
    ].join('\n');
    const matRes = session.recordArtifact({ kind: 'matrix', payload: mdMatrix });
    assert.equal(matRes.ok, true);

    session.startTurn();
    assert.equal(session.toolCall('write', { path: 'src/cache.mjs', content: 'export const ok = true;\n' }).block, undefined);
    session.toolResult({ toolName: 'write', input: { path: 'src/cache.mjs', content: 'export const ok = true;\n' }, content: 'ok', isError: false });
    session.toolResult({ toolName: 'write', input: { path: 'test/cache.test.mjs', content: 'export {};\n' }, content: 'ok', isError: false });
    session.toolResult({ toolName: 'bash', input: { command: 'node --test test/cache.test.mjs' }, content: 'pass 3\nfail 0', isError: false });

    const certRes = session.recordArtifact({ kind: 'certification', payload: makeValidCertificationPayload() });
    assert.equal(certRes.ok, true);

    // beforeSettle nudges at most once before completion
    const settle1 = session.beforeSettle();
    assert.ok(settle1.nudge?.includes('modulator_complete_build'));
    const settle2 = session.beforeSettle();
    assert.equal(settle2.nudge, undefined);

    const complete = session.evaluateBuildCompletion({
      summary: 'Implemented TTL cache with full tests',
      tests_run: ['node --test test/cache.test.mjs'],
    });
    assert.equal(complete.ok, true);
    assert.equal(session.summary().completed, true);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
    rmSync(scratchDir, { recursive: true, force: true });
  }
});

test('build completion gates: green_checkpoint_guard regression, cold_diff_audit, and verification_gate (blackbox/mutant)', () => {
  const cwd = makeTempDir('pi-mod-gates-');
  try {
    execFileSync('git', ['init', '-q'], { cwd });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd });
    mkdirSync(join(cwd, 'src'), { recursive: true });
    writeFileSync(join(cwd, 'src/a.mjs'), 'export const a = 1;\n');
    execFileSync('git', ['add', '-A'], { cwd });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd });

    // 1. Green checkpoint completion refusal when currently regressed
    const greenProfile = {
      schema_version: 'pathguided-modulator-profile/v1',
      profile_id: 'green-only',
      version: '1.0.0',
      composition: { max_turn0_tokens: 350, max_nudges_per_turn: 2, shared_completion_refusals: 1 },
      rules: [
        {
          id: 'keep_best_green_checkpoint',
          primitive: 'green_checkpoint_guard',
          role: 'build',
          mode: 'ambient',
          priority: 87,
          max_doses: 2,
          cooldown_turns: 0,
          params: { min_regressed_cycles: 2 },
          templates: {
            completion_reason: 'Regressed from green {{green_tree_sha}}.',
            completion_remedy: 'Restore or fix before completing.',
          },
        },
      ],
    };
    const gs = createModulatorSession({ cwd, role: 'build', profile: greenProfile });
    gs.startTurn();
    gs.toolResult({ toolName: 'bash', input: { command: 'node --test' }, content: 'ok 1', isError: false });
    gs.toolResult({ toolName: 'edit', input: { path: 'src/a.mjs' }, content: 'ok', isError: false });
    gs.toolResult({ toolName: 'bash', input: { command: 'node --test' }, content: 'AssertionError: failed', isError: true });
    const gRefuse = gs.evaluateBuildCompletion({ summary: 'done' });
    assert.equal(gRefuse.ok, false);
    assert.ok(gRefuse.refusal.includes('Regressed from green'));

    // 2. cold_diff_audit + verification_gate (blackbox_contract)
    const verifyProfile = {
      schema_version: 'pathguided-modulator-profile/v1',
      profile_id: 'verify-only',
      version: '1.0.0',
      composition: { max_turn0_tokens: 350, max_nudges_per_turn: 2, shared_completion_refusals: 1 },
      rules: [
        {
          id: 'audit_own_diff_cold',
          primitive: 'cold_diff_audit',
          role: 'build',
          mode: 'task_contract',
          priority: 85,
          max_doses: 1,
          cooldown_turns: 0,
          params: { min_changed_lines: 5 },
          templates: {
            nudge: '[cold-diff] Inspect {{changed_lines}} changed lines.',
            completion_refusal: 'Audit {{changed_lines}} lines via git diff first.',
          },
        },
        {
          id: 'verify_blackbox_contract',
          primitive: 'verification_gate',
          role: 'build',
          mode: 'task_contract',
          priority: 80,
          max_doses: 1,
          cooldown_turns: 0,
          params: { kind: 'blackbox_contract' },
          templates: { completion_refusal: 'Run an external black-box probe first.' },
        },
      ],
    };
    writeFileSync(join(cwd, 'src/a.mjs'), Array.from({ length: 12 }, (_, i) => `export const x${i} = ${i};`).join('\n') + '\n');
    const vs = createModulatorSession({ cwd, role: 'build', profile: verifyProfile });
    vs.startTurn();
    vs.toolResult({ toolName: 'edit', input: { path: 'src/a.mjs' }, content: 'ok', isError: false });
    const firstGreen = vs.toolResult({ toolName: 'bash', input: { command: 'node --test' }, content: 'ok 1', isError: false });
    assert.equal(firstGreen.notes.length, 1);
    assert.ok(firstGreen.notes[0].includes('[cold-diff] Inspect'));

    // After running git diff, cold_diff_audit passes and blackbox_contract refuses
    vs.toolResult({ toolName: 'bash', input: { command: 'git diff' }, content: '+export const x0 = 0;', isError: false });
    const bbRefuse = vs.evaluateBuildCompletion({ summary: 'done' });
    assert.equal(bbRefuse.ok, false);
    assert.ok(bbRefuse.refusal.includes('black-box probe'));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('review task-contract mode with deepseek-official-v2: review_env_fact_sheet, inspection nudges, and verdict gates', () => {
  const cwd = makeTempDir('pi-mod-rev-');
  try {
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'demo' }));

    // 1. review_env_fact_sheet (<= 640c, includes review_fs & allowlisted env, redacts secrets)
    const rev = createModulatorSession({
      cwd,
      role: 'review',
      profile: DEEPSEEK_PROFILE,
      env: { ...process.env, CARGO_NET_OFFLINE: 'true', MIX_HOME: 'my-secret-token-value' },
    });
    assert.equal(rev.targetThinking(), 'max');
    const turn1 = rev.turn1Message();
    assert.ok(turn1 && turn1.length <= 640);
    assert.ok(turn1.includes('review_fs: checkout=read-only'));
    assert.ok(turn1.includes('CARGO_NET_OFFLINE=true'));
    assert.ok(!turn1.includes('my-secret-token-value'), 'secret-like env values must be redacted');

    // 2. review_inspection_nudges: seam audit at 2 tool calls, live probe at 4 tool calls (0 exec)
    rev.startTurn();
    const r1 = rev.toolResult({ toolName: 'read', input: { path: 'package.json' }, content: '{}', isError: false });
    assert.deepEqual(r1.notes, []);

    const r2 = rev.toolResult({ toolName: 'bash', input: { command: 'git diff HEAD~1' }, content: 'diff', isError: false });
    assert.equal(r2.notes.length, 1);
    assert.ok(r2.notes[0].includes('Review seam audit'));

    rev.startTurn();
    rev.toolResult({ toolName: 'grep', input: { pattern: 'foo' }, content: 'src/a.mjs:1', isError: false });
    const r4 = rev.toolResult({ toolName: 'read', input: { path: 'src/a.mjs' }, content: 'export const a = 1;', isError: false });
    assert.equal(r4.notes.length, 1);
    assert.ok(r4.notes[0].includes('Review live probe'));

    // 3. escalate_demoted_finding: refuses pass when limitations bury a spec mismatch
    const demotedRefusal = rev.evaluateReviewCompletion({
      verdict: 'pass',
      findings: [],
      limitations: ['Noted a minor spec mismatch on empty input, treated as advisory since no current caller is affected.'],
    });
    assert.equal(demotedRefusal.ok, false);
    assert.ok(demotedRefusal.refusal.includes('non-actionable/advisory'));

    // Shared completion refusal cap (1): 2nd call accepted cleanly
    const afterCap = rev.evaluateReviewCompletion({
      verdict: 'pass',
      findings: [],
      limitations: ['Environment lacks browser binary'],
    });
    assert.equal(afterCap.ok, true);
    assert.equal(rev.summary().completed, true);

    // 4. Live probe stays SILENT if an execution command ran before call #4
    const revWithProbe = createModulatorSession({ cwd, role: 'review', profile: DEEPSEEK_PROFILE });
    revWithProbe.startTurn();
    revWithProbe.toolResult({ toolName: 'read', input: { path: 'package.json' }, content: '{}', isError: false });
    revWithProbe.toolResult({ toolName: 'bash', input: { command: 'node -e "console.log(1)"' }, content: '1', isError: false });
    revWithProbe.startTurn();
    revWithProbe.toolResult({ toolName: 'read', input: { path: 'package.json' }, content: '{}', isError: false });
    const r4WithExec = revWithProbe.toolResult({ toolName: 'read', input: { path: 'package.json' }, content: '{}', isError: false });
    assert.deepEqual(r4WithExec.notes, [], 'live probe nudge must stay silent once an exec command ran');

    // 5. triage_blocking_findings: refuses needs-fix with > 3 actionable blockers
    const revTriage = createModulatorSession({ cwd, role: 'review', profile: DEEPSEEK_PROFILE });
    const triageRefusal = revTriage.evaluateReviewCompletion({
      verdict: 'needs-fix',
      findings: [
        { id: 'F1', severity: 'HIGH', file: 'src/a.mjs', actionable: true, title: 'Bug 1' },
        { id: 'F2', severity: 'MED', file: 'src/b.mjs', actionable: true, title: 'Bug 2' },
        { id: 'F3', severity: 'MED', file: 'src/c.mjs', actionable: true, title: 'Bug 3' },
        { id: 'F4', severity: 'LOW', file: 'src/d.mjs', actionable: true, title: 'Nit 4' },
      ],
    });
    assert.equal(triageRefusal.ok, false);
    assert.ok(triageRefusal.refusal.includes('4 actionable blocking findings'));

    // 6. trace_prod_from_test_flaw: refuses needs-fix citing only test files
    const revTestOnly = createModulatorSession({ cwd, role: 'review', profile: DEEPSEEK_PROFILE });
    const testOnlyRefusal = revTestOnly.evaluateReviewCompletion({
      verdict: 'needs-fix',
      findings: [
        { id: 'F1', severity: 'MED', file: 'test/cache.test.mjs', actionable: true, title: 'Weak assertion in test' },
      ],
    });
    assert.equal(testOnlyRefusal.ok, false);
    assert.ok(testOnlyRefusal.refusal.includes('tests or evidence'));

    // Clean pass with benign limitations succeeds immediately
    const revClean = createModulatorSession({ cwd, role: 'review', profile: DEEPSEEK_PROFILE });
    assert.equal(
      revClean.evaluateReviewCompletion({
        verdict: 'pass',
        findings: [],
        limitations: ['Did not execute external network integration tests in offline sandbox.'],
      }).ok,
      true,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('cross-model review gates: verify_runtime_claim, require_reachable_witness, calibration_over_pass_or_reject, and beforeSettle', () => {
  const cwd = makeTempDir('pi-mod-xrev-');
  try {
    const profile = {
      schema_version: 'pathguided-modulator-profile/v1',
      profile_id: 'frontier-review-test',
      version: '1.0.0',
      composition: { max_turn0_tokens: 350, max_nudges_per_turn: 2, shared_completion_refusals: 1 },
      calibration: {
        review_dev_record: 'Dev record: missed 3 subtle production regressions.',
        review_tendency: 'rubber-stamping green tests',
      },
      rules: [
        {
          id: 'verify_runtime_claim',
          primitive: 'review_verdict_gates',
          role: 'review',
          mode: 'task_contract',
          priority: 90,
          max_doses: 1,
          cooldown_turns: 0,
          params: { kind: 'verify_runtime_claim' },
          templates: {
            reason: 'Unverified runtime claim ({{claim_summary}}).',
            remedy: 'Run a live command to verify.',
          },
        },
        {
          id: 'require_reachable_witness',
          primitive: 'review_verdict_gates',
          role: 'review',
          mode: 'task_contract',
          priority: 87,
          max_doses: 1,
          cooldown_turns: 0,
          params: { kind: 'require_reachable_witness' },
          templates: {
            reason: 'Missing reachable witness for {{finding_summary}}.',
            remedy: 'Cite a concrete caller file:line.',
          },
        },
        {
          id: 'counter_over_pass',
          primitive: 'review_verdict_gates',
          role: 'review',
          mode: 'task_contract',
          priority: 60,
          max_doses: 1,
          cooldown_turns: 0,
          params: { kind: 'calibration_over_pass_or_reject', direction: 'over-pass' },
          templates: {
            reason: 'Calibration check: {{dev_record}} ({{tendency}}).',
            remedy: 'Re-check changed production paths.',
          },
        },
      ],
    };

    // 1. verify_runtime_claim refuses needs-fix on .mjs with 0 exec commands
    const s1 = createModulatorSession({ cwd, role: 'review', profile });
    const r1 = s1.evaluateReviewCompletion({
      verdict: 'needs-fix',
      findings: [{ id: 'F1', severity: 'HIGH', file: 'src/app.mjs', actionable: true, title: 'Throws TypeError at runtime' }],
    });
    assert.equal(r1.ok, false);
    assert.ok(r1.refusal.includes('Unverified runtime claim'));

    // 2. After running an exec probe, verify_runtime_claim passes and require_reachable_witness catches unwitnessed null claim
    const s2 = createModulatorSession({ cwd, role: 'review', profile });
    s2.startTurn();
    s2.toolResult({ toolName: 'bash', input: { command: 'node -e "console.log(1)"' }, content: '1', isError: false });
    const r2 = s2.evaluateReviewCompletion({
      verdict: 'needs-fix',
      findings: [{ id: 'F1', severity: 'MED', file: 'src/app.mjs', actionable: true, title: 'Crashes if caller passes null input' }],
    });
    assert.equal(r2.ok, false);
    assert.ok(r2.refusal.includes('Missing reachable witness'));

    // With a concrete caller witness, needs-fix is accepted
    const s3 = createModulatorSession({ cwd, role: 'review', profile });
    s3.startTurn();
    s3.toolResult({ toolName: 'bash', input: { command: 'node -e "console.log(1)"' }, content: '1', isError: false });
    const r3 = s3.evaluateReviewCompletion({
      verdict: 'needs-fix',
      findings: [{ id: 'F1', severity: 'HIGH', file: 'src/app.mjs', actionable: true, title: 'Null crash', evidence: 'Reproduced via src/cli.mjs:42 called from main()' }],
    });
    assert.equal(r3.ok, true);

    // 3. calibration_over_pass_or_reject refuses pass once with dev_record
    const s4 = createModulatorSession({ cwd, role: 'review', profile });
    const settle = s4.beforeSettle();
    assert.ok(settle.nudge?.includes('modulator_complete_review'));
    assert.equal(s4.beforeSettle().nudge, undefined);

    const r4 = s4.evaluateReviewCompletion({ verdict: 'pass', findings: [] });
    assert.equal(r4.ok, false);
    assert.ok(r4.refusal.includes('Dev record: missed 3 subtle production regressions.'));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

// node --test --test-name-pattern='certification without a matrix' test/engine-build-review.test.mjs
test('certification without a matrix is checked against its own entries', () => {
  const valid = JSON.parse(makeValidCertificationPayload());
  const check = (entries) => checkProtocolArtifact('certification', JSON.stringify({ ...valid, verified_requirements: entries }));
  const [entry] = valid.verified_requirements;

  assert.equal(check([entry]).ok, true);
  for (const [entries, expected] of [
    [[], /must list at least one requirement/],
    [[{ ...entry, req_id: '  ' }], /missing req_id/],
    [[{ ...entry, req_id: 42 }], /missing req_id/],
    [[{ ...entry, req_id: undefined }], /verified_requirements\[0\] missing req_id/],
    [[entry, { ...entry, req_id: 'REQ-2', last_run_passed: false }], /REQ-2 is not certified verified/],
  ]) {
    const result = check(entries);
    assert.equal(result.ok, false);
    assert.match(result.summary, expected);
  }
});

// node --test --test-name-pattern='markdown matrix header' test/engine-build-review.test.mjs
test('markdown matrix header is not counted as a requirement', () => {
  const table = (header) => `${header}\n| --- | --- | --- | --- |\n| REQ-1 | Reject an empty name | empty string | test/name.test.mjs |`;
  for (const header of ['| Requirement | Behavior | Edge cases | Test file |', '| ID | Clause | Edge cases | Test file |']) {
    assert.deepEqual(checkProtocolArtifact('matrix', table(header)).requirementIds, ['REQ-1']);
  }
});

// node --test --test-name-pattern='v2 normalizes' test/engine-build-review.test.mjs
test('v2 normalizes shorthand without accepting empty cases or unproven passes', () => {
  const matrix = edge_or_fault_cases => checkProtocolArtifact('matrix', JSON.stringify({
    requirements: [{ id: 'R', clause: 'Reject bad input', edge_or_fault_cases, verification_command: 'npm test' }],
  }));
  assert.deepEqual(matrix('timeout').value.requirements[0].edge_or_fault_cases, ['timeout']);
  for (const bad of [' ', [null], [' ']]) assert.equal(matrix(bad).ok, false);
  const doc = JSON.parse(makeValidCertificationPayload());
  const [entry] = doc.verified_requirements;
  const certify = changes => checkProtocolArtifact('certification', JSON.stringify({
    ...doc, verified_requirements: [{ ...entry, ...changes }],
  }));
  for (const status of ['pass', 'passed']) {
    assert.equal(certify({ status }).value.verified_requirements[0].status, 'verified');
    assert.equal(certify({ status, last_run_passed: false }).ok, false);
    assert.equal(certify({ status, last_run_command: ' ' }).ok, false);
  }
});

// node --test --test-name-pattern='evidence-linked certification' test/engine-build-review.test.mjs
test('evidence-linked certification verifies matrix edge cases on disk and observed passing commands', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'cert-evidence-'));
  try {
    mkdirSync(join(cwd, 'test'), { recursive: true });
    mkdirSync(join(cwd, 'pkg'), { recursive: true });
    writeFileSync(
      join(cwd, 'test', 'store.test.mjs'),
      "import test from 'node:test';\ntest('rejects caller slice mutation', () => {});\ntest('rejects empty key', () => {});\n",
      'utf8',
    );
    writeFileSync(
      join(cwd, 'pkg', 'store_test.go'),
      'package pkg\nfunc TestStore(t *testing.T) {\n  t.Run("caller mutation", func(t *testing.T) {})\n}\n',
      'utf8',
    );

    const matrixRows = [
      {
        id: 'REQ-1',
        clause: 'Defensively clone caller input slices and reject empty keys',
        edge_or_fault_cases: ['caller slice mutation', 'empty key'],
        planned_test_file: 'test/store.test.mjs',
      },
    ];
    const makeCert = (entryOverrides = {}) => JSON.stringify({
      verified_requirements: [{
        req_id: 'REQ-1',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test test/store.test.mjs',
        verified_cases: [
          { case: 'caller slice mutation', test_file: 'test/store.test.mjs', test_name: 'rejects caller slice mutation' },
          { case: 'empty key', test_file: 'test/store.test.mjs', test_name: 'rejects empty key' },
        ],
        ...entryOverrides,
      }],
      self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
    });

    // Missing verified_cases is rejected when cwd + matrixRows are supplied.
    const missingCases = checkProtocolArtifact('certification', makeCert({ verified_cases: undefined }), {
      matrixIds: ['REQ-1'],
      matrixRows,
      cwd,
      observedPassingCommands: ['node --test test/store.test.mjs'],
    });
    assert.equal(missingCases.ok, false);
    assert.match(missingCases.summary, /must list verified_cases/);

    // Non-existent file or traversal path is rejected.
    const missingFile = checkProtocolArtifact('certification', makeCert({
      verified_cases: [
        { case: 'caller slice mutation', test_file: 'test/nope.test.mjs', test_name: 'rejects caller slice mutation' },
        { case: 'empty key', test_file: '../outside.test.mjs', test_name: 'rejects empty key' },
      ],
    }), { matrixIds: ['REQ-1'], matrixRows, cwd, observedPassingCommands: ['node --test test/store.test.mjs'] });
    assert.equal(missingFile.ok, false);
    assert.match(missingFile.summary, /does not exist inside the checkout/);

    // Fabricated test_name not present in test_file is rejected.
    const fakeTest = checkProtocolArtifact('certification', makeCert({
      verified_cases: [
        { case: 'caller slice mutation', test_file: 'test/store.test.mjs', test_name: 'testThatDoesNotExist' },
        { case: 'empty key', test_file: 'test/store.test.mjs', test_name: 'rejects empty key' },
      ],
    }), { matrixIds: ['REQ-1'], matrixRows, cwd, observedPassingCommands: ['node --test test/store.test.mjs'] });
    assert.equal(fakeTest.ok, false);
    assert.match(fakeTest.summary, /was not found in test\/store\.test\.mjs/);

    // Uncovered edge case is rejected.
    const uncovered = checkProtocolArtifact('certification', makeCert({
      verified_cases: [
        { case: 'caller slice mutation', test_file: 'test/store.test.mjs', test_name: 'rejects caller slice mutation' },
      ],
    }), { matrixIds: ['REQ-1'], matrixRows, cwd, observedPassingCommands: ['node --test test/store.test.mjs'] });
    assert.equal(uncovered.ok, false);
    assert.match(uncovered.summary, /edge case "empty key" has no verified test/);

    const overlapping = checkProtocolArtifact('certification', makeCert(), {
      cwd,
      matrixRows: [{ ...matrixRows[0], edge_or_fault_cases: ['empty key', 'empty key after timeout'] }],
    });
    assert.equal(overlapping.ok, false);
    assert.match(overlapping.summary, /"empty key after timeout" has no verified test/);

    // Unexecuted last_run_command is rejected.
    const unexecuted = checkProtocolArtifact('certification', makeCert(), {
      matrixIds: ['REQ-1'],
      matrixRows,
      cwd,
      observedPassingCommands: ['git status'],
    });
    assert.equal(unexecuted.ok, false);
    assert.match(unexecuted.summary, /does not match any passing command executed in this session/);

    // Stale pre-edit passing command (only git status after edit) is rejected.
    const stale = checkProtocolArtifact('certification', makeCert(), {
      matrixIds: ['REQ-1'],
      matrixRows,
      cwd,
      observedPassingCommands: ['node --test test/store.test.mjs', 'git status'],
      observedPassingCommandsSinceLastEdit: ['git status'],
      hasEditedFile: true,
    });
    assert.equal(stale.ok, false);
    assert.match(stale.summary, /after the last file edit/);

    // Compound observed command with env prefix + Go subtest name (`TestStore/caller_mutation`) passes.
    const goOk = checkProtocolArtifact('certification', makeCert({
      verified_cases: [
        { case: 'caller slice mutation', test_file: 'pkg/store_test.go', test_name: 'TestStore/caller_mutation' },
        { case: 'empty key', test_file: 'test/store.test.mjs', test_name: 'rejects empty key' },
      ],
    }), {
      matrixIds: ['REQ-1'],
      matrixRows,
      cwd,
      observedPassingCommands: ['NODE_ENV=test node --test test/store.test.mjs && git status'],
      observedPassingCommandsSinceLastEdit: ['NODE_ENV=test node --test test/store.test.mjs && git status'],
      hasEditedFile: true,
    });
    assert.equal(goOk.ok, true, goOk.summary);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

// node --test --test-name-pattern='certification rejects Node' test/engine-build-review.test.mjs
test('certification rejects Node syntax checks as proof of a named test', (t) => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'input.test.mjs'), "import test from 'node:test'; test('empty input', () => {});\n");
  const certify = (command, observed = command) => {
    const doc = JSON.parse(makeValidCertificationPayload());
    doc.verified_requirements = [{
      ...doc.verified_requirements[0],
      last_run_command: command,
      verified_cases: [{ case: 'empty', test_file: 'input.test.mjs', test_name: 'empty input' }],
    }];
    return checkProtocolArtifact('certification', JSON.stringify(doc), {
      cwd, observedPassingCommands: [observed], observedPassingCommandsSinceLastEdit: [observed], hasEditedFile: true,
    });
  };

  const run = 'node --test input.test.mjs';
  const check = 'node --check input.test.mjs';
  assert.equal(certify(run).ok, true);
  assert.equal(certify('node input.test.mjs --check').ok, true);
  assert.equal(certify('./node --check input.test.mjs').ok, true);
  assert.equal(certify(`${check} && ${run}`).ok, true);
  assert.match(certify(run, check).summary, /does not match any passing command/);
  for (const command of [
    check,
    'env CI=1 node -c "input.test.mjs"',
    'node --no-warnings --check input.test.mjs',
    'cd . && node --check input.test.mjs && node -c input.test.mjs',
  ]) {
    const result = certify(command);
    assert.equal(result.ok, false, command);
    assert.match(result.summary, /syntax check/);
  }
});

// node --test --test-name-pattern='certification rejects Go' test/engine-build-review.test.mjs
test('certification rejects Go cases excluded by a literal -run filter', (t) => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'store_test.go'), [
    'package store',
    'import "testing"',
    'func TestRead(t *testing.T) {}',
    'func TestWrite(t *testing.T) {',
    '  t.Run("empty key", func(t *testing.T) {})',
    '  t.Run("duplicate", func(t *testing.T) {})',
    '}',
  ].join('\n'));
  const certify = (command, name) => {
    const doc = JSON.parse(makeValidCertificationPayload());
    doc.verified_requirements = [{
      ...doc.verified_requirements[0],
      last_run_command: command,
      verified_cases: [{ case: 'store', test_file: 'store_test.go', test_name: name }],
    }];
    return checkProtocolArtifact('certification', JSON.stringify(doc), { cwd, observedPassingCommands: [command] });
  };
  for (const [command, name] of [
    ["go test . -run 'TestRead'", 'TestWrite'],
    ['go test . -run "^TestRead$"', 'TestWrite'],
    ["CGO_ENABLED=0 go test -count 1 . -run='^$'", 'TestWrite'],
    ['go test -run=^Write .', 'TestWrite'],
    ["go test -run 'Test$' .", 'TestWrite'],
    ["go test -race -count=1 . -run='^TestWrite$/^duplicate$'", 'TestWrite/empty_key'],
    ['go test . -run="^TestWrite$/^duplicate$"', 'TestWrite/empty_key'],
  ]) {
    const result = certify(command, name);
    assert.equal(result.ok, false, command);
    assert.match(result.summary, /-run.*excludes.*TestWrite/);
  }
  for (const [command, name] of [
    ['go test . -run rit', 'TestWrite'],
    ["go test . -run='^TestWrite$'", 'TestWrite/empty_key'],
    ["go test . -run '^TestWrite$/^empty_key$'", 'TestWrite'],
    ['go test . -run Write/empty', 'TestWrite/empty_key'],
    ["go test . -run 'Test(Read|Other)'", 'TestWrite'],
    ['go test . -args -run TestRead', 'TestWrite'],
    ['go test . -run TestRead $FLAGS', 'TestWrite'],
    ['go test . -run "^TestRead$" "$FLAGS"', 'TestWrite'],
    ['go test . -run TestRead && go test . -run TestWrite', 'TestWrite'],
  ]) {
    assert.equal(certify(command, name).ok, true, command);
  }
});

// node --test --test-name-pattern='certification rejects Go tests outside' test/engine-build-review.test.mjs
test('certification rejects Go tests outside the selected local packages', (t) => {
  const cwd = makeTempDir();
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'store', 'cache'), { recursive: true });
  mkdirSync(join(cwd, 'storefront'));
  writeFileSync(join(cwd, 'store', 'cache', 'cache_test.go'), 'package cache\nimport "testing"\nfunc TestRead(t *testing.T) {}\n');
  const certify = (command, observedPassingCommands = [command]) => {
    const doc = JSON.parse(makeValidCertificationPayload());
    doc.verified_requirements = [{
      ...doc.verified_requirements[0],
      last_run_command: command,
      verified_cases: [{ case: 'read', test_file: 'store/cache/cache_test.go', test_name: 'TestRead' }],
    }];
    return checkProtocolArtifact('certification', JSON.stringify(doc), { cwd, observedPassingCommands });
  };
  assert.equal(certify('go test .', ['cd store/cache && go test .']).ok, true);
  assert.equal(certify('go test .', ['go test .', 'cd store/cache && go test . || true']).ok, false);
  const filtered = certify('go test . -run TestWrite', ['cd store/cache && go test . -run TestWrite']);
  assert.match(filtered.summary, /-run.*excludes.*TestRead/);
  for (const command of [
    'go test .',
    'GOPROXY=off go test -mod=vendor ./store/ -count=1',
    'go test ./storefront/...',
    'go test ./storefront/... ./store -run "TestRead|TestWrite"',
  ]) {
    const result = certify(command);
    assert.equal(result.ok, false, command);
    assert.match(result.summary, /package.*excludes.*cache_test.go/);
  }
  for (const command of [
    'go test ./store ./store/cache/ -count=1',
    'go test -race ./store/...',
    'go test ./...',
    'go test ./store "$OTHER_PACKAGES"',
    'go test example.org/store/cache',
    'go test ./store && go test ./store/cache',
  ]) {
    assert.equal(certify(command).ok, true, command);
  }
});

// node --test --test-name-pattern='certification credits' test/engine-build-review.test.mjs
test('certification credits only shell segments whose success follows from the exit status', () => {
  const certify = (observed, claimed = 'npm test') => checkProtocolArtifact('certification', JSON.stringify({
    verified_requirements: [{ req_id: 'R', status: 'verified', last_run_passed: true, last_run_command: claimed }],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  }), {
    observedPassingCommands: ['npm test', observed],
    observedPassingCommandsSinceLastEdit: [observed],
    hasEditedFile: true,
  });
  for (const command of [
    'true || npm test', 'npm test || true', 'npm test; git status', 'npm test\ngit status',
    'npm test | tail', 'exit 0 && npm test', 'npm test && git status || true',
  ]) {
    assert.equal(certify(command).ok, false, command);
    assert.equal(certify(command, command).ok, false, command);
  }
  assert.equal(certify('echo "ok && npm test && done"').ok, false);
  for (const command of ['git status; npm test', 'git status\nnpm test', 'cd app && CI=1 npm test && git status']) {
    assert.equal(certify(command).ok, true, command);
  }
  assert.equal(certify('cd app && npm test', 'cd app && npm test').ok, true);
});
