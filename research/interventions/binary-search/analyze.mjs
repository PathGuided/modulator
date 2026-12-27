import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { cases } from './cases.mjs';
import { library } from './fixture.mjs';
import { arms } from './grade.mjs';
import { probe } from './probe.mjs';
import plan from './trials/limits/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'cf15c15744d4e6bc6f9434d3ad891c41a590c24fb0989bb0b2410389d344d99c');
const read = file => readFileSync(new URL(file, import.meta.url));
for (const [file, hash] of Object.entries(plan.sha256)) assert.equal(createHash('sha256').update(read(file)).digest('hex'), hash);
assert.deepEqual(Object.keys(cases), plan.tasks);
assert.deepEqual(arms, Object.keys(plan.arms));
const run = process.argv.includes('--run');
const saved = run ? null : JSON.parse(read('trials/limits/result.json'));
const lib = run ? library('resolve_event') : null;
const totals = Object.fromEntries(arms.map(arm => [arm, { correct: 0, missing: 0, leaks: 0, regressions: 0, tokens: 0 }]));
const outcomes = [], traces = {};
let triggers = 0;
try {
  for (const [task, spec] of Object.entries(cases)) {
    const trace = traces[task] = run ? await probe(lib, spec) : saved.traces[task];
    if (trace.enabled) triggers++;
    for (const arm of arms) {
      const { mark, covered, disclosed, tokens } = trace.scores[arm];
      totals[arm].correct += Number(mark === 'P');
      totals[arm].missing += Number(!covered);
      totals[arm].leaks += Number(disclosed);
      totals[arm].regressions += Number(trace.scores.stock.mark === 'P' && mark === 'F');
      totals[arm].tokens += tokens;
      outcomes.push({ model: plan.models[0], task, repeat: 1, arm, usd: 0, mark });
    }
    console.error(task, trace.binary, arms.map(arm => trace.scores[arm].mark).join(''));
  }
} finally { lib?.close(); }
const { bounded, stock, git } = totals;
const advance = bounded.correct >= stock.correct + 4 && !bounded.leaks && !bounded.regressions &&
  bounded.correct > git.correct && bounded.tokens <= 30 * triggers;
const retire = git.correct >= bounded.correct && git.regressions <= bounded.regressions && git.leaks <= bounded.leaks;
const decision = advance ? 'advance' : retire ? 'retire' : 'hold';
assert.equal(outcomes.length, jobs.length);
const report = score(plan, { planHash, outcomes, date: saved?.date ?? new Date().toISOString().slice(0, 10) });
console.error({ decision, triggers, totals });
if (saved) {
  assert.deepEqual(report.scores, saved.scores);
  assert.deepEqual(totals, saved.totals);
  assert.equal(triggers, saved.triggers);
  assert.equal(decision, saved.decision);
  summarize(plan, saved);
} else console.log(JSON.stringify({ ...report, decision, triggers, totals, traces }));
