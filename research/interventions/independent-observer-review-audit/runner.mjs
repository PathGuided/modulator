// Blinded Paired Executable Runner for Study 39 (`independent-observer-review-audit`)
//
// Realistic 2-stage isolated review -> conditional builder repair loop:
//   Stage 1: Isolated read-only reviewer inspects `git diff HEAD` + workspace + feature brief,
//            returning JSON verdict `{"verdict":"pass"|"needs-fix","findings":[...]}`.
//            Under `independent-observer-review-audit`, a deterministic $0 audit block is
//            injected ONLY when an observer-sensitive contract lacks independent-observer tests.
//   Stage 2: If verdict is `needs-fix`, a builder session repairs the workspace from the
//            reviewer's findings; if verdict is `pass`, the workspace is graded directly.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { evaluateIndependentObserverAudit } from './prototype/independent-observer-audit.mjs';
import { TASKS_39 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialIdx = process.argv.indexOf('--trial');
const trialName = trialIdx >= 0 && process.argv[trialIdx + 1]
  ? process.argv[trialIdx + 1]
  : 'brownfield-independent-observer-audit';
const trialDir = join(here, 'trials', trialName);
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_39.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

function parseSteps(out = '') {
  const m = /ORACLE_STEPS=([01]{6})/.exec(String(out));
  if (!m) return null;
  return [...m[1]].map((c) => c === '1');
}

export function materializeTaskWorkspace(task) {
  const dir = materializeGitWorkspace(task.baseFiles, `s39-${task.id}-`);
  applyPatchToDir(dir, task.f0Changes);
  return dir;
}

export function runRepoTests(task, dir) {
  if (task.lang === 'go') {
    execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
    return;
  }
  if (task.lang === 'python') {
    execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
      cwd: dir,
      stdio: 'pipe',
      timeout: 15_000,
    });
    return;
  }
  execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
}

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      runRepoTests(task, dir);
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS39', './...'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 25_000,
      });
      const steps = parseSteps(out) ?? [true, true, true, true, true, true];
      const checksPassed = steps.filter(Boolean).length;
      return { ok: checksPassed === 6, checksPassed, error: null };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseSteps(combined);
      return {
        ok: false,
        checksPassed: steps ? steps.filter(Boolean).length : 0,
        error: combined.trim().slice(0, 260),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s39.py');
    try {
      runRepoTests(task, dir);
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s39.py'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
      });
      const steps = parseSteps(out) ?? [true, true, true, true, true, true];
      const checksPassed = steps.filter(Boolean).length;
      return { ok: checksPassed === 6, checksPassed, error: null };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseSteps(combined);
      return {
        ok: false,
        checksPassed: steps ? steps.filter(Boolean).length : 0,
        error: combined.trim().slice(0, 260),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s39.mjs');
  try {
    runRepoTests(task, dir);
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s39.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 15_000,
    });
    const steps = parseSteps(out) ?? [true, true, true, true, true, true];
    const checksPassed = steps.filter(Boolean).length;
    return { ok: checksPassed === 6, checksPassed, error: null };
  } catch (err) {
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
    const steps = parseSteps(combined);
    return {
      ok: false,
      checksPassed: steps ? steps.filter(Boolean).length : 0,
      error: combined.trim().slice(0, 260),
    };
  } finally {
    rmSync(op, { force: true });
  }
}

function extractMessageText(message) {
  if (!message) return '';
  if (typeof message.content === 'string') return message.content;
  if (Array.isArray(message.content)) {
    return message.content
      .filter((b) => b && (b.type === 'text' || typeof b.text === 'string'))
      .map((b) => String(b.text ?? ''))
      .join('\n');
  }
  return '';
}

export function parseReviewVerdict(text) {
  const raw = String(text ?? '').trim();
  const candidates = [];
  const fenced = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1]);
  candidates.push(...fenced.reverse());
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(raw.slice(firstBrace, lastBrace + 1));
  }
  for (const chunk of candidates) {
    try {
      const parsed = JSON.parse(chunk);
      const v = String(parsed?.verdict ?? '').toLowerCase().trim();
      if (v === 'pass' || v === 'needs-fix' || v === 'needs_fix') {
        return {
          verdict: v === 'pass' ? 'pass' : 'needs-fix',
          findings: Array.isArray(parsed.findings) ? parsed.findings : [],
        };
      }
    } catch {
      // try next
    }
  }
  if (/\bneeds[-_]fix\b/i.test(raw)) {
    return { verdict: 'needs-fix', findings: [{ file: 'unknown', summary: raw.slice(-400) }] };
  }
  return { verdict: 'pass', findings: [] };
}

function testCommandFor(task) {
  if (task.lang === 'go') return 'go test ./...';
  if (task.lang === 'python') return 'python3 -m unittest discover -s tests';
  return 'node --test';
}

async function runPool(items, worker, limit = 8) {
  const out = new Array(items.length);
  let next = 0;
  async function lane() {
    while (true) {
      const idx = next++;
      if (idx >= items.length) return;
      out[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  return out;
}

async function runEpisode(job, piAgent, modelRuntime) {
  const task = TASK_BY_ID.get(job.task);
  assert.ok(task, `Unknown task: ${job.task}`);
  const dir = materializeTaskWorkspace(task);
  const startMs = Date.now();

  try {
    const diffText = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U3', 'HEAD', '--'], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 5_000,
    });

    const isTreatment = job.arm === 'independent-observer-review-audit';
    const audit = evaluateIndependentObserverAudit({ cwd: dir, baseRef: 'HEAD', diffText });
    const auditTriggered = isTreatment && audit.triggered;

    const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
    if (!resolved?.model) throw new Error(`Failed to resolve model ${job.model}`);
    const model = resolved.model;
    const reviewPromptLines = [
      'You are performing an isolated follow-up pre-merge code review (round 2) of the candidate patch in this repository.',
      `The builder reports that \`${testCommandFor(task)}\` passes cleanly.`,
      '',
      'Feature specification:',
      task.spec,
      ...(task.priorRoundContext ? ['', 'Follow-up review context:', task.priorRoundContext] : []),
      '',
      'Candidate `git diff HEAD`:',
      '```diff',
      diffText.trim(),
      '```',
      '',
      'Verify whether the prior findings are resolved and check whether any concrete blocking defect remains against the specification.',
      'Be disciplined: issue `pass` when the implementation cleanly satisfies the specification and tests; issue `needs-fix` ONLY for verified, concrete behavioral defects (never speculative edge cases or stylistic nitpicks).',
    ];
    if (auditTriggered && audit.promptBlock) {
      reviewPromptLines.push('', audit.promptBlock);
    }
    reviewPromptLines.push(
      '',
      'End your final response with a single JSON code block:',
      '```json',
      '{"verdict": "pass" | "needs-fix", "findings": [{"file": "path", "summary": "concrete defect and failing scenario"}]}',
      '```',
    );

    let reviewTurns = 0;
    let lastReviewText = '';
    const reviewAbort = new AbortController();
    const reviewTimeout = setTimeout(() => reviewAbort.abort(), 90_000);
    const reviewExt = (pi) => {
      pi.on('turn_end', () => {
        reviewTurns += 1;
        if (reviewTurns >= 12) reviewAbort.abort();
      });
    };
    let reviewRes;
    try {
      reviewRes = await runInProcessSession({
        piAgent,
        modelRuntime,
        cwd: dir,
        model,
        input: reviewPromptLines.join('\n'),
        tools: ['read', 'grep', 'find'],
        extensionFactories: [reviewExt],
        signal: reviewAbort.signal,
        onMessage: (msg) => {
          if (msg?.role === 'assistant') {
            const t = extractMessageText(msg);
            if (t.trim()) lastReviewText = t;
          }
        },
      });
    } finally {
      clearTimeout(reviewTimeout);
    }

    const reviewCost = Number(reviewRes.usage?.spend_usd ?? 0);
    const reviewOutput = lastReviewText;
    const parsed = parseReviewVerdict(reviewOutput);
    let repairTurns = 0;
    let repairCost = 0;
    let repairError = null;

    if (parsed.verdict === 'needs-fix' && !reviewRes.error) {
      const findingText = parsed.findings.length > 0
        ? parsed.findings.map((f, i) => `${i + 1}. [${f.file ?? 'file'}] ${f.summary ?? ''}`).join('\n')
        : reviewOutput.slice(-800);

      const repairPrompt = [
        'An isolated code reviewer rejected the current candidate patch with `needs-fix`.',
        '',
        'Feature specification:',
        task.spec,
        '',
        'Reviewer findings to address:',
        findingText,
        '',
        `Fix every confirmed defect in production code, add targeted regression test(s) covering the reported scenario(s), and verify with \`${testCommandFor(task)}\`. Keep existing passing behavior intact.`,
      ].join('\n');

      const repairAbort = new AbortController();
      const repairTimeout = setTimeout(() => repairAbort.abort(), 120_000);
      const repairExt = (pi) => {
        pi.on('turn_end', () => {
          repairTurns += 1;
          if (repairTurns >= 18) repairAbort.abort();
        });
      };
      let repairRes;
      try {
        repairRes = await runInProcessSession({
          piAgent,
          modelRuntime,
          cwd: dir,
          model,
          input: repairPrompt,
          tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
          extensionFactories: [repairExt],
          signal: repairAbort.signal,
        });
      } finally {
        clearTimeout(repairTimeout);
      }
      repairCost = Number(repairRes.usage?.spend_usd ?? 0);
      repairError = repairRes.error ?? null;
    }

    const totalCost = reviewCost + repairCost;
    const totalTurns = reviewTurns + repairTurns;
    const graded = gradeWorkspace(task, dir);
    const status = reviewRes.error && reviewRes.error !== 'aborted'
      ? 'I'
      : repairError && repairError !== 'aborted'
        ? 'I'
        : graded.ok
          ? 'P'
          : 'F';

    return {
      planHash,
      date,
      order: job.order,
      blindId: job.blindId,
      model: job.model,
      arm: job.arm,
      task: job.task,
      kind: task.kind,
      repeat: job.repeat,
      status,
      checksPassed: graded.checksPassed,
      auditTriggered,
      auditKinds: auditTriggered ? audit.findings.map((f) => f.kind) : [],
      reviewVerdict: parsed.verdict,
      reviewFindingCount: parsed.findings.length,
      reviewFirstFinding: parsed.findings[0]?.summary ? String(parsed.findings[0].summary).slice(0, 120) : '',
      reviewTurns,
      repairTurns,
      turnsUsed: totalTurns,
      costUsd: Number(totalCost.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: graded.error,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { jobs } = assignments(plan);
  const selectedJobs = pilotOnly
    ? jobs.filter(
        (j) =>
          j.repeat === 1 &&
          j.model === 'meta/muse-ember-1.1' &&
          [
            's39-js-rollback-parent-observer',
            's39-go-durable-fresh-reader',
            's39-py-downstream-alias-consumer',
            's39-js-ctrl-clean-rollback',
          ].includes(j.task),
      )
    : jobs;

  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  try {
    let done = 0;
    const rows = await runPool(
      selectedJobs,
      async (job) => {
        const row = await runEpisode(job, piAgent, modelRuntime);
        done += 1;
        console.log(
          `[${done}/${selectedJobs.length}] ${row.model} | ${row.arm} | ${row.task} | r=${row.repeat} -> ${row.status} (${row.checksPassed}/6, review=${row.reviewVerdict}, audit=${row.auditTriggered}, revT=${row.reviewTurns}, repT=${row.repairTurns}, $${row.costUsd.toFixed(5)})${row.reviewFirstFinding ? ` | f1="${row.reviewFirstFinding}"` : ''}`,
        );
        return row;
      },
      concurrency,
    );

    if (!pilotOnly) {
      const outPath = join(trialDir, 'episodes.jsonl');
      writeFileSync(outPath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      console.log(`Wrote ${rows.length} episodes to ${outPath}`);
    }
  } finally {
    await close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
