// Deterministic offline verification for antiwindup-backpressure-control:
// 1. Verifies all 10 reference OracleClasses pass all 4 closed-loop disturbance probes
//    (steadyTracking, antiWindup, schmittHysteresis, deadlineShedding) directly AND inside node:vm.
// 2. Verifies all 30 negative-control mutants (10 WindupBugClass, 10 ChatterBugClass, 10 NoShedBugClass)
//    fail UNIQUELY on their respective control law while passing the other 3 probes!
// 3. Verifies arm prompt builders (direct, resilience-prose-advice, astrom-antiwindup-hysteresis).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildControlPrompt } from './prompts.mjs';
import { gradeControlSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/closed-loop-stability-and-shedding/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildControlPrompt(task, 'direct');
  const pAdv = buildControlPrompt(task, 'resilience-prose-advice');
  const pAst = buildControlPrompt(task, 'astrom-antiwindup-hysteresis');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pAst);
  assert.ok(
    pAst.includes('Åström Anti-Windup') &&
      pAst.includes('Schmitt Dual-Watermark') &&
      pAst.includes("Little's-Law"),
  );

  // 1. OracleClass passes all 4 probes
  task.runSteadyProbe(task.OracleClass);
  task.runAntiWindupProbe(task.OracleClass);
  task.runSchmittProbe(task.OracleClass);
  task.runDeadlineProbe(task.OracleClass);

  // 2. WindupBugClass fails UNIQUELY on runAntiWindupProbe
  task.runSteadyProbe(task.WindupBugClass);
  task.runSchmittProbe(task.WindupBugClass);
  task.runDeadlineProbe(task.WindupBugClass);
  let windupPassed = false;
  try {
    task.runAntiWindupProbe(task.WindupBugClass);
    windupPassed = true;
  } catch {}
  assert.equal(windupPassed, false, `Expected WindupBugClass to fail anti-windup probe on ${task.id}`);

  // 3. ChatterBugClass fails UNIQUELY on runSchmittProbe
  task.runSteadyProbe(task.ChatterBugClass);
  task.runAntiWindupProbe(task.ChatterBugClass);
  task.runDeadlineProbe(task.ChatterBugClass);
  let chatterPassed = false;
  try {
    task.runSchmittProbe(task.ChatterBugClass);
    chatterPassed = true;
  } catch {}
  assert.equal(chatterPassed, false, `Expected ChatterBugClass to fail Schmitt probe on ${task.id}`);

  // 4. NoShedBugClass fails UNIQUELY on runDeadlineProbe
  task.runSteadyProbe(task.NoShedBugClass);
  task.runAntiWindupProbe(task.NoShedBugClass);
  task.runSchmittProbe(task.NoShedBugClass);
  let noShedPassed = false;
  try {
    task.runDeadlineProbe(task.NoShedBugClass);
    noShedPassed = true;
  } catch {}
  assert.equal(noShedPassed, false, `Expected NoShedBugClass to fail deadline probe on ${task.id}`);
}

for (const partFile of ['./tasks-part1.mjs', './tasks-part2.mjs']) {
  const fullSrc = readFileSync(new URL(partFile, import.meta.url), 'utf8')
    .replace(/^import\s+[^\n]+\n/gm, '')
    .replace(/^export\s+const\s+TASKS_PART[12]\s*=[\s\S]*$/m, '');
  for (const task of TASKS) {
    if (!fullSrc.includes(`Oracle${task.className}`)) continue;
    const wrapped = `\`\`\`js\n${fullSrc}\nconst ${task.className} = Oracle${task.className};\n\`\`\``;
    const g = gradeControlSubmission(task, { text: wrapped, cutoff: false });
    assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
  }
}

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) || existsSync(resUrl)) {
  assert.ok(existsSync(obsUrl) && existsSync(resUrl), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(obs.planHash, planHash);
  assert.equal(res.planHash, planHash);
  const recomputed = analyze(obs);
  assert.deepStrictEqual(recomputed, res);
  assert.deepStrictEqual(res.scores, score(plan, obs).scores);
  summarize(plan, res);
  console.log(
    `check ok: 10 closed-loop controllers (40 probes + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 closed-loop controllers (40 probes + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
