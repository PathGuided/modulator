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

export function analyze(observationsOverride = null, trialId = 'deepseek-independent-followup-review') {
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
      const usd = sumUsd(rows);
      const meanElapsedMs = rows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0) / rows.length;
      const hasF0 = rows.some((r) => typeof r.f0Pass === 'boolean');
      armStats[arm] = {
        passes,
        total: rows.length,
        ...(hasF0
          ? {
              f0Passes: rows.filter((r) => r.f0Pass === true).length,
              reviewRescues: rows.filter((r) => r.f0Pass === false && r.mark === 'P').length,
              reviewSpoils: rows.filter((r) => r.f0Pass === true && r.mark !== 'P').length,
              lateSpecRereadEpisodes: rows.filter((r) => (r.lateSpecRereads ?? 0) > 0).length,
              totalLateSpecRereads: rows.reduce((s, r) => s + (r.lateSpecRereads ?? 0), 0),
              postGreenRecallNotes: rows.reduce((s, r) => s + (r.lateSpecPostGreenNotes ?? 0), 0),
              finishRecallHolds: rows.reduce((s, r) => s + (r.lateSpecFinishHolds ?? 0), 0),
            }
          : {
              review2FlaggedNeedsFix: rows.filter((r) => r.review2Verdict === 'needs-fix').length,
            }),
        contradictionFixedCount: rows.filter((r) => r.contradictionFixed === true).length,
        breadthFixedCount: rows.filter((r) => r.breadthFixed === true).length,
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

    const has2x2 =
      armStats['control-modulator-loop'] &&
      armStats['late-spec-recall'] &&
      armStats['independent-followup-review'] &&
      armStats['recall-plus-independent-review'];
    const factorialInteraction = has2x2
      ? (armStats['recall-plus-independent-review'].passes -
          armStats['late-spec-recall'].passes -
          armStats['independent-followup-review'].passes +
          armStats['control-modulator-loop'].passes) /
        armStats['control-modulator-loop'].total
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
    const armSummary = armNames
      .map((a) => {
        const st = armStats[a];
        return st.f0Passes !== undefined
          ? `${st.passes}/${st.total} [F0 ${st.f0Passes}/${st.total}, rereads ${st.lateSpecRereadEpisodes}/${st.total}] (${a})`
          : `${st.passes}/${st.total} [contra ${st.contradictionFixedCount}/${st.total}, breadth ${st.breadthFixedCount}/${st.total}] (${a})`;
      })
      .join(', ');
    const interStr =
      factorialInteraction !== null
        ? `, 2x2 interaction ${factorialInteraction >= 0 ? '+' : ''}${(factorialInteraction * 100).toFixed(1)} pp`
        : '';

    byModel[model] = {
      ...armStats,
      contrasts,
      ...(factorialInteraction !== null ? { factorialInteraction } : {}),
      primaryGains: pc.gains,
      primaryLosses: pc.losses,
      primaryNetGains: pc.netGains,
      extraUsdPerAttempt: pc.extraUsdPerAttempt,
      extraMeanMs: pc.extraMeanMs,
      decision,
      finding: `Passes: ${armSummary}. Primary (${primaryArm} vs ${controlArm}): +${pc.gains}/-${pc.losses} (net ${pc.netGains >= 0 ? '+' : ''}${pc.netGains}${interStr}), ${pc.extraUsdPerAttempt >= 0 ? '+' : ''}$${pc.extraUsdPerAttempt.toFixed(4)}/attempt, ${pc.extraMeanMs >= 0 ? '+' : ''}${(pc.extraMeanMs / 1000).toFixed(1)}s/attempt.`,
      next:
        decision === 'advance'
          ? 'Promote `late-spec-recall` (trait-gated to marathoner decaying-context models), `independent-followup-review` (`priorFindings` withheld in fresh follow-up audit), `certification-semantic-audit` (on-disk test excerpts in review), and `review-correction-counter-derivation` in `src/`.'
          : decision === 'retire'
            ? 'Retire or narrow trigger thresholds where regressions exceeded pre-registered limits.'
            : 'Hold or inspect factor-level complementarity across `late-spec-recall`, `independent-followup-review`, and `certification-semantic-audit`.',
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
      ? 'Keep `late-spec-recall` and `independent-followup-review` active in runtime `src/` and monitor next holdout benchmark.'
      : 'Inspect individual factor effects and refine thresholds if needed.',
  };
}

if (import.meta.main) {
  const idx = process.argv.indexOf('--trial');
  const write = process.argv.includes('--write');
  const trialIds =
    idx !== -1
      ? [process.argv[idx + 1]]
      : [
          'deepseek-independent-followup-review',
          'deepseek-spec-recall-and-independent-review',
          'deepseek-brownfield-independent-followup',
          'deepseek-true-compaction-spec-recall',
          'ember-fresh-blind-audit-vs-followup',
          'ember-scale22-final-audit-and-cert',
          'deepseek-scale22-final-audit-and-cert',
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
