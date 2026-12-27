export const TASKS_PART2 = [
  // 6. Bitwise, Shift & Nullish-Coalesce Config Expression Parser (Structured JSON AST)
  {
    id: 'bitwise-shift-coalesce-evaluator',
    className: 'BitwiseConfigParser',
    spec: `Implement \`class BitwiseConfigParser\` in plain JavaScript parsing bitwise/config expressions into structured JSON AST objects:

## API & Exact AST Schema
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: returns an AST node matching **exclusively** these shapes (throw an \`Error\` on invalid syntax):
  - Integer (\`[0-9]+\`): \`{ type: "num", val: number }\`
  - Identifier (\`[A-Za-z_][A-Za-z0-9_]*\`): \`{ type: "var", id: string }\`
  - Member \`expr . IDENT\`: \`{ type: "prop", target: AST, key: string }\`
  - Index \`expr [ indexExpr ]\`: \`{ type: "sub", target: AST, index: AST }\`
  - Prefix unary \`-\`, \`~\`, \`!\`: \`{ type: "un", op: string, expr: AST }\`
  - Binary operator: \`{ type: "bin", op: string, lhs: AST, rhs: AST }\`
  - Ternary \`c ? t : f\`: \`{ type: "cond", test: AST, consequent: AST, alternate: AST }\`

## Tokens (longest multi-char match first, skipping ASCII whitespace)
- Multi-character operators: \`**\`, \`<<\`, \`>>\`, \`==\`, \`!=\`, \`&&\`, \`||\`, \`??\`.
- Single-character operators/punctuation: \`(\`, \`)\`, \`[\`, \`]\`, \`.\`, \`-\`, \`~\`, \`!\`, \`*\`, \`/\`, \`%\`, \`+\`, \`&\`, \`^\`, \`|\`, \`<\`, \`>\`, \`?\`, \`:\`.

## Precedence Tiers (1 = Highest to 12 = Lowest)
1. **Postfix \`.IDENT\` and \`[expr]\`** (left-to-right).
2. **Exponentiation \`**\`** (**right-associative**; tighter than prefix \`-\`, \`~\`, \`!\` on its left so \`-2 ** 2\` is \`un("-", bin("**", 2, 2))\`, while allowing prefix unary on its RHS so \`2 ** -3\` is \`bin("**", 2, un("-", 3))\`).
3. **Prefix unary** \`-\`, \`~\`, \`!\` (right-to-left).
4. **Multiplicative** \`*\`, \`/\`, \`%\` (left-associative).
5. **Additive** \`+\`, \`-\` (left-associative).
6. **Bitwise shift** \`<<\`, \`>>\` (left-associative).
7. **Bitwise AND \`&\`** (left-associative).
8. **Bitwise XOR \`^\`** (left-associative; note \`^\` is bitwise XOR while \`**\` is exponentiation!).
9. **Bitwise OR \`|\`** (left-associative).
10. **Comparison** \`==\`, \`!=\`, \`<\`, \`>\` (**non-associative**: \`a < b < c\` or \`a == b != c\` MUST throw an Error).
11. **Logical \`&&\`** (left-associative), then **Logical \`||\`** (lower than \`&&\`, left-associative) vs **Nullish coalesce \`??\`** (**right-associative**; unparenthesized mixing of \`??\` directly with \`&&\` or \`||\` MUST throw an Error!).
12. **Conditional ternary \`c ? t : f\`** (lowest, **right-associative**).`,
    oracleSource: `class BitwiseConfigParser {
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
        out.push({ t: 'NUM', v: Number(src.slice(i, j)) });
        i = j; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        let j = i;
        while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
        out.push({ t: 'ID', v: src.slice(i, j) });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['**', '<<', '>>', '==', '!=', '&&', '||', '??'].includes(two)) {
        out.push({ t: two, v: two }); i += 2; continue;
      }
      if ('()[].-~!*/%+&^|<>?:'.includes(c)) {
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
    const CMP = new Set(['==', '!=', '<', '>']);
    const lbp = (t) => {
      if (t === '.' || t === '[') return 170;
      if (t === '**') return 150;
      if (t === '*' || t === '/' || t === '%') return 130;
      if (t === '+' || t === '-') return 120;
      if (t === '<<' || t === '>>') return 115;
      if (t === '&') return 110;
      if (t === '^') return 105;
      if (t === '|') return 100;
      if (CMP.has(t)) return 95;
      if (t === '&&') return 90;
      if (t === '||' || t === '??') return 85;
      if (t === '?') return 70;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM') node = { ast: { type: 'num', val: tok.v }, tag: null };
      else if (tok.t === 'ID') node = { ast: { type: 'var', id: tok.v }, tag: null };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { ast: inner.ast, tag: null };
      } else if (tok.t === '-' || tok.t === '~' || tok.t === '!') {
        const sub = parseExpr(140);
        node = { ast: { type: 'un', op: tok.t, expr: sub.ast }, tag: 'u' };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '.') {
          const id = next();
          if (id.t !== 'ID') throw new Error('Expected prop');
          node = { ast: { type: 'prop', target: node.ast, key: id.v }, tag: '.' };
        } else if (op === '[') {
          const idx = parseExpr(0);
          if (next().t !== ']') throw new Error('Expected ]');
          node = { ast: { type: 'sub', target: node.ast, index: idx.ast }, tag: '[' };
        } else if (op === '**') {
          const r = parseExpr(149);
          node = { ast: { type: 'bin', op: '**', lhs: node.ast, rhs: r.ast }, tag: '**' };
        } else if (CMP.has(op)) {
          if (node.tag === 'CMP') throw new Error('Non-assoc');
          const r = parseExpr(94);
          if (r.tag === 'CMP') throw new Error('Non-assoc');
          node = { ast: { type: 'bin', op, lhs: node.ast, rhs: r.ast }, tag: 'CMP' };
        } else if (op === '??') {
          if (node.tag === '&&' || node.tag === '||') throw new Error('Mix ??');
          const r = parseExpr(84);
          if (r.tag === '&&' || r.tag === '||') throw new Error('Mix ??');
          node = { ast: { type: 'bin', op: '??', lhs: node.ast, rhs: r.ast }, tag: '??' };
        } else if (op === '||') {
          if (node.tag === '??') throw new Error('Mix || ??');
          const r = parseExpr(85);
          if (r.tag === '??') throw new Error('Mix || ??');
          node = { ast: { type: 'bin', op: '||', lhs: node.ast, rhs: r.ast }, tag: '||' };
        } else if (op === '&&') {
          if (node.tag === '??') throw new Error('Mix && ??');
          const r = parseExpr(90);
          if (r.tag === '??') throw new Error('Mix && ??');
          node = { ast: { type: 'bin', op: '&&', lhs: node.ast, rhs: r.ast }, tag: '&&' };
        } else if (op === '?') {
          const csq = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const alt = parseExpr(69);
          node = { ast: { type: 'cond', test: node.ast, consequent: csq.ast, alternate: alt.ast }, tag: '?' };
        } else {
          const r = parseExpr(lbp(op));
          node = { ast: { type: 'bin', op, lhs: node.ast, rhs: r.ast }, tag: op };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.ast;
  }
}`,
    naiveDecoySource: `class BitwiseConfigParser {
  constructor() {}
  parse() { return { type: 'num', val: 0 }; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      if (!__deepEqual(p.parse('~cfg.mask[0] ** 2'), {
        type: 'un', op: '~',
        expr: {
          type: 'bin', op: '**',
          lhs: { type: 'sub', target: { type: 'prop', target: { type: 'var', id: 'cfg' }, key: 'mask' }, index: { type: 'num', val: 0 } },
          rhs: { type: 'num', val: 2 }
        }
      })) return 'tilde_pow_wrong';
      if (!__deepEqual(p.parse('2 ** -3'), {
        type: 'bin', op: '**', lhs: { type: 'num', val: 2 }, rhs: { type: 'un', op: '-', expr: { type: 'num', val: 3 } }
      })) return 'rhs_unary_wrong';
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      // Verify | < ^ < & < << < +
      const b = p.parse('a | b ^ c & d << 1 + 2');
      if (b.op !== '|' || b.rhs.op !== '^' || b.rhs.rhs.op !== '&' || b.rhs.rhs.rhs.op !== '<<') return 'bitwise_tiers';
      const nc = p.parse('a ?? b ?? c');
      if (nc.op !== '??' || nc.rhs.op !== '??') return 'coalesce_right_assoc';
      const tr = p.parse('a ? b ? 1 : 2 : 3');
      if (tr.type !== 'cond' || tr.consequent.type !== 'cond') return 'ternary_nest';
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a < b < c', 'a == b != c', 'a || b ?? c', 'a ?? b || c', 'a && b ?? c', 'a ?? b && c']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      if (p.parse('(a || b) ?? c').op !== '??') return 'paren_coalesce';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', '1 <<', 'a[0', 'a ? 1', '(1 + 2', '1 + 2)', 'x y']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 7. Propositional Modal & Linear Temporal Logic (LTL) Formula Parser
  {
    id: 'modal-temporal-logic-parser',
    className: 'ModalLogicFormulaParser',
    spec: `Implement \`class ModalLogicFormulaParser\` in plain JavaScript parsing modal and linear temporal logic (LTL) formulas into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (longest multi-character operator first, skipping ASCII whitespace)
- Propositional identifiers: \`[a-z_][a-z0-9_]*\` (lowercase! Uppercase \`U\` and \`W\` are reserved binary temporal operators).
- Multi-character operators: \`<->\`, \`->\`, \`[]\`, \`<>\`.
- Single-character operators/punctuation: \`(\`, \`)\`, \`'\`, \`~\`, \`U\`, \`W\`, \`&\`, \`|\`, \`?\`, \`:\`.

## Precedence Tiers (1 = Highest to 8 = Lowest)
1. **Postfix next-step prime \`'\`** (left-to-right): \`expr '\` -> \`"(X <expr>)"\` (e.g. \`p''\` -> \`"(X (X p))"\`).
2. **Prefix modal & negation operators** \`[]\` (globally), \`<>\` (eventually), \`~\` (not) (right-to-left; bind **looser** than postfix \`'\` so \`~ [] <> p'\` parses as \`"(~ (G (F (X p))))"\`!):
   - \`[] expr\` -> \`"(G <expr>)"\`
   - \`<> expr\` -> \`"(F <expr>)"\`
   - \`~ expr\` -> \`"(~ <expr>)"\`
3. **Temporal binary \`U\` (until) and \`W\` (weak-until)** (**right-associative**; e.g. \`p U ~q U r\` -> \`"(U p (U (~ q) r))"\` and \`p U q W r\` -> \`"(U p (W q r))"\`).
4. **Conjunction \`&\`** (left-associative): \`"(& <lhs> <rhs>)"\`.
5. **Disjunction \`|\`** (left-associative): \`"(| <lhs> <rhs>)"\`.
6. **Equivalence \`<->\`** (**non-associative**: \`"(<-> <lhs> <rhs>)"\`; unparenthesized \`p <-> q <-> r\` MUST throw an Error).
7. **Implication \`->\`** (**right-associative**: \`p -> q -> r\` -> \`"(-> p (-> q r))"\`).
8. **Conditional mux \`c ? t : f\`** (lowest, **right-associative**): \`"(? <c> <t> <f>)"\`.`,
    oracleSource: `class ModalLogicFormulaParser {
  constructor() {}
  _lex(src) {
    if (typeof src !== 'string') throw new Error('Expected string');
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\\s/.test(c)) { i++; continue; }
      if ((c >= 'a' && c <= 'z') || c === '_') {
        let j = i;
        while (j < src.length && /[a-z0-9_]/.test(src[j])) j++;
        out.push({ t: 'ID', v: src.slice(i, j) });
        i = j; continue;
      }
      if (src.slice(i, i + 3) === '<->') { out.push({ t: '<->', v: '<->' }); i += 3; continue; }
      const two = src.slice(i, i + 2);
      if (['->', '[]', '<>'].includes(two)) { out.push({ t: two, v: two }); i += 2; continue; }
      if ("()'~UW&|?:".includes(c)) {
        if ((c === 'U' || c === 'W') && i + 1 < src.length && /[A-Za-z0-9_]/.test(src[i + 1])) {
          throw new Error('Bad uppercase ident');
        }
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
    const lbp = (t) => {
      if (t === "'") return 160;
      if (t === 'U' || t === 'W') return 130;
      if (t === '&') return 120;
      if (t === '|') return 110;
      if (t === '<->') return 100;
      if (t === '->') return 90;
      if (t === '?') return 80;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'ID') node = { s: tok.v, eq: false };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, eq: false };
      } else if (tok.t === '[]' || tok.t === '<>' || tok.t === '~') {
        const sub = parseExpr(140);
        const tag = tok.t === '[]' ? 'G' : tok.t === '<>' ? 'F' : '~';
        node = { s: '(' + tag + ' ' + sub.s + ')', eq: false };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === "'") {
          node = { s: '(X ' + node.s + ')', eq: false };
        } else if (op === 'U' || op === 'W') {
          const r = parseExpr(129);
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', eq: false };
        } else if (op === '<->') {
          if (node.eq) throw new Error('Non-assoc <->');
          const r = parseExpr(99);
          if (r.eq) throw new Error('Non-assoc <->');
          node = { s: '(<-> ' + node.s + ' ' + r.s + ')', eq: true };
        } else if (op === '->') {
          const r = parseExpr(89);
          node = { s: '(-> ' + node.s + ' ' + r.s + ')', eq: false };
        } else if (op === '?') {
          const t = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const f = parseExpr(79);
          node = { s: '(? ' + node.s + ' ' + t.s + ' ' + f.s + ')', eq: false };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', eq: false };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class ModalLogicFormulaParser {
  constructor() {}
  parse(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ["~ [] <> p''", '(~ (G (F (X (X p)))))'],
        ["(~ p)'", '(X (~ p))'],
        ['p U ~ [] q', '(U p (~ (G q)))'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['p U q W r', '(U p (W q r))'],
        ['p -> q -> r', '(-> p (-> q r))'],
        ['p | q & r & s', '(| p (& (& q r) s))'],
        ['p <-> q -> r <-> s', '(-> (<-> p q) (<-> r s))'],
        ['a ? b ? c : d : e', '(? a (? b c d) e)'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['p <-> q <-> r', 'a & b <-> c <-> d']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      if (p.parse('(p <-> q) <-> r') !== '(<-> (<-> p q) r)') return 'paren_iff';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', "''", 'p ->', '[]', '(p & q', 'p & q)', 'p q']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 8. CSS / Physical Dimension Algebraic Calc Parser
  {
    id: 'css-dimension-calc-parser',
    className: 'DimensionCalcParser',
    spec: `Implement \`class DimensionCalcParser\` in plain JavaScript parsing physical unit and CSS-like algebraic dimension formulas into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (longest multi-character operator first, skipping ASCII whitespace)
- Integers: \`[0-9]+\` -> decimal string.
- Identifiers: \`[A-Za-z_][A-Za-z0-9_]*\` -> identifier string.
- Multi-character operators: \`**\`, \`~=\`, \`==\`, \`??\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`,\`, \`%\`, \`-\`, \`+\`, \`*\`, \`/\`, \`<\`, \`>\`, \`?\`, \`:\`.

## Precedence Tiers (1 = Highest to 8 = Lowest)
1. **Postfix call & percentage** (left-to-right):
   - \`expr ( arg1 , ... )\` (0 or more args) -> \`"(call <expr>)"\` or \`"(call <expr> <arg1> ...)"\`
   - \`expr %\` -> \`"(pct <expr>)"\`
2. **Power \`**\`** (**right-associative**; tighter than prefix \`-\` and \`+\` on its left so \`-10 % ** 2\` -> \`"(- (** (pct 10) 2))"\`, while allowing prefix \`-\` / \`+\` on its RHS so \`m ** -2\` -> \`"(** m (- 2))"\`).
3. **Prefix unary** \`-\`, \`+\` (right-to-left): \`"(- <expr>)"\`, \`"(+ <expr>)"\`.
4. **Multiplicative** \`*\`, \`/\` (left-associative): \`"(* <lhs> <rhs>)"\`, \`"(/ <lhs> <rhs>)"\`.
5. **Additive** \`+\`, \`-\` (left-associative): \`"(+ <lhs> <rhs>)"\`, \`"(- <lhs> <rhs>)"\`.
6. **Tolerance & comparison** \`~=\`, \`==\`, \`<\`, \`>\` (**non-associative**: \`a ~= b ~= c\` or \`a < b == c\` without parentheses MUST throw an Error).
7. **Fallback \`??\`** (**right-associative**): \`"(?? <lhs> <rhs>)"\`.
8. **Conditional ternary \`c ? t : f\`** (lowest, **right-associative**): \`"(? <c> <t> <f>)"\`.`,
    oracleSource: `class DimensionCalcParser {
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
        out.push({ t: 'ID', v: src.slice(i, j) });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['**', '~=', '==', '??'].includes(two)) { out.push({ t: two, v: two }); i += 2; continue; }
      if ('(),%-+*/<>?:'.includes(c)) { out.push({ t: c, v: c }); i++; continue; }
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
    const CMP = new Set(['~=', '==', '<', '>']);
    const lbp = (t) => {
      if (t === '(' || t === '%') return 160;
      if (t === '**') return 140;
      if (t === '*' || t === '/') return 120;
      if (t === '+' || t === '-') return 110;
      if (CMP.has(t)) return 100;
      if (t === '??') return 90;
      if (t === '?') return 80;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM' || tok.t === 'ID') node = { s: tok.v, cmp: false };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, cmp: false };
      } else if (tok.t === '-' || tok.t === '+') {
        const sub = parseExpr(130);
        node = { s: '(' + tok.t + ' ' + sub.s + ')', cmp: false };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '%') node = { s: '(pct ' + node.s + ')', cmp: false };
        else if (op === '(') {
          const args = [];
          if (peek().t !== ')') {
            while (true) {
              args.push(parseExpr(0).s);
              if (peek().t === ',') { next(); if (peek().t === ')') throw new Error('Trailing ,'); }
              else break;
            }
          }
          if (next().t !== ')') throw new Error('Expected )');
          node = { s: args.length ? '(call ' + node.s + ' ' + args.join(' ') + ')' : '(call ' + node.s + ')', cmp: false };
        } else if (op === '**') {
          const r = parseExpr(139);
          node = { s: '(** ' + node.s + ' ' + r.s + ')', cmp: false };
        } else if (CMP.has(op)) {
          if (node.cmp) throw new Error('Non-assoc');
          const r = parseExpr(99);
          if (r.cmp) throw new Error('Non-assoc');
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', cmp: true };
        } else if (op === '??') {
          const r = parseExpr(89);
          node = { s: '(?? ' + node.s + ' ' + r.s + ')', cmp: false };
        } else if (op === '?') {
          const t = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const f = parseExpr(79);
          node = { s: '(? ' + node.s + ' ' + t.s + ' ' + f.s + ')', cmp: false };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', cmp: false };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class DimensionCalcParser {
  constructor() {}
  parse(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['-10 % ** 2', '(- (** (pct 10) 2))'],
        ['kg * m ** -2', '(* kg (** m (- 2)))'],
        ['-clamp(w, 100%) ** -2 ** 3', '(- (** (call clamp w (pct 100)) (- (** 2 3))))'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['100 - 20 - 5', '(- (- 100 20) 5)'],
        ['w / 2 / 4', '(/ (/ w 2) 4)'],
        ['a ?? b ?? c', '(?? a (?? b c))'],
        ['a ~= b ? c ? d : e : f', '(? (~= a b) (? c d e) f)'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a ~= b ~= c', 'a < b == c', '1 > 2 > 3']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', '%', 'min(1,)', '(1 + 2', '1 + 2)', '10 20']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 9. PromQL-Style Telemetry Vector Query Parser
  {
    id: 'promql-vector-query-parser',
    className: 'VectorQueryExprParser',
    spec: `Implement \`class VectorQueryExprParser\` in plain JavaScript parsing PromQL-like telemetry vector expressions into canonical prefix S-expression strings:

## API
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: parses string \`source\` into its canonical S-expression string, throwing an \`Error\` on invalid syntax.

## Tokens (skipping ASCII whitespace; match multi-character operators longest-first)
- Integers: \`[0-9]+\` -> decimal string.
- Identifiers & keywords: \`[A-Za-z_][A-Za-z0-9_]*\` (reserved lowercase keywords: \`and\`, \`or\`, \`unless\`).
- Multi-character operators: \`==\`, \`!=\`, \`<=\`, \`>=\`.
- Single-character punctuation/operators: \`(\`, \`)\`, \`[\`, \`]\`, \`,\`, \`^\`, \`-\`, \`*\`, \`/\`, \`%\`, \`+\`, \`<\`, \`>\`, \`?\`, \`:\`.

## Precedence Tiers (1 = Highest to 10 = Lowest)
1. **Postfix window selector & function call** (left-to-right):
   - \`expr [ durationExpr ]\` -> \`"(win <expr> <durationExpr>)"\`
   - \`expr ( arg1 , ... )\` (0 or more args) -> \`"(call <expr>)"\` or \`"(call <expr> <arg1> ...)"\`
2. **Power \`^\`** (**right-associative**; tighter than prefix \`-\` on its left so \`-http_req[5] ^ 2\` -> \`"(- (^ (win http_req 5) 2))"\`, while allowing prefix \`-\` on its RHS so \`2 ^ -x\` -> \`"(^ 2 (- x))"\`).
3. **Prefix unary \`-\`** (right-to-left): \`"(- <expr>)"\`.
4. **Multiplicative** \`*\`, \`/\`, \`%\` (left-associative).
5. **Additive** \`+\`, \`-\` (left-associative).
6. **Comparison** \`==\`, \`!=\`, \`<\`, \`<=\`, \`>\`, \`>=\` (**non-associative**: \`a > b > c\` or \`a == b != c\` MUST throw an Error).
7. **Vector intersection \`and\`** (left-associative): \`"(and <lhs> <rhs>)"\`.
8. **Vector complement \`unless\`** (left-associative, lower than \`and\` and higher than \`or\`!): \`"(unless <lhs> <rhs>)"\`.
9. **Vector union \`or\`** (left-associative): \`"(or <lhs> <rhs>)"\`.
10. **Conditional ternary \`c ? t : f\`** (lowest, **right-associative**): \`"(? <c> <t> <f>)"\`.`,
    oracleSource: `class VectorQueryExprParser {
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
        out.push({ t: (w === 'and' || w === 'or' || w === 'unless') ? w : 'ID', v: w });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['==', '!=', '<=', '>='].includes(two)) { out.push({ t: two, v: two }); i += 2; continue; }
      if ('()[],^-*/%+<>?:'.includes(c)) { out.push({ t: c, v: c }); i++; continue; }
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
      if (t === '[' || t === '(') return 160;
      if (t === '^') return 140;
      if (t === '*' || t === '/' || t === '%') return 120;
      if (t === '+' || t === '-') return 110;
      if (CMP.has(t)) return 100;
      if (t === 'and') return 90;
      if (t === 'unless') return 85;
      if (t === 'or') return 80;
      if (t === '?') return 70;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'NUM' || tok.t === 'ID') node = { s: tok.v, cmp: false };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { s: inner.s, cmp: false };
      } else if (tok.t === '-') {
        const sub = parseExpr(130);
        node = { s: '(- ' + sub.s + ')', cmp: false };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '[') {
          const w = parseExpr(0);
          if (next().t !== ']') throw new Error('Expected ]');
          node = { s: '(win ' + node.s + ' ' + w.s + ')', cmp: false };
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
          node = { s: args.length ? '(call ' + node.s + ' ' + args.join(' ') + ')' : '(call ' + node.s + ')', cmp: false };
        } else if (op === '^') {
          const r = parseExpr(139);
          node = { s: '(^ ' + node.s + ' ' + r.s + ')', cmp: false };
        } else if (CMP.has(op)) {
          if (node.cmp) throw new Error('Non-assoc');
          const r = parseExpr(99);
          if (r.cmp) throw new Error('Non-assoc');
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', cmp: true };
        } else if (op === '?') {
          const t = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const f = parseExpr(69);
          node = { s: '(? ' + node.s + ' ' + t.s + ' ' + f.s + ')', cmp: false };
        } else {
          const r = parseExpr(lbp(op));
          node = { s: '(' + op + ' ' + node.s + ' ' + r.s + ')', cmp: false };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.s;
  }
}`,
    naiveDecoySource: `class VectorQueryExprParser {
  constructor() {}
  parse(s) { return s; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const cases = [
        ['-rate(http_req[5]) ^ 2', '(- (^ (call rate (win http_req 5)) 2))'],
        ['2 ^ -3 ^ 2', '(^ 2 (- (^ 3 2)))'],
        ['(-m[5]) ^ 2', '(^ (- (win m 5)) 2)'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const cases = [
        ['a or b unless c and d', '(or a (unless b (and c d)))'],
        ['a unless b unless c', '(unless (unless a b) c)'],
        ['10 - 3 - 2', '(- (- 10 3) 2)'],
        ['a > 0 ? b ? c : d : e', '(? (> a 0) (? b c d) e)'],
      ];
      for (const [s, e] of cases) if (p.parse(s) !== e) return s + ' => ' + p.parse(s);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a > b > c', 'a == b != c', 'x <= y >= z']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', 'm[]', 'rate(1,)', 'a unless', '(a + b', 'a + b)', 'm1 m2']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },

  // 10. Workflow Pipeline & Control-Flow DSL Parser (Structured JSON AST)
  {
    id: 'shell-boolean-pipeline-parser',
    className: 'PipelineControlParser',
    spec: `Implement \`class PipelineControlParser\` in plain JavaScript parsing workflow pipeline orchestration expressions into structured JSON AST objects:

## API & Exact AST Schema
- \`constructor()\`: zero-argument stateless constructor.
- \`parse(source)\`: returns an AST node matching **exclusively** these shapes (throw an \`Error\` on invalid syntax):
  - Integer (\`[0-9]+\`): \`{ type: "int", value: number }\`
  - Identifier (\`[A-Za-z_][A-Za-z0-9_]*\`): \`{ type: "id", name: string }\`
  - Property \`expr . IDENT\`: \`{ type: "field", base: AST, field: string }\`
  - Invocation \`expr ( arg1 , ... )\`: \`{ type: "invoke", target: AST, args: AST[] }\`
  - Prefix unary \`!\` or \`-\`: \`{ type: "prefix", op: string, operand: AST }\`
  - Binary operator: \`{ type: "infix", op: string, left: AST, right: AST }\`
  - Ternary \`c ? t : f\`: \`{ type: "branch", cond: AST, pass: AST, fail: AST }\`

## Tokens (longest multi-character operator first, skipping ASCII whitespace)
- Multi-character operators: \`**\`, \`>>\`, \`==\`, \`!=\`, \`&&\`, \`||\`, \`??\`.
- Single-character operators/punctuation: \`(\`, \`)\`, \`,\`, \`.\`, \`!\`, \`-\`, \`|\`, \`?\`, \`:\`.

## Precedence Tiers (1 = Highest to 9 = Lowest)
1. **Postfix \`.IDENT\` and \`(args)\`** (left-to-right).
2. **Retry exponent \`**\`** (**right-associative**; tighter than prefix \`!\` and \`-\` on its left so \`!deploy(prod).ok ** 3\` is \`prefix("!", infix("**", ...))\`, while allowing prefix \`!\` / \`-\` on its RHS so \`job ** -1\` is \`infix("**", id("job"), prefix("-", int(1)))\`).
3. **Prefix unary** \`!\`, \`-\` (right-to-left).
4. **Stream pipe \`|\`** (left-associative).
5. **Sink redirect \`>>\`** (left-associative, lower than \`|\`).
6. **Exit-code comparison \`==\`, \`!=\`** (**non-associative**: \`a == b == c\` or \`a == b != c\` MUST throw an Error).
7. **Boolean \`&&\`** (left-associative).
8. **Boolean \`||\`** (left-associative) vs **Fallback \`??\`** (**right-associative**; unparenthesized mixing of \`??\` directly with \`&&\` or \`||\` MUST throw an Error!).
9. **Conditional branch \`c ? t : f\`** (lowest, **right-associative**).`,
    oracleSource: `class PipelineControlParser {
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
        out.push({ t: 'ID', v: src.slice(i, j) });
        i = j; continue;
      }
      const two = src.slice(i, i + 2);
      if (['**', '>>', '==', '!=', '&&', '||', '??'].includes(two)) {
        out.push({ t: two, v: two }); i += 2; continue;
      }
      if ('(),.!-|?:'.includes(c)) {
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
    const lbp = (t) => {
      if (t === '.' || t === '(') return 160;
      if (t === '**') return 140;
      if (t === '|') return 120;
      if (t === '>>') return 110;
      if (t === '==' || t === '!=') return 100;
      if (t === '&&') return 90;
      if (t === '||' || t === '??') return 85;
      if (t === '?') return 70;
      return 0;
    };
    const parseExpr = (minBp) => {
      const tok = next();
      let node;
      if (tok.t === 'INT') node = { ast: { type: 'int', value: tok.v }, tag: null };
      else if (tok.t === 'ID') node = { ast: { type: 'id', name: tok.v }, tag: null };
      else if (tok.t === '(') {
        const inner = parseExpr(0);
        if (next().t !== ')') throw new Error('Expected )');
        node = { ast: inner.ast, tag: null };
      } else if (tok.t === '!' || tok.t === '-') {
        const sub = parseExpr(130);
        node = { ast: { type: 'prefix', op: tok.t, operand: sub.ast }, tag: 'u' };
      } else throw new Error('Unexpected ' + tok.t);

      while (lbp(peek().t) > minBp) {
        const op = next().t;
        if (op === '.') {
          const id = next();
          if (id.t !== 'ID') throw new Error('Expected field');
          node = { ast: { type: 'field', base: node.ast, field: id.v }, tag: '.' };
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
          node = { ast: { type: 'invoke', target: node.ast, args }, tag: '(' };
        } else if (op === '**') {
          const r = parseExpr(139);
          node = { ast: { type: 'infix', op: '**', left: node.ast, right: r.ast }, tag: '**' };
        } else if (op === '==' || op === '!=') {
          if (node.tag === 'CMP') throw new Error('Non-assoc');
          const r = parseExpr(99);
          if (r.tag === 'CMP') throw new Error('Non-assoc');
          node = { ast: { type: 'infix', op, left: node.ast, right: r.ast }, tag: 'CMP' };
        } else if (op === '??') {
          if (node.tag === '&&' || node.tag === '||') throw new Error('Mix ??');
          const r = parseExpr(84);
          if (r.tag === '&&' || r.tag === '||') throw new Error('Mix ??');
          node = { ast: { type: 'infix', op: '??', left: node.ast, right: r.ast }, tag: '??' };
        } else if (op === '||') {
          if (node.tag === '??') throw new Error('Mix || ??');
          const r = parseExpr(85);
          if (r.tag === '??') throw new Error('Mix || ??');
          node = { ast: { type: 'infix', op: '||', left: node.ast, right: r.ast }, tag: '||' };
        } else if (op === '&&') {
          if (node.tag === '??') throw new Error('Mix && ??');
          const r = parseExpr(90);
          if (r.tag === '??') throw new Error('Mix && ??');
          node = { ast: { type: 'infix', op: '&&', left: node.ast, right: r.ast }, tag: '&&' };
        } else if (op === '?') {
          const p = parseExpr(0);
          if (next().t !== ':') throw new Error('Expected :');
          const f = parseExpr(69);
          node = { ast: { type: 'branch', cond: node.ast, pass: p.ast, fail: f.ast }, tag: '?' };
        } else {
          const r = parseExpr(lbp(op));
          node = { ast: { type: 'infix', op, left: node.ast, right: r.ast }, tag: op };
        }
      }
      return node;
    };
    const root = parseExpr(0);
    if (peek().t !== 'EOF') throw new Error('Trailing');
    return root.ast;
  }
}`,
    naiveDecoySource: `class PipelineControlParser {
  constructor() {}
  parse() { return { type: 'int', value: 0 }; }
}`,
    gate1Script: `
      const p = new __CandidateClass();
      const g1 = p.parse('!deploy(prod).ok ** 3');
      if (g1.type !== 'prefix' || g1.op !== '!' || g1.operand.op !== '**') return 'neg_retry_order';
      const g2 = p.parse('job ** -1');
      if (g2.op !== '**' || g2.right.type !== 'prefix') return 'rhs_unary_retry';
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass();
      const pipe = p.parse('a | b | c >> log');
      if (pipe.op !== '>>' || pipe.left.op !== '|' || pipe.left.left.op !== '|') return 'pipe_redirect_assoc';
      const fb = p.parse('a ?? b ?? c');
      if (fb.op !== '??' || fb.right.op !== '??') return 'fallback_right_assoc';
      const br = p.parse('c1 ? c2 ? x : y : z');
      if (br.type !== 'branch' || br.pass.type !== 'branch') return 'branch_nest';
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass();
      for (const bad of ['a == b == c', 'a != b == c', 'a || b ?? c', 'a ?? b || c', 'a && b ?? c']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted: ' + bad;
      }
      if (p.parse('(a || b) ?? c').op !== '??') return 'paren_fallback';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass();
      for (const bad of ['', 'a |', 'cmd(1,)', '(a && b', 'a && b)', 'a b']) {
        let threw = false;
        try { p.parse(bad); } catch { threw = true; }
        if (!threw) return 'accepted_malformed: ' + bad;
      }
      return 'ok';
    `,
  },
];
