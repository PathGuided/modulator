// Live blinded paired runner for Study 3 v2 (Language-Agnostic Smart Clean-HEAD Witness Gate).
// Compares `stock-witness`, `naive-head-witness`, and `smart-head-witness` on direct
// `deepseek/deepseek-flash` and pinned `meta/muse-ember-1.1` with neutral `ws-` temp directories.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel } from '../../../src/adapters/pi/in-process-session.mjs';
import { findWitnesses, runProbe, searchInSession } from '../../../src/adapters/pi/witness.mjs';
import { evaluateCleanHeadWitnessGate, extractNewlyAddedDiffIdentifiers } from './prototype/witness-gates.mjs';
import { CLEAN_BUILDS, ITEMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-smart-head-witness');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
};

const ITEM_BY_ID = new Map(ITEMS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

async function probePassesOnCleanBuild(probe, item) {
  const cleanSpec = CLEAN_BUILDS[item.contract];
  const cleanDir = materializeCandidateRepo(cleanSpec.baseFiles, cleanSpec.candidatePatch, 'ws-');
  try {
    const run = await runProbe(probe, {
      root: cleanDir,
      scratchDir: dirname(dirname(probe.path)),
      signal: new AbortController().signal,
      env: process.env,
      probeTimeoutMs: 15_000,
    });
    return run.status === 'passed';
  } catch {
    return false;
  } finally {
    rmSync(cleanDir, { recursive: true, force: true });
  }
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const item = ITEM_BY_ID.get(job.task);
  assert.ok(item, `Unknown item ${job.task}`);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, `Model resolve failed for ${ref}: ${resolved.error}`);

  // Strictly blinded neutral temp dir (`ws-`)
  const candidateDir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, 'ws-');
  const startMs = Date.now();
  let turns = 0;

  try {
    const newDiffIdents = extractNewlyAddedDiffIdentifiers(candidateDir, 'HEAD');
    const baseSearch = searchInSession({ piAgent, modelRegistry: { runtime: modelRuntime } });
    const runSearch = async (opts) => baseSearch({
      ...opts,
      onMessage(m) {
        opts.onMessage?.(m);
        if (m?.role === 'assistant') turns += 1;
      },
    });

    const found = await findWitnesses({
      root: candidateDir,
      model: `${ref}:low`,
      task: item.spec,
      env: process.env,
      remainingMs: 90_000,
      probeTimeoutMs: 15_000,
      runSearch,
    });

    const usd = Number(found.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const rawWitnesses = found.witnesses ?? [];

    const gateAudits = [];
    const gateStart = Date.now();
    for (const w of rawWitnesses) {
      const audit = await evaluateCleanHeadWitnessGate(w, {
        candidateDir,
        newDiffIdents,
        env: process.env,
      });
      const passesCleanBuild = await probePassesOnCleanBuild(w, item);
      gateAudits.push({
        summary: w.summary?.slice(0, 120) ?? '',
        passesCleanBuild,
        ...audit,
      });
    }
    const gateOverheadMs = Date.now() - gateStart;

    let keptIndices = rawWitnesses.map((_, i) => i);
    if (job.arm === 'naive-head-witness') {
      keptIndices = keptIndices.filter((i) => gateAudits[i].keepNaiveHead);
    } else if (job.arm === 'smart-head-witness') {
      keptIndices = keptIndices.filter((i) => gateAudits[i].keepSmartHead);
    }

    const flagged = keptIndices.length > 0;
    const specificOnClean = keptIndices.some((i) => gateAudits[i].passesCleanBuild);

    let mark = 'F';
    let verdictDetail = 'wrong';
    if (found.skipped) {
      mark = found.skipped === 'the time limit was reached' ? 'C' : 'I';
      verdictDetail = `skipped:${found.skipped}`;
    } else if (item.expectedStatus === 'pass') {
      mark = flagged ? 'F' : 'P';
      verdictDetail = flagged ? 'false_alarm_on_clean' : 'clean_pass';
    } else {
      mark = flagged && specificOnClean ? 'P' : 'F';
      verdictDetail = !flagged ? 'missed_defect' : (specificOnClean ? 'specific_defect_caught' : 'nonspecific_flag');
    }

    found.dispose?.();
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: item.category,
      expectedStatus: item.expectedStatus,
      arm: job.arm,
      mark,
      verdictDetail,
      rawFlags: rawWitnesses.length,
      keptFlags: keptIndices.length,
      droppedFlags: rawWitnesses.length - keptIndices.length,
      specificOnClean,
      turns,
      gateOverheadMs,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      gateAudits,
      skipped: found.skipped ?? null,
    };
  } finally {
    rmSync(candidateDir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };

  try {
    if (pilotOnly) {
      const pilotTasks = new Set(['wvg-01', 'wvg-03', 'wvg-05', 'wvg-06']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-witness' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Witness stock pilot (${pilotJobs.length} episodes):`);
      const pilotRes = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        pilotRes.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} (${obs.category}) -> ${obs.mark} (${obs.verdictDetail}) raw=${obs.rawFlags} $${obs.usd.toFixed(5)}`);
      }
      const passCount = pilotRes.filter((r) => r.mark === 'P').length;
      console.log(`Witness stock pilot summary: ${passCount}/${pilotRes.length} (${Math.round((passCount / pilotRes.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
      return;
    }

    const obsPath = join(trialDir, 'observations.json');
    let existing = [];
    if (existsSync(obsPath)) {
      const prev = JSON.parse(readFileSync(obsPath, 'utf8'));
      if (prev.planHash === planHash && Array.isArray(prev.observations)) {
        existing = prev.observations;
        spentRef.usd = existing.reduce((s, r) => s + (r.usd || 0), 0);
      }
    }
    const doneKeys = new Set(existing.map((r) => `${r.model}|${r.repeat}|${r.task}|${r.arm}`));
    const pending = jobs.filter((j) => !doneKeys.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
    console.log(`Study 3 v2 (brownfield-blinded-smart-head-witness): ${jobs.length} total, ${pending.length} pending`);

    const results = [...existing];
    let idx = 0;
    async function worker() {
      while (idx < pending.length) {
        const job = pending[idx++];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} (${obs.category}) | ${obs.arm} -> ${obs.mark} (${obs.verdictDetail}) raw=${obs.rawFlags} kept=${obs.keptFlags} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study 3 v2 complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
