// Deterministic offline verification for semijoin-preaggregation-planning:
// 1. Verifies all 10 reference OracleClasses pass BOTH FanOutExactness and LinearScaleGate
//    inside the single-realm node:vm grader.
// 2. Verifies all 10 CartesianFanOutBugClass mutants fail FanOutExactness,
//    AND all 10 QuadraticNestedScanBugClass mutants pass FanOutExactness while failing LinearScaleGate!
// 3. Verifies arm prompt builders (direct, query-correctness-scale-advice, eager-preagg-hash-semijoin).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildSemijoinPrompt } from './prompts.mjs';
import { gradeSemijoinSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/fanout-safe-linear-relational-joins/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

const kernelSrc = readFileSync(new URL('./oracle-kernel.mjs', import.meta.url), 'utf8')
  .replace(/^export\s+/gm, '');

for (const partFile of ['./tasks-part1.mjs', './tasks-part2.mjs']) {
  const partSrc = readFileSync(new URL(partFile, import.meta.url), 'utf8')
    .replace(/^import\s+[^\n]+\n/gm, '')
    .replace(/^export\s+const\s+TASKS_PART[12]\s*=[\s\S]*$/m, '');

  for (const task of TASKS) {
    const pDir = buildSemijoinPrompt(task, 'direct');
    const pAdv = buildSemijoinPrompt(task, 'query-correctness-scale-advice');
    const pSj = buildSemijoinPrompt(task, 'eager-preagg-hash-semijoin');
    assert.notEqual(pDir, pAdv);
    assert.notEqual(pAdv, pSj);
    assert.ok(
      pSj.includes('Semijoin') &&
        pSj.includes('Anti-Semijoin') &&
        pSj.includes('Eager Group-By Pushdown'),
    );

    const varMatch = new RegExp(`const\\s+(TASK_\\d+)\\s*=\\s*buildDomainArtifacts\\(\\{\\s*id:\\s*'${task.id}'`).exec(partSrc);
    if (!varMatch) continue;
    const taskVar = varMatch[1];

    // 1. OracleClass passes both FanOutExactness and LinearScaleGate inside single-realm VM
    const oracleCode = `\`\`\`js\n${kernelSrc}\n${partSrc}\nconst ${task.className} = ${taskVar}.OracleClass;\n\`\`\``;
    const gOracle = gradeSemijoinSubmission(task, { text: oracleCode, cutoff: false });
    assert.equal(gOracle.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${gOracle.failureKind}`);

    // 2. CartesianFanOutBugClass fails FanOutExactness
    const fanoutCode = `\`\`\`js\n${kernelSrc}\n${partSrc}\nconst ${task.className} = ${taskVar}.CartesianFanOutBugClass;\n\`\`\``;
    const gFanout = gradeSemijoinSubmission(task, { text: fanoutCode, cutoff: false });
    assert.equal(gFanout.mark, 'F');
    assert.equal(gFanout.fanOutExactnessOk, false, `Expected CartesianFanOutBugClass to fail exactness on ${task.id}`);

    // 3. QuadraticNestedScanBugClass passes FanOutExactness, fails LinearScaleGate
    const quadCode = `\`\`\`js\n${kernelSrc}\n${partSrc}\nconst ${task.className} = ${taskVar}.QuadraticNestedScanBugClass;\n\`\`\``;
    const gQuad = gradeSemijoinSubmission(task, { text: quadCode, cutoff: false });
    assert.equal(gQuad.mark, 'F');
    assert.equal(gQuad.fanOutExactnessOk, true, `Expected QuadraticNestedScanBugClass to pass exactness on ${task.id}`);
    assert.equal(gQuad.linearScaleOk, false, `Expected QuadraticNestedScanBugClass to fail linearScaleOk on ${task.id}`);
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
    `check ok: 10 semijoin reconcilers (20 gates + 20 negative-control mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 semijoin reconcilers (20 gates + 20 negative-control mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
