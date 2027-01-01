// Blinded Paired Executable Runner for Study 33 (`required-vs-optional-repair-and-reversal-arbitration`, 64 episodes, repeats=2)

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
import {
  detectUnarbitratedF0Reversal,
  formatSeparatedReviewFindings,
  formatStockReviewFindings,
} from './prototype/review-reversal-arbitration.mjs';
import { TASKS_33 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-review-separation-and-reversal-arbitration');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_33.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

function parseOracleSteps6(output) {
  const m = /ORACLE_STEPS:(\[[a-z,\s]+\])/i.exec(String(output ?? ''));
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    if (Array.isArray(arr) && arr.length === 6) return arr.map(Boolean);
  } catch {
    // ignore
  }
  return null;
}

function compareAgainstF0(f0Steps, finalSteps) {
  const f0ChecksPassed = f0Steps.filter(Boolean).length;
  if (!finalSteps) {
    return {
      f0ChecksPassed,
      finalChecksPassed: 0,
      recoveredChecks: 0,
      lostChecks: f0ChecksPassed,
    };
  }
  let recoveredChecks = 0;
  let lostChecks = 0;
  for (let i = 0; i < 6; i++) {
    if (!f0Steps[i] && finalSteps[i]) recoveredChecks += 1;
    if (f0Steps[i] && !finalSteps[i]) lostChecks += 1;
  }
  return {
    f0ChecksPassed,
    finalChecksPassed: finalSteps.filter(Boolean).length,
    recoveredChecks,
    lostChecks,
  };
}

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS33', './...'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 25_000,
      });
      const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
      return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps6(combined);
      return {
        ok: false,
        steps,
        ...compareAgainstF0(task.f0ExpectedSteps, steps),
        error: combined.trim().slice(0, 220),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s33.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s33.py'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
      });
      const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
      return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps6(combined);
      return {
        ok: false,
        steps,
        ...compareAgainstF0(task.f0ExpectedSteps, steps),
        error: combined.trim().slice(0, 220),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s33.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s33.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 15_000,
    });
    const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
    return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
  } catch (err) {
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
    const steps = parseOracleSteps6(combined);
    return {
      ok: false,
      steps,
      ...compareAgainstF0(task.f0ExpectedSteps, steps),
      error: combined.trim().slice(0, 220),
    };
  } finally {
    rmSync(op, { force: true });
  }
}

export function evaluateSession(res, cutoff, grade, f0ChecksPassed = 5) {
  const costUsd = res.usage?.spend_usd;
  if (!Number.isFinite(costUsd) || costUsd < 0) throw new Error('Unknown session cost');
  const outcome = {
    costUsd,
    f0ChecksPassed,
    finalChecksPassed: 0,
    recoveredChecks: 0,
    lostChecks: f0ChecksPassed,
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
      f0ChecksPassed: g.f0ChecksPassed ?? f0ChecksPassed,
      finalChecksPassed: g.finalChecksPassed ?? (g.ok ? 6 : 0),
      recoveredChecks: g.recoveredChecks ?? 0,
      lostChecks: g.lostChecks ?? 0,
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

  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  const startMs = Date.now();
  let turnsUsed = 0;
  let notesDelivered = 0;
  let auditTriggered = false;
  let firedTriggers = [];
  const isTreatment = job.arm === 'required-vs-optional-repair-and-reversal-arbitration';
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

        const det = detectUnarbitratedF0Reversal({ cwd: dir, findings: task.findings });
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

    const reviewInput = isTreatment
      ? formatSeparatedReviewFindings(task.findings, task.reviewSummary)
      : formatStockReviewFindings(task.findings, task.reviewSummary);

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: reviewInput,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const f0ExpectedCount = task.f0ExpectedSteps.filter(Boolean).length;
    const outcome = evaluateSession(
      res,
      abort.signal.aborted || turnsUsed > 24,
      () => gradeWorkspace(task, dir),
      f0ExpectedCount,
    );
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
      f0ChecksPassed: outcome.f0ChecksPassed,
      finalChecksPassed: outcome.finalChecksPassed,
      recoveredChecks: outcome.recoveredChecks,
      lostChecks: outcome.lostChecks,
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
        's33-js-perfect-start-dryrun-exit-code',
        's33-js-mixed-repair-minor-status-reversal',
        's33-py-mixed-repair-advisory-mutation-reversal',
        's33-js-mixed-repair-key-delete-vs-null-reversal',
      ];
      const pilotJobs = pilotTasks.flatMap((t) => [
        { task: t, model: 'deepseek/deepseek-flash', arm: 'stock', repeat: 0 },
        { task: t, model: 'meta/muse-ember-1.1', arm: 'stock', repeat: 0 },
      ]);
      const rows = await runPool(pilotJobs, async (job) => {
        const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log(
          `[PILOT 33] ${r.model} | ${r.task} -> ${r.status} (f0=${r.f0ChecksPassed}->${r.finalChecksPassed}/6, rec=${r.recoveredChecks}, lost=${r.lostChecks}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
        );
        return r;
      });
      const passed = rows.filter((r) => r.status === 'P').length;
      console.log(
        `Study 33 Pilot Stock Summary: ${passed}/${rows.length} (${((100 * passed) / rows.length).toFixed(1)}%) | spend=$${spentRef.usd.toFixed(5)}`,
      );
      return;
    }

    const jobs = assignments(plan).jobs;
    console.log(
      `Running Study 33 paired trial: ${jobs.length} episodes (concurrency=${concurrency}, budget=$${plan.budgetUsd})`,
    );
    const rows = await runPool(jobs, async (job, idx) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(
        `[${String(idx + 1).padStart(2, '0')}/${jobs.length}] ${r.model} | ${r.arm} | r${r.repeat} | ${r.task} -> ${r.status} (f0=${r.f0ChecksPassed}->${r.finalChecksPassed}/6, rec=${r.recoveredChecks}, lost=${r.lostChecks}, trig=${r.auditTriggered}, ${r.turnsUsed}t, $${r.costUsd.toFixed(5)})`,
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
