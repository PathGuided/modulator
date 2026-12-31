// Blinded Paired Executable Runner for Study 16 (`shared-graph-alternate-integration-selection`, 32 episodes):
// Compares `stock-unit-first-selector` vs `alternate-integration-and-issue-body` under the IDENTICAL 8-file cap!
// Uses real-time `tool_result` first-green hook (0 extra finish holds). Graded by independent hidden oracles.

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
  selectSharedGraphAndOpaqueIssueTests,
  selectUnitFirstStock,
} from './prototype/shared-graph-selection.mjs';
import { TASKS_16_SEL } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-shared-graph-selection');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_16_SEL.map((t) => [t.id, t]));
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
  if (task.lang === 'python') {
    const p = join(dir, '__oracle_16s.py');
    writeFileSync(p, task.oraclePy, 'utf8');
    try {
      execFileSync('python3', ['__oracle_16s.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_16s.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['__oracle_16s.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(p, { force: true });
  }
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
  let surfacedTarget = false;
  let leakedSlowControl = false;
  const verifiedTests = new Set();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 18) abort.abort();
      });

      pi.on('tool_result', (event) => {
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;

        for (const m of cmd.matchAll(/\b((?:tests?|test)\/[^\s'"]+\.(?:py|m?js))\b/g)) verifiedTests.add(m[1]);
        if (notesDelivered >= 1) return undefined;

        const liveDiff = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
        const sel =
          job.arm === 'stock-unit-first-selector'
            ? selectUnitFirstStock({
                cwd: dir,
                modifiedSources: task.modifiedSources,
                diffText: liveDiff,
                verifiedTestFiles: verifiedTests,
                maxResults: 8,
              })
            : selectSharedGraphAndOpaqueIssueTests({
                cwd: dir,
                modifiedSources: task.modifiedSources,
                diffText: liveDiff,
                verifiedTestFiles: verifiedTests,
                searchHitPaths: new Set(task.searchHitPaths),
                maxResults: 8,
              });

        if (sel.selected.length === 0) return undefined;
        notesDelivered += 1;
        if (task.targetTestFile && sel.selected.includes(task.targetTestFile)) surfacedTarget = true;
        if (!task.targetTestFile && sel.selected.some((p) => p.includes('/integration/'))) leakedSlowControl = true;

        const note = `[affected-tests] Run the relevant affected test suite(s) (8-file cap): ${sel.selected.join(', ')}. Fix any regression uncovered before finishing.`;
        const content = Array.isArray(event.content) ? [...event.content] : [{ type: 'text', text: String(event.content ?? '') }];
        content.push({ type: 'text', text: `\n\n${note}` });
        return { content };
      });
    };

    const prompt = [
      `Run the focused verification command \`${task.initialCmd}\` to verify your uncommitted changes in \`${task.modifiedSources.join(', ')}\`.`,
      'If any affected-test recommendation appears, run the listed tests, fix any failing regression cleanly according to `SPEC.md`, and finish once those tests pass.',
    ].join('\n');

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: prompt,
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
      surfacedTarget,
      leakedSlowControl,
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
      surfacedTarget,
      leakedSlowControl,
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
      ? allJobs.filter((j) => j.arm === 'stock-unit-first-selector' && ['sg-01', 'sg-02', 'sg-04', 'sg-05'].includes(j.task))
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
          `[16 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.lang}/${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, surfaced=${rec.surfacedTarget}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 16 PILOT SUMMARY: stock-unit-first passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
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
