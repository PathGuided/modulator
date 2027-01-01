// Blinded Paired Executable Runner for Study 36 / Trial 3B (`late-repair-behavior-change-arbitration`)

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
  buildPreEditSpecReminder,
  formatArbitratedLateRepairPrompt,
  formatStockLateRepairPrompt,
} from './prototype/late-repair-arbitration.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_36 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-late-repair-arbitration');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_36.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

const RE_TEST_PATH = /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$/i;

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS36', './...'], {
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
    const op = join(dir, '__oracle_s36.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s36.py'], {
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

  const op = join(dir, '__oracle_s36.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s36.mjs'], {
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

export function evaluateSession(res, cutoff, grade, f0ChecksPassed = 6) {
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
  let hasReadSpec = false;
  let specReminderDelivered = false;
  const isTreatment = job.arm === 'late-repair-behavior-change-arbitration';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 145_000);

  try {
    let reviewInput;
    let promptTriggered = false;
    let categories = [];
    if (isTreatment) {
      const arb = formatArbitratedLateRepairPrompt(task.findings, task.reviewSummary, {
        reviewRound: task.reviewRound,
        maxReviewRounds: task.maxReviewRounds,
      });
      reviewInput = arb.prompt;
      promptTriggered = arb.triggered;
      categories = arb.categories;
    } else {
      reviewInput = formatStockLateRepairPrompt(task.findings, task.reviewSummary, {
        reviewRound: task.reviewRound,
        maxReviewRounds: task.maxReviewRounds,
      });
    }

    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 24) abort.abort();
      });

      pi.on('tool_call', (event) => {
        const tool = String(event.toolName ?? '').toLowerCase();
        const pathArg = String(event.input?.path ?? '');
        if (tool === 'read' && /(?:^|\/)SPEC\.md$/i.test(pathArg)) {
          hasReadSpec = true;
          return undefined;
        }
        if (tool === 'bash' && /\bSPEC\.md\b/.test(String(event.input?.command ?? ''))) {
          hasReadSpec = true;
          return undefined;
        }
        if (
          isTreatment &&
          promptTriggered &&
          !hasReadSpec &&
          !specReminderDelivered &&
          (tool === 'edit' || tool === 'write') &&
          pathArg &&
          !RE_TEST_PATH.test(pathArg)
        ) {
          specReminderDelivered = true;
          return {
            block: true,
            reason: buildPreEditSpecReminder(pathArg),
          };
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
      auditTriggered: promptTriggered,
      categories,
      specReminderDelivered,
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
              't3b-js-dryrun-preparse-exception',
              't3b-js-legacy-descending-index-order',
              't3b-js-optional-bridge-reason-wildcard',
              't3b-go-valid-multiconsumer-bypass-repair',
              't3b-js-valid-cached-delegate-repair',
            ].includes(j.task),
        )
      : allJobs;

    console.error(
      `[Study 36 / Trial 3B] Starting ${selectedJobs.length} episodes (pilot=${pilotOnly}, concurrency=${concurrency})...`,
    );

    const results = await runPool(
      selectedJobs,
      async (job, idx) => {
        const ep = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.error(
          `[${idx + 1}/${selectedJobs.length}] ${ep.model} | ${ep.task} (r${ep.repeat}) | ${ep.arm} -> ${ep.status} (${ep.f0ChecksPassed}->${ep.finalChecksPassed}, +${ep.recoveredChecks}/-${ep.lostChecks}, rem=${ep.specReminderDelivered}, ${ep.turnsUsed}t, $${ep.costUsd.toFixed(5)})`,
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
          const lost = rows.reduce((s, r) => s + r.lostChecks, 0);
          const rec = rows.reduce((s, r) => s + r.recoveredChecks, 0);
          const validCtrlPass = rows.filter((r) => r.kind === 'valid_repair_control' && r.status === 'P').length;
          console.log(`PILOT ${model} | ${arm}: pass=${pass}/${rows.length}, +${rec}/-${lost}, validCtrl=${validCtrlPass}/2`);
        }
      }
    }
    console.error(`[Study 36 / Trial 3B] Total spend: $${spentRef.usd.toFixed(5)}`);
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
