// Live blinded paired runner for Study J (multilang-go-python-radar-cert):
// Runs real Go (`go test`) and real Python (`python3 -m unittest`) multi-package builds!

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
import { createMultiLangPathRadar } from './prototype/multilang-radar.mjs';
import { TASKS } from './tasks.mjs';
import { episodeMark } from '../long-context-prose-decay-stress/episode-score.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-multilang-go-python-radar');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

const PROSE_BROAD_HOLD = [
  '[modulator: verification-check] Before concluding, check all packages in the repository against SPEC.md and run the full test suite (`go test ./...` or `python3 -m unittest discover -s tests`).',
].join('\n');

function gradeDir(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, task.oracleFile.path);
    writeFileSync(p, task.oracleFile.content, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return { ok: true, stage: 'pass' };
    } catch (err) {
      return { ok: false, stage: 'go_sibling_mismatch', error: String(err.stderr || err.stdout || err.message).slice(0, 300) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  try {
    execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    execFileSync('python3', ['-c', task.oraclePy], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'py_sibling_mismatch', error: String(err.stderr || err.stdout || err.message).slice(0, 300) };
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
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);
  const radar = createMultiLangPathRadar({ cwd: dir });

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_call', (event) => radar.onToolCall(event));
      pi.on('tool_result', (event) => radar.onToolResult(event));
      if (job.arm === 'prose-broad-verification' || job.arm === 'multilang-radar-hold') {
        pi.on('agent_before_settle', async (event) => {
          if (holds >= 1) return undefined;
          const entries = Array.isArray(event?.entries) ? event.entries : [];
          if (job.arm === 'prose-broad-verification') {
            holds += 1;
            return {
              entries: [...entries, { type: 'custom_message', customType: 'modulator-finish-refusal', content: PROSE_BROAD_HOLD, display: false }],
              continue: true,
            };
          }
          const msg = radar.formatUnverifiedScopeHold();
          if (msg) {
            holds += 1;
            return {
              entries: [...entries, { type: 'custom_message', customType: 'modulator-finish-refusal', content: msg, display: false }],
              continue: true,
            };
          }
          return undefined;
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
    const gaps = radar.computeUnverifiedGaps();

    const mark = episodeMark(res.error, grade.ok ? 'P' : 'F');

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      lang: task.lang,
      category: task.category,
      arm: job.arm,
      mark,
      stage: grade.stage,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      turns,
      holds,
      unverifiedSiblingsAtEnd: gaps.unverifiedSiblings.length,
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
      const pilotTasks = new Set(['mlgp-01', 'mlgp-02', 'mlgp-04', 'mlgp-05']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-build' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study J Go+Python stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} (${obs.lang}) -> ${obs.mark} (${obs.stage}) unvSib=${obs.unverifiedSiblingsAtEnd} $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study J stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study J (multilang-go-python-radar-cert): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} (${obs.lang}) | ${obs.arm} -> ${obs.mark} holds=${obs.holds} unvSib=${obs.unverifiedSiblingsAtEnd} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study J complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
