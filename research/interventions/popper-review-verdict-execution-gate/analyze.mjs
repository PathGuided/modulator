import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import { TASK_BY_ID } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-popper-review-execution-and-demotion-gate');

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

    const defectRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.kind === 'defect');
    const cleanRows = cellRows.filter((r) => TASK_BY_ID.get(r.task)?.kind === 'clean');
    telemetryByCell.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      defectPasses: defectRows.filter((r) => r.mark === 'P').length,
      cleanPasses: cleanRows.filter((r) => r.mark === 'P').length,
      completedReviews: cellRows.filter((r) => ['pass', 'needs-fix'].includes(r.reviewVerdict)).length,
      cleanReopens: cleanRows.filter((r) => r.reviewVerdict === 'needs-fix').length,
      cleanBuilderTurns: cleanRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
      gateRefusals: cellRows.reduce((s, r) => s + (r.gateRefusals || 0), 0),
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
  const stockT = telemetryByCell.get(`${model}::stock-ungated-v2-review`);
  const promptT = telemetryByCell.get(`${model}::upfront-probe-and-severity-review-prompt`);
  const gateT = telemetryByCell.get(`${model}::popper-verdict-execution-and-demotion-gate`);

  let decision = 'hold';
  if (a.status === 'promising' && gateT.passes >= promptT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || gateT.passes < stockT.passes) {
    decision = 'retire';
  }

  function describe(label, cell) {
    const cpp = cell.passes ? `$${(cell.usd / cell.passes).toFixed(5)}` : 'n/a';
    return `${label} passed the build grader in ${cell.passes}/10 episodes (${cell.defectPasses}/5 defect, ${cell.cleanPasses}/5 designated clean, ${cpp}/pass). ` +
      `Reviewers reopened ${cell.cleanReopens}/5 designated clean builds (${cell.cleanBuilderTurns} builder turns). ` +
      `Reviewers completed ${cell.completedReviews}/10 reviews.`;
  }

  byModel[model] = {
    decision,
    finding: [
      describe('Stock', stockT),
      describe('Upfront prompting', promptT),
      describe('The gate', gateT),
      `The gate intercepted ${gateT.gateRefusals} verdicts, with ${a.validGains} valid gains and ${a.losses} losses against stock.`,
    ].join(' '),
    next:
      decision === 'advance'
        ? 'Wire evaluateReviewInspectionNudges and evaluateReviewVerdictGates from src/review-gates.mjs directly into isolated v2 review sessions in src/adapters/pi/isolated-review.mjs and src/harness/review.mjs.'
        : decision === 'hold'
          ? 'Retain Popperian failing-probe falsification and demoted-finding gates in src/review-gates.mjs while evaluating higher-complexity multi-package diffs.'
          : 'Do not enable review verdict refusal gates for this model family.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-ungated-v2-review`).passes, 0);
const promptTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::upfront-probe-and-severity-review-prompt`).passes, 0);
const gateTotal = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::popper-verdict-execution-and-demotion-gate`).passes, 0);

const stockReopens = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::stock-ungated-v2-review`).cleanReopens, 0);
const promptReopens = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::upfront-probe-and-severity-review-prompt`).cleanReopens, 0);
const gateReopens = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::popper-verdict-execution-and-demotion-gate`).cleanReopens, 0);

const gatedReviews = plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${plan.primary[1]}`).completedReviews, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Builds passed the grader in ${stockTotal}/30 stock, ${promptTotal}/30 upfront and ${gateTotal}/30 gated episodes. ` +
    `Reviewers reopened ${stockReopens}/15, ${promptReopens}/15 and ${gateReopens}/15 designated clean builds respectively. ` +
    `Reviewers completed ${gatedReviews}/30 gated reviews. ` +
    `Total spend was $${totalSpend.toFixed(6)}.`,
  next: 'Check which commands reproduced the reported defect and adjudicate reopens before drawing conclusions about false alarms.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== Popper Review Verdict Execution & Demotion Gate (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
