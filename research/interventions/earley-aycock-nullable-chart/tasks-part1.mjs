const SHARED_EARLEY_CORES = `
function _compileNullable(allRules) {
  const nullable = new Set();
  let chg = true;
  while (chg) {
    chg = false;
    for (const r of allRules) {
      if (!nullable.has(r.lhs) && r.rhs.every((s) => nullable.has(s))) {
        nullable.add(r.lhs);
        chg = true;
      }
    }
  }
  return nullable;
}

function _runAycockChart(rootSymbols, nonterminals, rules, tokens, matchTerminal) {
  const ntSet = new Set([...nonterminals, '__GAMMA__']);
  const rootRules = rootSymbols.map((s) => ({ lhs: '__GAMMA__', rhs: [s] }));
  const allRules = [...rootRules, ...rules];
  const nullable = _compileNullable(allRules);
  const byLhs = new Map();
  allRules.forEach((r, idx) => {
    if (!byLhs.has(r.lhs)) byLhs.set(r.lhs, []);
    byLhs.get(r.lhs).push(idx);
  });
  const N = tokens.length;
  const chart = Array.from({ length: N + 1 }, () => ({ q: [], seen: new Set(), wait: new Map() }));
  const enqueue = (col, rId, dot, orig) => {
    const key = rId + ':' + dot + ':' + orig;
    const c = chart[col];
    if (c.seen.has(key)) return;
    c.seen.add(key);
    c.q.push([rId, dot, orig]);
  };
  for (let r = 0; r < rootRules.length; r++) enqueue(0, r, 0, 0);

  for (let k = 0; k <= N; k++) {
    const col = chart[k];
    for (let qi = 0; qi < col.q.length; qi++) {
      const [rId, dot, orig] = col.q[qi];
      const { lhs, rhs } = allRules[rId];
      if (dot < rhs.length) {
        const X = rhs[dot];
        if (ntSet.has(X)) {
          if (!col.wait.has(X)) col.wait.set(X, []);
          col.wait.get(X).push([rId, dot, orig]);
          for (const nr of (byLhs.get(X) || [])) enqueue(k, nr, 0, k);
          if (nullable.has(X)) enqueue(k, rId, dot + 1, orig);
        } else if (k < N && matchTerminal(X, tokens[k])) {
          enqueue(k + 1, rId, dot + 1, orig);
        }
      } else if (orig < k) {
        for (const [wR, wD, wO] of (chart[orig].wait.get(lhs) || [])) {
          enqueue(k, wR, wD + 1, wO);
        }
      }
    }
  }
  return { chart, allRules, ntSet };
}

// Buggy textbook Earley WITHOUT Aycock-Horspool nullable advance (misses repeated/late-predicted nullable symbols!)
function _runBuggyTextbookEarley(rootSymbols, nonterminals, rules, tokens, matchTerminal) {
  const ntSet = new Set([...nonterminals, '__GAMMA__']);
  const rootRules = rootSymbols.map((s) => ({ lhs: '__GAMMA__', rhs: [s] }));
  const allRules = [...rootRules, ...rules];
  const byLhs = new Map();
  allRules.forEach((r, idx) => {
    if (!byLhs.has(r.lhs)) byLhs.set(r.lhs, []);
    byLhs.get(r.lhs).push(idx);
  });
  const N = tokens.length;
  const chart = Array.from({ length: N + 1 }, () => ({ q: [], seen: new Set(), wait: new Map() }));
  const enqueue = (col, rId, dot, orig) => {
    const key = rId + ':' + dot + ':' + orig;
    const c = chart[col];
    if (c.seen.has(key)) return;
    c.seen.add(key);
    c.q.push([rId, dot, orig]);
  };
  for (let r = 0; r < rootRules.length; r++) enqueue(0, r, 0, 0);

  for (let k = 0; k <= N; k++) {
    const col = chart[k];
    for (let qi = 0; qi < col.q.length; qi++) {
      const [rId, dot, orig] = col.q[qi];
      const { lhs, rhs } = allRules[rId];
      if (dot < rhs.length) {
        const X = rhs[dot];
        if (ntSet.has(X)) {
          if (!col.wait.has(X)) col.wait.set(X, []);
          col.wait.get(X).push([rId, dot, orig]);
          for (const nr of (byLhs.get(X) || [])) enqueue(k, nr, 0, k);
        } else if (k < N && matchTerminal(X, tokens[k])) {
          enqueue(k + 1, rId, dot + 1, orig);
        }
      } else {
        for (const [wR, wD, wO] of [...(chart[orig].wait.get(lhs) || [])]) {
          enqueue(k, wR, wD + 1, wO);
        }
      }
    }
  }
  return { chart, allRules, ntSet };
}
`;

export const TASKS_PART1 = [
  // 1. SQL Dialect Runtime CFG Validator & Furthest Valid-Prefix Locator
  {
    id: 'sql-dialect-grammar-validator',
    className: 'SqlDialectChartValidator',
    spec: `Implement \`class SqlDialectChartValidator\` in plain JavaScript to validate tokenized SQL-dialect queries against a productive runtime Context-Free Grammar (supporting direct/mutual left recursion, \`[]\` epsilon rules, cyclic unit productions, and ambiguous rules):

## API & Grammar Format
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` where symbols in \`nonterminals\` are nonterminals, any other string in \`rhs\` is an exact literal terminal token, and \`rhs: []\` denotes an empty \`epsilon\` production. Every nonterminal in \`nonterminals\` is productive.
- \`validateQuery(tokens)\`: \`tokens\` is \`string[]\` (may be \`[]\`).
  - Returns \`{ valid: boolean, furthestTokenOffset: number }\` where:
    - \`valid\` is \`true\` iff \`grammar.start\` derives the entire \`tokens\` sequence.
    - \`furthestTokenOffset\` (\`0 <= furthestTokenOffset <= tokens.length\`) is the largest prefix length \`k\` such that \`tokens.slice(0, k)\` is a valid prefix of at least one sentence derived by \`grammar.start\` (always \`tokens.length\` when \`valid === true\` or when \`tokens\` is a valid incomplete prefix).`,
    oracleSource: `class SqlDialectChartValidator {
  constructor(g) { this.g = g; }
  validateQuery(tokens) {
    ${SHARED_EARLEY_CORES}
    const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    // Deliberately reverse the expected fields to exercise order-independent grading.
    if (chart[N].seen.has('0:1:0')) return { furthestTokenOffset: N, valid: true };
    let furthest = 0;
    for (let k = N; k >= 0; k--) {
      if (chart[k].q.length > 0) { furthest = k; break; }
    }
    return { valid: false, furthestTokenOffset: furthest };
  }
}`,
    naiveDecoySource: `class SqlDialectChartValidator {
  constructor(g) { this.g = g; }
  validateQuery(tokens) {
    ${SHARED_EARLEY_CORES}
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    if (chart[N].seen.has('0:1:0')) return { valid: true, furthestTokenOffset: N };
    let furthest = 0;
    for (let k = N; k >= 0; k--) if (chart[k].q.length > 0) { furthest = k; break; }
    return { valid: false, furthestTokenOffset: furthest };
  }
}`,
    gate1Script: `
      const v = new __CandidateClass({
        start: 'Query',
        nonterminals: ['Query', 'JoinExpr'],
        rules: [
          { lhs: 'Query', rhs: ['SELECT', 'ID', 'FROM', 'JoinExpr'] },
          { lhs: 'JoinExpr', rhs: ['JoinExpr', 'JOIN', 'ID'] },
          { lhs: 'JoinExpr', rhs: ['ID'] }
        ]
      });
      if (!__eqJson(v.validateQuery(['SELECT', 'ID', 'FROM', 'ID', 'JOIN', 'ID', 'JOIN', 'ID']), { valid: true, furthestTokenOffset: 8 })) return 'g1_valid';
      if (!__eqJson(v.validateQuery(['SELECT', 'ID', 'FROM', 'ID', 'JOIN']), { valid: false, furthestTokenOffset: 5 })) return 'g1_eof';
      if (!__eqJson(v.validateQuery(['SELECT', 'ID', 'WHERE']), { valid: false, furthestTokenOffset: 2 })) return 'g1_err';
      return 'ok';
    `,
    gate2Script: `
      const v = new __CandidateClass({
        start: 'Stmt',
        nonterminals: ['Stmt', 'OptDistinct', 'OptWhere', 'OptOrder', 'EmptyClause'],
        rules: [
          { lhs: 'Stmt', rhs: ['SELECT', 'OptDistinct', 'OptDistinct', 'ID', 'OptWhere', 'OptOrder'] },
          { lhs: 'Stmt', rhs: ['OptWhere', 'OptOrder'] },
          { lhs: 'OptDistinct', rhs: [] },
          { lhs: 'OptDistinct', rhs: ['DISTINCT'] },
          { lhs: 'OptWhere', rhs: ['EmptyClause'] },
          { lhs: 'OptWhere', rhs: ['WHERE', 'ID'] },
          { lhs: 'OptOrder', rhs: ['EmptyClause', 'EmptyClause'] },
          { lhs: 'OptOrder', rhs: ['ORDER'] },
          { lhs: 'EmptyClause', rhs: [] }
        ]
      });
      if (!__eqJson(v.validateQuery([]), { valid: true, furthestTokenOffset: 0 })) return 'g2_empty';
      if (!__eqJson(v.validateQuery(['SELECT', 'ID']), { valid: true, furthestTokenOffset: 2 })) return 'g2_repeated_null';
      if (!__eqJson(v.validateQuery(['SELECT', 'DISTINCT', 'ID', 'ORDER']), { valid: true, furthestTokenOffset: 4 })) return 'g2_partial_null';
      return 'ok';
    `,
    gate3Script: `
      const v = new __CandidateClass({
        start: 'Expr',
        nonterminals: ['Expr', 'Alias', 'OptHint'],
        rules: [
          { lhs: 'Expr', rhs: ['OptHint', 'Alias', '+', 'ID'] },
          { lhs: 'Alias', rhs: ['Expr'] },
          { lhs: 'Expr', rhs: ['Alias'] },
          { lhs: 'Alias', rhs: ['ID'] },
          { lhs: 'OptHint', rhs: [] },
          { lhs: 'OptHint', rhs: ['FAST'] }
        ]
      });
      if (!__eqJson(v.validateQuery(['FAST', 'ID', '+', 'ID', '+', 'ID']), { valid: true, furthestTokenOffset: 6 })) return 'g3_hidden_lrec';
      if (!__eqJson(v.validateQuery(['ID', '+', '+']), { valid: false, furthestTokenOffset: 2 })) return 'g3_offset';
      return 'ok';
    `,
    gate4Script: `
      const v = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', 'E'] }, { lhs: 'E', rhs: ['tok'] }]
      });
      const seq = Array(50).fill('tok');
      if (!__eqJson(v.validateQuery(seq), { valid: true, furthestTokenOffset: 50 })) return 'g4_ambig50';
      if (!__eqJson(v.validateQuery([...seq, 'BAD', 'tok']), { valid: false, furthestTokenOffset: 50 })) return 'g4_bad50';
      return 'ok';
    `,
  },

  // 2. IDE Grammar Next-Token Autocomplete Predictor
  {
    id: 'ide-grammar-autocomplete-predictor',
    className: 'GrammarAutocompleteEngine',
    spec: `Implement \`class GrammarAutocompleteEngine\` in plain JavaScript to compute editor lookahead completions from a productive runtime Context-Free Grammar (supporting left recursion, \`[]\` epsilon rules, unit cycles, and ambiguity):

## API & Autocomplete Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (every nonterminal is productive; \`rhs: []\` denotes epsilon).
- \`predictNextTokens(prefixTokens)\`: \`prefixTokens\` is \`string[]\`.
  - Returns \`{ canTerminateHere: boolean, nextTerminals: string[] }\`:
    - \`canTerminateHere\` is \`true\` iff \`grammar.start\` already derives \`prefixTokens\` as a complete valid sentence.
    - \`nextTerminals\` is the sorted unique array of literal terminal strings \`t\` in the grammar such that \`prefixTokens.concat([t])\` is a valid prefix of at least one sentence derived by \`grammar.start\` (\`[]\` if \`prefixTokens\` is already invalid or cannot be extended).`,
    oracleSource: `class GrammarAutocompleteEngine {
  constructor(g) { this.g = g; }
  predictNextTokens(prefixTokens) {
    ${SHARED_EARLEY_CORES}
    const { chart, allRules, ntSet } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, prefixTokens, (x, t) => x === t);
    const N = prefixTokens.length;
    const canTerminateHere = chart[N].seen.has('0:1:0');
    const next = new Set();
    for (const [rId, dot] of chart[N].q) {
      const rhs = allRules[rId].rhs;
      if (dot < rhs.length && !ntSet.has(rhs[dot])) next.add(rhs[dot]);
    }
    return { canTerminateHere, nextTerminals: [...next].sort() };
  }
}`,
    naiveDecoySource: `class GrammarAutocompleteEngine {
  constructor(g) { this.g = g; }
  predictNextTokens(prefixTokens) {
    ${SHARED_EARLEY_CORES}
    const { chart, allRules, ntSet } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, prefixTokens, (x, t) => x === t);
    const N = prefixTokens.length;
    const canTerminateHere = chart[N].seen.has('0:1:0');
    const next = new Set();
    for (const [rId, dot] of chart[N].q) {
      const rhs = allRules[rId].rhs;
      if (dot < rhs.length && !ntSet.has(rhs[dot])) next.add(rhs[dot]);
    }
    return { canTerminateHere, nextTerminals: [...next].sort() };
  }
}`,
    gate1Script: `
      const eng = new __CandidateClass({
        start: 'E',
        nonterminals: ['E', 'T'],
        rules: [
          { lhs: 'E', rhs: ['E', '+', 'T'] },
          { lhs: 'E', rhs: ['T'] },
          { lhs: 'T', rhs: ['(', 'E', ')'] },
          { lhs: 'T', rhs: ['n'] }
        ]
      });
      if (!__eqJson(eng.predictNextTokens([]), { canTerminateHere: false, nextTerminals: ['(', 'n'] })) return 'g1_start';
      if (!__eqJson(eng.predictNextTokens(['n']), { canTerminateHere: true, nextTerminals: ['+'] })) return 'g1_n';
      if (!__eqJson(eng.predictNextTokens([')']), { canTerminateHere: false, nextTerminals: [] })) return 'g1_dead';
      return 'ok';
    `,
    gate2Script: `
      const eng = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'Mod', 'Tail'],
        rules: [
          { lhs: 'S', rhs: ['Mod', 'Mod', 'Tail'] },
          { lhs: 'Mod', rhs: [] },
          { lhs: 'Mod', rhs: ['pub'] },
          { lhs: 'Tail', rhs: [] },
          { lhs: 'Tail', rhs: ['fn'] }
        ]
      });
      if (!__eqJson(eng.predictNextTokens([]), { canTerminateHere: true, nextTerminals: ['fn', 'pub'] })) return 'g2_empty_lookahead';
      if (!__eqJson(eng.predictNextTokens(['pub']), { canTerminateHere: true, nextTerminals: ['fn', 'pub'] })) return 'g2_after_pub';
      return 'ok';
    `,
    gate3Script: `
      const eng = new __CandidateClass({
        start: 'A',
        nonterminals: ['A', 'B', 'Opt'],
        rules: [
          { lhs: 'A', rhs: ['Opt', 'B', '.', 'id'] },
          { lhs: 'A', rhs: ['B'] },
          { lhs: 'B', rhs: ['A'] },
          { lhs: 'B', rhs: ['id'] },
          { lhs: 'Opt', rhs: [] },
          { lhs: 'Opt', rhs: ['@'] }
        ]
      });
      if (!__eqJson(eng.predictNextTokens(['id']), { canTerminateHere: true, nextTerminals: ['.'] })) return 'g3_cycle';
      if (!__eqJson(eng.predictNextTokens(['@', 'id', '.']), { canTerminateHere: false, nextTerminals: ['id'] })) return 'g3_dot';
      return 'ok';
    `,
    gate4Script: `
      const eng = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['a'] }]
      });
      if (!__eqJson(eng.predictNextTokens(Array(48).fill('a')), { canTerminateHere: true, nextTerminals: ['a'] })) return 'g4_ambig';
      return 'ok';
    `,
  },

  // 3. Incremental Streaming & Rollback Earley Chart Session
  {
    id: 'incremental-stream-cfg-session',
    className: 'StreamingEarleySession',
    spec: `Implement \`class StreamingEarleySession\` in plain JavaScript supporting incremental token-by-token chart advancement and multi-step rollback over a productive runtime Context-Free Grammar:

## API & Session Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (supports left recursion, \`[]\` epsilon productions, unit cycles, and ambiguity; every nonterminal is productive). Starts with \`0\` pushed tokens.
- \`pushToken(token)\`: appends \`token\` (\`string\`) to the session's active token buffer and returns \`true\` iff the active token buffer remains a valid prefix of at least one sentence in \`grammar\`, else \`false\` (Note: even after returning \`false\`, the failed token still counts toward the buffer length until rolled back!).
- \`isAccepted()\`: returns \`true\` iff \`grammar.start\` derives the current active token buffer completely.
- \`rollback(steps)\`: removes the most recently pushed \`Math.min(steps, currentLength)\` tokens (\`steps >= 0\`), restoring exact recognition and prefix validity for the remaining prefix.`,
    oracleSource: `class StreamingEarleySession {
  constructor(g) {
    ${SHARED_EARLEY_CORES}
    this.ntSet = new Set([...g.nonterminals, '__GAMMA__']);
    this.allRules = [{ lhs: '__GAMMA__', rhs: [g.start] }, ...g.rules];
    this.nullable = _compileNullable(this.allRules);
    this.byLhs = new Map();
    this.allRules.forEach((r, idx) => {
      if (!this.byLhs.has(r.lhs)) this.byLhs.set(r.lhs, []);
      this.byLhs.get(r.lhs).push(idx);
    });
    this.chart = [this._newCol()];
    this._enqueue(0, 0, 0, 0);
    this._closeCol(0);
  }
  _newCol() { return { q: [], seen: new Set(), wait: new Map() }; }
  _enqueue(colIdx, rId, dot, orig) {
    const key = rId + ':' + dot + ':' + orig;
    const c = this.chart[colIdx];
    if (c.seen.has(key)) return;
    c.seen.add(key);
    c.q.push([rId, dot, orig]);
  }
  _closeCol(k) {
    const col = this.chart[k];
    for (let qi = 0; qi < col.q.length; qi++) {
      const [rId, dot, orig] = col.q[qi];
      const { lhs, rhs } = this.allRules[rId];
      if (dot < rhs.length) {
        const X = rhs[dot];
        if (this.ntSet.has(X)) {
          if (!col.wait.has(X)) col.wait.set(X, []);
          col.wait.get(X).push([rId, dot, orig]);
          for (const nr of (this.byLhs.get(X) || [])) this._enqueue(k, nr, 0, k);
          if (this.nullable.has(X)) this._enqueue(k, rId, dot + 1, orig);
        }
      } else if (orig < k) {
        for (const [wR, wD, wO] of (this.chart[orig].wait.get(lhs) || [])) {
          this._enqueue(k, wR, wD + 1, wO);
        }
      }
    }
  }
  pushToken(tok) {
    const k = this.chart.length - 1;
    this.chart.push(this._newCol());
    for (const [rId, dot, orig] of this.chart[k].q) {
      const rhs = this.allRules[rId].rhs;
      if (dot < rhs.length && !this.ntSet.has(rhs[dot]) && rhs[dot] === tok) {
        this._enqueue(k + 1, rId, dot + 1, orig);
      }
    }
    this._closeCol(k + 1);
    return this.chart[k + 1].q.length > 0;
  }
  isAccepted() {
    return this.chart[this.chart.length - 1].seen.has('0:1:0');
  }
  rollback(steps) {
    const targetLen = Math.max(1, this.chart.length - Math.max(0, steps));
    this.chart.length = targetLen;
  }
}`,
    naiveDecoySource: `${SHARED_EARLEY_CORES}
class StreamingEarleySession {
  constructor(g) {
    this.g = g;
    this.toks = [];
  }
  pushToken(t) {
    this.toks.push(t);
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, this.toks, (x, y) => x === y);
    return chart[this.toks.length].q.length > 0;
  }
  isAccepted() {
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, this.toks, (x, y) => x === y);
    return chart[this.toks.length].seen.has('0:1:0');
  }
  rollback(s) {
    this.toks.length = Math.max(0, this.toks.length - s);
  }
}`,
    gate1Script: `
      const s = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', '+', 'n'] }, { lhs: 'E', rhs: ['n'] }]
      });
      if (s.isAccepted()) return 'g1_init';
      if (!s.pushToken('n') || !s.isAccepted()) return 'g1_n';
      if (!s.pushToken('+') || s.isAccepted()) return 'g1_plus';
      if (s.pushToken('BAD') || s.isAccepted()) return 'g1_bad';
      if (s.pushToken('n') || s.isAccepted()) return 'g1_after_bad';
      s.rollback(2); // removes 'n' and 'BAD', back to ['n', '+']
      if (s.isAccepted()) return 'g1_rb_plus';
      if (!s.pushToken('n') || !s.isAccepted()) return 'g1_rb_recover';
      return 'ok';
    `,
    gate2Script: `
      const s = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'A', 'B'],
        rules: [
          { lhs: 'S', rhs: ['A', 'A', 'B'] },
          { lhs: 'A', rhs: [] },
          { lhs: 'A', rhs: ['a'] },
          { lhs: 'B', rhs: ['A'] },
          { lhs: 'B', rhs: ['b'] }
        ]
      });
      if (!s.isAccepted()) return 'g2_init_nullable';
      if (!s.pushToken('a') || !s.isAccepted()) return 'g2_a';
      s.rollback(1);
      if (!s.isAccepted()) return 'g2_rb0';
      return 'ok';
    `,
    gate3Script: `
      const s = new __CandidateClass({
        start: 'P',
        nonterminals: ['P', 'Q', 'Z'],
        rules: [
          { lhs: 'P', rhs: ['Z', 'Q', 'Z'] },
          { lhs: 'Q', rhs: ['P'] },
          { lhs: 'P', rhs: ['Q', '-', 'x'] },
          { lhs: 'Q', rhs: ['x'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      if (!s.pushToken('x') || !s.isAccepted()) return 'g3_x';
      if (!s.pushToken('-') || !s.pushToken('x') || !s.isAccepted()) return 'g3_x2';
      s.rollback(10);
      if (s.isAccepted()) return 'g3_clear';
      return 'ok';
    `,
    gate4Script: `
      const s = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['w'] }]
      });
      for (let i = 0; i < 48; i++) if (!s.pushToken('w')) return 'g4_push_' + i;
      if (!s.isAccepted()) return 'g4_acc';
      return 'ok';
    `,
  },

  // 4. Multi-Intent Command Grammar Router
  {
    id: 'multi-intent-command-grammar-router',
    className: 'MultiIntentGrammarRouter',
    spec: `Implement \`class MultiIntentGrammarRouter\` in plain JavaScript to classify which top-level candidate intent nonterminals in a shared runtime Context-Free Grammar derive a token sequence:

## API & Classification Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ intents: string[], nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` where \`intents\` is an ordered array of distinct nonterminal names from \`nonterminals\` (grammar supports direct/mutual left recursion, \`[]\` epsilon productions, unit cycles, and overlapping/ambiguous intent rules).
- \`matchIntents(tokens)\`: \`tokens\` is \`string[]\` (may be \`[]\`).
  - Returns \`string[]\` containing every intent name \`I\` in \`grammar.intents\` (preserving the exact relative order of \`grammar.intents\`) such that \`I\` derives \`tokens\` completely.`,
    oracleSource: `class MultiIntentGrammarRouter {
  constructor(g) { this.g = g; }
  matchIntents(tokens) {
    ${SHARED_EARLEY_CORES}
    const { chart } = _runAycockChart(this.g.intents, this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    const out = [];
    for (let i = 0; i < this.g.intents.length; i++) {
      if (chart[N].seen.has(i + ':1:0')) out.push(this.g.intents[i]);
    }
    return out;
  }
}`,
    naiveDecoySource: `class MultiIntentGrammarRouter {
  constructor(g) { this.g = g; }
  matchIntents(tokens) {
    ${SHARED_EARLEY_CORES}
    const { chart } = _runBuggyTextbookEarley(this.g.intents, this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    const out = [];
    for (let i = 0; i < this.g.intents.length; i++) {
      if (chart[N].seen.has(i + ':1:0')) out.push(this.g.intents[i]);
    }
    return out;
  }
}`,
    gate1Script: `
      const r = new __CandidateClass({
        intents: ['ReadIntent', 'WriteIntent', 'AuditIntent'],
        nonterminals: ['ReadIntent', 'WriteIntent', 'AuditIntent', 'Path'],
        rules: [
          { lhs: 'Path', rhs: ['Path', '/', 'seg'] },
          { lhs: 'Path', rhs: ['seg'] },
          { lhs: 'ReadIntent', rhs: ['GET', 'Path'] },
          { lhs: 'AuditIntent', rhs: ['GET', 'Path'] },
          { lhs: 'WriteIntent', rhs: ['PUT', 'Path'] }
        ]
      });
      if (!__eqJson(r.matchIntents(['GET', 'seg', '/', 'seg']), ['ReadIntent', 'AuditIntent'])) return 'g1_both';
      if (!__eqJson(r.matchIntents(['DELETE', 'seg']), [])) return 'g1_none';
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass({
        intents: ['PingIntent', 'StatusIntent'],
        nonterminals: ['PingIntent', 'StatusIntent', 'OptFlag', 'OptVerbose'],
        rules: [
          { lhs: 'PingIntent', rhs: ['OptFlag', 'OptFlag'] },
          { lhs: 'StatusIntent', rhs: ['status', 'OptFlag', 'OptVerbose'] },
          { lhs: 'OptFlag', rhs: [] },
          { lhs: 'OptFlag', rhs: ['-q'] },
          { lhs: 'OptVerbose', rhs: ['OptFlag'] }
        ]
      });
      if (!__eqJson(r.matchIntents([]), ['PingIntent'])) return 'g2_empty_ping';
      if (!__eqJson(r.matchIntents(['status']), ['StatusIntent'])) return 'g2_status';
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass({
        intents: ['Alpha', 'Beta'],
        nonterminals: ['Alpha', 'Beta', 'Z'],
        rules: [
          { lhs: 'Alpha', rhs: ['Z', 'Beta', '+'] },
          { lhs: 'Beta', rhs: ['Alpha'] },
          { lhs: 'Alpha', rhs: ['Beta'] },
          { lhs: 'Beta', rhs: ['x'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      if (!__eqJson(r.matchIntents(['x', '+']), ['Alpha', 'Beta'])) return 'g3_mutual';
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass({
        intents: ['TreeA', 'TreeB'],
        nonterminals: ['TreeA', 'TreeB'],
        rules: [
          { lhs: 'TreeA', rhs: ['TreeA', 'TreeA'] },
          { lhs: 'TreeA', rhs: ['t'] },
          { lhs: 'TreeB', rhs: ['t', 't'] }
        ]
      });
      if (!__eqJson(r.matchIntents(Array(48).fill('t')), ['TreeA'])) return 'g4_ambig';
      return 'ok';
    `,
  },

  // 5. Structured Lexer Token-Type & Literal CFG Parser
  {
    id: 'typed-token-lexer-cfg-matcher',
    className: 'TypedTokenCfgParser',
    spec: `Implement \`class TypedTokenCfgParser\` in plain JavaScript to parse structured lexer tokens \`{ type: string, text: string }[]\` against a productive runtime Context-Free Grammar mixing token-type matchers and exact lexeme matchers:

## API & Terminal Matching Rules
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (every nonterminal is productive; \`rhs: []\` denotes epsilon).
  - Any symbol \`X\` in \`rhs\` that belongs to \`grammar.nonterminals\` is a nonterminal.
  - Any terminal \`X\` starting with \`"type:"\` (e.g. \`"type:IDENT"\`) matches a lexer token \`tok\` iff \`tok.type === X.slice(5)\`.
  - Any terminal \`X\` starting with \`"lit:"\` (e.g. \`"lit:SELECT"\`) matches a lexer token \`tok\` iff \`tok.text === X.slice(4)\`.
- \`parseTokens(tokens)\`: \`tokens\` is \`Array<{ type: string, text: string }>\`.
  - Returns \`{ accepted: boolean, consumedPrefix: number }\` where \`accepted\` is \`true\` iff \`grammar.start\` derives \`tokens\`, and \`consumedPrefix\` (\`0 <= consumedPrefix <= tokens.length\`) is the largest prefix length \`k\` such that \`tokens.slice(0, k)\` is a valid prefix of at least one sentence in \`grammar\`.`,
    oracleSource: `class TypedTokenCfgParser {
  constructor(g) { this.g = g; }
  parseTokens(tokens) {
    ${SHARED_EARLEY_CORES}
    const match = (pat, tok) => pat.startsWith('type:') ? tok.type === pat.slice(5) : tok.text === pat.slice(4);
    const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, match);
    const N = tokens.length;
    if (chart[N].seen.has('0:1:0')) return { accepted: true, consumedPrefix: N };
    let best = 0;
    for (let k = N; k >= 0; k--) if (chart[k].q.length > 0) { best = k; break; }
    return { accepted: false, consumedPrefix: best };
  }
}`,
    naiveDecoySource: `class TypedTokenCfgParser {
  constructor(g) { this.g = g; }
  parseTokens(tokens) {
    ${SHARED_EARLEY_CORES}
    const match = (pat, tok) => pat.startsWith('type:') ? tok.type === pat.slice(5) : tok.text === pat.slice(4);
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, match);
    const N = tokens.length;
    if (chart[N].seen.has('0:1:0')) return { accepted: true, consumedPrefix: N };
    let best = 0;
    for (let k = N; k >= 0; k--) if (chart[k].q.length > 0) { best = k; break; }
    return { accepted: false, consumedPrefix: best };
  }
}`,
    gate1Script: `
      const p = new __CandidateClass({
        start: 'Expr',
        nonterminals: ['Expr'],
        rules: [
          { lhs: 'Expr', rhs: ['Expr', 'lit:+', 'type:NUM'] },
          { lhs: 'Expr', rhs: ['type:IDENT'] },
          { lhs: 'Expr', rhs: ['type:NUM'] }
        ]
      });
      const r1 = p.parseTokens([{ type: 'IDENT', text: 'x' }, { type: 'OP', text: '+' }, { type: 'NUM', text: '42' }]);
      if (!__eqJson(r1, { accepted: true, consumedPrefix: 3 })) return 'g1_ok';
      const r2 = p.parseTokens([{ type: 'IDENT', text: 'x' }, { type: 'OP', text: '-' }, { type: 'NUM', text: '42' }]);
      if (!__eqJson(r2, { accepted: false, consumedPrefix: 1 })) return 'g1_err';
      return 'ok';
    `,
    gate2Script: `
      const p = new __CandidateClass({
        start: 'Decl',
        nonterminals: ['Decl', 'OptMod', 'OptSemi'],
        rules: [
          { lhs: 'Decl', rhs: ['OptMod', 'OptMod', 'lit:let', 'type:IDENT', 'OptSemi'] },
          { lhs: 'OptMod', rhs: [] },
          { lhs: 'OptMod', rhs: ['lit:export'] },
          { lhs: 'OptSemi', rhs: [] },
          { lhs: 'OptSemi', rhs: ['lit:;'] }
        ]
      });
      const r = p.parseTokens([{ type: 'KW', text: 'let' }, { type: 'IDENT', text: 'count' }]);
      if (!__eqJson(r, { accepted: true, consumedPrefix: 2 })) return 'g2_null_' + JSON.stringify(r);
      return 'ok';
    `,
    gate3Script: `
      const p = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'T', 'Z'],
        rules: [
          { lhs: 'S', rhs: ['Z', 'T', 'lit:,', 'type:NUM'] },
          { lhs: 'S', rhs: ['T'] },
          { lhs: 'T', rhs: ['S'] },
          { lhs: 'T', rhs: ['type:NUM'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      if (!__eqJson(p.parseTokens([{ type: 'NUM', text: '1' }, { type: 'P', text: ',' }, { type: 'NUM', text: '2' }]), { accepted: true, consumedPrefix: 3 })) return 'g3_cycle';
      return 'ok';
    `,
    gate4Script: `
      const p = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', 'E'] }, { lhs: 'E', rhs: ['type:WORD'] }]
      });
      const toks = Array.from({ length: 48 }, (_, i) => ({ type: 'WORD', text: 'w' + i }));
      if (!__eqJson(p.parseTokens(toks), { accepted: true, consumedPrefix: 48 })) return 'g4_ambig';
      return 'ok';
    `,
  },
];
