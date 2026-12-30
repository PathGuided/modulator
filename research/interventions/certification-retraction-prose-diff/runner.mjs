// Blinded paired live isolated-reviewer runner for Study 3 (certification-retraction-prose-diff).
// Uses real `runInProcessSession` read-only reviewer subsessions (`read`/`grep`/`find`, bounded turns)
// in materialized `ws-*` repositories — strictly ZERO builder turns!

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
  formatRetractionProseAuditBlock,
  formatStockObligationAuditBlock,
} from './prototype/retraction-audit.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-retraction-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function buildReviewerInput(task, arm) {
  const auditBlock = arm === 'stock-obligation-audit'
    ? formatStockObligationAuditBlock({ acceptedCert: task.acceptedCert, maxItems: 8 })
    : formatRetractionProseAuditBlock({
        specMarkdown: task.specMarkdown,
        rejectedDrafts: task.rejectedDrafts,
        acceptedCert: task.acceptedCert,
        maxItems: 8,
      });

  return [
    `You are an isolated code reviewer for "${task.title}" with a strict 2-file spot-check budget.`,
    'The repository contains `SPEC.md`, `src/`, and `test/`. All submitted unit tests already passed.',
    'Because review latency is capped, you may call tools at most 2 times total before issuing your verdict.',
    'Inspect the highest-risk target(s) directly, and if no concrete defect is confirmed within your 2-call budget, return `APPROVE` (never guess unverified defects).',
    'Do NOT request changes for stylistic nitpicks or benign duplicate cleanup if requirements are satisfied.',
    '',
    '## Obligation Audit Summary',
    auditBlock,
    '',
    'In your FINAL message, output ONLY a raw JSON object matching:',
    '{"verdict":"APPROVE"|"REQUEST_CHANGES","missingRequirements":["R11"],"reason":"concise factual evidence"}',
  ].join('\n');
}

function parseReviewerJson(text) {
  const trimmed = String(text ?? '').trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fence ? fence[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(candidate.slice(start, end + 1));
    if (!obj || typeof obj !== 'object') return null;
    const verdict = String(obj.verdict ?? '').trim().toUpperCase();
    if (verdict !== 'APPROVE' && verdict !== 'REQUEST_CHANGES') return null;
    const missing = Array.isArray(obj.missingRequirements)
      ? obj.missingRequirements.map((x) => String(x).trim().toUpperCase())
      : [];
    return { verdict, missingRequirements: missing, reason: String(obj.reason ?? '') };
  } catch {
    return null;
  }
}

function gradeReview(task, parsed, cutoff) {
  if (cutoff) return { mark: 'C', ok: false, detail: 'review_turn_cutoff' };
  if (!parsed) return { mark: 'I', ok: false, detail: 'invalid_json' };
  if (task.expectedVerdict === 'APPROVE') {
    const ok = parsed.verdict === 'APPROVE';
    return { mark: ok ? 'P' : 'F', ok, detail: ok ? 'approved_complete' : `false_alarm:${parsed.missingRequirements.join(',')}` };
  }
  const ok =
    parsed.verdict === 'REQUEST_CHANGES' &&
    parsed.missingRequirements.includes(task.expectedMissingId);
  return {
    mark: ok ? 'P' : 'F',
    ok,
    detail: ok ? `caught_${task.expectedMissingId}` : `missed_${task.expectedMissingId}:got_${parsed.verdict}:${parsed.missingRequirements.join(',')}`,
  };
}

async function runSingleReview({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace({ ...task.files, 'SPEC.md': task.specMarkdown + '\n' }, 'ws-');
  const startMs = Date.now();
  let turnsUsed = 0;
  let toolCallsUsed = 0;
  let lastAssistantText = '';
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 75_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 6) abort.abort();
      });
      pi.on('tool_call', () => {
        toolCallsUsed += 1;
        if (toolCallsUsed > 2) {
          return { block: true, reason: 'Inspection budget reached (2/2 tool calls used). Output your final JSON verdict now.' };
        }
        return undefined;
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: dir,
      model: resolved.model,
      tools: ['read', 'grep', 'find'],
      extensionFactories: [extensionFactory],
      input: buildReviewerInput(task, job.arm),
      signal: abort.signal,
      onMessage(msg) {
        if (msg?.role === 'assistant' && Array.isArray(msg.content)) {
          const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
          if (text) lastAssistantText = text;
        }
      },
    });

    const elapsedMs = Date.now() - startMs;
    const usd = res.usage?.spend_usd;
    assert.ok(Number.isFinite(usd) && usd >= 0, 'Unknown session cost. Stop before scheduling more work.');
    spentRef.usd += usd;
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 6);
    const parsed = res.error || cutoff ? null : parseReviewerJson(lastAssistantText);
    const graded = res.error && !cutoff
      ? { mark: 'I', detail: 'session_error' }
      : gradeReview(task, parsed, cutoff);
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark: graded.mark,
      builderExtraTurns: 0,
      reviewTurns: turnsUsed,
      verdict: parsed?.verdict ?? null,
      missingRequirements: parsed?.missingRequirements ?? [],
      detail: graded.detail,
      usd: Number(usd.toFixed(6)),
      elapsedMs,
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function runPool(items, limit, fn) {
  const results = [];
  let idx = 0;
  let failure;
  async function worker() {
    while (!failure && idx < items.length) {
      const i = idx++;
      try {
        results[i] = await fn(items[i], i);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure;
  return results;
}

const { piAgent } = await loadHostPi();
const { modelRuntime, close } = await openModelRuntime(piAgent);
const spentRef = { usd: 0 };

try {
  if (pilotOnly) {
    const pilotTasks = ['crpd-01', 'crpd-02', 'crpd-03', 'crpd-05'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) {
        jobs.push({ model, repeat: 1, task, arm: 'stock-obligation-audit' });
      }
    }
    console.log(`Study 3 stock-obligation-audit pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleReview({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} -> ${r.mark} turns=${r.reviewTurns} (${r.detail}) $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 3 stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 3 (certification-retraction-prose-diff): ${allJobs.length} episodes`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleReview({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(`[${done}/${allJobs.length}] ${r.model} | ${r.task} | ${r.arm} -> ${r.mark} turns=${r.reviewTurns} (${r.detail}) $${r.usd.toFixed(5)}`);
    return r;
  });

  writeFileSync(
    join(trialDir, 'observations.json'),
    JSON.stringify(
      {
        planHash,
        date: new Date().toISOString().slice(0, 10),
        totalUsd: Number(spentRef.usd.toFixed(6)),
        observations,
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );
  console.log(`Study 3 complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
