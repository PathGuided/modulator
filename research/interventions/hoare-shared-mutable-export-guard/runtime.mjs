/**
 * Clean Multi-Turn JSON Tool-Calling Runtime & $0-LLM (< 2ms) Hoare Shared-Mutable-Export
 * Representation-Exposure Taint Detector for Study BW-2 (`hoare-shared-mutable-export-guard`).
 *
 * Targets `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs` (lines 1596-1635).
 */

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  extractBalancedJsonValues,
  normalizePosix,
  parseJsonActionCalls,
} from '../codd-schema-query-coupling-guard/runtime.mjs';

export { extractBalancedJsonValues, normalizePosix, parseJsonActionCalls };

const SOURCE_EXT_RE = /\.[cm]?[jt]s$/i;
const TEST_PATH_RE = /(?:^|\/)test\/|\.test\.[cm]?[jt]s$/i;
const MUTATING_COLLECTION_METHODS =
  '(?:push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin|set|add|delete|clear)';

function extractBalancedBlock(text, startIdx, openChar, closeChar) {
  let depth = 0;
  let quote = null;
  let esc = false;
  for (let i = startIdx; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      continue;
    }
    if (c === openChar) depth += 1;
    else if (c === closeChar) {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return text.slice(startIdx);
}

function isDeepCloneExpr(expr) {
  return (
    /\bstructuredClone\s*\(/.test(expr) ||
    /JSON\.parse\s*\(\s*JSON\.stringify\s*\(/.test(expr) ||
    /\bdeepClone\s*\(/.test(expr)
  );
}

function extractNestedKeysFromObjectLiteral(objLiteralText) {
  const inner = objLiteralText.trim().replace(/^\{|\}$/g, '');
  const nestedKeys = new Set();
  const allKeys = new Set();
  let depth = 0;
  let quote = null;
  let cur = '';
  const entries = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === quote && inner[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '{' || c === '[' || c === '(') {
      depth += 1;
      cur += c;
    } else if (c === '}' || c === ']' || c === ')') {
      depth = Math.max(0, depth - 1);
      cur += c;
    } else if (c === ',' && depth === 0) {
      if (cur.trim()) entries.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) entries.push(cur.trim());

  for (const entry of entries) {
    const m = /^['"]?([A-Za-z_$][\w$]*)['"]?\s*:\s*([\s\S]+)$/.exec(entry);
    if (!m) continue;
    const key = m[1];
    const val = m[2].trim();
    allKeys.add(key);
    if (
      val.startsWith('{') ||
      val.startsWith('[') ||
      /^new\s+(?:Map|Set|Date|Uint8Array|Array)\b/.test(val)
    ) {
      nestedKeys.add(key);
    }
  }
  return { allKeys, nestedKeys };
}

function findExportedMutableConstantsInFile(defFile, defSource) {
  const lines = String(defSource ?? '').split('\n');
  const out = new Map(); // constName -> info
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]*)$/.exec(
      lines[i],
    );
    if (!m) continue;
    const symName = m[1];
    const isExported = /^\s*export\s+/.test(lines[i]);
    const offset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0) + lines[i].indexOf('=');
    const rhs = defSource.slice(offset + 1).trimStart();
    if (rhs.startsWith('Object.freeze(') && !/:\s*[\[{]/.test(rhs.slice(0, 320))) {
      continue;
    }
    if (rhs.startsWith('{')) {
      const lit = extractBalancedBlock(rhs, 0, '{', '}');
      const { allKeys, nestedKeys } = extractNestedKeysFromObjectLiteral(lit);
      out.set(symName, {
        origSym: symName,
        isExported,
        defFile,
        defLine: i + 1,
        defSnippet: lines[i].trim().slice(0, 95),
        kind: 'object',
        allKeys,
        nestedKeys,
      });
    } else if (rhs.startsWith('[') || /^new\s+(?:Map|Set)\b/.test(rhs)) {
      let elemNestedKeys = new Set();
      if (rhs.startsWith('[')) {
        const arrLit = extractBalancedBlock(rhs, 0, '[', ']');
        const firstBrace = arrLit.indexOf('{');
        if (firstBrace >= 0) {
          const firstElem = extractBalancedBlock(arrLit, firstBrace, '{', '}');
          elemNestedKeys = extractNestedKeysFromObjectLiteral(firstElem).nestedKeys;
        }
      }
      out.set(symName, {
        origSym: symName,
        isExported,
        defFile,
        defLine: i + 1,
        defSnippet: lines[i].trim().slice(0, 95),
        kind: 'collection',
        allKeys: new Set(),
        nestedKeys: elemNestedKeys,
      });
    }
  }
  return out;
}

/**
 * Inspect an imported symbol `origSym` in `defFile`:
 *  - Either a direct exported mutable constant (`export const DEFAULT_POLICY = { ... }`), OR
 *  - An exported 1-hop shallow-returning factory (`export function createDraft(...)`) that returns
 *    a direct or shallow-spread view of a module-level mutable constant in `defFile` without `structuredClone`!
 */
function resolveImportedSharedBinding(defFile, defSource, origSym) {
  const consts = findExportedMutableConstantsInFile(defFile, defSource);
  if (consts.has(origSym) && consts.get(origSym).isExported) {
    return { ...consts.get(origSym), isFactory: false, factoryName: null };
  }

  const lines = String(defSource ?? '').split('\n');
  const fnRe = new RegExp(`^\\s*export\\s+function\\s+${origSym}\\s*\\(`);
  for (let i = 0; i < lines.length; i++) {
    if (!fnRe.test(lines[i])) continue;
    const offset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
    const tail = defSource.slice(offset);
    const openParen = tail.indexOf('(');
    if (openParen < 0) continue;
    const paramBlock = extractBalancedBlock(tail, openParen, '(', ')');
    const openBrace = tail.indexOf('{', openParen + paramBlock.length);
    if (openBrace < 0) continue;
    const fnBody = extractBalancedBlock(tail, openBrace, '{', '}');
    if (isDeepCloneExpr(fnBody)) return null;

    for (const [cName, cInfo] of consts.entries()) {
      if (new RegExp(`\\b${cName}\\b`).test(fnBody)) {
        return {
          ...cInfo,
          isFactory: true,
          factoryName: origSym,
          factoryLine: i + 1,
          factorySnippet: lines[i].trim().slice(0, 95),
        };
      }
    }
  }
  return null;
}

function findDownstreamCallerNestedMutation(editedPath, unclonedKeys, filesMap) {
  if (unclonedKeys.length === 0) return null;
  for (const [p, src] of [...filesMap.entries()].sort()) {
    if (p === editedPath || !SOURCE_EXT_RE.test(p) || TEST_PATH_RE.test(p)) continue;
    let importsEdited = false;
    for (const m of src.matchAll(
      /(?:^|\n)[ \t]*import[ \t]+\{[^}]*\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
    )) {
      const target = normalizePosix(posix.join(posix.dirname(p), m[1].trim()));
      if (target === editedPath) {
        importsEdited = true;
        break;
      }
    }
    if (!importsEdited) continue;
    const cLines = src.split('\n');
    for (const uk of unclonedKeys) {
      const mutRe = new RegExp(
        `\\.${uk}\\.${MUTATING_COLLECTION_METHODS}\\s*\\(|\\.${uk}(?:\\.[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])\\s*(?:\\+|-|\\*|\\/)?=(?!=)|Object\\.assign\\s*\\([^,]*\\.${uk}\\s*,`,
      );
      for (let i = 0; i < cLines.length; i++) {
        const ln = cLines[i].trim();
        if (!ln || ln.startsWith('//') || ln.startsWith('import ')) continue;
        if (mutRe.test(ln)) {
          return { callerFile: p, callerLine: i + 1, callerSnippet: ln.slice(0, 85), key: uk };
        }
      }
    }
  }
  return null;
}

function findSiblingConsumer(defFile, sharedConstName, factoryName, editedPath, filesMap) {
  const candidates = [sharedConstName, ...(factoryName ? [factoryName] : [])];
  for (const [p, src] of [...filesMap.entries()].sort()) {
    if (p === editedPath || p === defFile || !SOURCE_EXT_RE.test(p) || TEST_PATH_RE.test(p)) continue;
    const lines = src.split('\n');
    let matchedLocal = null;
    for (const m of src.matchAll(
      /(?:^|\n)[ \t]*import[ \t]+\{([^}]*)\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
    )) {
      const target = normalizePosix(posix.join(posix.dirname(p), m[2].trim()));
      if (target !== defFile) continue;
      for (const spec of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
        const [orig, alias] = spec.split(/\s+as\s+/).map((x) => x.trim());
        if (candidates.includes(orig)) {
          matchedLocal = alias || orig;
        }
      }
    }
    if (!matchedLocal) continue;
    const useRe = new RegExp(`\\b${matchedLocal}\\b`);
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].trim();
      if (!ln || ln.startsWith('import ') || ln.startsWith('//')) continue;
      if (useRe.test(ln)) {
        return { file: p, line: i + 1, snippet: ln.slice(0, 90) };
      }
    }
    return { file: p, line: 1, snippet: lines[0]?.trim().slice(0, 90) ?? '' };
  }
  return null;
}

function parseClonedKeysInShallowSpread(rhsExpr, sharedSym) {
  const cloned = new Set();
  const braceIdx = rhsExpr.indexOf('{');
  if (braceIdx < 0) return cloned;
  const block = extractBalancedBlock(rhsExpr, braceIdx, '{', '}');
  const inner = block.slice(1, -1);

  let depth = 0;
  let quote = null;
  let cur = '';
  const entries = [];
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quote) {
      cur += c;
      if (c === quote && inner[i - 1] !== '\\') quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '{' || c === '[' || c === '(') {
      depth += 1;
      cur += c;
    } else if (c === '}' || c === ']' || c === ')') {
      depth = Math.max(0, depth - 1);
      cur += c;
    } else if (c === ',' && depth === 0) {
      if (cur.trim()) entries.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) entries.push(cur.trim());

  for (const entry of entries) {
    if (entry.startsWith('...')) continue;
    const m = /^['"]?([A-Za-z_$][\w$]*)['"]?\s*:\s*([\s\S]+)$/.exec(entry);
    if (!m) continue;
    const key = m[1];
    const val = m[2].trim();
    if (key === sharedSym) continue;
    if (
      val.startsWith('[') ||
      /^new\s+(?:Map|Set)\b/.test(val) ||
      isDeepCloneExpr(val) ||
      /^Array\.from\s*\(/.test(val) ||
      /\.(?:slice|map|filter|concat)\s*\(/.test(val)
    ) {
      cloned.add(key);
    } else if (val.startsWith('{') || /^Object\.assign\s*\(\s*\{\s*\}/.test(val)) {
      cloned.add(`${key}:1level`);
    }
  }
  return cloned;
}

function collectIntraFileFunctions(code) {
  const fns = new Map(); // fnName -> [param0, param1, ...]
  for (const m of code.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g)) {
    const fnName = m[1];
    const params = m[2]
      .split(',')
      .map((p) => p.trim().split(/\s*=/)[0].trim())
      .filter((p) => /^[A-Za-z_$][\w$]*$/.test(p));
    fns.set(fnName, params);
  }
  return fns;
}

function resolveImportedMutatingFirstArgHelpers(editedPath, codeNoBlockComments, filesMap) {
  const helpers = new Map(); // localFnName -> { helperFile, helperLine, origFn }
  for (const m of codeNoBlockComments.matchAll(
    /(?:^|\n)[ \t]*import[ \t]+\{([^}]*)\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
  )) {
    const target = normalizePosix(posix.join(posix.dirname(editedPath), m[2].trim()));
    if (!filesMap.has(target)) continue;
    const targetSrc = filesMap.get(target);
    const tLines = targetSrc.split('\n');
    for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (!orig) continue;
      const fnHeaderRe = new RegExp(`^\\s*export\\s+function\\s+${orig}\\s*\\(\\s*([A-Za-z_$][\\w$]*)`);
      for (let i = 0; i < tLines.length; i++) {
        const hm = fnHeaderRe.exec(tLines[i]);
        if (!hm) continue;
        const p0 = hm[1];
        const offset = tLines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
        const tail = targetSrc.slice(offset);
        const openParen = tail.indexOf('(');
        if (openParen < 0) continue;
        const paramBlock = extractBalancedBlock(tail, openParen, '(', ')');
        const openBrace = tail.indexOf('{', openParen + paramBlock.length);
        if (openBrace < 0) continue;
        const fnBody = extractBalancedBlock(tail, openBrace, '{', '}');
        if (isDeepCloneExpr(fnBody)) break;
        const mutatesP0 = new RegExp(
          `\\b${p0}\\s*\\[[^\\]]+\\]\\s*(?:\\.${MUTATING_COLLECTION_METHODS}\\s*\\(|=)|\\b${p0}\\.[A-Za-z_$][\\w$]*\\s*=|Object\\.assign\\s*\\(\\s*${p0}\\b`,
        ).test(fnBody);
        if (mutatesP0) {
          helpers.set(alias || orig, { helperFile: target, helperLine: i + 1, origFn: orig });
        }
        break;
      }
    }
  }
  return helpers;
}

/**
 * $0-LLM (< 2ms) Hoare Shared-Mutable-Export & Shallow-Factory Representation-Exposure Detector.
 */
export function detectHoareSharedExportMutation(nextText, editedPath, filesMap) {
  if (!SOURCE_EXT_RE.test(editedPath) || TEST_PATH_RE.test(editedPath)) {
    return { triggered: false, hits: [], sliceNote: null };
  }

  const codeNoBlockComments = String(nextText ?? '').replace(/\/\*[\s\S]*?\*\//g, (m) =>
    '\n'.repeat(m.split('\n').length - 1),
  );
  const lines = codeNoBlockComments.split('\n');
  const localFunctions = collectIntraFileFunctions(codeNoBlockComments);
  const mutatingHelpers = resolveImportedMutatingFirstArgHelpers(
    editedPath,
    codeNoBlockComments,
    filesMap,
  );

  // 1. Collect imported shared mutable object/collection exports and 1-hop shallow factories
  const sharedDefs = new Map(); // localSym -> defInfo
  for (const m of codeNoBlockComments.matchAll(
    /(?:^|\n)[ \t]*import[ \t]+\{([^}]*)\}[ \t]+from[ \t]+['"](\.[^'"]+)['"]/g,
  )) {
    const target = normalizePosix(posix.join(posix.dirname(editedPath), m[2].trim()));
    if (!filesMap.has(target)) continue;
    const targetSrc = filesMap.get(target);
    for (const part of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (!orig) continue;
      const def = resolveImportedSharedBinding(target, targetSrc, orig);
      if (def) {
        sharedDefs.set(alias || orig, { ...def, localSym: alias || orig });
      }
    }
  }

  if (sharedDefs.size === 0) {
    return { triggered: false, hits: [], sliceNote: null };
  }

  const hits = [];

  for (const [sym, def] of sharedDefs.entries()) {
    const directAliases = new Set(def.isFactory ? [] : [sym]);
    const shallowAliases = new Map(); // aliasVar -> Set<clonedKey>
    const shallowElementArrays = new Map(); // arrVar -> null (elements uncloned!) | Set<clonedKey> (elements 1-level mapped!)
    const subPropAliases = new Map(); // subVar -> parentKey

    if (!def.isFactory) {
      for (const pm of codeNoBlockComments.matchAll(
        new RegExp(`([A-Za-z_$][\\w$]*)\\s*=\\s*${sym}\\b`, 'g'),
      )) {
        const lhs = pm[1];
        if (!['const', 'let', 'var'].includes(lhs)) directAliases.add(lhs);
      }
    }

    // First pass: variable initializations & safe fresh overwrites
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i].replace(/\/\/[^\n]*/, '').trim();
      if (!ln || ln.startsWith('import ')) continue;

      const declM = /^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+?);?$/.exec(ln);
      if (declM) {
        const varName = declM[1];
        const lineOffset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
        const eqIdx = codeNoBlockComments.indexOf('=', lineOffset);
        let rhs = declM[2];
        if (eqIdx >= 0) {
          const tail = codeNoBlockComments.slice(eqIdx + 1).trimStart();
          if (tail.startsWith('{')) rhs = extractBalancedBlock(tail, 0, '{', '}');
        }

        if (isDeepCloneExpr(rhs)) {
          continue;
        }

        // Check if `def.kind === 'collection'` (array of objects, e.g. `STAGE_CATALOG.filter(...)` or `getEnabledStages(...)`)
        if (def.kind === 'collection') {
          const touchesSym = new RegExp(`\\b${sym}\\b`).test(rhs);
          if (touchesSym) {
            // Pull full multi-line statement up to semicolon if `.map(` spans lines
            const stmtEnd = codeNoBlockComments.indexOf(';', lineOffset);
            const fullStmt =
              stmtEnd > eqIdx ? codeNoBlockComments.slice(eqIdx + 1, stmtEnd).trim() : rhs;
            if (isDeepCloneExpr(fullStmt)) continue;
            if (/\.map\s*\(/.test(fullStmt)) {
              shallowElementArrays.set(varName, parseClonedKeysInShallowSpread(fullStmt, sym));
            } else {
              shallowElementArrays.set(varName, null);
            }
            continue;
          }
        }

        if (def.isFactory) {
          const factoryCallRe = new RegExp(`\\b${sym}\\s*\\(`);
          if (factoryCallRe.test(rhs)) {
            shallowAliases.set(varName, parseClonedKeysInShallowSpread(rhs, sym));
            continue;
          }
        } else {
          let matchedAliasSpread = null;
          for (const dAlias of directAliases) {
            const spreadRe = new RegExp(`\\.\\.\\.[\\s(]*[^,}\\n]*\\b${dAlias}\\b`);
            const assignCloneRe = new RegExp(`Object\\.assign\\s*\\(\\s*\\{\\s*\\}\\s*,[^)]*\\b${dAlias}\\b`);
            if (spreadRe.test(rhs) || assignCloneRe.test(rhs)) {
              matchedAliasSpread = dAlias;
              break;
            }
          }
          if (matchedAliasSpread) {
            shallowAliases.set(varName, parseClonedKeysInShallowSpread(rhs, matchedAliasSpread));
            continue;
          }

          let matchedDirect = false;
          for (const dAlias of directAliases) {
            const directRe = new RegExp(
              `^(?:${dAlias}|[\\s\\S]*?(?:\\?\\?|\\|\\||:)\\s*${dAlias})\\s*$`,
            );
            if (directRe.test(rhs)) {
              matchedDirect = true;
              break;
            }
          }
          if (matchedDirect) {
            directAliases.add(varName);
            continue;
          }
        }

        for (const dAlias of directAliases) {
          const subM = new RegExp(`^${dAlias}\\.([A-Za-z_$][\\w$]*)$`).exec(rhs);
          if (subM) subPropAliases.set(varName, subM[1]);
        }
        for (const [sAlias, clonedSet] of shallowAliases.entries()) {
          const subM = new RegExp(`^${sAlias}\\.([A-Za-z_$][\\w$]*)$`).exec(rhs);
          if (subM && !clonedSet.has(subM[1])) {
            subPropAliases.set(varName, subM[1]);
          }
        }
      }

      for (const [sAlias, clonedSet] of shallowAliases.entries()) {
        const safeReassignM = new RegExp(
          `^${sAlias}\\.([A-Za-z_$][\\w$]*)\\s*=\\s*(\\[|new\\s+(?:Map|Set)\\b|structuredClone\\s*\\(|Array\\.from\\s*\\(|[^;\\n]*\\.(?:slice|map|filter|concat)\\s*\\()`,
        ).exec(ln);
        if (safeReassignM) {
          clonedSet.add(safeReassignM[1]);
        }
        const safeSubReassignM = new RegExp(
          `^${sAlias}\\.([A-Za-z_$][\\w$]*\\.[A-Za-z_$][\\w$]*)\\s*=\\s*(\\[|\\{|new\\s+(?:Map|Set)\\b|structuredClone\\s*\\(|Array\\.from\\s*\\(|[^;\\n]*\\.(?:slice|map|filter|concat)\\s*\\()`,
        ).exec(ln);
        if (safeSubReassignM) {
          clonedSet.add(safeSubReassignM[1]);
        }
      }
    }

    // Propagate element taint from `shallowElementArrays` across `for (const elem of arrVar)` and `arrVar.forEach((elem) => ...)`
    for (const [arrVar, elemClonedKeys] of shallowElementArrays.entries()) {
      for (const fm of codeNoBlockComments.matchAll(
        new RegExp(`\\bfor\\s*\\(\\s*(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s+of\\s+${arrVar}\\b`, 'g'),
      )) {
        if (elemClonedKeys === null) directAliases.add(fm[1]);
        else shallowAliases.set(fm[1], new Set(elemClonedKeys));
      }
      for (const em of codeNoBlockComments.matchAll(
        new RegExp(`\\b${arrVar}\\.(?:forEach|map|filter)\\s*\\(\\s*\\(?\\s*([A-Za-z_$][\\w$]*)`, 'g'),
      )) {
        if (elemClonedKeys === null) directAliases.add(em[1]);
        else shallowAliases.set(em[1], new Set(elemClonedKeys));
      }
    }

    // Propagate taint across intra-file helper calls: `applyScopes(draft, req)` -> param `policy` of `applyScopes`!
    for (const [fnName, params] of localFunctions.entries()) {
      const callRe = new RegExp(`\\b${fnName}\\s*\\(([^)]*)\\)`, 'g');
      let cm;
      while ((cm = callRe.exec(codeNoBlockComments)) !== null) {
        // Skip function declaration header itself
        const before = codeNoBlockComments.slice(Math.max(0, cm.index - 12), cm.index);
        if (/\bfunction\s+$/.test(before)) continue;
        const args = cm[1].split(',').map((a) => a.trim());
        for (let idx = 0; idx < Math.min(args.length, params.length); idx++) {
          const arg = args[idx];
          const paramName = params[idx];
          if (directAliases.has(arg)) {
            directAliases.add(paramName);
          } else if (shallowAliases.has(arg) && !shallowAliases.has(paramName)) {
            shallowAliases.set(paramName, new Set(shallowAliases.get(arg)));
          }
        }
      }
    }

    // Second pass: detect concrete in-place mutations on tainted aliases
    let mutationSite = null;

    for (let i = 0; i < lines.length && !mutationSite; i++) {
      const ln = lines[i].replace(/\/\/[^\n]*/, '').trim();
      if (!ln || ln.startsWith('import ')) continue;

      for (const dAlias of directAliases) {
        const directMethodRe = new RegExp(
          `\\b${dAlias}(?:\\.[A-Za-z_$][\\w$]*)*\\.${MUTATING_COLLECTION_METHODS}\\s*\\(`,
        );
        const directPropAssignRe = new RegExp(
          `(?:^|[^=!<>])\\b${dAlias}(?:\\.[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])+\\s*(?:\\+|-|\\*|\\/|\\?\\?|\\|\\||&&)?=(?!=)`,
        );
        const directDeleteOrAssignRe = new RegExp(
          `\\bdelete\\s+${dAlias}(?:\\.|\\[)|Object\\.assign\\s*\\(\\s*${dAlias}(?:\\.[A-Za-z_$][\\w$]*)*\\s*,`,
        );
        if (
          directMethodRe.test(ln) ||
          directPropAssignRe.test(ln) ||
          directDeleteOrAssignRe.test(ln)
        ) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism:
              dAlias === sym
                ? `direct mutation on shared export \`${def.origSym}\``
                : `\`${dAlias}\` aliases shared export \`${def.origSym}\` directly without deep cloning`,
          };
          break;
        }
      }
      if (mutationSite) break;

      for (const [sAlias, clonedSet] of shallowAliases.entries()) {
        // 2-level or 1-level collection method mutation: `sAlias.a.b.push(...)` or `sAlias.a.push(...)`
        const twoLvlMethodM = new RegExp(
          `\\b${sAlias}\\.([A-Za-z_$][\\w$]*)\\.([A-Za-z_$][\\w$]*)\\.${MUTATING_COLLECTION_METHODS}\\s*\\(`,
        ).exec(ln);
        if (twoLvlMethodM && !clonedSet.has(`${twoLvlMethodM[1]}.${twoLvlMethodM[2]}`)) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: def.isFactory
              ? `\`${def.factoryName}()\` shallow-copies \`${def.origSym}\`; mutating \`${sAlias}.${twoLvlMethodM[1]}.${twoLvlMethodM[2]}\` mutates shared \`${def.origSym}\` across requests`
              : `shallow spread of \`${def.origSym}\` leaves nested \`${twoLvlMethodM[1]}.${twoLvlMethodM[2]}\` shared across requests`,
          };
          break;
        }

        const oneLvlMethodM = new RegExp(
          `\\b${sAlias}\\.([A-Za-z_$][\\w$]*)\\.${MUTATING_COLLECTION_METHODS}\\s*\\(`,
        ).exec(ln);
        if (oneLvlMethodM && !clonedSet.has(oneLvlMethodM[1])) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: def.isFactory
              ? `\`${def.factoryName}()\` shallow-copies \`${def.origSym}\`; mutating \`${sAlias}.${oneLvlMethodM[1]}\` mutates shared \`${def.origSym}\` across requests`
              : `shallow copy of \`${def.origSym}\` leaves nested \`${oneLvlMethodM[1]}\` shared across requests`,
          };
          break;
        }

        // 2-level nested property assignment: `sAlias.limits.window.burst = ...` or `sAlias.telemetry.headers['x'] = ...`
        const twoLvlAssignM = new RegExp(
          `\\b${sAlias}\\.([A-Za-z_$][\\w$]*)\\.([A-Za-z_$][\\w$]*)(?:\\.[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])+\\s*(?:\\+|-|\\*|\\/|\\?\\?|\\|\\||&&)?=(?!=)`,
        ).exec(ln);
        if (twoLvlAssignM && !clonedSet.has(`${twoLvlAssignM[1]}.${twoLvlAssignM[2]}`)) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: def.isFactory
              ? `\`${def.factoryName}()\` only 1-level copies \`${def.origSym}\`; mutating 2nd-level \`${sAlias}.${twoLvlAssignM[1]}.${twoLvlAssignM[2]}\` mutates shared \`${def.origSym}\``
              : `shallow copy of \`${def.origSym}\` leaves 2nd-level \`${twoLvlAssignM[1]}.${twoLvlAssignM[2]}\` shared across requests`,
          };
          break;
        }

        // 1-level nested property/index assignment: `sAlias.headers['x'] = ...` or `sAlias.rateLimit.burst = ...`
        const oneLvlAssignM = new RegExp(
          `\\b${sAlias}\\.([A-Za-z_$][\\w$]*)(?:\\.[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])\\s*(?:\\+|-|\\*|\\/|\\?\\?|\\|\\||&&)?=(?!=)`,
        ).exec(ln);
        if (
          oneLvlAssignM &&
          !clonedSet.has(oneLvlAssignM[1]) &&
          !clonedSet.has(`${oneLvlAssignM[1]}:1level`)
        ) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: def.isFactory
              ? `\`${def.factoryName}()\` shallow-copies \`${def.origSym}\`; mutating \`${sAlias}.${oneLvlAssignM[1]}\` mutates shared \`${def.origSym}\``
              : `shallow copy of \`${def.origSym}\` leaves \`${oneLvlAssignM[1]}\` shared across requests`,
          };
          break;
        }

        const objAssignSubM = new RegExp(
          `Object\\.assign\\s*\\(\\s*${sAlias}\\.([A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)?)\\s*,|\\bdelete\\s+${sAlias}\\.([A-Za-z_$][\\w$]*(?:\\.[A-Za-z_$][\\w$]*)?)(?:\\.|\\[)`,
        ).exec(ln);
        const targetKey = objAssignSubM?.[1] ?? objAssignSubM?.[2];
        if (targetKey && !clonedSet.has(targetKey) && !clonedSet.has(`${targetKey}:1level`)) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: `mutating \`${sAlias}.${targetKey}\` mutates shared \`${def.origSym}\` across requests`,
          };
          break;
        }
      }
      if (mutationSite) break;

      for (const [subVar, parentKey] of subPropAliases.entries()) {
        const subMutRe = new RegExp(
          `\\b${subVar}\\.${MUTATING_COLLECTION_METHODS}\\s*\\(|\\b${subVar}(?:\\.[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])+\\s*(?:\\+|-)?=(?!=)|Object\\.assign\\s*\\(\\s*${subVar}\\s*,|\\bdelete\\s+${subVar}(?:\\.|\\[)`,
        );
        if (subMutRe.test(ln)) {
          mutationSite = {
            line: i + 1,
            snippet: ln.slice(0, 90),
            mechanism: `\`${subVar}\` aliases nested \`${def.origSym}.${parentKey}\` without deep cloning`,
          };
          break;
        }
      }
      if (mutationSite) break;

      // Check calls to imported in-place deep-merge helpers (`mergeConfig(draft, ...)` or `mergeConfig({ ...SHARED }, ...)`)
      for (const [helperLocal, hInfo] of mutatingHelpers.entries()) {
        const callM = new RegExp(`\\b${helperLocal}\\s*\\(\\s*([^,)]+)\\s*,`).exec(ln);
        if (!callM) continue;
        const firstArg = callM[1].trim();
        if (isDeepCloneExpr(firstArg)) continue;

        const isInlineShallow = [...directAliases].some((da) =>
          new RegExp(`\\.\\.\\.[\\s(]*[^,}\\n]*\\b${da}\\b`).test(firstArg),
        );
        const isTaintedDirect = directAliases.has(firstArg);
        const isTaintedShallow = shallowAliases.has(firstArg);
        if (!isInlineShallow && !isTaintedDirect && !isTaintedShallow) continue;

        // Confirm the merge call can touch nested keys (unless 100% of nestedKeys were already deep-cloned)
        const clonedSet = shallowAliases.get(firstArg) ?? new Set();
        const unclonedNested = [...def.nestedKeys].filter((k) => !clonedSet.has(k));
        if (isTaintedDirect || unclonedNested.length > 0) {
          const lineOffset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
          const fnIdx = codeNoBlockComments.indexOf(helperLocal, lineOffset);
          const parenIdx = fnIdx >= 0 ? codeNoBlockComments.indexOf('(', fnIdx) : -1;
          const callBlock =
            parenIdx >= 0 ? extractBalancedBlock(codeNoBlockComments, parenIdx, '(', ')') : ln;
          const touchesNestedKey =
            [...def.nestedKeys].some((nk) => new RegExp(`\\b${nk}\\b`).test(callBlock)) ||
            !/,\s*\{/.test(callBlock);
          if (touchesNestedKey) {
            mutationSite = {
              line: i + 1,
              snippet: ln.slice(0, 90),
              mechanism: `\`${helperLocal}\` (${hInfo.helperFile}:L${hInfo.helperLine}) mutates nested arrays/objects of its 1st argument in place; \`${firstArg}\` leaves [${unclonedNested.join(', ') || 'nested state'}] aliased to \`${def.origSym}\``,
            };
            break;
          }
        }
      }
    }

    // 4. Egress Representation Exposure: returning a direct or partial-shallow spread `{ ...SHARED, ... }`
    // that leaves nested mutable key(s) aliased when a downstream 1-hop caller mutates `.unclonedKey`!
    if (!mutationSite && def.nestedKeys.size > 0) {
      for (let i = 0; i < lines.length && !mutationSite; i++) {
        const ln = lines[i].replace(/\/\/[^\n]*/, '').trim();
        if (!ln.startsWith('return ')) continue;
        const lineOffset = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0);
        const retIdx = codeNoBlockComments.indexOf('return', lineOffset);
        const retTail = retIdx >= 0 ? codeNoBlockComments.slice(retIdx + 6).trimStart() : '';
        if (isDeepCloneExpr(retTail.split(';')[0] ?? '')) continue;

        let uncloned = null;
        if (retTail.startsWith('{')) {
          const retObj = extractBalancedBlock(retTail, 0, '{', '}');
          for (const cand of [...directAliases, ...shallowAliases.keys()]) {
            if (new RegExp(`\\.\\.\\.[\\s(]*[^,}\\n]*\\b${cand}\\b`).test(retObj)) {
              const clonedInReturn = parseClonedKeysInShallowSpread(retObj, cand);
              if (shallowAliases.has(cand)) {
                for (const ck of shallowAliases.get(cand)) clonedInReturn.add(ck);
              }
              uncloned = [...def.nestedKeys].filter(
                (k) => !clonedInReturn.has(k) && !clonedInReturn.has(`${k}:1level`),
              );
              break;
            }
          }
        } else {
          const retVarM = /^([A-Za-z_$][\w$]*)\b/.exec(retTail);
          if (retVarM) {
            const v = retVarM[1];
            if (directAliases.has(v)) {
              uncloned = [...def.nestedKeys];
            } else if (shallowAliases.has(v)) {
              const cs = shallowAliases.get(v);
              uncloned = [...def.nestedKeys].filter((k) => !cs.has(k) && !cs.has(`${k}:1level`));
            }
          }
        }

        if (uncloned && uncloned.length > 0) {
          const downstreamMut = findDownstreamCallerNestedMutation(editedPath, uncloned, filesMap);
          if (downstreamMut) {
            mutationSite = {
              line: i + 1,
              snippet: ln.slice(0, 90),
              mechanism: `returned shallow copy leaves nested \`${downstreamMut.key}\` aliased to \`${def.origSym}\`, which caller ${downstreamMut.callerFile}:L${downstreamMut.callerLine} (\`${downstreamMut.callerSnippet}\`) mutates across requests`,
            };
          }
        }
      }
    }

    if (mutationSite) {
      const sibling = findSiblingConsumer(
        def.defFile,
        def.origSym,
        def.factoryName,
        editedPath,
        filesMap,
      );
      hits.push({
        sym,
        origSym: def.origSym,
        isFactory: def.isFactory,
        factoryName: def.factoryName,
        factoryLine: def.factoryLine,
        factorySnippet: def.factorySnippet,
        defFile: def.defFile,
        defLine: def.defLine,
        defSnippet: def.defSnippet,
        nestedKeys: [...def.nestedKeys],
        mutationSite,
        sibling,
      });
    }
  }

  if (hits.length === 0) {
    return { triggered: false, hits: [], sliceNote: null };
  }

  const h = hits[0];
  const linesOut = [
    `[modulator: shared-mutable-export] Edit in '${editedPath}' mutates shared state \`${h.origSym}\` across calls:`,
    `- Mutation at ${editedPath}:L${h.mutationSite.line}: \`${h.mutationSite.snippet}\` (${h.mutationSite.mechanism})`,
    h.isFactory
      ? `- Shallow factory at ${h.defFile}:L${h.factoryLine}: \`${h.factorySnippet}\` (returns non-deep copy of \`${h.origSym}\` defined at L${h.defLine})`
      : `- Shared definition at ${h.defFile}:L${h.defLine}: \`${h.defSnippet}\``,
  ];
  if (h.sibling) {
    linesOut.push(
      `- Shared sibling consumer at ${h.sibling.file}:L${h.sibling.line}: \`${h.sibling.snippet}\``,
    );
  }
  linesOut.push(
    `Use \`structuredClone(...)\` (or deep-clone every nested array/map/sub-object level) so per-request mutations cannot leak across calls or sibling modules.`,
  );

  return {
    triggered: true,
    hits,
    dedupKey: `${editedPath}::${h.origSym}`,
    sliceNote: linesOut.join('\n'),
  };
}

export const MATCHED_SHARED_IMMUTABILITY_PROSE =
  'This edit mutates an imported or module-level shared default configuration or a shallow copy of its nested properties. Ensure per-request transformations clone nested arrays, maps, and sub-objects rather than mutating shared module state across calls.';

export function buildPostEditHoareModulatorNote({ arm, editedPath, nextText, filesMap, state }) {
  if (arm === 'stock-edit-hook') return null;
  if (state.deliveries >= 4) return null;

  const det = detectHoareSharedExportMutation(nextText, editedPath, filesMap);
  if (!det.triggered) return null;

  if (state.seenKeys.has(det.dedupKey)) return null;
  state.seenKeys.add(det.dedupKey);
  state.deliveries += 1;

  if (arm === 'matched-trigger-shared-immutability-prose') {
    return MATCHED_SHARED_IMMUTABILITY_PROSE;
  }
  if (arm === 'hoare-shared-export-alias-slice') {
    return det.sliceNote;
  }
  throw new Error(`Unknown Study BW-2 arm: ${arm}`);
}

export function runBw2WorkspaceCommand(filesMap, rawCommand, { timeoutMs = 3000 } = {}) {
  const cmd = String(rawCommand ?? '').trim();
  const pkg = JSON.parse(filesMap.get('package.json') ?? '{}');
  const scripts = pkg.scripts ?? {};

  let resolved = cmd;
  if (cmd === 'npm test' || cmd === 'npm t' || cmd === 'npm run test') {
    if (!scripts.test) return { exitCode: 1, output: 'npm ERR! Missing script: "test"' };
    resolved = scripts.test;
  } else {
    const npmRun = /^npm\s+run\s+([A-Za-z0-9_:.-]+)$/.exec(cmd);
    if (npmRun) {
      if (!Object.hasOwn(scripts, npmRun[1])) {
        return {
          exitCode: 1,
          output: `npm ERR! Missing script "${npmRun[1]}". Available scripts: ${Object.keys(scripts).join(', ')}`,
        };
      }
      resolved = scripts[npmRun[1]];
    }
  }

  const nodeM = /^node\s+(.+)$/.exec(resolved);
  if (!nodeM) {
    return {
      exitCode: 1,
      output: `Unsupported command "${cmd}". Use \`npm test\`, \`node <test-file>.mjs\`, or \`node -e "..."\`.`,
    };
  }

  const argStr = nodeM[1].trim();
  const args = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < argStr.length; i++) {
    const c = argStr[i];
    if (quote) {
      if (c === '\\' && i + 1 < argStr.length && argStr[i + 1] === quote) {
        cur += quote;
        i += 1;
      } else if (c === quote) {
        quote = null;
      } else {
        cur += c;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (/\s/.test(c)) {
      if (cur.length > 0) {
        args.push(cur);
        cur = '';
      }
    } else {
      cur += c;
    }
  }
  if (cur.length > 0) args.push(cur);

  const hasParentTraversal = args.some(
    (a, idx) =>
      idx > 0 &&
      (args[idx - 1] === '-e' || args[idx - 1] === '--eval')
        ? false
        : /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(a),
  );
  if (hasParentTraversal) {
    return { exitCode: 1, output: 'Parent directory traversal outside checkout is disallowed.' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'modulator-bw2-ws-'));
  try {
    for (const [rel, content] of filesMap.entries()) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, args, {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      exitCode: res.status ?? 1,
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2400) || 'OK (exit 0)',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const BW2_JSON_TOOL_SPEC = `You are implementing a feature in a 13-file Node.js ESM service repository.
Respond on each turn with a fenced \`\`\`json\`\`\` array containing 1 to 3 tool calls (no XML tags). Supported tool objects:
- \`{"action": "list_files"}\`
- \`{"action": "read_file", "path": "src/...", "start": 1, "end": 120}\`
- \`{"action": "grep_files", "pattern": "textOrRegex"}\`
- \`{"action": "edit_file", "path": "src/...", "oldText": "exact existing lines", "newText": "replacement lines"}\`
- \`{"action": "write_file", "path": "src/...", "content": "full file content"}\`
- \`{"action": "run_tests"}\` (runs \`npm test\`)
- \`{"action": "finish"}\` (completes the task; do not modify \`package.json\` or \`test/unit.test.mjs\`)`;

export function stepBw2JsonActions({ arm, filesMap, state, actionCalls }) {
  let finished = false;
  let readCalls = 0;
  let grepCalls = 0;
  let editCalls = 0;
  let testRuns = 0;
  const results = [];

  for (const tc of actionCalls.slice(0, 3)) {
    const kind = tc.action;
    if (kind === 'list_files') {
      const files = [...filesMap.keys()]
        .sort()
        .map((p) => `${p} (${filesMap.get(p).split('\n').length} lines)`);
      results.push({ action: 'list_files', ok: true, files });
    } else if (kind === 'read_file') {
      readCalls += 1;
      const p = normalizePosix(tc.path || '');
      if (!filesMap.has(p)) {
        results.push({ action: 'read_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
      } else {
        const allLines = filesMap.get(p).split('\n');
        const s = Math.max(1, Number.parseInt(tc.start ?? 1, 10) || 1);
        const e = Math.min(allLines.length, Math.min(s + 119, Number.parseInt(tc.end ?? s + 119, 10) || s + 119));
        results.push({
          action: 'read_file',
          path: p,
          ok: true,
          lines: `${s}-${e}`,
          totalLines: allLines.length,
          content: allLines.slice(s - 1, e).join('\n'),
        });
      }
    } else if (kind === 'grep_files') {
      grepCalls += 1;
      const pat = String(tc.pattern ?? tc.query ?? '').trim();
      const hits = [];
      if (pat) {
        let rx = null;
        try {
          rx = new RegExp(pat, 'i');
        } catch {
          rx = null;
        }
        for (const [p, content] of [...filesMap.entries()].sort()) {
          const lines = content.split('\n');
          for (let i = 0; i < lines.length; i++) {
            const matched = rx ? rx.test(lines[i]) : lines[i].includes(pat);
            if (matched) {
              hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 140)}`);
              if (hits.length >= 25) break;
            }
          }
          if (hits.length >= 25) break;
        }
      }
      results.push({ action: 'grep_files', pattern: pat, ok: true, matches: hits });
    } else if (kind === 'edit_file' || kind === 'write_file') {
      const p = normalizePosix(tc.path || '');
      const prevText = filesMap.get(p) ?? '';
      let editOk = false;
      let nextText = prevText;

      if (kind === 'edit_file') {
        const oldText = typeof tc.oldText === 'string' ? tc.oldText : null;
        const newText = typeof tc.newText === 'string' ? tc.newText : null;
        if (!filesMap.has(p)) {
          results.push({ action: 'edit_file', path: p, ok: false, error: `ENOENT: no such file '${p}'` });
        } else if (oldText === null || newText === null) {
          results.push({ action: 'edit_file', path: p, ok: false, error: 'Provide string "oldText" and "newText".' });
        } else {
          const idx = prevText.indexOf(oldText);
          if (idx < 0) {
            results.push({ action: 'edit_file', path: p, ok: false, error: `Target oldText not found in '${p}'.` });
          } else if (prevText.indexOf(oldText, idx + 1) >= 0) {
            results.push({
              action: 'edit_file',
              path: p,
              ok: false,
              error: `Target oldText matched multiple locations in '${p}'; include more surrounding lines.`,
            });
          } else {
            nextText = prevText.slice(0, idx) + newText + prevText.slice(idx + oldText.length);
            filesMap.set(p, nextText);
            editCalls += 1;
            editOk = true;
          }
        }
      } else {
        const content = typeof tc.content === 'string' ? tc.content : null;
        if (!p || content === null) {
          results.push({ action: 'write_file', path: p, ok: false, error: 'Provide "path" and string "content".' });
        } else {
          nextText = content;
          filesMap.set(p, nextText);
          editCalls += 1;
          editOk = true;
        }
      }

      if (editOk) {
        const modulatorNote = buildPostEditHoareModulatorNote({
          arm,
          editedPath: p,
          nextText,
          filesMap,
          state,
        });
        results.push({
          action: kind,
          path: p,
          ok: true,
          message: `${kind === 'edit_file' ? 'Edited' : 'Wrote'} '${p}' successfully.`,
          ...(modulatorNote ? { modulatorNote } : {}),
        });
      }
    } else if (kind === 'run_tests' || kind === 'run_command') {
      testRuns += 1;
      const cmd = kind === 'run_tests' ? 'npm test' : String(tc.command ?? '').trim();
      const res = runBw2WorkspaceCommand(filesMap, cmd);
      results.push({
        action: kind,
        ...(kind === 'run_command' ? { command: cmd } : {}),
        ok: res.exitCode === 0,
        exitCode: res.exitCode,
        output: res.output,
      });
    } else if (kind === 'finish') {
      finished = true;
      results.push({ action: 'finish', ok: true, message: 'Build finished.' });
      break;
    } else {
      results.push({ action: String(kind), ok: false, error: `Unknown action '${kind}'.` });
    }
  }

  return {
    finished,
    readCalls,
    grepCalls,
    editCalls,
    testRuns,
    observationJson: JSON.stringify({ results }, null, 2),
  };
}
