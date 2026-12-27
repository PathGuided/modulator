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
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    bothRegressionAndTargetOpen: count(
      rows,
      (r) => r.failureKind === 'both_regression_and_target_open',
    ),
    regressionStillBroken: count(rows, (r) => r.failureKind === 'regression_still_broken'),
    openTargetUnsolved: count(rows, (r) => r.failureKind === 'open_target_unsolved'),
    contractOracleFailures: count(
      rows,
      (r) => r.failureKind === 'contract_oracle_failure' || r.failureKind === 'test_tampering',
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

export function analyze(log, trialId = 'multifile-ochiai-diff-hunk-test-triage') {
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
    const baseArm = summarizeArm(armRows('stock-compact-test-stdout'));
    const stripArm = summarizeArm(armRows('failures-only-log-strip'));
    const triageArm = summarizeArm(armRows('ochiai-diff-hunk-test-triage'));

    const baseByTask = new Map(armRows('stock-compact-test-stdout').map((r) => [r.task, r]));
    const stripByTask = new Map(armRows('failures-only-log-strip').map((r) => [r.task, r]));

    const validGainsVsBase = count(
      armRows('ochiai-diff-hunk-test-triage'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('ochiai-diff-hunk-test-triage'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('ochiai-diff-hunk-test-triage'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsStrip = count(
      armRows('ochiai-diff-hunk-test-triage'),
      (r) => pass(r) && stripByTask.get(r.task).mark === 'F',
    );
    const lossesVsStrip = count(
      armRows('ochiai-diff-hunk-test-triage'),
      (r) => !pass(r) && pass(stripByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (triageArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (triageArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && triageArm.perPass !== null
        ? triageArm.perPass / baseArm.perPass
        : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      triageArm.passes >= stripArm.passes;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-compact-test-stdout': baseArm,
      'failures-only-log-strip': stripArm,
      'ochiai-diff-hunk-test-triage': {
        ...triageArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsStrip,
        lossesVsStrip,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Mid-PR multi-suite triage passes out of 10 (13-file ESM workspaces with 10 newly regressed tests + 1 open target failure, <=5 tool turns) were ${baseArm.passes} (stock-compact-test-stdout, mean ${baseArm.meanTurns} turns), ${stripArm.passes} (failures-only-log-strip, mean ${stripArm.meanTurns} turns), and ${triageArm.passes} (ochiai-diff-hunk-test-triage, mean ${triageArm.meanTurns} turns), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate $0-LLM Ochiai git-diff hunk intersection and regression-vs-target test partitioning into src/transforms/compact-output.mjs & src/detectors/universal-build.mjs.'
          : decision === 'retire'
            ? 'Do not enable Ochiai diff-hunk test triage on this route.'
            : 'Hold Ochiai diff-hunk test triage pending larger multi-framework test-runner evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM Ochiai Diff-Hunk Failing-Test Attribution transform against shipped src/transforms/compact-output.mjs and failures-only log stripping across 90 multi-turn episodes on 13-file workspaces.',
    next: 'Partition failing test cases using collectTestChecks history and collapse newly regressed tests onto their highest-Ochiai git-diff modified hunk in src/transforms/compact-output.mjs.',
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
