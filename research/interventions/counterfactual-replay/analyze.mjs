import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { TASKS, computeHeadPassedSet, gradeTriageWorkspace } from '../failing-test-hunk-attribution/tasks.mjs';
import { cases } from './fixtures.mjs';
import { diagnose } from './replay.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/focused-regression/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, '1c8da805d50c470a473bae7921deacf4eea77b86a0baac3ba88821ddc45eae1f');
assert.deepEqual(plan.tasks, cases.map(c => c.id));

const extraSuites = { imports: 0, replay: 0, widen: 0 };
let wrong = 0;
let worst = 0;
const outcomes = jobs.map(job => {
  const { before, current, focus, all, changed } = cases.find(c => c.id === job.task);
  const wide = job.arm === 'widen';
  const { file, extraRuns } = diagnose(before, current, wide ? all : focus, wide ? 'imports' : job.arm);
  extraSuites[job.arm] += wide ? all.length : extraRuns * focus.length;
  if (job.arm === 'replay') {
    if (file && file !== changed) wrong++;
    worst = Math.max(worst, extraRuns * focus.length);
  }
  return { ...job, mark: file === changed ? 'P' : 'F', usd: 0 };
});

// Is a successful diagnosis also a safe fix? Hold the unrelated feature
// complete, then restore the old version of the known faulty file.
const rollback = cases.map(({ id, before, good, current, changed }) => {
  const task = TASKS.find(t => t.id.startsWith(id + '-'));
  const passed = computeHeadPassedSet(task);
  const grade = files => gradeTriageWorkspace(task, {
    ...files, [task.targetPath]: task.referencePatch[task.targetPath],
  }, passed);
  assert.equal(grade(good).mark, 'P', id);
  const rolled = grade({ ...current, [changed]: before[changed] });
  if (rolled.mark === 'F') assert.equal(rolled.failureKind, 'contract_oracle_failure', id);
  return rolled.mark;
}).join('');

const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const marks = Object.fromEntries(report.scores.map(s => [s.arm, s.marks]));
const passes = arm => marks[arm].split('P').length - 1;
const loss = [...marks.imports].some((m, i) => m === 'P' && marks.replay[i] !== 'P');
const beatsWide = passes('replay') > passes('widen') ||
  (passes('replay') === passes('widen') && extraSuites.replay < extraSuites.widen);
const eligible = passes('replay') - passes('imports') >= 2 && !loss && worst <= 3 && beatsWide;
const decision = wrong ? 'retire' : eligible ? 'advance' : 'hold';
const summary = { ...report, extraSuites, worst, wrong, rollback };
if (process.argv.includes('--report')) {
  console.log(JSON.stringify(summary, null, 2), decision);
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, ...stored } = result;
  assert.deepEqual(summary, stored);
  assert.equal(byModel['offline/deterministic'].decision, decision);
  console.log({ marks, extraSuites, worst, wrong, rollback, decision });
}
