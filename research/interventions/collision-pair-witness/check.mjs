import assert from 'node:assert/strict';
import { cases, taskIds } from './cases.mjs';
import {
  buildRepairFromProbesPrompt,
  buildStaticRepairPrompt,
  buildWitnessPrompt,
  diagnoseTriggeredProbesOnOracle,
  extractJsCode,
  gradeCode,
  gradeReply,
  runWitnessProbesOnCandidate,
} from './screen.mjs';

assert.equal(cases.length, 12, 'Expected 12 collision-pair-witness tasks');
assert.equal(new Set(taskIds).size, 12, 'Task IDs must be unique');

const buggyTasks = cases.filter(c => !c.validControl);
const validTasks = cases.filter(c => c.validControl);
assert.equal(buggyTasks.length, 9, 'Expected 9 collision-buggy C0 builds');
assert.equal(validTasks.length, 3, 'Expected 3 oracle-valid C0 control builds');

for (const item of cases) {
  assert.ok(!/Wait—|WAIT:|\? Simpler|\? Wait:|— wait:/i.test(item.spec), `${item.id}: spec contains draft notes`);

  // Verify reference oracle passes 100% of oneWay + collisions
  const oracleSrc = String(item.oracle).replace(/^oracle\s*\(/, `function ${item.fnName}(`);
  const oracleGrade = gradeCode(item.id, oracleSrc);
  assert.equal(oracleGrade.mark, 'P', `${item.id}: reference oracle must pass 100% (${JSON.stringify(oracleGrade)})`);
  assert.ok(oracleGrade.oneWayTotal >= 1, `${item.id}: expected >= 1 oneWay sequence`);
  assert.ok(oracleGrade.collisionTotal >= 140, `${item.id}: expected >= 140 collision sequences`);

  // Verify candidateCode C0 behavior
  const candGrade = gradeCode(item.id, item.candidateCode);
  if (item.validControl) {
    assert.equal(
      candGrade.mark,
      'P',
      `${item.id}: validControl C0 must pass 100% of oracle suite (${JSON.stringify(candGrade)})`
    );
  } else {
    assert.equal(
      candGrade.oneWayPassed,
      candGrade.oneWayTotal,
      `${item.id}: buggy C0 must pass 100% of 1-way tests (${candGrade.oneWayPassed}/${candGrade.oneWayTotal})`
    );
    assert.equal(candGrade.mark, 'F', `${item.id}: buggy C0 must fail 2-way+ collision suite`);
    assert.ok(
      candGrade.collisionPassed < candGrade.collisionTotal,
      `${item.id}: buggy C0 must fail >= 1 collision sequence`
    );
  }

  // Verify prompt builders work cleanly
  assert.ok(buildStaticRepairPrompt(item.id).includes(item.fnName));
  assert.ok(buildWitnessPrompt(item.id, 'freeform-executable-witness').includes('probe1'));
  assert.ok(buildWitnessPrompt(item.id, 'pairwise-collision-witness').includes('t=2'));
}

// Verify zero-token VM witness filter drops passing/non-calling/broken probes and retains real counterexamples
const sampleWitnessReply = `
- Collision 1: graceNoDamp ANNOUNCE on already-suppressed route
- Collision 2: CLEAR_DAMP on withdrawn route
\`\`\`js
function probe1(stepBgpDampener, initState, cfg) {
  // Passing 1-way probe -> should be dropped!
  const r1 = stepBgpDampener(initState, { op: "ANNOUNCE", prefix: "10.0.0.0/24", asPath: "A" }, cfg);
  assert.strictEqual(r1.reply.advertised, true);
}

function probe2(stepBgpDampener, initState, cfg) {
  // Genuine t=2 collision counterexample: CLEAR_DAMP while route is withdrawn!
  let s = initState;
  s = stepBgpDampener(s, { op: "ANNOUNCE", prefix: "10.0.0.0/24", asPath: "A" }, cfg).state;
  s = stepBgpDampener(s, { op: "WITHDRAW", prefix: "10.0.0.0/24" }, cfg).state;
  const res = stepBgpDampener(s, { op: "CLEAR_DAMP", prefix: "10.0.0.0/24" }, cfg);
  assert.strictEqual(res.reply.advertised, false, "withdrawn route must stay unadvertised on CLEAR_DAMP");
}

function probe3(stepBgpDampener, initState, cfg) {
  // Throws without calling target function -> must be dropped!
  throw new Error("unconditional throw without invoking candidate");
}
\`\`\`
`;

const filterRes = runWitnessProbesOnCandidate('bgp-route-flap', sampleWitnessReply);
assert.equal(filterRes.compileOk, true);
assert.equal(filterRes.parsedProbes, 3);
assert.equal(filterRes.triggeredProbes.length, 1, 'Only probe2 should survive zero-token VM filter');
assert.equal(filterRes.triggeredProbes[0].name, 'probe2');

const diag = diagnoseTriggeredProbesOnOracle('bgp-route-flap', filterRes.triggeredProbes);
assert.equal(diag.trueCounterexamples, 1);
assert.equal(diag.falseAlarmProbes, 0);

const repairPrompt = buildRepairFromProbesPrompt('bgp-route-flap', filterRes.triggeredProbes);
assert.ok(repairPrompt.includes('probe2') && !repairPrompt.includes('probe1'));

// Verify syntax-error witness reply is safely dropped with 0 triggered probes
const brokenWitness = runWitnessProbesOnCandidate('bgp-route-flap', '```js\nfunction probe1( { syntax error\n```');
assert.equal(brokenWitness.compileOk, false);
assert.equal(brokenWitness.triggeredProbes.length, 0);

// Verify cutoff and missing-code grading
assert.equal(extractJsCode('```js\nexport function f() { return 1; }\n```'), 'export function f() { return 1; }');
assert.equal(gradeReply('bgp-route-flap', 'no code here', false).mark, 'I');
assert.equal(gradeReply('bgp-route-flap', '```js\nfunction x(){}\n```', true).mark, 'C');

console.log('Verified 12 collision-pair-witness tasks (9 1-way-green collision-buggy C0 + 3 valid C0 controls) and zero-token VM witness filter.');
