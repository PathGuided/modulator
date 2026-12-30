// Blinded Paired Repair Runner for Study 12 (`guarded-read-and-peer-consumer-expansion`, 32 episodes):
// Compares:
//   - `stock-review-finding`: Review 2 finding citing ONE stale reader (`v1/repl` / `src/runtime/repl.mjs`)
//   - `peer-reader-expanded-finding`: same finding PLUS `$0` `expandReviewFindingPeerCallers`
//     listing `1..4` unedited peer entrypoint callers (suppressed completely when `> 8` callers!).
// Reports DeepSeek Flash and Ember 1.1 separately so we know whether post-review peer expansion
// earns activation on BOTH profiles!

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
import { expandReviewFindingPeerCallers } from './prototype/guarded-read-and-peer-expansion.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-peer-consumer-expansion');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function gradeDir(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, 'oracle_12_test.go');
    writeFileSync(p, task.oracleGoTest, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stdout || err.stderr || err.message).slice(0, 240) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_12.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_12.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 240) };
  } finally {
    rmSync(p, { force: true });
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
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  const peerExp =
    job.arm === 'peer-reader-expanded-finding'
      ? expandReviewFindingPeerCallers({
          cwd: dir,
          citedFile: task.citedFile,
          citedLine: task.citedLine,
          findingText: task.finding,
          editedFiles: [task.lang === 'go' ? 'v1/tester/runner.go' : 'src/runtime/tester.mjs'],
        })
      : { expanded: false, note: '' };

  const inputPrompt = peerExp.expanded ? `${task.finding}\n\n${peerExp.note}` : task.finding;

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 16) abort.abort();
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: inputPrompt,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const grade = gradeDir(task, dir);
    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 16);
    const status = cutoff ? 'C' : grade.ok ? 'P' : 'F';
    const costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;

    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      peerExpanded: peerExp.expanded,
      status,
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: grade.ok ? null : grade.error,
    };
  } catch (err) {
    const isAbort = abort.signal.aborted || /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      peerExpanded: peerExp.expanded,
      status: isAbort ? 'C' : 'I',
      turnsUsed,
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
      ? allJobs.filter((j) => j.arm === 'stock-review-finding' && ['gr-01', 'gr-02', 'gr-04', 'gr-05'].includes(j.task))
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
          `[12 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.lang}/${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, expanded=${rec.peerExpanded}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 12 PILOT SUMMARY: stock passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} episodes to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
