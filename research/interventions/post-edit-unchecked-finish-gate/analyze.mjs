import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'deepseek/deepseek-v4.1-flash-1214': [
    'deepseek/deepseek-v4.1-flash-1214',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
};

export const TRIAL_ID = 'multifile-rothermel-scoped-verify-after-edit';

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;
const mean = (xs, fn) => (xs.length ? xs.reduce((s, r) => s + fn(r), 0) / xs.length : 0);

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    finishedEpisodes: count(rows, (r) => r.finished),
    uncheckedFinishEpisodes: count(rows, (r) => r.uncheckedFinishAttempts > 0),
    refusedFinishEpisodes: count(rows, (r) => r.refusalsUsed > 0),
    commentOnlyBypassEpisodes: count(rows, (r) => r.commentOnlyBypassCount > 0),
    staticPreScreenHits: count(rows, (r) => r.staticIssueSurfacedCount > 0),
    uncheckedSyntaxOrImportFails: count(rows, (r) => r.failureKind === 'unchecked_syntax_or_import_break'),
    uncheckedBehavioralFails: count(rows, (r) => r.failureKind === 'unchecked_behavioral_regression'),
    tamperedFails: count(rows, (r) => r.failureKind === 'test_or_manifest_tampered'),
    turnExhaustedFails: count(rows, (r) => r.failureKind === 'turn_budget_exhausted_without_finish'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    meanTurns: Number(mean(rows, (r) => r.turns).toFixed(2)),
    meanReadCalls: Number(mean(rows, (r) => r.readCalls).toFixed(2)),
    meanCheckRuns: Number(mean(rows, (r) => r.checkRuns).toFixed(2)),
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
    const stock = summarizeArm(armRows('stock-disabled-verify-after-edit'));
    const prose = summarizeArm(armRows('shipped-prose-verify-after-edit'));
    const rothermel = summarizeArm(armRows('rothermel-scoped-verify-after-edit'));

    const stockByTask = new Map(armRows('stock-disabled-verify-after-edit').map((r) => [r.task, r]));
    const proseByTask = new Map(armRows('shipped-prose-verify-after-edit').map((r) => [r.task, r]));
    const proseRows = armRows('shipped-prose-verify-after-edit');
    const rothermelRows = armRows('rothermel-scoped-verify-after-edit');

    armSummaries[model] = {
      'stock-disabled-verify-after-edit': stock,
      'shipped-prose-verify-after-edit': {
        ...prose,
        gainsVsStock: count(proseRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(proseRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(proseRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
      },
      'rothermel-scoped-verify-after-edit': {
        ...rothermel,
        gainsVsStock: count(rothermelRows, (r) => pass(r) && !pass(stockByTask.get(r.task))),
        validGainsVsStock: count(rothermelRows, (r) => pass(r) && stockByTask.get(r.task).mark === 'F'),
        lossesVsStock: count(rothermelRows, (r) => !pass(r) && pass(stockByTask.get(r.task))),
        gainsVsProse: count(rothermelRows, (r) => pass(r) && !pass(proseByTask.get(r.task))),
        validGainsVsProse: count(rothermelRows, (r) => pass(r) && proseByTask.get(r.task).mark === 'F'),
        lossesVsProse: count(rothermelRows, (r) => !pass(r) && pass(proseByTask.get(r.task))),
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
  let pooledRothermel = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const stock = sums['stock-disabled-verify-after-edit'];
    const prose = sums['shipped-prose-verify-after-edit'];
    const rothermel = sums['rothermel-scoped-verify-after-edit'];

    pooledStock += stock.passes;
    pooledProse += prose.passes;
    pooledRothermel += rothermel.passes;

    let decision = 'hold';
    if (m.status === 'promising' && rothermel.passes >= prose.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || rothermel.passes < Math.min(stock.passes, prose.passes)) {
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
      finding: `Passes out of 10: ${stock.passes} (stock-disabled-verify-after-edit: uncheckedImportFails ${stock.uncheckedSyntaxOrImportFails}, meanTurns ${stock.meanTurns}), ${prose.passes} (shipped-prose-verify-after-edit: refused ${prose.refusedFinishEpisodes}/10, meanTurns ${prose.meanTurns}), and ${rothermel.passes} (rothermel-scoped-verify-after-edit: refused ${rothermel.refusedFinishEpisodes}/10, commentBypasses ${rothermel.commentOnlyBypassEpisodes}, meanTurns ${rothermel.meanTurns}; +${m.validGains} valid / -${m.losses} vs stock, +${rothermel.gainsVsProse}/-${rothermel.lossesVsProse} vs prose, ${deltaUsdStr}, ${deltaMsStr}).`,
      next:
        decision === 'advance'
          ? 'Enable `"verify-after-edit"` (`packs/universal/pack.json:417-440`) upgraded with $0-LLM comment-equivalence filtering, in-process syntax/import pre-screening, and Rothermel-Harrold reverse-import affected-test targeting (`src/detectors/universal-build.mjs:747-766`).'
          : decision === 'retire'
            ? 'Keep `"verify-after-edit"` disabled on this route due to regressions below stock/prose controls.'
            : 'Hold `"verify-after-edit"` on this route; evaluate extending reverse-import test targeting to TypeScript path aliases and Python/Go test conventions.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled 13-file post-edit closeout passes across 30 episodes/arm: ${pooledStock}/30 stock-disabled-verify-after-edit, ${pooledProse}/30 shipped-prose-verify-after-edit, and ${pooledRothermel}/30 rothermel-scoped-verify-after-edit. Route decisions: ${decisionsSummary}.`,
    next: 'Upgrade `edits_unchecked` (`src/detectors/universal-build.mjs:747-766`) and `"verify-after-edit"` (`packs/universal/pack.json:417-440`) with non-semantic comment filtering, in-process syntax/named-import pre-screening, and reverse-import affected test selection before enabling.',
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
