import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';

const sum = numbers => numbers.reduce((a, b) => a + b, 0);
const load = (id, name) => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + name + '.json', import.meta.url)));
const count = (xs, value) => xs.filter(x => x === value).length;
function aggregate(plan, path) {
  const lines = readFileSync(path, 'utf8');
  assert(!/auth failed/i.test(lines));
  const [header, ...events] = lines.trim().split('\n').map(JSON.parse);
  const { jobs, planHash } = assignments(plan);
  assert.equal(header.planHash, planHash);
  assert(events.every(e => jobs[e.i] && Number.isInteger(e.i)));
  const outcomes = jobs.map((job, i) => {
    const session = events.filter(e => e.i === i);
    const row = session.at(-1)?.outcome;
    assert(row && session.length === 2 * row.turns + 1);
    for (const [key, value] of Object.entries(job)) assert.equal(row[key], value);
    const [pin, provider] = {
      'deepseek/deepseek-v4.1-flash-1214': ['pareto-inference/fp8', 'Pareto Inference'],
      'mistralai/mistral-5-nano': ['mistral/contributor', 'Mistral'],
    }[job.model];
    let ms = 0, cost = 0, input = 0, output = 0;
    for (let turn = 1; turn <= row.turns; turn++) {
      const sent = session[2 * turn - 2], bill = session[2 * turn - 1];
      assert.deepEqual([sent.stage, sent.turn, sent.model, sent.pin], ['sent', turn, job.model, pin]);
      assert.deepEqual([bill.stage, bill.turn, bill.model, bill.provider], ['billed', turn, job.model, provider]);
      assert(bill.cost >= 0 && bill.cost <= sent.reserve && bill.spent < plan.budgetUsd);
      ms += bill.ms;
      input += bill.input;
      output += bill.output;
      cost += bill.cost;
    }
    assert.equal(row.usd, cost);
    assert(ms <= row.elapsedMs);
    assert.equal(row.mark === 'P', row.reason === '183 tests passed');
    assert.equal(row.mark === 'C', session.at(-2).stop === 'length');
    return { ...row, input, output, ms };
  });
  const report = score(plan, { planHash, date: header.start.slice(0, 10), outcomes });
  for (const row of report.scores) {
    const rows = plan.tasks.map(task => outcomes.find(o => o.arm === row.arm && o.model === row.model && o.task === task));
    row.turns = rows.map(r => r.turns);
    row.reruns = rows.map(r => count(r.actions, 'rerun'));
    row.reasons = rows.map(r => r.reason);
    row.actions = Object.fromEntries(['report', 'source', 'rerun', 'submit', 'invalid'].map(action =>
      [action, sum(rows.map(r => count(r.actions, action)))]));
    row.tokens = [sum(rows.map(r => r.input)), sum(rows.map(r => r.output))];
    row.providerMs = sum(rows.map(r => r.ms));
    if (plan.id !== 'calibration') {
      row.taskUsd = rows.map(r => r.usd);
      row.taskMs = rows.map(r => r.elapsedMs);
      row.telemetry = rows.map(r => r.telemetry);
      row.threeRejected = rows.map(r => count(r.actions, 'invalid') >= 3);
    }
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}

function check(plan, report) {
  assert.equal(report.totalUsd, sumUsd(report.scores));
  for (const r of report.scores) {
    assert([r.turns, r.reruns, r.reasons].every(xs => xs.length === plan.tasks.length));
    assert(r.providerMs <= r.elapsedMs);
    assert(r.turns.every(n => Number.isSafeInteger(n) && n > 0));
    assert.equal(r.actions.rerun, sum(r.reruns));
    if (plan.id !== 'calibration') {
      assert([r.telemetry, r.taskUsd, r.taskMs].every(xs => xs.length === plan.tasks.length));
      assert(Math.abs(sum(r.taskUsd) - r.usd) < 1e-10);
      assert.equal(sum(r.taskMs), r.elapsedMs);
      const invalid = r.telemetry.map(t => sum(Object.values(t.rejected)));
      assert.equal(sum(invalid), r.actions.invalid);
      assert.deepEqual(invalid.map(n => n >= 3), r.threeRejected);
      for (const [i, t] of r.telemetry.entries()) {
        assert(t.invalidBatches <= r.turns[i] && t.triple * 3 <= invalid[i]);
        assert(t.ignored >= 0 && t.ignored <= r.actions.report + r.actions.source);
      }
    }
    for (const [i, reason] of r.reasons.entries()) {
      assert.equal(reason === '183 tests passed', r.marks[i] === 'P');
      assert.equal(reason === 'protocol', /[IC]/.test(r.marks[i]));
    }
    console.log(r.model, r.arm, r.marks, sum(r.turns), sum(r.reruns), r.elapsedMs, r.usd);
  }
  if (['calibration', 'native-read'].includes(plan.id)) {
    for (const model of plan.models) {
      const rows = report.scores.filter(r => r.model === model);
      const passes = arm => count([...rows.find(r => r.arm === arm).marks], 'P');
      const eligible = passes('stock') === 1 && passes('inline') > 0 && !rows.some(r => r.marks.includes('C'));
      console.log(model, 'eligible', eligible);
      if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
    }
  }
}

const [, , phase, path] = process.argv;
for (const id of phase ? [phase] : ['calibration', 'native-read']) {
  const plan = load(id, 'plan');
  const report = path ? aggregate(plan, path) : load(id, 'result');
  if (path) console.log(JSON.stringify(report));
  else summarize(plan, report);
  check(plan, report);
}
