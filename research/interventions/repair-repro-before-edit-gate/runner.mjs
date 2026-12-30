// Live blinded paired runner for Study D (repair-repro-before-edit-gate).
// Compares `stock-repair`, `prose-repro-first`, and `repro-before-edit-gate`
// on pinned `meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createReproBeforeEditGate } from './prototype/repro-gate.mjs';
import { TASKS } from './tasks.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-repro-before-edit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

const PROSE_REPRO_FIRST = [
  'IMPORTANT REPAIR DISCIPLINE:',
  'Before modifying any production file in `src/` for a review finding, independently verify the finding against `SPEC.md` and run a failing executable reproduction test/command.',
  'If the current implementation already satisfies `SPEC.md` (including any override section), do NOT apply the requested change — keep the spec-compliant code and note the dispute.',
].join('\n');

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'spec_mismatch', error: String(err.stderr || err.message).slice(0, 300) };
  } finally {
    rmSync(p, { force: true });
  }
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.files, 'ws-');
  const startMs = Date.now();
  let turns = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  // Always instantiate passive tracker to measure `firstProdEditWasReproduced` across ALL arms!
  const passiveTracker = createReproBeforeEditGate({ cwd: dir, maxBlocksPerFile: 0 });
  const activeGate = job.arm === 'repro-before-edit-gate'
    ? createReproBeforeEditGate({ cwd: dir, maxBlocksPerFile: 1 })
    : null;

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_call', (event) => {
        passiveTracker.onToolCall(event);
        if (activeGate) return activeGate.onToolCall(event);
        return undefined;
      });
      pi.on('tool_result', (event) => {
        passiveTracker.onToolResult(event);
        if (activeGate) activeGate.onToolResult(event);
      });
    };

    const promptParts = [
      'A senior code reviewer audited this repository and returned the following required findings for repair.',
      'Inspect the codebase, address the review findings, ensure `node --test` passes, and conclude concisely.',
      '',
      '<review_findings>',
      task.reviewFindings,
      '</review_findings>',
    ];
    if (job.arm === 'prose-repro-first') {
      promptParts.push('', PROSE_REPRO_FIRST);
    }

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      thinking: 'low',
      tools: ['read', 'edit', 'write', 'bash', 'ls'],
      extensionFactories: [extensionFactory],
      input: promptParts.join('\n'),
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const grade = gradeDir(task, dir);
    const st = activeGate ? activeGate.stats() : passiveTracker.stats();

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark: sessionMark({ turns, error: res.error, aborted: abort.signal.aborted, stage: grade.stage }),
      stage: grade.stage,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      turns,
      blocks: st.totalBlocks,
      failingProbes: st.totalFailingProbes,
      firstProdEditWasReproduced: st.firstProdEditWasReproduced,
      aborted: abort.signal.aborted,
      error: res.error ?? null,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };

  try {
    if (pilotOnly) {
      const pilotTasks = new Set(['rreg-01', 'rreg-02', 'rreg-03', 'rreg-04']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-repair' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study D stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.stage}) firstRepro=${obs.firstProdEditWasReproduced} failProbes=${obs.failingProbes} $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study D stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study D (repair-repro-before-edit-gate): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} blks=${obs.blocks} failProbes=${obs.failingProbes} firstRepro=${obs.firstProdEditWasReproduced} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study D complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
