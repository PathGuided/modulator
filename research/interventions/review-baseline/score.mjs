import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import calibration from './trials/pilot/plan.json' with { type: 'json' };

import replication from './trials/panel/plan.json' with { type: 'json' };
const confirm = process.argv.includes('--panel');
const plan = confirm ? replication : calibration;
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, confirm ? '9f2b4569a42c7014d817e4d057bd96b254b3e08f4648a356d10b566edcbc3a64' : '4e6fdd2b90911c3d9458194084ceb64ea4e89cd8435900f0c2e2550104f1bda3');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['reads', 'diffs', 'turns', 'input', 'output', 'verdict', 'blockers', 'located', 'hit', 'delivered'];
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
      const lost = plan.tasks[i].endsWith('-lost');
      const verdict = row.verdict[i];
      assert(['pass', 'blocked', 'needs-fix'].includes(verdict));
      assert(!row.hit[i] || (row.located[i] && row.blockers[i] === 1));
      assert.equal(mark === 'P', lost ? verdict === 'needs-fix' && row.hit[i] :
        verdict === 'pass' && row.blockers[i] === 0);
      assert(!row.delivered[i] || row.arm === 'record');
    }
    console.log(model, row.arm, row.marks, row.verdict, sum(row.reads), sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock'), record = rows.find(r => r.arm === 'record');
  let decision = 'hold';
  if (!confirm) {
    const eligible = stock.marks === 'FP' && record.marks === 'PP' && record.delivered.every(Boolean);
    console.log(model, 'eligible', eligible);
  } else {
    const pass = r => [...r.marks].filter(m => m === 'P').length;
    const ratio = pass(stock) && pass(record) ? (record.usd / pass(record)) / (stock.usd / pass(stock)) : Infinity;
    let gains = 0, losses = 0, newHits = 0, detections = 0, approvals = 0;
    for (const [i, name] of plan.tasks.entries()) {
      const pair = stock.marks[i] + record.marks[i];
      if (pair === 'FP') gains++;
      if (pair[0] === 'P' && pair[1] !== 'P') losses++;
      if (name.endsWith('-lost')) {
        if (pair === 'FP') newHits++;
        if (pair[1] === 'P') detections++;
      } else if (pair[1] === 'P') approvals++;
    }
    const c = plan.criteria;
    const clean = rows.every(r => /^[PF]+$/.test(r.marks)) && record.delivered.every(Boolean);
    const ok = clean && gains - losses >= c.minNetGains && gains >= c.minImprovedTasks &&
      losses <= c.maxLosses && ratio <= c.maxCostPerPassRatio && approvals === 4 && detections >= 3 && newHits >= 2;
    decision = ok ? 'advance' : clean && gains <= losses ? 'retire' : 'hold';
    console.log({ decision, gains, losses, newHits, detections, approvals, ratio });
  }
  if (!path) assert.equal(report.byModel[model].decision, decision);
}
