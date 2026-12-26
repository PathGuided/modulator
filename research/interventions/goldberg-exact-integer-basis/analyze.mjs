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

export function readTrialJson(name, trialId = 'exact-rational-hamilton-basis') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalVectorsPassed = rows.reduce((s, r) => s + (r.vectorsPassed ?? 0), 0);
  return {
    passes,
    totalVectorsPassed,
    numericalDriftFails: count(rows, (r) => r.failureKind === 'numerical_drift'),
    bigintTypeMixFails: count(rows, (r) => r.failureKind === 'bigint_type_mix_or_serialize'),
    runtimeThrows: count(rows, (r) => r.failureKind === 'runtime_throw'),
    bigIntAdoptions: count(rows, (r) => r.usesBigInt),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'exact-rational-hamilton-basis') {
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
    const cau = summarizeArm(armRows('floating-point-caution'));
    const gol = summarizeArm(armRows('goldberg-bigint-hamilton-basis'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const cauByTask = new Map(armRows('floating-point-caution').map((r) => [r.task, r]));
    const golRows = armRows('goldberg-bigint-hamilton-basis');

    armSummaries[model] = {
      direct: dir,
      'floating-point-caution': cau,
      'goldberg-bigint-hamilton-basis': {
        ...gol,
        gainsVsCaution: count(golRows, (r) => pass(r) && !pass(cauByTask.get(r.task))),
        validGainsVsCaution: count(golRows, (r) => pass(r) && cauByTask.get(r.task).mark === 'F'),
        lossesVsCaution: count(golRows, (r) => !pass(r) && pass(cauByTask.get(r.task))),
        gainsVsDirect: count(golRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(golRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(golRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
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
    const cau = sums['floating-point-caution'];
    const gol = sums['goldberg-bigint-hamilton-basis'];

    let decision = 'hold';
    if (m.status === 'promising' && gol.passes >= dir.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || gol.passes < Math.min(dir.passes, cau.passes)) {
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
        costPerPassRatioVsCaution:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 10: ${dir.passes} (direct: ${dir.totalVectorsPassed}/1200 vectors, ${dir.numericalDriftFails} drift fails, ${dir.bigIntAdoptions}/10 BigInt), ${cau.passes} (floating-point-caution: ${cau.totalVectorsPassed}/1200 vectors, ${cau.numericalDriftFails} drift fails, ${cau.bigIntAdoptions}/10 BigInt), and ${gol.passes} (goldberg-bigint-hamilton-basis: ${gol.totalVectorsPassed}/1200 vectors, ${gol.numericalDriftFails} drift fails, ${gol.bigIntAdoptions}/10 BigInt; +${m.validGains} valid / -${m.losses} vs caution, +${gol.gainsVsDirect}/-${gol.lossesVsDirect} vs direct, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote Goldberg-Fourier-Hamilton exact BigInt rational basis prompting over generic floating-point caution for financial settlement, metering, and apportionment synthesis.'
          : decision === 'retire'
            ? 'Retire exact BigInt rational basis prompting on this route due to regressions below control.'
            : 'Hold exact BigInt rational basis prompting on this route; evaluate multi-file TypeScript ledger modules.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Across 90 prospective builds ($0.0497, 0 cutoffs, 3,600 vector checks/arm), generic floating-point-caution backfired (17/30 direct -> 13/30 caution) by triggering improvised BigInt/Number type-mixing throws on HY4.1 Flash (4/10 -> 0/10) and Mistral 5 Nano (8/10 -> 5/10), while lifting DeepSeek V4.1 (5/10 -> 8/10). Explicit Goldberg-Fourier-Hamilton BigInt rational basis eliminated 100% of BigInt type-mix crashes (0/30) and lifted pooled passes to 22/30 (73.3%, 2,651/3,600 vectors): jumping HY4.1 Flash to 7/10 (+7/0 vs caution, +5/-2 vs direct at 0.57x direct cost/pass; held mechanically because 0/10 control has undefined cost/pass), tying 8/10 on DeepSeek V4.1 (+4/-1 vs 5/10 direct at 0.73x direct and 0.88x caution cost/pass; retired vs caution), and recovering Mistral 5 Nano to 7/10 (+3/-1 vs caution at 0.71x cost/pass; held below 8/10 direct).',
    next: 'Retain domain-gated Goldberg-Fourier-Hamilton BigInt rational basis specifically for HY4.1 Flash (where generic floating-point caution collapses 4/10 -> 0/10 via BigInt/Number type-mix crashes, and replicate against direct as primary[0] so cost/pass ratio is finite), use lightweight floating-point caution on DeepSeek V4.1 Flash (5/10 -> 8/10), and leave Mistral 5 Nano unguided (8/10 direct) on exact decimal settlement tasks.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'exact-rational-hamilton-basis';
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
