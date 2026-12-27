import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const [, , id = 'calibration', file] = process.argv;
assert(/^[a-z-]+$/.test(id));
const load = name => JSON.parse(readFileSync(new URL('./trials/' + id + '/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { jobs, planHash } = assignments(plan);
const sum = xs => xs.reduce((a, b) => a + b, 0);
const pins = {
  'deepseek/deepseek-v4.1-flash-1214': ['pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistral/contributor', 'Mistral']
};

function aggregate() {
  const text = readFileSync(file, 'utf8');
  assert(!/auth failed/i.test(text));
  const [header, ...events] = text.trim().split('\n').map(JSON.parse);
  assert.equal(header.planHash, planHash);
  let spent = 0;
  const rows = jobs.map((job, i) => {
    const eventsForJob = events.filter(e => e.i === i);
    const result = eventsForJob.at(-1)?.outcome;
    assert(result && result.turns > 0 && eventsForJob.length === 2 * result.turns + 1);
    for (const [key, value] of Object.entries(job)) assert.equal(result[key], value);
    const [pin, provider] = pins[job.model];
    let ms = 0, usd = 0, input = 0, output = 0;
    for (let j = 0; j < result.turns; j++) {
      const sent = eventsForJob[2 * j], bill = eventsForJob[2 * j + 1];
      assert.deepEqual([sent.stage, sent.turn, sent.model, sent.pin], ['sent', j + 1, job.model, pin]);
      assert.deepEqual([bill.stage, bill.turn, bill.model, bill.provider], ['billed', j + 1, job.model, provider]);
      assert(bill.cost >= 0 && bill.cost <= sent.reserve && spent + sent.reserve < plan.budgetUsd);
      spent += bill.cost;
      assert.equal(spent, bill.spent);
      ms += bill.ms;
      usd += bill.cost;
      input += bill.input;
      output += bill.output;
    }
    assert.equal(result.mark === 'C', eventsForJob.at(-2).stop === 'length');
    assert.equal(usd, result.usd);
    assert(ms <= result.elapsedMs);
    return { ...result, input, output, providerMs: ms };
  });
  assert.equal(events.length, sum(rows.map(r => 2 * r.turns + 1)));
  return { date: header.start.slice(0, 10), rows };
}
const saved = file ? null : load('result');
const { date, rows } = saved || aggregate();
assert.equal(rows.length, jobs.length);
for (const [i, row] of rows.entries()) {
  for (const [key, value] of Object.entries(jobs[i])) assert.equal(row[key], value);
  assert.equal(row.mark === 'P', row.reason === 'pass');
  assert(row.providerMs <= row.elapsedMs && row.turns > 0);
  if (id === 'services') {
    assert.equal(typeof row.defaultImport, 'boolean');
    assert.equal(typeof row.targetedCjs, 'boolean');
  }
}
const report = score(plan, { planHash, date, outcomes: rows });
report.totalUsd = sumUsd(report.scores);
for (const s of report.scores) {
  const group = rows.filter(r => r.model === s.model && r.arm === s.arm);
  for (const key of ['turns', 'reads', 'rejected', 'providerMs', 'input', 'output']) s[key] = sum(group.map(r => r[key]));
}
report.rows = rows;
if (file) console.log(JSON.stringify(report, null, 2));
else {
  const { byModel, finding, next, ...actual } = saved;
  assert.deepEqual(report, actual);
  if (id === 'services') {
    for (const r of assessModels(plan, saved, summarize(plan, saved))) {
      const protocol = report.scores.some(s => s.model === r.model && /[IC]/.test(s.marks));
      const verdict = r.status === 'promising' && !protocol ? 'advance' :
        r.losses > r.validGains ? 'retire' : 'hold';
      assert.equal(verdict, byModel[r.model].decision);
      console.log(r.model, verdict, r.controlPasses, r.passes, r.validGains, r.losses);
    }
  } else for (const model of plan.models) {
    const [stock, guarded] = report.scores.filter(s => s.model === model);
    const eligible = !/[IC]/.test(stock.marks + guarded.marks) &&
      stock.marks.split('P').length === 2 && guarded.marks.includes('P');
    assert.equal(byModel[model].decision, 'hold');
    console.log(model, stock.marks, guarded.marks, 'panel eligibility', eligible);
  }
  console.log(report.totalUsd, finding, next);
}
