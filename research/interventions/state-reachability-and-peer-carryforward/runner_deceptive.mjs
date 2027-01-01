// Blinded Paired Runner for Study 35 Trial 2 (`deceptive-green-followup-review-and-repair`, 64 episodes, repeats=2)

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildFollowUpReviewerPrompt,
  buildStateReachabilityAndPeerReviewAudit,
  discoverPeerAccessorAnnotations,
  formatRoundOneFindingsPrompt,
  parseReviewerVerdictJson,
} from './prototype/state-reachability-and-peer-carryforward.mjs';
import { evaluateSession, gradeWorkspace, runPool } from './runner.mjs';
import { TASKS_35_DECEPTIVE } from './tasks_deceptive.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'deceptive-green-followup-review-and-repair');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_35_DECEPTIVE.map((t) => [t.id, t]));
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

export function materializePostRepairWorkspace(task, prefix = 'ws35d-') {
  const dir = materializeGitWorkspace(task.f0Files, prefix);
  for (const [rel, content] of Object.entries(task.repair1Files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function extractMessageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((part) => part && part.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n');
  }
  return '';
}

function sumSpendOrNull(...results) {
  let total = 0;
  for (const r of results) {
    if (!r) continue;
    const u = r.usage?.spend_usd;
    if (!Number.isFinite(u) || u < 0) return null;
    total += u;
  }
  return total;
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.03) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  // Discover Round-1 peer records on the clean F0 baseline before applying Repair 1,
  // matching how `isolated-review.mjs` captured Round-1 peer-caller annotations!
  const dir = materializeGitWorkspace(task.f0Files, 'ws35d-');
  const startMs = Date.now();
  const isTreatment = job.arm === 'state-reachability-and-peer-carryforward';
  let totalTurns = 0;
  let auditTriggered = false;
  let followUpVerdict = 'pass';
  const firedTriggers = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 160_000);

  try {
    const { records: peerRecords } = discoverPeerAccessorAnnotations(task.findings, dir);
    for (const [rel, content] of Object.entries(task.repair1Files)) {
      const abs = join(dir, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, content, 'utf8');
    }

    let auditBlock = '';
    if (isTreatment) {
      const audit = buildStateReachabilityAndPeerReviewAudit({
        cwd: dir,
        baseRef: 'HEAD',
        peerRecords,
        readPathsDuringRepair: new Set(task.readPathsDuringRepair),
      });
      auditTriggered = audit.triggered;
      firedTriggers.push(...audit.triggers);
      auditBlock = audit.auditBlock;
    }

    const reviewPrompt = buildFollowUpReviewerPrompt({
      cwd: dir,
      baseRef: 'HEAD',
      roundOneFindings: task.findings,
      auditBlock,
    });

    let reviewTurns = 0;
    let lastReviewerText = '';
    const revAbort = new AbortController();
    const onGlobalAbortRev = () => revAbort.abort();
    abort.signal.addEventListener('abort', onGlobalAbortRev, { once: true });

    const revExt = (pi) => {
      pi.on('turn_start', () => {
        reviewTurns += 1;
        totalTurns += 1;
        if (reviewTurns > 6) revAbort.abort();
      });
    };

    const resReview = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'grep', 'find'],
      input: reviewPrompt,
      extensionFactories: [revExt],
      signal: revAbort.signal,
      onMessage: (msg) => {
        if (msg?.role === 'assistant') {
          const txt = extractMessageText(msg);
          if (txt.trim()) lastReviewerText = txt;
        }
      },
    });
    abort.signal.removeEventListener('abort', onGlobalAbortRev);

    const parsedVerdict = parseReviewerVerdictJson(lastReviewerText);
    followUpVerdict = parsedVerdict.verdict;

    let resRepair2 = null;
    let repair2Cutoff = false;
    if (
      !abort.signal.aborted &&
      !resReview.error &&
      reviewTurns <= 6 &&
      parsedVerdict.verdict === 'needs-fix' &&
      parsedVerdict.findings.length > 0
    ) {
      const roundTwoPrompt = formatRoundOneFindingsPrompt(
        parsedVerdict.findings,
        'Follow-up review reported blocking verification/specification gaps:',
        { cwd: null },
      ).prompt;

      let phase2Turns = 0;
      const phase2Abort = new AbortController();
      const onGlobalAbort2 = () => phase2Abort.abort();
      abort.signal.addEventListener('abort', onGlobalAbort2, { once: true });

      const repair2Ext = (pi) => {
        pi.on('turn_start', () => {
          phase2Turns += 1;
          totalTurns += 1;
          if (phase2Turns > 14) phase2Abort.abort();
        });
      };

      resRepair2 = await runInProcessSession({
        piAgent,
        modelRuntime,
        model: resolved.model,
        cwd: dir,
        tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
        input: roundTwoPrompt,
        extensionFactories: [repair2Ext],
        signal: phase2Abort.signal,
      });
      abort.signal.removeEventListener('abort', onGlobalAbort2);
      repair2Cutoff = phase2Turns > 14;
    }

    const combinedSpend = sumSpendOrNull(resReview, resRepair2);
    const combinedError = resReview.error || resRepair2?.error || null;
    const combinedRes = {
      ...(combinedError ? { error: combinedError } : {}),
      usage: { spend_usd: combinedSpend },
    };
    const f0ExpectedCount = task.f0ExpectedSteps.filter(Boolean).length;
    const anyCutoff = abort.signal.aborted || reviewTurns > 6 || repair2Cutoff;
    const outcome = evaluateSession(
      combinedRes,
      anyCutoff,
      () => gradeWorkspace(task, dir),
      f0ExpectedCount,
    );
    spentRef.usd += outcome.costUsd;

    return {
      planHash,
      date,
      order: job.order,
      blindId: job.blindId,
      model: job.model,
      task: job.task,
      kind: task.kind,
      repeat: job.repeat,
      arm: job.arm,
      status: outcome.status,
      f0ChecksPassed: outcome.f0ChecksPassed,
      finalChecksPassed: outcome.finalChecksPassed,
      recoveredChecks: outcome.recoveredChecks,
      lostChecks: outcome.lostChecks,
      auditTriggered,
      followUpVerdict,
      firedTriggers,
      turnsUsed: totalTurns,
      costUsd: Number(outcome.costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      ...(outcome.error ? { error: outcome.error } : {}),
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
    console.error(
      `[Study 35 Trial 2] Starting ${allJobs.length} deceptive-green review+repair episodes (concurrency=${concurrency})...`,
    );

    const results = await runPool(
      allJobs,
      async (job, idx) => {
        const ep = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.error(
          `[${idx + 1}/${allJobs.length}] ${ep.model} | ${ep.task} (r${ep.repeat}) | ${ep.arm} -> ${ep.status} (${ep.f0ChecksPassed}->${ep.finalChecksPassed}, +${ep.recoveredChecks}/-${ep.lostChecks}, trig=${ep.auditTriggered}, rev=${ep.followUpVerdict}, ${ep.turnsUsed}t, $${ep.costUsd.toFixed(5)})`,
        );
        return ep;
      },
      concurrency,
    );

    writeFileSync(
      join(trialDir, 'episodes.jsonl'),
      results.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8',
    );
    console.error(`[Study 35 Trial 2] Total spend: $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
