// 3-Arm Blinded Paired Build Runner for Study 8 (non-destructive-representation-consumer-sweep):
// - `stock-build`: control
// - `arm-a-zero-hold-public-equivalence`: 0-hold 1-shot first-green `tool_result` public-equivalence question
// - `arm-b-reviewer-only-audit`: deterministic audit note returned to the builder after F0.

import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { runNonDestructiveConsumerSweep } from './prototype/non-destructive-sweep.mjs';
import { TASKS } from './tasks.mjs';
import { gradeWorkspace } from './grade.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-non-destructive-sweep');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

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
  let turnsUsed = 0;
  let preF0Turns = null;
  let zeroHoldNotesFired = 0;
  let reviewerAuditFired = 0;
  let f0Grade = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 115_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 16) abort.abort();
      });

      // Arm A: 0-hold non-blocking 1-shot public-equivalence question on first green test run
      pi.on('tool_result', (event) => {
        if (job.arm !== 'arm-a-zero-hold-public-equivalence' || zeroHoldNotesFired >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0 || !/\b(?:go\s+test|node\s+--test)\b/.test(cmd)) return undefined;

        const sweep = runNonDestructiveConsumerSweep({ cwd: dir });
        if (!sweep.triggered) return undefined;
        zeroHoldNotesFired += 1;
        const note = `\n\n[modulator: public-equivalence-check (non-blocking)]\n${sweep.bullets.map((b) => `- ${b}`).join('\n')}`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: note }] };
      });

      // Capture F0 before returning Arm B's audit note to the builder.
      pi.on('agent_before_settle', async (event) => {
        if (f0Grade === null) {
          f0Grade = gradeWorkspace(task, dir, { measureFallback: false }).ok;
          preF0Turns = turnsUsed;
        }
        if (job.arm !== 'arm-b-reviewer-only-audit' || reviewerAuditFired >= 1) return undefined;

        const sweep = runNonDestructiveConsumerSweep({ cwd: dir });
        if (!sweep.triggered) return undefined;
        // Respect explicit SPEC.md raw-by-spec exception so reviewer-only audit doesn't waste turns on raw controls!
        const specText = readFileSync(join(dir, 'SPEC.md'), 'utf8');
        const filtered = sweep.unmigratedConsumers.filter((c) => !new RegExp(`Explicit exception[^\\n]*${c.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(specText));
        if (filtered.length === 0) return undefined;

        reviewerAuditFired += 1;
        const msg = [
          '[isolated-review: public-operation-consistency]',
          ...filtered.slice(0, 2).map(
            (c) => `- Review finding: \`${c.path}:${c.line}\` reads raw \`.${c.rawAccessor}\` directly while sibling commands handle layered visibility. Verify with a shadowed layered input and update \`${c.path}\` while preserving the non-layered fallback.`,
          ),
        ].join('\n');
        const entries = Array.isArray(event?.entries) ? event.entries : [];
        return {
          entries: [
            ...entries,
            { type: 'custom_message', customType: 'modulator-review-finding', content: msg, display: false },
          ],
          continue: true,
        };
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
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 16);
    const finalGrade = gradeWorkspace(task, dir);
    const f0Pass = f0Grade === null ? finalGrade.ok : f0Grade;
    const mark = cutoff ? 'C' : (finalGrade.ok ? 'P' : 'F');

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      lang: task.lang,
      category: task.category,
      arm: job.arm,
      mark,
      f0Pass,
      finalPass: finalGrade.ok,
      fallbackPreserved: finalGrade.fallbackOk,
      rescued: !f0Pass && mark === 'P',
      preF0Turns: preF0Turns ?? turnsUsed,
      turnsUsed,
      zeroHoldNotesFired,
      reviewerAuditFired,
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
    const pilotTasks = ['ndrs-01', 'ndrs-02', 'ndrs-04', 'ndrs-05'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) jobs.push({ model, repeat: 1, task, arm: 'stock-build' });
    }
    console.log(`Study 8 stock-build pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} (${r.lang}) -> ${r.mark} f0=${r.f0Pass} fb=${r.fallbackPreserved} turns=${r.turnsUsed} $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 8 stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 8 (non-destructive-representation-consumer-sweep): ${allJobs.length} episodes (3-arm A/B)`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(
      `[${done}/${allJobs.length}] ${r.model} | ${r.task} (${r.lang}) | ${r.arm} -> ${r.mark} f0=${r.f0Pass}->${r.finalPass} fb=${r.fallbackPreserved} preF0=${r.preF0Turns} tot=${r.turnsUsed} $${r.usd.toFixed(5)}`,
    );
    return r;
  });

  writeFileSync(
    join(trialDir, 'observations.json'),
    JSON.stringify({
      planHash,
      date: new Date().toISOString().slice(0, 10),
      fallbackMeasurement: 'independent',
      totalUsd: Number(spentRef.usd.toFixed(6)),
      observations,
    }, null, 2) + '\n',
    'utf8',
  );
  console.log(`Study 8 complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
