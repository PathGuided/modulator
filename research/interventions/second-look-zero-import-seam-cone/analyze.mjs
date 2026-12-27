import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { TASK_BY_ID } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const TRIAL_ID = 'multifile-second-look-zero-import-seams';
const trialDir = join(HERE, 'trials', TRIAL_ID);

export function analyzeObservations(plan, obsDoc) {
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
      for (let repeat = 1; repeat <= plan.repeats; repeat += 1) {
        for (const task of plan.tasks) {
          const r = rows.find(
            (x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task,
          );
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
      const pubsubDefects = defectRows.filter((r) => TASK_BY_ID.get(r.task)?.seamKind === 'pubsub');
      const httpDefects = defectRows.filter((r) => TASK_BY_ID.get(r.task)?.seamKind === 'http');
      const sqlDefects = defectRows.filter((r) => TASK_BY_ID.get(r.task)?.seamKind === 'sql');

      telemetryByCell.set(`${model}::${arm}`, {
        passes: cellRows.filter((r) => r.mark === 'P').length,
        defectPasses: defectRows.filter((r) => r.mark === 'P').length,
        pubsubPasses: pubsubDefects.filter((r) => r.mark === 'P').length,
        httpPasses: httpDefects.filter((r) => r.mark === 'P').length,
        sqlPasses: sqlDefects.filter((r) => r.mark === 'P').length,
        cleanPasses: cleanRows.filter((r) => r.mark === 'P').length,
        cleanFalseAlarms: cleanRows.filter((r) => (r.picksCount || 0) > 0).length,
        cleanBuilderTurns: cleanRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
        totalBuilderTurns: cellRows.reduce((s, r) => s + (r.builderTurns || 0), 0),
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
      plan.models.map((m) => [m, { decision: 'hold', finding: 'provisional', next: 'provisional' }]),
    ),
    finding: 'provisional',
    next: 'provisional',
  };

  const comparisons = summarize(plan, provisional);
  const assessments = assessModels(plan, provisional, comparisons);

  const byModel = {};
  for (const model of plan.models) {
    const a = assessments.find((x) => x.model === model);
    const stockT = telemetryByCell.get(`${model}::stock-import-only-second-look-cone`);
    const promptT = telemetryByCell.get(`${model}::second-look-zero-import-checklist-prompt`);
    const unifiedT = telemetryByCell.get(`${model}::unified-zero-import-seam-cone`);

    let decision = 'hold';
    if (a.status === 'harmful') {
      decision = 'retire';
    } else if (a.status === 'promising' && unifiedT.passes >= promptT.passes) {
      decision = 'advance';
    }

    const fmtCpp = (t) => (t.passes > 0 ? `$${(t.usd / t.passes).toFixed(5)}` : 'n/a');

    byModel[model] = {
      decision,
      finding:
        `stock-import-only=${stockT.passes}/10 (defects ${stockT.defectPasses}/7 [pubsub ${stockT.pubsubPasses}/3, http ${stockT.httpPasses}/2, sql ${stockT.sqlPasses}/2], clean ${stockT.cleanPasses}/3 with ${stockT.cleanFalseAlarms}/3 false alarms, ${fmtCpp(stockT)}/pass), ` +
        `zero-import-checklist-prompt=${promptT.passes}/10 (defects ${promptT.defectPasses}/7, clean ${promptT.cleanPasses}/3 with ${promptT.cleanFalseAlarms}/3 false alarms, ${fmtCpp(promptT)}/pass), ` +
        `unified-zero-import-seam-cone=${unifiedT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; defects ${unifiedT.defectPasses}/7 [pubsub ${unifiedT.pubsubPasses}/3, http ${unifiedT.httpPasses}/2, sql ${unifiedT.sqlPasses}/2], clean ${unifiedT.cleanPasses}/3 with ${unifiedT.cleanFalseAlarms}/3 false alarms, ${fmtCpp(unifiedT)}/pass).`,
      next:
        decision === 'advance'
          ? 'Extend extractInterfaceCone in src/harness/second-look.mjs with <3ms $0-LLM zero-import pub/sub, HTTP URI-template, and SQL table seam slicing inside CONE_MAX_LINES = 55.'
          : decision === 'hold'
            ? 'Hold promotion for this endpoint pending multi-repeat evaluation on larger polyglot monorepos while retaining the <3ms seam cone option.'
            : 'Retire zero-import seam cone slicing on this endpoint due to net regressions over stock extractInterfaceCone.',
    };
  }

  const totalSpend = sumUsd(scores);
  const sumPasses = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).passes, 0);
  const sumDefects = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).defectPasses, 0);
  const sumFalseAlarms = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).cleanFalseAlarms, 0);

  const stockP = sumPasses('stock-import-only-second-look-cone');
  const promptP = sumPasses('second-look-zero-import-checklist-prompt');
  const unifiedP = sumPasses('unified-zero-import-seam-cone');

  const result = {
    planHash: digest(plan),
    date: provisional.date,
    scores,
    byModel,
    finding:
      `Across 30 paired 14-file Node.js v24 ESM second-look + conditional builder repair episodes per arm (90 total, $${totalSpend.toFixed(5)} spend), ` +
      `stock-import-only-second-look-cone scored ${stockP}/30 (${((stockP / 30) * 100).toFixed(1)}%; defects ${sumDefects('stock-import-only-second-look-cone')}/21, clean false alarms ${sumFalseAlarms('stock-import-only-second-look-cone')}/9), ` +
      `second-look-zero-import-checklist-prompt scored ${promptP}/30 (${((promptP / 30) * 100).toFixed(1)}%; defects ${sumDefects('second-look-zero-import-checklist-prompt')}/21, clean false alarms ${sumFalseAlarms('second-look-zero-import-checklist-prompt')}/9), and ` +
      `$0-LLM unified-zero-import-seam-cone scored ${unifiedP}/30 (${((unifiedP / 30) * 100).toFixed(1)}%; defects ${sumDefects('unified-zero-import-seam-cone')}/21, clean false alarms ${sumFalseAlarms('unified-zero-import-seam-cone')}/9).`,
    next:
      'Integrate <3ms $0-LLM zero-import pub/sub, parameterized HTTP route, and SQL table consumer slicing into extractInterfaceCone in src/harness/second-look.mjs within CONE_MAX_LINES = 55 for advancing routes.',
  };

  summarize(plan, result);
  return { result, telemetryByCell, assessments, totalSpend };
}

if (import.meta.main) {
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
  const { result, totalSpend } = analyzeObservations(plan, obsDoc);
  if (process.argv.includes('--write')) {
    writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  }
  console.log(`=== Study 1: Second-Look Zero-Import Seam Cone (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
  for (const model of plan.models) {
    console.log(`- ${model} [${result.byModel[model].decision.toUpperCase()}]: ${result.byModel[model].finding}`);
  }
}
