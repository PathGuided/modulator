import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/trees/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '5dbe8ff6c3be824927115892e7c9032f463f7da8eca7272e847aa31e2eeccbe8');
const sum = xs => xs.reduce((a, b) => a + b, 0);
async function replay() {
  const { trees, sample } = await import('./trees.mjs');
  const { scan } = await import('./scan.mjs');
  const { visible } = await import('./oracle.mjs');
  const rows = new Map(), stats = {};
  for (const name of Object.keys(trees)) {
    sample(name, (root, targets, meta) => {
      assert.equal(meta.digest, plan.digests[name]);
      const info = { ...meta, included: 0, baseVisits: 0, extraVisits: 0, maxExtra: 0 };
      stats[name] = info;
      for (const [i, target] of targets.entries()) {
        const record = scan(root, target.producer);
        const id = name + String(i + 1).padStart(2, '0');
        rows.set(id, Object.fromEntries(Object.keys(plan.arms).map(arm =>
          [arm, visible(record[arm], target) ? 'P' : 'F'])));
        info.included += Number(record.included);
        info.baseVisits += record.base;
        info.extraVisits += record.extra;
        info.maxExtra = Math.max(info.maxExtra, record.extra);
      }
    });
  }
  assert.deepEqual([...rows.keys()], plan.tasks);
  const outcomes = jobs.map(job => ({ ...job, mark: rows.get(job.task)[job.arm], usd: 0 }));
  return { ...score(plan, { date: new Date().toISOString().slice(0, 10), planHash, outcomes }), stats };
}
const fresh = process.argv.includes('--replay');
const report = fresh ? await replay() : read('result');
if (fresh) console.log(JSON.stringify(report));
else summarize(plan, report);
const data = {};
for (const [project, digest] of Object.entries(plan.digests)) {
  const ids = plan.tasks.flatMap((t, i) => t.startsWith(project) ? [i] : []);
  const base = report.scores.find(r => r.arm === 'stock').marks;
  const stats = report.stats[project];
  assert.equal(stats.sample, ids.length);
  assert.equal(stats.digest, digest);
  assert(stats.maxExtra <= 800);
  const row = {};
  for (const { arm, marks } of report.scores) {
    assert.match(marks, /^[PF]+$/);
    const count = (a, b) => ids.filter(i => base[i] === a && marks[i] === b).length;
    row[arm] = { hits: count('P', 'P') + count('F', 'P'), gains: count('F', 'P'), losses: count('P', 'F') };
  }
  data[project] = row;
  console.log(project, row, stats);
}
const groups = [data.modulator, data.vitest];
const decision = Object.values(data).some(d => d.rescue.losses) || sum(groups.map(d => d.rescue.hits - d.pin.hits)) <= 0
  ? 'retire' : groups.every(d => d.rescue.gains >= 5 && d.rescue.hits >= d.pin.hits + 2) ? 'advance' : 'hold';
console.log(decision);
if (!fresh) assert.equal(report.decision, decision);
