import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
};

export const TRIAL_ID = 'multifile-diff-anomaly-hygiene-gate';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const dirtyRows = rows.filter((r) => r.anomalyCategory !== 'clean_large_diff');
  const cleanRows = rows.filter((r) => r.anomalyCategory === 'clean_large_diff');
  return {
    passes,
    dirtyCheckpointPasses: count(dirtyRows, pass),
    cleanDiffPasses: count(cleanRows, pass),
    cleanDiffTaxedEpisodes: count(cleanRows, (r) => r.tellsIssued > 0 || r.finishRefusals > 0),
    cleanDiffMeanTurns: Number(mean(cleanRows, (r) => r.turns).toFixed(2)),
    cleanDiffMeanGitDiffs: Number(mean(cleanRows, (r) => r.gitDiffCalls).toFixed(2)),
    cleanDiffUsd: Number(sumUsd(cleanRows).toFixed(6)),
    finishedEpisodes: count(rows, (r) => r.finished),
    tellsIssuedEpisodes: count(rows, (r) => r.tellsIssued > 0),
    refusedEpisodes: count(rows, (r) => r.finishRefusals > 0),
    debugOrUntrackedFails: count(rows, (r) => r.failureKind === 'leftover_debug_or_untracked_residue'),
    orphanExploratoryFails: count(rows, (r) => r.failureKind === 'orphan_exploratory_edit_regression'),
    weakenedAssertionFails: count(rows, (r) => r.failureKind === 'weakened_assertion_or_guard_residue'),
    primaryFeatureFails: count(rows, (r) => r.failureKind === 'primary_feature_regression'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_exhausted'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanGitDiffCalls: Number(mean(rows, (r) => r.gitDiffCalls).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanTestRuns: Number(mean(rows, (r) => r.testRuns).toFixed(2)),
    meanElapsedMs: Number(mean(rows, (r) => r.elapsedMs).toFixed(1)),
    usd,
    perPass: passes > 0 ? usd / passes : null,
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
      assert.ok(Array.isArray(r.calls) && r.calls.length === r.turns && r.turns >= 1);
      for (const c of r.calls) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.calls)) < 1e-10);
      assert.ok(Number.isFinite(r.elapsedMs) && r.elapsedMs > 0);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const stock = summarizeArm(armRows('stock-disabled-inspect-diff'));
    const prose = summarizeArm(armRows('shipped-prose-inspect-diff'));
    const weinberg = summarizeArm(armRows('weinberg-diff-anomaly-hygiene-gate'));

    const stockByTask = new Map(armRows('stock-disabled-inspect-diff').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('shipped-prose-inspect-diff').map((r) => [r.task, r]));
    const proseRows = armRows('shipped-prose-inspect-diff');
    const weinbergRows = armRows('weinberg-diff-anomaly-hygiene-gate');

    armSummaries[model] = {
      'stock-disabled-inspect-diff': stock,
      'shipped-prose-inspect-diff': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'weinberg-diff-anomaly-hygiene-gate': {
        ...weinberg,
        gainsVsStock: count(weinbergRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(weinbergRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(weinbergRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(weinbergRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(weinbergRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(weinbergRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledWeinberg = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-disabled-inspect-diff'];
    const prose = sums['shipped-prose-inspect-diff'];
    const weinberg = sums['weinberg-diff-anomaly-hygiene-gate'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledWeinberg += weinberg.passes;

    let decision = 'hold';
    if (m.status === 'promising' && weinberg.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || weinberg.passes < Math.min(stock.passes, prose.passes)) {
      decision = 'retire';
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
      finding: `Passes out of 10: ${stock.passes} (stock-disabled-inspect-diff: dirty ${stock.dirtyCheckpointPasses}/7, clean ${stock.cleanDiffPasses}/3, cleanTaxed ${stock.cleanDiffTaxedEpisodes}/3), ${prose.passes} (shipped-prose-inspect-diff: dirty ${prose.dirtyCheckpointPasses}/7, clean ${prose.cleanDiffPasses}/3, cleanTaxed ${prose.cleanDiffTaxedEpisodes}/3), and ${weinberg.passes} (weinberg-diff-anomaly-hygiene-gate: dirty ${weinberg.dirtyCheckpointPasses}/7, clean ${weinberg.cleanDiffPasses}/3, cleanTaxed ${weinberg.cleanDiffTaxedEpisodes}/3; +${m.validGains} valid / -${m.losses} vs stock, +${weinberg.gainsVsProse}/-${weinberg.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Replace disabled `"inspect-diff"` (`packs/universal/pack.json:441-475`) and narrow `RE_LEFTOVER_COPY` (`src/adapters/pi/observations.mjs:64`) with $0-LLM Weinberg diff-anomaly detection (`untracked scratch scripts`, `added library console/debugger`, `weakened test assertions`, `disconnected out-of-cone edits`) firing zero alerts on clean >=40-line diffs.'
          : decision === 'retire'
            ? 'Retire Weinberg diff-anomaly gate on this route due to regressions below control.'
            : 'Hold Weinberg diff-anomaly gate on this route pending wider holdout replication.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file post-test diff-hygiene passes across 30 episodes/arm: ${pooledStock}/30 stock-disabled-inspect-diff, ${pooledProse}/30 shipped-prose-inspect-diff, and ${pooledWeinberg}/30 weinberg-diff-anomaly-hygiene-gate. Route decisions: ${decisionsSummary}.`,
    next: 'Upgrade disabled `"inspect-diff"` (`packs/universal/pack.json:441-475`) and `"diff-hygiene"` (`src/adapters/pi/observations.mjs:64, 625-645`, `src/detectors/universal-build.mjs:674-727`) into a $0-LLM differential anomaly gate that stays silent on clean >=40-line diffs and names exact `path:line` residue hunks when present.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const result = analyze(readTrialJson('observations', TRIAL_ID), TRIAL_ID);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${TRIAL_ID}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', TRIAL_ID));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
