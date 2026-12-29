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

export function analyze(observationsOverride = null, trialId = 'ember-blind-workbench-synergy') {
  const trialDir = join(HERE, 'trials', trialId);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const observations =
    observationsOverride ?? JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
  const card = score(plan, observations);

  for (const row of observations.outcomes) {
    const exp = EXPECTED_PINS[row.model];
    assert.ok(exp, `Unexpected model ${row.model}`);
    for (const c of row.calls ?? [row.call]) {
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
      const usd = sumUsd(rows);
      const meanElapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0) / rows.length;
      armStats[arm] = {
        passes,
        total: rows.length,
        usd,
        perPass: passes > 0 ? usd / passes : null,
        meanTurns: rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length,
        meanElapsedMs,
        happySmokeOkCount: rows.filter((r) => r.happySmokeOk).length,
        adversarialOracleOkCount: rows.filter((r) => r.adversarialOracleOk).length,
        escapedBlindSpotCount: rows.filter((r) => r.failureKind === 'adversarial_blind_spot_escaped').length,
        unfinishedCount: rows.filter((r) => !r.finished).length,
        builderOutputTokens: rows.reduce((s, r) => s + (r.builderOutputTokens ?? r.call?.output ?? 0), 0),
        verifierOutputTokens: rows.reduce((s, r) => s + (r.verifierOutputTokens ?? 0), 0),
        outputTokens: rows.reduce((s, r) => s + (r.call?.output ?? 0), 0),
        workbenchUsedEpisodes: rows.filter((r) => (r.workbenchProbeRuns ?? 0) > 0).length,
        workbenchProbeRuns: rows.reduce((s, r) => s + (r.workbenchProbeRuns ?? 0), 0),
        blindProbesRegistered: rows.reduce((s, r) => s + (r.blindProbesRegistered ?? 0), 0),
        blindAdmissibleHolds: rows.reduce((s, r) => s + (r.blindAdmissibleHolds ?? 0), 0),
        blindRescuedAfterHold: rows.filter((r) => (r.blindAdmissibleHolds ?? 0) > 0 && r.mark === 'P').length,
        blindFilterBreakdown: rows.reduce(
          (acc, r) => {
            for (const d of r.blindDiagnostics ?? []) {
              acc[d.status] = (acc[d.status] ?? 0) + 1;
            }
            return acc;
          },
          {},
        ),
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
      for (const tr of treatRows) {
        const cr = controlMap.get(`${tr.repeat}:${tr.task}`);
        if (cr.mark === 'F' && tr.mark === 'P') gains += 1;
        if (cr.mark === 'P' && tr.mark !== 'P') losses += 1;
      }
      contrasts[arm] = {
        gains,
        losses,
        netGains: gains - losses,
        extraUsdPerAttempt: (armStats[arm].usd - armStats[controlArm].usd) / treatRows.length,
        extraMeanMs: armStats[arm].meanElapsedMs - armStats[controlArm].meanElapsedMs,
      };
    }

    // 2x2 Difference-of-Differences Factorial Synergy Interaction:
    // ((P_both - P_blind) - (P_workbench - P_stock)) / N
    const has2x2 =
      armStats['stock-build-loop'] &&
      armStats['workbench-self-falsifier'] &&
      armStats['blind-intake-spec-verifier'] &&
      armStats['workbench-plus-blind-verifier'];
    const factorialInteraction = has2x2
      ? (armStats['workbench-plus-blind-verifier'].passes -
          armStats['workbench-self-falsifier'].passes -
          armStats['blind-intake-spec-verifier'].passes +
          armStats['stock-build-loop'].passes) /
        armStats['stock-build-loop'].total
      : null;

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
    const armSummary = armNames.map((a) => `${armStats[a].passes}/${armStats[a].total} (${a})`).join(', ');
    const interStr =
      factorialInteraction !== null
        ? `, 2x2 interaction ${factorialInteraction >= 0 ? '+' : ''}${(factorialInteraction * 100).toFixed(1)} pp`
        : '';

    byModel[model] = {
      ...armStats,
      contrasts,
      factorialInteraction,
      primaryGains: pc.gains,
      primaryLosses: pc.losses,
      primaryNetGains: pc.netGains,
      extraUsdPerAttempt: pc.extraUsdPerAttempt,
      extraMeanMs: pc.extraMeanMs,
      decision,
      finding: `2x2 synergy passes: ${armSummary}. Primary (${primaryArm} vs ${controlArm}): +${pc.gains}/-${pc.losses} (net ${pc.netGains >= 0 ? '+' : ''}${pc.netGains}${interStr}), ${pc.extraUsdPerAttempt >= 0 ? '+' : ''}$${pc.extraUsdPerAttempt.toFixed(4)}/attempt, ${armStats[primaryArm].blindAdmissibleHolds} admissible blind F0 holds (${armStats[primaryArm].blindRescuedAfterHold} rescued to pass).`,
      next:
        decision === 'advance'
          ? 'Advance the blind-intake spec-verifier -> $WORKBENCH reproducer bridge into runtime src/adapters/pi/ and verify cross-model behavior.'
          : decision === 'retire'
            ? 'Retire or narrow blind-probe triggers where regressions exceeded threshold.'
            : 'Hold and inspect per-archetype blind-verifier vs $WORKBENCH complementarity.',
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
      ? 'Wire admissible F0 spec-verifier reproducer scripts into PR #905 $WORKBENCH and verify across workhorse families.'
      : 'Inspect blind probe admissibility and per-archetype complementarity before runtime wiring.',
  };
}

if (import.meta.main) {
  const idx = process.argv.indexOf('--trial');
  const write = process.argv.includes('--write');
  const trialIds =
    idx !== -1
      ? [process.argv[idx + 1]]
      : [
          'ember-blind-workbench-synergy',
          'ember-dehinted-synergy',
          'deepseek-dehinted-synergy',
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
