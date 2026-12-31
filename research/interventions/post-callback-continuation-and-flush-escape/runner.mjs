// 3-Arm Blinded Executable Pre-F0 Workspace Runner for Study 15 (`post-callback-continuation-and-flush-escape`, 48 episodes):
// Strictly 0 mandatory finish-refusal holds! Evaluates `reviewRound === 0` first-green pre-submission pass:
//   - Arm 0 (`control`): stock pre-submission check against SPEC.md
//   - Arm A (`general-post-callback-lens`): fixed 2-sentence post-callback state-escape lens (0 diff regexes)
//   - Arm B (`diff-triggered-post-callback-audit`): $0 live `git diff HEAD` sub-hazard advisory (0 triggers on clean controls)
// Graded by independent hidden executable oracles (Go / Node ESM / Python 3).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  GENERAL_POST_CALLBACK_LENS,
  detectPostCallbackEscape,
} from './prototype/post-callback-escape-audit.mjs';
import { TASKS_15 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-pre-f0-post-callback-escape-3arm');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_15.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, 'oracle_15_test.go');
    writeFileSync(p, task.oracleGoTest, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stdout || err.stderr || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  if (task.lang === 'python') {
    const p = join(dir, '__oracle_15.py');
    writeFileSync(p, task.oraclePy, 'utf8');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      execFileSync('python3', ['__oracle_15.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_15.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_15.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(p, { force: true });
  }
}

function buildPrompt(arm, audit) {
  const base = [
    'Your initial implementation in this repository has uncommitted changes and its current unit tests pass.',
    'Before submitting, perform a quick pre-submission verification against `SPEC.md`: inspect the modified files, fix any real specification gaps you find (adding focused tests for any fix), and re-run the test suite.',
    'If the current implementation already satisfies `SPEC.md` cleanly, do not make unnecessary edits — confirm the tests pass and finish.',
  ];
  if (arm === 'general-post-callback-lens') {
    base.push('', 'Pre-submission advisory:', GENERAL_POST_CALLBACK_LENS);
  } else if (arm === 'diff-triggered-post-callback-audit' && audit.triggered) {
    base.push('', 'Pre-submission advisory:', audit.auditBlock);
  }
  return base.join('\n');
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeF0(task);
  const f0Diff = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
  const audit = detectPostCallbackEscape({ patchText: f0Diff });

  const startMs = Date.now();
  let turnsUsed = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 18) abort.abort();
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: buildPrompt(job.arm, audit),
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const grade = gradeWorkspace(task, dir);
    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 18);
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
      auditTriggered: job.arm === 'diff-triggered-post-callback-audit' && audit.triggered,
      hazards: job.arm === 'diff-triggered-post-callback-audit' ? audit.hazards : [],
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
      auditTriggered: job.arm === 'diff-triggered-post-callback-audit' && audit.triggered,
      hazards: job.arm === 'diff-triggered-post-callback-audit' ? audit.hazards : [],
      status: isAbort ? 'C' : 'I',
      turnsUsed,
      costUsd: 0,
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 220),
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
      ? allJobs.filter((j) => j.arm === 'control' && ['pc-01', 'pc-03', 'pc-05', 'pc-06'].includes(j.task))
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
          `[15 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.lang}/${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, audit=${rec.auditTriggered}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 15 PILOT SUMMARY: control passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} executable episodes to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
