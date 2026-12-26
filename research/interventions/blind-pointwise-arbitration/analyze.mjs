// Offline paired & mechanistic analysis for blind-pointwise-arbitration.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'pointwise-witness-selection');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`blind-pointwise-arbitration/pointwise-witness-selection: planned (planHash=${digest(plan)})`);
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

function pairStats(marksBase, marksTest) {
  let validGains = 0;
  let allGains = 0;
  let losses = 0;
  for (let i = 0; i < marksBase.length; i++) {
    if (marksBase[i] !== 'P' && marksTest[i] === 'P') allGains += 1;
    if (marksBase[i] === 'F' && marksTest[i] === 'P') validGains += 1;
    if (marksBase[i] === 'P' && marksTest[i] !== 'P') losses += 1;
  }
  return { validGains, allGains, losses, netValid: validGains - losses, netAll: allGains - losses };
}

console.log('=== blind-pointwise-arbitration (pointwise-witness-selection) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const summaryRows = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const vsSingle = pairStats(byArm['single-draft'].marks, byArm['blind-pointwise-arbitrator'].marks);
  const vsJudge = pairStats(byArm['best-of-2-code-judge'].marks, byArm['blind-pointwise-arbitrator'].marks);

  const arbRows = obs.outcomes.filter(r => r.model === model && r.arm === 'blind-pointwise-arbitrator');
  const judgeRows = obs.outcomes.filter(r => r.model === model && r.arm === 'best-of-2-code-judge');
  const arbCalls = arbRows.reduce((s, r) => s + r.calls.length, 0);
  const judgeCalls = judgeRows.reduce((s, r) => s + r.calls.length, 0);
  const consensusCount = arbRows.filter(r => r.arbitration?.outcome === 'consensus').length;
  const crashShortCount = arbRows.filter(r => ['only_a_valid', 'only_b_valid'].includes(r.arbitration?.outcome)).length;
  const disagreeRows = arbRows.filter(r => r.arbitration?.outcome === 'disagreement');
  const splitRows = disagreeRows.filter(r => Boolean(r.draftAPass) !== Boolean(r.draftBPass));
  const splitWins = splitRows.filter(r => r.mark === 'P').length;
  const unionArb = arbRows.filter(r => r.draftAPass || r.draftBPass).length;
  const unionJudge = judgeRows.filter(r => r.draftAPass || r.draftBPass).length;

  const assess = assessments.find(a => a.model === model);
  summaryRows.push({
    model,
    single: `${byArm['single-draft'].marks.split('P').length - 1}/10 ($${byArm['single-draft'].usd.toFixed(4)})`,
    codeJudge: `${byArm['best-of-2-code-judge'].marks.split('P').length - 1}/10 [U=${unionJudge}] ($${byArm['best-of-2-code-judge'].usd.toFixed(4)}, ${judgeCalls}c)`,
    blindArb: `${byArm['blind-pointwise-arbitrator'].marks.split('P').length - 1}/10 [U=${unionArb}] ($${byArm['blind-pointwise-arbitrator'].usd.toFixed(4)}, ${arbCalls}c)`,
    vsJudgeF2P: `+${vsJudge.validGains}/-${vsJudge.losses} (net ${vsJudge.netValid >= 0 ? '+' : ''}${vsJudge.netValid})`,
    vsSingleF2P: `+${vsSingle.validGains}/-${vsSingle.losses} (net ${vsSingle.netValid >= 0 ? '+' : ''}${vsSingle.netValid})`,
    mech: `cons=${consensusCount} crash=${crashShortCount} dis=${disagreeRows.length} splitWin=${splitWins}/${splitRows.length}`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(summaryRows);
