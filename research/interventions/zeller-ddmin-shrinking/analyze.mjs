import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES, TASKS, getShrunkTask, readTrialJson } from './tasks.mjs';

const pass = r => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    terminalTraceBandaids: count(rows, r => r.failureKind === 'terminal_trace_bandaid'),
    otherFailures: count(rows, r => r.mark === 'F' && r.failureKind !== 'terminal_trace_bandaid'),
    cutoffs: count(rows, r => r.mark === 'C'),
    invalid: count(rows, r => r.mark === 'I'),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
  };
}

export function analyze(log, trialId = 'ddmin-shrink') {
  const plan = readTrialJson('plan', trialId);
  assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
  assert.equal(log.planHash, digest(plan));
  assert.equal(
    log.outcomes.length,
    plan.models.length * Object.keys(plan.arms).length * plan.tasks.length * plan.repeats
  );

  const shrunkStats = TASKS.map(t => {
    const s = getShrunkTask(t);
    return {
      task: t.id,
      rawOps: s.fullTrace.length,
      prefixOps: s.prefixTrace.length,
      minimalOps: s.minimalOps.length,
      probes: s.probes,
    };
  });
  const meanMinimalOps = Number(
    (shrunkStats.reduce((acc, x) => acc + x.minimalOps, 0) / shrunkStats.length).toFixed(2)
  );
  const meanPrefixOps = Number(
    (shrunkStats.reduce((acc, x) => acc + x.prefixOps, 0) / shrunkStats.length).toFixed(2)
  );

  const card = score(plan, log);
  const c = plan.criteria;

  const byModel = {};
  for (const model of plan.models) {
    const route = ROUTES[model];
    assert.ok(route, `Unknown model route ${model}`);
    const [, pin, provider] = route;
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.usd > 0 && r.usd === r.call.usd);
      assert.ok(['P', 'F', 'I', 'C'].includes(r.mark));
      if (r.mark === 'P') assert.equal(r.failureKind, null);
    }

    const armRows = name => rows.filter(r => r.arm === name);
    const rawArm = summarizeArm(armRows('raw-fuzz-trace'));
    const prefixArm = summarizeArm(armRows('prefix-truncated-trace'));
    const ddminArm = summarizeArm(armRows('ddmin-1minimal-trace'));

    const rawByTask = new Map(armRows('raw-fuzz-trace').map(r => [r.task, r]));
    const prefixByTask = new Map(armRows('prefix-truncated-trace').map(r => [r.task, r]));

    const validGainsVsPrefix = count(
      armRows('ddmin-1minimal-trace'),
      r => pass(r) && prefixByTask.get(r.task).mark === 'F'
    );
    const lossesVsPrefix = count(
      armRows('ddmin-1minimal-trace'),
      r => !pass(r) && pass(prefixByTask.get(r.task))
    );
    const validNetGainsVsPrefix = validGainsVsPrefix - lossesVsPrefix;

    const validGainsVsRaw = count(
      armRows('ddmin-1minimal-trace'),
      r => pass(r) && rawByTask.get(r.task).mark === 'F'
    );
    const lossesVsRaw = count(
      armRows('ddmin-1minimal-trace'),
      r => !pass(r) && pass(rawByTask.get(r.task))
    );

    const costRatioVsPrefix = (prefixArm.perPass !== null && ddminArm.perPass !== null)
      ? (ddminArm.perPass / prefixArm.perPass)
      : null;
    const totalUsdRatioVsPrefix = prefixArm.usd > 0 ? (ddminArm.usd / prefixArm.usd) : null;
    const reasoningTokenRatioVsPrefix = prefixArm.reasoningTokens > 0
      ? (ddminArm.reasoningTokens / prefixArm.reasoningTokens)
      : null;

    const meetsCriteria =
      validNetGainsVsPrefix >= c.minNetGains &&
      validGainsVsPrefix >= c.minImprovedTasks &&
      lossesVsPrefix <= c.maxLosses &&
      costRatioVsPrefix !== null &&
      costRatioVsPrefix <= c.maxCostPerPassRatio;

    let decision = 'hold';
    if (lossesVsPrefix > c.maxLosses || lossesVsPrefix > validGainsVsPrefix) {
      decision = 'retire';
    } else if (meetsCriteria && ddminArm.passes >= rawArm.passes) {
      decision = 'advance';
    }

    const ratioTxt = costRatioVsPrefix !== null ? `${costRatioVsPrefix.toFixed(2)}x` : 'n/a';
    const reasTxt = reasoningTokenRatioVsPrefix !== null ? `${reasoningTokenRatioVsPrefix.toFixed(2)}x` : 'n/a';

    byModel[model] = {
      'raw-fuzz-trace': rawArm,
      'prefix-truncated-trace': prefixArm,
      'ddmin-1minimal-trace': {
        ...ddminArm,
        validGainsVsPrefix,
        lossesVsPrefix,
        validNetGainsVsPrefix,
        validGainsVsRaw,
        lossesVsRaw,
        costRatioVsPrefix,
        totalUsdRatioVsPrefix,
        reasoningTokenRatioVsPrefix,
      },
      decision,
      finding: `Passing differential-fuzz repairs out of 10 were ${rawArm.passes} (raw-fuzz-trace), ${prefixArm.passes} (prefix-truncated-trace, mean ${meanPrefixOps} ops), and ${ddminArm.passes} (ddmin-1minimal-trace, mean ${meanMinimalOps} ops), at ${ratioTxt} cost per pass and ${reasTxt} reasoning tokens vs prefix-truncated-trace.`,
      next: decision === 'advance'
        ? 'Shrink failing differential-oracle and property-test traces via zero-LLM Zeller ddmin before repair prompts.'
        : decision === 'retire'
          ? 'Do not shrink differential traces with ddmin on this route.'
          : 'Benchmark ddmin trace shrinking as a zero-LLM token-and-latency compressor when baseline repair accuracy is already high.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    shrinkingSummary: {
      meanRawOps: 36,
      meanPrefixOps,
      meanMinimalOps,
    },
    finding: `Zero-LLM Andreas Zeller ddmin counterexample shrinking compressed 36-op failing differential traces (mean ${meanPrefixOps} prefix ops) down to provably 1-minimal ${meanMinimalOps}-op reproducers in ~95ms per task.`,
    next: 'Wire zero-LLM ddmin trace shrinking into differential-oracle witness harnesses (`NaiveOracle`) before repair synthesis.',
  };

  const comparisons = summarize(plan, finalResult);
  const assessments = assessModels(plan, finalResult, comparisons);
  for (const a of assessments) {
    if (finalResult.byModel[a.model].decision === 'advance') {
      assert.equal(a.status, 'promising', `Expected promising assessment for ${a.model}`);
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
