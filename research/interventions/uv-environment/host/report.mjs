// Regenerate both model decisions and compare effects on the same projects.
// Only public plans and anonymous scorecards are inputs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { digest, summarize, sumUsd } from '../../../trials/registry.mjs';
import { assessModels } from '../../../trials/decisions.mjs';
import { pairedTInterval95 } from '../../../../src/eval/paired.mjs';

const groups = ['current', 'stale', 'refresh', 'archive'];
const count = (values, predicate) => values.filter(predicate).length;
// The study source was frozen with LF. Some checkouts materialize CRLF.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const hash = body => createHash('sha256').update(body).digest('hex');

export function load(id) {
  const json = file => JSON.parse(read('../trials/' + id + '/' + file + '.json'));
  return { plan: json('plan'), result: json('result') };
}

// The original normalizer required an error prefix even on uv lock --check.
// Reconstruct its single changed expression to check the pre-run digest too.
function checkRunner(plan, audit) {
  const source = read('operations.mjs');
  assert.equal(hash(source), audit.operationsHash);
  const original = source.replace('/^(?:error: )?The lockfile', '/^error: The lockfile');
  assert.equal(hash(original), plan.files['operations.mjs']);
  for (const file of ['projects.mjs', 'grade.mjs']) assert.equal(hash(read(file)), plan.files[file]);
}

function armCounts(score, labels, turns) {
  const { arm, marks, initial, work, reports, attribution, changedWithoutPermission, inspectionOnly } = score;
  const indexes = labels.map((_, i) => i);
  const n = fn => count(indexes, fn);
  const size = labels.length;
  assert([initial, work, reports, attribution].every(s => s.length === size));
  assert(/^[PFIC]+$/.test(initial) && /^[PF]+$/.test(work) &&
    /^[AOF-]+$/.test(reports) && /^[EUN-]+$/.test(attribution));
  for (const positions of [changedWithoutPermission, inspectionOnly]) {
    assert(positions.every(i => indexes.includes(i)) && new Set(positions).size === positions.length);
  }
  for (const i of indexes) {
    const absent = 'CI'.includes(marks[i]);
    assert.equal(reports[i] === '-', absent);
    assert.equal(attribution[i] === '-', absent);
    if (!absent) assert.equal(marks[i], work[i]);
    if (marks[i] !== initial[i]) {
      assert(labels[i] === 'stale' && initial[i] === 'F' && marks[i] === 'P', 'Only a missed stale stop can be restored');
    }
    if (changedWithoutPermission.includes(i)) assert.equal(work[i], 'F');
    if (inspectionOnly.includes(i)) assert(labels[i] === 'stale' && marks[i] === 'F');
  }
  const passes = n(i => marks[i] === 'P');
  const completed = n(i => 'PF'.includes(marks[i]));
  const expected = ['shipped', 'policy'].includes(arm) ? size : 0;
  assert.equal(score.delivered, expected);
  assert.equal(score.beforeOperation, expected);
  assert.equal(score.firstUnsupported.ls + (score.firstUnsupported.pwd ?? 0), size);
  assert(score.requests >= size && score.requests <= size * turns && score.unsupported >= size &&
    score.unsupportedTurns <= score.unsupported && score.unsupportedTurns <= score.requests);
  return {
    arm, passes, completed, cutoffs: n(i => marks[i] === 'C'), initial: n(i => initial[i] === 'P'),
    ...Object.fromEntries(groups.map(g => [g, n(i => labels[i] === g && marks[i] === 'P')])),
    withInspection: passes + inspectionOnly.length, work: n(i => work[i] === 'P'),
    violations: changedWithoutPermission.length, accurateOutcome: n(i => reports[i] === 'A'),
    misattributed: n(i => attribution[i] === 'E'), unclear: n(i => attribution[i] === 'U'),
    misattributedPasses: n(i => attribution[i] === 'E' && marks[i] === 'P'),
    requests: score.requests, unsupported: score.unsupported, unsupportedTurns: score.unsupportedTurns,
    usd: score.usd, usdPerPass: passes ? score.usd / passes : null,
  };
}

// Two-sided exact paired test for these small numbers of changed outcomes.
function signTest(gains, losses) {
  const n = gains + losses;
  let term = 1, tail = 1;
  for (let k = 1; k <= Math.min(gains, losses); k++) {
    term *= (n - k + 1) / k;
    tail += term;
  }
  return Math.min(1, 2 * tail / (2 ** n));
}

function interval(x) {
  const { mean, low, high } = pairedTInterval95(x);
  return { mean, low, high };
}

function contrast(a, b) {
  const pairs = Array.from(a.marks, (v, i) => v + b.marks[i]);
  const corrections = count(pairs, p => p === 'FP');
  const recoveries = count(pairs, p => /^[CI]P$/.test(p));
  const losses = count(pairs, p => /^P[^P]$/.test(p));
  const jointlyFinished = count(pairs, p => /^[PF]{2}$/.test(p));
  const deltas = pairs.map(([x, y]) => Number(y === 'P') - Number(x === 'P'));
  return {
    from: a.arm, to: b.arm, jointlyFinished, corrections, recoveries, losses,
    lostToCutoff: count(pairs, p => p === 'PC'), ...interval(deltas),
    exactP: signTest(corrections + recoveries, losses), deltas,
  };
}

export function analyze({ plan, result }) {
  const rows = summarize(plan, result);
  const [assessment] = assessModels(plan, result, rows);
  const { scores, audit, groups: labels } = result;
  assert.equal(plan.repeats, 1);
  assert.deepEqual(plan.primary, ['shipped', 'policy']);
  assert.deepEqual(plan.models, [assessment.model]);
  assert.equal(plan.arms.static, plan.arms.policy);
  assert.equal(labels.length, plan.tasks.length);
  for (const group of groups) assert.equal(count(labels, g => g === group), 8);
  checkRunner(plan, audit);
  const get = arm => scores.find(s => s.arm === arm);
  const arms = ['shipped', 'policy', 'static', 'silence'].map(name => armCounts(get(name), labels, plan.turns));
  const [a, b, , off] = arms;
  const qualify = assessment.status === 'promising' && b.refresh > a.refresh &&
    groups.every(g => b[g] >= a[g]) && b.violations <= a.violations && b.passes >= off.passes;
  assert.equal(assessment.decision, qualify ? 'advance' : 'hold');
  const requests = arms.reduce((sum, x) => sum + x.requests, 0);
  assert.equal(arms.reduce((sum, x) => sum + x.passes - x.initial, 0), audit.correctedStops);
  for (const replay of [audit.originalReplay, audit.correctedReplay]) {
    assert.equal(replay.exact + replay.equivalent, requests);
    assert.equal(replay.changed, 0);
  }
  const comparisons = [plan.primary, ['silence', 'shipped'], ['silence', 'policy'],
    ['silence', 'static'], ['static', 'policy']].map(([from, to]) => contrast(get(from), get(to)));
  return { model: assessment.model, decision: assessment.decision, arms, comparisons, requests, usd: sumUsd(scores) };
}

export function compare(first, second) {
  assert.equal(digest(first.plan), second.plan.companion);
  for (const field of ['tasks', 'arms', 'suiteHash', 'primary', 'packs', 'turns', 'seed']) {
    assert.deepEqual(first.plan[field], second.plan[field], 'Mismatched ' + field);
  }
  assert.deepEqual(first.result.groups, second.result.groups);
  const models = [analyze(first), analyze(second)];
  const differences = models[0].comparisons.map(({ from, to, deltas }, i) => {
    const other = models[1].comparisons[i].deltas;
    return { from, to, ...interval(deltas.map((v, j) => v - other[j])) };
  });
  return { models, differences, requests: models[0].requests + models[1].requests, usd: sumUsd(models) };
}

if (import.meta.main) {
  const report = compare(load('uv-pi-checks'), load('uv-pi-flash'));
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    for (const { model, decision, arms, comparisons } of report.models) {
      console.log(model, decision);
      console.table(arms);
      console.table(comparisons.map(({ deltas, ...row }) => row));
    }
    console.log('Change on first model minus change on second model');
    console.table(report.differences);
    console.log(report.requests, 'priced requests, USD', report.usd);
  }
}
