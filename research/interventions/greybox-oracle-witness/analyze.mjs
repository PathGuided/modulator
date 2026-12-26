import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASKS, TASK_BY_ID } from './tasks.mjs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name, trialId = 'greybox-post-build-witness') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const bugRows = rows.filter((r) => r.isBuggyCandidate);
  const okRows = rows.filter((r) => !r.isBuggyCandidate);
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  const totalCalls = rows.reduce((s, r) => s + r.calls, 0);
  return {
    passes,
    bugRescues: count(bugRows, pass),
    okPreserved: count(okRows, pass),
    callableWitnesses: count(rows, (r) => r.validWitness),
    bugTriggers: count(bugRows, (r) => r.witnessTriggered),
    falseAlarmsOnOk: count(okRows, (r) => r.witnessTriggered),
    okSpoils: count(okRows, (r) => !pass(r)),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    totalCalls,
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'greybox-post-build-witness') {
  const plan = readTrialJson('plan', trialId);
  assert.equal(log.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

  const card = score(plan, log);

  const armSummaries = {};
  for (const [model, pin, provider] of Object.values(ROUTES)) {
    const rows = log.outcomes.filter((r) => r.model === model);
    assert.equal(rows.length, plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

    for (const r of rows) {
      const task = TASK_BY_ID.get(r.task);
      assert.ok(task, `Unknown task ${r.task}`);
      assert.equal(r.isBuggyCandidate, task.isBuggyCandidate);
      assert.ok(Array.isArray(r.call) && r.call.length === r.calls && (r.calls === 1 || r.calls === 2));
      for (const c of r.call) {
        assert.equal(c.model, model);
        assert.equal(c.pin, pin);
        assert.equal(c.provider, provider);
        assert.ok(c.usd > 0);
        assert.ok(Number.isInteger(c.input) && c.input > 0);
        assert.ok(Number.isInteger(c.output) && c.output >= 0);
      }
      assert.ok(Math.abs(r.usd - sumUsd(r.call)) < 1e-12);
    }

    const armRows = (name) => rows.filter((r) => r.arm === name);
    const vis = summarizeArm(armRows('code-visible-3probe-witness'));
    const blind = summarizeArm(armRows('blind-random-oracle-witness'));
    const grey = summarizeArm(armRows('greybox-targeted-oracle-witness'));

    const visByTask = new Map(armRows('code-visible-3probe-witness').map((r) => [r.task, r]));
    const blindByTask = new Map(armRows('blind-random-oracle-witness').map((r) => [r.task, r]));

    armSummaries[model] = {
      'code-visible-3probe-witness': vis,
      'blind-random-oracle-witness': blind,
      'greybox-targeted-oracle-witness': {
        ...grey,
        gainsVsVisible3Probe: count(armRows('greybox-targeted-oracle-witness'), (r) => pass(r) && !pass(visByTask.get(r.task))),
        lossesVsVisible3Probe: count(armRows('greybox-targeted-oracle-witness'), (r) => !pass(r) && pass(visByTask.get(r.task))),
        gainsVsBlindOracle: count(armRows('greybox-targeted-oracle-witness'), (r) => pass(r) && !pass(blindByTask.get(r.task))),
        lossesVsBlindOracle: count(armRows('greybox-targeted-oracle-witness'), (r) => !pass(r) && pass(blindByTask.get(r.task))),
      },
    };
  }

  const placeholderByModel = Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'pending', next: 'pending' }]),
  );
  const draftResult = {
    ...card,
    byModel: placeholderByModel,
    finding: 'pending',
    next: 'pending',
  };
  const comparisons = summarize(plan, draftResult);
  const assessments = assessModels(plan, draftResult, comparisons);

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const vis = sums['code-visible-3probe-witness'];
    const blind = sums['blind-random-oracle-witness'];
    const grey = sums['greybox-targeted-oracle-witness'];

    // Pre-registered decision rule from plan.json:
    // Advance iff m.status === 'promising' against code-visible-3probe-witness AND grey.passes >= blind.passes;
    // retire if m.losses > m.validGains; otherwise hold.
    let decision = 'hold';
    if (m.status === 'promising' && grey.passes >= blind.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains) {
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
        costPerPassRatioVsVisible3Probe:
          m.costPerPass !== null && m.controlCost !== null ? m.costPerPass / m.controlCost : null,
        reasons: m.reasons,
      },
      decision,
      finding: `Passes out of 12: ${vis.passes} (code-visible-3probe, ${vis.falseAlarmsOnOk}/4 false alarms), ${blind.passes} (blind-random-oracle, ${blind.falseAlarmsOnOk}/4 false alarms), and ${grey.passes} (greybox-targeted-oracle, ${grey.falseAlarmsOnOk}/4 false alarms; +${m.validGains}/-${m.losses} vs visible-3probe, +${grey.gainsVsBlindOracle}/-${grey.lossesVsBlindOracle} vs blind-oracle, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Promote grey-box branch-targeted NaiveOracle witnessing to multi-file Pi build trials on stateful data-structure domains.'
          : decision === 'retire'
            ? 'Retire grey-box NaiveOracle witnessing on this route due to net accuracy regressions against 3-probe witnessing.'
            : 'Hold on this route; evaluate pairing grey-box targeted NaiveOracle witnesses with syntax-checked NaiveOracle smoke guards.',
    };
  }

  const result = {
    ...card,
    byModel,
    finding:
      'Post-build witnessing comparing grey-box branch-targeted NaiveOracle differential testing against Modulator shipped white-box 3-probe witnessing and black-box random oracle fuzzing across 8 buggy stateful candidates and 4 valid optimized controls.',
    next: 'Evaluate automatic specification-suitability routing between grey-box NaiveOracle witnesses (stateful models) and round-trip/property witnesses (codecs and I/O adapters).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'greybox-post-build-witness';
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
