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
  const seekRows = rows.filter((r) => Number.isInteger(r.firstStoredReadOffset));
  return {
    passes,
    usd,
    perPass: passes > 0 ? usd / passes : null,
    meanTurns: Number((rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length).toFixed(2)),
    meanTurnsOnPass:
      passRows.length > 0
        ? Number((passRows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / passRows.length).toFixed(2))
        : null,
    meanStoredReads: Number(
      (rows.reduce((s, r) => s + (r.storedFileReads ?? 0), 0) / rows.length).toFixed(2),
    ),
    totalStoredLinesRead: rows.reduce((s, r) => s + (r.storedLinesRead ?? 0), 0),
    directMiddleSeeksOnFirstRead: count(
      seekRows,
      (r) => r.firstStoredReadOffset > 200,
    ),
    totalWorkspaceReads: rows.reduce((s, r) => s + (r.workspaceReads ?? 0), 0),
    totalEdits: rows.reduce((s, r) => s + (r.editsApplied ?? 0), 0),
    unreadStoredArtifacts: count(rows, (r) => r.failureKind === 'unread_stored_artifact'),
    sequentialScanExhaustions: count(
      rows,
      (r) => r.failureKind === 'sequential_scan_turn_exhaustion',
    ),
    partialSingleSectionFixes: count(
      rows,
      (r) => r.failureKind === 'partial_single_section_fix',
    ),
    behavioralRegressions: count(
      rows,
      (r) => r.failureKind === 'behavioral_regression_or_mismatch',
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
    const stockArm = summarizeArm(armRows('stock-head-tail-pointer'));
    const widerArm = summarizeArm(armRows('byte-matched-wider-preview'));
    const tocArm = summarizeArm(armRows('b-tree-fence-landmark-toc'));

    const stockByTask = new Map(armRows('stock-head-tail-pointer').map((r) => [r.task, r]));
    const widerByTask = new Map(armRows('byte-matched-wider-preview').map((r) => [r.task, r]));

    const validGainsVsStock = count(
      armRows('b-tree-fence-landmark-toc'),
      (r) => pass(r) && stockByTask.get(r.task).mark === 'F',
    );
    const allGainsVsStock = count(
      armRows('b-tree-fence-landmark-toc'),
      (r) => pass(r) && !pass(stockByTask.get(r.task)),
    );
    const lossesVsStock = count(
      armRows('b-tree-fence-landmark-toc'),
      (r) => !pass(r) && pass(stockByTask.get(r.task)),
    );
    const validNetGainsVsStock = validGainsVsStock - lossesVsStock;

    const validGainsVsWider = count(
      armRows('b-tree-fence-landmark-toc'),
      (r) => pass(r) && widerByTask.get(r.task).mark === 'F',
    );
    const lossesVsWider = count(
      armRows('b-tree-fence-landmark-toc'),
      (r) => !pass(r) && pass(widerByTask.get(r.task)),
    );

    const extraUsdPerAttempt = (tocArm.usd - stockArm.usd) / plan.tasks.length;
    const extraMeanMs = (tocArm.elapsedMs - stockArm.elapsedMs) / plan.tasks.length;
    const costRatioVsStock =
      stockArm.perPass !== null && tocArm.perPass !== null
        ? tocArm.perPass / stockArm.perPass
        : null;

    // Require BOTH registered primary criteria AND non-inferiority against byte-matched-wider-preview
    const meetsCriteria =
      validNetGainsVsStock >= c.minNetGains &&
      validGainsVsStock >= c.minImprovedTasks &&
      lossesVsStock <= c.maxLosses &&
      extraUsdPerAttempt <= c.maxExtraUsdPerAttempt + 1e-12 &&
      extraMeanMs <= c.maxExtraMeanMs &&
      tocArm.passes >= widerArm.passes;

    let decision = 'hold';
    if (lossesVsStock > c.maxLosses || lossesVsStock > validGainsVsStock) {
      decision = 'retire';
    } else if (meetsCriteria) {
      decision = 'advance';
    }

    const deltaUsdTxt = `${extraUsdPerAttempt >= 0 ? '+' : ''}$${extraUsdPerAttempt.toFixed(5)}/attempt`;
    byModel[model] = {
      'stock-head-tail-pointer': stockArm,
      'byte-matched-wider-preview': widerArm,
      'b-tree-fence-landmark-toc': {
        ...tocArm,
        validGainsVsStock,
        allGainsVsStock,
        lossesVsStock,
        validNetGainsVsStock,
        validGainsVsWider,
        lossesVsWider,
        extraUsdPerAttempt,
        extraMeanMs,
        costRatioVsStock,
      },
      decision,
      finding: `Stored-artifact multi-file repair passes out of 10 (13-file ESM workspaces, ~1,724-line stored verification artifacts, <=6 turns) were ${stockArm.passes} (stock-head-tail-pointer, mean ${stockArm.meanStoredReads} stored reads), ${widerArm.passes} (byte-matched-wider-preview, mean ${widerArm.meanStoredReads} stored reads), and ${tocArm.passes} (b-tree-fence-landmark-toc, mean ${tocArm.meanStoredReads} stored reads, ${tocArm.directMiddleSeeksOnFirstRead}/10 direct O(1) middle seeks), at ${deltaUsdTxt} vs stock.`,
      next:
        decision === 'advance'
          ? 'Embed the <=14-line B-Tree Sparse Fence-Key Block Directory inside storeAndReference in src/transforms/store-and-reference.mjs within the <=4,096-byte preview budget.'
          : decision === 'retire'
            ? 'Do not enable sparse fence-key TOC indexing in store_and_reference on this route.'
            : 'Hold sparse fence-key TOC indexing on this route pending larger stored-log holdout evaluation.',
    };
  }

  const finalResult = {
    ...card,
    byModel,
    finding:
      'Evaluated a $0-LLM B-Tree Sparse Fence-Key Block Directory transform for src/transforms/store-and-reference.mjs against stock-head-tail-pointer and byte-matched-wider-preview across 90 multi-turn repository debugging episodes over 13-file ESM workspaces with ~1,724-line stored verification artifacts.',
    next: 'Add <=14-line sparse structural fence-key line-offset TOC indexing to storeAndReference in src/transforms/store-and-reference.mjs for oversized external tool outputs.',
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
