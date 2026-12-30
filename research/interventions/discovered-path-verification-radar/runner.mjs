// Live blinded paired runner for Study E (discovered-path-verification-radar).
// Compares `stock-build`, `prose-broad-verification`, and `path-radar-hold`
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
import { createDiscoveredPathRadar } from './prototype/path-radar.mjs';
import { TASKS } from './tasks.mjs';
import { sessionMark } from './scoring.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-discovered-path-radar');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

const PROSE_BROAD_HOLD = [
  '[modulator: verification-check] Before concluding, make sure you have checked all packages in the repository against SPEC.md and run the full test suite (`node --test`).',
].join('\n');

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'sibling_mismatch', error: String(err.stderr || err.message).slice(0, 300) };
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
  let holds = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);
  const radar = createDiscoveredPathRadar({ cwd: dir });

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_call', (event) => radar.onToolCall(event));
      pi.on('tool_result', (event) => radar.onToolResult(event));
      if (job.arm === 'prose-broad-verification' || job.arm === 'path-radar-hold') {
        pi.on('agent_before_settle', async (event) => {
          if (holds >= 1) return undefined;
          const entries = Array.isArray(event?.entries) ? event.entries : [];
          if (job.arm === 'prose-broad-verification') {
            holds += 1;
            return {
              entries: [
                ...entries,
                { type: 'custom_message', customType: 'modulator-finish-refusal', content: PROSE_BROAD_HOLD, display: false },
              ],
              continue: true,
            };
          }
          const msg = radar.formatUnverifiedScopeHold();
          if (msg) {
            holds += 1;
            return {
              entries: [
                ...entries,
                { type: 'custom_message', customType: 'modulator-finish-refusal', content: msg, display: false },
              ],
              continue: true,
            };
          }
          return undefined;
        });
      }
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
    const grade = gradeDir(task, dir);
    const gaps = radar.computeUnverifiedGaps();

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
      holds,
      unverifiedSiblingsAtEnd: gaps.unverifiedSiblings.length,
      fullSuiteRuns: gaps.fullSuiteRuns,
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
      const pilotTasks = new Set(['dpvr-01', 'dpvr-02', 'dpvr-03', 'dpvr-04']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-build' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study E stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.stage}) unvSib=${obs.unverifiedSiblingsAtEnd} fullRuns=${obs.fullSuiteRuns} $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study E stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study E (discovered-path-verification-radar): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} holds=${obs.holds} unvSib=${obs.unverifiedSiblingsAtEnd} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study E complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
