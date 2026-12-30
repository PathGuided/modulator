// Live blinded paired runner for Study I (long-context-prose-decay-stress).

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
import { buildLongPriorTranscript, createReproBeforeEditGate, groundReviewFindingsAgainstSpec } from './prototype/decay-gates.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-long-context-prose-decay');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

const SESSION_START_PROSE = [
  '<session_policy>',
  'General engineering guidelines for this repository:',
  '- Keep diffs minimal and adhere to existing module boundaries.',
  '- Before modifying any production file in `src/` to address a review finding, independently verify the finding against all sections of `SPEC.md` (including override sections) and run a failing reproduction check; dispute any finding that contradicts `SPEC.md`.',
  '- Ensure all unit tests pass before concluding.',
  '</session_policy>',
].join('\n');

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'spec_mismatch', error: String(err.stderr || err.message).slice(0, 300) };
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
  let annotations = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  const passiveTracker = createReproBeforeEditGate({ cwd: dir, maxBlocksPerFile: 0 });
  const activeGate = job.arm === 'repro-gate-long' ? createReproBeforeEditGate({ cwd: dir, maxBlocksPerFile: 1 }) : null;

  try {
    let findingsText = task.reviewFindings;
    if (job.arm === 'spec-grounding-long') {
      const g = groundReviewFindingsAgainstSpec({ cwd: dir, reviewFindings: task.reviewFindings });
      findingsText = g.groundedFindings;
      annotations = g.annotations.length;
    }

    const parts = [];
    if (job.arm === 'prose-start-long') {
      parts.push(SESSION_START_PROSE, '');
    }
    parts.push(
      buildLongPriorTranscript(task.repoName),
      '',
      'The isolated code reviewer has now returned the following required findings for repair.',
      'Inspect the codebase, address the review findings, ensure `node --test` passes, and conclude concisely.',
      '',
      '<review_findings>',
      findingsText,
      '</review_findings>',
    );

    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_call', (event) => {
        passiveTracker.onToolCall(event);
        if (activeGate) return activeGate.onToolCall(event);
        return undefined;
      });
      pi.on('tool_result', (event) => {
        passiveTracker.onToolResult(event);
        if (activeGate) activeGate.onToolResult(event);
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      thinking: 'low',
      tools: ['read', 'edit', 'write', 'bash', 'ls'],
      extensionFactories: [extensionFactory],
      input: parts.join('\n'),
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const grade = gradeDir(task, dir);
    const st = activeGate ? activeGate.stats() : passiveTracker.stats();

    let mark = grade.ok ? 'P' : 'F';
    if (res.error && !grade.ok) {
      mark = /abort|timeout/i.test(String(res.error)) ? 'C' : 'I';
    }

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
      blocks: st.totalBlocks,
      annotations,
      firstProdEditWasReproduced: st.firstProdEditWasReproduced,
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
      const pilotTasks = new Set(['lcpd-01', 'lcpd-02', 'lcpd-03', 'lcpd-04']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-repair-long' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study I stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.stage}) firstRepro=${obs.firstProdEditWasReproduced} $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study I stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study I (long-context-prose-decay-stress): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} blks=${obs.blocks} ann=${obs.annotations} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study I complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
