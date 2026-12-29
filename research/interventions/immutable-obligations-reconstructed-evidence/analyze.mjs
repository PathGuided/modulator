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

export function analyze(observationsOverride = null, trialId = 'ember-immutable-obligations-vs-reconstructed') {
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
      const f0Passes = rows.filter((r) => r.f0Pass === true).length;
      const usd = sumUsd(rows);
      const meanElapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0) / rows.length;
      const meanTurns = rows.reduce((s, r) => s + (r.turnsUsed ?? 0), 0) / rows.length;
      const totalClausesPassed = rows.reduce((s, r) => s + (r.finalClausesPassed ?? 0), 0);
      const totalClausesPossible = rows.reduce((s, r) => s + (r.clausesTotal ?? 5), 0);
      const f0ClausesPassed = rows.reduce((s, r) => s + (r.f0ClausesPassed ?? 0), 0);

      armStats[arm] = {
        passes,
        total: rows.length,
        f0Passes,
        reviewRescues: rows.filter((r) => r.f0Pass === false && r.mark === 'P').length,
        reviewSpoils: rows.filter((r) => r.f0Pass === true && r.mark !== 'P').length,
        f0ClauseScore: `${f0ClausesPassed}/${totalClausesPossible}`,
        finalClauseScore: `${totalClausesPassed}/${totalClausesPossible}`,
        totalCertAttempts: rows.reduce((s, r) => s + (r.certAttempts ?? 0), 0),
        totalCertRejections: rows.reduce((s, r) => s + (r.certRejections ?? 0), 0),
        episodesWithCertRejection: rows.filter((r) => (r.certRejections ?? 0) > 0).length,
        totalMatrixRewrites: rows.reduce((s, r) => s + (r.matrixRewrites ?? 0), 0),
        totalDroppedInitialObligations: rows.reduce((s, r) => s + (r.droppedInitialObligations ?? 0), 0),
        totalWorkbenchRuns: rows.reduce((s, r) => s + (r.workbenchRuns ?? 0), 0),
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
      for (const tr of treatRows) {
        const cr = controlMap.get(`${tr.repeat}:${tr.task}`);
        if (cr.mark !== 'P' && tr.mark === 'P') gains += 1;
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
        return `${st.passes}/${st.total} [F0 ${st.f0Passes}/${st.total}, clauses ${st.finalClauseScore}, certRej ${st.totalCertRejections}, droppedOb ${st.totalDroppedInitialObligations}] (${a})`;
      })
      .join(', ');

    byModel[model] = {
      ...armStats,
      contrasts,
      primaryGains: pc.gains,
      primaryLosses: pc.losses,
      primaryNetGains: pc.netGains,
      extraUsdPerAttempt: pc.extraUsdPerAttempt,
      extraMeanMs: pc.extraMeanMs,
      decision,
      finding: `Passes: ${armSummary}. Primary (${primaryArm} vs ${controlArm}): +${pc.gains}/-${pc.losses} (net ${pc.netGains >= 0 ? '+' : ''}${pc.netGains}), ${pc.extraUsdPerAttempt >= 0 ? '+' : ''}$${pc.extraUsdPerAttempt.toFixed(4)}/attempt, ${pc.extraMeanMs >= 0 ? '+' : ''}${(pc.extraMeanMs / 1000).toFixed(1)}s/attempt.`,
      next:
        decision === 'advance'
          ? 'Promote `immutable-obligation-ledger` and `reconstructed-verification-evidence` in runtime `src/` and `extensions/modulator.ts`, removing manual certification ceremony where reconstructed evidence advances.'
          : decision === 'retire'
            ? 'Retire or narrow reconstructed-evidence gating where regressions exceeded limits.'
            : 'Keep `immutable-obligation-ledger` active to prevent silent obligation erosion and monitor reconstructed-evidence trade-offs across larger task samples.',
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
      ? 'Ship `immutable-obligation-ledger` + `reconstructed-verification-evidence` in Modulator v2.'
      : 'Keep `immutable-obligation-ledger` active and inspect arm-level differences.',
  };
}

if (import.meta.main) {
  const idx = process.argv.indexOf('--trial');
  const write = process.argv.includes('--write');
  const trialIds =
    idx !== -1
      ? [process.argv[idx + 1]]
      : [
          'ember-immutable-obligations-vs-reconstructed',
          'deepseek-immutable-obligations-vs-reconstructed',
          'ember-reconstructed-obligation-coverage',
          'deepseek-reconstructed-obligation-coverage',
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
