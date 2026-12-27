// Deterministic offline verification for hdr-subbucket-percentile-histogram (Study AV-1):
// 1. Verifies all 10 reference OracleClasses pass all 4 telemetry gates directly AND inside single-realm node:vm.
// 2. Verifies all 30 orthogonal negative-control mutants (10 CoarseBucketBugClass, 10 NoCoordOmissionBugClass,
//    10 RawArrayMemBugClass) fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, streaming-quantile-telemetry-advice, tene-hdr-binary-subbucket).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildHdrPrompt } from './prompts.mjs';
import { gradeHdrSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze, TRIAL_ID } from './analyze.mjs';

const trialDir = new URL(`./trials/${TRIAL_ID}/`, import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildHdrPrompt(task, 'direct');
  const pAdv = buildHdrPrompt(task, 'streaming-quantile-telemetry-advice');
  const pHdr = buildHdrPrompt(task, 'tene-hdr-binary-subbucket');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pHdr);
  assert.ok(pHdr.includes('Gil Tene') && pHdr.includes('Float64Array(8448)'));

  // 1. OracleClass passes all 4 gates directly
  task.runQuantilesProbe(task.OracleClass);
  task.runCoordOmissionProbe(task.OracleClass);
  task.runMergeSubtractMemProbe(task.OracleClass);
  task.runSpeedProbe(task.OracleClass);

  // 2. CoarseBucketBugClass fails UNIQUELY on runQuantilesProbe
  task.runCoordOmissionProbe(task.CoarseBucketBugClass);
  task.runMergeSubtractMemProbe(task.CoarseBucketBugClass);
  task.runSpeedProbe(task.CoarseBucketBugClass);
  let coarsePassed = false;
  try {
    task.runQuantilesProbe(task.CoarseBucketBugClass);
    coarsePassed = true;
  } catch {}
  assert.equal(coarsePassed, false, `Expected CoarseBucketBugClass to fail quantiles probe on ${task.id}`);

  // 3. NoCoordOmissionBugClass fails UNIQUELY on runCoordOmissionProbe
  task.runQuantilesProbe(task.NoCoordOmissionBugClass);
  task.runMergeSubtractMemProbe(task.NoCoordOmissionBugClass);
  task.runSpeedProbe(task.NoCoordOmissionBugClass);
  let noCoPassed = false;
  try {
    task.runCoordOmissionProbe(task.NoCoordOmissionBugClass);
    noCoPassed = true;
  } catch {}
  assert.equal(noCoPassed, false, `Expected NoCoordOmissionBugClass to fail coordOmission probe on ${task.id}`);

  // 4. RawArrayMemBugClass fails UNIQUELY on runMergeSubtractMemProbe
  task.runQuantilesProbe(task.RawArrayMemBugClass);
  task.runCoordOmissionProbe(task.RawArrayMemBugClass);
  task.runSpeedProbe(task.RawArrayMemBugClass);
  let memPassed = false;
  try {
    task.runMergeSubtractMemProbe(task.RawArrayMemBugClass);
    memPassed = true;
  } catch {}
  assert.equal(memPassed, false, `Expected RawArrayMemBugClass to fail mergeSubtractMem probe on ${task.id}`);

  // 5. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeHdrSubmission(task, { text: wrapped, cutoff: false });
  assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
}

// Nonempty quantiles must be finite even in one-sided and throughput checks.
const endpoint = TASKS.find(task => task.id === 'rpc-endpoint-tail-aggregator');
const invalid = gradeHdrSubmission(endpoint, {
  text: endpoint.oracleSource + `
    EndpointLatencyAggregator.prototype.routePercentile = function(route) {
      return this.routeCount(route) ? NaN : 0;
    };
    EndpointLatencyAggregator.prototype.globalPercentile = function() {
      return this.totalCount() ? NaN : 0;
    };`,
  cutoff: false,
});
assert.equal(invalid.mark, 'F');
assert.equal(invalid.quantilesOk, false);
assert.equal(invalid.coordOmissionOk, false);
assert.equal(invalid.mergeSubtractMemOk, false);
assert.equal(invalid.speedOk, false);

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
    `check ok: 10 HdrHistogram sketches (40 gates + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 HdrHistogram sketches (40 gates + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
