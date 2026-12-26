import { readTrialJson } from './services.mjs';

const plan = readTrialJson('plan');
const obs = readTrialJson('observations');

const pass = r => r.mark === 'P';
const arms = ['no-feedback', 'generic-feedback', 'check-ids', 'section-map'];
const models = [...new Set(obs.outcomes.map(r => r.model))];

console.log('=== Check-to-Section Mapping Trial ===\n');
console.log(`Plan: ${obs.planHash}`);
console.log(`Calls: ${obs.outcomes.length}, Spend: $${obs.outcomes.reduce((s,r)=>s+r.usd,0).toFixed(6)}\n`);

// Per-model, per-arm summary
console.log('=== Per-Model Arm Summary ===');
for (const model of models) {
  console.log(`\n${model}:`);
  for (const arm of arms) {
    const rows = obs.outcomes.filter(r => r.model === model && r.arm === arm);
    const passes = rows.filter(pass).length;
    const usd = rows.reduce((s,r)=>s+r.usd,0);
    const marks = rows.sort((a,b)=>plan.tasks.indexOf(a.task)-plan.tasks.indexOf(b.task)).map(r=>r.mark).join('');
    console.log(`  ${arm.padEnd(20)} ${passes}/${rows.length}  $${usd.toFixed(6)}  [${marks}]`);
  }
}

// Contrast: section-map vs each other arm
console.log('\n=== Contrasts (section-map vs others) ===');
for (const model of models) {
  const smRows = obs.outcomes.filter(r => r.model === model && r.arm === 'section-map');
  for (const baseArm of ['no-feedback', 'generic-feedback', 'check-ids']) {
    const baseRows = obs.outcomes.filter(r => r.model === model && r.arm === baseArm);
    const baseMap = new Map(baseRows.map(r => [r.task, r]));
    let validGains = 0, cutoffRecoveries = 0, losses = 0;
    for (const r of smRows) {
      const b = baseMap.get(r.task);
      if (!b) continue;
      if (pass(r) && b.mark === 'F') validGains++;
      if (pass(r) && b.mark === 'C') cutoffRecoveries++;
      if (!pass(r) && pass(b)) losses++;
    }
    if (validGains || cutoffRecoveries || losses) {
      console.log(`  ${model.split('/')[1].padEnd(30)} vs ${baseArm.padEnd(20)} valid gains=${validGains}, losses=${losses}, cutoff recoveries=${cutoffRecoveries}`);
    }
  }
}

// Per-task breakdown
console.log('\n=== Per-Task Breakdown ===');
for (const task of plan.tasks) {
  console.log(`\n  ${task}:`);
  for (const model of models) {
    const parts = arms.map(arm => {
      const r = obs.outcomes.find(r => r.model === model && r.task === task && r.arm === arm);
      return r ? `${arm.slice(0,12)}=${r.mark}` : `${arm.slice(0,12)}=?`;
    });
    console.log(`    ${model.split('/')[1].padEnd(30)} ${parts.join(' ')}`);
  }
}

// Overall arm totals
console.log('\n=== Overall Arm Totals ===');
for (const arm of arms) {
  const rows = obs.outcomes.filter(r => r.arm === arm);
  const passes = rows.filter(pass).length;
  const usd = rows.reduce((s,r)=>s+r.usd,0);
  console.log(`  ${arm.padEnd(20)} ${passes}/${rows.length} (${(passes/rows.length*100).toFixed(1)}%)  $${usd.toFixed(6)}`);
}

// Print score rows for result.json
console.log('\n=== Score Rows ===');
const scores = [];
for (const model of models) {
  for (const arm of arms) {
    const rows = obs.outcomes.filter(r => r.model === model && r.arm === arm);
    if (rows.length === 0) continue;
    const marks = rows.sort((a,b)=>plan.tasks.indexOf(a.task)-plan.tasks.indexOf(b.task)).map(r=>r.mark).join('');
    scores.push({ model, arm, usd: rows.reduce((s,r)=>s+r.usd,0), marks });
  }
}
console.log(JSON.stringify(scores, null, 2));
