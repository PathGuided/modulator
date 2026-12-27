import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import calibration from './trials/pilot/plan.json' with { type: 'json' };
const plan = calibration;
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '4b590176a9635a30de963e7bde1c42a612554be964dbd4180b6ec50f64de94d4');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['reads', 'turns', 'input', 'output', 'verdict', 'blockers', 'located', 'checks',
  'changed', 'reported', 'interventions', 'declined', 'durationsMs', 'peakOutput'];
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
    {
      assert.equal(sum(row.durationsMs), row.elapsedMs);
      assert(row.peakOutput.every((n, i) => n <= row.output[i] && n <= 16384));
    }
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      const fault = plan.tasks[i] === 'shipping';
      const correct = fault ? row.verdict[i] === 'needs-fix' && row.located[i] :
        row.verdict[i] === 'pass' && row.blockers[i] === 0;
      assert.equal(mark === 'P', correct && row.reported[i] && !row.changed[i]);
      assert(!row.reported[i] || row.checks[i] > 0);
      if (row.arm === 'stock') assert.equal(row.interventions[i], 0);
      else assert(!row.changed[i]);
    }
    console.log(model, row.arm, row.marks, row.verdict, row.checks, row.interventions, sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock');
  const inspect = rows.find(r => r.arm === 'inspect');
  console.log('eligible', stock.marks === 'FP' && inspect.marks === 'PP' &&
    inspect.interventions.some(Boolean) && rows.every(r => /^[PF]+$/.test(r.marks)));
  if (!path) assert.equal(report.byModel[model].decision, 'hold');
}
