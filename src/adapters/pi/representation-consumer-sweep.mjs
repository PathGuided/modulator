// Language-agnostic $0-LLM Raw-vs-Filtered Representation Consumer Sweep (`representation-consumer-sweep`).
//
// Targets OPA Microbenchmark 002 (`cmd/deps.go:145`): when >= 2 production files migrate off a
// raw representation field/method (e.g. `.ParsedModules(`, `.RawModules(`, `.rawEntries`) toward
// a filtered/effective accessor, scans sibling production files (prioritizing `cmd/`, `cli/`,
// `handlers/`, `routes/`, `tools/` entrypoints) for remaining unmigrated consumers lacking a
// shadowed/distinguishing-input test.
//
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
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
]);

const MAX_REPO_FILES = 1800;
const MAX_FILE_BYTES = 192 * 1024;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readBoundedUtf8(absPath, maxBytes = MAX_FILE_BYTES) {
  try {
    const st = lstatSync(absPath);
    if (!st.isFile() || st.isSymbolicLink() || st.size > maxBytes) return null;
    const text = readFileSync(absPath, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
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
 * Parse `git diff -U0 <baseRef>` per production file to detect raw accessors/methods removed and
 * replaced by another accessor across `>= 2` distinct production files.
 */
export function detectMigratedRawAccessors({ cwd, baseRef = 'HEAD', diffText = null } = {}) {
  let diff = diffText;
  if (typeof diff !== 'string') {
    if (!cwd) return [];
    try {
      diff = execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'], {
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
  let curFile = null;
  for (const line of diff.split(/\r?\n/)) {
    const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (fm) {
      const rel = toPosix(fm[1].trim());
      if (rel && !isBaselineTestFilePath(rel) && CODE_EXT_RE.test(rel)) {
        curFile = rel;
        if (!perFile.has(curFile)) perFile.set(curFile, { removed: new Set(), added: new Set() });
      } else {
        curFile = null;
      }
      continue;
    }
    if (!curFile || !perFile.has(curFile)) continue;
    if (line.startsWith('-') && !line.startsWith('---')) {
      const body = stripCodeCommentsAndStrings(line.slice(1));
      if (!body.trim() || body.trim().startsWith('*') || body.trim().startsWith('/*')) continue;
      for (const m of body.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
        if (!IGNORE_ACCESSORS.has(m[1])) perFile.get(curFile).removed.add(m[1]);
      }
    } else if (line.startsWith('+') && !line.startsWith('+++')) {
      const body = stripCodeCommentsAndStrings(line.slice(1));
      if (!body.trim() || body.trim().startsWith('*') || body.trim().startsWith('/*')) continue;
      for (const m of body.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\b/g)) {
        if (!IGNORE_ACCESSORS.has(m[1])) perFile.get(curFile).added.add(m[1]);
      }
    }
  }

  const removedFilesByAccessor = new Map();
  const replacementByAccessor = new Map();
  for (const [file, { removed, added }] of perFile.entries()) {
    if (added.size === 0) continue;
    for (const acc of removed) {
      if (added.has(acc)) continue;
      if (!removedFilesByAccessor.has(acc)) removedFilesByAccessor.set(acc, new Set());
      removedFilesByAccessor.get(acc).add(file);
      if (!replacementByAccessor.has(acc)) replacementByAccessor.set(acc, new Map());
      for (const rep of added) {
        replacementByAccessor.get(acc).set(rep, (replacementByAccessor.get(acc).get(rep) || 0) + 1);
      }
    }
  }

  const migrated = [];
  for (const [rawAccessor, files] of removedFilesByAccessor.entries()) {
    if (files.size < 2) continue;
    const reps = [...(replacementByAccessor.get(rawAccessor)?.entries() || [])].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    migrated.push({
      rawAccessor,
      replacementAccessor: reps[0]?.[0] ?? null,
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
  const targetToken = (specificStem ? base : parentSeg.length >= 3 ? parentSeg : '').toLowerCase();

  for (const tf of testEntries) {
    const words = tokenizeIdentifierWords(`${posix.basename(tf.path)} ${tf.text}`);
    if (!words.some((w) => SHADOW_WORD_RE.test(w))) continue;
    if (targetToken) {
      if (words.includes(targetToken)) {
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
    migrated: [],
    unmigratedConsumers: [],
    bullets: [],
  };
  if (!cwd) return empty;

  const migrated = detectMigratedRawAccessors({ cwd, baseRef, diffText });
  if (migrated.length === 0) return empty;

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
      const text = readBoundedUtf8(join(cwd, rel));
      if (text) testEntries.push({ path: rel, text });
    } else {
      prodFiles.push(rel);
    }
  }

  const unmigratedConsumers = [];
  const seenConsumerKey = new Set();

  for (const m of migrated.slice(0, 4)) {
    const accRe = new RegExp(`(?:\\.|->)${escapeRegExp(m.rawAccessor)}\\b`);
    const repRe = m.replacementAccessor
      ? new RegExp(`(?:\\.|->)${escapeRegExp(m.replacementAccessor)}\\b`)
      : null;

    for (const rel of prodFiles) {
      if (m.migratedFiles.includes(rel) || ruledOut.has(rel)) continue;
      if (!existsSync(join(cwd, rel))) continue;
      const body = readBoundedUtf8(join(cwd, rel));
      if (!body || !accRe.test(body)) continue;
      if (declaresAccessorMethod(body, m.rawAccessor)) continue;
      if (repRe && repRe.test(body)) continue;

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

      unmigratedConsumers.push({
        path: rel,
        line: hitLine,
        rawAccessor: m.rawAccessor,
        replacementAccessor: m.replacementAccessor,
        isEntrypoint: ENTRYPOINT_DIR_RE.test(rel),
        migratedCount: m.migratedFiles.length,
      });
    }
  }

  if (unmigratedConsumers.length === 0) {
    return { ...empty, migrated };
  }

  unmigratedConsumers.sort((a, b) => {
    if (a.isEntrypoint !== b.isEntrypoint) return b.isEntrypoint ? 1 : -1;
    if (a.migratedCount !== b.migratedCount) return b.migratedCount - a.migratedCount;
    return a.path.localeCompare(b.path);
  });

  const bullets = unmigratedConsumers.slice(0, 2).map((c) => {
    const rep = c.replacementAccessor ? ` (siblings migrated to \`.${c.replacementAccessor}\`)` : '';
    return `- Unmigrated raw-representation consumer \`${c.path}:${c.line}\` still reads \`.${c.rawAccessor}\`${rep} with no shadowed/distinguishing-input test. Check <spec>: either migrate it to the filtered representation and exercise it with a shadowed input, or leave it untouched if <spec> explicitly requires raw unfiltered data there.`;
  });

  return {
    triggered: true,
    migrated,
    unmigratedConsumers,
    bullets,
  };
}

export function createRepresentationConsumerTracker() {
  let firstGreenNotesDelivered = 0;

  function reset() {
    firstGreenNotesDelivered = 0;
  }

  function peekFirstGreenBullets(analysis) {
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
    return { firstGreenNotesDelivered };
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
    'Unmigrated raw-representation consumers detected across the repository (a passing package test run alone does not prove filtered data reaches these entrypoints — verify against <spec> whether each consumer must use the filtered view or is an explicit raw-data exception):',
  ];
  for (const c of analysis.unmigratedConsumers.slice(0, 4)) {
    const rep = c.replacementAccessor ? ` while ${c.migratedCount} sibling file(s) migrated to .${c.replacementAccessor}` : '';
    lines.push(`- ${c.path}:${c.line} still reads .${c.rawAccessor}${rep}`);
  }
  return lines.join('\n');
}
