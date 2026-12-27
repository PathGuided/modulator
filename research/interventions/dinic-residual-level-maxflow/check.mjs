// Deterministic offline verification for dinic-residual-level-maxflow:
// 1. Verifies all 10 reference OracleClasses pass all 4 flow/duality gates directly AND inside single-realm node:vm.
// 2. Verifies all 30 orthogonal negative-control mutants (10 NoReverseResidualBugClass, 10 BrokenDualityBugClass,
//    10 SlowScanBugClass) fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, flow-conservation-mincut-advice, dinic-xor-residual-mincut).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildDinicPrompt } from './prompts.mjs';
import { gradeDinicSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/skew-symmetric-residual-and-mincut-duality/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildDinicPrompt(task, 'direct');
  const pAdv = buildDinicPrompt(task, 'flow-conservation-mincut-advice');
  const pDin = buildDinicPrompt(task, 'dinic-xor-residual-mincut');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pDin);
  assert.ok(pDin.includes('Dinic') && pDin.includes('id ^ 1'));

  // 1. OracleClass passes all 4 gates directly
  task.runBasicProbe(task.OracleClass);
  task.runZBridgeProbe(task.OracleClass);
  task.runDualityProbe(task.OracleClass);
  task.runScaleProbe(task.OracleClass);

  // 2. NoReverseResidualBugClass fails UNIQUELY on runZBridgeProbe
  task.runBasicProbe(task.NoReverseResidualBugClass);
  task.runDualityProbe(task.NoReverseResidualBugClass);
  task.runScaleProbe(task.NoReverseResidualBugClass);
  let zPassed = false;
  try {
    task.runZBridgeProbe(task.NoReverseResidualBugClass);
    zPassed = true;
  } catch {}
  assert.equal(zPassed, false, `Expected NoReverseResidualBugClass to fail zBridge probe on ${task.id}`);

  // 3. BrokenDualityBugClass fails UNIQUELY on runDualityProbe
  task.runBasicProbe(task.BrokenDualityBugClass);
  task.runZBridgeProbe(task.BrokenDualityBugClass);
  task.runScaleProbe(task.BrokenDualityBugClass);
  let dualPassed = false;
  try {
    task.runDualityProbe(task.BrokenDualityBugClass);
    dualPassed = true;
  } catch {}
  assert.equal(dualPassed, false, `Expected BrokenDualityBugClass to fail duality probe on ${task.id}`);

  // 4. SlowScanBugClass fails UNIQUELY on runScaleProbe
  task.runBasicProbe(task.SlowScanBugClass);
  task.runZBridgeProbe(task.SlowScanBugClass);
  task.runDualityProbe(task.SlowScanBugClass);
  let scalePassed = false;
  try {
    task.runScaleProbe(task.SlowScanBugClass);
    scalePassed = true;
  } catch {}
  assert.equal(scalePassed, false, `Expected SlowScanBugClass to fail scale probe on ${task.id}`);

  // 5. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeDinicSubmission(task, { text: wrapped, cutoff: false });
  assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
}

// Check the reference separately so the prospective scale gate stays unchanged.
// No rival exceeds 44 wins, and teams 3 and 4 can reach 89 between them.
const league = TASKS.find(task => task.id === 'league-mathematical-elimination-judge');
league.runScaleProbe(class extends league.OracleClass {
  checkTeam(teams, matchups, queryTeam) {
    const result = super.checkTeam(teams, matchups, queryTeam);
    assert.equal(result.maxPossibleWins, 44);
    assert.ok(teams.every(team => team.wins <= 44));
    assert.equal(result.eliminatingRivals.length, 2);
    const [a, b] = result.eliminatingRivals;
    assert.ok(a < b && a !== queryTeam && b !== queryTeam);
    let games = 0;
    for (const m of matchups) {
      if ((m.teamA === a && m.teamB === b) || (m.teamA === b && m.teamB === a)) games += m.games;
    }
    assert.ok(teams[a].wins + teams[b].wins + games > 88);
    return result;
  }
});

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
    `check ok: 10 Dinic flow/duality solvers (40 gates + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 Dinic flow/duality solvers (40 gates + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
