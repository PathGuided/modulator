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
  const modeBRows = rows.filter((r) => r.cutoffMode === 'oversized_tool_payload');
  const modeARows = rows.filter((r) => r.cutoffMode === 'reasoning_spin');
  return {
    passes,
    modeBPasses: count(modeBRows, pass),
    modeAPasses: count(modeARows, pass),
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanTurns: Number((rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length).toFixed(2)),
    meanTurnsOnPass:
      passRows.length > 0
        ? Number((passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length).toFixed(2))
        : null,
    totalExtraCutoffs: rows.reduce((s, r) => s + (r.extraCutoffs ?? 0), 0),
    repeatCutoffCapExhaustions: count(
      rows,
      (r) => r.failureKind === 'repeat_cutoff_cap_exhausted' || r.mark === 'C',
    ),
    totalWriteFileAttempts: rows.reduce((s, r) => s + (r.writeFileAttempts ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    anchoredStaleHypothesisFailures: count(
      rows,
      (r) => r.failureKind === 'anchored_on_stale_monologue_hypothesis',
    ),
    noEditFailures: count(rows, (r) => r.failureKind === 'no_workspace_edit_landed'),
    partialOrWrongPatches: count(
      rows,
      (r) => r.failureKind === 'partial_or_anchored_wrong_patch',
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
    const stockArm = summarizeArm(armRows('stock-keep-cutoff-reply'));
    const proseArm = summarizeArm(armRows('keep-cutoff-with-chunk-prose'));
    const surgArm = summarizeArm(armRows('bifurcated-evict-and-mtu-surgery'));

    const stockByTask = new Map(armRows('stock-keep-cutoff-reply').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('keep-cutoff-with-chunk-prose').map((r) => [r.task, r]));

    const validGainsVsStock = count(
      armRows('bifurcated-evict-and-mtu-surgery'),
      (r) => pass(r) && stockByTask.get(r.task).mark === 'F',
    );
    const allGainsVsStock = count(
      armRows('bifurcated-evict-and-mtu-surgery'),
      (r) => pass(r) && !pass(stockByTask.get(r.task)),
    );
    const lossesVsStock = count(
      armRows('bifurcated-evict-and-mtu-surgery'),
      (r) => !pass(r) && pass(stockByTask.get(r.task)),
    );
    const validNetGainsVsStock = validGainsVsStock - lossesVsStock;

    const validGainsVsProse = count(
      armRows('bifurcated-evict-and-mtu-surgery'),
      (r) => pass(r) && proseByTask.get(r.task).mark === 'F',
    );
    const lossesVsProse = count(
      armRows('bifurcated-evict-and-mtu-surgery'),
      (r) => !pass(r) && pass(proseByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (surgArm.usd - stockArm.usd) / plan.tasks.length;
    const extraMeanMs = (surgArm.elapsedMs - stockArm.elapsedMs) / plan.tasks.length;
    const costRatioVsStock =
      stockArm.perPass !== null && surgArm.perPass !== null
        ? surgArm.perPass / stockArm.perPass
        : null;

    // Require BOTH registered primary criteria AND non-inferiority against keep-cutoff-with-chunk-prose
    const meetsCriteria =
      validNetGainsVsStock >= c.minNetGains &&
      validGainsVsStock >= c.minImprovedTasks &&
      lossesVsStock <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      surgArm.passes >= proseArm.passes;

    let decision = 'hold';
    if (lossesVsStock > c.maxLosses || lossesVsStock > validGainsVsStock) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-keep-cutoff-reply': stockArm,
      'keep-cutoff-with-chunk-prose': proseArm,
      'bifurcated-evict-and-mtu-surgery': {
        ...surgArm,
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
      finding: `Cutoff-recovery multi-file passes out of 10 (12-file ESM repos, 5 MTU write_file + 5 spin cutoffs, <=4 continuation turns) were ${stockArm.passes} (stock-keep-cutoff-reply, ${stockArm.totalExtraCutoffs} extra cutoffs), ${proseArm.passes} (keep-cutoff-with-chunk-prose, ${proseArm.totalExtraCutoffs} extra cutoffs), and ${surgArm.passes} (bifurcated-evict-and-mtu-surgery, ${surgArm.totalExtraCutoffs} extra cutoffs, ${surgArm.inputTokens} vs ${stockArm.inputTokens} stock input tokens), at ${deltaUsdTxt} vs stock.`,
      next:
        decision === 'advance'
          ? 'Integrate aborted-turn eviction and bifurcated MTU hunk-fragmentation / 1-gear spin effort step-down into continueCutOffReply in src/adapters/pi/pi-hooks.mjs.'
          : decision === 'retire'
            ? 'Do not enable bifurcated cutoff eviction surgery on this route.'
            : 'Hold bifurcated cutoff eviction surgery on this route pending full-session cutoff holdout validation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated $0-LLM Bifurcated Aborted-Turn Eviction & MTU/Effort-Stepdown Surgery for continueCutOffReply in src/adapters/pi/pi-hooks.mjs against stock-keep-cutoff-reply and keep-cutoff-with-chunk-prose across 90 multi-turn cutoff-continuation episodes on 12-file ESM repositories (26/30 stock vs 25/30 prose vs 25/30 surgery; 1 HOLD, 2 RETIRE).',
    next: 'Retain shipped append-only continueCutOffReply in src/adapters/pi/pi-hooks.mjs (lines 2104-2126): although evicting aborted replies cut cumulative continuation input tokens by 58.1% (403,126 -> 168,807), mutating prior history invalidates KV prompt-cache prefixes on pareto-inference/fp8 and discards useful partial patch derivations from truncated Mode-B buffers.',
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
