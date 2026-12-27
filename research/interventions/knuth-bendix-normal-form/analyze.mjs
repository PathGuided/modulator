import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID, TASK_IDS } from './tasks.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name, trialId = 'confluent-term-rewriting-equivalence') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    completenessOk: count(rows, (r) => r.completenessOk),
    soundnessOk: count(rows, (r) => r.soundnessOk),
    underNormFails: count(rows, (r) => r.failureKind === 'incomplete_under_normalization'),
    overCoarseFails: count(rows, (r) => r.failureKind === 'unsound_over_coarsening_or_dedup'),
    bothOrThrowFails: count(rows, (r) => r.failureKind === 'both_failed_or_runtime_throw'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'confluent-term-rewriting-equivalence') {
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
      assert.ok(r.call && typeof r.call === 'object');
      assert.equal(r.call.model, model);
      assert.equal(r.call.pin, pin);
      assert.equal(r.call.provider, provider);
      assert.ok(r.call.usd > 0);
      assert.ok(Number.isInteger(r.call.input) && r.call.input > 0);
      assert.ok(Number.isInteger(r.call.output) && r.call.output >= 0);
      assert.ok(Math.abs(r.usd - r.call.usd) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const dir = summarizeArm(armRows('direct'));
    const adv = summarizeArm(armRows('equivalence-edge-case-advice'));
    const kb = summarizeArm(armRows('knuth-bendix-bottom-up-nf'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('equivalence-edge-case-advice').map((r) => [r.task, r]));
    const advRows = armRows('equivalence-edge-case-advice');
    const kbRows = armRows('knuth-bendix-bottom-up-nf');

    armSummaries[model] = {
      direct: dir,
      'equivalence-edge-case-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'knuth-bendix-bottom-up-nf': {
        ...kb,
        gainsVsDirect: count(kbRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(kbRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(kbRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(kbRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(kbRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(kbRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  let pooledDir = 0;
  let pooledAdv = 0;
  let pooledKb = 0;
  let pooledDirComp = 0;
  let pooledAdvComp = 0;
  let pooledKbComp = 0;
  let pooledDirSound = 0;
  let pooledAdvSound = 0;
  let pooledKbSound = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['equivalence-edge-case-advice'];
    const kb = sums['knuth-bendix-bottom-up-nf'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledKb += kb.passes;
    pooledDirComp += dir.completenessOk;
    pooledAdvComp += adv.completenessOk;
    pooledKbComp += kb.completenessOk;
    pooledDirSound += dir.soundnessOk;
    pooledAdvSound += adv.soundnessOk;
    pooledKbSound += kb.soundnessOk;

    let decision = 'hold';
    if (m.status === 'promising' && kb.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || kb.passes < Math.min(dir.passes, adv.passes)) {
      decision = 'retire';
    }

    const ratioStr =
      m.costPerPass !== null && m.controlCost !== null
        ? `${(m.costPerPass / m.controlCost).toFixed(2)}x`
        : 'n/a';

    byModel[m.model] = {
      ...sums,
      assessment: {
        status: m.status,
        validGains: m.validGains,
        losses: m.losses,
        improvedTasks: m.improvedTasks,
        costPerPassRatioVsDirect:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: completeness ${dir.completenessOk}/10, soundness ${dir.soundnessOk}/10), ${adv.passes} (equivalence-edge-case-advice: completeness ${adv.completenessOk}/10, soundness ${adv.soundnessOk}/10), and ${kb.passes} (knuth-bendix-bottom-up-nf: completeness ${kb.completenessOk}/10, soundness ${kb.soundnessOk}/10; +${m.validGains} valid / -${m.losses} vs direct, +${kb.gainsVsAdvice}/-${kb.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Knuth-Bendix bottom-up normal-form prompting to multi-file query optimizer and cache-key synthesis on this route.'
          : decision === 'retire'
            ? 'Retire Knuth-Bendix bottom-up normal-form prompting on this route due to regressions below control.'
            : 'Hold Knuth-Bendix bottom-up normal-form prompting on this route; evaluate combination with metamorphic roundtrip witnesses.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled two-sided equivalence & soundness passes across 30 cells/arm: ${pooledDir}/30 direct (completeness ${pooledDirComp}/30, soundness ${pooledDirSound}/30), ${pooledAdv}/30 equivalence-edge-case-advice (completeness ${pooledAdvComp}/30, soundness ${pooledAdvSound}/30), and ${pooledKb}/30 knuth-bendix-bottom-up-nf (completeness ${pooledKbComp}/30, soundness ${pooledKbSound}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Restrict normal-form rewriting prompts to confluent polynomial-size equational theories (excluding exponential DNF distributive expansion) and evaluate pairing with random equivalence property witnesses.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'confluent-term-rewriting-equivalence';
  const result = analyze(readTrialJson('observations', trialId), trialId);
  if (process.argv.includes('--write')) {
    const outPath = new URL(`./trials/${trialId}/result.json`, import.meta.url);
    writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${outPath.pathname}`);
  } else {
    assert.deepEqual(result, readTrialJson('result', trialId));
  }
  for (const [model, row] of Object.entries(result.byModel)) {
    console.log(model, row.decision, row.finding);
  }
}
