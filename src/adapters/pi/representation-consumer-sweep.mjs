// Language-agnostic $0-LLM Raw-vs-Filtered Representation Consumer Sweep (`representation-consumer-sweep`).
//
// Targets OPA Microbenchmark 002 & 003 (`cmd/deps.go:140-145`) and validated across Go, TypeScript,
// Python, and Java in Wave 4A Study 8 (`PR #968`, 5/5 recall, 0/12 hard-negative FP, 100% fallback preservation):
// Detects raw representation fields/methods migrated via:
//   1. Direct replacement (`- x.Raw()` -> `+ x.Filtered()`),
//   2. Conditional fallback retention — multi-line `if / else` OR single-line ternary
//      (`store.layered ? store.effectiveItems() : store.rawItems()`), including qualified or
//      unqualified same-package domain helpers (`ReadPoliciesFromStoreExcluding(store)`), while
//      filtering out benign cache/error/env/logging fallbacks (`BENIGN_FALLBACK_CONDITION_RE`),
//   3. Lexical operation-scoped post-read transformation wrap (`consumerScopes` + `rawAccessorsFeedingTransform`:
//      `modules` populated from `b.ParsedModules(...)` and passed to a newly added `RewriteHidden*` /
//      `Effective*Rewrite` / `filterShadowed*` / `prune_shadowed*` helper in the SAME operation).
// Scans sibling production files per lexical operation (so a comment or a transform in a sibling
// function/method never hides an unaddressed raw read in another operation).
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'dist', 'build', 'out', 'target', '_build',
  'deps', 'vendor', 'third_party', '__pycache__', '.venv', 'venv', 'coverage',
]);
const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|rb|ex|exs|cs|kt|php)$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|handlers?|routes?|tools?|endpoints?|commands?|api|controllers?)\//i;
const GENERIC_CONSUMER_STEMS = new Set(['index', 'main', 'mod', 'lib', 'app', 'init', '__init__', 'handler', 'router']);
const SHADOW_WORD_RE =
  /^(?:shadow(?:ed|ing)?|overrid(?:e|es|den|ing)|layer(?:s|ed)?|masked|hidden|precedence|filtered|supersed(?:e|ed)|tombstone)$/i;

const DOMAIN_REPLACEMENT_CALL_RE =
  /^(?:Read|Load|Effective|Visible|Active|Filtered|Layered|Resolved|Merged|Compiled|Selected|Scoped|Shadow|Overlay|Rewrite|Filter|Prune|Mask|Exclude|Excluding)[A-Z_]|^(?:read|load|effective|visible|active|filtered|layered|resolved|merged|compiled|selected|scoped|overlay|rewrite|filter|prune|mask|exclude)[A-Z_]|(?:FromStore|Excluding|HiddenRule|Shadowed)/;

const POST_READ_TRANSFORM_CALL_RE =
  /^(?:Rewrite|Filter|Prune|Mask|Shadow|Overlay|ApplyLayer|StripHidden|Sanitize|Redact|Dedupe|ResolveEffective|FilterVisible|Effective\w*Rewrite)[A-Z_]|^(?:rewrite|filter|prune|mask|shadow|overlay|applyLayer|stripHidden|sanitize|redact|dedupe)[A-Z_]|(?:Rewrite|Shadowed|HiddenRule)/;

const DOMAIN_VIEW_PREFIX_HELPER_RE =
  /^(?:Effective|Layered|Visible|Active|Filtered|Merged|Resolved|Compiled|Scoped|Overlay)([A-Z][A-Za-z0-9_]{3,})$|^(?:effective|layered|visible|active|filtered|merged|resolved|compiled|scoped|overlay)([A-Z][A-Za-z0-9_]{3,})$/;

const GUARDED_VIEW_IDENT_RE =
  /\b(?:effective\w*|layered\w*|activeBundles\w*|visible\w*|hiddenRule\w*|shadow\w*|override\w*)\b/i;

const BENIGN_FALLBACK_CONDITION_RE =
  /\b(?:err\s*!=\s*nil|err\s*==\s*nil|cacheHit|cached|fromCache|inCache|hasCache|cfg\.|config\.|fallbackUrl|process\.env|os\.Getenv|LookupEnv|console\.(?:log|debug|info)|fmt\.Print|log\.(?:Print|Info|Debug)|logger\.(?:info|debug)|logging\.(?:info|debug)|System\.out\.print)\b/;

const CONSEQUENTIAL_SINK_RE =
  /\b(?:[Cc]ompile\w*|[Ee]val\w*|[Qq]uery\w*|[Bb]uild\w*|[Cc]heck\w*|[Rr]esolve\w*|[Ee]xecute\w*|[Vv]alidate\w*|[Rr]ender\w*|[Dd]eps\w*|[Aa]udit\w*|[Aa]nalyze\w*|[Dd]igest\w*|[Ll]int\w*)\b/;

const PURE_DEBUG_PRETTY_PRINT_PATH_RE =
  /(?:^|\/|[_-])(?:pretty[_-]?print|debug[_-]?dump|log[_-]?dump|format[_-]?debug)\b/i;

const PURE_DEBUG_LOG_LINE_RE =
  /\b(?:console\.(?:log|debug|info)|fmt\.Print|log\.(?:Print|Info|Debug)|logger\.(?:info|debug)|logging\.(?:info|debug)|System\.out\.print)\b/;

function tokenizeIdentifierWords(text) {
  return String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const IGNORE_ACCESSORS = new Set([
  'length', 'size', 'count', 'push', 'pop', 'shift', 'unshift', 'map', 'filter', 'reduce',
  'forEach', 'find', 'findIndex', 'some', 'every', 'includes', 'slice', 'splice', 'concat',
  'join', 'split', 'trim', 'replace', 'replaceAll', 'match', 'matchAll', 'test', 'exec',
  'toLowerCase', 'toUpperCase', 'toString', 'valueOf', 'get', 'set', 'has', 'add', 'clear',
  'delete', 'keys', 'values', 'entries', 'from', 'assign', 'freeze', 'clone', 'copy',
  'String', 'Error', 'Format', 'Println', 'Printf', 'Sprintf', 'Fprintf', 'Errorf',
  'Append', 'Copy', 'Clone', 'Equal', 'DeepEqual', 'Sort', 'Slice', 'Write', 'Read', 'Close',
  'append', 'extend', 'items', 'update', 'format', 'encode', 'decode', 'strip', 'lower', 'upper',
  'iter', 'into_iter', 'collect', 'unwrap', 'expect', 'is_some', 'is_none', 'is_ok', 'is_err', 'as_ref',
  'IsNotFound', 'TrimSpace', 'TrimPrefix', 'TrimSuffix', 'HasPrefix', 'HasSuffix', 'Contains',
  'Lock', 'Unlock', 'RLock', 'RUnlock', 'Done', 'Wait', 'Background', 'Context', 'Bytes', 'Reset',
  'error', 'Since', 'WriteHeader', 'GetEnv', 'Getenv', 'LookupEnv', 'stringify', 'parse',
  'span', 'Span', 'loc', 'Loc', 'start', 'end', 'cur_start', 'end_span', 'kind', 'Kind', 'node',
  'len', 'is_empty', 'as_str', 'as_bytes', 'as_slice', 'as_mut', 'cloned', 'copied',
  'insert', 'remove', 'entry', 'or_insert', 'or_insert_with', 'push_str', 'extend_from_slice',
  'fatal_error', 'error_at', 'advance', 'bump', 'bump_any', 'eat', 'at', 'peek', 'put',
]);

const SELF_RECEIVER_RE = /^(?:self|this|cls|super)$/i;

const CALL_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'switch', 'case', 'return', 'func', 'function', 'def', 'fn', 'catch', 'new', 'typeof', 'len', 'make', 'append', 'copy',
]);

const MAX_REPO_FILES = 1800;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function listRepositoryCodeFiles(cwd) {
  if (!cwd) return [];
  try {
    const trackedOut = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    const combined = new Set();
    for (const raw of `${trackedOut}\0${untrackedOut}`.split('\0')) {
      const rel = toPosix(raw.trim());
      if (!rel || !CODE_EXT_RE.test(rel)) continue;
      if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
      combined.add(rel);
      if (combined.size >= MAX_REPO_FILES) break;
    }
    if (combined.size > 0) return [...combined].sort();
  } catch {
    // Fallback to bounded directory walk below.
  }

  const out = [];
  const stack = [''];
  while (stack.length > 0 && out.length < MAX_REPO_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) {
          stack.push(relDir ? `${relDir}/${ent.name}` : ent.name);
        }
      } else if (ent.isFile() && CODE_EXT_RE.test(ent.name)) {
        out.push(relDir ? `${relDir}/${ent.name}` : ent.name);
        if (out.length >= MAX_REPO_FILES) break;
      }
    }
  }
  return out.sort();
}

function stripCodeCommentsAndStrings(line) {
  return String(line ?? '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, '""')
    .replace(/\/\/.*$/, '')
    .replace(/(?:^|\s)#.*$/, '');
}

// Keep the source scan lexical. A named function or method starts a new scope so a
// transform in a sibling operation cannot account for this operation's raw read.
function consumerScopes(source) {
  const namedFunction = /^\s*(?:(?:export|pub|async)\s+)*(?:func\s+(?:\([^)]+\)\s*)?|function\s+|def\s+|fn\s+)[A-Za-z_$]\w*\s*\(/;
  const arrowFunction = /^\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$]\w*\s*=\s*(?:async\s+)?\([^)]*\)\s*(?::[^;{}]+)?=>/;
  const method = /^\s*(?!(?:if|else|for|while|switch|catch|with|return)\b)(?:[\w<>[\],?]+\s+)*[A-Za-z_$]\w*\s*\([^)]*\)\s*(?::[^;{}]+)?\{/;
  const lines = String(source ?? '')
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
    .split(/\r?\n/)
    .map(stripCodeCommentsAndStrings);
  const scopes = [];
  let start = 0;
  for (let i = 1; i < lines.length; i += 1) {
    if (!namedFunction.test(lines[i]) && !arrowFunction.test(lines[i]) && !method.test(lines[i])) continue;
    scopes.push({ start, lines: lines.slice(start, i) });
    start = i;
  }
  scopes.push({ start, lines: lines.slice(start) });
  return scopes;
}

function transformCalls(source, extraKnownHelpers = null) {
  const calls = [];
  for (const match of String(source ?? '').matchAll(/(?:([A-Za-z_$][\w$]*)?\s*(?:\.|->)|(?<![.\w]))([A-Za-z_][A-Za-z0-9_]{3,})\s*\(([^)]*)\)/g)) {
    const [, receiver, fn, args] = match;
    if (receiver && SELF_RECEIVER_RE.test(receiver)) continue;
    if (CALL_KEYWORDS.has(fn) || IGNORE_ACCESSORS.has(fn)) continue;
    if (!POST_READ_TRANSFORM_CALL_RE.test(fn) && !extraKnownHelpers?.has(fn)) continue;
    const argVars = [...args.matchAll(/\b([a-z_][A-Za-z0-9_]*)\b/g)]
      .map((m) => m[1])
      .filter((v) => !CALL_KEYWORDS.has(v));
    calls.push({ fn, argVars, offset: match.index });
  }
  return calls;
}

function rawAccessorsFeedingTransform(source, argVars) {
  const accessors = new Set();
  for (const variable of argVars) {
    const name = escapeRegExp(variable);
    const input = new RegExp(
      `(?:\\b${name}\\s*:?=\\s*[^;\\n]*?(?:\\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\\s*\\(` +
        `|\\b(?:Copy|assign|extend|update)\\s*\\(\\s*${name}\\s*,\\s*[^)\\n]*?(?:\\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\\s*\\()`,
      'g',
    );
    for (const [read, assigned, copied] of String(source ?? '').matchAll(input)) {
      const receiver = /\b([A-Za-z_$][\w$]*)\s*(?:\.|->)\w+\s*\($/.exec(read)?.[1];
      if (receiver && SELF_RECEIVER_RE.test(receiver)) continue;
      accessors.add(assigned || copied);
    }
  }
  return accessors;
}

function extractExternalAccessorsOnLine(body) {
  const results = [];
  const assignMatch = /^\s*(?:(?:const|let|var|val|mut)\s+)?([A-Za-z_$][\w$]*)\s*(?::?=|\+=)\s*/.exec(body);
  const isReturn = /^\s*return\b/.test(body);
  const lhsSlot = assignMatch ? `var:${assignMatch[1]}` : isReturn ? 'return' : null;

  for (const m of body.matchAll(/([A-Za-z_$][\w$]*)?\s*(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})(\s*\()?/g)) {
    const recv = m[1] ?? null;
    const name = m[2];
    const isCall = Boolean(m[3]);
    if (IGNORE_ACCESSORS.has(name)) continue;
    if (recv && SELF_RECEIVER_RE.test(recv)) continue;
    results.push({ name, recv, lhsSlot, isCall });
  }
  return results;
}

function extractDomainOrMethodCalls(expr, definedSet) {
  const calls = [];
  for (const m of String(expr ?? '').matchAll(/([A-Za-z_$][\w$]*)?\s*(?:(?:\.|->)|(?<![.\w]))([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
    const recv = m[1] ?? null;
    const fn = m[2];
    if (recv && SELF_RECEIVER_RE.test(recv)) continue;
    if (CALL_KEYWORDS.has(fn) || IGNORE_ACCESSORS.has(fn) || definedSet.has(fn)) continue;
    calls.push(fn);
  }
  return calls;
}

export function detectMigratedRawAccessors({ cwd, baseRef = 'HEAD', diffText = null } = {}) {
  let diff = diffText;
  if (typeof diff !== 'string') {
    if (!cwd) return [];
    try {
      diff = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U8', baseRef || 'HEAD', '--'], {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
    } catch {
      return [];
    }
  }
  if (!diff.trim()) return [];

  const perFile = new Map();
  const newlyDefinedFuncs = new Map();
  let curFile = null;
  let curHunk = null;

  const flushHunk = () => {
    if (curFile && curHunk && perFile.has(curFile)) {
      perFile.get(curFile).hunks.push(curHunk);
    }
    curHunk = null;
  };

  for (const line of diff.split(/\r?\n/)) {
    const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (fm) {
      flushHunk();
      const rel = toPosix(fm[1].trim());
      if (rel && !isBaselineTestFilePath(rel) && CODE_EXT_RE.test(rel)) {
        curFile = rel;
        if (!perFile.has(curFile)) {
          perFile.set(curFile, {
            removed: new Set(),
            added: new Set(),
            addedMethodCalls: new Set(),
            addedUnqualifiedDomainCalls: new Set(),
            addedTransformCalls: [],
            defined: new Set(),
            hunks: [],
          });
        }
      } else {
        curFile = null;
      }
      continue;
    }
    if (!curFile || !perFile.has(curFile)) continue;
    if (line.startsWith('@@ ')) {
      flushHunk();
      const hdrMatch = /^@@[^@]*@@\s*(.*)$/.exec(line);
      curHunk = { header: hdrMatch?.[1] ?? '', lines: [] };
      continue;
    }
    const tag = line[0];
    if ((tag !== '+' && tag !== '-' && tag !== ' ') || line.startsWith('---') || line.startsWith('+++')) {
      continue;
    }
    const body = stripCodeCommentsAndStrings(line.slice(1));
    if (curHunk) curHunk.lines.push({ tag, body });
    if (!body.trim() || body.trim().startsWith('*') || body.trim().startsWith('/*')) continue;

    const info = perFile.get(curFile);
    if (tag === '+' || tag === ' ') {
      const defPatterns = [
        /\b(?:func\s+(?:\([^)]+\)\s*)?|(?:export\s+)?(?:async\s+)?function\s+|def\s+|(?:pub\s+)?(?:async\s+)?fn\s+)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g,
        /\b(?:public|private|protected)\s+(?:static\s+|final\s+)*[A-Za-z0-9_<>,[\]\s?]+\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g,
      ];
      for (const re of defPatterns) {
        for (const dm of body.matchAll(re)) {
          info.defined.add(dm[1]);
          if (tag === '+') {
            if (!newlyDefinedFuncs.has(dm[1])) newlyDefinedFuncs.set(dm[1], new Set());
            newlyDefinedFuncs.get(dm[1]).add(curFile);
          }
        }
      }
    }
    for (const { name } of extractExternalAccessorsOnLine(body)) {
      if (tag === '-') info.removed.add(name);
      else if (tag === '+') info.added.add(name);
    }
    if (tag === '+') {
      if (PURE_DEBUG_LOG_LINE_RE.test(body)) continue;
      for (const { name, isCall } of extractExternalAccessorsOnLine(body)) {
        if (isCall) info.addedMethodCalls.add(name);
      }
      for (const um of body.matchAll(/(?<![.\w])([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
        const fn = um[1];
        if (!CALL_KEYWORDS.has(fn) && !IGNORE_ACCESSORS.has(fn) && !info.defined.has(fn) && DOMAIN_REPLACEMENT_CALL_RE.test(fn)) {
          info.addedUnqualifiedDomainCalls.add(fn);
        }
      }
      info.addedTransformCalls.push(...transformCalls(body).filter((c) => !info.defined.has(c.fn)));
    }
  }
  flushHunk();

  const sitesByAccessor = new Map();
  const replacementByAccessor = new Map();
  const transformsByAccessor = new Map();
  const hasStrictElseBranchFallback = new Set();
  const hasGuardedReadReplacement = new Set();

  const matchingViewHelperForAccessor = (acc) => {
    const accLower = String(acc ?? '').toLowerCase();
    for (const fn of newlyDefinedFuncs.keys()) {
      const m = DOMAIN_VIEW_PREFIX_HELPER_RE.exec(fn);
      const stem = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
      if (stem && stem === accLower) return fn;
    }
    return null;
  };

  const recordMigrationSite = (
    acc,
    file,
    replacements,
    { strictElseFallback = false, guardedRead = false, transformFn = null } = {},
  ) => {
    if (!acc || IGNORE_ACCESSORS.has(acc)) return;
    if (!sitesByAccessor.has(acc)) sitesByAccessor.set(acc, new Set());
    sitesByAccessor.get(acc).add(file);
    if (strictElseFallback) hasStrictElseBranchFallback.add(acc);
    if (guardedRead) hasGuardedReadReplacement.add(acc);
    if (transformFn) {
      if (!transformsByAccessor.has(acc)) transformsByAccessor.set(acc, new Set());
      transformsByAccessor.get(acc).add(transformFn);
    }
    if (!replacementByAccessor.has(acc)) replacementByAccessor.set(acc, new Map());
    for (const rep of replacements) {
      const weight = DOMAIN_REPLACEMENT_CALL_RE.test(rep) ? 3 : 1;
      replacementByAccessor.get(acc).set(rep, (replacementByAccessor.get(acc).get(rep) || 0) + weight);
    }
  };

  for (const [file, info] of perFile.entries()) {
    const methodReplacements = [
      ...[...info.addedMethodCalls].filter((name) => !info.removed.has(name)),
      ...[...info.addedUnqualifiedDomainCalls].filter((name) => !info.removed.has(name)),
    ];

    // Shape 1: Local hunk edit-cluster direct replacement (never pairing file-wide sets across functions)
    for (const h of info.hunks) {
      let clusterRemoved = [];
      let clusterAdded = [];
      let clusterAddedUnqualCalls = [];
      let contextGap = 0;

      const flushCluster = () => {
        if (clusterRemoved.length > 0 && (clusterAdded.length > 0 || clusterAddedUnqualCalls.length > 0)) {
          for (const rem of clusterRemoved) {
            if (info.added.has(rem.name) || info.defined.has(rem.name)) continue;
            const localReps = [];
            for (const add of clusterAdded) {
              if (add.name === rem.name || info.removed.has(add.name) || info.defined.has(add.name)) continue;
              const sameRecv = Boolean(rem.recv && add.recv && rem.recv === add.recv);
              const sameSlot = Boolean(rem.lhsSlot && add.lhsSlot && rem.lhsSlot === add.lhsSlot);
              const bothCalls = rem.isCall && add.isCall;
              if (sameRecv || sameSlot || (bothCalls && DOMAIN_REPLACEMENT_CALL_RE.test(add.name))) {
                localReps.push(add.name);
              }
            }
            for (const uq of clusterAddedUnqualCalls) {
              if (uq.fn === rem.name || info.removed.has(uq.fn) || info.defined.has(uq.fn)) continue;
              const passesRecv = Boolean(rem.recv && uq.argsText.includes(rem.recv));
              const sameSlot = Boolean(rem.lhsSlot && uq.lhsSlot && rem.lhsSlot === uq.lhsSlot);
              if (passesRecv || sameSlot || DOMAIN_REPLACEMENT_CALL_RE.test(uq.fn)) {
                localReps.push(uq.fn);
              }
            }
            if (localReps.length > 0) {
              recordMigrationSite(rem.name, file, [...new Set(localReps)]);
            }
          }
        }
        clusterRemoved = [];
        clusterAdded = [];
        clusterAddedUnqualCalls = [];
        contextGap = 0;
      };

      for (const l of h.lines) {
        if (l.tag === ' ') {
          contextGap += 1;
          if (contextGap >= 2) flushCluster();
          continue;
        }
        contextGap = 0;
        if (l.tag === '-') {
          clusterRemoved.push(...extractExternalAccessorsOnLine(l.body));
        } else if (l.tag === '+' && !PURE_DEBUG_LOG_LINE_RE.test(l.body)) {
          clusterAdded.push(...extractExternalAccessorsOnLine(l.body));
          const assignMatch = /^\s*(?:(?:const|let|var|val|mut)\s+)?([A-Za-z_$][\w$]*)\s*(?::?=|\+=)\s*/.exec(l.body);
          const lhsSlot = assignMatch ? `var:${assignMatch[1]}` : /^\s*return\b/.test(l.body) ? 'return' : null;
          for (const um of l.body.matchAll(/(?<![.\w])([A-Za-z_][A-Za-z0-9_]{3,})\s*\(([^)]*)\)/g)) {
            const fn = um[1];
            if (!CALL_KEYWORDS.has(fn) && !IGNORE_ACCESSORS.has(fn) && !info.defined.has(fn) && DOMAIN_REPLACEMENT_CALL_RE.test(fn)) {
              clusterAddedUnqualCalls.push({ fn, argsText: um[2] ?? '', lhsSlot });
            }
          }
        }
      }
      flushCluster();
    }

    // Shape 2: Conditional fallback retention (multi-line `if / else` OR single-line ternary)
    const domainReps = methodReplacements.filter(
      (name) => DOMAIN_REPLACEMENT_CALL_RE.test(name) || newlyDefinedFuncs.has(name),
    );
    if (domainReps.length > 0) {
      for (const h of info.hunks) {
        const addedTextBlob = h.lines.filter((l) => l.tag === '+').map((l) => l.body).join('\n');
        if (BENIGN_FALLBACK_CONDITION_RE.test(addedTextBlob) && !DOMAIN_REPLACEMENT_CALL_RE.test(addedTextBlob)) {
          continue;
        }

        const hunkDomainReps = [];
        const removedMethodCalls = new Set();
        const addedIfBranchCalls = new Set();
        const addedFallbackBranchCalls = new Set();
        const contextCallsInsideModifiedGuard = new Set();

        let inElseOrFallbackIf = false;
        let fallbackBraceDepth = 0;
        let inBenignIf = false;
        let sawRemovedIfHeader = false;
        let openModifiedGuardDepth = 0;

        for (const l of h.lines) {
          const t = l.body.trim();
          if (!t) continue;
          if (l.tag === '-') {
            if (/^if\b.*\{\s*$/.test(t)) sawRemovedIfHeader = true;
            for (const { name, isCall } of extractExternalAccessorsOnLine(t)) {
              if (isCall && !info.defined.has(name)) removedMethodCalls.add(name);
            }
          } else if (l.tag === '+') {
            if (PURE_DEBUG_LOG_LINE_RE.test(t)) continue;

            const ternaryMatch = /^([^?]+)\?([^:]+):(.+)$/.exec(t);
            if (ternaryMatch) {
              const [, condExpr, thenExpr, elseExpr] = ternaryMatch;
              if (!BENIGN_FALLBACK_CONDITION_RE.test(condExpr)) {
                const inverted = /!\s*[A-Za-z_]/.test(condExpr);
                const primaryExpr = inverted ? elseExpr : thenExpr;
                const fallbackExpr = inverted ? thenExpr : elseExpr;
                for (const fn of extractDomainOrMethodCalls(primaryExpr, info.defined)) {
                  addedIfBranchCalls.add(fn);
                  if ((DOMAIN_REPLACEMENT_CALL_RE.test(fn) || newlyDefinedFuncs.has(fn)) && !info.removed.has(fn)) {
                    hunkDomainReps.push(fn);
                  }
                }
                for (const fn of extractDomainOrMethodCalls(fallbackExpr, info.defined)) {
                  addedFallbackBranchCalls.add(fn);
                }
                continue;
              }
            }

            if (/^(?:\}\s*)?catch\b|^if\b/.test(t) && (/^(?:\}\s*)?catch\b/.test(t) || BENIGN_FALLBACK_CONDITION_RE.test(t))) {
              inBenignIf = true;
              inElseOrFallbackIf = false;
              fallbackBraceDepth = 0;
            }
            if (inBenignIf) {
              if (/^\}/.test(t)) inBenignIf = false;
              continue;
            }

            for (const fn of extractDomainOrMethodCalls(t, info.defined)) {
              if ((DOMAIN_REPLACEMENT_CALL_RE.test(fn) || newlyDefinedFuncs.has(fn)) && !info.removed.has(fn)) {
                hunkDomainReps.push(fn);
              }
            }
            const startsElseOrFallback =
              (/^(?:\}\s*)?else\b|\belse\s*\{/.test(t) && !/\belse\s+if\s*\([^)]*(?:==|===)\s*(?:null|nil)\b/.test(t)) ||
              /^if\b.*(?:\blen\(\w+\)\s*==\s*0|!\s*(?:is[A-Z]|has[A-Z]|layered|active|visible|filtered|scoped)|(?:layers?|bundles?|overrides?|overlays?)\s*==\s*(?:nil|null|0)\b)/.test(t);
            if (startsElseOrFallback) {
              inElseOrFallbackIf = true;
              fallbackBraceDepth = 0;
              for (const ch of t.replace(/^\s*\}/, '')) {
                if (ch === '{') fallbackBraceDepth += 1;
                else if (ch === '}') fallbackBraceDepth = Math.max(0, fallbackBraceDepth - 1);
              }
            } else if (inElseOrFallbackIf) {
              for (const ch of t) {
                if (ch === '{') fallbackBraceDepth += 1;
                else if (ch === '}') {
                  fallbackBraceDepth = Math.max(0, fallbackBraceDepth - 1);
                  if (fallbackBraceDepth === 0) inElseOrFallbackIf = false;
                }
              }
            }
            if (sawRemovedIfHeader && /^if\b.*\{\s*$/.test(t)) {
              openModifiedGuardDepth = 1;
              sawRemovedIfHeader = false;
            } else if (openModifiedGuardDepth > 0) {
              for (const ch of t) {
                if (ch === '{') openModifiedGuardDepth += 1;
                else if (ch === '}') openModifiedGuardDepth = Math.max(0, openModifiedGuardDepth - 1);
              }
            }
            for (const { name, isCall } of extractExternalAccessorsOnLine(t)) {
              if (!isCall || info.defined.has(name)) continue;
              if (inElseOrFallbackIf) addedFallbackBranchCalls.add(name);
              else addedIfBranchCalls.add(name);
            }
          } else if (l.tag === ' ') {
            inElseOrFallbackIf = false;
            inBenignIf = false;
            if (openModifiedGuardDepth > 0) {
              for (const { name, isCall } of extractExternalAccessorsOnLine(t)) {
                if (isCall && !info.defined.has(name)) {
                  contextCallsInsideModifiedGuard.add(name);
                }
              }
              for (const ch of t) {
                if (ch === '{') openModifiedGuardDepth += 1;
                else if (ch === '}') openModifiedGuardDepth = Math.max(0, openModifiedGuardDepth - 1);
              }
            }
          }
        }

        const repsToUse = hunkDomainReps.length > 0 ? hunkDomainReps : domainReps;
        for (const acc of removedMethodCalls) {
          if (addedFallbackBranchCalls.has(acc) && !addedIfBranchCalls.has(acc) && !repsToUse.includes(acc)) {
            recordMigrationSite(acc, file, repsToUse, { strictElseFallback: true });
          }
        }
        for (const acc of contextCallsInsideModifiedGuard) {
          if (!repsToUse.includes(acc)) {
            recordMigrationSite(acc, file, repsToUse, { strictElseFallback: false });
          }
        }
      }
    }

    // Shape 4: Guarded iteration replacement (`- maps.Copy(dst, b.ParsedModules(p))` -> `+ for id := range b.ParsedModules(p) { if ... effective/active ... }`, OPA 004 pattern)
    for (const h of info.hunks) {
      const removedDirectReads = new Set();
      const addedLoopReads = new Set();
      let hunkHasGuardedViewCheck = false;
      const hunkViewCalls = [];

      for (const l of h.lines) {
        const t = l.body.trim();
        if (!t) continue;
        if (l.tag === '-') {
          if (/^(?:for\b|while\b)|\.filter\s*\(/.test(t)) continue;
          for (const { name, isCall } of extractExternalAccessorsOnLine(t)) {
            if (isCall && !info.defined.has(name)) removedDirectReads.add(name);
          }
        } else if (l.tag === '+' && !PURE_DEBUG_LOG_LINE_RE.test(t)) {
          if (/^(?:for\b|\bfor\s*\()|\brange\b|\.filter\s*\(/.test(t)) {
            for (const { name, isCall } of extractExternalAccessorsOnLine(t)) {
              if (isCall && !info.defined.has(name)) addedLoopReads.add(name);
            }
          }
          if (/^if\b|\bcontinue\b|\.filter\s*\(/.test(t) && (GUARDED_VIEW_IDENT_RE.test(t) || DOMAIN_REPLACEMENT_CALL_RE.test(t))) {
            hunkHasGuardedViewCheck = true;
          }
          if (GUARDED_VIEW_IDENT_RE.test(t)) {
            for (const m of t.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{5,})\b/g)) {
              if (GUARDED_VIEW_IDENT_RE.test(m[1]) && !CALL_KEYWORDS.has(m[1])) {
                hunkViewCalls.push(m[1]);
              }
            }
          }
        }
      }

      if (hunkHasGuardedViewCheck) {
        for (const acc of removedDirectReads) {
          if (!addedLoopReads.has(acc)) continue;
          const prefixHelper = matchingViewHelperForAccessor(acc);
          const candidateReps = [
            ...(prefixHelper ? [prefixHelper] : []),
            ...domainReps.filter((r) => r !== acc),
            ...hunkViewCalls.filter((v) => v !== acc).slice(0, 2),
          ];
          if (candidateReps.length > 0) {
            recordMigrationSite(acc, file, [...new Set(candidateReps)], { guardedRead: true });
          }
        }
      }
    }

    // Shape 3: Lexical operation-scoped post-read transformation wrap
    if (info.addedTransformCalls.length > 0) {
      const domainTransformHelpers = new Set(
        [...newlyDefinedFuncs.keys()].filter((fn) => POST_READ_TRANSFORM_CALL_RE.test(fn)),
      );
      const sourceWindow =
        (cwd ? readAuditSource(cwd, file) : null) ??
        info.hunks.map((h) => h.lines.filter((l) => l.tag !== '-').map((l) => l.body).join('\n')).join('\n');
      if (sourceWindow) {
        for (const { lines } of consumerScopes(sourceWindow)) {
          const source = lines.join('\n');
          for (const { fn, argVars, offset } of transformCalls(source, domainTransformHelpers)) {
            if (
              !info.addedTransformCalls.some(
                (call) => call.fn === fn && argVars.some((variable) => call.argVars.includes(variable)),
              )
            ) {
              continue;
            }
            for (const acc of rawAccessorsFeedingTransform(source.slice(0, offset), argVars)) {
              if (!IGNORE_ACCESSORS.has(acc) && !info.defined.has(acc) && acc !== fn) {
                const nonSelfReps = domainReps.filter((r) => r !== acc);
                recordMigrationSite(acc, file, nonSelfReps.length > 0 ? nonSelfReps : [fn], { transformFn: fn });
              }
            }
          }
        }
      }
    }
  }

  const migrated = [];
  for (const [rawAccessor, files] of sitesByAccessor.entries()) {
    const reps = [...(replacementByAccessor.get(rawAccessor)?.entries() || [])]
      .filter(([rep]) => rep !== rawAccessor)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const transformList = [...(transformsByAccessor.get(rawAccessor) || [])].sort();
    if (reps.length === 0 && transformList.length === 0) continue;
    const prefixViewHelper = matchingViewHelperForAccessor(rawAccessor);
    const helperDefinedElsewhere =
      (hasStrictElseBranchFallback.has(rawAccessor) || hasGuardedReadReplacement.has(rawAccessor)) &&
      (Boolean(
        prefixViewHelper &&
          newlyDefinedFuncs.get(prefixViewHelper) &&
          [...newlyDefinedFuncs.get(prefixViewHelper)].some((df) => !files.has(df)),
      ) ||
        reps.some(([rep]) => {
          if (!DOMAIN_REPLACEMENT_CALL_RE.test(rep)) return false;
          const defFiles = newlyDefinedFuncs.get(rep);
          return defFiles && [...defFiles].some((df) => !files.has(df));
        }));
    if (files.size < 2 && !(files.size === 1 && helperDefinedElsewhere)) continue;

    migrated.push({
      rawAccessor,
      replacementAccessor: reps[0]?.[0] ?? null,
      transformAccessors: transformList,
      migratedFiles: [...files].sort(),
    });
  }
  return migrated.sort(
    (a, b) => b.migratedFiles.length - a.migratedFiles.length || a.rawAccessor.localeCompare(b.rawAccessor),
  );
}

function declaresAccessorMethod(sourceText, accessor) {
  const esc = escapeRegExp(accessor);
  const defRe = new RegExp(
    `(?:^|\\n)[ \\t]*(?:` +
      `func[ \\t]+\\([^)]+\\)[ \\t]*${esc}\\b|` +
      `def[ \\t]+${esc}\\s*\\(|` +
      `(?:pub(?:\\([^)]*\\))?[ \\t]+)?(?:async[ \\t]+)?fn[ \\t]+${esc}\\b|` +
      `(?:public|protected|private)?[ \\t]*(?:static[ \\t]+|final[ \\t]+|synchronized[ \\t]+)*[\\w<>\\[\\], ?]+[ \\t]+${esc}\\s*\\(|` +
      `(?:async[ \\t]+|get[ \\t]+)?${esc}\\s*\\([^)]*\\)\\s*\\{` +
      `)`,
  );
  return defRe.test(sourceText);
}

function hasDistinguishingTestForConsumer(consumerPath, testEntries) {
  const base = posix.basename(consumerPath).replace(/\.[^.]+$/, '');
  const dir = posix.dirname(consumerPath);
  const parentSeg = dir !== '.' ? posix.basename(dir) : '';
  const specificStem = base.length >= 3 && !GENERIC_CONSUMER_STEMS.has(base.toLowerCase());
  const target = tokenizeIdentifierWords(specificStem ? base : parentSeg.length >= 3 ? parentSeg : '');

  for (const tf of testEntries) {
    if (target.length) {
      if (tf.words.some((_, i) => target.every((word, j) => tf.words[i + j] === word))) {
        return { covered: true, testFile: tf.path };
      }
    } else if (dir !== '.' && tf.path.startsWith(`${dir}/`)) {
      return { covered: true, testFile: tf.path };
    }
  }
  return { covered: false, testFile: null };
}

export function analyzeRepresentationConsumerSweep({
  cwd = null,
  baseRef = 'HEAD',
  ruledOutPaths = [],
  diffText = null,
  filesOverride = null,
} = {}) {
  const empty = {
    triggered: false,
    reason: 'no_cwd',
    migrated: [],
    unmigratedConsumers: [],
    bullets: [],
  };
  if (!cwd && !filesOverride) return empty;

  const migrated = detectMigratedRawAccessors({ cwd, baseRef, diffText });
  if (migrated.length === 0) {
    return { ...empty, reason: 'no_migrated_accessors' };
  }

  const ruledOut = new Set();
  for (const raw of Array.isArray(ruledOutPaths) ? ruledOutPaths : []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const res = cwd ? resolveInsideCheckout(cwd, raw.trim()) : { ok: false };
    if (res.ok && res.relPath) ruledOut.add(toPosix(res.relPath));
    else ruledOut.add(toPosix(raw.trim()));
  }

  const allFiles = filesOverride ? Object.keys(filesOverride).map(toPosix).sort() : listRepositoryCodeFiles(cwd);
  const readSource = filesOverride
    ? (rel) => (Object.hasOwn(filesOverride, rel) ? String(filesOverride[rel] ?? '') : null)
    : (rel) => readAuditSource(cwd, rel);

  const prodFiles = [];
  const testEntries = [];
  for (const rel of allFiles) {
    if (isBaselineTestFilePath(rel)) {
      const text = readSource(rel);
      if (!text) continue;
      const words = tokenizeIdentifierWords(posix.basename(rel) + ' ' + text);
      if (words.some((w) => SHADOW_WORD_RE.test(w))) testEntries.push({ path: rel, words });
    } else {
      prodFiles.push(rel);
    }
  }

  const unmigratedConsumers = [];
  const seenConsumerKey = new Set();

  for (const m of migrated.slice(0, 4)) {
    const accRe = new RegExp(`(?:\\.|->)${escapeRegExp(m.rawAccessor)}\\b`);
    const replacement = m.replacementAccessor;
    const transforms = new Set(m.transformAccessors);
    const repRe =
      replacement && !transforms.has(replacement)
        ? new RegExp(`(?:\\.|->)${escapeRegExp(replacement)}\\b|\\b${escapeRegExp(replacement)}\\s*\\(`)
        : null;

    for (const rel of prodFiles) {
      if (m.migratedFiles.includes(rel) || ruledOut.has(rel)) continue;
      const body = readSource(rel);
      if (!body || !accRe.test(body)) continue;
      if (declaresAccessorMethod(body, m.rawAccessor)) continue;

      let hitLine = 0;
      for (const { start, lines } of consumerScopes(body)) {
        const rawLine = lines.findIndex((line) => accRe.test(line));
        if (rawLine < 0) continue;
        const source = lines.join('\n');
        const localGuardWindow = lines.slice(Math.max(0, rawLine - 2), Math.min(lines.length, rawLine + 6)).join('\n');
        const isGuardedLoopRead =
          /(?:^|\n)\s*for\b[^\n]*|\brange\b|\.filter\s*\(/.test(lines[rawLine]) &&
          /\bif\b|\.filter\s*\(/.test(localGuardWindow) &&
          GUARDED_VIEW_IDENT_RE.test(localGuardWindow);
        if (
          isGuardedLoopRead ||
          repRe?.test(source) ||
          transformCalls(source, transforms).some(
            ({ fn, argVars, offset }) =>
              transforms.has(fn) && rawAccessorsFeedingTransform(source.slice(0, offset), argVars).has(m.rawAccessor),
          )
        ) {
          continue;
        }
        hitLine = start + rawLine + 1;
        break;
      }
      if (hitLine === 0) continue;

      const lines = body.split(/\r?\n/);
      const isEntrypoint = ENTRYPOINT_DIR_RE.test(rel);
      const windowText = lines.slice(Math.max(0, hitLine - 6), Math.min(lines.length, hitLine + 24)).join('\n');
      const feedsConsequentialSink = CONSEQUENTIAL_SINK_RE.test(windowText);
      if (
        !isEntrypoint &&
        !feedsConsequentialSink &&
        (PURE_DEBUG_PRETTY_PRINT_PATH_RE.test(rel) || PURE_DEBUG_LOG_LINE_RE.test(windowText))
      ) {
        continue;
      }

      if (hasDistinguishingTestForConsumer(rel, testEntries).covered) continue;

      const key = `${rel}::${m.rawAccessor}`;
      if (seenConsumerKey.has(key)) continue;
      seenConsumerKey.add(key);

      unmigratedConsumers.push({
        path: rel,
        line: hitLine,
        rawAccessor: m.rawAccessor,
        replacementAccessor: m.replacementAccessor,
        isEntrypoint,
        feedsConsequentialSink,
        migratedCount: m.migratedFiles.length,
      });
    }
  }

  if (unmigratedConsumers.length === 0) {
    return { ...empty, reason: 'all_consumers_addressed_or_tested', migrated };
  }

  unmigratedConsumers.sort((a, b) => {
    if (a.isEntrypoint !== b.isEntrypoint) return b.isEntrypoint ? 1 : -1;
    if (a.feedsConsequentialSink !== b.feedsConsequentialSink) return b.feedsConsequentialSink ? 1 : -1;
    if (a.migratedCount !== b.migratedCount) return b.migratedCount - a.migratedCount;
    return a.path.localeCompare(b.path);
  });

  const bullets = unmigratedConsumers.slice(0, 2).map((c) => {
    const rep = c.replacementAccessor ? ` (siblings use \`${c.replacementAccessor}\` on filtered/layered paths)` : '';
    return `- Direct raw-representation consumer \`${c.path}:${c.line}\` still reads \`.${c.rawAccessor}\`${rep} with no distinguishing shadowed/layered test. Check <spec> whether this operation and migrated siblings must observe the same effective input on a shadowed/overridden case (keep legitimate non-layered fallbacks intact where <spec> requires them).`;
  });

  return {
    triggered: true,
    reason: 'unmigrated_direct_consumers',
    migrated,
    unmigratedConsumers,
    bullets,
  };
}

export function createRepresentationConsumerTracker() {
  let firstGreenNotesDelivered = 0;
  let lastDecision = null;

  function reset() {
    firstGreenNotesDelivered = 0;
    lastDecision = null;
  }

  function peekFirstGreenBullets(analysis) {
    if (analysis) {
      lastDecision = {
        triggered: Boolean(analysis.triggered),
        reason: analysis.reason ?? null,
        migratedAccessors: (analysis.migrated || []).slice(0, 4).map((m) => m.rawAccessor),
        candidateConsumers: (analysis.unmigratedConsumers || []).slice(0, 4).map((c) => `${c.path}:${c.line}`),
      };
    }
    if (firstGreenNotesDelivered >= 1 || !analysis?.triggered) return [];
    return analysis.bullets.slice(0, 2);
  }

  function markFirstGreenNoteDelivered() {
    firstGreenNotesDelivered += 1;
  }

  function maybeBuildFirstGreenNote(analysis) {
    const bullets = peekFirstGreenBullets(analysis);
    if (bullets.length === 0) return null;
    markFirstGreenNoteDelivered();
    return [
      '[representation-consumer-sweep] Sibling entrypoints still consume an unmigrated raw representation:',
      ...bullets,
    ].join('\n');
  }

  function getState() {
    return { firstGreenNotesDelivered, lastDecision };
  }

  return {
    reset,
    peekFirstGreenBullets,
    markFirstGreenNoteDelivered,
    maybeBuildFirstGreenNote,
    getState,
  };
}

export function formatRepresentationConsumerAuditBlock(analysis) {
  if (!analysis?.triggered || !Array.isArray(analysis.unmigratedConsumers) || analysis.unmigratedConsumers.length === 0) {
    return '';
  }
  const lines = [
    'Unmigrated direct raw-representation consumers detected across the repository (a passing package test run alone does not prove sibling public operations observe the same effective input on shadowed/overridden data — verify against <spec> without demanding removal of legitimate non-layered fallbacks):',
  ];
  for (const c of analysis.unmigratedConsumers.slice(0, 4)) {
    const rep = c.replacementAccessor ? ` while ${c.migratedCount} sibling file(s) migrated to .${c.replacementAccessor}` : '';
    lines.push(`- ${c.path}:${c.line} still reads .${c.rawAccessor}${rep}`);
  }
  return lines.join('\n');
}
