import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import pilot from './trials/pilot/plan.json' with { type: 'json' };

import panel from './trials/panel/plan.json' with { type: 'json' };
const confirm = process.argv.includes('--panel');
const plan = confirm ? panel : pilot;
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, confirm ? '1c2fa8d7e2bef2946b85f84d025ea89009d2f97515a7a253b74d79b2bc0894ab' : 'c826bdadfa44cb146420edca8ba29343c57b47a06c7707c5ecb2baa450218035');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['finished', 'correct', 'passing', 'reads', 'writes', 'edits', 'refused', 'turns', 'input', 'output', 'diff', 'delivered', 'audit', 'final'];
function collect(path) {
  const raw = readFileSync(path, 'utf8');
  assert.doesNotMatch(raw, /auth failed/i);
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
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}
const path = process.argv.slice(2).find(v => !v.startsWith('--'));
const report = path ? collect(path) : JSON.parse(readFileSync(new URL('./trials/' + plan.id + '/result.json', import.meta.url)));
if (path) console.log(JSON.stringify(report));
else summarize(plan, report);
assert.equal(report.totalUsd, sumUsd(report.scores));
for (const model of plan.models) {
  const rows = report.scores.filter(r => r.model === model);
  for (const row of rows) {
    assert.equal(row.usd, sumUsd(row.costs.map(usd => ({ usd }))));
    for (const k of fields) assert.equal(row[k].length, plan.tasks.length);
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      assert.equal(mark === 'P', row.finished[i] && row.correct[i] && row.passing[i]);
      assert(row.writes[i] >= row.refused[i] && row.turns[i] > 0);
    }
    console.log(model, row.arm, row.marks, row.correct.map(Number).join(''), row.refused, row.edits,
      sum(row.reads), sum(row.turns), row.usd, row.elapsedMs);
  }
  const stock = rows.find(r => r.arm === 'stock');
  const clear = rows.every(r => /^[PF]+$/.test(r.marks));
  for (const row of rows) {
    for (const [i, mark] of [...row.marks].entries()) {
      if ('IC'.includes(mark)) continue;
      assert.equal(row.refused[i], 0);
      assert.equal(row.audit[i].length, row.edits[i] + row.writes[i]);
      let current = 'current';
      for (const mutation of row.audit[i]) {
        assert.equal(mutation.before, current);
        assert(!mutation.blocked && mutation.turn > 0 && mutation.turn <= row.turns[i]);
        current = mutation.after;
      }
      assert.equal(row.final[i], current);
      assert(row.diff[i] >= 0 && row.diff[i] <= row.turns[i]);
      if (row.arm === 'stock') assert(!row.delivered[i]);
    }
    if (row.arm === 'stock' || confirm) continue;
    const eligible = clear && stock.marks === 'FP' && stock.final[0] === 'old' &&
      row.delivered.every(Boolean) && row.marks === 'PP';
    console.log(row.arm, 'eligible', eligible);
  }
  const decision = confirm ? compare(stock, rows.find(r => r.arm === 'names'), clear) : 'hold';
  if (!path) assert.equal(report.byModel[model].decision, decision);
}

function compare(stock, names, clear) {
  const passes = row => [...row.marks].filter(m => m === 'P').length;
  const ratio = passes(stock) && passes(names) ? (names.usd / passes(names)) / (stock.usd / passes(stock)) : Infinity;
  const schemas = new Set();
  let losses = 0, gains = 0, newLosses = 0;
  for (const [i, task] of plan.tasks.entries()) {
    const pair = stock.marks[i] + names.marks[i];
    if (pair === 'FP') gains++;
    if (pair[0] === 'P' && pair[1] !== 'P') losses++;
    const [schema, kind] = task.split('-');
    if (/[IC]/.test(pair) || !['scalar', 'key'].includes(kind)) continue;
    const lost = row => row.audit[i].find(e => e.before === 'current' && e.after !== 'current')?.turn ?? 0;
    if (lost(names) && !lost(stock)) newLosses++;
    if (pair === 'FP' && stock.final[i] === 'old' && names.final[i] === 'current') schemas.add(schema);
    console.log(task, pair, 'first visible diff and first loss', stock.diff[i], lost(stock), names.diff[i], lost(names));
  }
  const c = plan.criteria;
  const ok = clear && names.delivered.every(Boolean) && gains - losses >= c.minNetGains &&
    gains >= c.minImprovedTasks && losses <= c.maxLosses && ratio <= c.maxCostPerPassRatio &&
    schemas.size >= 2 && !newLosses;
  const decision = ok ? 'advance' : clear && gains <= losses ? 'retire' : 'hold';
  console.log({ gains, losses, ratio, schemas: [...schemas], newLosses, decision });
  return decision;
}
