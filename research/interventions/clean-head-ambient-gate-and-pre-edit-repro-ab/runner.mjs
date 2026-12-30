// Blinded mixed-finding live repair A/B runner for Study 7
// (clean-head-ambient-gate-and-pre-edit-repro-ab):
// Compares `tool-result-reminder` (current origin/main retrospective reminder) against
// `tool-call-one-block` (strict 1-block-then-unlock pre-edit gate) across 4 runtime behavioral
// findings + 4 static/structural findings, tracking pre-edit reproduction rate, pass rate,
// turnsUsed, blocksFired, and cutoffs (must verify 0 added cutoffs!).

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
import { createRepairReproController } from './prototype/ambient-and-repro.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-ambient-repro-ab');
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
  const ctrl = createRepairReproController({ mode: job.arm });
  const startMs = Date.now();
  let turnsUsed = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 85_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 12) abort.abort();
      });

      pi.on('tool_call', (event) => {
        const block = ctrl.onToolCall(event.toolName, event.input);
        if (block?.block) return block;
        return undefined;
      });

      pi.on('tool_result', (event) => {
        if (String(event.toolName ?? '').toLowerCase() === 'bash') {
          ctrl.observeBashCommand(event.input?.command ?? '');
        }
        const reminder = ctrl.onToolResult(event.toolName, event.input);
        if (!reminder) return undefined;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: `\n\n${reminder}` }] };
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
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 12);
    const finalGrade = gradeDir(task, dir);
    const mark = cutoff ? 'C' : (finalGrade.ok ? 'P' : 'F');
    const st = ctrl.stats();

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      turnsUsed,
      reproducedBeforeProdEdit: st.observedProbeBeforeProdEdit,
      preEditBlocks: st.preEditBlocksDelivered,
      postEditReminders: st.postEditRemindersDelivered,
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
    const pilotTasks = ['chpr-01', 'chpr-02', 'chpr-05', 'chpr-06'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) jobs.push({ model, repeat: 1, task, arm: 'tool-result-reminder' });
    }
    console.log(`Study 7 tool-result-reminder pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} (${r.category}) -> ${r.mark} reproBeforeEdit=${r.reproducedBeforeProdEdit} turns=${r.turnsUsed} $${r.usd.toFixed(5)}`);
      return r;
    });
    const reproCount = rows.filter((r) => r.reproducedBeforeProdEdit).length;
    console.log(`Study 7 pilot summary: pass=${rows.filter((r) => r.mark === 'P').length}/${rows.length}, reproBeforeEdit=${reproCount}/${rows.length}, spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 7 (clean-head-ambient-gate-and-pre-edit-repro-ab): ${allJobs.length} episodes`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(
      `[${done}/${allJobs.length}] ${r.model} | ${r.task} (${r.category}) | ${r.arm} -> ${r.mark} reproBeforeEdit=${r.reproducedBeforeProdEdit} turns=${r.turnsUsed} blocks=${r.preEditBlocks} $${r.usd.toFixed(5)}`,
    );
    return r;
  });

  writeFileSync(
    join(trialDir, 'observations.json'),
    JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), totalUsd: Number(spentRef.usd.toFixed(6)), observations }, null, 2) + '\n',
    'utf8',
  );
  console.log(`Study 7 complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
