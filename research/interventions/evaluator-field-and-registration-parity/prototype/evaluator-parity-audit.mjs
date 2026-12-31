// Study 17: Repo-Anchored Evaluator-Field, Multi-Valued Registration & Order-Preserving Translation Parity Audit
// QuickJS-safe, 100% self-contained, zero LLM calls, zero hardcoded framework or benchmark names.
// Operates strictly as a pre-F0 1-bullet first-green advisory or $0 isolated-reviewer audit block
// (0 mandatory builder finish-refusal holds).
//
// Three $0 structural / repo-anchored mechanisms:
//   A. `visitor_vs_evaluator_field_gap`:
//      Diff adds an AST/tree/graph walker iterating generic children (`.getChildCount()`/`.getChild(i)`/`.children`/`.Children()`)
//      or type-dispatching over a base node class/interface. Scans unmodified repo files in `cwd` for subtypes of that base
//      whose evaluator/compiler/resolver methods access typed expression/node fields or getters NOT in generic children
//      and NOT referenced anywhere in the diff's walker.
//   B. `attribute_presence_vs_mode_values`:
//      Diff checks coarse boolean presence (`!= null`, `!== undefined`, `is not None`, `in attrs`, `!= ""`) on a
//      metadata attribute key/constant `K`. Scans unmodified repo files in `cwd` referencing `K`: if existing repo code
//      assigns or compares `K` against `>= 2` distinct string/enum mode constants and tests don't cover both modes,
//      flags the exact unmodified `file:line` and mode constants.
//   C. `map_delete_reinsert_order_loss`:
//      Diff mutates an ordered map/dict/pattern container in place by deleting/popping an old key and re-inserting a
//      translated/renamed key at the tail (destroying relative declaration order vs wildcards/later rules) when tests
//      lack a swapped-order reversal check; OR attaches a secondary-alias set without rejecting the real name on it.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const CODE_EXT_RE = /\.(?:java|py|go|rs|tsx?|m?js|cjs)$/i;
const IGNORE_DIRS = new Set(['.git', 'node_modules', 'target', 'build', 'dist', '__pycache__', '.venv', 'vendor']);
const TEST_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|spec|specs)\/|(?:_test|\.test|\.spec|Tests?|Spec)\.(?:go|py|m?js|cjs|tsx?|java|rs)$/i;

export function parseUnifiedPatch(patchText) {
  const files = [];
  const raw = String(patchText || '');
  if (!raw.trim()) return files;
  const chunks = raw.split(/^diff --git /m);
  if (chunks.length <= 1) {
    return [{ path: 'diff.txt', isTest: false, added: raw, removed: '', raw }];
  }
  for (const chunk of chunks.slice(1)) {
    const header = /^a\/(\S+)\s+b\/(\S+)/.exec(chunk);
    if (!header) continue;
    const path = header[2];
    const addedLines = [];
    const removedLines = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith('+++') || line.startsWith('---')) continue;
      if (line.startsWith('+')) addedLines.push(line.slice(1));
      else if (line.startsWith('-')) removedLines.push(line.slice(1));
    }
    files.push({
      path,
      isTest: TEST_PATH_RE.test(path),
      added: addedLines.join('\n'),
      removed: removedLines.join('\n'),
      raw: chunk,
    });
  }
  return files;
}

export function stripCommentsAndStrings(code) {
  const src = String(code || '');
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
    if (ch === '"' || ch === "'" || ch === '`') {
      const q = ch;
      i += 1;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') i += 2;
        else {
          if (src[i] === '\n') out += '\n';
          i += 1;
        }
      }
      i += 1;
      out += ' "" ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function walkSourceFiles(rootDir, maxFiles = 300) {
  const results = [];
  if (!rootDir || !existsSync(rootDir)) return results;
  const stack = [rootDir];
  while (stack.length > 0 && results.length < maxFiles) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (IGNORE_DIRS.has(name) || name.startsWith('.')) continue;
      const full = join(dir, name);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        stack.push(full);
      } else if (CODE_EXT_RE.test(name)) {
        const rel = relative(rootDir, full).replace(/\\/g, '/');
        if (!TEST_PATH_RE.test(rel)) results.push({ rel, full });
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
  const clean = stripCommentsAndStrings(content);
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
  for (const m of content.matchAll(evalLoopRe)) {
    const field = m[1] || m[2];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    const windowAfter = content.slice(m.index, m.index + 240);
    if (EVALUATOR_METHOD_RE.test(windowAfter)) {
      if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(content, m.index));
    }
  }

  const directEvalRe = /\b(?:this|self|[a-z])\s*\.\s*([a-zA-Z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\]\s*)?\.\s*(?:getValue[A-Za-z0-9_]*|eval(?:uate)?[A-Za-z0-9_]*|compile[A-Za-z0-9_]*|execute[A-Za-z0-9_]*|resolve[A-Za-z0-9_]*)\s*\(/gi;
  for (const m of content.matchAll(directEvalRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(content, m.index));
  }

  const callArgEvalRe = /\b(?:getValue[A-Za-z0-9_]*|eval(?:uate)?[A-Za-z0-9_]*|compile[A-Za-z0-9_]*|execute[A-Za-z0-9_]*|resolve[A-Za-z0-9_]*)\s*\(\s*&?(?:this|self|[a-z])\s*\.\s*([a-zA-Z_][A-Za-z0-9_]*)/gi;
  for (const m of content.matchAll(callArgEvalRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(content, m.index));
  }

  const rustOptRe = /=\s*&?self\.([a-zA-Z_][A-Za-z0-9_]*)\b/g;
  for (const m of content.matchAll(rustOptRe)) {
    const field = m[1];
    if (!field || GENERIC_CHILD_FIELD_NAMES.has(field)) continue;
    const windowAfter = content.slice(m.index, m.index + 160);
    if (EVALUATOR_METHOD_RE.test(windowAfter)) {
      if (!fieldSignals.has(field)) fieldSignals.set(field, findLineNumber(content, m.index));
    }
  }

  // Exclude fields that are already exposed via generic `Children()` / `getChild*()` / `super(...)`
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
    if (childrenBody && new RegExp(`\\b${field}\\b`).test(childrenBody)) continue;
    const getter = `get${field[0].toUpperCase()}${field.slice(1)}`;
    findings.push({ file: rel, line, subtype: subtypeMatches[0].name, field, getter });
  }
  return findings;
}

function checkMechanismA({ cwd, prodFiles, editedPaths }) {
  const walkerFiles = [];
  let combinedProdAdded = '';
  for (const pf of prodFiles) {
    const clean = stripCommentsAndStrings(pf.added);
    combinedProdAdded += `\n${pf.added}`;
    if (GENERIC_CHILD_WALK_RE.test(clean) && WALKER_DISPATCH_RE.test(clean)) {
      walkerFiles.push(pf.path);
    }
  }
  if (walkerFiles.length === 0) return { preconditionMet: false, finding: null };
  if (!cwd) return { preconditionMet: true, walkerFiles, finding: null };

  const baseTypes = extractWalkedBaseTypes(combinedProdAdded);
  const repoFiles = walkSourceFiles(cwd);
  const unreadGaps = [];

  for (const rf of repoFiles) {
    if (editedPaths.has(rf.rel)) continue;
    let content;
    try {
      content = readFileSync(rf.full, 'utf8');
    } catch {
      continue;
    }
    for (const c of findEvaluatorFieldsInRepoFile(rf.rel, content, baseTypes)) {
      const fieldRe = new RegExp(`\\b(?:${c.field}|${c.getter})\\b`);
      if (fieldRe.test(combinedProdAdded)) continue;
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
      bullet: `[evaluator-field-parity:visitor_vs_evaluator_field_gap] Walker in ${walkerFiles.slice(0, 2).join(', ')} traverses generic children, but unmodified evaluator code also evaluates out-of-children expression slot(s): ${cites}. Inspect those slot(s) in your walker and add a dual-position test holding the same payload constant in both an ordinary child position and \`${top[0].subtype}.${top[0].field}\`.`,
    },
  };
}

// ============================================================================
// Mechanism B: Coarse Attribute Presence vs Multi-Valued Registration Modes
// ============================================================================

function extractCoarsePresenceAttributeKeys(prodFiles) {
  const keys = new Map();
  for (const pf of prodFiles) {
    const src = pf.added;

    const directRe = /\b(?:getAttribute|getAttr|get_attribute|get_attr|getMeta|attr)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)\s*(?:!=|==|!==|===)\s*(?:null|nil|undefined|None|""|''|``)/gi;
    for (const m of src.matchAll(directRe)) {
      const rawKey = m[1].trim();
      const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
      if (norm.length >= 3) keys.set(norm, { file: pf.path, rawKey });
    }

    const assignRe = /(?:const|let|var|Object|String|val|auto)?\s*([a-zA-Z_][A-Za-z0-9_]*)\s*:?=\s*[^\n;]{0,120}\b(?:getAttribute|getAttr|get_attribute|get_attr|attrs\.get|metadata\.get)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)/g;
    for (const m of src.matchAll(assignRe)) {
      const varName = m[1];
      const rawKey = m[2].trim();
      const after = src.slice(m.index + m[0].length, m.index + m[0].length + 220);
      const nullCheckRe = new RegExp(`\\b${varName}\\s*(?:!=|==|!==|===)\\s*(?:null|nil|undefined|None|""|'')|\\bif\\s*\\(?\\s*!?${varName}\\s*\\)?\\s*[:{]|\\b${varName}\\s+is\\s+(?:not\\s+)?None\\b`);
      const valueCompareRe = new RegExp(`\\b${varName}\\s*(?:==|===|!=|!==|\\.equals\\s*\\()\\s*["'\`A-Z]`);
      if (nullCheckRe.test(after) && !valueCompareRe.test(after)) {
        const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
        if (norm.length >= 3) keys.set(norm, { file: pf.path, rawKey });
      }
    }

    const hasRe = /\b(?:hasAttribute|hasAttr|has_attribute)\s*\(\s*([A-Za-z0-9_."'`-]+)\s*\)|\b(?:containsKey|contains_key)\s*\(\s*([A-Z][A-Z0-9_]{2,}|[A-Z][A-Za-z0-9_]*\.[A-Z][A-Z0-9_]*|["'`][a-zA-Z0-9_.-]{3,}["'`])\s*\)|\b([A-Z][A-Z0-9_]{3,}|["'`][a-zA-Z0-9_.-]{3,}["'`])\s+in\s+[a-zA-Z0-9_.]*(?:attrs|attributes|meta|metadata)\b/g;
    for (const m of src.matchAll(hasRe)) {
      const rawKey = (m[1] || m[2] || m[3] || '').trim();
      const norm = rawKey.replace(/^["'`]|["'`]$/g, '');
      if (norm.length >= 3) keys.set(norm, { file: pf.path, rawKey });
    }
  }
  return [...keys.entries()].map(([key, info]) => ({ key, ...info }));
}

function scanRepoForMultiValuedAttribute(cwd, keyToken, editedPaths) {
  const shortKey = keyToken.includes('.') ? keyToken.split('.').pop() : keyToken;
  const escapedShort = shortKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyRefRe = new RegExp(`\\b${escapedShort}\\b`);
  const modeValues = new Map();
  const repoFiles = walkSourceFiles(cwd);

  for (const rf of repoFiles) {
    if (editedPaths.has(rf.rel)) continue;
    let content;
    try {
      content = readFileSync(rf.full, 'utf8');
    } catch {
      continue;
    }
    if (!keyRefRe.test(content)) continue;

    const assignModeRe = new RegExp(
      `(?:setAttribute|setAttr|set_attribute|set_attr|put|insert)\\s*\\([^,\\n]*\\b${escapedShort}\\b\\s*,\\s*([A-Za-z0-9_."'\`:-]+)` +
      `|(?:attrs|attributes|meta|metadata)\\s*\\[\\s*["'\`]?${escapedShort}["'\`]?\\s*\\]\\s*(?:=|==|===|!=)\\s*([A-Za-z0-9_."'\`:-]+)` +
      `|([A-Z][A-Z0-9_]{2,}|["'\`][a-zA-Z0-9_-]{2,}["'\`])\\s*\\.equals\\s*\\([^\\n]*\\b${escapedShort}\\b` +
      `|(?:getAttribute|getAttr|get_attribute|get_attr)\\s*\\([^\\n]*\\b${escapedShort}\\b[^)]*\\)\\s*(?:==|===)\\s*([A-Za-z0-9_."'\`:-]+)`,
      'gi',
    );

    for (const m of content.matchAll(assignModeRe)) {
      const val = (m[1] || m[2] || m[3] || m[4] || '').trim();
      if (!val || /^(?:null|nil|None|undefined|true|false|True|False|bool|val|value|mode|v|cls|type|class)$/i.test(val)) continue;
      const isLiteralOrConst = /^["'`][^"'`]+["'`]$/.test(val) || /^[A-Z][A-Z0-9_]{2,}$/.test(val) || /^[A-Z][a-z]+[A-Z][A-Za-z0-9_]*$/.test(val) || /^[A-Z][A-Za-z0-9_]*(?:\.|::)[A-Za-z0-9_]+$/.test(val);
      if (!isLiteralOrConst) continue;
      if (!modeValues.has(val)) {
        modeValues.set(val, { file: rf.rel, line: findLineNumber(content, m.index) });
      }
    }
  }
  return [...modeValues.entries()].map(([value, loc]) => ({ value, ...loc }));
}

function checkMechanismB({ cwd, prodFiles, testFiles, editedPaths }) {
  const candidateKeys = extractCoarsePresenceAttributeKeys(prodFiles);
  if (candidateKeys.length === 0) return { preconditionMet: false, finding: null };
  if (!cwd) return { preconditionMet: true, candidateKeys, finding: null };

  const combinedTests = testFiles.map((tf) => tf.added).join('\n');
  const flagged = [];

  for (const ck of candidateKeys) {
    const modes = scanRepoForMultiValuedAttribute(cwd, ck.key, editedPaths);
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
      bullet: `[evaluator-field-parity:attribute_presence_vs_mode_values] \`${first.prodFile}\` checks coarse presence (\`!= null\` / \`in\`) on metadata attribute \`${first.key}\`, but unmodified repository code assigns/compares \`${first.key}\` against ${first.modes.length} distinct modes: ${modeDesc}. Distinguish those modes instead of excluding every non-null match, and test the same component across both registration paths.`,
    },
  };
}

// ============================================================================
// Mechanism C: Map/Dict Delete-Then-Insert Order Loss & Secondary-Alias Exclusivity (Conan 2)
// ============================================================================

const ORDER_REVERSAL_TEST_RE =
  /(?:reverse(?:d)?_?order|swapped_?order|order_?reversal|wildcard_?(?:first|last|before|after)|precedence_?reverse)/i;

function checkMechanismC({ prodFiles, testFiles }) {
  const orderLossFiles = [];
  const aliasExclusivityFiles = [];

  for (const pf of prodFiles) {
    const src = pf.added;
    const clean = stripCommentsAndStrings(src);

    // Sub-pattern C1: delete/pop old key from an ordered dict/map (`del obj[k]`, `delete obj[k]`, `obj.delete(k)`, `obj.pop(k)`)
    // AND assign/set a DIFFERENT translated/new key (`obj[new_k] = ...`, `obj.set(newK, ...)`) on the SAME container!
    const delMatches = [
      ...clean.matchAll(/\bdel\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*\[\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\]/g),
      ...clean.matchAll(/\bdelete\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*\[\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\]/g),
      ...clean.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_.]*)\.(?:pop|delete|remove)\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\b/g),
    ];

    for (const dm of delMatches) {
      const container = dm[1];
      const oldKey = dm[2];
      if (!container || !oldKey) continue;
      // Only flag ordered rule/option/pattern/config containers (avoid generic stack.pop() or cache evict)
      if (!/(?:option|pattern|rule|map|data|entries|order|table|settings|routes|headers)/i.test(container + ' ' + oldKey)) {
        continue;
      }
      const windowAfter = clean.slice(dm.index, dm.index + 500);
      const escContainer = container.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const reinsertRe = new RegExp(`\\b${escContainer}(?:\\s*\\[\\s*([a-zA-Z_][a-zA-Z0-9_]*)\\s*\\]\\s*=|\\.set\\s*\\(\\s*([a-zA-Z_][a-zA-Z0-9_]*)|\\.put\\s*\\(\\s*([a-zA-Z_][a-zA-Z0-9_]*))`);
      const im = reinsertRe.exec(windowAfter);
      const newKey = im && (im[1] || im[2] || im[3]);
      const isPatternOrTranslated =
        (newKey && newKey !== oldKey) ||
        /(?:pattern|wildcard|rule|alias|translat|\*)/i.test(`${container} ${oldKey} ${newKey || ''} ${windowAfter.slice(0, 120)}`);
      if (newKey && isPatternOrTranslated) {
        orderLossFiles.push({ file: pf.path, container, oldKey, newKey });
        break;
      }
    }

    // Sub-pattern C2: secondary-alias set attached (`_local_aliases`, `secondary_aliases`, `extra_aliases`)
    // while another lookup branch checks only a primary alias field (`known_as`, `primary_alias`, `alias`) without checking the secondary set!
    const secondaryAliasRe = /\b([a-zA-Z_][a-zA-Z0-9_]*(?:local_aliases|secondary_aliases|extra_aliases|alias_set))\b/;
    const sm = secondaryAliasRe.exec(clean);
    if (sm) {
      const secField = sm[1];
      const lines = clean.split('\n');
      const primaryOnlyGuard = lines.some(
        (l) => /\b(?:known_as|primary_alias|local_name)\b/.test(l) && /\b(?:if|not|is None|== None|!=|continue|return)\b/.test(l) && !l.includes(secField),
      );
      // Verify whether tests check real-name rejection on a secondary-aliased entry
      const combinedTests = testFiles.map((tf) => tf.added).join('\n');
      const testsRealNameReject =
        /\b(?:transitive|secondary|both_names|real_name_reject|hidden_real_name)\b/i.test(combinedTests) &&
        /\b(?:assertRaises|raises|rejects|throws|KeyError|NotFound|None)\b/.test(combinedTests);
      if (primaryOnlyGuard && !testsRealNameReject) {
        aliasExclusivityFiles.push({ file: pf.path, secField });
      }
    }
  }

  const hasOrderReversalTest = testFiles.some((tf) => {
    const clean = stripCommentsAndStrings(tf.added);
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
      bullet: `[evaluator-field-parity:map_delete_reinsert_order_loss] \`${f.file}\` mutates ordered container \`${f.container}\` by deleting/popping \`${f.oldKey}\` and re-inserting \`${f.newKey}\` at the tail, which destroys relative declaration order against wildcards or later rules. Rebuild the container in original iteration order instead of delete+append, and add a test reversing two declarations to verify the winner reverses.`,
    });
  }
  if (aliasExclusivityFiles.length > 0) {
    const f = aliasExclusivityFiles[0];
    findings.push({
      mechanism: 'secondary_alias_exclusivity_gap',
      details: aliasExclusivityFiles,
      bullet: `[evaluator-field-parity:secondary_alias_exclusivity_gap] \`${f.file}\` tracks secondary aliases in \`${f.secField}\`, while a primary-alias check omits \`${f.secField}\` — allowing a transitively reached entry with a secondary alias to remain accessible by its real name. Reject real-name lookups whenever EITHER primary or secondary local aliases exist, and add a transitive-then-aliased test asserting local lookup succeeds while real-name lookup fails.`,
    });
  }

  return {
    preconditionMet: orderLossFiles.length > 0 || aliasExclusivityFiles.length > 0,
    findings,
  };
}

/**
 * Main $0 repo-anchored parity & order-preservation detector for Study 17.
 * Accepts `{ cwd, patchText }` OR `{ cwd, prodFiles, testFiles }`.
 */
export function detectEvaluatorAndRegistrationParity({ cwd = null, patchText = '', prodFiles = null, testFiles = null } = {}) {
  let prod = prodFiles;
  let tests = testFiles;
  if (!prod || !tests) {
    const parsed = parseUnifiedPatch(patchText);
    prod = parsed.filter((f) => !f.isTest);
    tests = parsed.filter((f) => f.isTest);
  }
  const editedPaths = new Set([...prod.map((f) => f.path), ...tests.map((f) => f.path)]);

  const a = checkMechanismA({ cwd, prodFiles: prod, editedPaths });
  const b = checkMechanismB({ cwd, prodFiles: prod, testFiles: tests, editedPaths });
  const c = checkMechanismC({ prodFiles: prod, testFiles: tests });

  const findings = [];
  if (a.finding) findings.push(a.finding);
  if (b.finding) findings.push(b.finding);
  findings.push(...c.findings);

  return {
    triggered: findings.length > 0,
    mechanisms: findings.map((f) => f.mechanism),
    preconditions: {
      visitorWalk: a.preconditionMet,
      coarseAttrPresence: b.preconditionMet,
      orderOrAliasMutation: c.preconditionMet,
    },
    findings,
    auditBlock: findings.map((f) => f.bullet).join('\n'),
  };
}
