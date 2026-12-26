// Zero-LLM deterministic JavaScript 1-hop Cone-of-Influence slicer.
// Grounded in Clarke, Grumberg & Peled (1999) Cone of Influence Reduction
// and Weiser (1981) Program Slicing.
// Pure ESM, zero external dependencies, zero I/O or network side effects.

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return', 'throw', 'case', 'typeof', 'void', 'delete',
  'in', 'of', 'instanceof', 'new', 'yield', 'await', 'else', 'do',
]);

const REGEX_PRECEDING_PUNCT = new Set([
  '(', '[', '{', '=', ':', ',', ';', '!', '&', '|', '?',
  '+', '-', '*', '%', '~', '^', '<', '>',
  '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=', '??=', '||=', '&&=',
  '<<=', '>>=', '>>>=', '==', '===', '!=', '!==', '<=', '>=',
  '&&', '||', '??', '=>', '...',
]);

const ASSIGNMENT_OPS = new Set([
  '=', '+=', '-=', '*=', '/=', '%=', '**=',
  '|=', '&=', '^=', '<<=', '>>=', '>>>=',
  '??=', '||=', '&&=',
]);

const UPDATE_OPS = new Set(['++', '--']);

const MUTATING_METHODS = new Set([
  'set', 'add', 'delete', 'clear',
  'push', 'pop', 'shift', 'unshift', 'splice',
  'sort', 'reverse', 'fill', 'copyWithin',
]);

const CONTINUATION_BEFORE = new Set([
  '.', '?.', '+', '-', '*', '/', '%', '**',
  '&&', '||', '??', ',', '?', ':', '=',
  '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=',
  '==', '===', '!=', '!==', '<', '<=', '>', '>=',
  'in', 'instanceof', '=>',
]);

const CONTINUATION_AFTER = new Set([
  '.', '?.', ',', '?', ':', '&&', '||', '??', '=>',
]);

function canStartRegex(prevToken) {
  if (!prevToken) return true;
  if (prevToken.type === 'ident' && REGEX_PRECEDING_KEYWORDS.has(prevToken.value)) return true;
  if (prevToken.type === 'punct' && REGEX_PRECEDING_PUNCT.has(prevToken.value)) return true;
  return false;
}

export function tokenizeJs(source) {
  const tokens = [];
  const len = source.length;
  let i = 0;
  let line = 1;
  // Stack tracks template literal `${ ... }` brace depths so nested templates tokenize cleanly.
  const templateBraceStack = [];
  let braceDepth = 0;

  const advanceChar = () => {
    const ch = source[i++];
    if (ch === '\n') line++;
    return ch;
  };

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      advanceChar();
      continue;
    }

    // Single-line comment
    if (ch === '/' && source[i + 1] === '/') {
      const startLine = line;
      const start = i;
      while (i < len && source[i] !== '\n') i++;
      tokens.push({ type: 'comment', value: source.slice(start, i), line: startLine, endLine: line });
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      const startLine = line;
      const start = i;
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') line++;
        i++;
      }
      if (i < len) i += 2;
      tokens.push({ type: 'comment', value: source.slice(start, i), line: startLine, endLine: line });
      continue;
    }

    // Resume template literal after matching `}` of `${ ... }`
    if (ch === '}' && templateBraceStack.length > 0 && braceDepth === templateBraceStack[templateBraceStack.length - 1]) {
      templateBraceStack.pop();
      const startLine = line;
      const start = i;
      i++; // consume `}`
      while (i < len) {
        if (source[i] === '\\') {
          advanceChar();
          if (i < len) advanceChar();
          continue;
        }
        if (source[i] === '`') {
          i++;
          tokens.push({ type: 'template_tail', value: source.slice(start, i), line: startLine, endLine: line });
          break;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          i += 2;
          tokens.push({ type: 'template_middle', value: source.slice(start, i), line: startLine, endLine: line });
          templateBraceStack.push(braceDepth);
          break;
        }
        advanceChar();
      }
      continue;
    }

    // String literal (' or ")
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const startLine = line;
      const start = i;
      advanceChar();
      while (i < len) {
        const c = advanceChar();
        if (c === '\\' && i < len) {
          advanceChar();
          continue;
        }
        if (c === quote) break;
      }
      tokens.push({ type: 'string', value: source.slice(start, i), line: startLine, endLine: line });
      continue;
    }

    // Template literal start (`)
    if (ch === '`') {
      const startLine = line;
      const start = i;
      i++;
      while (i < len) {
        if (source[i] === '\\') {
          advanceChar();
          if (i < len) advanceChar();
          continue;
        }
        if (source[i] === '`') {
          i++;
          tokens.push({ type: 'template', value: source.slice(start, i), line: startLine, endLine: line });
          break;
        }
        if (source[i] === '$' && source[i + 1] === '{') {
          i += 2;
          tokens.push({ type: 'template_head', value: source.slice(start, i), line: startLine, endLine: line });
          templateBraceStack.push(braceDepth);
          break;
        }
        advanceChar();
      }
      continue;
    }

    // Regex literal
    if (ch === '/') {
      let prevNonComment = null;
      for (let k = tokens.length - 1; k >= 0; k--) {
        if (tokens[k].type !== 'comment') {
          prevNonComment = tokens[k];
          break;
        }
      }
      if (canStartRegex(prevNonComment)) {
        const startLine = line;
        const start = i;
        i++; // consume opening /
        let inCharClass = false;
        while (i < len) {
          const c = source[i];
          if (c === '\\') {
            advanceChar();
            if (i < len) advanceChar();
            continue;
          }
          if (c === '[') inCharClass = true;
          else if (c === ']') inCharClass = false;
          else if (c === '/' && !inCharClass) {
            i++;
            while (i < len && /[a-z]/i.test(source[i])) i++;
            break;
          }
          if (c === '\n') break;
          advanceChar();
        }
        tokens.push({ type: 'regex', value: source.slice(start, i), line: startLine, endLine: line });
        continue;
      }
    }

    // Identifier or keyword
    if (/[A-Za-z_$]/.test(ch)) {
      const startLine = line;
      const start = i;
      i++;
      while (i < len && /[A-Za-z0-9_$]/.test(source[i])) i++;
      tokens.push({ type: 'ident', value: source.slice(start, i), line: startLine, endLine: line });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch)) {
      const startLine = line;
      const start = i;
      i++;
      while (i < len && /[0-9A-Za-z_.]/.test(source[i])) i++;
      tokens.push({ type: 'number', value: source.slice(start, i), line: startLine, endLine: line });
      continue;
    }

    // Multi-char punctuation / operators
    const startLine = line;
    const four = source.slice(i, i + 4);
    const three = source.slice(i, i + 3);
    const two = source.slice(i, i + 2);
    let punct = ch;
    if (four === '>>>=') {
      punct = four;
    } else if (['===', '!==', '>>>', '<<=', '>>=', '**=', '??=', '||=', '&&=', '...'].includes(three)) {
      punct = three;
    } else if ([
      '==', '!=', '<=', '>=', '=>', '&&', '||', '??', '?.', '++', '--',
      '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=', '<<', '>>', '**',
    ].includes(two)) {
      punct = two;
    }
    if (punct === '{') braceDepth++;
    else if (punct === '}') braceDepth = Math.max(0, braceDepth - 1);
    i += punct.length;
    tokens.push({ type: 'punct', value: punct, line: startLine, endLine: line });
  }

  return tokens;
}

function extractBindingNamesFromVarPattern(codeTokens, startIdx, endIdx) {
  const names = [];
  let brace = 0;
  let bracket = 0;
  let paren = 0;
  let inInitializer = false;

  for (let i = startIdx; i <= endIdx; i++) {
    const t = codeTokens[i];
    if (!t) break;
    if (t.type === 'punct') {
      if (t.value === '(') paren++;
      else if (t.value === ')') paren = Math.max(0, paren - 1);
      else if (t.value === '[') bracket++;
      else if (t.value === ']') bracket = Math.max(0, bracket - 1);
      else if (t.value === '{') brace++;
      else if (t.value === '}') brace = Math.max(0, brace - 1);
      else if (t.value === '=' && paren === 0 && brace === 0 && bracket === 0) {
        inInitializer = true;
        continue;
      } else if (t.value === ',' && paren === 0 && brace === 0 && bracket === 0) {
        inInitializer = false;
        continue;
      }
    }
    if (!inInitializer && paren === 0 && t.type === 'ident') {
      const prev = codeTokens[i - 1];
      const next = codeTokens[i + 1];
      // Skip object-destructuring source key `{ sourceKey: localBinding }`
      if (brace > 0 && next?.type === 'punct' && next.value === ':' &&
          prev?.type === 'punct' && (prev.value === '{' || prev.value === ',')) {
        continue;
      }
      if (!['const', 'let', 'var'].includes(t.value)) {
        names.push(t.value);
      }
    }
  }
  return names;
}

function findStatementEnd(codeTokens, startIdx) {
  let brace = 0;
  let paren = 0;
  let bracket = 0;
  let tmpl = 0;
  for (let i = startIdx; i < codeTokens.length; i++) {
    const t = codeTokens[i];
    if (t.type === 'template_head') tmpl++;
    else if (t.type === 'template_tail') tmpl = Math.max(0, tmpl - 1);
    else if (t.type === 'punct') {
      if (t.value === '{') brace++;
      else if (t.value === '}') brace = Math.max(0, brace - 1);
      else if (t.value === '(') paren++;
      else if (t.value === ')') paren = Math.max(0, paren - 1);
      else if (t.value === '[') bracket++;
      else if (t.value === ']') bracket = Math.max(0, bracket - 1);
      else if (t.value === ';' && brace === 0 && paren === 0 && bracket === 0 && tmpl === 0) {
        return i;
      }
    }
    if (brace === 0 && paren === 0 && bracket === 0 && tmpl === 0 && i > startIdx) {
      const next = codeTokens[i + 1];
      if (!next) return i;
      if (next.line > t.endLine) {
        const prevContinues = (t.type === 'punct' || t.type === 'ident') && CONTINUATION_BEFORE.has(t.value);
        const nextContinues = (next.type === 'punct' || next.type === 'ident') && CONTINUATION_AFTER.has(next.value);
        if (!prevContinues && !nextContinues) return i;
      }
    }
  }
  return codeTokens.length - 1;
}

function findBlockEnd(codeTokens, startIdx) {
  let brace = 0;
  let seenOpen = false;
  let tmpl = 0;
  for (let i = startIdx; i < codeTokens.length; i++) {
    const t = codeTokens[i];
    if (t.type === 'template_head') tmpl++;
    else if (t.type === 'template_tail') tmpl = Math.max(0, tmpl - 1);
    else if (t.type === 'punct' && tmpl === 0) {
      if (t.value === '{') {
        brace++;
        seenOpen = true;
      } else if (t.value === '}') {
        brace--;
        if (seenOpen && brace === 0) return i;
      }
    }
  }
  return codeTokens.length - 1;
}

export function parseTopLevelDeclarations(source) {
  const lines = source.split('\n');
  const allTokens = tokenizeJs(source);
  const codeTokens = allTokens.filter(t => t.type !== 'comment');
  const commentLines = new Set();
  for (const t of allTokens) {
    if (t.type === 'comment') {
      for (let ln = t.line; ln <= t.endLine; ln++) commentLines.add(ln);
    }
  }

  const declarations = [];
  let idx = 0;

  while (idx < codeTokens.length) {
    const tok = codeTokens[idx];
    const startTokenIdx = idx;
    let cur = idx;

    // Import statement
    if (tok.type === 'ident' && tok.value === 'import') {
      const endIdx = findStatementEnd(codeTokens, cur);
      const importedNames = [];
      for (let k = cur + 1; k <= endIdx; k++) {
        const tk = codeTokens[k];
        if (tk.type === 'ident' && tk.value === 'from') break;
        if (tk.type === 'ident' && tk.value !== 'as') {
          // If followed by `as alias`, only keep the local alias
          if (codeTokens[k + 1]?.type === 'ident' && codeTokens[k + 1].value === 'as') continue;
          importedNames.push(tk.value);
        }
      }
      declarations.push({
        kind: 'import',
        names: importedNames,
        tokenStart: startTokenIdx,
        tokenEnd: endIdx,
        codeStartLine: tok.line,
        endLine: codeTokens[endIdx].endLine,
      });
      idx = endIdx + 1;
      continue;
    }

    // Optional `export` / `default`
    if (codeTokens[cur]?.type === 'ident' && codeTokens[cur].value === 'export') {
      cur++;
      if (codeTokens[cur]?.type === 'ident' && codeTokens[cur].value === 'default') cur++;
    }

    const head = codeTokens[cur];
    if (!head) break;

    // `[async] function [*] Name(...) { ... }`
    let fnPtr = cur;
    if (head.type === 'ident' && head.value === 'async' &&
        codeTokens[cur + 1]?.type === 'ident' && codeTokens[cur + 1].value === 'function') {
      fnPtr = cur + 1;
    }
    if (codeTokens[fnPtr]?.type === 'ident' && codeTokens[fnPtr].value === 'function') {
      let namePtr = fnPtr + 1;
      if (codeTokens[namePtr]?.type === 'punct' && codeTokens[namePtr].value === '*') namePtr++;
      const fnName = codeTokens[namePtr]?.type === 'ident' ? codeTokens[namePtr].value : `default_fn_${tok.line}`;
      const endIdx = findBlockEnd(codeTokens, fnPtr);
      declarations.push({
        kind: 'function',
        names: [fnName],
        tokenStart: startTokenIdx,
        tokenEnd: endIdx,
        codeStartLine: tok.line,
        endLine: codeTokens[endIdx].endLine,
      });
      idx = endIdx + 1;
      continue;
    }

    // `class Name ... { ... }`
    if (head.type === 'ident' && head.value === 'class') {
      const clsName = codeTokens[cur + 1]?.type === 'ident' ? codeTokens[cur + 1].value : `default_class_${tok.line}`;
      const endIdx = findBlockEnd(codeTokens, cur);
      declarations.push({
        kind: 'class',
        names: [clsName],
        tokenStart: startTokenIdx,
        tokenEnd: endIdx,
        codeStartLine: tok.line,
        endLine: codeTokens[endIdx].endLine,
      });
      idx = endIdx + 1;
      continue;
    }

    // `(const | let | var) ...`
    if (head.type === 'ident' && ['const', 'let', 'var'].includes(head.value)) {
      const declKeyword = head.value;
      const endIdx = findStatementEnd(codeTokens, cur);
      const names = extractBindingNamesFromVarPattern(codeTokens, cur + 1, endIdx);
      // Detect arrow function or function expression initializer: `const foo = (...) => ...` or `const foo = function...`
      const eqIdx = codeTokens.findIndex((t, k) => k > cur && k <= endIdx && t.type === 'punct' && t.value === '=');
      let kind = declKeyword === 'const' ? 'const' : 'state';
      if (eqIdx !== -1) {
        const rhs1 = codeTokens[eqIdx + 1];
        const rhs2 = codeTokens[eqIdx + 2];
        const hasTopArrow = codeTokens.slice(eqIdx + 1, endIdx + 1).some(t => t.type === 'punct' && t.value === '=>');
        if ((rhs1?.type === 'ident' && rhs1.value === 'function') ||
            (rhs1?.type === 'ident' && rhs1.value === 'async' && (rhs2?.value === 'function' || hasTopArrow)) ||
            (hasTopArrow && (rhs1?.value === '(' || rhs1?.type === 'ident'))) {
          kind = 'function';
        }
      }
      declarations.push({
        kind,
        declKeyword,
        names,
        tokenStart: startTokenIdx,
        tokenEnd: endIdx,
        codeStartLine: tok.line,
        endLine: codeTokens[endIdx].endLine,
      });
      idx = endIdx + 1;
      continue;
    }

    // Top-level statement (e.g. export { ... } or side-effect statement)
    const endIdx = findStatementEnd(codeTokens, startTokenIdx);
    declarations.push({
      kind: 'statement',
      names: [],
      tokenStart: startTokenIdx,
      tokenEnd: endIdx,
      codeStartLine: tok.line,
      endLine: codeTokens[endIdx].endLine,
    });
    idx = endIdx + 1;
  }

  // Attach contiguous leading comment lines immediately preceding each declaration
  let prevEndLine = 0;
  for (let d = 0; d < declarations.length; d++) {
    const decl = declarations[d];
    let startLine = decl.codeStartLine;
    while (startLine - 1 > prevEndLine && commentLines.has(startLine - 1) && lines[startLine - 2]?.trim().length > 0) {
      startLine--;
    }
    decl.startLine = startLine;
    decl.index = d;
    decl.sourceText = lines.slice(decl.startLine - 1, decl.endLine).join('\n');
    prevEndLine = decl.endLine;
  }

  // Build top-level symbol table
  const symbolToDecl = new Map();
  for (const decl of declarations) {
    for (const name of decl.names) {
      symbolToDecl.set(name, decl.index);
    }
  }

  // Analyze identifier references and shared-state mutations per declaration
  for (const decl of declarations) {
    const ownNames = new Set(decl.names);
    const refs = new Set();
    const mutates = new Set();
    if (decl.kind === 'state') {
      for (const n of decl.names) decl.isSharedState = true;
    }

    for (let k = decl.tokenStart; k <= decl.tokenEnd; k++) {
      const t = codeTokens[k];
      if (t.type !== 'ident') continue;
      if (!symbolToDecl.has(t.value)) continue;

      const prev = codeTokens[k - 1];
      const next = codeTokens[k + 1];

      // Property access `obj.foo` or `obj?.foo` -> `foo` is a property name, not a top-level identifier reference
      if (prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.')) continue;

      // Non-shorthand object literal key `{ foo: expr }` or `, foo: expr`
      if (next?.type === 'punct' && next.value === ':' &&
          prev?.type === 'punct' && (prev.value === '{' || prev.value === ',')) {
        continue;
      }

      if (!ownNames.has(t.value)) {
        refs.add(t.value);
      }

      // Check whether this occurrence mutates top-level symbol `t.value`
      // Skip the declaration's own initial `const/let/var x = ...` binding token
      const isOwnVarBinding = ownNames.has(t.value) &&
        ['const', 'let', 'var'].includes(decl.declKeyword ?? '') &&
        k <= (codeTokens.findIndex((tk, idx2) => idx2 >= decl.tokenStart && idx2 <= decl.tokenEnd && tk.type === 'punct' && tk.value === '='));

      if (!isOwnVarBinding) {
        // 1. Direct assignment or update: `s = ...`, `s += ...`, `s++`, `++s`
        if ((next?.type === 'punct' && (ASSIGNMENT_OPS.has(next.value) || UPDATE_OPS.has(next.value))) ||
            (prev?.type === 'punct' && UPDATE_OPS.has(prev.value))) {
          mutates.add(t.value);
        }
        // 2. `delete s.prop` or `delete s[expr]`
        if (prev?.type === 'ident' && prev.value === 'delete') {
          mutates.add(t.value);
        }
        // 3. `Object.assign(s, ...)`
        if (prev?.type === 'punct' && prev.value === '(' &&
            codeTokens[k - 2]?.value === 'assign' &&
            codeTokens[k - 3]?.value === '.' &&
            codeTokens[k - 4]?.value === 'Object') {
          mutates.add(t.value);
        }
        // 4. Member mutation `s.prop = ...`, `s.prop++`, `s.set(...)`, or `s[key] = ...`
        if (next?.type === 'punct' && (next.value === '.' || next.value === '?.')) {
          const propTok = codeTokens[k + 2];
          const afterProp = codeTokens[k + 3];
          if (propTok?.type === 'ident' && MUTATING_METHODS.has(propTok.value) &&
              afterProp?.type === 'punct' && afterProp.value === '(') {
            mutates.add(t.value);
          } else {
            // Walk chained member/index access `s.a.b = ...` or `s.a[i] += ...`
            let ptr = k + 1;
            while (ptr <= decl.tokenEnd) {
              const pt = codeTokens[ptr];
              if (pt?.type === 'punct' && (pt.value === '.' || pt.value === '?.') && codeTokens[ptr + 1]?.type === 'ident') {
                ptr += 2;
              } else if (pt?.type === 'punct' && pt.value === '[') {
                let b = 1;
                ptr++;
                while (ptr <= decl.tokenEnd && b > 0) {
                  if (codeTokens[ptr].type === 'punct' && codeTokens[ptr].value === '[') b++;
                  else if (codeTokens[ptr].type === 'punct' && codeTokens[ptr].value === ']') b--;
                  ptr++;
                }
              } else {
                break;
              }
            }
            const opAfterChain = codeTokens[ptr];
            if (opAfterChain?.type === 'punct' && (ASSIGNMENT_OPS.has(opAfterChain.value) || UPDATE_OPS.has(opAfterChain.value))) {
              mutates.add(t.value);
            }
          }
        } else if (next?.type === 'punct' && next.value === '[') {
          let ptr = k + 1;
          while (ptr <= decl.tokenEnd && codeTokens[ptr]?.type === 'punct' && codeTokens[ptr].value === '[') {
            let b = 1;
            ptr++;
            while (ptr <= decl.tokenEnd && b > 0) {
              if (codeTokens[ptr].type === 'punct' && codeTokens[ptr].value === '[') b++;
              else if (codeTokens[ptr].type === 'punct' && codeTokens[ptr].value === ']') b--;
              ptr++;
            }
          }
          const opAfterBracket = codeTokens[ptr];
          if (opAfterBracket?.type === 'punct' && (ASSIGNMENT_OPS.has(opAfterBracket.value) || UPDATE_OPS.has(opAfterBracket.value))) {
            mutates.add(t.value);
          }
        }
      }
    }

    decl.refs = [...refs];
    decl.mutates = [...mutates];
  }

  // Mark any symbol mutated anywhere in the module as shared state
  const mutatedAnywhere = new Set();
  for (const decl of declarations) {
    for (const sym of decl.mutates) mutatedAnywhere.add(sym);
  }
  for (const decl of declarations) {
    if (decl.kind === 'state' || decl.names.some(n => mutatedAnywhere.has(n))) {
      decl.isSharedState = true;
    } else {
      decl.isSharedState = false;
    }
  }

  return { declarations, symbolToDecl, totalLines: lines.length };
}

export function parseUnifiedDiffPostLines(unifiedDiff) {
  const modifiedLines = new Set();
  const hunkHeaderRe = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
  let newLine = null;
  let hunkNewStart = 1;

  for (const rawLine of String(unifiedDiff).split('\n')) {
    const m = rawLine.match(hunkHeaderRe);
    if (m) {
      newLine = Number(m[3]);
      hunkNewStart = newLine;
      continue;
    }
    if (newLine === null) continue;
    if (rawLine.startsWith('+++') || rawLine.startsWith('---') || rawLine.startsWith('\\')) continue;
    if (rawLine.startsWith('+')) {
      modifiedLines.add(newLine);
      newLine++;
    } else if (rawLine.startsWith('-')) {
      modifiedLines.add(Math.max(hunkNewStart, newLine));
    } else if (rawLine.startsWith(' ')) {
      newLine++;
    }
  }
  return modifiedLines;
}

export function generateUnifiedDiff(oldSource, newSource, fileName = 'module.mjs', contextLines = 5) {
  const oldLines = oldSource.split('\n');
  const newLines = newSource.split('\n');

  // Myers/LCS dynamic programming for clean unified diff on 350-550 line files
  const n = oldLines.length;
  const m = newLines.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const edits = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && oldLines[i] === newLines[j]) {
      edits.push({ type: 'equal', text: oldLines[i], oldLine: i + 1, newLine: j + 1 });
      i++;
      j++;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      edits.push({ type: 'add', text: newLines[j], oldLine: i + 1, newLine: j + 1 });
      j++;
    } else {
      edits.push({ type: 'del', text: oldLines[i], oldLine: i + 1, newLine: j + 1 });
      i++;
    }
  }

  const changeIndices = [];
  for (let k = 0; k < edits.length; k++) {
    if (edits[k].type !== 'equal') changeIndices.push(k);
  }
  if (!changeIndices.length) return '';

  const groups = [];
  let groupStart = Math.max(0, changeIndices[0] - contextLines);
  let groupEnd = Math.min(edits.length - 1, changeIndices[0] + contextLines);

  for (let c = 1; c < changeIndices.length; c++) {
    const nextStart = Math.max(0, changeIndices[c] - contextLines);
    const nextEnd = Math.min(edits.length - 1, changeIndices[c] + contextLines);
    if (nextStart <= groupEnd + 1) {
      groupEnd = nextEnd;
    } else {
      groups.push([groupStart, groupEnd]);
      groupStart = nextStart;
      groupEnd = nextEnd;
    }
  }
  groups.push([groupStart, groupEnd]);

  const out = [`--- a/${fileName}`, `+++ b/${fileName}`];
  for (const [s, e] of groups) {
    const slice = edits.slice(s, e + 1);
    const oldCount = slice.filter(x => x.type !== 'add').length;
    const newCount = slice.filter(x => x.type !== 'del').length;
    const firstOld = slice.find(x => x.type !== 'add')?.oldLine ?? slice[0].oldLine;
    const firstNew = slice.find(x => x.type !== 'del')?.newLine ?? slice[0].newLine;
    out.push(`@@ -${firstOld},${oldCount} +${firstNew},${newCount} @@`);
    for (const item of slice) {
      const prefix = item.type === 'add' ? '+' : item.type === 'del' ? '-' : ' ';
      out.push(prefix + item.text);
    }
  }
  return out.join('\n');
}

export function sliceConeOfInfluence(postSource, unifiedDiff) {
  const { declarations, symbolToDecl, totalLines } = parseTopLevelDeclarations(postSource);
  const modifiedLines = parseUnifiedDiffPostLines(unifiedDiff);

  const includedIndices = new Set();
  const changedIndices = new Set();
  const reasons = new Map();

  for (const decl of declarations) {
    for (const ln of modifiedLines) {
      if (ln >= decl.codeStartLine && ln <= decl.endLine) {
        changedIndices.add(decl.index);
        includedIndices.add(decl.index);
        reasons.set(decl.index, 'changed');
        break;
      }
    }
  }

  // 1-hop direct references from changed declarations
  const oneHopIndices = new Set();
  for (const idx of changedIndices) {
    const decl = declarations[idx];
    for (const refName of decl.refs) {
      const targetIdx = symbolToDecl.get(refName);
      if (targetIdx !== undefined && !includedIndices.has(targetIdx)) {
        includedIndices.add(targetIdx);
        oneHopIndices.add(targetIdx);
        reasons.set(targetIdx, '1-hop dependency');
      }
    }
  }

  // 1. Resolve constants, imports, and shared-state declarations referenced by C ∪ D1
  let added = true;
  while (added) {
    added = false;
    for (const idx of [...includedIndices]) {
      const decl = declarations[idx];
      for (const refName of decl.refs) {
        const targetIdx = symbolToDecl.get(refName);
        if (targetIdx === undefined || includedIndices.has(targetIdx)) continue;
        const target = declarations[targetIdx];
        if ((target.kind === 'const' && !target.isSharedState) || target.kind === 'import' || target.isSharedState) {
          includedIndices.add(targetIdx);
          reasons.set(targetIdx, target.isSharedState ? 'shared-state declaration' : 'referenced constant');
          added = true;
        }
      }
    }
  }

  // 2. Identify primary shared-state symbols directly touched/referenced by the 1-hop cone
  const primarySharedStates = new Set();
  for (const idx of includedIndices) {
    const decl = declarations[idx];
    if (decl.isSharedState) {
      for (const n of decl.names) primarySharedStates.add(n);
    }
    for (const m of decl.mutates) primarySharedStates.add(m);
  }

  // 3. Include all module co-mutators of primarySharedStates (without transitive expansion to unrelated state mutators)
  for (const decl of declarations) {
    if (includedIndices.has(decl.index)) continue;
    if (decl.mutates.some(sym => primarySharedStates.has(sym))) {
      includedIndices.add(decl.index);
      reasons.set(decl.index, 'shared-state mutator');
    }
  }

  // 4. Close over top-level constant/import/state declarations needed by included co-mutators so the slice is self-contained
  added = true;
  while (added) {
    added = false;
    for (const idx of [...includedIndices]) {
      const decl = declarations[idx];
      for (const refName of decl.refs) {
        const targetIdx = symbolToDecl.get(refName);
        if (targetIdx === undefined || includedIndices.has(targetIdx)) continue;
        const target = declarations[targetIdx];
        if ((target.kind === 'const' && !target.isSharedState) || target.kind === 'import' || target.isSharedState) {
          includedIndices.add(targetIdx);
          reasons.set(targetIdx, target.isSharedState ? 'shared-state declaration' : 'referenced constant');
          added = true;
        }
      }
    }
  }

  const ordered = [...includedIndices].sort((a, b) => a - b).map(i => declarations[i]);
  const omittedCount = declarations.length - ordered.length;

  const annotatedBlocks = [];
  let lastIncludedIdx = -1;
  let lastEndLine = 0;

  for (const decl of ordered) {
    const skippedDecls = decl.index - lastIncludedIdx - 1;
    if (skippedDecls > 0) {
      annotatedBlocks.push(
        `// ... [omitted ${skippedDecls} unrelated declaration${skippedDecls === 1 ? '' : 's'} (lines ${lastEndLine + 1}-${decl.startLine - 1})] ...`
      );
    }
    const role = reasons.get(decl.index);
    annotatedBlocks.push(`// [${role}; lines ${decl.startLine}-${decl.endLine}]\n${decl.sourceText}`);
    lastIncludedIdx = decl.index;
    lastEndLine = decl.endLine;
  }

  const trailingSkipped = declarations.length - 1 - lastIncludedIdx;
  if (trailingSkipped > 0 && lastEndLine < totalLines) {
    annotatedBlocks.push(
      `// ... [omitted ${trailingSkipped} unrelated declaration${trailingSkipped === 1 ? '' : 's'} (lines ${lastEndLine + 1}-${totalLines})] ...`
    );
  }

  const slicedText = annotatedBlocks.join('\n\n');
  const executableCode = ordered.map(d => d.sourceText).join('\n\n');
  const slicedLines = ordered.reduce((sum, d) => sum + (d.endLine - d.startLine + 1), 0);

  return {
    slicedText,
    executableCode,
    changedSymbols: [...changedIndices].flatMap(i => declarations[i].names),
    includedSymbols: ordered.flatMap(d => d.names),
    includedRoles: Object.fromEntries(ordered.flatMap(d => d.names.map(n => [n, reasons.get(d.index)]))),
    omittedSymbols: declarations.filter(d => !includedIndices.has(d.index)).flatMap(d => d.names),
    stats: {
      totalDeclarations: declarations.length,
      includedDeclarations: ordered.length,
      omittedDeclarations: omittedCount,
      totalLines,
      slicedLines,
      lineReductionRatio: totalLines > 0 ? 1 - slicedLines / totalLines : 0,
    },
  };
}
