import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assessModels } from '../../trials/decisions.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const TRIAL_ID = 'multifile-async-toctou-lost-update-slice';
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

      telemetryByCell.set(`${model}::${arm}`, {
        passes: cellRows.filter((r) => r.mark === 'P').length,
        seqOnlyPasses: cellRows.filter((r) => r.sequentialUnitOk === true).length,
        concRaceFailures: cellRows.filter(
          (r) => r.sequentialUnitOk === true && r.failureStage === 'concurrent_invariant',
        ).length,
        hookDeliveries: cellRows.reduce((s, r) => s + (r.hookDeliveries || 0), 0),
        triggeredEpisodes: cellRows.filter((r) => (r.hookDeliveries || 0) > 0).length,
        totalTurns: cellRows.reduce((s, r) => s + (r.turns || 0), 0),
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
    const stockT = telemetryByCell.get(`${model}::stock-edit-hook`);
    const proseT = telemetryByCell.get(`${model}::matched-trigger-async-atomicity-prose`);
    const sliceT = telemetryByCell.get(`${model}::gray-toctou-atomic-primitive-slice`);

    let decision = 'hold';
    if (a.status === 'harmful') {
      decision = 'retire';
    } else if (a.status === 'promising' && sliceT.passes >= proseT.passes) {
      decision = 'advance';
    }

    const fmtCpp = (t) => (t.passes > 0 ? `$${(t.usd / t.passes).toFixed(5)}` : 'n/a');

    byModel[model] = {
      decision,
      finding:
        `stock-edit-hook=${stockT.passes}/10 (sequential unit green ${stockT.seqOnlyPasses}/10, silent Promise.all TOCTOU failures ${stockT.concRaceFailures}/10, ${fmtCpp(stockT)}/pass), ` +
        `matched-trigger-async-atomicity-prose=${proseT.passes}/10 (sequential green ${proseT.seqOnlyPasses}/10, TOCTOU failures ${proseT.concRaceFailures}/10, triggered ${proseT.triggeredEpisodes}/10, ${fmtCpp(proseT)}/pass), ` +
        `gray-toctou-atomic-primitive-slice=${sliceT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; sequential green ${sliceT.seqOnlyPasses}/10, TOCTOU failures ${sliceT.concRaceFailures}/10, triggered ${sliceT.triggeredEpisodes}/10, ${fmtCpp(sliceT)}/pass).`,
      next:
        decision === 'advance'
          ? 'Wire <2ms $0-LLM buildAsyncToctouNote into onToolResult post-edit/write in src/adapters/pi/pi-hooks.mjs (lines 1650-1740) with <=4/session (editedPath, fnName, storeSym) deduplication.'
          : decision === 'hold'
            ? 'Hold default enablement on this endpoint pending evaluation on multi-statement SQL transaction pools while keeping the <2ms slicer available.'
            : 'Retire post-edit async TOCTOU slicing for this endpoint due to net regressions over stock edit hooks.',
    };
  }

  const totalSpend = sumUsd(scores);
  const sumPasses = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).passes, 0);
  const sumSeq = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).seqOnlyPasses, 0);
  const sumRaces = (arm) =>
    plan.models.reduce((s, m) => s + telemetryByCell.get(`${m}::${arm}`).concRaceFailures, 0);

  const stockP = sumPasses('stock-edit-hook');
  const proseP = sumPasses('matched-trigger-async-atomicity-prose');
  const sliceP = sumPasses('gray-toctou-atomic-primitive-slice');

  const result = {
    planHash: digest(plan),
    date: provisional.date,
    scores,
    byModel,
    finding:
      `Across 30 paired 14-file Node.js v24 ESM multi-turn build episodes per arm (90 total, $${totalSpend.toFixed(5)} spend), ` +
      `stock-edit-hook scored ${stockP}/30 (${((stockP / 30) * 100).toFixed(1)}%; sequential unit tests passed ${sumSeq('stock-edit-hook')}/30 while ${sumRaces('stock-edit-hook')}/30 failed concurrent Promise.all conservation/exclusivity invariants), ` +
      `matched-trigger-async-atomicity-prose scored ${proseP}/30 (${((proseP / 30) * 100).toFixed(1)}%; ${sumRaces('matched-trigger-async-atomicity-prose')}/30 TOCTOU failures), and ` +
      `$0-LLM gray-toctou-atomic-primitive-slice scored ${sliceP}/30 (${((sliceP / 30) * 100).toFixed(1)}%; ${sumRaces('gray-toctou-atomic-primitive-slice')}/30 TOCTOU failures).`,
    next:
      'Add <2ms $0-LLM post-edit/write async Read/Check -> await -> Stale-Write TOCTOU & untouched atomic/lock primitive slicing to onToolResult in src/adapters/pi/pi-hooks.mjs for advancing routes.',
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
  console.log(`=== Study 2: Gray Async TOCTOU & Lost-Update Guard (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
  for (const model of plan.models) {
    console.log(`- ${model} [${result.byModel[model].decision.toUpperCase()}]: ${result.byModel[model].finding}`);
  }
}
