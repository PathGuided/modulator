// Language-agnostic $0-LLM Repo-Anchored Evaluator-Field, Multi-Valued Registration &
// Order/Alias Parity Audit (`evaluator-registration-parity`, Study 17).
//
// Three $0 structural / repo-anchored checks (zero hardcoded framework or benchmark symbols):
//   1. `visitor_vs_evaluator_field_gap`:
//      When a diff adds an AST/tree/graph walker iterating generic children (`.getChildCount()`,
//      `.getChild(i)`, `.children`, `.Children()`, `.iter_children()`) with type dispatch, scans
//      unmodified repository code files inside `cwd` for node subtypes whose evaluator/compiler/
//      resolver methods (`eval*`, `getValue*`, `compile*`, `execute*`, `resolve*`) access typed
//      child/expression fields NOT exposed in `Children()` and NOT referenced in the walker file.
//   2. `attribute_presence_vs_mode_values`:
//      When a diff checks coarse boolean presence (`!= null`, `!== undefined`, `in attrs`, `!= ""`)
//      on a metadata attribute key/constant `K` without comparing against a mode value, scans
//      unmodified repository code files referencing `K`: if existing repo code assigns or compares
//      `K` against `>= 2` distinct string/enum mode constants and tests don't cover both modes,
//      cites the unmodified `file:line` and mode constants.
//   3. `map_delete_reinsert_order_loss` & `secondary_alias_exclusivity_gap`:
//      Flags ordered option/pattern/rule map mutations that delete/pop `oldKey` and re-insert a
//      distinct `newKey` (`newKey !== oldKey`) at the tail without a swapped-order reversal test,
//      or secondary-alias sets omitted from primary-alias guards without real-name rejection tests.
//
// Operates strictly as a pre-F0 1-bullet first-green advisory (`reviewRound === 0`) and/or `$0`
// isolated-reviewer audit block (`<= 2` deliveries/build, 0 mandatory builder finish-refusal holds).
// QuickJS / embedded-engine safe: uses only basic `node:fs` helpers and `execFileSync`.

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readAuditSource } from './audit-source.mjs';
import { isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { resolveInsideCheckout } from './observations.mjs';

const CODE_EXT_RE = /\.(?:java|py|go|rs|tsx?|m?js|cjs|kt|cs|rb|ex|exs)$/i;
const IGNORE_DIRS = new Set([
  '.git', 'node_modules', 'target', 'build', 'dist', 'out', '_build',
  '__pycache__', '.venv', 'venv', 'vendor', 'coverage', '.next', '.cache', 'tmp',
]);

function toPosix(p) {
  return String(p ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
}

/**
 * Single-pass comment and string stripper that preserves line numbers (`\n`), keeps Rust
 * `#[...]` attributes and Rust lifetime tokens (`'a`, `&'static`, `<'_>`) intact, and prevents
 * quotes inside `//` or `#` line comments from swallowing subsequent lines.
 */
export function stripCommentsAndStrings(code, filePath = '') {
  const src = String(code ?? '');
  const isRust = String(filePath).endsWith('.rs');
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '#' && next !== '[') {
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    if ((ch === '"' || ch === "'") && src[i + 1] === ch && src[i + 2] === ch) {
      const q = ch;
      i += 3;
      while (i < n && !(src[i] === q && src[i + 1] === q && src[i + 2] === q)) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 3;
      out += ' "" ';
      continue;
    }
    if (ch === "'") {
      if (isRust) {
        const rustChar = /^'(?:\\(?:u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|.)|[^'\\\n])'/.exec(src.slice(i));
        if (rustChar) {
          i += rustChar[0].length;
          out += ' "" ';
          continue;
        }
        out += ch;
        i += 1;
        continue;
      }
      const prev = i > 0 ? src[i - 1] : '';
      if ((prev === '&' || prev === '<') && /[A-Za-z_]/.test(next ?? '')) {
        let endIdent = i + 2;
        while (endIdent < n && /[A-Za-z0-9_]/.test(src[endIdent])) endIdent += 1;
        if (src[endIdent] !== "'") {
          out += src.slice(i, endIdent);
          i = endIdent;
          continue;
        }
      }
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (q !== '`' && src[i] === '\n') break;
        if (src[i] === '\\') {
          if (src[i + 1] === '\n') out += '\n';
          i += 2;
        } else {
          if (src[i] === '\n') out += '\n';
          i += 1;
        }
      }
      if (i < n && src[i] === q) i += 1;
      out += ' "" ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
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

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText ?? '');
  if (!raw.trim()) return files;
  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    const byFile = new Map();
    let cur = null;
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('+++ b/')) {
        cur = toPosix(line.slice(6).trim());
        if (cur && !byFile.has(cur)) byFile.set(cur, { added: [], removed: [] });
        continue;
      }
      if (!cur) continue;
      if (line.startsWith('+') && !line.startsWith('+++')) byFile.get(cur).added.push(line.slice(1));
      else if (line.startsWith('-') && !line.startsWith('---')) byFile.get(cur).removed.push(line.slice(1));
    }
    if (byFile.size > 0) {
      for (const [path, { added, removed }] of byFile.entries()) {
        files.push({
          path,
          isTest: isBaselineTestFilePath(path),
          added: added.join('\n'),
          removed: removed.join('\n'),
        });
      }
      return files;
    }
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '' }];
  }
  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = toPosix(header[2]);
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: isBaselineTestFilePath(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
    });
  }
  return files;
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
      const rel = toPosix(raw);
      if (rel && code === '??') untrackedSet.add(rel);
    }

    const diffOut = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'diff', '-U0', baseRef || 'HEAD', '--'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    for (const entry of parseUnifiedPatch(diffOut)) {
      if (!resolveInsideCheckout(cwd, entry.path).ok) continue;
      if (readAuditSource(cwd, entry.path) === null) continue;
      if (entry.isTest) {
        if (entry.added.trim()) testByPath.set(entry.path, { path: entry.path, isTest: true, added: entry.added });
      } else if (CODE_EXT_RE.test(entry.path)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(entry.added, entry.path);
        if (prodSource.trim()) prodByPath.set(entry.path, { path: entry.path, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) testByPath.set(`${entry.path}#tests`, { path: entry.path, isTest: true, added: inlineTestSource });
      }
    }

    for (const rel of [...untrackedSet].sort()) {
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      const text = readAuditSource(cwd, rel);
      if (!text) continue;
      if (isBaselineTestFilePath(rel)) {
        testByPath.set(rel, { path: rel, isTest: true, added: text });
      } else if (CODE_EXT_RE.test(rel)) {
        const { prodSource, inlineTestSource } = splitRustInlineTestTail(text, rel);
        if (prodSource.trim()) prodByPath.set(rel, { path: rel, isTest: false, added: prodSource });
        if (inlineTestSource.trim()) testByPath.set(`${rel}#tests`, { path: rel, isTest: true, added: inlineTestSource });
      }
    }
  } catch {
    // non-git or bounded timeout fallback
  }
  return {
    prodFiles: [...prodByPath.values()],
    testFiles: [...testByPath.values()],
  };
}

/**
 * List unmodified repository production source files inside `cwd`, strictly skipping symlinks
 * and out-of-checkout paths.
 */
function listRepositoryProductionFiles(cwd, maxFiles = 600) {
  if (!cwd) return [];
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const tracked = [];
    for (const raw of out.split('\0')) {
      if (tracked.length >= maxFiles) break;
      const rel = toPosix(raw.trim());
      if (!rel || !CODE_EXT_RE.test(rel) || isBaselineTestFilePath(rel)) continue;
      if (rel.split('/').some((seg) => IGNORE_DIRS.has(seg))) continue;
      if (!resolveInsideCheckout(cwd, rel).ok) continue;
      tracked.push(rel);
    }
    if (tracked.length > 0) return tracked;
  } catch {
    // Fallback for non-git fixture directories
  }

  const results = [];
  const stack = [''];
  while (stack.length > 0 && results.length < maxFiles) {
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
      if (IGNORE_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        stack.push(rel);
      } else if (ent.isFile() && CODE_EXT_RE.test(ent.name) && !isBaselineTestFilePath(rel)) {
        if (resolveInsideCheckout(cwd, rel).ok && lstatSync(join(cwd, rel), { throwIfNoEntry: false })?.isFile()) {
          results.push(rel);
          if (results.length >= maxFiles) break;
        }
      }
    }
  }
  return results;
}

function findLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) {
    if (text[i] === '\n') line += 1;
  }
  return line;
}

// ============================================================================
// Mechanism A: Visitor vs Evaluator Out-of-Children Field Gap
// ============================================================================

const GENERIC_CHILD_WALK_RE =
  /\b(?:getChildCount\s*\(|getChild\s*\(|childNodes\b|\.children\b|\.Children\s*\(\s*\)|getChildren\s*\(\s*\)|iter_children\s*\()/;

const WALKER_DISPATCH_RE =
  /\b(?:instanceof\s+[A-Z][A-Za-z0-9_]*|isinstance\s*\([^,]+,\s*[A-Z][A-Za-z0-9_]*|switch\s+[a-zA-Z0-9_.]+\.\(type\)|match\s+[a-zA-Z0-9_.]+\s*\{|\.kind\s*===|walk[A-Z][A-Za-z0-9_]*\s*\()/;

const EVALUATOR_METHOD_RE =
  /\b(?:getValue[A-Za-z0-9_]*|eval(?:uate)?[A-Za-z0-9_]*|compile[A-Za-z0-9_]*|execute[A-Za-z0-9_]*|resolve[A-Za-z0-9_]*|generateCode[A-Za-z0-9_]*)\s*\(/i;

const GENERIC_CHILD_FIELD_NAMES = new Set([
  'children', 'childNodes', 'child', 'args', 'arguments', 'operands', 'elements', 'items', 'nodes',
  'left', 'right', 'body', 'value', 'name', 'kind', 'type', 'id', 'pos', 'span', 'loc', 'parent',
  'ctx', 'env', 'scope', 'self', 'this', 'super', 'length', 'size', 'count', 'len',
]);

function extractWalkedBaseTypes(prodAdded) {
  const types = new Set();
  for (const m of prodAdded.matchAll(/\b(?:walk|visit|check|inspect|analyze)[A-Za-z0-9_]*\s*\(\s*(?:(?:final|const)\s+)?([A-Z][A-Za-z0-9_]{2,})\s+[a-z_]/g)) {
    types.add(m[1]);
  }
  for (const m of prodAdded.matchAll(/\b[a-z_][A-Za-z0-9_]*\s*:\s*(?:&?(?:dyn\s+)?)?([A-Z][A-Za-z0-9_]{2,}(?:Node|Expr|Ast|Stmt|Term|Tree)[A-Za-z0-9_]*)/g)) {
    types.add(m[1]);
  }
  for (const m of prodAdded.matchAll(/\b([A-Z][A-Za-z0-9_]{2,}(?:Node|Expr|Ast|Stmt|Term))\b/g)) {
    types.add(m[1]);
  }
  return [...types];
}

function findEvaluatorFieldsInRepoFile(rel, content, baseTypes) {
  const clean = stripCommentsAndStrings(content, rel);
  if (!EVALUATOR_METHOD_RE.test(clean)) return [];

  const subtypeMatches = [];
  const basePattern = baseTypes.length > 0
    ? `${baseTypes.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}|[A-Z][A-Za-z0-9_]*(?:Node|Expr|Ast|Stmt|Term)`
    : '[A-Z][A-Za-z0-9_]*(?:Node|Expr|Ast|Stmt|Term)';

  const extRe = new RegExp(`\\bclass\\s+([A-Z][A-Za-z0-9_]*)\\s+(?:extends|implements)\\s+(?:${basePattern})\\b`, 'g');
  for (const m of clean.matchAll(extRe)) subtypeMatches.push({ name: m[1], index: m.index });

  const pyRe = new RegExp(`\\bclass\\s+([A-Z][A-Za-z0-9_]*)\\s*\\([^)]*\\b(?:${basePattern})\\b[^)]*\\)\\s*:`, 'g');
  for (const m of clean.matchAll(pyRe)) subtypeMatches.push({ name: m[1], index: m.index });

  if (/\bfunc\s*\(\s*[a-zA-Z0-9_]+\s+\*?([A-Z][A-Za-z0-9_]*)\s*\)\s*(?:Children|Eval|Evaluate|Resolve|Compile)\s*\(/.test(clean)) {
    for (const m of clean.matchAll(/\btype\s+([A-Z][A-Za-z0-9_]*)\s+struct\s*\{/g)) {
      subtypeMatches.push({ name: m[1], index: m.index });
    }
  }

  if (/\bimpl\b[^{]*\{[\s\S]*\bfn\s+(?:eval|evaluate|compile|resolve|execute)[a-z0-9_]*\s*\(/.test(clean)) {
    for (const m of clean.matchAll(/\b(?:pub\s+)?(?:struct|enum)\s+([A-Z][A-Za-z0-9_]*)/g)) {
      subtypeMatches.push({ name: m[1], index: m.index });
    }
  }

  if (subtypeMatches.length === 0) return [];

  const findings = [];
  const fieldSignals = new Map();

  const evalLoopRe = /\b(?:for\s*\([^:]+:\s*(?:this\.)?([a-zA-Z_][A-Za-z0-9_]*)|for\s+(?:const|let|var)?\s*[a-zA-Z0-9_, ]+\s+(?:of|in|:= range)\s+(?:this\.|self\.|[a-z]\.)?([a-zA-Z_][A-Za-z0-9_]*))/g;
  for (const m of clean.matchAll(evalLoopRe)) {
    const field = m[1] || m[2];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    const windowAfter = clean.slice(m.index, m.index + 240);
    if (EVALUATOR_METHOD_RE.test(windowAfter)) {
      if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(clean, m.index));
    }
  }

  const directEvalRe = /\b(?:this|self|[a-z])\s*\.\s*([a-zA-Z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\]\s*)?\.\s*(?:getValue[A-Za-z0-9_]*|eval(?:uate)?[A-Za-z0-9_]*|compile[A-Za-z0-9_]*|execute[A-Za-z0-9_]*|resolve[A-Za-z0-9_]*)\s*\(/gi;
  for (const m of clean.matchAll(directEvalRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(clean, m.index));
  }

  const callArgEvalRe = /\b(?:getValue[A-Za-z0-9_]*|eval(?:uate)?[A-Za-z0-9_]*|compile[A-Za-z0-9_]*|execute[A-Za-z0-9_]*|resolve[A-Za-z0-9_]*)\s*\(\s*&?(?:this|self|[a-z])\s*\.\s*([a-zA-Z_][A-Za-z0-9_]*)/gi;
  for (const m of clean.matchAll(callArgEvalRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(clean, m.index));
  }

  const rustOptRe = /=\s*&?self\.([a-zA-Z_][A-Za-z0-9_]*)\b/g;
  for (const m of clean.matchAll(rustOptRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    const windowAfter = clean.slice(m.index, m.index + 160);
    if (EVALUATOR_METHOD_RE.test(windowAfter)) {
      if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(clean, m.index));
    }
  }

  // Exclude fields that are already exposed via generic `Children()` / `getChild*()`
  let childrenBody = '';
  const chMatch = /\b(?:Children|getChildren|getChild)\s*\([^)]*\)[^{]*\{/.exec(clean);
  if (chMatch) {
    let depth = 1;
    let j = chMatch.index + chMatch[0].length;
    while (j < clean.length && depth > 0) {
      if (clean[j] === '{') depth += 1;
      else if (clean[j] === '}') depth -= 1;
      j += 1;
    }
    childrenBody = clean.slice(chMatch.index + chMatch[0].length, j);
  }

  for (const [field, line] of fieldSignals.entries()) {
    const escapedField = field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (childrenBody && new RegExp(`\\b${escapedField}\\b`).test(childrenBody)) continue;
    const getter = `get${field[0].toUpperCase()}${field.slice(1)}`;
    findings.push({ file: rel, line, subtype: subtypeMatches[0].name, field, getter });
  }
  return findings;
}

function checkMechanismA({ cwd, prodFiles, editedPaths, repoFiles }) {
  const walkerFiles = [];
  let combinedProdText = '';
  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added, pf.path);
    combinedProdText += `\n${pf.added}`;
    if (GENERIC_CHILD_WALK_RE.test(clean) && WALKER_DISPATCH_RE.test(clean)) {
      walkerFiles.push(pf.path);
    }
  }
  if (walkerFiles.length === 0) return { preconditionMet: false, finding: null };
  if (!cwd) return { preconditionMet: true, walkerFiles, finding: null };

  // Include full on-disk walker file text so fields already handled on unchanged lines clear immediately.
  for (const wf of walkerFiles) {
    const fullText = readAuditSource(cwd, wf);
    if (fullText) combinedProdText += `\n${fullText}`;
  }

  const baseTypes = extractWalkedBaseTypes(combinedProdText);
  const unreadGaps = [];

  for (const rel of repoFiles) {
    if (editedPaths.has(rel)) continue;
    const content = readAuditSource(cwd, rel);
    if (!content) continue;
    for (const c of findEvaluatorFieldsInRepoFile(rel, content, baseTypes)) {
      const escapedField = c.field.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedGetter = c.getter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const fieldRe = new RegExp(`\\b(?:${escapedField}|${escapedGetter})\\b`);
      if (fieldRe.test(combinedProdText)) continue;
      unreadGaps.push(c);
    }
  }

  if (unreadGaps.length === 0) return { preconditionMet: true, walkerFiles, finding: null };

  const top = unreadGaps.slice(0, 3);
  const cites = top.map((g) => `\`${g.file}:${g.line}\` (\`${g.subtype}.${g.field}\` / \`${g.getter}()\`)`).join(', ');
  return {
    preconditionMet: true,
    walkerFiles,
    finding: {
      mechanism: 'visitor_vs_evaluator_field_gap',
      walkerFiles,
      gaps: top,
      bullet: `- [evaluator-registration-parity:visitor_vs_evaluator_field_gap] Walker in ${walkerFiles.slice(0, 2).join(', ')} traverses generic children, but unmodified evaluator code also evaluates out-of-children expression slot(s): ${cites}. Inspect those slot(s) in your walker and add a dual-position test holding the same payload constant in both an ordinary child position and \`${top[0].subtype}.${top[0].field}\`.`,
    },
  };
}

// ============================================================================
// Mechanism B: Coarse Attribute Presence vs Multi-Valued Registration Modes
// ============================================================================

// Empty strings and None indicate presence checks.
const MODE_VALUE_START = /(?:"[^"]|'[^']|`[^`]|(?!None\b)[A-Z])/.source;

function hasAdjacentKeyModeComparison(src, index, len, normKey) {
  const shortKey = normKey.includes('.') ? normKey.split('.').pop() : normKey;
  const escaped = shortKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const windowText = src.slice(Math.max(0, index - 80), Math.min(src.length, index + len + 240));
  const modeCompareRe = new RegExp(
    `\\.equals\\s*\\([^)\\n]*\\b${escaped}\\b|\\b${escaped}\\b[^;\\n]{0,80}(?:==|===|!=|!==|\\.equals\\s*\\()\\s*${MODE_VALUE_START}`,
  );
  return modeCompareRe.test(windowText);
}

function extractCoarsePresenceAttributeKeys(prodFiles) {
  const keys = new Map();
  for (const pf of prodFiles) {
    const src = pf.added;

    const directRe = /\b(?:getAttribute|getAttr|get_attribute|get_attr|getMeta|attr)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)\s*(?:!=|==|!==|===)\s*(?:null|nil|undefined|None|""|''|``)/gi;
    for (const m of src.matchAll(directRe)) {
      const rawKey = m[1].trim();
      const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
      if (norm.length >= 3 && !hasAdjacentKeyModeComparison(src, m.index, m[0].length, norm)) {
        keys.set(norm, { file: pf.path, rawKey });
      }
    }

    const assignRe = /(?:const|let|var|Object|String|val|auto)?\s*([a-zA-Z_][A-Za-z0-9_]*)\s*:?=\s*[^\n;]{0,120}\b(?:getAttribute|getAttr|get_attribute|get_attr|attrs\.get|metadata\.get)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)/g;
    for (const m of src.matchAll(assignRe)) {
      const varName = m[1];
      const rawKey = m[2].trim();
      const after = src.slice(m.index + m[0].length, m.index + m[0].length + 220);
      const nullCheckRe = new RegExp(`\\b${varName}\\s*(?:!=|==|!==|===)\\s*(?:null|nil|undefined|None|""|'')|\\bif\\s*\\(?\\s*!?${varName}\\s*\\)?\\s*[:{]|\\b${varName}\\s+is\\s+(?:not\\s+)?None\\b`);
      const valueCompareRe = new RegExp(`\\b${varName}\\s*(?:==|===|!=|!==|\\.equals\\s*\\()\\s*${MODE_VALUE_START}|["'\`A-Z][A-Za-z0-9_"'\`]*\\s*\\.equals\\s*\\(\\s*${varName}\\b`);
      if (nullCheckRe.test(after) && !valueCompareRe.test(after)) {
        const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
        if (norm.length >= 3) keys.set(norm, { file: pf.path, rawKey });
      }
    }

    const hasRe = /\b(?:hasAttribute|hasAttr|has_attribute)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)|\b(?:containsKey|contains_key)\s*\(\s*([A-Z][A-Z0-9_]{2,}|[A-Z][A-Za-z0-9_]*\.[A-Z][A-Za-z0-9_]*|["'`][a-zA-Z0-9_.-]{3,}["'`])\s*\)|\b([A-Z][A-Z0-9_]{3,}|["'`][a-zA-Z0-9_.-]{3,}["'`])\s+in\s+[a-zA-Z0-9_.]*(?:attrs|attributes|meta|metadata)\b/g;
    for (const m of src.matchAll(hasRe)) {
      const rawKey = (m[1] || m[2] || m[3] || '').trim();
      const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
      if (norm.length >= 3 && !hasAdjacentKeyModeComparison(src, m.index, m[0].length, norm)) {
        keys.set(norm, { file: pf.path, rawKey });
      }
    }
  }
  return [...keys.entries()].map(([key, info]) => ({ key, ...info }));
}

function scanRepoForMultiValuedAttribute(cwd, keyToken, editedPaths, repoFiles) {
  const shortKey = keyToken.includes('.') ? keyToken.split('.').pop() : keyToken;
  const escapedShort = shortKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyRefRe = new RegExp(`\\b${escapedShort}\\b`);
  const modeValues = new Map();

  for (const rel of repoFiles) {
    if (editedPaths.has(rel)) continue;
    const content = readAuditSource(cwd, rel);
    if (!content || !keyRefRe.test(content)) continue;

    const assignModeRe = new RegExp(
      `(?:setAttribute|setAttr|set_attribute|set_attr|put|insert)\\s*\\([^,\\n]*\\b${escapedShort}\\b["'\`]?\\s*,\\s*([A-Za-z0-9_."'\`:-]+)` +
      `|(?:attrs|attributes|meta|metadata)\\s*\\[\\s*["'\`]?${escapedShort}["'\`]?\\s*\\]\\s*(?:=|==|===|!=)\\s*([A-Za-z0-9_."'\`:-]+)` +
      `|([A-Z][A-Z0-9_]{2,}|["'\`][a-zA-Z0-9_-]{2,}["'\`])\\s*\\.equals\\s*\\([^\\n]*\\b${escapedShort}\\b` +
      `|(?:getAttribute|getAttr|get_attribute|get_attr)\\s*\\([^\\n]*\\b${escapedShort}\\b[^)]*\\)\\s*(?:==|===)\\s*([A-Za-z0-9_."'\`:-]+)`,
      'gi',
    );

    for (const m of content.matchAll(assignModeRe)) {
      const val = (m[1] || m[2] || m[3] || m[4] || '').trim();
      if (!val || /^(?:null|nil|None|undefined|true|false|True|False|bool|val|value|mode|v|cls|type|class)$/i.test(val)) continue;
      const isLiteralOrConst =
        /^["'`][^"'`]+["'`]$/.test(val) ||
        /^[A-Z][A-Z0-9_]{2,}$/.test(val) ||
        /^[A-Z][a-z]+[A-Z][A-Za-z0-9_]*$/.test(val) ||
        /^[A-Z][A-Za-z0-9_]*(?:\.|::)[A-Za-z0-9_]+$/.test(val);
      if (!isLiteralOrConst) continue;
      if (!modeValues.has(val)) {
        modeValues.set(val, { file: rel, line: findLineNumber(content, m.index) });
      }
    }
  }
  return [...modeValues.entries()].map(([value, loc]) => ({ value, ...loc }));
}

function checkMechanismB({ cwd, prodFiles, testFiles, editedPaths, repoFiles }) {
  const candidateKeys = extractCoarsePresenceAttributeKeys(prodFiles);
  if (candidateKeys.length === 0) return { preconditionMet: false, finding: null };
  if (!cwd) return { preconditionMet: true, candidateKeys, finding: null };

  const combinedTests = testFiles.map((tf) => tf.added).join('\n');
  const flagged = [];

  for (const ck of candidateKeys) {
    const modes = scanRepoForMultiValuedAttribute(cwd, ck.key, editedPaths, repoFiles);
    if (modes.length < 2) continue;
    const coveredCount = modes.filter((m) => {
      const cleanVal = m.value.replace(/^["'`]|["'`]$/g, '');
      return combinedTests.includes(cleanVal) || combinedTests.includes(m.value);
    }).length;
    if (coveredCount >= 2) continue;
    flagged.push({ key: ck.key, prodFile: ck.file, modes });
  }

  if (flagged.length === 0) return { preconditionMet: true, candidateKeys, finding: null };
  const first = flagged[0];
  const modeDesc = first.modes.slice(0, 3).map((m) => `${m.value} (\`${m.file}:${m.line}\`)`).join(' vs ');
  return {
    preconditionMet: true,
    candidateKeys,
    finding: {
      mechanism: 'attribute_presence_vs_mode_values',
      flagged,
      bullet: `- [evaluator-registration-parity:attribute_presence_vs_mode_values] \`${first.prodFile}\` checks coarse presence (\`!= null\` / \`in\`) on metadata attribute \`${first.key}\`, but unmodified repository code assigns/compares \`${first.key}\` against ${first.modes.length} distinct modes: ${modeDesc}. Distinguish those modes instead of excluding every non-null match, and test the same component across both registration paths.`,
    },
  };
}

// ============================================================================
// Mechanism C: Map/Dict Delete-Then-Insert Order Loss & Secondary-Alias Exclusivity
// ============================================================================

const ORDER_REVERSAL_TEST_RE =
  /(?:reverse(?:d)?_?order|swapped_?order|order_?reversal|wildcard_?(?:first|last|before|after)|precedence_?reverse)/i;

function checkMechanismC({ prodFiles, testFiles }) {
  const orderLossFiles = [];
  const aliasExclusivityFiles = [];

  for (const pf of prodFiles) {
    const src = pf.added;
    const clean = stripCommentsAndStrings(src, pf.path);

    // Sub-pattern C1: delete/pop `oldKey` from an ordered dict/map and assign/set a DIFFERENT
    // translated `newKey` (`newKey !== oldKey`) at the tail on the same container.
    // (`newKey !== oldKey` ensures same-key updates like `self.options.pop(key)` -> `self.options[key] = v`
    // in Meson produce zero false positives.)
    const delMatches = [
      ...clean.matchAll(/\bdel\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*\[\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\]/g),
      ...clean.matchAll(/\bdelete\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*\[\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\]/g),
      ...clean.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_.]*)\.(?:pop|delete|remove)\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\b/g),
    ];

    for (const dm of delMatches) {
      const container = dm[1];
      const oldKey = dm[2];
      if (!container || !oldKey) continue;
      if (!/(?:option|pattern|rule|map|data|entries|order|table|settings|routes|headers)/i.test(`${container} ${oldKey}`)) {
        continue;
      }
      const windowBefore = clean.slice(Math.max(0, dm.index - 320), dm.index);
      const windowAfter = clean.slice(dm.index, dm.index + 500);
      const escContainer = container.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reinsertRe = new RegExp(
        `\\b${escContainer}(?:\\s*\\[\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\]\\s*=|\\.set\\s*\\(\\s*([a-zA-Z_][a-zA-Z0-9_]*)|\\.put\\s*\\(\\s*([a-zA-Z_][a-zA-Z0-9_]*))`,
      );
      const im = reinsertRe.exec(windowAfter);
      const newKey = im && (im[1] || im[2] || im[3]);
      const betweenSlice = im ? windowAfter.slice(dm[0].length, im.index) : '';
      const escOldKey = oldKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const keyReassignedBetween =
        Boolean(newKey && newKey === oldKey) &&
        new RegExp(`(?:^|[;\\n])\\s*${escOldKey}\\s*=\\s*(?!=)`).test(betweenSlice);
      const iteratingSameContainer =
        Boolean(newKey && newKey === oldKey) &&
        new RegExp(`\\bfor\\b[^\\n:;]{0,80}\\b${escOldKey}\\b[^\\n:;]{0,40}\\bin\\b[^\\n:;]{0,120}\\b${escContainer}\\b`).test(
          windowBefore,
        );
      if (newKey && (newKey !== oldKey || keyReassignedBetween || iteratingSameContainer)) {
        orderLossFiles.push({ file: pf.path, container, oldKey, newKey });
        break;
      }
    }

    // Sub-pattern C2: secondary-alias set attached (`_local_aliases`, `secondary_aliases`, `extra_aliases`)
    // while another lookup branch checks only a primary alias field (`known_as`, `primary_alias`, `local_name`).
    const secondaryAliasRe = /\b((?:[a-zA-Z_][a-zA-Z0-9_]*)?(?:local_aliases|secondary_aliases|extra_aliases|alias_set))\b/;
    const sm = secondaryAliasRe.exec(clean);
    if (sm) {
      const secField = sm[1];
      const statements = clean.split(/[;\n]/);
      const primaryOnlyGuard = statements.some(
        (l) => /\b(?:known_as|primary_alias|local_name)\b/.test(l) && /\b(?:if|not|is None|== None|!=|continue|return)\b/.test(l) && !l.includes(secField),
      );
      const combinedTests = testFiles.map((tf) => stripCommentsAndStrings(tf.added, tf.path)).join('\n');
      const combinedTestRaw = testFiles.map((tf) => tf.added).join('\n');
      const testsRealNameReject =
        /\b(?:transitive|secondary|both_names|real_name_reject|hidden_real_name)\b/i.test(combinedTestRaw) &&
        /\b(?:assertRaises|raises|rejects|throws|KeyError|NotFound|None)\b/.test(combinedTests);
      if (primaryOnlyGuard && !testsRealNameReject) {
        aliasExclusivityFiles.push({ file: pf.path, secField });
      }
    }
  }

  const hasOrderReversalTest = testFiles.some((tf) => {
    const clean = stripCommentsAndStrings(tf.added, tf.path);
    for (const m of clean.matchAll(new RegExp(ORDER_REVERSAL_TEST_RE.source, 'gi'))) {
      const win = clean.slice(Math.max(0, m.index - 200), m.index + 320).replace(/_/g, ' ');
      if (/\b(?:option|options|pattern|patterns|wildcard|rules|rule map|translate)\b/i.test(win)) {
        return true;
      }
    }
    return false;
  });

  const findings = [];
  if (orderLossFiles.length > 0 && !hasOrderReversalTest) {
    const f = orderLossFiles[0];
    findings.push({
      mechanism: 'map_delete_reinsert_order_loss',
      details: orderLossFiles,
      bullet: `- [evaluator-registration-parity:map_delete_reinsert_order_loss] \`${f.file}\` mutates ordered container \`${f.container}\` by deleting/popping \`${f.oldKey}\` and re-inserting \`${f.newKey}\` at the tail, which destroys relative declaration order against wildcards or later rules. Rebuild the container in original iteration order instead of delete+append, and add a test reversing two declarations to verify the winner reverses.`,
    });
  }
  if (aliasExclusivityFiles.length > 0) {
    const f = aliasExclusivityFiles[0];
    findings.push({
      mechanism: 'secondary_alias_exclusivity_gap',
      details: aliasExclusivityFiles,
      bullet: `- [evaluator-registration-parity:secondary_alias_exclusivity_gap] \`${f.file}\` tracks secondary aliases in \`${f.secField}\`, while a primary-alias check omits \`${f.secField}\` — allowing a transitively reached entry with a secondary alias to remain accessible by its real name. Reject real-name lookups whenever EITHER primary or secondary local aliases exist, and add a transitive-then-aliased test asserting local lookup succeeds while real-name lookup fails.`,
    });
  }

  return {
    preconditionMet: orderLossFiles.length > 0 || aliasExclusivityFiles.length > 0,
    findings,
  };
}

/**
 * Analyze workspace or explicit patch diff for repo-anchored evaluator-field, multi-valued
 * registration-mode, and ordered-map/secondary-alias parity gaps.
 */
export function analyzeEvaluatorRegistrationParity({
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
      const parsed = parseUnifiedPatch(patchText);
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

  const editedPaths = new Set([...prod.map((f) => toPosix(f.path)), ...tests.map((f) => toPosix(f.path))]);
  const repoFiles = cwd ? listRepositoryProductionFiles(cwd) : [];

  const a = checkMechanismA({ cwd, prodFiles: prod, editedPaths, repoFiles });
  const b = checkMechanismB({ cwd, prodFiles: prod, testFiles: tests, editedPaths, repoFiles });
  const c = checkMechanismC({ prodFiles: prod, testFiles: tests });

  const findings = [];
  if (a.finding) findings.push(a.finding);
  if (b.finding) findings.push(b.finding);
  findings.push(...c.findings);
  const bullets = findings.map((f) => f.bullet);

  return {
    triggered: findings.length > 0,
    reason: findings[0]?.mechanism ?? 'clean',
    mechanisms: findings.map((f) => f.mechanism),
    preconditions: {
      visitorWalk: a.preconditionMet,
      coarseAttrPresence: b.preconditionMet,
      orderOrAliasMutation: c.preconditionMet,
    },
    findings,
    bullets,
  };
}

export function formatEvaluatorParityAuditBlock(snapshot) {
  if (!snapshot?.triggered || !Array.isArray(snapshot.bullets) || snapshot.bullets.length === 0) return '';
  return [
    '[evaluator-registration-parity] Unverified evaluator-field, registration-mode, or order/alias parity gap(s):',
    ...snapshot.bullets,
    'Verify each flagged slot, mode, or ordering invariant against unmodified repository consumers and tests before approving.',
  ].join('\n');
}

export function createEvaluatorParityTracker() {
  let firstGreenNoteDelivered = false;

  return {
    reset() {
      firstGreenNoteDelivered = false;
    },
    peekFirstGreenBullets(snapshot) {
      if (firstGreenNoteDelivered || !snapshot?.triggered) return [];
      return snapshot.bullets.slice(0, 1);
    },
    markFirstGreenNoteDelivered() {
      firstGreenNoteDelivered = true;
    },
    getState() {
      return { firstGreenNoteDelivered };
    },
  };
}
