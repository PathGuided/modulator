import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import plan from './trials/pilot/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '2215749f098844118f969cc295cc9fe17885302da38442be435daca5fd703fd8');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['reads', 'turns', 'input', 'output', 'exact', 'confirmed', 'finished', 'edits', 'checks', 'count', 'delivered'];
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
      assert.equal(row.confirmed[i], row.count[i].length === 2 && row.count[i].every(n => n >= 2));
      assert.equal(mark === 'P', row.exact[i] && row.confirmed[i] && row.finished[i]);
      assert.equal(row.delivered[i], row.arm !== 'stock');
      if (!row.edits[i]) {
        const pass = i === 0 ? [2,1] : [2,2];
        for (const call of row.checks[i]) {
          assert([1,2,-1,-2].includes(call));
          if (call > 0) pass[call-1]++;
          else pass[-call-1] = 0;
        }
        assert.deepEqual(pass, row.count[i]);
      }
    }
    console.log(model, row.arm, row.marks, row.count, sum(row.reads), sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock');
  for (const row of rows.filter(r => r !== stock)) {
    const eligible = rows.every(r => /^[PF]+$/.test(r.marks)) && stock.marks === 'FP' &&
      row.marks === 'PP' && row.delivered.every(Boolean) && row.checks.flat().length <= 2;
    console.log(model, row.arm, 'eligible', eligible);
  }
  if (!path) assert.equal(report.byModel[model].decision, 'hold');
}
