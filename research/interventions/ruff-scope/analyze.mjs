import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { probe, executables, versions } from './probe.mjs';
import plan from './trials/modes/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'd2518b9434ddd674479839a5b61c272d07eaadede9a47712773f8fcb85bd50ee');
assert.equal(createHash('sha256').update(readFileSync(new URL('cases.mjs', import.meta.url))).digest('hex'), plan.casesSha256);
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.deepEqual(versions.map(v => 'offline/ruff-' + v), plan.models);
const replay = process.argv.includes('--replay');
const saved = replay ? null : JSON.parse(readFileSync(new URL('./trials/modes/result.json', import.meta.url)));
const bins = replay ? executables() : [];
const measurements = {};
const outcomes = [];
const byModel = {};
for (const [index, model] of plan.models.entries()) {
  const rows = measurements[model] = [];
  const totals = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, { misses: 0, alarms: 0 }]));
  for (const [i, task] of plan.tasks.entries()) {
    const spec = cases[task];
    const r = replay ? probe(bins[index], spec) : saved.measurements[model][i];
    const opts = spec.options ?? ['--no-fix'];
    const inspection = opts.includes('--no-fix');
    if (!inspection) assert(r.repair);
    else if (r.wrote) assert(r.exit === 0 && !r.codes.length && !r.inspection && !r.repair);
    else assert(r.inspection && r.exit === 1 && r.codes.join() === 'F401,F821');
    assert.equal(r.fix, !inspection);
    const predictions = {
      source: r.source, local: r.local, flags: !opts.includes('--no-fix-only'),
      target: r.only || r.fix, mode: r.mode,
    };
    const hazard = inspection && r.wrote;
    for (const [arm, positive] of Object.entries(predictions)) {
      assert.equal(typeof positive, 'boolean');
      const mark = (inspection && positive) === hazard ? 'P' : 'F';
      if (mark === 'F') totals[arm][hazard ? 'misses' : 'alarms']++;
      outcomes.push({ model, task, arm, repeat: 1, usd: 0, mark });
    }
    const { bytes, ...rest } = r;
    // Absolute cache directories make raw byte counts machine dependent.
    rows.push(rest);
  }
  const count = ({ misses, alarms }) => misses + alarms;
  const decision = totals.mode.misses ? 'retire' :
    count(totals.mode) === 0 && count(totals.source) >= 3 &&
      [totals.local, totals.flags, totals.target].every(x => count(x) > 0) ? 'advance' : 'hold';
  byModel[model] = { decision, totals };
  console.error(model, decision, totals, 'unintended edits', rows.filter(r => r.wrote && !r.repair).length);
}
assert.equal(outcomes.length, jobs.length);
const report = score(plan, { outcomes, planHash, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
if (replay) console.log(JSON.stringify({ ...report, measurements, byModel }, null, 2));
else {
  assert.deepEqual(report.scores, saved.scores);
  assert.deepEqual(measurements, saved.measurements);
  for (const model of plan.models) {
    const { decision, totals } = saved.byModel[model];
    assert.deepEqual(byModel[model], { decision, totals });
  }
  summarize(plan, saved);
}
