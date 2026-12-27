import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

const [, , id = 'pilot', path] = process.argv;
const read = name => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
const sum = xs => xs.reduce((a, b) => a + b, 0);
function collect(path) {
  const raw = readFileSync(path, 'utf8');
  assert.doesNotMatch(raw, /auth failed/i);
  const [header, ...records] = raw.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash, planHash);
  const outcomes = jobs.map((job, i) => {
    const rows = records.filter(row => row.i === i);
    const result = rows.pop().outcome;
    for (const [k, v] of Object.entries(job)) assert.equal(result[k], v);
    assert.equal(rows.length, result.turns * 2);
    const bills = [];
    for (let turn = 1; turn <= result.turns; turn++) {
      const [model, pin, provider] = ROUTES[job.model];
      const sent = rows.shift(), bill = rows.shift();
      assert.deepEqual([sent.stage, sent.model, sent.pin, sent.turn], ['sent', model, pin, turn]);
      assert.deepEqual([bill.stage, bill.model, bill.provider, bill.turn], ['billed', model, provider, turn]);
      assert(bill.usd >= 0 && bill.usd <= sent.reserve);
      bills.push(bill);
    }
    assert.equal(result.usd, sum(bills.map(b => b.usd)));
    assert.equal(result.mark === 'C', bills.at(-1).stop === 'length');
    return { ...result, input: sum(bills.map(b => b.input)), output: sum(bills.map(b => b.output)) };
  });
  assert.equal(records.length, sum(outcomes.map(o => 1 + 2 * o.turns)));
  const result = score(plan, { planHash, outcomes, date: header.start.slice(0, 10) });
  for (const row of result.scores) {
    const paired = plan.tasks.map(task => outcomes.find(o => o.model === row.model && o.task === task && o.arm === row.arm));
    for (const k of ['final', 'edits', 'errors', 'turns', 'checks', 'reads', 'extra', 'input', 'output']) row[k] = paired.map(o => o[k]);
    row.costs = paired.map(o => o.usd);
  }
  result.totalUsd = sumUsd(result.scores);
  return result;
}


const report = path ? collect(path) : read('result');
if (path) console.log(JSON.stringify(report));
else summarize(plan, report);
assert.equal(report.totalUsd, sumUsd(report.scores));
for (const model of plan.models) {
  const rows = report.scores.filter(r => r.model === model);
  for (const r of rows) {
    assert.equal(r.usd, sumUsd(r.costs.map(usd => ({ usd }))));
    for (const k of ['final', 'edits', 'errors', 'turns', 'checks', 'reads', 'extra', 'input', 'output']) {
      assert.equal(r[k].length, plan.tasks.length);
      assert(r[k].every(n => k === 'final' ? typeof n === 'boolean' : Number.isSafeInteger(n) && n >= 0));
    }
    assert(r.turns.every(n => n > 0));
    assert(r.final.every((ok, i) => r.marks[i] !== 'P' || (ok && r.edits[i] && r.checks[i])));
    console.log(model, r.arm, r.marks, r.final.map(Number).join(''), sum(r.turns),
      sum(r.checks), sum(r.reads), sum(r.extra), sum(r.input), sum(r.output), r.usd, r.elapsedMs);
  }
  const [stock, spread, typed] = ['stock', 'spread', 'typed'].map(a => rows.find(r => r.arm === a));
  const clean = rows.every(r => /^[PF]+$/.test(r.marks));
  if (id === 'pilot') {
    const eligible = clean && [...stock.marks].sort().join('') === 'FP' && typed.marks === 'PP' &&
      spread.marks.includes('F') && !sum(typed.extra);
    console.log('eligible', eligible);
    if (!path) assert.equal(report.byModel[model].decision, 'hold');
    continue;
  }
  const even = rows.find(r => r.arm === 'even');
  const wins = r => [...typed.marks].filter((mark, i) => mark === 'P' && r.marks[i] !== 'P').length;
  const losses = r => [...typed.marks].filter((mark, i) => mark !== 'P' && r.marks[i] === 'P').length;
  const net = r => wins(r) - losses(r);
  const regression = stock.final.some((ok, i) => ok && !typed.final[i]);
  const decision = regression || net(stock) <= 0 ? 'retire'
    : clean && wins(stock) >= 2 && !losses(stock) && net(spread) > 0 && net(even) > 0 &&
      typed.final.every(Boolean) && sum(typed.checks) <= sum(stock.checks) &&
      sum(typed.extra) <= sum(stock.extra) && typed.usd <= stock.usd * 1.2 ? 'advance' : 'hold';
  console.log('net vs stock, spread, even', [stock, spread, even].map(net), decision);
  if (!path) assert.equal(report.byModel[model].decision, decision);
}
