import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const passRows = rows.filter(pass);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanTurns: Number((rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length).toFixed(2)),
    meanTurnsOnPass:
      passRows.length > 0
        ? Number((passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length).toFixed(2))
        : null,
    meanDiscoveryCalls: Number(
      (rows.reduce((s, r) => s + (r.discoveryCalls ?? 0), 0) / rows.length).toFixed(2),
    ),
    turn1DirectHubReads: rows.reduce((s, r) => s + (r.hubReadsOnTurn1 ?? 0), 0),
    totalReads: rows.reduce((s, r) => s + (r.totalReads ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    missedPrimaryHubs: count(rows, (r) => r.failureKind === 'missed_primary_hub_contract'),
    missedSecondaryOrDomain: count(
      rows,
      (r) => r.failureKind === 'missed_secondary_or_domain_rule',
    ),
    siblingImporterRegressions: count(
      rows,
      (r) => r.failureKind === 'sibling_hub_importer_regression',
    ),
    verifierTampered: count(rows, (r) => r.failureKind === 'verifier_tampered'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats,
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter((r) => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1);
      for (const subCall of r.calls) {
        assert.equal(subCall.model, model);
        assert.equal(subCall.pin, pin);
        assert.equal(subCall.provider, provider);
      }
      assert.ok(r.usd > 0 && Math.abs(r.usd - r.call.usd) < 1e-12);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const stockArm = summarizeArm(armRows('stock-env-fact-sheet'));
    const flatArm = summarizeArm(armRows('char-matched-flat-filelist'));
    const lynchArm = summarizeArm(armRows('lynch-hub-topology-sheet'));

    const stockByTask = new Map(armRows('stock-env-fact-sheet').map((r) => [r.task, r]));
    const flatByTask = new Map(armRows('char-matched-flat-filelist').map((r) => [r.task, r]));

    const validGainsVsStock = count(
      armRows('lynch-hub-topology-sheet'),
      (r) => pass(r) && stockByTask.get(r.task).mark === 'F',
    );
    const allGainsVsStock = count(
      armRows('lynch-hub-topology-sheet'),
      (r) => pass(r) && !pass(stockByTask.get(r.task)),
    );
    const lossesVsStock = count(
      armRows('lynch-hub-topology-sheet'),
      (r) => !pass(r) && pass(stockByTask.get(r.task)),
    );
    const validNetGainsVsStock = validGainsVsStock - lossesVsStock;

    const validGainsVsFlat = count(
      armRows('lynch-hub-topology-sheet'),
      (r) => pass(r) && flatByTask.get(r.task).mark === 'F',
    );
    const lossesVsFlat = count(
      armRows('lynch-hub-topology-sheet'),
      (r) => !pass(r) && pass(flatByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (lynchArm.usd - stockArm.usd) / plan.tasks.length;
    const extraMeanMs = (lynchArm.elapsedMs - stockArm.elapsedMs) / plan.tasks.length;
    const costRatioVsStock =
      stockArm.perPass !== null && lynchArm.perPass !== null
        ? lynchArm.perPass / stockArm.perPass
        : null;

    // Require BOTH registered primary criteria AND non-inferiority against char-matched-flat-filelist
    const meetsCriteria =
      validNetGainsVsStock >= c.minNetGains &&
      validGainsVsStock >= c.minImprovedTasks &&
      lossesVsStock <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      lynchArm.passes >= flatArm.passes;

    let decision = 'hold';
    if (lossesVsStock > c.maxLosses || lossesVsStock > validGainsVsStock) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-env-fact-sheet': stockArm,
      'char-matched-flat-filelist': flatArm,
      'lynch-hub-topology-sheet': {
        ...lynchArm,
        validGainsVsStock,
        allGainsVsStock,
        lossesVsStock,
        validNetGainsVsStock,
        validGainsVsFlat,
        lossesVsFlat,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsStock,
      },
      decision,
      finding: `Unfamiliar 16-file multi-hub completion passes out of 10 (<=5 tool turns, <=420-char fact sheet) were ${stockArm.passes} (stock-env-fact-sheet, mean ${stockArm.meanDiscoveryCalls} discovery calls), ${flatArm.passes} (char-matched-flat-filelist, mean ${flatArm.meanDiscoveryCalls} discovery calls), and ${lynchArm.passes} (lynch-hub-topology-sheet, mean ${lynchArm.meanDiscoveryCalls} discovery calls, ${lynchArm.turn1DirectHubReads} Turn-1 hub reads), at ${deltaUsdTxt} vs stock.`,
      next:
        decision === 'advance'
          ? 'Extend collectEnvFactSheet / formatEnvFactSheet in src/env-fact-sheet.mjs with package.json runnable scripts, 2-level directory districts, and Top-4 static in-degree hub modules within ENV_FACT_SHEET_MAX_CHARS.'
          : decision === 'retire'
            ? 'Do not enable Lynch hub-topology headers in src/env-fact-sheet.mjs on this route.'
            : 'Hold Lynch hub-topology headers on this route pending larger polyglot repository holdout evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<4ms) Turn-1 Lynch Wayfinding & In-Degree Hub Topology Sheet for src/env-fact-sheet.mjs against stock-env-fact-sheet and char-matched-flat-filelist across 90 multi-turn episodes over unfamiliar 16-file multi-directory ESM repositories.',
    next: 'Augment src/env-fact-sheet.mjs with package.json scripts, 2-level directory districts, and Top-4 static import fan-in hubs inside the existing <=480-character Turn-1 budget.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising status for ${a.model}, got ${a.status}`);
    }
  }
  return finalResult;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations'));
  const saved = readTrialJson('result');
  assert.ok(isDeepStrictEqual(result, saved), 'analyze() output does not match saved result.json');
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
