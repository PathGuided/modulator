// Sub-Trial 10A Runner (`upfront-finding-packet-repro-ab`, 32 episodes):
// Compares:
//   - `post-edit-tool-result-reminder` (study baseline: raw finding + post-edit `tool_result`
//     scold whenever production code is edited without prior failing repro)
//   - `upfront-finding-packet-repro` (crisp rule delivered WITH the review finding at turn 0;
//     0 post-edit scold spam!)
// Retains chronological tool traces (command order, exit status, failing-assertion snippet,
// read-only `node -e` probes vs file writes) for every episode!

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
  buildPostEditScoldNote,
  buildUpfrontFindingPacket,
  createTraceReproTracker,
  isZeroEditRejection,
} from './prototype/upfront-and-fixture-sub.mjs';
import { TASKS_10A } from './tasks-10a.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'upfront-finding-packet-repro-ab');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_10A.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_10a.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_10a.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 240) };
  } finally {
    rmSync(p, { force: true });
  }
}

function getProdFilesChanged(dir) {
  try {
    const out = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    return out
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => l.slice(3).trim())
      .filter((rel) => /^src\//.test(rel));
  } catch {
    return [];
  }
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.files, 'ws-');
  const startMs = Date.now();
  let turnsUsed = 0;
  const tracker = createTraceReproTracker();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  const promptInput =
    job.arm === 'upfront-finding-packet-repro'
      ? buildUpfrontFindingPacket(task.finding)
      : `Please address the following code review finding in this repository and verify with \`node --test\`:\n\n${task.finding}`;

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 14) abort.abort();
      });

      pi.on('tool_result', (event) => {
        const textOut = Array.isArray(event.content)
          ? event.content.map((c) => c.text || '').join('\n')
          : String(event.content ?? '');
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (event.isError ? 1 : 0);
        const entry = tracker.recordToolResult({
          turn: turnsUsed,
          toolName: event.toolName,
          input: event.input || {},
          exitCode,
          isError: Boolean(event.isError),
          output: textOut,
        });

        // Keep the study comparator's two-reminder cap for future reruns.
        if (
          job.arm === 'post-edit-tool-result-reminder' &&
          tracker.summary().postEditScoldCount < 2 &&
          tracker.shouldFirePostEditScold(entry)
        ) {
          tracker.recordPostEditScold();
          const existing = Array.isArray(event.content)
            ? event.content
            : [{ type: 'text', text: String(event.content ?? '') }];
          return { content: [...existing, { type: 'text', text: buildPostEditScoldNote() }] };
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
      input: promptInput,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const prodChanged = getProdFilesChanged(dir);
    const cutoff = Boolean(res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted' ||
      abort.signal.aborted || turnsUsed > 14);
    const grade = res.error || cutoff ? null : gradeDir(task, dir);
    const status = cutoff ? 'C' : res.error ? 'I' : grade.ok ? 'P' : 'F';
    const costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;
    const repro = tracker.summary();

    return {
      planHash,
      task: job.task,
      category: task.category,
      isBehavioral: task.isBehavioral,
      expectRejectNoProdEdit: task.expectRejectNoProdEdit,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status,
      turnsUsed,
      prodFilesChanged: prodChanged,
      rejectedOffSpecCorrectly: task.expectRejectNoProdEdit ? isZeroEditRejection(status, prodChanged, repro) : null,
      repro,
      trace: tracker.getTrace(),
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: res.error ?? grade?.error ?? null,
    };
  } catch (err) {
    const isAbort = abort.signal.aborted || /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      task: job.task,
      category: task.category,
      isBehavioral: task.isBehavioral,
      expectRejectNoProdEdit: task.expectRejectNoProdEdit,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status: isAbort ? 'C' : 'I',
      turnsUsed,
      prodFilesChanged: [],
      rejectedOffSpecCorrectly: false,
      repro: tracker.summary(),
      trace: tracker.getTrace(),
      costUsd: 0,
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 240),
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
    const jobs = pilotOnly
      ? allJobs.filter((j) => j.arm === 'post-edit-tool-result-reminder' && ['ur-01', 'ur-02', 'ur-03', 'ur-04'].includes(j.task))
      : allJobs;

    const results = new Array(jobs.length);
    let idx = 0;

    async function worker() {
      while (idx < jobs.length) {
        const my = idx++;
        const job = jobs[my];
        const rec = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results[my] = rec;
        console.log(
          `[10A ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.category}) -> ${rec.status} (turns=${rec.turnsUsed}, reproBeforeEdit=${rec.repro.hadFailingReproBeforeFirstProdEdit}, scolds=${rec.repro.postEditScoldCount}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`10A PILOT SUMMARY: baseline passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} episodes with ordered tool traces to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
