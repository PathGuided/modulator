export const TASKS_PART1 = [
  // 1. Streaming DLP Secret Token Severity Inspector
  {
    id: 'dlp-secret-severity-stream',
    className: 'DlpSecretStreamInspector',
    spec: `Implement \`class DlpSecretStreamInspector\` inspecting an arbitrarily chunked UTF-16 payload stream against up to \`2,500\` Data-Loss Prevention (DLP) secret rules (stream length up to \`55,000\` characters):

## API & Behavioral Contract
- \`constructor(rules)\`: \`rules\` is an array of \`{ ruleId: string, token: string, severity: number }\`. Ignore rules whose \`token\` is empty \`""\`; distinct rules MAY share an identical \`token\` string and must each be reported independently. Precompile the dictionary once.
- \`inspectChunk(chunk)\`: processes the next string \`chunk\` of the stream (empty chunks return \`[]\`) and returns all rule findings whose **final character** landed inside \`chunk\` (including overlapping matches, prefix/suffix matches, and tokens nested strictly inside longer dictionary tokens).
  - Each finding is \`{ ruleId: string, severity: number, startOffset: number, endOffset: number }\` using 0-based global stream offsets where the matched slice is \`[startOffset, endOffset)\` (\`endOffset - startOffset === token.length\`).
  - Sort the returned array for each \`inspectChunk\` call by \`endOffset\` ascending, then \`severity\` descending, then \`ruleId\` lexicographically (\`< \` / \`>\`).
- \`maxSeveritySeen()\`: returns the highest \`severity\` among all findings detected so far in the current stream (or \`0\` if no findings have matched yet).
- \`resetStream()\`: resets stream cursor and \`maxSeveritySeen\` to \`0\` without rebuilding the compiled dictionary.`,
    oracleSource: `class DlpSecretStreamInspector {
  constructor(rules) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    for (const r of rules) {
      if (!r || !r.token) continue;
      let u = 0;
      for (let i = 0; i < r.token.length; i++) {
        const ch = r.token.charCodeAt(i);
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
      this.own[u].push({ ruleId: r.ruleId, severity: r.severity, len: r.token.length });
    }
    const q = [];
    for (const v of this.next[0].values()) q.push(v);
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
    this.resetStream();
  }
  resetStream() {
    this.state = 0;
    this.offset = 0;
    this.maxSev = 0;
  }
  maxSeveritySeen() {
    return this.maxSev;
  }
  inspectChunk(chunk) {
    const out = [];
    if (!chunk) return out;
    for (let i = 0; i < chunk.length; i++) {
      const ch = chunk.charCodeAt(i);
      let s = this.state;
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      this.state = s;
      this.offset++;
      const stepHits = [];
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) {
          if (info.severity > this.maxSev) this.maxSev = info.severity;
          stepHits.push({
            ruleId: info.ruleId,
            severity: info.severity,
            startOffset: this.offset - info.len,
            endOffset: this.offset,
          });
        }
      }
      if (stepHits.length > 1) {
        stepHits.sort((a, b) => (b.severity - a.severity) || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
      }
      for (const item of stepHits) out.push(item);
    }
    return out;
  }
}`,
    naiveDecoySource: `class DlpSecretStreamInspector {
  constructor(rules) {
    this.next = [new Map()];
    this.fail = [0];
    this.own = [[]];
    for (const r of rules) {
      if (!r || !r.token) continue;
      let u = 0;
      for (const c of r.token) {
        if (!this.next[u].has(c)) {
          this.next[u].set(c, this.next.length);
          this.next.push(new Map());
          this.fail.push(0);
          this.own.push([]);
        }
        u = this.next[u].get(c);
      }
      this.own[u].push(r);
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
    this.resetStream();
  }
  resetStream() { this.state = 0; this.offset = 0; this.maxSev = 0; }
  maxSeveritySeen() { return this.maxSev; }
  inspectChunk(chunk) {
    const out = [];
    for (const c of chunk) {
      while (this.state && !this.next[this.state].has(c)) this.state = this.fail[this.state];
      this.state = this.next[this.state].get(c) ?? 0;
      this.offset++;
      // Missing dictLink closure!
      for (const r of this.own[this.state]) {
        this.maxSev = Math.max(this.maxSev, r.severity);
        out.push({ ruleId: r.ruleId, severity: r.severity, startOffset: this.offset - r.token.length, endOffset: this.offset });
      }
    }
    return out;
  }
}`,
    gate1Script: `
      const rules = [
        { ruleId: 'aws_full', token: 'AKIA_PROD_MASTER', severity: 90 },
        { ruleId: 'env_prod', token: 'PROD', severity: 50 },
        { ruleId: 'inner_odm', token: 'OD_M', severity: 70 },
        { ruleId: 'dup_prod', token: 'PROD', severity: 80 },
        { ruleId: 'u1', token: 'ushers', severity: 40 },
        { ruleId: 'u2', token: 'she', severity: 60 },
        { ruleId: 'u3', token: 'he', severity: 20 },
        { ruleId: 'u4', token: 'hers', severity: 40 },
        { ruleId: 'empty', token: '', severity: 999 },
      ];
      const text = 'AKIA_PROD_MX_ushers';
      const exp = [];
      for (let end = 1; end <= text.length; end++) {
        const step = [];
        for (const r of rules) {
          if (r.token && end >= r.token.length && text.slice(end - r.token.length, end) === r.token) {
            step.push({ ruleId: r.ruleId, severity: r.severity, startOffset: end - r.token.length, endOffset: end });
          }
        }
        step.sort((a, b) => (b.severity - a.severity) || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
        exp.push(...step);
      }
      const insp = new __CandidateClass(rules);
      if (insp.maxSeveritySeen() !== 0) return 'init_maxSev';
      const got = insp.inspectChunk(text);
      if (!__deepEqual(got, exp)) return 'findings_mismatch: got ' + JSON.stringify(got);
      if (insp.maxSeveritySeen() !== 80) return 'maxSev_' + insp.maxSeveritySeen();
      return 'ok';
    `,
    gate2Script: `
      const rules = [
        { ruleId: 'a', token: 'abcdef', severity: 9 },
        { ruleId: 'b', token: 'bcd', severity: 5 },
        { ruleId: 'c', token: 'cde', severity: 7 },
        { ruleId: 'd', token: 'ushers', severity: 3 },
        { ruleId: 'e', token: 'she', severity: 8 },
        { ruleId: 'f', token: 'hers', severity: 4 },
      ];
      const text = 'xx_abcde_ushers_abcdef_yy';
      const insp = new __CandidateClass(rules);
      const ref = insp.inspectChunk(text);
      const refSev = insp.maxSeveritySeen();
      insp.resetStream();
      if (insp.maxSeveritySeen() !== 0) return 'reset_sev_nonzero';
      const by1 = [];
      for (let i = 0; i < text.length; i++) {
        by1.push(...insp.inspectChunk(''));
        by1.push(...insp.inspectChunk(text[i]));
      }
      if (!__deepEqual(by1, ref) || insp.maxSeveritySeen() !== refSev) return '1char_mismatch';
      insp.resetStream();
      const by3 = [];
      for (let i = 0; i < text.length; i += 3) by3.push(...insp.inspectChunk(text.slice(i, i + 3)));
      if (!__deepEqual(by3, ref)) return '3char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const big = [{ ruleId: 'short', token: 'SSSS', severity: 5 }];
      for (let i = 0; i < 2000; i++) {
        big.push({ ruleId: 's' + i, token: 'SSSS' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61], severity: 10 });
      }
      for (let i = 0; i < 499; i++) {
        big.push({ ruleId: 'd' + i, token: 'S'.repeat(20 + i) + 'Z' + i, severity: 10 });
      }
      const insp = new __CandidateClass(big);
      let cnt = 0;
      for (let k = 0; k < 55; k++) cnt += insp.inspectChunk('S'.repeat(1000)).length;
      if (cnt !== 54997 || insp.maxSeveritySeen() !== 5) return 'scale_cnt_' + cnt;
      return 'ok';
    `,
  },

  // 2. Biomedical NER Case-Folded Mention Stream Extractor
  {
    id: 'biomedical-ner-mention-extractor',
    className: 'BiomedicalMentionStream',
    spec: `Implement \`class BiomedicalMentionStream\` extracting case-insensitive biomedical lexicon mentions across an arbitrarily chunked abstract stream (up to \`2,500\` lexicon entries, stream length up to \`55,000\` characters):

## API & Behavioral Contract
- \`constructor(lexicon)\`: \`lexicon\` is an array of \`{ conceptId: string, surfaceForm: string }\` (ignore entries with empty \`surfaceForm\`). Matching is ASCII case-insensitive (\`A-Z\` folded to \`a-z\`), while all reported offsets use exact 0-based character positions in the original stream. Multiple entries may map distinct \`conceptId\`s to the same case-folded \`surfaceForm\`; deduplicate exact duplicate \`(conceptId, foldedSurfaceForm)\` pairs in \`constructor\`.
- \`pushText(chunk)\`: ingests the next string \`chunk\` across arbitrary chunk splits, recording all overlapping, prefix, suffix, and internal-substring lexicon mentions.
- \`mentions()\`: returns all mentions detected so far in the current stream as \`{ conceptId: string, startOffset: number, endOffset: number }[]\`, sorted by \`endOffset\` ascending, then \`startOffset\` ascending, then \`conceptId\` lexicographically.
- \`conceptCounts()\`: returns a plain object \`Record<string, number>\` mapping each \`conceptId\` having \`>= 1\` match to its match count so far.
- \`clearStream()\`: resets stream cursor, mentions, and counts without recompiling the lexicon.`,
    oracleSource: `class BiomedicalMentionStream {
  constructor(lexicon) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    const seen = new Set();
    for (const item of lexicon) {
      if (!item || !item.surfaceForm) continue;
      const form = item.surfaceForm.toLowerCase();
      const key = item.conceptId + '\\0' + form;
      if (seen.has(key)) continue;
      seen.add(key);
      let u = 0;
      for (let i = 0; i < form.length; i++) {
        const ch = form.charCodeAt(i);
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
      this.own[u].push({ conceptId: item.conceptId, len: form.length });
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
    this.clearStream();
  }
  clearStream() {
    this.state = 0;
    this.offset = 0;
    this.hits = [];
    this.counts = new Map();
  }
  pushText(chunk) {
    if (!chunk) return;
    for (let i = 0; i < chunk.length; i++) {
      let ch = chunk.charCodeAt(i);
      if (ch >= 65 && ch <= 90) ch += 32;
      let s = this.state;
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      this.state = s;
      this.offset++;
      const step = [];
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) {
          this.counts.set(info.conceptId, (this.counts.get(info.conceptId) ?? 0) + 1);
          step.push({
            conceptId: info.conceptId,
            startOffset: this.offset - info.len,
            endOffset: this.offset,
          });
        }
      }
      if (step.length > 1) {
        step.sort((a, b) => (a.startOffset - b.startOffset) || (a.conceptId < b.conceptId ? -1 : a.conceptId > b.conceptId ? 1 : 0));
      }
      for (const m of step) this.hits.push(m);
    }
  }
  mentions() {
    return this.hits.slice();
  }
  conceptCounts() {
    const res = {};
    for (const [k, v] of this.counts.entries()) res[k] = v;
    return res;
  }
}`,
    naiveDecoySource: `class BiomedicalMentionStream {
  constructor(lexicon) {
    this.lex = lexicon.filter((x) => x && x.surfaceForm).map((x) => ({ conceptId: x.conceptId, f: x.surfaceForm.toLowerCase() }));
    this.clearStream();
  }
  clearStream() { this.buf = ''; }
  pushText(chunk) { this.buf += chunk; }
  mentions() {
    const low = this.buf.toLowerCase();
    const out = [];
    for (const e of this.lex) {
      let idx = low.indexOf(e.f);
      while (idx !== -1) {
        out.push({ conceptId: e.conceptId, startOffset: idx, endOffset: idx + e.f.length });
        idx = low.indexOf(e.f, idx + 1);
      }
    }
    return out.sort((a, b) => (a.endOffset - b.endOffset) || (a.startOffset - b.startOffset) || (a.conceptId < b.conceptId ? -1 : 1));
  }
  conceptCounts() {
    const c = {};
    for (const m of this.mentions()) c[m.conceptId] = (c[m.conceptId] || 0) + 1;
    return c;
  }
}`,
    gate1Script: `
      const lex = [
        { conceptId: 'C01', surfaceForm: 'Human IL-6 Receptor' },
        { conceptId: 'C02', surfaceForm: 'IL-6' },
        { conceptId: 'C03', surfaceForm: 'IL-6 Receptor' },
        { conceptId: 'C02', surfaceForm: 'il-6' }, // duplicate (conceptId, folded) -> must deduplicate!
        { conceptId: 'C04', surfaceForm: 'il-6' }, // distinct conceptId -> keep!
        { conceptId: 'C05', surfaceForm: 'abcdef' },
        { conceptId: 'C06', surfaceForm: 'bcd' },
      ];
      const text = 'HUMAN il-6 Recept and AbCdE';
      const s = new __CandidateClass(lex);
      s.pushText(text);
      const exp = [
        { conceptId: 'C02', startOffset: 6, endOffset: 10 },
        { conceptId: 'C04', startOffset: 6, endOffset: 10 },
        { conceptId: 'C06', startOffset: 23, endOffset: 26 },
      ];
      if (!__deepEqual(s.mentions(), exp)) return 'g1_mentions: ' + JSON.stringify(s.mentions());
      if (!__deepEqual(s.conceptCounts(), { C02: 1, C04: 1, C06: 1 })) return 'g1_counts: ' + JSON.stringify(s.conceptCounts());
      return 'ok';
    `,
    gate2Script: `
      const lex = [
        { conceptId: 'A', surfaceForm: 'Ushers' },
        { conceptId: 'B', surfaceForm: 'SHE' },
        { conceptId: 'C', surfaceForm: 'he' },
        { conceptId: 'D', surfaceForm: 'Hers' },
      ];
      const text = 'uShErS_UsHeR';
      const s = new __CandidateClass(lex);
      s.pushText(text);
      const refM = s.mentions();
      const refC = s.conceptCounts();
      s.clearStream();
      if (s.mentions().length !== 0 || Object.keys(s.conceptCounts()).length !== 0) return 'clear_failed';
      for (const ch of text) s.pushText(ch);
      if (!__deepEqual(s.mentions(), refM) || !__deepEqual(s.conceptCounts(), refC)) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789';
      const lex = [{ conceptId: 'SHORT', surfaceForm: 'AaAa' }];
      for (let i = 0; i < 1225; i++) {
        lex.push({ conceptId: 'S' + i, surfaceForm: 'aaaa' + alpha[i % 35] + alpha[Math.floor(i / 35) % 35] });
      }
      for (let i = 0; i < 775; i++) {
        lex.push({ conceptId: 'M' + i, surfaceForm: 'aaa' + alpha[i % 35] + alpha[Math.floor(i / 35) % 35] + 'b' });
      }
      for (let i = 0; i < 499; i++) {
        lex.push({ conceptId: 'L' + i, surfaceForm: 'a'.repeat(20 + i) + 'g' + i });
      }
      const s = new __CandidateClass(lex);
      const chunk = 'Aa'.repeat(500);
      for (let k = 0; k < 55; k++) s.pushText(chunk);
      if (s.conceptCounts().SHORT !== 54997) return 'scale_cnt_' + s.conceptCounts().SHORT;
      return 'ok';
    `,
  },

  // 3. Streaming FASTA Genomic Motif Locus Indexer
  {
    id: 'genomic-kmer-motif-indexer',
    className: 'GenomicMotifStreamScanner',
    spec: `Implement \`class GenomicMotifStreamScanner\` indexing variable-length nucleotide motifs across chunked FASTA-wrapped sequence streams (up to \`2,500\` motifs, sequence length up to \`55,000\` bases):

## API & Behavioral Contract
- \`constructor(motifs)\`: \`motifs\` is an array of unique non-empty uppercase strings over \`{A, C, G, T, N}\`. Precompiles the multi-motif matcher once.
- \`feedSequence(chunk)\`: scans \`chunk\` character-by-character across arbitrary chunk splits:
  - Whitespace formatting characters (\`' '\`, \`'\\n'\`, \`'\\r'\`, \`'\\t'\`) MUST be ignored without advancing the base-pair coordinate or breaking matches that span across line wraps!
  - Lowercase base letters (\`'a'\`, \`'c'\`, \`'g'\`, \`'t'\`, \`'n'\`) are treated identically to uppercase (\`'A'\`, \`'C'\`, \`'G'\`, \`'T'\`, \`'N'\`), each advancing the 0-based contiguous base-pair offset by \`1\`.
  - Any other non-nucleotide character (e.g. \`'-'\` gap marker) advances the 0-based base-pair offset by \`1\` and resets any active motif prefix so no motif spans across \`'-'\`.
  - Returns all motif matches completed during \`feedSequence(chunk)\` as \`{ motif: string, bpStart: number, bpEnd: number }[]\` (\`bpEnd - bpStart === motif.length\`, including overlapping and internal-substring motifs), sorted by \`bpEnd\` ascending then \`bpStart\` ascending.
- \`totalHits()\`: returns cumulative match count in the current sequence stream.
- \`resetSequence()\`: resets base-pair coordinate, automaton state, and \`totalHits\` to \`0\` without recompiling \`motifs\`.`,
    oracleSource: `class GenomicMotifStreamScanner {
  constructor(motifs) {
    this.next = [new Int32Array(5).fill(-1)];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    for (const m of motifs) {
      if (!m) continue;
      let u = 0;
      for (let i = 0; i < m.length; i++) {
        const idx = GenomicMotifStreamScanner.code(m.charCodeAt(i));
        let v = this.next[u][idx];
        if (v === -1) {
          v = this.next.length;
          this.next[u][idx] = v;
          this.next.push(new Int32Array(5).fill(-1));
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push(m);
    }
    const q = [];
    for (let c = 0; c < 5; c++) {
      const v = this.next[0][c];
      if (v !== -1) q.push(v);
      else this.next[0][c] = 0;
    }
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (let c = 0; c < 5; c++) {
        const v = this.next[u][c];
        if (v !== -1) {
          const nf = this.next[this.fail[u]][c];
          this.fail[v] = nf;
          this.dict[v] = this.own[nf].length > 0 ? nf : this.dict[nf];
          q.push(v);
        } else {
          this.next[u][c] = this.next[this.fail[u]][c];
        }
      }
    }
    this.resetSequence();
  }
  static code(cc) {
    if (cc >= 97 && cc <= 122) cc -= 32;
    if (cc === 65) return 0; // A
    if (cc === 67) return 1; // C
    if (cc === 71) return 2; // G
    if (cc === 84) return 3; // T
    if (cc === 78) return 4; // N
    return -1;
  }
  resetSequence() {
    this.state = 0;
    this.bp = 0;
    this.hits = 0;
  }
  totalHits() {
    return this.hits;
  }
  feedSequence(chunk) {
    const out = [];
    if (!chunk) return out;
    for (let i = 0; i < chunk.length; i++) {
      const cc = chunk.charCodeAt(i);
      if (cc === 32 || cc === 10 || cc === 13 || cc === 9) continue;
      const idx = GenomicMotifStreamScanner.code(cc);
      this.bp++;
      if (idx === -1) {
        this.state = 0;
        continue;
      }
      const s = this.next[this.state][idx];
      this.state = s;
      const step = [];
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const motif of this.own[h]) {
          this.hits++;
          step.push({ motif, bpStart: this.bp - motif.length, bpEnd: this.bp });
        }
      }
      if (step.length > 1) step.sort((a, b) => a.bpStart - b.bpStart);
      for (const x of step) out.push(x);
    }
    return out;
  }
}`,
    naiveDecoySource: `class GenomicMotifStreamScanner {
  constructor(motifs) { this.motifs = motifs; this.resetSequence(); }
  resetSequence() { this.seq = ''; this.hits = 0; }
  totalHits() { return this.hits; }
  feedSequence(chunk) {
    // Broken per-chunk scan without cross-chunk state or O(N) automaton
    const clean = chunk.replace(/[\\s]/g, '').toUpperCase();
    const base = this.seq.length;
    this.seq += clean;
    const out = [];
    for (const m of this.motifs) {
      let idx = clean.indexOf(m);
      while (idx !== -1) {
        this.hits++;
        out.push({ motif: m, bpStart: base + idx, bpEnd: base + idx + m.length });
        idx = clean.indexOf(m, idx + 1);
      }
    }
    return out.sort((a, b) => (a.bpEnd - b.bpEnd) || (a.bpStart - b.bpStart));
  }
}`,
    gate1Script: `
      const motifs = ['ACGTAC', 'CGTA', 'GTA', 'AC', 'TAC'];
      const raw = 'acg\\n ta - acgtac';
      // Cleaned bp stream: 'A'(0)'C'(1)'G'(2)'T'(3)'A'(4)'-'(5)'A'(6)'C'(7)'G'(8)'T'(9)'A'(10)'C'(11)
      const sc = new __CandidateClass(motifs);
      const got = sc.feedSequence(raw);
      const clean = 'ACGTA-ACGTAC';
      const exp = [];
      for (let end = 1; end <= clean.length; end++) {
        for (const m of motifs) {
          if (end >= m.length && clean.slice(end - m.length, end) === m) {
            exp.push({ motif: m, bpStart: end - m.length, bpEnd: end });
          }
        }
      }
      exp.sort((a, b) => (a.bpEnd - b.bpEnd) || (a.bpStart - b.bpStart));
      if (!__deepEqual(got, exp) || sc.totalHits() !== exp.length) {
        return 'g1_mismatch: got ' + JSON.stringify(got) + ' vs ' + JSON.stringify(exp);
      }
      return 'ok';
    `,
    gate2Script: `
      const motifs = ['ACGTAC', 'CGTA', 'GTA', 'NTAC'];
      const raw = 'ac\\r\\ngt a\\t nta\\ncg tac';
      const sc = new __CandidateClass(motifs);
      const ref = sc.feedSequence(raw);
      const refTot = sc.totalHits();
      sc.resetSequence();
      if (sc.totalHits() !== 0) return 'reset_nonzero';
      const by1 = [];
      for (const ch of raw) by1.push(...sc.feedSequence(ch));
      if (!__deepEqual(by1, ref) || sc.totalHits() !== refTot) return '1char_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const bases = ['C', 'G', 'T', 'N'];
      const motifs = ['AAAA'];
      for (let i = 0; i < 2000; i++) {
        let x = i, tail = '';
        for (let d = 0; d < 5; d++) { tail += ['A', 'C', 'G', 'T', 'N'][x % 5]; x = Math.floor(x / 5); }
        if (tail === 'AAAAA') tail = 'AAAAC';
        // Ensure at least one non-A so it doesn't match 'A...A'
        if (!/[CGTN]/.test(tail)) tail = tail.slice(0, 4) + 'C';
        motifs.push('A' + tail);
      }
      for (let i = 0; i < 520; i++) {
        motifs.push('A'.repeat(20 + i) + bases[i % 4] + bases[(i >> 2) % 4]);
      }
      const uniq = [...new Set(motifs)].slice(0, 2500);
      const sc = new __CandidateClass(uniq);
      for (let k = 0; k < 55; k++) sc.feedSequence('aaAA\\n'.repeat(250)); // 55,000 'A' bases
      if (sc.totalHits() !== 54997) return 'scale_hits_' + sc.totalHits();
      return 'ok';
    `,
  },

  // 4. Binary Magic Header & File-Carving Stream Scanner (Uint8Array)
  {
    id: 'binary-magic-header-carver',
    className: 'BinaryMagicStreamCarver',
    spec: `Implement \`class BinaryMagicStreamCarver\` scanning chunked binary \`Uint8Array\` byte streams for up to \`2,500\` file/frame magic byte signatures (stream size up to \`55,000\` bytes):

## API & Behavioral Contract
- \`constructor(signatures)\`: \`signatures\` is an array of \`{ formatId: string, magicBytes: Uint8Array | number[] }\` where every byte is an integer in \`0..255\` (ignore entries with \`magicBytes.length === 0\`). Distinct \`formatId\`s may share identical byte sequences. Precompiles the byte automaton once.
- \`pushBytes(chunk)\`: \`chunk\` is a \`Uint8Array\` (arbitrary chunk sizes including \`0\`, \`1\`, or \`7\` bytes; byte values include \`0x00\` and \`0xFF\`). Returns all signature hits whose **last byte** landed inside \`chunk\` (including overlapping and internal-subsequence signatures) as \`{ formatId: string, byteStart: number, byteEnd: number }[]\` using 0-based global stream byte offsets \`[byteStart, byteEnd)\`, sorted by \`byteEnd\` ascending, then \`byteStart\` ascending, then \`formatId\` lexicographically.
- \`bytesProcessed()\`: returns total bytes ingested in the current stream so far.
- \`reset()\`: resets byte offset and automaton state to \`0\` without rebuilding \`signatures\`.`,
    oracleSource: `class BinaryMagicStreamCarver {
  constructor(signatures) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.own = [[]];
    for (const s of signatures) {
      if (!s || !s.magicBytes || s.magicBytes.length === 0) continue;
      let u = 0;
      for (let i = 0; i < s.magicBytes.length; i++) {
        const b = s.magicBytes[i] & 0xff;
        let v = this.next[u].get(b);
        if (v === undefined) {
          v = this.next.length;
          this.next[u].set(b, v);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.own.push([]);
        }
        u = v;
      }
      this.own[u].push({ formatId: s.formatId, len: s.magicBytes.length });
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [b, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(b)) f = this.fail[f];
        const nf = this.next[f].get(b) ?? 0;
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
  }
  bytesProcessed() {
    return this.offset;
  }
  pushBytes(chunk) {
    const out = [];
    if (!chunk || chunk.length === 0) return out;
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i] & 0xff;
      let s = this.state;
      while (s !== 0 && !this.next[s].has(b)) s = this.fail[s];
      s = this.next[s].get(b) ?? 0;
      this.state = s;
      this.offset++;
      const step = [];
      for (let h = this.own[s].length > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        for (const info of this.own[h]) {
          step.push({
            formatId: info.formatId,
            byteStart: this.offset - info.len,
            byteEnd: this.offset,
          });
        }
      }
      if (step.length > 1) {
        step.sort((a, b2) => (a.byteStart - b2.byteStart) || (a.formatId < b2.formatId ? -1 : a.formatId > b2.formatId ? 1 : 0));
      }
      for (const hit of step) out.push(hit);
    }
    return out;
  }
}`,
    naiveDecoySource: `class BinaryMagicStreamCarver {
  constructor(signatures) {
    this.sigs = signatures.filter((s) => s && s.magicBytes && s.magicBytes.length > 0);
    this.reset();
  }
  reset() { this.buf = []; }
  bytesProcessed() { return this.buf.length; }
  pushBytes(chunk) {
    const out = [];
    for (let i = 0; i < chunk.length; i++) {
      this.buf.push(chunk[i]);
      const end = this.buf.length;
      for (const s of this.sigs) {
        const m = s.magicBytes;
        if (end >= m.length) {
          let ok = true;
          for (let j = 0; j < m.length; j++) if (this.buf[end - m.length + j] !== m[j]) { ok = false; break; }
          if (ok) out.push({ formatId: s.formatId, byteStart: end - m.length, byteEnd: end });
        }
      }
    }
    return out.sort((a, b) => (a.byteEnd - b.byteEnd) || (a.byteStart - b.byteStart) || (a.formatId < b.formatId ? -1 : 1));
  }
}`,
    gate1Script: `
      const sigs = [
        { formatId: 'long6', magicBytes: new Uint8Array([0x00, 0xff, 0x10, 0x20, 0x30, 0x40]) },
        { formatId: 'inner3', magicBytes: [0xff, 0x10, 0x20] },
        { formatId: 'dup3', magicBytes: new Uint8Array([0xff, 0x10, 0x20]) },
        { formatId: 'tail2', magicBytes: [0x20, 0x30] },
        { formatId: 'ovA', magicBytes: [0xaa, 0xbb, 0xaa] },
      ];
      const payload = new Uint8Array([0x00, 0xff, 0x10, 0x20, 0x30, 0xaa, 0xbb, 0xaa, 0xbb, 0xaa]);
      const exp = [];
      for (let end = 1; end <= payload.length; end++) {
        const step = [];
        for (const s of sigs) {
          const m = s.magicBytes;
          if (end >= m.length) {
            let ok = true;
            for (let j = 0; j < m.length; j++) if (payload[end - m.length + j] !== m[j]) { ok = false; break; }
            if (ok) step.push({ formatId: s.formatId, byteStart: end - m.length, byteEnd: end });
          }
        }
        step.sort((a, b) => (a.byteStart - b.byteStart) || (a.formatId < b.formatId ? -1 : a.formatId > b.formatId ? 1 : 0));
        exp.push(...step);
      }
      const c = new __CandidateClass(sigs);
      const got = c.pushBytes(payload);
      if (!__deepEqual(got, exp) || c.bytesProcessed() !== payload.length) {
        return 'g1_mismatch: ' + JSON.stringify(got);
      }
      return 'ok';
    `,
    gate2Script: `
      const sigs = [
        { formatId: 'f1', magicBytes: [0x00, 0x01, 0x02, 0x03, 0x04] },
        { formatId: 'f2', magicBytes: [0x01, 0x02, 0x03] },
        { formatId: 'f3', magicBytes: [0x03, 0x00, 0x01] },
      ];
      const payload = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x00, 0x01, 0x02, 0x03, 0x04]);
      const c = new __CandidateClass(sigs);
      const ref = c.pushBytes(payload);
      c.reset();
      if (c.bytesProcessed() !== 0) return 'reset_nonzero';
      const by1 = [];
      for (let i = 0; i < payload.length; i++) by1.push(...c.pushBytes(payload.subarray(i, i + 1)));
      if (!__deepEqual(by1, ref) || c.bytesProcessed() !== payload.length) return '1byte_mismatch';
      return 'ok';
    `,
    gate3Script: `
      const sigs = [{ formatId: 'hit4', magicBytes: [0xaa, 0xaa, 0xaa, 0xaa] }];
      for (let i = 0; i < 2499; i++) {
        const len = 12 + (i % 600);
        const arr = new Uint8Array(len + 3);
        arr.fill(0xaa, 0, len);
        arr[len] = 0x55;
        arr[len + 1] = (i >> 8) & 0xff;
        arr[len + 2] = i & 0xff;
        sigs.push({ formatId: 'p' + i, magicBytes: arr });
      }
      const c = new __CandidateClass(sigs);
      const chunk = new Uint8Array(1000).fill(0xaa);
      let cnt = 0;
      for (let k = 0; k < 50; k++) cnt += c.pushBytes(chunk).length;
      if (cnt !== 49997) return 'scale_cnt_' + cnt;
      return 'ok';
    `,
  },

  // 5. Leftmost-Longest Non-Overlapping Macro Template Stream Expander
  {
    id: 'longest-leftmost-macro-expander',
    className: 'MacroTemplateStreamExpander',
    spec: `Implement \`class MacroTemplateStreamExpander\` expanding up to \`2,500\` macro keys across a chunked template text stream (stream length up to \`50,000\` characters) using **leftmost-longest non-overlapping** substitution:

## API & Behavioral Contract
- \`constructor(macroMap)\`: \`macroMap\` is a plain object \`Record<string, string>\` mapping non-empty ASCII macro keys to replacement strings (replacement strings may be empty \`""\` or arbitrary text and are NOT recursively re-expanded).
- Full-stream semantics on text \`S\`: starting at index \`i = 0\`, if one or more keys in \`macroMap\` match \`S\` starting at \`i\`, replace the **longest** matching key \`K\` with \`macroMap[K]\` and advance \`i += K.length\`; otherwise emit \`S[i]\` unchanged and advance \`i += 1\`.
  - Crucial prefix-abort fallback: if \`S\` begins matching a long key that fails before completing (e.g. \`{ "{{USER_ADMIN}}": "root", "USER": "alice" }\` on \`"{{USER_GUEST"\`), index \`0\` emits \`'{'\`, index \`1\` emits \`'{'\`, and index \`2\` MUST still expand \`"USER"\` -> \`"{{alice_GUEST"\`!
- \`writeChunk(chunk)\`: ingests string \`chunk\` across arbitrary chunk splits and returns a string prefix that is already guaranteed safe to emit.
- \`endStream()\`: flushes any remaining buffered tail at end-of-stream, resets internal stream state for a fresh stream, and returns the remaining output string so that \`concat(all writeChunk return values) + endStream()\` equals the exact full-stream leftmost-longest expansion.`,
    oracleSource: `class MacroTemplateStreamExpander {
  constructor(macroMap) {
    this.next = [new Map()];
    this.fail = [0];
    this.dict = [0];
    this.ownLen = [0];
    this.ownVal = [null];
    this.maxLen = 0;
    for (const [k, v] of Object.entries(macroMap || {})) {
      if (!k) continue;
      if (k.length > this.maxLen) this.maxLen = k.length;
      let u = 0;
      for (let i = 0; i < k.length; i++) {
        const ch = k.charCodeAt(i);
        let nx = this.next[u].get(ch);
        if (nx === undefined) {
          nx = this.next.length;
          this.next[u].set(ch, nx);
          this.next.push(new Map());
          this.fail.push(0);
          this.dict.push(0);
          this.ownLen.push(0);
          this.ownVal.push(null);
        }
        u = nx;
      }
      this.ownLen[u] = k.length;
      this.ownVal[u] = String(v);
    }
    const q = [...this.next[0].values()];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (const [ch, v] of this.next[u].entries()) {
        let f = this.fail[u];
        while (f !== 0 && !this.next[f].has(ch)) f = this.fail[f];
        const nf = this.next[f].get(ch) ?? 0;
        this.fail[v] = nf;
        this.dict[v] = this.ownLen[nf] > 0 ? nf : this.dict[nf];
        q.push(v);
      }
    }
    this._reset();
  }
  _reset() {
    this.pending = '';
  }
  _drain(isFinal) {
    const buf = this.pending;
    const n = buf.length;
    if (n === 0) return '';
    // Keep up to maxLen * 2 tail unless final, or run Aho-Corasick over buf to find all matches starting at each offset!
    // Wait: if we retain at least maxLen chars of lookahead from current cursor i (when !isFinal), every decision at i <= n - maxLen is 100% final!
    const safeLimit = isFinal ? n : Math.max(0, n - this.maxLen);
    if (safeLimit === 0 && !isFinal) return '';
    // Find longest match starting at each position in 0..n-1 in O(n + matches) via Aho-Corasick?
    // Even better: only matches starting < safeLimit can affect cursor while i < safeLimit, and their end <= safeLimit + maxLen <= n!
    const scanEnd = isFinal ? n : Math.min(n, safeLimit + this.maxLen);
    const bestLen = new Int32Array(safeLimit);
    const bestState = new Int32Array(safeLimit);
    let s = 0;
    for (let j = 0; j < scanEnd; j++) {
      const ch = buf.charCodeAt(j);
      while (s !== 0 && !this.next[s].has(ch)) s = this.fail[s];
      s = this.next[s].get(ch) ?? 0;
      for (let h = this.ownLen[s] > 0 ? s : this.dict[s]; h !== 0; h = this.dict[h]) {
        const L = this.ownLen[h];
        const st = j + 1 - L;
        if (st < safeLimit && L > bestLen[st]) {
          bestLen[st] = L;
          bestState[st] = h;
        }
      }
    }
    let out = '';
    let i = 0;
    while (i < safeLimit) {
      const L = bestLen[i];
      if (L > 0) {
        out += this.ownVal[bestState[i]];
        i += L;
      } else {
        out += buf[i];
        i++;
      }
    }
    this.pending = buf.slice(i);
    return out;
  }
  writeChunk(chunk) {
    if (!chunk) return '';
    this.pending += chunk;
    if (this.pending.length < Math.max(4096, this.maxLen * 4)) return '';
    return this._drain(false);
  }
  endStream() {
    const tail = this._drain(true);
    this._reset();
    return tail;
  }
}`,
    naiveDecoySource: `class MacroTemplateStreamExpander {
  constructor(macroMap) {
    this.entries = Object.entries(macroMap).sort((a, b) => b[0].length - a[0].length);
    this.buf = '';
  }
  writeChunk(chunk) {
    // Broken: expands per chunk independently!
    let s = chunk;
    for (const [k, v] of this.entries) s = s.split(k).join(v);
    return s;
  }
  endStream() { return ''; }
}`,
    gate1Script: `
      const macros = {
        '{{USER_ADMIN}}': 'root',
        'USER': 'alice',
        'USER_G': 'guest_prefix',
        'SHERLOCK': 'detective',
        'HE': 'pronoun',
        'HER': 'possessive',
        'DROP_ME': '',
      };
      const text = '{{USER_GUEST and {{USER_ADMIN}} met SHERIFF & SHERLOCK [DROP_ME]';
      // Reference leftmost-longest
      let exp = '', i = 0;
      const keys = Object.keys(macros);
      while (i < text.length) {
        let bestK = null;
        for (const k of keys) {
          if (text.startsWith(k, i) && (!bestK || k.length > bestK.length)) bestK = k;
        }
        if (bestK) { exp += macros[bestK]; i += bestK.length; }
        else { exp += text[i]; i++; }
      }
      const ex = new __CandidateClass(macros);
      const got = ex.writeChunk(text) + ex.endStream();
      if (got !== exp) return 'g1_mismatch: got ' + JSON.stringify(got) + ' vs ' + JSON.stringify(exp);
      return 'ok';
    `,
    gate2Script: `
      const macros = {
        'ABCDEFG': '1',
        'BCD': '2',
        'CDE': '3',
        'BCDE': '4',
      };
      const text = 'xABCDEFx_xABCDEFGx_xABCDx';
      const ex = new __CandidateClass(macros);
      const ref = ex.writeChunk(text) + ex.endStream();
      let by1 = '';
      for (const ch of text) by1 += ex.writeChunk(ch);
      by1 += ex.endStream();
      if (by1 !== ref) return '1char_mismatch: got ' + by1 + ' vs ' + ref;
      return 'ok';
    `,
    gate3Script: macroScaleGate(50),
    trialGate3Script: macroScaleGate(52),
  },
];

// Each chunk has 1,000 characters. The original trial exceeded the 50,000-character limit.
function macroScaleGate(chunks) {
  return `
      const alpha = 'bcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const macros = { 'aaaa': 'B' };
      for (let i = 0; i < 2000; i++) {
        macros['aaaa' + alpha[i % 61] + alpha[Math.floor(i / 61) % 61]] = 'X';
      }
      for (let i = 0; i < 499; i++) {
        macros['a'.repeat(20 + i) + 'z' + i] = 'Y';
      }
      const ex = new __CandidateClass(macros);
      let out = '';
      for (let k = 0; k < ${chunks}; k++) out += ex.writeChunk('a'.repeat(1000));
      out += ex.endStream();
      if (out.length !== ${chunks * 250}) return 'scale_len_' + out.length;
      return 'ok';
    `;
}
