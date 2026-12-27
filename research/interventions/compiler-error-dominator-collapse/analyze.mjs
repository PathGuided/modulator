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
    unlocatedRootTimeouts: count(rows, (r) => r.failureKind === 'unlocated_upstream_root_timeout'),
    partialUpstreamFixes: count(rows, (r) => r.failureKind === 'partial_upstream_fix'),
    symptomBandaidHazards: count(rows, (r) => r.failureKind === 'consumer_sabotage_or_bandaid'),
    invariantErrors: count(rows, (r) => r.failureKind === 'upstream_contract_invariant_error'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalApiCalls: rows.reduce((s, r) => s + (r.calls?.length ?? 1), 0),
    inputTokens: rows.reduce((s, r) => s + r.call.input, 0),
    outputTokens: rows.reduce((s, r) => s + r.call.output, 0),
    reasoningTokens: rows.reduce((s, r) => s + (r.call.reasoningTokens ?? 0), 0),
    elapsedMs: rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0),
  };
}

export function analyze(log, trialId = 'multifile-cascade-root-ranking-transform') {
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
    const baseArm = summarizeArm(armRows('raw-middle-cut-output'));
    const headArm = summarizeArm(armRows('first-k-head-truncation'));
    const domArm = summarizeArm(armRows('dominator-cascade-collapse'));

    const baseByTask = new Map(armRows('raw-middle-cut-output').map((r) => [r.task, r]));
    const headByTask = new Map(armRows('first-k-head-truncation').map((r) => [r.task, r]));

    const validGainsVsBase = count(
      armRows('dominator-cascade-collapse'),
      (r) => pass(r) && baseByTask.get(r.task).mark === 'F',
    );
    const allGainsVsBase = count(
      armRows('dominator-cascade-collapse'),
      (r) => pass(r) && !pass(baseByTask.get(r.task)),
    );
    const lossesVsBase = count(
      armRows('dominator-cascade-collapse'),
      (r) => !pass(r) && pass(baseByTask.get(r.task)),
    );
    const validNetGainsVsBase = validGainsVsBase - lossesVsBase;

    const validGainsVsHead = count(
      armRows('dominator-cascade-collapse'),
      (r) => pass(r) && headByTask.get(r.task).mark === 'F',
    );
    const lossesVsHead = count(
      armRows('dominator-cascade-collapse'),
      (r) => !pass(r) && pass(headByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (domArm.usd - baseArm.usd) / plan.tasks.length;
    const extraMeanMs = (domArm.elapsedMs - baseArm.elapsedMs) / plan.tasks.length;
    const costRatioVsBase =
      baseArm.perPass !== null && domArm.perPass !== null ? domArm.perPass / baseArm.perPass : null;

    const meetsCriteria =
      validNetGainsVsBase >= c.minNetGains &&
      validGainsVsBase >= c.minImprovedTasks &&
      lossesVsBase <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs;

    let decision = 'hold';
    if (lossesVsBase > c.maxLosses || lossesVsBase > validGainsVsBase) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'raw-middle-cut-output': baseArm,
      'first-k-head-truncation': headArm,
      'dominator-cascade-collapse': {
        ...domArm,
        validGainsVsBase,
        allGainsVsBase,
        lossesVsBase,
        validNetGainsVsBase,
        validGainsVsHead,
        lossesVsHead,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsBase,
      },
      decision,
      finding: `Multi-file cascade repair passes out of 10 (11-file 3-tier ESM workspaces, <=5 tool turns) were ${baseArm.passes} (raw-middle-cut-output, mean ${baseArm.meanTurns} turns), ${headArm.passes} (first-k-head-truncation, mean ${headArm.meanTurns} turns), and ${domArm.passes} (dominator-cascade-collapse, mean ${domArm.meanTurns} turns), with ${deltaUsdTxt} vs baseline.`,
      next:
        decision === 'advance'
          ? 'Integrate Fault-Propagation Dominator ranking and multi-file (code, symbol) cascade collapsing into src/transforms/compact-output.mjs for compiler/check outputs.'
          : decision === 'retire'
            ? 'Do not enable dominator cascade collapsing on this route.'
            : 'Hold dominator cascade collapsing pending broader multi-language compiler holdout evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM Fault-Propagation Dominator & Cascade-Collapse output transform against shipped src/transforms/compact-output.mjs (raw-middle-cut-output) and first-k-head-truncation across 90 multi-turn debugging episodes on 11-file repositories.',
    next: 'Wire dominator-first diagnostic ranking and >=3-file (code, symbol) cascade collapsing into src/transforms/compact-output.mjs whenever structured file:line:col compiler errors exceed max_lines.',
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
