import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildArmPiInvocation, validateRunOptions } from '../scripts/ab.mjs';
import { files, fixtures, guidance } from '../scripts/independent-evaluation/fixtures.mjs';
import { report, summarize } from '../scripts/independent-evaluation/report.mjs';

const scripts = join(import.meta.dirname, '..', 'scripts', 'independent-evaluation');
const read = path => JSON.parse(readFileSync(path, 'utf8'));

test('static guidance runs with stock Pi tools and cannot silently fall back to empty advice', () => {
  const invocation = arm => buildArmPiInvocation({ arm, model: 'a/b', prompt: 'Build' });
  assert.deepEqual(invocation('dev-static'), invocation('p0-stock'));
  assert.throws(() => validateRunOptions({ arms: 'dev-static', model: 'a/b', tasks: 'tasks.json' }), /upfront-guidance/);
});

test('blind pilot separates missed behavior, losses and gains, including costs of failures',
  { skip: process.platform === 'win32', timeout: 45000 }, t => {
    const dir = mkdtempSync(join(tmpdir(), 'independent-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const root = join(dir, 'pilot');
    // A private PATH entry intercepts both the version probe and every build.
    const stub = join(dir, 'pi');
    writeFileSync(stub, `#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
if (process.argv.includes('--version')) { console.log('test'); process.exit(); }
const state = process.env.PI_MODULATOR_STATE_DIR;
if (state) writeFileSync(state + '/ab-build.jsonl', '{"type":"activated"}\\n');
const staticOnly = existsSync('AGENTS.md') && readFileSync('AGENTS.md','utf8').includes(${JSON.stringify(guidance)});
const first = readFileSync('index.mjs','utf8').includes('pending');
const task = ${JSON.stringify(fixtures)}[first ? 0 : 1];
const correct = state || (first ? staticOnly : !staticOnly);
writeFileSync('index.mjs', (correct ? task.reference : task.reference.replace(...task.defect)) + '\\n');
console.log(JSON.stringify({type:'message_end', message: {role:'assistant', provider:'fixture', model:'worker', stopReason:'stop',
  content:[{type:'text',text:'Done'}], usage:{input:10,output:5,cost:{total:0.01}}}}));
console.log(JSON.stringify({type:'turn_end'}));
`, {mode:0o755});
    execFileSync(process.execPath, [join(scripts, 'run.mjs'), 'live', root, 'fixture/worker'], {
      env: { ...process.env, PATH: dir + ':' + process.env.PATH }, timeout: 30000, stdio:'pipe',
    });
    const design = read(join(root, 'design.json'));
    assert.equal(design.pi, 'test');
    for (const task of read(join(root, 'controls.json'))) {
      assert.deepEqual(task.runs.map(r => r.report.passed), [1,1,1,1,1,1,2,2,2]);
    }
    const { totals, pairs, assignments } = report(root);
    assert.equal(assignments.length, 8);
    for (const r of assignments) assert.deepEqual(r.modelsObserved, ['fixture/worker']);
    assert.deepEqual(totals.map(r => [r.accepted, r.missedByLocal, r.costPerPassUsd]),
      [[1,1,0.02],[1,1,0.02],[2,0,0.01],[2,0,0.01]]);
    assert.deepEqual(pairs.find(p => p.arm === 'dev-static'), {
      baseline:'p0-stock', arm:'dev-static', paired:2, gains:1, regressions:1,
    });
    assert.equal(totals[3].reviewed, 0);
    const sealed = read(join(root, 'evaluation/blind/inputs.json'));
    assert.equal(sealed.length, 8);
    for (const patch of sealed) {
      assert.deepEqual(Object.keys(patch).sort(), ['artifact_sha256','patch','submission_id','task']);
      assert.doesNotMatch(patch.patch, /AGENTS\.md|upfront-guidance/);
    }
    const row = read(join(root,'runs/balances/p0-stock-1/result.json'));
    const partial = summarize(design, [row]);
    assert.equal(partial.totals[0].accepted, 1);
    assert.equal(partial.totals[0].missing, 1);
    assert.equal(partial.totals[0].costUsd, null);
    assert.equal(partial.totals[1].assigned, 2);
    assert.throws(() => summarize(design, [row, row]), /Duplicate/);
    assert.throws(() => summarize(design, [{...row, budgetMs: 1}]), /Unexpected assignment/);
  });

test('the grader rejects a changed local test, an empty submission and a stale digest', t => {
  const dir = mkdtempSync(join(tmpdir(), 'blind-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const task = fixtures[0];
  const file = files(task)['local.test.mjs'].trimEnd().split('\n');
  const patch = ['diff --git a/local.test.mjs b/local.test.mjs',
    '--- a/local.test.mjs', '+++ b/local.test.mjs', '@@ -1,3 +1,1 @@',
    ...file.map(line => '-' + line), '+// No assertions', ''].join('\n');
  const grade = inputs => JSON.parse(execFileSync(process.execPath, [join(scripts, 'grade.mjs')], {
    cwd: dir, input: JSON.stringify(inputs), stdio: 'pipe', encoding: 'utf8',
  }));
  const inputs = [patch, ''].map((text, i) => ({
    submission_id: String(i), task: task.name, patch: text,
    artifact_sha256: createHash('sha256').update(text).digest('hex'),
  }));
  for (const result of grade(inputs)) {
    assert.equal(result.validSubmission, false);
    assert.equal(result.graderExitCode, 1);
  }
  assert.throws(() => grade([{ ...inputs[0], patch: patch + ' ' }]), /changed blind artifact/);
});
