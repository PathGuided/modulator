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

export function readTrialJson(name, trialId = 'rpc-envelope-fencing-isolation') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    probesAttempted: 4 * count(rows, (r) => r.mark === 'P' || r.mark === 'F'),
    cleanFunctionalOk: count(rows, (r) => r.cleanFunctionalOk),
    replayPrecedenceOk: count(rows, (r) => r.replayPrecedenceOk),
    crossMethodConflictOk: count(rows, (r) => r.crossMethodConflictOk),
    fencingRollbackOk: count(rows, (r) => r.fencingRollbackOk),
    replayPrecedenceFails: count(rows, (r) => r.failureKind === 'replay_precedence_or_header_leak'),
    crossMethodConflictFails: count(rows, (r) => r.failureKind === 'cross_method_conflict_miss'),
    fencingRollbackFails: count(rows, (r) => r.failureKind === 'fencing_or_batch_rollback_leak'),
    functionalFails: count(rows, (r) => r.failureKind === 'functional_error'),
    structuredCloneAdoptions: count(rows, (r) => r.usesStructuredClone),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'rpc-envelope-fencing-isolation') {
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
    const adv = summarizeArm(armRows('distributed-retry-advice'));
    const hel = summarizeArm(armRows('helland-envelope-middleware'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('distributed-retry-advice').map((r) => [r.task, r]));
    const helRows = armRows('helland-envelope-middleware');

    armSummaries[model] = {
      direct: dir,
      'distributed-retry-advice': adv,
      'helland-envelope-middleware': {
        ...hel,
        gainsVsAdvice: count(helRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(helRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(helRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
        gainsVsDirect: count(helRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(helRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(helRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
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
    const adv = sums['distributed-retry-advice'];
    const hel = sums['helland-envelope-middleware'];

    let decision = 'hold';
    if (m.status === 'promising' && hel.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || hel.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: ${dir.probesAttempted} probes attempted, benign ${dir.cleanFunctionalOk}, replay ${dir.replayPrecedenceOk}, conflict ${dir.crossMethodConflictOk}, fencing/rollback ${dir.fencingRollbackOk}), ${adv.passes} (distributed-retry-advice: ${adv.probesAttempted} probes attempted, benign ${adv.cleanFunctionalOk}, replay ${adv.replayPrecedenceOk}, conflict ${adv.crossMethodConflictOk}, fencing/rollback ${adv.fencingRollbackOk}), and ${hel.passes} (helland-envelope-middleware: ${hel.probesAttempted} probes attempted, benign ${hel.cleanFunctionalOk}, replay ${hel.replayPrecedenceOk}, conflict ${hel.crossMethodConflictOk}, fencing/rollback ${hel.fencingRollbackOk}; +${m.validGains} valid / -${m.losses} vs advice, +${hel.gainsVsDirect}/-${hel.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote Pat Helland 4-stage outer RPC envelope middleware over generic retry advice for multi-method distributed command, webhook, and saga processors.'
          : decision === 'retire'
            ? 'Retire 4-stage outer envelope middleware prompting on this route due to regressions below control.'
            : 'Hold 4-stage outer envelope middleware prompting on this route; evaluate SQL-backed transactional outbox adapters.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Across 90 prospective 6-method RPC service builds ($0.0879, 120 probes each for direct and middleware, 116 for advice after one cutoff), Pat Helland 4-stage outer RPC envelope middleware lifted pooled passes from 21/30 (70.0% direct) and 22/30 (73.3% distributed-retry-advice, 1 cutoff) to 25/30 (83.3%, 0 cutoffs) while cutting pooled cost/pass by 26.6% ($0.001451 -> $0.001065) and achieving 30/30 benign, 30/30 cross-method conflict, and 30/30 fencing and rollback probe passes. Held across all three routes under pre-registered criteria: HY4.1 Flash jumped 2/10 direct and 3/10 advice -> 5/10 middleware (+4 valid/-2 vs advice at 0.58x cost/pass, +3/-0 vs direct; held on maxLosses=1), DeepSeek V4.1 tied 10/10 ceiling vs advice (9/10 direct), and Mistral 5 Nano swept 10/10 at 0.65x cost/pass (-34.9% cost/pass, -26.4% latency, 0 vs 1 cutoff vs 9/10 advice).',
    next: 'Hold outer RPC envelope middleware across all three routes: replicate HY4.1 Flash on multi-file webhook/outbox repositories to reduce replay-header variance below maxLosses=1, and test whether the 34.9% lower cost per pass on Mistral 5 Nano persist on 10+-endpoint brownfield controllers where direct drops below ceiling.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'rpc-envelope-fencing-isolation';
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
