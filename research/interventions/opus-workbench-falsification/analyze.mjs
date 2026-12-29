import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { readTrialJson } from './tasks.mjs';

export const EXPECTED_PINS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'deepseek/deepseek-flash': { pin: 'deepseek/official', provider: 'DeepSeek' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
};

export function analyzeTrial(trialId, { write = false } = {}) {
  const plan = readTrialJson('plan', trialId);
  const observations = readTrialJson('observations', trialId);
  const card = score(plan, observations);

  for (const o of observations.outcomes) {
    const expected = EXPECTED_PINS[o.model];
    assert.ok(expected, `Unpinned model ${o.model}`);
    for (const c of o.calls ?? [o.call]) {
      assert.equal(c.pin, expected.pin, `Pin mismatch for ${o.model}`);
      assert.equal(c.provider, expected.provider, `Provider mismatch for ${o.model}`);
    }
  }

  const [baseArm, treatArm] = plan.primary;
  const byModel = {};

  for (const model of plan.models) {
    const armStats = {};
    for (const arm of Object.keys(plan.arms)) {
      const rows = observations.outcomes.filter((o) => o.model === model && o.arm === arm);
      assert.equal(rows.length, plan.tasks.length * plan.repeats);
      const passes = rows.filter((r) => r.mark === 'P').length;
      const usd = sumUsd(rows);
      const elapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0);
      armStats[arm] = {
        passes,
        total: rows.length,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        meanTurns: rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length,
        meanElapsedMs: elapsedMs / rows.length,
        workspaceTestsOkCount: rows.filter((r) => r.workspaceTestsOk).length,
        // An unfinished episode can fail either or both checks under a single turn-cap label.
        hiddenOracleFailedCount: rows.filter((r) => r.oracleOk === false).length,
        unfinishedCount: rows.filter((r) => !r.finished).length,
        finishedPasses: rows.filter((r) => r.finished && r.mark === 'P').length,
        diffInspections: rows.reduce((s, r) => s + (r.telemetry?.diffInspections ?? 0), 0),
        workbenchUsedEpisodes: rows.filter((r) => (r.telemetry?.workbenchRuns ?? 0) > 0 || (r.telemetry?.workbenchFiles?.length ?? 0) > 0).length,
        workbenchRuns: rows.reduce((s, r) => s + (r.telemetry?.workbenchRuns ?? 0), 0),
        workbenchRunsPostCompact: rows.reduce((s, r) => s + (r.telemetry?.workbenchRunsPostCompact ?? 0), 0),
        workbenchExecFiles: rows.reduce((s, r) => s + (r.telemetry?.workbenchExecutableCount ?? 0), 0),
        workbenchEmpiricalFiles: rows.reduce((s, r) => s + (r.telemetry?.workbenchEmpiricalCount ?? 0), 0),
        workbenchProseFiles: rows.reduce((s, r) => s + (r.telemetry?.workbenchProseCount ?? 0), 0),
        workbenchProbeFailures: rows.reduce((s, r) => s + (r.telemetry?.workbenchProbeFailures ?? 0), 0),
        episodesEditedAfterWorkbenchFailure: rows.filter((r) => (r.telemetry?.editsAfterWorkbenchFailure ?? 0) > 0).length,
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
      };
    }

    const baseRows = new Map(
      observations.outcomes.filter((o) => o.model === model && o.arm === baseArm).map((r) => [`${r.repeat}:${r.task}`, r]),
    );
    const treatRows = observations.outcomes.filter((o) => o.model === model && o.arm === treatArm);
    let gains = 0;
    let losses = 0;
    for (const tr of treatRows) {
      const br = baseRows.get(`${tr.repeat}:${tr.task}`);
      if (br.mark === 'F' && tr.mark === 'P') gains++;
      if (br.mark === 'P' && tr.mark !== 'P') losses++;
    }

    const bStat = armStats[baseArm];
    const tStat = armStats[treatArm];
    const extraUsdPerAttempt = (tStat.usd - bStat.usd) / treatRows.length;
    const extraMeanMs = tStat.meanElapsedMs - bStat.meanElapsedMs;

    const dummyByModel = Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    );
    const tempResult = { ...card, finding: 'pending', next: 'pending', byModel: dummyByModel };
    const [assessment] = assessModels(plan, tempResult, summarize(plan, tempResult)).filter((a) => a.model === model);
    const decision = assessment.status === 'promising' ? 'advance'
      : assessment.status === 'harmful' ? 'retire' : 'hold';

    const armSummary = Object.keys(plan.arms)
      .map((a) => `${armStats[a].passes}/${armStats[a].total} (${a})`)
      .join(', ');
    const sign = extraUsdPerAttempt >= 0 ? '+' : '';
    byModel[model] = {
      ...armStats,
      primaryGains: gains,
      primaryLosses: losses,
      primaryNetGains: gains - losses,
      extraUsdPerAttempt,
      extraMeanMs,
      decision,
      finding: `${plan.tasks.length}-task multi-subsystem passes: ${armSummary}. Primary (${treatArm} vs ${baseArm}): +${gains}/-${losses} (net ${gains - losses}), ${sign}$${extraUsdPerAttempt.toFixed(4)}/attempt, workbench used in ${tStat.workbenchUsedEpisodes}/${tStat.total} episodes (${tStat.episodesEditedAfterWorkbenchFailure} had source edits after a failed workbench command).`,
      next: decision === 'advance'
        ? 'Advance for cross-model transfer / runtime promotion.'
        : decision === 'retire'
          ? 'Retire this arm on this model and inspect regressions.'
          : 'Hold and iterate based on trajectory telemetry.',
    };
  }

  const anyAdvance = Object.values(byModel).some((r) => r.decision === 'advance');
  const finalResult = {
    ...card,
    byModel,
    finding: `Evaluated ${trialId} across ${observations.outcomes.length} live multi-turn episodes (${Object.keys(plan.arms).join(', ')}).`,
    next: anyAdvance
      ? 'Validate winning mechanism on transfer model and real open-source tasks before runtime promotion.'
      : 'Inspect failure traces and refine workhorse-translated falsification triggers.',
  };

  if (write) {
    const outUrl = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outUrl, JSON.stringify(finalResult, null, 2) + '\n', 'utf8');
  }
  return finalResult;
}

export const ALL_TRIAL_IDS = [
  'ember-opus-direct-replication',
  'ember-hard-workhorse-translated',
  'compaction-workbench-bridge',
  'ember-compaction-workbench-replication',
  'polyglot-workbench-compaction',
  'hy41-flash-compaction-workbench',
];

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const idx = args.indexOf('--trial');
  const trialId = idx >= 0 ? args[idx + 1] : null;
  const write = args.includes('--write');
  const targets = trialId ? [trialId] : ALL_TRIAL_IDS;
  for (const id of targets) {
    const res = analyzeTrial(id, { write });
    console.log(`\n=== ${id} ===`);
    console.log(JSON.stringify(res.byModel, null, 2));
  }
}
