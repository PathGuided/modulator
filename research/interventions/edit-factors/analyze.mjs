import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './schema.mjs';
import { apply, bytes, files, grade, requests, sizes } from './replay.mjs';
import { meter, sensitivity } from './volume.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/replay/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '43335908fa407fdbaccfec5f1d7d44f804970d4fa89376efefff4693cd2c78b1');
assert.deepEqual(arms, Object.keys(plan.arms));
const perArm = fn => Object.fromEntries(arms.map(a => [a, fn(a)]));
const cases = new Map([...new Set(jobs.map(j => j.task))].map(t => [t, files(t)]));
async function replay(mode) {
  const outcomes = [], totals = perArm(() => ({}));
  let calls = 0, refused = 0, wrong = 0, shorter = 0;
  for (const [task, batch] of cases) {
    const counters = perArm(meter);
    let mark = 'P';
    for (const file of batch) {
      calls++;
      const args = requests({ path: file.path, edits: file[mode] });
      if (bytes(args.factor) < bytes(args.terse)) shorter++;
      let stock;
      for (const arm of arms) {
        const result = await apply(file.source, args[arm], arm);
        if (arm === 'stock') stock = result;
        assert(result.output === stock.output && result.response === stock.response, 'Projection disagreement');
        counters[arm].turn(bytes(args[arm]), result.response);
      }
      if (grade(stock.output, file.expected) === 'F') {
        mark = 'F';
        if (stock.output === null) refused++;
        else wrong++;
      }
    }
    for (const job of jobs.filter(j => j.task === task)) {
      outcomes.push({ ...job, mark, usd: 0 });
      const ledger = counters[job.arm];
      ledger.turn();
      const total = totals[job.arm];
      for (const [key, amount] of Object.entries(ledger.stats)) total[key] = (total[key] ?? 0) + amount;
    }
  }
  const result = score(plan, { planHash, date: '2026-12-27', outcomes });
  return { result, summary: { calls, shorter, refused, wrong, marks: result.scores[0].marks, totals, ratios: sensitivity(totals) } };
}
const { result: report, summary: one } = await replay('one');
report.declarations = sizes;
report.one = one;
report.three = (await replay('three')).summary;
report.minimal = (await replay('minimal')).summary;
const ratio = one.totals.factor.generated / one.totals.terse.generated;
const decision = ratio >= 1 ? 'retire' :
  ratio <= 0.9 && Object.values(one.ratios).every(r => r.warm < 1) ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify(report, null, 2));
else {
  const result = read('result');
  summarize(plan, result);
  const { finding, next, decision: saved, ...expected } = result;
  assert.equal(saved, decision);
  assert.deepEqual(report, expected);
  console.log(decision, one.marks, one.calls, 'edited files per method');
}
