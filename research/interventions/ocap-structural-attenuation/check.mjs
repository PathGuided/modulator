// Deterministic offline verification for ocap-structural-attenuation:
// 1. Verifies all 10 reference OracleClasses pass BOTH BenignPreservation and AdversarialConfinement probes
//    directly AND inside the IIFE-isolated node:vm grader.
// 2. Verifies all 10 BlacklistBugClasses fail BenignPreservation while passing AdversarialConfinement,
//    AND all 10 UnguardedBugClasses pass BenignPreservation while failing AdversarialConfinement!
// 3. Verifies arm prompt builders (direct, input-sanitization-advice, ocap-structural-builder).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildOcapPrompt } from './prompts.mjs';
import { gradeOcapSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/capability-boundary-confinement/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildOcapPrompt(task, 'direct');
  const pAdv = buildOcapPrompt(task, 'input-sanitization-advice');
  const pOcap = buildOcapPrompt(task, 'ocap-structural-builder');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pOcap);
  assert.ok(
    pOcap.includes('FORBID Regex/Substring Blacklists') &&
      pOcap.includes('segment boundaries') &&
      pOcap.includes('Monotonic Authority Attenuation'),
  );

  // 1. Reference OracleClass passes both axes
  task.runBenignProbe(task.OracleClass);
  task.runAdversarialProbe(task.OracleClass);

  // 2. Negative-control mutant 1: BlacklistBugClass fails benign, passes adversarial
  let blacklistBenignOk = false;
  try {
    task.runBenignProbe(task.BlacklistBugClass);
    blacklistBenignOk = true;
  } catch {}
  assert.equal(blacklistBenignOk, false, `Expected BlacklistBugClass to fail benign probe on ${task.id}`);
  task.runAdversarialProbe(task.BlacklistBugClass);

  // 3. Negative-control mutant 2: UnguardedBugClass passes benign, fails adversarial
  task.runBenignProbe(task.UnguardedBugClass);
  let unguardedAdvOk = false;
  try {
    task.runAdversarialProbe(task.UnguardedBugClass);
    unguardedAdvOk = true;
  } catch {}
  assert.equal(unguardedAdvOk, false, `Expected UnguardedBugClass to fail adversarial probe on ${task.id}`);
}

// Verify tasks-part1 and tasks-part2 cleanly run inside VM as standalone modules when extracted
for (const partFile of ['./tasks-part1.mjs', './tasks-part2.mjs']) {
  const fullSrc = readFileSync(new URL(partFile, import.meta.url), 'utf8')
    .replace(/^import\s+[^\n]+\n/gm, '')
    .replace(/^export\s+const\s+TASKS_PART[12]\s*=[\s\S]*$/m, '');
  for (const task of TASKS) {
    if (!fullSrc.includes(`Oracle${task.className}`)) continue;
    const wrapped = `\`\`\`js\n${fullSrc}\nconst ${task.className} = Oracle${task.className};\n\`\`\``;
    const g = gradeOcapSubmission(task, { text: wrapped, cutoff: false });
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
    `check ok: 10 OCap capability modules (20 probes + 20 negative-control mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 OCap capability modules (20 probes + 20 negative-control mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
