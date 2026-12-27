import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assessModels } from '../../trials/decisions.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-post-write-abi-clobber-and-syntax-guard');

const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const obsDoc = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
if (obsDoc.planHash !== digest(plan)) {
  throw new Error(`observations.json planHash (${obsDoc.planHash}) !== digest(plan) (${digest(plan)})`);
}

const rows = obsDoc.observations;
const arms = Object.keys(plan.arms);
const scores = [];
const telemetry = new Map();

for (const model of plan.models) {
  for (const arm of arms) {
    let marks = '';
    const cellRows = [];
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      for (const task of plan.tasks) {
        const r = rows.find((x) => x.model === model && x.arm === arm && x.repeat === repeat && x.task === task);
        if (!r) throw new Error(`Missing observation: ${model} / ${arm} / r${repeat} / ${task}`);
        marks += r.mark;
        cellRows.push(r);
      }
    }
    const usd = Number(sumUsd(cellRows).toFixed(6));
    const elapsedMs = Math.round(cellRows.reduce((s, r) => s + r.elapsedMs, 0));
    scores.push({ model, arm, marks, usd, elapsedMs });
    telemetry.set(`${model}::${arm}`, {
      passes: cellRows.filter((r) => r.mark === 'P').length,
      unitPasses: cellRows.filter((r) => r.unitOk === true).length,
      abiSilentBreakages: cellRows.filter((r) => r.unitOk === true && r.mark !== 'P').length,
      syntaxCaught: cellRows.reduce((s, r) => s + (r.syntaxFires || 0), 0),
      abiCaught: cellRows.reduce((s, r) => s + (r.abiFires || 0), 0),
      usd,
      elapsedMs,
      meanTurns: cellRows.reduce((s, r) => s + r.turns, 0) / cellRows.length,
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
  const stockT = telemetry.get(`${model}::stock-eof-partial-write`);
  const proseT = telemetry.get(`${model}::prose-preserve-exports-reminder`);
  const abiT = telemetry.get(`${model}::abi-symbol-and-syntax-guard`);

  let decision = 'hold';
  if (a.status === 'promising' && abiT.passes >= proseT.passes) {
    decision = 'advance';
  } else if (a.status === 'harmful' || abiT.passes < stockT.passes) {
    decision = 'retire';
  }

  const fmtCpp = (t) => (t.passes > 0 ? `$${(t.usd / t.passes).toFixed(5)}` : 'n/a');
  byModel[model] = {
    decision,
    finding: `stock-eof=${stockT.passes}/10 (silent sibling ABI breakages=${stockT.abiSilentBreakages}, ${fmtCpp(stockT)}/pass), prose-reminder=${proseT.passes}/10 (silent ABI breakages=${proseT.abiSilentBreakages}, ${fmtCpp(proseT)}/pass), abi-syntax-guard=${abiT.passes}/10 (+${a.validGains}/-${a.losses} vs stock; silent ABI breakages=${abiT.abiSilentBreakages}, abiFires=${abiT.abiCaught}, syntaxFires=${abiT.syntaxCaught}, ${fmtCpp(abiT)}/pass).`,
    next:
      decision === 'advance'
        ? 'Extend src/partial-write.mjs and src/engine.mjs toolResult() (write + edit) with in-process checkEsmSyntaxInProcess and active workspace importer ABI diffing.'
        : decision === 'hold'
          ? 'Keep EOF partial-write recovery and test ABI export diffing on larger TypeScript/ESM monorepos before enabling by default.'
          : 'Do not enable post-edit ABI export warnings on this endpoint.',
  };
}

const totalSpend = sumUsd(scores);
const stockTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::stock-eof-partial-write`).passes, 0);
const proseTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::prose-preserve-exports-reminder`).passes, 0);
const abiTotal = plan.models.reduce((s, m) => s + telemetry.get(`${m}::abi-symbol-and-syntax-guard`).passes, 0);

const result = {
  planHash: digest(plan),
  date: provisional.date,
  scores,
  byModel,
  finding: `Across 30 paired 12-file ESM refactoring sessions per arm (90 total, $${totalSpend.toFixed(5)} spend), stock-eof-partial-write scored ${stockTotal}/30 (${((stockTotal / 30) * 100).toFixed(1)}%), prose-preserve-exports-reminder scored ${proseTotal}/30 (${((proseTotal / 30) * 100).toFixed(1)}%), and $0-LLM abi-symbol-and-syntax-guard scored ${abiTotal}/30 (${((abiTotal / 30) * 100).toFixed(1)}%).`,
  next: 'Keep the current EOF recovery. Test ABI checks after the full edit batch on larger repositories before enabling them by default. An intermediate rename can temporarily break imports that a later edit in the same batch fixes.',
};

summarize(plan, result);

if (process.argv.includes('--write')) {
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
}

console.log(`=== ABI Export & Syntax Write Guard (${result.date}, Spend: $${totalSpend.toFixed(5)}) ===`);
for (const model of plan.models) {
  console.log(`- ${model} [${byModel[model].decision.toUpperCase()}]: ${byModel[model].finding}`);
}
