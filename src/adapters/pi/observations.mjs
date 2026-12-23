// Adapter-side observation capture for Pi Modulator v2.
// All filesystem I/O, Git inspection, and clock reads live strictly in the adapter
// (never inside the deterministic engine or pure detectors).

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

const DEFAULT_MAX_FILE_EXCERPT_CHARS = 8192;
const MAX_SCHEMA_FILE_EXCERPT_CHARS = 32768;
const DEFAULT_MAX_FILE_EXCERPT_LINES = 120;
const DEFAULT_MAX_DIR_ENTRIES = 100;
const MAX_SCHEMA_DIR_ENTRIES = 500;
const DEFAULT_MAX_OUTPUT_EXCERPT_CHARS = 16384;
const MAX_SCHEMA_OUTPUT_EXCERPT_CHARS = 65536;
const DEFAULT_GIT_TIMEOUT_MS = 5000;
const DEFAULT_GIT_MAX_BUFFER = 4 * 1024 * 1024;

const RE_GIT_SHA = /^[0-9a-f]{7,40}$/;
const RE_CONFLICT_MARKER = /^(<{7}|={7}|>{7})(?:\s|$)/m;
const RE_TEST_COMMAND =
  /\b(?:npm\s+(?:run\s+)?(?:test|t|typecheck|check|lint|db:test-rollback|migrate)|pnpm\s+(?:test|typecheck|check)|yarn\s+(?:test|typecheck)|node\s+--test|npx\s+(?:tsc|vitest|jest|mocha|ava|tsx)|tsc\b|vitest\b|jest\b|mocha\b|pytest\b|go\s+test|cargo\s+test|mix\s+test|rspec\b|phpunit\b|rollback\b|migrate\b)/i;
const RE_GIT_DIFF_CMD = /\bgit\s+(?:--no-pager\s+)?diff\b/;
const RE_EDIT_MISMATCH = /old\s?text|exact\s+text|did\s+not\s+match|could\s+not\s+find|no\s+match/i;
const RE_PATH_NOT_FOUND = /ENOENT|No such file or directory|cannot find path|does not exist/i;

export function sha256Prefixed(data) {
  const hash = createHash('sha256').update(data).digest('hex');
  return `sha256:${hash}`;
}

/**
 * Safely resolve `candidatePath` relative to `cwd` and verify whether it stays within `cwd`.
 */
export function resolveInsideCheckout(cwd, candidatePath) {
  if (typeof cwd !== 'string' || !cwd || typeof candidatePath !== 'string' || !candidatePath.trim()) {
    return { ok: false, reason: 'invalid_path', absPath: null, relPath: null };
  }
  const absCwd = resolve(cwd);
  const realCwd = existsSync(absCwd) ? realpathSync(absCwd) : absCwd;
  const rawAbs = isAbsolute(candidatePath) ? resolve(candidatePath) : resolve(realCwd, candidatePath);

  let effectiveAbs = rawAbs;
  if (existsSync(rawAbs)) {
    effectiveAbs = realpathSync(rawAbs);
  } else {
    // Walk up to nearest existing ancestor to catch symlink escapes even for non-existent files.
    let ancestor = dirname(rawAbs);
    let tail = [rawAbs.slice(ancestor.length).replace(/^[/\\]+/, '')];
    while (ancestor && ancestor !== dirname(ancestor) && !existsSync(ancestor)) {
      const parent = dirname(ancestor);
      tail.unshift(ancestor.slice(parent.length).replace(/^[/\\]+/, ''));
      ancestor = parent;
    }
    if (existsSync(ancestor)) {
      effectiveAbs = resolve(realpathSync(ancestor), ...tail);
    }
  }

  const rel = relative(realCwd, effectiveAbs);
  const escapes = rel === '..' || rel.startsWith(`..${join('a', 'b').slice(1, 2)}`) || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel);
  if (escapes) {
    return { ok: false, reason: 'escapes_checkout', absPath: effectiveAbs, relPath: rel };
  }
  const normalizedRel = rel.replace(/\\/g, '/') || '.';
  return { ok: true, reason: null, absPath: effectiveAbs, relPath: normalizedRel };
}

/**
 * Verify that `targetPath` resolves strictly OUTSIDE `checkoutDir` (never equal to or inside it).
 */
export function isPathOutsideCheckout(targetPath, checkoutDir) {
  if (typeof targetPath !== 'string' || !targetPath || typeof checkoutDir !== 'string' || !checkoutDir) {
    return false;
  }
  const absCheckout = resolve(checkoutDir);
  const realCheckout = existsSync(absCheckout) ? realpathSync(absCheckout) : absCheckout;
  const absTarget = resolve(targetPath);

  let effectiveTarget = absTarget;
  if (existsSync(absTarget)) {
    effectiveTarget = realpathSync(absTarget);
  } else {
    let ancestor = dirname(absTarget);
    const tail = [absTarget.slice(ancestor.length).replace(/^[/\\]+/, '')];
    while (ancestor && ancestor !== dirname(ancestor) && !existsSync(ancestor)) {
      const parent = dirname(ancestor);
      tail.unshift(ancestor.slice(parent.length).replace(/^[/\\]+/, ''));
      ancestor = parent;
    }
    if (existsSync(ancestor)) {
      effectiveTarget = resolve(realpathSync(ancestor), ...tail);
    }
  }

  const rel = relative(realCheckout, effectiveTarget);
  if (rel === '' || rel === '.') return false;
  if (isAbsolute(rel)) return true;
  return rel === '..' || rel.startsWith('../') || rel.startsWith('..\\');
}

function clampString(str, maxChars) {
  if (typeof str !== 'string') return { text: '', truncated: false };
  if (str.length <= maxChars) return { text: str, truncated: false };
  return { text: str.slice(0, maxChars), truncated: true };
}

/**
 * Capture a bounded file excerpt conforming to `event.schema.json#/$defs/fileExcerpt`.
 */
export function captureFileExcerpt(cwd, targetPath, options = {}) {
  const maxChars = Math.min(
    options.maxChars ?? DEFAULT_MAX_FILE_EXCERPT_CHARS,
    MAX_SCHEMA_FILE_EXCERPT_CHARS,
  );
  const maxLines = Math.max(1, options.maxLines ?? DEFAULT_MAX_FILE_EXCERPT_LINES);
  const startLine = Math.max(1, options.startLine ?? 1);

  const resolved = resolveInsideCheckout(cwd, targetPath);
  if (!resolved.ok) {
    return { excerpt: null, missing: `file_excerpt_${resolved.reason}` };
  }
  if (!existsSync(resolved.absPath)) {
    return { excerpt: null, missing: 'file_excerpt_not_found' };
  }

  try {
    const stat = lstatSync(resolved.absPath);
    if (!stat.isFile()) {
      return { excerpt: null, missing: 'file_excerpt_not_file' };
    }
    const fullText = readFileSync(resolved.absPath, 'utf8');
    const contentSha = sha256Prefixed(fullText);
    const allLines = fullText.split(/\r?\n/);
    const sliceStart = Math.min(startLine - 1, Math.max(0, allLines.length - 1));
    const sliceEndExclusive = Math.min(allLines.length, sliceStart + maxLines);
    const selectedLines = allLines.slice(sliceStart, sliceEndExclusive);
    const joined = selectedLines.join('\n');
    const clamped = clampString(joined, maxChars);
    const truncated = sliceEndExclusive < allLines.length || sliceStart > 0 || clamped.truncated;
    const endLine = Math.max(sliceStart + 1, sliceStart + clamped.text.split('\n').length);

    const excerpt = {
      path: resolved.relPath.slice(0, 4096),
      start_line: sliceStart + 1,
      end_line: endLine,
      content: clamped.text,
      truncated,
      content_sha256: contentSha,
    };

    if (resolved.relPath.endsWith('.json')) {
      try {
        JSON.parse(fullText);
        excerpt.parse_ok = true;
      } catch (err) {
        excerpt.parse_ok = false;
        excerpt.parse_error = String(err?.message ?? err).slice(0, 2000);
      }
    }

    return { excerpt, missing: null };
  } catch {
    return { excerpt: null, missing: 'file_excerpt_unreadable' };
  }
}

/**
 * Capture a bounded directory listing for `targetPath` (or its nearest existing ancestor
 * inside the checkout) conforming to `event.schema.json#/$defs/directoryListing`.
 */
export function captureDirectoryListing(cwd, targetPath, options = {}) {
  const maxEntries = Math.min(
    Math.max(1, options.maxEntries ?? DEFAULT_MAX_DIR_ENTRIES),
    MAX_SCHEMA_DIR_ENTRIES,
  );
  const absCwd = resolve(cwd);
  const realCwd = existsSync(absCwd) ? realpathSync(absCwd) : absCwd;
  const resolved = resolveInsideCheckout(realCwd, targetPath || '.');
  if (!resolved.ok) {
    return { listing: null, missing: `dir_listing_${resolved.reason}` };
  }

  let candidate = resolved.absPath;
  while (candidate && candidate !== dirname(candidate)) {
    if (existsSync(candidate)) {
      try {
        if (lstatSync(candidate).isDirectory()) break;
      } catch {
        // continue walking up
      }
    }
    const parent = dirname(candidate);
    const relParent = relative(realCwd, parent);
    if (relParent === '..' || relParent.startsWith('../') || relParent.startsWith('..\\') || isAbsolute(relParent)) {
      candidate = realCwd;
      break;
    }
    candidate = parent;
  }

  if (!existsSync(candidate)) {
    return { listing: null, missing: 'dir_listing_not_found' };
  }

  try {
    const dirents = readdirSync(candidate, { withFileTypes: true })
      .filter((d) => d.name !== '.git')
      .map((d) => (d.isDirectory() ? `${d.name}/` : d.name))
      .filter((name) => name.length > 0 && name.length <= 512)
      .sort();
    const truncated = dirents.length > maxEntries;
    const entries = dirents.slice(0, maxEntries);
    const relDir = (relative(realCwd, candidate).replace(/\\/g, '/') || '.').slice(0, 4096);
    return {
      listing: {
        path: relDir,
        entries,
        truncated,
      },
      missing: null,
    };
  } catch {
    return { listing: null, missing: 'dir_listing_unreadable' };
  }
}

function runGit(cwd, args, timeoutMs = DEFAULT_GIT_TIMEOUT_MS) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: DEFAULT_GIT_MAX_BUFFER,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Capture a non-mutating Git working-tree observation conforming to
 * `event.schema.json#/$defs/gitObservation`.
 */
export function captureGitObservation(cwd, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_GIT_TIMEOUT_MS;
  const diffReadSha = options.diffReadSha ?? undefined;
  const absCwd = resolve(cwd);

  try {
    const inside = runGit(absCwd, ['rev-parse', '--is-inside-work-tree'], timeoutMs).trim();
    if (inside !== 'true') {
      return { git: null, missing: 'git_not_a_repository' };
    }
  } catch {
    return { git: null, missing: 'git_unavailable' };
  }

  const git = {};

  try {
    const head = runGit(absCwd, ['rev-parse', 'HEAD'], timeoutMs).trim();
    if (RE_GIT_SHA.test(head)) {
      git.head_sha = head;
    }
  } catch {
    // Unborn HEAD (empty repo with no commits yet) — omit head_sha.
  }

  try {
    const branch = runGit(absCwd, ['rev-parse', '--abbrev-ref', 'HEAD'], timeoutMs).trim();
    if (branch) {
      git.branch = branch.slice(0, 256);
    }
  } catch {
    // Ignore detached/unborn branch errors.
  }

  let statusRaw = '';
  try {
    statusRaw = runGit(absCwd, ['status', '--porcelain=v1', '-uall'], timeoutMs);
  } catch {
    return { git: null, missing: 'git_status_failed' };
  }

  const changedFiles = [];
  const untrackedFiles = [];
  for (const rawLine of statusRaw.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    const xy = rawLine.slice(0, 2);
    let filePath = rawLine.slice(3).trim();
    if (filePath.includes(' -> ')) {
      filePath = filePath.split(' -> ').pop().trim();
    }
    filePath = filePath.replace(/^"|"$/g, '');
    if (!filePath || filePath.length > 4096) continue;
    if (xy === '??') {
      untrackedFiles.push(filePath);
    } else {
      changedFiles.push(filePath);
    }
  }

  changedFiles.sort();
  untrackedFiles.sort();

  const dirty = changedFiles.length > 0 || untrackedFiles.length > 0;
  git.dirty = dirty;
  git.changed_files = changedFiles;
  git.untracked_files = untrackedFiles;

  let trackedDiff = '';
  try {
    const diffArgs = git.head_sha ? ['diff', 'HEAD'] : ['diff'];
    trackedDiff = runGit(absCwd, diffArgs, timeoutMs);
  } catch {
    trackedDiff = '';
  }

  let diffLines = trackedDiff ? trackedDiff.split(/\r?\n/).filter((l) => l.length > 0).length : 0;
  const digestHash = createHash('sha256');
  digestHash.update(trackedDiff, 'utf8');

  const problems = [];
  for (const relPath of [...changedFiles, ...untrackedFiles]) {
    const full = resolve(absCwd, relPath);
    if (!existsSync(full)) continue;
    try {
      const st = lstatSync(full);
      if (!st.isFile() || st.size > 1024 * 1024) continue;
      const body = readFileSync(full, 'utf8');
      if (untrackedFiles.includes(relPath)) {
        const lines = body.length === 0 ? 0 : body.split(/\r?\n/).length;
        diffLines += lines;
        digestHash.update(`\0untracked:${relPath}\0${body}`, 'utf8');
      }
      if (RE_CONFLICT_MARKER.test(body)) {
        problems.push(`Merge conflict marker found in ${relPath}`.slice(0, 1000));
      }
    } catch {
      // Non-fatal unreadable file during problem scan.
    }
  }

  git.diff_lines = diffLines;
  if (dirty || trackedDiff.length > 0) {
    git.diff_sha256 = `sha256:${digestHash.digest('hex')}`;
  }
  if (diffReadSha !== undefined) {
    git.diff_read_sha256 = diffReadSha;
  }
  if (problems.length > 0) {
    git.problems = problems;
  }

  return { git, missing: null };
}

/**
 * Build a structured test-run observation from a shell tool result when the command
 * looks like a verification/test/typecheck/migration check.
 * Never marks `passed: true` on error, non-zero exit, cancellation, or timeout.
 */
export function extractTestRunObservation({
  command,
  isError,
  exitCode = null,
  cancelled = false,
  timedOut = false,
  outputText = '',
  revisionSha256 = null,
}) {
  if (typeof command !== 'string' || !command.trim() || !RE_TEST_COMMAND.test(command)) {
    return null;
  }
  const cleanExit = exitCode === null || exitCode === undefined ? !isError : exitCode === 0;
  const passed = !isError && cleanExit && !cancelled && !timedOut;
  const obs = {
    command: command.trim().slice(0, 4096),
    passed,
    ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
    ...(revisionSha256 ? { revision_sha256: revisionSha256 } : {}),
  };

  if (typeof outputText === 'string' && outputText.length > 0) {
    const failedCases = [];
    const passedCases = [];
    for (const line of outputText.split(/\r?\n/).slice(0, 400)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length > 512) continue;
      if (/^(?:✖|FAIL\b|not ok\b|✗)/i.test(trimmed)) {
        failedCases.push(trimmed);
      } else if (/^(?:✔|PASS\b|ok \d+\b|✓)/i.test(trimmed)) {
        passedCases.push(trimmed);
      }
    }
    if (failedCases.length > 0) obs.failed_cases = failedCases.slice(0, 50);
    if (passedCases.length > 0) obs.passed_cases = passedCases.slice(0, 50);
  }

  return obs;
}

/**
 * Bound untrusted tool output to an excerpt and exact byte/line counts.
 */
export function captureOutputSummary(rawText, maxChars = DEFAULT_MAX_OUTPUT_EXCERPT_CHARS) {
  const text = typeof rawText === 'string' ? rawText : '';
  const limit = Math.min(maxChars, MAX_SCHEMA_OUTPUT_EXCERPT_CHARS);
  const output_bytes = Buffer.byteLength(text, 'utf8');
  const output_lines = text.length === 0 ? 0 : text.split(/\r?\n/).length;
  const clamped = clampString(text, limit);
  return {
    output_excerpt: clamped.text,
    output_bytes,
    output_lines,
    truncated: clamped.truncated,
  };
}

/**
 * Determine if a shell command is reading `git diff`.
 */
export function isGitDiffCommand(command) {
  return typeof command === 'string' && RE_GIT_DIFF_CMD.test(command);
}

/**
 * Capture structured, schema-valid `observations` for a lifecycle event.
 */
export function captureObservationsForEvent({
  cwd,
  eventType,
  role,
  tool = null,
  path = null,
  command = null,
  isError = false,
  exitCode = null,
  outputExcerpt = '',
  cancelled = false,
  timedOut = false,
  finishStatus = null,
  elapsedMs = 0,
  maxElapsedMs = null,
  diffReadSha = null,
  includeGit = false,
  extraFacts = null,
  extraMissing = null,
  previousTestRuns = null,
  gitTimeoutMs = DEFAULT_GIT_TIMEOUT_MS,
}) {
  const safeElapsed = Math.max(0, Math.floor(Number.isFinite(elapsedMs) ? elapsedMs : 0));
  const observations = {
    elapsed_ms: safeElapsed,
  };

  if (typeof maxElapsedMs === 'number' && Number.isFinite(maxElapsedMs) && maxElapsedMs > 0) {
    observations.budget_elapsed_share = Number((safeElapsed / maxElapsedMs).toFixed(6));
  }

  const missing = Array.isArray(extraMissing) ? [...extraMissing] : [];
  const facts = extraFacts && typeof extraFacts === 'object' ? { ...extraFacts } : {};
  const fileExcerpts = [];
  const dirListings = [];
  const testRuns = Array.isArray(previousTestRuns) ? [...previousTestRuns] : [];
  let gitObs = null;

  const needsGit =
    includeGit ||
    eventType === 'start' ||
    (eventType === 'tool_result' &&
      ((['edit', 'write'].includes(tool) && !isError) ||
        (tool === 'bash' && (isGitDiffCommand(command) || RE_TEST_COMMAND.test(command ?? ''))))) ||
    (eventType === 'finish' && finishStatus === 'attempt' && (role === 'build' || role === 'review'));

  if (needsGit && cwd) {
    const gitRes = captureGitObservation(cwd, {
      timeoutMs: gitTimeoutMs,
      diffReadSha: diffReadSha ?? undefined,
    });
    if (gitRes.git) {
      gitObs = gitRes.git;
      if (gitObs.problems?.length) {
        facts.problems = gitObs.problems.join('; ').slice(0, 4000);
      }
    } else if (gitRes.missing && eventType !== 'start') {
      missing.push(gitRes.missing);
    }
  }

  if (eventType === 'start' && cwd) {
    const parts = [`node ${process.version}`];
    if (gitObs?.branch) {
      parts.push(`git ${gitObs.dirty ? 'dirty' : 'clean'} on ${gitObs.branch}`);
    }
    if (!Object.hasOwn(facts, 'facts')) {
      facts.facts = parts.join('; ');
    }
  }

  if (eventType === 'tool_result' && cwd) {
    if (tool === 'edit' && isError && path && RE_EDIT_MISMATCH.test(outputExcerpt)) {
      const cap = captureFileExcerpt(cwd, path);
      if (cap.excerpt) {
        fileExcerpts.push(cap.excerpt);
        facts.current = cap.excerpt.content.slice(0, 4096);
        facts.file = cap.excerpt.path;
      } else if (cap.missing) {
        missing.push(cap.missing);
      }
    }

    if (isError && path && RE_PATH_NOT_FOUND.test(outputExcerpt)) {
      const cap = captureDirectoryListing(cwd, dirname(path));
      if (cap.listing) {
        dirListings.push(cap.listing);
        facts.nearby = cap.listing.entries.slice(0, 40);
      } else if (cap.missing) {
        missing.push(cap.missing);
      }
    }

    if (tool === 'bash' && command) {
      const revSha = gitObs?.diff_sha256 ?? (gitObs?.head_sha ? sha256Prefixed(gitObs.head_sha) : null);
      const tr = extractTestRunObservation({
        command,
        isError,
        exitCode,
        cancelled,
        timedOut,
        outputText: outputExcerpt,
        revisionSha256: revSha,
      });
      if (tr) {
        testRuns.push(tr);
      }
    }
  }

  if (fileExcerpts.length > 0) observations.file_excerpts = fileExcerpts;
  if (dirListings.length > 0) observations.directory_listings = dirListings;
  if (gitObs) observations.git = gitObs;
  if (testRuns.length > 0) observations.test_runs = testRuns;
  if (Object.keys(facts).length > 0) observations.facts = facts;
  if (missing.length > 0) observations.missing_observations = [...new Set(missing)];

  return observations;
}
