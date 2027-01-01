// Language-agnostic $0-LLM Exception-Scope, Enforcement-Option Parity & Cached-Delegate
// Counterexample Audit (`exception-and-cached-delegate-audit`, Study 25 — promoted from PR #1000).
//
// Three $0 structural + test-falsification checks (zero hardcoded benchmark/task tokens):
//   1. `explain_early_stub_and_enforcement_option_parity` (mode `early_stub_return`):
//      Fires when an `explain*`/`plan*`/`inspect*` function returns an early hardcoded zero/false
//      stub (`has*: false`, zero counts, empty arrays) on a budget/limit guard before structural
//      analysis, without an over-budget structural metadata test.
//   2. `explain_early_stub_and_enforcement_option_parity` (mode `enforcement_option_parity`):
//      Fires when a translation/rewrite mapping option (`*_translate_map`, `*_rewrite_map`,
//      `*TranslateMap`, `*RewriteMap`) is applied in `explain*`/policy helpers while omitted from
//      modified live execution/enforcement paths, without a live enforcement denial test.
//   3. `cached_delegate_hierarchical_composition_check`:
//      Fires when production code pairs delegate caching/memoization with hierarchical prefix/name
//      transformation composition without a single warm-inner-then-2-level-nested test on the same
//      shared mapper compared against a fresh cold mapper.
//
// Operates strictly as a pre-F0 / post-repair 1-bullet green-test advisory (at most twice after a clear and reversal)
// and/or evidence-gated `$0` isolated-reviewer counter-derivation audit block (`<= 2` deliveries/build,
// `0` mandatory finish holds).

import { execFileSync } from 'node:child_process';
import { splitIntoTestBlocks } from '../../test-blocks.mjs';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';
import { parseUnifiedPatch, stripCommentsAndStrings } from './boundary-purity-audit.mjs';

const CODE_EXT_RE = /\.(?:py|m?js|cjs|tsx?|go|java|rs|ex|kt|cs|rb)$/i;
const EXTRA_TEST_DATA_RE = /(?:^|\/)test-data\/|\.test$/i;

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

function isTestOrFixturePath(rel) {
  return isBaselineTestFilePath(rel) || EXTRA_TEST_DATA_RE.test(rel);
}

function splitRustInlineTestTail(source, filePath = '') {
  const raw = String(source ?? '');
  if (!String(filePath).endsWith('.rs')) return { prodSource: raw, inlineTestSource: '' };
  const m = /#\[\s*cfg\s*\(\s*test\s*\)\s*\]/.exec(raw);
  if (!m) return { prodSource: raw, inlineTestSource: '' };
  return {
    prodSource: raw.slice(0, m.index),
    inlineTestSource: raw.slice(m.index),
  };
}

function loadCheckoutSource(pf, cwd) {
  if (cwd && pf?.path && resolveInsideCheckout(cwd, pf.path).ok) {
    const disk = readAuditSource(cwd, pf.path);
    if (typeof disk === 'string') {
      return pf.path.endsWith('.rs') ? splitRustInlineTestTail(disk, pf.path).prodSource : disk;
    }
  }
  return String(pf?.withContext ?? pf?.added ?? '');
}

function attachPatchContext(patchText, parsedEntries) {
  if (!patchText || !Array.isArray(parsedEntries) || parsedEntries.length === 0) return parsedEntries;
  const contextByPath = new Map();
  let curPath = null;
  let buf = [];
  const flush = () => {
    if (curPath && buf.length > 0) {
      const prev = contextByPath.get(curPath);
      contextByPath.set(curPath, prev ? `${prev}\n${buf.join('\n')}` : buf.join('\n'));
    }
    buf = [];
  };
  for (const line of String(patchText).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flush();
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      curPath = m ? toPosix(m[2].trim()) : null;
      continue;
    }
    if (!curPath) continue;
    if (
      line.startsWith('index ') ||
      line.startsWith('--- ') ||
      line.startsWith('+++ ') ||
      line.startsWith('@@ ') ||
      line.startsWith('\\ No newline')
    ) {
      continue;
    }
    if (line.startsWith('+') || line.startsWith(' ')) {
      buf.push(line.slice(1));
    }
  }
  flush();
  return parsedEntries.map((entry) =>
    contextByPath.has(entry.path) ? { ...entry, withContext: contextByPath.get(entry.path) } : entry,
  );
}

function collectWorkspaceProdAndTestChanges(cwd, baseRef = 'HEAD') {
  if (!cwd) return { prodFiles: [], testFiles: [] };
  const prodByPath = new Map();
  const testByPath = new Map();
  try {
    const statusOut = execFileSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untrackedSet = new Set();
    for (const line of statusOut.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const code = line.slice(0, 2);
      let raw = line.slice(3).trim();
      const arrow = raw.indexOf(' -> ');
      if (arrow !== -1) raw = raw.slice(arrow + 4).trim();
      const rel = toPosix(raw.replace(/^"|"$/g, ''));
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 6 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      const diskText = readAuditSource(cwd, entry.path);
      if (diskText === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { ...entry, added: diskText });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { inlineTestSource } = splitRustInlineTestTail(diskText, entry.path);
        prodByPath.set(entry.path, entry);
        if (inlineTestSource.trim()) {
          testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
        }
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isTestOrFixturePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) {
          prodByPath.set(rel, { path: rel, isTest: false, added: prodSource, removed: '' });
        }
        if (inlineTestSource.trim()) {
          testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
        }
      }
    }
  } catch {
    // non-git or timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

// ============================================================================
// Sub-check A1: Early Budget/Limit Stub Return Inside explain* / plan* / inspect*
// ============================================================================

const BUDGET_TOKEN_SRC =
  '(?:budgetMode|budget_mode|budget|max_?source_?bytes|maxSourceBytes|max_?bytes|maxBytes|source_?bytes|sourceBytes|max_?size|maxSize|size_?limit|sizeLimit|byte_?limit|byteLimit)';

const BUDGET_GUARD_RE = new RegExp(
  `(?:\\b${BUDGET_TOKEN_SRC}\\b[\\s\\S]{0,260}(?:>|>=|<=\\s*limit\\b|exceeded|abort|enforce|fast_?fail|fastFail)|(?:>|>=)\\s*(?:[A-Za-z0-9_.]*${BUDGET_TOKEN_SRC}))`,
  'i',
);

const EXPLAIN_ENTRY_NAME_RE = /(?:explain|plan|inspect)/i;
const EXPLAIN_HELPER_BUILDER_PREFIX_RE =
  /^(?:build|make|create|empty|default|format|render|serialize|parse|validate|normalize|capture)[A-Z_]/i;

function parseParamNames(rawParams) {
  if (!rawParams || typeof rawParams !== 'string') return [];
  const names = [];
  let depth = 0;
  let cur = '';
  for (const ch of rawParams) {
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      names.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) names.push(cur);
  return names
    .map((part) => {
      const lhs = part.split('=')[0].split(':')[0].trim().replace(/^\.\.\./, '').trim();
      const m = /^([A-Za-z_$][A-Za-z0-9_$]*)$/.exec(lhs);
      return m ? m[1] : null;
    })
    .filter((v, idx) => !(idx === 0 && (v === 'self' || v === 'cls')));
}

function extractModuleFunctions(code, isPy) {
  const fnMap = new Map();
  const lines = code.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const m =
      /^[ \t]*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(ln) ||
      /^[ \t]*(?:export\s+)?const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{/.exec(ln) ||
      /^[ \t]*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(ln) ||
      /^[ \t]*func\s+(?:\([^)]+\)\s*)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(ln) ||
      /^[ \t]*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)(?:<[^>]+>)?\s*\(/.exec(ln);
    if (!m) continue;
    const name = m[1];
    const openParenIdx = m[0].lastIndexOf('(');
    let paramBuf = '';
    let pDepth = 0;
    let sigEndLine = i;
    let sigEndColumn = -1;
    for (let j = i; j < Math.min(lines.length, i + 20) && sigEndColumn < 0; j += 1) {
      const seg = j === i ? ln.slice(openParenIdx) : lines[j];
      for (let k = 0; k < seg.length; k += 1) {
        const ch = seg[k];
        if (ch === '(') {
          pDepth += 1;
          if (pDepth > 1) paramBuf += ch;
        } else if (ch === ')') {
          pDepth -= 1;
          if (pDepth === 0) {
            sigEndLine = j;
            sigEndColumn = (j === i ? openParenIdx : 0) + k + 1;
            break;
          }
          paramBuf += ch;
        } else if (pDepth >= 1) {
          paramBuf += ch;
        }
      }
      if (sigEndColumn < 0) paramBuf += ' ';
    }
    if (sigEndColumn < 0) continue;

    if (!isPy) {
      const sigTail = lines.slice(sigEndLine, Math.min(lines.length, sigEndLine + 3)).join(' ');
      if (!sigTail.includes('{') || /^\s*[^({\n]*;\s*$/.test(lines[sigEndLine])) continue;
    }

    const params = parseParamNames(paramBuf);
    const baseIndent = (ln.match(/^[ \t]*/) || [''])[0].length;
    // Start after the parameter list so the declaration is never treated as a call.
    const collected = [lines[sigEndLine].slice(sigEndColumn)];
    if (isPy) {
      for (let j = sigEndLine + 1; j < Math.min(lines.length, i + 220); j += 1) {
        const cur = lines[j];
        if (cur.trim() && (cur.match(/^[ \t]*/) || [''])[0].length <= baseIndent && !/^[ \t]*[#@)]/.test(cur)) {
          break;
        }
        collected.push(cur);
      }
    } else {
      let depth = 0;
      let started = false;
      for (let j = sigEndLine; j < Math.min(lines.length, i + 300); j += 1) {
        if (j > sigEndLine) collected.push(lines[j]);
        for (const ch of collected.at(-1)) {
          if (ch === '{') {
            depth += 1;
            started = true;
          } else if (ch === '}') {
            depth -= 1;
          }
        }
        if (started && depth <= 0) break;
      }
      if (!started) continue;
    }
    const isExplainEntry = EXPLAIN_ENTRY_NAME_RE.test(name) && !EXPLAIN_HELPER_BUILDER_PREFIX_RE.test(name);
    fnMap.set(name, { name, params, body: collected.join('\n'), isExplainEntry });
  }
  return fnMap;
}

function countInlineStubSignals(retSlice) {
  let stubSignals = 0;
  if (/(?:["']?(?:has[A-Z_][A-Za-z0-9_]*|runes|typescript)["']?\s*:\s*(?:false|False)\b)/.test(retSlice)) {
    stubSignals += 1;
  }
  if (
    /(?:["']?(?:total[A-Z_]\w*|[a-z_]+_count|[a-z]+Count|maxDepth|max_depth|maxDerivedDepth|nodeCount|ruleCount|block_count|effectCount|scopedSelectors|globalSelectors|unusedSelectors)["']?\s*:\s*0\b)/.test(
      retSlice,
    )
  ) {
    stubSignals += 1;
  }
  if (/:\s*\[\s*\]/.test(retSlice)) stubSignals += 1;
  return stubSignals;
}

function hasInlineStubObject(slice) {
  const retMatch = /\breturn\s*(?:\(\s*)?(?:&?[A-Za-z0-9_.]+\s*)?\{/.exec(slice);
  if (!retMatch) return false;
  const objSlice = slice.slice(retMatch.index, retMatch.index + 1200);
  return countInlineStubSignals(objSlice) >= 2;
}

function isStubFactoryFunction(fn) {
  if (!fn || fn.isExplainEntry) return false;
  if (STRUCTURAL_PARSE_CALL_RE.test(fn.body) || BUDGET_GUARD_RE.test(fn.body) ||
      /\b(?:analyze\w*|compile_inner|compile_module_inner)\s*\(/.test(fn.body)) {
    return false;
  }
  return hasInlineStubObject(fn.body);
}

function isBudgetGuardHelperFunction(fn) {
  if (!fn || fn.isExplainEntry) return false;
  if (!BUDGET_GUARD_RE.test(fn.body)) return false;
  return /\breturn\b/.test(fn.body);
}

const NULL_OBSERVED_METRIC_RE =
  /(?:["']?observed["']?\s*:\s*(?:null|None)\b|["']?(?:templateDepth|template_depth|templateNodes|template_nodes|cssSelectors|css_selectors|reactiveEffects|reactive_effects|derivedDepth|derived_depth|maxDepth|max_depth|nodeCount|node_count)["']?\s*:\s*(?:null|None)\b)/g;

const PREPARSE_REPORT_HELPER_NAME_RE =
  /(?:preparse|pre_parse)[A-Za-z0-9_]*(?:report|budget|eval\w*)/i;

function isNullObservedReportFactory(fn) {
  if (!fn || fn.isExplainEntry) return false;
  if (
    STRUCTURAL_PARSE_CALL_RE.test(fn.body) ||
    /\b(?:analyze\w*|compile_inner|compile_module_inner)\s*\(/.test(fn.body)
  ) {
    return false;
  }
  // Exclude depth/recursion abort report builders invoked strictly on parser abort errors
  if (/(?:depth_?abort|recursion_?abort|abort_?report)/i.test(fn.name)) return false;
  if (PREPARSE_REPORT_HELPER_NAME_RE.test(fn.name)) return true;
  const matches = fn.body.match(NULL_OBSERVED_METRIC_RE) || [];
  return matches.length >= 3;
}

function splitTopLevelCallArgs(rawArgs) {
  const args = [];
  let depth = 0;
  let cur = '';
  for (const ch of rawArgs) {
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      args.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) args.push(cur.trim());
  return args;
}

function isUnreachableUnderBoundBools(prefixBeforeReturn, boundBoolParams) {
  if (!boundBoolParams || boundBoolParams.size === 0) return false;
  const tail = prefixBeforeReturn.slice(-160);
  for (const [param, val] of boundBoolParams.entries()) {
    const esc = param.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (val === true) {
      const negIfRe = new RegExp(
        `\\bif\\s*(?:\\(\\s*(?:!\\s*${esc}|${esc}\\s*===?\\s*false)\\s*\\)|not\\s+${esc}\\s*:)(?:\\s*\\{[^{}]*|[^{};]*)$`,
      );
      if (negIfRe.test(tail)) return true;
    } else if (val === false) {
      const posIfRe = new RegExp(
        `\\bif\\s*(?:\\(\\s*(?:${esc}|${esc}\\s*===?\\s*true)\\s*\\)|${esc}\\s*:)(?:\\s*\\{[^{}]*|[^{};]*)$`,
      );
      if (posIfRe.test(tail)) return true;
    }
  }
  return false;
}

function extractReturnStatementSlice(windowText, retOffset) {
  const rest = windowText.slice(retOffset, retOffset + 900);
  let paren = 0;
  let brace = 0;
  let bracket = 0;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
    if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace = Math.max(0, brace - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === ';' && paren === 0 && brace === 0 && bracket === 0) {
      return rest.slice(0, i + 1);
    } else if (ch === '\n' && paren === 0 && brace === 0 && bracket === 0 && i > 6) {
      const after = rest.slice(i + 1).trimStart();
      if (!after.startsWith('.') && !after.startsWith('?') && !after.startsWith(':')) {
        return rest.slice(0, i);
      }
    }
  }
  return rest;
}

function returnExprProducesStub(retSlice, fnMap, stubFactories) {
  if (hasInlineStubObject(retSlice)) return true;
  for (const factoryName of stubFactories) {
    const esc = factoryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${esc}\\s*\\(`).test(retSlice)) return true;
  }
  for (const m of retSlice.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g)) {
    const callee = m[1];
    if (callee === 'return') continue;
    const helper = fnMap.get(callee);
    if (!helper || helper.isExplainEntry) continue;
    // Guarded delegates need the caller's boolean arguments and parse boundary.
    if (BUDGET_GUARD_RE.test(helper.body) || STRUCTURAL_PARSE_CALL_RE.test(helper.body)) continue;
    for (const factoryName of stubFactories) {
      const esc = factoryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${esc}\\s*\\(`).test(helper.body)) return true;
    }
  }
  return false;
}

function isInsideCatchBlock(body, targetOffset) {
  const prefix = body.slice(0, targetOffset);
  for (const m of prefix.matchAll(/\bcatch\s*(?:\([^)]*\))?\s*\{/g)) {
    const braceStart = m.index + m[0].length - 1;
    let depth = 0;
    let closedBeforeTarget = false;
    for (let i = braceStart; i < targetOffset; i += 1) {
      const ch = body[i];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth <= 0) {
          closedBeforeTarget = true;
          break;
        }
      }
    }
    if (!closedBeforeTarget && depth > 0) return true;
  }
  return false;
}

const STRUCTURAL_PARSE_CALL_RE =
  /\b(?:_parse|parse_stylesheet|parseAst|parse_ast|parseModule|parse_module|parseComponent|parse_component|analyze_module|analyze_component\w*|analyzeAst|analyze_ast|buildAst|build_ast)\s*\(/;

function findBudgetGuardOffsets(body, budgetGuardHelpers) {
  const offsets = [];
  for (const m of body.matchAll(new RegExp(BUDGET_GUARD_RE.source, 'gi'))) {
    offsets.push(m.index);
  }
  for (const helperName of budgetGuardHelpers) {
    const esc = helperName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${esc}\\s*\\(`, 'g');
    for (const m of body.matchAll(re)) {
      offsets.push(m.index);
    }
  }
  return [...new Set(offsets)].sort((a, b) => a - b);
}

function explainEntryHasEarlyBudgetStub(
  fn,
  fnMap,
  stubFactories,
  budgetGuardHelpers,
  boundBoolParams = new Map(),
  visited = new Set([fn.name]),
  depth = 0,
) {
  for (const guardIdx of findBudgetGuardOffsets(fn.body, budgetGuardHelpers)) {
    if (isInsideCatchBlock(fn.body, guardIdx)) continue;
    if (STRUCTURAL_PARSE_CALL_RE.test(fn.body.slice(0, guardIdx))) continue;
    const windowText = fn.body.slice(guardIdx, guardIdx + 900);
    for (const rm of windowText.matchAll(/\breturn\b/g)) {
      const retOffset = rm.index;
      const absRetOffset = guardIdx + retOffset;
      if (isInsideCatchBlock(fn.body, absRetOffset)) continue;
      const prefix = windowText.slice(0, retOffset);
      if (STRUCTURAL_PARSE_CALL_RE.test(prefix)) break;
      if (isUnreachableUnderBoundBools(fn.body.slice(0, absRetOffset), boundBoolParams)) continue;
      const retSlice = extractReturnStatementSlice(windowText, retOffset);
      if (returnExprProducesStub(retSlice, fnMap, stubFactories)) {
        return true;
      }
    }
  }

  if (depth >= 2) return false;

  for (const cm of fn.body.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^();]{0,240})\)/g)) {
    const calleeName = cm[1];
    if (!fnMap.has(calleeName) || visited.has(calleeName)) continue;
    const beforeCall = fn.body.slice(0, cm.index);
    if (STRUCTURAL_PARSE_CALL_RE.test(beforeCall)) break;
    if (isInsideCatchBlock(fn.body, cm.index) || isUnreachableUnderBoundBools(beforeCall, boundBoolParams)) continue;
    const target = fnMap.get(calleeName);
    const rawArgs = splitTopLevelCallArgs(cm[2] ?? '');
    const childBools = new Map();
    for (let idx = 0; idx < Math.min(target.params.length, rawArgs.length); idx += 1) {
      const arg = rawArgs[idx];
      const paramName = target.params[idx];
      if (!paramName) continue;
      if (arg === 'true' || arg === 'True') childBools.set(paramName, true);
      else if (arg === 'false' || arg === 'False') childBools.set(paramName, false);
      else if (boundBoolParams.has(arg)) childBools.set(paramName, boundBoolParams.get(arg));
    }
    const nextVisited = new Set(visited);
    nextVisited.add(calleeName);
    if (
      explainEntryHasEarlyBudgetStub(
        target,
        fnMap,
        stubFactories,
        budgetGuardHelpers,
        childBools,
        nextVisited,
        depth + 1,
      )
    ) {
      return true;
    }
  }
  return false;
}

function explainEntrySubstitutesPreparseReport(
  fn,
  fnMap,
  nullReportFactories,
  budgetGuardHelpers,
  boundBoolParams = new Map(),
  visited = new Set([fn.name]),
  depth = 0,
) {
  if (nullReportFactories.size === 0) return false;
  for (const guardIdx of findBudgetGuardOffsets(fn.body, budgetGuardHelpers)) {
    if (isInsideCatchBlock(fn.body, guardIdx)) continue;
    const windowText = fn.body.slice(guardIdx, guardIdx + 650);
    for (const factoryName of nullReportFactories) {
      const esc = factoryName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`\\b${esc}\\s*\\(`).exec(windowText);
      if (!m) continue;
      const absCallOffset = guardIdx + m.index;
      if (isInsideCatchBlock(fn.body, absCallOffset)) continue;
      if (isUnreachableUnderBoundBools(fn.body.slice(0, absCallOffset), boundBoolParams)) continue;
      return true;
    }
  }

  if (depth >= 2) return false;

  for (const cm of fn.body.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^();]{0,240})\)/g)) {
    const calleeName = cm[1];
    if (!fnMap.has(calleeName) || visited.has(calleeName)) continue;
    const beforeCall = fn.body.slice(0, cm.index);
    if (isInsideCatchBlock(fn.body, cm.index) || isUnreachableUnderBoundBools(beforeCall, boundBoolParams)) continue;
    const target = fnMap.get(calleeName);
    const rawArgs = splitTopLevelCallArgs(cm[2] ?? '');
    const childBools = new Map();
    for (let idx = 0; idx < Math.min(target.params.length, rawArgs.length); idx += 1) {
      const arg = rawArgs[idx];
      const paramName = target.params[idx];
      if (!paramName) continue;
      if (arg === 'true' || arg === 'True') childBools.set(paramName, true);
      else if (arg === 'false' || arg === 'False') childBools.set(paramName, false);
      else if (boundBoolParams.has(arg)) childBools.set(paramName, boundBoolParams.get(arg));
    }
    const nextVisited = new Set(visited);
    nextVisited.add(calleeName);
    if (
      explainEntrySubstitutesPreparseReport(
        target,
        fnMap,
        nullReportFactories,
        budgetGuardHelpers,
        childBools,
        nextVisited,
        depth + 1,
      )
    ) {
      return true;
    }
  }
  return false;
}

function evaluatePreparseReportTests(testFiles) {
  let hasConsistentSummaryAndBudgetObservedTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const callsExplain = /\b[A-Za-z0-9_]*(?:explain|plan|inspect)[A-Za-z0-9_]*\s*\(/i.test(noComments);
      if (!callsExplain) continue;
      const assertsNonEmptyViolation =
        /(?:\b(?:violations|enforcedViolations)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|,\s*[1-9]\d*\)|\.length\s*===?\s*[1-9]\d*|\[\s*0\s*\])|\blen\s*\([^)]*violations[^)]*\)\s*(?:>=?\s*1|>\s*0|==\s*[1-9]\d*)|\bexceeded\b[\s\S]{0,30}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:SOURCE_BYTES_EXCEEDED|MAX_BYTES_EXCEEDED|BUDGET_EXCEEDED|budget_exceeded|sourceBytes)\b[\s\S]{0,60}(?:exceeded|true|[1-9]))/.test(
          noComments,
        );
      const assertsPopulatedStructure =
        /(?:\b(?:has[A-Z_][A-Za-z0-9_]*|runes|typescript)\b[\s\S]{0,60}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:ruleCount|block_count|totalSelectors|scopedSelectors|nodeCount|maxDepth|effectCount|sections|blocks)\b[\s\S]{0,45}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|===?\s*[1-9]\d*|,\s*[1-9]\d*\)|toBe\([1-9]\d*\)))/.test(
          noComments,
        );
      // Source bytes are known before parsing. Only a measured structural
      // metric can demonstrate that the report and the summary agree.
      const assertsPositivePostParseObserved =
        /\b(?:templateDepth|template_depth|templateNodes|template_nodes|cssSelectors|css_selectors|reactiveEffects|reactive_effects|derivedDepth|derived_depth)\b(?:\s*\??\.\s*|["']\s*\]\s*\[\s*["'])observed\b(?:["']\s*\])?\s*(?:===?\s*[1-9]\d*|>\s*0|>=\s*1|,\s*[1-9]\d*\s*\)|\)\.toBe\([1-9]\d*\))/.test(noComments);
      const assertsNullObserved =
        /\bobserved\b[\s\S]{0,30}(?:===?\s*null\b|,\s*null\)|toBeNull\s*\(|\bis\s+None\b)/.test(noComments);
      if (
        assertsNonEmptyViolation &&
        assertsPopulatedStructure &&
        assertsPositivePostParseObserved &&
        !assertsNullObserved
      ) {
        hasConsistentSummaryAndBudgetObservedTest = true;
      }
    }
  }
  return { hasConsistentSummaryAndBudgetObservedTest, satisfied: hasConsistentSummaryAndBudgetObservedTest };
}

function evaluateModeA1Tests(testFiles) {
  let hasOverBudgetStructuralTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const callsExplain = /\b[A-Za-z0-9_]*(?:explain|plan)[A-Za-z0-9_]*\s*\(/i.test(noComments);
      const assertsNonEmptyViolation =
        /(?:\b(?:violations|enforcedViolations)\b[\s\S]{0,40}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|,\s*[1-9]\d*\)|\.length\s*===?\s*[1-9]\d*|\[\s*0\s*\])|\blen\s*\([^)]*violations[^)]*\)\s*(?:>=?\s*1|>\s*0|==\s*[1-9]\d*)|\bexceeded\b[\s\S]{0,30}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:SOURCE_BYTES_EXCEEDED|MAX_BYTES_EXCEEDED|BUDGET_EXCEEDED|budget_exceeded|sourceBytes)\b[\s\S]{0,60}(?:exceeded|true|[1-9]))/.test(
          noComments,
        );
      const assertsPopulatedStructure =
        /(?:\b(?:has[A-Z_][A-Za-z0-9_]*|runes|typescript)\b[\s\S]{0,60}(?:===?\s*true|\bis\s+True\b|,\s*true\)|assertTrue|toBe\(true\))|\b(?:assertTrue|assert\.ok)\s*\([^)]*(?:has[A-Z_][A-Za-z0-9_]*|\.runes\b|\.typescript\b)|\b(?:ruleCount|block_count|totalSelectors|scopedSelectors|nodeCount|maxDepth|effectCount|sections|blocks)\b[\s\S]{0,45}(?:>\s*0|>=\s*1|!==\s*0|!=\s*0|===?\s*[1-9]\d*|,\s*[1-9]\d*\)|toBe\([1-9]\d*\))|\b(?:stateBindings|derivedBindings|propsBindings|imports|snippetNames)\b[\s\S]{0,55}(?:\.length\s*(?:>\s*0|>=\s*1|===?\s*[1-9]\d*)|\[\s*['"][A-Za-z0-9_$]+['"]))/.test(
          noComments,
        );
      if (callsExplain && assertsNonEmptyViolation && assertsPopulatedStructure) {
        hasOverBudgetStructuralTest = true;
      }
    }
  }
  return { hasOverBudgetStructuralTest, satisfied: hasOverBudgetStructuralTest };
}

// ============================================================================
// Sub-check A2: Mapping/Translation Option Read in explain* But Omitted in Live Enforcement
// ============================================================================

const TRANSLATION_MAP_OPT_RE =
  /\b([a-z][a-z0-9_]*(?:translate|translation|rewrite|remap)_map|[a-z][A-Za-z0-9]*(?:Translate|Translation|Rewrite|Remap)Map)\b/g;

const LIVE_EXEC_FILE_OR_FN_RE =
  /(?:^|\/)(?:engine|executor|runtime|runner|dispatch|handler|server|query|exec)(?:\/|[A-Za-z0-9_.-]*\.(?:py|m?js|cjs|tsx?|go|java|rs)$)|\b(?:def\s+(?:execute|run|enforce|dispatch|handle)|function\s+(?:execute|runRequest|runQuery|enforce|dispatch|handle)|func\s+(?:\([^)]+\)\s*)?(?:Execute|Run|Enforce|Dispatch|Handle))\b/;

const EXPLAIN_OR_POLICY_HELPER_RE =
  /(?:^|\/)polic(?:y|ies)[A-Za-z0-9_.-]*\.|\b(?:def\s+[a-z0-9_]*explain[a-z0-9_]*|function\s+[a-z0-9_]*explain[a-z0-9_]*|func\s+(?:\([^)]+\)\s*)?[A-Za-z0-9_]*Explain[A-Za-z0-9_]*)\b/i;

function extractTranslationMapOptions(text) {
  const found = new Set();
  for (const m of text.matchAll(TRANSLATION_MAP_OPT_RE)) {
    found.add(m[1]);
  }
  return [...found];
}

function evaluateModeA2Tests(testFiles, optNames) {
  let hasLiveDenialWithOption = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const mentionsOpt = optNames.some((opt) => noComments.includes(opt));
      if (!mentionsOpt) continue;

      const exercisesLiveExec =
        /\b(?:execute|exec_driver_sql|runRequest|runQuery|run_query|enforce|dispatch|connection\.)\s*\(/i.test(
          noComments,
        );
      const assertsLiveDenial =
        /\b(?:assertRaises|pytest\.raises|assert\.throws|assert\.rejects|rejects|toThrow|err\s*!=\s*nil|PolicyError|Denied|denied|allowed\s*===?\s*false|allowed\s+is\s+False|status\s*===?\s*403)\b/.test(
          noComments,
        );
      if (exercisesLiveExec && assertsLiveDenial) {
        hasLiveDenialWithOption = true;
      }
    }
  }
  return { hasLiveDenialWithOption, satisfied: hasLiveDenialWithOption };
}

function checkSubcheckA(prodFiles, testFiles, { cwd = null } = {}) {
  const findings = [];
  const stubFiles = [];
  const stubFns = [];
  const hybridReportFiles = [];
  const hybridReportFns = [];
  const perFileMaps = [];
  const workspaceFnMap = new Map();
  const stubFactories = new Set();
  const nullReportFactories = new Set();
  const budgetGuardHelpers = new Set();

  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const isPy = /\.py$/i.test(pf.path);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const fnMap = extractModuleFunctions(noComments, isPy);
    perFileMaps.push({ path: pf.path, fnMap });
    for (const fn of fnMap.values()) {
      if (!workspaceFnMap.has(fn.name)) workspaceFnMap.set(fn.name, fn);
      if (isStubFactoryFunction(fn)) stubFactories.add(fn.name);
      if (isNullObservedReportFactory(fn)) nullReportFactories.add(fn.name);
      if (isBudgetGuardHelperFunction(fn)) budgetGuardHelpers.add(fn.name);
    }
  }

  for (const { path, fnMap } of perFileMaps) {
    const mergedMap = new Map([...workspaceFnMap, ...fnMap]);
    for (const fn of fnMap.values()) {
      if (!fn.isExplainEntry) continue;
      if (explainEntryHasEarlyBudgetStub(fn, mergedMap, stubFactories, budgetGuardHelpers)) {
        stubFiles.push(path);
        stubFns.push(fn.name);
      } else if (
        explainEntrySubstitutesPreparseReport(fn, mergedMap, nullReportFactories, budgetGuardHelpers)
      ) {
        hybridReportFiles.push(path);
        hybridReportFns.push(fn.name);
      }
    }
  }

  if (stubFiles.length > 0) {
    const cov = evaluateModeA1Tests(testFiles);
    if (!cov.satisfied) {
      const files = [...new Set(stubFiles)].slice(0, 2);
      const fns = [...new Set(stubFns)].slice(0, 2);
      findings.push({
        trigger: 'explain_early_stub_and_enforcement_option_parity',
        mode: 'early_stub_return',
        files,
        functions: fns,
        testCoverage: cov,
        bullet: `- [exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} (${fns.join(', ')}) returns an early hardcoded zero/false stub inside an explain/plan entry point when a budget/limit is breached, skipping structural analysis, and tests do not verify over-budget structural metadata. Check the spec's exact entry-point exception clause (only explicitly listed execution entry points may short-circuit) and add a test calling \`${fns[0]}\` on an input that simultaneously breaches the limit AND contains real structure, asserting both the violation and populated structural metadata (\`has* === true\` / non-zero counts).`,
      });
    }
  }

  if (hybridReportFiles.length > 0) {
    const cov = evaluatePreparseReportTests(testFiles);
    if (!cov.satisfied) {
      const files = [...new Set(hybridReportFiles)].slice(0, 2);
      const fns = [...new Set(hybridReportFns)].slice(0, 2);
      findings.push({
        trigger: 'explain_early_stub_and_enforcement_option_parity',
        mode: 'hybrid_preparse_budget_report',
        files,
        functions: fns,
        testCoverage: cov,
        bullet: `- [exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} (${fns.join(', ')}) substitutes a pre-parse / null-observation budget report inside an explain/plan entry point when an enforced size/byte budget is exceeded, pairing an analyzed structural summary (e.g. non-zero depth/nodes) with \`observed: null\` budget metrics. Check the spec's exact entry-point exception clause (pre-parse null observations apply only to execution entry points that abort before parsing unless \`explain*\` itself hit the parser's hard recursion safety abort) and add a test calling \`${fns[0]}\` on an over-byte-limit structured input asserting BOTH populated summary metrics AND matching non-null numeric \`budget.*.observed\` counts together.`,
      });
    }
  }

  const policyExplainOpts = new Map();
  const liveExecFiles = [];

  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    const opts = extractTranslationMapOptions(noComments);

    const isPolicyOrExplain =
      EXPLAIN_OR_POLICY_HELPER_RE.test(pf.path) || EXPLAIN_OR_POLICY_HELPER_RE.test(noComments);
    const isLiveExecFile =
      LIVE_EXEC_FILE_OR_FN_RE.test(pf.path) ||
      (/\b(?:execute|runRequest|runQuery|enforce|dispatch)\s*\(/.test(noComments) &&
        !/(?:^|\/)polic(?:y|ies)/i.test(pf.path));

    if (isPolicyOrExplain && opts.length > 0) {
      for (const opt of opts) {
        if (!policyExplainOpts.has(opt)) policyExplainOpts.set(opt, new Set());
        policyExplainOpts.get(opt).add(pf.path);
      }
    }
    if (isLiveExecFile) {
      liveExecFiles.push({ path: pf.path, noComments, opts: new Set(opts) });
    }
  }

  if (policyExplainOpts.size > 0 && liveExecFiles.length > 0) {
    const missingOpts = [];
    const missingExecFiles = [];
    const policyFiles = new Set();

    for (const [opt, pFiles] of policyExplainOpts.entries()) {
      const anyLiveHasOpt = liveExecFiles.some((lf) => lf.opts.has(opt));
      if (!anyLiveHasOpt) {
        missingOpts.push(opt);
        for (const f of pFiles) policyFiles.add(f);
        for (const lf of liveExecFiles) {
          if (!pFiles.has(lf.path)) missingExecFiles.push(lf.path);
        }
      }
    }

    if (missingOpts.length > 0 && missingExecFiles.length > 0) {
      const cov = evaluateModeA2Tests(testFiles, missingOpts);
      if (!cov.satisfied) {
        const files = [...new Set([...missingExecFiles.slice(0, 1), ...[...policyFiles].slice(0, 1)])];
        findings.push({
          trigger: 'explain_early_stub_and_enforcement_option_parity',
          mode: 'enforcement_option_parity',
          files,
          options: missingOpts,
          testCoverage: cov,
          bullet: `- [exception-and-cached-delegate-audit:explain_early_stub_and_enforcement_option_parity] ${files.join(', ')} reads mapping option \`${missingOpts[0]}\` in the explain/policy helper without passing or applying it in the live execution/enforcement path, and tests do not assert live enforcement denial under \`${missingOpts[0]}\`. Wire \`${missingOpts[0]}\` through the live execution precheck so enforcement evaluates the same translated targets as \`explain*\`, and add a test exercising \`${missingOpts[0]}\` through BOTH \`explain*\` and live execution denial.`,
        });
      }
    }
  }

  return findings;
}

// ============================================================================
// Sub-check B: Cached Delegate Hierarchical Composition Counterexample Check
// ============================================================================

const DELEGATE_CACHE_RE =
  /\b(?:_dynamicSerializers|_serializer|serializerCache|delegateCache|_delegateCache|codecCache|_codecCache|handlerCache|_handlerCache|converterCache|findValueSerializer|findAndAddDynamic|findAndAddPrimarySerializer|cachedDelegate|cachedCodec|cachedSerializer)\b/;

const HIERARCHICAL_TRANSFORM_RE =
  /\b(?:chainedTransformer|NameTransformer|unwrappingSerializer|UnwrappingBeanSerializer|UnwrappingBeanPropertyWriter|[Cc]omposeTransform|[Cc]hainTransform|[Cc]hainPrefix|[Ww]rapDelegate|[Ww]rapCodec|outerPrefix|innerPrefix|additionalRename)\b/;

function evaluateSubcheckBTests(testFiles) {
  let hasWarmThenNestedTest = false;
  for (const tf of testFiles) {
    const blocks = splitIntoTestBlocks(tf.added, tf.path);
    const list = blocks.length > 0 ? blocks : [{ name: tf.path, body: tf.added }];
    for (const blk of list) {
      const noComments = stripCommentsAndStrings(blk.body, { stripStrings: false, filePath: tf.path });
      const clean = stripCommentsAndStrings(blk.body, { stripStrings: true, filePath: tf.path });

      const hasAssertion =
        /\b(?:assert|require|expect|t\.Error|t\.Fatal|t\.Fail|self\.assert|assertEquals|assertEqual|deepStrictEqual|deepEqual)\b/.test(
          clean,
        );
      if (!hasAssertion) continue;

      const hasWarmAndColdOrTwoCalls =
        (/\b(?:warm|cold|fresh)\b/i.test(noComments) &&
          /\b(?:nested|outer|middle|inner|leaf|2-?level|two_?level)\b/i.test(noComments)) ||
        (/\b(?:freshMapper|coldMapper|newMapper|cold|fresh)\b/i.test(noComments) &&
          (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|format)\s*\(/gi) || []).length >=
            3);

      const hasMultipleMapperCalls =
        (noComments.match(/\b(?:serialize|encode|writeValueAsString|marshal|toJson|dump|apply)\s*\(/gi) || []).length >=
        2;

      if (hasWarmAndColdOrTwoCalls && hasMultipleMapperCalls) {
        hasWarmThenNestedTest = true;
      }
    }
  }
  return { hasWarmThenNestedTest, satisfied: hasWarmThenNestedTest };
}

function checkSubcheckB(prodFiles, testFiles, { cwd = null } = {}) {
  const cacheFiles = [];
  const transformFiles = [];

  for (const pf of prodFiles) {
    if (/\.d\.[cm]?ts$/i.test(pf.path)) continue;
    const src = loadCheckoutSource(pf, cwd);
    const noComments = stripCommentsAndStrings(src, { stripStrings: false, filePath: pf.path });
    if (DELEGATE_CACHE_RE.test(noComments)) cacheFiles.push(pf.path);
    if (HIERARCHICAL_TRANSFORM_RE.test(noComments)) transformFiles.push(pf.path);
  }

  if (cacheFiles.length === 0 || transformFiles.length === 0) return null;

  const cov = evaluateSubcheckBTests(testFiles);
  if (cov.satisfied) return null;

  const files = [...new Set([...cacheFiles.slice(0, 1), ...transformFiles.slice(0, 1)])];
  return {
    trigger: 'cached_delegate_hierarchical_composition_check',
    files,
    testCoverage: cov,
    bullet: `- [exception-and-cached-delegate-audit:cached_delegate_hierarchical_composition_check] ${files.join(', ')} caches/memoizes resolved delegates while composing hierarchical prefix/name transformations, and tests do not verify warm-cache delegate reuse across 2-level nesting. If an inner/middle type is warmed standalone first, a cached delegate can drop the outer prefix/transform unless explicitly re-wrapped with the outer transformation. Add a single test that warms the inner/middle type standalone on a shared mapper, then encodes a 2-level nested structure (Outer -> Middle -> Inner) on the SAME mapper and asserts identical composed keys/values to a fresh cold mapper (plus a disabled/default control).`,
  };
}

/**
 * Analyze workspace or explicit patch diff for explain early-stub short-circuits,
 * enforcement mapping-option parity gaps, and warm cached-delegate composition hazards.
 */
export function analyzeExceptionScopeAndCachedDelegate({
  cwd = null,
  baseRef = 'HEAD',
  patchText = '',
  prodFiles = null,
  testFiles = null,
} = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    if (patchText) {
      const parsed = attachPatchContext(patchText, parseUnifiedPatch(patchText));
      prod = parsed.filter((f) => !f.isTest);
      tests = parsed.filter((f) => f.isTest);
    } else if (cwd) {
      const collected = collectWorkspaceProdAndTestChanges(cwd, baseRef);
      prod = collected.prodFiles;
      tests = collected.testFiles;
    } else {
      prod = [];
      tests = [];
    }
  }

  const findings = [];
  const subA = checkSubcheckA(prod, tests, { cwd });
  if (Array.isArray(subA)) findings.push(...subA);
  else if (subA) findings.push(subA);
  const subB = checkSubcheckB(prod, tests, { cwd });
  if (subB) findings.push(subB);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    triggers: [...new Set(findings.map((f) => f.trigger))],
    modes: findings.map((f) => f.mode ?? f.trigger),
    findings,
    bullets,
    primaryBullet: bullets[0] ?? '',
    auditBlock:
      bullets.length > 0
        ? [
            '[exception-and-cached-delegate-audit] Unverified diagnostic exception-scope, enforcement-option parity, or cached-delegate composition gap(s):',
            ...bullets,
            '- Counter-derivation rule: Before recommending an early-return short-circuit on an explain/plan API to match execution entry points, cite the exact entry points enumerated in the specification exception clause.',
          ].join('\n')
        : '',
  };
}

export function formatExceptionAndCachedDelegateAuditBlock(snapshot) {
  if (!snapshot?.triggered || !snapshot.auditBlock) return '';
  return snapshot.auditBlock;
}

const MAX_TRACKED_DECISIONS = 32;

function findingModeId(finding) {
  return String(finding?.mode ?? finding?.trigger ?? 'default');
}

export function createExceptionAndCachedDelegateTracker({ onDecision = null } = {}) {
  const modeStates = new Map(); // modeId -> { deliveries, clearedSinceLastDelivery, lastFiles }
  let totalDeliveries = 0;
  let pendingFirstGreen = null; // { modeIds: string[], findings: object[], meta: object }
  let pendingRepair = null; // { modeIds: string[], findings: object[], meta: object }
  const decisions = [];
  let lastDecisionKey = '';

  const getOrCreateModeState = (modeId) => {
    let st = modeStates.get(modeId);
    if (!st) {
      st = { deliveries: 0, clearedSinceLastDelivery: false, lastFiles: [] };
      modeStates.set(modeId, st);
    }
    return st;
  };

  const emitDecision = ({
    recipient,
    mode,
    paths = [],
    deliveryCount = 0,
    eligible = false,
    delivered = false,
    suppressionReason = null,
    meta = {},
  }) => {
    const record = {
      guard: 'exception-and-cached-delegate-audit',
      recipient,
      mode,
      paths: [...paths].slice(0, 4),
      revision: meta?.revision ?? null,
      turn: meta?.turn ?? null,
      round: meta?.round ?? null,
      delivery_count: deliveryCount,
      eligible: Boolean(eligible),
      delivered: Boolean(delivered),
      suppression_reason: suppressionReason ?? null,
    };
    const dedupKey = JSON.stringify([
      record.recipient,
      record.mode,
      record.paths,
      record.revision,
      record.delivery_count,
      record.eligible,
      record.delivered,
      record.suppression_reason,
    ]);
    if (dedupKey === lastDecisionKey) return;
    lastDecisionKey = dedupKey;
    decisions.push(record);
    if (decisions.length > MAX_TRACKED_DECISIONS) decisions.shift();
    onDecision?.(record);
  };

  const observeCleanForAbsentModes = (snapshot, meta = {}) => {
    const activeModes = new Set(
      Array.isArray(snapshot?.findings) && snapshot.findings.length > 0
        ? snapshot.findings.map(findingModeId)
        : snapshot?.triggered
          ? ['legacy_snapshot']
          : [],
    );
    for (const [modeId, st] of modeStates.entries()) {
      if (st.deliveries === 1 && !st.clearedSinceLastDelivery && !activeModes.has(modeId)) {
        st.clearedSinceLastDelivery = true;
      }
    }
    if (meta && meta.logClear && activeModes.size === 0 && totalDeliveries > 0) {
      emitDecision({
        recipient: meta.recipient ?? 'observer',
        mode: 'none',
        paths: [],
        deliveryCount: totalDeliveries,
        eligible: false,
        delivered: false,
        suppressionReason: 'clean_snapshot',
        meta,
      });
    }
  };

  const normalizedFindings = (snapshot) => {
    if (!snapshot?.triggered) return [];
    if (Array.isArray(snapshot.findings) && snapshot.findings.length > 0) {
      return snapshot.findings;
    }
    const firstBullet = Array.isArray(snapshot.bullets) ? snapshot.bullets[0] : snapshot.primaryBullet;
    return firstBullet ? [{ trigger: 'legacy_snapshot', mode: 'legacy_snapshot', files: [], bullet: firstBullet }] : [];
  };

  const evaluateEligibility = (snapshot, recipient, meta = {}) => {
    observeCleanForAbsentModes(snapshot, meta);
    const active = normalizedFindings(snapshot);
    if (active.length === 0) return { eligibleFindings: [], suppressedFindings: [] };

    // Prioritize brand-new modes (`deliveries === 0`) ahead of re-armed modes (`deliveries === 1 && cleared`).
    const eligibleFindings = [];
    const suppressedFindings = [];
    for (const f of active) {
      const modeId = findingModeId(f);
      const st = getOrCreateModeState(modeId);
      if (Array.isArray(f.files) && f.files.length > 0) st.lastFiles = [...f.files];
      if (st.deliveries === 0 || (st.deliveries === 1 && st.clearedSinceLastDelivery)) {
        eligibleFindings.push({ finding: f, modeId, deliveries: st.deliveries });
      } else {
        const suppressionReason =
          st.deliveries >= 2 ? 'per_mode_delivery_cap_reached' : 'already_delivered_without_clear';
        suppressedFindings.push({ finding: f, modeId, deliveries: st.deliveries, suppressionReason });
        emitDecision({
          recipient,
          mode: modeId,
          paths: f.files ?? [],
          deliveryCount: st.deliveries,
          eligible: false,
          delivered: false,
          suppressionReason,
          meta,
        });
      }
    }
    eligibleFindings.sort((a, b) => a.deliveries - b.deliveries);
    return { eligibleFindings, suppressedFindings };
  };

  const commitPending = (pending, recipient, overrideMeta = null) => {
    const meta = overrideMeta ?? pending?.meta ?? {};
    const items = pending?.items ?? [{ modeId: 'legacy_snapshot', finding: { files: [] } }];
    for (const item of items) {
      const st = getOrCreateModeState(item.modeId);
      st.deliveries += 1;
      st.clearedSinceLastDelivery = false;
      totalDeliveries += 1;
      emitDecision({
        recipient,
        mode: item.modeId,
        paths: item.finding?.files ?? st.lastFiles,
        deliveryCount: st.deliveries,
        eligible: true,
        delivered: true,
        suppressionReason: null,
        meta,
      });
    }
  };

  return {
    reset() {
      modeStates.clear();
      totalDeliveries = 0;
      pendingFirstGreen = null;
      pendingRepair = null;
      decisions.length = 0;
      lastDecisionKey = '';
    },
    observeSnapshot(snapshot, meta = {}) {
      observeCleanForAbsentModes(snapshot, meta);
    },
    peekFirstGreenBullets(snapshot, meta = {}) {
      pendingFirstGreen = null;
      const { eligibleFindings } = evaluateEligibility(snapshot, 'builder_first_green', meta);
      if (eligibleFindings.length === 0) return [];
      const chosen = eligibleFindings.slice(0, 1);
      pendingFirstGreen = { items: chosen, meta };
      return chosen.map((x) => x.finding.bullet);
    },
    markFirstGreenNoteDelivered(meta = null) {
      commitPending(pendingFirstGreen, 'builder_first_green', meta);
      pendingFirstGreen = null;
    },
    markFirstGreenNoteSkipped(suppressionReason = 'first_green_slot_budget_reached', meta = null) {
      if (!pendingFirstGreen) return;
      const useMeta = meta ?? pendingFirstGreen.meta ?? {};
      for (const item of pendingFirstGreen.items) {
        const st = getOrCreateModeState(item.modeId);
        emitDecision({
          recipient: 'builder_first_green',
          mode: item.modeId,
          paths: item.finding?.files ?? st.lastFiles,
          deliveryCount: st.deliveries,
          eligible: true,
          delivered: false,
          suppressionReason,
          meta: useMeta,
        });
      }
      pendingFirstGreen = null;
    },
    peekRepairBullets(snapshot, meta = {}) {
      pendingRepair = null;
      const { eligibleFindings } = evaluateEligibility(snapshot, 'builder_repair', meta);
      if (eligibleFindings.length === 0) return [];
      const chosen = eligibleFindings.slice(0, 1);
      pendingRepair = { items: chosen, meta };
      return chosen.map((x) => x.finding.bullet);
    },
    markRepairNoteDelivered(meta = null) {
      commitPending(pendingRepair, 'builder_repair', meta);
      pendingRepair = null;
    },
    recordReviewerEvaluation(snapshot, { delivered = false, deliveryCount = 0, suppressionReason = null, ...meta } = {}) {
      observeCleanForAbsentModes(snapshot, meta);
      const active = normalizedFindings(snapshot);
      if (active.length === 0) return;
      for (const f of active) {
        emitDecision({
          recipient: 'isolated_reviewer',
          mode: findingModeId(f),
          paths: f.files ?? [],
          deliveryCount,
          eligible: true,
          delivered,
          suppressionReason: delivered ? null : suppressionReason,
          meta,
        });
      }
    },
    getState() {
      const anyCleared = [...modeStates.values()].some((st) => st.clearedSinceLastDelivery);
      const byMode = Object.fromEntries(
        [...modeStates.entries()].map(([k, v]) => [
          k,
          { deliveries: v.deliveries, clearedSinceLastDelivery: v.clearedSinceLastDelivery, lastFiles: [...v.lastFiles] },
        ]),
      );
      return {
        greenNoteDelivered: totalDeliveries > 0,
        deliveries: totalDeliveries,
        clearedSinceLastDelivery: anyCleared,
        byMode,
        decisions: structuredClone(decisions),
      };
    },
  };
}
