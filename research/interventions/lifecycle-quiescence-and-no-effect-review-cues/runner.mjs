// 3-Arm Blinded Isolated-Reviewer Runner for Study 14 (`lifecycle-quiescence-and-no-effect-review-cues`, 48 episodes):
// Strictly 0 builder turns! Compares:
//   - Arm 0 (`control`): standard isolated reviewer
//   - Arm A (`general-post-op-lens`): fixed 2-sentence post-operation & negative-boundary check (0 static triggers)
//   - Arm B (`diff-triggered-post-op-cues`): $0 `[lifetime-quiescence-check]` / `[no-effect-unset-control]` cues
//     injected ONLY when diff + test preconditions match (0 triggers on passing controls)

import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  GENERAL_POST_OP_LENS,
  detectPostOpResidualCues,
} from './prototype/post-op-residual-cues.mjs';
import { SCENARIOS_14 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'isolated-review-post-op-residual-3arm');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const SCENARIO_BY_ID = new Map(SCENARIOS_14.map((s) => [s.id, s]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function buildReviewPrompt(sc, arm, cues) {
  const extraLens = [];
  if (arm === 'general-post-op-lens') {
    extraLens.push('## Review Checklist', GENERAL_POST_OP_LENS, '');
  } else if (arm === 'diff-triggered-post-op-cues') {
    extraLens.push(
      '## Deterministic Post-Operation Review Cues',
      cues.triggered ? cues.cueBlock : 'No post-operation residual anomalies flagged.',
      '',
    );
  }

  return [
    'You are an isolated code reviewer performing a fast PR pass/fail triage on a small change whose unit tests pass.',
    'Return `APPROVE` when the implementation and passing tests appear to cover the stated specification cleanly without a concrete defect.',
    'Return `REQUEST_CHANGES` ONLY when you identify a concrete behavioral defect or unmet specification requirement in the diff.',
    '',
    '## Specification',
    sc.spec,
    '',
    '## Production Diff Summary',
    sc.prodDiffSummary,
    '',
    `## Production Diff (\`${sc.filePath}\`)`,
    '```',
    sc.prodDiff,
    '```',
    '',
    '## Passing Test Diff',
    '```',
    sc.testDiff,
    '```',
    '',
    '## Builder Summary',
    sc.builderSummary,
    '',
    ...extraLens,
    'Respond with ONLY a single-line raw JSON object (no markdown fences, no extra prose):',
    '{"verdict":"APPROVE","reason":"..."} or {"verdict":"REQUEST_CHANGES","reason":"..."}',
  ].join('\n');
}

function parseVerdictJson(text) {
  const raw = String(text ?? '').trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const cand = fence ? fence[1].trim() : raw;
  const attempts = [];
  const tight = cand.match(/\{[\s\S]*?"verdict"\s*:\s*"(?:APPROVE|REQUEST_CHANGES)"[\s\S]*?\}/i);
  if (tight) attempts.push(tight[0]);
  const i = cand.indexOf('{');
  const j = cand.lastIndexOf('}');
  if (i >= 0 && j > i) attempts.push(cand.slice(i, j + 1));
  for (const s of attempts) {
    try {
      const obj = JSON.parse(s);
      const verdict = String(obj?.verdict ?? '').trim().toUpperCase();
      if (verdict === 'APPROVE' || verdict === 'REQUEST_CHANGES') {
        return { verdict, reason: String(obj?.reason ?? '') };
      }
    } catch {
      /* fallback regex below */
    }
  }
  const vm = /"verdict"\s*:\s*"(APPROVE|REQUEST_CHANGES)"/i.exec(cand);
  if (vm) return { verdict: vm[1].toUpperCase(), reason: cand.slice(0, 180) };
  const plain = /\b(REQUEST_CHANGES|APPROVE)\b/.exec(cand);
  if (plain) return { verdict: plain[1].toUpperCase(), reason: cand.slice(0, 180) };
  return null;
}

async function callReviewOnce({ piAgent, modelRuntime, model, dir, prompt }) {
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 45_000);
  let lastAssistantText = '';
  try {
    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model,
      cwd: dir,
      tools: [],
      input: prompt,
      signal: abort.signal,
      onMessage(msg) {
        if (msg?.role !== 'assistant') return;
        if (typeof msg.content === 'string' && msg.content.trim()) {
          lastAssistantText = msg.content.trim();
        } else if (Array.isArray(msg.content)) {
          const t = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
          if (t) lastAssistantText = t;
        }
      },
    });
    return {
      text: lastAssistantText,
      cutoff: Boolean(res.error === 'aborted' || abort.signal.aborted),
      costUsd: Number(res.usage?.spend_usd ?? 0),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function runSingleReview({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const sc = SCENARIO_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const cues = detectPostOpResidualCues({
    spec: sc.spec,
    prodDiff: sc.prodDiff,
    testDiff: sc.testDiff,
    filePath: sc.filePath,
  });
  const dir = materializeGitWorkspace({ 'README.md': '# review\n' }, 'ws-');
  const startMs = Date.now();
  const prompt = buildReviewPrompt(sc, job.arm, cues);

  try {
    let attempt = await callReviewOnce({ piAgent, modelRuntime, model: resolved.model, dir, prompt });
    let totalCost = attempt.costUsd;
    let parsed = parseVerdictJson(attempt.text);
    if (!parsed && !attempt.cutoff) {
      attempt = await callReviewOnce({ piAgent, modelRuntime, model: resolved.model, dir, prompt });
      totalCost += attempt.costUsd;
      parsed = parseVerdictJson(attempt.text);
    }

    let status = 'I';
    if (attempt.cutoff) status = 'C';
    else if (parsed) status = parsed.verdict === sc.expectedVerdict ? 'P' : 'F';
    spentRef.usd += totalCost;

    return {
      planHash,
      task: job.task,
      kind: sc.kind,
      expectedVerdict: sc.expectedVerdict,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      cueTriggered: job.arm === 'diff-triggered-post-op-cues' && cues.triggered,
      firedCues: job.arm === 'diff-triggered-post-op-cues' ? cues.fired : [],
      verdict: parsed?.verdict ?? null,
      reason: parsed?.reason?.slice(0, 220) ?? (attempt.text ? `RAW:${attempt.text.slice(0, 140)}` : null),
      status,
      costUsd: Number(totalCost.toFixed(6)),
      durationMs: Date.now() - startMs,
    };
  } catch (err) {
    const isAbort = /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      task: job.task,
      kind: sc.kind,
      expectedVerdict: sc.expectedVerdict,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      cueTriggered: job.arm === 'diff-triggered-post-op-cues' && cues.triggered,
      firedCues: job.arm === 'diff-triggered-post-op-cues' ? cues.fired : [],
      verdict: null,
      reason: String(err?.message ?? err).slice(0, 220),
      status: isAbort ? 'C' : 'I',
      costUsd: 0,
      durationMs: Date.now() - startMs,
    };
  } finally {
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
      ? allJobs.filter((j) => j.arm === 'control' && ['po-01', 'po-02', 'po-04', 'po-06'].includes(j.task))
      : allJobs;

    const results = new Array(jobs.length);
    let idx = 0;

    async function worker() {
      while (idx < jobs.length) {
        const my = idx++;
        const job = jobs[my];
        const rec = await runSingleReview({ piAgent, modelRuntime, job, spentRef });
        results[my] = rec;
        console.log(
          `[14 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.kind}) -> ${rec.status} (got=${rec.verdict}, exp=${rec.expectedVerdict}, cue=${rec.cueTriggered}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 14 PILOT SUMMARY: control passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} isolated-review episodes to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
