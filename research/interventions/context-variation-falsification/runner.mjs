// Blinded paired live build runner for Study 6A (context-variation-falsification):
// Single-mechanism contrast: `stock-build` vs `arm-a-zero-hold-context-note` (0-hold non-blocking
// 1-shot `tool_result` falsification prompt on the first green `node --test` run!).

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
import { runContextVariationAudit } from './prototype/context-variation.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-context-variation');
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
    return { ok: false, error: String(err.stderr || err.message).slice(0, 260) };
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
  let notesFired = 0;
  let firstFailingAssertion = null;
  let f0Grade = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 95_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 14) abort.abort();
      });

      pi.on('tool_result', (event) => {
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        const text = Array.isArray(event.content)
          ? event.content.map((b) => b.text || '').join('\n')
          : String(event.content ?? '');

        if ((isError || exitCode !== 0) && !firstFailingAssertion && /\bnode\s+--test\b/.test(cmd)) {
          const line = text.split(/\r?\n/).find((l) => /AssertionError|not ok|Expected/i.test(l));
          if (line) firstFailingAssertion = line.trim().slice(0, 140);
        }

        if (job.arm !== 'arm-a-zero-hold-context-note' || notesFired >= 1) return undefined;
        if (isError || exitCode !== 0 || !/\bnode\s+--test\b/.test(cmd)) return undefined;

        const audit = runContextVariationAudit({ cwd: dir });
        if (!audit.triggered) return undefined;
        notesFired += 1;
        const note = `\n\n[modulator: context-variation-falsification (non-blocking)]\n${audit.bullets.map((b) => `- ${b}`).join('\n')}`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: note }] };
      });

      pi.on('agent_before_settle', async () => {
        if (f0Grade === null) f0Grade = gradeDir(task, dir).ok;
        return undefined; // Strictly 0 holds in both arms!
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      extensionFactories: [extensionFactory],
      input: task.task,
      signal: abort.signal,
    });

    const elapsedMs = Date.now() - startMs;
    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 14);
    const finalGrade = gradeDir(task, dir);
    const f0Pass = f0Grade === null ? finalGrade.ok : f0Grade;
    const mark = cutoff ? 'C' : (finalGrade.ok ? 'P' : 'F');

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      f0Pass,
      finalPass: finalGrade.ok,
      turnsUsed,
      holdsFired: 0,
      notesFired,
      firstFailingAssertion,
      cutoff,
      usd: Number(usd.toFixed(6)),
      elapsedMs,
      error: res.error ?? null,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runPool(items, limit, fn) {
  const results = [];
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

const { piAgent } = await loadHostPi();
const { modelRuntime, close } = await openModelRuntime(piAgent);
const spentRef = { usd: 0 };

try {
  if (pilotOnly) {
    const pilotTasks = ['cvf-01', 'cvf-02', 'cvf-03', 'cvf-04'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) {
        jobs.push({ model, repeat: 1, task, arm: 'stock-build' });
      }
    }
    console.log(`Study 6A stock-build pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} -> ${r.mark} f0=${r.f0Pass} turns=${r.turnsUsed} $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 6A stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 6A (context-variation-falsification): ${allJobs.length} episodes`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(
      `[${done}/${allJobs.length}] ${r.model} | ${r.task} | ${r.arm} -> ${r.mark} f0=${r.f0Pass} turns=${r.turnsUsed} notes=${r.notesFired} $${r.usd.toFixed(5)}`,
    );
    return r;
  });

  writeFileSync(
    join(trialDir, 'observations.json'),
    JSON.stringify(
      {
        planHash,
        date: new Date().toISOString().slice(0, 10),
        totalUsd: Number(spentRef.usd.toFixed(6)),
        observations,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log(`Study 6A complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
