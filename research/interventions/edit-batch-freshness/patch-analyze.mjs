import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

const sum = xs => xs.reduce((a, b) => a + b, 0);
const load = (id, name) => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + name + '.json', import.meta.url)));

function aggregate(plan, path) {
  const { jobs, planHash } = assignments(plan);
  const raw = readFileSync(path, 'utf8');
  assert(!/auth failed/i.test(raw));
  const [start, ...events] = raw.trim().split('\n').map(JSON.parse);
  assert.equal(planHash, start.planHash);
  assert.equal(events.length, 3 * jobs.length);
  const outcomes = jobs.map((job, i) => {
    const [sent, bill, last] = events.slice(i * 3, i * 3 + 3);
    const row = last.outcome;
    const [model, pin, provider] = ROUTES[job.model];
    assert.deepEqual([sent.i, sent.model, sent.pin, sent.stage], [i, model, pin, 'sent']);
    assert.deepEqual([bill.i, bill.model, bill.provider, bill.stage], [i, model, provider, 'billed']);
    assert.equal(last.i, i);
    for (const [key, value] of Object.entries(job)) assert.equal(row[key], value);
    assert(row.usd === bill.usd && row.usd <= sent.reserve);
    assert.equal(row.elapsedMs, bill.elapsedMs);
    assert.equal(row.mark === 'C', bill.stop === 'length');
    return { ...row, input: bill.input, output: bill.output };
  });
  const report = score(plan, { planHash, outcomes, date: start.start.slice(0, 10) });
  for (const r of report.scores) {
    const rows = plan.tasks.map(task => outcomes.find(o => o.model === r.model && o.arm === r.arm && o.task === task));
    r.kinds = rows.map(o => o.kind);
    r.tokens = [sum(rows.map(o => o.input)), sum(rows.map(o => o.output))];
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}

const [, , phase, path] = process.argv;
for (const id of phase ? [phase] : ['calibration']) {
  const plan = load(id, 'plan');
  const report = path ? aggregate(plan, path) : load(id, 'result');
  if (path) console.log(JSON.stringify(report));
  else summarize(plan, report);
  assert.equal(report.totalUsd, sumUsd(report.scores));
  for (const model of plan.models) {
    const rows = report.scores.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.kinds.length, plan.tasks.length);
      const marks = { complete: 'P', partial: 'F', inspect: 'F', miss: 'F', absent: 'I', invalid: 'I', cutoff: 'C' };
      assert.equal(r.kinds.map(k => marks[k]).join(''), r.marks);
      console.log(model, r.arm, r.marks, r.kinds.join(','), r.usd, r.elapsedMs);
    }
    const row = arm => rows.find(r => r.arm === arm);
    const stock = row('stock'), candidate = row('invalidate');
    const clean = rows.every(r => /^[PF]+$/.test(r.marks));
    const losses = plan.tasks.filter((_, i) => stock.marks[i] === 'P' && candidate.marks[i] !== 'P');
    if (id === 'calibration') {
      const eligible = [...stock.marks].sort().join('') === 'FP' && clean && !losses.length && candidate.marks[1] === 'P';
      if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
      console.log('eligible', eligible);
    }
  }
}
