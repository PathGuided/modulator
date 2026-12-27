import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { panel, workspace } from './fixture.mjs';
import { run } from './host.mjs';
import plan from './trials/parse/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '3bb8425e2d235455eff00bb091330fb32eb4cf9311a6341049a6495f068896a8');
assert.deepEqual(plan.tasks, Object.keys(panel));
const scratch = mkdtempSync(join(tmpdir(), 'syntax-'));
console.log(scratch);
const date = new Date().toISOString().slice(0, 10);
const rows = [];
for (const { task, arm, repeat } of jobs) {
  const row = workspace(panel[task], state => run(state, arm, true));
  assert.doesNotMatch(JSON.stringify(row), /auth failed/i);
  assert.equal(row.fallbacks, 0);
  const { elapsedMs, ...found } = row;
  const prior = rows.find(r => r.task === task && r.arm === arm);
  if (prior) {
    assert.deepEqual(found, prior.found);
    prior.timings.push(elapsedMs);
  } else {
    rows.push({ task, arm, found, timings: [elapsedMs] });
  }
  appendFileSync(join(scratch, 'rows.jsonl'), JSON.stringify({ planHash, task, arm, repeat, row }) + '\n');
}
const content = '{"planHash":"' + planHash + '","date":"' + date + '","rows":[\n' +
  rows.map(row => JSON.stringify(row)).join(',\n') + '\n]}\n';
writeFileSync(join(scratch, 'observations.json'), content);
console.log(jobs.length + ' gate evaluations');
