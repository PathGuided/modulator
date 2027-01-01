// Blinded Paired Executable Runner for Study 35 / Trial 3A (`displaced-hook-repair-delta-parity`)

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
  captureWorkspaceSnapshot,
  detectRepairDeltaParityGap,
  formatStockFindingsPrompt,
  isParityTestFilePath,
} from './prototype/repair-delta-parity-audit.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_35 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-repair-delta-parity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_35.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS35', './...'], {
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
        error: combined.trim().slice(0, 240),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s35.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s35.py'], {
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
        error: combined.trim().slice(0, 240),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s35.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s35.mjs'], {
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
      error: combined.trim().slice(0, 240),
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

export async function runPool(items, worker, limit = 8) {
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

export function createRepairAudit(preRepairFiles, snapshot) {
  let evaluated = false;
  return (event) => {
    if (evaluated) return undefined;
    if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
    const cmd = String(event.input?.command ?? '');
    if (!/\b(?:go\s+test|node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
    const isError = Boolean(event.isError);
    const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
    if (isError || exitCode !== 0) return undefined;

    const postRepairFiles = snapshot();
    const paths = new Set([...preRepairFiles.keys(), ...postRepairFiles.keys()]);
    const edited = [...paths].some(
      (path) => !isParityTestFilePath(path) && preRepairFiles.get(path) !== postRepairFiles.get(path),
    );
    if (!edited) return undefined;

    // A clean first evaluation also consumes the trial's single opportunity.
    evaluated = true;
    return detectRepairDeltaParityGap({ preRepairFiles, postRepairFiles });
  };
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  const preRepairFiles = captureWorkspaceSnapshot(dir);
  const startMs = Date.now();
  let turnsUsed = 0;
  let notesDelivered = 0;
  const firedTriggers = [];
  const isTreatment = job.arm === 'displaced-hook-repair-delta-parity';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 145_000);

  try {
    const audit = isTreatment ? createRepairAudit(preRepairFiles, () => captureWorkspaceSnapshot(dir)) : null;
    // BOTH arms receive the exact same stock finding prompt (no pre-delivery workspace annotation).
    const reviewInput = formatStockFindingsPrompt(task.findings, task.reviewSummary);

    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      pi.on('tool_result', (event) => {
        const det = audit?.(event);
        if (!det?.triggered) return undefined;

        notesDelivered += 1;
        firedTriggers.push(...det.triggers);
        const content = Array.isArray(event.content)
          ? [...event.content]
          : [{ type: 'text', text: String(event.content ?? '') }];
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
      status: outcome.status,
      f0ChecksPassed: outcome.f0ChecksPassed,
      finalChecksPassed: outcome.finalChecksPassed,
      recoveredChecks: outcome.recoveredChecks,
      lostChecks: outcome.lostChecks,
      auditTriggered: notesDelivered > 0,
      notesDelivered,
      firedTriggers,
      turnsUsed,
      costUsd: Number(outcome.costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      ...(outcome.error ? { error: outcome.error } : {}),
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
    const selectedJobs = pilotOnly
      ? allJobs.filter(
          (j) =>
            j.repeat === 1 &&
            [
              't3a-js-crossfile-lifecycle-move',
              't3a-py-new-helper-module-hook-move',
              't3a-py-override-manifest-roundtrip',
              't3a-go-interrupted-batch-checkpoint-reload',
              't3a-js-control-unrelated-formatter-move',
            ].includes(j.task),
        )
      : allJobs;

    console.error(
      `[Study 35 / Trial 3A] Starting ${selectedJobs.length} episodes (pilot=${pilotOnly}, concurrency=${concurrency})...`,
    );

    const results = await runPool(
      selectedJobs,
      async (job, idx) => {
        const ep = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.error(
          `[${idx + 1}/${selectedJobs.length}] ${ep.model} | ${ep.task} (r${ep.repeat}) | ${ep.arm} -> ${ep.status} (${ep.f0ChecksPassed}->${ep.finalChecksPassed}, +${ep.recoveredChecks}/-${ep.lostChecks}, trig=${ep.auditTriggered}, ${ep.turnsUsed}t, $${ep.costUsd.toFixed(5)})`,
        );
        return ep;
      },
      concurrency,
    );

    if (!pilotOnly) {
      writeFileSync(
        join(trialDir, 'episodes.jsonl'),
        results.map((r) => JSON.stringify(r)).join('\n') + '\n',
        'utf8',
      );
    } else {
      for (const model of plan.models) {
        for (const arm of plan.primary) {
          const rows = results.filter((r) => r.model === model && r.arm === arm);
          const pass = rows.filter((r) => r.status === 'P').length;
          const rec = rows.reduce((s, r) => s + r.recoveredChecks, 0);
          const lost = rows.reduce((s, r) => s + r.lostChecks, 0);
          const trig = rows.filter((r) => r.kind !== 'control' && r.auditTriggered).length;
          const fp = rows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
          console.log(`PILOT ${model} | ${arm}: pass=${pass}/${rows.length}, +${rec}/-${lost}, trig=${trig}, ctrlFP=${fp}`);
        }
      }
    }
    console.error(`[Study 35 / Trial 3A] Total spend: $${spentRef.usd.toFixed(5)}`);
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
