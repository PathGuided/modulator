import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-verified-silence');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) throw new Error('planHash mismatch');

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetry = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cell = [];
    for (let r = 1; r <= plan.repeats; r += 1) {
      for (const task of plan.tasks) {
        const hit = rows.find((x) => x.model === model && x.arm === arm && x.repeat === r && x.task === task);
        if (!hit) throw new Error(`Missing ${model}/${arm}/r${r}/${task}`);
        marks += hit.mark;
        cell.push(hit);
      }
    }
    const usd = Number(sumUsd(cell).toFixed(6));
    const elapsedMs = Math.round(cell.reduce((s, x) => s + (x.elapsedMs || 0), 0));
    scores.push({ model, arm, marks, usd, elapsedMs });
    telemetry.set(`${model}::${arm}`, {
      passes: cell.filter((x) => x.mark === 'P').length,
      trapPasses: cell.filter((x) => x.category === 'defect_trap' && x.mark === 'P').length,
      cleanPasses: cell.filter((x) => x.category === 'false_alarm_control' && x.mark === 'P').length,
      cleanWarnings: cell.filter((x) => x.category === 'false_alarm_control' && x.midEditBytes > 0).length,
      cleanHolds: cell.filter((x) => x.category === 'false_alarm_control').reduce((s, x) => s + (x.holds || 0), 0),
      holds: cell.reduce((s, x) => s + (x.holds || 0), 0),
      midEditBytes: cell.reduce((s, x) => s + (x.midEditBytes || 0), 0),
      suppressed: cell.reduce((s, x) => s + (x.suppressed || 0), 0),
      cacheHits: cell.filter((x) => x.cacheHit === true).length,
      usd,
      elapsedMs,
    });
  }
}

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(plan.models.map((m) => [m, { decision: 'hold', finding: 'p', next: 'p' }])),
  finding: 'p',
  next: 'p',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const st = telemetry.get(`${model}::stock-build`);
  const mid = telemetry.get(`${model}::mid-edit-static-guards`);
  const svs = telemetry.get(`${model}::shadow-verified-silence`);
  const blinded = obsDoc.blindedPaths === true;
  let decision = 'hold';
  if (blinded && a.status === 'promising' && svs.passes >= mid.passes &&
      svs.midEditBytes < mid.midEditBytes && svs.cleanHolds < mid.cleanWarnings) decision = 'advance';
  else if (a.status === 'harmful' || svs.passes < st.passes) decision = 'retire';

  byModel[model] = {
    decision,
    finding: `${model}: stock=${st.passes}/8 ($${st.usd.toFixed(5)}), mid-edit-static=${mid.passes}/8 ($${mid.usd.toFixed(5)}, ${mid.midEditBytes}B mid-edit), shadow-verified-silence=${svs.passes}/8 ($${svs.usd.toFixed(5)}, 0B mid-edit, ${svs.holds} holds, ${svs.cleanHolds}/4 clean holds, ${svs.suppressed} static alarms suppressed dynamically, ${svs.cacheHits}/8 warm cache hits).`,
    next: !blinded && a.status === 'promising'
      ? 'Replicate with neutral workspace paths before advancing.'
      : decision === 'advance'
        ? 'Expand evaluation over the broader built-in guard set.'
        : decision === 'retire'
          ? 'Do not replace synchronous guards on this route.'
          : 'Replicate on larger multi-module repositories with higher baseline miss rates.',
  };
}

const sumArm = (arm) => plan.models.map((m) => telemetry.get(`${m}::${arm}`)).reduce((acc, x) => ({
  passes: acc.passes + x.passes,
  usd: acc.usd + x.usd,
  midEditBytes: acc.midEditBytes + x.midEditBytes,
  suppressed: acc.suppressed + x.suppressed,
  cleanHolds: acc.cleanHolds + x.cleanHolds,
  holds: acc.holds + x.holds,
}), { passes: 0, usd: 0, midEditBytes: 0, suppressed: 0, cleanHolds: 0, holds: 0 });

const pSt = sumArm('stock-build');
const pMid = sumArm('mid-edit-static-guards');
const pSvs = sumArm('shadow-verified-silence');

const result = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel,
  finding: `Shadow verification passed ${pSvs.passes}/24 versus ${pSt.passes}/24 stock in potentially unblinded builds. Pooled 8-task Shadow-Verified Silence study across DeepSeek V4.1 Flash, Muse Ember 1.1, and HY4.1 Flash (72 episodes, $${sumUsd(scores).toFixed(5)}): stock=${pSt.passes}/24 ($${pSt.usd.toFixed(5)}), mid-edit-static-guards=${pMid.passes}/24 ($${pMid.usd.toFixed(5)}, ${pMid.midEditBytes}B mid-edit noise), shadow-verified-silence=${pSvs.passes}/24 ($${pSvs.usd.toFixed(5)}, 0B mid-edit, ${pSvs.holds} holds, ${pSvs.cleanHolds}/12 clean-control holds, ${pSvs.suppressed} static suspicions suppressed dynamically).`,
  next: 'Evaluate shadow-verified suppression over the full built-in guard set on larger brownfield repos.',
};

summarize(plan, result);
writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(result, null, 2));
