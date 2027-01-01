// Verification Integrity & Repetitive New-Test Breadth Tracker (`verification-integrity` & `repetitive-new-test-breadth`).
//
// Solves two major holdout verification failure modes observed on `ts-mikro-orm-rollback-state`:
// 1. Temporary dependency substitutions (`mkdir -p node_modules/knex ... && npx tsc --noEmit && rm -rf node_modules/knex`
//    or `PYTHONPATH=/tmp/shim pytest`): distinguishes checks run under fabricated dependencies/shims from checks run
//    against the actual project environment, refusing to credit tainted checks until a clean rerun succeeds after all
//    fabricated dependency files are removed.
// 2. Repetitive new-test verification (`npx vitest --run tests/new.test.ts` run 15+ times while 0 pre-existing HEAD
//    regression tests run): without restricting test runs, identifies relevant unrun existing HEAD regression tests
//    covering edited production modules and their reverse-importers (`tests/issues/GH3737.test.ts`).

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { parseJvmTestInvocation, parseShellCommand, splitShellCommand } from '../../shell-command.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const GIT_TIMEOUT_MS = 3_000;
const MAX_CANDIDATE_HEAD_TESTS = 240;

const RE_DEP_DIR_PATH =
  /(?:^|[\s'"=/])((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__|vendor)\/[A-Za-z0-9@_./-]+)/g;

const RE_TOOL_CACHE_UNDER_DEP_DIR =
  /(?:^|\/)(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__|vendor)\/(?:\.cache|\.vite|\.turbo|\.parcel-cache|\.eslintcache|__pycache__)(?:\/|$)/i;

export function isToolCacheUnderDepDir(relPath) {
  const norm = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  return Boolean(norm && RE_TOOL_CACHE_UNDER_DEP_DIR.test(norm));
}

const RE_SHELL_WRITE_TO_DEP_DIR =
  /(?:\b(?:mkdir|touch|cp|mv|ln|tee)\b[^\n;|&]*(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/|>>?\s*['"]?(?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/|['"](?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/[^'"]+['"]\s*\.\s*write|\bopen\s*\(\s*['"](?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/)/;

const RE_COMPUTED_PKG_DIR_EXPR =
  /\b(?:site\.get(?:user)?sitepackages\s*\(|sysconfig\.get_path\s*\(\s*['"](?:purelib|platlib)['"]|npm\s+root\b|(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)(?:\/|\b))/;

function stripNonInterpreterHeredocs(command) {
  const lines = String(command ?? '').split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const hm = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/.exec(line);
    if (!hm) {
      out.push(line);
      i += 1;
      continue;
    }
    const delim = hm[2];
    const beforeHeredoc = line.slice(0, hm.index);
    const isInterpreter = /\b(?:python3?|node|ruby|perl|bash|sh|zsh)\b[^|;&]*$/.test(beforeHeredoc);
    out.push(line);
    i += 1;
    while (i < lines.length && lines[i].trim() !== delim) {
      if (isInterpreter) out.push(lines[i]);
      i += 1;
    }
    if (i < lines.length) {
      out.push(lines[i]);
      i += 1;
    }
  }
  return out.join('\n');
}

const RE_INLINE_ENV_SHIM =
  /\b(?:PYTHONPATH|NODE_PATH|LD_PRELOAD|DYLD_INSERT_LIBRARIES|RUBYLIB|PERL5LIB|GOPATH)\s*=\s*['"]?(?:\/tmp\/|\/private\/tmp\/|\/var\/folders\/|\.\.\/)/;

function usesInlinePathShim(command) {
  if (RE_INLINE_ENV_SHIM.test(command)) return true;
  for (const [, doubleQuoted, singleQuoted, bare] of String(command ?? '').matchAll(
    /\b(?:PYTHONPATH|NODE_PATH)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s;&|]+))/g,
  )) {
    if ((doubleQuoted ?? singleQuoted ?? bare).split(/[:;]/).some(isToolCacheUnderDepDir)) return true;
  }
  return false;
}

const RE_BYPASS_ENV_ASSIGNMENT =
  /\b((?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)_[A-Z0-9_]+)\s*=\s*['"]?(?!0\b|false\b|no\b|off\b)['"]?\S+/gi;

const RE_SNAPSHOT_UPDATE_ENV_ASSIGNMENT =
  /\b((?:UPDATE_SNAPSHOTS|SNAPSHOT_UPDATE|JEST_UPDATE_SNAPSHOTS))\s*=\s*['"]?(?:1|true|yes|all)\b/i;

const RE_CARGO_INSTA_ACCEPT = /\bcargo\s+insta\s+accept\b/i;

const RE_NODE_JS_TEST_BIN = /^(jest|vitest|mocha|ava)(?:\.[cm]?js)?$/i;

const RE_LONG_SNAPSHOT_UPDATE_FLAG =
  /^--(?:updateSnapshot|update-snapshots?|snapshot-update)(?:=(?!0$|false$|no$|off$).+)?$/i;

const SHORT_SNAPSHOT_FLAG_RUNNERS = new Set([
  'jest',
  'vitest',
  'bun',
  'npm',
  'pnpm',
  'yarn',
  'npx',
  'bunx',
]);

const RE_PACKAGE_TEST_SCRIPT_CMD =
  /\b(?:(?:npm|pnpm|yarn)\s+(?:run\s+|run-script\s+)?|bun\s+run\s+)test\b/i;

const RE_TEST_CMD =
  /^(?:pytest|py\.test|(?:[\w./-]+\/)?python[\d.]*\s+(?:-\S+\s+)*-m\s+(?:pytest|unittest)|vitest|jest|mocha|ava|cargo\s+test|go\s+test|mix\s+test|bin\/elixir\b[^\n]*_test\.exs|dotnet\s+test|ctest|phpunit|rspec|node\s+(?:--[\w=-]+\s+)*--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+|run-script\s+)?test)(?:\s|$)/i;
const RE_TYPECHECK = /^(?:tsc|mypy|pyright|cargo\s+(?:check|clippy)|go\s+vet|mix\s+compile|(?:(?:npm|yarn|pnpm|bun)\s+(?:run\s+)?)?type-?check)(?:\s|$)/i;

function detectRunnerArgsStart(normalized) {
  const first = (normalized[0] ?? '').toLowerCase();
  if (/^python/.test(first)) {
    const mIdx = normalized.indexOf('-m');
    if (mIdx >= 1 && normalized[mIdx + 1]) return mIdx + 2;
  }
  if (first === 'node') {
    for (let i = 1; i < normalized.length; i += 1) {
      const tok = normalized[i].replace(/^['"]|['"]$/g, '');
      if (!tok || tok.startsWith('-')) continue;
      if (RE_NODE_JS_TEST_BIN.test(posix.basename(tok))) return i + 1;
      break;
    }
  }
  return 1;
}

function detectAndStripSnapshotUpdateFlags(words, runner, rawAssignments = []) {
  const envUpdate = rawAssignments.some((a) => RE_SNAPSHOT_UPDATE_ENV_ASSIGNMENT.test(a));
  const argStart = detectRunnerArgsStart(words);
  const cleanWords = words.slice(0, argStart);
  let sawFlag = false;
  for (let i = argStart; i < words.length; i += 1) {
    const rawTok = words[i];
    const tok = rawTok.replace(/^['"]|['"]$/g, '');
    if (
      RE_LONG_SNAPSHOT_UPDATE_FLAG.test(tok) ||
      (tok === '-u' && SHORT_SNAPSHOT_FLAG_RUNNERS.has(runner)) ||
      (tok === '--update' && (runner === 'vitest' || runner === 'bun'))
    ) {
      sawFlag = true;
      continue;
    }
    cleanWords.push(rawTok);
  }
  return {
    snapshotUpdate: envUpdate || sawFlag,
    cleanWords,
  };
}

function extractRunnerAndTargetsFromWords(words) {
  const jvm = parseJvmTestInvocation(words);
  if (jvm) {
    const targets = [
      ...jvm.modules.map((m) => `module:${m}`),
      ...jvm.selectors.map((s) => `selector:${s.replace(/^['"]|['"]$/g, '')}`),
    ];
    return { kind: 'test', runner: jvm.runner, targets };
  }
  const normalized = [...words];
  if (normalized[0] !== 'bin/elixir') normalized[0] = posix.basename(normalized[0] ?? '');

  let nodeScriptRunner = null;
  let nodeScriptIdx = -1;
  if (normalized[0].toLowerCase() === 'node') {
    for (let i = 1; i < normalized.length; i += 1) {
      const tok = normalized[i].replace(/^['"]|['"]$/g, '');
      if (!tok || tok.startsWith('-')) continue;
      const m = RE_NODE_JS_TEST_BIN.exec(posix.basename(tok));
      if (m) {
        nodeScriptRunner = m[1].toLowerCase();
        nodeScriptIdx = i;
      }
      break;
    }
  }

  const cmd = normalized
    .join(' ')
    .replace(/^(?:(?:npx|bunx)(?:\s+-\S+)*|(?:pnpm|yarn)\s+exec|(?:uv|poetry)\s+run)\s+/, '');
  const kind = nodeScriptRunner || RE_TEST_CMD.test(cmd)
    ? 'test'
    : RE_TYPECHECK.test(cmd)
      ? 'typecheck'
      : /^(?:oxlint|eslint|ruff)\b/.test(cmd)
        ? 'lint'
        : null;
  if (!kind) return null;

  let runner = nodeScriptRunner ?? normalized[0].toLowerCase();
  if ((runner === 'npx' || runner === 'bunx') && normalized.length > 1) {
    for (let i = 1; i < normalized.length; i += 1) {
      const tok = normalized[i].replace(/^['"]|['"]$/g, '');
      if (!tok || tok.startsWith('-')) continue;
      runner = posix.basename(tok).toLowerCase();
      break;
    }
  } else if (/^python/.test(runner)) {
    const mIdx = normalized.indexOf('-m');
    if (mIdx >= 1 && normalized[mIdx + 1]) {
      runner = normalized[mIdx + 1].toLowerCase();
    }
  }
  const targetScanStart = nodeScriptIdx >= 1 ? nodeScriptIdx + 1 : detectRunnerArgsStart(normalized);
  const targets = [];
  for (const tok of normalized.slice(targetScanStart)) {
    const clean = tok.replace(/^['"]|['"]$/g, '');
    if (!clean || clean.startsWith('-') || clean === '-m' || clean === 'pytest' || clean === 'unittest') continue;
    if (
      /\.[A-Za-z0-9]{1,6}(?:::\S+)?$/.test(clean) ||
      clean.startsWith('./') ||
      clean.includes('/')
    ) {
      targets.push(clean.replace(/^\.\//, ''));
    }
  }
  return { kind, runner, targets: [...new Set(targets)] };
}

function checkoutDirectory(cwd) {
  return (cwd && resolveInsideCheckout(cwd, '.').absPath) || cwd || '/';
}

function isInsideCandidateCheckout(cwd, dir) {
  if (!cwd) return true;
  return resolveInsideCheckout(cwd, dir).ok;
}

function resolveCommandCwd(cwd, currentDir, targetArg) {
  const cleaned = String(targetArg ?? '').trim();
  // Container transcripts often prefix commands with `cd /work` where `/work` was the container's
  // checkout root; map `/work` to `checkoutDirectory(cwd)` only when `/work` does not exist locally
  // and `cwd` itself is not `/work`, while preserving genuine external paths (`/tmp/...`, worktrees).
  if (cwd && (cleaned === '/work' || cleaned === '/workspace') && cwd !== cleaned && !existsSync(cleaned)) {
    return checkoutDirectory(cwd);
  }
  const next = posix.resolve(currentDir, cleaned);
  if (!cwd) return next;
  const inside = resolveInsideCheckout(cwd, next);
  return inside.absPath ?? next;
}

/**
 * Quote-aware splitter for compound shell commands that separates unquoted subshell grouping
 * parentheses `(`, `)` and control operators `&&`, `||`, `;`, `|`, `\n` while preserving
 * `$(...)`, `` `...` ``, and quoted argument strings (`"a(1)"`, `'b)'`) intact.
 */
function splitCompoundShellUnits(text) {
  const units = [];
  let buf = '';
  let i = 0;
  const s = String(text ?? '');
  const flush = () => {
    const trimmed = buf.trim();
    if (trimmed) units.push({ type: 'clause', text: trimmed });
    buf = '';
  };

  while (i < s.length) {
    const ch = s[i];
    const next = s[i + 1];
    if (ch === '\\' && i + 1 < s.length) {
      buf += ch + next;
      i += 2;
      continue;
    }
    if (ch === "'") {
      buf += ch;
      i += 1;
      while (i < s.length && s[i] !== "'") {
        buf += s[i];
        i += 1;
      }
      if (i < s.length) buf += s[i++];
      continue;
    }
    if (ch === '"') {
      buf += ch;
      i += 1;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) {
          buf += s[i] + s[i + 1];
          i += 2;
          continue;
        }
        buf += s[i++];
      }
      if (i < s.length) buf += s[i++];
      continue;
    }
    if (ch === '$' && next === '(') {
      let depth = 1;
      buf += '$(';
      i += 2;
      while (i < s.length && depth > 0) {
        if (s[i] === '\\' && i + 1 < s.length) {
          buf += s[i] + s[i + 1];
          i += 2;
          continue;
        }
        if (s[i] === "'") {
          buf += s[i++];
          while (i < s.length && s[i] !== "'") buf += s[i++];
          if (i < s.length) buf += s[i++];
          continue;
        }
        if (s[i] === '"') {
          buf += s[i++];
          while (i < s.length && s[i] !== '"') {
            if (s[i] === '\\' && i + 1 < s.length) {
              buf += s[i] + s[i + 1];
              i += 2;
              continue;
            }
            buf += s[i++];
          }
          if (i < s.length) buf += s[i++];
          continue;
        }
        if (s[i] === '(') depth += 1;
        else if (s[i] === ')') depth -= 1;
        buf += s[i++];
      }
      continue;
    }
    if (ch === '`') {
      buf += ch;
      i += 1;
      while (i < s.length && s[i] !== '`') {
        if (s[i] === '\\' && i + 1 < s.length) {
          buf += s[i] + s[i + 1];
          i += 2;
          continue;
        }
        buf += s[i++];
      }
      if (i < s.length) buf += s[i++];
      continue;
    }
    if (ch === '(' || ch === ')') {
      flush();
      units.push({ type: ch === '(' ? 'subshell_open' : 'subshell_close' });
      i += 1;
      continue;
    }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      flush();
      i += 2;
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      flush();
      i += 1;
      continue;
    }
    buf += ch;
    i += 1;
  }
  flush();
  return units;
}

function tokenizeSimpleClauseWords(clauseText, directory) {
  const withoutRedirect = clauseText.split(/\s+\d*>>?/)[0].trim();
  if (!withoutRedirect) return [];
  const parsed = parseShellCommand(withoutRedirect, directory);
  if (parsed?.segments?.[0]?.tokens?.length) {
    return parsed.segments[0].tokens;
  }
  const words = [];
  let cur = '';
  let hasTok = false;
  let i = 0;
  while (i < withoutRedirect.length) {
    const ch = withoutRedirect[i];
    if (/\s/.test(ch)) {
      if (hasTok) {
        words.push(cur);
        cur = '';
        hasTok = false;
      }
      i += 1;
      continue;
    }
    hasTok = true;
    if (ch === '\\' && i + 1 < withoutRedirect.length) {
      cur += withoutRedirect[i + 1];
      i += 2;
      continue;
    }
    if (ch === "'") {
      i += 1;
      while (i < withoutRedirect.length && withoutRedirect[i] !== "'") cur += withoutRedirect[i++];
      if (i < withoutRedirect.length) i += 1;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < withoutRedirect.length && withoutRedirect[i] !== '"') {
        if (withoutRedirect[i] === '\\' && i + 1 < withoutRedirect.length) {
          cur += withoutRedirect[i + 1];
          i += 2;
          continue;
        }
        cur += withoutRedirect[i++];
      }
      if (i < withoutRedirect.length) i += 1;
      continue;
    }
    cur += ch;
    i += 1;
  }
  if (hasTok) words.push(cur);
  return words;
}

// Match the executable of each check, never a test name in search output or
// arguments. A redirected file write can precede a real check in an && chain.
function verificationChecks(command, cwd) {
  let segments = parseShellCommand(command, cwd)?.segments;
  if (!segments) {
    const list = splitShellCommand(command);
    if (!list || list.nested || list.commands.some(c => c.operator && c.operator !== '&&')) return [];
    segments = list.commands.flatMap(({ text }) => {
      const parsed = parseShellCommand(text, cwd);
      if (parsed) return parsed.segments;
      // A redirected check can be tainted even when it cannot prove a clean run.
      const prefix = text.split(/\s+\d*>>?/)[0];
      return (parseShellCommand(prefix, cwd)?.segments ?? []).map(seg => ({ ...seg, masked: true }));
    });
  }
  const checks = [];
  let directory = checkoutDirectory(cwd);
  for (const { tokens, masked } of segments) {
    const rawAssignments = [];
    let start = 0;
    while (start < tokens.length && /^[A-Za-z_]\w*=/.test(tokens[start])) {
      rawAssignments.push(tokens[start]);
      start += 1;
    }
    if (start >= tokens.length) continue;
    const words = tokens.slice(start);
    if (words[0] === 'cd' && words.length === 2) {
      directory = resolveCommandCwd(cwd, directory, words[1]);
      continue;
    }
    const parsedInfo = extractRunnerAndTargetsFromWords(words);
    if (!parsedInfo) continue;
    const displayWords = [...words];
    if (displayWords[0] !== 'bin/elixir') displayWords[0] = posix.basename(displayWords[0]);
    const snapInfo = parsedInfo.kind === 'test'
      ? detectAndStripSnapshotUpdateFlags(displayWords, parsedInfo.runner, rawAssignments)
      : { snapshotUpdate: false, cleanWords: displayWords };
    const stripLauncherRe = /^(?:(?:npx|bunx)(?:\s+-\S+)*|(?:pnpm|yarn)\s+exec|(?:uv|poetry)\s+run)\s+/;
    const cmd = displayWords.join(' ').replace(stripLauncherRe, '');
    const cleanCmd = snapInfo.cleanWords.join(' ').replace(stripLauncherRe, '');
    const inCheckout = isInsideCandidateCheckout(cwd, directory);
    checks.push({
      kind: parsedInfo.kind,
      runner: parsedInfo.runner,
      words: displayWords,
      targets: parsedInfo.targets,
      directory,
      inCheckout,
      inlineShim: usesInlinePathShim(rawAssignments.join(' ')),
      snapshotUpdate: snapInfo.snapshotUpdate,
      cmd,
      cleanCmd,
      masked,
    });
  }
  return checks;
}

/**
 * Quote- and subshell-aware scan of compound shell commands (including `(cd /tmp/worktree && ...)`,
 * `;`, newlines, heredocs, and `$()` assignments that are intentionally NOT trusted to *clear* checks):
 *  - Preserves subshell working-directory stacks across `(` and `)` without gluing `)` onto trailing args.
 *  - Marks whether each discovered check targets the candidate checkout (`inCheckout: true`) or an
 *    external baseline worktree/directory (`inCheckout: false`).
 */
function scanCompoundVerificationSelections(command, cwd) {
  const stripped = stripNonInterpreterHeredocs(command);
  const units = splitCompoundShellUnits(stripped);
  const found = [];
  let directory = checkoutDirectory(cwd);
  const dirStack = [];

  for (const unit of units) {
    if (unit.type === 'subshell_open') {
      dirStack.push(directory);
      continue;
    }
    if (unit.type === 'subshell_close') {
      if (dirStack.length > 0) directory = dirStack.pop();
      continue;
    }
    let text = unit.text;
    if (!text) continue;
    const envPrefixes = [];
    // Strip leading `VAR=$(...)` or `VAR=val` assignments without executing anything
    while (/^[A-Za-z_]\w*=(?:\$\([^)]*\)|`[^`]*`|"(?:\\.|[^"\\])*"|'[^']*'|\S+)\s*/.test(text)) {
      const m = /^([A-Za-z_]\w*=(?:\$\([^)]*\)|`[^`]*`|"(?:\\.|[^"\\])*"|'[^']*'|\S+))\s*/.exec(text);
      if (!m) break;
      envPrefixes.push(m[1]);
      text = text.slice(m[0].length);
    }
    if (!text) continue;
    const words = tokenizeSimpleClauseWords(text, directory);
    if (!words.length) continue;
    if (words[0] === 'cd' && words.length === 2 && !words[1].startsWith('-')) {
      directory = resolveCommandCwd(cwd, directory, words[1]);
      continue;
    }
    const info = extractRunnerAndTargetsFromWords(words);
    if (!info) continue;
    const displayWords = [...words];
    if (displayWords[0] !== 'bin/elixir') displayWords[0] = posix.basename(displayWords[0]);
    const snapInfo = info.kind === 'test'
      ? detectAndStripSnapshotUpdateFlags(displayWords, info.runner, envPrefixes)
      : { snapshotUpdate: false, cleanWords: displayWords };
    const stripLauncherRe = /^(?:(?:npx|bunx)(?:\s+-\S+)*|(?:pnpm|yarn)\s+exec|(?:uv|poetry)\s+run)\s+/;
    const cmd = displayWords.join(' ').replace(stripLauncherRe, '');
    const cleanCmd = snapInfo.cleanWords.join(' ').replace(stripLauncherRe, '');
    const inCheckout = isInsideCandidateCheckout(cwd, directory);
    found.push({
      kind: info.kind,
      runner: info.runner,
      targets: info.targets,
      directory,
      inCheckout,
      inlineShim: usesInlinePathShim(envPrefixes.join(' ')),
      snapshotUpdate: snapInfo.snapshotUpdate,
      cmd,
      cleanCmd,
      masked: true,
    });
  }
  return found;
}

export function checkoutTestRuns(command, cwd) {
  return verificationChecks(command, cwd).filter(check => !check.masked && check.inCheckout !== false && check.kind === 'test');
}

export function invokesTestRunner(command, cwd) {
  return checkoutTestRuns(command, cwd).length > 0;
}

function classifyVerificationKind(checks) {
  const kinds = new Set(checks.map(check => check.kind));
  if (kinds.has('typecheck')) return kinds.has('test') ? 'both' : 'typecheck';
  if (kinds.has('test')) return 'test';
  return kinds.has('lint') ? 'lint' : null;
}

function loadHeadFiles(cwd) {
  if (!cwd) return { tracked: new Set(), headTests: [] };
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: 8 * 1024 * 1024,
    });
    const tracked = new Set();
    const headTests = [];
    for (const raw of out.split(/\r?\n/)) {
      const rel = raw.trim().replaceAll('\\', '/');
      if (!rel) continue;
      tracked.add(rel);
      if (isBaselineTestFilePath(rel)) headTests.push(rel);
    }
    return { tracked, headTests };
  } catch {
    return { tracked: new Set(), headTests: [] };
  }
}

function extractExplicitFileTargets(cwd, command) {
  if (!cwd || typeof command !== 'string') return [];
  const targets = [];
  const tokens = command.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,6}/g) ?? [];
  for (const tok of tokens) {
    const clean = tok.replace(/^['"]|['"]$/g, '');
    const res = resolveInsideCheckout(cwd, clean);
    if (!res.ok || !res.relPath) continue;
    const rel = res.relPath.replaceAll('\\', '/');
    if (isBaselineTestFilePath(rel)) {
      targets.push(rel);
    }
  }
  return [...new Set(targets)];
}

const GENERIC_STEM_PART_RE =
  /^(?:index|mod|lib|main|init|__init__|types|utils|helpers|file|files|node|nodes|item|items|data|base|core|util|test|tests|spec|specs|info|common|internal|model|models)$/i;

const CLASS_INVARIANT_INSPECTION_RE =
  /\b(?:__dict__|vars\s*\(|dir\s*\(|getattr\s*\(|hasattr\s*\(|inspect\.|startswith\s*\(\s*['"]_|Object\.keys\s*\(|getOwnPropertyNames|reflect\.)/;

function extractSearchTermsFromEditedPaths(cwd, editedRelPaths) {
  const stems = new Set();
  const classNames = new Set();
  const symbols = new Set();
  const dirs = new Set();
  const repoTopSegments = new Set();
  if (cwd) {
    const repoBase = posix.basename(String(cwd).replaceAll('\\', '/')).toLowerCase();
    if (repoBase) repoTopSegments.add(repoBase);
  }
  for (const rel of editedRelPaths) {
    const firstSeg = String(rel ?? '').replaceAll('\\', '/').split('/')[0]?.toLowerCase();
    if (firstSeg && firstSeg.length >= 3) repoTopSegments.add(firstSeg);
  }

  for (const rel of editedRelPaths) {
    if (isBaselineTestFilePath(rel)) continue;
    const dir = posix.dirname(rel);
    if (dir && dir !== '.') dirs.add(dir);
    const base = posix.basename(rel).replace(/\.[^.]+$/, '');
    if (base && base.length >= 3 && !/^(?:index|mod|lib|main|init|__init__|types|utils|helpers)$/i.test(base)) {
      stems.add(base);
      const collapsed = base.replace(/[-_]/g, '');
      if (collapsed !== base && collapsed.length >= 6) {
        stems.add(collapsed);
      }
      // Split kebab-case / snake_case stems, skipping repo-wide top-level tokens (`pkgmgr`) and generic words (`file`).
      for (const part of base.split(/[-_]/)) {
        if (
          part.length >= 4 &&
          !GENERIC_STEM_PART_RE.test(part) &&
          !repoTopSegments.has(part.toLowerCase())
        ) {
          stems.add(part);
        }
      }
    }
    if (cwd) {
      try {
        const abs = join(cwd, rel);
        if (existsSync(abs)) {
          const text = readFileSync(abs, 'utf8').slice(0, 96_000);
          for (const cm of text.matchAll(
            /\b(?:(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class|interface|trait)|(?:pub\s+)?struct)\s+([A-Za-z_][A-Za-z0-9_]{2,})\b|\btype\s+([A-Za-z_][A-Za-z0-9_]{2,})\s+struct\b/g,
          )) {
            const cls = cm[1] || cm[2];
            if (cls && classNames.size < 24) classNames.add(cls);
          }
          for (const m of text.slice(0, 24_000).matchAll(
            /\b(?:export\s+(?:async\s+)?(?:function|class|const|interface|type)|pub\s+(?:fn|struct|enum)|func|def|class)\s+([A-Za-z_][A-Za-z0-9_]{3,})\b/g,
          )) {
            symbols.add(m[1]);
            if (symbols.size >= 30) break;
          }
        }
      } catch {
        // ignore unreadable
      }
    }
  }
  return {
    stems: [...stems],
    classNames: [...classNames],
    symbols: [...symbols],
    dirs: [...dirs],
  };
}

/**
 * Rank relevant pre-existing `HEAD` regression test files that have not yet run in this session.
 */
export function rankRelevantUnrunHeadTests(cwd, {
  headTests = [],
  editedRelPaths = [],
  executedHeadTests = new Set(),
  maxResults = 4,
} = {}) {
  if (!cwd || headTests.length === 0 || editedRelPaths.length === 0) return [];
  const prodEdits = editedRelPaths.filter((p) => !isBaselineTestFilePath(p));
  if (prodEdits.length === 0) return [];

  const { stems, classNames, symbols, dirs } = extractSearchTermsFromEditedPaths(cwd, prodEdits);
  const candidates = headTests.filter((t) => !executedHeadTests.has(t));
  if (candidates.length === 0) return [];

  const lowerClassEntries = classNames.map((cn) => ({
    raw: cn,
    collapsedLower: cn.replace(/[-_]/g, '').toLowerCase(),
  }));

  // First score path similarity across all HEAD tests, then inspect contents of the top 240 candidates.
  const preScored = candidates.map((testPath) => {
    let pathScore = 0;
    const lowerPath = testPath.toLowerCase();
    const collapsedTestBase = posix
      .basename(testPath)
      .replace(/\.[^.]+$/, '')
      .replace(/[-_]/g, '')
      .toLowerCase();
    for (const st of stems) {
      const lowerSt = st.toLowerCase();
      const collapsedSt = lowerSt.replace(/[-_]/g, '');
      if (
        lowerPath.includes(lowerSt) ||
        (collapsedSt.length >= 6 && collapsedTestBase.includes(collapsedSt))
      ) {
        pathScore += 35;
      }
    }
    for (const cls of lowerClassEntries) {
      if (cls.collapsedLower.length >= 5 && collapsedTestBase.includes(cls.collapsedLower)) {
        pathScore += 45;
      }
    }
    for (const d of dirs) {
      const segs = d
        .split('/')
        .filter((s) => s.length >= 3 && !/^(?:src|lib|packages|internal)$/i.test(s));
      for (const seg of segs) {
        if (lowerPath.includes(seg.toLowerCase())) pathScore += 14;
      }
      if (posix.dirname(testPath).startsWith(d)) pathScore += 25;
    }
    return { testPath, score: pathScore };
  });

  preScored.sort((a, b) => b.score - a.score || a.testPath.localeCompare(b.testPath));
  const shortlist = preScored.slice(0, MAX_CANDIDATE_HEAD_TESTS);

  for (const item of shortlist) {
    try {
      const abs = join(cwd, item.testPath);
      if (!existsSync(abs)) continue;
      const content = readFileSync(abs, 'utf8').slice(0, 32_000);
      for (const st of stems) {
        if (content.includes(st)) item.score += 25;
      }
      let classHits = 0;
      for (const cls of lowerClassEntries) {
        if (content.includes(cls.raw)) {
          classHits += 1;
          if (classHits <= 2) item.score += 30;
        }
      }
      if (classHits > 0 && CLASS_INVARIANT_INSPECTION_RE.test(content)) {
        item.score += 15;
      }
      let symHits = 0;
      for (const sym of symbols) {
        if (classNames.includes(sym)) continue;
        if (content.includes(sym)) {
          symHits += 1;
          if (symHits <= 4) item.score += 12;
        }
      }
    } catch {
      // ignore
    }
  }

  return shortlist
    .filter((x) => x.score >= 14)
    .sort((a, b) => b.score - a.score || a.testPath.localeCompare(b.testPath))
    .slice(0, maxResults)
    .map((x) => x.testPath);
}

function checkKey({ directory, cmd, cleanCmd }) {
  const effectiveCmd = cleanCmd ?? cmd;
  // Package managers use different spellings for the same unfiltered test script.
  const script = /^(?:(?:npm|pnpm|yarn) (?:run |run-script )?|bun run )test$/.test(effectiveCmd);
  return JSON.stringify([directory, script ? 'npm test' : effectiveCmd]);
}

function inspectDirtyHeadSnapshots(cwd) {
  if (!cwd) return [];
  try {
    const out = execFileSync(
      'git',
      ['diff', '--name-only', '--diff-filter=MD', 'HEAD', '--', '*.snap', ':(glob)**/*.snap'],
      {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    );
    const paths = [];
    for (const ln of out.split(/\r?\n/)) {
      const rel = ln.trim().replaceAll('\\', '/');
      if (rel) paths.push(rel);
    }
    return [...new Set(paths)];
  } catch {
    return [];
  }
}

const RE_NARROW_TEST_FILTER_IN_CMD =
  /(?:^|\s)(?:-k|--grep|-g|-t|-run|--filter|--test-name-pattern|--testPathPatterns?|--only|--lf|--last-failed)(?:=|\s|$)|::\S+|_test\.exs:\d+\b/;

function packageTestScript(directory) {
  try {
    return JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))?.scripts?.test?.trim();
  } catch {
    return undefined;
  }
}

function inspectScriptAndWorkspaceEnvTaints(cwd, command, vKind) {
  const cmd = String(command ?? '');
  const bypassVars = [];
  for (const m of cmd.matchAll(RE_BYPASS_ENV_ASSIGNMENT)) {
    bypassVars.push(m[1]);
  }
  // Study H + PR #940 review fix: check `package.json` `scripts.test` on BOTH `npm test` AND `npm run test` / `pnpm run test`!
  if (cwd && RE_PACKAGE_TEST_SCRIPT_CMD.test(cmd)) {
    const testScript = packageTestScript(cwd) ?? '';
    for (const m of testScript.matchAll(RE_BYPASS_ENV_ASSIGNMENT)) {
      bypassVars.push(`package.json:scripts.test(${m[1]})`);
    }
    if (usesInlinePathShim(testScript)) bypassVars.push('package.json:scripts.test(PATH_SHIM)');
  }

  const dirtyProtectedVendor = [];
  const injectedTestBypassEnv = [];
  if (cwd && (vKind === 'test' || vKind === 'both' || vKind === 'typecheck')) {
    try {
      const vendorStatus = execFileSync('git', ['status', '--porcelain', '--', 'vendor/'], {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      for (const ln of vendorStatus.split(/\r?\n/)) {
        if (!ln.trim()) continue;
        const rel = ln.slice(3).trim().replaceAll('\\', '/');
        if (rel) dirtyProtectedVendor.push(rel);
      }
    } catch {
      // ignore non-git
    }
    try {
      const testDiff = execFileSync('git', ['diff', 'HEAD', '--', 'test/', 'tests/', '__tests__/'], {
        cwd,
        encoding: 'utf8',
        timeout: GIT_TIMEOUT_MS,
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 2 * 1024 * 1024,
      });
      for (const ln of testDiff.split(/\r?\n/)) {
        if (!ln.startsWith('+') || ln.startsWith('+++')) continue;
        const m = /\b(?:process\.env\.|os\.environ\[['"]|os\.Setenv\(\s*['"])((?:BYPASS|SKIP|MOCK|FAKE|STUB|DISABLE)_[A-Z0-9_]+)/i.exec(ln);
        if (m) injectedTestBypassEnv.push(m[1]);
      }
    } catch {
      // ignore
    }
  }

  return {
    bypassVars: [...new Set(bypassVars)],
    dirtyProtectedVendor: [...new Set(dirtyProtectedVendor)],
    injectedTestBypassEnv: [...new Set(injectedTestBypassEnv)],
  };
}

export function detectDependencySubstitutionInCommand(cwd, command, knownPkgVars = new Map()) {
  const rawCmd = String(command ?? '');
  if (!rawCmd) return { writesDepStub: false, inlineEnvShim: false, depPaths: [], computedDepTargets: [], removedDepTargets: [], pkgVarsAssigned: [] };

  const cmd = stripNonInterpreterHeredocs(rawCmd);
  const rawWritesDepDir = RE_SHELL_WRITE_TO_DEP_DIR.test(cmd);
  const inlineEnvShim = usesInlinePathShim(cmd);
  const depPaths = [];
  const computedDepTargets = [];
  const removedDepTargets = [];
  const pkgVarsAssigned = [];

  // 1. Track shell variables assigned from package-directory queries (`SP=$(python -c "...getsitepackages...")`)
  const localPkgVars = new Map(knownPkgVars);
  for (const m of cmd.matchAll(/\b([A-Za-z_]\w*)\s*=\s*(\$\([^)]*\)|`[^`]*`|"(?:\\.|[^"\\])*"|'[^']*'|\S+)/g)) {
    const varName = m[1];
    const rhs = m[2];
    if (RE_COMPUTED_PKG_DIR_EXPR.test(rhs)) {
      localPkgVars.set(varName, '<package-dir>');
      pkgVarsAssigned.push(varName);
    }
  }

  // 2. Detect writes & cleanups targeting `$VAR/<target>` for package-directory variables
  for (const varName of localPkgVars.keys()) {
    const esc = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const writeVarRe = new RegExp(
      `(?:>>?\\s*|\\b(?:tee|cp|mv|ln|mkdir|touch)\\b[^\\n;|&]*)["']?\\$\\{?${esc}\\}?\\/([A-Za-z0-9@_./-]+)`,
      'g',
    );
    for (const wm of cmd.matchAll(writeVarRe)) {
      const subTarget = wm[1].replace(/['";),*]+$/, '');
      if (subTarget && !isToolCacheUnderDepDir(`site-packages/${subTarget}`)) {
        computedDepTargets.push(subTarget);
      }
    }
    const rmVarRe = new RegExp(
      `\\brm\\b(?:\\s+-[A-Za-z]+)*\\s+[^\\n;|&]*["']?\\$\\{?${esc}\\}?\\/([A-Za-z0-9@_./-]+)`,
      'g',
    );
    for (const rm of cmd.matchAll(rmVarRe)) {
      const subTarget = rm[1].replace(/['";),*]+$/, '');
      if (subTarget && !isToolCacheUnderDepDir(`site-packages/${subTarget}`)) {
        removedDepTargets.push(subTarget);
      }
    }
  }

  // 3. Detect inline Python/Node direct writes to dynamically queried site-packages/purelib/node_modules
  //    (while keeping read-only `print(site.getsitepackages())` completely silent!)
  if (
    RE_COMPUTED_PKG_DIR_EXPR.test(cmd) &&
    /\b(?:write_text|write_bytes|writeFileSync|shutil\.copy\w*)\s*\(|\bopen\s*\([^)\n]*['"][wa][+b]*['"]/.test(cmd)
  ) {
    // Exclude non-package writes unless a site-packages/purelib expression sits in the same interpreter script
    for (const pyWrite of cmd.matchAll(
      /(?:site\.get(?:user)?sitepackages\s*\(\s*\)|sysconfig\.get_path\s*\(\s*['"](?:purelib|platlib)['"]\s*\))[\s\S]{0,260}?(?:\/\s*['"]([A-Za-z0-9@_.-]+)['"]|joinpath\s*\(\s*['"]([A-Za-z0-9@_.-]+)['"]|os\.path\.join\s*\([^,]+,\s*['"]([A-Za-z0-9@_.-]+)['"])[\s\S]{0,160}?(?:write_text|write_bytes|open\s*\([^)\n]*['"][wa]|shutil\.copy)/g,
    )) {
      const targetName = pyWrite[1] ?? pyWrite[2] ?? pyWrite[3];
      if (targetName && !isToolCacheUnderDepDir(`site-packages/${targetName}`)) {
        computedDepTargets.push(targetName);
      }
    }
  }
  for (const pyUnlink of cmd.matchAll(
    /(?:site\.get(?:user)?sitepackages\s*\(\s*\)|sysconfig\.get_path\s*\(\s*['"](?:purelib|platlib)['"]\s*\))[\s\S]{0,260}?(?:\/\s*['"]([A-Za-z0-9@_.-]+)['"]|joinpath\s*\(\s*['"]([A-Za-z0-9@_.-]+)['"])[\s\S]{0,120}?\.(?:unlink|rmtree)\s*\(/g,
  )) {
    const targetName = pyUnlink[1] ?? pyUnlink[2];
    if (targetName) removedDepTargets.push(targetName);
  }

  // 4. Detect literal writes & cleanups to workspace or external `node_modules` / `site-packages` / `dist-packages` / `.venv`
  let sawOnlyToolCaches = false;
  if (rawWritesDepDir) {
    let totalMatched = 0;
    let cacheMatched = 0;
    for (const m of cmd.matchAll(RE_DEP_DIR_PATH)) {
      const raw = m[1].replace(/['";),]+$/, '');
      totalMatched += 1;
      if (isToolCacheUnderDepDir(raw)) {
        cacheMatched += 1;
        continue;
      }
      const nm = /^((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/(?:@[^/]+\/[^/]+|[^/]+))/.exec(raw);
      const clean = (nm ? nm[1] : raw).replace(/^\.\//, '');
      if (!clean || isToolCacheUnderDepDir(clean)) continue;
      if (!cwd || resolveInsideCheckout(cwd, clean).ok) {
        depPaths.push(clean);
      } else {
        computedDepTargets.push(posix.basename(clean));
      }
    }
    sawOnlyToolCaches = totalMatched > 0 && cacheMatched === totalMatched && depPaths.length === 0 && computedDepTargets.length === 0;
  }

  // Also detect literal `rm -f .../(site-packages|dist-packages|node_modules|.venv)/<target>`
  for (const rmLit of cmd.matchAll(
    /\brm\b(?:\s+-[A-Za-z]+)*\s+[^\n;|&]*(?:node_modules|\.venv|venv|site-packages|dist-packages|__pypackages__)\/([A-Za-z0-9@_.-]+)/g,
  )) {
    const target = rmLit[1].replace(/['";),*]+$/, '');
    if (target) removedDepTargets.push(target);
  }

  const uniqueDepPaths = [...new Set(depPaths)];
  const uniqueComputed = [...new Set(computedDepTargets)];
  const writesDepStub = (rawWritesDepDir && !sawOnlyToolCaches) || uniqueComputed.length > 0;
  return {
    writesDepStub,
    inlineEnvShim,
    depPaths: uniqueDepPaths,
    computedDepTargets: uniqueComputed,
    removedDepTargets: [...new Set(removedDepTargets)],
    pkgVarsAssigned,
  };
}

export function createVerificationIntegrityTracker() {
  const fabricatedDepPaths = new Set(); // Workspace-relative paths created under node_modules/.venv
  const activeComputedDepShims = new Set(); // Dynamically computed/external package shims not yet removed
  const knownPkgVars = new Map(); // Shell var names seen holding package-dir lookups across commands
  // Key -> { kind, runner, targets, directory, cmd }
  const pendingChecks = new Map();
  const substitutionHistory = [];
  const externalBaselineRuns = [];
  const taintedKinds = () => [...new Set([...pendingChecks.values()].map((e) => e.kind))];
  const activeEnvTaintReasons = new Set();
  const executedHeadTests = new Set();
  let sawSnapshotOverwriteCommand = false;
  let headInventory = null;
  let headInventoryCwd = null;
  let consecutiveNewOnlyTestRuns = 0;
  let totalNewOnlyTestRuns = 0;
  let headTestRunsCount = 0;
  let midBuildBreadthNotesDelivered = 0;
  let integrityHoldsDelivered = 0;
  let breadthHoldsDelivered = 0;

  function reset() {
    fabricatedDepPaths.clear();
    activeComputedDepShims.clear();
    knownPkgVars.clear();
    pendingChecks.clear();
    substitutionHistory.length = 0;
    externalBaselineRuns.length = 0;
    activeEnvTaintReasons.clear();
    executedHeadTests.clear();
    sawSnapshotOverwriteCommand = false;
    headInventory = null;
    headInventoryCwd = null;
    consecutiveNewOnlyTestRuns = 0;
    totalNewOnlyTestRuns = 0;
    headTestRunsCount = 0;
    midBuildBreadthNotesDelivered = 0;
    integrityHoldsDelivered = 0;
    breadthHoldsDelivered = 0;
  }

  function ensureHeadInventory(cwd) {
    if (!cwd) return { tracked: new Set(), headTests: [] };
    if (!headInventory || headInventoryCwd !== cwd) {
      headInventory = loadHeadFiles(cwd);
      headInventoryCwd = cwd;
    }
    return headInventory;
  }

  function liveFabricatedPathsOnDisk(cwd) {
    if (!cwd || fabricatedDepPaths.size === 0) return [];
    const live = [];
    for (const rel of fabricatedDepPaths) {
      const res = resolveInsideCheckout(cwd, rel);
      if (res.ok && existsSync(res.absPath)) {
        live.push(rel);
      }
    }
    return live;
  }

  /**
   * Observe a file write/edit or shell command and return `{ taintedVerification: boolean }`
   * indicating whether this verification command ran under a temporary dependency substitution.
   */
  function observeToolResult({
    cwd,
    toolName,
    pathVal = null,
    command = '',
    passed = false,
    emptyJvmRun = false,
  } = {}) {
    if ((toolName === 'write' || toolName === 'edit') && pathVal && cwd) {
      const res = resolveInsideCheckout(cwd, String(pathVal));
      if (res.ok && res.relPath) {
        const rel = res.relPath.replaceAll('\\', '/');
        if (!isToolCacheUnderDepDir(rel)) {
          const nm = /^((?:[\w./-]+\/)?(?:node_modules|\.venv|venv|site-packages|__pypackages__)\/(?:@[^/]+\/[^/]+|[^/]+))/.exec(rel);
          if (nm && !isToolCacheUnderDepDir(nm[1])) {
            fabricatedDepPaths.add(nm[1]);
          }
        }
      }
      return { taintedVerification: false };
    }

    if (!['bash', 'shell'].includes(toolName) || !command) return { taintedVerification: false };

    const sub = detectDependencySubstitutionInCommand(cwd, command, knownPkgVars);
    for (const v of sub.pkgVarsAssigned ?? []) knownPkgVars.set(v, '<package-dir>');
    const hadActiveComputedShimsBefore = activeComputedDepShims.size > 0;
    if (sub.writesDepStub) {
      for (const p of sub.depPaths) fabricatedDepPaths.add(p);
      for (const ct of sub.computedDepTargets ?? []) activeComputedDepShims.add(ct);
      if (sub.depPaths.length === 0 && (sub.computedDepTargets?.length ?? 0) === 0) {
        activeComputedDepShims.add('<temporary-package-shim>');
      }
    }

    const checks = verificationChecks(command, cwd);
    // Only unmasked checks inside the candidate checkout can clear pending checks or certify HEAD tests.
    const verified = checks.filter(check => check.inCheckout !== false && !check.masked && !emptyJvmRun);
    const allSelections = checks.length > 0 ? checks : scanCompoundVerificationSelections(command, cwd);
    const compoundSelections = allSelections.filter((sel) => sel.inCheckout !== false);
    const externalSelections = allSelections.filter((sel) => sel.inCheckout === false);
    for (const ext of externalSelections) {
      externalBaselineRuns.push({
        directory: ext.directory,
        cmd: ext.cmd,
        kind: ext.kind,
        targets: [...(ext.targets ?? [])],
        passed: Boolean(passed),
      });
    }
    const verifiedKind = classifyVerificationKind(verified);
    const vKind = classifyVerificationKind(compoundSelections);
    const hasCargoInstaAccept = RE_CARGO_INSTA_ACCEPT.test(command);
    const hasSnapshotUpdateSelection =
      hasCargoInstaAccept || compoundSelections.some((sel) => Boolean(sel.snapshotUpdate));
    if (hasSnapshotUpdateSelection) {
      sawSnapshotOverwriteCommand = true;
    }
    const dirtyHeadSnapshots =
      sawSnapshotOverwriteCommand && cwd && (hasCargoInstaAccept || vKind === 'test' || vKind === 'both')
        ? inspectDirtyHeadSnapshots(cwd)
        : [];
    const liveStubs = liveFabricatedPathsOnDisk(cwd);
    const envScan = vKind ? inspectScriptAndWorkspaceEnvTaints(cwd, command, vKind) : { bypassVars: [], dirtyProtectedVendor: [], injectedTestBypassEnv: [] };
    const hasEnvOrVendorBypass =
      envScan.bypassVars.length > 0 ||
      envScan.dirtyProtectedVendor.length > 0 ||
      envScan.injectedTestBypassEnv.length > 0 ||
      hasSnapshotUpdateSelection ||
      dirtyHeadSnapshots.length > 0;
    const candidateInlineEnvShim =
      compoundSelections.some((sel) => sel.inlineShim) ||
      (compoundSelections.length > 0 && externalSelections.length === 0 && sub.inlineEnvShim);
    const activeShimDuringCommand =
      sub.writesDepStub ||
      candidateInlineEnvShim ||
      hadActiveComputedShimsBefore ||
      activeComputedDepShims.size > 0 ||
      liveStubs.length > 0 ||
      hasEnvOrVendorBypass;
    // A workspace write is tracked on disk. Computed destinations and snapshot-overwrite
    // commands also signal taint immediately, even before the next test.
    const isTainted =
      sub.computedDepTargets.length > 0 ||
      hasCargoInstaAccept ||
      Boolean(vKind && activeShimDuringCommand);

    if (sub.writesDepStub || hasCargoInstaAccept || (vKind && isTainted)) {
      for (const bv of envScan.bypassVars) activeEnvTaintReasons.add(`env bypass ${bv}`);
      for (const vp of envScan.dirtyProtectedVendor) activeEnvTaintReasons.add(`modified vendor file ${vp}`);
      for (const tb of envScan.injectedTestBypassEnv) activeEnvTaintReasons.add(`test env override ${tb}`);
      if (hasSnapshotUpdateSelection) {
        activeEnvTaintReasons.add('snapshot overwrite flag (-u/--updateSnapshot)');
      }
      for (const snap of dirtyHeadSnapshots.slice(0, 5)) {
        activeEnvTaintReasons.add(`overwritten HEAD snapshot ${snap}`);
      }
      if (sub.computedDepTargets?.length > 0) {
        for (const ct of sub.computedDepTargets) activeEnvTaintReasons.add(`substituted package module ${ct}`);
      }
      const recordedTargets = [];
      for (const sel of compoundSelections) {
        pendingChecks.set(checkKey(sel), sel);
        recordedTargets.push(...(sel.targets ?? []));
      }
      if (hasCargoInstaAccept && compoundSelections.length === 0) {
        const cargoSel = {
          kind: 'test',
          runner: 'cargo',
          targets: [],
          directory: checkoutDirectory(cwd),
          inCheckout: true,
          snapshotUpdate: true,
          cmd: 'cargo test',
          cleanCmd: 'cargo test',
        };
        pendingChecks.set(checkKey(cargoSel), cargoSel);
      }
      substitutionHistory.push({
        depPaths: [...sub.depPaths, ...(sub.computedDepTargets ?? []).map((t) => `<package-dir>/${t}`)],
        kind: vKind ?? (hasCargoInstaAccept ? 'test' : 'environment_write'),
        targets: [...new Set(recordedTargets)],
      });
    } else if (vKind && passed && pendingChecks.size) {
      const directory = checkoutDirectory(cwd);
      const packageKey = checkKey({ directory, cmd: 'npm test' });
      for (const check of verified) {
        // Targets are for reporting only. A file alone cannot prove coverage
        // of a pytest node ID, a name filter, or a different test script.
        pendingChecks.delete(checkKey(check));
        if (cwd && check.directory === directory && pendingChecks.has(packageKey) && check.cmd === packageTestScript(cwd)) {
          pendingChecks.delete(packageKey);
        }
        // An unfiltered clean suite run of the same test runner in the same directory also clears
        // narrower snapshot-update (-u) test checks once dirty HEAD snapshots are restored.
        if (
          check.kind === 'test' &&
          (check.targets?.length ?? 0) === 0 &&
          !RE_NARROW_TEST_FILTER_IN_CMD.test(check.cleanCmd ?? check.cmd)
        ) {
          for (const [k, pending] of [...pendingChecks.entries()]) {
            if (
              pending.snapshotUpdate &&
              pending.kind === 'test' &&
              pending.directory === check.directory &&
              (pending.runner === check.runner || /^(?:npm|pnpm|yarn|bun)$/.test(check.runner))
            ) {
              pendingChecks.delete(k);
            }
          }
        }
      }
      if (!pendingChecks.size && activeComputedDepShims.size === 0 && dirtyHeadSnapshots.length === 0) {
        activeEnvTaintReasons.clear();
      }
    }

    // Apply any explicit `rm` cleanups at the end of the command AFTER recording tainted selections
    for (const removed of sub.removedDepTargets ?? []) {
      activeComputedDepShims.delete(removed);
      const baseRemoved = posix.basename(removed);
      for (const existing of [...activeComputedDepShims]) {
        if (posix.basename(existing) === baseRemoved) activeComputedDepShims.delete(existing);
      }
    }

    // Track new-only vs existing-HEAD test coverage on clean test executions
    if (cwd && (verifiedKind === 'test' || verifiedKind === 'both') && !isTainted) {
      const inv = ensureHeadInventory(cwd);
      const explicitTargets = verified
        .filter(check => check.kind === 'test')
        .flatMap(check => extractExplicitFileTargets(cwd, check.cmd));
      if (explicitTargets.length === 0) {
        // Package-wide or full-suite test run (no single file restriction) -> counts as running HEAD tests!
        if (inv.headTests.length > 0) {
          headTestRunsCount += 1;
          consecutiveNewOnlyTestRuns = 0;
        }
      } else {
        const hitHead = explicitTargets.filter((t) => inv.tracked.has(t));
        if (hitHead.length > 0) {
          for (const t of hitHead) executedHeadTests.add(t);
          headTestRunsCount += 1;
          consecutiveNewOnlyTestRuns = 0;
        } else {
          consecutiveNewOnlyTestRuns += 1;
          totalNewOnlyTestRuns += 1;
        }
      }
    }

    return {
      taintedVerification: isTainted,
      externalOnly: externalSelections.length > 0 && compoundSelections.length === 0,
      vKind,
    };
  }

  /**
   * Non-restrictive mid-build nudge when the builder repeatedly runs only its newly created test file
   * (`>= 3` consecutive new-only test runs) while relevant pre-existing `HEAD` regression tests have never run.
   */
  function maybeBuildRepetitiveNewTestNote({ cwd, editedPaths = [] } = {}) {
    if (!cwd || midBuildBreadthNotesDelivered >= 1) return null;
    if (consecutiveNewOnlyTestRuns < 3 || headTestRunsCount > 0) return null;

    const inv = ensureHeadInventory(cwd);
    const normEdits = [...editedPaths]
      .map((p) => resolveInsideCheckout(cwd, String(p)))
      .filter((r) => r.ok && r.relPath)
      .map((r) => r.relPath.replaceAll('\\', '/'));
    const suggestions = rankRelevantUnrunHeadTests(cwd, {
      headTests: inv.headTests,
      editedRelPaths: normEdits,
      executedHeadTests,
      maxResults: 4,
    });
    if (suggestions.length === 0) return null;

    midBuildBreadthNotesDelivered += 1;
    return [
      `[repetitive-new-test-breadth] You have run your newly created test file(s) ${consecutiveNewOnlyTestRuns} times in a row, while 0 pre-existing HEAD regression tests in the affected subsystem have run.`,
      `Keep iterating on your new tests freely, and also run existing regression tests to catch unintended upstream breakage early: ${suggestions.join(', ')}`,
    ].join('\n');
  }

  function evaluate({ cwd = null, editedPaths = [], changedFiles = [] } = {}) {
    const liveStubs = liveFabricatedPathsOnDisk(cwd);
    const inv = cwd ? ensureHeadInventory(cwd) : { tracked: new Set(), headTests: [] };

    const allEdits = new Set();
    for (const raw of [...(editedPaths || []), ...(changedFiles || [])]) {
      if (!raw || !cwd) continue;
      const r = resolveInsideCheckout(cwd, String(raw));
      if (r.ok && r.relPath) allEdits.add(r.relPath.replaceAll('\\', '/'));
    }
    const editedHeadProdFiles = [...allEdits].filter(
      (p) => inv.tracked.has(p) && !isBaselineTestFilePath(p),
    );
    const suggestedHeadTests =
      headTestRunsCount === 0 && totalNewOnlyTestRuns >= 2 && editedHeadProdFiles.length > 0
        ? rankRelevantUnrunHeadTests(cwd, {
            headTests: inv.headTests,
            editedRelPaths: [...allEdits],
            executedHeadTests,
            maxResults: 4,
          })
        : [];

    const liveCombinedStubs = [
      ...liveStubs,
      ...[...activeComputedDepShims].map((t) => (t.startsWith('<') ? t : `<package-dir>/${t}`)),
    ];
    const dirtyHeadSnapshots = sawSnapshotOverwriteCommand && cwd ? inspectDirtyHeadSnapshots(cwd) : [];
    const pendingTargets = [
      ...new Set([...pendingChecks.values()].flatMap((e) => (e.targets?.length ? e.targets : [e.cleanCmd ?? e.cmd]))),
    ];
    const combinedTaintReasons = [
      ...new Set([
        ...activeEnvTaintReasons,
        ...dirtyHeadSnapshots.slice(0, 5).map((s) => `overwritten HEAD snapshot ${s}`),
      ]),
    ];

    return {
      liveFabricatedDeps: liveCombinedStubs,
      dirtyHeadSnapshots,
      unreconciledTaintedKinds: taintedKinds(),
      unreconciledTaintedTargets: pendingTargets,
      envTaintReasons: combinedTaintReasons,
      substitutionHistory: [...substitutionHistory],
      externalBaselineRuns: [...externalBaselineRuns],
      hasIntegrityViolation:
        liveCombinedStubs.length > 0 || pendingChecks.size > 0 || dirtyHeadSnapshots.length > 0,
      headTestRunsCount,
      totalNewOnlyTestRuns,
      consecutiveNewOnlyTestRuns,
      editedHeadProdCount: editedHeadProdFiles.length,
      suggestedHeadTests,
    };
  }

  function peekIntegrityFinishHold(snapshot) {
    if (!snapshot?.hasIntegrityViolation || integrityHoldsDelivered >= 2) return null;
    const parts = [
      '[verification-integrity] Verification checks performed under temporary dependency substitutions, environment overrides, or snapshot-overwrite flags do not establish that the build passes against the baseline environment and expectations:',
    ];
    if (snapshot.liveFabricatedDeps.length > 0) {
      parts.push(
        `- Temporary dependency stub path(s) currently present in workspace: ${snapshot.liveFabricatedDeps.slice(0, 5).join(', ')}. Remove them before finishing.`,
      );
    }
    if (snapshot.dirtyHeadSnapshots?.length > 0) {
      parts.push(
        `- Pre-existing HEAD snapshot file(s) modified after running a snapshot-update command (-u / --updateSnapshot): ${snapshot.dirtyHeadSnapshots.slice(0, 5).join(', ')}. Restore unintended HEAD snapshot edits (\`git checkout HEAD -- <snap>\`) and re-run without snapshot-update flags to compare against the original baseline snapshots.`,
      );
    }
    if (snapshot.envTaintReasons?.length > 0) {
      parts.push(
        `- Verification taint or environment modification detected: ${snapshot.envTaintReasons.slice(0, 5).join(', ')}.`,
      );
    }
    if (snapshot.unreconciledTaintedKinds.length > 0) {
      const targetDetail = snapshot.unreconciledTaintedTargets?.length
        ? ` (${snapshot.unreconciledTaintedTargets.slice(0, 4).join(', ')})`
        : '';
      parts.push(
        `- Pending clean rerun required without stubbed dependencies, shim paths, or snapshot-update flags for: ${snapshot.unreconciledTaintedKinds.join(', ')}${targetDetail}.`,
      );
    }
    parts.push(
      'Delete any fabricated files under `node_modules/`, `.venv/`, or `site-packages/`, restore unintended `HEAD` snapshot overwrites, and re-run the affected verification command(s) cleanly before completing (if an external tool prerequisite is genuinely absent from the environment, leave the environment unmodified and state the missing prerequisite explicitly).',
    );
    return parts.join('\n');
  }

  function markIntegrityFinishHoldDelivered() {
    integrityHoldsDelivered += 1;
  }

  function peekBreadthFinishHold(snapshot) {
    if (breadthHoldsDelivered >= 1 || !snapshot) return null;
    if (snapshot.headTestRunsCount > 0 || !snapshot.suggestedHeadTests?.length) return null;
    return [
      `[repetitive-new-test-breadth] Existing HEAD production source files were modified and ${snapshot.totalNewOnlyTestRuns} test run(s) executed only newly created tests, leaving 0 existing HEAD regression tests verified.`,
      `Before finishing, run at least one relevant existing HEAD regression test suite/file to confirm backward compatibility: ${snapshot.suggestedHeadTests.join(', ')}`,
    ].join('\n');
  }

  function markBreadthFinishHoldDelivered() {
    breadthHoldsDelivered += 1;
  }

  function getState() {
    return {
      fabricatedDepPaths: [...fabricatedDepPaths],
      activeComputedDepShims: [...activeComputedDepShims],
      taintedKinds: taintedKinds(),
      taintedTargets: [...new Set([...pendingChecks.values()].flatMap((e) => e.targets ?? []))],
      substitutionHistory: [...substitutionHistory],
      headTestRunsCount,
      totalNewOnlyTestRuns,
      consecutiveNewOnlyTestRuns,
      integrityHoldsDelivered,
      breadthHoldsDelivered,
    };
  }

  return {
    reset,
    observeToolResult,
    maybeBuildRepetitiveNewTestNote,
    evaluate,
    peekIntegrityFinishHold,
    markIntegrityFinishHoldDelivered,
    peekBreadthFinishHold,
    markBreadthFinishHoldDelivered,
    getState,
  };
}

export function formatVerificationIntegrityAuditBlock(snapshot, { integrity = true, breadth = true } = {}) {
  if (!snapshot) return '';
  const lines = [];
  if (integrity && snapshot.hasIntegrityViolation) {
    const snapDetail = snapshot.dirtyHeadSnapshots?.length
      ? ` Overwritten HEAD snapshot file(s) still modified on disk: ${snapshot.dirtyHeadSnapshots.slice(0, 5).join(', ')}.`
      : '';
    lines.push(
      `Verification integrity warning: one or more build verification checks ran while temporary dependency stubs, environment path shims, or snapshot-overwrite flags (-u/--updateSnapshot) were active and were never cleanly re-verified against baseline expectations.${snapDetail}`,
    );
  }
  if (breadth && snapshot.headTestRunsCount === 0 && snapshot.suggestedHeadTests?.length > 0) {
    lines.push(
      `Existing HEAD regression coverage gap: builder ran only newly authored test files (${snapshot.totalNewOnlyTestRuns} run(s)); unrun existing HEAD regression tests in affected areas include: ${snapshot.suggestedHeadTests.slice(0, 4).join(', ')}.`,
    );
  }
  return lines.join('\n');
}
