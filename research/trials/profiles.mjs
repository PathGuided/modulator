// Only a combination that has been tested as a whole may be deployed.
// A set of successful single-intervention trials is not a combination trial.
import { writeFileSync } from 'node:fs';
import { canonicalJson, computePackDigest } from '../../src/contracts/index.mjs';
import { checkBundle, contextOf } from '../../src/core/model-profiles.mjs';
import { createDefaultRegistry } from '../../src/detectors/index.mjs';
import { studies, checkDate, digest, summarize } from './registry.mjs';
import { assessModels, treatment, targetFor } from './decisions.mjs';

function evidence({ key, plan, result }) {
  return { trial: key, stage: plan.stage, date: result.date, planHash: digest(plan), resultHash: digest(result) };
}

function expiry(date, days) {
  return new Date(Date.parse(date) + (days - 1) * 86400000).toISOString().slice(0, 10);
}

export function compose(entries, asOf) {
  checkDate(asOf);
  const groups = new Map();
  const ledger = new Map();
  for (const entry of entries) {
    const { plan, result } = entry;
    if (!plan || !result || result.decision === 'incomplete') continue;
    const rows = summarize(plan, result);
    for (const assessment of assessModels(plan, result, rows)) {
      const { model } = assessment;
      if (!ledger.has(model)) ledger.set(model, []);
      ledger.get(model).push({ trial: entry.key, design: plan.design, stage: plan.stage, date: result.date,
        ...assessment, finding: result.byModel?.[model].finding ?? result.finding });
      if (!plan.profile) continue;
      const interventions = treatment(plan, plan.primary[1]);
      const target = targetFor(plan, assessment.model);
      const key = canonicalJson({ target, interventions });
      if (!groups.has(key)) groups.set(key, { target, interventions, trials: [] });
      groups.get(key).trials.push({ ...entry, assessment });
    }
  }

  const candidates = [];
  for (const { target, interventions, trials } of groups.values()) {
    const history = trials.map(t => ({ ...evidence(t), ...t.assessment }));
    const candidate = { target, context: contextOf(target), interventions, history, status: 'research only' };
    candidates.push(candidate);
    // Any hold or retirement of this exact treatment vetoes older evidence,
    // even when the study's stage or control cannot qualify it for deployment.
    const current = trials.filter(t => t.result.date <= asOf);
    const blockedThrough = current.filter(t => t.assessment.decision !== 'advance')
      .map(t => t.result.date).sort().at(-1);
    const positive = current.filter(({ plan, result, assessment }) => assessment.decision === 'advance' &&
      (!blockedThrough || result.date > blockedThrough) && plan.design === 'prospective' &&
      ['build','holdout'].includes(plan.stage) && !plan.profile.arms[plan.primary[0]].length);
    const builds = positive.filter(t => t.plan.stage === 'build');
    if (!builds.length) {
      if (blockedThrough) candidate.status = 'held';
      continue;
    }
    candidate.status = 'needs independent validation';
    for (const holdout of positive.filter(t => t.plan.stage === 'holdout')) {
      const build = builds.find(t => digest(t.plan) === holdout.plan.profile.replicates);
      if (!build || build.result.date > holdout.result.date ||
          holdout.plan.tasks.some(id => build.plan.tasks.includes(id)) ||
          holdout.result.byModel[target.model].independent !== true) continue;
      const validThrough = expiry(holdout.result.date, holdout.plan.profile.revalidateDays);
      if (candidate.evidence && candidate.evidence[1].date >= holdout.result.date) continue;
      candidate.evidence = [evidence(build), evidence(holdout)];
      candidate.validThrough = validThrough;
      candidate.status = validThrough < asOf ? 'revalidation due' : 'validated';
    }
  }

  const approved = candidates.filter(c => c.status === 'validated');
  const profiles = [];
  for (const candidate of approved) {
    const { target, interventions, evidence, validThrough } = candidate;
    const peers = approved.filter(c => canonicalJson(c.target) === canonicalJson(target));
    // Prefer a jointly validated superset only when it includes the exact
    // variants of every eligible subset. Never guess between competing sets.
    const covers = peers.every(p => p.interventions.every(item =>
      interventions.some(i => canonicalJson(i) === canonicalJson(item))));
    if (!covers) {
      candidate.status = 'requires joint selection';
      continue;
    }
    profiles.push({ target, interventions, evidence, validThrough });
  }
  const bundle = { schema: 'modulator-model-profiles/v1', profiles };
  bundle.digest = computePackDigest(bundle);
  checkBundle(bundle, createDefaultRegistry());
  return { asOf, ledger: Object.fromEntries(ledger), candidates, bundle };
}

if (import.meta.main) {
  const [flag, value, ...extra] = process.argv.slice(2);
  if (flag && (!['--export','--model'].includes(flag) || !value || extra.length)) {
    throw new Error('Usage: profiles.mjs [--model EXACT_LABEL | --export NEW_FILE]');
  }
  const report = compose(studies(), new Date().toISOString().slice(0, 10));
  let output = report;
  if (flag === '--model') {
    if (!Object.hasOwn(report.ledger, value)) throw new Error('No trials for that exact model');
    output = { model: value, trials: report.ledger[value],
      candidates: report.candidates.filter(c => c.target.model === value) };
  }
  if (flag === '--export') {
    if (!report.bundle.profiles.length) throw new Error('No current validated profiles to export');
    writeFileSync(value, JSON.stringify(report.bundle, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  console.log(JSON.stringify(output, null, 2));
}
