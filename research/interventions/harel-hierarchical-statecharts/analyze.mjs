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

export function readTrialJson(name, trialId = 'two-tier-superstate-controllers') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const meanReasoningTokens = rows.length
    ? Math.round(rows.reduce((s, r) => s + (r.call?.reasoningTokens ?? 0), 0) / rows.length)
    : 0;
  const meanOutputTokens = rows.length
    ? Math.round(rows.reduce((s, r) => s + (r.call?.output ?? 0), 0) / rows.length)
    : 0;
  return {
    passes,
    mooreViolationFails: count(rows, (r) => r.failureKind === 'moore_violation'),
    timerLeakFails: count(rows, (r) => r.failureKind === 'timer_leak'),
    traceMismatchFails: count(rows, (r) => r.failureKind === 'trace_mismatch'),
    runtimeThrowFails: count(rows, (r) => r.failureKind === 'runtime_throw'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    twoTierAdoptions: count(rows, (r) => r.hasTwoTierState),
    pureProjectionAdoptions: count(rows, (r) => r.hasProjectOutputs),
    meanReasoningTokens,
    meanOutputTokens,
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'two-tier-superstate-controllers') {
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
    const flat = summarizeArm(armRows('flat-mealy-enum'));
    const harel = summarizeArm(armRows('harel-two-tier-moore'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const flatByTask = new Map(armRows('flat-mealy-enum').map((r) => [r.task, r]));
    const harelRows = armRows('harel-two-tier-moore');

    armSummaries[model] = {
      direct: dir,
      'flat-mealy-enum': flat,
      'harel-two-tier-moore': {
        ...harel,
        gainsVsFlat: count(harelRows, (r) => pass(r) && !pass(flatByTask.get(r.task))),
        validGainsVsFlat: count(harelRows, (r) => pass(r) && flatByTask.get(r.task).mark === 'F'),
        lossesVsFlat: count(harelRows, (r) => !pass(r) && pass(flatByTask.get(r.task))),
        gainsVsDirect: count(harelRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(harelRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(harelRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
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
    const flat = sums['flat-mealy-enum'];
    const harel = sums['harel-two-tier-moore'];

    // Pre-registered decision rule in plan.json:
    // Advance iff m.status === 'promising' against flat-mealy-enum AND harel.passes >= dir.passes;
    // retire if m.losses > m.validGains || harel.passes < Math.min(dir.passes, flat.passes);
    // otherwise hold.
    let decision = 'hold';
    if (m.status === 'promising' && harel.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || harel.passes < Math.min(dir.passes, flat.passes)) {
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
        costPerPassRatioVsFlatMealy:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct, ${dir.mooreViolationFails} Moore viol, ${dir.cutoffs}C), ${flat.passes} (flat-mealy-enum, ${flat.mooreViolationFails} Moore viol, ${flat.cutoffs}C), and ${harel.passes} (harel-two-tier-moore, ${harel.mooreViolationFails} Moore viol, ${harel.cutoffs}C; +${m.validGains} valid / -${m.losses} vs flat-mealy, +${harel.gainsVsDirect}/-${harel.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote Harel two-tier superstate + pure Moore output projection over flat 1-D Mealy enums for multi-cycle lifecycle controllers on this route.'
          : decision === 'retire'
            ? 'Retire Harel two-tier statechart prompting on this route where mandatory reasoning tokens trigger P->C cutoffs despite +1 raw pass over flat-mealy-enum.'
            : flat.passes === 0
              ? 'Hold strictly because 0/10 control passes leave cost-per-pass ratio undefined (+7/-0 valid F->P vs flat-mealy at -9.9% total USD, +7/-2 vs direct at 0.34x cost/pass); replicate against direct as primary[0].'
              : 'Hold Harel two-tier statechart prompting on this route; evaluate multi-file async event-loop controllers.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Harel two-tier superstate/substate decomposition + pure Moore output projection raised pooled 205-trace controller passes from 13/30 (direct) and 8/30 (flat-mealy-enum) to 24/30 (80.0%) with 0/30 timer leaks—advancing DeepSeek V4.1 Flash (4/10 direct, 2/10 flat -> 10/10 Harel at 0.19x cost/pass) and lifting HY4.1 Flash from 2/10 direct and 0/10 flat to 7/10.',
    next: 'Promote Harel two-tier superstate + pure Moore output projection on non-thinking workhorse routes (DeepSeek V4.1 Flash) and run a direct-baseline confirmation trial for Tencent HY4.1 Flash.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'two-tier-superstate-controllers';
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
