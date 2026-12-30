// Deterministic $0-LLM (<2ms) Fagan (1976) / Tversky-Kahneman (1974) Grounded Review Filter.
// Active for `deferential` builders (`feedbackStance === 'deferential'`):
//   1. Drops reviewer findings that explicitly cite a workspace path whose disk contents
//      actively contradict the finding's positive execution quote or negated absence claim
//      within a ±20-line window (preventing sycophantic regressions on phantom findings).
//   2. Strips untested reviewer `Suggested correction` prescriptions during builder delivery.

import { lstatSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { resolveInsideCheckout } from './observations.mjs';

const MAX_FILE_BYTES = 512 * 1024;
const POSITIVE_EXEC_QUOTE_RE =
  /\b(?:executes|evaluates|returns|checks|computes|calls|runs|performs|uses)\s+`([^`]{5,})`/gi;
const SHELL_PROBE_SNIPPET_RE =
  /^(?:(?:[A-Za-z_]\w*=\S+\s+)*)(?:\.\/|\.\.\/|\/[\w./-]*\/)?(?:python[\d.]*|pytest|uv\s+run|poetry\s+run|node|npm|pnpm|yarn|bun|npx|tsx|cargo|go\s+(?:test|run)|mix\s+test|bash|sh|timeout)\b/i;
const SCALAR_RESULT_RE =
  /^(?:undefined|null|true|false|NaN|[+-]?Infinity|[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?|".*"|'.*')$/i;
const NEGATED_ABSENCE_RE =
  /\b(?:without|missing|lacks)\s+(?:checking|calling|guarding|enforcing|handling)?\s*`([^`]{5,})`/gi;

function collapseWs(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function windowIncludesSnippet(windowNorm, rawSnippet) {
  const parts = String(rawSnippet ?? '')
    .split(/\.\.\.|…/)
    .map((seg) => collapseWs(seg).replace(/;$/, '').trim())
    .filter((seg) => seg.length >= 4);
  if (parts.length === 0) return false;
  return parts.every((seg) => windowNorm.includes(seg));
}

function readCheckoutLines(cwd, rawPath) {
  if (!cwd || typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const clean = rawPath.trim().replace(/^["'`]|["'`]$/g, '').replace(/^\.\//, '');
  if (!clean || isAbsolute(clean)) return null;
  const resolved = resolveInsideCheckout(cwd, clean);
  if (!resolved.ok) return null;
  try {
    const st = lstatSync(resolved.absPath, { throwIfNoEntry: false });
    if (!st) return { exists: false };
    if (!st.isFile()) return null;
    if (st.size > MAX_FILE_BYTES) return { exists: true, oversized: true };
    const text = readFileSync(resolved.absPath, 'utf8');
    if (text.includes('\u0000')) return { exists: true, binary: true };
    return { exists: true, lines: text.replace(/\r\n/g, '\n').split('\n') };
  } catch {
    return null;
  }
}

/**
 * Verify a single reviewer finding against disk when `cwd` and `finding.path` are present.
 * Findings without `path` or without concrete backticked code claims pass through untouched.
 */
export function groundReviewFindingOnDisk(cwd, finding) {
  if (!cwd || !finding || typeof finding.path !== 'string' || !finding.path.trim()) {
    return { grounded: true, reason: 'unscoped-finding' };
  }

  const loaded = readCheckoutLines(cwd, finding.path);
  if (loaded?.exists === false) {
    return { grounded: false, reason: 'missing-cited-path' };
  }
  if (!Array.isArray(loaded?.lines)) {
    return { grounded: true, reason: 'unreadable-disk-bypass' };
  }

  const evidence = typeof finding.evidence === 'string' ? finding.evidence : '';
  if (!evidence.trim()) {
    return { grounded: true, reason: 'no-code-quote' };
  }

  const lines = loaded.lines;
  const hasLine = Number.isInteger(finding.line) && finding.line >= 1;
  const winStart = hasLine ? Math.max(1, finding.line - 20) : 1;
  const winEnd = hasLine ? Math.min(lines.length, finding.line + 20) : lines.length;
  const windowNorm = collapseWs(lines.slice(winStart - 1, winEnd).join('\n'));

  for (const m of evidence.matchAll(POSITIVE_EXEC_QUOTE_RE)) {
    if (SHELL_PROBE_SNIPPET_RE.test(m[1].trim())) continue;
    const prefix = evidence.slice(0, m.index);
    // Qualifiers and contractions can separate or express negation, as in "doesn't call" or "cannot call".
    const clause = prefix.split(/[.!?;,]|\b(?:but|yet|however)\b/i).at(-1);
    if (/\b(?:never|not|cannot|no longer|neither|nor|[a-z]+n['’]t)\b/i.test(clause)) continue;
    // Even a line-specific report can describe a computed result, e.g. items[0] returning or evaluating undefined.
    if (/^(?:returns|computes|evaluates)\b/i.test(m[0])) {
      if (!/\bline\s+\d+\s*$/i.test(prefix) || SCALAR_RESULT_RE.test(m[1].trim())) continue;
    }
    if (!windowIncludesSnippet(windowNorm, m[1])) {
      return { grounded: false, reason: 'contradicted-execution-quote', quote: m[1] };
    }
  }

  for (const m of evidence.matchAll(NEGATED_ABSENCE_RE)) {
    const claimedMissing = collapseWs(m[1]).replace(/\)$/, '').trim();
    if (/[(!=<>]/.test(claimedMissing) && claimedMissing.length >= 6 && windowNorm.includes(claimedMissing)) {
      return { grounded: false, reason: 'contradicted-absence-claim', quote: m[1] };
    }
  }

  return { grounded: true, reason: 'verified-on-disk' };
}

/**
 * Filter contradicted phantom findings out of an isolated `review_result` before builder delivery.
 * If every actionable finding was a contradicted phantom finding, upgrades the verdict to `'pass'`.
 */
export function filterGroundedReviewResult(reviewResult, { cwd = null } = {}) {
  if (!reviewResult || !cwd || !Array.isArray(reviewResult.findings) || reviewResult.findings.length === 0) {
    return { reviewResult, droppedCount: 0, convertedToPass: false };
  }

  const hadBlocking = reviewResult.findings.some((f) => f?.severity === 'blocking');
  const kept = [];
  let droppedCount = 0;
  for (const finding of reviewResult.findings) {
    const check = groundReviewFindingOnDisk(cwd, finding);
    if (check.grounded) kept.push(finding);
    else droppedCount += 1;
  }

  if (droppedCount === 0) {
    return { reviewResult, droppedCount: 0, convertedToPass: false };
  }

  const hasRemainingActionable = hadBlocking
    ? kept.some((f) => f?.severity === 'blocking')
    : kept.length > 0;

  if (reviewResult.verdict === 'needs-fix' && !hasRemainingActionable) {
    return {
      reviewResult: {
        ...reviewResult,
        verdict: 'pass',
        findings: kept,
      },
      droppedCount,
      convertedToPass: true,
    };
  }

  return {
    reviewResult: {
      ...reviewResult,
      findings: kept,
    },
    droppedCount,
    convertedToPass: false,
  };
}
