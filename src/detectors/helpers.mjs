// Pure, deterministic helper utilities for Pi Modulator v2 detectors.
// Zero external dependencies; never touches filesystem, git, clock, network, or models.

import { globMatch } from '../contracts/patterns.mjs';

export const LOOKUP_TOOLS = new Set(['read', 'grep', 'find', 'ls']);
export const EDIT_TOOLS = new Set(['edit', 'write']);
export const SHELL_TOOLS = new Set(['bash', 'shell']);

export const RE_SHELL_LOOKUP =
  /^\s*(?:cd\s+[^;&|]+(?:&&|;)\s*)?(?:cat|sed\s+-n|head|tail|grep|rg|ls|find|nl|awk|wc|pwd|stat|file|tree|git\s+(?:status|diff|log|show|rev-parse|branch|ls-files))\b/;

export const RE_SHELL_REWRITE =
  /(?:^|[;&|]\s*)(?:sed\s+-[a-zA-Z]*i|perl\s+-[a-zA-Z]*i|apply_patch\b|git\s+apply\b)|(?:^|[\s;|&])(?:cat|printf|echo)\b[^;&|\n]*>{1,2}\s*(?!\/dev\/null\b)\S+\.(?:c|cc|cpp|h|hpp|mjs|cjs|js|jsx|ts|mts|cts|tsx|ex|exs|py|rb|rs|go|java|kt|sql|y|l|pl|json|ya?ml|toml|md|sh|css|html)\b|\btee\s+(?:-a\s+)?(?!\/dev\/null\b)\S+\.(?:c|cc|cpp|h|hpp|mjs|cjs|js|jsx|ts|mts|cts|tsx|ex|exs|py|rb|rs|go|java|kt|sql|json|ya?ml|toml|md|sh)\b|\b(?:write_text|writeFileSync|writeFile)\s*\(|open\s*\([^)]*['"][wa]['"]/;

export const RE_PATH_NOT_FOUND =
  /\bENOENT\b|No such file or directory|cannot access\b.*No such file|cannot stat\b.*No such file|file not found|path does not exist|does not exist:/i;

export const RE_EDIT_MISMATCH =
  /old\s?_?text|exact text|did not match|does not match|could not find\b[\s\S]{0,80}\b(?:replace|match|text)|not found in file|no match found/i;

export const RE_TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:^|\/)[^/]+(?:\.test|\.spec|_test|_spec)\.[^./]+$/i;

export const RE_NON_CHECK_TS_CMD =
  /(?:^|\s)(?:--help|-h|--version|-v|--showConfig|--listFilesOnly|--transpileOnly|--noCheck)(?:\s|$)|\b(?:tsx|esbuild|swc)\b|\bts-node\b[^\n]*--transpile-only\b|\bnode\b[^\n]*--experimental-strip-types\b/;

export const RE_TS_COMPILER_CMD =
  /(?:^|[;&|]\s*)(?:npx\s+|pnpm\s+(?:exec\s+)?|yarn\s+|bunx\s+|(?:\S*\/)?)?(?:tsc|vue-tsc)\b/;

export const RE_ELIXIR_NON_CHECK_CMD =
  /(?:^|\s)(?:--help|-h|--version|-v)(?:\s|$)|\bmix\s+help\b/;

export const RE_ELIXIR_CHECK_CMD =
  /(?:^|[;&|]\s*)(?:MIX_ENV=\w+\s+)*mix\s+(?:compile|test)\b/;

export const RE_EXECUTION_CMD =
  /(?:^|[;&|]\s*)(?:[A-Z_][A-Z0-9_]*=\S+\s+)*(?:(?:\S*\/)?(?:node|npm|pnpm|yarn|bun|npx|tsx|tsc|vitest|jest|mocha|ava|tap|mix|elixir|iex|pytest|python3?|ruby|bundle|rspec|cargo|go|make|ctest|psql|initdb|pg_ctl|sqlite3|curl|sh|bash|zsh)\b|\.\/[^\s;&|]+)/;

export const RE_DEFECT_LANGUAGE =
  /\b(?:crash(?:es|ed|ing)?|uncaught|unhandled|exception|panic|segfault|data\s+loss|corrupt(?:s|ed|ion)?|race\s+condition|deadlock|infinite\s+loop|memory\s+leak|sql\s+injection|xss|csrf|bypass(?:es|ed)?|vulnerab(?:le|ility)|violat(?:es|ed|ing)\s+(?:the\s+)?spec|breaks?\s+(?:the\s+)?(?:spec|contract|api|behavior|invariant)|wrong\s+(?:result|value|output|status|exit\s+code)|incorrect(?:ly)?|null\s+deref|undefined\s+behavior|fails?\s+(?:when|if|on|to)\b|broken\b|regression\b|defect\b|bug\b)/i;

export const TS_INPUT_GLOBS = Object.freeze([
  '**/*.ts',
  '**/*.mts',
  '**/*.cts',
  '**/*.tsx',
  '**/tsconfig*.json',
  '**/package.json',
]);

export const ELIXIR_INPUT_GLOBS = Object.freeze([
  '**/*.ex',
  '**/*.exs',
  '**/mix.exs',
  '**/config/*.exs',
]);

/**
 * Normalize a repository-relative path for deterministic comparisons.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizePath(value) {
  if (typeof value !== 'string') return '';
  let p = value.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  while (p.startsWith('./')) {
    p = p.slice(2);
  }
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

/**
 * Pure POSIX dirname helper (no node:path OS variance).
 * @param {string} p
 * @returns {string}
 */
export function dirnamePosix(p) {
  const norm = normalizePath(p);
  const idx = norm.lastIndexOf('/');
  return idx <= 0 ? '' : norm.slice(0, idx);
}

/**
 * Pure POSIX basename helper.
 * @param {string} p
 * @returns {string}
 */
export function basenamePosix(p) {
  const norm = normalizePath(p);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}

/**
 * Build a normalized structured detector result.
 * Guarantees `facts` only contains primitive `string | number | boolean` values
 * and `matched` is never true when `unknown` is true.
 *
 * @param {boolean} matched
 * @param {{ unknown?: boolean, facts?: Record<string, string|number|boolean> }} [options]
 * @returns {{ matched: boolean, unknown?: boolean, facts?: Record<string, string|number|boolean> }}
 */
export function detectorResult(matched, options = {}) {
  const isUnknown = Boolean(options.unknown);
  const out = { matched: isUnknown ? false : Boolean(matched) };
  if (isUnknown) {
    out.unknown = true;
  }
  if (options.facts && typeof options.facts === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(options.facts)) {
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
        clean[k] = v;
      } else if (Array.isArray(v)) {
        clean[k] = v.map((item) => String(item)).join(', ');
      }
    }
    if (Object.keys(clean).length > 0) {
      out.facts = clean;
    }
  }
  return out;
}

/**
 * Convenience constructor for `{ matched: false, unknown: true }`.
 * @param {Record<string, string|number|boolean>} [facts]
 */
export function unknownResult(facts) {
  return detectorResult(false, { unknown: true, ...(facts ? { facts } : {}) });
}

/**
 * Check if an event represents a cancelled or timed-out action/finish.
 * Cancelled or timed-out events must never count as a passing check.
 * @param {object} event
 * @returns {boolean}
 */
export function isCancelledOrTimedOut(event) {
  if (!event || typeof event !== 'object') return false;
  return (
    event.cancelled === true ||
    event.timed_out === true ||
    event.finish_status === 'cancelled' ||
    event.finish_status === 'timeout'
  );
}

/**
 * Check whether adapter explicitly recorded one or more missing observations.
 * @param {object} event
 * @param {string[]} [names]
 * @returns {boolean}
 */
export function hasMissingObservation(event, names = []) {
  const missing = event?.observations?.missing_observations;
  if (!Array.isArray(missing) || missing.length === 0) return false;
  if (names.length === 0) return true;
  return missing.some((entry) => names.some((n) => entry === n || entry.includes(n)));
}

/**
 * Safely extract detector parameters from `paramsOrOrigin`.
 * @param {unknown} paramsOrOrigin
 * @returns {Record<string, any>}
 */
export function extractParams(paramsOrOrigin) {
  if (!paramsOrOrigin || typeof paramsOrOrigin !== 'object') return {};
  if (paramsOrOrigin.params && typeof paramsOrOrigin.params === 'object') {
    return paramsOrOrigin.params;
  }
  return paramsOrOrigin;
}

/**
 * Safely extract triggering origin metadata for expectation detectors.
 * Supports `state.origin`, `paramsOrOrigin.origin`, or direct origin object.
 * @param {object} [state]
 * @param {object} [paramsOrOrigin]
 * @returns {object | null}
 */
export function extractOrigin(state, paramsOrOrigin) {
  if (state?.origin && typeof state.origin === 'object') {
    return state.origin;
  }
  if (paramsOrOrigin?.origin && typeof paramsOrOrigin.origin === 'object') {
    return paramsOrOrigin.origin;
  }
  if (
    paramsOrOrigin &&
    typeof paramsOrOrigin === 'object' &&
    (typeof paramsOrOrigin.path === 'string' ||
      typeof paramsOrOrigin.command === 'string' ||
      typeof paramsOrOrigin.seq === 'number' ||
      typeof paramsOrOrigin.turn === 'number' ||
      typeof paramsOrOrigin.rule_id === 'string' ||
      typeof paramsOrOrigin.call_id === 'string' ||
      Array.isArray(paramsOrOrigin.regressed_cases))
  ) {
    return paramsOrOrigin;
  }
  return null;
}

/**
 * Extract recorded session event history array from state.
 * @param {object} [state]
 * @returns {object[]}
 */
export function getHistoryEvents(state) {
  if (Array.isArray(state?.history)) return state.history;
  if (Array.isArray(state?.events)) return state.events;
  return [];
}

/**
 * Combine history events with the current event without duplicating the same seq.
 * @param {object} event
 * @param {object} [state]
 * @returns {object[]}
 */
export function getEventsIncludingCurrent(event, state) {
  const history = getHistoryEvents(state);
  if (!event || typeof event !== 'object') return history;
  const already = history.some(
    (item) =>
      item === event ||
      (item && typeof item.seq === 'number' && typeof event.seq === 'number' && item.seq === event.seq),
  );
  return already ? history : [...history, event];
}

/**
 * Retrieve the current git diff SHA-256 from the event, state, or latest history git observation.
 * Returns `null` if a successful edit occurred after the last recorded git digest (so stale
 * pre-edit digests can never be reused).
 * @param {object} event
 * @param {object} [state]
 * @returns {string | null}
 */
export function getLatestDiffSha256(event, state) {
  if (typeof event?.observations?.git?.diff_sha256 === 'string' && event.observations.git.diff_sha256.length > 0) {
    return event.observations.git.diff_sha256;
  }
  if (typeof state?.currentDiffSha256 === 'string' && state.currentDiffSha256.length > 0) {
    return state.currentDiffSha256;
  }
  const history = getHistoryEvents(state);
  for (let i = history.length - 1; i >= 0; i--) {
    const ev = history[i];
    if (!ev || typeof ev !== 'object') continue;
    const sha = ev.observations?.git?.diff_sha256;
    if (typeof sha === 'string' && sha.length > 0) {
      return sha;
    }
    // If an edit happened after the previous git digest without recording a new digest, do not reuse the stale digest.
    if (ev.type === 'tool_result' && EDIT_TOOLS.has(ev.tool) && ev.is_error === false) {
      return null;
    }
  }
  return null;
}

/**
 * True if a path matches any glob in the provided list.
 * @param {string} targetPath
 * @param {readonly string[]} globs
 * @returns {boolean}
 */
export function matchesAnyGlob(targetPath, globs) {
  const norm = normalizePath(targetPath);
  if (!norm) return false;
  return globs.some((pattern) => globMatch(pattern, norm));
}

/**
 * True if a tool_result event represents a lookup-only call (read/grep/find/ls or read-only bash).
 * @param {object} event
 * @returns {boolean}
 */
export function isLookupEvent(event) {
  if (!event || typeof event !== 'object') return false;
  if (LOOKUP_TOOLS.has(event.tool)) return true;
  if (SHELL_TOOLS.has(event.tool) && typeof event.command === 'string') {
    return RE_SHELL_LOOKUP.test(event.command) && !RE_SHELL_REWRITE.test(event.command);
  }
  return false;
}

/**
 * True if an event represents an actual code/test/probe execution (not read-only lookup).
 * @param {object} event
 * @returns {boolean}
 */
export function isExecutionEvent(event) {
  if (!event || typeof event !== 'object' || isCancelledOrTimedOut(event)) return false;
  const runs = event.observations?.test_runs;
  if (Array.isArray(runs) && runs.some((tr) => tr && typeof tr.passed === 'boolean' && tr.exit_code !== null)) {
    return true;
  }
  if (SHELL_TOOLS.has(event.tool) && typeof event.command === 'string') {
    const cmd = event.command.trim();
    if (!cmd) return false;
    if (RE_SHELL_LOOKUP.test(cmd) && !RE_SHELL_REWRITE.test(cmd)) return false;
    return RE_EXECUTION_CMD.test(cmd);
  }
  return false;
}

/**
 * Derive consecutive single-call turn streak ending at `event.turn` from state or history.
 * Returns `null` when neither precomputed state nor history is available.
 * @param {object} event
 * @param {object} [state]
 * @returns {number | null}
 */
export function getSingleCallStreak(event, state) {
  if (typeof state?.singleCallStreak === 'number') return state.singleCallStreak;
  if (typeof state?.single === 'number') return state.single;

  const history = getHistoryEvents(state);
  if (history.length === 0) {
    if (typeof event?.turn_call_count === 'number') {
      return event.turn_call_count === 1 ? 1 : 0;
    }
    return null;
  }

  const events = getEventsIncludingCurrent(event, state).filter(
    (e) => e && e.type === 'tool_result' && (!event?.phase || e.phase === event.phase),
  );
  if (events.length === 0) return null;

  const byTurn = new Map();
  for (const e of events) {
    const turn = typeof e.turn === 'number' ? e.turn : -1;
    if (turn < 0) continue;
    const prev = byTurn.get(turn) ?? { count: 0, declared: null };
    prev.count += 1;
    if (typeof e.turn_call_count === 'number') {
      prev.declared = Math.max(prev.declared ?? 0, e.turn_call_count);
    }
    byTurn.set(turn, prev);
  }

  const turns = [...byTurn.keys()].sort((a, b) => a - b);
  let streak = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const info = byTurn.get(turns[i]);
    const effectiveCount = Math.max(info.count, info.declared ?? 0);
    if (effectiveCount === 1) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

/**
 * Derive consecutive single-lookup turn streak ending at `event.turn` from state or history.
 * Returns `null` when neither precomputed state nor history is available.
 * @param {object} event
 * @param {object} [state]
 * @returns {number | null}
 */
export function getSingleLookupStreak(event, state) {
  if (typeof state?.singleLookupStreak === 'number') return state.singleLookupStreak;
  if (typeof state?.lookups === 'number') return state.lookups;

  const history = getHistoryEvents(state);
  if (history.length === 0) {
    if (typeof event?.turn_call_count === 'number') {
      return event.turn_call_count === 1 && isLookupEvent(event) ? 1 : 0;
    }
    return null;
  }

  const events = getEventsIncludingCurrent(event, state).filter(
    (e) => e && e.type === 'tool_result' && (!event?.phase || e.phase === event.phase),
  );
  if (events.length === 0) return null;

  const byTurn = new Map();
  for (const e of events) {
    const turn = typeof e.turn === 'number' ? e.turn : -1;
    if (turn < 0) continue;
    const list = byTurn.get(turn) ?? [];
    list.push(e);
    byTurn.set(turn, list);
  }

  const turns = [...byTurn.keys()].sort((a, b) => a - b);
  let streak = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const calls = byTurn.get(turns[i]);
    const declaredMax = calls.reduce(
      (max, c) => (typeof c.turn_call_count === 'number' ? Math.max(max, c.turn_call_count) : max),
      0,
    );
    const effectiveCount = Math.max(calls.length, declaredMax);
    if (effectiveCount === 1 && isLookupEvent(calls[0])) {
      streak += 1;
    } else {
      break;
    }
  }
  return streak;
}

/**
 * Derive total tool calls made so far in the current phase/session.
 * @param {object} event
 * @param {object} [state]
 * @returns {number | null}
 */
export function getTotalToolCalls(event, state) {
  if (typeof state?.totalCalls === 'number') return state.totalCalls;
  if (typeof state?.total === 'number') return state.total;
  const history = getHistoryEvents(state);
  if (history.length === 0) return null;
  const events = getEventsIncludingCurrent(event, state).filter(
    (e) => e && e.type === 'tool_result' && (!event?.phase || e.phase === event.phase),
  );
  return events.length;
}

/**
 * Collect all test_run observations from history + current event (most recent last).
 * @param {object} event
 * @param {object} [state]
 * @returns {Array<{ event: object, run: object }>}
 */
export function collectTestRuns(event, state) {
  const events = getEventsIncludingCurrent(event, state);
  const out = [];
  for (const ev of events) {
    if (!ev || isCancelledOrTimedOut(ev)) continue;
    const runs = ev.observations?.test_runs;
    if (!Array.isArray(runs)) continue;
    for (const run of runs) {
      if (run && typeof run === 'object') {
        out.push({ event: ev, run });
      }
    }
  }
  return out;
}

/**
 * Collect changed + untracked files from current event git observation or state.
 * Returns `null` if git file list is unavailable.
 * @param {object} event
 * @param {object} [state]
 * @returns {string[] | null}
 */
export function getChangedFiles(event, state) {
  const git = event?.observations?.git;
  if (git && (Array.isArray(git.changed_files) || Array.isArray(git.untracked_files))) {
    const combined = new Set();
    for (const f of git.changed_files ?? []) combined.add(normalizePath(f));
    for (const f of git.untracked_files ?? []) combined.add(normalizePath(f));
    return [...combined].filter(Boolean).sort();
  }
  if (Array.isArray(state?.changedFiles)) {
    return state.changedFiles.map(normalizePath).filter(Boolean).sort();
  }
  // Fall back to latest git observation in history
  const history = getHistoryEvents(state);
  for (let i = history.length - 1; i >= 0; i--) {
    const hg = history[i]?.observations?.git;
    if (hg && (Array.isArray(hg.changed_files) || Array.isArray(hg.untracked_files))) {
      const combined = new Set();
      for (const f of hg.changed_files ?? []) combined.add(normalizePath(f));
      for (const f of hg.untracked_files ?? []) combined.add(normalizePath(f));
      return [...combined].filter(Boolean).sort();
    }
  }
  return null;
}

/**
 * Count lines in a string deterministically.
 * @param {string} text
 * @returns {number}
 */
export function countLines(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count += 1;
  }
  if (text.endsWith('\n')) count -= 1;
  return Math.max(1, count);
}
