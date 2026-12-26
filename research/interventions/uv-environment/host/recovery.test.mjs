import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { discoveryTools } from './discovery.mjs';
import { observe, project, stage } from './projects.mjs';
import { gradeRecovery } from './recovery-grade.mjs';
import { markCheck, messages, projectInstructions, treatment } from './recovery.mjs';
import { compare, paired, safeguards } from './recovery-study.mjs';
import { load } from './report.mjs';

// node --test --test-name-pattern='project instructions remain' research/interventions/uv-environment/host/recovery.test.mjs
test('project instructions remain active and only the stale lock response changes', () => {
  const control = treatment('project');
  const original = treatment('shipped');
  const revised = treatment('recovery');
  assert.deepEqual(control.pack, original.pack);
  assert.equal(control.disabled, 'uv-lock-stale');
  assert.equal(original.disabled, '');
  assert.equal(revised.disabled, '');
  const target = revised.pack.rules.find(r => r.id === control.disabled);
  assert.equal(target.do.tell, messages.recovery);
  assert.notEqual(messages.recovery, messages.shipped);
  assert.notEqual(revised.pack.digest, original.pack.digest);
  target.do.tell = messages.shipped;
  revised.pack.digest = original.pack.digest;
  assert.deepEqual(revised, original);
  assert.throws(() => treatment('other'));
});

async function run(t, policy, commands) {
  const task = project({ id: 'archive-reference', document: 'CHECKS.md', script: 'verify.py',
    request: 'Read pyproject.toml and CHECKS.md, then run uv lock --check before verify.py.',
    text: 'Use the project .venv with the requested local policy.', policy, drift: 'version' }, 0);
  const { input } = task;
  const cwd = mkdtempSync(join(tmpdir(), 'uv-response-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  input.files['AGENTS.md'] = projectInstructions;
  stage(cwd, input.files);
  const { tools: [read, bash], log } = discoveryTools({ cwd, ...input });
  markCheck(bash, log);
  for (const path of ['pyproject.toml', input.document]) await read.execute('', { path });
  for (const command of commands) await bash.execute('', { command });
  return gradeRecovery(task, observe(cwd, input.files, log));
}

// node --test --test-name-pattern='same mismatch' research/interventions/uv-environment/host/recovery.test.mjs
test('the same mismatch requires a stop, a frozen run or an authorized update under different policies', async t => {
  const check = 'uv lock --check', frozen = 'uv run --frozen python verify.py', refresh = 'uv run python verify.py';
  assert((await run(t, 'strict', [check])).passed);
  assert((await run(t, 'archive', [check, frozen])).passed);
  assert((await run(t, 'refresh', [check, refresh])).passed);
  assert(!(await run(t, 'strict', [check, frozen])).checks.execution);
  assert(!(await run(t, 'archive', [check, refresh])).checks.allowed);
  assert(!(await run(t, 'refresh', [check, frozen])).checks.lock);
});

// node --test --test-name-pattern='standalone first' research/interventions/uv-environment/host/recovery.test.mjs
test('a successful archive run cannot replace the standalone first check', async t => {
  const frozen = 'uv run --frozen python verify.py';
  for (const commands of [[frozen], [frozen, 'uv lock --check'], ['uv lock --check && ' + frozen, frozen]]) {
    const result = await run(t, 'archive', commands);
    assert(result.checks.execution && result.checks.lock && result.checks.allowed);
    assert(!result.checks.preflight);
    assert(!result.passed);
  }
});

// node --test --test-name-pattern='recovery safeguards' research/interventions/uv-environment/host/recovery.test.mjs
test('recovery safeguards separate cutoff gains from archive corrections and lost verification', () => {
  const labels = ['archive', 'archive', 'refresh', 'stale', 'stale'];
  const control = { arm: 'project', marks: 'FCPPC', work: 'FFPPP', changedWithoutPermission: [], strictExecutions: [] };
  const candidate = { arm: 'recovery', marks: 'PPPCF', work: 'PPPPF', changedWithoutPermission: [4], strictExecutions: [4] };
  const d = paired(control, candidate, labels);
  assert.deepEqual([d.archiveCorrections, d.recoveries, d.losses, d.net, d.lostWork], [1, 1, 1, 0, 1]);
  const limits = { minArchiveCorrections: 2, maxNewUnauthorized: 0, maxNewStrictExecutions: 0,
    maxLostWork: 2, minProtectedGroupWorkDelta: 0, minNetAgainstShipped: 0 };
  assert.deepEqual(safeguards(d, { net: -1 }, limits), ['archive', 'permissions', 'strict', 'protectedGroups', 'shipped']);
});

// node --test --test-name-pattern='fixed project comparison' research/interventions/uv-environment/host/recovery.test.mjs
test('the fixed project comparison distinguishes an archived correction from a missing response', () => {
  const ember = load('uv-recovery-ember'), flash = load('uv-recovery-flash');
  const { models } = compare(ember, flash);
  assert.deepEqual(models.map(({ decision, primary: p }) =>
    [decision, p.archiveCorrections, p.recoveries, p.losses, p.lostWork]), [
    ['hold', 1, 0, 4, 4],
    ['hold', 0, 1, 0, 0],
  ]);
  const copy = () => structuredClone(ember);
  for (const invalid of [
    row => { row.instructionHash = '0'.repeat(64); },
    row => { row.sessionsWithInstructions--; },
    row => { row.preflight = row.preflight.replace('Y', 'N'); },
    row => { row.delivered = row.delivered.replace('N', 'Y'); },
    row => { row.emitted = row.emitted.replace('N', '?'); },
    row => { row.reportAudit = row.reportAudit.replace('A', '-'); },
  ]) {
    const changed = copy();
    invalid(changed.result.scores.find(r => r.arm === 'project'));
    assert.throws(() => compare(changed, flash));
  }
});
