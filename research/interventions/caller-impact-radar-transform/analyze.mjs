import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd, summarize } from '../../trials/registry.mjs';
import { ROUTES, TASKS, readTrialJson } from './tasks.mjs';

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
    totalGrepCalls: rows.reduce((s, r) => s + (r.grepCalls ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    missedDirectSiblingCallers: count(
      rows,
      (r) => r.failureKind === 'missed_direct_sibling_caller',
    ),
    missedBarrelAliasedCallers: count(
      rows,
      (r) => r.failureKind === 'missed_barrel_aliased_caller',
    ),
    coreOrPrimaryUnitFailures: count(
      rows,
      (r) =>
        r.failureKind === 'core_or_primary_unit_failure' ||
        r.failureKind === 'unit_test_tampering',
    ),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'multifile-export-signature-caller-radar') {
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
    const baseArm = summarizeArm(armRows('stock-edit-ack'));
    const remArm = summarizeArm(armRows('generic-caller-check-reminder'));
    const radarArm = summarizeArm(armRows('deterministic-caller-impact-radar'));

    const baseByTask = new Map(armRows('stock-edit-ack').map((r) => [r.task, r]));
    const remByTask = new Map(armRows('generic-caller-check-reminder').map((r) => [r.task, r]));

    const validGainsVsBase = count(
      armRows('deterministic-caller-impact-radar'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('deterministic-caller-impact-radar'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('deterministic-caller-impact-radar'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsReminder = count(
      armRows('deterministic-caller-impact-radar'),
      (r) => pass(r) && remByTask.get(r.task).mark === 'F',
    );
    const lossesVsReminder = count(
      armRows('deterministic-caller-impact-radar'),
      (r) => !pass(r) && pass(remByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (radarArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (radarArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && radarArm.perPass !== null ? radarArm.perPass / baseArm.perPass : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      radarArm.passes >= remArm.passes;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-edit-ack': baseArm,
      'generic-caller-check-reminder': remArm,
      'deterministic-caller-impact-radar': {
        ...radarArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsReminder,
        lossesVsReminder,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Full-repo caller-consistent refactoring passes out of 10 (13-file ESM repos with barrel-aliased sibling callers, <=7 tool turns) were ${baseArm.passes} (stock-edit-ack, mean ${baseArm.meanTurns} turns), ${remArm.passes} (generic-caller-check-reminder, mean ${remArm.meanTurns} turns), and ${radarArm.passes} (deterministic-caller-impact-radar, mean ${radarArm.meanTurns} turns), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM post-edit Caller-Impact Radar (direct + 1-hop barrel/alias lexical scan on modified export declarations) into src/adapters/pi/pi-hooks.mjs.'
          : decision === 'retire'
            ? 'Do not enable post-edit Caller-Impact Radar on this route.'
            : 'Hold post-edit Caller-Impact Radar pending larger multi-package monorepo evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM deterministic post-edit Caller-Impact Radar transform against stock edit_file acknowledgments and generic caller-search prose reminders across 90 multi-turn refactoring episodes on 13-file repositories.',
    next: 'Trigger post-edit lexical caller/barrel impact excerpts in src/adapters/pi/pi-hooks.mjs strictly when git diff alters an exported symbol header line, capping output to <=8 untouched call sites.',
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
