import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/history/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'e9b9d166173220cf1a6603ad785f6b0da7990601bb4d70f10c43e31c9b177240');

function lines(text) {
  let title;
  return new Set(text.split('\n').map(line => {
    if (line.startsWith('// ')) title = line;
    return title + '\t' + line;
  }));
}

async function replay() {
  const { visible } = await import('./labels.mjs');
  const { history } = await import('./history.mjs');
  const { previews } = await import('./preview.mjs');
  const rows = new Map();
  const support = history(({ rev, root, diff, labels, stock }) => {
    const views = previews(root, diff, stock);
    const producers = new Set(labels.map(l => l.producer));
    const before = labels.filter(t => visible(stock, t));
    const record = {};
    for (const [arm, text] of Object.entries(views)) {
      const rendered = lines(text);
      const lost = [...lines(stock)].filter(line => !rendered.has(line));
      const shown = labels.filter(t => visible(text, t));
      const coverage = new Set(shown.map(t => t.producer)).size;
      record[arm] = {
        mark: coverage === producers.size ? 'P' : 'F',
        coverage, sites: shown.length, dropped: before.filter(t => !shown.includes(t)).length,
        dependencies: lost.filter(l => l.startsWith('// Untouched imported dependency: ')).length,
        displaced: lost.length, bytes: Buffer.byteLength(text),
      };
    }
    rows.set('rev-' + rev.slice(0, 8), { labels: labels.length, producers: producers.size, record });
  });
  assert.deepEqual([...rows.keys()], plan.tasks);
  const outcomes = jobs.map(job => ({ ...job, usd: 0, mark: rows.get(job.task).record[job.arm].mark }));
  const result = score(plan, { outcomes, planHash, date: new Date().toISOString().slice(0, 10) });
  result.support = support;
  result.denominators = [...rows.values()].map(row => [row.labels, row.producers]);
  result.columns = ['coverage', 'sites', 'dropped', 'dependencies', 'displaced', 'bytes'];
  for (const row of result.scores) row.stats = [...rows.values()].map(({ record }) =>
    result.columns.map(key => record[row.arm][key]));
  return result;
}

const fresh = process.argv.includes('--replay');
const report = fresh ? await replay() : read('result');
if (fresh) console.log(JSON.stringify(report));
else summarize(plan, report);
const base = report.scores.find(r => r.arm === 'stock').marks;
assert.equal(report.denominators.length, plan.tasks.length);
const sum = xs => xs.reduce((a, b) => a + b, 0);
const totals = {};
for (const row of report.scores) {
  assert.equal(row.stats.length, plan.tasks.length);
  for (const [i, values] of row.stats.entries()) {
    assert.equal(values.length, report.columns.length);
    assert(values.every(v => Number.isSafeInteger(v) && v >= 0));
    const [hit, sites] = values;
    const [n, possible] = report.denominators[i];
    assert(hit <= possible && hit <= sites && sites <= n && possible > 0);
    assert.equal(row.marks[i], hit === possible ? 'P' : 'F');
  }
  const count = (before, after) => [...base].filter((v, i) => v === before && row.marks[i] === after).length;
  totals[row.arm] = { passes: count('P', 'P') + count('F', 'P'), gains: count('F', 'P'), losses: count('P', 'F'),
    ...Object.fromEntries(report.columns.map((key, i) => [key, sum(row.stats.map(stats => stats[i]))])) };
}
const { stock, calls, linked, rotate } = totals;
const decision = rotate.losses || rotate.passes <= stock.passes ||
  (linked.passes >= rotate.passes && linked.dropped <= rotate.dropped) ? 'retire' :
  rotate.passes >= stock.passes + 5 && rotate.passes >= Math.max(calls.passes, linked.passes) + 2 &&
    !rotate.dropped && !rotate.dependencies && rotate.bytes <= stock.bytes * 1.15 ? 'advance' : 'hold';
console.log('site and producer counts', [0, 1].map(i => sum(report.denominators.map(t => t[i]))));
console.table(totals);
console.log(decision);
if (!fresh) assert.equal(report.decision, decision);
