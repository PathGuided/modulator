import assert from 'node:assert/strict';
import vm from 'node:vm';

/**
 * Normalize common ESM/CJS boilerplate inside fenced ```js``` submissions so code
 * runs deterministically inside an isolated node:vm sandbox.
 */
export function normalizeSandboxCode(rawCode) {
  let code = String(rawCode ?? '');
  code = code.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    'const $1 = __hostAssert;',
  );
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    'const $1 = __hostAssert;',
  );
  code = code.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    (_, names) => `const { ${names.replace(/\bas\b/g, ':')} } = __hostAssert;`,
  );
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

/**
 * Mask comments, string literals, template literals, and regex literals with 'M'
 * so syntactic operators only inspect executable JS code tokens.
 */
export function maskNonCode(code) {
  const n = code.length;
  const mask = new Array(n).fill(' ');
  let i = 0;
  let prevSig = ';';
  while (i < n) {
    const ch = code[i];
    const next = code[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && code[i] !== '\n') mask[i++] = 'M';
      continue;
    }
    if (ch === '/' && next === '*') {
      mask[i++] = 'M';
      mask[i++] = 'M';
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] !== '\n') mask[i] = 'M';
        i++;
      }
      if (i < n) {
        mask[i++] = 'M';
        mask[i++] = 'M';
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      mask[i++] = 'M';
      while (i < n && code[i] !== quote && code[i] !== '\n') {
        if (code[i] === '\\' && i + 1 < n) mask[i++] = 'M';
        if (i < n && code[i] !== '\n') mask[i++] = 'M';
      }
      if (i < n && code[i] === quote) mask[i++] = 'M';
      prevSig = '"';
      continue;
    }
    if (ch === '`') {
      mask[i++] = 'M';
      let depth = 0;
      while (i < n) {
        if (code[i] === '\\' && i + 1 < n) {
          if (code[i] !== '\n') mask[i] = 'M';
          i++;
          if (i < n && code[i] !== '\n') mask[i] = 'M';
          i++;
          continue;
        }
        if (code[i] === '$' && code[i + 1] === '{') {
          depth++;
          mask[i++] = 'M';
          mask[i++] = 'M';
          continue;
        }
        if (depth > 0 && code[i] === '{') depth++;
        else if (depth > 0 && code[i] === '}') depth--;
        else if (depth === 0 && code[i] === '`') {
          mask[i++] = 'M';
          break;
        }
        if (code[i] !== '\n') mask[i] = 'M';
        i++;
      }
      prevSig = '`';
      continue;
    }
    if (ch === '/' && next !== '/' && next !== '*' && '=(,[!:?&|{};+-*%^~<>'.includes(prevSig)) {
      let j = i + 1;
      let inClass = false;
      let validRegex = false;
      while (j < n && code[j] !== '\n') {
        if (code[j] === '\\' && j + 1 < n && code[j + 1] !== '\n') {
          j += 2;
          continue;
        }
        if (code[j] === '[') inClass = true;
        else if (code[j] === ']') inClass = false;
        else if (code[j] === '/' && !inClass) {
          validRegex = true;
          j++;
          while (j < n && /[dgimsuvy]/.test(code[j])) j++;
          break;
        }
        j++;
      }
      if (validRegex) {
        while (i < j) mask[i++] = 'M';
        prevSig = '/';
        continue;
      }
    }
    if (!/\s/.test(ch)) prevSig = ch;
    i++;
  }
  return mask.join('');
}

export function findFunctionSpan(code, mask, fnName) {
  const patterns = [
    new RegExp(`\\bfunction\\s+${fnName}\\b`, 'g'),
    new RegExp(`\\b(?:const|let|var)\\s+${fnName}\\s*=`, 'g'),
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(code)) !== null) {
      if (mask[m.index] === 'M') continue;
      const start = m.index;
      let i = m.index + m[0].length;
      let parenDepth = 0;
      let seenOpenBrace = false;
      let braceDepth = 0;
      while (i < code.length) {
        if (mask[i] !== 'M') {
          const c = code[i];
          if (!seenOpenBrace) {
            if (c === '(') parenDepth++;
            else if (c === ')') parenDepth = Math.max(0, parenDepth - 1);
            else if (c === '{' && parenDepth === 0) {
              seenOpenBrace = true;
              braceDepth = 1;
            }
          } else {
            if (c === '{') braceDepth++;
            else if (c === '}') {
              braceDepth--;
              if (braceDepth === 0) return [start, i + 1];
            }
          }
        }
        i++;
      }
    }
  }
  return null;
}

export function createSandboxContext(hostCode = '') {
  const noop = () => {};
  const safeRequire = (spec) => {
    if (['assert', 'node:assert', 'assert/strict', 'node:assert/strict'].includes(spec)) {
      return assert;
    }
    throw new Error(`External module "${spec}" is not permitted`);
  };
  const ctx = vm.createContext({
    __hostAssert: assert,
    assert,
    require: safeRequire,
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    RegExp,
    Symbol,
    BigInt,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    URIError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
  if (hostCode) {
    new vm.Script(hostCode, { filename: 'host.js' }).runInContext(ctx, { timeout: 250 });
  }
  return ctx;
}

export function runSelfTestsInSandbox(rawCode, { hostCode = '', timeoutMs = 300 } = {}) {
  const code = normalizeSandboxCode(rawCode);
  const ctx = createSandboxContext(hostCode);
  try {
    const script = new vm.Script(
      `${code}\n;if (typeof solve !== 'function') throw new Error('Missing top-level function solve(input)');` +
        `\nif (typeof runTests !== 'function') throw new Error('Missing top-level function runTests(solve)');` +
        `\nrunTests(solve);`,
      { filename: 'submission.js' },
    );
    script.runInContext(ctx, { timeout: timeoutMs });
    return { ok: true, error: null };
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 320) };
  }
}

export function loadSolveInSandbox(rawCode, { hostCode = '', timeoutMs = 300 } = {}) {
  const code = normalizeSandboxCode(rawCode);
  const mask = maskNonCode(code);
  const testSpan = findFunctionSpan(code, mask, 'runTests');
  let implOnly = code;
  if (testSpan) {
    implOnly = code.slice(0, testSpan[0]) + '\nfunction runTests() {}\n' + code.slice(testSpan[1]);
  }
  const checkCtx = createSandboxContext(hostCode);
  new vm.Script(
    `${implOnly}\n;if (typeof solve !== 'function') throw new Error('Missing top-level function solve(input)');`,
    { filename: 'impl-check.js' },
  ).runInContext(checkCtx, { timeout: timeoutMs });

  return (input) => {
    const ctx = createSandboxContext(hostCode);
    new vm.Script(`${implOnly}\n;__exportedSolve = solve;`, { filename: 'impl.js' }).runInContext(
      ctx,
      { timeout: timeoutMs },
    );
    ctx.__arg = structuredClone(input);
    const out = new vm.Script('__exportedSolve(__arg)').runInContext(ctx, { timeout: timeoutMs });
    return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
  };
}

function parsesCleanly(src) {
  try {
    new vm.Script(src);
    return true;
  } catch {
    return false;
  }
}

function buildLineIndex(code) {
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '\n') lineStarts.push(i + 1);
  }
  const lines = code.split('\n');
  const lineOf = (idx) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return { lineStarts, lines, lineOf };
}

// ============================================================================
// Baseline 12-Spike Micro-Spiker (PR #424 assay-spiking control: < / <= / +-1 / rounding / bool / guard)
// ============================================================================
export function generateNoisyMicroSpikes(rawCode, maxSpikes = 12) {
  const code = normalizeSandboxCode(rawCode);
  const mask = maskNonCode(code);
  const testSpan = findFunctionSpan(code, mask, 'runTests');
  const solveSpan = findFunctionSpan(code, mask, 'solve');
  const inTest = (idx) => testSpan && idx >= testSpan[0] && idx < testSpan[1];
  const isUnmasked = (start, len) => {
    for (let k = start; k < start + len; k++) {
      if (mask[k] === 'M' || inTest(k)) return false;
    }
    return true;
  };
  const { lines, lineOf } = buildLineIndex(code);

  const candidates = [];
  const addCandidate = (tier, idx, len, replacement, label) => {
    const mutatedCode = code.slice(0, idx) + replacement + code.slice(idx + len);
    if (!parsesCleanly(mutatedCode)) return;
    const lineIdx = lineOf(idx);
    candidates.push({
      tier,
      line: lineIdx + 1,
      origLine: lines[lineIdx].trim().slice(0, 96),
      mutatedLine: (mutatedCode.split('\n')[lineIdx]?.trim() ?? replacement).slice(0, 96),
      label,
      mutatedCode,
    });
  };

  if (solveSpan) {
    let braceIdx = -1;
    let parenDepth = 0;
    for (let i = solveSpan[0]; i < solveSpan[1]; i++) {
      if (mask[i] === 'M') continue;
      if (code[i] === '(') parenDepth++;
      else if (code[i] === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (code[i] === '{' && parenDepth === 0) {
        braceIdx = i;
        break;
      }
    }
    if (braceIdx !== -1) {
      const mutatedCode = code.slice(0, braceIdx) + '{ return null; }' + code.slice(solveSpan[1]);
      if (parsesCleanly(mutatedCode)) {
        const lineIdx = lineOf(solveSpan[0]);
        candidates.push({
          tier: 0,
          line: lineIdx + 1,
          origLine: lines[lineIdx].trim().slice(0, 96),
          mutatedLine: 'function solve(...) { return null; }',
          label: 'blank-control (`solve` returns `null`)',
          mutatedCode,
        });
      }
    }
  }

  const isForIndexLine = (lineIdx) => {
    const l = lines[lineIdx];
    return /\bfor\s*\(/.test(l) && (/\.length\b/.test(l) || /[<>]=?\s*0\b/.test(l));
  };

  for (let i = 0; i < code.length; i++) {
    if (!isUnmasked(i, 1)) continue;
    const lineIdx = lineOf(i);
    if (isForIndexLine(lineIdx)) continue;
    const two = code.slice(i, i + 2);
    const prev = i > 0 ? code[i - 1] : '';
    const next = i + 1 < code.length ? code[i + 1] : '';
    if (two === '<=' && isUnmasked(i, 2) && prev !== '<') {
      addCandidate(1, i, 2, '<', 'boundary `<=` -> `<`');
      i++;
    } else if (two === '>=' && isUnmasked(i, 2) && prev !== '>' && prev !== '=') {
      addCandidate(1, i, 2, '>', 'boundary `>=` -> `>`');
      i++;
    } else if (code[i] === '<' && prev !== '<' && next !== '=' && next !== '<') {
      addCandidate(1, i, 1, '<=', 'boundary `<` -> `<=`');
    } else if (
      code[i] === '>' &&
      prev !== '>' &&
      prev !== '=' &&
      prev !== '-' &&
      next !== '=' &&
      next !== '>'
    ) {
      addCandidate(1, i, 1, '>=', 'boundary `>` -> `>=`');
    }
  }

  const mathSwaps = [
    ['Math.floor(', 'Math.ceil(', 'rounding `Math.floor` -> `Math.ceil`'],
    ['Math.ceil(', 'Math.floor(', 'rounding `Math.ceil` -> `Math.floor`'],
    ['Math.round(', 'Math.floor(', 'rounding `Math.round` -> `Math.floor`'],
    ['Math.trunc(', 'Math.ceil(', 'rounding `Math.trunc` -> `Math.ceil`'],
  ];
  for (const [needle, repl, label] of mathSwaps) {
    let pos = 0;
    while ((pos = code.indexOf(needle, pos)) !== -1) {
      if (isUnmasked(pos, needle.length)) addCandidate(2, pos, needle.length, repl, label);
      pos += needle.length;
    }
  }

  const offRe = /([+-])\s*(1n?)(?![0-9.eE_a-zA-Z])/g;
  let m;
  while ((m = offRe.exec(code)) !== null) {
    if (!isUnmasked(m.index, m[0].length)) continue;
    const lineIdx = lineOf(m.index);
    if (/\bfor\s*\(/.test(lines[lineIdx])) continue;
    const before = code.slice(Math.max(0, m.index - 12), m.index);
    if (/\.length\s*$/.test(before) || /[+-]$/.test(before)) continue;
    const zeroLit = m[2].endsWith('n') ? '0n' : '0';
    addCandidate(3, m.index, m[0].length, `${m[1]} ${zeroLit}`, `offset \`${m[0].trim()}\` -> \`${m[1]} ${zeroLit}\``);
  }

  const boolRe = /([=:]\s*|return\s+)(true|false)\b/g;
  while ((m = boolRe.exec(code)) !== null) {
    if (isUnmasked(m.index, m[0].length)) {
      const flipped = m[2] === 'true' ? 'false' : 'true';
      addCandidate(4, m.index, m[0].length, `${m[1]}${flipped}`, `boolean \`${m[2]}\` -> \`${flipped}\``);
    }
  }

  const ifRe = /\bif\s*\(/g;
  while ((m = ifRe.exec(code)) !== null) {
    if (!isUnmasked(m.index, m[0].length)) continue;
    const openParen = m.index + m[0].length - 1;
    let depth = 1;
    let closeParen = -1;
    for (let k = openParen + 1; k < code.length; k++) {
      if (mask[k] === 'M') continue;
      if (code[k] === '(') depth++;
      else if (code[k] === ')') {
        depth--;
        if (depth === 0) {
          closeParen = k;
          break;
        }
      }
    }
    if (closeParen === -1) continue;
    const cond = code.slice(openParen + 1, closeParen).trim();
    if (/^!?\s*[A-Za-z_$][\w$.]*\.length\s*(?:===\s*0)?$/.test(cond)) continue;
    if (/\bArray\.isArray\b|\btypeof\b|===\s*(?:null|undefined)\b|==\s*null\b/.test(cond)) continue;
    addCandidate(
      5,
      openParen + 1,
      closeParen - openParen - 1,
      `false && (${cond})`,
      `guard \`if (${cond.slice(0, 48)})\` bypassed`,
    );
  }

  candidates.sort((a, b) => a.tier - b.tier || a.line - b.line);
  const selected = [];
  const usedLines = new Set();
  for (const c of candidates) {
    if (selected.length >= maxSpikes) break;
    if (c.tier === 0 || !usedLines.has(c.line)) {
      selected.push(c);
      if (c.tier !== 0) usedLines.add(c.line);
    }
  }
  if (selected.length < maxSpikes) {
    for (const c of candidates) {
      if (selected.length >= maxSpikes) break;
      if (!selected.includes(c)) selected.push(c);
    }
  }
  return selected;
}

// ============================================================================
// Google ICSE-SEIP 2018 Arid-Suppressed Selective Guard & State-Mutation Deletion Spiker
// (Petrovic & Ivankovic 2018: suppress < / <= / +-1 / rounding micro-tweaks and arid
// fast-path/defensive nodes; emit <= 5 spatially diversified whole-guard & effect deletions)
// ============================================================================
function extractIfBodyPreview(code, mask, afterCloseParen) {
  let i = afterCloseParen;
  while (i < code.length && /\s/.test(code[i])) i++;
  if (i >= code.length) return '';
  if (code[i] === '{') {
    let depth = 1;
    let k = i + 1;
    while (k < code.length && depth > 0) {
      if (mask[k] !== 'M') {
        if (code[k] === '{') depth++;
        else if (code[k] === '}') depth--;
      }
      k++;
    }
    return code.slice(i, Math.min(k, i + 260));
  }
  let k = i;
  while (k < code.length && code[k] !== ';' && code[k] !== '\n') k++;
  return code.slice(i, Math.min(k + 1, i + 200));
}

function isAridGuard(cond, body, prevTokenBeforeIf) {
  // Never mutate `else if (...)` into `else if (false)` where an `else` branch below could invert semantics unexpectedly,
  // wait: actually `else if (op.type === 'FOO')` is a dispatcher branch, whereas domain guards are standalone `if (...) return/continue/break`!
  if (prevTokenBeforeIf === 'else') return true;
  // Suppress op.type / cmd.type / ev.type / kind top-level command dispatchers (already covered by basic smoke tests or better tested via domain guards)
  if (/^\s*[A-Za-z_$][\w$]*\.(?:type|kind|op)\s*===/.test(cond) && !/&&|\|\|/.test(cond)) return true;
  // Suppress defensive null / undefined / typeof / Array.isArray checks
  if (/\bArray\.isArray\b|\btypeof\b|===?\s*(?:null|undefined)\b|!==?\s*(?:null|undefined)\b/.test(cond)) return true;
  // Suppress bare truthiness/existence guard `if (!x) return ...` or `if (!map.has(k)) map.set(k, ...)` lazy init!
  if (/^!\s*[A-Za-z_$][\w$.]*$/.test(cond)) return true;
  if (/\.has\s*\([^)]*\)\s*$/.test(cond) && /^!/.test(cond) && /\.(?:set|init)\s*\(/.test(body)) return true;
  // Suppress read-through cache hit fast paths `if (cache.has(...)) return cache.get(...)`
  if (/(?:cache|memo)/i.test(cond) && /\.has\s*\(/.test(cond)) return true;
  // Suppress empty-collection / zero-delta / empty-range fast-path no-op guards
  if (/\.(?:length|size)\s*(?:===?\s*0|<=\s*0)/.test(cond)) return true;
  if (/\b(?:delta|amount|count|units|cents)\s*===\s*0\b/.test(cond) && /\breturn\b/.test(body) && !/REJECT|INVALID|ERR|false/i.test(body)) {
    return true;
  }
  // Require the guard body to perform a genuine control-flow rejection/exit/skip (`return`, `throw`, `continue`, `break`)
  // and NOT an empty `return;` with no value unless inside a void helper that aborts mutation
  if (!/\b(?:return\s+[^;\s}]|throw\b|continue\b|break\b)/.test(body)) return true;
  return false;
}

export function generateSelectiveDeletionSpikes(rawCode, maxSpikes = 4) {
  const code = normalizeSandboxCode(rawCode);
  const mask = maskNonCode(code);
  const testSpan = findFunctionSpan(code, mask, 'runTests');
  const solveSpan = findFunctionSpan(code, mask, 'solve');
  const inTest = (idx) => testSpan && idx >= testSpan[0] && idx < testSpan[1];
  const isUnmasked = (start, len) => {
    for (let k = start; k < start + len; k++) {
      if (mask[k] === 'M' || inTest(k)) return false;
    }
    return true;
  };
  const { lineStarts, lines, lineOf } = buildLineIndex(code);

  let blankControl = null;
  if (solveSpan) {
    let braceIdx = -1;
    let parenDepth = 0;
    for (let i = solveSpan[0]; i < solveSpan[1]; i++) {
      if (mask[i] === 'M') continue;
      if (code[i] === '(') parenDepth++;
      else if (code[i] === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (code[i] === '{' && parenDepth === 0) {
        braceIdx = i;
        break;
      }
    }
    if (braceIdx !== -1) {
      const mutatedCode = code.slice(0, braceIdx) + '{ return null; }' + code.slice(solveSpan[1]);
      if (parsesCleanly(mutatedCode)) {
        const lineIdx = lineOf(solveSpan[0]);
        blankControl = {
          kind: 'blank-control',
          line: lineIdx + 1,
          origLine: lines[lineIdx].trim().slice(0, 96),
          mutatedLine: 'function solve(...) { return null; }',
          label: 'blank-control (`solve` returns `null`)',
          mutatedCode,
        };
      }
    }
  }

  const rawCandidates = [];
  const addDeletion = (kind, lineIdx, startIdx, endIdx, replacement, label) => {
    const mutatedCode = code.slice(0, startIdx) + replacement + code.slice(endIdx);
    if (!parsesCleanly(mutatedCode)) return;
    rawCandidates.push({
      kind,
      line: lineIdx + 1,
      origLine: lines[lineIdx].trim().slice(0, 96),
      mutatedLine: (mutatedCode.split('\n')[lineIdx]?.trim() ?? replacement).slice(0, 96),
      label,
      mutatedCode,
    });
  };

  // Operator D1: High-dominance domain guard-clause deletion `if (<cond>)` -> `if (false && (<cond>))`
  const ifRe = /\bif\s*\(/g;
  let m;
  while ((m = ifRe.exec(code)) !== null) {
    if (!isUnmasked(m.index, m[0].length)) continue;
    const beforeSlice = code.slice(Math.max(0, m.index - 12), m.index).trim();
    const prevWord = beforeSlice.split(/\s+/).pop() || '';
    const openParen = m.index + m[0].length - 1;
    let depth = 1;
    let closeParen = -1;
    for (let k = openParen + 1; k < code.length; k++) {
      if (mask[k] === 'M') continue;
      if (code[k] === '(') depth++;
      else if (code[k] === ')') {
        depth--;
        if (depth === 0) {
          closeParen = k;
          break;
        }
      }
    }
    if (closeParen === -1) continue;
    const cond = code.slice(openParen + 1, closeParen).trim();
    const body = extractIfBodyPreview(code, mask, closeParen + 1);
    if (isAridGuard(cond, body, prevWord)) continue;

    const lineIdx = lineOf(m.index);
    addDeletion(
      'guard-deletion',
      lineIdx,
      openParen + 1,
      closeParen,
      `false && (${cond})`,
      `guard-deletion \`if (${cond.slice(0, 52)})\``,
    );
  }

  // Operator D2: Standalone effectful state-mutation statement deletion (`void 0;`)
  for (let li = 0; li < lines.length; li++) {
    const lineStart = lineStarts[li];
    const rawLine = lines[li];
    if (inTest(lineStart)) continue;
    const trimmed = rawLine.trim();
    if (!trimmed || !trimmed.endsWith(';')) continue;
    if (/^(?:if|else|for|while|switch|return|throw|const|let|var|function|class|break|continue)\b/.test(trimmed)) {
      continue;
    }
    const trimOffset = rawLine.indexOf(trimmed);
    const stmtStart = lineStart + trimOffset;
    const stmtEnd = stmtStart + trimmed.length;
    if (!isUnmasked(stmtStart, trimmed.length - 1)) continue;

    if (/\b(?:console|debug|log)\b/i.test(trimmed)) continue;
    if (/^(?:results|outcomes|out|res|output|rows|list|items)\.push\s*\(/.test(trimmed)) continue;

    // Host & collection state-transition calls (.delete, .clear, .evict*, .invalidate*, .flush*, .close*, .cancel*, .restore*, .rollback*, .freeze*, .remove*, .release*, .post*, .write*, .set*)
    const effectCallMatch = trimmed.match(
      /^([A-Za-z_$][\w$.]*)\.(delete|clear|evict\w*|invalidate\w*|flush\w*|close\w*|cancel\w*|restore\w*|rollback\w*|freeze\w*|remove\w*|release\w*|post\w*|write\w*|set\w+)\s*\(/,
    );
    if (effectCallMatch && !/(?:cache|memo)$/i.test(effectCallMatch[1])) {
      addDeletion(
        'effect-call-deletion',
        li,
        stmtStart,
        stmtEnd,
        'void 0;',
        `effect-call-deletion \`${effectCallMatch[1]}.${effectCallMatch[2]}(...)\``,
      );
      continue;
    }

    // Compound state accumulators (`+=`, `-=`) excluding loop index counters
    const compoundMatch = trimmed.match(/^([A-Za-z_$][\w$.[\]]*)\s*(\+=|-=)\s*(.+);$/);
    if (compoundMatch) {
      const lhs = compoundMatch[1].trim();
      const rhs = compoundMatch[3].trim();
      if (!/^(?:i|j|k|idx|pos|lo|hi|mid|step|t|s|ptr|cursor)$/.test(lhs) && rhs !== '0' && rhs !== '0n') {
        addDeletion(
          'state-update-deletion',
          li,
          stmtStart,
          stmtEnd,
          'void 0;',
          `state-update-deletion \`${lhs} ${compoundMatch[2]} ...\``,
        );
      }
    }
  }

  // Deduplicate to at most 1 candidate per source line
  const priority = { 'guard-deletion': 1, 'effect-call-deletion': 2, 'state-update-deletion': 3 };
  rawCandidates.sort((a, b) => a.line - b.line || priority[a.kind] - priority[b.kind]);
  const perLine = [];
  let lastLine = -1;
  for (const c of rawCandidates) {
    if (c.line !== lastLine) {
      perLine.push(c);
      lastLine = c.line;
    }
  }

  const budget = blankControl ? Math.max(0, maxSpikes - 1) : maxSpikes;
  let chosen = perLine;
  if (perLine.length > budget) {
    chosen = [];
    for (let i = 0; i < budget; i++) {
      const idx = Math.min(
        perLine.length - 1,
        Math.floor(((i + 0.5) * perLine.length) / budget),
      );
      if (!chosen.includes(perLine[idx])) {
        chosen.push(perLine[idx]);
      }
    }
    for (const c of perLine) {
      if (chosen.length >= budget) break;
      if (!chosen.includes(c)) chosen.push(c);
    }
    chosen.sort((a, b) => a.line - b.line);
  }
  return blankControl ? [blankControl, ...chosen] : chosen;
}

export function runSpikerGate(rawCode, { mode, hostCode = '', timeoutMs = 150 } = {}) {
  const started = Date.now();
  const base = runSelfTestsInSandbox(rawCode, { hostCode, timeoutMs: 350 });
  if (!base.ok) {
    return {
      selfTestOk: false,
      selfTestError: base.error,
      totalSpikes: 0,
      survivingSpikes: [],
      earlyAccept: false,
      elapsedMs: Date.now() - started,
    };
  }
  if (mode === 'plain-test-gate') {
    return {
      selfTestOk: true,
      selfTestError: null,
      totalSpikes: 0,
      survivingSpikes: [],
      earlyAccept: true,
      elapsedMs: Date.now() - started,
    };
  }
  const spikes =
    mode === 'noisy-micro-spiking'
      ? generateNoisyMicroSpikes(rawCode, 12)
      : generateSelectiveDeletionSpikes(rawCode, 4);

  const surviving = [];
  for (const spike of spikes) {
    const res = runSelfTestsInSandbox(spike.mutatedCode, { hostCode, timeoutMs });
    if (res.ok) {
      surviving.push({
        kind: spike.kind ?? `tier-${spike.tier}`,
        line: spike.line,
        label: spike.label,
        origLine: spike.origLine,
        mutatedLine: spike.mutatedLine,
      });
    }
  }
  return {
    selfTestOk: true,
    selfTestError: null,
    totalSpikes: spikes.length,
    survivingSpikes: surviving,
    earlyAccept: surviving.length === 0,
    elapsedMs: Date.now() - started,
  };
}

export function formatSpikeFeedbackPrompt(survivingSpikes, mode) {
  const items = survivingSpikes
    .map(
      (s) =>
        `- Line ${s.line} (${s.label}): \`${s.origLine}\` -> mutated to \`${s.mutatedLine}\` STILL PASSED \`runTests(solve)\``,
    )
    .join('\n');

  const header =
    mode === 'google-selective-deletion-spiking'
      ? `Finish gate refused (High-Dominance Guard & State-Mutation Deletion Check): \`runTests(solve)\` passed on your code, but ALSO passed when ${survivingSpikes.length} entire domain guard(s) or state-mutation statement(s) were deleted:`
      : `Finish gate refused (Micro-Mutation Spiking Check): \`runTests(solve)\` passed on your code, but ALSO passed on ${survivingSpikes.length} spiked mutant(s):`;

  return [
    header,
    items,
    '',
    'For each unverified branch or state mutation above:',
    '1. Check the specification and pre-loaded host class carefully to verify whether `solve` has a real bug on that guard, rollback, or host-state path, and fix `solve` if needed (do NOT break working logic if a boundary is intentionally idempotent).',
    '2. Add concrete test assertions in `runTests(solve)` exercising those exact branches/effects so deleting them fails `runTests(solve)`.',
    'Return the complete updated `solve` and `runTests` inside a single fenced ```js ... ``` block.',
  ].join('\n');
}

/**
 * Compile `solve(host, ops)` so each test vector executes against a fresh pre-populated
 * `host` instance inside an isolated node:vm sandbox and inspects BOTH `solve`'s return
 * value AND post-run `host` state.
 */
export function compilePrepopulatedHostRunner(rawCode, { hostCode, setupAndRunExpr, timeoutMs = 350 } = {}) {
  const code = normalizeSandboxCode(rawCode);
  const mask = maskNonCode(code);
  const testSpan = findFunctionSpan(code, mask, 'runTests');
  let implOnly = code;
  if (testSpan) {
    implOnly = code.slice(0, testSpan[0]) + '\nfunction runTests() {}\n' + code.slice(testSpan[1]);
  }
  const checkCtx = createSandboxContext(hostCode);
  new vm.Script(
    `${implOnly}\n;if (typeof solve !== 'function') throw new Error('Missing top-level function solve');`,
    { filename: 'impl-check.js' },
  ).runInContext(checkCtx, { timeout: timeoutMs });

  return (vec) => {
    const ctx = createSandboxContext(hostCode);
    new vm.Script(`${implOnly}\n;globalThis.__solveFn = solve;`, { filename: 'impl.js' }).runInContext(
      ctx,
      { timeout: timeoutMs },
    );
    ctx.__vec = structuredClone(vec);
    const out = new vm.Script(`(${setupAndRunExpr})(__solveFn, __vec)`).runInContext(ctx, {
      timeout: timeoutMs,
    });
    return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
  };
}
