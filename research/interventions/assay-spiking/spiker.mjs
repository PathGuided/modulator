import assert from 'node:assert/strict';
import vm from 'node:vm';

/**
 * Normalize common ESM/CJS boilerplate occasionally emitted inside ```js``` code blocks
 * so submissions execute deterministically inside an isolated node:vm Script context.
 */
export function normalizeSandboxCode(rawCode) {
  let code = String(rawCode ?? '');
  code = code.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    'const $1 = __hostAssert;'
  );
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    'const $1 = __hostAssert;'
  );
  code = code.replace(
    /^\s*import\s*\{([^}]+)\}\s*from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    (_, names) => `const { ${names.replace(/\bas\b/g, ':')} } = __hostAssert;`
  );
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

/**
 * Mask comments, string literals, template literals, and single-line regex literals with 'M'
 * so syntactic spiking only touches executable code tokens.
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
      if (i < n) { mask[i++] = 'M'; mask[i++] = 'M'; }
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

/**
 * Locate the character span [start, end) of a top-level function declaration or binding.
 */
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
    JSON, Math, Number, String, Boolean, Array, Object, Map, Set, WeakMap, WeakSet,
    Date, RegExp, Symbol, BigInt, Error, TypeError, RangeError, SyntaxError, URIError,
    parseInt, parseFloat, isNaN, isFinite, Infinity, NaN, undefined,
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
      { filename: 'submission.js' }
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
  // Verify compilation once up front
  const checkCtx = createSandboxContext(hostCode);
  new vm.Script(
    `${implOnly}\n;if (typeof solve !== 'function') throw new Error('Missing top-level function solve(input)');`,
    { filename: 'impl-check.js' }
  ).runInContext(checkCtx, { timeout: timeoutMs });

  return (input) => {
    const ctx = createSandboxContext(hostCode);
    new vm.Script(`${implOnly}\n;__exportedSolve = solve;`, { filename: 'impl.js' })
      .runInContext(ctx, { timeout: timeoutMs });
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

/**
 * Generate up to `maxSpikes` deterministic, line-diversified bioassay spikes
 * targeting executable implementation logic outside `runTests`.
 */
export function generateSpikes(rawCode, maxSpikes = 12) {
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

  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '\n') lineStarts.push(i + 1);
  }
  const lines = code.split('\n');
  const lineOf = (idx) => {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= idx) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };

  const candidates = [];
  const addCandidate = (tier, idx, len, replacement, label) => {
    const mutatedCode = code.slice(0, idx) + replacement + code.slice(idx + len);
    if (!parsesCleanly(mutatedCode)) return;
    const lineIdx = lineOf(idx);
    const origLine = lines[lineIdx].trim();
    const mutatedLine = mutatedCode.split('\n')[lineIdx]?.trim() ?? replacement;
    candidates.push({
      tier,
      line: lineIdx + 1,
      origLine: origLine.slice(0, 96),
      mutatedLine: mutatedLine.slice(0, 96),
      label,
      mutatedCode,
    });
  };

  // Tier 0: Positive Blank Amplification Control (solve body returns null)
  if (solveSpan) {
    let braceIdx = -1;
    let parenDepth = 0;
    for (let i = solveSpan[0]; i < solveSpan[1]; i++) {
      if (mask[i] === 'M') continue;
      if (code[i] === '(') parenDepth++;
      else if (code[i] === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (code[i] === '{' && parenDepth === 0) { braceIdx = i; break; }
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

  // Tier 1: Relational boundary flips (<= <-> <, >= <-> >)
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
    } else if (code[i] === '>' && prev !== '>' && prev !== '=' && prev !== '-' && next !== '=' && next !== '>') {
      addCandidate(1, i, 1, '>=', 'boundary `>` -> `>=`');
    }
  }

  // Tier 2: Rounding & tie-break / comparator direction flips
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
  const propCmpRe = /\b([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\s*-\s*([A-Za-z_$][\w$]*)\.\2\b/g;
  let m;
  while ((m = propCmpRe.exec(code)) !== null) {
    if (isUnmasked(m.index, m[0].length) && m[1] !== m[3]) {
      const repl = `${m[3]}.${m[2]} - ${m[1]}.${m[2]}`;
      addCandidate(2, m.index, m[0].length, repl, `comparator \`${m[0]}\` -> \`${repl}\``);
    }
  }
  const locRe = /\b([A-Za-z_$][\w$.]*)\.localeCompare\(\s*([A-Za-z_$][\w$.]*)\s*\)/g;
  while ((m = locRe.exec(code)) !== null) {
    if (isUnmasked(m.index, m[0].length) && m[1] !== m[2]) {
      addCandidate(2, m.index, m[0].length, `${m[2]}.localeCompare(${m[1]})`, `tie-break \`${m[1]}.localeCompare(${m[2]})\` reversed`);
    }
  }

  // Tier 3: Unit offset perturbations (+ 1 -> + 0, - 1 -> - 0, + 1n -> + 0n, - 1n -> - 0n)
  const offRe = /([+-])\s*(1n?)(?![0-9.eE_a-zA-Z])/g;
  while ((m = offRe.exec(code)) !== null) {
    if (!isUnmasked(m.index, m[0].length)) continue;
    const lineIdx = lineOf(m.index);
    if (/\bfor\s*\(/.test(lines[lineIdx])) continue;
    const before = code.slice(Math.max(0, m.index - 12), m.index);
    if (/\.length\s*$/.test(before)) continue;
    if (/[+-]$/.test(before)) continue;
    const zeroLit = m[2].endsWith('n') ? '0n' : '0';
    addCandidate(3, m.index, m[0].length, `${m[1]} ${zeroLit}`, `offset \`${m[0].trim()}\` -> \`${m[1]} ${zeroLit}\``);
  }

  // Tier 4: Cache/state cleanup calls (.delete / .evictCache / .flushCache / .invalidate) & boolean flag assignments
  const cleanupRe = /\.(delete|evictCache|flushCache|invalidate)\s*\(/g;
  while ((m = cleanupRe.exec(code)) !== null) {
    if (isUnmasked(m.index, m[0].length)) {
      addCandidate(4, m.index, m[0].length, '._noopCleanup?.(', `cleanup \`.${m[1]}(...)\` bypassed`);
    }
  }
  const boolRe = /([=:]\s*|return\s+)(true|false)\b/g;
  while ((m = boolRe.exec(code)) !== null) {
    if (isUnmasked(m.index, m[0].length)) {
      const flipped = m[2] === 'true' ? 'false' : 'true';
      addCandidate(4, m.index, m[0].length, `${m[1]}${flipped}`, `boolean \`${m[2]}\` -> \`${flipped}\``);
    }
  }

  // Tier 5: Domain guard branch bypass `if (<cond>)` -> `if (false && (<cond>))`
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
        if (depth === 0) { closeParen = k; break; }
      }
    }
    if (closeParen === -1) continue;
    const cond = code.slice(openParen + 1, closeParen).trim();
    if (/^!?\s*[A-Za-z_$][\w$.]*\.length\s*(?:===\s*0)?$/.test(cond)) continue;
    if (/\bArray\.isArray\b|\btypeof\b|===\s*(?:null|undefined)\b|==\s*null\b/.test(cond)) continue;
    if (/^!\s*(?:input|data|cfg|config|spec|args)\b/.test(cond)) continue;
    addCandidate(
      5,
      openParen + 1,
      closeParen - openParen - 1,
      `false && (${cond})`,
      `guard \`if (${cond.slice(0, 48)})\` bypassed`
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

/**
 * Execute the zero-LLM bioassay spiking finish gate against a submitted `{ rawCode, hostCode }`.
 */
export function runAssaySpiker(rawCode, { hostCode = '', maxSpikes = 12, timeoutMs = 150 } = {}) {
  const started = Date.now();
  const base = runSelfTestsInSandbox(rawCode, { hostCode, timeoutMs: 350 });
  if (!base.ok) {
    return {
      selfTestOk: false,
      selfTestError: base.error,
      totalSpikes: 0,
      survivingSpikes: [],
      elapsedMs: Date.now() - started,
    };
  }
  const spikes = generateSpikes(rawCode, maxSpikes);
  const surviving = [];
  for (const spike of spikes) {
    const res = runSelfTestsInSandbox(spike.mutatedCode, { hostCode, timeoutMs });
    if (res.ok) {
      surviving.push({
        tier: spike.tier,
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
    elapsedMs: Date.now() - started,
  };
}

export function formatSurvivingSpikesPrompt(survivingSpikes) {
  const items = survivingSpikes.map(
    s => `- Line ${s.line} (${s.label}): \`${s.origLine}\` -> spiked to \`${s.mutatedLine}\` STILL PASSED \`runTests(solve)\``
  ).join('\n');
  return [
    `Finish gate refused (Bioassay Spiking QC): \`runTests(solve)\` passed on your implementation, but ALSO passed on ${survivingSpikes.length} spiked mutant(s):`,
    items,
    '',
    'For each surviving spike above, inspect the specification and pre-loaded host class on that exact boundary, guard, or state-cleanup path:',
    '1. Verify whether your `solve` implementation has a subtle defect on that condition and fix `solve` if needed.',
    '2. Strengthen `runTests(solve)` with concrete assertions exercising those exact boundary/branch conditions so the spikes fail.',
    'Return the complete updated `solve` and `runTests` inside a single fenced ```js ... ``` block.',
  ].join('\n');
}
