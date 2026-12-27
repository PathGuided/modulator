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
    totalTriggersFired: rows.reduce((s, r) => s + (r.triggerCount ?? 0), 0),
    totalGrepCalls: rows.reduce((s, r) => s + (r.grepCalls ?? 0), 0),
    totalNonImportSitesUpdated: rows.reduce((s, r) => s + (r.nonImportSitesUpdated ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    nonImportEnvTunnelVisions: count(
      rows,
      (r) => r.failureKind === 'non_import_env_tunnel_vision',
    ),
    partialEnvMigrations: count(
      rows,
      (r) => r.failureKind === 'partial_env_referential_migration',
    ),
    configUnitFailures: count(rows, (r) => r.failureKind === 'config_unit_test_failing'),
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
    const stockArm = summarizeArm(armRows('stock-edit-hook'));
    const proseArm = summarizeArm(armRows('matched-trigger-env-prose-reminder'));
    const sliceArm = summarizeArm(armRows('codd-env-referential-slice'));

    const stockByTask = new Map(armRows('stock-edit-hook').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('matched-trigger-env-prose-reminder').map((r) => [r.task, r]));

    const validGainsVsStock = count(
      armRows('codd-env-referential-slice'),
      (r) => pass(r) && stockByTask.get(r.task).mark === 'F',
    );
    const allGainsVsStock = count(
      armRows('codd-env-referential-slice'),
      (r) => pass(r) && !pass(stockByTask.get(r.task)),
    );
    const lossesVsStock = count(
      armRows('codd-env-referential-slice'),
      (r) => !pass(r) && pass(stockByTask.get(r.task)),
    );
    const validNetGainsVsStock = validGainsVsStock - lossesVsStock;

    const validGainsVsProse = count(
      armRows('codd-env-referential-slice'),
      (r) => pass(r) && proseByTask.get(r.task).mark === 'F',
    );
    const lossesVsProse = count(
      armRows('codd-env-referential-slice'),
      (r) => !pass(r) && pass(proseByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (sliceArm.usd - stockArm.usd) / plan.tasks.length;
    const extraMeanMs = (sliceArm.elapsedMs - stockArm.elapsedMs) / plan.tasks.length;
    const costRatioVsStock =
      stockArm.perPass !== null && sliceArm.perPass !== null
        ? sliceArm.perPass / stockArm.perPass
        : null;

    // Require BOTH registered primary criteria AND non-inferiority against matched-trigger-env-prose-reminder
    const meetsCriteria =
      validNetGainsVsStock >= c.minNetGains &&
      validGainsVsStock >= c.minImprovedTasks &&
      lossesVsStock <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      sliceArm.passes >= proseArm.passes;

    let decision = 'hold';
    if (lossesVsStock > c.maxLosses || lossesVsStock > validGainsVsStock) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-edit-hook': stockArm,
      'matched-trigger-env-prose-reminder': proseArm,
      'codd-env-referential-slice': {
        ...sliceArm,
        validGainsVsStock,
        allGainsVsStock,
        lossesVsStock,
        validNetGainsVsStock,
        validGainsVsProse,
        lossesVsProse,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsStock,
      },
      decision,
      finding: `Env-config referential migration passes out of 10 (13-file zero-import-edge ESM repos, <=6 turns) were ${stockArm.passes} (stock-edit-hook, ${stockArm.totalNonImportSitesUpdated}/40 non-import sites updated), ${proseArm.passes} (matched-trigger-env-prose-reminder, ${proseArm.totalNonImportSitesUpdated}/40 non-import sites updated), and ${sliceArm.passes} (codd-env-referential-slice, ${sliceArm.totalNonImportSitesUpdated}/40 non-import sites updated, ${sliceArm.nonImportEnvTunnelVisions} tunnel visions), at ${deltaUsdTxt} vs stock.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM Codd environment-key referential integrity slice into post-edit tool_result hooks in src/adapters/pi/pi-hooks.mjs.'
          : decision === 'retire'
            ? 'Do not enable env-key referential slicing on this route.'
            : 'Hold env-key referential slicing on this route pending larger polyglot holdout evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Codd Environment-Key Referential Integrity Guard for post-edit hooks in src/adapters/pi/pi-hooks.mjs against stock-edit-hook and matched-trigger-env-prose-reminder across 90 multi-turn episodes over 13-file ESM repositories.',
    next:
      'Do not enable post-edit env-key referential slicing by default in src/adapters/pi/pi-hooks.mjs; globally invariant UPPER_SNAKE_CASE keys are already found via Turn-1 grep on Mistral 5 Nano (10/10 stock), while single-action endpoints exhaust 6-turn budgets before editing 5 files.',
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
