// Language-agnostic $0-LLM Raw-vs-Filtered Representation Consumer Sweep (`representation-consumer-sweep`).
//
// Targets OPA Microbenchmark 002 & 003 (`cmd/deps.go:140-145`): when production files migrate off or
// conditionally wrap/transform a raw representation field/method (e.g. `.ParsedModules(`, `.RawModules(`,
// `.rawEntries`) toward a filtered/effective representation — including non-destructive migrations that
// retain the raw read in an `else` / non-layered fallback branch (`v1/tester/runner.go`) or apply a
// post-read transformation (`RewriteHiddenRuleRefsInModules` in `v1/repl/repl.go`) — scans sibling
// production files (prioritizing `cmd/`, `cli/`, `handlers/`, `routes/`, `tools/` entrypoints) for
// untouched direct consumers lacking a distinguishing shadowed/layered test.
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
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|handlers?|routes?|tools?|endpoints?|commands?)\//i;
const GENERIC_CONSUMER_STEMS = new Set(['index', 'main', 'mod', 'lib', 'app', 'init', '__init__', 'handler', 'router']);
const SHADOW_WORD_RE =
  /^(?:shadow(?:ed|ing)?|overrid(?:e|es|den|ing)|layer(?:s|ed)?|masked|hidden|precedence|filtered|supersed(?:e|ed)|tombstone)$/i;

const DOMAIN_REPLACEMENT_CALL_RE =
  /^(?:Read|Load|Effective|Visible|Active|Filtered|Layered|Resolved|Merged|Compiled|Selected|Scoped|Shadow)[A-Z_]|^(?:read|load|effective|visible|active|filtered|layered|resolved|merged|compiled|selected|scoped)[A-Z_]/;

const POST_READ_TRANSFORM_CALL_RE =
  /^(?:Rewrite|Filter|Prune|Mask|Shadow|Overlay|ApplyLayer|StripHidden|Sanitize|Dedupe|ResolveEffective|FilterVisible)[A-Z_]|^(?:rewrite|filter|prune|mask|shadow|overlay|applyLayer|stripHidden|sanitize|dedupe)[A-Z_]/;

const CONSEQUENTIAL_SINK_RE =
  /\b(?:[Cc]ompile\w*|[Ee]val\w*|[Qq]uery\w*|[Bb]uild\w*|[Cc]heck\w*|[Rr]esolve\w*|[Ee]xecute\w*|[Vv]alidate\w*|[Rr]ender\w*|[Dd]eps\w*)\b/;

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
  'error', 'Since', 'WriteHeader',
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

/**
 * Parse `git diff -U8 <baseRef>` per production file to detect raw accessors/methods migrated via:
 * 1. Direct replacement (`- x.Raw()` -> `+ x.Effective()`),
 * 2. Conditional fallback retention (`if layered { ReadFromStore(...) } else { b.ParsedModules(...) }`
 *    or `- if cond {` -> `+ if cond && !layeredActive { ... b.ParsedModules(...) }`),
 * 3. Post-read transformation wrap (`modules` populated from `b.ParsedModules(...)` and passed to a
 *    newly added `RewriteHidden*` / `Filter*` transformation call in the same function).
 */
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
  const newlyDefinedFuncs = new Map(); // fnName -> Set<relPath>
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
      for (const dm of body.matchAll(
        /\b(?:func\s+(?:\([^)]+\)\s*)?|function\s+|def\s+|fn\s+)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g,
      )) {
        info.defined.add(dm[1]);
        if (tag === '+') {
          if (!newlyDefinedFuncs.has(dm[1])) newlyDefinedFuncs.set(dm[1], new Set());
          newlyDefinedFuncs.get(dm[1]).add(curFile);
        }
      }
    }
    for (const m of body.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
      if (IGNORE_ACCESSORS.has(m[1])) continue;
      if (tag === '-') info.removed.add(m[1]);
      else if (tag === '+') info.added.add(m[1]);
    }
    if (tag === '+') {
      for (const cm of body.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
        if (!IGNORE_ACCESSORS.has(cm[1])) info.addedMethodCalls.add(cm[1]);
      }
      for (const tm of body.matchAll(/(?:(?:\.|->)|(?<![.\w]))([A-Za-z_][A-Za-z0-9_]{3,})\s*\(([^)]*)\)/g)) {
        if (POST_READ_TRANSFORM_CALL_RE.test(tm[1])) {
          const argVars = [...tm[2].matchAll(/\b([a-z_][A-Za-z0-9_]{2,})\b/g)].map((a) => a[1]);
          info.addedTransformCalls.push({ fn: tm[1], argVars });
        }
      }
    }
  }
  flushHunk();

  const sitesByAccessor = new Map();
  const replacementByAccessor = new Map();
  const transformsByAccessor = new Map();
  const hasStrictElseBranchFallback = new Set();

  const recordMigrationSite = (acc, file, replacements, { strictElseFallback = false, transformFn = null } = {}) => {
    if (!sitesByAccessor.has(acc)) sitesByAccessor.set(acc, new Set());
    sitesByAccessor.get(acc).add(file);
    if (strictElseFallback) hasStrictElseBranchFallback.add(acc);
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
    // In s.Bundle.ParsedModules() -> s.Bundle.EffectiveModules(), Bundle is unchanged.
    const replacements = [...info.added].filter((name) => !info.removed.has(name));
    const methodReplacements = [...info.addedMethodCalls].filter((name) => !info.removed.has(name));
    const preferredReplacements = methodReplacements.length > 0 ? methodReplacements : replacements;

    // Shape 1: Direct replacement (raw accessor removed from file completely)
    if (preferredReplacements.length > 0) {
      for (const acc of info.removed) {
        if (info.added.has(acc) || info.defined.has(acc)) continue;
        recordMigrationSite(acc, file, preferredReplacements);
      }
    }

    // Shape 2: Conditional fallback retention of a method call alongside a new domain read/filter call
    const domainReps = methodReplacements.filter((name) => DOMAIN_REPLACEMENT_CALL_RE.test(name));
    if (domainReps.length > 0) {
      for (const h of info.hunks) {
        const hunkDomainReps = [];
        const removedMethodCalls = new Set();
        const addedIfBranchCalls = new Set();
        const addedFallbackBranchCalls = new Set();
        const contextCallsInsideModifiedGuard = new Set();

        let inElseOrFallbackIf = false;
        let sawRemovedIfHeader = false;
        let openModifiedGuardDepth = 0;

        for (const l of h.lines) {
          const t = l.body.trim();
          if (!t) continue;
          if (l.tag === '-') {
            if (/^if\b.*\{\s*$/.test(t)) sawRemovedIfHeader = true;
            for (const m of t.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
              if (!IGNORE_ACCESSORS.has(m[1]) && !info.defined.has(m[1])) removedMethodCalls.add(m[1]);
            }
          } else if (l.tag === '+') {
            for (const m of t.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
              if (DOMAIN_REPLACEMENT_CALL_RE.test(m[1]) && !info.removed.has(m[1])) {
                hunkDomainReps.push(m[1]);
              }
            }
            if (
              /^\}\s*else\b|\belse\s*\{/.test(t) ||
              /^if\b.*(?:\blen\(\w+\)\s*==\s*0|!\s*layered|!\s*has[A-Z]|==\s*0\b|==\s*nil\b|===\s*0\b)/.test(t)
            ) {
              inElseOrFallbackIf = true;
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
            for (const m of t.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
              if (IGNORE_ACCESSORS.has(m[1]) || info.defined.has(m[1])) continue;
              if (inElseOrFallbackIf) addedFallbackBranchCalls.add(m[1]);
              else addedIfBranchCalls.add(m[1]);
            }
          } else if (l.tag === ' ') {
            inElseOrFallbackIf = false;
            if (openModifiedGuardDepth > 0) {
              for (const m of t.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
                if (!IGNORE_ACCESSORS.has(m[1]) && !info.defined.has(m[1])) {
                  contextCallsInsideModifiedGuard.add(m[1]);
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
        // 2a: Removed method call re-added strictly inside the `else` / fallback branch
        for (const acc of removedMethodCalls) {
          if (addedFallbackBranchCalls.has(acc) && !addedIfBranchCalls.has(acc) && !repsToUse.includes(acc)) {
            recordMigrationSite(acc, file, repsToUse, { strictElseFallback: true });
          }
        }
        // 2b: Unchanged context method call newly guarded by a modified `if` condition (`&& !layeredActive`)
        for (const acc of contextCallsInsideModifiedGuard) {
          if (!repsToUse.includes(acc)) {
            recordMigrationSite(acc, file, repsToUse, { strictElseFallback: false });
          }
        }
      }
    }

    // Shape 3: Post-read transformation wrap in the same function/file (`modules` populated by `.Raw(`
    // and passed into a newly added `RewriteHidden*` / `Filter*` call).
    if (info.addedTransformCalls.length > 0) {
      const sourceWindow =
        (cwd ? readAuditSource(cwd, file) : null) ??
        info.hunks.map((h) => h.lines.filter((l) => l.tag !== '-').map((l) => l.body).join('\n')).join('\n');
      if (sourceWindow) {
        for (const { fn, argVars } of info.addedTransformCalls) {
          for (const v of argVars) {
            if (v.length < 3) continue;
            const escV = escapeRegExp(v);
            // Match `v := obj.Raw(...)`, `v = obj.Raw(...)`, or `Copy(v, obj.Raw(...))` / `Object.assign(v, obj.Raw(...))`
            const assignOrCopyRe = new RegExp(
              `(?:\\b${escV}\\s*:?=\\s*[^;\\n]*?(?:\\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\\s*\\(|\\b(?:Copy|assign|extend|update)\\s*\\(\\s*${escV}\\s*,\\s*[^)\\n]*?(?:\\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\\s*\\()`,
              'g',
            );
            for (const am of sourceWindow.matchAll(assignOrCopyRe)) {
              const acc = am[1] || am[2];
              if (acc && !IGNORE_ACCESSORS.has(acc) && !info.defined.has(acc) && acc !== fn) {
                recordMigrationSite(acc, file, domainReps.length > 0 ? domainReps : [fn], {
                  strictElseFallback: false,
                  transformFn: fn,
                });
              }
            }
          }
        }
      }
    }
  }

  const migrated = [];
  for (const [rawAccessor, files] of sitesByAccessor.entries()) {
    const reps = [...(replacementByAccessor.get(rawAccessor)?.entries() || [])].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const helperDefinedElsewhere =
      hasStrictElseBranchFallback.has(rawAccessor) &&
      reps.some(([rep]) => {
        const defFiles = newlyDefinedFuncs.get(rep);
        return defFiles && [...defFiles].some((df) => !files.has(df));
      });
    if (files.size < 2 && !(files.size === 1 && helperDefinedElsewhere)) continue;

    migrated.push({
      rawAccessor,
      replacementAccessor: reps[0]?.[0] ?? null,
      transformAccessors: [...(transformsByAccessor.get(rawAccessor) || [])].sort(),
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
} = {}) {
  const empty = {
    triggered: false,
    reason: 'no_cwd',
    migrated: [],
    unmigratedConsumers: [],
    bullets: [],
  };
  if (!cwd) return empty;

  const migrated = detectMigratedRawAccessors({ cwd, baseRef, diffText });
  if (migrated.length === 0) {
    return { ...empty, reason: 'no_migrated_accessors' };
  }

  const ruledOut = new Set();
  for (const raw of Array.isArray(ruledOutPaths) ? ruledOutPaths : []) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const res = resolveInsideCheckout(cwd, raw.trim());
    if (res.ok && res.relPath) ruledOut.add(toPosix(res.relPath));
    else ruledOut.add(toPosix(raw.trim()));
  }

  const allFiles = listRepositoryCodeFiles(cwd);
  const prodFiles = [];
  const testEntries = [];
  for (const rel of allFiles) {
    if (isBaselineTestFilePath(rel)) {
      const text = readAuditSource(cwd, rel);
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
    const addressedTokens = [m.replacementAccessor, ...(m.transformAccessors || [])].filter(Boolean);
    const addressedRe =
      addressedTokens.length > 0
        ? new RegExp(`(?:\\.|->|\\b)(?:${addressedTokens.map(escapeRegExp).join('|')})\\b`)
        : null;

    for (const rel of prodFiles) {
      if (m.migratedFiles.includes(rel) || ruledOut.has(rel)) continue;
      const body = readAuditSource(cwd, rel);
      if (!body || !accRe.test(body)) continue;
      if (declaresAccessorMethod(body, m.rawAccessor)) continue;
      if (addressedRe && addressedRe.test(body)) continue;

      const lines = body.split(/\r?\n/);
      let hitLine = 0;
      for (let i = 0; i < lines.length; i += 1) {
        const clean = stripCodeCommentsAndStrings(lines[i]);
        if (!clean.trim() || clean.trim().startsWith('*') || clean.trim().startsWith('/*')) continue;
        if (accRe.test(clean)) {
          hitLine = i + 1;
          break;
        }
      }
      if (hitLine === 0) continue;

      if (hasDistinguishingTestForConsumer(rel, testEntries).covered) continue;

      const key = `${rel}::${m.rawAccessor}`;
      if (seenConsumerKey.has(key)) continue;
      seenConsumerKey.add(key);

      const windowText = lines.slice(Math.max(0, hitLine - 6), Math.min(lines.length, hitLine + 24)).join('\n');
      const feedsConsequentialSink = CONSEQUENTIAL_SINK_RE.test(windowText);

      unmigratedConsumers.push({
        path: rel,
        line: hitLine,
        rawAccessor: m.rawAccessor,
        replacementAccessor: m.replacementAccessor,
        isEntrypoint: ENTRYPOINT_DIR_RE.test(rel),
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
