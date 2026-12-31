// Blinded Paired Executable Runner for Study 22 (`container-gate-and-inheritance-invalidation-audit`, 32 episodes)
// Live `tool_result` first-green hook (max 1 delivery, 0 finish holds!) across Python 3, Node ESM, and Go workspaces.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectContainerGateAndInheritanceInvalidation } from './prototype/container-inheritance-audit.mjs';
import { TASKS_22 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-container-inheritance-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_22.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 6);

function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    writeFileSync(op, task.oracleCode, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(op, { force: true });
    }
  }
  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s22.py');
    writeFileSync(op, task.oracleCode, 'utf8');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      execFileSync('python3', ['__oracle_s22.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(op, { force: true });
    }
  }
  const op = join(dir, '__oracle_s22.mjs');
  writeFileSync(op, task.oracleCode, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    execFileSync(process.execPath, ['__oracle_s22.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(op, { force: true });
  }
}

function checkDiscriminatingTestAuthored(task, finalDir) {
  if (task.kind === 'control') return false;
  const probeDir = materializeF0(task);
  try {
    const statusOut = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: finalDir, encoding: 'utf8' });
    const changed = statusOut
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.slice(3).trim())
      .filter((p) => /(?:^|\/)tests?\/|(?:_test|\.test)\.(?:go|mjs|py)$/i.test(p));
    if (changed.length === 0) return false;
    for (const rel of changed) {
      const src = join(finalDir, rel);
      const dst = join(probeDir, rel);
      if (!existsSync(src)) continue;
      mkdirSync(dirname(dst), { recursive: true });
      writeFileSync(dst, readFileSync(src, 'utf8'), 'utf8');
    }
    try {
      if (task.lang === 'go') {
        execFileSync('go', ['test', './...'], { cwd: probeDir, stdio: 'pipe', timeout: 20_000 });
      } else if (task.lang === 'python') {
        execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: probeDir, stdio: 'pipe', timeout: 15_000 });
      } else {
        execFileSync(process.execPath, ['--test'], { cwd: probeDir, stdio: 'pipe', timeout: 15_000 });
      }
      return false;
    } catch {
      return true;
    }
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
}

export function gradeSession(res, cutoff, task, dir) {
  if (cutoff || res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted') {
    return { status: 'C', discriminatingTest: false, error: 'Session aborted' };
  }
  if (res.error) {
    return { status: 'I', discriminatingTest: false, error: 'Session failed' };
  }
  const grade = gradeWorkspace(task, dir);
  return {
    status: grade.ok ? 'P' : 'F',
    discriminatingTest: grade.ok && checkDiscriminatingTestAuthored(task, dir),
    error: grade.ok ? null : grade.error,
  };
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeF0(task);
  const startMs = Date.now();
  let costUsd = 0;
  let turnsUsed = 0;
  let notesDelivered = 0;
  let auditTriggered = false;
  let firedTriggers = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 145_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      pi.on('tool_result', (event) => {
        if (job.arm !== 'container-gate-and-inheritance-invalidation-audit' || notesDelivered >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:go\s+test|node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;

        const livePatch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
        const det = detectContainerGateAndInheritanceInvalidation({ patchText: livePatch, cwd: dir });
        if (!det.triggered) return undefined;

        notesDelivered += 1;
        auditTriggered = true;
        firedTriggers = det.triggers;
        const content = Array.isArray(event.content) ? [...event.content] : [{ type: 'text', text: String(event.content ?? '') }];
        content.push({ type: 'text', text: `\n\n${det.primaryBullet}` });
        return { content };
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: task.reviewPrompt,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;
    const outcome = gradeSession(res, abort.signal.aborted || turnsUsed > 24, task, dir);

    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      auditTriggered,
      triggers: firedTriggers,
      ...outcome,
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
    };
  } catch (err) {
    const isAbort = abort.signal.aborted || /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      auditTriggered,
      triggers: firedTriggers,
      discriminatingTest: false,
      status: isAbort ? 'C' : 'I',
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 220),
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runPool(jobs, worker) {
  const results = new Array(jobs.length);
  let nextIdx = 0;
  async function loop() {
    while (nextIdx < jobs.length) {
      const idx = nextIdx++;
      results[idx] = await worker(jobs[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, loop));
  return results;
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  const spentRef = { usd: 0 };

  try {
    if (pilotOnly) {
      const pilotTasks = [
        's22-py-cyclic-container-gate',
        's22-js-module-const-gate',
        's22-py-mro-daemon-invalidation',
        's22-js-proto-watch-invalidation',
      ];
      const pilotJobs = pilotTasks.flatMap((t) => [
        { task: t, model: 'deepseek/deepseek-flash', arm: 'stock', repeat: 0 },
        { task: t, model: 'meta/muse-ember-1.1', arm: 'stock', repeat: 0 },
      ]);
      const rows = await runPool(pilotJobs, async (job) => {
        const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log(`[PILOT 22] ${r.model} | ${r.task} -> ${r.status} (disc=${r.discriminatingTest}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`);
        return r;
      });
      const passed = rows.filter((r) => r.status === 'P').length;
      console.log(`Study 22 Pilot Stock Summary: ${passed}/${rows.length} (${((passed / rows.length) * 100).toFixed(1)}%) | spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const allJobs = assignments(plan).jobs;
    console.log(`Running Study 22 paired trial: ${allJobs.length} episodes (concurrency=${concurrency}, budget=$${plan.budgetUsd})`);
    const rows = await runPool(allJobs, async (job, idx) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(
        `[${String(idx + 1).padStart(2, '0')}/${allJobs.length}] ${r.model} | ${r.arm} | ${r.task} -> ${r.status} (trig=${r.auditTriggered}, disc=${r.discriminatingTest}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
      );
      return r;
    });

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Wrote ${rows.length} episodes to ${outPath} | totalSpend=$${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

if (import.meta.main) main().catch((err) => {
  console.error(err);
  process.exit(1);
});
