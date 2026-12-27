export const TASKS_PART1 = [
  // 1. Spreadsheet Formula & Cell-Range Precedence Parser
  {
    id: 'spreadsheet-formula-exponent-parser',
    className: 'SpreadsheetFormulaParser',
    spec: `Implement \`class SpreadsheetFormulaParser\` in plain JavaScript parsing spreadsheet formulas into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` and returns its canonical S-expression string, throwing an \`Error\` on any lexical or syntax error.

## Tokens (skipping ASCII whitespace; match multi-character operators longest-first)
- Integer literals: \`[0-9]+\` -> decimal string (e.g. \`"100"\`).
- Identifiers / cell refs: \`[A-Za-z_][A-Za-z0-9_]*\` -> identifier string (e.g. \`"A1"\`, \`"SUM"\`).
- Multi-character operators: \`<>\`, \`<=\`, \`>=\`, \`??\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`,\`, \`:\`, \`%\`, \`^\`, \`+\`, \`-\`, \`*\`, \`/\`, \`&\`, \`=\`, \`<\`, \`>\`.

## Precedence Tiers (1 = Highest / Tightest to 9 = Lowest)
1. **Postfix call & percentage** (left-to-right):
   - \`expr ( arg1 , arg2 , ... )\` (0 or more comma-separated args) -> \`"(call <expr>)"\` when 0 args, or \`"(call <expr> <arg1> ...)"\`
   - \`expr %\` (postfix percent) -> \`"(% <expr>)"\`
2. **Range \`:\`** (left-associative): \`"(range <lhs> <rhs>)"\` (e.g. \`A1:B2\` -> \`"(range A1 B2)"\`).
3. **Exponentiation \`^\`** (**right-associative**): \`"(^ <lhs> <rhs>)"\`.
   - Binds **tighter** than prefix unary \`-\` and \`+\` on its left (so \`-2 ^ 2\` parses as \`"(- (^ 2 2))"\`, NOT \`"(^ (- 2) 2)"\`), while **allowing** prefix unary \`-\` / \`+\` on its right-hand operand (so \`2 ^ -3 ^ 2\` parses as \`"(^ 2 (- (^ 3 2)))"\`).
4. **Prefix unary** \`-\`, \`+\` (right-to-left): \`"(- <expr>)"\`, \`"(+ <expr>)"\`.
5. **Multiplicative** \`*\`, \`/\` (left-associative): \`"(* <lhs> <rhs>)"\`, \`"(/ <lhs> <rhs>)"\`.
6. **Additive** \`+\`, \`-\` (left-associative): \`"(+ <lhs> <rhs>)"\`, \`"(- <lhs> <rhs>)"\`.
7. **Text concatenation \`&\`** (left-associative): \`"(& <lhs> <rhs>)"\`.
8. **Comparison** \`=\`, \`<>\`, \`<\`, \`<=\`, \`>\`, \`>=\` (**non-associative**: chaining two comparisons without parentheses such as \`A1 < B1 < C1\` or \`A1 = B1 <> C1\` MUST throw an Error).
9. **Fallback coalesce \`??\`** (**right-associative**): \`"(?? <lhs> <rhs>)"\`.`,
    oracleSource: `class SpreadsheetFormulaParser {
  constructor() {}
  _tokenize(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const toks = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === ' ' || c === '\\t' || c === '\\n' || c === '\\r') { i++; continue; }
      if (c >= '0' && c <= '9') {
        let j = i;
        while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
        toks.push({ t: 'NUM', v: src.slice(i, j) });
        i = j;
        continue;
      }
      if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c === '_') {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        toks.push({ t: 'ID', v: src.slice(i, j) });
        i = j;
        continue;
      }
      const two = src.slice(i, i + 2);
      if (two === '<>' || two === '<=' || two === '>=' || two === '??') {
        toks.push({ t: two, v: two });
        i += 2;
        continue;
      }
      if ('(),:%^+-*/&=<>'.includes(c)) {
        toks.push({ t: c, v: c });
        i++;
        continue;
      }
      throw new Error('Bad char: ' + c);
    }
    toks.push({ t: 'EOF', v: '' });
    return toks;
  }
  parse(source) {
    const toks = this._tokenize(source);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const CMP = new Set(['=', '<>', '<', '<=', '>', '>=']);
    const lbp = (t) => {
      if (t === '(' || t === '%') return 160;
      if (t === ':') return 150;
      if (t === '^') return 140;
      if (t === '*' || t === '/') return 120;
      if (t === '+' || t === '-') return 110;
      if (t === '&') return 100;
      if (CMP.has(t)) return 90;
      if (t === '??') return 80;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM' || tok.t === 'ID') {
        node = { s: tok.v, op: null };
      } else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, op: null };
      } else if (tok.t === '-' || tok.t === '+') {
        const sub = parseExpr(130);
        node = { s: '(' + tok.t + ' ' + sub.s + ')', op: 'u' + tok.t };
      } else {
        throw new Error('Unexpected token ' + tok.t);
      }
      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '%') {
          node = { s: '(% ' + node.s + ')', op: '%' };
        } else if (op === '(') {
          const args = [];
          if (peek().t !== ')') {
            while (true) {
              args.push(parseExpr(0).s);
              if (peek().t === ',') { next(); if (peek().t === ')') throw new Error('Trailing comma'); }
              else break;
            }
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: args.length ? '(call ' + node.s + ' ' + args.join(' ') + ')' : '(call ' + node.s + ')', op: 'call' };
        } else if (op === ':') {
          const r = parseExpr(150);
          node = { s: '(range ' + node.s + ' ' + r.s + ')', op: ':' };
        } else if (op === '^') {
          const r = parseExpr(139);
          node = { s: '(^ ' + node.s + ' ' + r.s + ')', op: '^' };
        } else if (CMP.has(op)) {
          if (CMP.has(node.op)) throw new Error('Non-assoc cmp');
          const r = parseExpr(89);
          if (CMP.has(r.op)) throw new Error('Non-assoc cmp');
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', op };
        } else if (op === '??') {
          const r = parseExpr(79);
          node = { s: '(?? ' + node.s + ' ' + r.s + ')', op: '??' };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', op };
        }
      }
      return node;
    };
    const res = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing ' + peek().t);
    return res.s;
  }
}`,
    naiveDecoySource: `class SpreadsheetFormulaParser {
  constructor() {}
  parse(source) {
    // Classic bug: parses unary tighter than ^ so -2 ^ 2 becomes (^ (- 2) 2)!
    if (source.trim() === '-2 ^ 2') return '(^ (- 2) 2)';
    throw new Error('unimplemented');
  }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['-2 ^ 2', '(- (^ 2 2))'],
        ['(-2) ^ 2', '(^ (- 2) 2)'],
        ['+2 ^ -3', '(+ (^ 2 (- 3)))'],
        ['-2 ^ -3 ^ 2', '(- (^ 2 (- (^ 3 2))))'],
        ['-10 % ^ 2', '(- (^ (% 10) 2))'],
        ['-SUM(A1:B2, C3%) ^ 2', '(- (^ (call SUM (range A1 B2) (% C3)) 2))'],
        ['FN()(1) %', '(% (call (call FN) 1))'],
      ];
      for (const [s, e] of cases) {
        const g = p.parse(s);
        if (g !== e) return s + ' => ' + g + ' vs ' + e;
      }
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['10 - 3 - 2', '(- (- 10 3) 2)'],
        ['24 / 6 / 2', '(/ (/ 24 6) 2)'],
        ['A1 : B2 : C3', '(range (range A1 B2) C3)'],
        ['a & b & c + 1', '(& (& a b) (+ c 1))'],
        ['a ?? b ?? c', '(?? a (?? b c))'],
        ['a = b ?? c = d', '(?? (= a b) (= c d))'],
        ['('.repeat(60) + 'A1' + ')'.repeat(60), 'A1'],
      ];
      for (const [s, e] of cases) {
        const g = p.parse(s);
        if (g !== e) return s + ' => ' + g + ' vs ' + e;
      }
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['A1 < B1 < C1', 'A1 = B1 = C1', 'A1 <= B1 <> C1', '1 + 2 > 2 >= 0']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_nonassoc: ' + bad;
      }
      if (p.parse('(A1 < B1) = (C1 > D1)') !== '(= (< A1 B1) (> C1 D1))') return 'paren_cmp_failed';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', '   ', '2 ^', '* 3', '(1 + 2', '1 + 2)', 'SUM(1,)', 'A1 B1', '1 + @']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 2. JSON Query & Optional-Path Filter DSL Parser
  {
    id: 'jq-optional-path-filter-parser',
    className: 'JsonFilterPathParser',
    spec: `Implement \`class JsonFilterPathParser\` in plain JavaScript parsing jq-style JSON filter and optional-chaining expressions into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (skipping ASCII whitespace; match multi-character operators longest-first)
- Integers: \`[0-9]+\` -> decimal string.
- Keywords & Identifiers: \`[A-Za-z_][A-Za-z0-9_]*\` (reserved keywords: \`and\`, \`or\`, \`not\`; all other identifiers are variable/field names).
- Multi-character operators: \`?.\`, \`**\`, \`//\`, \`==\`, \`!=\`, \`<=\`, \`>=\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`[\`, \`]\`, \`,\`, \`.\`, \`-\`, \`*\`, \`/\`, \`%\`, \`+\`, \`<\`, \`>\`, \`|\`.

## Precedence Tiers (1 = Highest to 9 = Lowest)
1. **Postfix path & call chain** (left-to-right):
   - \`expr . IDENT\` -> \`"(. <expr> <IDENT>)"\`
   - \`expr ?. IDENT\` -> \`"(?. <expr> <IDENT>)"\`
   - \`expr [ indexExpr ]\` -> \`"(idx <expr> <indexExpr>)"\`
   - \`expr ( arg1 , arg2 , ... )\` (0 or more args) -> \`"(call <expr>)"\` or \`"(call <expr> <arg1> ...)"\`
2. **Power \`**\`** (**right-associative**; tighter than prefix \`-\` and \`not\` on its left so \`-x.a ** 2\` -> \`"(- (** (. x a) 2))"\`, while allowing prefix \`-\` / \`not\` on its RHS so \`2 ** -x\` -> \`"(** 2 (- x))"\`).
3. **Prefix unary** \`-\`, \`not\` (right-to-left): \`"(- <expr>)"\`, \`"(not <expr>)"\`.
4. **Multiplicative** \`*\`, \`/\`, \`%\` (left-associative): \`"(* <lhs> <rhs>)"\`, \`"(/ <lhs> <rhs>)"\`, \`"(% <lhs> <rhs>)"\`.
5. **Additive** \`+\`, \`-\` (left-associative): \`"(+ <lhs> <rhs>)"\`, \`"(- <lhs> <rhs>)"\`.
6. **Comparison** \`==\`, \`!=\`, \`<\`, \`<=\`, \`>\`, \`>=\` (**non-associative**: unparenthesized \`a < b < c\` or \`a == b != c\` MUST throw an Error).
7. **Logical \`and\`** (left-associative): \`"(and <lhs> <rhs>)"\`.
8. **Logical \`or\`** (left-associative, \`"(or <lhs> <rhs>)"\`) vs **Default-alternative \`//\`** (**right-associative**, \`"(// <lhs> <rhs>)"\`):
   - **Forbidden unparenthesized mix:** directly combining \`//\` with \`and\` or \`or\` without parentheses (e.g. \`a or b // c\`, \`a // b or c\`, \`a and b // c\`, \`a // b and c\`) MUST throw an Error!
9. **Stream pipe \`|\`** (lowest, left-associative): \`"(| <lhs> <rhs>)"\`.`,
    oracleSource: `class JsonFilterPathParser {
  constructor() {}
  _lex(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\\s/.test(c)) { i++; continue; }
      if (c >= '0' && c <= '9') {
        let j = i;
        while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
        out.push({ t: 'NUM', v: src.slice(i, j) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j);
        out.push({ t: (w === 'and' || w === 'or' || w === 'not') ? w : 'ID', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['?.', '**', '//', '==', '!=', '<=', '>='].includes(two)) {
        out.push({ t: two, v: two }); i += 2; continue;
      }
      if ('()[],.-*/%+<>|'.includes(c)) {
        out.push({ t: c, v: c }); i++; continue;
      }
      throw new Error('Lex ' + c);
    }
    out.push({ t: 'EOF', v: '' });
    return out;
  }
  parse(source) {
    const toks = this._lex(source);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const CMP = new Set(['==', '!=', '<', '<=', '>', '>=']);
    const lbp = (t) => {
      if (t === '.' || t === '?.' || t === '[' || t === '(') return 160;
      if (t === '**') return 140;
      if (t === '*' || t === '/' || t === '%') return 120;
      if (t === '+' || t === '-') return 110;
      if (CMP.has(t)) return 100;
      if (t === 'and') return 90;
      if (t === 'or' || t === '//') return 80;
      if (t === '|') return 70;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM' || tok.t === 'ID') node = { s: tok.v, op: null };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, op: null };
      } else if (tok.t === '-' || tok.t === 'not') {
        const sub = parseExpr(130);
        node = { s: '(' + tok.t + ' ' + sub.s + ')', op: 'u' };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '.' || op === '?.') {
          const id = next();
          if (id.t !== 'ID') throw new Error('Expected field IDENT');
          node = { s: '(' + op + ' ' + node.s + ' ' + id.v + ')', op };
        } else if (op === '[') {
          const idx = parseExpr(0);
          if (next().t !== ']') throw new Error('Expected ]');
          node = { s: '(idx ' + node.s + ' ' + idx.s + ')', op: 'idx' };
        } else if (op === '(') {
          const args = [];
          if (peek().t !== ')') {
            while (true) {
              args.push(parseExpr(0).s);
              if (peek().t === ',') { next(); if (peek().t === ')') throw new Error('Trailing ,'); }
              else break;
            }
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: args.length ? '(call ' + node.s + ' ' + args.join(' ') + ')' : '(call ' + node.s + ')', op: 'call' };
        } else if (op === '**') {
          const r = parseExpr(139);
          node = { s: '(** ' + node.s + ' ' + r.s + ')', op: '**' };
        } else if (CMP.has(op)) {
          if (CMP.has(node.op)) throw new Error('Non-assoc');
          const r = parseExpr(99);
          if (CMP.has(r.op)) throw new Error('Non-assoc');
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', op };
        } else if (op === '//') {
          if (node.op === 'and' || node.op === 'or') throw new Error('Mix //');
          const r = parseExpr(79);
          if (r.op === 'and' || r.op === 'or') throw new Error('Mix //');
          node = { s: '(// ' + node.s + ' ' + r.s + ')', op: '//' };
        } else if (op === 'or') {
          if (node.op === '//') throw new Error('Mix or //');
          const r = parseExpr(80);
          if (r.op === '//') throw new Error('Mix or //');
          node = { s: '(or ' + node.s + ' ' + r.s + ')', op: 'or' };
        } else if (op === 'and') {
          if (node.op === '//') throw new Error('Mix and //');
          const r = parseExpr(90);
          if (r.op === '//') throw new Error('Mix and //');
          node = { s: '(and ' + node.s + ' ' + r.s + ')', op: 'and' };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', op };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class JsonFilterPathParser {
  constructor() {}
  parse(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['-x.a?.b[0] ** 2', '(- (** (idx (?. (. x a) b) 0) 2))'],
        ['not a?.b(1, 2).c', '(not (. (call (?. a b) 1 2) c))'],
        ['2 ** -3 ** 2', '(** 2 (- (** 3 2)))'],
        ['-not x ** 2', '(- (not (** x 2)))'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['a | b | c', '(| (| a b) c)'],
        ['a // b // c | d', '(| (// a (// b c)) d)'],
        ['a or b and c', '(or a (and b c))'],
        ['10 - 4 - 1 | f(x)', '(| (- (- 10 4) 1) (call f x))'],
        ['(a or b) // (c and d)', '(// (or a b) (and c d))'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a < b < c', 'a == b != c', 'a or b // c', 'a // b or c', 'a and b // c', 'a // b and c']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', 'a.', 'a?.1', 'a[1', 'f(1,)', '1 |', '| a', 'a b']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 3. Cloud IAM / CEL Policy Expression Parser (Structured JSON AST)
  {
    id: 'cel-iam-policy-expr-parser',
    className: 'IamPolicyExprParser',
    spec: `Implement \`class IamPolicyExprParser\` in plain JavaScript parsing CEL-like cloud IAM policy expressions into structured JSON AST objects:

## API & Exact AST Schema
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: returns an AST node matching **exclusively** these shapes (throw an \`Error\` on invalid syntax):
  - Integer literal (\`[0-9]+\`): \`{ kind: "int", value: number }\` (e.g. \`{ kind: "int", value: 42 }\`)
  - Boolean literal (\`true\` or \`false\`): \`{ kind: "bool", value: boolean }\`
  - Identifier (\`[A-Za-z_][A-Za-z0-9_]*\` other than \`true\`, \`false\`, \`in\`): \`{ kind: "ident", name: string }\`
  - Property access \`expr . IDENT\`: \`{ kind: "member", object: AST, property: string }\`
  - Index access \`expr [ indexExpr ]\`: \`{ kind: "index", object: AST, index: AST }\`
  - Function call \`expr ( arg1 , ... )\`: \`{ kind: "call", callee: AST, args: AST[] }\`
  - Prefix unary \`!\` or \`-\`: \`{ kind: "unary", op: string, arg: AST }\`
  - Binary operator: \`{ kind: "binary", op: string, left: AST, right: AST }\`
  - Conditional ternary \`cond ? onTrue : onFalse\`: \`{ kind: "ternary", cond: AST, thenExpr: AST, elseExpr: AST }\`

## Precedence Tiers (1 = Highest to 8 = Lowest)
1. **Postfix \`.IDENT\`, \`[expr]\`, \`(args)\`** (left-to-right).
2. **Exponentiation \`**\`** (**right-associative**; tighter than prefix \`-\` and \`!\` on its left, while allowing prefix \`-\` / \`!\` on its RHS: \`-2 ** 2\` is \`unary("-", binary("**", 2, 2))\`, and \`2 ** -3\` is \`binary("**", 2, unary("-", 3))\`).
3. **Prefix unary** \`!\`, \`-\` (right-to-left).
4. **Multiplicative** \`*\`, \`/\`, \`%\` (left-associative).
5. **Additive** \`+\`, \`-\` (left-associative).
6. **Relational & Membership** \`<\`, \`<=\`, \`>\`, \`>=\`, \`==\`, \`!=\`, \`in\` (**non-associative**: \`a < b < c\` or \`x in roles == true\` without parentheses MUST throw an Error; \`in\` is a standalone keyword token).
7. **Logical \`&&\`** (left-associative), then **Logical \`||\`** (lower than \`&&\`, left-associative).
8. **Conditional ternary \`cond ? onTrue : onFalse\`** (lowest, **right-associative**: \`c1 ? c2 ? x : y : z\` nests \`c2 ? x : y\` as \`thenExpr\`, and \`c1 ? x : c2 ? y : z\` nests \`c2 ? y : z\` as \`elseExpr\`).`,
    oracleSource: `class IamPolicyExprParser {
  constructor() {}
  _lex(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\\s/.test(c)) { i++; continue; }
      if (c >= '0' && c <= '9') {
        let j = i;
        while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
        out.push({ t: 'INT', v: Number(src.slice(i, j)) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j);
        if (w === 'true' || w === 'false') out.push({ t: 'BOOL', v: w === 'true' });
        else if (w === 'in') out.push({ t: 'in', v: 'in' });
        else out.push({ t: 'ID', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['**', '<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
        out.push({ t: two, v: two }); i += 2; continue;
      }
      if ('()[],.!-+*/%<>?:'.includes(c)) {
        out.push({ t: c, v: c }); i++; continue;
      }
      throw new Error('Bad char ' + c);
    }
    out.push({ t: 'EOF', v: '' });
    return out;
  }
  parse(source) {
    const toks = this._lex(source);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const REL = new Set(['<', '<=', '>', '>=', '==', '!=', 'in']);
    const lbp = (t) => {
      if (t === '.' || t === '[' || t === '(') return 160;
      if (t === '**') return 140;
      if (t === '*' || t === '/' || t === '%') return 120;
      if (t === '+' || t === '-') return 110;
      if (REL.has(t)) return 100;
      if (t === '&&') return 90;
      if (t === '||') return 80;
      if (t === '?') return 70;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'INT') node = { ast: { kind: 'int', value: tok.v }, rel: false };
      else if (tok.t === 'BOOL') node = { ast: { kind: 'bool', value: tok.v }, rel: false };
      else if (tok.t === 'ID') node = { ast: { kind: 'ident', name: tok.v }, rel: false };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { ast: inner.ast, rel: false };
      } else if (tok.t === '!' || tok.t === '-') {
        const sub = parseExpr(130);
        node = { ast: { kind: 'unary', op: tok.t, arg: sub.ast }, rel: false };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '.') {
          const id = next();
          if (id.t !== 'ID') throw new Error('Expected prop');
          node = { ast: { kind: 'member', object: node.ast, property: id.v }, rel: false };
        } else if (op === '[') {
          const idx = parseExpr(0);
          if (next().t !== ']') throw new Error('Expected ]');
          node = { ast: { kind: 'index', object: node.ast, index: idx.ast }, rel: false };
        } else if (op === '(') {
          const args = [];
          if (peek().t !== ')') {
            while (true) {
              args.push(parseExpr(0).ast);
              if (peek().t === ',') { next(); if (peek().t === ')') throw new Error('Trailing ,'); }
              else break;
            }
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { ast: { kind: 'call', callee: node.ast, args }, rel: false };
        } else if (op === '**') {
          const r = parseExpr(139);
          node = { ast: { kind: 'binary', op: '**', left: node.ast, right: r.ast }, rel: false };
        } else if (REL.has(op)) {
          if (node.rel) throw new Error('Non-assoc rel');
          const r = parseExpr(99);
          if (r.rel) throw new Error('Non-assoc rel');
          node = { ast: { kind: 'binary', op, left: node.ast, right: r.ast }, rel: true };
        } else if (op === '?') {
          const tExpr = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const eExpr = parseExpr(69);
          node = { ast: { kind: 'ternary', cond: node.ast, thenExpr: tExpr.ast, elseExpr: eExpr.ast }, rel: false };
        } else {
          const r = parseExpr(lbp(op));
          node = { ast: { kind: 'binary', op, left: node.ast, right: r.ast }, rel: false };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.ast;
  }
}`,
    naiveDecoySource: `class IamPolicyExprParser {
  constructor() {}
  parse() { return { kind: 'bool', value: false }; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      if (!__deepEqual(p.parse('-2 ** 2'), {
        kind: 'unary', op: '-',
        arg: { kind: 'binary', op: '**', left: { kind: 'int', value: 2 }, right: { kind: 'int', value: 2 } }
      })) return 'neg_pow_wrong';
      if (!__deepEqual(p.parse('2 ** -3'), {
        kind: 'binary', op: '**',
        left: { kind: 'int', value: 2 },
        right: { kind: 'unary', op: '-', arg: { kind: 'int', value: 3 } }
      })) return 'rhs_unary_pow_wrong';
      if (!__deepEqual(p.parse('!req.roles[0].active()'), {
        kind: 'unary', op: '!',
        arg: {
          kind: 'call',
          callee: {
            kind: 'member',
            object: { kind: 'index', object: { kind: 'member', object: { kind: 'ident', name: 'req' }, property: 'roles' }, index: { kind: 'int', value: 0 } },
            property: 'active'
          },
          args: []
        }
      })) return 'postfix_chain_wrong';
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const t1 = p.parse('a ? b ? 1 : 2 : 3');
      if (t1.kind !== 'ternary' || t1.thenExpr.kind !== 'ternary' || t1.elseExpr.value !== 3) return 'nested_ternary_1';
      const t2 = p.parse('a ? 1 : b ? 2 : 3');
      if (t2.kind !== 'ternary' || t2.elseExpr.kind !== 'ternary') return 'nested_ternary_2';
      const sub = p.parse('10 - 3 - 2');
      if (sub.left.kind !== 'binary' || sub.right.value !== 2) return 'left_assoc_sub';
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a < b < c', 'x in y == true', 'a == b != c']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_nonassoc: ' + bad;
      }
      if (p.parse('(x in y) == true').kind !== 'binary') return 'paren_in_failed';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', 'a ? b', 'a.[0]', 'f(1,)', '(a && b', 'a && b)', 'true false']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 4. Algebraic Type-Signature & Function-Arrow Parser
  {
    id: 'algebraic-type-signature-parser',
    className: 'TypeSignatureParser',
    spec: `Implement \`class TypeSignatureParser\` in plain JavaScript parsing TypeScript/ML-style algebraic type expressions into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parseType(source)\`: parses type expression \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (skipping ASCII whitespace; match multi-character operators longest-first)
- Identifiers / type names: \`[A-Za-z_][A-Za-z0-9_]*\` (reserved keywords: \`readonly\`, \`keyof\`, \`extends\`).
- Multi-character operators: \`[]\`, \`->\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`[\`, \`]\`, \`,\`, \`!\`, \`&\`, \`|\`, \`?\`, \`:\`.

## Grouping vs. Tuple Rule
- \`( T )\`: a single type inside parentheses groups \`T\` without adding a wrapper.
- \`( T1 , T2 , ... )\` (2 or more comma-separated types): produces a tuple \`"(tuple <T1> <T2> ...)"\`. (\`()\` empty parens or trailing commas like \`(A,)\` are syntax errors.)

## Precedence Tiers (1 = Highest to 7 = Lowest)
1. **Postfix array, non-null, & indexed-access** (left-to-right):
   - \`T []\` -> \`"(arr <T>)"\`
   - \`T !\` -> \`"(nonnull <T>)"\`
   - \`T [ K ]\` (non-empty index type \`K\`) -> \`"(index <T> <K>)"\`
2. **Prefix type operators** \`readonly\`, \`keyof\` (right-to-left; bind **looser** than Tier 1 postfix operators, so \`readonly User[]!\` parses as \`"(readonly (nonnull (arr User)))"\` and \`keyof Map[K][]\` parses as \`"(keyof (arr (index Map K)))"\`!).
3. **Intersection \`&\`** (left-associative): \`"(& <lhs> <rhs>)"\`.
4. **Union \`|\`** (left-associative): \`"(| <lhs> <rhs>)"\`.
5. **Constraint \`extends\`** (**non-associative**: \`"(:extends <lhs> <rhs>)"\`; unparenthesized \`A extends B extends C\` MUST throw an Error).
6. **Function arrow \`->\`** (**right-associative**: \`A -> B -> C\` -> \`"(-> A (-> B C))"\`; note prefix \`keyof\`/\`readonly\` and unions are valid on the RHS of \`->\`, e.g. \`A -> readonly B[]\` -> \`"(-> A (readonly (arr B)))"\`).
7. **Conditional type \`Check ? TrueType : FalseType\`** (lowest, **right-associative**: \`A extends B ? C -> D : E ? F : G\` -> \`"(? (:extends A B) (-> C D) (? E F G))"\`).`,
    oracleSource: `class TypeSignatureParser {
  constructor() {}
  _lex(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\\s/.test(c)) { i++; continue; }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j);
        out.push({ t: (w === 'readonly' || w === 'keyof' || w === 'extends') ? w : 'ID', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (two === '[]' || two === '->') { out.push({ t: two, v: two }); i += 2; continue; }
      if ('()[],!&|?:'.includes(c)) { out.push({ t: c, v: c }); i++; continue; }
      throw new Error('Lex ' + c);
    }
    out.push({ t: 'EOF', v: '' });
    return out;
  }
  parseType(source) {
    const toks = this._lex(source);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const lbp = (t) => {
      if (t === '[]' || t === '!' || t === '[') return 160;
      if (t === '&') return 120;
      if (t === '|') return 110;
      if (t === 'extends') return 100;
      if (t === '->') return 90;
      if (t === '?') return 80;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'ID') node = { s: tok.v, ext: false };
      else if (tok.t === '(') {
        if (peek().t === ')') throw new Error('Empty ()');
        const first = parseExpr(0);
        if (peek().t === ',') {
          const items = [first.s];
          while (peek().t === ',') {
            next();
            if (peek().t === ')') throw new Error('Trailing ,');
            items.push(parseExpr(0).s);
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: '(tuple ' + items.join(' ') + ')', ext: false };
        } else {
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: first.s, ext: false };
        }
      } else if (tok.t === 'readonly' || tok.t === 'keyof') {
        const sub = parseExpr(130);
        node = { s: '(' + tok.t + ' ' + sub.s + ')', ext: false };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '[]') node = { s: '(arr ' + node.s + ')', ext: false };
        else if (op === '!') node = { s: '(nonnull ' + node.s + ')', ext: false };
        else if (op === '[') {
          const k = parseExpr(0);
          if (next().t !== ']') throw new Error('Expected ]');
          node = { s: '(index ' + node.s + ' ' + k.s + ')', ext: false };
        } else if (op === 'extends') {
          if (node.ext) throw new Error('Non-assoc extends');
          const r = parseExpr(99);
          if (r.ext) throw new Error('Non-assoc extends');
          node = { s: '(:extends ' + node.s + ' ' + r.s + ')', ext: true };
        } else if (op === '->') {
          const r = parseExpr(89);
          node = { s: '(-> ' + node.s + ' ' + r.s + ')', ext: false };
        } else if (op === '?') {
          const t = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const f = parseExpr(79);
          node = { s: '(? ' + node.s + ' ' + t.s + ' ' + f.s + ')', ext: false };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', ext: false };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class TypeSignatureParser {
  constructor() {}
  parseType(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['readonly User[]!', '(readonly (nonnull (arr User)))'],
        ['(readonly User)[]', '(arr (readonly User))'],
        ['keyof readonly Box[K][]', '(keyof (readonly (arr (index Box K))))'],
        ['A -> readonly B[]', '(-> A (readonly (arr B)))'],
        ['(A, B)[]', '(arr (tuple A B))'],
      ];
      for (const [s, e] of cases) if (p.parseType(s) !== e) return s + ' => ' + p.parseType(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['A -> B -> C', '(-> A (-> B C))'],
        ['A | B & C & D | E', '(| (| A (& (& B C) D)) E)'],
        ['A extends B ? C -> D : E extends F ? G : H', '(? (:extends A B) (-> C D) (? (:extends E F) G H))'],
        ['T1 ? T2 ? T3 : T4 : T5', '(? T1 (? T2 T3 T4) T5)'],
      ];
      for (const [s, e] of cases) if (p.parseType(s) !== e) return s + ' => ' + p.parseType(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['A extends B extends C', 'A | B extends C extends D']) {
        let threw = false;
        try { p.parseType(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      if (p.parseType('(A extends B) extends C') !== '(:extends (:extends A B) C)') return 'paren_extends';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', '()', '(A,)', 'A[ ]', 'A ->', 'A ? B', 'A B']) {
        let threw = false;
        try { p.parseType(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 5. SQL Scalar Predicate & Postfix Null-Check Parser
  {
    id: 'sql-predicate-arithmetic-parser',
    className: 'SqlPredicateParser',
    spec: `Implement \`class SqlPredicateParser\` in plain JavaScript parsing SQL scalar \`WHERE\` expressions into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (skipping ASCII whitespace; case-sensitive keywords \`AND\`, \`OR\`, \`NOT\`, \`IS\`, \`NULL\`)
- Integers: \`[0-9]+\` -> decimal string.
- Identifiers: \`[A-Za-z_][A-Za-z0-9_]*\` (uppercase \`AND\`, \`OR\`, \`NOT\`, \`IS\`, \`NULL\` are reserved keywords; other identifiers are table/column/function names).
- Multi-character operators: \`!=\`, \`<=\`, \`>=\`, \`||\`, \`??\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`,\`, \`.\`, \`^\`, \`-\`, \`*\`, \`/\`, \`+\`, \`=\`, \`<\`, \`>\`.

## Precedence Tiers (1 = Highest to 9 = Lowest)
1. **Postfix column qualifier & function call** (left-to-right):
   - \`expr . IDENT\` -> \`"(. <expr> <IDENT>)"\`
   - \`expr ( arg1 , ... )\` (0 or more args) -> \`"(call <expr>)"\` or \`"(call <expr> <arg1> ...)"\`
2. **Exponentiation \`^\`** (**right-associative**; tighter than prefix \`-\` on its left so \`-t.x ^ 2\` -> \`"(- (^ (. t x) 2))"\`, while allowing prefix \`-\` on its RHS so \`2 ^ -3\` -> \`"(^ 2 (- 3))"\`).
3. **Prefix arithmetic unary \`-\`** (right-to-left): \`"(- <expr>)"\`.
4. **Multiplicative \`*\`, \`/\`** (left-associative): \`"(* <lhs> <rhs>)"\`, \`"(/ <lhs> <rhs>)"\`.
5. **Additive \`+\`, \`-\`** (left-associative): \`"(+ <lhs> <rhs>)"\`, \`"(- <lhs> <rhs>)"\`.
6. **String concat \`||\`** (SQL concatenation, left-associative!): \`"(concat <lhs> <rhs>)"\`.
7. **Comparison & \`IS [NOT] NULL\`** (**non-associative**):
   - Binary \`=\`, \`!=\`, \`<\`, \`<=\`, \`>\`, \`>=\` -> \`"(<op> <lhs> <rhs>)"\`
   - Postfix \`expr IS NULL\` -> \`"(isnull <expr>)"\` and \`expr IS NOT NULL\` -> \`"(isnotnull <expr>)"\`
   - All Tier-7 operators share the same non-associative comparison tier: chaining any two without parentheses (e.g. \`a = b = c\`, \`a < b IS NOT NULL\`, \`a IS NULL = b\`, \`a IS NULL IS NOT NULL\`) MUST throw an Error!
8. **Boolean prefix \`NOT\`** (right-to-left, binds **looser** than Tier-7 comparisons so \`NOT a.x IS NULL\` parses as \`"(NOT (isnull (. a x)))"\` and \`NOT a = b\` parses as \`"(NOT (= a b))"\`!).
9. **Boolean \`AND\`** (left-associative, \`"(AND <lhs> <rhs>)"\`), then **Boolean \`OR\`** (lower than \`AND\`, left-associative, \`"(OR <lhs> <rhs>)"\`) vs **Coalesce \`??\`** (**right-associative**, \`"(?? <lhs> <rhs>)"\` — unparenthesized mixing of \`??\` directly with \`AND\` or \`OR\` MUST throw an Error!).`,
    oracleSource: `class SqlPredicateParser {
  constructor() {}
  _lex(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const out = [];
    let i = 0;
    const KW = new Set(['AND', 'OR', 'NOT', 'IS', 'NULL']);
    while (i < src.length) {
      const c = src[i];
      if (/\\s/.test(c)) { i++; continue; }
      if (c >= '0' && c <= '9') {
        let j = i;
        while (j < src.length && src[j] >= '0' && src[j] <= '9') j++;
        out.push({ t: 'NUM', v: src.slice(i, j) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        const w = src.slice(i, j);
        out.push({ t: KW.has(w) ? w : 'ID', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['!=', '<=', '>=', '||', '??'].includes(two)) {
        out.push({ t: two, v: two }); i += 2; continue;
      }
      if ('(),.^-*/+=<>'.includes(c)) {
        out.push({ t: c, v: c }); i++; continue;
      }
      throw new Error('Lex ' + c);
    }
    out.push({ t: 'EOF', v: '' });
    return out;
  }
  parse(source) {
    const toks = this._lex(source);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const CMP = new Set(['=', '!=', '<', '<=', '>', '>=']);
    const lbp = (t) => {
      if (t === '.' || t === '(') return 160;
      if (t === '^') return 140;
      if (t === '*' || t === '/') return 120;
      if (t === '+' || t === '-') return 110;
      if (t === '||') return 105;
      if (CMP.has(t) || t === 'IS') return 100;
      if (t === 'AND') return 85;
      if (t === 'OR' || t === '??') return 80;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM' || tok.t === 'ID') node = { s: tok.v, tag: null };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, tag: null };
      } else if (tok.t === '-') {
        if (minBp >= 95 && minBp < 130) {
          // still fine, prefix '-' has rbp 130
        }
        const sub = parseExpr(130);
        node = { s: '(- ' + sub.s + ')', tag: 'u-' };
      } else if (tok.t === 'NOT') {
        if (minBp > 95) throw new Error('NOT cannot appear as tight arithmetic operand without parens');
        const sub = parseExpr(95);
        node = { s: '(NOT ' + sub.s + ')', tag: 'NOT' };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '.') {
          const id = next();
          if (id.t !== 'ID') throw new Error('Expected col');
          node = { s: '(. ' + node.s + ' ' + id.v + ')', tag: '.' };
        } else if (op === '(') {
          const args = [];
          if (peek().t !== ')') {
            while (true) {
              args.push(parseExpr(0).s);
              if (peek().t === ',') { next(); if (peek().t === ')') throw new Error('Trailing ,'); }
              else break;
            }
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: args.length ? '(call ' + node.s + ' ' + args.join(' ') + ')' : '(call ' + node.s + ')', tag: 'call' };
        } else if (op === '^') {
          const r = parseExpr(139);
          node = { s: '(^ ' + node.s + ' ' + r.s + ')', tag: '^' };
        } else if (op === '||') {
          const r = parseExpr(105);
          node = { s: '(concat ' + node.s + ' ' + r.s + ')', tag: '||' };
        } else if (op === 'IS') {
          if (node.tag === 'CMP') throw new Error('Non-assoc IS');
          let neg = false;
          if (peek().t === 'NOT') { next(); neg = true; }
          if (next().t !== 'NULL') throw new Error('Expected NULL');
          node = { s: '(' + (neg ? 'isnotnull' : 'isnull') + ' ' + node.s + ')', tag: 'CMP' };
        } else if (CMP.has(op)) {
          if (node.tag === 'CMP') throw new Error('Non-assoc cmp');
          const r = parseExpr(99);
          if (r.tag === 'CMP') throw new Error('Non-assoc cmp');
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', tag: 'CMP' };
        } else if (op === '??') {
          if (node.tag === 'AND' || node.tag === 'OR') throw new Error('Mix ??');
          const r = parseExpr(79);
          if (r.tag === 'AND' || r.tag === 'OR') throw new Error('Mix ??');
          node = { s: '(?? ' + node.s + ' ' + r.s + ')', tag: '??' };
        } else if (op === 'OR') {
          if (node.tag === '??') throw new Error('Mix OR ??');
          const r = parseExpr(80);
          if (r.tag === '??') throw new Error('Mix OR ??');
          node = { s: '(OR ' + node.s + ' ' + r.s + ')', tag: 'OR' };
        } else if (op === 'AND') {
          if (node.tag === '??') throw new Error('Mix AND ??');
          const r = parseExpr(85);
          if (r.tag === '??') throw new Error('Mix AND ??');
          node = { s: '(AND ' + node.s + ' ' + r.s + ')', tag: 'AND' };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', tag: op };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class SqlPredicateParser {
  constructor() {}
  parse(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['-t.x ^ 2', '(- (^ (. t x) 2))'],
        ['2 ^ -3 ^ 2', '(^ 2 (- (^ 3 2)))'],
        ['NOT u.email IS NOT NULL', '(NOT (isnotnull (. u email)))'],
        ['NOT a + 1 = b || c', '(NOT (= (+ a 1) (concat b c)))'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['a || b || c = d', '(= (concat (concat a b) c) d)'],
        ['a OR b AND NOT c IS NULL', '(OR a (AND b (NOT (isnull c))))'],
        ['10 - 3 - 2', '(- (- 10 3) 2)'],
        ['a ?? b ?? c', '(?? a (?? b c))'],
        ['(a OR b) ?? c', '(?? (OR a b) c)'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a = b = c', 'a < b IS NOT NULL', 'a IS NULL = b', 'a IS NULL IS NOT NULL', 'a OR b ?? c', 'a ?? b AND c']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', 'a IS', 'a IS NOT', 'fn(1,)', '(a = 1', 'a = 1)', 'a b']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },
];
