// Language-agnostic $0-LLM Reactive Post-Panic Operator-Replacement Sibling Sweep
// (`post-panic-operator-sibling-sweep`, promoted from Study 38 — double advance on
// DeepSeek Flash and Muse Ember 1.1).
//
// Fires ONLY when:
//   1. A build/test command in the current session failed with a runtime comparison,
//      hashing, JSON serialization, or ordering panic / TypeError, AND
//   2. A subsequent edit replaces the failing operator or call form with a semantic helper
//      (e.g. `a.Type() != b.Type()` -> `!a.Type().Equals(b.Type())` or `reflect.DeepEqual(...)`,
//      raw `seen.add(x)` / `cache[x]` -> canonical-key wrapper, or bare `JSON.stringify(x)` /
//      `json.dumps(x)` -> safe serializer / replacer), AND
//   3. One or more lines in session-modified production files STILL contain the old expression.
//
// Strictly $0 LLM, zero finish holds, zero blanket operator bans (explicitly preserves
// comparable reflection/scalar sites).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$/i;

const PANIC_PATTERNS = [
  {
    kind: 'uncomparable_type',
    re: /comparing uncomparable type\s+([A-Za-z0-9_.*[\]()/]+)/i,
  },
  {
    kind: 'unhashable_type',
    re: /(?:hash of unhashable type\s+([A-Za-z0-9_.*[\]()/]+)|TypeError:\s+unhashable type:\s*['"]?([A-Za-z0-9_.]+)['"]?)/i,
  },
  {
    kind: 'json_serialize_error',
    re: /(?:Do not know how to serialize a\s+([A-Za-z0-9_]+)|Converting circular structure to JSON|Object of type\s+([A-Za-z0-9_]+)\s+is not JSON serializable)/i,
  },
  {
    kind: 'ordering_type_error',
    re: /TypeError:\s+['"]?[<>]=?['"]?\s+not supported between instances of\s+([^\n]+)/i,
  },
];

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestFile(rel) {
  const clean = toPosix(rel);
  return isBaselineTestFilePath(clean) || RE_TEST_PATH.test(clean);
}

function isCommentLine(line) {
  const t = line.trim();
  return !t || t.startsWith('//') || t.startsWith('#') || t.startsWith('/*') || t.startsWith('*');
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function detectRuntimePanicInOutput(output = '') {
  const text = String(output ?? '');
  for (const { kind, re } of PANIC_PATTERNS) {
    const m = re.exec(text);
    if (m) {
      const failingType = (m[1] || m[2] || '').trim();
      return {
        kind,
        failingType,
        excerpt: m[0].trim().slice(0, 140),
      };
    }
  }
  return null;
}

/**
 * Inspect an edit (`oldText -> newText`) for a semantic replacement of a panicking operator/call.
 * Returns `{ kind, key, oldExpr, newExpr, scanRegex, excludeLineRegex? }` or null.
 */
export function detectSemanticOperatorSwap(oldText = '', newText = '', panicKind = null) {
  const oldStr = String(oldText ?? '');
  const newStr = String(newText ?? '');
  if (!oldStr || !newStr || oldStr === newStr) return null;

  // 1. Equality/inequality on method calls replaced with `.Equals(...)` / `.Equal(...)` / `reflect.DeepEqual(...)` / `cmp.Equal(...)`
  if (!panicKind || panicKind === 'uncomparable_type') {
    const oldEq =
      /\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.([A-Za-z_]\w*)\(\)\s*([!=]=)\s*[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.\1\(\)/.exec(
        oldStr,
      );
    if (oldEq) {
      const method = oldEq[1];
      const safeRe = new RegExp(
        `(?:\\.${escapeRe(method)}\\(\\)\\.(?:Equals|Equal|equals)\\s*\\(|\\b(?:reflect\\.DeepEqual|cmp\\.Equal)\\s*\\()`,
      );
      if (safeRe.test(newStr)) {
        const usedDeepEqual = /\b(?:reflect\.DeepEqual|cmp\.Equal)\s*\(/.test(newStr);
        const scanRegex = new RegExp(
          `\\b[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*\\.${escapeRe(method)}\\(\\)\\s*[!=]=\\s*[A-Za-z_]\\w*(?:\\.[A-Za-z_]\\w*)*\\.${escapeRe(method)}\\(\\)`,
        );
        return {
          kind: 'uncomparable_type',
          key: `method_eq:${method}`,
          oldExpr: `x.${method}() == / != y.${method}()`,
          newExpr: usedDeepEqual
            ? `reflect.DeepEqual(x.${method}(), y.${method}())`
            : `x.${method}().Equals(y.${method}())`,
          scanRegex,
        };
      }
    }
  }

  // 2. Unhashable set/dict operations replaced with a canonicalizer/freezer helper
  if (!panicKind || panicKind === 'unhashable_type') {
    const oldAdd = /\b([A-Za-z_]\w*)\.add\(\s*([A-Za-z_]\w*)\s*\)/.exec(oldStr);
    if (oldAdd) {
      const [, setName, argName] = oldAdd;
      const newWrapped = new RegExp(
        `\\b${escapeRe(setName)}\\.add\\(\\s*([A-Za-z_]\\w*)\\s*\\(\\s*${escapeRe(argName)}\\s*\\)`,
      ).exec(newStr);
      const newKeyVar = new RegExp(
        `\\b([A-Za-z_]\\w*)\\s*\\(\\s*${escapeRe(argName)}\\s*\\)[\\s\\S]{0,120}\\b${escapeRe(setName)}\\.add\\(`,
      ).exec(newStr);
      const helper = newWrapped?.[1] ?? newKeyVar?.[1];
      if (helper) {
        return {
          kind: 'unhashable_type',
          key: `py_set_add:${helper}`,
          oldExpr: '<set>.add(<raw_obj>) / <raw_obj> in <set>',
          newExpr: `<set>.add(${helper}(<raw_obj>))`,
          scanRegex: /\b[A-Za-z_]\w*\.add\(\s*(?!(?:key|k|id|name|str|int|tuple|frozenset)\b)[A-Za-z_]\w*\s*\)/,
          excludeLineRegex: new RegExp(`\\b${escapeRe(helper)}\\s*\\(`),
        };
      }
    }

    const oldIdx = /\b([A-Za-z_]\w*)\[\s*([A-Za-z_]\w*)\s*\]/.exec(oldStr);
    if (oldIdx) {
      const [, dictName, argName] = oldIdx;
      const newWrapped = new RegExp(
        `\\b${escapeRe(dictName)}\\[\\s*([A-Za-z_]\\w*)\\s*\\(\\s*${escapeRe(argName)}\\s*\\)\\s*\\]`,
      ).exec(newStr);
      const newKeyVar = new RegExp(
        `\\b([A-Za-z_]\\w*)\\s*\\(\\s*${escapeRe(argName)}\\s*\\)[\\s\\S]{0,120}\\b${escapeRe(dictName)}\\[`,
      ).exec(newStr);
      const helper = newWrapped?.[1] ?? newKeyVar?.[1];
      if (helper) {
        return {
          kind: 'unhashable_type',
          key: `py_dict_key:${dictName}:${helper}`,
          oldExpr: `${dictName}[<raw_key>]`,
          newExpr: `${dictName}[${helper}(<raw_key>)]`,
          scanRegex: new RegExp(
            `\\b(?:${escapeRe(dictName)}|cache|memo|seen|index)\\[\\s*(?!(?:key|k|idx|i|name|${escapeRe(helper)})\\b)[A-Za-z_]\\w*\\s*\\]`,
          ),
          excludeLineRegex: new RegExp(`\\b${escapeRe(helper)}\\s*\\(`),
        };
      }
    }
  }

  // 3. Bare JSON.stringify(...) or json.dumps(...) replaced with a safe serializer / replacer
  if (!panicKind || panicKind === 'json_serialize_error') {
    if (/\bJSON\.stringify\s*\(\s*[^,)]+\s*\)/.test(oldStr) && !/\bJSON\.stringify\s*\(\s*[^,)]+\s*\)/.test(newStr)) {
      const safeHelper = /\b((?:safe|canonical|stable|encode|serialize)[A-Za-z0-9_]*)\s*\(/.exec(newStr);
      const hasReplacer = /\bJSON\.stringify\s*\(\s*[^,)]+\s*,/.test(newStr);
      if (safeHelper || hasReplacer) {
        const replacementName = safeHelper ? `${safeHelper[1]}(...)` : 'JSON.stringify(..., replacer)';
        return {
          kind: 'json_serialize_error',
          key: `js_json_stringify:${replacementName}`,
          oldExpr: 'JSON.stringify(value)',
          newExpr: replacementName,
          scanRegex: /\bJSON\.stringify\s*\(\s*[^,)]+\s*\)/,
          excludeLineRegex: /function\s+(?:safe|canonical|stable|encode|serialize)[A-Za-z0-9_]*/,
        };
      }
    }
    if (/\bjson\.dumps\s*\(\s*[^,)]+\s*\)/.test(oldStr)) {
      const hasDefault = /\bjson\.dumps\s*\([^)]*\bdefault\s*=/.test(newStr);
      const safeHelper = /\b((?:safe|canonical|encode)_?[a-z0-9_]*)\s*\(/.exec(newStr);
      if (hasDefault || safeHelper) {
        return {
          kind: 'json_serialize_error',
          key: 'py_json_dumps',
          oldExpr: 'json.dumps(value)',
          newExpr: hasDefault ? 'json.dumps(value, default=...)' : `${safeHelper[1]}(value)`,
          scanRegex: /\bjson\.dumps\s*\(\s*[^,)]+\s*\)/,
        };
      }
    }
  }

  return null;
}

/**
 * Diff pre-edit vs post-edit file text into compact `{ oldText, newText }` slices
 * when raw tool arguments are absent or whole-file writes were used.
 */
export function extractChangedLineSlices(beforeText = '', afterText = '') {
  const beforeLines = String(beforeText ?? '').split(/\r?\n/);
  const afterLines = String(afterText ?? '').split(/\r?\n/);
  const beforeCounts = new Map();
  const afterCounts = new Map();
  for (const l of beforeLines) beforeCounts.set(l, (beforeCounts.get(l) ?? 0) + 1);
  for (const l of afterLines) afterCounts.set(l, (afterCounts.get(l) ?? 0) + 1);

  const removed = [];
  const added = [];
  const remBudget = new Map(afterCounts);
  for (const l of beforeLines) {
    const c = remBudget.get(l) ?? 0;
    if (c > 0) remBudget.set(l, c - 1);
    else removed.push(l);
  }
  const addBudget = new Map(beforeCounts);
  for (const l of afterLines) {
    const c = addBudget.get(l) ?? 0;
    if (c > 0) addBudget.set(l, c - 1);
    else added.push(l);
  }
  return { oldText: removed.join('\n'), newText: added.join('\n') };
}

export function scanModifiedFilesForRemainingSites(cwd, modifiedFiles = [], swap) {
  if (!cwd || !swap?.scanRegex) return [];
  const sites = [];
  const uniqueFiles = [...new Set(modifiedFiles.map(toPosix))];
  for (const rel of uniqueFiles) {
    if (!rel || isTestFile(rel)) continue;
    if (!resolveInsideCheckout(cwd, rel).ok) continue;
    const abs = join(cwd, rel);
    if (!existsSync(abs)) continue;
    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (isCommentLine(line)) continue;
      if (swap.excludeLineRegex && swap.excludeLineRegex.test(line)) continue;
      if (swap.scanRegex.test(line)) {
        if (
          swap.kind === 'json_serialize_error' &&
          /replacer|seen\.has|typeof\s+\w+\s*===\s*['"]bigint['"]/.test(line)
        ) {
          continue;
        }
        sites.push({ path: rel, line: i + 1, code: line.trim().slice(0, 120) });
        if (sites.length >= 8) return sites;
      }
    }
  }
  return sites;
}

export function formatPostPanicSweepNote({ panic, swap, sites }) {
  const siteLines = sites.map((s) => `  - ${s.path}:${s.line}: ${s.code}`).join('\n');
  return [
    `[post-panic-operator-sibling-sweep] A recent test run hit a runtime error (${panic.excerpt}), and your edit just replaced \`${swap.oldExpr}\` with \`${swap.newExpr}\`.`,
    'Other modified production line(s) still use the old expression:',
    siteLines,
    'Inspect each listed site now: replace ONLY sites that operate on the failing/composite type (leave genuinely comparable reflection/scalar comparisons intact), and add one test passing composite/non-scalar inputs through the real production caller alongside a scalar control.',
  ].join('\n');
}

export function createPanicOperatorSweepTracker({ panicWindowTurns = 12 } = {}) {
  const recentPanics = [];
  const deliveredKeys = new Set();
  const modifiedProdFiles = new Set();

  return {
    recordModifiedFile(relPath) {
      const clean = toPosix(relPath);
      if (clean && !isTestFile(clean)) modifiedProdFiles.add(clean);
    },

    observeCommandResult({ output = '', exitCode = 0, turn = 0 } = {}) {
      if (exitCode === 0) return null;
      const panic = detectRuntimePanicInOutput(output);
      if (panic) {
        recentPanics.push({ ...panic, turn });
      }
      return panic;
    },

    observeEdit({ filePath = '', oldText = '', newText = '', cwd = null, modifiedFiles = null, turn = 0 } = {}) {
      const clean = toPosix(filePath);
      if (clean && !isTestFile(clean)) modifiedProdFiles.add(clean);
      const activePanic = [...recentPanics].reverse().find((p) => turn - p.turn <= panicWindowTurns);
      if (!activePanic) return null;

      const swap = detectSemanticOperatorSwap(oldText, newText, activePanic.kind);
      if (!swap) return null;

      const candidates = modifiedFiles
        ? [...new Set([...modifiedFiles.map(toPosix), ...modifiedProdFiles])]
        : [...modifiedProdFiles];
      const sites = scanModifiedFilesForRemainingSites(cwd, candidates, swap);
      if (sites.length === 0) return null;

      const dedupKey = `${swap.key}::${sites.map((s) => `${s.path}:${s.line}`).join(',')}`;
      if (deliveredKeys.has(dedupKey)) return null;
      deliveredKeys.add(dedupKey);

      return {
        triggered: true,
        panic: activePanic,
        swap,
        sites,
        note: formatPostPanicSweepNote({ panic: activePanic, swap, sites }),
      };
    },

    getState() {
      return {
        recentPanics: [...recentPanics],
        deliveredCount: deliveredKeys.size,
        modifiedProdFiles: [...modifiedProdFiles],
      };
    },

    reset() {
      recentPanics.length = 0;
      deliveredKeys.clear();
      modifiedProdFiles.clear();
    },
  };
}
