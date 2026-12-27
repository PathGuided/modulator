import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

const [, , id, path] = process.argv;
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
    const partner = job.model.startsWith('deepseek/') ? 'mistralai/mistral-5-nano' : 'deepseek/deepseek-v4.1-flash-1214';
    const rows = records.filter(row => row.i === i);
    const result = rows.pop().outcome;
    for (const [k, v] of Object.entries(job)) assert.equal(result[k], v);
    assert.equal(rows.length, result.turns * 2);
    const bills = [];
    for (let turn = 1; turn <= result.turns; turn++) {
      const [model, pin, provider] = ROUTES[turn === 1 ? job.model : partner];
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
    for (const k of ['delivered', 'edits', 'errors', 'turns', 'input', 'output']) row[k] = paired.map(o => o[k]);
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
    for (const k of ['delivered', 'edits', 'errors', 'turns', 'input', 'output']) {
      assert.equal(r[k].length, plan.tasks.length);
      assert(r[k].every(n => k === 'delivered' ? typeof n === 'boolean' : Number.isSafeInteger(n) && n >= 0));
    }
    assert(r.turns.every((turn, i) => r.delivered[i] ? turn > 1 : turn === 1));
    console.log(model, r.arm, r.marks, r.delivered.map(Number).join(''), sum(r.turns), sum(r.edits),
      sum(r.errors), sum(r.input), sum(r.output), r.usd, r.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock'), rescue = rows.find(r => r.arm === 'rescue');
  const clean = rows.every(r => /^[PF]+$/.test(r.marks));
  if (id === 'pilot') {
    const eligible = clean && [...stock.marks].sort().join('') === 'FP' && rescue.marks === 'PP' &&
      (!rescue.delivered[0] || stock.delivered[0]);
    console.log('eligible', eligible);
    if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
  } else {
    assert.equal(id, 'panel');
    const wins = plan.tasks.filter((_, i) => stock.marks[i] !== 'P' && rescue.marks[i] === 'P');
    const losses = plan.tasks.filter((_, i) => stock.marks[i] === 'P' && rescue.marks[i] !== 'P');
    const families = new Set(wins.map(t => t.split('-')[0]));
    const pairs = rescue.marks.match(/../g).filter(s => s === 'PP').length;
    const cleanFlags = r => plan.tasks.filter((t, i) => t.endsWith('-direct') && r.delivered[i]).length;
    const passes = r => [...r.marks].filter(m => m === 'P').length;
    const ratio = passes(rescue) && passes(stock) && stock.usd > 0
      ? (rescue.usd / passes(rescue)) / (stock.usd / passes(stock)) : undefined;
    const selective = r => plan.tasks.filter((task, i) =>
      task.endsWith('-direct') && !r.delivered[i] && r.delivered[i + 1]).length;
    const decision = losses.length || wins.length === 0 ? 'retire' :
      clean && families.size >= 3 && pairs >= 3 && cleanFlags(rescue) <= cleanFlags(stock) && ratio <= 2
        ? 'advance' : 'hold';
    console.log({ wins, losses, pairs, cleanFlags: rows.map(cleanFlags), selective: rows.map(selective), ratio, decision });
    if (!path) assert.equal(report.decision, decision);
  }
}
