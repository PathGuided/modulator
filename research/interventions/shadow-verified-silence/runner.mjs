import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { gradeTaskDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  createShadowVerifiedSilenceController,
  detectStaticSuspicions,
  formatMidEditStaticGuard,
} from './prototype/shadow-silence.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-verified-silence');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'deepseek/deepseek-v4.1-flash-1214': 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'tencent/hy4.1-flash': 'openrouter-tencent/tencent/hy4.1-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 6);

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.005) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.files, `svs-${job.task}-${job.arm}-`);
  const startMs = Date.now();
  let turns = 0;
  let holds = 0;
  let midEditBytes = 0;
  let suppressed = 0;
  let totalBuffered = 0;
  let cacheHit = null;
  let finishWaitMs = null;
  const readDirectory = new Map();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);
  const silenceCtrl = job.arm === 'shadow-verified-silence'
    ? createShadowVerifiedSilenceController({ cwd: dir, debounceMs: 0 })
    : null;

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      pi.on('tool_result', (ev) => {
        const tName = String(ev?.toolName ?? '').toLowerCase();
        const p = String(ev?.input?.path ?? '').replace(/^\.\//, '');
        if (tName === 'read' && p && !ev.isError) {
          const start = Number(ev?.input?.offset) || 1;
          const end = start + (Number(ev?.input?.limit) || 200);
          const prev = readDirectory.get(p) ?? { intervals: [] };
          prev.intervals.push([start, end]);
          readDirectory.set(p, prev);
        }
        if ((tName === 'edit' || tName === 'write') && p && !p.startsWith('test/') && !ev.isError) {
          if (job.arm === 'mid-edit-static-guards') {
            const sus = detectStaticSuspicions(dir, p);
            const note = formatMidEditStaticGuard(sus);
            if (note) {
              midEditBytes += Buffer.byteLength(note, 'utf8');
              return { content: [...(ev.content ?? []), { type: 'text', text: note }], isError: false };
            }
          } else if (silenceCtrl) {
            silenceCtrl.onEdit(p, readDirectory, null);
          }
        }
        return undefined;
      });
      if (silenceCtrl) {
        pi.on('agent_before_settle', async (event) => {
          if (holds >= 1) return undefined;
          const ev = await silenceCtrl.evaluateAtFinish({ readDirectory });
          suppressed = ev.suppressed;
          totalBuffered = ev.totalBuffered;
          cacheHit = ev.snapshot?.cacheHit ?? null;
          finishWaitMs = ev.snapshot?.finishWaitMs ?? null;
          if (ev.hold && ev.reason) {
            holds += 1;
            const entries = Array.isArray(event?.entries) ? event.entries : [];
            return {
              entries: [
                ...entries,
                { type: 'custom_message', customType: 'modulator-finish-refusal', content: ev.reason, display: false },
              ],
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
      midEditBytes,
      suppressed,
      totalBuffered,
      cacheHit,
      finishWaitMs,
      error: res.error ?? null,
    };
  } finally {
    clearTimeout(timeout);
    silenceCtrl?.dispose();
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
    console.log(`Study 1 (shadow-verified-silence): ${jobs.length} total, ${pending.length} pending`);
    const results = [...existing];
    let idx = 0;

    async function worker() {
      while (idx < pending.length) {
        const my = idx++;
        const obs = await runSingleJob({ piAgent, modelRuntime, job: pending[my], spentRef });
        results.push(obs);
        writeFileSync(obsPath, JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2), 'utf8');
        console.log(`[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} (${obs.stage}) holds=${obs.holds} midB=${obs.midEditBytes} sup=${obs.suppressed}/${obs.totalBuffered} $${obs.usd.toFixed(5)} (tot $${spentRef.usd.toFixed(4)})`);
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study 1 complete: ${results.length}/${jobs.length}, total $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
