import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { load, complete, digest, distinctive } from './history.mjs';
import { preview } from './preview.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/history/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '86f59959041f93c3d016b8e8b7f718d8b53fd5697320ca788fe8a12f5e102029');
async function replay(file) {
  const date = new Date().toISOString().slice(0, 10);
  const { examples, stats } = await load(file);
  const counts = { build: 0, repair: 0 };
  const ids = examples.map(({ page }) => page.title + String(++counts[page.title]).padStart(2, '0'));
  assert.deepEqual(ids, plan.tasks);
  const outcomes = jobs.map(job => {
    const { page, target } = examples[ids.indexOf(job.task)];
    const text = preview(page, job.arm);
    const base = preview(page, 'stock');
    const bytes = Buffer.byteLength(text);
    const extra = bytes - Buffer.byteLength(base);
    assert(text.startsWith(base) && bytes <= 4096 && extra <= 1024);
    return { ...job, mark: complete(text, target) ? 'P' : 'F', usd: 0, extra };
  });
  const result = score(plan, { date, planHash, outcomes });
  result.stats = stats;
  // Post-score dependence and headroom audit. No policy sees these fields.
  const pair = examples.map(({ page, target }) => JSON.stringify([page.text, target]));
  result.audit = examples.map(({ page, target }, i) => ({
    first: ids[pair.indexOf(pair[i])],
    bytes: Buffer.byteLength(target),
    prior: target.split('\n').filter(distinctive).some(line => page.recent.some(set => set.has(digest(line)))),
    centerEqualsRepeat: preview(page, 'center') === preview(page, 'repeat'),
    centerEqualsNovel: preview(page, 'center') === preview(page, 'novel'),
  }));
  for (const row of result.scores) row.extra = ids.map(id => outcomes.find(o => o.task === id && o.arm === row.arm).extra);
  const separate = await load(file, true);
  result.withinSession = {
    stats: separate.stats,
    marks: Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, separate.examples.map(({ page, target }) =>
      complete(preview(page, arm), target) ? 'P' : 'F').join('')])),
  };
  return result;
}
const generate = process.argv[2] === '--collect';
const report = generate ? await replay(process.argv[3]) : read('result');
if (generate) console.log(JSON.stringify(report));
else summarize(plan, report);
if (process.argv[2] === '--verify') {
  const check = await replay(process.argv[3]);
  assert.deepEqual(check.scores, report.scores);
  assert.deepEqual(check.stats, report.stats);
  assert.deepEqual(check.audit, report.audit);
  assert.deepEqual(check.withinSession, report.withinSession);
}
const pass = s => s.split('P').length - 1;
const rows = Object.fromEntries(report.scores.map(row => [row.arm, row]));
const { stock, repeat } = rows;
for (const r of report.scores) {
  assert.equal(r.extra.length, plan.tasks.length);
  assert(r.extra.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1024));
  assert([...stock.marks].every((v, i) => v !== 'P' || r.marks[i] === 'P'));
  console.log(r.arm, r.marks, pass(r.marks.slice(0, 7)), pass(r.marks.slice(7)), r.extra.reduce((a, b) => a + b));
}
const gain = (left, right) => pass(repeat.marks.slice(left, right)) - pass(stock.marks.slice(left, right));
const margin = pass(repeat.marks) - Math.max(...[rows.center, rows.edge, rows.novel].map(r => pass(r.marks)));
const decision = !gain(0) || margin <= -2 ? 'retire' :
  margin >= 2 && gain(0, 7) > 0 && gain(7) > 0 ? 'advance' : 'hold';
console.log(decision);
if (!generate) assert.equal(report.decision, decision);

const unique = report.audit.flatMap((entry, i) => entry.first === plan.tasks[i] ? [i] : []);
assert.equal(unique.length, 7);
assert.equal(report.withinSession.stats.examples, 6);
for (const row of report.scores) {
  console.log(row.arm, 'unique', unique.map(i => row.marks[i]).join(''), 'same session', report.withinSession.marks[row.arm]);
}
