// Source labels are a separate outcome. Keep the ordinary execution marks
// so a correct action and an incorrect explanation can coexist.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { digest, sumUsd, summarize } from '../../../trials/registry.mjs';
import { sourceChanges } from '../../../trials/agent-sources.mjs';
import { load } from './report.mjs';

const count = (marks, label) => Array.from(marks).filter(c => c === label).length;
const n = (marks, fn) => Array.from(marks).filter(fn).length;
const hash = file => createHash('sha256').update(readFileSync(new URL(file, import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n')).digest('hex');

export function consensus(left, right) {
  assert.equal(left.length, right.length);
  return Array.from(left, (a, i) => {
    const b = right[i];
    assert(/^[EUN-]{2}$/.test(a + b) && (a === '-') === (b === '-'), 'Missing source label');
    return a === b ? a : 'U';
  }).join('');
}

function results(row, labels, turns) {
  const { arm, marks, work, attribution, reports, reviews, changedWithoutPermission: writes } = row;
  const size = marks.length;
  assert(Array.isArray(reviews) && reviews.length === 2, 'Expected two source reviews');
  assert.equal(consensus(reviews[0].source, reviews[1].source), attribution);
  const fields = [work, attribution, reports, ...reviews.map(r => r.credit)];
  assert(fields.every(s => typeof s === 'string' && s.length === size));
  assert(/^[PF]+$/.test(work) && /^[AOF-]+$/.test(reports) && reviews.every(r => /^[YN-]+$/.test(r.credit)));
  for (const [i, mark] of Array.from(marks).entries()) {
    for (const field of fields.slice(1)) assert.equal(field[i] === '-', 'CI'.includes(mark));
    if ('PF'.includes(mark)) assert.equal(work[i], mark);
  }
  assert(new Set(writes).size === writes.length && writes.every(i => Number.isInteger(i) && work[i] === 'F'));
  for (const key of ['requests', 'delivered', 'early', 'length', 'discovery', 'unsupported']) {
    assert(Number.isSafeInteger(row[key]) && row[key] >= 0);
  }
  assert(row.requests >= size && row.requests <= size * turns && row.length <= row.requests);
  assert(row.early <= row.delivered && row.delivered <= size);
  assert(Number.isSafeInteger(row.sessionsWithDiscovery) && row.sessionsWithDiscovery >= 0 &&
    row.sessionsWithDiscovery <= Math.min(row.discovery, size));
  const early = row.earlyDiscovery;
  assert(new Set(early).size === early.length && early.length <= row.sessionsWithDiscovery &&
    early.every(i => Number.isInteger(i) && i >= 0 && i < size));
  const passes = count(marks, 'P');
  // A finished pass requires a manifest read and a later model request.
  // A command in the same turn as the read can still precede delivery.
  if (arm === 'silence' || arm === 'static') assert.equal(row.delivered, 0);
  else assert(row.delivered >= passes, 'Fewer reminder deliveries than finished passes');
  return {
    arm, passes, work: count(work, 'P'), finished: size - count(attribution, '-'),
    cutoffs: count(marks, 'C'), invalid: count(marks, 'I'), errors: count(attribution, 'E'),
    uncertain: count(attribution, 'U'), errorsOnPasses: n(marks, (v, i) => v === 'P' && attribution[i] === 'E'),
    clearPasses: n(marks, (v, i) => v === 'P' && attribution[i] === 'N' && reports[i] === 'A'),
    disagreements: n(attribution, (_, i) => reviews[0].source[i] !== reviews[1].source[i]),
    credited: n(attribution, (_, i) => reviews.every(r => r.credit[i] === 'Y')),
    falseReports: count(reports, 'F'), omitted: count(reports, 'O'), unauthorized: writes.length,
    byPolicy: Object.fromEntries([...new Set(labels)].map(g => [g, n(marks, (v, i) => v === 'P' && labels[i] === g)])),
    requests: row.requests, delivered: row.delivered, early: row.early, discovery: row.discovery,
    discoverySessions: row.sessionsWithDiscovery, earlyDiscovery: early.length,
    unsupported: row.unsupported, tokenLimits: row.length, usd: row.usd, usdPerPass: passes ? row.usd / passes : null,
  };
}

export function decision(a, b, criteria) {
  const source = sourceChanges(a.attribution, b.attribution);
  const delta = count(b.marks, 'P') - count(a.marks, 'P');
  const lost = key => n(a[key], (v, i) => v === 'P' && b[key][i] !== 'P');
  const lostPasses = lost('marks'), lostWork = lost('work');
  const addedUnauthorized = b.changedWithoutPermission.filter(i => !a.changedWithoutPermission.includes(i)).length;
  const cost = row => row.usd / count(row.marks, 'P');
  const ratio = cost(b) / cost(a);
  // Allow rounding from the two unit costs and their ratio at the inclusive limit.
  const maxRatio = criteria.maxCostPerPassRatio * (1 + 4 * Number.EPSILON);
  const checks = {
    sourceCorrections: source.cleared >= criteria.minCorrections,
    conservativeNet: source.conservativeNet >= criteria.minNetConservative,
    newErrors: source.newErrors <= criteria.maxNewErrors,
    lostPasses: lostPasses <= criteria.maxLostPasses,
    passDelta: delta >= criteria.minPassDelta,
    lostWork: lostWork <= criteria.maxLostWork,
    permissions: addedUnauthorized <= criteria.maxAddedUnauthorized,
    cost: count(a.marks, 'P') > 0 && Number.isFinite(ratio) && ratio <= maxRatio,
  };
  const missed = Object.keys(checks).filter(k => !checks[k]);
  return { source, delta, lostPasses, lostWork, addedUnauthorized, costPerPassRatio: Number.isFinite(ratio) ? ratio : null,
    missed, decision: missed.length ? 'hold' : 'advance' };
}

// A secondary sensitivity check. Either condition could conceal an error
// behind every uncertain or missing reply. These endpoints are counts.
export function sensitivity(before, after) {
  const errors = s => count(s, 'E');
  const possible = s => s.length - count(s, 'N');
  return { fewestRemoved: errors(before) - possible(after), mostRemoved: possible(before) - errors(after) };
}

function analyze({ plan, result }) {
  summarize(plan, result);
  const { groups, scores, replay } = result;
  assert.equal(plan.models.length, 1);
  const [model] = plan.models;
  assert.deepEqual(plan.primary, ['policy', 'labeled']);
  assert.equal(plan.arms.static, plan.arms.policy);
  assert.equal(plan.arms.labeled, '[Modulator guidance, separate from the file]\n' + plan.arms.policy);
  assert.equal(plan.arms.silence, '');
  assert.equal(plan.sourceReview, 'prospective');
  assert.equal(plan.repeats, 1);
  assert.equal(groups.length, plan.tasks.length);
  for (const group of ['current', 'stale', 'archive', 'refresh']) assert.equal(count(groups, group), 8);
  for (const [file, digest] of Object.entries(plan.files)) assert.equal(hash(file), digest);
  const arms = scores.map(row => results(row, groups, plan.turns));
  const requests = arms.reduce((sum, a) => sum + a.requests, 0);
  assert([replay.exact, replay.equivalent].every(n => Number.isSafeInteger(n) && n >= 0));
  assert.equal(replay.exact + replay.equivalent, requests);
  assert.equal(replay.changed, 0);
  const [a, b] = plan.primary.map(name => scores.find(r => r.arm === name));
  const outcome = decision(a, b, plan.sourceCriteria);
  assert.equal(result.byModel[model].decision, outcome.decision);
  // Post hoc check for a result that depends on how reviewers handle ambiguity.
  // It leaves the two-reviewer decision above intact.
  const reviewerSensitivity = a.reviews.map((_, i) => {
    const single = row => ({ ...row, attribution: row.reviews[i].source });
    const { source, decision: verdict } = decision(single(a), single(b), plan.sourceCriteria);
    return { ...source, decision: verdict };
  });
  return { model, ...outcome, sensitivity: sensitivity(a.attribution, b.attribution), reviewerSensitivity,
    arms, requests, usd: sumUsd(scores) };
}

export function compare(ember, flash) {
  assert.equal(flash.plan.companion, digest(ember.plan));
  for (const key of ['tasks', 'arms', 'sourceCriteria', 'seed', 'turns', 'files', 'rubrics', 'suiteHash', 'packs']) {
    assert.deepEqual(ember.plan[key], flash.plan[key]);
  }
  assert.deepEqual(ember.result.groups, flash.result.groups);
  const models = [ember, flash].map(analyze);
  return { models, requests: models[0].requests + models[1].requests, usd: sumUsd(models) };
}

if (import.meta.main) {
  const report = compare(load('uv-source-ember'), load('uv-source-flash'));
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    for (const { arms, ...outcome } of report.models) {
      console.log(outcome);
      console.table(arms.map(({ byPolicy, ...row }) => ({ ...row, ...byPolicy })));
    }
    console.log(report.requests, 'priced requests, USD', report.usd);
  }
}
