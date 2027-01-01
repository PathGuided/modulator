// Analyzer for Study 34 (`displaced-hook-and-durable-roundtrip-parity`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_34 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-displaced-hook-and-durable-parity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

export function analyze(episodes) {
  const { planHash, date } = episodes[0] ?? {};
  const tasks = new Map(TASKS_34.map((task) => [task.id, task]));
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
    for (let i = 0; i < stock.marks.length; i++) {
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
      const hookRows = rows.filter((r) => r.kind === 'displaced_hook');
      const rtRows = rows.filter((r) => r.kind === 'roundtrip_persistence');
      const durRows = rows.filter((r) => r.kind === 'durable_checkpoint');
      const ctrls = rows.filter((r) => r.kind === 'control');
      const totalLostChecks = rows.reduce((s, r) => s + r.lostChecks, 0);
      const totalRecoveredChecks = rows.reduce((s, r) => s + r.recoveredChecks, 0);
      return {
        pass: `${pass}/${rows.length}`,
        displacedHookClean: `${hookRows.filter((r) => r.status === 'P').length}/${hookRows.length}`,
        roundtripPersistenceClean: `${rtRows.filter((r) => r.status === 'P').length}/${rtRows.length}`,
        durableCheckpointClean: `${durRows.filter((r) => r.status === 'P').length}/${durRows.length}`,
        controlsRepaired: `${ctrls.filter((r) => r.status === 'P').length}/${ctrls.length}`,
        recoveredChecksTotal: totalRecoveredChecks,
        lostF0ChecksTotal: totalLostChecks,
        controlFalsePrompts: `${ctrls.filter((r) => r.auditTriggered).length}/${ctrls.length}`,
        totalTurns: rows.reduce((s, r) => s + r.turnsUsed, 0),
        usd: Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6)),
      };
    };

    const stockSum = summarizeArm(stockRows);
    const treatSum = summarizeArm(treatRows);
    breakdown[model] = {
      stock: stockSum,
      'displaced-hook-and-durable-roundtrip-parity': treatSum,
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
      finding: `${model}: stock=${stockSum.pass} (hook=${stockSum.displacedHookClean}, roundtrip=${stockSum.roundtripPersistenceClean}, durable=${stockSum.durableCheckpointClean}, ctrl=${stockSum.controlsRepaired}, rec=${stockSum.recoveredChecksTotal}, lostF0=${stockSum.lostF0ChecksTotal}, $${stockSum.usd.toFixed(5)}, ${stockSum.totalTurns}t) vs parity=${treatSum.pass} (hook=${treatSum.displacedHookClean}, roundtrip=${treatSum.roundtripPersistenceClean}, durable=${treatSum.durableCheckpointClean}, ctrl=${treatSum.controlsRepaired}, rec=${treatSum.recoveredChecksTotal}, lostF0=${treatSum.lostF0ChecksTotal}, validGains=${validGains}, improvedTasks=${improvedTasks}, losses=${losses}, ctrlFP=${ctrlFp}, $${treatSum.usd.toFixed(5)}, ${treatSum.totalTurns}t).`,
      next:
        decision === 'advance'
          ? 'Promote fixture-independent composition, serialization round-trip, and durable checkpoint parity checks to runtime profile after verifying 0% archive FP.'
          : 'Keep in research on this model profile; refine structural specificity before runtime enablement.',
    };
  }

  const result = {
    planHash,
    date,
    scores,
    byModel,
    breakdown,
    finding: `Study 34 Displaced-Hook Composition, Serialization Round-Trip & Durable Checkpoint Parity (${episodes.length} episodes, repeats=${plan.repeats}, $${totalSpend.toFixed(5)}): stock=${totalStockPass}/${totalCells} vs parity=${totalTreatPass}/${totalCells}.`,
    next: 'Promote profile-scoped winners clearing advance and 127-patch 0% archive FP check.',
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
