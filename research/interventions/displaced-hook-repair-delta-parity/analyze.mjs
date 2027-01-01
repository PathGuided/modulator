// Analyzer for Study 35 / Trial 3A (`displaced-hook-repair-delta-parity`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_35 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-repair-delta-parity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_35.map((task) => [task.id, task]));
  const outcomes = episodes.map((row) => {
    if (row.planHash !== planHash || row.date !== date) throw new Error('Mixed trial provenance');
    if (
      !tasks.has(row.task) ||
      row.kind !== tasks.get(row.task).kind ||
      typeof row.auditTriggered !== 'boolean' ||
      !Number.isInteger(row.f0ChecksPassed) ||
      !Number.isInteger(row.finalChecksPassed) ||
      !Number.isInteger(row.recoveredChecks) ||
      !Number.isInteger(row.lostChecks) ||
      !Number.isInteger(row.turnsUsed) ||
      row.turnsUsed < 0
    ) {
      throw new Error('Invalid episode metadata');
    }
    const steps = row.status === 'F' ? parseOracleSteps6(row.error) : null;
    const counts = steps ? compareAgainstF0(tasks.get(row.task).f0ExpectedSteps, steps) : {};
    return { ...row, ...counts, mark: row.status, usd: row.costUsd, elapsedMs: row.durationMs };
  });

  const { scores } = score(plan, { planHash, date, outcomes });
  for (const row of scores) row.usd = Number(row.usd.toFixed(6));

  const byModel = {};
  const breakdown = {};
  let totalStockPass = 0;
  let totalTreatPass = 0;
  let totalCells = 0;
  const totalSpend = scores.reduce((sum, row) => sum + row.usd, 0);

  for (const model of plan.models) {
    const mRows = outcomes.filter((e) => e.model === model);
    const stockRows = mRows.filter((e) => e.arm === 'stock');
    const treatRows = mRows.filter((e) => e.arm !== 'stock');

    const [stock, treatment] = plan.primary.map((arm) =>
      scores.find((row) => row.model === model && row.arm === arm),
    );
    let validGains = 0;
    let losses = 0;
    const perTaskDelta = plan.tasks.map(() => 0);
    for (let i = 0; i < stock.marks.length; i += 1) {
      if (stock.marks[i] === 'F' && treatment.marks[i] === 'P') {
        validGains += 1;
        perTaskDelta[i % plan.tasks.length] += 1;
      }
      if (stock.marks[i] === 'P' && treatment.marks[i] !== 'P') {
        losses += 1;
        perTaskDelta[i % plan.tasks.length] -= 1;
      }
    }
    const improvedTasks = perTaskDelta.filter((n) => n > 0).length;

    const summarizeArm = (rows) => {
      const pass = rows.filter((r) => r.status === 'P').length;
      const hookRows = rows.filter((r) => r.kind === 'cross_file_hook');
      const rtRows = rows.filter((r) => r.kind === 'override_roundtrip');
      const durRows = rows.filter((r) => r.kind === 'durable_checkpoint');
      const ctrls = rows.filter((r) => r.kind === 'control');
      return {
        pass: `${pass}/${rows.length}`,
        crossFileHookClean: `${hookRows.filter((r) => r.status === 'P').length}/${hookRows.length}`,
        overrideRoundtripClean: `${rtRows.filter((r) => r.status === 'P').length}/${rtRows.length}`,
        durableCheckpointClean: `${durRows.filter((r) => r.status === 'P').length}/${durRows.length}`,
        controlsRepaired: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
        recoveredChecksTotal: rows.reduce((s, r) => s + r.recoveredChecks, 0),
        lostF0ChecksTotal: rows.reduce((s, r) => s + r.lostChecks, 0),
        targetTriggers: `${rows.filter((r) => r.kind !== 'control' && r.auditTriggered).length}/${rows.filter((r) => r.kind !== 'control').length}`,
        controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'displaced-hook-repair-delta-parity': treatSum,
    };

    const sPass = stock.marks.split('P').length - 1;
    const tPass = treatment.marks.split('P').length - 1;
    totalStockPass += sPass;
    totalTreatPass += tPass;
    totalCells += stock.marks.length;

    const ctrlFp = treatRows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
    const ctrlLosses = treatRows.filter((r) => r.kind === 'control' && r.status !== 'P').length;
    const net = validGains - losses;
    let decision = 'hold';
    if (
      net >= plan.criteria.minNetGains &&
      improvedTasks >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      sPass > 0 &&
      tPass > 0 &&
      treatment.usd / tPass <= (stock.usd / sPass) * plan.criteria.maxCostPerPassRatio &&
      ctrlFp === 0 &&
      ctrlLosses === 0
    ) {
      decision = 'advance';
    } else if (net < 0 && losses > validGains) {
      decision = 'retire';
    }

    byModel[model] = {
      decision,
      finding: `${model}: stock=${stockSum.pass} (hook=${stockSum.crossFileHookClean}, roundtrip=${stockSum.overrideRoundtripClean}, durable=${stockSum.durableCheckpointClean}, ctrl=${stockSum.controlsRepaired}, rec=${stockSum.recoveredChecksTotal}, lostF0=${stockSum.lostF0ChecksTotal}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs deltaParity=${treatSum.pass} (hook=${treatSum.crossFileHookClean}, roundtrip=${treatSum.overrideRoundtripClean}, durable=${treatSum.durableCheckpointClean}, ctrl=${treatSum.controlsRepaired}, rec=${treatSum.recoveredChecksTotal}, lostF0=${treatSum.lostF0ChecksTotal}, trig=${treatSum.targetTriggers}, validGains=${validGains}, improvedTasks=${improvedTasks}, losses=${losses}, ctrlFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Wire pre-repair -> post-repair snapshot delta parity check into runtime after confirming 0/160 archive FP.'
          : 'Keep snapshot delta parity unwired on this model profile; refine precision or rely on pre-delivery workspace cross-checks.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 35 / Trial 3A Pre-Repair Snapshot Delta Parity (${episodes.length} episodes, repeats=${plan.repeats}, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalCells} vs deltaParity=${totalTreatPass}/${totalCells}.`,
    next: 'Evaluate promotion eligibility against advance criteria, 0% control FP, and 0/160 real-archive FP.',
  };

  summarize(plan, result);
  return result;
}

if (import.meta.main) {
  const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const result = analyze(episodes);
  writeFileSync(join(trialDir, 'result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(result, null, 2));
}
