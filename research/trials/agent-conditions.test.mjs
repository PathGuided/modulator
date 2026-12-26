import assert from 'node:assert/strict';
import test from 'node:test';
import { compareConditions, conditionRows } from './agent-conditions.mjs';

function outcomes() {
  const scores = [
    { model: 'route', arm: 'shipped', marks: 'PPPPPP' },
    { model: 'route', arm: 'silence', marks: 'FFCIPP', unfinished: [1] },
    { model: 'route', arm: 'static', marks: 'PPPPFC' },
  ];
  const rows = scores.map(({ model, arm, marks }) => ({
    model, arm, size: marks.length, passes: marks.split('P').length - 1, usd: 0.06,
  }));
  return { rows, scores };
}

// node --test --test-name-pattern='paired changes' research/trials/agent-conditions.test.mjs
test('paired changes distinguish corrected failures, unfinished work and recoveries in both directions', () => {
  const { rows, scores } = outcomes();
  const [, off, project] = conditionRows(rows, scores);
  assert.deepEqual(project.comparisons.silence, { completedPairs: 2, corrections: 1, recoveries: 3, losses: 2 });
  assert.deepEqual(off.comparisons.static, { completedPairs: 2, corrections: 1, recoveries: 1, losses: 4 });
  assert.equal(project.perPassUsd, 0.015);
  assert.equal(off.finished, 3);
  scores[1].unfinished = [4];
  assert.throws(() => conditionRows(rows, scores), /unfinished/);
});

// node --test --test-name-pattern='attribution review' research/trials/agent-conditions.test.mjs
test('attribution review is separate from command success and excludes incomplete answers', () => {
  const { rows, scores } = outcomes();
  const target = scores.at(-1);
  Object.assign(target, { reports: 'AAAAF-', attribution: 'EUNNE-', work: 'PPPPFP' });
  const project = conditionRows(rows, scores).at(-1);
  assert.equal(project.workPasses, 5);
  assert.equal(project.passes, 4);
  assert.equal(project.sourceErrors, 2);
  assert.equal(project.uncertain, 1);
  assert.equal(project.accurateReports, 4);
  target.attribution = 'EUNNEN';
  assert.throws(() => conditionRows(rows, scores), /completed replies/);
});

// node --test --test-name-pattern='alternative conditions' research/trials/agent-conditions.test.mjs
test('alternative conditions come from one model and cannot inherit a primary decision', () => {
  const { rows, scores } = outcomes();
  const trial = { key: 'one/test', kind: 'scored', primary: ['shipped', 'static'],
    armLabels: { shipped: 'reminder', silence: 'silence', static: 'AGENTS.md' },
    models: [{ model: 'route', decision: 'advance', arms: conditionRows(rows, scores) }] };
  const [alternative] = compareConditions([trial], 'silence,static');
  assert.equal(alternative.primary, false);
  assert.equal(alternative.decision, undefined);
  assert.equal(alternative.before.arm, 'silence');
  assert.equal(alternative.after.passes, 4);
  assert.equal(compareConditions([trial], 'shipped,static')[0].primary, true);
  assert.throws(() => compareConditions([trial], 'static,static'), /distinct/);
  assert.throws(() => compareConditions([{ ...trial, kind: 'history' }], 'silence,static'), /No scored study/);
  scores[1].model = 'other';
  assert.throws(() => conditionRows(rows, scores), /share a model/);
});

// node --test --test-name-pattern='unauthorized changes' research/trials/agent-conditions.test.mjs
test('unauthorized changes use matched assignments and distinguish unrecorded outcomes from a clean run', () => {
  const { rows, scores } = outcomes();
  Object.assign(scores[1], { changedWithoutPermission: [0, 1, 2], work: 'FFFFPP' });
  Object.assign(scores[2], { changedWithoutPermission: [4], work: 'PPPPFP' });
  const [unknown, before, after] = conditionRows(rows, scores);
  assert.equal(unknown.unauthorizedSessions, undefined);
  assert.equal(before.unauthorizedSessions, 3);
  assert.equal(after.unauthorizedSessions, 1);
  assert.equal(after.comparisons.shipped.unauthorized, undefined);
  assert.deepEqual(after.comparisons.silence.unauthorized, {
    baselineOnly: 3, candidateOnly: 1, nowPassed: 3, workWithoutFinish: 0,
  });
  scores[2].changedWithoutPermission = [4, 5];
  assert.throws(() => conditionRows(rows, scores), /unauthorized change/);
  scores[2].changedWithoutPermission = [4, 4];
  assert.throws(() => conditionRows(rows, scores), /unauthorized change/);
});

// node --test --test-name-pattern='source comparison' research/trials/agent-conditions.test.mjs
test('source comparison separates clear, missing and uncertain replies in both directions', () => {
  const scores = [
    { model: 'one', arm: 'policy', marks: 'PPPPPPCC', work: 'PPPPPPPP', reports: 'AAAAAA--', attribution: 'EEEENU--' },
    { model: 'one', arm: 'labeled', marks: 'PPPCPPPP', work: 'PPPPPPPP', reports: 'AAA-AAAA', attribution: 'ENU-EEEU' },
  ];
  const rows = scores.map(({ model, arm, marks }) => ({ model, arm, size: 8, passes: marks.split('P').length - 1, usd: 1 }));
  const [a, b] = conditionRows(rows, scores, 'prospective');
  assert.equal(b.sourceReview, 'prospective');
  assert.equal(a.comparisons.labeled.sourceChanges.errorToMissing, 1);
  assert.deepEqual(b.comparisons.policy.sourceChanges, {
    cleared: 1, newErrors: 3, newUncertain: 1, conservativeNet: -3,
    errorToMissing: 1, errorToUncertain: 1, stillErrors: 1,
    clearToError: 1, missingToError: 1, uncertainToError: 1,
  });
  delete scores[0].attribution;
  assert.throws(() => conditionRows(rows, scores, 'prospective'), /registered source/);
  assert.equal(conditionRows(rows, scores)[1].comparisons.policy.sourceChanges, undefined);
});
