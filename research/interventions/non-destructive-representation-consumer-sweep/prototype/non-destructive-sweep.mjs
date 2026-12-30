// Language-Agnostic $0-LLM Non-Destructive Representation-Consumer Sweep (Study 8).
//
// Fixes the exact blind spot exposed in Microbenchmark 003 (`representation-consumer-sweep.mjs:182-214`):
// v1 required the raw accessor to DISAPPEAR completely (`if (added.has(acc)) continue;`), so
// retaining a legitimate non-layered fallback (`v1/tester/runner.go`) or adding a post-read
// transformation (`v1/repl/repl.go` -> `RewriteHiddenRuleRefsInModules`) produced ZERO candidates.
//
// This v2 prototype parses `git diff -U6 HEAD` hunks to detect ALL THREE real migration shapes:
//   1. `direct_replacement`: `- x.Raw()` -> `+ x.Filtered()`
//   2. `conditional_fallback_branch`: added `if (...) { target = Filtered(...) } else { target = Raw(...) }`
//      where the old `.Raw(` call is retained as a fallback alongside a new layered/filtered branch.
//   3. `post_read_transform_wrap`: within +-8 lines of a context/re-indented `.Raw(` read, added
//      lines pass its result variable into a filtering/rewriting/pruning helper function.
//
// Precision guardrails (verified against 12 hard negative controls in `check.mjs`):
// - Filters out ordinary cache-hit/miss (`cacheHit`, `cache.Get`), error fallbacks (`if err != nil`),
//   config defaults (`default*`, `getenv`, `env`), and pure logging/debug sinks (`log.`, `fmt.Print`, `console.`).
// - Requires multi-site evidence (>= 2 production files) OR (>= 1 consumer file + new filter helper
//   added in the diff), and ignores consumers that ALREADY apply the alternative accessor or wrapper.
// - Prioritizes public entrypoints (`cmd/`, `cli/`, `handlers/`, `routes/`, `tools/`) feeding
//   consequential sinks (`compile`, `eval`, `deps`, `check`, `audit`, `query`, `render`, `digest`, `lint`).
//
// QuickJS-bundle safe: uses only `existsSync`, `lstatSync`, `readdirSync`, `readFileSync`,
// `statSync`, and `execFileSync` (no V8/Node runtime hooks).

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'target', 'vendor', '__pycache__', '.venv']);
const CODE_EXT_RE = /\.(?:go|mjs|js|cjs|ts|tsx|py|rs|java)$/i;
const TEST_FILE_RE = /(?:^|\/)(?:test|tests)\/|_test\.go$|\.(?:test|spec)\.[a-z]+$|test_[^/]+\.py$|Test\.java$/i;
const ENTRYPOINT_DIR_RE = /(?:^|\/)(?:cmd|cli|handlers?|routes?|tools?|endpoints?|commands?|api|controllers?)\//i;

const IGNORE_ACCESSORS = new Set([
  'length', 'size', 'push', 'pop', 'map', 'filter', 'reduce', 'forEach', 'slice', 'join', 'split',
  'trim', 'toLowerCase', 'toUpperCase', 'get', 'set', 'has', 'delete', 'keys', 'values', 'entries',
  'String', 'Error', 'Format', 'Println', 'Printf', 'Sprintf', 'Append', 'Copy', 'Equal', 'DeepEqual',
  'Load', 'Close', 'Open', 'Read', 'Write', 'Info', 'Debug', 'Warn', 'Trace', 'Log', 'Print', 'Errorf',
  'GetEnv', 'Getenv', 'LookupEnv', 'GetString', 'GetInt', 'GetBool',
]);

// Ordinary non-domain fallback patterns that must NEVER trigger representation-consumer warnings
const BENIGN_FALLBACK_CONDITION_RE = /\b(?:err\s*!=\s*nil|err\s*==\s*nil|cacheHit|cached|fromCache|inCache|hit|ok\s*&&|hasCache|cfg\.|config\.|default|fallbackUrl|env\[|process\.env|os\.Getenv|debug|verbose|log\.|logger\.|console\.)\b/i;

// Domain-meaningful filtering / layering / effective-view signals in added helper/branch names
// (supports camelCase/snake_case like `filterShadowedItems`, `getEffectiveModules`, `prune_shadowed_records`)
const EFFECTIVE_HELPER_RE = /(?:Effective|Active|Visible|Filter(?:ed)?|Layered|Shadow(?:ed)?|Overlay|Rewrite|Prune|Mask(?:ed)?|Exclud(?:e|ing)|Tombstone|ReadModulesFromStore|ReadPolicies|Sanitiz(?:e|ed)|Redact(?:ed)?)/i;

// Consequential operational sinks (vs pure debug/logging dumps; avoid matching JS `export function` keyword)
const CONSEQUENTIAL_SINK_RE = /\b(?:Compile|compile|Eval|eval|Deps|deps|Analyze|analyze|Build|build|Check|check|Validate|validate|Audit|audit|Digest|digest|Lint|lint|Query|query|Execute|execute|Render|render|Process|process|Graph|graph|Plan|plan)\b|\b(?:Export|export[A-Z]\w*)\s*\(/;
const PURE_DEBUG_LOG_RE = /\b(?:console\.(?:log|debug|info)|fmt\.Print|log\.(?:Print|Info|Debug)|logger\.(?:info|debug)|logging\.(?:info|debug)|System\.out\.print)\b/;

function toPosix(p) {
  return String(p ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function walkCodeFiles(cwd) {
  const out = [];
  function walk(dir) {
    let entries;
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (SKIP_DIRS.has(name)) continue;
      const abs = join(dir, name);
      let lst;
      try { lst = lstatSync(abs); } catch { continue; }
      if (lst.isSymbolicLink()) continue;
      if (lst.isDirectory()) walk(abs);
      else if (lst.isFile() && CODE_EXT_RE.test(name)) out.push(toPosix(relative(cwd, abs)));
    }
  }
  walk(cwd);
  return out.sort();
}

function readSafe(cwd, rel) {
  try {
    const abs = join(cwd, rel);
    if (!existsSync(abs) || !statSync(abs).isFile()) return '';
    return readFileSync(abs, 'utf8');
  } catch {
    return '';
  }
}

function extractAccessorsFromLine(line) {
  const out = [];
  const cleaned = String(line ?? '').replace(/\/\/.*$|#.*$|(["'`])(?:\\.|(?!\1).)*\1/g, '');
  for (const m of cleaned.matchAll(/(?:\.|->)([A-Za-z_][A-Za-z0-9_]{3,})\s*(?:\(|$|\s|[,;)\]}])/g)) {
    const name = m[1];
    if (!IGNORE_ACCESSORS.has(name)) out.push(name);
  }
  return out;
}

function extractNewHelperDefinitions(diffText) {
  const helpers = new Set();
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1);
    const patterns = [
      /\bfunc\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/,
      /\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/,
      /\bdef\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/,
      /\b(?:public|private|protected)?\s*(?:static\s+)?[A-Za-z0-9_<>,[\]\s]+\s+([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/,
      /^\s*(?:async\s+)?([A-Za-z_][A-Za-z0-9_]{3,})\s*\([^)]*\)\s*\{/,
    ];
    for (const re of patterns) {
      const m = body.match(re);
      if (m && EFFECTIVE_HELPER_RE.test(m[1])) helpers.add(m[1]);
    }
  }
  return helpers;
}

function parseDiffHunks(diffText) {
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
    if (line.startsWith('+') && !line.startsWith('+++')) {
      curHunk.lines.push({ kind: '+', text: line.slice(1) });
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      curHunk.lines.push({ kind: '-', text: line.slice(1) });
    } else if (line.startsWith(' ')) {
      curHunk.lines.push({ kind: ' ', text: line.slice(1) });
    }
  }
  return files;
}

function extractAssignedVar(line) {
  const m = String(line ?? '').match(/(?:^|[;\s])(?:(?:const|let|var|final|auto|[A-Za-z0-9_<>,[\]]+)\s+)?([A-Za-z_][A-Za-z0-9_.]{0,40})\s*(?::?=)\s*/);
  if (m && !['if', 'for', 'return', 'else', 'while', 'switch'].includes(m[1])) return m[1];
  const copyM = String(line ?? '').match(/\b(?:maps\.Copy|Object\.assign|copy)\s*\(\s*([A-Za-z_][A-Za-z0-9_.]{0,40})\s*,/);
  if (copyM) return copyM[1];
  return null;
}

/**
 * Detect non-destructive representation migrations from `git diff -U6` hunks across all 3 shapes:
 *   1. `direct_replacement`
 *   2. `conditional_fallback_branch` (fallback retained!)
 *   3. `post_read_transform_wrap` (raw accessor retained, result transformed within +-8 lines!)
 */
export function detectNonDestructiveMigrations({ cwd = null, diffText = null } = {}) {
  let diff = diffText;
  if (diff === null) {
    try {
      diff = execFileSync('git', ['diff', '-U6', 'HEAD'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return [];
    }
  }
  if (!String(diff ?? '').trim()) return [];

  const newHelpers = extractNewHelperDefinitions(diff);
  const fileHunks = parseDiffHunks(diff);
  const evidenceByRaw = new Map();

  function record(rawAccessor, { file, shape, replacementOrHelper }) {
    if (!rawAccessor || IGNORE_ACCESSORS.has(rawAccessor)) return;
    if (EFFECTIVE_HELPER_RE.test(rawAccessor) && !/^raw/i.test(rawAccessor) && !/^Parsed/i.test(rawAccessor)) return;
    if (!evidenceByRaw.has(rawAccessor)) {
      evidenceByRaw.set(rawAccessor, { files: new Set(), shapes: new Set(), replacements: new Map() });
    }
    const rec = evidenceByRaw.get(rawAccessor);
    rec.files.add(file);
    rec.shapes.add(shape);
    if (replacementOrHelper) {
      rec.replacements.set(replacementOrHelper, (rec.replacements.get(replacementOrHelper) || 0) + 1);
    }
  }

  for (const [file, hunks] of fileHunks.entries()) {
    for (const hunk of hunks) {
      const addedLines = hunk.lines.filter((l) => l.kind === '+').map((l) => l.text);
      const removedLines = hunk.lines.filter((l) => l.kind === '-').map((l) => l.text);
      const addedBlob = addedLines.join('\n');

      // Guard: skip pure debug/logging hunks
      if (addedLines.length > 0 && addedLines.every((l) => !l.trim() || PURE_DEBUG_LOG_RE.test(l))) {
        continue;
      }

      // ---- Shape 1: Direct replacement (`- x.Raw()` -> `+ x.Filtered()`) ----
      const removedAccs = new Set(removedLines.flatMap(extractAccessorsFromLine));
      const addedAccs = new Set(addedLines.flatMap(extractAccessorsFromLine));
      const pureReplacements = [...addedAccs].filter(
        (a) => !removedAccs.has(a) && (EFFECTIVE_HELPER_RE.test(a) || newHelpers.has(a)),
      );
      if (pureReplacements.length > 0) {
        for (const r of removedAccs) {
          if (!addedAccs.has(r)) {
            record(r, { file, shape: 'direct_replacement', replacementOrHelper: pureReplacements[0] });
          }
        }
      }

      // ---- Shape 2: Conditional fallback retention (`if layered { target = Filtered() } else { target = Raw() }` or ternary `layered ? Filtered() : Raw()`) ----
      const hasBranch =
        (/\bif\b/.test(addedBlob) && /\belse\b|\breturn\b/.test(addedBlob)) ||
        /\?[^\n:]+:/.test(addedBlob);
      const isBenignFallback = BENIGN_FALLBACK_CONDITION_RE.test(addedBlob) && !EFFECTIVE_HELPER_RE.test(addedBlob);
      if (hasBranch && !isBenignFallback) {
        // Find effective/new helper calls added in the branch
        const branchHelpers = [];
        for (const l of addedLines) {
          for (const m of l.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
            if (EFFECTIVE_HELPER_RE.test(m[1]) || newHelpers.has(m[1])) branchHelpers.push(m[1]);
          }
        }
        if (branchHelpers.length > 0) {
          // Any accessor present in context/removed/retained lines in this hunk (excluding the new helper itself)
          const hunkRawCandidates = new Set();
          for (const l of hunk.lines) {
            if (l.kind === ' ' || l.kind === '-' || (l.kind === '+' && removedAccs.size > 0)) {
              for (const acc of extractAccessorsFromLine(l.text)) {
                if (!branchHelpers.includes(acc)) hunkRawCandidates.add(acc);
              }
            }
          }
          // Prefer candidates sharing the same target variable or appearing inside the retained branch
          for (const cand of hunkRawCandidates) {
            const retainedInAdded = addedLines.some((l) => new RegExp(`(?:\\.|->)${escapeRegExp(cand)}\\b`).test(l));
            const inContext = hunk.lines.some((l) => l.kind === ' ' && new RegExp(`(?:\\.|->)${escapeRegExp(cand)}\\b`).test(l.text));
            if (retainedInAdded || inContext) {
              record(cand, { file, shape: 'conditional_fallback_branch', replacementOrHelper: branchHelpers[0] });
            }
          }
        }
      }

      // ---- Shape 3: Post-read transformation wrap within +-8 lines of an existing `.Raw(` call ----
      for (let i = 0; i < hunk.lines.length; i += 1) {
        const cur = hunk.lines[i];
        const accs = extractAccessorsFromLine(cur.text);
        if (accs.length === 0) continue;
        const assignedVar = extractAssignedVar(cur.text);
        if (!assignedVar) continue;

        // Look forward up to 8 lines in the hunk for an added transformation helper taking `assignedVar`
        const windowEnd = Math.min(hunk.lines.length, i + 9);
        for (let j = i + 1; j < windowEnd; j += 1) {
          if (hunk.lines[j].kind !== '+') continue;
          const nextLine = hunk.lines[j].text;
          if (PURE_DEBUG_LOG_RE.test(nextLine)) continue;
          const varRe = new RegExp(`\\b${escapeRegExp(assignedVar)}\\b`);
          if (!varRe.test(nextLine)) continue;
          for (const hm of nextLine.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{3,})\s*\(/g)) {
            const fn = hm[1];
            if ((EFFECTIVE_HELPER_RE.test(fn) || newHelpers.has(fn)) && !accs.includes(fn)) {
              for (const rawAcc of accs) {
                record(rawAcc, { file, shape: 'post_read_transform_wrap', replacementOrHelper: fn });
              }
            }
          }
        }
      }
    }
  }

  const results = [];
  for (const [rawAccessor, info] of evidenceByRaw.entries()) {
    // High precision threshold: >= 2 distinct production files OR (>= 1 consumer file + new effective helper defined in diff)
    const reps = [...info.replacements.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const primaryRep = reps[0]?.[0] ?? null;
    const qualifies = info.files.size >= 2 || (info.files.size >= 1 && primaryRep && newHelpers.has(primaryRep));
    if (!qualifies) continue;

    results.push({
      rawAccessor,
      migratedFiles: [...info.files].sort(),
      shapes: [...info.shapes].sort(),
      replacements: reps.map(([k]) => k),
      primaryReplacement: primaryRep,
    });
  }

  return results.sort((a, b) => b.migratedFiles.length - a.migratedFiles.length || a.rawAccessor.localeCompare(b.rawAccessor));
}

function declaresAccessor(text, acc) {
  const esc = escapeRegExp(acc);
  return new RegExp(
    `(?:^|\\n)[ \\t]*(?:func[ \\t]+\\([^)]+\\)[ \\t]*${esc}\\b|def[ \\t]+${esc}\\s*\\(|(?:export[ \\t]+)?(?:async[ \\t]+)?(?:function[ \\t]+)?${esc}\\s*\\([^)]*\\)\\s*\\{|(?:public|protected|private)[ \\t]+[^\\n;]*\\b${esc}\\s*\\()`,
  ).test(text);
}

function hasShadowedTestForConsumer(cwd, consumerPath, allFiles) {
  const testFiles = allFiles.filter((f) => TEST_FILE_RE.test(f));
  const stem = consumerPath.split('/').pop().replace(/\.[^.]+$/, '');
  const dir = consumerPath.split('/').slice(0, -1).join('/');
  const shadowRe = /\b(?:shadow|override|multi[-_ ]?layer|masked|hidden|precedence|tombstone)\b|\blayered\s*[:=]\s*true\b/i;

  for (const tf of testFiles) {
    const inSameDir = dir && tf.startsWith(`${dir}/`);
    const rawBody = readSafe(cwd, tf);
    const body = rawBody
      .split(/\r?\n/)
      .filter((l) => !/^\s*(?:import\b|from\b|package\b)/.test(l))
      .join('\n');
    const mentions = inSameDir || new RegExp(`\\b${escapeRegExp(stem)}\\b`, 'i').test(rawBody);
    if (mentions && shadowRe.test(body)) return true;
  }
  return false;
}

/**
 * Full `$0` Non-Destructive Representation-Consumer Sweep audit (Study 8).
 * Works on repositories where siblings kept legitimate fallbacks or applied post-read transforms!
 */
export function runNonDestructiveConsumerSweep({ cwd, diffText = null, filesOverride = null }) {
  const migrations = detectNonDestructiveMigrations({ cwd, diffText });
  if (migrations.length === 0) {
    return { triggered: false, migrations: [], unmigratedConsumers: [], bullets: [] };
  }

  const allFiles = filesOverride ? Object.keys(filesOverride).sort() : walkCodeFiles(cwd);
  const readFn = filesOverride ? (rel) => String(filesOverride[rel] ?? '') : (rel) => readSafe(cwd, rel);
  const prodFiles = allFiles.filter((f) => !TEST_FILE_RE.test(f));
  const unmigratedConsumers = [];

  for (const mig of migrations) {
    const rawRe = new RegExp(`(?:\\.|->)${escapeRegExp(mig.rawAccessor)}\\b`);
    const repRes = mig.replacements.map((r) => new RegExp(`\\b${escapeRegExp(r)}\\b`));

    for (const rel of prodFiles) {
      if (mig.migratedFiles.includes(rel)) continue;
      const body = readFn(rel);
      if (!rawRe.test(body)) continue;
      if (declaresAccessor(body, mig.rawAccessor)) continue;
      // Already transformed/addressed consumer? Skip!
      if (repRes.some((re) => re.test(body))) continue;
      // Pure logging/debug file with no consequential sink? Skip!
      const isEntrypoint = ENTRYPOINT_DIR_RE.test(rel);
      const hasConsequentialSink = CONSEQUENTIAL_SINK_RE.test(body);
      if (!isEntrypoint && !hasConsequentialSink) continue;
      if (!filesOverride && hasShadowedTestForConsumer(cwd, rel, allFiles)) continue;

      const lines = body.split(/\r?\n/);
      let hitLine = 1;
      for (let i = 0; i < lines.length; i += 1) {
        if (rawRe.test(lines[i])) { hitLine = i + 1; break; }
      }

      unmigratedConsumers.push({
        path: rel,
        line: hitLine,
        rawAccessor: mig.rawAccessor,
        primaryReplacement: mig.primaryReplacement,
        shapes: mig.shapes,
        isEntrypoint,
        hasConsequentialSink,
        migratedCount: mig.migratedFiles.length,
      });
    }
  }

  if (unmigratedConsumers.length === 0) {
    return { triggered: false, migrations, unmigratedConsumers: [], bullets: [] };
  }

  unmigratedConsumers.sort((a, b) => {
    if (a.isEntrypoint !== b.isEntrypoint) return b.isEntrypoint ? 1 : -1;
    if (a.hasConsequentialSink !== b.hasConsequentialSink) return b.hasConsequentialSink ? 1 : -1;
    if (a.migratedCount !== b.migratedCount) return b.migratedCount - a.migratedCount;
    return a.path.localeCompare(b.path);
  });

  const top = unmigratedConsumers.slice(0, 2);
  const bullets = top.map((c) => {
    const rep = c.primaryReplacement ? `\`${c.primaryReplacement}\`` : 'filtered/effective handling';
    return `Public consistency check: \`${c.path}:${c.line}\` still reads raw \`.${c.rawAccessor}\` directly while sibling consumers apply ${rep}. Do sibling public operations see the same effective input on a shadowed/layered case? Test a distinguishing shadowed input against \`${c.path}\` and update it if required by \`SPEC.md\` — do NOT remove legitimate non-layered fallbacks or raw-by-spec diagnostic endpoints.`;
  });

  return {
    triggered: true,
    migrations,
    unmigratedConsumers,
    bullets,
  };
}
