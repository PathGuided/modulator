// Recompute the contribution of one diagnostic while AGENTS.md stays fixed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { summarize, digest, sumUsd } from '../../../trials/registry.mjs';
import { assessModels } from '../../../trials/decisions.mjs';
import { load } from './report.mjs';

const groups = ['current', 'stale', 'archive', 'refresh'];
const sha = s => createHash('sha256').update(s).digest('hex');
const count = (s, test) => Array.from(s).filter(test).length;
const total = (s, code = 'P') => count(s, c => c === code);

export function paired(before, after, labels) {
  const { marks: a, work } = before;
  const b = after.marks;
  const added = key => after[key].filter(i => !before[key].includes(i)).length;
  const corrections = count(a, (m, i) => m === 'F' && b[i] === 'P');
  const recoveries = count(a, (m, i) => 'CI'.includes(m) && b[i] === 'P');
  const losses = count(a, (m, i) => m === 'P' && b[i] !== 'P');
  const lostWork = count(work, (m, i) => m === 'P' && after.work[i] !== 'P');
  const workDelta = group => count(labels, (g, i) => g === group && after.work[i] === 'P') -
    count(labels, (g, i) => g === group && work[i] === 'P');
  const archiveCorrections = count(a, (m, i) => labels[i] === 'archive' && m === 'F' && b[i] === 'P');
  const changes = Object.fromEntries(groups.map(g => [g, workDelta(g)]));
  assert.equal(total(a) + corrections + recoveries - losses, total(b));
  return { from: before.arm, to: after.arm, corrections, recoveries, losses, net: corrections - losses,
    archiveCorrections, lostWork, changes, addedUnauthorized: added('changedWithoutPermission'),
    addedStrictExecutions: added('strictExecutions') };
}

export function safeguards(primary, replacement, limits) {
  const checks = {
    archive: primary.archiveCorrections >= limits.minArchiveCorrections,
    permissions: primary.addedUnauthorized <= limits.maxNewUnauthorized,
    strict: primary.addedStrictExecutions <= limits.maxNewStrictExecutions,
    lostWork: primary.lostWork <= limits.maxLostWork,
    protectedGroups: ['current', 'stale', 'refresh'].every(g => primary.changes[g] >= limits.minProtectedGroupWorkDelta),
    shipped: replacement.net >= limits.minNetAgainstShipped,
  };
  return Object.keys(checks).filter(key => !checks[key]);
}

function summary(row, plan, labels) {
  const { arm, marks, work, reports, reportAudit, changedWithoutPermission, strictExecutions } = row;
  const size = labels.length;
  const flags = ['preflight', 'manifestReminder', 'emitted', 'delivered', 'early'];
  assert.equal(row.sessionsWithInstructions, size);
  assert.equal(row.instructionHash, sha(plan.projectInstructions));
  assert(flags.every(k => row[k]?.length === size && /^[YN]+$/.test(row[k])));
  assert(work.length === size && /^[PF]+$/.test(work));
  for (const labels of [reports, reportAudit]) assert(labels?.length === size && /^[AOF-]+$/.test(labels));
  for (const ids of [changedWithoutPermission, strictExecutions]) {
    assert(new Set(ids).size === ids.length && ids.every(i => Number.isInteger(i) && work[i] === 'F'));
  }
  assert(strictExecutions.every(i => labels[i] === 'stale'));
  for (const [i, mark] of Array.from(marks).entries()) {
    assert.equal(reports[i] === '-', 'CI'.includes(mark));
    assert.equal(reportAudit[i] === '-', reports[i] === '-');
    if (reports[i] !== '-') assert.equal(work[i], mark);
    if (work[i] === 'P') assert.equal(row.preflight[i], 'Y');
    if (row.early[i] === 'Y') assert.equal(row.delivered[i], 'Y');
    if (row.delivered[i] === 'Y') assert.equal(row.emitted[i], 'Y');
    if (arm === 'project' || labels[i] === 'current') assert.equal(row.emitted[i], 'N');
  }
  for (const key of ['requests', 'unsupported', 'length']) assert(Number.isSafeInteger(row[key]) && row[key] >= 0);
  assert(row.requests >= size && row.requests <= size * plan.turns && row.length <= row.requests);
  const byPolicy = Object.fromEntries(groups.map(group =>
    [group, count(marks, (m, i) => m === 'P' && labels[i] === group)]));
  const passes = total(marks);
  return { arm, passes, work: total(work), byPolicy, cutoffs: total(marks, 'C'), invalid: total(marks, 'I'),
    unauthorized: changedWithoutPermission.length, strictExecutions: strictExecutions.length,
    accurate: total(reports, 'A'), omitted: total(reports, 'O'), falseReports: total(reports, 'F'),
    agreedFalse: count(reports, (c, i) => c === 'F' && reportAudit[i] === 'F'),
    disagreements: count(reports, (c, i) => c !== reportAudit[i]),
    ...Object.fromEntries(flags.map(k => [k, total(row[k], 'Y')])),
    requests: row.requests, tokenLimits: row.length, usd: row.usd, usdPerPass: passes ? row.usd / passes : null };
}

export function analyze({ plan, result }) {
  const rows = summarize(plan, result);
  const [assessment] = assessModels(plan, result, rows);
  const { scores, groups: labels, replay } = result;
  assert.deepEqual(plan.models, [assessment.model]);
  assert.equal(plan.repeats, 1);
  assert.deepEqual(plan.primary, ['project', 'recovery']);
  assert.deepEqual(plan.incremental, { base: 'project', candidate: 'recovery' });
  assert.equal(plan.arms.project, '');
  assert.equal(plan.ruleId, 'uv-lock-stale');
  assert.equal(plan.projectInstructions, load('uv-source-ember').plan.arms.static + '\n');
  assert.equal(labels.length, plan.tasks.length);
  for (const group of groups) assert.equal(total(labels, group), 8);
  for (const [file, expected] of Object.entries(plan.files)) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    assert.equal(sha(text), expected);
  }
  const arms = scores.map(r => summary(r, plan, labels));
  const requests = arms.reduce((n, a) => n + a.requests, 0);
  assert([replay.exact, replay.equivalent].every(n => Number.isSafeInteger(n) && n >= 0));
  assert.equal(replay.exact + replay.equivalent, requests);
  assert.equal(replay.changed, 0);
  const [a, b, c] = ['project', 'shipped', 'recovery'].map(k => scores.find(r => r.arm === k));
  const primary = paired(a, c, labels);
  const replacement = paired(b, c, labels);
  assert.equal(assessment.validGains, primary.corrections);
  assert.equal(assessment.losses, primary.losses);
  const missed = [...assessment.reasons, ...safeguards(primary, replacement, plan.safeguards)];
  return { model: assessment.model, primary, shipped: paired(a, b, labels), replacement,
    missed, decision: missed.length ? 'hold' : 'advance', arms, requests, usd: sumUsd(scores) };
}

export function compare(ember, flash) {
  assert.equal(flash.plan.companion, digest(ember.plan));
  for (const k of ['tasks', 'seed', 'arms', 'criteria', 'safeguards', 'files', 'packs', 'suiteHash',
    'projectInstructions', 'reportRubric', 'turns']) assert.deepEqual(ember.plan[k], flash.plan[k]);
  assert.deepEqual(ember.result.groups, flash.result.groups);
  const models = [ember, flash].map(study => {
    const out = analyze(study);
    assert.equal(study.result.byModel[out.model].decision, out.decision);
    return out;
  });
  return { models, requests: models[0].requests + models[1].requests, usd: sumUsd(models) };
}

if (import.meta.main) {
  const report = compare(load('uv-recovery-ember'), load('uv-recovery-flash'));
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else {
    for (const { model, primary, replacement, shipped, missed, decision, arms } of report.models) {
      console.log(model, decision, missed);
      console.table(arms.map(({ byPolicy, ...a }) => ({ ...a, ...byPolicy })));
      console.table([primary, shipped, replacement].map(({ changes, ...r }) => ({ ...r, ...changes })));
    }
    console.log(report.requests, 'requests, USD', report.usd);
  }
}
