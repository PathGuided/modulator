// The extra model calls of the Pi adapter. A review runs in this process as a second Pi session that
// loads only this package's extension and works in the isolated copy. It gets file inspection and a
// fixed Git query instead of an arbitrary shell. The second look runs in this process too. Only the witness
// check of dsh and Claude Code still starts `pi`, through `runPiOnce`.
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { limitTo } from './deadline.mjs';
import { createUsageCounter, openModelRuntime, resolveSessionModel, runInProcessSession } from './in-process-session.mjs';
import { startSubsessionWatchdog } from './subsession-watchdog.mjs';
import {
  clipFindingText,
  clipText,
  effectiveReviewVerdict,
  findingDetails,
  hasOnlyVacuousEffectiveBlockers,
  isVacuousBlockingFinding,
} from './isolated-review.mjs';

export { hasOnlyVacuousEffectiveBlockers, isVacuousBlockingFinding };
import { isPathOutsideCheckout } from './observations.mjs';
import { spawnPi, stopPi } from './pi-process.mjs';
import {
  CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE,
  FOLLOW_UP_AUDIT_GUIDE,
  formatFollowUpReviewGuidance,
  INITIAL_REVIEW_BOUNDARY_GUIDE,
  INTERACTION_REVIEW_GUIDE,
  LEGACY_FOLLOW_UP_AUDIT_GUIDE,
  REVIEW_AUDIT_GUIDE,
  SIBLING_ASSUMPTION_REVIEW_GUIDE,
} from '../../harness/review.mjs';
import {
  SECOND_LOOK_MAX_CHARS, SECOND_LOOK_TIMEOUT_MS, extractInterfaceCone, formatSecondLookMessage, parseSecondLookPicks, specSections,
} from '../../harness/second-look.mjs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { isGuardEnabled } from '../../config/builtin-guards.mjs';
import { interpolateFacts } from '../../contracts/patterns.mjs';
import { resolveFamilyPolicy, resolveWorkloadThinking } from '../../config/family-policy.mjs';
import {
  findSemanticEqualityCandidatesInDiff,
  formatReviewerSemanticEqualityHints,
} from './semantic-equality-audit.mjs';

export const REVIEW_TOOLS = ['read', 'grep', 'find', 'ls', 'modulator_review_diff', 'modulator_complete_review'];

// Bounds one result, so that a very large diff cannot fill the reviewer's context.
const DIFF_PART_CHARS = 60_000;
const PREPACK_REVIEW_DIFF_CHARS = 96_000;
const PREPACK_MAX_NEW_FILE_CHARS = 40_000;
const PREPACK_SPILL_CHARS = 64_000;

const SYMBOL_DECL_RE =
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:class|interface|struct|enum|trait|impl|fn|func|def|function|(?:public|private|protected)\s+(?:static\s+)?(?:final\s+)?[\w<>[\], ?]+\s+\w+\s*\()/;

function extractSymbolOutline(content, fromLine = 1, maxEntries = 24) {
  const lines = String(content ?? '').split(/\r?\n/);
  const entries = [];
  for (let i = Math.max(0, fromLine - 1); i < lines.length; i += 1) {
    const raw = lines[i];
    if (!SYMBOL_DECL_RE.test(raw)) continue;
    const sig = raw.trim().replace(/\{.*$/, '').trim().slice(0, 96);
    if (sig) entries.push(`L${i + 1}: ${sig}`);
    if (entries.length >= maxEntries) break;
  }
  return entries;
}

function formatNumberedRange(relPath, content, startLine, maxChars) {
  const lines = String(content ?? '').split(/\r?\n/);
  const startIdx = Math.max(0, startLine - 1);
  if (startIdx >= lines.length) return { text: '', clipped: false, lastLine: lines.length };
  const header = startIdx === 0
    ? `+++ new-file: ${relPath} (${lines.length} lines)`
    : `+++ new-file-tail: ${relPath} (lines ${startLine}-${lines.length} of ${lines.length})`;
  const out = [header];
  let chars = header.length + 1;
  let clipped = false;
  let lastLine = startIdx;
  for (let i = startIdx; i < lines.length; i += 1) {
    const line = `${i + 1}: ${lines[i]}`;
    if (chars + line.length + 1 > maxChars) {
      clipped = true;
      const outline = extractSymbolOutline(content, i + 1, 18);
      out.push(`[... ${relPath} truncated after line ${i}; use read on ${relPath} for lines ${i + 1}-${lines.length}]`);
      if (outline.length > 0) {
        out.push(`[Remaining symbols in ${relPath}: ${outline.join(' | ')}]`);
      }
      break;
    }
    out.push(line);
    chars += line.length + 1;
    lastLine = i + 1;
  }
  return { text: out.join('\n'), clipped, lastLine };
}

const REVIEW_TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|specs?|fixtures|testdata)(?:\/|$)|(?:_test\.[^/]+|\.(?:test|spec)\.[^/]+|test_[^/]+\.py)$/i;
const TRANSIENT_CACHE_PATH_RE =
  /(?:^|\/)(?:__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache)(?:\/|$)|\.py[co]$|(?:^|\/)\.DS_Store$/i;

function isReviewTestPath(relPath) {
  return REVIEW_TEST_PATH_RE.test(String(relPath ?? '').replaceAll('\\', '/'));
}

function isTransientCachePath(relPath) {
  return TRANSIENT_CACHE_PATH_RE.test(String(relPath ?? '').replaceAll('\\', '/'));
}

function parseGitStatusPorcelain(statusText) {
  const tracked = [];
  const untracked = [];
  for (const rawLine of String(statusText ?? '').split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const xy = rawLine.slice(0, 2);
    let p = rawLine.slice(3).trim();
    if (!p) continue;
    const arrow = p.indexOf(' -> ');
    if (arrow >= 0) p = p.slice(arrow + 4).trim();
    if (p.startsWith('"') && p.endsWith('"')) {
      try { p = JSON.parse(p); } catch { /* keep raw */ }
    }
    if (isTransientCachePath(p)) continue;
    // Isolated worktrees run `git add --intent-to-add --all --force`, turning `??` into ` A` (or `A `/`AM`).
    // Treat all files added since HEAD as new files so proportional budgeting, outlines, and Reviewer-B spill apply.
    if (xy === '??' || xy[0] === 'A' || xy[1] === 'A') untracked.push(p);
    else tracked.push(p);
  }
  return { tracked: [...new Set(tracked)], untracked: [...new Set(untracked)] };
}

function runGitCapture(cwd, args, env, maxBytes = 256_000) {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, { cwd, env, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    let total = 0;
    let truncated = false;
    child.stdout.on('data', (buf) => {
      if (total < maxBytes) {
        const slice = total + buf.length <= maxBytes ? buf : buf.subarray(0, maxBytes - total);
        chunks.push(slice);
        total += slice.length;
      } else {
        truncated = true;
      }
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve({ text: Buffer.concat(chunks).toString('utf8'), truncated });
      else reject(new Error(`git ${args[0]} failed during review (${signal ?? code})`));
    });
  });
}

function formatNumberedFile(relPath, content, maxChars) {
  const lines = content.split(/\r?\n/);
  const out = [`+++ new-file: ${relPath} (${lines.length} lines)`];
  let chars = out[0].length + 1;
  let clipped = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = `${i + 1}: ${lines[i]}`;
    if (chars + line.length + 1 > maxChars) {
      clipped = true;
      out.push(`[... ${relPath} truncated after line ${i}; use read on ${relPath} for lines ${i + 1}-${lines.length}]`);
      break;
    }
    out.push(line);
    chars += line.length + 1;
  }
  return { text: out.join('\n'), clipped };
}

/**
 * Build a production-first pre-packed workspace diff plus preload coverage metadata and
 * overflow slices for Turn-1 isolated review.
 * Includes git status, diff --stat, tracked production diffs, proportionally budgeted
 * line-numbered untracked production files (with symbol outlines for truncated tails),
 * plus an overflow packet (`spillText`) for parallel Reviewer B so combined coverage
 * reaches ~160 KB without bloating Reviewer A's shared prefix.
 */
export async function buildPrepackedReviewDiffWithMeta(
  cwd,
  { maxChars = PREPACK_REVIEW_DIFF_CHARS, spillMaxChars = PREPACK_SPILL_CHARS } = {},
) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env.GIT_OPTIONAL_LOCKS = '0';
  const statusRes = await runGitCapture(cwd, ['status', '--short', '-uall'], env, 32_000);
  const { tracked, untracked } = parseGitStatusPorcelain(statusRes.text);
  const statRes = await runGitCapture(cwd, ['diff', '--stat', 'HEAD', '--'], env, 16_000).catch(() => ({ text: '' }));

  const prodTracked = tracked.filter((p) => !isReviewTestPath(p));
  const testTracked = tracked.filter((p) => isReviewTestPath(p));
  const prodUntracked = untracked.filter((p) => !isReviewTestPath(p));
  const testUntracked = untracked.filter((p) => isReviewTestPath(p));

  const sections = [];
  const spillSections = [];
  let used = 0;
  let spillUsed = 0;
  const omitted = [];
  const truncatedFiles = [];
  const includedUntrackedProd = [];
  const spillFiles = [];

  const pushSection = (text, label = null) => {
    if (!text) return true;
    const sep = sections.length ? 2 : 0;
    const remaining = maxChars - used - sep;
    if (remaining <= 200) {
      if (label) omitted.push(label);
      return false;
    }
    if (text.length <= remaining) {
      sections.push(text);
      used += sep + text.length;
      return true;
    }
    let slice = text.slice(0, remaining - 120);
    const nl = slice.lastIndexOf('\n');
    if (nl > 0) slice = slice.slice(0, nl);
    sections.push(`${slice}\n[... truncated to fit ${maxChars}-char review preload; use read or modulator_review_diff for the rest]`);
    used = maxChars;
    if (label) {
      omitted.push(`${label} (truncated)`);
      truncatedFiles.push(label);
    }
    return false;
  };

  const pushSpill = (relPath, content, startLine) => {
    if (!content || spillUsed >= spillMaxChars - 400) return;
    const budget = spillMaxChars - spillUsed - (spillSections.length ? 2 : 0);
    if (budget < 400) return;
    const formatted = formatNumberedRange(relPath, content, startLine, budget);
    if (!formatted.text) return;
    spillSections.push(formatted.text);
    spillUsed += (spillSections.length > 1 ? 2 : 0) + formatted.text.length;
    spillFiles.push(`${relPath}:L${startLine}-L${formatted.lastLine}`);
  };

  const filteredStatus = statusRes.text
    .split(/\r?\n/)
    .filter((line) => {
      if (!line || line.length < 4) return Boolean(line);
      let p = line.slice(3).trim();
      const arrow = p.indexOf(' -> ');
      if (arrow >= 0) p = p.slice(arrow + 4).trim();
      return !isTransientCachePath(p.replace(/^"|"$/g, ''));
    })
    .join('\n')
    .trimEnd();
  const filteredStat = statRes.text
    .split(/\r?\n/)
    .filter((line) => {
      const m = /^\s*([^|]+?)\s*\|/.exec(line);
      return !m || !isTransientCachePath(m[1].trim());
    })
    .join('\n')
    .trimEnd();
  pushSection([filteredStatus, filteredStat].filter(Boolean).join('\n\n'));

  // 1. Tracked production diffs first
  if (prodTracked.length > 0 && used < maxChars) {
    const diffRes = await runGitCapture(
      cwd,
      ['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--', ...prodTracked],
      env,
      maxChars,
    ).catch(() => ({ text: '' }));
    if (diffRes.text.trim()) pushSection(diffRes.text.trimEnd(), 'tracked production diff');
  }

  // 2. Untracked new production files with proportional per-file budget so one large file cannot starve siblings.
  const loadedUntracked = [];
  for (const rel of prodUntracked) {
    try {
      const fullPath = join(cwd, rel);
      const st = await stat(fullPath);
      if (!st.isFile() || st.size === 0 || st.size > 300_000) {
        omitted.push(rel);
        continue;
      }
      const buf = await readFile(fullPath);
      if (buf.includes(0)) {
        omitted.push(`${rel} (binary)`);
        continue;
      }
      loadedUntracked.push({ rel, content: buf.toString('utf8') });
    } catch {
      omitted.push(rel);
    }
  }

  // Pack smaller new production files first so all small/medium modules appear in full, then give the largest files fair share + spill tails.
  loadedUntracked.sort((a, b) => a.content.length - b.content.length);
  for (let idx = 0; idx < loadedUntracked.length; idx += 1) {
    const { rel, content } = loadedUntracked[idx];
    const remainingFiles = loadedUntracked.length - idx;
    const avail = maxChars - used - 200;
    if (avail < 400) {
      omitted.push(rel);
      const outline = extractSymbolOutline(content, 1, 12);
      if (outline.length > 0 && used < maxChars - 120) {
        pushSection(`[Omitted new file ${rel} (${content.split(/\r?\n/).length} lines) symbols: ${outline.join(' | ')}]`);
      }
      pushSpill(rel, content, 1);
      continue;
    }
    const fairShare = Math.max(8_000, Math.floor(avail / remainingFiles));
    const budget = Math.min(PREPACK_MAX_NEW_FILE_CHARS, Math.max(fairShare, Math.min(content.length + 120, avail)));
    const formatted = formatNumberedRange(rel, content, 1, Math.min(budget, avail));
    if (pushSection(formatted.text, formatted.clipped ? rel : null)) {
      includedUntrackedProd.push(rel);
      if (formatted.clipped) {
        truncatedFiles.push(rel);
        pushSpill(rel, content, formatted.lastLine + 1);
      }
    } else {
      pushSpill(rel, content, 1);
    }
  }

  // 3. Test diffs only if budget remains
  if (testTracked.length > 0 && used < maxChars - 500) {
    const testDiff = await runGitCapture(
      cwd,
      ['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--', ...testTracked],
      env,
      Math.max(1024, maxChars - used),
    ).catch(() => ({ text: '' }));
    if (testDiff.text.trim()) pushSection(testDiff.text.trimEnd(), 'tracked test diff');
  } else if (testTracked.length > 0) {
    omitted.push(...testTracked);
  }
  if (testUntracked.length > 0) {
    omitted.push(...testUntracked);
  }

  if (omitted.length > 0) {
    sections.push(`[Omitted or truncated from preload (read on demand if needed): ${omitted.slice(0, 20).join(', ')}${omitted.length > 20 ? `, +${omitted.length - 20} more` : ''}]`);
  }
  const text = sections.filter(Boolean).join('\n\n');
  const spillText = spillSections.filter(Boolean).join('\n\n');
  return {
    text,
    spillText,
    meta: {
      chars: text.length,
      max_chars: maxChars,
      spill_chars: spillText.length,
      spill_files: spillFiles,
      tracked_prod_files: prodTracked,
      untracked_prod_files: includedUntrackedProd,
      truncated_files: [...new Set(truncatedFiles)],
      omitted_files: omitted.slice(0, 30),
    },
  };
}

export async function buildPrepackedReviewDiff(cwd, opts = {}) {
  const { text } = await buildPrepackedReviewDiffWithMeta(cwd, opts);
  return text;
}

/** Return status and diff from character `offset`, and say how to get the rest. */
export async function reviewDiff(cwd, offset = 0, { includeUntracked = true, maxChars = DIFF_PART_CHARS } = {}) {
  // Count the full text for the continuation notice, keeping only this page.
  let page = '';
  let length = 0;
  function append(chunk) {
    const start = Math.max(0, offset - length);
    if (start < chunk.length && page.length < maxChars) {
      page += chunk.slice(start, start + maxChars - page.length);
    }
    length += chunk.length;
  }
  // A parent's Git directory or index would redirect these reads to its checkout.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  env.GIT_OPTIONAL_LOCKS = '0';
  function git(...args) {
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, { cwd, env, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] });
      child.stdout.setEncoding('utf8').on('data', append);
      child.stdout.once('error', reject);
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`git ${args[0]} failed during review (${signal ?? code})`));
      });
    });
  }
  await git('status', '--short', includeUntracked ? '-uall' : '-uno');
  append('\n');
  await git('diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--');
  if (offset > 0 && offset >= length) return `[Nothing at offset ${offset}. The diff has ${length} characters.]`;
  if (offset + page.length >= length) return page;
  // End at a line, unless one line fills the whole part. Never split a surrogate pair.
  const lineEnd = page.lastIndexOf('\n') + 1;
  if (lineEnd) page = page.slice(0, lineEnd);
  else if (/[\ud800-\udbff]$/.test(page)) page = page.slice(0, -1);
  const end = offset + page.length;
  return `${page}\n[Characters ${offset}-${end} of ${length}. The rest of the diff is not shown. Call modulator_review_diff with offset=${end} to see it.]`;
}

function mapReviewFindingSeverity(finding) {
  if (finding?.actionable === false) return 'advisory';
  const raw = String(finding?.severity ?? '').toUpperCase();
  if (raw === 'HIGH' || raw === 'BLOCKING' || finding?.actionable === true) return 'blocking';
  if (raw === 'MED' || raw === 'MEDIUM' || raw === 'MINOR') return 'minor';
  return 'advisory';
}

export function mapCompletionFindingsToV2(findings) {
  return (Array.isArray(findings) ? findings : []).map((f, idx) => {
    const path = f?.file ?? f?.path;
    const description = [f?.summary, f?.title, f?.detail, f?.description]
      .find(value => typeof value === 'string' && value.trim());
    const summary = description ? clipFindingText(description) : `Finding ${idx + 1}`;
    return {
      ...(typeof f?.id === 'string' && f.id.trim() ? { id: f.id.trim().slice(0, 128) } : {}),
      severity: mapReviewFindingSeverity(f),
      summary,
      ...(typeof path === 'string' && path.trim() ? { path: path.trim().slice(0, 4096) } : {}),
      ...(typeof f?.line === 'number' && Number.isSafeInteger(f.line) && f.line >= 1 ? { line: f.line } : {}),
      ...findingDetails(f, summary),
    };
  });
}

/**
 * Losslessly repair string literals in JSON that a model wrote:
 * - strips a leading UTF-8 BOM,
 * - hex-encodes raw control bytes (0x00-0x1f) inside string literals instead of failing JSON.parse,
 * - doubles backslashes that start non-JSON escapes such as \` or \d inside string literals.
 */
export function sanitizeJsonStringLiterals(rawText) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '');
  let out = '';
  let inString = false;
  let hadRawControls = false;
  let hadInvalidEscapes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const code = text.charCodeAt(i);
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '\\') {
      const next = text[i + 1];
      if (next === undefined) {
        out += '\\\\';
        hadInvalidEscapes = true;
        continue;
      }
      if ('"\\/bfnrt'.includes(next)) {
        out += '\\' + next;
        i += 1;
        continue;
      }
      if (next === 'u' && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
        out += text.slice(i, i + 6);
        i += 5;
        continue;
      }
      out += '\\\\';
      hadInvalidEscapes = true;
      continue;
    }
    if (ch === '"') {
      inString = false;
      out += ch;
      continue;
    }
    if (code >= 0 && code <= 0x1f) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
      hadRawControls = true;
      continue;
    }
    out += ch;
  }
  return { text: out, hadRawControls, hadInvalidEscapes };
}

/**
 * Parse JSON that a model wrote. Models quote code in it, emit raw control bytes inside string
 * literals, or escape characters that JSON does not let them escape, such as \` or \d.
 * Such bytes and backslashes stay in the text. Any structural syntax error still throws.
 */
export function parseModelJson(text) {
  const cleaned = String(text ?? '').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    const { text: repaired } = sanitizeJsonStringLiterals(cleaned);
    if (repaired === cleaned) throw error;
    return JSON.parse(repaired);
  }
}

/** Some providers leave a draft ending in `</think>` or `</think:id>` before the answer. */
export const THINKING_PREFIX = /^[\s\S]*<\/think(?::[^>]*)?>/;

function salvageTopLevelJsonObjects(sanitizedText) {
  const salvaged = [];
  let arrayDepth = 0;
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let i = 0; i < sanitizedText.length; i += 1) {
    const ch = sanitizedText[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '[') arrayDepth += 1;
    if (ch === ']') {
      arrayDepth -= 1;
      // A closed array followed by other text can be a draft before the real answer.
      if (arrayDepth === 0) return sanitizedText.slice(i + 1).trim() ? [] : salvaged;
    }
    if (ch === '{') {
      if (depth === 0 && arrayDepth === 1) start = i;
      depth += 1;
    } else if (ch === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        try {
          salvaged.push(JSON.parse(sanitizedText.slice(start, i + 1)));
        } catch {
          // Skip unrecoverable element and continue scanning remaining siblings.
        }
        start = -1;
      }
    }
  }
  return salvaged;
}

/**
 * Structured model-JSON decoder for verifiers and study workers.
 * Strips UTF-8 BOMs, `</think>` prefixes, and fenced code blocks, preserves raw control bytes
 * inside strings, and salvages completed objects from truncated JSON arrays while always
 * reporting parse errors explicitly rather than silently returning an empty list.
 */
export function parseControlSafeModelJson(rawText) {
  const text = String(rawText ?? '').trim();
  const direct = decodeModelAnswer(text);
  // A quoted closing tag is data. A provider draft can itself start with JSON.
  if (direct.ok && !direct.salvaged) return direct;
  const answer = text.replace(/^[\s\S]*?<\/think(?::[^>]*)?>/, '').trim();
  if (answer === text) return direct;
  const decoded = decodeModelAnswer(answer);
  return decoded.ok || !direct.ok ? decoded : direct;
}

function decodeModelAnswer(body) {
  // A truncated batch may never reach its closing fence.
  if (body.startsWith('```')) body = body.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const { text: sanitized, hadRawControls, hadInvalidEscapes } = sanitizeJsonStringLiterals(body);
  try {
    return {
      ok: true,
      value: JSON.parse(sanitized),
      salvaged: false,
      hadRawControls,
      hadInvalidEscapes,
      parseError: null,
    };
  } catch (error) {
    if (sanitized.startsWith('[')) {
      const items = salvageTopLevelJsonObjects(sanitized);
      if (items.length > 0) {
        return {
          ok: true,
          value: items,
          salvaged: true,
          hadRawControls,
          hadInvalidEscapes,
          parseError: error.message,
        };
      }
    }
    return {
      ok: false,
      value: null,
      salvaged: false,
      hadRawControls,
      hadInvalidEscapes,
      parseError: error.message,
    };
  }
}

function parseFinalMessage(message) {
  if (message.stopReason !== 'stop' || !Array.isArray(message.content) ||
      message.content.some(b => b?.type === 'toolCall')) return null;
  const text = message.content.filter(b => b?.type === 'text').map(b => b.text).join('\n').trim();
  for (const answer of [text, text.replace(THINKING_PREFIX, '').trim()]) {
    const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(answer);
    try {
      return parseModelJson(fence?.[1] ?? answer);
    } catch { /* Not JSON. */ }
  }
  return null;
}

export function parseReviewVerdict(message) {
  const result = message?.role === 'assistant' ? parseFinalMessage(message)
    : message?.role === 'toolResult' && message.toolName === 'modulator_complete_review' &&
      !message.isError && message.details?.ok === true ? message.details : null;
  if (!['pass', 'needs-fix'].includes(result?.verdict) || result.error ||
      !Array.isArray(result.findings) || !result.findings.every(f =>
        f && typeof f.severity === 'string' && /^(high|med|medium|low|blocking|minor|advisory)$/i.test(f.severity))) {
    return null;
  }
  return {
    verdict: result.verdict,
    findings: mapCompletionFindingsToV2(result.findings),
    summary: typeof result.summary === 'string' ? result.summary : '',
  };
}

/**
 * Return the verdict fields for a review's finish, or null without a valid verdict. The findings
 * keep the reviewer's details; remove them with `withoutFindingDetails` before validating an event.
 */
export function reviewFinishFields(message, reviewerSessionId) {
  const parsed = parseReviewVerdict(message);
  if (!parsed) return null;
  const verdict = effectiveReviewVerdict(parsed.verdict, parsed.findings);
  return {
    verdict,
    review_result: {
      reviewer_session_id: reviewerSessionId,
      verdict,
      findings: parsed.findings,
      summary: clipText(parsed.summary, 8000),
      error: null,
    },
  };
}

/**
 * Split `provider/model:thinking`. Pi reads the suffix as part of the model ID when it also
 * gets `--thinking`, so the two are always passed apart.
 */
export function splitThinking(reference) {
  const [, model, thinking = null] = /^(.*?)(?::(off|minimal|low|medium|high|xhigh|max))?$/s.exec(reference);
  return { model, thinking };
}

/** Model and thinking level of an extra check. Without its own level it uses the build's (adjusted by workload policy when set), and never more than `high`. */
export function extraCheckModel(reference, buildThinking = null, { workload = null } = {}) {
  const { model, thinking } = splitThinking(reference);
  const resolved = workload
    ? resolveWorkloadThinking(model, workload, buildThinking, { explicitThinking: thinking }).thinking
    : (thinking ?? buildThinking);
  return { model, thinking: ['xhigh', 'max'].includes(resolved) ? 'high' : resolved };
}

/**
 * Run Pi once with `input` as its prompt, and pass each finished message to `onMessage`.
 * Resolves to `{ code, reason, stderr, usage }`, or to `{ launchError }`. Never rejects. The commands
 * that Pi started and left running are stopped when it exits.
 */
export function runPiOnce(args, { cwd, env, input, signal, onMessage, heartbeatPath = null, watchdogLimits, watchdogPollMs }) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve({ launchError: 'Pi launch cancelled' });
    let child;
    try {
      child = spawnPi('pi', args, {
        cwd, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      return resolve({ launchError: error.message });
    }
    const guard = startSubsessionWatchdog({
      signal,
      limits: watchdogLimits,
      ...(watchdogPollMs !== undefined ? { pollIntervalMs: watchdogPollMs } : {}),
      heartbeatPath,
      cwd,
    });
    // Pi reads its prompt from stdin. A spec can exceed the argument size limit,
    // and the reviewer cannot read files outside its copy.
    child.stdin.on('error', () => {}); // An early exit is reported on close.
    child.stdin.end(input);
    const abort = () => stopPi(child);
    guard.signal.addEventListener('abort', abort, { once: true });
    let stderr = '';
    const usage = createUsageCounter();
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', line => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      guard.observeEvent(event);
      if (event?.type !== 'message_end') return;
      const msg = event.message;
      if (msg?.role === 'assistant') usage.add(msg);
      onMessage(msg);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-500); });
    child.once('error', error => {
      guard.signal.removeEventListener('abort', abort);
      guard.stop();
      resolve({ launchError: error.message });
    });
    child.once('exit', () => stopPi(child));
    child.once('close', (code, reason) => {
      guard.signal.removeEventListener('abort', abort);
      const watchdogVerdict = guard.abortedByWatchdog();
      guard.stop();
      const wdText = watchdogVerdict ? `${watchdogVerdict.reason}: ${watchdogVerdict.detail}` : '';
      resolve({
        code,
        reason: watchdogVerdict?.reason ?? reason,
        stderr: [wdText, stderr.trim()].filter(Boolean).join(' '),
        usage: usage.total(),
      });
    });
  });
}

/**
 * Run an extra session with the model that `reference` names, on the model runtime of the calling
 * session. `host` has `piAgent`, the Pi package of that session, its `modelRegistry` and its
 * `currentModel`. Resolves as `runInProcessSession` does. Never rejects.
 */
async function runOnHost({ piAgent, modelRegistry, currentModel, heartbeatPath = null, watchdogLimits, watchdogPollMs }, reference, options) {
  let runtime;
  try {
    runtime = await openModelRuntime(piAgent, modelRegistry);
    const { modelRuntime } = runtime;
    const { model, error } = resolveSessionModel({ piAgent, modelRuntime, reference, current: currentModel });
    if (error) return { error };
    // A reviewer pattern can resolve to a different ID with its own reasoning policy.
    const { thinkingForModel, inputForModel, ...session } = options;
    if (inputForModel) session.input = inputForModel(model);
    if (thinkingForModel) session.thinking = thinkingForModel(model);
    return await runInProcessSession({
      heartbeatPath,
      ...(watchdogLimits !== undefined ? { watchdogLimits } : {}),
      ...(watchdogPollMs !== undefined ? { watchdogPollMs } : {}),
      ...session,
      piAgent,
      modelRuntime,
      model,
    });
  } catch (error) {
    return { error: error.message };
  } finally {
    await runtime?.close();
  }
}

const PARALLEL_EDGE_AND_CALLER_LENS = [
  'Independent second-lens emphasis: pay special attention to boundary and invalid/missing/empty inputs, object/resource existence checks, state persistence or cleanup across callers and repeated/concurrent calls, and cross-clause interactions in the specification.',
  'Also check: (1) Branch reachability & composite-value safety — on any new comparison, fallback, or conditional branch, verify that tests actually execute that branch rather than short-circuiting on an earlier return, and check for runtime panics or identity bugs from raw ==/!= on composite/non-primitive values where semantic .Equals/.Equal/.equals is required; (2) Error isolation — check whether a broad exception catch or early error return skips independent validation or sibling checks that must still report; (3) Persisted/cached state — when cache or schema version constants change, verify all reader/worker paths and version identifiers invalidate or migrate pre-change state.',
].join(' ');

const FOLLOW_UP_HARDENING_GUIDE = [
  'Follow-up wave discipline: (1) Do NOT return "pass" after merely confirming earlier repair edits; also audit lifecycle symmetry around the repaired area (acquire vs concurrent or out-of-order teardown/release, shared mutable default/snapshot cloning) and inspect at least one production region or file that was truncated or omitted from the primary preload.',
  '(2) Because this is the final automatic review wave (no further review will verify this repair), any net-new blocking finding that asks to change currently passing behavior MUST include a verbatim quote from the task or specification proving the current behavior violates it; mark speculative or ambiguous behavioral suggestions as "advisory" instead of "blocking".',
].join(' ');

const SEVERITY_RANK = Object.freeze({ blocking: 3, minor: 2, advisory: 1 });

function summaryTokens(text) {
  return new Set(
    String(text ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3),
  );
}

function findingsOverlap(a, b) {
  const pathA = typeof a?.path === 'string' ? a.path.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
  const pathB = typeof b?.path === 'string' ? b.path.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
  if (!pathA || pathA !== pathB) return false;
  if (typeof a.summary !== 'string' || typeof b.summary !== 'string') return false;
  const sumA = a.summary.trim();
  const sumB = b.summary.trim();
  if (!sumA || !sumB) return false;
  // Exact summary match within 10 lines (or missing line)
  if (sumA === sumB) {
    return !Number.isInteger(a.line) || !Number.isInteger(b.line) || Math.abs(a.line - b.line) <= 10;
  }
  // Exact same line with high lexical overlap across independent reviewers (never collapses opposite nearby lines).
  if (Number.isInteger(a.line) && Number.isInteger(b.line) && a.line === b.line) {
    const ta = summaryTokens(sumA);
    const tb = summaryTokens(sumB);
    if (ta.size >= 4 && tb.size >= 4) {
      let inter = 0;
      for (const w of ta) if (tb.has(w)) inter += 1;
      const union = ta.size + tb.size - inter;
      if (union > 0 && inter / union >= 0.65) return true;
    }
  }
  return false;
}

function matchReviewFindings(previous, incoming) {
  const matches = new Map();
  const used = new Set();
  // Reserve exact citations across the whole report before considering nearby lines.
  for (const exactOnly of [true, false]) {
    const candidates = incoming.map(() => []);
    const counts = previous.map(() => 0);
    for (const [i, finding] of incoming.entries()) {
      if (matches.has(i)) continue;
      for (const [j, prior] of previous.entries()) {
        if (used.has(j)) continue;
        if (exactOnly && (!Number.isInteger(finding.line) || finding.line !== prior.line)) continue;
        if (!findingsOverlap(prior, finding)) continue;
        candidates[i].push(j);
        counts[j]++;
      }
    }
    // A pair must be unambiguous from both reviewers' perspectives.
    for (const [i, options] of candidates.entries()) {
      if (options.length !== 1 || counts[options[0]] !== 1) continue;
      matches.set(i, options[0]);
      used.add(options[0]);
    }
  }
  return matches;
}

function mergeUsageParallel(usages) {
  const valid = usages.filter(Boolean);
  if (!valid.length) return undefined;
  const sumOrNull = (key) => {
    let total = 0;
    for (const u of valid) {
      if (u[key] === null) return null;
      if (typeof u[key] === 'number' && Number.isFinite(u[key])) total += u[key];
    }
    return total;
  };
  const elapsedValues = valid
    .map((u) => u.elapsed_ms)
    .filter((v) => typeof v === 'number' && Number.isFinite(v));
  return {
    input_tokens: sumOrNull('input_tokens'),
    output_tokens: sumOrNull('output_tokens'),
    cache_read_tokens: sumOrNull('cache_read_tokens'),
    cache_write_tokens: sumOrNull('cache_write_tokens'),
    spend_usd: sumOrNull('spend_usd'),
    ...(elapsedValues.length ? { elapsed_ms: Math.max(...elapsedValues) } : {}),
  };
}

/**
 * Merge and deduplicate findings from concurrent independent Round-1 reviewers.
 * Preserves blocking severity, richer evidence, and honest combined spend/token accounting
 * while taking max wall-clock elapsed_ms.
 */
export function mergeParallelReviewResults(results) {
  const list = (Array.isArray(results) ? results : []).filter(Boolean);
  if (list.length === 0) {
    return { verdict: 'failed', findings: [], error: 'No parallel review results returned' };
  }
  if (list.length === 1) return list[0];

  const usage = mergeUsageParallel(list.map((r) => r.usage));
  const terminal = list.filter((r) => r.verdict === 'pass' || r.verdict === 'needs-fix');
  if (terminal.length === 0) {
    return { ...list[0], ...(usage ? { usage } : {}) };
  }

  const merged = [];
  const mergeDecisions = [];
  let totalPreMerge = 0;
  for (const [slotIdx, res] of terminal.entries()) {
    const incoming = Array.isArray(res.findings) ? res.findings : [];
    totalPreMerge += incoming.length;
    const matches = matchReviewFindings(merged, incoming);
    for (const [i, f] of incoming.entries()) {
      const existingIdx = matches.get(i);
      if (existingIdx === undefined) {
        const intoIndex = merged.length;
        merged.push({ ...f });
        mergeDecisions.push({
          slot: slotIdx,
          lens: res.parallel_lens ?? (slotIdx === 0 ? 'primary' : 'edge_and_caller'),
          path: f.path ?? null,
          line: f.line ?? null,
          action: 'kept',
          into_index: intoIndex,
        });
      } else {
        const prev = merged[existingIdx];
        const prevRank = SEVERITY_RANK[prev.severity] ?? 0;
        const nextRank = SEVERITY_RANK[f.severity] ?? 0;
        const prevLen = (prev.evidence?.length ?? 0) + (prev.detail?.length ?? 0);
        const nextLen = (f.evidence?.length ?? 0) + (f.detail?.length ?? 0);
        const primary = nextRank > prevRank || (nextRank === prevRank && nextLen > prevLen) ? f : prev;
        const secondary = primary === f ? prev : f;
        merged[existingIdx] = {
          ...secondary,
          ...primary,
          severity: nextRank >= prevRank ? f.severity : prev.severity,
          ...(!primary.evidence && secondary.evidence ? { evidence: secondary.evidence } : {}),
          ...(!primary.harm && secondary.harm ? { harm: secondary.harm } : {}),
          ...(!primary.correction && secondary.correction ? { correction: secondary.correction } : {}),
          ...(!primary.detail && secondary.detail ? { detail: secondary.detail } : {}),
        };
        mergeDecisions.push({
          slot: slotIdx,
          lens: res.parallel_lens ?? (slotIdx === 0 ? 'primary' : 'edge_and_caller'),
          path: f.path ?? null,
          line: f.line ?? null,
          action: 'merged',
          into_index: existingIdx,
        });
      }
    }
  }

  const rawVerdict = terminal.some((r) => r.verdict === 'needs-fix') ? 'needs-fix' : 'pass';
  const verdict = effectiveReviewVerdict(rawVerdict, merged);
  const summaries = terminal
    .map((r) => (typeof r.summary === 'string' ? r.summary.trim() : ''))
    .filter(Boolean);
  const injectedBytes = terminal.find((r) => Number.isSafeInteger(r.injected_bytes))?.injected_bytes;
  const prepackedMeta = terminal.find((r) => r.prepacked_diff)?.prepacked_diff ?? null;

  return {
    verdict,
    findings: merged,
    summary: clipText([...new Set(summaries)].join(' | '), 8000),
    ...(injectedBytes !== undefined ? { injected_bytes: injectedBytes } : {}),
    ...(prepackedMeta ? { prepacked_diff: prepackedMeta } : {}),
    parallel_merge: {
      reviewers: list.map((r, idx) => ({
        slot: idx,
        lens: r.parallel_lens ?? (idx === 0 ? 'primary' : 'edge_and_caller'),
        verdict: r.verdict ?? null,
        elapsed_ms: r.usage?.elapsed_ms ?? null,
        findings_count: Array.isArray(r.findings) ? r.findings.length : 0,
        finding_keys: (Array.isArray(r.findings) ? r.findings : []).map((f) => ({
          id: f.id ?? null,
          severity: f.severity ?? null,
          path: f.path ?? null,
          line: f.line ?? null,
          summary: String(f.summary ?? '').slice(0, 120),
        })),
      })),
      pre_merge_count: totalPreMerge,
      merged_count: merged.length,
      deduplicated_count: Math.max(0, totalPreMerge - merged.length),
      decisions: mergeDecisions,
    },
    ...(usage ? { usage } : {}),
  };
}

/**
 * Run two independent fresh-context reviewers concurrently on the same read-only Round-1
 * snapshot, then merge and deduplicate their findings into one repair packet.
 */
export async function runParallelDualReview(params) {
  if (params.createReviewShell || params.signal?.aborted) {
    return runPiSubsessionReview(params);
  }
  const sharedPrepacked = params.workspacePath
    ? await buildPrepackedReviewDiffWithMeta(params.workspacePath, { maxChars: PREPACK_REVIEW_DIFF_CHARS }).catch(() => null)
    : null;
  const usageBySlot = [null, null];
  const reportMergedUsage = (slot) => (u) => {
    usageBySlot[slot] = u;
    const merged = mergeUsageParallel(usageBySlot);
    if (merged) params.onUsage?.(merged);
  };
  const [resA, resB] = await Promise.all([
    runPiSubsessionReview({
      ...params,
      prepackedOverride: sharedPrepacked,
      onUsage: reportMergedUsage(0),
    }),
    runPiSubsessionReview({
      ...params,
      parallelLens: 'edge_and_caller',
      prepackedOverride: sharedPrepacked,
      includeSpillOverflow: true,
      onUsage: reportMergedUsage(1),
    }),
  ]);
  return mergeParallelReviewResults([resA, resB]);
}

/**
 * Review the isolated copy at `workspacePath` in a new session. `createExtension(options)` returns the
 * extension of that session, which takes its settings from `options` only. See `runOnHost` for the rest.
 *
 * After Pi finishes its own retries, restart a transiently failed review once if budget remains.
 */
export async function runPiSubsessionReview(params) {
  if (!params.createReviewShell || params.signal?.aborted) return reviewWithRetry(params);
  const shell = await params.createReviewShell(params);
  try {
    return await reviewWithRetry({ ...params, shell, omittedLinks: shell.omittedLinks ?? params.omittedLinks });
  } finally {
    shell.stop();
  }
}

async function reviewWithRetry(params) {
  const { signal, piAi, maxSpendUsd, retryDelayMs = 10_000 } = params;
  const first = await reviewOnce(params);
  const { failedMessage, ...result } = first;
  if (!failedMessage || signal?.aborted || !piAi) return result;
  if (Number.isFinite(maxSpendUsd) && result.usage?.spend_usd >= maxSpendUsd) return result;
  // Pi handles context overflow separately, even when the error also matches a transient pattern.
  if (piAi.isContextOverflow(failedMessage)) return result;
  // A provider can fail one request with this message. Pi does not count it as transient.
  const noResponse = /model failed to generate a response/i.test(failedMessage.errorMessage ?? '');
  if (!noResponse && !piAi.isRetryableAssistantError(failedMessage)) return result;
  const cancelled = await sleep(retryDelayMs, false, { signal }).catch(() => true);
  if (cancelled) return { ...result, verdict: 'cancelled', error: 'Isolated review cancelled' };
  const { failedMessage: _, ...second } = await reviewOnce({
    ...params, onUsage: usage => params.onUsage?.(addUsage(result.usage, usage)),
  });
  const usage = addUsage(result.usage, second.usage);
  return usage ? { ...second, usage } : second;
}

/** The usage of both. A price that one of them does not know makes the total unknown. */
function addUsage(a, b) {
  if (!a || !b) return a ?? b;
  return Object.fromEntries(Object.keys(a).map(key => [key, a[key] === null || b[key] === null ? null : a[key] + b[key]]));
}

async function reviewOnce(params) {
  const { signal, workspacePath, model, thinking, reviewDepth, task, reviewBrief, prompt } = params;
  const cancelled = { verdict: 'cancelled', findings: [], error: 'Isolated review cancelled' };
  if (signal?.aborted) return cancelled;
  if (!model || model === 'unknown-model') {
    return { verdict: 'failed', findings: [], error: 'Missing builder model' };
  }
  const request = prompt === reviewBrief ? null : prompt;
  const hasPriorFindings = Array.isArray(params.priorFindings) && params.priorFindings.length > 0;
  const isFollowUp = Boolean(params.followUp || hasPriorFindings);
  const prepacked = params.prepackedOverride
    ? params.prepackedOverride
    : workspacePath
      ? await buildPrepackedReviewDiffWithMeta(workspacePath, { maxChars: PREPACK_REVIEW_DIFF_CHARS }).catch(async () => {
          const fallback = await reviewDiff(workspacePath, 0, { maxChars: PREPACK_REVIEW_DIFF_CHARS }).catch(() => null);
          return fallback ? { text: fallback, spillText: '', meta: null } : null;
        })
      : null;
  const trimmedPrepackedDiff = typeof prepacked?.text === 'string' && prepacked.text.trim() ? prepacked.text.trim() : null;
  const trimmedSpillOverflow =
    (params.includeSpillOverflow || isFollowUp) && typeof prepacked?.spillText === 'string' && prepacked.spillText.trim()
      ? prepacked.spillText.trim()
      : null;
  const combinedForHints = [trimmedPrepackedDiff, trimmedSpillOverflow].filter(Boolean).join('\n');
  const semanticEqHints = combinedForHints ? findSemanticEqualityCandidatesInDiff(combinedForHints) : [];
  const semanticEqBlock = formatReviewerSemanticEqualityHints(semanticEqHints);
  const prepackedMeta = prepacked?.meta
    ? { ...prepacked.meta, semantic_equality_hints: semanticEqHints }
    : null;
  let injectedBytes = 0;
  const inputForModel = reviewer => {
    const reviewerId = reviewer.provider + '/' + reviewer.id;
    const independentFollowUp = isGuardEnabled('independent-followup-review', {
      model: reviewerId,
      disabledRules: params.disabledRules ?? [],
    });
    const siblingSweep = isGuardEnabled('sibling-assumption-sweep', {
      model: reviewerId,
      disabledRules: params.disabledRules ?? [],
    });
    const interactionGate = isGuardEnabled('requirement-interaction-gate', {
      model: reviewerId,
      disabledRules: params.disabledRules ?? [],
    });
    const claimScopeCounterexample = isGuardEnabled('claim-scope-counterexample-review', {
      model: reviewerId,
      disabledRules: params.disabledRules ?? [],
    });
    const guidance = hasPriorFindings
      ? formatFollowUpReviewGuidance({
          ...params,
          independent: independentFollowUp,
          claimScopeCounterexample,
        })
      : '';
    // A repair report can repeat earlier conclusions even when the findings are hidden.
    // Custom review rules can also embed a bounded copy of {review_brief} in their prompt.
    const hideReport = (independentFollowUp && (params.hasRepairs || hasPriorFindings)) ||
      (claimScopeCounterexample && Boolean(task));
    const renderedBrief = hideReport && reviewBrief && request &&
      interpolateFacts('{review_brief}', { review_brief: reviewBrief }).text;
    const retainedRequest = renderedBrief ? request.replaceAll(renderedBrief, '') : request;
    // Count only the rule's contribution. A report-only rule has no separate request.
    injectedBytes = Buffer.byteLength((hideReport ? retainedRequest : prompt) ?? '', 'utf8');
    return [
      (!guidance || independentFollowUp) && task
        ? 'Review the changes in this isolated workspace. First read the task below and derive the exact expected behavior, classifications, and edge cases directly from it before reading the diff or builder tests; then inspect the diff, changed files, and callers.'
        : 'Review the changes in this isolated workspace. Inspect the diff, changed files, and callers.',
      trimmedPrepackedDiff
        ? 'Workspace status, tracked production diffs, and line-numbered new production files are preloaded below in <workspace_diff>; do NOT re-read files already shown in full in <workspace_diff>. Only batch parallel read/grep calls (4-6 per turn) for untouched callers, base definitions, or omitted files, then call modulator_complete_review concisely.'
        : 'Use modulator_review_diff for status and diff, then batch independent read and grep calls in parallel (4-6 per turn) and read whole changed files rather than small line slices.',
      (!guidance || independentFollowUp) && task &&
        'Judge whether the change does what the user asked, given below, and what it breaks. Do not ask for a change that contradicts it.',
      guidance && !independentFollowUp ? LEGACY_FOLLOW_UP_AUDIT_GUIDE : REVIEW_AUDIT_GUIDE,
      (!guidance || independentFollowUp) && claimScopeCounterexample && CLAIM_SCOPE_COUNTEREXAMPLE_GUIDE,
      (!guidance || independentFollowUp) && siblingSweep && SIBLING_ASSUMPTION_REVIEW_GUIDE,
      (!guidance || independentFollowUp) && interactionGate && INTERACTION_REVIEW_GUIDE,
      params.shell && [
        isFollowUp
          ? independentFollowUp
            ? 'Use bash in this disposable copy to verify that repaired behaviors work, probe an independently selected requirement from the task, and confirm any suspected defect with a concrete reproduction.'
            : 'Use bash in this disposable copy to verify that repaired behaviors work and confirm any suspected remaining defect with a concrete reproduction.'
          : 'Use bash in this disposable copy to verify a consequential requested behavior independently. Derive the expected public result from the request before looking at the tests.',
        !isFollowUp && resolveFamilyPolicy(reviewerId).settings.review_option_probe &&
          'Choose a guarantee that must hold across inputs or configurations. Exercise it with a permitted non-default option that changes how the input is processed. Try an input whose representation changes along that path. Verify that the option took effect and compare the observable results.',
        'Run only a small reproduction or a specific affected test file or case. Never run the full suite, even if requested. Stay in this copy, use installed dependencies, avoid network access, and do not edit project files.',
        'Give the command and observed result. Treat a setup error, unavailable dependency or pre-existing failure as inconclusive. If no focused check is available, state the gap.',
      ].filter(Boolean).join(' '),
      (!guidance || independentFollowUp) && INITIAL_REVIEW_BOUNDARY_GUIDE,
      guidance,
      'Submit modulator_complete_review or return only JSON with verdict (pass or needs-fix), findings (array), and summary.',
      params.omittedLinks?.length &&
        `These untracked links lead outside the project or to a missing target, so this copy leaves them out: ${params.omittedLinks.map(path => JSON.stringify(path)).join(', ')}`,
      task,
      trimmedPrepackedDiff && `<workspace_diff>\n${trimmedPrepackedDiff}\n</workspace_diff>`,
      semanticEqBlock,
      !hideReport && reviewBrief,
      retainedRequest,
      // Place follow-up hardening, overflow tails, and parallel Reviewer-B lens at the end so concurrent Round-1 reviewers share 100% of the prompt prefix KV cache.
      isFollowUp && FOLLOW_UP_HARDENING_GUIDE,
      trimmedSpillOverflow && `<workspace_diff_overflow>\n${trimmedSpillOverflow}\n</workspace_diff_overflow>`,
      params.parallelLens === 'edge_and_caller' && PARALLEL_EDGE_AND_CALLER_LENS,
    ].filter(Boolean).join('\n\n');
  };
  // The reviewer's settings. The builder shares this process, so process.env stays as it is.
  // A parent's Git directory or index would redirect probes to its checkout, and a study
  // variable would make the review a part of the study.
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => !key.startsWith('GIT_') && !key.startsWith('PI_MODULATOR_') && !key.startsWith('MODULATOR_')));
  Object.assign(env, {
    MODULATOR_ROLE: 'review', MODULATOR_MODE: 'active', MODULATOR_REVIEW_DEPTH: String(reviewDepth),
    // It does not read the user config again, because the check that this file is outside the
    // project would look at the copy instead. What the build read from it is passed below.
    MODULATOR_USER_CONFIG: '',
  });
  // The reviewer checks these folders against its copy, so it would accept one
  // inside the project and change the project under review. Such a folder moves
  // next to the copy, which is deleted after the review.
  const outsideProject = (dir, name) =>
    isPathOutsideCheckout(dir, params.projectRoot) ? dir : join(params.containerPath, name);
  const options = {
    env,
    noReview: true,
    ...(params.shell && { reviewShell: true }),
    // Rules the user turned off stay off in the review.
    disabledRules: params.disabledRules ?? [],
    modelProfiles: params.modelProfiles ?? [],
    inheritBehavioralOverrides: true,
    stateDir: outsideProject(params.stateDir, 'state'),
    recordsDir: outsideProject(params.recordsDir, 'records'),
    eventsDir: params.eventsDir ? outsideProject(params.eventsDir, 'events') : null,
  };

  let verdict = null;
  let usedTool = false;
  const { error, usage, failedMessage } = await runOnHost(params, model, {
    cwd: workspacePath, thinking, thinkingForModel: params.thinkingForModel,
    tools: params.shell ? [...REVIEW_TOOLS, 'bash'] : REVIEW_TOOLS,
    customTools: params.shell ? [params.shell.tool] : [],
    extensionFactories: [params.createExtension(options)],
    inputForModel, signal, onUsage: params.onUsage,
    onMessage(msg) {
      // A failed request is not a reply, so it does not take back an accepted verdict.
      if (verdict && msg?.role === 'assistant' && ['error', 'aborted'].includes(msg.stopReason)) return;
      if (msg?.role === 'toolResult' && msg.toolName === 'modulator_complete_review') usedTool = true;
      // After a refused completion, only a successful resubmission may pass.
      verdict = usedTool && msg?.role !== 'toolResult' ? null : parseReviewVerdict(msg);
    },
  });
  if (signal?.aborted) return usage ? { ...cancelled, usage } : cancelled;
  // A JSON reply may still be awaiting reassessment when the next request fails.
  if (error && !usedTool) verdict = null;
  // A `needs-fix` review whose effective blocking findings are ALL vacuous/placeholder (including
  // a `0`-finding `needs-fix` with `"placeholder"` or empty summary, even after the one-shot
  // `findingDetailRequest` retry) is an incomplete review, not a pass or a valid repair demand.
  const allBlockingVacuous = hasOnlyVacuousEffectiveBlockers(verdict);
  if (allBlockingVacuous) {
    verdict = null;
  }

  const stalled = typeof error === 'string' && error.startsWith('stalled_no_activity:');
  const result = verdict ? { ...verdict, injected_bytes: injectedBytes } : {
    verdict: stalled ? 'timeout' : 'failed', findings: [],
    error: allBlockingVacuous
      ? 'Incomplete review verdict: blocking finding lacked a defect description'
      : error
        ? `Pi review ${stalled ? 'stalled' : 'failed'}: ${error}`
        : 'Missing valid final review verdict',
    ...(failedMessage && { failedMessage }),
  };
  return {
    ...result,
    parallel_lens: params.parallelLens ?? 'primary',
    ...(prepackedMeta ? { prepacked_diff: prepackedMeta } : {}),
    ...(usage ? { usage } : {}),
  };
}

/**
 * True if the working tree differs from `baseSha` (default: HEAD), including untracked files,
 * without reading full diffs into memory or refreshing the Git index.
 */
export async function hasChange(root, { baseSha = null, signal } = {}) {
  const git = (args, { matchLine }) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const child = spawn('git', args, {
      cwd: root, signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'],
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    });
    const sep = args.includes('-z') ? '\0' : '\n';
    let buf = '';
    let found = false;
    child.once('error', reject);
    child.stdout.once('error', reject);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (found) return;
      buf += chunk;
      const parts = buf.split(sep);
      buf = parts.pop() ?? '';
      if (parts.some(matchLine)) {
        found = true;
        child.kill('SIGKILL');
      }
    });
    child.once('close', (code, reason) => {
      if (signal?.aborted) return reject(signal.reason);
      if (found) return resolve(true);
      if (code === 0) return resolve(matchLine(buf));
      reject(new Error(`git ${args.includes('ls-files') ? 'ls-files' : 'diff'} failed (${code ?? reason})`));
    });
  });
  // `--quiet` reports stat-dirty identical files when `diff.autoRefreshIndex=false`; `--numstat --summary`
  // emits output only for actual content, binary, mode, or file-lifecycle changes.
  if (await git(
    ['-c', 'diff.autoRefreshIndex=false', 'diff', '--no-ext-diff', '--no-textconv', '--numstat', '--summary', baseSha ?? 'HEAD', '--'],
    { matchLine: line => line.trim().length > 0 },
  )) return true;
  return git(
    ['ls-files', '--others', '--exclude-standard', '-z'],
    { matchLine: entry => Boolean(entry && !entry.endsWith('/')) },
  );
}

/**
 * Everything the build changed since `baseSha` (default: HEAD), new files included, as one diff.
 * Reading stops as soon as there are more than `maxChars` characters, so a large generated
 * folder is never read in full. Changes nothing in the checkout, its index or its objects.
 */
export async function readChange(root, { baseSha = null, maxChars = SECOND_LOOK_MAX_CHARS, signal } = {}) {
  const flags = ['--no-ext-diff', '--no-textconv', '--no-color'];
  let left = maxChars;
  function git(args, okCodes = [0]) {
    return new Promise((resolve, reject) => {
      const child = spawn('git', args, {
        cwd: root, signal, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
      });
      let text = '';
      child.once('error', reject);
      child.stdout.once('error', reject);
      child.stdout.setEncoding('utf8').on('data', chunk => {
        text += chunk;
        if (text.length <= left) return;
        child.kill('SIGKILL');
        reject(new Error('the task and the change are too large for one request'));
      });
      child.once('close', (code, reason) => {
        if (okCodes.includes(code)) resolve(text);
        else reject(new Error(`git ${args.includes('ls-files') ? 'ls-files' : 'diff'} failed (${code ?? reason})`));
      });
    });
  }
  // Without this setting, `git diff` writes refreshed file times to the index. With it, a file
  // that was only touched gets a header without a change, which is removed here.
  const tracked = (await git(['-c', 'diff.autoRefreshIndex=false', 'diff', ...flags, baseSha ?? 'HEAD', '--']))
    .replace(/^diff --git .*\n(?=diff --git |(?![^]))/gm, '');
  const parts = [tracked];
  left -= tracked.length;
  // Each new file adds its path to the diff more than once, so a list over the limit is already too much.
  const untracked = await git(['ls-files', '--others', '--exclude-standard', '-z']);
  for (const path of untracked.split('\0')) {
    if (!path || path.endsWith('/')) continue; // Another checkout inside this one.
    const diff = await git(['diff', ...flags, '--no-index', '--', '/dev/null', path], [0, 1]);
    left -= diff.length;
    parts.push(diff);
  }
  return parts.join('');
}

/**
 * The one prompt of a second look. With at least three headings in the attached spec, the model
 * names sections of it. Otherwise it names requirements from the task, which holds the user's messages.
 */
function secondLookPrompt({ spec, task, diff, interfaceCone = '' }) {
  const sections = specSections(spec);
  const bySection = sections.length >= 3;
  const source = bySection ? 'specification' : 'task';
  const cone = typeof interfaceCone === 'string' ? interfaceCone.trim() : '';
  const coneNote = cone
    ? ' A deterministic 1-hop `<interface_cone>` slice of untouched callers and imported helpers is included after `<change>`; audit `<change>` against both the rules and those caller/dependency contracts.'
    : '';
  return {
    mode: bySection ? 'sections' : 'requirements',
    prompt: [
      `Below are a ${source} and an engineer's change that implements it. The change has already passed initial checks, so focus only on subtle or combined requirements that may still be broken.${coneNote}`,
      'You have no tools and cannot open files. Everything you need is below, so answer in this one reply.',
      ...(bySection ? [
        'Choose 0 to 3 sections of the specification whose rules this change clearly still breaks. Read the code carefully against the rules, including exact values, error paths, caller/dependency contracts, and how rules combine. Do not choose a section only because it is long or important. If no rule violation is evidenced by the code below, abstain with {"sections":[]} rather than guessing. Copy each title exactly from this list:',
        sections.map(section => `- ${section}`).join('\n'),
        'Reply with JSON only, most likely first: {"sections":[{"title":"...","rule":"the rule most likely broken","why":"what in the code may break it"}]} or {"sections":[]}',
      ] : [
        'Choose 0 to 3 requirements or behaviors in the task that this change clearly still breaks. Read the code carefully against the task, including exact values, error paths, caller/dependency contracts, and how requirements combine. Do not choose a requirement only because it is long or important. If no requirement violation is evidenced by the code below, abstain with {"requirements":[]} rather than guessing. Quote each requirement from the task as closely as you can.',
        'Reply with JSON only, most likely first: {"requirements":[{"requirement":"...","why":"what in the code may break it"}]} or {"requirements":[]}',
      ]),
      `<task>\n${task}\n</task>`,
      `<change>\n${diff}\n</change>`,
      cone ? `<interface_cone>\n${cone}\n</interface_cone>` : '',
      'Now reply once with the JSON described at the top, and nothing after it.',
    ].filter(Boolean).join('\n\n'),
  };
}

/**
 * Ask another model once, without tools, where a change that passed its review most likely still
 * breaks the task. Resolves to `{ message, picks }` for the builder or to `{ skipped }` with the
 * reason, both with `usage` if a request was made. Never rejects. See `runOnHost` for `host`.
 */
export async function runPiSecondLook({
  root, baseSha = null, model: reference, thinking: buildThinking = null, spec = null, task = '',
  timeoutMs = null, remainingMs = Infinity, signal = null, disabledRules = [], ...host
}) {
  const { model, thinking } = extraCheckModel(reference, buildThinking, { workload: 'second_look' });
  if (!task.trim()) return { skipped: 'there is no spec and no user message to compare the change with' };
  const finiteCaps = [timeoutMs, remainingMs].filter(v => typeof v === 'number' && Number.isFinite(v));
  const capMs = finiteCaps.length ? Math.floor(Math.min(...finiteCaps)) : null;
  if (capMs !== null && !(capMs > 0)) return { skipped: 'the time limit was reached' };
  const { limit: activeLimit, cancel, why } = limitTo(capMs, signal);
  try {
    const stopped = () => why(`it took more than ${capMs} ms`);

    let request;
    try {
      activeLimit.throwIfAborted();
      const diff = await readChange(root, { baseSha, maxChars: SECOND_LOOK_MAX_CHARS - task.length, signal: activeLimit });
      if (!diff.trim()) return { skipped: 'there is no change to look at' };
      const interfaceCone = extractInterfaceCone(root, diff, { disabledRules });
      request = secondLookPrompt({ spec, task, diff, interfaceCone });
    } catch (error) {
      return { skipped: activeLimit.aborted ? stopped() : error.message };
    }

    let picks = null;
    // A session without tools keeps Pi's system prompt and retries a failed request.
    const { error, usage } = await runOnHost(host, model, {
      cwd: root, thinking, tools: [], input: request.prompt, signal: activeLimit,
      onMessage(message) {
        if (message?.role === 'assistant') picks = parseSecondLookPicks(message, request.mode);
      },
    });
    const spent = usage ? { usage } : {};
    if (activeLimit.aborted) return { skipped: stopped(), ...spent };
    if (picks === null && error) return { skipped: `the request failed: ${error}`, ...spent };
    if (picks === null) return { skipped: `the reply named no ${request.mode}`, ...spent };
    if (picks.length === 0) return { model, mode: request.mode, picks: [], abstained: true, ...spent };
    return { model, mode: request.mode, picks, message: formatSecondLookMessage({ model, mode: request.mode, picks }), ...spent };
  } finally {
    cancel();
  }
}
