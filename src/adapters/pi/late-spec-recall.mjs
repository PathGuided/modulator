// Late specification retrieval tracker for marathoner builders (`late-spec-recall`).
//
// Long front-loaded builds often read an external specification file (`spec.md`, `SPEC.md`,
// `/run/eval/spec.md`, etc.) on Turn 1-2 and never re-read it across dozens or hundreds of turns
// (or after context compaction drops the raw read result). This tracker observes specification
// reads (both inside and outside the checkout, such as `/run/eval/spec.md`), emits at most one
// post-green-test milestone prompt to re-read the specification against `git diff`, and enforces
// at most one pre-finish hold before an isolated review pass is consumed if the specification
// remains stale at closeout.

import { existsSync, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { isTestFilePath } from '../../habit-guards.mjs';
import { splitShellCommand } from '../../shell-command.mjs';
import { resolveInsideCheckout } from './observations.mjs';

export const LATE_SPEC_RECALL_MARK = '[late-spec-recall]';

const RE_SPEC_BASENAME =
  /^(?:spec|specification|requirements|task[-_.]?spec)(?:[-_.][\w.-]+)?\.(?:md|markdown|txt)$/i;

// Python pip dependency manifests (`requirements.txt`, `requirements-dev.txt`) are not specifications.
const RE_PIP_REQUIREMENTS_TXT = /^requirements(?:[-_.][\w.-]+)?\.txt$/i;

const EXCLUDED_DOC_BASENAMES = new Set([
  'readme.md',
  'agents.md',
  'claude.md',
  'changelog.md',
  'contributing.md',
  'license.md',
  'status.md',
]);

const EXCLUDED_PATH_SEGMENTS = /(?:^|\/)(?:\.git|node_modules|vendor|dist|build|\.next|target)(?:\/|$)/i;

// Commands that inspect actual document text (excluding search-only `grep`/`rg` or metadata `ls`/`stat`).
const SPEC_READ_VERBS = new Set([
  'cat',
  'head',
  'tail',
  'sed',
  'awk',
  'gawk',
  'mawk',
  'bat',
  'nl',
  'less',
  'more',
]);

function canonicalOrResolved(cwd, rawPath) {
  const abs = resolve(cwd, rawPath);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function stripQuotes(token) {
  if (typeof token !== 'string') return '';
  const trimmed = token.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isInsideDir(targetAbs, dirPath, cwd) {
  if (!dirPath) return false;
  const dirAbs = canonicalOrResolved(cwd, dirPath);
  return targetAbs === dirAbs || targetAbs.startsWith(`${dirAbs}/`);
}

function formatDisplayPath(cwd, rawPath, resolvedAbs) {
  const inside = resolveInsideCheckout(cwd, resolvedAbs);
  if (inside.ok && inside.relPath) return inside.relPath;
  const cleaned = stripQuotes(String(rawPath ?? ''));
  return cleaned || resolvedAbs;
}

export function isCandidateSpecPath(rawPath, { workbenchDir = null, cwd = process.cwd() } = {}) {
  if (typeof rawPath !== 'string') return false;
  const cleaned = stripQuotes(rawPath).replaceAll('\\', '/');
  if (!cleaned || cleaned.includes('\0')) return false;
  if (EXCLUDED_PATH_SEGMENTS.test(cleaned)) return false;
  const base = basename(cleaned);
  if (!base || EXCLUDED_DOC_BASENAMES.has(base.toLowerCase()) || RE_PIP_REQUIREMENTS_TXT.test(base)) {
    return false;
  }
  if (!RE_SPEC_BASENAME.test(base)) return false;
  if (workbenchDir) {
    const abs = canonicalOrResolved(cwd, cleaned);
    if (isInsideDir(abs, workbenchDir, cwd)) return false;
  }
  return true;
}

function tokenizeSimpleShellSegment(segment) {
  const tokens = [];
  const re = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = re.exec(segment)) !== null) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return tokens;
}

export function extractSpecPathsFromCommand(command, { workbenchDir = null, cwd = process.cwd() } = {}) {
  if (typeof command !== 'string' || !command.trim()) return [];
  const found = [];
  const parsed = splitShellCommand(command.trim());
  const segments = parsed?.commands ? parsed.commands.map((c) => c.text) : command.split(/\s*(?:&&|\|\||;|\||\n)\s*/);
  for (const seg of segments) {
    const tokens = tokenizeSimpleShellSegment(seg);
    if (!tokens.length) continue;
    let idx = 0;
    while (idx < tokens.length && /^[A-Za-z_]\w*=/.test(tokens[idx])) idx += 1;
    if (idx >= tokens.length) continue;
    const verb = basename(tokens[idx].replaceAll('\\', '/')).toLowerCase();
    if (!SPEC_READ_VERBS.has(verb)) continue;
    for (let i = idx + 1; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (!tok || tok.startsWith('-') || tok === '|' || tok === '>' || tok === '>>') continue;
      if (tok === '<' && i + 1 < tokens.length) continue;
      const candidate = tok.startsWith('<') ? tok.slice(1) : tok;
      if (isCandidateSpecPath(candidate, { workbenchDir, cwd })) {
        found.push(candidate);
      }
    }
  }
  return found;
}

export function buildLateSpecRecallNote({ specPath, lastReadTurn, currentTurn, compacted = false }) {
  const staleness = compacted
    ? `context compaction summarized away earlier tool results (last read at turn ${lastReadTurn})`
    : `you have not re-read ${specPath} since turn ${lastReadTurn} (${Math.max(1, currentTurn - lastReadTurn)} turns ago)`;
  return [
    `${LATE_SPEC_RECALL_MARK} Tests are passing at turn ${currentTurn}, and ${staleness}.`,
    `Before moving to closeout, re-read \`${specPath}\` directly from disk and audit your \`git diff\` clause-by-clause against:`,
    '1. Exact required identifiers, option/field names, exit codes, and output or error schemas (not approximate substitutes).',
    '2. Malformed-input, missing-target, refusal, and boundary rules (just below, at, and just above each limit).',
    '3. Cross-clause interactions (retries, rollback/cleanup, caching, or combined options) and caller/non-mutation invariants.',
    '4. Preserve already-passing examples: before changing any behavior your tests already pass (for example replacing key removal/deletion with empty-value clearing, dropping report metadata, or switching a termination/exception branch), reconcile all competing sentences in the same specification paragraph, keep an executable test for the prior passing behavior, and verify paired observable effects together (e.g. key absence vs presence, or report budget observations alongside summary counts).',
    'Fix and test any omitted or drifted requirement before finishing.',
  ].join('\n');
}

export function buildLateSpecFinishHold({ specPath, lastReadTurn, currentTurn, compacted = false }) {
  const staleness = compacted
    ? `context compaction occurred since \`${specPath}\` was last read at turn ${lastReadTurn}`
    : `\`${specPath}\` has not been re-read since turn ${lastReadTurn} (${Math.max(1, currentTurn - lastReadTurn)} turns ago)`;
  return [
    `${LATE_SPEC_RECALL_MARK} Hold before review: ${staleness}.`,
    `Re-read \`${specPath}\` in full now and compare every explicit requirement, refusal/error contract, boundary condition, and invariant against your current \`git diff\`.`,
    'Before flipping any contract that an existing passing test already checks (such as replacing map/context key deletion with clearing its value, or altering branch/ownership semantics), reconcile competing sentences in the same specification paragraph, preserve an executable check for that passing case, and verify all observable effects together rather than replacing a working expectation in place.',
    'If every requirement is already satisfied and verified, finish immediately after re-reading; otherwise fix any gap and re-run the affected tests first.',
  ].join('\n');
}

export function createLateSpecRecallTracker({
  getSpecPath = null,
  postGreenMinTurn = 12,
  postGreenStaleTurns = 10,
  finishMinTurn = 16,
  finishStaleTurns = 14,
} = {}) {
  let explicitPath = null;
  let trackedResolvedPath = null;
  let trackedDisplayPath = null;
  let lastSpecReadTurn = 0;
  let specReadCount = 0;
  let lateRereadSatisfied = false;
  let compactedSinceLastRead = false;
  let productionEditCount = 0;
  let postGreenFired = false;
  let finishHoldFired = false;

  function reset() {
    productionEditCount = 0;
    explicitPath = null;
    resetSpec();
  }

  function resetSpec() {
    trackedResolvedPath = null;
    trackedDisplayPath = null;
    lastSpecReadTurn = 0;
    specReadCount = 0;
    lateRereadSatisfied = false;
    compactedSinceLastRead = false;
    postGreenFired = false;
    finishHoldFired = false;
  }

  function syncExplicitSpec(cwd) {
    if (typeof getSpecPath !== 'function') return;
    const raw = getSpecPath();
    const next = typeof raw === 'string' && raw.trim() ? canonicalOrResolved(cwd, raw.trim()) : null;
    if (next === explicitPath) return;
    explicitPath = next;
    if (next && next === trackedResolvedPath) return;
    // Attachments can change between turns. Keep the build's edits, but discard
    // read history and one-shot prompts belonging to the previous document.
    resetSpec();
    if (!next || !existsSync(next)) return;
    trackedResolvedPath = next;
    trackedDisplayPath = formatDisplayPath(cwd, raw.trim(), next);
  }

  function recordSpecRead(cwd, rawPath, absPath, turn) {
    const isLateRead = Boolean(trackedResolvedPath) && (productionEditCount > 0 || compactedSinceLastRead);
    trackedResolvedPath = absPath;
    if (!trackedDisplayPath) {
      trackedDisplayPath = formatDisplayPath(cwd, rawPath, absPath);
    }
    specReadCount += 1;
    if (isLateRead) {
      lateRereadSatisfied = true;
    }
    lastSpecReadTurn = Math.max(0, Number.isInteger(turn) ? turn : 0);
    compactedSinceLastRead = false;
  }

  function observeToolResult({
    cwd,
    turn = 0,
    toolName,
    pathVal = null,
    command = null,
    directEdit = false,
    shellEdited = false,
    workbenchDir = null,
  }) {
    syncExplicitSpec(cwd);
    if (toolName === 'read' && typeof pathVal === 'string' && pathVal.trim()) {
      const abs = canonicalOrResolved(cwd, pathVal.trim());
      if (trackedResolvedPath && abs === trackedResolvedPath) {
        recordSpecRead(cwd, pathVal.trim(), abs, turn);
      } else if (!trackedResolvedPath && isCandidateSpecPath(pathVal, { workbenchDir, cwd }) && existsSync(abs)) {
        recordSpecRead(cwd, pathVal.trim(), abs, turn);
      }
    } else if (typeof command === 'string' && command.trim()) {
      if (trackedResolvedPath) {
        // Check if any read-verb segment targets the already-tracked spec file (even with a custom filename).
        const parsed = splitShellCommand(command.trim());
        const segments = parsed?.commands ? parsed.commands.map((c) => c.text) : command.split(/\s*(?:&&|\|\||;|\||\n)\s*/);
        for (const seg of segments) {
          const tokens = tokenizeSimpleShellSegment(seg);
          let idx = 0;
          while (idx < tokens.length && /^[A-Za-z_]\w*=/.test(tokens[idx])) idx += 1;
          if (idx >= tokens.length) continue;
          const verb = basename(tokens[idx].replaceAll('\\', '/')).toLowerCase();
          if (!SPEC_READ_VERBS.has(verb)) continue;
          for (let i = idx + 1; i < tokens.length; i += 1) {
            const tok = tokens[i];
            if (!tok || tok.startsWith('-')) continue;
            const cand = tok.startsWith('<') ? tok.slice(1) : tok;
            if (!cand) continue;
            if (canonicalOrResolved(cwd, cand) === trackedResolvedPath) {
              recordSpecRead(cwd, cand, trackedResolvedPath, turn);
              break;
            }
          }
        }
      }
      if (!trackedResolvedPath) {
        const candidates = extractSpecPathsFromCommand(command, { workbenchDir, cwd });
        for (const cand of candidates) {
          const abs = canonicalOrResolved(cwd, cand);
          if (existsSync(abs)) {
            recordSpecRead(cwd, cand, abs, turn);
            break;
          }
        }
      }
    }

    if (directEdit && typeof pathVal === 'string' && !isTestFilePath(pathVal)) {
      productionEditCount += 1;
    } else if (shellEdited) {
      productionEditCount += 1;
    }
  }

  function onCompaction() {
    if (trackedResolvedPath) {
      compactedSinceLastRead = true;
      lateRereadSatisfied = false;
    }
  }

  function evaluatePostGreen({ cwd, turn = 0 }) {
    syncExplicitSpec(cwd);
    if (postGreenFired || !trackedResolvedPath || productionEditCount < 1) return null;
    const stale = compactedSinceLastRead
      ? turn >= 4
      : turn >= postGreenMinTurn && turn - lastSpecReadTurn >= postGreenStaleTurns;
    if (!stale) return null;
    postGreenFired = true;
    return {
      key: `post-green:${trackedResolvedPath}`,
      text: buildLateSpecRecallNote({
        specPath: trackedDisplayPath,
        lastReadTurn: lastSpecReadTurn,
        currentTurn: turn,
        compacted: compactedSinceLastRead,
      }),
    };
  }

  function evaluateFinishHold({ cwd, turn = 0 }) {
    syncExplicitSpec(cwd);
    if (finishHoldFired || !trackedResolvedPath || productionEditCount < 1) return null;
    if (lateRereadSatisfied && !compactedSinceLastRead) return null;
    const stale = compactedSinceLastRead
      ? turn >= 4
      : turn >= finishMinTurn && turn - lastSpecReadTurn >= finishStaleTurns;
    if (!stale) return null;
    return buildLateSpecFinishHold({
      specPath: trackedDisplayPath,
      lastReadTurn: lastSpecReadTurn,
      currentTurn: turn,
      compacted: compactedSinceLastRead,
    });
  }

  function markFinishHoldDelivered() {
    finishHoldFired = true;
  }

  function getState() {
    return {
      specPath: trackedDisplayPath,
      resolvedSpecPath: trackedResolvedPath,
      lastSpecReadTurn,
      specReadCount,
      lateRereadSatisfied,
      compactedSinceLastRead,
      productionEditCount,
      postGreenFired,
      finishHoldFired,
    };
  }

  return {
    reset,
    observeToolResult,
    onCompaction,
    evaluatePostGreen,
    evaluateFinishHold,
    markFinishHoldDelivered,
    getState,
  };
}
