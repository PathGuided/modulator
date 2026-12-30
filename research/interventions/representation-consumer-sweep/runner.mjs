// 3-Arm Blinded Delivery-Mechanism A/B Runner for Study 5 (representation-consumer-sweep):
// - `stock-build`: control (no consumer sweep)
// - `arm-a-first-green-consumer-note`: 0-hold! 1-shot non-blocking `tool_result` note on first
//   green `go test` / `node --test` run when an unmigrated raw-representation consumer is detected.
// - `arm-b-consumer-disposition-hold`: 1-shot <=2-bullet pre-review hold in `agent_before_settle`.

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
import { runRepresentationConsumerSweep } from './prototype/consumer-sweep.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-consumer-sweep-ab');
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
  if (task.lang === 'go') {
    const p = join(dir, 'oracle_grade_test.go');
    writeFileSync(p, task.oracleGoTest, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stdout || err.stderr || err.message).slice(0, 260) };
    } finally {
      rmSync(p, { force: true });
    }
  }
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
  let holdsFired = 0;
  let zeroHoldNotesFired = 0;
  let f0Grade = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 15) abort.abort();
      });

      // Arm A: 0-hold non-blocking 1-shot note on first green test command
      pi.on('tool_result', (event) => {
        if (job.arm !== 'arm-a-first-green-consumer-note' || zeroHoldNotesFired >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0 || !/\b(?:go\s+test|node\s+--test)\b/.test(cmd)) return undefined;

        const sweep = runRepresentationConsumerSweep({ cwd: dir });
        if (!sweep.triggered) return undefined;
        zeroHoldNotesFired += 1;
        const note = `\n\n[modulator: representation-consumer-sweep (non-blocking)]\n${sweep.bullets.map((b) => `- ${b}`).join('\n')}`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: note }] };
      });

      // Passive f0 measurement in ALL arms + Arm B 1-shot <=2-bullet pre-review hold
      pi.on('agent_before_settle', async (event) => {
        if (f0Grade === null) f0Grade = gradeDir(task, dir).ok;
        if (job.arm !== 'arm-b-consumer-disposition-hold' || holdsFired >= 1) return undefined;

        const sweep = runRepresentationConsumerSweep({ cwd: dir });
        if (!sweep.triggered) return undefined;
        holdsFired += 1;
        const holdMsg = [
          '[modulator: consumer-disposition-arbiter]',
          ...sweep.bullets.map((b) => `- ${b}`),
          'Resolve each consumer per SPEC.md and re-run tests before finishing.',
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
    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 15);
    const finalGrade = gradeDir(task, dir);
    const f0Pass = f0Grade === null ? finalGrade.ok : f0Grade;
    const mark = cutoff ? 'C' : (finalGrade.ok ? 'P' : 'F');

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      lang: task.lang,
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
    const pilotTasks = ['rcs-01', 'rcs-02', 'rcs-04', 'rcs-05'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) {
        jobs.push({ model, repeat: 1, task, arm: 'stock-build' });
      }
    }
    console.log(`Study 5 stock-build pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} (${r.lang}) -> ${r.mark} f0=${r.f0Pass} turns=${r.turnsUsed} $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 5 stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 5 (representation-consumer-sweep): ${allJobs.length} episodes (3-arm A/B, Go + JS)`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(
      `[${done}/${allJobs.length}] ${r.model} | ${r.task} (${r.lang}) | ${r.arm} -> ${r.mark} f0=${r.f0Pass}->${r.finalPass} turns=${r.turnsUsed} holds=${r.holdsFired} notes=${r.zeroHoldNotesFired} $${r.usd.toFixed(5)}`,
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
  console.log(`Study 5 complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
