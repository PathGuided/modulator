import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/calibration/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
const sum = xs => xs.reduce((a, b) => a + b, 0);
function collect(path) {
  const raw = readFileSync(path, 'utf8');
  assert.doesNotMatch(raw, /auth failed/i);
  const [header, ...records] = raw.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash, planHash);
  const outcomes = jobs.map((job, i) => {
    const [model, pin, provider] = ROUTES[job.model];
    const rows = records.filter(row => row.i === i);
    const result = rows.pop().outcome;
    for (const [k, v] of Object.entries(job)) assert.equal(result[k], v);
    assert.equal(rows.length, result.turns * 2);
    const bills = [];
    for (let turn = 1; turn <= result.turns; turn++) {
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
    for (const k of ['clean', 'passed', 'checks', 'edits', 'errors', 'reads', 'turns', 'input', 'output']) row[k] = paired.map(o => o[k]);
    row.costs = paired.map(o => o.usd);
  }
  result.totalUsd = sumUsd(result.scores);
  return result;
}

const path = process.argv[2];
const report = path ? collect(path) : read('result');
if (path) console.log(JSON.stringify(report));
else summarize(plan, report);
assert.equal(report.totalUsd, sumUsd(report.scores));
for (const model of plan.models) {
  const rows = report.scores.filter(r => r.model === model);
  for (const r of rows) {
    assert.equal(r.usd, sum(r.costs));
    for (const k of ['clean', 'passed', 'checks', 'edits', 'errors', 'reads', 'turns', 'input', 'output']) {
      assert.equal(r[k].length, plan.tasks.length);
      assert(r[k].every(n => ['clean', 'passed'].includes(k) ? typeof n === 'boolean' : Number.isSafeInteger(n) && n >= 0));
    }
    console.log(model, r.arm, r.marks, r.clean.map(Number).join(''), sum(r.turns), sum(r.edits),
      sum(r.reads), sum(r.errors), sum(r.checks), r.passed.map(Number).join(''), sum(r.input), sum(r.output), r.usd, r.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock'), measured = rows.find(r => r.arm === 'measured');
  const label = rows.find(r => r.arm === 'label');
  const clean = rows.every(r => /^[PF]{2}$/.test(r.marks));
  const eligible = clean && [...stock.marks].sort().join('') === 'FP' && measured.marks === 'PP' && label.marks !== 'PP' &&
    stock.passed.every((pass, i) => !pass || measured.passed[i]);
  assert.deepEqual(stock.clean, [true, false]);
  for (const r of rows) assert.deepEqual(r.clean, stock.clean);
  console.log('eligible', eligible);
  if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
}
