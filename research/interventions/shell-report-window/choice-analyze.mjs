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
    r.matched = rows.map(o => o.matched == null ? '?' : Number(o.matched)).join('');
    r.pointers = rows.map(o => o.pointer == null ? '?' : Number(o.pointer)).join('');
    r.bytes = rows.map(o => o.bytes ?? null);
    r.tokens = [sum(rows.map(o => o.input)), sum(rows.map(o => o.output))];
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}

const [, , phase, path] = process.argv;
for (const id of phase ? [phase] : ['choice-calibration']) {
  const plan = load(id, 'plan');
  const report = path ? aggregate(plan, path) : load(id, 'result');
  if (path) console.log(JSON.stringify(report));
  else summarize(plan, report);
  assert.equal(report.totalUsd, sumUsd(report.scores));
  for (const model of plan.models) {
    const rows = report.scores.filter(r => r.model === model);
    for (const r of rows) {
      assert([r.kinds, r.matched, r.pointers, r.bytes].every(xs => xs.length === plan.tasks.length));
      for (const [i, mark] of [...r.marks].entries()) {
        const unknown = /[IC]/.test(mark);
        assert.equal(r.bytes[i] === null, unknown);
        assert.equal(r.pointers[i] === '?', unknown);
        assert.equal(r.matched[i] === '?', unknown);
        assert.equal(['absent','unsupported','cutoff'].includes(r.kinds[i]), unknown);
        if (r.matched[i] === '1') assert.equal(r.kinds[i], 'sed');
      }
      console.log(model, r.arm, r.marks, r.matched, r.pointers, sum(r.bytes), r.usd, r.elapsedMs);
    }
    if (id === 'choice-calibration') {
      const stock = rows.find(r => r.arm === 'stock'), sized = rows.find(r => r.arm === 'sized');
      const eligible = [...stock.marks].sort().join('') === 'FP' && /^[PF]{2}$/.test(sized.marks) &&
        sized.marks.includes('P') && sized.matched.includes('1');
      if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
      console.log('eligible', eligible);
    }
  }
}
