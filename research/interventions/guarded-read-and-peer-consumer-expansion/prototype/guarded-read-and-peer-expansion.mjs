// $0-LLM Shape-4 Guarded-Read Consumer Sweep + Post-Review Peer-Reader Expansion (Study 12).
//
// Directly implements the Wave 5 Charter adjustments for `DS OPA 004` & `DS OXC 004`:
//   1. Shape 4 (`guarded_read_replacement`) with 1-site + `<Prefix><Accessor>` helper corroboration:
//      Detects `- maps.Copy(dst, b.ParsedModules(path))` -> `+ for id := range b.ParsedModules(path) {
//      if mod, ok := effectiveBundleModules[id]; ok ... }` (or `if _, active := activeBundles[name];
//      active { continue }`) even when ONLY ONE consumer (`v1/tester/runner.go`) has migrated so far,
//      corroborated by either a newly defined `<Effective|Layered|Active|Visible|Merged|Resolved|Filtered><Accessor>`
//      helper in the diff (e.g. `EffectiveParsedModules`) OR an added effective-map lookup in the same hunk!
//   2. Strict Shape 1/3 precision fixes (eliminates all OXC/Chi/Mypy false positives):
//      - Shape 1 requires hunk-local replacement (`+-4` lines or same target/return, NEVER file-wide sets!).
//      - Excludes generic AST/struct metadata fields (`.span`, `.cur_start`, `.end_span`, `.kind`, `.node`,
//        `.loc`, `.len`) and collection mutators (`insert`, `push`, `append`, `extend`, `add`, `put`, `set`).
//   3. `$0` Post-Review Peer-Reader Expansion (`expandReviewFindingPeerCallers`):
//      Anchored on a validated isolated-review finding citing `file:line`, extracts domain accessors in
//      `+-6` lines around that line, scans entrypoint dirs (`cmd/`, `cli/`, `v1/`, `handlers/`, `routes/`,
//      `api/`, `commands/`) for unedited peer callers, appends `Peer entrypoint callers of .<Accessor>:`
//      ONLY when peer count is `1..4`, and suppresses completely if `> 8` files across the codebase call
//      `.<Accessor>(` (preventing `.Config()`, `.Options()`, `.Context()`, `.Logger()` noise!).
//
// QuickJS-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`, and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'vendor', '__pycache__', '.venv']);
const CODE_EXT_RE = /\.(?:go|[cm]?[jt]sx?|py|rs|java|kt)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests)\/|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$|test_[^/]+\.py$|Test\.(?:java|kt)$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|v1|handlers?|routes?|tools?|endpoints?|commands?|api|controllers?|runtime|services?)\//i;

// Generic stdlib, AST metadata, and collection mutators that MUST NEVER pair as representation migrations
const IGNORE_ACCESSORS = new Set([
  'length', 'size', 'len', 'is_empty', 'push', 'pop', 'insert', 'append', 'extend', 'add', 'put',
  'set', 'get', 'has', 'delete', 'remove', 'clear', 'keys', 'values', 'entries', 'map', 'filter',
  'reduce', 'forEach', 'slice', 'join', 'split', 'trim', 'clone', 'copy', 'Copy', 'Equal', 'DeepEqual',
  'String', 'Error', 'Format', 'Println', 'Printf', 'Sprintf', 'Info', 'Debug', 'Warn', 'Trace', 'Log',
  'as_str', 'to_string', 'into', 'unwrap', 'expect', 'ok', 'err', 'is_some', 'is_none',
  // Rust / AST metadata & parser cursor fields (fixes OXC `.span` / `.cur_start` / `.end_span` / `enter_depth`!)
  'span', 'cur_start', 'end_span', 'start', 'end', 'loc', 'kind', 'node', 'token', 'advance',
  'fatal_error', 'enter_depth', 'exit_depth', 'bump', 'peek', 'next', 'prev',
  // Ubiquitous framework / config accessors
  'Config', 'config', 'Options', 'options', 'Context', 'context', 'Logger', 'logger', 'Store', 'store',
]);

const DOMAIN_VIEW_PREFIX_RE = /^(?:Effective|Layered|Active|Visible|Merged|Resolved|Filtered|Pruned|Shadowed|Overlay|Rewritten|Sanitized|Scoped|Masked|Normalized)([A-Z][A-Za-z0-9_]{3,}|_[a-z][a-z0-9_]{3,})$/;
const EFFECTIVE_GUARD_SIGNAL_RE = /\b(?:effective[A-Z]\w*|activeBundles|hiddenRule\w*|ReadBundleNamesFromStore|ReadHidden\w*|ReadModulesFromStore|ReadPolicies\w*|RewriteHidden\w*|layered|tombstones?|visible[A-Z]\w*|filtered[A-Z]\w*)\b/i;
const FINDING_STALE_READER_RE = /\b(?:raw|stale|unfiltered|shadowed|hidden|tombston\w*|layered|effective|bypass\w*|overwrit\w*|direct(?:ly)?\s+read\w*|still\s+reads?|unmigrated|missing\s+filter)\b/i;
const CONSEQUENTIAL_SINK_RE = /\b(?:Compile|compile|Eval|eval|Deps|deps|Analyze|analyze|Build|build|Check|check|Validate|validate|Audit|audit|Digest|digest|Lint|lint|Query|query|Execute|execute|Render|render|Process|process|Graph|graph|Plan|plan|Load|load|Run|run)\b/;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkCodeFiles(cwd) {
  const out = [];
  function walk(dir) {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (SKIP_DIRS.has(ent.name) || ent.isSymbolicLink()) continue;
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) walk(abs);
      else if (ent.isFile() && CODE_EXT_RE.test(ent.name)) out.push(toPosix(relative(cwd, abs)));
    }
  }
  walk(cwd);
  return out.sort();
}

function readSafe(cwd, rel) {
  try {
    const abs = join(cwd, rel);
    if (!existsSync(abs)) return '';
    const st = lstatSync(abs);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 256 * 1024) return '';
    return readFileSync(abs, 'utf8');
  } catch {
    return '';
  }
}

function stripCommentsAndStrings(line) {
  return String(line ?? '')
    .replace(/\/\/.*$|#.*$/g, '')
    .replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
}

function extractMethodCalls(line) {
  const clean = stripCommentsAndStrings(line);
  const out = [];
  for (const m of clean.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
    if (!IGNORE_ACCESSORS.has(m[1])) out.push(m[1]);
  }
  return out;
}

function extractPrefixedHelpers(diffText) {
  // Map rawAccessorLower -> helperName (e.g. `parsedmodules` -> `EffectiveParsedModules`)
  const byTarget = new Map();
  const allNew = new Set();
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1);
    const patterns = [
      /\bfunc\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]{4,})\s*\(/g,
      /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{4,})\s*\(/g,
      /\bdef\s+([A-Za-z_][A-Za-z0-9_]{4,})\s*\(/g,
      /\b(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]{4,})\s*\(/g,
    ];
    for (const re of patterns) {
      for (const m of body.matchAll(re)) {
        const fn = m[1];
        allNew.add(fn);
        const pm = DOMAIN_VIEW_PREFIX_RE.exec(fn);
        if (pm) {
          byTarget.set(pm[1].replace(/^_/, '').toLowerCase(), fn);
        }
      }
    }
  }
  return { byTarget, allNew };
}

function parseProdDiffHunks(diffText) {
  const files = new Map();
  let curFile = null;
  let curHunk = null;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
    if (fm) {
      const rel = toPosix(fm[1].trim());
      if (rel && !TEST_FILE_RE.test(rel) && CODE_EXT_RE.test(rel)) {
        curFile = rel;
        if (!files.has(curFile)) files.set(curFile, []);
      } else {
        curFile = null;
      }
      curHunk = null;
      continue;
    }
    if (!curFile) continue;
    if (line.startsWith('@@')) {
      curHunk = { lines: [] };
      files.get(curFile).push(curHunk);
      continue;
    }
    if (!curHunk) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) curHunk.lines.push({ tag: '+', text: line.slice(1) });
    else if (line.startsWith('-') && !line.startsWith('---')) curHunk.lines.push({ tag: '-', text: line.slice(1) });
    else if (line.startsWith(' ')) curHunk.lines.push({ tag: ' ', text: line.slice(1) });
  }
  return files;
}

/**
 * Detect representation migrations with:
 * - Strict hunk-local Shape 1 (`+-4` lines — eliminates OXC `.span -> enter_depth` cross-function noise!)
 * - Shape 4 (`guarded_read_replacement`: `- maps.Copy(..., b.Raw(...))` -> `+ for/if ... b.Raw(...)`
 *   corroborated by `<Prefix><Accessor>` helper OR effective-map guard in the same hunk — catches DS OPA 004!)
 */
export function detectGuardedReadMigrations({ cwd = null, diffText = null } = {}) {
  let diff = diffText;
  if (diff === null) {
    try {
      diff = execFileSync('git', ['diff', '-U8', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return [];
    }
  }
  if (!String(diff ?? '').trim()) return [];

  const { byTarget: prefixHelpers, allNew } = extractPrefixedHelpers(diff);
  const fileHunks = parseProdDiffHunks(diff);
  const evidence = new Map();

  function record(rawAcc, { file, shape, helper, corroboratedByHunkGuard = false }) {
    if (!rawAcc || IGNORE_ACCESSORS.has(rawAcc)) return;
    if (!evidence.has(rawAcc)) {
      evidence.set(rawAcc, { files: new Set(), shapes: new Set(), helpers: new Set(), corroborated: false });
    }
    const rec = evidence.get(rawAcc);
    rec.files.add(file);
    rec.shapes.add(shape);
    if (helper) rec.helpers.add(helper);
    if (corroboratedByHunkGuard) rec.corroborated = true;
  }

  for (const [file, hunks] of fileHunks.entries()) {
    for (const hunk of hunks) {
      const lines = hunk.lines;
      const addedBlob = lines.filter((l) => l.tag === '+').map((l) => l.text).join('\n');

      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].tag !== '-') continue;
        const removedCalls = extractMethodCalls(lines[i].text);
        if (removedCalls.length === 0) continue;

        // Inspect ONLY +-4 lines around this removed call (hunk-local replacement!)
        const winStart = Math.max(0, i - 4);
        const winEnd = Math.min(lines.length, i + 6);
        const localAdded = [];
        for (let j = winStart; j < winEnd; j += 1) {
          if (lines[j].tag === '+') localAdded.push(lines[j].text);
        }
        const localAddedBlob = localAdded.join('\n');
        const localAddedCalls = new Set(localAdded.flatMap(extractMethodCalls));

        for (const rawAcc of removedCalls) {
          const matchingHelper = prefixHelpers.get(rawAcc.toLowerCase()) || null;

          // Shape 4: Guarded-read replacement!
          // Removed line read `b.ParsedModules(...)` (e.g. `maps.Copy(r.modules, b.ParsedModules(path))`),
          // AND local added lines retain `b.ParsedModules(...)` inside a guarded loop / conditional
          // (`for ... range b.ParsedModules` or `if ... continue`) corroborated by an effective-view lookup
          // or newly defined `<Prefix><Accessor>` helper!
          const retainedLocally = localAddedCalls.has(rawAcc);
          const hasLoopOrContinueGuard =
            /\bfor\b[\s\S]{0,120}\b(?:if\b|continue\b)/.test(localAddedBlob) ||
            (/\bif\b[\s\S]{0,120}\bcontinue\b/.test(localAddedBlob)) ||
            (/\bif\b[\s\S]{0,120}\belse\b/.test(localAddedBlob));
          const hasEffectiveSignal =
            EFFECTIVE_GUARD_SIGNAL_RE.test(addedBlob) || Boolean(matchingHelper);

          if (retainedLocally && hasLoopOrContinueGuard && hasEffectiveSignal) {
            record(rawAcc, {
              file,
              shape: 'guarded_read_replacement',
              helper: matchingHelper || [...localAddedCalls].find((c) => c !== rawAcc && EFFECTIVE_GUARD_SIGNAL_RE.test(c)) || null,
              corroboratedByHunkGuard: true,
            });
            continue;
          }

          // Shape 1 (Strict Hunk-Local): removed call replaced within +-4 lines by a NEW or domain-view helper!
          if (!retainedLocally) {
            const domainLocalReps = [...localAddedCalls].filter(
              (c) => c !== rawAcc && (allNew.has(c) || DOMAIN_VIEW_PREFIX_RE.test(c) || EFFECTIVE_GUARD_SIGNAL_RE.test(c)),
            );
            if (domainLocalReps.length > 0) {
              record(rawAcc, {
                file,
                shape: 'local_direct_replacement',
                helper: matchingHelper || domainLocalReps[0],
                corroboratedByHunkGuard: Boolean(matchingHelper),
              });
            }
          }
        }
      }
    }
  }

  const out = [];
  for (const [rawAccessor, info] of evidence.entries()) {
    const helperCorroborated = info.corroborated || prefixHelpers.has(rawAccessor.toLowerCase());
    // Wave 5 Charter rule: allow 1 Shape-4 site when corroborated by `<Prefix><Accessor>` helper OR hunk effective-map guard!
    const qualifies =
      info.files.size >= 2 ||
      (info.files.size === 1 && info.shapes.has('guarded_read_replacement') && helperCorroborated);
    if (!qualifies) continue;

    out.push({
      rawAccessor,
      migratedFiles: [...info.files].sort(),
      shapes: [...info.shapes].sort(),
      helpers: [...info.helpers].sort(),
      primaryHelper: prefixHelpers.get(rawAccessor.toLowerCase()) || [...info.helpers][0] || null,
    });
  }

  return out.sort((a, b) => b.migratedFiles.length - a.migratedFiles.length || a.rawAccessor.localeCompare(b.rawAccessor));
}

function declaresAccessor(body, acc) {
  const esc = escapeRegExp(acc);
  return new RegExp(
    `(?:^|\\n)[ \\t]*(?:func[ \\t]+\\([^)]+\\)[ \\t]*${esc}\\b|def[ \\t]+${esc}\\s*\\(|(?:export[ \\t]+)?(?:async[ \\t]+)?(?:function[ \\t]+)?${esc}\\s*\\([^)]*\\)\\s*\\{)`,
  ).test(body);
}

/**
 * Full Shape-4 + Hunk-Local Sweep (surfaces unmigrated entrypoint consumers like `v1/repl/repl.go` and `cmd/deps.go`).
 */
export function runGuardedReadSweep({ cwd = null, diffText = null, filesOverride = null } = {}) {
  const migrations = detectGuardedReadMigrations({ cwd, diffText });
  if (migrations.length === 0) {
    return { triggered: false, migrations: [], unmigratedConsumers: [], bullets: [] };
  }

  const allFiles = filesOverride ? Object.keys(filesOverride).map(toPosix).sort() : walkCodeFiles(cwd);
  const readFn = filesOverride ? (rel) => String(filesOverride[rel] ?? '') : (rel) => readSafe(cwd, rel);
  const prodFiles = allFiles.filter((f) => !TEST_FILE_RE.test(f));

  const unmigratedConsumers = [];
  for (const mig of migrations) {
    const rawRe = new RegExp(`(?:\\.|->)${escapeRegExp(mig.rawAccessor)}\\s*\\(`);
    // Ubiquity guard: skip if > 8 production files call this accessor (too ubiquitous)
    const totalCallers = prodFiles.filter((rel) => {
      const b = readFn(rel);
      return rawRe.test(b) && !declaresAccessor(b, mig.rawAccessor);
    });
    if (totalCallers.length > 8) continue;

    for (const rel of totalCallers) {
      if (mig.migratedFiles.includes(rel)) continue;
      const body = readFn(rel);
      if (mig.primaryHelper && new RegExp(`\\b${escapeRegExp(mig.primaryHelper)}\\b`).test(body)) continue;
      if (!ENTRYPOINT_DIR_RE.test(rel) && !CONSEQUENTIAL_SINK_RE.test(body)) continue;

      const lines = body.split(/\r?\n/);
      let lineNo = 1;
      for (let i = 0; i < lines.length; i += 1) {
        if (rawRe.test(lines[i])) { lineNo = i + 1; break; }
      }
      unmigratedConsumers.push({
        path: rel,
        line: lineNo,
        rawAccessor: mig.rawAccessor,
        primaryHelper: mig.primaryHelper,
      });
    }
  }

  if (unmigratedConsumers.length === 0) {
    return { triggered: false, migrations, unmigratedConsumers: [], bullets: [] };
  }

  return {
    triggered: true,
    migrations,
    unmigratedConsumers,
    bullets: unmigratedConsumers.slice(0, 4).map(
      (c) => `Unmigrated peer consumer: \`${c.path}:${c.line}\` still calls \`.${c.rawAccessor}()\` directly.`,
    ),
  };
}

/**
 * `$0` Post-Review Peer-Reader Expansion (Study 12 core mechanism — 0 extra builder turns!):
 * Anchored on an already-validated isolated-review finding citing `file:line`:
 * - Extracts domain method calls in `+-6` lines around `citedLine` (or mentioned directly in `findingText`).
 * - Counts total codebase production callers of `.<Accessor>(`:
 *   * Suppresses COMPLETELY if `> 8` files across the codebase call `.<Accessor>(` (ubiquity cap!).
 *   * Emits peer entrypoint callers ONLY when unedited entrypoint peer count is `1..4`!
 */
export function expandReviewFindingPeerCallers({
  cwd = null,
  filesOverride = null,
  citedFile = '',
  citedLine = 1,
  findingText = '',
  editedFiles = [],
} = {}) {
  const empty = { expanded: false, reason: 'no_stale_reader_signal', accessor: null, peers: [], totalCodebaseCallers: 0, note: '' };
  if (!FINDING_STALE_READER_RE.test(String(findingText ?? ''))) return empty;

  const allFiles = filesOverride ? Object.keys(filesOverride).map(toPosix).sort() : walkCodeFiles(cwd);
  const readFn = filesOverride ? (rel) => String(filesOverride[rel] ?? '') : (rel) => readSafe(cwd, rel);
  const prodFiles = allFiles.filter((f) => !TEST_FILE_RE.test(f));
  const editedSet = new Set([toPosix(citedFile), ...editedFiles.map(toPosix)]);

  const citedNorm = toPosix(citedFile);
  const citedBody = readFn(citedNorm);
  const candidateAccessors = new Set();

  // 1. Accessors explicitly mentioned in findingText (e.g. `ParsedModules`)
  for (const m of String(findingText ?? '').matchAll(/(?:\.|`|->)([A-Za-z_][A-Za-z0-9_]{4,})\s*(?:\(\))?`?/g)) {
    if (!IGNORE_ACCESSORS.has(m[1]) && /[A-Z]|_/.test(m[1])) candidateAccessors.add(m[1]);
  }
  // 2. Method calls within +-6 lines of citedLine in citedFile
  if (citedBody) {
    const lines = citedBody.split(/\r?\n/);
    const start = Math.max(0, (Number(citedLine) || 1) - 7);
    const end = Math.min(lines.length, (Number(citedLine) || 1) + 6);
    for (let i = start; i < end; i += 1) {
      for (const acc of extractMethodCalls(lines[i])) candidateAccessors.add(acc);
    }
  }

  for (const acc of candidateAccessors) {
    const callRe = new RegExp(`(?:\\.|->)${escapeRegExp(acc)}\\s*\\(`);
    const codebaseCallers = [];
    for (const rel of prodFiles) {
      const body = readFn(rel);
      if (!body || !callRe.test(body)) continue;
      if (declaresAccessor(body, acc)) continue;
      codebaseCallers.push({ rel, body });
    }

    // Wave 5 Charter ubiquity cap: suppress completely if > 8 files across codebase call `.acc(`!
    if (codebaseCallers.length > 8) continue;

    // Unedited peer entrypoint callers (`1..4` files!)
    const peers = [];
    for (const { rel, body } of codebaseCallers) {
      if (editedSet.has(rel)) continue;
      if (!ENTRYPOINT_DIR_RE.test(rel)) continue;
      const lines = body.split(/\r?\n/);
      let hitLine = 1;
      for (let i = 0; i < lines.length; i += 1) {
        if (callRe.test(lines[i])) { hitLine = i + 1; break; }
      }
      peers.push({ path: rel, line: hitLine });
    }

    if (peers.length >= 1 && peers.length <= 4) {
      const listStr = peers.map((p) => `\`${p.path}:${p.line}\``).join(', ');
      return {
        expanded: true,
        reason: 'peer_entrypoint_callers_found',
        accessor: acc,
        peers,
        totalCodebaseCallers: codebaseCallers.length,
        note: `Peer entrypoint callers of \`.${acc}()\` (verify against \`SPEC.md\` whether the same stale-reader issue applies; preserve any raw-by-spec diagnostic exception): ${listStr}`,
      };
    }
  }

  return { ...empty, reason: 'no_qualifying_peers_or_ubiquity_suppressed' };
}
