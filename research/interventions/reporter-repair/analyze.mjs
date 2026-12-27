import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import plan from './trials/pilot/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '8993116d6565a9ef20f472aa1fee24dc7ac6a6ccf5348e00d9924d045ca0cbf5');
const fields = ['turns', 'input', 'output', 'prompt', 'checks', 'after', 'edits', 'rejected', 'service', 'changed', 'finished'];
const sum = values => values.reduce((a, b) => a + b, 0);

function collect(path) {
  const raw = readFileSync(path, 'utf8');
  assert(!/auth failed/i.test(raw));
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
    s.times = pair.map(o => o.elapsedMs);
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}

const path = process.argv[2];
const report = path ? collect(path) : JSON.parse(readFileSync(new URL('./trials/pilot/result.json', import.meta.url)));
if (!path) summarize(plan, report);
assert.equal(report.totalUsd, sumUsd(report.scores));
for (const model of plan.models) {
  const [stock, typed] = report.scores.filter(r => r.model === model);
  for (const row of [stock, typed]) {
    assert.equal(row.usd, sumUsd(row.costs.map(usd => ({ usd }))));
    assert.equal(row.elapsedMs, sum(row.times));
    for (const k of fields) assert.equal(row[k].length, plan.tasks.length);
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      assert(row.prompt[i] <= row.turns[i] && row.after[i] <= row.checks[i]);
      assert(!row.after[i] || row.prompt[i] > 0);
      if (mark === 'P') assert(row.service[i] && row.finished[i]);
    }
  }
  const eligible = stock.marks === 'FP' && typed.marks === 'PP' && typed.prompt[0] && typed.after[0] &&
    (typed.usd - stock.usd) / 2 <= plan.criteria.maxExtraUsdPerAttempt &&
    (typed.elapsedMs - stock.elapsedMs) / 2 <= plan.criteria.maxExtraMeanMs;
  const decision = eligible ? 'advance' : stock.marks[1] === 'P' && typed.marks[1] !== 'P' ? 'retire' : 'hold';
  if (path) {
    report.byModel ??= {};
    report.byModel[model] = { decision };
  } else {
    assert.equal(report.byModel[model].decision, decision);
    console.log(model, stock.marks, typed.marks, decision);
  }
}
if (path) console.log(JSON.stringify(report, null, 2));
