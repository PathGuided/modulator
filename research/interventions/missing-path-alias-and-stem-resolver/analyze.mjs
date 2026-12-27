import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const EXPECTED_PROVIDERS = {
  'deepseek/deepseek-v4.1-flash-1214': 'Pareto Inference',
  'mistralai/mistral-5-nano': 'Mistral',
  'tencent/hy4.1-flash': 'Tencent',
};

const TRIAL_IDS = [
  'multifile-missing-path-alias-stem-resolver',
  'multifile-triggered-enoent-alias-stem-recovery',
];

for (const trialId of TRIAL_IDS) {
  const trialDir = join(HERE, 'trials', trialId);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const planHash = digest(plan);

  const obsPath = join(trialDir, 'observations.json');
  if (!existsSync(obsPath)) {
    console.log(`analyze.mjs [${trialId}]: observations.json not yet generated (planHash=${planHash}).`);
    continue;
  }

  const obsDoc = JSON.parse(readFileSync(obsPath, 'utf8'));
  assert.equal(obsDoc.planHash, planHash, `${trialId} observations.json planHash mismatch`);
  const rows = obsDoc.observations;
  assert.equal(rows.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length);

  for (const r of rows) {
    assert.ok(['P', 'F', 'I', 'C'].includes(r.mark), `Invalid mark ${r.mark}`);
    const expectedProv = EXPECTED_PROVIDERS[r.model];
    assert.ok(expectedProv, `Unexpected model ${r.model}`);
    assert.ok(Array.isArray(r.providers) && r.providers.length >= 1, `Missing provider attribution on ${r.model}`);
    for (const p of r.providers) {
      assert.equal(p, expectedProv, `Provider drift on ${r.model}: expected ${expectedProv}, got ${p}`);
    }
  }

  const armNames = Object.keys(plan.arms);
  const scores = [];
  for (const model of plan.models) {
    for (const arm of armNames) {
      const cellRows = plan.tasks.map((taskId) => {
        const found = rows.find((r) => r.model === model && r.arm === arm && r.task === taskId && r.repeat === 1);
        assert.ok(found, `Missing observation for ${model} / ${arm} / ${taskId}`);
        return found;
      });
      scores.push({
        model,
        arm,
        marks: cellRows.map((r) => r.mark).join(''),
        usd: Number(sumUsd(cellRows).toFixed(6)),
        elapsedMs: Math.round(cellRows.reduce((s, r) => s + (r.elapsedMs ?? 0), 0)),
      });
    }
  }

  const provisionalResult = {
    planHash,
    date: obsDoc.date || new Date().toISOString().slice(0, 10),
    scores,
    finding: 'Provisional summary prior to per-model active-control audit.',
    next: 'Audit per-model criteria and active-control non-dominance.',
    byModel: Object.fromEntries(
      plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
    ),
  };

  const comparisons = summarize(plan, provisionalResult);
  const assessments = assessModels(plan, provisionalResult, comparisons);

  const byModel = {};
  let advances = 0;
  let retires = 0;

  for (const model of plan.models) {
    const assess = assessments.find((a) => a.model === model);
    const stockScore = scores.find((s) => s.model === model && s.arm === 'stock-dirname-missing-path');
    const habitScore = scores.find((s) => s.model === model && s.arm === 'shipped-habit-nearby-inventory');
    const resolverScore = scores.find((s) => s.model === model && s.arm === 'alias-and-decompounded-stem-path-resolver');

    const stockPasses = stockScore.marks.split('P').length - 1;
    const habitPasses = habitScore.marks.split('P').length - 1;
    const resolverPasses = resolverScore.marks.split('P').length - 1;

    const habitCpp = habitPasses > 0 ? habitScore.usd / habitPasses : Infinity;
    const resolverCpp = resolverPasses > 0 ? resolverScore.usd / resolverPasses : Infinity;
    const beatsOrCheaperThanActiveControl =
      resolverPasses > habitPasses || (resolverPasses === habitPasses && resolverCpp <= habitCpp * 0.95);

    // Mechanistic trigger audit: count triggered gains/losses where ENOENT actually fired (`enoentCount > 0`)
    let triggeredGains = 0;
    let triggeredLosses = 0;
    for (const taskId of plan.tasks) {
      const sRow = rows.find((r) => r.model === model && r.arm === 'stock-dirname-missing-path' && r.task === taskId);
      const rRow = rows.find((r) => r.model === model && r.arm === 'alias-and-decompounded-stem-path-resolver' && r.task === taskId);
      const didTrigger = (sRow.enoentCount ?? 0) > 0 || (rRow.enoentCount ?? 0) > 0;
      if (didTrigger && sRow.mark === 'F' && rRow.mark === 'P') triggeredGains++;
      if (didTrigger && sRow.mark === 'P' && rRow.mark !== 'P') triggeredLosses++;
    }

    let decision = 'hold';
    if (assess.status === 'promising' && beatsOrCheaperThanActiveControl && triggeredGains >= 2) {
      decision = 'advance';
      advances++;
    } else if (resolverPasses < stockPasses && triggeredLosses >= 2) {
      decision = 'retire';
      retires++;
    }

    const mRows = (arm) => rows.filter((r) => r.model === model && r.arm === arm);
    const recRate = (arm) => {
      const rs = mRows(arm);
      const eno = rs.reduce((s, r) => s + (r.enoentCount ?? 0), 0);
      const rec = rs.reduce((s, r) => s + (r.enoentNextTurnRecovered ?? 0), 0);
      return `${rec}/${eno}`;
    };

    byModel[model] = {
      decision,
      finding: `Stock dirname passed ${stockPasses}/10 ($${stockScore.usd.toFixed(4)}, Turn+1 ENOENT recovery ${recRate('stock-dirname-missing-path')}), shipped habit nearby inventory passed ${habitPasses}/10 ($${habitScore.usd.toFixed(4)}, recovery ${recRate('shipped-habit-nearby-inventory')}), and alias+decompounded-stem resolver passed ${resolverPasses}/10 ($${resolverScore.usd.toFixed(4)}, recovery ${recRate('alias-and-decompounded-stem-path-resolver')}; gains=${assess.validGains}, losses=${assess.losses}, triggeredGains=${triggeredGains}, triggeredLosses=${triggeredLosses}).`,
      next:
        decision === 'advance'
          ? 'Graduate alias + morphologically-decompounded stem resolution and nearest-ancestor fallback into src/adapters/pi/observations.mjs and src/habit-guards.mjs for this endpoint.'
          : decision === 'retire'
            ? 'Do not enable alias/stem missing-path candidates on this endpoint.'
            : trialId === 'multifile-missing-path-alias-stem-resolver'
              ? 'Hold on open-grep trial due to 95% dormant ENOENT trigger rate (and pre-DSML parser failure on DeepSeek); evaluate conditional post-ENOENT recovery in multifile-triggered-enoent-alias-stem-recovery.'
              : 'Keep under observation; positive/neutral navigation efficiency or ceiling baseline did not clear the >=2 net-gain advancement gate over active control.',
    };
  }

  const totalStock = scores
    .filter((s) => s.arm === 'stock-dirname-missing-path')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalHabit = scores
    .filter((s) => s.arm === 'shipped-habit-nearby-inventory')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalResolver = scores
    .filter((s) => s.arm === 'alias-and-decompounded-stem-path-resolver')
    .reduce((acc, s) => acc + (s.marks.split('P').length - 1), 0);
  const totalUsd = sumUsd(rows);

  const finalResult = {
    planHash,
    date: obsDoc.date || new Date().toISOString().slice(0, 10),
    scores,
    finding: `In ${trialId} across 30 paired 18-file monorepo repairs per arm (90 episodes, $${totalUsd.toFixed(4)} total), stock observations.mjs dirname missing-path passed ${totalStock}/30, shipped habit-guards nearby inventory passed ${totalHabit}/30, and alias-and-decompounded-stem-path-resolver passed ${totalResolver}/30 (${advances} advance, ${3 - advances - retires} hold, ${retires} retire).`,
    next:
      advances > 0
        ? 'Replace single-level dirname(path) blank-outs in src/adapters/pi/observations.mjs:3195-3204 and contiguous-stem/topSeg bias in src/habit-guards.mjs:524-546 with $0-LLM package.json#imports, tsconfig#paths, workspace package, dist->src, and decompounded sub-token IDF resolution.'
        : trialId === 'multifile-missing-path-alias-stem-resolver'
          ? 'Isolate conditional post-ENOENT recovery in multifile-triggered-enoent-alias-stem-recovery without leaked manifest hints or DSML parser misses.'
          : 'Hold production graduation pending broader monorepo horizon validation.',
    byModel,
  };

  summarize(plan, finalResult);
  const resultPath = join(trialDir, 'result.json');
  if (!existsSync(resultPath) || process.argv.includes('--write')) {
    writeFileSync(resultPath, JSON.stringify(finalResult, null, 2) + '\n');
  }

  console.log(
    `analyze.mjs [${trialId}] OK: stock=${totalStock}/30 | habit=${totalHabit}/30 | resolver=${totalResolver}/30 | spend=$${totalUsd.toFixed(4)} | decisions=${JSON.stringify(Object.fromEntries(Object.entries(byModel).map(([k, v]) => [k, v.decision])))}`,
  );
}
