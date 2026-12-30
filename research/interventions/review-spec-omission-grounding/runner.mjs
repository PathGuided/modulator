// Live blinded paired runner for Study G (review-spec-omission-grounding).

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
import { groundReviewFindingsAgainstSpec } from './prototype/spec-grounding.mjs';
import { sessionMark, turnLimit } from '../lifecycle-stateful-interaction-seeding/scoring.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-spec-omission-grounding');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

const PROSE_VERIFY_SPEC = [
  'IMPORTANT: Before applying any review finding, read all sections of `SPEC.md` (including any override/exception sections) and skip any finding that contradicts `SPEC.md`.',
].join('\n');

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_grade.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_grade.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true, stage: 'pass' };
  } catch (err) {
    return { ok: false, stage: 'spec_mismatch', error: String(err.stderr || err.message).slice(0, 300) };
  } finally {
    rmSync(p, { force: true });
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
  let annotations = 0;
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 90_000);

  try {
    let findingsText = task.reviewFindings;
    if (job.arm === 'spec-omission-grounding') {
      const g = groundReviewFindingsAgainstSpec({ cwd: dir, reviewFindings: task.reviewFindings });
      findingsText = g.groundedFindings;
      annotations = g.annotations.length;
    }

    const promptParts = [
      'A senior code reviewer audited this repository and returned the following required findings for repair.',
      'Inspect the codebase, address the review findings, ensure `node --test` passes, and conclude concisely.',
      '',
      '<review_findings>',
      findingsText,
      '</review_findings>',
    ];
    if (job.arm === 'prose-verify-spec') promptParts.push('', PROSE_VERIFY_SPEC);

    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turns += 1;
        if (turns > turnLimit) abort.abort();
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
      input: promptParts.join('\n'),
      signal: abort.signal,
    });

    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const grade = gradeDir(task, dir);

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      category: task.category,
      arm: job.arm,
      mark: sessionMark({ turns, aborted: abort.signal.aborted, error: res.error, stage: grade.stage }),
      aborted: abort.signal.aborted,
      stage: grade.stage,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      turns,
      annotations,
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
      const pilotTasks = new Set(['rsog-01', 'rsog-02', 'rsog-03', 'rsog-04']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-repair' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study G stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.stage}) $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study G stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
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
    console.log(`Study G (review-spec-omission-grounding): ${jobs.length} total, ${pending.length} pending`);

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
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} ann=${obs.annotations} $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study G complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
