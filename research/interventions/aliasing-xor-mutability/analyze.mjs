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

export function readTrialJson(name, trialId = 'three-boundary-reference-isolation') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    cleanFunctionalOk: count(rows, (r) => r.cleanFunctionalOk),
    ingressOk: count(rows, (r) => r.ingressOk),
    egressOk: count(rows, (r) => r.egressOk),
    checkpointOk: count(rows, (r) => r.checkpointOk),
    ingressAliasingFails: count(rows, (r) => r.failureKind === 'ingress_aliasing'),
    egressAliasingFails: count(rows, (r) => r.failureKind === 'egress_aliasing'),
    checkpointAliasingFails: count(rows, (r) => r.failureKind === 'checkpoint_aliasing'),
    functionalFails: count(rows, (r) => r.failureKind === 'functional_error'),
    structuredCloneAdoptions: count(rows, (r) => r.usesStructuredClone),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'three-boundary-reference-isolation') {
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
    const adv = summarizeArm(armRows('no-input-mutation-advice'));
    const own = summarizeArm(armRows('rust-three-boundary-ownership'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('no-input-mutation-advice').map((r) => [r.task, r]));
    const ownRows = armRows('rust-three-boundary-ownership');

    armSummaries[model] = {
      direct: dir,
      'no-input-mutation-advice': adv,
      'rust-three-boundary-ownership': {
        ...own,
        gainsVsAdvice: count(ownRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(ownRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(ownRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
        gainsVsDirect: count(ownRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(ownRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(ownRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draft = { ...card, byModel: placeholderByModel, finding: 'pending', next: 'pending' };
  const comparisons = summarize(plan, draft);
  const assessments = assessModels(plan, draft, comparisons);

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['no-input-mutation-advice'];
    const own = sums['rust-three-boundary-ownership'];

    // Pre-registered decision rule in plan.json:
    // Advance iff m.status === 'promising' against no-input-mutation-advice AND own.passes >= dir.passes;
    // retire if m.losses > m.validGains || own.passes < Math.min(dir.passes, adv.passes);
    // otherwise hold.
    let decision = 'hold';
    if (m.status === 'promising' && own.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || own.passes < Math.min(dir.passes, adv.passes)) {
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
        costPerPassRatioVsAdvice:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: benign ${dir.cleanFunctionalOk}, ingress ${dir.ingressOk}, egress ${dir.egressOk}, checkpoint ${dir.checkpointOk}), ${adv.passes} (no-input-mutation-advice: benign ${adv.cleanFunctionalOk}, ingress ${adv.ingressOk}, egress ${adv.egressOk}, checkpoint ${adv.checkpointOk}), and ${own.passes} (rust-three-boundary-ownership: benign ${own.cleanFunctionalOk}, ingress ${own.ingressOk}, egress ${own.egressOk}, checkpoint ${own.checkpointOk}; +${m.validGains} valid / -${m.losses} vs advice, +${own.gainsVsDirect}/-${own.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote Rust three-boundary Aliasing-XOR-Mutability prompting over generic input-immutability advice for stateful JS/TS cache, store, and sandbox synthesis.'
          : decision === 'retire'
            ? 'Retire three-boundary ownership prompting on this route due to regressions below control.'
            : 'Hold three-boundary ownership prompting on this route; evaluate multi-file repository builds with shared DTO caches.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Across 90 prospective builds ($0.0241, 0 cutoffs), 100% (30/30) of unguided direct builds passed benign functional tests yet 53.3% (16/30) leaked mutable internal/cache references on egress (14/30 passes). Rust three-boundary Aliasing-XOR-Mutability detachment lifted pooled passes to 27/30 (90.0%) with 30/30 ingress and 30/30 egress/cache isolation—advancing on DeepSeek V4.1 Flash (5/10 advice and 5/10 direct -> 9/10 ownership, 0.53x cost/pass), sweeping 10/10 on Mistral 5 Nano (hold vs 9/10 advice, +7/0 vs 3/10 direct, 0.85x cost/pass), and retiring on HY4.1 Flash where lightweight input-hygiene advice already reached 10/10 vs 8/10 ownership.',
    next: 'Prescribe Rust three-boundary Aliasing-XOR-Mutability prompting on DeepSeek V4.1 Flash (where literal input-hygiene advice leaves egress/cache aliasing untouched at 5/10) and keep lightweight input-immutability advice on HY4.1 Flash; replicate on Mistral 5 Nano across multi-file repository DTO caches.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'three-boundary-reference-isolation';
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
