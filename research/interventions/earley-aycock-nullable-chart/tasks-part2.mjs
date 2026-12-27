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

export const TASKS_PART2 = [
  // 6. Greedy Longest-Sentence CFG Stream Segmenter
  {
    id: 'log-record-statement-segmenter',
    className: 'GrammarPrefixSegmenter',
    spec: `Implement \`class GrammarPrefixSegmenter\` in plain JavaScript to segment a token stream into consecutive **longest non-empty valid sentences** of a runtime Context-Free Grammar (supporting left recursion, \`[]\` epsilon rules, unit cycles, and ambiguity):

## API & Greedy Segmentation Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (\`rhs: []\` denotes epsilon).
- \`segmentGreedyLongest(tokens)\`: \`tokens\` is \`string[]\`.
  - Starting at \`pos = 0\`, repeatedly find the **largest positive length \`len >= 1\`** (\`pos + len <= tokens.length\`) such that \`grammar.start\` derives \`tokens.slice(pos, pos + len)\`.
  - If such \`len >= 1\` exists, push \`tokens.slice(pos, pos + len)\` onto \`statements\` and advance \`pos += len\`; otherwise stop immediately.
  - Returns \`{ statements: string[][], remainder: string[] }\` where \`remainder\` is \`tokens.slice(pos)\`.`,
    oracleSource: `class GrammarPrefixSegmenter {
  constructor(g) { this.g = g; }
  segmentGreedyLongest(tokens) {
    ${SHARED_EARLEY_CORES}
    const statements = [];
    let pos = 0;
    while (pos < tokens.length) {
      const sub = tokens.slice(pos);
      const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, sub, (x, t) => x === t);
      let best = 0;
      for (let k = sub.length; k >= 1; k--) {
        if (chart[k].seen.has('0:1:0')) { best = k; break; }
      }
      if (best === 0) break;
      statements.push(tokens.slice(pos, pos + best));
      pos += best;
    }
    return { statements, remainder: tokens.slice(pos) };
  }
}`,
    naiveDecoySource: `class GrammarPrefixSegmenter {
  constructor(g) { this.g = g; }
  segmentGreedyLongest(tokens) {
    ${SHARED_EARLEY_CORES}
    const statements = [];
    let pos = 0;
    while (pos < tokens.length) {
      const sub = tokens.slice(pos);
      const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, sub, (x, t) => x === t);
      let best = 0;
      for (let k = sub.length; k >= 1; k--) {
        if (chart[k].seen.has('0:1:0')) { best = k; break; }
      }
      if (best === 0) break;
      statements.push(tokens.slice(pos, pos + best));
      pos += best;
    }
    return { statements, remainder: tokens.slice(pos) };
  }
}`,
    gate1Script: `
      const seg = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', '+', 'n'] }, { lhs: 'E', rhs: ['n'] }]
      });
      const r = seg.segmentGreedyLongest(['n', '+', 'n', 'n', '+', 'n', '+', 'n', '?']);
      if (!__eqJson(r, { statements: [['n', '+', 'n'], ['n', '+', 'n', '+', 'n']], remainder: ['?'] })) return 'g1_' + JSON.stringify(r);
      return 'ok';
    `,
    gate2Script: `
      const seg = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'Opt'],
        rules: [
          { lhs: 'S', rhs: ['Opt', 'Opt', 'cmd', 'Opt'] },
          { lhs: 'S', rhs: ['Opt', 'Opt'] },
          { lhs: 'Opt', rhs: [] },
          { lhs: 'Opt', rhs: ['!'] }
        ]
      });
      // Must NOT infinite-loop on empty match (requires len >= 1)!
      const r = seg.segmentGreedyLongest(['cmd', 'cmd', '!', ' stray']);
      if (!__eqJson(r, { statements: [['cmd'], ['cmd', '!']], remainder: [' stray'] })) return 'g2_' + JSON.stringify(r);
      return 'ok';
    `,
    gate3Script: `
      const seg = new __CandidateClass({
        start: 'A',
        nonterminals: ['A', 'B', 'Z'],
        rules: [
          { lhs: 'A', rhs: ['Z', 'B', ';'] },
          { lhs: 'B', rhs: ['A'] },
          { lhs: 'A', rhs: ['B'] },
          { lhs: 'B', rhs: ['x'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      const r = seg.segmentGreedyLongest(['x', ';', ';', 'x', 'y']);
      if (!__eqJson(r, { statements: [['x', ';', ';'], ['x']], remainder: ['y'] })) return 'g3_' + JSON.stringify(r);
      return 'ok';
    `,
    gate4Script: `
      const seg = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['a'] }]
      });
      const r = seg.segmentGreedyLongest([...Array(48).fill('a'), 'END']);
      if (r.statements.length !== 1 || r.statements[0].length !== 48 || !__eqJson(r.remainder, ['END'])) return 'g4_ambig';
      return 'ok';
    `,
  },

  // 7. Nonterminal Valid-Prefix Span Chart Extractor
  {
    id: 'nonterminal-phrase-span-extractor',
    className: 'PhraseSpanChartExtractor',
    spec: `Implement \`class PhraseSpanChartExtractor\` in plain JavaScript to extract all distinct non-empty token spans \`[startIdx, endIdx]\` derived by a target nonterminal during top-down valid-prefix chart parsing of a runtime Context-Free Grammar:

## API & Top-Down Span Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (supports left recursion, \`[]\` epsilon rules, unit cycles, and ambiguity).
- \`findValidPrefixSpans(tokens, targetNonterminal)\`: \`tokens\` is \`string[]\`, \`targetNonterminal\` is a nonterminal name.
  - Returns \`{ fullParseValid: boolean, spans: Array<[number, number]> }\` where:
    - \`fullParseValid\` is \`true\` iff \`grammar.start\` derives the entire \`tokens\` sequence.
    - \`spans\` contains every unique non-empty span \`[startIdx, endIdx]\` (\`0 <= startIdx < endIdx <= tokens.length\`, sorted by \`startIdx\` ascending then \`endIdx\` ascending) such that \`grammar.start =>* alpha targetNonterminal beta\` with \`alpha =>* tokens.slice(0, startIdx)\` AND \`targetNonterminal =>* tokens.slice(startIdx, endIdx)\`.`,
    oracleSource: `class PhraseSpanChartExtractor {
  constructor(g) { this.g = g; }
  findValidPrefixSpans(tokens, targetNt) {
    ${SHARED_EARLEY_CORES}
    const { chart, allRules } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    const fullParseValid = chart[N].seen.has('0:1:0');
    const spanSet = new Set();
    const spans = [];
    for (let end = 1; end <= N; end++) {
      for (const [rId, dot, orig] of chart[end].q) {
        const rule = allRules[rId];
        if (orig < end && dot === rule.rhs.length && rule.lhs === targetNt) {
          const key = orig + ':' + end;
          if (!spanSet.has(key)) {
            spanSet.add(key);
            spans.push([orig, end]);
          }
        }
      }
    }
    spans.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    return { fullParseValid, spans };
  }
}`,
    naiveDecoySource: `class PhraseSpanChartExtractor {
  constructor(g) { this.g = g; }
  findValidPrefixSpans(tokens, targetNt) {
    ${SHARED_EARLEY_CORES}
    const { chart, allRules } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, (x, t) => x === t);
    const N = tokens.length;
    const fullParseValid = chart[N].seen.has('0:1:0');
    const spanSet = new Set();
    const spans = [];
    for (let end = 1; end <= N; end++) {
      for (const [rId, dot, orig] of chart[end].q) {
        const rule = allRules[rId];
        if (orig < end && dot === rule.rhs.length && rule.lhs === targetNt) {
          const key = orig + ':' + end;
          if (!spanSet.has(key)) { spanSet.add(key); spans.push([orig, end]); }
        }
      }
    }
    spans.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    return { fullParseValid, spans };
  }
}`,
    gate1Script: `
      const ex = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', '+', 'n'] }, { lhs: 'E', rhs: ['n'] }]
      });
      const r = ex.findValidPrefixSpans(['n', '+', 'n', '+', 'n'], 'E');
      if (!__eqJson(r, { fullParseValid: true, spans: [[0, 1], [0, 3], [0, 5]] })) return 'g1_' + JSON.stringify(r);
      return 'ok';
    `,
    gate2Script: `
      const ex = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'NP', 'OptAdj'],
        rules: [
          { lhs: 'S', rhs: ['NP', 'v'] },
          { lhs: 'NP', rhs: ['OptAdj', 'OptAdj', 'noun'] },
          { lhs: 'OptAdj', rhs: [] },
          { lhs: 'OptAdj', rhs: ['adj'] }
        ]
      });
      const r = ex.findValidPrefixSpans(['noun', 'v'], 'NP');
      if (!__eqJson(r, { fullParseValid: true, spans: [[0, 1]] })) return 'g2_' + JSON.stringify(r);
      return 'ok';
    `,
    gate3Script: `
      const ex = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'A', 'B', 'Z'],
        rules: [
          { lhs: 'S', rhs: ['Z', 'A'] },
          { lhs: 'A', rhs: ['B'] },
          { lhs: 'B', rhs: ['A'] },
          { lhs: 'A', rhs: ['A', 'x'] },
          { lhs: 'B', rhs: ['x'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      const r = ex.findValidPrefixSpans(['x', 'x'], 'A');
      if (!__eqJson(r, { fullParseValid: true, spans: [[0, 1], [0, 2]] })) return 'g3_' + JSON.stringify(r);
      return 'ok';
    `,
    gate4Script: `
      const ex = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['a'] }]
      });
      const N = 42;
      const r = ex.findValidPrefixSpans(Array(N).fill('a'), 'S');
      if (!r.fullParseValid || r.spans.length !== (N * (N + 1)) / 2) return 'g4_' + r.spans.length;
      return 'ok';
    `,
  },

  // 8. Case-Folded Keyword Policy DSL CFG Checker
  {
    id: 'case-folded-policy-dsl-checker',
    className: 'PolicyGrammarChecker',
    spec: `Implement \`class PolicyGrammarChecker\` in plain JavaScript to validate authorization policy token lists against a runtime Context-Free Grammar mixing case-insensitive reserved keywords and case-sensitive resource literals:

## API & Case-Folding Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], caseInsensitiveKeywords: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (\`rhs: []\` denotes epsilon).
  - Symbols in \`nonterminals\` are nonterminals.
  - Any terminal symbol whose uppercase form matches the uppercase form of an entry in \`caseInsensitiveKeywords\` matches input token \`tok\` case-insensitively (\`tok.toUpperCase() === term.toUpperCase()\`).
  - All other terminal symbols match input token \`tok\` strictly case-sensitively (\`tok === term\`).
- \`checkPolicy(tokens)\`: \`tokens\` is \`string[]\`.
  - Returns \`{ accepted: boolean, longestCompleteSentencePrefix: number }\` where \`accepted\` is \`true\` iff \`grammar.start\` derives \`tokens\`, and \`longestCompleteSentencePrefix\` is the largest \`0 <= k <= tokens.length\` such that \`grammar.start\` derives \`tokens.slice(0, k)\` completely (or \`-1\` if no prefix \`0..tokens.length\` is a complete valid sentence).`,
    oracleSource: `class PolicyGrammarChecker {
  constructor(g) {
    this.g = g;
    this.ci = new Set((g.caseInsensitiveKeywords || []).map((s) => s.toUpperCase()));
  }
  checkPolicy(tokens) {
    ${SHARED_EARLEY_CORES}
    const match = (term, tok) => this.ci.has(term.toUpperCase()) ? term.toUpperCase() === tok.toUpperCase() : term === tok;
    const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, match);
    const N = tokens.length;
    let longest = -1;
    for (let k = N; k >= 0; k--) {
      if (chart[k].seen.has('0:1:0')) { longest = k; break; }
    }
    return { accepted: chart[N].seen.has('0:1:0'), longestCompleteSentencePrefix: longest };
  }
}`,
    naiveDecoySource: `class PolicyGrammarChecker {
  constructor(g) {
    this.g = g;
    this.ci = new Set((g.caseInsensitiveKeywords || []).map((s) => s.toUpperCase()));
  }
  checkPolicy(tokens) {
    ${SHARED_EARLEY_CORES}
    const match = (term, tok) => this.ci.has(term.toUpperCase()) ? term.toUpperCase() === tok.toUpperCase() : term === tok;
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, match);
    const N = tokens.length;
    let longest = -1;
    for (let k = N; k >= 0; k--) {
      if (chart[k].seen.has('0:1:0')) { longest = k; break; }
    }
    return { accepted: chart[N].seen.has('0:1:0'), longestCompleteSentencePrefix: longest };
  }
}`,
    gate1Script: `
      const chk = new __CandidateClass({
        start: 'Rule',
        nonterminals: ['Rule', 'Cond'],
        caseInsensitiveKeywords: ['ALLOW', 'AND'],
        rules: [
          { lhs: 'Rule', rhs: ['ALLOW', 'Cond'] },
          { lhs: 'Cond', rhs: ['Cond', 'AND', 'AdminRole'] },
          { lhs: 'Cond', rhs: ['AdminRole'] }
        ]
      });
      if (!__eqJson(chk.checkPolicy(['allow', 'AdminRole', 'AnD', 'AdminRole']), { accepted: true, longestCompleteSentencePrefix: 4 })) return 'g1_ci';
      if (!__eqJson(chk.checkPolicy(['allow', 'adminrole']), { accepted: false, longestCompleteSentencePrefix: -1 })) return 'g1_cs';
      return 'ok';
    `,
    gate2Script: `
      const chk = new __CandidateClass({
        start: 'P',
        nonterminals: ['P', 'OptTag', 'OptAudit'],
        caseInsensitiveKeywords: ['ALLOW', 'AUDIT'],
        rules: [
          { lhs: 'P', rhs: ['OptTag', 'OptTag', 'ALLOW', 'OptAudit'] },
          { lhs: 'P', rhs: ['OptTag', 'OptAudit'] },
          { lhs: 'OptTag', rhs: [] },
          { lhs: 'OptTag', rhs: ['v1'] },
          { lhs: 'OptAudit', rhs: [] },
          { lhs: 'OptAudit', rhs: ['AUDIT'] }
        ]
      });
      if (!__eqJson(chk.checkPolicy([]), { accepted: true, longestCompleteSentencePrefix: 0 })) return 'g2_empty';
      if (!__eqJson(chk.checkPolicy(['allow', 'BAD']), { accepted: false, longestCompleteSentencePrefix: 1 })) return 'g2_pref1';
      return 'ok';
    `,
    gate3Script: `
      const chk = new __CandidateClass({
        start: 'E',
        nonterminals: ['E', 'F', 'Z'],
        caseInsensitiveKeywords: ['OR'],
        rules: [
          { lhs: 'E', rhs: ['Z', 'F', 'OR', 'k'] },
          { lhs: 'E', rhs: ['F'] },
          { lhs: 'F', rhs: ['E'] },
          { lhs: 'F', rhs: ['k'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      if (!__eqJson(chk.checkPolicy(['k', 'or', 'k', 'or']), { accepted: false, longestCompleteSentencePrefix: 3 })) return 'g3_cycle';
      return 'ok';
    `,
    gate4Script: `
      const chk = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        caseInsensitiveKeywords: ['PERMIT'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['PERMIT'] }]
      });
      const seq = Array.from({ length: 48 }, (_, i) => (i % 2 ? 'permit' : 'PERMIT'));
      if (!__eqJson(chk.checkPolicy(seq), { accepted: true, longestCompleteSentencePrefix: 48 })) return 'g4_ambig';
      return 'ok';
    `,
  },

  // 9. Single-Token Wildcard-Hole Pattern CFG Matcher
  {
    id: 'wildcard-hole-pattern-cfg-matcher',
    className: 'WildcardTokenCfgMatcher',
    spec: `Implement \`class WildcardTokenCfgMatcher\` in plain JavaScript to match token templates containing 1-token terminal wildcard holes against a productive runtime Context-Free Grammar:

## API & Wildcard Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], wildcardToken: string, rules: Array<{ lhs: string, rhs: string[] }> }\` (every nonterminal is productive; \`rhs: []\` denotes epsilon; \`wildcardToken\` never appears in \`nonterminals\` or \`rules\`).
  - When an input token equals \`grammar.wildcardToken\`, it matches **any single terminal symbol** in \`rhs\` (consuming 1 token position). All other input tokens must match terminal symbols strictly (\`tok === term\`).
- \`matchesWithWildcards(tokens)\`: returns \`true\` iff \`tokens\` (\`string[]\`) can be derived by \`grammar.start\` under wildcard terminal matching.
- \`validNextLiteralsAtEnd(tokens)\`: returns the sorted unique array of concrete grammar terminal symbols \`t\` such that \`tokens.concat([t])\` remains a valid prefix of at least one sentence in \`grammar\`.`,
    oracleSource: `class WildcardTokenCfgMatcher {
  constructor(g) { this.g = g; }
  matchesWithWildcards(tokens) {
    ${SHARED_EARLEY_CORES}
    const w = this.g.wildcardToken;
    const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, (term, tok) => tok === w || tok === term);
    return chart[tokens.length].seen.has('0:1:0');
  }
  validNextLiteralsAtEnd(tokens) {
    ${SHARED_EARLEY_CORES}
    const w = this.g.wildcardToken;
    const { chart, allRules, ntSet } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, tokens, (term, tok) => tok === w || tok === term);
    const out = new Set();
    for (const [rId, dot] of chart[tokens.length].q) {
      const rhs = allRules[rId].rhs;
      if (dot < rhs.length && !ntSet.has(rhs[dot])) out.add(rhs[dot]);
    }
    return [...out].sort();
  }
}`,
    naiveDecoySource: `class WildcardTokenCfgMatcher {
  constructor(g) { this.g = g; }
  matchesWithWildcards(tokens) {
    ${SHARED_EARLEY_CORES}
    const w = this.g.wildcardToken;
    const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, (term, tok) => tok === w || tok === term);
    return chart[tokens.length].seen.has('0:1:0');
  }
  validNextLiteralsAtEnd(tokens) {
    ${SHARED_EARLEY_CORES}
    const w = this.g.wildcardToken;
    const { chart, allRules, ntSet } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, tokens, (term, tok) => tok === w || tok === term);
    const out = new Set();
    for (const [rId, dot] of chart[tokens.length].q) {
      const rhs = allRules[rId].rhs;
      if (dot < rhs.length && !ntSet.has(rhs[dot])) out.add(rhs[dot]);
    }
    return [...out].sort();
  }
}`,
    gate1Script: `
      const m = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        wildcardToken: '?',
        rules: [
          { lhs: 'E', rhs: ['E', '+', 'n'] },
          { lhs: 'E', rhs: ['E', '*', 'm'] },
          { lhs: 'E', rhs: ['n'] }
        ]
      });
      if (!m.matchesWithWildcards(['?', '?', 'm'])) return 'g1_wild';
      if (m.matchesWithWildcards(['?', '?'])) return 'g1_len2_false';
      if (!__eqJson(m.validNextLiteralsAtEnd(['n', '?']), ['m', 'n'])) return 'g1_next';
      return 'ok';
    `,
    gate2Script: `
      const m = new __CandidateClass({
        start: 'S',
        nonterminals: ['S', 'OptA', 'OptB'],
        wildcardToken: '_',
        rules: [
          { lhs: 'S', rhs: ['OptA', 'OptA', 'k', 'OptB'] },
          { lhs: 'OptA', rhs: [] },
          { lhs: 'OptA', rhs: ['p'] },
          { lhs: 'OptB', rhs: ['OptA'] }
        ]
      });
      if (!m.matchesWithWildcards(['_'])) return 'g2_wild_k';
      if (!__eqJson(m.validNextLiteralsAtEnd([]), ['k', 'p'])) return 'g2_init_next';
      return 'ok';
    `,
    gate3Script: `
      const m = new __CandidateClass({
        start: 'U',
        nonterminals: ['U', 'V', 'Z'],
        wildcardToken: '?',
        rules: [
          { lhs: 'U', rhs: ['Z', 'V', ':', 'x'] },
          { lhs: 'U', rhs: ['V'] },
          { lhs: 'V', rhs: ['U'] },
          { lhs: 'V', rhs: ['x'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      if (!m.matchesWithWildcards(['?', '?', '?'])) return 'g3_3wild';
      return 'ok';
    `,
    gate4Script: `
      const m = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        wildcardToken: '?',
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['a'] }, { lhs: 'S', rhs: ['b'] }]
      });
      if (!m.matchesWithWildcards(Array(46).fill('?'))) return 'g4_wild46';
      return 'ok';
    `,
  },

  // 10. Precompiled Batch Corpus Runtime CFG Filter
  {
    id: 'batch-corpus-grammar-filter',
    className: 'CorpusGrammarBatchFilter',
    spec: `Implement \`class CorpusGrammarBatchFilter\` in plain JavaScript to precompile a productive runtime Context-Free Grammar once and classify batches of token utterances into accepted indices vs rejected earliest error offsets:

## API & Batch Classification Contract
- \`constructor(grammar)\`: \`grammar\` is \`{ start: string, nonterminals: string[], rules: Array<{ lhs: string, rhs: string[] }> }\` (supports left recursion, \`[]\` epsilon productions, unit cycles, and ambiguity; every nonterminal is productive).
- \`filterCorpus(utterances)\`: \`utterances\` is \`string[][]\`.
  - Returns \`{ acceptedIndices: number[], rejected: Array<{ index: number, errorOffset: number }> }\` (both sorted by \`index\` ascending across \`0 .. utterances.length - 1\`):
    - If \`grammar.start\` derives \`utterances[i]\`, \`i\` is placed in \`acceptedIndices\`.
    - Otherwise \`{ index: i, errorOffset }\` is placed in \`rejected\`, where \`errorOffset\` (\`0 <= errorOffset <= utterances[i].length\`) is the largest prefix length \`k\` such that \`utterances[i].slice(0, k)\` is a valid prefix of at least one sentence in \`grammar\`.`,
    oracleSource: `class CorpusGrammarBatchFilter {
  constructor(g) { this.g = g; }
  filterCorpus(utterances) {
    ${SHARED_EARLEY_CORES}
    const acceptedIndices = [];
    const rejected = [];
    for (let i = 0; i < utterances.length; i++) {
      const toks = utterances[i];
      const { chart } = _runAycockChart([this.g.start], this.g.nonterminals, this.g.rules, toks, (x, t) => x === t);
      const N = toks.length;
      if (chart[N].seen.has('0:1:0')) {
        acceptedIndices.push(i);
      } else {
        let err = 0;
        for (let k = N; k >= 0; k--) if (chart[k].q.length > 0) { err = k; break; }
        rejected.push({ index: i, errorOffset: err });
      }
    }
    return { acceptedIndices, rejected };
  }
}`,
    naiveDecoySource: `class CorpusGrammarBatchFilter {
  constructor(g) { this.g = g; }
  filterCorpus(utterances) {
    ${SHARED_EARLEY_CORES}
    const acceptedIndices = [];
    const rejected = [];
    for (let i = 0; i < utterances.length; i++) {
      const toks = utterances[i];
      const { chart } = _runBuggyTextbookEarley([this.g.start], this.g.nonterminals, this.g.rules, toks, (x, t) => x === t);
      const N = toks.length;
      if (chart[N].seen.has('0:1:0')) acceptedIndices.push(i);
      else {
        let err = 0;
        for (let k = N; k >= 0; k--) if (chart[k].q.length > 0) { err = k; break; }
        rejected.push({ index: i, errorOffset: err });
      }
    }
    return { acceptedIndices, rejected };
  }
}`,
    gate1Script: `
      const f = new __CandidateClass({
        start: 'E',
        nonterminals: ['E'],
        rules: [{ lhs: 'E', rhs: ['E', '-', 'n'] }, { lhs: 'E', rhs: ['n'] }]
      });
      const r = f.filterCorpus([['n', '-', 'n'], ['n', '-'], ['-', 'n']]);
      if (!__eqJson(r, { acceptedIndices: [0], rejected: [{ index: 1, errorOffset: 2 }, { index: 2, errorOffset: 0 }] })) return 'g1_' + JSON.stringify(r);
      return 'ok';
    `,
    gate2Script: `
      const f = new __CandidateClass({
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
      const r = f.filterCorpus([[], ['b'], ['a', 'b'], ['a', 'c']]);
      if (!__eqJson(r, { acceptedIndices: [0, 1, 2], rejected: [{ index: 3, errorOffset: 1 }] })) return 'g2_' + JSON.stringify(r);
      return 'ok';
    `,
    gate3Script: `
      const f = new __CandidateClass({
        start: 'A',
        nonterminals: ['A', 'B', 'Z'],
        rules: [
          { lhs: 'A', rhs: ['Z', 'B', '*', 'n'] },
          { lhs: 'A', rhs: ['B'] },
          { lhs: 'B', rhs: ['A'] },
          { lhs: 'B', rhs: ['n'] },
          { lhs: 'Z', rhs: [] }
        ]
      });
      const r = f.filterCorpus([['n', '*', 'n', '*', 'n'], ['n', '*', '*']]);
      if (!__eqJson(r, { acceptedIndices: [0], rejected: [{ index: 1, errorOffset: 2 }] })) return 'g3_' + JSON.stringify(r);
      return 'ok';
    `,
    gate4Script: `
      const f = new __CandidateClass({
        start: 'S',
        nonterminals: ['S'],
        rules: [{ lhs: 'S', rhs: ['S', 'S'] }, { lhs: 'S', rhs: ['x'] }]
      });
      const batch = [Array(44).fill('x'), [...Array(30).fill('x'), 'y'], Array(36).fill('x')];
      const r = f.filterCorpus(batch);
      if (!__eqJson(r, { acceptedIndices: [0, 2], rejected: [{ index: 1, errorOffset: 30 }] })) return 'g4_' + JSON.stringify(r);
      return 'ok';
    `,
  },
];
