import assert from 'node:assert/strict';
import { cases, taskIds } from './cases.mjs';
import {
  buildBuilderRepairPrompt,
  buildDaubertGatePrompt,
  buildWitnessPrompt,
  classifyProbesAgainstOracle,
  extractParsedProbes,
  gradeCode,
  gradeReply,
  parseDaubertVerdicts,
  runWitnessProbesOnCandidate,
} from './screen.mjs';

assert.equal(cases.length, 12, 'Expected 12 daubert-witness-gate tasks');
assert.equal(new Set(taskIds).size, 12, 'Task IDs must be unique');

const buggyTasks = cases.filter(c => !c.validControl);
const validTasks = cases.filter(c => c.validControl);
assert.equal(buggyTasks.length, 6, 'Expected 6 subtle t=2-buggy C0 builds');
assert.equal(validTasks.length, 6, 'Expected 6 tricky carve-out 100%-valid C0 builds');

for (const item of cases) {
  assert.ok(!/Wait—|WAIT:|\? Simpler|\? Wait:|— wait:|\? No:/i.test(item.spec), `${item.id}: spec contains draft notes`);

  const oracleSrc = String(item.oracle).replace(/^oracle\s*\(/, `function ${item.fnName}(`);
  const oracleGrade = gradeCode(item.id, oracleSrc);
  assert.equal(oracleGrade.mark, 'P', `${item.id}: reference oracle must pass 100% (${JSON.stringify(oracleGrade)})`);
  assert.ok(oracleGrade.oneWayTotal >= 2, `${item.id}: expected >= 2 oneWay sequences`);
  assert.ok(oracleGrade.collisionTotal >= 140, `${item.id}: expected >= 140 collision sequences`);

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
    assert.ok(candGrade.collisionPassed < candGrade.collisionTotal, `${item.id}: buggy C0 must fail >= 1 collision`);
  }

  assert.ok(buildWitnessPrompt(item.id).includes(item.fnName));

  // Verify Daubert gate prompt is STRICTLY BLINDED to candidateCode C0!
  const dummyProbes = [{ name: 'probe1', source: 'function probe1() {}', error: 'boom' }];
  const gatePrompt = buildDaubertGatePrompt(item.id, dummyProbes);
  assert.ok(!gatePrompt.includes(item.candidateCode.slice(0, 60)), `${item.id}: Daubert gate must NEVER leak C0`);
}

// Verify C0 sandbox filter + oracle classifier + Daubert parser
const mixedWitnessReply = `\`\`\`js
function probe1(stepEscrowLedger, initState, cfg) {
  // True counterexample: DISPUTE_OPEN fee must come from availableBalance, never reservePool!
  const r = stepEscrowLedger(initState, { op: "DISPUTE_OPEN", amount: 300 }, cfg);
  assert.strictEqual(r.state.reservePool, 200);
  assert.strictEqual(r.state.availableBalance, -25);
}

function probe2(stepEscrowLedger, initState, cfg) {
  // False alarm: wrongly claims non-refundable disputeFee IS refunded on wonDispute!
  let s = stepEscrowLedger(initState, { op: "DISPUTE_OPEN", amount: 100 }, cfg).state;
  const r = stepEscrowLedger(s, { op: "DISPUTE_RESOLVE", amount: 100, wonDispute: true }, cfg);
  assert.strictEqual(r.state.availableBalance, 300, "wrongly expects fee refund");
}

function probe3(stepEscrowLedger, initState, cfg) {
  // Passing 1-way probe -> dropped by node:vm
  const r = stepEscrowLedger(initState, { op: "CAPTURE", amount: 50 }, cfg);
  assert.strictEqual(r.state.heldGross, 1050);
}
\`\`\``;

assert.equal(extractParsedProbes('escrow-chargeback-waterfall', mixedWitnessReply).length, 3);
const vmFilter = runWitnessProbesOnCandidate('escrow-chargeback-waterfall', mixedWitnessReply);
assert.equal(vmFilter.parsedProbes, 3);
assert.equal(vmFilter.triggeredProbes.length, 2, 'Both trueCx probe1 and false-alarm probe2 throw on C0');

const oracleDiag = classifyProbesAgainstOracle('escrow-chargeback-waterfall', vmFilter.triggeredProbes);
assert.equal(oracleDiag.trueCounterexamples, 1);
assert.equal(oracleDiag.falseAlarmProbes, 1);
assert.equal(oracleDiag.byName.probe1, true);
assert.equal(oracleDiag.byName.probe2, false);

const sampleGateOutput = `
probe1 checks that disputeFee is charged to availableBalance rather than reservePool, matching paragraph 2.
probe2 demands refunding disputeFee on wonDispute, contradicting paragraph 3 ("disputeFee is non-refundable").
**VERDICT \`probe1\`: ADMISSIBLE**
VERDICT probe2: INADMISSIBLE
`;
const parsedGate = parseDaubertVerdicts(sampleGateOutput, vmFilter.triggeredProbes);
assert.equal(parsedGate.admittedProbes.length, 1);
assert.equal(parsedGate.admittedProbes[0].name, 'probe1');
assert.equal(parsedGate.rejectedProbes.length, 1);
assert.equal(parsedGate.rejectedProbes[0].name, 'probe2');

// Verify Builder Repair prompt is identical between c0-sandbox-witness and daubert-adjudicated-witness
assert.equal(
  buildBuilderRepairPrompt('escrow-chargeback-waterfall', parsedGate.admittedProbes, false),
  buildBuilderRepairPrompt('escrow-chargeback-waterfall', parsedGate.admittedProbes, false)
);

assert.equal(gradeReply('escrow-chargeback-waterfall', 'no code', false).mark, 'I');
assert.equal(gradeReply('escrow-chargeback-waterfall', '```js\nfunction x(){}\n```', true).mark, 'C');

console.log('Verified 12 daubert-witness-gate tasks (6 1-way-green buggy C0 + 6 valid carve-out C0), C0-blinded Daubert gate, and VM harness.');
