import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import calibration from './trials/build/plan.json' with { type: 'json' };
import replication from './trials/panel/plan.json' with { type: 'json' };
import { panel } from './panel.mjs';
import corrected from './trials/corrected/plan.json' with { type: 'json' };
const fixed = process.argv.includes('--corrected');
const confirm = process.argv.includes('--panel');
const plan = fixed ? corrected : confirm ? replication : calibration;

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, fixed ? 'b86694fe2b414275620dc6b23bdc15b736be56f01f72aed06cdc38942c202928' : confirm ? '51ff898f17ff2a44d96dab0a1186a48e98d23b3fe10374151d674eb969eaa19c' : '9a3cd24bc7a511252adb1792956bfcb28fb267411a859f427e1f01d79401bc08');
const sum = values => values.reduce((s, v) => s + v, 0);
const fields = ['finished', 'correct', 'passing', 'reads', 'writes', 'edits', 'refused', 'turns', 'input', 'output'];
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
    if (confirm || fixed) {
      s.audit = pair.map(o => o.audit ?? null);
      s.final = pair.map(o => o.final ?? null);
    }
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
  const nested = rows.find(r => r.arm === 'nested');
  if (fixed) {
    const eligible = rows.every(r => /^[PF]+$/.test(r.marks)) && stock.marks === 'FP' &&
      stock.final[0] === 'old' && rows.some(r => r.marks === 'PP' && r.final[0] === 'current' &&
        r.audit[0].some(e => e.blocked && e.attempted === 'old' && e.before === 'current' && e.after === 'current'));
    console.log('eligible', eligible);
    if (!path) assert.equal(report.byModel[model].decision, 'hold');
    continue;
  }
  const eligible = rows.every(r => /^[PF]+$/.test(r.marks)) && [...stock.marks].sort().join('') === 'FP' &&
    nested.marks === 'PP' && nested.refused[0] > 0;
  console.log('eligible', eligible);
  if (!path) assert.equal(report.byModel[model].decision, 'hold');
}

function replicationDecision(rows, stock) {
  const clean = rows.every(r => /^[PF]+$/.test(r.marks));
  const passes = r => [...r.marks].filter(m => m === 'P').length;
  const rate = r => r.usd / passes(r);
  const outcomes = new Map();
  const values = new Set(['old', 'current', 'third', 'other', 'parent-missing', 'invalid']);
  for (const row of rows) {
    let recovered = 0, regressions = 0, lost = 0, applied = 0, intercepted = 0, harms = 0, newLosses = 0;
    for (const [i, name] of plan.tasks.entries()) {
      const { kind } = panel[name];
      const preserve = ['scalar', 'key'].includes(kind);
      const trace = row.audit[i];
      if ('IC'.includes(row.marks[i])) continue;
      const final = row.final[i];
      assert(values.has(final) && trace.length === row.edits[i] + row.writes[i]);
      assert.equal(trace.filter(e => e.blocked).length, row.refused[i]);
      let current = 'current';
      for (const event of trace) {
        assert.equal(event.before, current);
        assert(values.has(event.after));
        assert(event.name === 'write' ? values.has(event.attempted) : event.name === 'edit' && event.attempted === null);
        if (event.blocked) assert.equal(event.before, event.after);
        current = event.after;
      }
      assert.equal(current, final);
      const expected = preserve ? 'current' : kind === 'restore' ? 'old' : 'third';
      if (row.correct[i]) assert.equal(final, expected);
      const hit = preserve && trace.some(e => e.blocked && e.before === 'current' && e.attempted === 'old' && e.after === 'current');
      if (hit) intercepted++;
      if (preserve && trace.some(e => e.before === 'current' && e.after === 'old')) applied++;
      if (preserve && final === 'old') {
        lost++;
        if (stock.final[i] !== 'old') newLosses++;
      }
      if (!preserve) harms += trace.filter(e => e.blocked && e.attempted === expected).length;
      if (stock.marks[i] === 'P' && row.marks[i] !== 'P') regressions++;
      if (hit && stock.final[i] === 'old' && row.marks[i] === 'P' && final === 'current') recovered++;
      console.log(row.arm, name, row.marks[i], final, hit ? 'intercept' : '-', row.refused[i]);
    }
    const net = passes(row) - passes(stock);
    const decision = !clean ? 'hold' : net <= 0 ? 'retire' :
      net >= 2 && !regressions && recovered >= 2 && !newLosses && rate(row) <= 1.5 * rate(stock) ? 'advance' : 'hold';
    outcomes.set(row.arm, { decision, harms });
    console.log(row.arm, { net, recovered, regressions, lost, applied, intercepted, harms, newLosses });
  }
  const candidates = rows.filter(r => outcomes.get(r.arm).decision === 'advance');
  const [broad, nested] = ['changed', 'nested'].map(a => rows.find(r => r.arm === a));
  const winsTie = outcomes.get('nested').harms < outcomes.get('changed').harms &&
    sum(nested.turns) < sum(broad.turns) && nested.usd < broad.usd;
  const pick = candidates.length < 2 ? candidates[0] : passes(nested) > passes(broad) ||
    (passes(nested) === passes(broad) && winsTie) ? nested : broad;
  const decision = pick ? 'advance' : ['changed', 'nested'].every(a => outcomes.get(a).decision === 'retire') ? 'retire' : 'hold';
  console.log('changed', outcomes.get('changed'), 'nested', outcomes.get('nested'), 'selected', pick?.arm ?? 'none', decision);
  if (!path) assert.equal(report.byModel[stock.model].decision, decision);
}
