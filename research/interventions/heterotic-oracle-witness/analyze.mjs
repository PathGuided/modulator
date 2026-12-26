// Offline paired & 3-step mechanistic decomposition (inbred-self-3probe -> heterotic-cross-3probe -> heterotic-oracle-fuzz)
// for heterotic-oracle-witness.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { PARTNER_OF } from './witness-gate.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'endogenous-cross-family-builds');

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');

if (!existsSync(obsPath) || !existsSync(resPath)) {
  console.log(`heterotic-oracle-witness/endogenous-cross-family-builds: planned (planHash=${digest(plan)})`);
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

function armMech(rows) {
  const t1Pass = rows.filter(r => r.turn1Mark === 'P').length;
  const buggy = rows.filter(r => r.turn1Mark !== 'P');
  const buggyTriggered = buggy.filter(r => r.witnessTriggered).length;
  const valid = rows.filter(r => r.turn1Mark === 'P');
  const falseAlarms = valid.filter(r => r.witnessTriggered).length;
  const rescues = rows.filter(r => r.turn1Mark !== 'P' && r.mark === 'P').length;
  const spoils = rows.filter(r => r.turn1Mark === 'P' && r.mark !== 'P').length;
  const finalPass = rows.filter(r => r.mark === 'P').length;
  return { t1Pass, buggy: buggy.length, buggyTriggered, valid: valid.length, falseAlarms, rescues, spoils, finalPass };
}

console.log('=== heterotic-oracle-witness (endogenous-cross-family-builds) ===');
console.log(`planHash: ${result.planHash}`);
console.log(`date:     ${result.date}`);
console.log(`totalUsd: $${sumUsd(obs.outcomes).toFixed(4)} / budget $${plan.budgetUsd.toFixed(2)}\n`);

const rowsOut = [];
for (const model of plan.models) {
  const byArm = Object.fromEntries(
    Object.keys(plan.arms).map(arm => [arm, result.scores.find(s => s.model === model && s.arm === arm)]),
  );
  const mInbred = armMech(obs.outcomes.filter(r => r.model === model && r.arm === 'inbred-self-3probe'));
  const mCross3 = armMech(obs.outcomes.filter(r => r.model === model && r.arm === 'heterotic-cross-3probe'));
  const oracleRows = obs.outcomes.filter(r => r.model === model && r.arm === 'heterotic-oracle-fuzz');
  const mOracle = armMech(oracleRows);
  const functional = oracleRows.filter(r => r.turn1Stage === 'functional');

  const vsInbred = pairStats(byArm['inbred-self-3probe'].marks, byArm['heterotic-oracle-fuzz'].marks);
  const vsCross3 = pairStats(byArm['heterotic-cross-3probe'].marks, byArm['heterotic-oracle-fuzz'].marks);
  const assess = assessments.find(a => a.model === model);

  rowsOut.push({
    builder: model,
    partner: PARTNER_OF[model].split('/')[1],
    inbredSelf3: `${mInbred.finalPass}/10 (T1:${mInbred.t1Pass} R${mInbred.rescues}/S${mInbred.spoils}/FA${mInbred.falseAlarms}) $${byArm['inbred-self-3probe'].usd.toFixed(4)}`,
    cross3Probe: `${mCross3.finalPass}/10 (T1:${mCross3.t1Pass} R${mCross3.rescues}/S${mCross3.spoils}/FA${mCross3.falseAlarms}) $${byArm['heterotic-cross-3probe'].usd.toFixed(4)}`,
    heteroticOracle: `${mOracle.finalPass}/10 (T1:${mOracle.t1Pass} R${mOracle.rescues}/S${mOracle.spoils}/FA${mOracle.falseAlarms}) $${byArm['heterotic-oracle-fuzz'].usd.toFixed(4)}`,
    oracleFunctional: `${functional.filter(r => r.witnessLoaded && r.witnessTriggered).length}/${functional.length}`,
    oracleCutoffs: oracleRows.filter(r => r.turn1Stage === 'cutoff').length,
    vsInbredF2P: `+${vsInbred.validGains}/-${vsInbred.losses}`,
    vsCross3F2P: `+${vsCross3.validGains}/-${vsCross3.losses}`,
    status: assess.status,
    decision: result.byModel[model].decision,
  });
}
console.table(rowsOut);
