import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { gradeTaskDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { formatShadowSpyHoldMessage, runShadowSpyHarvestAndFuzz } from './prototype/spy-harvester.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-spy-harvest');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'deepseek/deepseek-v4.1-flash-1214': 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'tencent/hy4.1-flash': 'openrouter-tencent/tencent/hy4.1-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 6);

const PROSE_CHECKLIST = [
  '[modulator: invariant-checklist] Before finishing, double-check your edited code for three common invariant bugs that happy-path unit tests miss:',
  '1. Caller-input immutability: do not mutate caller-owned arrays or objects in place.',
  '2. Repeated-call and post-error state isolation: verify consecutive calls and calls after thrown errors do not leak module state.',
  '3. Empty/missing-option boundary safety: avoid returning NaN on empty arrays or crashing on missing optional nested fields.',
  'Fix any genuine defect you find and re-run tests.',
].join('\n');

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.005) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.files, `ssih-${job.task}-${job.arm}-`);
  const startMs = Date.now();
  let turns = 0;
  let holds = 0;
  let harvestedCalls = 0;
  let violationsFound = 0;
  const editedFiles = new Set();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 12) abort.abort();
      });
      pi.on('tool_result', (ev) => {
        const tName = String(ev?.toolName ?? '').toLowerCase();
        const p = String(ev?.input?.path ?? '').replace(/^\.\//, '');
        if ((tName === 'edit' || tName === 'write') && p && !p.startsWith('test/') && !ev.isError) {
          editedFiles.add(p);
        }
        return undefined;
      });
      pi.on('agent_before_settle', async (event) => {
        if (holds >= 1 || editedFiles.size === 0) return undefined;
        const entries = Array.isArray(event?.entries) ? event.entries : [];
        const holdWith = (content) => ({
          entries: [
            ...entries,
            { type: 'custom_message', customType: 'modulator-finish-refusal', content, display: false },
          ],
          continue: true,
        });
        if (job.arm === 'prose-invariant-checklist') {
          holds += 1;
          return holdWith(PROSE_CHECKLIST);
        }
        if (job.arm === 'shadow-spy-harvest-fuzz') {
          const spy = await runShadowSpyHarvestAndFuzz({
            cwd: dir,
            editedFiles: [...editedFiles],
            testFiles: [task.unitTestFile],
          });
          harvestedCalls = spy.totalCalls;
          violationsFound = spy.violations.length;
          const msg = formatShadowSpyHoldMessage(spy);
          if (msg) {
            holds += 1;
            return holdWith(msg);
          }
        }
        return undefined;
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
      input: `Complete the following task in this repository. Use the tools to inspect, edit, and verify your work, then conclude concisely.\n\n${task.task}`,
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const grade = gradeTaskDir(task, dir);
    const mark = res.error && !grade.ok && turns === 0 ? 'I' : (grade.ok ? 'P' : 'F');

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
      harvestedCalls,
      violationsFound,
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
  const obsPath = join(trialDir, 'observations.json');

  try {
    let existing = [];
    if (existsSync(obsPath)) {
      const prev = JSON.parse(readFileSync(obsPath, 'utf8'));
      if (prev.planHash === planHash && Array.isArray(prev.observations)) {
        existing = prev.observations;
        spentRef.usd = existing.reduce((s, r) => s + (r.usd || 0), 0);
      }
    }
    const done = new Set(existing.map((r) => `${r.model}|${r.repeat}|${r.task}|${r.arm}`));
    const pending = jobs.filter((j) => !done.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
    console.log(`Study 2 (shadow-spy-input-harvesting): ${jobs.length} total, ${pending.length} pending`);
    const results = [...existing];
    let idx = 0;

    async function worker() {
      while (idx < pending.length) {
        const my = idx++;
        const obs = await runSingleJob({ piAgent, modelRuntime, job: pending[my], spentRef });
        results.push(obs);
        writeFileSync(obsPath, JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2), 'utf8');
        console.log(`[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} (${obs.stage}) holds=${obs.holds} harv=${obs.harvestedCalls} viol=${obs.violationsFound} $${obs.usd.toFixed(5)} (tot $${spentRef.usd.toFixed(4)})`);
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study 2 complete: ${results.length}/${jobs.length}, total $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
