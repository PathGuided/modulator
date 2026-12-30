import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const EXPECTED_PINS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'deepseek/deepseek-flash': { pin: 'deepseek/official', provider: 'DeepSeek' },
};

export function analyze(observationsOverride = null, trialId = 'ember-f0-selection-retraction-and-falsification') {
  const trialDir = join(HERE, 'trials', trialId);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const observations =
    observationsOverride ?? JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
  const card = score(plan, observations);

  for (const row of observations.outcomes) {
    const exp = EXPECTED_PINS[row.model];
    assert.ok(exp, `Unexpected model ${row.model}`);
    assert.ok(Array.isArray(row.calls) && row.calls.length > 0, 'Expected recorded API calls');
    for (const c of row.calls) {
      assert.equal(c.pin, exp.pin, `Pin mismatch on ${row.model}`);
      assert.equal(c.provider, exp.provider, `Provider mismatch on ${row.model}`);
    }
  }

  const [controlArm, primaryArm] = plan.primary;
  const armNames = Object.keys(plan.arms);
  const byModel = {};

  for (const model of plan.models) {
    const armStats = {};
    for (const arm of armNames) {
      const rows = observations.outcomes.filter((r) => r.model === model && r.arm === arm);
      assert.equal(rows.length, plan.tasks.length * plan.repeats);
      const passes = rows.filter((r) => r.mark === 'P').length;
      const cutoffs = rows.filter((r) => r.mark === 'C').length;
      const f0Passes = rows.filter((r) => r.f0Pass === true).length;
      const usd = sumUsd(rows);
      const meanElapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0) / rows.length;
      const totalTurns = rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0);
      const meanTurns = totalTurns / rows.length;
      const totalClausesPassed = rows.reduce((s, r) => s + (r.finalClausesPassed ?? 0), 0);
      const totalClausesPossible = rows.reduce((s, r) => s + (r.clausesTotal ?? 5), 0);
      const f0ClausesPassed = rows.reduce((s, r) => s + (r.f0ClausesPassed ?? 0), 0);
      const baselinePasses = rows.filter((r) => r.finalBaselineTestsPassed === true).length;

      armStats[arm] = {
        passes,
        cutoffs,
        total: rows.length,
        f0Passes,
        baselinePasses,
        reviewRescues: rows.filter((r) => r.f0Pass === false && r.mark === 'P').length,
        reviewSpoils: rows.filter((r) => r.f0Pass === true && r.mark !== 'P').length,
        f0ClauseScore: `${f0ClausesPassed}/${totalClausesPossible}`,
        finalClauseScore: `${totalClausesPassed}/${totalClausesPossible}`,
        certRejectionsTotal: rows.reduce((s, r) => s + (r.certRejections ?? 0), 0),
        wrapperMismatchRejectionsTotal: rows.reduce((s, r) => s + (r.wrapperMismatchRejections ?? 0), 0),
        retractedClaimsTotal: rows.reduce((s, r) => s + (r.retractedClaimsCount ?? 0), 0),
        rothermelHoldsFired: rows.filter((r) => r.rothermelHoldFired === true).length,
        obligationGateRefusals: rows.filter((r) => r.obligationGateRefused === true).length,
        falsificationHoldsFired: rows.filter((r) => r.falsificationHoldFired === true).length,
        unexportedPublicSymbolsTotal: rows.reduce((s, r) => s + (r.unexportedPublicSymbolsCount ?? 0), 0),
        singlePolarityTestsTotal: rows.reduce((s, r) => s + (r.singlePolarityTestsCount ?? 0), 0),
        episodesWithHeadTestRuns: rows.every(
          (r) => Number.isInteger(r.headTestRunsCount) && r.headTestRunsMeasured === true,
        )
          ? rows.filter((r) => r.headTestRunsCount > 0).length
          : null,
        totalTurns,
        meanTurns,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        meanElapsedMs,
      };
    }

    const controlMap = new Map(
      observations.outcomes
        .filter((r) => r.model === model && r.arm === controlArm)
        .map((r) => [`${r.repeat}:${r.task}`, r]),
    );

    const contrasts = {};
    for (const arm of armNames.filter((a) => a !== controlArm)) {
      const treatRows = observations.outcomes.filter((r) => r.model === model && r.arm === arm);
      let gains = 0;
      let losses = 0;
      let f0ClauseDelta = 0;
      let clauseDelta = 0;
      let turnDelta = 0;
      for (const tr of treatRows) {
        const cr = controlMap.get(`${tr.repeat}:${tr.task}`);
        if (cr.mark !== 'P' && tr.mark === 'P') gains += 1;
        if (cr.mark === 'P' && tr.mark !== 'P') losses += 1;
        f0ClauseDelta += (tr.f0ClausesPassed ?? 0) - (cr.f0ClausesPassed ?? 0);
        clauseDelta += (tr.finalClausesPassed ?? 0) - (cr.finalClausesPassed ?? 0);
        turnDelta += (tr.turnsUsed ?? 0) - (cr.turnsUsed ?? 0);
      }
      contrasts[arm] = {
        gains,
        losses,
        netGains: gains - losses,
        f0ClauseDelta,
        clauseDelta,
        turnDelta,
        extraUsdPerAttempt: (armStats[arm].usd - armStats[controlArm].usd) / treatRows.length,
        extraMeanMs: armStats[arm].meanElapsedMs - armStats[controlArm].meanElapsedMs,
      };
    }

    const dummyByModel = Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    );
    const tempResult = { ...card, finding: 'pending', next: 'pending', byModel: dummyByModel };
    const [assessment] = assessModels(plan, tempResult, summarize(plan, tempResult)).filter(
      (a) => a.model === model,
    );
    const decision =
      assessment.status === 'promising'
        ? 'advance'
        : assessment.status === 'harmful'
          ? 'retire'
          : 'hold';

    const pc = contrasts[primaryArm];
    const armSummary = armNames
      .map((a) => {
        const st = armStats[a];
        return `${st.passes}/${st.total} [F0 ${st.f0Passes}/${st.total} (${st.f0ClauseScore}), final ${st.finalClauseScore}, cutoffs ${st.cutoffs}, turns ${st.totalTurns}, rescues +${st.reviewRescues}/-${st.reviewSpoils}] (${a})`;
      })
      .join(', ');

    byModel[model] = {
      ...armStats,
      contrasts,
      primaryGains: pc.gains,
      primaryLosses: pc.losses,
      primaryNetGains: pc.netGains,
      f0ClauseDelta: pc.f0ClauseDelta,
      clauseDelta: pc.clauseDelta,
      turnDelta: pc.turnDelta,
      extraUsdPerAttempt: pc.extraUsdPerAttempt,
      extraMeanMs: pc.extraMeanMs,
      decision,
      finding: `Passes: ${armSummary}. Primary (${primaryArm} vs ${controlArm}): +${pc.gains}/-${pc.losses} (net ${pc.netGains >= 0 ? '+' : ''}${pc.netGains}, F0 clauses ${pc.f0ClauseDelta >= 0 ? '+' : ''}${pc.f0ClauseDelta}, final clauses ${pc.clauseDelta >= 0 ? '+' : ''}${pc.clauseDelta}, turns ${pc.turnDelta >= 0 ? '+' : ''}${pc.turnDelta}), ${pc.extraUsdPerAttempt >= 0 ? '+' : ''}$${pc.extraUsdPerAttempt.toFixed(4)}/attempt.`,
      next:
        decision === 'advance'
          ? 'Ship universal subsystem-diverse downstream test selection + 4-way obligation evidence dispatch across all models, and promote certification-retraction-audit + falsification-contract-audit/gate on marathoner profiles (excludeTraits: { buildTempo: ["sprinter"] }).'
          : decision === 'retire'
            ? 'Exclude sprinter profiles (excludeTraits: { buildTempo: ["sprinter"] }) from certification-retraction-audit, falsification-contract-audit, and falsification-contract-gate while retaining zero-noise downstream selector diversity and 4-way obligation dispatch.'
            : 'Retain zero-cost deterministic selector, obligation-dispatch, retraction-audit, and package-root contract improvements and validate across Microbenchmark 003.',
    };
  }

  const anyAdvance = Object.values(byModel).some((m) => m.decision === 'advance');
  return {
    ...card,
    byModel,
    finding: Object.entries(byModel)
      .map(([m, s]) => `${m}: ${s.finding}`)
      .join(' | '),
    next: anyAdvance
      ? 'Ship universal subsystem-diverse downstream test selection + 4-way obligation dispatch across all models, and trait-scope certification-retraction-audit + falsification-contract-audit/gate to non-sprinter profiles (excludeTraits: { buildTempo: ["sprinter"] }).'
      : 'Retain zero-regression deterministic selector and obligation-dispatch upgrades for Microbenchmark 003.',
  };
}

if (import.meta.main) {
  const idx = process.argv.indexOf('--trial');
  const write = process.argv.includes('--write');
  const trialIds =
    idx !== -1
      ? [process.argv[idx + 1]]
      : [
          'ember-f0-selection-retraction-and-falsification',
          'deepseek-f0-selection-retraction-and-falsification',
        ].filter((id) => existsSync(join(HERE, 'trials', id, 'observations.json')));
  for (const id of trialIds) {
    const res = analyze(null, id);
    if (write) {
      writeFileSync(join(HERE, 'trials', id, 'result.json'), `${JSON.stringify(res, null, 2)}\n`);
    }
    console.log(`=== ${id} ===`);
    console.log(JSON.stringify(res.byModel, null, 2));
  }
}
