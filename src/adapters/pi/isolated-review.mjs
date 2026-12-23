// Isolated same-model Review execution for Pi Modulator v2.
// Materializes a real isolated git worktree (or frozen snapshot) strictly outside
// the builder's repository checkout so review probes can NEVER mutate builder state.
// Enforces non-recursiveness, review pass caps, parent-task time/spend ceilings,
// explicit opt-out, cancellation, and guaranteed worktree cleanup.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  FINDING_SEVERITY_SET,
  REVIEW_OUTCOME_VERDICT_SET,
} from '../../contracts/index.mjs';
import {
  captureGitObservation,
  isPathOutsideCheckout,
} from './observations.mjs';

const DEFAULT_GIT_TIMEOUT_MS = 10_000;
const DEFAULT_GIT_MAX_BUFFER = 8 * 1024 * 1024;

function runGit(cwd, args, options = {}) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS,
    maxBuffer: options.maxBuffer ?? DEFAULT_GIT_MAX_BUFFER,
    input: options.input,
    stdio: [options.input !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
}

function sanitizeSegment(value, fallback = 'session') {
  const cleaned = String(value ?? '').replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
}

/**
 * Create a parent base directory strictly outside `checkoutDir` for isolated review workspaces.
 */
export function resolveExternalBaseDir(scratchDir, checkoutDir, label = 'review') {
  const candidate = scratchDir
    ? resolve(scratchDir, label)
    : join(tmpdir(), `pi-modulator-${label}`);
  if (!isPathOutsideCheckout(candidate, checkoutDir)) {
    throw new Error(
      `Isolated ${label} directory "${candidate}" must be strictly outside repository checkout "${resolve(checkoutDir)}"`,
    );
  }
  mkdirSync(candidate, { recursive: true });
  return candidate;
}

/**
 * Materialize an isolated workspace matching the builder's current working tree
 * (committed + staged + unstaged + untracked changes) strictly outside `cwd`.
 * Prefers a real `git worktree add --detach` when `cwd` is a git repo with a valid HEAD,
 * falling back to a frozen file snapshot otherwise.
 */
export function createIsolatedWorkspace({
  cwd,
  scratchDir = null,
  sessionId = 'session',
  preferWorktree = true,
  timeoutMs = DEFAULT_GIT_TIMEOUT_MS,
}) {
  const absCwd = resolve(cwd);
  const baseDir = resolveExternalBaseDir(scratchDir, absCwd, 'reviews');
  const workspacePath = mkdtempSync(join(baseDir, `${sanitizeSegment(sessionId)}-`));

  if (!isPathOutsideCheckout(workspacePath, absCwd)) {
    rmSync(workspacePath, { recursive: true, force: true });
    throw new Error('Isolated review workspace resolved inside builder checkout');
  }

  const gitObsRes = captureGitObservation(absCwd, { timeoutMs });
  const gitObs = gitObsRes.git;

  if (preferWorktree && gitObs?.head_sha) {
    // git worktree add expects either a non-existent or empty target directory;
    // remove the empty temp dir created by mkdtempSync and let git create it cleanly.
    const worktreeDir = join(workspacePath, 'worktree');
    let worktreeCreated = false;
    try {
      runGit(absCwd, ['worktree', 'add', '--detach', '--force', worktreeDir, gitObs.head_sha], {
        timeoutMs,
      });
      worktreeCreated = true;

      // Mirror staged + unstaged tracked modifications onto the detached worktree.
      const trackedDiff = runGit(absCwd, ['diff', 'HEAD', '--binary'], { timeoutMs });
      if (trackedDiff.length > 0) {
        runGit(worktreeDir, ['apply', '--whitespace=nowarn'], {
          timeoutMs,
          input: trackedDiff,
        });
      }

      // Mirror untracked files so the reviewer sees newly created source/test files too.
      for (const relPath of gitObs.untracked_files ?? []) {
        const src = resolve(absCwd, relPath);
        const dest = resolve(worktreeDir, relPath);
        if (!existsSync(src)) continue;
        if (!isPathOutsideCheckout(dest, absCwd)) continue;
        mkdirSync(dirname(dest), { recursive: true });
        cpSync(src, dest, { recursive: true, dereference: false });
      }

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        try {
          runGit(absCwd, ['worktree', 'remove', '--force', worktreeDir], { timeoutMs });
        } catch {
          // Best-effort git cleanup; filesystem removal follows.
        }
        try {
          runGit(absCwd, ['worktree', 'prune'], { timeoutMs });
        } catch {
          // Ignore prune failures.
        }
        rmSync(workspacePath, { recursive: true, force: true });
      };

      return {
        kind: 'git_worktree',
        workspacePath: worktreeDir,
        containerPath: workspacePath,
        headSha: gitObs.head_sha,
        diffSha256: gitObs.diff_sha256 ?? null,
        cleanup,
      };
    } catch {
      if (worktreeCreated) {
        try {
          runGit(absCwd, ['worktree', 'remove', '--force', worktreeDir], { timeoutMs });
          runGit(absCwd, ['worktree', 'prune'], { timeoutMs });
        } catch {
          // Ignore cleanup errors before snapshot fallback.
        }
      }
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  }

  // Fallback: frozen filesystem snapshot (excluding .git).
  const snapshotDir = join(workspacePath, 'snapshot');
  mkdirSync(snapshotDir, { recursive: true });
  cpSync(absCwd, snapshotDir, {
    recursive: true,
    dereference: false,
    filter: (src) => {
      if (src === absCwd) return true;
      const rel = src.slice(absCwd.length).replace(/^[/\\]+/, '');
      if (rel === '.git' || rel.startsWith('.git/') || rel.startsWith('.git\\')) return false;
      try {
        // Avoid copying broken symlinks or sockets.
        const st = lstatSync(src);
        return st.isFile() || st.isDirectory() || st.isSymbolicLink();
      } catch {
        return false;
      }
    },
  });

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    rmSync(workspacePath, { recursive: true, force: true });
  };

  return {
    kind: 'snapshot',
    workspacePath: snapshotDir,
    containerPath: workspacePath,
    headSha: gitObs?.head_sha ?? null,
    diffSha256: gitObs?.diff_sha256 ?? null,
    cleanup,
  };
}

function normalizeUsage(usage, fallbackElapsedMs) {
  if (!usage || typeof usage !== 'object') {
    return {
      elapsed_ms: Math.max(0, Math.floor(fallbackElapsedMs)),
    };
  }
  const out = {};
  for (const field of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'elapsed_ms']) {
    if (Object.hasOwn(usage, field)) {
      const val = usage[field];
      if (val === null) out[field] = null;
      else if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
        out[field] = Math.floor(val);
      }
    }
  }
  if (!Object.hasOwn(out, 'elapsed_ms')) {
    out.elapsed_ms = Math.max(0, Math.floor(fallbackElapsedMs));
  }
  if (Object.hasOwn(usage, 'spend_usd')) {
    if (usage.spend_usd === null) out.spend_usd = null;
    else if (typeof usage.spend_usd === 'number' && Number.isFinite(usage.spend_usd) && usage.spend_usd >= 0) {
      out.spend_usd = usage.spend_usd;
    }
  }
  return out;
}

function normalizeFindings(rawFindings) {
  if (!Array.isArray(rawFindings)) return [];
  const findings = [];
  for (let i = 0; i < rawFindings.length; i++) {
    const f = rawFindings[i];
    if (!f || typeof f !== 'object') continue;
    const rawSev = typeof f.severity === 'string' ? f.severity.toLowerCase() : '';
    const severity = FINDING_SEVERITY_SET.has(rawSev)
      ? rawSev
      : rawSev === 'high'
        ? 'blocking'
        : rawSev === 'med' || rawSev === 'medium'
          ? 'minor'
          : 'advisory';
    const summary = typeof f.summary === 'string' && f.summary.trim()
      ? f.summary.trim().slice(0, 4000)
      : typeof f.title === 'string' && f.title.trim()
        ? f.title.trim().slice(0, 4000)
        : `Finding ${i + 1}`;
    const entry = {
      ...(typeof f.id === 'string' && f.id.trim() ? { id: f.id.trim().slice(0, 128) } : {}),
      severity,
      summary,
      ...(typeof f.path === 'string' && f.path.length <= 4096 ? { path: f.path } : {}),
      ...(typeof f.line === 'number' && Number.isSafeInteger(f.line) && f.line >= 1 ? { line: f.line } : {}),
    };
    findings.push(entry);
  }
  return findings;
}

/**
 * Build a concise repair prompt from a structured `review_result` for returning
 * findings to the builder session.
 */
export function formatReviewFindingsForBuilder(reviewResult) {
  if (!reviewResult) return '';
  if (reviewResult.verdict === 'pass') return '';
  const lines = [];
  if (reviewResult.verdict === 'needs-fix') {
    lines.push(
      `[modulator review: needs-fix] Reviewer (${reviewResult.reviewer_session_id}) found issues to repair before finishing:`,
    );
    for (const f of reviewResult.findings ?? []) {
      const loc = f.path ? ` (${f.path}${f.line ? `:${f.line}` : ''})` : '';
      lines.push(`- [${f.severity}]${f.id ? ` ${f.id}` : ''}${loc}: ${f.summary}`);
    }
    if (reviewResult.summary) {
      lines.push(`Summary: ${reviewResult.summary}`);
    }
    lines.push('Fix the findings above, re-verify your changes, and attempt completion again.');
    return lines.join('\n');
  }
  lines.push(
    `[modulator review: ${reviewResult.verdict}] Isolated review did not pass (${reviewResult.error ?? reviewResult.summary ?? 'no detail'}).`,
  );
  lines.push('Do not treat an incomplete or failed review as a pass; inspect and resolve before retrying.');
  return lines.join('\n');
}

function makeReviewerSessionId(parentSessionId, passNumber) {
  const safeParent = sanitizeSegment(parentSessionId, 'session').slice(0, 96);
  return `${safeParent}-review-${passNumber}`.slice(0, 128);
}

/**
 * Execute an isolated same-model review with strict budget, non-recursiveness,
 * cancellation, timeout, and guaranteed worktree cleanup.
 */
export async function runIsolatedReview({
  cwd,
  scratchDir = null,
  parentSessionId,
  model,
  reviewDepth = 0,
  maxReviewDepth = 1,
  currentReviewPasses = 0,
  maxReviewPasses = 1,
  allowReviewCalls = true,
  prompt = '',
  reviewBrief = null,
  budgetLimits = {},
  spentMs = 0,
  spentUsd = 0,
  reviewTimeoutMs = null,
  signal = null,
  preferWorktree = true,
  clock = () => Date.now(),
  reviewRunner = null,
}) {
  if (!allowReviewCalls) {
    return {
      ok: false,
      delivered: false,
      optOut: true,
      failure_reason: 'Additional review calls disabled by configuration',
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  if (reviewDepth >= maxReviewDepth) {
    return {
      ok: false,
      delivered: false,
      failure_reason: `Recursive review blocked (review_depth=${reviewDepth} >= max_review_depth=${maxReviewDepth})`,
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  if (currentReviewPasses >= maxReviewPasses) {
    return {
      ok: false,
      delivered: false,
      failure_reason: `Review pass limit exhausted (${currentReviewPasses}/${maxReviewPasses})`,
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  const maxSpendUsd = budgetLimits?.max_spend_usd ?? null;
  if (typeof maxSpendUsd === 'number' && Number.isFinite(maxSpendUsd) && spentUsd >= maxSpendUsd) {
    return {
      ok: false,
      delivered: false,
      failure_reason: `Parent task spend budget exhausted ($${spentUsd.toFixed(4)} >= $${maxSpendUsd.toFixed(4)})`,
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  const maxElapsedMs = budgetLimits?.max_elapsed_ms ?? null;
  const remainingBudgetMs =
    typeof maxElapsedMs === 'number' && Number.isFinite(maxElapsedMs)
      ? maxElapsedMs - spentMs
      : null;
  if (remainingBudgetMs !== null && remainingBudgetMs <= 0) {
    return {
      ok: false,
      delivered: false,
      failure_reason: `Parent task time budget exhausted (${spentMs}ms >= ${maxElapsedMs}ms)`,
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  if (typeof reviewRunner !== 'function') {
    return {
      ok: false,
      delivered: false,
      failure_reason: 'No isolated review runner configured on Pi adapter',
      review_result: null,
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  const reviewerSessionId = makeReviewerSessionId(parentSessionId, currentReviewPasses + 1);

  if (signal?.aborted) {
    return {
      ok: false,
      delivered: false,
      failure_reason: 'Review cancelled before launch',
      review_result: {
        reviewer_session_id: reviewerSessionId,
        verdict: 'cancelled',
        findings: [],
        summary: 'Review cancelled before launch.',
        error: 'Cancelled before launch',
        usage: { elapsed_ms: 0 },
      },
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  let workspace;
  try {
    workspace = createIsolatedWorkspace({
      cwd,
      scratchDir,
      sessionId: reviewerSessionId,
      preferWorktree,
    });
  } catch (err) {
    return {
      ok: false,
      delivered: false,
      failure_reason: `Failed to create isolated review workspace: ${String(err?.message ?? err)}`.slice(0, 1000),
      review_result: {
        reviewer_session_id: reviewerSessionId,
        verdict: 'failed',
        findings: [],
        summary: 'Isolated review workspace setup failed.',
        error: String(err?.message ?? err).slice(0, 2000),
        usage: { elapsed_ms: 0 },
      },
      elapsed_ms: 0,
      spend_usd: 0,
      isolationKind: null,
      workspacePath: null,
    };
  }

  const startedAt = clock();
  const effectiveTimeoutMs = [remainingBudgetMs, reviewTimeoutMs]
    .filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
    .reduce((acc, v) => (acc === null ? v : Math.min(acc, v)), null);

  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;
  let timer = null;

  const onParentAbort = () => {
    cancelled = true;
    controller.abort(signal?.reason ?? new Error('Review cancelled'));
  };
  if (signal) {
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timeoutPromise = new Promise((_, reject) => {
    if (effectiveTimeoutMs !== null) {
      timer = setTimeout(() => {
        timedOut = true;
        const err = new Error(`Review timed out after ${effectiveTimeoutMs}ms`);
        err.code = 'REVIEW_TIMEOUT';
        controller.abort(err);
        reject(err);
      }, effectiveTimeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
  });

  const abortPromise = new Promise((_, reject) => {
    controller.signal.addEventListener(
      'abort',
      () => {
        if (timedOut) return;
        const err = new Error('Review cancelled');
        err.code = 'REVIEW_CANCELLED';
        reject(err);
      },
      { once: true },
    );
  });

  try {
    const runnerPromise = Promise.resolve().then(() =>
      reviewRunner({
        reviewerSessionId,
        parentSessionId,
        model,
        role: 'review',
        reviewDepth: reviewDepth + 1,
        workspacePath: workspace.workspacePath,
        isolationKind: workspace.kind,
        headSha: workspace.headSha,
        diffSha256: workspace.diffSha256,
        prompt,
        reviewBrief,
        maxElapsedMs: effectiveTimeoutMs,
        maxSpendUsd:
          typeof maxSpendUsd === 'number' && Number.isFinite(maxSpendUsd)
            ? Math.max(0, maxSpendUsd - spentUsd)
            : null,
        signal: controller.signal,
      }),
    );
    // Prevent unhandled rejection if timeout/abort settles the race first.
    runnerPromise.catch(() => {});

    const rawResult = await Promise.race([runnerPromise, timeoutPromise, abortPromise]);
    const elapsedMs = Math.max(0, Math.floor(clock() - startedAt));
    const usage = normalizeUsage(rawResult?.usage, elapsedMs);
    const spendUsd = typeof usage.spend_usd === 'number' ? usage.spend_usd : 0;

    if (!rawResult || typeof rawResult !== 'object' || !REVIEW_OUTCOME_VERDICT_SET.has(rawResult.verdict)) {
      const reviewResult = {
        reviewer_session_id: reviewerSessionId,
        verdict: 'failed',
        findings: [],
        summary: 'Reviewer returned an invalid or missing verdict.',
        error: 'Invalid review_result from runner',
        usage,
      };
      return {
        ok: false,
        delivered: false,
        failure_reason: 'Reviewer returned an invalid or missing verdict',
        review_result: reviewResult,
        elapsed_ms: usage.elapsed_ms ?? elapsedMs,
        spend_usd: spendUsd,
        isolationKind: workspace.kind,
        workspacePath: workspace.workspacePath,
      };
    }

    const reviewResult = {
      reviewer_session_id: reviewerSessionId,
      verdict: rawResult.verdict,
      findings: normalizeFindings(rawResult.findings),
      ...(typeof rawResult.summary === 'string' ? { summary: rawResult.summary.slice(0, 8000) } : {}),
      error: rawResult.error === undefined ? null : rawResult.error === null ? null : String(rawResult.error).slice(0, 2000),
      usage,
    };

    const succeeded = reviewResult.verdict === 'pass' || reviewResult.verdict === 'needs-fix';
    return {
      ok: succeeded,
      delivered: succeeded,
      failure_reason: succeeded
        ? null
        : (reviewResult.error ?? `Review ended with verdict "${reviewResult.verdict}"`).slice(0, 1000),
      review_result: reviewResult,
      elapsed_ms: usage.elapsed_ms ?? elapsedMs,
      spend_usd: spendUsd,
      isolationKind: workspace.kind,
      workspacePath: workspace.workspacePath,
    };
  } catch (err) {
    const elapsedMs = Math.max(0, Math.floor(clock() - startedAt));
    const verdict = timedOut || err?.code === 'REVIEW_TIMEOUT'
      ? 'timeout'
      : cancelled || signal?.aborted || err?.code === 'REVIEW_CANCELLED'
        ? 'cancelled'
        : 'failed';
    const errMsg = String(err?.message ?? err).slice(0, 2000);
    const reviewResult = {
      reviewer_session_id: reviewerSessionId,
      verdict,
      findings: [],
      summary: `Isolated review ${verdict}: ${errMsg}`.slice(0, 8000),
      error: errMsg,
      usage: { elapsed_ms: elapsedMs },
    };
    return {
      ok: false,
      delivered: false,
      failure_reason: errMsg.slice(0, 1000),
      review_result: reviewResult,
      elapsed_ms: elapsedMs,
      spend_usd: 0,
      isolationKind: workspace.kind,
      workspacePath: workspace.workspacePath,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
    workspace.cleanup();
  }
}
