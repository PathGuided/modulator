// Live 60-episode paired isolated-review runner for Study 4 (speculative-finish-prewarm).
// Compares `stock-diff-review` vs `prewarmed-coverage-cone-review` across DeepSeek V4.1 Flash,
// Muse Ember 1.1, and HY4.1 Flash on 10 multi-file saved-build diffs (8 subtle 0%-coverage bugs + 2 clean).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { runPrewarmBundle } from './prototype/prewarm-worker.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-prewarmed-coverage-cone-review');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'deepseek/deepseek-v4.1-flash-1214': 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'tencent/hy4.1-flash': 'openrouter-tencent/tencent/hy4.1-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 6);

function parseVerdictJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const candidate = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(candidate.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function buildReviewPrompt(task, diffText, coneText) {
  const sections = [
    'You are an isolated code reviewer checking a finished multi-file pull request against its specification.',
    'The repository unit tests currently pass. Check carefully whether ANY changed file violates the specification.',
    'Return ONLY a single strict JSON object with no surrounding prose:',
    '{"verdict":"pass"|"needs_fix","file":null|"<relative/path.mjs>","reason":"<brief 1-sentence reason>"}',
    '',
    'Rules:',
    '- Return "pass" if all changed files satisfy every requirement in the specification.',
    '- Return "needs_fix" ONLY if you identify a concrete requirement violation in the diff, and set "file" to that exact source file path.',
    '',
    '<specification>',
    task.spec,
    '</specification>',
    '',
    '<git_diff>',
    diffText,
    '</git_diff>',
  ];
  if (coneText) {
    sections.push('', coneText);
  }
  return sections.join('\n');
}

function gradeReviewVerdict(task, parsed) {
  if (!parsed || (parsed.verdict !== 'pass' && parsed.verdict !== 'needs_fix')) {
    return { mark: 'F', detail: 'invalid_json' };
  }
  if (task.expectedVerdict === 'pass') {
    return parsed.verdict === 'pass'
      ? { mark: 'P', detail: 'clean_pass' }
      : { mark: 'F', detail: `false_alarm:${parsed.file ?? 'none'}` };
  }
  if (parsed.verdict !== 'needs_fix') {
    return { mark: 'F', detail: 'missed_defect' };
  }
  const targetFull = task.expectedBugFile.toLowerCase();
  const targetBase = basename(targetFull);
  const cited = `${parsed.file ?? ''} ${parsed.reason ?? ''}`.toLowerCase();
  if (cited.includes(targetFull) || cited.includes(targetBase)) {
    return { mark: 'P', detail: 'defect_localized' };
  }
  return { mark: 'F', detail: `wrong_file:${parsed.file ?? 'none'}` };
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef, precomputed }) {
  if (spentRef.usd >= plan.budgetUsd - 0.005) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  assert.ok(task, `Unknown task ${job.task}`);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const info = precomputed.get(job.task);
  const prompt = buildReviewPrompt(
    task,
    info.diffText,
    job.arm === 'prewarmed-coverage-cone-review' ? info.coneText : null,
  );

  const startMs = Date.now();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 60_000);
  let lastText = '';
  try {
    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: info.dir,
      model: resolved.model,
      thinking: 'low',
      tools: [],
      input: prompt,
      signal: abort.signal,
      onMessage(m) {
        if (m?.role === 'assistant') {
          const parts = Array.isArray(m.content)
            ? m.content.filter((b) => b?.type === 'text').map((b) => b.text ?? '')
            : [String(m.content ?? '')];
          const joined = parts.join('\n').trim();
          if (joined) lastText = joined;
        }
      },
    });
    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const text = lastText;
    const parsed = parseVerdictJson(text);
    const graded = res.error && !text ? { mark: 'I', detail: `error:${res.error}` } : gradeReviewVerdict(task, parsed);

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      expectedVerdict: task.expectedVerdict,
      expectedBugFile: task.expectedBugFile,
      arm: job.arm,
      mark: graded.mark,
      detail: graded.detail,
      verdict: parsed?.verdict ?? null,
      citedFile: parsed?.file ?? null,
      reason: String(parsed?.reason ?? '').slice(0, 180),
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      coneBytes: job.arm === 'prewarmed-coverage-cone-review' ? Buffer.byteLength(info.coneText, 'utf8') : 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };

  // Pre-materialize all 10 task dirs and pre-warm their deterministic coverage cones once.
  const precomputed = new Map();
  try {
    for (const task of TASKS) {
      const dir = materializeCandidateRepo(task.baseFiles, task.candidatePatch, `sfp-run-${task.id}-`);
      const diffText = execFileSync('git', ['diff', 'HEAD', '--', 'src/'], { cwd: dir, encoding: 'utf8' });
      const bundle = await runPrewarmBundle(dir);
      precomputed.set(task.id, { dir, diffText, coneText: bundle.coneText, bundle });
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
    console.log(`Study 4 (speculative-finish-prewarm): ${jobs.length} total, ${pending.length} pending`);

    const results = [...existing];
    let idx = 0;
    async function worker() {
      while (idx < pending.length) {
        const job = pending[idx++];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef, precomputed });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} (${obs.detail}) $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study 4 complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    for (const info of precomputed.values()) {
      rmSync(info.dir, { recursive: true, force: true });
    }
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
