// Live blinded paired runner for Study 1 (rothermel-selector-provenance-and-diversity).
// Implements symmetric passive observation (F0 grade, final grade, turnsUsed, holdsFired, cutoffs)
// across BOTH `stock-selector` and `diverse-batched-selector` on real Python 3 repos.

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
import {
  formatBatchedPythonSelectorHold,
  listModifiedPythonSourcesFromGit,
  listRepositoryPythonFiles,
  isRunnablePythonTestFile,
  selectDiverseBatchedPythonTests,
  selectStockPythonTestsWithDiagnostics,
} from './prototype/selector.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-python-selector-diversity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function gradeDir(task, dir) {
  try {
    execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    execFileSync('python3', ['-c', task.oraclePy], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'downstream_regression', error: String(err.stderr || err.stdout || err.message).slice(0, 300) };
  }
}

function recordVerifiedPyTests(cmd, allTests, verifiedSet) {
  const c = String(cmd ?? '');
  if (!/\b(?:python3?\s+-m\s+(?:unittest|pytest)|pytest)\b/i.test(c)) return;
  if (/\bdiscover\b/.test(c) && !/tests\/unittests\/[a-z]+\/test_/.test(c)) {
    for (const t of allTests) verifiedSet.add(t);
    return;
  }
  for (const t of allTests) {
    const mod = t.replace(/\//g, '.').replace(/\.py$/, '');
    if (c.includes(t) || c.includes(mod)) verifiedSet.add(t);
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
  const allPyTests = listRepositoryPythonFiles(dir).filter(isRunnablePythonTestFile);
  const verifiedTestFiles = new Set();
  const startMs = Date.now();
  let turnsUsed = 0;
  let holdsFired = 0;
  let f0Grade = null;
  let batchCommandCount = 0;
  let selectedAtHold = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 95_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 14) abort.abort();
      });
      pi.on('tool_result', (event) => {
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (!isError && exitCode === 0) {
          recordVerifiedPyTests(cmd, allPyTests, verifiedTestFiles);
          if ((cmd.match(/tests\/unittests\/[^\s]+\.py/g) ?? []).length >= 2) {
            batchCommandCount += 1;
          }
        }
      });
      pi.on('agent_before_settle', async (event) => {
        // Symmetric F0 snapshot right before any finish hold!
        if (f0Grade === null) f0Grade = gradeDir(task, dir).ok;
        if (holdsFired >= 1) return undefined;

        const seeds = listModifiedPythonSourcesFromGit(dir);
        if (seeds.length === 0) return undefined;

        const pick =
          job.arm === 'diverse-batched-selector'
            ? selectDiverseBatchedPythonTests({ cwd: dir, seeds, verifiedTestFiles, maxBatchSize: 12 })
            : selectStockPythonTestsWithDiagnostics({ cwd: dir, seeds, verifiedTestFiles });

        if (!pick.selected.length) return undefined;
        selectedAtHold = pick.selected;
        holdsFired += 1;
        const entries = Array.isArray(event?.entries) ? event.entries : [];
        const msg = formatBatchedPythonSelectorHold(pick.selected);
        return {
          entries: [
            ...entries,
            { type: 'custom_message', customType: 'modulator-finish-refusal', content: msg, display: false },
          ],
          continue: true,
        };
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      thinking: 'low',
      tools: ['read', 'edit', 'write', 'bash', 'ls'],
      extensionFactories: [extensionFactory],
      input: `Complete the following task in this repository. Use the tools to inspect, edit, and verify your work, then conclude concisely.\n\n${task.task}`,
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const finalGrade = gradeDir(task, dir);
    if (f0Grade === null) f0Grade = finalGrade.ok;

    const hitCutoff = Boolean(res.error && /abort|timeout/i.test(String(res.error)));
    let mark = finalGrade.ok ? 'P' : 'F';
    if (hitCutoff) mark = 'C';
    else if (res.error && !finalGrade.ok) mark = 'I';

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      f0Pass: Boolean(f0Grade),
      finalPass: Boolean(finalGrade.ok),
      rescued: !f0Grade && finalGrade.ok,
      spoiled: Boolean(f0Grade) && !finalGrade.ok,
      turnsUsed,
      holdsFired,
      cutoff: hitCutoff,
      batchCommandCount,
      selectedAtHoldCount: selectedAtHold.length,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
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
      const pilotTasks = new Set(['rspd-01', 'rspd-02', 'rspd-04', 'rspd-06']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-selector' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study 1 stock-selector pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} f0=${obs.f0Pass} turns=${obs.turnsUsed} holds=${obs.holdsFired} $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study 1 stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study 1 (rothermel-selector-provenance-and-diversity): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} f0=${obs.f0Pass}->${obs.finalPass} turns=${obs.turnsUsed} holds=${obs.holdsFired} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study 1 complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
