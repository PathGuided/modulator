// Blinded Paired Executable Runner for Study 38 (`post-panic-operator-sibling-sweep`)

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
  createPanicOperatorSweepTracker,
  detectRuntimePanicInOutput,
} from './prototype/panic-operator-sweep.mjs';
import { TASKS_38 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialIdx = process.argv.indexOf('--trial');
const trialName = trialIdx >= 0 && process.argv[trialIdx + 1]
  ? process.argv[trialIdx + 1]
  : 'brownfield-post-panic-operator-sweep';
const trialDir = join(here, 'trials', trialName);
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_38.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

function parseSteps(out = '') {
  const m = /ORACLE_STEPS=([01]{6})/.exec(String(out));
  if (!m) return null;
  return [...m[1]].map((c) => c === '1');
}

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS38', './...'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 25_000,
      });
      const steps = parseSteps(out) ?? [true, true, true, true, true, true];
      const checksPassed = steps.filter(Boolean).length;
      return { ok: checksPassed === 6, checksPassed, error: null };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseSteps(combined);
      return {
        ok: false,
        checksPassed: steps ? steps.filter(Boolean).length : 0,
        error: combined.trim().slice(0, 260),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s38.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s38.py'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
      });
      const steps = parseSteps(out) ?? [true, true, true, true, true, true];
      const checksPassed = steps.filter(Boolean).length;
      return { ok: checksPassed === 6, checksPassed, error: null };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseSteps(combined);
      return {
        ok: false,
        checksPassed: steps ? steps.filter(Boolean).length : 0,
        error: combined.trim().slice(0, 260),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s38.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s38.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 15_000,
    });
    const steps = parseSteps(out) ?? [true, true, true, true, true, true];
    const checksPassed = steps.filter(Boolean).length;
    return { ok: checksPassed === 6, checksPassed, error: null };
  } catch (err) {
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
    const steps = parseSteps(combined);
    return {
      ok: false,
      checksPassed: steps ? steps.filter(Boolean).length : 0,
      error: combined.trim().slice(0, 260),
    };
  } finally {
    rmSync(op, { force: true });
  }
}

async function runPool(items, worker, limit = 8) {
  const out = new Array(items.length);
  let next = 0;
  let failure = null;
  async function lane() {
    while (!failure) {
      const idx = next++;
      if (idx >= items.length) return;
      try {
        out[idx] = await worker(items[idx], idx);
      } catch (err) {
        failure ??= err;
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  if (failure) throw failure;
  return out;
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.baseFiles, 'ws-s38-');
  // Seed pre-existing modified production files (matching the real brownfield scenario where
  // the builder already wrote the earlier production code before running tests).
  const tracker = createPanicOperatorSweepTracker();
  for (const rel of task.seededModifiedProdFiles ?? []) {
    tracker.recordModifiedFile(rel);
  }

  const startMs = Date.now();
  let turnsUsed = 0;
  let sweepTriggered = false;
  const isTreatment = job.arm === 'post-panic-operator-sibling-sweep';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 145_000);
  const pendingCalls = new Map();

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      pi.on('tool_call', (event) => {
        const tool = String(event.toolName ?? '').toLowerCase();
        const input = event.input ?? {};
        let preText = '';
        if ((tool === 'edit' || tool === 'write') && input.path) {
          const abs = join(dir, String(input.path));
          if (existsSync(abs)) {
            try {
              preText = readFileSync(abs, 'utf8');
            } catch {}
          }
        }
        pendingCalls.set(event.toolCallId, { tool, input, preText });
        return undefined;
      });

      pi.on('tool_result', (event) => {
        const saved = pendingCalls.get(event.toolCallId);
        pendingCalls.delete(event.toolCallId);
        const tool = String(saved?.tool ?? event.toolName ?? '').toLowerCase();
        const input = saved?.input ?? event.input ?? {};
        const text = Array.isArray(event.content)
          ? event.content.map((c) => c?.text ?? '').join('\n')
          : String(event.content ?? '');

        if (tool === 'bash') {
          const exitCode = event.details?.exitCode ?? (event.isError ? 1 : 0);
          const effectiveExit =
            exitCode !== 0 || event.isError || detectRuntimePanicInOutput(text) !== null ? 1 : 0;
          tracker.observeCommandResult({ output: text, exitCode: effectiveExit, turn: turnsUsed });
          return undefined;
        }

        if ((tool === 'edit' || tool === 'write') && !event.isError) {
          const filePath = String(input.path ?? '');
          const abs = filePath ? join(dir, filePath) : '';
          const preText = String(saved?.preText ?? '');
          let postText = '';
          if (abs && existsSync(abs)) {
            try {
              postText = readFileSync(abs, 'utf8');
            } catch {}
          }
          const preLines = preText.split(/\r?\n/);
          const postLines = postText.split(/\r?\n/);
          const postSet = new Set(postLines);
          const preSet = new Set(preLines);
          const removed = preLines.filter((l) => !postSet.has(l)).join('\n');
          const added = postLines.filter((l) => !preSet.has(l)).join('\n');

          const res = tracker.observeEdit({
            filePath,
            oldText: removed || String(input.oldText ?? ''),
            newText: added || String(input.newText ?? ''),
            cwd: dir,
            turn: turnsUsed,
          });
          if (isTreatment && res?.triggered) {
            sweepTriggered = true;
            return {
              content: [
                ...(Array.isArray(event.content) ? event.content : [{ type: 'text', text }]),
                { type: 'text', text: `\n${res.note}` },
              ],
            };
          }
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

    const costUsd = res.usage?.spend_usd;
    if (!Number.isFinite(costUsd) || costUsd < 0) throw new Error('Unknown session cost');
    spentRef.usd += costUsd;

    let status = 'F';
    let checksPassed = 0;
    let error = null;
    if (abort.signal.aborted || turnsUsed > 24 || res.error === 'aborted') {
      status = 'C';
      error = 'Session cut off';
    } else if (res.error) {
      status = 'I';
      error = String(res.error).slice(0, 200);
    } else {
      const g = gradeWorkspace(task, dir);
      status = g.ok ? 'P' : 'F';
      checksPassed = g.checksPassed;
      error = g.error;
    }

    return {
      planHash,
      date,
      order: job.order,
      blindId: job.blindId,
      model: job.model,
      task: job.task,
      kind: task.kind,
      repeat: job.repeat,
      arm: job.arm,
      status,
      checksPassed,
      sweepTriggered,
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  const allJobs = assignments(plan).jobs;
  const jobs = pilotOnly
    ? allJobs.filter((j) => j.repeat === 1 && (j.task === plan.tasks[0] || j.task === plan.tasks[6]))
    : allJobs;
  const spentRef = { usd: 0 };

  try {
    console.log(`Running Study 38 (${jobs.length} episodes, concurrency=${concurrency}, budget=$${plan.budgetUsd})`);
    const results = await runPool(
      jobs,
      async (job, idx) => {
        const ep = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log(
          `[${idx + 1}/${jobs.length}] ${ep.model} ${ep.task} r${ep.repeat} ${ep.arm} -> ${ep.status} (${ep.checksPassed}/6) sweep=${ep.sweepTriggered} t=${ep.turnsUsed} $${ep.costUsd.toFixed(4)}`,
        );
        return ep;
      },
      concurrency,
    );

    if (!pilotOnly) {
      const outPath = join(trialDir, 'episodes.jsonl');
      writeFileSync(outPath, results.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      console.log(`Wrote ${results.length} episodes to ${outPath} (total=$${spentRef.usd.toFixed(5)})`);
    }
  } finally {
    await close?.();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
