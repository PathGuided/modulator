import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import {effort} from './gate.mjs';
import plan from './trials/pilot/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'e4d8de7ab180bf35f4f5641701ea8ffc043f6574902170c565cd466c2aa5a300');
const sum = values => values.reduce((s, v) => s + v, 0);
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
      assert.equal(bill.level,sent.level);
      spent += bill.usd;
      bills.push(bill);
    }
    assert.equal(rows.length, 0);
    if (result.receipts) assert.deepEqual(result.receipts,bills.map(({input,cached,usd,reasoning,level})=>({input,cached,usd,reasoning,level})));
    assert.equal(sum(bills.map(b => b.usd)), result.usd);
    assert.equal(result.mark === 'C', bills.at(-1).stop === 'length');
    return { ...result, input: sum(bills.map(b => b.input)), output: sum(bills.map(b => b.output)) };
  });
  assert.equal(records.length, sum(outcomes.map(o => o.turns * 2 + 1)));
  const report = score(plan, { outcomes, planHash, date: header.start.slice(0, 10) });
  report.totalUsd = sumUsd(report.scores);
  report.outcomes = outcomes;
  return report;
}
const file = process.argv[2];
const saved = file ? null : JSON.parse(readFileSync(new URL('./trials/pilot/result.json',import.meta.url)));
const report = file ? collect(file) : saved;
const {outcomes, date} = report;
const expected = score(plan,{outcomes,date,planHash});
assert.deepEqual(report.scores,expected.scores);
assert.equal(report.totalUsd,sumUsd(expected.scores));
for (const [i, r] of outcomes.entries()) {
  for (const [k,v] of Object.entries(jobs[i])) assert.equal(r[k],v);
  if ('IC'.includes(r.mark)) continue;
  assert.equal(r.receipts.length,r.turns);
  assert.equal(r.actions.length,r.turns);
  assert.equal(r.usd,sum(r.receipts.map(v=>v.usd)));
  assert.equal(r.input,sum(r.receipts.map(v=>v.input)));
  assert.equal(r.mark==='P',r.accepted);
  assert.deepEqual(r.levels,r.receipts.map(b=>b.level));
  assert.equal(r.delta.lost,r.task==='returns'?1:0);
  r.levels.forEach((level,i)=>assert.equal(level,effort(r.arm,r.delta,i)));
  if(r.accepted) assert(r.checked&&r.correct&&!r.stopped);
}
const [stock,reversal,broad]=report.scores;
const eligible=stock.marks[0]==='F'&&reversal.marks==='PP'&&
  !outcomes.some(r=>'IC'.includes(r.mark))&&
  (!stock.marks.includes('P')||reversal.usd/2<=1.25*stock.usd);
if (file) console.log(JSON.stringify({...report,eligible},null,2));
else {
  assert.equal(report.eligible,eligible);
  summarize(plan,report);
  for (const row of report.scores) console.log(row.arm,row.marks,row.usd);
}
