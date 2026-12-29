// Live paired build runner for Bet 1: Background Trajectory-Conditioned Program Facts
// vs Stock Build vs Cold Unfiltered Static Warning Dump.
// Uses Pi's sanctioned in-process runtime (`loadHostPi` + `openModelRuntime` + `runInProcessSession`)
// and real shipped `createPiHookController` (`src/adapters/pi/pi-hooks.mjs`).

import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import {
  createPiAdapter,
  createPiHookController,
} from '../../../src/adapters/pi/index.mjs';
import {
  buildWorkspaceProgramGraph,
  createBackgroundFactsWorker,
  findCrossFileImpacts,
  formatBackgroundFactsPacket,
} from './prototype/background-facts.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { TASKS } from './tasks.mjs';
import { gradeTaskDir, materializeGitWorkspace } from './workspace.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialId = process.env.TRIAL_ID || 'multifile-shadow-trajectory-facts';
const trialDir = join(here, 'trials', trialId);
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'tencent/hy4.1-flash': 'openrouter-tencent/tencent/hy4.1-flash',
  'deepseek/deepseek-v4.1-flash-1214': 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
  'mistralai/mistral-5-nano': 'openrouter-mistral-contributor/mistralai/mistral-5-nano',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
};

// Isolate Bet 1 from unrelated built-in JS guards so the paired contrast measures Bet 1 cleanly.
const ISOLATED_DISABLED_RULES = [
  'rothermel-verify',
  'fresh-self-review',
  'caller-frame-mutation-guard',
  'cross-clause-reuse-check',
  'workbench-compaction-bridge',
  'return-shape-guard',
  'exception-contract-guard',
  'http-route-guard',
  'pubsub-guard',
  'sink-taint-guard',
  'unread-coherence',
  'acquire-release-guard',
  'hoare-shared-guard',
  'gray-async-toctou-guard',
  'retry-guard',
  'schema-query-guard',
  'json-wire-guard',
  'dimensional-guard',
  'nonvacuous-test-guard',
  'ochiai-failing-test-triage',
  'codegen-provenance',
  'esm-linker-facts',
];

const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const smokeOnly = process.argv.includes('--smoke');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function buildColdStaticNoise(cwd, editedPath) {
  const g = buildWorkspaceProgramGraph(cwd);
  const impacts = findCrossFileImpacts(g, [editedPath], { maxDepth: 3 });
  const impactLines = impacts.slice(0, 6).map(
    (c) => `- [SAST-CALLER] ${c.file}:${c.line} references ${c.symbol}: ${c.excerpt}`,
  );
  // Representative unfiltered SAST advisories mirroring the 76% FP noise profile in Tencent/IRIS studies.
  const boilerplateFps = [
    `- [SAST-INFO] ${editedPath}: potential unvalidated input propagation (review all call sites manually).`,
    `- [SAST-STYLE] ${editedPath}: implicit numeric coercion or null-dereference candidate detected by heuristic scan.`,
    `- [SAST-PERF] ${editedPath}: synchronous allocation inside exported helper may allocate per call.`,
  ];
  return [
    '[static-analysis-scan] Warnings after edit:',
    ...impactLines,
    ...boilerplateFps,
  ].join('\n');
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.005) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  assert.ok(task, `Unknown task ${job.task}`);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, `Model resolve failed for ${ref}: ${resolved.error}`);

  const dir = materializeGitWorkspace(task.files, `btf-${job.task}-${job.arm}-`);
  const startMs = Date.now();
  let turns = 0;
  let holds = 0;
  let midEditBytes = 0;
  let lastBgStats = null;
  let lastBgSnapshot = null;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  try {
    const adapter = createPiAdapter({ allowReviewCalls: false });
    const engine = createEngine({
      packs: [],
      registry: createDefaultRegistry(),
      capabilities: adapter.getCapabilities(),
    });
    const controller = createPiHookController({
      cwd: dir,
      adapter,
      engine,
      role: 'build',
      mode: 'active',
      disabledRules: ISOLATED_DISABLED_RULES,
      backgroundFacts: job.arm === 'background-trajectory-facts'
        ? { shadowTests: true, debounceMs: 0, holdAtFinish: true, includeUncoveredDiffLines: true }
        : false,
      onFinishResult: (res) => {
        if (res?.hold === 'background-facts') holds += 1;
        if (res?.backgroundFacts) lastBgSnapshot = res.backgroundFacts;
      },
    });

    const extensionFactory = (pi) => {
      controller.attachToPi(pi);
      // Enforce maxTurns=14 cleanly
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > 14) abort.abort();
      });
      if (job.arm === 'cold-static-dump') {
        pi.on('tool_result', (ev) => {
          const tName = String(ev?.toolName ?? '').toLowerCase();
          if ((tName === 'edit' || tName === 'write') && !ev.isError) {
            const p = ev?.input?.path || '';
            if (p && !p.startsWith('test/')) {
              const noise = buildColdStaticNoise(dir, p);
              midEditBytes += Buffer.byteLength(noise, 'utf8');
              return {
                content: [...(ev.content ?? []), { type: 'text', text: noise }],
                isError: false,
              };
            }
          }
          return undefined;
        });
      }
    };

    const prompt = [
      'Complete the following task in this repository. Use the provided tools to inspect, edit, and verify your work, then conclude concisely once done.',
      '',
      task.task,
    ].join('\n');

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      thinking: 'low',
      tools: ['read', 'edit', 'write', 'bash', 'ls'],
      extensionFactories: [extensionFactory],
      input: prompt,
      signal: abort.signal,
    });

    const cutoff = abort.signal.aborted;
    const st = controller.getState();
    lastBgStats = st.backgroundFacts?.stats ?? null;
    if (!lastBgSnapshot && st.backgroundFacts?.latest) {
      lastBgSnapshot = st.backgroundFacts.latest;
    }
    await controller.endExtraChecks();

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const elapsedMs = Date.now() - startMs;
    const grade = gradeTaskDir(task, dir);
    const mark = cutoff ? 'C' : res.error ? 'I' : grade.ok ? 'P' : 'F';

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      arm: job.arm,
      category: task.category,
      mark,
      stage: grade.stage,
      unitOk: grade.unitOk,
      usd: Number(usd.toFixed(6)),
      elapsedMs,
      turns,
      holds,
      midEditBytes,
      cacheHit: lastBgSnapshot?.cacheHit ?? null,
      finishWaitMs: lastBgSnapshot?.finishWaitMs ?? null,
      bgStats: lastBgStats,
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
    if (smokeOnly) {
      const smokeJobs = jobs.filter((j) => j.task === 'btf-01-barrel-discount' && j.model === 'tencent/hy4.1-flash');
      for (const job of smokeJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log('SMOKE', JSON.stringify(obs));
      }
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
    console.log(`Bet 1 trial: ${jobs.length} total jobs, ${existing.length} already done, ${pending.length} remaining (budget $${plan.budgetUsd})`);

    const results = [...existing];
    let idx = 0;

    async function worker() {
      while (idx < pending.length) {
        const myIdx = idx++;
        const job = pending[myIdx];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} (${obs.stage}) turns=${obs.turns} holds=${obs.holds} cacheHit=${obs.cacheHit} wait=${obs.finishWaitMs}ms $${obs.usd.toFixed(5)} (total $${spentRef.usd.toFixed(4)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Bet 1 trial complete: ${results.length}/${jobs.length} observations, total spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
