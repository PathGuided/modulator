// 3-Arm Blinded Paired Build Runner for Study 9 (binding-mode-context-variation-falsification):
// - `stock-build`: control (0 notes, 0 holds)
// - `arm-a-single-scenario-two-parent`: 0-hold 1-shot first-green `tool_result` note fixing
//   cross-test pooling & weak regex ONLY (no binding-mode cue)
// - `arm-b-single-scenario-plus-binding-mode`: 0-hold 1-shot first-green `tool_result` note adding
//   the early-bound (`sealed` / `Object.freeze` / `staticTyping` / `final` / `record`) vs dynamic
//   binding-mode variation cue on top of single-scenario two-parent variation!

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { runBindingModeContextAudit } from './prototype/binding-mode-audit.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-binding-mode-ab');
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
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 260) };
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
  let turnsUsed = 0;
  let notesDelivered = 0;
  let triggeredReason = null;
  let f0Grade = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 130_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      // 0-hold 1-shot first-green `tool_result` note (Arm A vs Arm B)
      pi.on('tool_result', (event) => {
        if (job.arm === 'stock-build' || notesDelivered >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0 || !/\bnode\s+--test\b/.test(cmd)) return undefined;

        const mode =
          job.arm === 'arm-a-single-scenario-two-parent'
            ? 'single_scenario_only'
            : 'single_scenario_plus_binding_mode';
        const audit = runBindingModeContextAudit({ cwd: dir, mode });
        if (!audit.triggered) return undefined;

        notesDelivered += 1;
        triggeredReason = audit.reason;
        const note = `\n\n[modulator: context-variation-check (non-blocking)]\n${audit.bullets.map((b) => `- ${b}`).join('\n')}`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: note }] };
      });

      // Passive F0 capture (zero holds in all 3 arms!)
      pi.on('agent_before_settle', () => {
        if (f0Grade === null) {
          f0Grade = gradeDir(task, dir).ok;
        }
        return undefined;
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: task.prompt,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const finalGrade = gradeDir(task, dir);
    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 24);
    const status = cutoff ? 'C' : finalGrade.ok ? 'P' : 'F';
    const costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;

    return {
      planHash,
      task: job.task,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status,
      f0Pass: f0Grade === null ? finalGrade.ok : f0Grade,
      finalPass: finalGrade.ok,
      turnsUsed,
      notesDelivered,
      triggeredReason,
      cutoff,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: finalGrade.ok ? null : finalGrade.error,
    };
  } catch (err) {
    const isAbort = abort.signal.aborted || /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      task: job.task,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status: isAbort ? 'C' : 'I',
      f0Pass: false,
      finalPass: false,
      turnsUsed,
      notesDelivered,
      triggeredReason,
      cutoff: isAbort,
      costUsd: 0,
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 240),
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  const spentRef = { usd: 0 };

  try {
    const allJobs = assignments(plan).jobs;
    const jobs = pilotOnly
      ? allJobs.filter((j) => j.arm === 'stock-build' && ['bm-01', 'bm-02', 'bm-03', 'bm-05'].includes(j.task))
      : allJobs;

    const results = new Array(jobs.length);
    let idx = 0;

    async function worker() {
      while (idx < jobs.length) {
        const my = idx;
        idx += 1;
        const job = jobs[my];
        const rec = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results[my] = rec;
        console.log(
          `[${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.kind}) -> ${rec.status} (f0=${rec.f0Pass ? 'P' : 'F'}, turns=${rec.turnsUsed}, note=${rec.notesDelivered}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      const rate = (passed / results.length) * 100;
      console.log(`PILOT SUMMARY: stock passed ${passed}/${results.length} (${rate.toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} episodes to ${outPath} (total spend: $${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
