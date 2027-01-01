// Prototype for Study 38 (`post-panic-operator-sibling-sweep`)
// Deterministic ($0-LLM) reactive post-panic operator-replacement sibling sweep.
// Fires ONLY when:
//   1. A test/build command in the current session failed with a runtime type/comparison/
//      hashing/serialization panic or TypeError, AND
//   2. A subsequent edit replaces the failing operator/call form with a semantic helper
//      (e.g. `a.Type() != b.Type()` -> `!a.Type().Equals(b.Type())`, raw `seen.add(x)` ->
//      `seen.add(canonical_key(x))`, or bare `JSON.stringify(x)` -> `safeJson(x)`), AND
//   3. One or more earlier/sibling lines in session-modified production files STILL contain
//      the old operator/call form.
// Zero blanket bans: explicitly instructs the builder to check which remaining sites share
// the failing type and preserve genuinely comparable/reflection/scalar comparisons.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const RE_TEST_PATH =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:\.|_)(?:test|spec)\.[A-Za-z0-9]+$|^test_[^/]+\.py$/i;

const PANIC_PATTERNS = [
  {
    kind: 'uncomparable_type',
    re: /comparing uncomparable type\s+([A-Za-z0-9_.*\[\]()\/]+)/i,
  },
  {
    kind: 'unhashable_type',
    re: /(?:hash of unhashable type\s+([A-Za-z0-9_.*\[\]()\/]+)|TypeError:\s+unhashable type:\s*['"]?([A-Za-z0-9_.]+)['"]?)/i,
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

function isCommentLine(line) {
  const t = line.trim();
  return !t || t.startsWith('//') || t.startsWith('#') || t.startsWith('/*') || t.startsWith('*');
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Inspect an edit (oldText -> newText) for a semantic replacement of a panicking operator/call.
 * Returns a pattern descriptor `{ kind, oldExpr, newExpr, scanRegex, label }` or null.
 */
export function detectSemanticOperatorSwap(oldText = '', newText = '', panicKind = null) {
  const oldStr = String(oldText ?? '');
  const newStr = String(newText ?? '');
  if (!oldStr || !newStr || oldStr === newStr) return null;

  // 1. Equality/inequality on method calls replaced with `.Equals(...)` / `.Equal(...)` / `.equals(...)`
  if (!panicKind || panicKind === 'uncomparable_type') {
    const oldEq = /\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.([A-Za-z_]\w*)\(\)\s*([!=]=)\s*[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*\.\1\(\)/.exec(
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
          newExpr: usedDeepEqual ? `reflect.DeepEqual(x.${method}(), y.${method}())` : `x.${method}().Equals(y.${method}())`,
          scanRegex,
        };
      }
    }
  }

  // 2. Python unhashable set/dict operations replaced with a canonicalizer/freezer helper
  if (!panicKind || panicKind === 'unhashable_type') {
    // a) set.add(x) or `x in seen` -> set.add(helper(x)) / `helper(x) in seen`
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
          oldExpr: `<set>.add(<raw_obj>) / <raw_obj> in <set>`,
          newExpr: `<set>.add(${helper}(<raw_obj>))`,
          // Match `.add(ident)` where ident is not already wrapped in a call and not a key variable
          scanRegex: /\b[A-Za-z_]\w*\.add\(\s*(?!(?:key|k|id|name|str|int|tuple|frozenset)\b)[A-Za-z_]\w*\s*\)/,
          excludeLineRegex: new RegExp(`\\b${escapeRe(helper)}\\s*\\(`),
        };
      }
    }
    // b) dict[x] -> dict[helper(x)]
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

  // 3. Bare JSON.stringify(...) or json.dumps(...) replaced with a safe serializer helper / replacer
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

export function scanModifiedFilesForRemainingSites(cwd, modifiedFiles = [], swap) {
  if (!cwd || !swap?.scanRegex) return [];
  const sites = [];
  const uniqueFiles = [...new Set(modifiedFiles.map((f) => String(f ?? '').replaceAll('\\', '/').replace(/^\.\//, '')))];
  for (const rel of uniqueFiles) {
    if (!rel || RE_TEST_PATH.test(rel)) continue;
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
        // For JS/TS safe serializer helper definitions, skip the single internal line inside the helper itself
        if (swap.kind === 'json_serialize_error' && /replacer|seen\.has|typeof\s+\w+\s*===\s*['"]bigint['"]/.test(line)) {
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
    `Other modified production line(s) still use the old expression:`,
    siteLines,
    `Inspect each listed site now: replace ONLY sites that operate on the failing/composite type (leave genuinely comparable reflection/scalar comparisons intact), and add one test passing composite/non-scalar inputs through the real production caller alongside a scalar control.`,
  ].join('\n');
}

export function createPanicOperatorSweepTracker({ panicWindowTurns = 12 } = {}) {
  const recentPanics = [];
  const deliveredKeys = new Set();
  const modifiedProdFiles = new Set();

  return {
    recordModifiedFile(relPath) {
      const clean = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
      if (clean && !RE_TEST_PATH.test(clean)) modifiedProdFiles.add(clean);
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
      const clean = String(filePath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
      if (clean && !RE_TEST_PATH.test(clean)) modifiedProdFiles.add(clean);
      const activePanic = [...recentPanics].reverse().find((p) => turn - p.turn <= panicWindowTurns);
      if (!activePanic) return null;

      const swap = detectSemanticOperatorSwap(oldText, newText, activePanic.kind);
      if (!swap) return null;

      const candidates = modifiedFiles ? [...new Set([...modifiedFiles, ...modifiedProdFiles])] : [...modifiedProdFiles];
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
  };
}
