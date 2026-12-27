// Offline scorer and paired mechanism analyzer for Study 2
// (codd-keyset-pagination-tiebreaker-guard).
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS, TRIAL_ID, readTrialJson } from './tasks.mjs';

export const ROUTES = Object.freeze({
  'deepseek/deepseek-v4.1-flash-1214': [
    'deepseek/deepseek-v4.1-flash-1214',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
});

const isPass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, x) => s + fn(x), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, isPass);
  const usd = sumUsd(rows);
  const sqliteRows = rows.filter((r) => r.taskKind === 'sqlite_keyset');
  const streamRows = rows.filter((r) => r.taskKind === 'stream_keyset');

  return {
    passes,
    sqlitePasses: count(sqliteRows, isPass),
    streamPasses: count(streamRows, isPass),
    unitGreenButMultiPageFailed: count(rows, (r) => r.workspaceUnitGreen && !isPass(r)),
    cursorModuleUpdatedEpisodes: count(rows, (r) => r.cursorModuleUpdated),
    hookTriggeredEpisodes: count(rows, (r) => r.hookDeliveries > 0),
    meanHookDeliveries: Number(mean(rows, (r) => r.hookDeliveries).toFixed(2)),
    cursorDriftFails: count(rows, (r) => r.failureKind === 'cursor_codec_or_direction_drift'),
    tieDroppedFails: count(rows, (r) => r.failureKind === 'tie_rows_dropped_across_pages'),
    insertionOrderNondeterministicFails: count(
      rows,
      (r) => r.failureKind === 'insertion_order_nondeterministic',
    ),
    duplicateLoopFails: count(rows, (r) => r.failureKind === 'duplicate_or_looping_pages'),
    unitSuiteFails: count(rows, (r) => r.failureKind === 'workspace_unit_tests_failed'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanBuilderTurns: Number(mean(rows, (r) => r.builderTurnsUsed).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
    usd,
    costPerPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = TRIAL_ID) {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASK_IDS);

  const card = score(plan, log);
  const armSummaries = {};

  for (const model of plan.models) {
    const [, pin, provider] = ROUTES[model];
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      assert.ok(TASK_BY_ID.has(r.task), `Unknown task ${r.task}`);
      assert.ok(Array.isArray(r.calls) && r.calls.length >= 1, `Missing call records on ${r.task}`);
      for (const c of r.calls) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0, 'Expected positive billed USD per call');
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10, 'Episode USD sum mismatch');
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const byArm = (arm) => rows.filter((r) => r.arm === arm);
    const stockRows = byArm('stock-edit-hook');
    const proseRows = byArm('matched-trigger-keyset-tiebreaker-prose');
    const coddRows = byArm('codd-keyset-cursor-seam-slice');

    const stockSummary = summarizeArm(stockRows);
    const proseSummary = summarizeArm(proseRows);
    const coddSummary = summarizeArm(coddRows);

    const stockMap = new Map(stockRows.map((r) => [r.task, r]));
    const proseMap = new Map(proseRows.map((r) => [r.task, r]));

    armSummaries[model] = {
      'stock-edit-hook': stockSummary,
      'matched-trigger-keyset-tiebreaker-prose': {
        ...proseSummary,
        gainsVsStock: count(proseRows, (r) => isPass(r) && !isPass(stockMap.get(r.task))),
        validGainsVsStock: count(
          proseRows,
          (r) => isPass(r) && stockMap.get(r.task).mark === 'F',
        ),
        lossesVsStock: count(proseRows, (r) => !isPass(r) && isPass(stockMap.get(r.task))),
      },
      'codd-keyset-cursor-seam-slice': {
        ...coddSummary,
        gainsVsStock: count(coddRows, (r) => isPass(r) && !isPass(stockMap.get(r.task))),
        validGainsVsStock: count(
          coddRows,
          (r) => isPass(r) && stockMap.get(r.task).mark === 'F',
        ),
        lossesVsStock: count(coddRows, (r) => !isPass(r) && isPass(stockMap.get(r.task))),
        gainsVsMatchedProse: count(coddRows, (r) => isPass(r) && !isPass(proseMap.get(r.task))),
        validGainsVsMatchedProse: count(
          coddRows,
          (r) => isPass(r) && proseMap.get(r.task).mark === 'F',
        ),
        lossesVsMatchedProse: count(coddRows, (r) => !isPass(r) && isPass(proseMap.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledStock = 0;
  let pooledProse = 0;
  let pooledCodd = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-edit-hook'];
    const prose = sums['matched-trigger-keyset-tiebreaker-prose'];
    const codd = sums['codd-keyset-cursor-seam-slice'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledCodd += codd.passes;

    // Strict v2 decision alignment:
    // - retire whenever assessModels reports status === 'harmful'
    // - advance only when status === 'promising' AND non-inferior/superior to matched-trigger-keyset-tiebreaker-prose
    //   (strictly better passes than matched prose, or tied passes at lower total USD cost when prose also beat stock)
    // - hold otherwise
    const beatsOrCheaperTiesActiveControl =
      codd.passes > prose.passes || (codd.passes === prose.passes && codd.usd <= prose.usd);

    let decision = 'hold';
    if (m.status === 'harmful') {
      decision = 'retire';
    } else if (m.status === 'promising' && beatsOrCheaperTiesActiveControl) {
      decision = 'advance';
    }

    const deltaUsdStr = `${m.extraUsdPerAttempt >= 0 ? '+' : ''}$${m.extraUsdPerAttempt.toFixed(5)}/attempt`;
    const deltaMsStr = `${m.extraMeanMs >= 0 ? '+' : ''}${Math.round(m.extraMeanMs)}ms`;

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        extraUsdPerAttempt: m.extraUsdPerAttempt,
        extraMeanMs: m.extraMeanMs,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${stock.passes} (stock-edit-hook: cursorUpdated ${stock.cursorModuleUpdatedEpisodes}/10, silentPage1GreenFails ${stock.unitGreenButMultiPageFailed}/10), ${prose.passes} (matched-trigger-keyset-tiebreaker-prose: cursorUpdated ${prose.cursorModuleUpdatedEpisodes}/10, silentPage1GreenFails ${prose.unitGreenButMultiPageFailed}/10), and ${codd.passes} (codd-keyset-cursor-seam-slice: cursorUpdated ${codd.cursorModuleUpdatedEpisodes}/10, silentPage1GreenFails ${codd.unitGreenButMultiPageFailed}/10; +${m.validGains} valid / -${m.losses} vs stock, +${codd.gainsVsMatchedProse}/-${codd.lossesVsMatchedProse} vs matched-trigger prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Wire `$0-LLM` (`<2ms`) `buildKeysetPaginationTiebreakerNote` into `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1650-1740` for this model family profile.'
          : decision === 'retire'
            ? 'Retire `codd-keyset-cursor-seam-slice` on this route due to regressions exceeding the registered loss cap.'
            : codd.passes <= prose.passes && prose.passes > stock.passes
              ? 'Hold `codd-keyset-cursor-seam-slice` on this route: matched-trigger 2-sentence tiebreaker prose achieved comparable or higher passes without cross-file slice overhead; prefer lighter prose or test larger cursor fanout.'
              : 'Hold `codd-keyset-cursor-seam-slice` on this route pending larger holdout evaluation.',
    };
  }

  const routeVerdicts = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 14-file multi-page Codd total-order conservation passes across 30 build episodes/arm: ${pooledStock}/30 stock-edit-hook (primary[0]), ${pooledProse}/30 matched-trigger-keyset-tiebreaker-prose (active control), and ${pooledCodd}/30 codd-keyset-cursor-seam-slice (primary[1]). Per-model decisions: ${routeVerdicts}.`,
    next: 'Gate post-edit keyset cursor seam slicing by model profile in `src/adapters/pi/pi-hooks.mjs:1650-1740`, comparing cross-file cursor slice delivery against the cheaper matched-trigger 2-sentence reminder.',
  };

  summarize(plan, result);
  return { plan, result };
}

if (import.meta.main) {
  const { result } = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  if (process.argv.includes('--write')) {
    const outUrl = new URL(`./trials/${TRIAL_ID}/result.json`, import.meta.url);
    writeFileSync(outUrl, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outUrl.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', TRIAL_ID));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
