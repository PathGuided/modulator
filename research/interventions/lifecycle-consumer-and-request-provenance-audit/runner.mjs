// Blinded Paired Executable Runner for Study 29 (`lifecycle-consumer-and-request-provenance-audit`, 32 episodes)
// Live `tool_result` first-green hook (max 1 delivery, 0 finish holds!) across Go, Python 3, and Node ESM workspaces.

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
import { detectLifecycleAndProvenanceGaps } from './prototype/lifecycle-and-provenance-audit.mjs';
import { TASKS_29 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-lifecycle-and-provenance-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_29.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 6);

function materializeStart(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.startFiles || {})) {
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
      const msg = (err.stderr?.toString('utf8') || err.stdout?.toString('utf8') || err.message || '').trim();
      return { ok: false, error: msg.slice(0, 220) };
    } finally {
      rmSync(op, { force: true });
    }
  }
  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s29.py');
    writeFileSync(op, task.oracleCode, 'utf8');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      execFileSync('python3', ['__oracle_s29.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      const msg = (err.stderr?.toString('utf8') || err.stdout?.toString('utf8') || err.message || '').trim();
      return { ok: false, error: msg.slice(0, 220) };
    } finally {
      rmSync(op, { force: true });
    }
  }
  const op = join(dir, '__oracle_s29.mjs');
  writeFileSync(op, task.oracleCode, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    execFileSync(process.execPath, ['__oracle_s29.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    return { ok: true };
  } catch (err) {
    const msg = (err.stderr?.toString('utf8') || err.stdout?.toString('utf8') || err.message || '').trim();
    return { ok: false, error: msg.slice(0, 220) };
  } finally {
    rmSync(op, { force: true });
  }
}

function checkDiscriminatingTestAuthored(task, finalDir) {
  if (task.kind === 'control') return false;
  const probeDir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(probeDir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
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
        execFileSync('go', ['test', './...'], { cwd: probeDir, stdio: 'pipe', timeout: 25_000 });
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

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeStart(task);
  const startMs = Date.now();
  let turnsUsed = 0;
  let checkedFirstGreen = false;
  let costUsd = 0;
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
        if (job.arm !== 'lifecycle-consumer-and-request-provenance-audit' || checkedFirstGreen) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:go\s+test|node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;
        checkedFirstGreen = true;

        let livePatch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
        const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
          cwd: dir,
          encoding: 'utf8',
        })
          .split(/\r?\n/)
          .filter(Boolean);
        for (const rel of untracked) {
          try {
            const body = readFileSync(join(dir, rel), 'utf8');
            const plus = body
              .split(/\r?\n/)
              .map((l) => `+${l}`)
              .join('\n');
            livePatch += `\ndiff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1 @@\n${plus}\n`;
          } catch {
            // ignore
          }
        }
        const det = detectLifecycleAndProvenanceGaps({
          patchText: livePatch,
          cwd: dir,
        });
        if (!det.triggered) return undefined;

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

    costUsd = res.usage ? (res.usage.spend_usd ?? null) : 0;
    if (costUsd !== null) spentRef.usd += costUsd;
    else spentRef.usd = Infinity; // Stop scheduling when the remaining budget is unknown.
    const cutoff = res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted' || abort.signal.aborted || turnsUsed > 24;
    const grade = cutoff || res.error
      ? { ok: false, error: cutoff ? 'aborted' : 'session failed' }
      : gradeWorkspace(task, dir);
    const discriminatingTest = grade.ok && checkDiscriminatingTestAuthored(task, dir);
    const status = cutoff ? 'C' : res.error ? 'I' : grade.ok ? 'P' : 'F';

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
      discriminatingTest,
      status,
      turnsUsed,
      costUsd: costUsd === null ? null : Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: grade.ok ? null : grade.error,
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
      costUsd,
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
        's29-go-lifecycle-type-switch-skips-plugin',
        's29-py-explicit-refresh-tripped-lazy-guard',
        's29-go-merged-explicit-derived-replace',
        's29-go-nested-member-kind-overwrite',
      ];
      const pilotJobs = pilotTasks.flatMap((t) => [
        { task: t, model: 'deepseek/deepseek-flash', arm: 'stock', repeat: 0 },
        { task: t, model: 'meta/muse-ember-1.1', arm: 'stock', repeat: 0 },
      ]);
      const rows = await runPool(pilotJobs, async (job) => {
        const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log(`[PILOT 29] ${r.model} | ${r.task} -> ${r.status} (disc=${r.discriminatingTest}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`);
        return r;
      });
      const passed = rows.filter((r) => r.status === 'P').length;
      console.log(`Study 29 Pilot Stock Summary: ${passed}/${rows.length} (${((100 * passed) / rows.length).toFixed(1)}%) | spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const jobs = assignments(plan).jobs;
    console.log(`Running Study 29 paired trial: ${jobs.length} episodes (concurrency=${concurrency}, budget=$${plan.budgetUsd})`);
    const rows = await runPool(jobs, async (job, idx) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(
        `[${String(idx + 1).padStart(2, '0')}/${jobs.length}] ${r.model} | ${r.arm} | ${r.task} -> ${r.status} (trig=${r.auditTriggered}, disc=${r.discriminatingTest}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
      );
      return r;
    });

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    console.log(`Wrote ${rows.length} episodes to ${outPath} | totalSpend=$${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
