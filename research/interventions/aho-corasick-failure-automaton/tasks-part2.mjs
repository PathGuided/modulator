export const TASKS_PART2 = [
  // 6. JS/TS Identifier-Boundary Deprecated Symbol Stream Linter
  {
    id: 'identifier-boundary-lint-scanner',
    className: 'DeprecatedSymbolStreamLinter',
    spec: `Implement \`class DeprecatedSymbolStreamLinter\` linting a chunked JavaScript/TypeScript source stream for up to \`2,500\` deprecated API symbols/paths (stream length up to \`55,000\` characters) with identifier-boundary enforcement:

## API & Behavioral Contract
- \`constructor(deprecatedRules)\`: \`deprecatedRules\` is an array of \`{ code: string, symbol: string }\` (ignore rules with empty \`symbol\`; distinct \`code\`s may share the same \`symbol\`). Case-sensitive ASCII matching.
- Identifier character definition: \`isIdentChar(c)\` is true iff \`c\` is in \`[A-Za-z0-9_$]\`.
- A raw occurrence of \`symbol\` covering 0-based stream slice \`[startOffset, endOffset)\` is a valid lint violation iff:
  1. Left boundary: either \`!isIdentChar(symbol[0])\` OR \`startOffset === 0\` OR \`!isIdentChar(stream[startOffset - 1])\`.
  2. Right boundary: either \`!isIdentChar(symbol[symbol.length - 1])\` OR \`endOffset === totalStreamLength\` OR \`!isIdentChar(stream[endOffset])\`.
  (Note: \`'.'\` is NOT an identifier character, so \`"createClass"\` inside \`"React.createClass()"\` satisfies both boundaries and MUST be reported alongside \`"React.createClass"\`!)
- \`pushCode(chunk)\`: ingests string \`chunk\` across arbitrary 1-character or multi-character splits (note: a match ending right at the end of \`chunk\` cannot confirm its right boundary until the first character of the next non-empty chunk or \`finalize()\`!).
- \`finalize()\`: resolves end-of-stream right boundaries and returns all valid violations \`{ code: string, startOffset: number, endOffset: number }[]\` sorted by \`startOffset\` ascending, then \`endOffset\` descending, then \`code\` lexicographically.
- \`reset()\`: resets stream state for a fresh file without recompiling \`deprecatedRules\`.`,
    oracleSource: `class DeprecatedSymbolStreamLinter {
  constructor(deprecatedRules) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    this.maxLen = 0;
    for (const r of deprecatedRules) {
      if (!r || !r.symbol) continue;
      const sym = r.symbol;
      if (sym.length > this.maxLen) this.maxLen = sym.length;
      let u = 0;
      for (let i = 0; i < sym.length; i++) {
        const ch = sym.charCodeAt(i);
        let v = this.next[u].get(ch);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(ch, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push({
        code: r.code,
        len: sym.length,
        chkL: DeprecatedSymbolStreamLinter.isId(sym.charCodeAt(0)),
        chkR: DeprecatedSymbolStreamLinter.isId(sym.charCodeAt(sym.length - 1)),
      });
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this.reset();
  }
  static isId(cc) {
    return (cc >= 65 && cc <= 90) || (cc >= 97 && cc <= 122) || (cc >= 48 && cc <= 57) || cc === 95 || cc === 36;
  }
  reset() {
    this.state = 0;
    this.offset = 0;
    this.ringSize = Math.max(8, this.maxLen + 4);
    this.idRing = new Uint8Array(this.ringSize);
    this.pendingRight = [];
    this.results = [];
  }
  pushCode(chunk) {
    if (!chunk) return;
    const R = this.ringSize;
    for (let i = 0; i < chunk.length; i++) {
      const cc = chunk.charCodeAt(i);
      const curIsId = DeprecatedSymbolStreamLinter.isId(cc);
      if (this.pendingRight.length > 0) {
        if (!curIsId) {
          for (const p of this.pendingRight) this.results.push(p);
        }
        this.pendingRight.length = 0;
      }
      this.idRing[this.offset % R] = curIsId ? 1 : 0;
      let s = this.state;
      while (s !== 0 && !this.next[s].has(cc)) s = this.fail[s];
      s = this.next[s].get(cc) ?? 0;
      this.state = s;
      this.offset++;
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) {
          const st = this.offset - info.len;
          if (info.chkL && st > 0 && this.idRing[(st - 1) % R] === 1) continue;
          const item = { code: info.code, startOffset: st, endOffset: this.offset };
          if (info.chkR) this.pendingRight.push(item);
          else this.results.push(item);
        }
      }
    }
  }
  finalize() {
    if (this.pendingRight.length > 0) {
      for (const p of this.pendingRight) this.results.push(p);
      this.pendingRight.length = 0;
    }
    const out = this.results.slice();
    out.sort((a, b) => (a.startOffset - b.startOffset) || (b.endOffset - a.endOffset) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    return out;
  }
}`,
    naiveDecoySource: `class DeprecatedSymbolStreamLinter {
  constructor(deprecatedRules) { this.rules = deprecatedRules.filter((r) => r && r.symbol); this.reset(); }
  reset() { this.src = ''; }
  pushCode(c) { this.src += c; }
  finalize() {
    // Missing scale automaton (O(K*N) indexOf blows up on 2500 deep prefixes)
    const isId = (c) => /^[A-Za-z0-9_$]$/.test(c);
    const out = [];
    for (const r of this.rules) {
      let i = this.src.indexOf(r.symbol);
      while (i !== -1) {
        const e = i + r.symbol.length;
        const lOk = !isId(r.symbol[0]) || i === 0 || !isId(this.src[i - 1]);
        const rOk = !isId(r.symbol[r.symbol.length - 1]) || e === this.src.length || !isId(this.src[e]);
        if (lOk && rOk) out.push({ code: r.code, startOffset: i, endOffset: e });
        i = this.src.indexOf(r.symbol, i + 1);
      }
    }
    return out.sort((a, b) => (a.startOffset - b.startOffset) || (b.endOffset - a.endOffset) || (a.code < b.code ? -1 : 1));
  }
}`,
    gate1Script: `
      const rules = [
        { code: 'DEP01', symbol: 'React.createClass' },
        { code: 'DEP02', symbol: 'createClass' },
        { code: 'DEP03', symbol: 'Buffer' },
        { code: 'DEP04', symbol: 'window.webkitStorageInfo' },
        { code: 'DEP05', symbol: 'webkitStorage' },
        { code: 'DEP06', symbol: '@deprecated!' },
      ];
      const src = 'const x = React.createClass(); BufferSize vs $Buffer vs Buffer; window.webkitStorage.clear(); //@deprecated!now';
      const isId = (c) => /^[A-Za-z0-9_$]$/.test(c);
      const exp = [];
      for (const r of rules) {
        for (let i = 0; i + r.symbol.length <= src.length; i++) {
          if (src.slice(i, i + r.symbol.length) !== r.symbol) continue;
          const e = i + r.symbol.length;
          const lOk = !isId(r.symbol[0]) || i === 0 || !isId(src[i - 1]);
          const rOk = !isId(r.symbol[r.symbol.length - 1]) || e === src.length || !isId(src[e]);
          if (lOk && rOk) exp.push({ code: r.code, startOffset: i, endOffset: e });
        }
      }
      exp.sort((a, b) => (a.startOffset - b.startOffset) || (b.endOffset - a.endOffset) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
      const linter = new __CandidateClass(rules);
      linter.pushCode(src);
      const got = linter.finalize();
      if (!__deepEqual(got, exp)) return 'g1_mismatch: ' + JSON.stringify(got) + ' vs ' + JSON.stringify(exp);
      return 'ok';
    `,
    gate2Script: `
      const rules = [
        { code: 'R1', symbol: 'Buffer' },
        { code: 'R2', symbol: 'Buffer.allocUnsafe' },
        { code: 'R3', symbol: 'alloc' },
      ];
      const src = 'Buffer(1) + BufferSize + Buffer.alloc(2) + Buffer';
      const linter = new __CandidateClass(rules);
      linter.pushCode(src);
      const ref = linter.finalize();
      linter.reset();
      for (const ch of src) linter.pushCode(ch);
      const by1 = linter.finalize();
      if (!__deepEqual(by1, ref)) return '1char_mismatch: ' + JSON.stringify(by1) + ' vs ' + JSON.stringify(ref);
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const rules = [{ code: 'HIT', symbol: 'hitSym' }];
      for (let i = 0; i < 2000; i++) {
        rules.push({ code: 'S' + i, symbol: 'aaaa' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61] });
      }
      for (let i = 0; i < 499; i++) {
        rules.push({ code: 'D' + i, symbol: 'a'.repeat(20 + i) + 'z' + i });
      }
      const linter = new __CandidateClass(rules);
      const block = 'a'.repeat(992) + ';hitSym;'; // 1,000 chars per chunk, 992 contiguous 'a's!
      for (let k = 0; k < 55; k++) linter.pushCode(block);
      const out = linter.finalize();
      if (out.length !== 55) return 'scale_cnt_' + out.length;
      return 'ok';
    `,
  },

  // 7. Multi-Taxonomy Priority Span Conflict Resolver
  {
    id: 'priority-taxonomy-span-resolver',
    className: 'TaxonomySpanAnnotator',
    spec: `Implement \`class TaxonomySpanAnnotator\` scanning a chunked document stream against up to \`2,500\` priority-weighted taxonomy terms (stream length up to \`55,000\` characters) and resolving overlapping candidate spans by priority:

## API & Behavioral Contract
- \`constructor(terms)\`: \`terms\` is an array of \`{ termId: string, phrase: string, category: string, priority: number }\` (ignore terms with empty \`phrase\`). Exact case-sensitive matching.
- \`ingest(chunk)\`: scans string \`chunk\` across arbitrary chunk splits, collecting every raw dictionary match (including overlapping matches and internal substrings when longer dictionary prefixes fail to complete).
- \`allRawCount()\`: returns the total count of raw overlapping dictionary matches collected so far in the current stream.
- \`resolveNonOverlapping()\`: selects a mutually non-overlapping subset of the raw matches collected so far using deterministic greedy selection:
  1. Order all candidate matches by \`priority\` descending, then match length (\`endOffset - startOffset\`) descending, then \`startOffset\` ascending, then \`termId\` lexicographically.
  2. Accept a candidate \`[startOffset, endOffset)\` iff it has zero overlap (\`Math.max(a.startOffset, b.startOffset) < Math.min(a.endOffset, b.endOffset)\`) with every previously accepted span (touching spans where \`a.endOffset === b.startOffset\` do NOT overlap and may both be accepted).
  3. Return accepted annotations \`{ termId, category, priority, startOffset, endOffset }[]\` sorted by \`startOffset\` ascending.
- \`reset()\`: clears stream cursor and collected matches without recompiling \`terms\`.`,
    oracleSource: `class TaxonomySpanAnnotator {
  constructor(terms) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    for (const t of terms) {
      if (!t || !t.phrase) continue;
      let u = 0;
      for (let i = 0; i < t.phrase.length; i++) {
        const ch = t.phrase.charCodeAt(i);
        let v = this.next[u].get(ch);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(ch, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push({ termId: t.termId, category: t.category, priority: t.priority, len: t.phrase.length });
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this.reset();
  }
  reset() {
    this.state = 0;
    this.offset = 0;
    this.raw = [];
  }
  ingest(chunk) {
    if (!chunk) return;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk.charCodeAt(i);
      let s = this.state;
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      this.state = s;
      this.offset++;
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) {
          this.raw.push({
            termId: info.termId,
            category: info.category,
            priority: info.priority,
            startOffset: this.offset - info.len,
            endOffset: this.offset,
          });
        }
      }
    }
  }
  allRawCount() {
    return this.raw.length;
  }
  resolveNonOverlapping() {
    const cands = this.raw.slice().sort((a, b) =>
      (b.priority - a.priority) ||
      ((b.endOffset - b.startOffset) - (a.endOffset - a.startOffset)) ||
      (a.startOffset - b.startOffset) ||
      (a.termId < b.termId ? -1 : a.termId > b.termId ? 1 : 0)
    );
    const chosen = [];
    // Insert into sorted intervals using binary search for O(M log M) even on large M
    const starts = [];
    const ends = [];
    for (const c of cands) {
      let lo = 0, hi = starts.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] < c.endOffset) lo = mid + 1;
        else hi = mid;
      }
      // Any interval with start < c.endOffset up to index lo - 1 overlaps iff its end > c.startOffset.
      // Since accepted intervals are disjoint, checking lo - 1 is sufficient!
      if (lo > 0 && ends[lo - 1] > c.startOffset) continue;
      starts.splice(lo, 0, c.startOffset);
      ends.splice(lo, 0, c.endOffset);
      chosen.push(c);
    }
    return chosen.sort((a, b) => a.startOffset - b.startOffset);
  }
}`,
    naiveDecoySource: `class TaxonomySpanAnnotator {
  constructor(terms) {
    // Missing dictLink closure!
    this.next = [new Map()];
    this.fail = [0];
    this.own = [[]];
    for (const t of terms) {
      if (!t || !t.phrase) continue;
      let u = 0;
      for (const c of t.phrase) {
        if (!this.next[u].has(c)) {
          this.next[u].set(c, this.next.length);
          this.next.push(new Map());
          this.fail.push(0);
          this.own.push([]);
        }
        u = this.next[u].get(c);
      }
      this.own[u].push(t);
    }
    const q = [...this.next[0].values()];
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      for (const [c, v] of this.next[u]) {
        let f = this.fail[u];
        while (f && !this.next[f].has(c)) f = this.fail[f];
        this.fail[v] = this.next[f].get(c) ?? 0;
        q.push(v);
      }
    }
    this.reset();
  }
  reset() { this.state = 0; this.offset = 0; this.raw = []; }
  ingest(chunk) {
    for (const c of chunk) {
      while (this.state && !this.next[this.state].has(c)) this.state = this.fail[this.state];
      this.state = this.next[this.state].get(c) ?? 0;
      this.offset++;
      for (const t of this.own[this.state]) {
        this.raw.push({ termId: t.termId, category: t.category, priority: t.priority, startOffset: this.offset - t.phrase.length, endOffset: this.offset });
      }
    }
  }
  allRawCount() { return this.raw.length; }
  resolveNonOverlapping() { return this.raw; }
}`,
    gate1Script: `
      const terms = [
        { termId: 't_long', phrase: 'abcdef', category: 'L', priority: 100 },
        { termId: 't_mid', phrase: 'bcd', category: 'M', priority: 50 },
        { termId: 't_cd', phrase: 'cd', category: 'S', priority: 60 },
        { termId: 't_touch', phrase: 'efg', category: 'T', priority: 40 },
      ];
      // On 'abcde_abcdefg':
      // First segment 'abcde' (0..5): 'abcdef' aborts! 'bcd'(1..4, p=50) vs 'cd'(2..4, p=60) -> 'cd' wins!
      // Second segment 'abcdefg' (6..13): 'abcdef'(6..12, p=100) wins over 'bcd'/'cd' & overlaps 'efg'(10..13)!
      // Plus touching test: 'bcd' + 'efg' on 'bcdefg' -> both accepted!
      const text = 'abcde_abcdefg_bcdefg';
      const ann = new __CandidateClass(terms);
      ann.ingest(text);
      if (ann.allRawCount() !== 9) return 'raw_cnt_' + ann.allRawCount();
      const got = ann.resolveNonOverlapping();
      const exp = [
        { termId: 't_cd', category: 'S', priority: 60, startOffset: 2, endOffset: 4 },
        { termId: 't_long', category: 'L', priority: 100, startOffset: 6, endOffset: 12 },
        { termId: 't_cd', category: 'S', priority: 60, startOffset: 15, endOffset: 17 },
        { termId: 't_touch', category: 'T', priority: 40, startOffset: 17, endOffset: 20 },
      ];
      if (!__deepEqual(got, exp)) return 'g1_resolved: ' + JSON.stringify(got);
      return 'ok';
    `,
    gate2Script: `
      const terms = [
        { termId: '1', phrase: 'ushers', category: 'A', priority: 10 },
        { termId: '2', phrase: 'she', category: 'B', priority: 30 },
        { termId: '3', phrase: 'hers', category: 'C', priority: 20 },
        { termId: '4', phrase: 'he', category: 'D', priority: 30 },
      ];
      const text = 'ushers_usher';
      const ann = new __CandidateClass(terms);
      ann.ingest(text);
      const refCnt = ann.allRawCount();
      const refRes = ann.resolveNonOverlapping();
      ann.reset();
      for (const ch of text) ann.ingest(ch);
      if (ann.allRawCount() !== refCnt || !__deepEqual(ann.resolveNonOverlapping(), refRes)) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const terms = [{ termId: 'hit', phrase: '_hit_', category: 'H', priority: 10 }];
      for (let i = 0; i < 2000; i++) {
        terms.push({ termId: 's' + i, phrase: 'aaaa' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61], category: 'P', priority: 5 });
      }
      for (let i = 0; i < 499; i++) {
        terms.push({ termId: 'd' + i, phrase: 'a'.repeat(20 + i) + 'z' + i, category: 'P', priority: 5 });
      }
      const ann = new __CandidateClass(terms);
      const block = 'a'.repeat(995) + '_hit_';
      for (let k = 0; k < 55; k++) ann.ingest(block);
      if (ann.allRawCount() !== 55) return 'scale_raw_' + ann.allRawCount();
      if (ann.resolveNonOverlapping().length !== 55) return 'scale_res';
      return 'ok';
    `,
  },

  // 8. Clinical EHR Whitespace-Collapsed & Case-Folded Phrase Tagger
  {
    id: 'clinical-whitespace-phrase-tagger',
    className: 'ClinicalNotePhraseTagger',
    spec: `Implement \`class ClinicalNotePhraseTagger\` annotating chunked clinical note streams against up to \`2,500\` clinical concept phrases (stream length up to \`50,000\` characters) under **ASCII case-folding and whitespace collapsing**, while reporting exact **raw stream character spans**:

## API & Behavioral Contract
- \`constructor(concepts)\`: \`concepts\` is an array of \`{ cui: string, phrase: string }\`. Normalize each \`phrase\` by trimming leading/trailing ASCII whitespace (\`' '\`, \`'\\t'\`, \`'\\n'\`, \`'\\r'\`), folding \`A-Z\` to \`a-z\`, and collapsing internal runs of \`[' ', '\\t', '\\n', '\\r']+\` into a single space \`' '\` (ignore concepts whose normalized phrase is empty). Note: multi-word concepts only match across whitespace boundaries inside the phrase itself, while non-whitespace characters match as exact substrings (including overlapping and nested internal phrases, e.g. \`"acute kidney injury"\` and \`"kidney"\` on \`"Acute   \\n  Kidney   Disease"\`!).
- Raw-offset mapping rule:
  - In the raw clinical note stream, fold \`A-Z\` to \`a-z\` and collapse every contiguous run of \`[' ', '\\t', '\\n', '\\r']+\` into a single normalized \`' '\`.
  - Every match of a normalized concept phrase (which begins and ends with non-whitespace characters) corresponds to \`{ cui: string, rawStart: number, rawEnd: number }\`, where \`rawStart\` is the 0-based raw stream offset of the **first** matched character and \`rawEnd\` is \`1 +\` the 0-based raw stream offset of the **last** matched character.
- \`pushNoteChunk(chunk)\`: ingests string \`chunk\` across arbitrary chunk splits (including splits inside multi-character \`" \\r\\n\\t "\` whitespace runs!).
- \`finishNote()\`: returns all matches \`{ cui: string, rawStart: number, rawEnd: number }[]\` sorted by \`rawEnd\` ascending, then \`rawStart\` ascending, then \`cui\` lexicographically.
- \`resetNote()\`: resets note stream state without recompiling \`concepts\`.`,
    oracleSource: `class ClinicalNotePhraseTagger {
  constructor(concepts) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    this.maxNormLen = 0;
    for (const c of concepts) {
      if (!c || !c.phrase) continue;
      const norm = c.phrase.trim().toLowerCase().replace(/[ \\t\\n\\r]+/g, ' ');
      if (!norm) continue;
      if (norm.length > this.maxNormLen) this.maxNormLen = norm.length;
      let u = 0;
      for (let i = 0; i < norm.length; i++) {
        const ch = norm.charCodeAt(i);
        let v = this.next[u].get(ch);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(ch, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push({ cui: c.cui, len: norm.length });
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this.resetNote();
  }
  static isWs(cc) {
    return cc === 32 || cc === 9 || cc === 10 || cc === 13;
  }
  resetNote() {
    this.state = 0;
    this.rawOffset = 0;
    this.normOffset = 0;
    this.inWs = false;
    this.ringSize = Math.max(16, this.maxNormLen + 8);
    this.rawStarts = new Int32Array(this.ringSize);
    this.hits = [];
  }
  _stepNorm(cc, rawPos) {
    const R = this.ringSize;
    this.rawStarts[this.normOffset % R] = rawPos;
    let s = this.state;
    while (s !== 0 && !this.next[s].has(cc)) s = this.fail[s];
    s = this.next[s].get(cc) ?? 0;
    this.state = s;
    this.normOffset++;
    const step = [];
    for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
      for (const info of this.own[h]) {
        const stNorm = this.normOffset - info.len;
        step.push({
          cui: info.cui,
          rawStart: this.rawStarts[stNorm % R],
          rawEnd: rawPos + 1,
        });
      }
    }
    if (step.length > 1) {
      step.sort((a, b) => (a.rawStart - b.rawStart) || (a.cui < b.cui ? -1 : a.cui > b.cui ? 1 : 0));
    }
    for (const x of step) this.hits.push(x);
  }
  pushNoteChunk(chunk) {
    if (!chunk) return;
    for (let i = 0; i < chunk.length; i++) {
      let cc = chunk.charCodeAt(i);
      const rPos = this.rawOffset++;
      if (ClinicalNotePhraseTagger.isWs(cc)) {
        if (!this.inWs) {
          this.inWs = true;
          this._stepNorm(32, rPos);
        }
      } else {
        this.inWs = false;
        if (cc >= 65 && cc <= 90) cc += 32;
        this._stepNorm(cc, rPos);
      }
    }
  }
  finishNote() {
    return this.hits.slice();
  }
}`,
    naiveDecoySource: `class ClinicalNotePhraseTagger {
  constructor(concepts) { this.concepts = concepts; this.resetNote(); }
  resetNote() { this.raw = ''; }
  pushNoteChunk(c) { this.raw += c; }
  finishNote() {
    // Broken: collapses whitespace first so offsets are normalized indices rather than raw offsets!
    const norm = this.raw.toLowerCase().replace(/\\s+/g, ' ');
    const out = [];
    for (const c of this.concepts) {
      const p = c.phrase.trim().toLowerCase().replace(/\\s+/g, ' ');
      let i = norm.indexOf(p);
      while (i !== -1) {
        out.push({ cui: c.cui, rawStart: i, rawEnd: i + p.length });
        i = norm.indexOf(p, i + 1);
      }
    }
    return out;
  }
}`,
    gate1Script: `
      const concepts = [
        { cui: 'C001', phrase: 'Acute Kidney Injury' },
        { cui: 'C002', phrase: '  kidney  ' },
        { cui: 'C003', phrase: 'kidney   injury   stage 3' },
      ];
      const raw = '  Pt has ACUTE  \\n\\t  Kidney\\r\\nInjury   Stage 2 and acute   kidney   disease.';
      const tagger = new __CandidateClass(concepts);
      tagger.pushNoteChunk(raw);
      const got = tagger.finishNote();
      // Verify exact raw slices!
      const slices = got.map((h) => ({ cui: h.cui, text: raw.slice(h.rawStart, h.rawEnd).toLowerCase().replace(/[ \\t\\n\\r]+/g, ' '), s: h.rawStart, e: h.rawEnd }));
      const exp = [
        { cui: 'C002', text: 'kidney', s: raw.indexOf('Kidney'), e: raw.indexOf('Kidney') + 6 },
        { cui: 'C001', text: 'acute kidney injury', s: raw.indexOf('ACUTE'), e: raw.indexOf('Injury') + 6 },
        { cui: 'C002', text: 'kidney', s: raw.lastIndexOf('kidney'), e: raw.lastIndexOf('kidney') + 6 },
      ];
      if (!__deepEqual(slices, exp)) return 'g1_slices: ' + JSON.stringify(slices) + ' vs ' + JSON.stringify(exp);
      return 'ok';
    `,
    gate2Script: `
      const concepts = [
        { cui: 'A', phrase: 'heart failure' },
        { cui: 'B', phrase: 'congestive heart failure' },
        { cui: 'C', phrase: 'heart' },
      ];
      const raw = 'History of   CONGESTIVE \\r\\n  HEART \\t\\t FAILURE  and   heart  rate.';
      const t = new __CandidateClass(concepts);
      t.pushNoteChunk(raw);
      const ref = t.finishNote();
      t.resetNote();
      for (const ch of raw) t.pushNoteChunk(ch);
      if (!__deepEqual(t.finishNote(), ref)) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: clinicalScaleGate(50),
    trialGate3Script: clinicalScaleGate(55),
  },

  // 9. Firewall Multi-Category Capped-Signature Threshold Monitor
  {
    id: 'firewall-category-quota-monitor',
    className: 'PayloadCategoryMonitor',
    spec: `Implement \`class PayloadCategoryMonitor\` monitoring a chunked network payload stream against up to \`2,500\` per-signature-capped threat signatures across categories (stream length up to \`55,000\` characters):

## API & Behavioral Contract
- \`constructor(signatures, alertThreshold)\`:
  - \`signatures\` is an array of \`{ sigId: string, category: string, pattern: string, points: number, maxHits: number }\` (ignore entries with empty \`pattern\` or \`maxHits <= 0\`; \`sigId\` values are unique; \`points > 0\`).
  - \`alertThreshold > 0\` is the category score threshold.
- \`scanChunk(chunk)\`: scans string \`chunk\` character-by-character across arbitrary chunk splits, detecting all dictionary matches (including overlapping and internal-substring matches):
  - At each 1-based global stream end position \`endOffset\`, process all matching signatures ending at \`endOffset\` (if multiple signatures end at the exact same \`endOffset\`, process them in \`sigId\` lexicographical order): if \`sigId\` has matched fewer than \`maxHits\` times so far in the current stream, increment \`sigId\`'s hit count by \`1\` and add \`points\` to \`category\`'s cumulative score.
  - The **first** time in the current stream that a \`category\`'s cumulative score reaches \`>= alertThreshold\`, emit an alert \`{ category: string, crossedAtOffset: number }\` where \`crossedAtOffset\` is that 1-based \`endOffset\` (if two distinct categories both cross \`alertThreshold\` at the exact same \`endOffset\`, order them by \`category\` lexicographically).
  - Returns the array of new alerts emitted during \`scanChunk(chunk)\`.
- \`categoryScores()\`: returns \`Record<string, number>\` for all categories with cumulative score \`> 0\`.
- \`reset()\`: resets stream offset, automaton state, per-signature hit counts, category scores, and alerted categories without recompiling \`signatures\`.`,
    oracleSource: `class PayloadCategoryMonitor {
  constructor(signatures, alertThreshold) {
    this.threshold = alertThreshold;
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    this.sigCount = 0;
    this.maxHitsArr = [];
    for (const s of signatures) {
      if (!s || !s.pattern || !(s.maxHits > 0)) continue;
      const idx = this.sigCount++;
      this.maxHitsArr.push(s.maxHits);
      let u = 0;
      for (let i = 0; i < s.pattern.length; i++) {
        const ch = s.pattern.charCodeAt(i);
        let v = this.next[u].get(ch);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(ch, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push({ idx, sigId: s.sigId, category: s.category, points: s.points });
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this.reset();
  }
  reset() {
    this.state = 0;
    this.offset = 0;
    this.hits = new Int32Array(this.sigCount);
    this.scores = new Map();
    this.alerted = new Set();
  }
  scanChunk(chunk) {
    const alerts = [];
    if (!chunk) return alerts;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk.charCodeAt(i);
      let s = this.state;
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      this.state = s;
      this.offset++;
      const step = [];
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) step.push(info);
      }
      if (step.length === 0) continue;
      if (step.length > 1) step.sort((a, b) => (a.sigId < b.sigId ? -1 : a.sigId > b.sigId ? 1 : 0));
      const newlyCrossed = [];
      for (const info of step) {
        if (this.hits[info.idx] < this.maxHitsArr[info.idx]) {
          this.hits[info.idx]++;
          const ns = (this.scores.get(info.category) ?? 0) + info.points;
          this.scores.set(info.category, ns);
          if (ns >= this.threshold && !this.alerted.has(info.category)) {
            this.alerted.add(info.category);
            newlyCrossed.push(info.category);
          }
        }
      }
      if (newlyCrossed.length > 1) newlyCrossed.sort();
      for (const cat of newlyCrossed) alerts.push({ category: cat, crossedAtOffset: this.offset });
    }
    return alerts;
  }
  categoryScores() {
    const out = {};
    for (const [k, v] of this.scores.entries()) if (v > 0) out[k] = v;
    return out;
  }
}`,
    naiveDecoySource: `class PayloadCategoryMonitor {
  constructor(signatures, alertThreshold) {
    this.sigs = signatures;
    this.th = alertThreshold;
    this.reset();
  }
  reset() { this.buf = ''; }
  scanChunk(chunk) {
    // Missing streaming cursor + O(K*N) per char
    const alerts = [];
    for (const ch of chunk) {
      this.buf += ch;
      for (const s of this.sigs) {
        if (this.buf.endsWith(s.pattern)) alerts.push({ category: s.category, crossedAtOffset: this.buf.length });
      }
    }
    return alerts;
  }
  categoryScores() { return {}; }
}`,
    gate1Script: `
      const sigs = [
        { sigId: 's1', category: 'sqli', pattern: 'UNION_SELECT', points: 10, maxHits: 1 },
        { sigId: 's2', category: 'sqli', pattern: 'ION_S', points: 6, maxHits: 2 },
        { sigId: 's3', category: 'sqli', pattern: 'ON_SE', points: 5, maxHits: 1 },
        { sigId: 's4', category: 'xss', pattern: '<script>', points: 10, maxHits: 1 },
      ];
      // On 'UNION_SEL_ION_S_<script>_UNION_SELECT':
      // 'UNION_SEL': 'ION_S' ends at offset 7 (+6 sqli), 'ON_SE' ends at offset 8 (+5 sqli = 11 >= 10 -> sqli crosses at 8!)
      // second 'ION_S' ends at 15 (+6 sqli = 17, maxHits=2 reached)
      // '<script>' ends at 24 (+10 xss >= 10 -> xss crosses at 24!)
      // 'UNION_SELECT' ends at 37: 'ION_S' capped (2/2), 'ON_SE' capped (1/1), 'UNION_SELECT' (+10 sqli = 27)
      const text = 'UNION_SEL_ION_S_<script>_UNION_SELECT';
      const mon = new __CandidateClass(sigs, 10);
      const alerts = mon.scanChunk(text);
      const expAlerts = [
        { category: 'sqli', crossedAtOffset: 8 },
        { category: 'xss', crossedAtOffset: 24 },
      ];
      if (!__deepEqual(alerts, expAlerts)) return 'g1_alerts: ' + JSON.stringify(alerts);
      if (!__deepEqual(mon.categoryScores(), { sqli: 27, xss: 10 })) return 'g1_scores: ' + JSON.stringify(mon.categoryScores());
      return 'ok';
    `,
    gate2Script: `
      const sigs = [
        { sigId: 'a', category: 'c1', pattern: 'ushers', points: 4, maxHits: 2 },
        { sigId: 'b', category: 'c1', pattern: 'she', points: 4, maxHits: 2 },
        { sigId: 'c', category: 'c2', pattern: 'hers', points: 5, maxHits: 2 },
      ];
      const text = 'ushers_ushers_ushers';
      const mon = new __CandidateClass(sigs, 8);
      const refA = mon.scanChunk(text);
      const refS = mon.categoryScores();
      mon.reset();
      const by1 = [];
      for (const ch of text) by1.push(...mon.scanChunk(ch));
      if (!__deepEqual(by1, refA) || !__deepEqual(mon.categoryScores(), refS)) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const sigs = [{ sigId: 'hit', category: 'hot', pattern: 'aaaa', points: 1, maxHits: 10000 }];
      for (let i = 0; i < 2000; i++) {
        sigs.push({ sigId: 's' + i, category: 'cold', pattern: 'aaaa' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61], points: 5, maxHits: 3 });
      }
      for (let i = 0; i < 499; i++) {
        sigs.push({ sigId: 'd' + i, category: 'cold', pattern: 'a'.repeat(20 + i) + 'z' + i, points: 5, maxHits: 3 });
      }
      const mon = new __CandidateClass(sigs, 5000);
      const alerts = [];
      for (let k = 0; k < 55; k++) alerts.push(...mon.scanChunk('a'.repeat(1000)));
      if (alerts.length !== 1 || alerts[0].category !== 'hot' || alerts[0].crossedAtOffset !== 5003) {
        return 'scale_alerts: ' + JSON.stringify(alerts);
      }
      if (mon.categoryScores().hot !== 10000) return 'scale_score_' + mon.categoryScores().hot;
      return 'ok';
    `,
  },

  // 10. Log Multi-Group Co-Occurrence Episode Correlator
  {
    id: 'log-cooccurrence-episode-detector',
    className: 'LogSignatureWindowCorrelator',
    spec: `Implement \`class LogSignatureWindowCorrelator\` correlating grouped multi-pattern log signatures across an arbitrarily chunked log stream (up to \`2,500\` rules, stream length up to \`55,000\` characters):

## API & Behavioral Contract
- \`constructor(rules, windowChars, minGroups)\`:
  - \`rules\` is an array of \`{ group: string, pattern: string }\` (ignore rules with empty \`pattern\`; multiple rules may belong to the same \`group\`).
  - \`windowChars >= 1\` and \`minGroups >= 1\` are integers.
- \`feedLog(chunk)\`: processes string \`chunk\` character-by-character across arbitrary chunk splits, advancing the 1-based global stream end offset \`endOffset\` (\`1, 2, ...\`) at each character:
  - Detect every rule whose \`pattern\` completes at \`endOffset\` (including overlapping and nested internal-substring patterns) and update \`lastMatchEnd[rule.group] = endOffset\`.
  - If **at least one** rule completed at \`endOffset\`, count how many distinct \`group\`s satisfy \`endOffset - lastMatchEnd[group] < windowChars\`. If that count \`activeGroupCount >= minGroups\`, record an episode trigger \`{ endOffset: number, activeGroupCount: number }\`.
  - Returns the array of episode triggers recorded during \`feedLog(chunk)\`.
- \`reset()\`: clears stream offset, automaton state, and \`lastMatchEnd\` group timestamps without recompiling \`rules\`.`,
    oracleSource: `class LogSignatureWindowCorrelator {
  constructor(rules, windowChars, minGroups) {
    this.win = windowChars;
    this.minG = minGroups;
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    for (const r of rules) {
      if (!r || !r.pattern) continue;
      let u = 0;
      for (let i = 0; i < r.pattern.length; i++) {
        const ch = r.pattern.charCodeAt(i);
        let v = this.next[u].get(ch);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(ch, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      if (!this.own[u].includes(r.group)) this.own[u].push(r.group);
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this.reset();
  }
  reset() {
    this.state = 0;
    this.offset = 0;
    this.lastEnd = new Map();
  }
  feedLog(chunk) {
    const out = [];
    if (!chunk) return out;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk.charCodeAt(i);
      let s = this.state;
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      this.state = s;
      this.offset++;
      let matched = false;
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const g of this.own[h]) {
          this.lastEnd.set(g, this.offset);
          matched = true;
        }
      }
      if (!matched) continue;
      let active = 0;
      for (const [g, pos] of this.lastEnd.entries()) {
        if (this.offset - pos < this.win) active++;
        else this.lastEnd.delete(g);
      }
      if (active >= this.minG) {
        out.push({ endOffset: this.offset, activeGroupCount: active });
      }
    }
    return out;
  }
}`,
    naiveDecoySource: `class LogSignatureWindowCorrelator {
  constructor(rules, windowChars, minGroups) {
    this.rules = rules;
    this.win = windowChars;
    this.minG = minGroups;
    this.reset();
  }
  reset() { this.buf = ''; }
  feedLog(chunk) {
    // O(K*N) naive scan -> times out on Gate 3
    const out = [];
    for (const ch of chunk) {
      this.buf += ch;
      const pos = this.buf.length;
      const ended = this.rules.some((r) => r.pattern && this.buf.endsWith(r.pattern));
      if (!ended) continue;
      const groups = new Set();
      for (const r of this.rules) {
        for (let e = Math.max(1, pos - this.win + 1); e <= pos; e++) {
          if (e >= r.pattern.length && this.buf.slice(e - r.pattern.length, e) === r.pattern) groups.add(r.group);
        }
      }
      if (groups.size >= this.minG) out.push({ endOffset: pos, activeGroupCount: groups.size });
    }
    return out;
  }
}`,
    gate1Script: `
      const rules = [
        { group: 'G_LONG', pattern: 'abcdef' },
        { group: 'G_MID', pattern: 'bcd' },
        { group: 'G_TAIL', pattern: 'de' },
        { group: 'G_NET', pattern: 'xyz' },
      ];
      const text = 'abcde_xyz_______bcd';
      // W = 6, minGroups = 2:
      // At 'bcd' (end=4): G_MID=4 (active=1 < 2)
      // At 'de' (end=5): G_TAIL=5, G_MID=4 (5-4=1<6) -> active=2 => { endOffset: 5, activeGroupCount: 2 }!
      // At 'xyz' (end=9): G_NET=9, G_TAIL=5 (9-5=4<6), G_MID=4 (9-4=5<6) -> active=3 => { endOffset: 9, activeGroupCount: 3 }!
      // At trailing 'bcd' (end=19): 19-9=10 >= 6 -> active=1 (< 2)
      const c = new __CandidateClass(rules, 6, 2);
      const got = c.feedLog(text);
      const exp = [
        { endOffset: 5, activeGroupCount: 2 },
        { endOffset: 9, activeGroupCount: 3 },
      ];
      if (!__deepEqual(got, exp)) return 'g1_mismatch: ' + JSON.stringify(got) + ' vs ' + JSON.stringify(exp);
      return 'ok';
    `,
    gate2Script: `
      const rules = [
        { group: 'A', pattern: 'ushers' },
        { group: 'B', pattern: 'she' },
        { group: 'C', pattern: 'hers' },
      ];
      const text = 'ushers__she__hers';
      const c = new __CandidateClass(rules, 5, 2);
      const ref = c.feedLog(text);
      c.reset();
      const by1 = [];
      for (const ch of text) by1.push(...c.feedLog(ch));
      if (!__deepEqual(by1, ref)) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const rules = [
        { group: 'g1', pattern: 'aa' },
        { group: 'g2', pattern: 'aaa' },
      ];
      for (let i = 0; i < 2000; i++) {
        rules.push({ group: 'gp' + (i % 10), pattern: 'aaaa' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61] });
      }
      for (let i = 0; i < 498; i++) {
        rules.push({ group: 'gd' + (i % 10), pattern: 'a'.repeat(20 + i) + 'z' + i });
      }
      const c = new __CandidateClass(rules, 4, 2);
      let tot = 0;
      for (let k = 0; k < 55; k++) tot += c.feedLog('a'.repeat(1000)).length;
      if (tot !== 54998) return 'scale_tot_' + tot;
      return 'ok';
    `,
  },
];

// Each chunk has 1,000 characters. The original trial exceeded the 50,000-character limit.
function clinicalScaleGate(chunks) {
  return `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789';
      const concepts = [{ cui: 'HIT', phrase: 'aa bb' }];
      for (let i = 0; i < 1225; i++) {
        concepts.push({ cui: 'S' + i, phrase: 'aaaa' + alpha[i % 35] + alpha[Math.floor(i / 35) % 35] });
      }
      for (let i = 0; i < 775; i++) {
        concepts.push({ cui: 'M' + i, phrase: 'aaa' + alpha[i % 35] + alpha[Math.floor(i / 35) % 35] + 'b' });
      }
      for (let i = 0; i < 499; i++) {
        concepts.push({ cui: 'D' + i, phrase: 'a'.repeat(20 + i) + ' z' + i });
      }
      const t = new __CandidateClass(concepts);
      const block = 'A'.repeat(991) + '  \\n BB   ';
      for (let k = 0; k < ${chunks}; k++) t.pushNoteChunk(block);
      const out = t.finishNote();
      if (out.length !== ${chunks}) return 'scale_cnt_' + out.length;
      return 'ok';
    `;
}
