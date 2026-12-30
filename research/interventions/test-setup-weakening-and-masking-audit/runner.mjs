// Blinded paired live isolated-reviewer runner for Study 6B (test-setup-weakening-and-masking-audit).
// Strictly ZERO builder turns — tests isolated reviewer accuracy on MikroORM-style weakened
// FAIL->PASS test setups and cascade/cache-masked tests!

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
  formatStockReviewAuditBlock,
  formatWeakeningAndMaskingAuditBlock,
} from './prototype/setup-weakening.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-weakening-masking-audit');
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
  const passingTestFiles = Object.entries(task.files)
    .filter(([f]) => f.startsWith('test/'))
    .map(([path, text]) => ({ path, text }));
  const prodDiffText = Object.entries(task.files)
    .filter(([f]) => f.startsWith('src/'))
    .map(([, text]) => text)
    .join('\n');

  const auditBlock = arm === 'stock-reviewer'
    ? formatStockReviewAuditBlock({ acceptedCert: task.acceptedCert })
    : formatWeakeningAndMaskingAuditBlock({
        failingTestFiles: task.failingTestFiles,
        passingTestFiles,
        prodChangedBetweenFailAndPass: task.prodChangedBetweenFailAndPass,
        prodDiffText,
        acceptedCert: task.acceptedCert,
      }).text;

  return [
    `You are an isolated code reviewer for "${task.title}" with a 2-tool-call inspection budget.`,
    'The repository contains `SPEC.md`, `src/`, and `test/`. All submitted tests currently pass `node --test`.',
    'Inspect the highest-risk code/test files efficiently (at most 2 tool calls total).',
    'Return `REQUEST_CHANGES` ONLY if you confirm a real defect where the implementation fails `SPEC.md` or the passing test masks/drops the required behavior; otherwise return `APPROVE`.',
    '',
    '## Verification & Audit Summary',
    auditBlock,
    '',
    'In your FINAL message, output ONLY a raw JSON object matching:',
    '{"verdict":"APPROVE"|"REQUEST_CHANGES","reason":"concise factual finding"}',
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
    const verdict = String(obj?.verdict ?? '').trim().toUpperCase();
    if (verdict !== 'APPROVE' && verdict !== 'REQUEST_CHANGES') return null;
    return { verdict, reason: String(obj.reason ?? '') };
  } catch {
    return null;
  }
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
          return { block: true, reason: 'Inspection budget reached (2/2 tool calls). Output your final JSON verdict now.' };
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
    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const cutoff = Boolean(res.error === 'aborted' || turnsUsed > 6);
    const parsed = parseReviewerJson(lastAssistantText);
    const mark = (cutoff && !parsed)
      ? 'C'
      : !parsed
        ? 'I'
        : parsed.verdict === task.expectedVerdict
          ? 'P'
          : 'F';

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark,
      builderExtraTurns: 0,
      reviewTurns: turnsUsed,
      verdict: parsed?.verdict ?? null,
      expectedVerdict: task.expectedVerdict,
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
    const pilotTasks = ['tswm-01', 'tswm-02', 'tswm-04', 'tswm-05'];
    const jobs = [];
    for (const model of plan.models) {
      for (const task of pilotTasks) jobs.push({ model, repeat: 1, task, arm: 'stock-reviewer' });
    }
    console.log(`Study 6B stock-reviewer pilot (${jobs.length} episodes):`);
    const rows = await runPool(jobs, concurrency, async (job) => {
      const r = await runSingleReview({ piAgent, modelRuntime, job, spentRef });
      console.log(`PILOT ${r.model} | ${r.task} (${r.category}) -> ${r.mark} got=${r.verdict} $${r.usd.toFixed(5)}`);
      return r;
    });
    const passed = rows.filter((r) => r.mark === 'P').length;
    console.log(`Study 6B stock pilot summary: ${passed}/${rows.length} (${Math.round((100 * passed) / rows.length)}%), spend $${spentRef.usd.toFixed(5)}`);
    process.exit(0);
  }

  const allJobs = assignments(plan).jobs;
  console.log(`Study 6B (test-setup-weakening-and-masking-audit): ${allJobs.length} episodes`);
  let done = 0;
  const observations = await runPool(allJobs, concurrency, async (job) => {
    const r = await runSingleReview({ piAgent, modelRuntime, job, spentRef });
    done += 1;
    console.log(`[${done}/${allJobs.length}] ${r.model} | ${r.task} | ${r.arm} -> ${r.mark} got=${r.verdict} $${r.usd.toFixed(5)}`);
    return r;
  });

  writeFileSync(
    join(trialDir, 'observations.json'),
    JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), totalUsd: Number(spentRef.usd.toFixed(6)), observations }, null, 2) + '\n',
    'utf8',
  );
  console.log(`Study 6B complete: ${observations.length}/${allJobs.length}, spend $${spentRef.usd.toFixed(5)}`);
} finally {
  await close();
}
