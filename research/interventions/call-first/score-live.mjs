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
  const [stock, linked, rotate] = ['stock', 'linked', 'rotate'].map(a => rows.find(r => r.arm === a));
  const clean = rows.every(r => /^[PF]+$/.test(r.marks));
  if (id === 'pilot') {
    const eligible = clean && [...stock.marks].sort().join('') === 'FP' && rotate.marks === 'PP' &&
      linked.marks.includes('F') && (!rotate.delivered[0] || (stock.delivered[0] && linked.delivered[0]));
    console.log('eligible', eligible);
    if (report.byModel) assert.equal(report.byModel[model].decision, 'hold');
  } else {
    assert.equal(id, 'panel');
    const cleanOpen = r => plan.tasks.filter((t, i) => t.endsWith('-compatible') && r.delivered[i]).length;
    const selective = r => plan.tasks.filter((t, i) => t.endsWith('-compatible') &&
      !r.delivered[i] && r.delivered[i + 1]).length;
    const compare = r => {
      const wins = plan.tasks.filter((t, i) => r.marks[i] !== 'P' && rotate.marks[i] === 'P');
      const losses = plan.tasks.filter((t, i) => r.marks[i] === 'P' && rotate.marks[i] !== 'P');
      const gained = new Set(wins.map(t => t.split('-')[0])).size;
      return { net: wins.length - losses.length, losses, gained,
        extraAlerts: cleanOpen(rotate) - cleanOpen(r) };
    };
    const vs = [compare(stock), compare(linked)];
    const extraUsd = (rotate.usd - stock.usd) / vs[0].net;
    const extraMs = (rotate.elapsedMs - stock.elapsedMs) / vs[0].net;
    const decision = vs.some(c => c.losses.length || c.net <= 0) ? 'retire' :
      clean && vs.every(c => c.gained >= 3 && c.extraAlerts <= 0) && selective(rotate) >= 3 &&
        extraUsd <= 0.002 && extraMs <= 25000 ? 'advance' : 'hold';
    console.log({ vs, cleanOpen: rows.map(cleanOpen), selective: rows.map(selective), extraUsd, extraMs, decision });
    if (!path) assert.equal(report.byModel[model].decision, decision);
  }
}
