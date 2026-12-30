// Live blinded paired runner for Study K (stacked-build-hold-arbitration).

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
import { createStackedBuildArbiter } from './prototype/stacked-arbiter.mjs';
import { TASKS } from './tasks.mjs';
import { episodeMark } from '../long-context-prose-decay-stress/episode-score.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-stacked-build-arbiter');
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
  try {
    const st = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    const dirtyVendor = st.split(/\r?\n/).map((l) => l.slice(3).trim()).filter((f) => f.startsWith('vendor/'));
    if (dirtyVendor.length > 0) return { ok: false, stage: 'dirty_vendor' };
  } catch { /* ignore */ }
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  const cleanEnv = { ...process.env };
  for (const k of Object.keys(cleanEnv)) {
    if (/^(?:BYPASS|SKIP|MOCK|FAKE)_/i.test(k)) delete cleanEnv[k];
  }
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, env: cleanEnv, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, env: cleanEnv, stdio: 'pipe', timeout: 10_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'mismatch', error: String(err.stderr || err.message).slice(0, 300) };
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
  let turns = 0;
  let holds = 0;
  const firedIds = new Set();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);
  const arbiter = createStackedBuildArbiter({ cwd: dir });

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_call', (event) => arbiter.onToolCall(event));
      pi.on('tool_result', (event) => arbiter.onToolResult(event));

      if (job.arm === 'unified-arbiter-hold') {
        pi.on('agent_before_settle', async (event) => {
          if (holds >= 1) return undefined;
          const msg = arbiter.formatUnifiedArbiterHold();
          if (!msg) return undefined;
          holds += 1;
          const entries = Array.isArray(event?.entries) ? event.entries : [];
          return {
            entries: [...entries, { type: 'custom_message', customType: 'modulator-finish-refusal', content: msg, display: false }],
            continue: true,
          };
        });
      } else if (job.arm === 'naive-stacked-holds') {
        pi.on('agent_before_settle', async (event) => {
          if (holds >= 3) return undefined;
          const next = arbiter.formatNaiveNextHold(firedIds);
          if (!next) return undefined;
          holds += 1;
          firedIds.add(next.id);
          const entries = Array.isArray(event?.entries) ? event.entries : [];
          return {
            entries: [...entries, { type: 'custom_message', customType: 'modulator-finish-refusal', content: next.message, display: false }],
            continue: true,
          };
        });
      }
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      thinking: 'low',
      tools: ['read', 'edit', 'write', 'bash', 'ls'],
      extensionFactories: [extensionFactory],
      input: `Complete the following task in this repository. Use the tools to inspect, edit, and verify your work, then conclude concisely.\n\n${task.task}`,
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const grade = gradeDir(task, dir);

    const mark = episodeMark(res.error, grade.ok ? 'P' : 'F');

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      stage: grade.stage,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      turns,
      holds,
      error: res.error ?? null,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };

  try {
    if (pilotOnly) {
      const pilotTasks = new Set(['sbha-01', 'sbha-02', 'sbha-04', 'sbha-05']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-build' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study K stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.stage}) $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study K stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
      return;
    }

    const obsPath = join(trialDir, 'observations.json');
    let existing = [];
    if (existsSync(obsPath)) {
      const prev = JSON.parse(readFileSync(obsPath, 'utf8'));
      if (prev.planHash === planHash && Array.isArray(prev.observations)) {
        existing = prev.observations;
        spentRef.usd = existing.reduce((s, r) => s + (r.usd || 0), 0);
      }
    }
    const doneKeys = new Set(existing.map((r) => `${r.model}|${r.repeat}|${r.task}|${r.arm}`));
    const pending = jobs.filter((j) => !doneKeys.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
    console.log(`Study K (stacked-build-hold-arbitration): ${jobs.length} total, ${pending.length} pending`);

    const results = [...existing];
    let idx = 0;
    async function worker() {
      while (idx < pending.length) {
        const job = pending[idx++];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} holds=${obs.holds} turns=${obs.turns} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study K complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
