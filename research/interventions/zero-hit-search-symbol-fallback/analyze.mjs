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
    totalZeroHitGreps: rows.reduce((s, r) => s + (r.zeroHitGreps ?? 0), 0),
    totalReadCalls: rows.reduce((s, r) => s + (r.readCalls ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    unlocatedTargets: count(rows, (r) => r.failureKind === 'unlocated_targets'),
    singleModulePartialFixes: count(rows, (r) => r.failureKind === 'single_module_partial_fix'),
    partialOrEdgeDefects: count(rows, (r) => r.failureKind === 'partial_or_edge_defect'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'multifile-idf-subtoken-zero-hit-grep-recovery') {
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
    const baseArm = summarizeArm(armRows('bare-zero-hit-grep'));
    const treeArm = summarizeArm(armRows('zero-hit-file-tree-fallback'));
    const idfArm = summarizeArm(armRows('idf-subtoken-symbol-fallback'));

    const baseByTask = new Map(armRows('bare-zero-hit-grep').map((r) => [r.task, r]));
    const treeByTask = new Map(armRows('zero-hit-file-tree-fallback').map((r) => [r.task, r]));

    const validGainsVsBase = count(
      armRows('idf-subtoken-symbol-fallback'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('idf-subtoken-symbol-fallback'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('idf-subtoken-symbol-fallback'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsTree = count(
      armRows('idf-subtoken-symbol-fallback'),
      (r) => pass(r) && treeByTask.get(r.task).mark === 'F',
    );
    const lossesVsTree = count(
      armRows('idf-subtoken-symbol-fallback'),
      (r) => !pass(r) && pass(treeByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (idfArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (idfArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && idfArm.perPass !== null
        ? idfArm.perPass / baseArm.perPass
        : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      idfArm.passes >= treeArm.passes;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'bare-zero-hit-grep': baseArm,
      'zero-hit-file-tree-fallback': treeArm,
      'idf-subtoken-symbol-fallback': {
        ...idfArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsTree,
        lossesVsTree,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Black-box 2-module bugfix passes out of 10 (15-file layered ESM repos, <=5 tool turns) were ${baseArm.passes} (bare-zero-hit-grep, ${baseArm.totalZeroHitGreps} zero-hit greps, mean ${baseArm.meanTurns} turns), ${treeArm.passes} (zero-hit-file-tree-fallback, ${treeArm.totalZeroHitGreps} zero-hit greps, mean ${treeArm.meanTurns} turns), and ${idfArm.passes} (idf-subtoken-symbol-fallback, ${idfArm.totalZeroHitGreps} zero-hit greps, mean ${idfArm.meanTurns} turns), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate the $0-LLM Spärck-Jones IDF morphological sub-token zero-hit grep fallback into src/detectors/universal-build.mjs & src/transforms/.'
          : decision === 'retire'
            ? 'Do not enable zero-hit IDF symbol fallback on this route.'
            : 'Hold zero-hit IDF symbol fallback pending larger polyglot repository evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM Spärck-Jones IDF Morphological Sub-Token Zero-Hit Grep Fallback against bare zero-match messages and workspace file-tree fallbacks across 90 multi-turn bugfix episodes on 15-file layered repositories.',
    next: 'Add a zero_hit_lookup detector in src/detectors/universal-build.mjs providing top-8 IDF-ranked exported symbol signatures whenever grep/rg exits with 0 matches.',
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
