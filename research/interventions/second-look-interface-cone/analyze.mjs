import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { TASK_BY_ID } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-toolless-second-look-caller-slice-and-abstention');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error(`observations.json planHash (${obsDoc.planHash}) !== digest(plan) (${digest(plan)})`);
}

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetryByCell = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cellRows = [];
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      for (const task of plan.tasks) {
        const r = rows.find((x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task);
        if (!r) throw new Error(`Missing observation for ${model} / ${arm} / r${repeat} / ${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + r.elapsedMs, 0));
    scores.push({ model, arm, marks, usd, elapsedMs });

    const defectRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.kind === 'crossfile-defect');
    const cleanRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.kind === 'clean');
    telemetryByCell.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      defectPasses: defectRows.filter((r) => r.mark === 'P').length,
      cleanPasses: cleanRows.filter((r) => r.mark === 'P').length,
      cleanFalseAlarms: cleanRows.filter((r) => (r.picksCount || 0) > 0).length,
      cleanBuilderTurns: cleanRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
      usd,
      elapsedMs,
    });
  }
}

const provisional = {
  planHash: digest(plan),
  date: obsDoc.date || new Date().toISOString().slice(0, 10),
  scores,
  byModel: Object.fromEntries(
    plan.models.map((m) => [m, { decision: 'hold', finding: 'provisional', next: 'provisional' }])
  ),
  finding: 'provisional',
  next: 'provisional',
};
const comparisons = summarize(plan, provisional);
const assessments = assessModels(plan, provisional, comparisons);

const byModel = {};
for (const model of plan.models) {
  const a = assessments.find((x) => x.model === model);
  const stockT = telemetryByCell.get(`${model}::stock-diff-only-second-look`);
  const abstT = telemetryByCell.get(`${model}::diff-only-with-abstention`);
  const coneT = telemetryByCell.get(`${model}::interface-cone-abstaining-second-look`);

  let decision = 'hold';
  if (a.status === 'promising' && coneT.passes >= abstT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || coneT.passes < stockT.passes) {
    decision = 'retire';
  }

  const stockCpp = stockT.passes ? `$${(stockT.usd / stockT.passes).toFixed(5)}` : 'n/a';
  const abstCpp = abstT.passes ? `$${(abstT.usd / abstT.passes).toFixed(5)}` : 'n/a';
  const coneCpp = coneT.passes ? `$${(coneT.usd / coneT.passes).toFixed(5)}` : 'n/a';

  byModel[model] = {
    decision,
    finding: `stock-diff-only=${stockT.passes}/10 (defects ${stockT.defectPasses}/8, clean ${stockT.cleanPasses}/2 with ${stockT.cleanFalseAlarms}/2 false-alarm reopens & ${stockT.cleanBuilderTurns} wasted turns, ${stockCpp}/pass), diff-only-abstaining=${abstT.passes}/10 (defects ${abstT.defectPasses}/8, clean false alarms ${abstT.cleanFalseAlarms}/2, ${abstCpp}/pass), interface-cone-abstaining=${coneT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; defects ${coneT.defectPasses}/8, clean ${coneT.cleanPasses}/2 with ${coneT.cleanFalseAlarms}/2 false alarms & ${coneT.cleanBuilderTurns} clean turns, ${coneCpp}/pass).`,
    next:
      decision === 'advance'
        ? 'Append $0-LLM <interface_cone> caller/callee slice and [] abstention directly inside buildSecondLookPrompt & parseSecondLookPicks in src/harness/second-look.mjs.'
        : decision === 'hold'
          ? 'Validate 1-hop interface cone slicing on larger polyglot TypeScript/Python workspaces before changing default second-look prompt.'
          : 'Do not enable interface-cone second-look slicing for this builder/partner route.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-diff-only-second-look`).passes, 0);
const abstTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::diff-only-with-abstention`).passes, 0);
const coneTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::interface-cone-abstaining-second-look`).passes, 0);

const stockCleanAlarms = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-diff-only-second-look`).cleanFalseAlarms, 0);
const coneCleanAlarms = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::interface-cone-abstaining-second-look`).cleanFalseAlarms, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 11-file cross-model second-look + builder follow-up sessions per arm (90 total, $${totalSpend.toFixed(5)} spend), stock-diff-only-second-look scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%, ${stockCleanAlarms}/6 clean-build false-alarm reopens), diff-only-with-abstention scored ${abstTotal}/30 (${((abstTotal / 30) * 100).toFixed(1)}%), and $0-LLM interface-cone-abstaining-second-look scored ${coneTotal}/30 (${((coneTotal / 30) * 100).toFixed(1)}%, ${coneCleanAlarms}/6 clean-build false alarms).`,
  next: 'Upgrade buildSecondLookPrompt and parseSecondLookPicks in src/harness/second-look.mjs with $0-LLM 1-hop interface cone slicing and [] null-hypothesis abstention.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Second-Look Interface Cone (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
