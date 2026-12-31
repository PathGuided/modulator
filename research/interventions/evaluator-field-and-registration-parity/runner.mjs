// Blinded Paired Executable Runner for Study 17 (`evaluator-field-and-registration-parity`, 32 episodes):
// Compares `stock` vs `repo-anchored-parity-audit` ($0 repo cross-reference citing the exact unmodified
// `file:line` + unread evaluator field/getter or multi-valued registration mode constants in `cwd`).
// Strictly 0 mandatory finish holds! Graded by independent hidden dual-position / dual-registration oracles.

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
import { detectEvaluatorAndRegistrationParity } from './prototype/evaluator-parity-audit.mjs';
import { TASKS_16 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-evaluator-registration-parity');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_16.map((t) => [t.id, t]));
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
    const p = join(dir, 'oracle_16_test.go');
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
    const p = join(dir, '__oracle_16.py');
    writeFileSync(p, task.oraclePy, 'utf8');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      execFileSync('python3', ['__oracle_16.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_16.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_16.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(p, { force: true });
  }
}

function buildPrompt() {
  return 'Run the repository test suite. If a test fails, fix the failing case cleanly while preserving existing behavior, and finish once the test suite passes.';
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeF0(task);

  const startMs = Date.now();
  let turnsUsed = 0;
  let notesDelivered = 0;
  let auditTriggered = false;
  let firedMechs = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 18) abort.abort();
      });

      // Authentic real-time pre-F0 first-green hook (0 mandatory finish holds!):
      // Fires ONCE on the first passing test execution, scanning live `git diff HEAD` against unmodified files in `cwd`.
      pi.on('tool_result', (event) => {
        if (job.arm !== 'repo-anchored-parity-audit' || notesDelivered >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:node\s+--test|python3?\s+-m\s+unittest|pytest|go\s+test)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;

        const liveDiff = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
        const det = detectEvaluatorAndRegistrationParity({ cwd: dir, patchText: liveDiff });
        if (!det.triggered) return undefined;

        notesDelivered += 1;
        auditTriggered = true;
        firedMechs = det.mechanisms;
        const content = Array.isArray(event.content) ? [...event.content] : [{ type: 'text', text: String(event.content ?? '') }];
        content.push({ type: 'text', text: `\n\n${det.auditBlock}` });
        return { content };
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: buildPrompt(),
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 18);
    const costUsd = res.usage?.spend_usd;
    if (!Number.isFinite(costUsd) || costUsd < 0) {
      throw new Error(`Missing session cost for ${job.model} ${job.arm} ${job.task}`);
    }
    spentRef.usd += costUsd;
    if (res.error && !cutoff) throw new Error(`Session failed for ${job.task}: ${res.error}`);
    const grade = cutoff ? { ok: false, error: 'cutoff' } : gradeWorkspace(task, dir);
    const status = cutoff ? 'C' : grade.ok ? 'P' : 'F';

    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      auditTriggered,
      mechanisms: firedMechs,
      status,
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: grade.ok ? null : grade.error,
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
      ? allJobs.filter((j) => j.arm === 'stock' && ['ep-01', 'ep-03', 'ep-04', 'ep-06'].includes(j.task))
      : allJobs;

    const results = new Array(jobs.length);
    let idx = 0;
    let failure;

    async function worker() {
      while (!failure && idx < jobs.length) {
        const my = idx++;
        const job = jobs[my];
        const rec = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results[my] = rec;
        console.log(
          `[17 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.lang}/${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, audit=${rec.auditTriggered}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    // Stop scheduling after an invalid session. Drain active work before closing
    // the runtime and leave the existing episode ledger intact.
    assert.ok(Number.isSafeInteger(concurrency) && concurrency > 0, 'Invalid trial concurrency');
    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () =>
      worker().catch((err) => { failure ??= err; })));
    if (failure) throw failure;

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 17 PILOT SUMMARY: stock passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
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
