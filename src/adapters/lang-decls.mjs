// Declaration index for Go, Rust, C/C++ and Java. One pass blanks comments, literals and
// preprocessor lines across the whole file; a second matches braces on what is left.
// A wrong end is worse than no entry, so unbalanced braces yield no declarations at all.

const GO = { quotes: '"\'`', decl: goDecl };
const RUST = {
  quotes: '"\'', nestedComments: true, multiline: true, lifetimes: true, decl: rustDecl,
  raw: (before) => {
    const m = /(?:^|\W)[bc]?r(#*)$/.exec(before);
    return m && `"${m[1]}`;
  },
};
const C = {
  quotes: '"\'', preprocessor: true, digitSeparators: true, decl: cDecl,
  raw: (before, rest) => {
    const m = /(?:^|\W)(?:u8|[uUL])?R$/.test(before) && /^"([^()\\\s]{0,16})\(/.exec(rest);
    return m ? `)${m[1]}"` : null;
  },
};
const JAVA = { quotes: '"\'', textBlocks: true, decl: javaDecl };

const LANGS = {
  '.go': GO, '.rs': RUST, '.java': JAVA,
  '.c': C, '.h': C, '.cc': C, '.cpp': C, '.cxx': C, '.hpp': C, '.hh': C, '.hxx': C,
};

const TOKEN = /'?[\p{L}_$][\p{L}\p{M}\p{N}_$]*|\d[\w'.]*|::|->|=>|==|!=|<=|>=|<<|&&|\|\||\.\.\.|\S/gu;
// C++ only: `operator==`, `operator()` and the like are one name.
const C_TOKEN = new RegExp(`operator\\b\\s*(?:\\(\\)|\\[\\]|[-+*/%^&|~!=<>,]+)?|${TOKEN.source}`, 'gu');
const IDENT = /^[\p{L}_$]/u;

// Returns the lines with everything that is not code replaced by spaces (columns kept).
function blankNonCode(lines, lang) {
  let close = null; // delimiter of the open string literal
  let escapes = false;
  let spans = false; // the open literal may cross lines
  let comment = 0; // block comment depth
  let lineComment = false; // a `//` comment continued by a backslash
  let directive = false; // inside a preprocessor line and its continuations
  const directives = [];
  const code = lines.map((line, row) => {
    const continued = line.endsWith('\\');
    if (lineComment) {
      lineComment = continued;
      directive &&= continued;
      return ' '.repeat(line.length);
    }
    if (lang.preprocessor && !close && !comment && !directive && /^\s*#/.test(line)) {
      directive = true;
      directives.push({ row, text: line });
    }
    let out = '';
    let kept = 0;
    const blank = (from, to) => {
      out += line.slice(kept, from) + ' '.repeat(Math.min(to, line.length) - from);
      kept = Math.min(to, line.length);
    };
    let i = 0;
    while (i < line.length) {
      const at = i;
      const ch = line[i];
      if (comment) {
        if (ch === '*' && line[i + 1] === '/') { comment -= 1; i += 2; }
        else if (lang.nestedComments && ch === '/' && line[i + 1] === '*') { comment += 1; i += 2; }
        else i += 1;
      } else if (close) {
        if (escapes && ch === '\\') i += 2;
        else if (line.startsWith(close, i)) { i += close.length; close = null; }
        else i += 1;
      } else if (ch === '/' && line[i + 1] === '/') {
        lineComment = lang.preprocessor && continued;
        i = line.length;
      } else if (ch === '/' && line[i + 1] === '*') {
        comment = 1;
        i += 2;
      } else if (lang.quotes.includes(ch)) {
        const raw = ch === '"' && lang.raw?.(line.slice(Math.max(0, i - 20), i), line.slice(i, i + 20));
        if (ch === "'" && lang.lifetimes && line[i + 1] !== '\\' &&
            line[i + 1 + (line.codePointAt(i + 1) > 0xffff ? 2 : 1)] !== "'") {
          i += 1;
          continue;
        }
        if (ch === "'" && lang.digitSeparators && isInNumber(line, i)) {
          i += 1;
          continue;
        }
        const textBlock = lang.textBlocks && line.startsWith('"""', i);
        close = raw || (textBlock ? '"""' : ch);
        escapes = !raw && ch !== '`';
        spans = Boolean(raw || textBlock || lang.multiline || ch === '`');
        i += textBlock ? 3 : 1;
      } else {
        i += 1;
        continue;
      }
      blank(at, i);
    }
    out += line.slice(kept);
    if (close && !spans && !continued) close = null;
    if (!directive) return out;
    directive = continued || comment > 0;
    return ' '.repeat(line.length);
  });
  if (lang.preprocessor) dropUnbalancedBranches(code, directives);
  return code;
}

function isInNumber(line, i) {
  let j = i;
  while (j > 0 && /[\w']/.test(line[j - 1])) j -= 1;
  return /\d/.test(line[j]) && j < i;
}

// `#if` rule: every branch is kept while the branches balance on their own. An `#elif` or
// `#else` branch is blanked when it or the first branch leaves a brace or paren open, so
// only the first branch counts. A `#if 0` branch is always blanked.
function dropUnbalancedBranches(code, directives) {
  const open = [];
  const blank = ([from, to]) => {
    for (let row = from; row < to; row += 1) code[row] = ' '.repeat(code[row].length);
  };
  const unbalanced = ([from, to]) => {
    let braces = 0;
    let parens = 0;
    for (let row = from; row < to; row += 1) {
      for (const ch of code[row]) {
        if (ch === '{') braces += 1;
        else if (ch === '}') braces -= 1;
        else if (ch === '(') parens += 1;
        else if (ch === ')') parens -= 1;
      }
    }
    return braces !== 0 || parens !== 0;
  };
  for (const { row, text } of directives) {
    const word = /^\s*#\s*(\w+)/.exec(text)?.[1];
    if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
      open.push({ marks: [row], dead: /^\s*#\s*if\s+0\b/.test(text) });
    } else if (word === 'else' || word?.startsWith('elif')) {
      open.at(-1)?.marks.push(row);
    } else if (word === 'endif' && open.length) {
      const { marks, dead } = open.pop();
      const ends = [...marks.slice(1), row];
      const branches = marks.map((mark, n) => [mark + 1, ends[n]]);
      if (dead) blank(branches.shift());
      const [first, ...others] = branches;
      if (!first) continue;
      const firstOpen = unbalanced(first);
      for (const branch of others) if (firstOpen || unbalanced(branch)) blank(branch);
    }
  }
}

function tokenize(code, lang) {
  const tokens = [];
  code.forEach((line, row) => {
    for (const m of line.matchAll(lang === C ? C_TOKEN : TOKEN)) tokens.push({ t: m[0], line: row + 1 });
  });
  return tokens;
}

export function closingIndex(tokens, from, open, close) {
  let depth = 0;
  for (let i = from; i < tokens.length; i += 1) {
    if (tokens[i].t === open) depth += 1;
    else if (tokens[i].t === close && (depth -= 1) === 0) return i;
  }
  return tokens.length - 1;
}

// Index of the last token of an annotation or attribute starting at `i`, or -1.
function attributeEnd(tokens, i, lang) {
  const t = tokens[i].t;
  const next = tokens[i + 1]?.t;
  if (lang === JAVA && t === '@' && next !== 'interface') {
    let j = i + 1;
    while (tokens[j + 1]?.t === '.') j += 2;
    return tokens[j + 1]?.t === '(' ? closingIndex(tokens, j + 1, '(', ')') : j;
  }
  if (lang === RUST && t === '#') {
    const bracket = next === '!' ? i + 2 : i + 1;
    return tokens[bracket]?.t === '[' ? closingIndex(tokens, bracket, '[', ']') : -1;
  }
  if (lang === C && t === '[' && next === '[') return closingIndex(tokens, i, '[', ']');
  if (lang === C && /^(?:__attribute__|__declspec|alignas)$/.test(t) && next === '(') {
    return closingIndex(tokens, i + 1, '(', ')');
  }
  return -1;
}

// Each `*Decl` classifies the `{` that follows `head` inside `parent`: a declaration
// ({ name, at }, `container` when its body holds more declarations), `{ expr: true }` when
// the braces are part of the header itself, or anything else for an ordinary block.

function goDecl(head, parent) {
  const last = head.at(-1)?.t;
  const literalType = last === 'struct' || last === 'interface';
  let i = head[0]?.t === 'func' ? 1 : -1;
  if (i === 1) {
    if (literalType) return { expr: true };
    if (head[i]?.t === '(') i = closingIndex(head, i, '(', ')') + 1;
    return head[i] ? { name: head[i].t, at: head[i] } : {};
  }
  i = head[0]?.t === 'type' ? 1 : parent.typeGroup ? 0 : -1;
  if (i >= 0 && literalType && head[i]) {
    let j = i + 1;
    // Type parameters need two tokens; `[]struct` and `[4]struct` are not struct types.
    if (head[j]?.t === '[') {
      const end = closingIndex(head, j, '[', ']');
      if (end - j > 2) j = end + 1;
    }
    if (j === head.length - 1) return { name: head[i].t, at: head[i] };
  }
  return literalType ? { expr: true } : {};
}

function rustItem(head) {
  let i = 0;
  while (/^(?:pub|default|unsafe|async|const|extern|auto|safe|gen)$/.test(head[i]?.t)) {
    i += head[i].t === 'pub' && head[i + 1]?.t === '(' ? closingIndex(head, i + 1, '(', ')') - i + 1 : 1;
  }
  const kind = head[i]?.t;
  const at = head[kind === 'macro_rules' ? i + 2 : i + 1];
  if (kind === 'impl') {
    let depth = 0;
    let name = null;
    for (const { t } of head.slice(i + 1)) {
      if (t === '<') depth += 1;
      else if (t === '>') depth -= 1;
      else if (depth) continue;
      else if (t === 'where') break;
      else if (t === 'for') name = null;
      else if (IDENT.test(t) && t !== 'dyn' && t !== 'mut') name = t;
    }
    return { kind, name: name ?? 'impl', at: head[i] };
  }
  if (!/^(?:fn|struct|enum|union|trait|mod|macro_rules)$/.test(kind) || !at || !IDENT.test(at.t)) return null;
  return { kind, name: at.t, at };
}

function rustDecl(head) {
  const item = rustItem(head);
  if (!item) return {};
  // Const generic braces: `Foo<{ N }>` or `const N: usize = { 4 }`.
  if (/^[<=]$/.test(head.at(-1).t)) return { expr: true };
  return { name: item.name, at: item.at, container: /^(?:impl|trait|mod)$/.test(item.kind) };
}

function javaDecl(head, parent) {
  if (parent.constants) return {}; // enum constant bodies are anonymous classes
  let depth = 0;
  let method = null;
  for (let i = 0; i < head.length; i += 1) {
    const t = head[i].t;
    if (t === '(') {
      if (!depth && !method && IDENT.test(head[i - 1]?.t ?? '')) method = head[i - 1];
      depth += 1;
    } else if (t === ')') depth -= 1;
    else if (depth) continue;
    else if (t === '=') return {};
    else if (/^(?:class|interface|enum|record)$/.test(t) && IDENT.test(head[i + 1]?.t ?? '')) {
      return { name: head[i + 1].t, at: head[i + 1], container: true, constants: t === 'enum', record: t === 'record' };
    }
  }
  if (method) return { name: method.t, at: method };
  const last = head.at(-1);
  return parent.record && last?.t === parent.name ? { name: last.t, at: last } : {};
}

const NOT_FUNCTION_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'decltype', 'noexcept', 'throw', 'sizeof', 'requires', 'return']);

function cDecl(head, parent) {
  let angle = 0;
  let parens = 0;
  let name = null;
  let templateName = -1; // `f` in the specialization `f<int>(`
  let key = -1; // class/struct/union/enum keyword
  let colon = -1;
  for (let i = 0; i < head.length; i += 1) {
    const t = head[i].t;
    const prev = head[i - 1]?.t ?? '';
    if (t === '<' && !parens && IDENT.test(prev)) {
      if (!angle) templateName = i - 1;
      angle += 1;
    } else if (t === '>' && angle) angle -= 1;
    else if (angle) continue;
    else if (t === '(') {
      const at = prev === '>' && templateName >= 0 && head[templateName].t !== 'template' ? templateName : i - 1;
      const word = head[at]?.t ?? '';
      if (!parens && name === null && colon < 0 && IDENT.test(word) && !NOT_FUNCTION_NAMES.has(word)) name = at;
      parens += 1;
    } else if (t === ')') parens -= 1;
    else if (parens) continue;
    else if (t === '=') return {};
    else if (t === ':' && colon < 0) colon = i;
    else if (t === 'namespace') {
      return { name: head.slice(i + 1).map((h) => h.t).join('') || t, at: head[i], container: true };
    } else if (key < 0 && /^(?:class|struct|union|enum)$/.test(t)) key = i;
  }
  if (name !== null) {
    // `: member{x}` in a constructor initializer list is not the body.
    if (colon > name && /^(?:>|[\p{L}_$].*)$/u.test(head.at(-1).t)) return { expr: true };
    const prev = head[name - 1]?.t;
    const prefix = prev === '~' || prev === 'operator' ? prev : '';
    return {
      name: `${prefix}${prefix === 'operator' ? ' ' : ''}${head[name].t}`, at: head[name],
      tryBlock: head.at(-1).t === 'try' || head.some((h, i) => h.t === 'try' && head[i + 1]?.t === ':'),
    };
  }
  if (head.length === 1 && head[0].t === 'extern') return { name: 'extern', at: head[0], container: true };
  if (key < 0) return {};
  const tags = head.slice(key + 1, colon > key ? colon : head.length);
  const templated = tags.findIndex((h) => h.t === '<');
  const tag = (templated < 0 ? tags : tags.slice(0, templated))
    .findLast((h) => IDENT.test(h.t) && !/^(?:final|class|struct)$/.test(h.t));
  // An untagged struct nested in another one is just a field of it.
  if (!tag && parent.record) return {};
  const isEnum = head[key].t === 'enum';
  return { name: tag?.t ?? null, at: tag ?? head[key], container: !isEnum, record: !isEnum };
}

// `G_DEFINE_TYPE(a, b)` or `BOOST_AUTO_TEST_SUITE(x)` with no `;` is not the start of the
// next definition. Only upper-case names count as such macros.
function followsBareMacroCall(head, token) {
  const last = head.at(-1);
  if (last?.t !== ')' || token.line === last.line || !IDENT.test(token.t)) return false;
  let depth = 0;
  const open = head.findLastIndex((h) => {
    if (h.t === ')') depth += 1;
    else if (h.t === '(') depth -= 1;
    return depth === 0;
  });
  return /^[A-Z][A-Z0-9_]+$/.test(head[open - 1]?.t ?? '');
}

/** The code as [{ t, line }] with comments and literals gone, or null for other extensions. */
export function langTokens(ext, lines) {
  const lang = LANGS[ext];
  return lang ? tokenize(blankNonCode(lines, lang), lang) : null;
}

/** Returns [{ name, startLine, endLine, sig }] (1-based, inclusive), or null for other extensions. */
export function indexLangDecls(ext, lines, tokens = langTokens(ext, lines)) {
  const lang = LANGS[ext];
  if (!lang) return null;
  const decls = [];
  const stack = [{ container: true, members: 0 }];
  let head = []; // tokens of the statement being read at container level
  let parens = 0;

  const emit = (name, at, endLine) => {
    const startLine = head[0].line;
    const sig = lines.slice(startLine - 1, at.line).map((l) => l.trim()).join(' ')
      .replace(/\s*\{$/, '').slice(0, 88);
    decls.push({ name, startLine, endLine, sig });
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const { t, line } = token;
    const top = stack.at(-1);
    if (t === '{') {
      if (!top.container) {
        stack.push({});
        continue;
      }
      const found = parens > 0 ? { expr: true } : lang.decl(head, top);
      stack.push({ ...found, members: 0, head, parens });
      head = [];
      parens = 0;
    } else if (t === '}') {
      if (stack.length === 1) return [];
      const frame = stack.pop();
      if (frame.expr) {
        ({ head, parens } = frame);
        head.push({ t, line });
        continue;
      }
      if (!stack.at(-1).container) continue;
      if (frame.at) {
        head = frame.head;
        // A function-try-block ends with its last handler.
        while (frame.tryBlock && tokens[i + 1]?.t === 'catch') {
          i = closingIndex(tokens, closingIndex(tokens, i + 2, '(', ')') + 1, '{', '}');
          if (tokens[i].t !== '}') return [];
        }
        if (!frame.members) {
          const after = tokens[i + 1]?.t ?? '';
          emit(frame.name ?? (IDENT.test(after) ? after : 'anonymous'), frame.at, tokens[i].line);
        }
        stack.at(-1).members += frame.members || 1;
      }
      head = [];
      parens = 0;
    } else if (top.container) {
      const skip = attributeEnd(tokens, i, lang);
      if (skip >= 0) {
        i = skip;
        continue;
      }
      // Go has no semicolons: a new line outside parentheses starts a new statement.
      if (lang === GO && !parens && head.length && line > head.at(-1).line) head = [];
      if (lang === C && !parens && followsBareMacroCall(head, token)) head = [];
      if (lang === GO && t === '(' && head.length === 1 && head[0].t === 'type') {
        top.typeGroup = true;
        head = [];
        continue;
      }
      if (t === '(' || t === '[') parens += 1;
      else if (t === ')' || t === ']') parens -= 1;
      if (parens < 0 && top.typeGroup) {
        top.typeGroup = false;
        head = [];
        parens = 0;
      } else if (t === ';' && parens <= 0) {
        // Tuple and unit structs are whole definitions without braces.
        const item = lang === RUST && rustItem(head);
        if (item && item.kind === 'struct') {
          emit(item.name, item.at, line);
          top.members += 1;
        }
        top.constants = false;
        head = [];
        parens = 0;
      } else if (t === ':' && lang === C && /^(?:public|private|protected|signals|slots|Q_SIGNALS|Q_SLOTS)$/.test(head.at(-1)?.t)) {
        head = [];
      } else {
        head.push(token);
      }
    }
  }
  return stack.length === 1 ? decls.sort((a, b) => a.startLine - b.startLine) : [];
}
