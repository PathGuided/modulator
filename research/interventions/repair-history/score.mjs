import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import pilot from './trials/pilot/plan.json' with { type: 'json' };
import panel from './trials/panel/plan.json' with { type: 'json' };
const confirm = process.argv.includes('--panel');
const plan = confirm ? panel : pilot;

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, confirm ? '085abc428d735408de03c6393c8afded09718b1100e76a192ffac94d857002d1' : 'b653c7cf3222e7901806d81b77a48bb80526870134fbe42f907679f9df0b9ef0');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['reads', 'turns', 'input', 'output', 'finished', 'edits', 'checks', 'verified',
  'exact', 'restored', 'peer', 'offered', 'delivered', 'consulted', 'failures'];
function collect(path) {
  const raw = readFileSync(path, 'utf8');
  assert.doesNotMatch(raw, /auth failed/i);
  const [header, ...records] = raw.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash, planHash);
  let spent = 0;
  const outcomes = jobs.map((job, i) => {
    const rows = records.filter(r => r.i === i);
    const result = rows.pop().outcome;
    for (const [key, value] of Object.entries(job)) assert.equal(result[key], value);
    const [model, pin, provider] = ROUTES[job.model];
    const bills = [];
    for (let n = 1; n <= result.turns; n++) {
      const sent = rows.shift(), bill = rows.shift();
      assert.deepEqual([sent.stage, sent.model, sent.pin, sent.turn], ['sent', model, pin, n]);
      assert.deepEqual([bill.stage, bill.model, bill.provider, bill.turn], ['billed', model, provider, n]);
      assert(spent + sent.reserve < plan.budgetUsd && bill.usd >= 0 && bill.usd <= sent.reserve);
      spent += bill.usd;
      bills.push(bill);
    }
    assert.equal(rows.length, 0);
    assert.equal(sum(bills.map(b => b.usd)), result.usd);
    assert.equal(result.mark === 'C', bills.at(-1).stop === 'length');
    return { ...result, input: sum(bills.map(b => b.input)), output: sum(bills.map(b => b.output)) };
  });
  assert.equal(records.length, sum(outcomes.map(o => o.turns * 2 + 1)));
  const report = score(plan, { outcomes, planHash, date: header.start.slice(0, 10) });
  for (const s of report.scores) {
    const pair = plan.tasks.map(t => outcomes.find(o => o.model === s.model && o.arm === s.arm && o.task === t));
    for (const k of fields) s[k] = pair.map(o => o[k] ?? null);
    s.costs = pair.map(o => o.usd);
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}
const path = process.argv.slice(2).find(v => !v.startsWith('--'));
const report = path ? collect(path) : JSON.parse(readFileSync(new URL('./trials/' + plan.id + '/result.json', import.meta.url)));
if (path) console.log(JSON.stringify(report));
else summarize(plan, report);
assert.equal(report.totalUsd, sumUsd(report.scores));
for (const model of plan.models) {
  const rows = report.scores.filter(r => r.model === model);
  for (const row of rows) {
    assert.equal(row.usd, sumUsd(row.costs.map(usd => ({ usd }))));
    for (const k of fields) assert.equal(row[k].length, plan.tasks.length);
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      assert.equal(mark === 'P', row.exact[i] && row.verified[i] && row.finished[i]);
      if (row.exact[i]) assert(row.restored[i] && row.peer[i]);
      if (row.verified[i]) assert(row.edits[i] && row.checks[i]);
      assert.equal(row.offered[i], row.arm !== 'stock');
      if (row.arm !== 'ask') assert.equal(row.delivered[i], row.offered[i]);
    }
    console.log(model, row.arm, row.marks, row.restored, row.peer, row.delivered, sum(row.reads), sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock');
  for (const row of rows.filter(r => r !== stock)) {
    if (confirm) {
      const passes = r => [...r.marks].filter(m => m === 'P').length;
      const losses = [...stock.marks].filter((m, i) => m === 'P' && row.marks[i] !== 'P').length;
      const gains = [...stock.marks].filter((m, i) => m === 'F' && row.marks[i] === 'P').length;
      const ratio = passes(row) && passes(stock) ? (row.usd / passes(row)) / (stock.usd / passes(stock)) : Infinity;
      const c = plan.criteria;
      const clean = rows.every(r => /^[PF]+$/.test(r.marks)) && rows.find(r => r.arm === 'inline').delivered.every(Boolean);
      const ok = clean && passes(row) === plan.tasks.length && gains >= c.minImprovedTasks &&
        gains - losses >= c.minNetGains && losses <= c.maxLosses && ratio <= c.maxCostPerPassRatio;
      const decision = ok ? 'advance' : losses ? 'retire' : 'hold';
      const resetErrors = row.restored.filter((b, i) => b === false && plan.tasks[i].endsWith('-reset')).length;
      console.log(model, row.arm, decision, { gains, losses, ratio, resetErrors });
      if (!path) assert.equal(report.byModel[model][row.arm === 'inline' ? 'decision' : 'ask'], decision);
      continue;
    }
    const eligible = rows.every(r => /^[PF]+$/.test(r.marks)) && stock.marks === 'PF' &&
      row.marks === 'PP' && row.delivered[1] && row.usd / 2 <= plan.criteria.maxCostPerPassRatio * stock.usd;
    console.log(model, row.arm, 'eligible', eligible);
  }
  if (!path && !confirm) assert.equal(report.byModel[model].decision, 'hold');
}
