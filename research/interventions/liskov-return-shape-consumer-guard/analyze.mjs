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
    totalConsumersUpdated: rows.reduce((s, r) => s + (r.consumersUpdated ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    silentUndefinedTunnelVisions: count(
      rows,
      (r) => r.failureKind === 'silent_undefined_consumer_tunnel_vision',
    ),
    partialConsumerMigrations: count(
      rows,
      (r) => r.failureKind === 'partial_or_broken_consumer_migration',
    ),
    producerUnitFailures: count(rows, (r) => r.failureKind === 'producer_unit_test_failing'),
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
    const stockArm = summarizeArm(armRows('stock-header-only-hook'));
    const remArm = summarizeArm(armRows('matched-trigger-return-shape-reminder'));
    const sliceArm = summarizeArm(armRows('liskov-return-projection-slice'));

    const stockByTask = new Map(armRows('stock-header-only-hook').map((r) => [r.task, r]));
    const remByTask = new Map(armRows('matched-trigger-return-shape-reminder').map((r) => [r.task, r]));

    const validGainsVsStock = count(
      armRows('liskov-return-projection-slice'),
      (r) => pass(r) && stockByTask.get(r.task).mark === 'F',
    );
    const allGainsVsStock = count(
      armRows('liskov-return-projection-slice'),
      (r) => pass(r) && !pass(stockByTask.get(r.task)),
    );
    const lossesVsStock = count(
      armRows('liskov-return-projection-slice'),
      (r) => !pass(r) && pass(stockByTask.get(r.task)),
    );
    const validNetGainsVsStock = validGainsVsStock - lossesVsStock;

    const validGainsVsReminder = count(
      armRows('liskov-return-projection-slice'),
      (r) => pass(r) && remByTask.get(r.task).mark === 'F',
    );
    const lossesVsReminder = count(
      armRows('liskov-return-projection-slice'),
      (r) => !pass(r) && pass(remByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (sliceArm.usd - stockArm.usd) / plan.tasks.length;
    const extraMeanMs = (sliceArm.elapsedMs - stockArm.elapsedMs) / plan.tasks.length;
    const costRatioVsStock =
      stockArm.perPass !== null && sliceArm.perPass !== null
        ? sliceArm.perPass / stockArm.perPass
        : null;

    // Require BOTH registered primary criteria AND non-inferiority against matched-trigger-return-shape-reminder
    const meetsCriteria =
      validNetGainsVsStock >= c.minNetGains &&
      validGainsVsStock >= c.minImprovedTasks &&
      lossesVsStock <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      sliceArm.passes >= remArm.passes;

    let decision = 'hold';
    if (lossesVsStock > c.maxLosses || lossesVsStock > validGainsVsStock) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-header-only-hook': stockArm,
      'matched-trigger-return-shape-reminder': remArm,
      'liskov-return-projection-slice': {
        ...sliceArm,
        validGainsVsStock,
        allGainsVsStock,
        lossesVsStock,
        validNetGainsVsStock,
        validGainsVsReminder,
        lossesVsReminder,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsStock,
      },
      decision,
      finding: `Return-shape refactoring multi-file passes out of 10 (13-file aliased-barrel ESM repos, <=6 turns) were ${stockArm.passes} (stock-header-only-hook, ${stockArm.silentUndefinedTunnelVisions} silent-undefined tunnel visions), ${remArm.passes} (matched-trigger-return-shape-reminder, ${remArm.totalConsumersUpdated}/20 consumers updated), and ${sliceArm.passes} (liskov-return-projection-slice, ${sliceArm.totalConsumersUpdated}/20 consumers updated, ${sliceArm.silentUndefinedTunnelVisions} tunnel visions), at ${deltaUsdTxt} vs stock.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM Liskov return-record width-subtyping consumer projection slice into post-edit tool_result hooks in src/adapters/pi/pi-hooks.mjs alongside export-declaration header diffing.'
          : decision === 'retire'
            ? 'Do not enable return-record projection slicing on this route.'
            : 'Hold return-record projection slicing on this route pending larger polyglot holdout evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM (<2ms) Liskov Return-Record Width-Subtyping Consumer Guard for post-edit hooks in src/adapters/pi/pi-hooks.mjs against stock-header-only-hook and matched-trigger-return-shape-reminder across 90 multi-turn episodes over 13-file ESM repositories with aliased barrel re-exports.',
    next: 'Pair post-edit return-object dropped-key detection and transitive barrel-alias projection slicing with export-header diffing in src/adapters/pi/pi-hooks.mjs.',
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
