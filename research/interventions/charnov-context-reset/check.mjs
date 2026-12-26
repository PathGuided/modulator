import assert from 'node:assert/strict';
import {
  TASKS,
  buildArmInput,
  buildPollutedMessages,
  gradeCandidate,
  readTrialJson,
  runSuite,
} from './tasks.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(TASKS.map(t => t.id), plan.tasks, 'TASKS order must match plan.tasks');

for (const task of TASKS) {
  // 1. buggyCode fails initial bugReport
  const bugRes = runSuite(task.buggyCode, task.fnName, [task.bugReportCase]);
  assert.equal(bugRes.ok, false, `${task.id}: buggyCode must fail bugReport`);

  // 2. trap1Code passes bugReport and fails E1
  const t1Bug = runSuite(task.trap1Code, task.fnName, [task.bugReportCase]);
  assert.equal(t1Bug.ok, true, `${task.id}: trap1Code must pass bugReport`);
  const t1E1 = runSuite(task.trap1Code, task.fnName, [task.e1Case]);
  assert.equal(t1E1.ok, false, `${task.id}: trap1Code must fail E1`);

  // 3. trap2Code passes bugReport + E1 and fails E2
  const t2Prior = runSuite(task.trap2Code, task.fnName, [task.bugReportCase, task.e1Case]);
  assert.equal(t2Prior.ok, true, `${task.id}: trap2Code must pass bugReport and E1`);
  const t2E2 = runSuite(task.trap2Code, task.fnName, [task.e2Case]);
  assert.equal(t2E2.ok, false, `${task.id}: trap2Code must fail E2`);

  // 4. trap2Code also fails at least one hidden latent invariant beyond E2 (where present) and fails full suite
  const t2All = runSuite(task.trap2Code, task.fnName, task.hiddenCases);
  assert.equal(t2All.ok, false, `${task.id}: trap2Code must fail full hidden suite`);
  assert.ok(task.hiddenCases.length >= 5, `${task.id}: expected >= 5 hidden verification cases`);

  // 5. oracleCode passes 100% of exhaustive hidden suite
  const oracleAll = runSuite(task.oracleCode, task.fnName, task.hiddenCases);
  assert.equal(oracleAll.ok, true, `${task.id}: oracleCode failed: ${JSON.stringify(oracleAll.failures)}`);

  for (const c of task.hiddenCases.filter(c => c.expected === null)) {
    const missing = runSuite(`function ${task.fnName}() {}`, task.fnName, [c]);
    assert.equal(missing.failures.length, 1, `${task.id}: ${c.name} requires an explicit null`);
  }

  // 6. Verify arm payload construction and zero-prose fact distillation
  const polluted = buildArmInput(task, 'continue-polluted');
  const blank = buildArmInput(task, 'blank-restart');
  const charnov = buildArmInput(task, 'charnov-fact-reset');

  assert.equal(polluted.messages.length, 5);
  assert.equal(typeof blank.prompt, 'string');
  assert.equal(typeof charnov.prompt, 'string');

  // Blank restart has zero leakage of E1 or E2
  assert.equal(blank.prompt.includes('FAIL E1'), false, `${task.id}: blank-restart leaked E1`);
  assert.equal(blank.prompt.includes('FAIL E2'), false, `${task.id}: blank-restart leaked E2`);

  // Charnov reset contains exact empirical outcomes E1 and E2, unified diff markers,
  // ZERO assistant rationale sentences, and fewer total characters than the 5-message polluted history
  assert.equal(charnov.prompt.includes('FAIL E1'), true, `${task.id}: charnov missing E1`);
  assert.equal(charnov.prompt.includes('FAIL E2'), true, `${task.id}: charnov missing E2`);
  assert.equal(charnov.prompt.includes(task.trap1Rationale), false, `${task.id}: charnov leaked trap1 rationale`);
  assert.equal(charnov.prompt.includes(task.trap2Rationale), false, `${task.id}: charnov leaked trap2 rationale`);

  const pollutedChars = buildPollutedMessages(task).reduce((s, m) => s + m.content.length, 0);
  assert.ok(charnov.prompt.length < pollutedChars, `${task.id}: charnov prompt (${charnov.prompt.length}) should be more compact than polluted thread (${pollutedChars})`);

  // 7. Verify grader marks P / F / I / C deterministically
  assert.equal(gradeCandidate(task.id, task.oracleCode, false).mark, 'P');
  assert.equal(gradeCandidate(task.id, task.oracleCode, true).mark, 'C');
  assert.equal(gradeCandidate(task.id, null, false).mark, 'I');
  const gTrap1 = gradeCandidate(task.id, task.trap1Code, false);
  assert.equal(gTrap1.mark, 'F');
  assert.equal(gTrap1.passedBugReport, true);
  assert.equal(gTrap1.passedE1, false);
  const gTrap2 = gradeCandidate(task.id, task.trap2Code, false);
  assert.equal(gTrap2.mark, 'F');
  assert.equal(gTrap2.passedE1, true);
  assert.equal(gTrap2.passedE2, false);
}

console.log(`Verified all ${TASKS.length} charnov-context-reset tasks, trap chains, fact-distillation invariants, and oracle graders offline.`);
