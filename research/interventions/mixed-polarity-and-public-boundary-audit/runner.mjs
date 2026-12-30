// 3-Arm Blinded Delivery-Mechanism A/B Runner for Study 4 (mixed-polarity-and-public-boundary-audit):
// - `stock-build`: control (no guidance, no hold)
// - `arm-a-zero-hold-guidance`: 0-hold! Injects a 1-shot non-blocking `tool_result` note on the
//   first green test run when Detector A or Detector B triggers (`holdsFired === 0` always!).
// - `arm-b-unified-arbiter-hold`: 1-shot <=2-bullet pre-review hold inside `agent_before_settle`
//   when Detector A or Detector B triggers (`holdsFired <= 1`).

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
import { runPolarityAndBoundaryAudit } from './prototype/polarity-boundary.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-polarity-boundary-ab');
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
  const specText = task.files['SPEC.md'] || '';
  const startMs = Date.now();
  let turnsUsed = 0;
  let holdsFired = 0;
  let zeroHoldNotesFired = 0;
  let f0Grade = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 14) abort.abort();
      });

      // Arm A: 0-hold non-blocking 1-shot note appended to the first green `node --test` tool_result!
      pi.on('tool_result', (event) => {
        if (job.arm !== 'arm-a-zero-hold-guidance' || zeroHoldNotesFired >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0 || !/\bnode\s+--test\b/.test(cmd)) return undefined;

        const audit = runPolarityAndBoundaryAudit({ cwd: dir, specText });
        if (!audit.triggered) return undefined;
        zeroHoldNotesFired += 1;
        const note = `\n\n[modulator: verification-guidance (non-blocking)]\n${audit.bullets.map((b) => `- ${b}`).join('\n')}`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return {
          content: [...existing, { type: 'text', text: note }],
        };
      });

      // Passive f0 measurement in ALL arms + Arm B 1-shot <=2-bullet pre-review hold!
      pi.on('agent_before_settle', async (event) => {
        if (f0Grade === null) f0Grade = gradeDir(task, dir).ok;
        if (job.arm !== 'arm-b-unified-arbiter-hold' || holdsFired >= 1) return undefined;

        const audit = runPolarityAndBoundaryAudit({ cwd: dir, specText });
        if (!audit.triggered) return undefined;
        holdsFired += 1;
        const holdMsg = [
          '[modulator: pre-review-arbiter]',
          ...audit.bullets.map((b) => `- ${b}`),
          'Fix any real gap and re-run `node --test` before finishing.',
        ].join('\n');
        const entries = Array.isArray(event?.entries) ? event.entries : [];
        return {
          entries: [
            ...entries,
            { type: 'custom_message', customType: 'modulator-finish-refusal', content: holdMsg, display: false },
          ],
          continue: true,
        };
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
    const usd = res.usage?.spend_usd;
    assert.ok(Number.isFinite(usd) && usd >= 0, 'Unknown session cost. Stop before scheduling more work.');
    spentRef.usd += usd;
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 14);
    const finalGrade = gradeDir(task, dir);
    const f0Pass = f0Grade === null ? finalGrade.ok : f0Grade;
    const mark = cutoff ? 'C' : res.error ? 'I' : finalGrade.ok ? 'P' : 'F';

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      f0Pass,
      finalPass: finalGrade.ok,
      rescued: !f0Pass && mark === 'P',
      spoiled: f0Pass && mark !== 'P',
      turnsUsed,
      holdsFired,
      zeroHoldNotesFired,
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
  let failure;
  async function worker() {
    while (!failure && idx < items.length) {
      const i = idx++;
      try {
        results[i] = await fn(items[i], i);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure;
  return results;
}

const { piAgent } = await loadHostPi();
const { modelRuntime, close } = await openModelRuntime(piAgent);
const spentRef = { usd: 0 };

try {
  if (pilotOnly) {
    const pilotTasks = ['mppb-01', 'mppb-02', 'mppb-05', 'mppb-06'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) {
        jobs.push({ model, repeat: 1, task, arm: 'stock-build' });
      }
    }
    console.log(`Study 4 stock-build pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} -> ${r.mark} f0=${r.f0Pass} turns=${r.turnsUsed} $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 4 stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 4 (mixed-polarity-and-public-boundary-audit): ${allJobs.length} episodes (3-arm A/B)`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(
      `[${done}/${allJobs.length}] ${r.model} | ${r.task} | ${r.arm} -> ${r.mark} f0=${r.f0Pass}->${r.finalPass} turns=${r.turnsUsed} holds=${r.holdsFired} notes=${r.zeroHoldNotesFired} $${r.usd.toFixed(5)}`,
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
  console.log(`Study 4 complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
