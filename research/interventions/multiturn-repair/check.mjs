import assert from 'node:assert/strict';
import {
  SERVICES,
  SERVICE_BY_ID,
  ARM_GUIDANCE,
  buildTurn1Prompt,
  buildTurn2Prompt,
  extractJsCode,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

for (const svc of SERVICES) {
  // 1. Oracle passes all checks
  const oracleGrade = await svc.gradeWithChecks(svc.oracleCode);
  assert.equal(oracleGrade.ok, true, `${svc.id}: oracle failed: ${JSON.stringify(oracleGrade)}`);
  assert.equal(oracleGrade.failedChecks.length, 0, `${svc.id}: oracle has failed checks`);

  // 2. Each service has named checks
  assert.ok(svc.checks.length >= 4, `${svc.id}: expected >= 4 checks`);
  for (const check of svc.checks) {
    assert.ok(check.id && check.desc && typeof check.step === 'number', `${svc.id}: invalid check ${JSON.stringify(check)}`);
  }

  // 3. Turn 1 prompt construction
  const p1 = buildTurn1Prompt(svc);
  assert.ok(p1.includes(svc.spec), `${svc.id}: Turn 1 prompt missing spec`);

  // 4. Turn 2 prompt construction for each arm
  const mockGrade = {
    failedChecks: [svc.checks[0].id, svc.checks[1].id],
    checkResults: [
      { step: 0, checkId: svc.checks[0].id, ok: false, kind: 'value-mismatch', expected: 'A', actual: 'B' },
      { step: 1, checkId: svc.checks[1].id, ok: false, kind: 'value-mismatch', expected: 'C', actual: 'D' },
    ],
  };

  const p2No = buildTurn2Prompt(svc, 'function createModule() {}', mockGrade, 'no-feedback');
  const p2Raw = buildTurn2Prompt(svc, 'function createModule() {}', mockGrade, 'raw-check-ids');
  const p2Values = buildTurn2Prompt(svc, 'function createModule() {}', mockGrade, 'check-with-values');

  // All Turn 2 prompts include spec and previous code
  for (const p of [p2No, p2Raw, p2Values]) {
    assert.ok(p.includes(svc.spec), `${svc.id}: Turn 2 prompt missing spec`);
    assert.ok(p.includes('function createModule'), `${svc.id}: Turn 2 prompt missing previous code`);
  }

  // no-feedback: generic, no check IDs
  assert.ok(!p2No.includes(svc.checks[0].id), `${svc.id}: no-feedback should not name check IDs`);

  // raw-check-ids: has check IDs but no expected/actual values
  assert.ok(p2Raw.includes(svc.checks[0].id), `${svc.id}: raw-check-ids missing check ID`);
  assert.ok(!p2Raw.includes('expected'), `${svc.id}: raw-check-ids should not have expected values`);

  // check-with-values: has check IDs AND expected/actual
  assert.ok(p2Values.includes(svc.checks[0].id), `${svc.id}: check-with-values missing check ID`);
  assert.ok(p2Values.includes('expected'), `${svc.id}: check-with-values missing expected values`);

  // 5. extractJsCode
  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), `${svc.id}: extractJsCode failed`);
}

const counter = SERVICE_BY_ID.get('sliding-window-counter');
for (const [code, kind] of [
  ['function createModule(', 'load-error'],
  ['function createModule() { throw Error("init"); }', 'init-throw'],
]) {
  const grade = await counter.gradeWithChecks(code);
  assert.equal(grade.ok, false);
  assert.equal(grade.kind, kind);
  assert.deepEqual(grade.failedChecks, []);
  for (const arm of ['raw-check-ids', 'check-with-values']) {
    const feedback = buildTurn2Prompt(counter, code, grade, arm);
    assert.ok(feedback.includes(kind));
    assert.ok(!feedback.includes('CHK-'));
  }
}

// A throwing candidate exposes the expected counts for each independent clock.
const throwing = 'function createModule() { return { hit() { throw Error("broken hit"); } }; }';
const thrown = await counter.gradeWithChecks(throwing);
assert.deepEqual(thrown.checkResults.map(r => r.expected), [1, 1, 2, 1, [1, 2, 2, 2, 2]]);
const feedback = buildTurn2Prompt(counter, throwing, thrown, 'check-with-values');
assert.match(feedback, /CHK-boundary-inclusive: expected 2, got .*broken hit/);

const bucket = SERVICE_BY_ID.get('token-bucket-limiter');
const uncapped = await bucket.grade('function createModule() { return { allow() { return true; } }; }');
assert.ok(uncapped.failedChecks.includes('CHK-refill-cap'));

const dispatcher = SERVICE_BY_ID.get('event-dispatcher');
const sticky = await dispatcher.grade(`function createModule() {
  const handlers = new Map();
  const cancelled = new Map();
  return {
    on(event, fn, priority) {
      const list = handlers.get(event) || [];
      list.push({ fn, priority });
      handlers.set(event, list);
    },
    emit(event, data) {
      const results = [];
      for (const { fn, priority } of handlers.get(event).sort((a,b) => b.priority - a.priority)) {
        if (priority < cancelled.get(event)) break;
        results.push(fn(data, () => cancelled.set(event, priority)));
      }
      return results;
    },
  };
}`);
assert.deepEqual(sticky.failedChecks, ['CHK-cancel-scope']);

console.log(`OK: ${SERVICES.length} services verified for multi-turn repair trial.`);
for (const svc of SERVICES) {
  console.log(`  ${svc.id}: ${svc.checks.length} checks — ${svc.checks.map(c => c.id).join(', ')}`);
}
