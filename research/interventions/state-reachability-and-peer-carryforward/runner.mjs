// Blinded Paired Executable Runner for Study 35 (`state-reachability-and-peer-carryforward`, 64 episodes, repeats=2)

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildFollowUpReviewerPrompt,
  buildStateReachabilityAndPeerReviewAudit,
  formatRoundOneFindingsPrompt,
  parseReviewerVerdictJson,
} from './prototype/state-reachability-and-peer-carryforward.mjs';
import { compareAgainstF0, parseOracleSteps6 } from './oracle.mjs';
import { TASKS_35 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-state-reachability-and-peer-carryforward');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_35.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 8);

export function gradeWorkspace(task, dir) {
  if (task.lang === 'go') {
    const op = join(dir, task.oracleFile);
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('go', ['test', '-v', '-run', 'TestOracleS35', './...'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 25_000,
      });
      const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
      return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps6(combined);
      return {
        ok: false,
        steps,
        ...compareAgainstF0(task.f0ExpectedSteps, steps),
        error: combined.trim().slice(0, 240),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  if (task.lang === 'python') {
    const op = join(dir, '__oracle_s35.py');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 15_000,
      });
      writeFileSync(op, task.oracleCode, 'utf8');
      const out = execFileSync('python3', ['__oracle_s35.py'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 15_000,
      });
      const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
      return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
    } catch (err) {
      const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
      const steps = parseOracleSteps6(combined);
      return {
        ok: false,
        steps,
        ...compareAgainstF0(task.f0ExpectedSteps, steps),
        error: combined.trim().slice(0, 240),
      };
    } finally {
      rmSync(op, { force: true });
    }
  }

  const op = join(dir, '__oracle_s35.mjs');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    writeFileSync(op, task.oracleCode, 'utf8');
    const out = execFileSync(process.execPath, ['__oracle_s35.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 15_000,
    });
    const steps = parseOracleSteps6(out) ?? [true, true, true, true, true, true];
    return { ok: true, steps, ...compareAgainstF0(task.f0ExpectedSteps, steps) };
  } catch (err) {
    const combined = `${err.stdout ?? ''}\n${err.stderr ?? ''}\n${err.message ?? ''}`;
    const steps = parseOracleSteps6(combined);
    return {
      ok: false,
      steps,
      ...compareAgainstF0(task.f0ExpectedSteps, steps),
      error: combined.trim().slice(0, 240),
    };
  } finally {
    rmSync(op, { force: true });
  }
}

export function evaluateSession(res, cutoff, grade, f0ChecksPassed = 4) {
  const costUsd = res.usage?.spend_usd;
  if (!Number.isFinite(costUsd) || costUsd < 0) throw new Error('Unknown session cost');
  const outcome = {
    costUsd,
    f0ChecksPassed,
    finalChecksPassed: 0,
    recoveredChecks: 0,
    lostChecks: f0ChecksPassed,
  };
  if (cutoff || res.error === 'aborted' || res.failedMessage?.stopReason === 'aborted') {
    return { ...outcome, status: 'C', error: 'Session cut off' };
  }
  if (res.error) return { ...outcome, status: 'I', error: 'Session failed' };
  try {
    const g = grade();
    return {
      costUsd,
      status: g.ok ? 'P' : 'F',
      error: g.error ?? null,
      f0ChecksPassed: g.f0ChecksPassed ?? f0ChecksPassed,
      finalChecksPassed: g.finalChecksPassed ?? (g.ok ? 6 : 0),
      recoveredChecks: g.recoveredChecks ?? 0,
      lostChecks: g.lostChecks ?? 0,
    };
  } catch {
    return { ...outcome, status: 'I', error: 'Grading failed' };
  }
}

export async function runPool(items, worker, limit = 8) {
  const out = new Array(items.length);
  let next = 0;
  let failure = null;
  async function lane() {
    while (!failure) {
      const idx = next++;
      if (idx >= items.length) return;
      try {
        out[idx] = await worker(items[idx], idx);
      } catch (err) {
        failure ??= err;
        return;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()));
  if (failure) throw failure;
  return out;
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

function normalizeWorkspaceRel(dir, rawPath) {
  const raw = String(rawPath ?? '').trim();
  if (!raw) return '';
  const norm = raw.startsWith('/')
    ? relative(dir, raw).replaceAll('\\', '/')
    : posix.normalize(raw.replaceAll('\\', '/')).replace(/^\.\//, '');
  if (!norm || norm.startsWith('..')) return '';
  return norm;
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

  const dir = materializeGitWorkspace(task.baseFiles, 'ws35-');
  const startMs = Date.now();
  const isTreatment = job.arm === 'state-reachability-and-peer-carryforward';
  const readPathsDuringRepair = new Set();
  let totalTurns = 0;
  let auditTriggered = false;
  let followUpVerdict = 'pass';
  const firedTriggers = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 180_000);

  try {
    // Phase A: Identical Round-1 builder repair prompt in both arms
    const roundOne = formatRoundOneFindingsPrompt(task.findings, task.reviewSummary, { cwd: dir });
    let phase1Turns = 0;
    const phase1Abort = new AbortController();
    const onGlobalAbort1 = () => phase1Abort.abort();
    abort.signal.addEventListener('abort', onGlobalAbort1, { once: true });

    const repair1Ext = (pi) => {
      pi.on('turn_start', () => {
        phase1Turns += 1;
        totalTurns += 1;
        if (phase1Turns > 18) phase1Abort.abort();
      });
      pi.on('tool_result', (event) => {
        const tName = String(event.toolName ?? '').toLowerCase();
        if (tName === 'read') {
          const rel = normalizeWorkspaceRel(dir, event.input?.path);
          if (rel) readPathsDuringRepair.add(rel);
        } else if (tName === 'bash') {
          const cmd = String(event.input?.command ?? '');
          if (/\b(?:cat|sed|head|tail|nl|awk|bat)\b/.test(cmd)) {
            for (const tok of cmd.replace(/["'`;|&()<>]/g, ' ').split(/\s+/)) {
              if (tok && !tok.startsWith('-') && /[/.]/.test(tok)) {
                const rel = normalizeWorkspaceRel(dir, tok.replace(/:\d+.*$/, ''));
                if (rel) readPathsDuringRepair.add(rel);
              }
            }
          }
        }
      });
    };

    const res1 = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: roundOne.prompt,
      extensionFactories: [repair1Ext],
      signal: phase1Abort.signal,
    });
    abort.signal.removeEventListener('abort', onGlobalAbort1);

    let resReview = null;
    let res2 = null;
    const phase1Cutoff = abort.signal.aborted || phase1Turns > 18;

    if (!phase1Cutoff && !res1.error) {
      // Phase B: Isolated read-only follow-up verification review
      let auditBlock = '';
      if (isTreatment) {
        const audit = buildStateReachabilityAndPeerReviewAudit({
          cwd: dir,
          baseRef: 'HEAD',
          peerRecords: roundOne.peerRecords,
          readPathsDuringRepair,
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

      resReview = await runInProcessSession({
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

      // Phase C: Targeted Round-2 repair ONLY if follow-up reviewer returned needs-fix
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
            if (phase2Turns > 12) phase2Abort.abort();
          });
        };

        res2 = await runInProcessSession({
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
      }
    }

    const combinedSpend = sumSpendOrNull(res1, resReview, res2);
    const combinedError = res1.error || resReview?.error || res2?.error || null;
    const combinedRes = {
      ...(combinedError ? { error: combinedError } : {}),
      usage: { spend_usd: combinedSpend },
    };
    const f0ExpectedCount = task.f0ExpectedSteps.filter(Boolean).length;
    const anyCutoff = abort.signal.aborted || phase1Cutoff;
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
    const selectedJobs = pilotOnly
      ? allJobs.filter(
          (j) =>
            j.repeat === 1 &&
            [
              's35-go-single-target-hook-dependent-consumer',
              's35-py-count-inflation-mixed-dirty-exclusion',
              's35-go-confirmed-peer-entrypoint-carryforward',
              's35-js-cached-codec-nested-prefix-repair',
            ].includes(j.task),
        )
      : allJobs;

    console.error(
      `[Study 35] Starting ${selectedJobs.length} episodes (pilot=${pilotOnly}, concurrency=${concurrency})...`,
    );

    const results = await runPool(
      selectedJobs,
      async (job, idx) => {
        const ep = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.error(
          `[${idx + 1}/${selectedJobs.length}] ${ep.model} | ${ep.task} (r${ep.repeat}) | ${ep.arm} -> ${ep.status} (${ep.f0ChecksPassed}->${ep.finalChecksPassed}, +${ep.recoveredChecks}/-${ep.lostChecks}, trig=${ep.auditTriggered}, rev=${ep.followUpVerdict}, ${ep.turnsUsed}t, $${ep.costUsd.toFixed(5)})`,
        );
        return ep;
      },
      concurrency,
    );

    if (!pilotOnly) {
      writeFileSync(
        join(trialDir, 'episodes.jsonl'),
        results.map((r) => JSON.stringify(r)).join('\n') + '\n',
        'utf8',
      );
    } else {
      for (const model of plan.models) {
        for (const arm of plan.primary) {
          const rows = results.filter((r) => r.model === model && r.arm === arm);
          const pass = rows.filter((r) => r.status === 'P').length;
          const rec = rows.reduce((s, r) => s + r.recoveredChecks, 0);
          const lost = rows.reduce((s, r) => s + r.lostChecks, 0);
          const fp = rows.filter((r) => r.kind === 'control' && r.auditTriggered).length;
          console.log(`PILOT ${model} | ${arm}: pass=${pass}/${rows.length}, +${rec}/-${lost}, ctrlFP=${fp}`);
        }
      }
    }
    console.error(`[Study 35] Total spend: $${spentRef.usd.toFixed(5)}`);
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
