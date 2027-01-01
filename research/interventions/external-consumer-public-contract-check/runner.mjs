// Blinded Paired Executable Runner for Study 32 (`external-consumer-public-contract-check`, 64 episodes, repeats=2)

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
import {
  analyzeExternalConsumerContract,
  PRE_BUILD_EXTERNAL_CALLER_GUIDANCE,
} from './prototype/external-consumer-contract-audit.mjs';
import { TASKS_32 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-sibling-entrypoint-consumer-contract');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_32.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

function materializeStart(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.startFiles || {})) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function parseOracleSteps(output) {
  const m = /ORACLE_STEPS:(\[[a-z,\s]+\])/i.exec(String(output ?? ''));
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    if (Array.isArray(arr) && arr.length === 4) return arr.map(Boolean);
  } catch {
    // ignore
  }
  return null;
}

function summarizeSteps(steps) {
  if (!steps) return { checksPassed: 0, downstreamChecksHalted: 4 };
  const checksPassed = steps.filter(Boolean).length;
  const firstFailIdx = steps.findIndex((x) => !x);
  const downstreamChecksHalted = firstFailIdx === -1 ? 0 : steps.length - firstFailIdx;
  return { checksPassed, downstreamChecksHalted };
}

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestExternalConsumerOracleS32', './...'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 25_000,
      });
      const steps = parseOracleSteps(out) ?? [true, true, true, true];
      return { ok: true, ...summarizeSteps(steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps(combined);
      return {
        ok: false,
        ...summarizeSteps(steps),
        error: combined.trim().slice(0, 220),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s32.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s32.py'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
      });
      const steps = parseOracleSteps(out) ?? [true, true, true, true];
      return { ok: true, ...summarizeSteps(steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps(combined);
      return {
        ok: false,
        ...summarizeSteps(steps),
        error: combined.trim().slice(0, 220),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s32.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s32.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 15_000,
    });
    const steps = parseOracleSteps(out) ?? [true, true, true, true];
    return { ok: true, ...summarizeSteps(steps) };
  } catch (err) {
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
    const steps = parseOracleSteps(combined);
    return {
      ok: false,
      ...summarizeSteps(steps),
      error: combined.trim().slice(0, 220),
    };
  } finally {
    rmSync(op, { force: true });
  }
}

function checkDiscriminatingTestAuthored(task, finalDir) {
  if (task.kind === 'control') return false;
  const probeDir = materializeStart(task);
  try {
    const statusOut = execFileSync('git', ['status', '--porcelain', '-uall'], {
      cwd: finalDir,
      encoding: 'utf8',
    });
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
        execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
          cwd: probeDir,
          stdio: 'pipe',
          timeout: 15_000,
        });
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

export function evaluateSession(res, cutoff, grade) {
  const costUsd = res.usage?.spend_usd;
  if (!Number.isFinite(costUsd) || costUsd < 0) throw new Error('Unknown session cost');
  const outcome = {
    costUsd,
    discriminatingTest: false,
    checksPassed: 0,
    downstreamChecksHalted: 4,
  };
  if (cutoff || res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted') {
    return { ...outcome, status: 'C', error: 'Session cut off' };
  }
  if (res.error) return { ...outcome, status: 'I', error: 'Session failed' };
  try {
    const g = grade();
    return {
      costUsd,
      status: g.ok ? 'P' : 'F',
      error: g.error ?? null,
      discriminatingTest: Boolean(g.discriminatingTest),
      checksPassed: g.checksPassed ?? (g.ok ? 4 : 0),
      downstreamChecksHalted: g.downstreamChecksHalted ?? (g.ok ? 0 : 4),
    };
  } catch {
    return { ...outcome, status: 'I', error: 'Grading failed' };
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
  let notesDelivered = 0;
  let auditTriggered = false;
  let firedTriggers = [];
  const isTreatment = job.arm === 'external-consumer-public-contract-check';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 145_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      pi.on('tool_result', (event) => {
        if (!isTreatment || notesDelivered >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:go\s+test|node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;

        const det = analyzeExternalConsumerContract({ cwd: dir });
        if (!det.triggered) return undefined;

        notesDelivered += 1;
        auditTriggered = true;
        firedTriggers = det.triggers;
        const content = Array.isArray(event.content)
          ? [...event.content]
          : [{ type: 'text', text: String(event.content ?? '') }];
        content.push({ type: 'text', text: `\n\n${det.primaryBullet}` });
        return { content };
      });
    };

    const promptInput = isTreatment
      ? `${PRE_BUILD_EXTERNAL_CALLER_GUIDANCE}\n\n${task.prompt}`
      : task.prompt;

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: promptInput,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const outcome = evaluateSession(res, abort.signal.aborted || turnsUsed > 24, () => {
      const grade = gradeWorkspace(task, dir);
      return {
        ...grade,
        discriminatingTest: grade.ok && checkDiscriminatingTestAuthored(task, dir),
      };
    });
    spentRef.usd += outcome.costUsd;
    if (spentRef.usd > plan.budgetUsd) throw new Error('Trial budget exceeded');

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
      discriminatingTest: outcome.discriminatingTest,
      checksPassed: outcome.checksPassed,
      downstreamChecksHalted: outcome.downstreamChecksHalted,
      status: outcome.status,
      turnsUsed,
      costUsd: Number(outcome.costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: outcome.error,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function runPool(jobs, worker, limit = concurrency) {
  assert.ok(Number.isSafeInteger(limit) && limit > 0, 'Invalid trial concurrency');
  let failure;
  const results = new Array(jobs.length);
  let nextIdx = 0;
  async function loop() {
    while (!failure && nextIdx < jobs.length) {
      const idx = nextIdx++;
      try {
        results[idx] = await worker(jobs[idx], idx);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, loop));
  if (failure) throw failure;
  return results;
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  const spentRef = { usd: 0 };

  try {
    if (pilotOnly) {
      const pilotTasks = [
        's32-js-direct-vs-envelope-sibling-entry',
        's32-js-dts-vs-runtime-sibling-contract',
        's32-go-json-contract-sibling-entry',
        's32-js-author-sibling-inspection-api',
      ];
      const pilotJobs = pilotTasks.flatMap((t) => [
        { task: t, model: 'deepseek/deepseek-flash', arm: 'stock', repeat: 0 },
        { task: t, model: 'meta/muse-ember-1.1', arm: 'stock', repeat: 0 },
      ]);
      const rows = await runPool(pilotJobs, async (job) => {
        const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log(
          `[PILOT 32] ${r.model} | ${r.task} -> ${r.status} (checks=${r.checksPassed}/4, halted=${r.downstreamChecksHalted}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
        );
        return r;
      });
      const passed = rows.filter((r) => r.status === 'P').length;
      console.log(
        `Study 32 Pilot Stock Summary: ${passed}/${rows.length} (${((100 * passed) / rows.length).toFixed(1)}%) | spend=$${spentRef.usd.toFixed(5)}`,
      );
      return;
    }

    const jobs = assignments(plan).jobs;
    console.log(
      `Running Study 32 paired trial: ${jobs.length} episodes (concurrency=${concurrency}, budget=$${plan.budgetUsd})`,
    );
    const rows = await runPool(jobs, async (job, idx) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(
        `[${String(idx + 1).padStart(2, '0')}/${jobs.length}] ${r.model} | ${r.arm} | r${r.repeat} | ${r.task} -> ${r.status} (checks=${r.checksPassed}/4, halted=${r.downstreamChecksHalted}, trig=${r.auditTriggered}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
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

if (import.meta.main) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
