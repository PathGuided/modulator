import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { approved, mayStart, reserve } from './wire.mjs';
import { effort } from './host.mjs';
import plan from './trials/calibration/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash,'6e719f70f3a1a31b541414861faadf9452b26c49be9578e60a4f007537c9969e');
const file = process.argv[2];
const sum = (rows, key) => rows.reduce((a, row) => a + row[key], 0);

function loadCheckpoint() {
  const raw = readFileSync(file, 'utf8');
  assert.ok(!/auth failed/i.test(raw));
  const [header, ...events] = raw.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash, planHash);
  let spent = 0;
  const rows = jobs.map(({ arm, model }, i) => {
    const bills = [];
    const group = events.filter(event => event.i === i);
    const { ms, ...row } = group.at(-1).outcome;
    assert.equal(group.length, 2 * row.calls + 1);
    for (let turn = 1; turn <= row.calls; turn++) {
      const sent = group[2 * turn - 2], bill = group[2 * turn - 1];
      assert.deepEqual(sent, { i, turn, stage: 'sent', reserve, spent, level: effort(arm,turn) });
      assert.ok(mayStart(spent, plan.budgetUsd));
      assert.equal(bill.turn, turn);
      assert.equal(bill.stage, 'billed');
      assert.equal(bill.provider, approved);
      assert.equal(bill.model, model);
      assert.ok(bill.usd >= 0 && bill.usd <= reserve);
      spent += bill.usd;
      assert.equal(bill.spent, spent);
      bills.push(bill);
    }
    assert.equal(row.mark === 'C', bills.some(b => b.stop === 'length'));
    assert.equal(bills.some(b => b.thought === null) ? null : sum(bills, 'thought'), row.reasoning);
    for (const field of ['input', 'output', 'usd']) assert.equal(sum(bills, field), row[field]);
    return { ...row, elapsedMs: ms, providerMs: sum(bills, 'ms') };
  });
  assert.equal(events.length, 2 * sum(rows, 'calls') + jobs.length);
  return { rows, date: header.start.slice(0, 10) };
}

const source = file ? loadCheckpoint() : JSON.parse(readFileSync(new URL('./trials/calibration/result.json', import.meta.url)));
const { date, rows } = source;
assert.equal(rows.length, jobs.length);
for (const [i, row] of rows.entries()) {
  for (const [field, value] of Object.entries(jobs[i])) assert.equal(row[field], value);
  assert.ok(row.providerMs <= row.elapsedMs && (row.reasoning === null || row.reasoning <= row.output) && row.cached <= row.input);
  if ('PF'.includes(row.mark)) assert.equal(row.mark === 'P', row.finished && !row.missed && !row.regressions);
}
const report = score(plan, { date, planHash, outcomes: rows });
report.totalUsd = sumUsd(report.scores);
report.rows = rows;
for (const arm of report.scores) {
  const attempts = rows.filter(r => r.arm === arm.arm);
  for (const field of ['calls', 'tools', 'reasoning', 'input', 'output', 'cached', 'providerMs']) arm[field] = attempts.some(a=>a[field] === null) ? null : sum(attempts, field);
}
const [stock,...candidates] = report.scores;
const clean = report.scores.every(a => /^[PF]+$/.test(a.marks));
report.nominate = clean && ['FP','PF'].includes(stock.marks)
  ? candidates.filter(a => a.marks === 'PP' && a.usd / 2 <= stock.usd * 1.25)
    .sort((a,b) => a.usd - b.usd)[0]?.arm ?? null : null;
if (file) console.log(JSON.stringify(report, null, 2));
else {
  const { decision, finding, next, ...actual } = source;
  assert.deepEqual(report, actual);
  assert.equal(decision, 'hold');
  console.table(report.scores);
}
