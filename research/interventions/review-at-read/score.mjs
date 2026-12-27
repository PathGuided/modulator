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
assert.equal(planHash, confirm ? '59054725af37714b6e27dfde59eb586ece83b8da2a75bbf3ef2d50edafc94d17' : '9e86deaa820fe149d45fcfa09080f22c4236d4cdbae0299d632ab215c1944b66');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['reads', 'diffs', 'turns', 'input', 'output', 'verdict', 'blockers', 'located', 'hit', 'delivered', 'first'];
// Panel diagnostics only. The decision uses the original criteria and full totals.
if (confirm) fields.push('peakOutput', 'durationsMs');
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
    return { ...result, peakOutput: Math.max(...bills.map(b => b.output)),
      durationsMs: result.elapsedMs, input: sum(bills.map(b => b.input)), output: sum(bills.map(b => b.output)) };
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
    if (confirm) {
      assert.equal(sum(row.durationsMs), row.elapsedMs);
      assert(row.peakOutput.every((n, i) => n <= row.output[i] && n <= 16384));
    }
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      const lost = plan.tasks[i].endsWith('-lost');
      const verdict = row.verdict[i];
      assert(['pass', 'blocked', 'needs-fix'].includes(verdict));
      assert(!row.hit[i] || (row.located[i] && row.blockers[i] === 1));
      assert.equal(mark === 'P', lost ? verdict === 'needs-fix' && row.hit[i] :
        verdict === 'pass' && row.blockers[i] === 0);
      assert.equal(row.delivered[i], row.first[i] > 0);
      assert(row.first[i] <= row.turns[i]);
      if (row.arm === 'stock') assert(!row.delivered[i]);
      else if (row.arm === 'record') assert(row.first[i] === 1 || !row.delivered[i]);
      else if (row.delivered[i]) assert(row.first[i] > 1 && row.reads[i] > 0);
    }
    console.log(model, row.arm, row.marks, row.verdict, sum(row.reads), sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock');
  if (confirm) {
    const decision = evaluate(stock, rows.find(r => r.arm === 'record'), rows.find(r => r.arm === 'quote'));
    if (!path) assert.equal(report.byModel[model].decision, decision);
    continue;
  }
  for (const row of rows.filter(r => r !== stock)) {
    const eligible = rows.every(r => /^[PF]+$/.test(r.marks)) &&
      stock.marks === 'FP' && row.marks === 'PP' && row.delivered.every(Boolean);
    console.log(model, row.arm, 'eligible', eligible);
  }
  if (!path) assert.equal(report.byModel[model].decision, 'hold');
}

function evaluate(stock, record, quote) {
  const pass = r => [...r.marks].filter(m => m === 'P').length;
  const ratio = pass(stock) && pass(quote) ? (quote.usd / pass(quote)) / (stock.usd / pass(stock)) : Infinity;
  const clean = [stock, record, quote].every(r => /^[PF]+$/.test(r.marks)) &&
    [record, quote].every(r => r.delivered.every(Boolean));
  let gains = 0, losses = 0, newHits = 0, detections = 0, approvals = 0, lostRecord = 0;
  for (const [i, task] of plan.tasks.entries()) {
    const pair = stock.marks[i] + quote.marks[i];
    if (pair === 'FP') gains++;
    if (pair[0] === 'P' && pair[1] !== 'P') losses++;
    if (record.marks[i] === 'P' && pair[1] !== 'P') lostRecord++;
    if (task.endsWith('-lost')) {
      if (pair === 'FP') newHits++;
      if (pair[1] === 'P') detections++;
    } else if (pair[1] === 'P') approvals++;
  }
  const c = plan.criteria;
  const ok = clean && gains - losses >= c.minNetGains && gains >= c.minImprovedTasks &&
    losses <= c.maxLosses && ratio <= c.maxCostPerPassRatio && approvals === 4 && detections >= 3 &&
    newHits >= 2 && !lostRecord && pass(quote) > pass(record);
  const decision = ok ? 'advance' : clean && gains <= losses ? 'retire' : 'hold';
  console.log({ decision, gains, losses, newHits, detections, approvals, lostRecord, ratio });
  return decision;
}
