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

export function readTrialJson(name, trialId = 'delimiter-free-stream-framing-and-resync') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

const pass = (r) => r.mark === 'P';
const count = (xs, fn) => xs.filter(fn).length;

function summarizeArm(rows) {
  const passes = count(rows, pass);
  const usd = sumUsd(rows);
  return {
    passes,
    bijectionOk: count(rows, (r) => r.bijectionOk),
    chunkSplitOk: count(rows, (r) => r.chunkSplitOk),
    resyncOk: count(rows, (r) => r.resyncOk),
    overheadAndSpeedOk: count(rows, (r) => r.overheadAndSpeedOk),
    bijectionFails: count(rows, (r) => r.failureKind === 'bijection_error'),
    chunkSplitFails: count(rows, (r) => r.failureKind === 'chunk_split_desync'),
    resyncCascadeFails: count(rows, (r) => r.failureKind === 'corruption_cascade_loss'),
    overheadOrSpeedFails: count(rows, (r) => r.failureKind === 'overhead_or_throughput_violation'),
    cutoffs: count(rows, (r) => r.mark === 'C'),
    invalid: count(rows, (r) => r.mark === 'I'),
    usd,
    perPass: passes > 0 ? usd / passes : null,
  };
}

export function analyze(log, trialId = 'delimiter-free-stream-framing-and-resync') {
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
    const adv = summarizeArm(armRows('stream-framing-resync-advice'));
    const cob = summarizeArm(armRows('cobs-zero-free-state-framer'));

    const dirByTask = new Map(armRows('direct').map((r) => [r.task, r]));
    const advByTask = new Map(armRows('stream-framing-resync-advice').map((r) => [r.task, r]));
    const advRows = armRows('stream-framing-resync-advice');
    const cobRows = armRows('cobs-zero-free-state-framer');

    armSummaries[model] = {
      direct: dir,
      'stream-framing-resync-advice': {
        ...adv,
        gainsVsDirect: count(advRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(advRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(advRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
      },
      'cobs-zero-free-state-framer': {
        ...cob,
        gainsVsDirect: count(cobRows, (r) => pass(r) && !pass(dirByTask.get(r.task))),
        validGainsVsDirect: count(cobRows, (r) => pass(r) && dirByTask.get(r.task).mark === 'F'),
        lossesVsDirect: count(cobRows, (r) => !pass(r) && pass(dirByTask.get(r.task))),
        gainsVsAdvice: count(cobRows, (r) => pass(r) && !pass(advByTask.get(r.task))),
        validGainsVsAdvice: count(cobRows, (r) => pass(r) && advByTask.get(r.task).mark === 'F'),
        lossesVsAdvice: count(cobRows, (r) => !pass(r) && pass(advByTask.get(r.task))),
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
  let pooledCob = 0;
  let pooledDirR = 0;
  let pooledAdvR = 0;
  let pooledCobR = 0;
  let pooledDirO = 0;
  let pooledAdvO = 0;
  let pooledCobO = 0;

  const byModel = {};
  for (const m of assessments) {
    const sums = armSummaries[m.model];
    const dir = sums.direct;
    const adv = sums['stream-framing-resync-advice'];
    const cob = sums['cobs-zero-free-state-framer'];

    pooledDir += dir.passes;
    pooledAdv += adv.passes;
    pooledCob += cob.passes;
    pooledDirR += dir.resyncOk;
    pooledAdvR += adv.resyncOk;
    pooledCobR += cob.resyncOk;
    pooledDirO += dir.overheadAndSpeedOk;
    pooledAdvO += adv.overheadAndSpeedOk;
    pooledCobO += cob.overheadAndSpeedOk;

    let decision = 'hold';
    if (m.status === 'promising' && cob.passes >= adv.passes) {
      decision = 'advance';
    } else if (m.losses > m.validGains || cob.passes < Math.min(dir.passes, adv.passes)) {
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
      finding: `Passes out of 10: ${dir.passes} (direct: bijection ${dir.bijectionOk}, split ${dir.chunkSplitOk}, resync ${dir.resyncOk}, overhead/speed ${dir.overheadAndSpeedOk}), ${adv.passes} (stream-framing-resync-advice: bijection ${adv.bijectionOk}, split ${adv.chunkSplitOk}, resync ${adv.resyncOk}, overhead/speed ${adv.overheadAndSpeedOk}), and ${cob.passes} (cobs-zero-free-state-framer: bijection ${cob.bijectionOk}, split ${cob.chunkSplitOk}, resync ${cob.resyncOk}, overhead/speed ${cob.overheadAndSpeedOk}; +${m.validGains} valid / -${m.losses} vs direct, +${cob.gainsVsAdvice}/-${cob.lossesVsAdvice} vs advice, cost/pass ratio ${ratioStr}).`,
      next:
        decision === 'advance'
          ? 'Advance Cheshire-Baker COBS zero-elimination framing prompting to streaming binary transport and WAL codecs on this route.'
          : decision === 'retire'
            ? 'Retire explicit COBS framing prompting on this route due to regressions below control.'
            : 'Hold Cheshire-Baker COBS framing prompting on this route; evaluate multi-layer transport codecs.',
    };
  }

  const decisionsSummary = plan.models.map((m) => `${m}: ${byModel[m].decision}`).join('; ');

  const result = {
    ...card,
    byModel,
    finding: `Pooled four-gate streaming codec passes across 30 cells/arm: ${pooledDir}/30 direct (resync ${pooledDirR}/30, overhead/speed ${pooledDirO}/30), ${pooledAdv}/30 stream-framing-resync-advice (resync ${pooledAdvR}/30, overhead/speed ${pooledAdvO}/30), and ${pooledCob}/30 cobs-zero-free-state-framer (resync ${pooledCobR}/30, overhead/speed ${pooledCobO}/30). Route decisions: ${decisionsSummary}.`,
    next: 'Scope COBS zero-elimination wire framing strictly to corruption-prone byte streams and variable-length logs (excluding error-free fixed-MTU PCIe/shared-memory DMA rings where aligned length headers enable zero-copy views).',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const trialId = 'delimiter-free-stream-framing-and-resync';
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
