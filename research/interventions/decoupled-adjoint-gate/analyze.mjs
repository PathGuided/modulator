// Offline paired & mechanistic finish-gate diagnostics for decoupled-adjoint-gate.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'decoupled-codecs');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`decoupled-adjoint-gate/decoupled-codecs: planned (planHash=${digest(plan)})`);
  process.exit(0);
}

const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
const result = JSON.parse(readFileSync(resPath, 'utf8'));
const comparisons = summarize(plan, result);
const assessments = assessModels(plan, result, comparisons);

function pairStats(marksBase, marksTest) {
  let validGains = 0, allGains = 0, losses = 0;
  for (let i = 0; i < marksBase.length; i++) {
    if (marksBase[i] !== 'P' && marksTest[i] === 'P') allGains += 1;
    if (marksBase[i] === 'F' && marksTest[i] === 'P') validGains += 1;
    if (marksBase[i] === 'P' && marksTest[i] !== 'P') losses += 1;
  }
  return { validGains, allGains, losses, netValid: validGains - losses };
}

console.log('=== decoupled-adjoint-gate (decoupled-codecs) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const rowsOut = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const vsCorner = pairStats(byArm['decoupled-corner-harness'].marks, byArm['decoupled-pure-adjoint'].marks);
  const vsSmoke = pairStats(byArm['decoupled-smoke-only'].marks, byArm['decoupled-pure-adjoint'].marks);

  const adjRows = obs.outcomes.filter(r => r.model === model && r.arm === 'decoupled-pure-adjoint');
  const corRows = obs.outcomes.filter(r => r.model === model && r.arm === 'decoupled-corner-harness');
  const adjRescues = adjRows.filter(r => r.turn1Mark !== 'P' && r.mark === 'P').length;
  const adjSpoils = adjRows.filter(r => r.turn1Mark === 'P' && r.mark !== 'P').length;
  const corRescues = corRows.filter(r => r.turn1Mark !== 'P' && r.mark === 'P').length;
  const corSpoils = corRows.filter(r => r.turn1Mark === 'P' && r.mark !== 'P').length;
  const adjFalseAlarms = adjRows.filter(r => r.turn1Mark === 'P' && r.gateTriggered).length;
  const corFalseAlarms = corRows.filter(r => r.turn1Mark === 'P' && r.gateTriggered).length;
  const zeroWireOk = adjRows.filter(r => r.zeroWireLiteralCompliant === true).length;

  const assess = assessments.find(a => a.model === model);
  rowsOut.push({
    model,
    smoke: `${byArm['decoupled-smoke-only'].marks.split('P').length - 1}/10 ($${byArm['decoupled-smoke-only'].usd.toFixed(4)})`,
    corner: `${byArm['decoupled-corner-harness'].marks.split('P').length - 1}/10 [R${corRescues}/S${corSpoils}/FA${corFalseAlarms}] ($${byArm['decoupled-corner-harness'].usd.toFixed(4)})`,
    adjoint: `${byArm['decoupled-pure-adjoint'].marks.split('P').length - 1}/10 [R${adjRescues}/S${adjSpoils}/FA${adjFalseAlarms}] ($${byArm['decoupled-pure-adjoint'].usd.toFixed(4)})`,
    vsCornerF2P: `+${vsCorner.validGains}/-${vsCorner.losses}`,
    vsSmokeF2P: `+${vsSmoke.validGains}/-${vsSmoke.losses}`,
    adjLoaded: adjRows.filter(r => r.verifierLoaded).length,
    adjRecoveredAfterSmokeFailure: adjRows.filter(r => !r.turn1SmokeOk && r.turn1Mark === 'F' && r.mark === 'P').length,
    cornerCutoffRecoveries: corRows.filter(r => r.turn1Mark === 'C' && r.mark === 'P').length,
    wireAudit: `${zeroWireOk}/10`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(rowsOut);
