import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { assignments, score } from '../../trials/paired.mjs';
import { project } from './fixtures.mjs';
import { grade, targets } from './grade.mjs';
import { run } from './pi.mjs';
import plan from './trials/pi-delivery/plan.json' with { type: 'json' };

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'a84cd298957c607cad160081880cdb38aee5206feefdaf2bf99b5beb1e235e31');
const dir = mkdtempSync(join(tmpdir(), 'retry-results-'));
const checkpoint = join(dir, 'observations.jsonl');
const date = new Date().toISOString().slice(0, 10);
const rows = {};
const outcomes = [];
for (const job of jobs) {
  const spec = project(job.task);
  const { sent, observations, files } = await run(spec, job.arm);
  assert.deepEqual(files, spec.expected);
  const { target, bugs } = await targets(job.task);
  const mark = grade(sent, target);
  outcomes.push({ ...job, usd: 0, mark });
  const info = { task: job.task, bugs: bugs.length, target, requests: sent.length,
    ...Object.fromEntries(['candidates', 'reminders', 'sites', 'names']
      .map(k => [k, Math.max(...observations.map(e => e[k]))])) };
  if (!rows[job.task]) rows[job.task] = { info, pulses: {} };
  assert.deepEqual(rows[job.task].info, info);
  const pulse = sent.indexOf('high');
  assert.equal(sent.lastIndexOf('high'), pulse);
  rows[job.task].pulses[job.arm] = pulse < 0 ? null : pulse;
  appendFileSync(checkpoint, JSON.stringify({ ...job, mark, ...info, sent }) + '\n');
}
const result = score(plan, { date, planHash, outcomes });
console.table(plan.tasks.map(t => {
  const { sites, ...info } = rows[t].info;
  return { ...info, findings: sites, ...rows[t].pulses };
}));
console.log(JSON.stringify(result, null, 2));
const stored = new URL('./trials/pi-delivery/result.json', import.meta.url);
if (!process.argv.includes('--first')) {
  const expected = JSON.parse(readFileSync(stored));
  assert.deepEqual(result.scores, expected.scores);
  assert.equal(planHash, expected.planHash);
}
rmSync(dir, { recursive: true, force: true });
