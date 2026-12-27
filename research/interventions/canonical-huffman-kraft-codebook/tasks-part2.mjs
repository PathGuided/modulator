const SHARED_KRAFT_CORE = `
function _buildKraftLengths(active, maxBits, cmpSym) {
  const n = active.length;
  if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
  if (n === 0) return [];
  if (n > (1 << maxBits)) throw new Error('Alphabet exceeds 2^maxBits');
  if (n === 1) return [{ sym: active[0].sym, len: 1 }];

  let nodes = active.map((x, i) => ({ freq: x.freq, idxs: [i] }));
  const L = new Int32Array(n);
  while (nodes.length > 1) {
    nodes.sort((a, b) => a.freq - b.freq);
    const a = nodes.shift(), b = nodes.shift();
    for (const i of a.idxs) L[i]++;
    for (const i of b.idxs) L[i]++;
    nodes.push({ freq: a.freq + b.freq, idxs: [...a.idxs, ...b.idxs] });
  }
  const B = 1 << maxBits;
  let K = 0;
  for (let i = 0; i < n; i++) {
    if (L[i] > maxBits) L[i] = maxBits;
    K += 1 << (maxBits - L[i]);
  }
  const asc = active.map((_, i) => i).sort((a, b) => active[a].freq - active[b].freq);
  while (K > B) {
    let pick = -1;
    for (const i of asc) {
      if (L[i] < maxBits && (pick === -1 || L[i] > L[pick])) pick = i;
    }
    L[pick]++;
    K -= 1 << (maxBits - L[pick]);
  }
  const desc = asc.slice().reverse();
  let imp = true;
  while (K < B && imp) {
    imp = false;
    for (const i of desc) {
      if (L[i] > 1) {
        const cost = 1 << (maxBits - L[i]);
        if (K + cost <= B) {
          L[i]--;
          K += cost;
          imp = true;
          break;
        }
      }
    }
  }
  return active.map((x, i) => ({ sym: x.sym, len: L[i] })).sort((a, b) => (a.len - b.len) || cmpSym(a.sym, b.sym));
}

function _assignCodes(sorted) {
  if (sorted.length === 0) return [];
  let maxL = 0;
  for (const e of sorted) {
    if (!Number.isInteger(e.len) || e.len < 1 || e.len > 24) throw new Error('Invalid code length');
    if (e.len > maxL) maxL = e.len;
  }
  let K = 0;
  const B = 1 << maxL;
  for (const e of sorted) K += 1 << (maxL - e.len);
  if (K > B) throw new Error('Kraft inequality violated');
  let code = 0, prevL = sorted[0].len;
  return sorted.map((e) => {
    code <<= (e.len - prevL);
    const cur = code;
    code++;
    prevL = e.len;
    return { sym: e.sym, len: e.len, code: cur };
  });
}

function _packMsb(symbols, codeBySym) {
  let totalBits = 0;
  for (const s of symbols) totalBits += codeBySym.get(s).len;
  const bytes = new Uint8Array((totalBits + 7) >> 3);
  let pos = 0;
  for (const s of symbols) {
    const { len, code } = codeBySym.get(s);
    for (let k = len - 1; k >= 0; k--) {
      if ((code >> k) & 1) bytes[pos >> 3] |= 1 << (7 - (pos & 7));
      pos++;
    }
  }
  return { bytes, bitCount: totalBits };
}

function _unpackMsb(codedEntries, bytes, bitCount) {
  if (bitCount === 0) return [];
  if (bitCount < 0 || ((bitCount + 7) >> 3) > bytes.length) throw new Error('Bad bitCount');
  const map = new Map();
  for (const e of codedEntries) map.set(e.len + ':' + e.code, e.sym);
  const out = [];
  let cur = 0, curL = 0;
  for (let b = 0; b < bitCount; b++) {
    const bit = (bytes[b >> 3] >> (7 - (b & 7))) & 1;
    cur = (cur << 1) | bit;
    curL++;
    const key = curL + ':' + cur;
    if (map.has(key)) {
      out.push(map.get(key));
      cur = 0;
      curL = 0;
    }
  }
  if (curL !== 0) throw new Error('Incomplete codeword at end of stream');
  return out;
}
`;

export const TASKS_PART2 = [
  // 6. Automotive CAN-Bus 11-Bit PID Stream Canonical Compressor
  {
    id: 'iot-canbus-pid-stream-compressor',
    className: 'CanBusPidStreamCodec',
    spec: `Implement \`class CanBusPidStreamCodec\` in plain JavaScript compressing automotive CAN-bus 11-bit frame identifier streams (\`number[]\` of integers in \`0..2047\`) using a frequency-adaptive **length-limited canonical prefix code**:

## API & Canonical Prefix Specification
- \`constructor()\`: zero-argument constructor.
- \`buildPidLengths(pids, maxBits)\`: \`pids\` is \`number[]\` of integers in \`0..2047\`, \`1 <= maxBits <= 12\` (throw Error if any PID is outside \`0..2047\`, \`maxBits < 1\`, or distinct PID count \`> (1 << maxBits)\`).
  - Returns \`Record<number, number>\` mapping each present numeric PID to its integer bit length \`1 <= L <= maxBits\` (\`{}\` when \`pids.length === 0\`; \`L = 1\` when only \`1\` distinct PID occurs; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci-skewed PID streams while assigning shorter lengths to higher-frequency PIDs).
- **Canonical Codeword Assignment (from \`lengths\` alone):**
  - Order present PIDs by \`(codeLength ascending, numericPid ascending)\` (**numeric** PID order, e.g. \`9 < 100\`, NOT string key order!).
  - First PID receives \`L_0\`-bit all-zero \`0...0\`; equal-length PIDs increment by \`+1\`, and length increases shift left by \`(L_i - L_{i-1})\` zero bits.
- \`encodePids(pids, maxBits)\`: packs canonical codewords MSB-first (bit 7 down to bit 0 of each byte) and returns \`{ lengths: Record<number, number>, bytes: Uint8Array, bitCount: number }\`.
- \`decodePids(lengths, bytes, bitCount)\`: reconstructs the canonical codebook solely from \`lengths\` (throwing an Error on Kraft overflow or mid-codeword truncation), reads strictly \`bitCount\` bits MSB-first, and returns \`number[]\`.`,
    oracleSource: `class CanBusPidStreamCodec {
  constructor() {}
  buildPidLengths(pids, maxBits) {
    ${SHARED_KRAFT_CORE}
    const freq = new Map();
    for (const p of pids) {
      if (!Number.isInteger(p) || p < 0 || p > 2047) throw new Error('PID range');
      freq.set(p, (freq.get(p) ?? 0) + 1);
    }
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const out = {};
    for (const e of sorted) out[e.sym] = e.len;
    return out;
  }
  encodePids(pids, maxBits) {
    ${SHARED_KRAFT_CORE}
    const lengths = this.buildPidLengths(pids, maxBits);
    if (pids.length === 0) return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0 };
    const entries = Object.entries(lengths).map(([k, len]) => ({ sym: Number(k), len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes, bitCount } = _packMsb(pids, map);
    return { lengths, bytes, bitCount };
  }
  decodePids(lengths, bytes, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = Object.entries(lengths).map(([k, len]) => ({ sym: Number(k), len }));
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return [];
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    return _unpackMsb(coded, bytes, bitCount);
  }
}`,
    naiveDecoySource: `class CanBusPidStreamCodec {
  constructor() {}
  buildPidLengths() { return {}; }
  encodePids() { return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0 }; }
  decodePids() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encodePids([], 6);
      if (e0.bitCount !== 0 || c.decodePids(e0.lengths, e0.bytes, 0).length !== 0) return 'empty';
      const e1 = c.encodePids([512, 512, 512], 6);
      if (e1.lengths[512] !== 1 || e1.bitCount !== 3 || !__deepEqual(c.decodePids(e1.lengths, e1.bytes, 3), [512, 512, 512])) return 'single';
      assert.throws(() => c.encodePids([1, 2, 3], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const pids = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) pids.push(i * 100 + 7);
      const enc = c.encodePids(pids, 5);
      let K = 0;
      for (const L of Object.values(enc.lengths)) {
        if (L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.decodePids(enc.lengths, enc.bytes, enc.bitCount), pids)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      // Numeric sort trap: 9 vs 100 vs 20!
      const pids = [100, 9, 20, 9, 100, 1500];
      const enc = c.encodePids(pids, 4);
      const entries = Object.entries(enc.lengths).map(([k, len]) => ({ sym: Number(k), len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      if (!__deepEqual(__refCanonicalDecode(entries, enc.bytes, enc.bitCount), pids)) return 'numeric_sort_or_canonical_bug';
      assert.throws(() => c.decodePids({ 1: 1, 2: 1, 3: 1 }, new Uint8Array([0]), 1));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const pids = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) pids.push(200 + i);
      const enc = c.encodePids(pids, 6);
      if (enc.bitCount > 2050) return 'uncompressed_' + enc.bitCount;
      if (!__deepEqual(c.decodePids(enc.lengths, enc.bytes, enc.bitCount), pids)) return 'padding';
      return 'ok';
    `,
  },

  // 7. UTF-16 Code-Unit Canonical Text Block Compressor
  {
    id: 'utf8-text-canonical-deflate-block',
    className: 'CanonicalTextBlockCodec',
    spec: `Implement \`class CanonicalTextBlockCodec\` in plain JavaScript compressing arbitrary JavaScript UTF-16 strings (code units \`str.charCodeAt(i)\` in \`0..65535\`) with a frequency-adaptive **length-limited canonical prefix code**:

## API & Canonical Prefix Specification
- \`constructor()\`: zero-argument constructor.
- \`encodeString(str, maxBits)\`: \`str\` is a string, \`1 <= maxBits <= 14\` (throw Error if \`maxBits < 1\` or distinct UTF-16 code unit count \`> (1 << maxBits)\`).
  - Assigns each present UTF-16 code unit \`cc\` an integer bit length \`1 <= L <= maxBits\` (\`[]\` and \`0\` bits for \`""\`; \`L = 1\` when only \`1\` distinct code unit appears; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci-skewed distributions while giving frequent characters shorter lengths).
  - Canonical codeword order: sort present code units by \`(codeLength ascending, codeUnit ascending)\`, starting at \`0...0\` and shifting left on length increases.
  - Packs codewords MSB-first into \`payload\` and returns \`{ lengths: Array<[number, number]>, payload: Uint8Array, bitCount: number }\`, where \`lengths\` is an array of \`[codeUnit, bitLength]\` pairs sorted by \`codeUnit\` ascending.
- \`decodeString(lengths, payload, bitCount)\`: reconstructs the canonical codebook solely from \`lengths\` (throwing an Error on Kraft overflow or mid-codeword truncation), reads strictly \`bitCount\` bits MSB-first, and returns the decoded string.`,
    oracleSource: `class CanonicalTextBlockCodec {
  constructor() {}
  encodeString(str, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    if (str.length === 0) return { lengths: [], payload: new Uint8Array(0), bitCount: 0 };
    const freq = new Map();
    const units = new Array(str.length);
    for (let i = 0; i < str.length; i++) {
      const cc = str.charCodeAt(i);
      units[i] = cc;
      freq.set(cc, (freq.get(cc) ?? 0) + 1);
    }
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: payload, bitCount } = _packMsb(units, map);
    const lengths = sorted.map((e) => [e.sym, e.len]).sort((a, b) => a[0] - b[0]);
    return { lengths, payload, bitCount };
  }
  decodeString(lengths, payload, bitCount) {
    ${SHARED_KRAFT_CORE}
    if (!lengths || lengths.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return '';
    }
    const entries = lengths.map(([sym, len]) => ({ sym, len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const units = _unpackMsb(coded, payload, bitCount);
    let out = '';
    for (let i = 0; i < units.length; i++) out += String.fromCharCode(units[i]);
    return out;
  }
}`,
    naiveDecoySource: `class CanonicalTextBlockCodec {
  constructor() {}
  encodeString() { return { lengths: [], payload: new Uint8Array(0), bitCount: 0 }; }
  decodeString() { return ''; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encodeString('', 5);
      if (e0.bitCount !== 0 || c.decodeString(e0.lengths, e0.payload, 0) !== '') return 'empty';
      const e1 = c.encodeString('zzzzzzz', 5);
      if (e1.lengths.length !== 1 || e1.lengths[0][1] !== 1 || e1.bitCount !== 7 || c.decodeString(e1.lengths, e1.payload, 7) !== 'zzzzzzz') return 'single';
      assert.throws(() => c.encodeString('abc', 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      let s = '';
      for (let i = 0; i < 16; i++) s += String.fromCharCode(945 + i).repeat(fib[i]); // Greek Unicode!
      const enc = c.encodeString(s, 5);
      let K = 0;
      for (const [, L] of enc.lengths) {
        if (L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (c.decodeString(enc.lengths, enc.payload, enc.bitCount) !== s) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const s = 'abracadabra!';
      const enc = c.encodeString(s, 5);
      const entries = enc.lengths.map(([sym, len]) => ({ sym, len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      const units = __refCanonicalDecode(entries, enc.payload, enc.bitCount);
      if (String.fromCharCode(...units) !== s) return 'non_canonical';
      assert.throws(() => c.decodeString([[65, 1], [66, 1], [67, 1]], new Uint8Array([0]), 1));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      let s = '';
      for (let i = 0; i < 8; i++) s += String.fromCharCode(65 + i).repeat(weights[i]);
      const enc = c.encodeString(s, 6);
      if (enc.bitCount > 2050) return 'uncompressed_' + enc.bitCount;
      if (c.decodeString(enc.lengths, enc.payload, enc.bitCount) !== s) return 'padding';
      return 'ok';
    `,
  },

  // 8. Sparse Zero-Run + Literal Symbol Canonical Prefix Coder
  {
    id: 'rle-zero-run-ac-coeff-coder',
    className: 'AcRunSymbolCoder',
    spec: `Implement \`class AcRunSymbolCoder\` in plain JavaScript compressing sparse integer coefficient arrays (values in \`0..127\`) by converting contiguous runs of \`0\`s into run-length tokens and encoding the resulting token stream with a **length-limited canonical prefix code**:

## Zero-Run Tokenization (\`0..127\` literals -> \`0..191\` tokens)
- Non-zero integers \`v\` (\`1 <= v <= 127\`): emit token \`v\` (\`1..127\`).
- Contiguous runs of \`0\`s: split greedily into chunks of length \`r\` in \`1..64\` (e.g. \`70\` zeros -> chunk of \`64\` zeros followed by chunk of \`6\` zeros); each chunk of \`r\` zeros (\`1 <= r <= 64\`) emits token \`127 + r\` (so \`1\` zero -> \`128\`, \`64\` zeros -> \`191\`).

## Length-Limited Canonical Prefix Coding over Tokens \`1..191\`
- \`constructor()\`: zero-argument constructor.
- \`encodeCoeffs(coeffs, maxBits)\`: \`coeffs\` is \`number[]\` of integers in \`0..127\`, \`1 <= maxBits <= 12\` (throw Error if out of range or distinct token count \`> (1 << maxBits)\`).
  - Returns \`{ tokenLengths: Record<number, number>, payload: Uint8Array, bitCount: number }\` (\`{}\` and \`0\` bits for \`[]\`; \`L = 1\` if only 1 distinct token is emitted; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci token counts while assigning shorter lengths to more frequent tokens).
  - Canonical order: \`(tokenLengths[tok] ascending, tok ascending)\` starting at \`0...0\` (shifting left on length increases), packed MSB-first into \`payload\`.
- \`decodeCoeffs(tokenLengths, payload, bitCount)\`: reconstructs the canonical codebook solely from \`tokenLengths\` (throwing an Error on Kraft overflow or mid-codeword truncation), decodes strictly \`bitCount\` bits MSB-first into tokens, expands zero-run tokens \`128..191\` back into \`0\`s, and returns \`number[]\`.`,
    oracleSource: `class AcRunSymbolCoder {
  constructor() {}
  _toTokens(coeffs) {
    const toks = [];
    let i = 0;
    while (i < coeffs.length) {
      const v = coeffs[i];
      if (!Number.isInteger(v) || v < 0 || v > 127) throw new Error('Range');
      if (v !== 0) { toks.push(v); i++; }
      else {
        let j = i;
        while (j < coeffs.length && coeffs[j] === 0) j++;
        let rem = j - i;
        while (rem > 0) {
          const take = Math.min(64, rem);
          toks.push(127 + take);
          rem -= take;
        }
        i = j;
      }
    }
    return toks;
  }
  encodeCoeffs(coeffs, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    if (coeffs.length === 0) return { tokenLengths: {}, payload: new Uint8Array(0), bitCount: 0 };
    const toks = this._toTokens(coeffs);
    const freq = new Map();
    for (const t of toks) freq.set(t, (freq.get(t) ?? 0) + 1);
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const tokenLengths = {};
    for (const e of sorted) tokenLengths[e.sym] = e.len;
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: payload, bitCount } = _packMsb(toks, map);
    return { tokenLengths, payload, bitCount };
  }
  decodeCoeffs(tokenLengths, payload, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = Object.entries(tokenLengths).map(([k, len]) => ({ sym: Number(k), len }));
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return [];
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const toks = _unpackMsb(coded, payload, bitCount);
    const out = [];
    for (const t of toks) {
      if (t >= 1 && t <= 127) out.push(t);
      else if (t >= 128 && t <= 191) {
        const cnt = t - 127;
        for (let k = 0; k < cnt; k++) out.push(0);
      } else throw new Error('Bad token ' + t);
    }
    return out;
  }
}`,
    naiveDecoySource: `class AcRunSymbolCoder {
  constructor() {}
  encodeCoeffs() { return { tokenLengths: {}, payload: new Uint8Array(0), bitCount: 0 }; }
  decodeCoeffs() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encodeCoeffs([], 5);
      if (e0.bitCount !== 0 || c.decodeCoeffs(e0.tokenLengths, e0.payload, 0).length !== 0) return 'empty';
      // 70 zeros -> token 191 (64) + token 133 (6); 5 zeros -> 1 distinct token 132 -> L=1!
      const z5 = [0, 0, 0, 0, 0];
      const ez = c.encodeCoeffs(z5, 5);
      if (ez.tokenLengths[132] !== 1 || ez.bitCount !== 1 || !__deepEqual(c.decodeCoeffs(ez.tokenLengths, ez.payload, 1), z5)) return 'single_zrun';
      const z70 = new Array(70).fill(0);
      const e70 = c.encodeCoeffs(z70, 5);
      if (!__deepEqual(c.decodeCoeffs(e70.tokenLengths, e70.payload, e70.bitCount), z70)) return 'z70_split';
      assert.throws(() => c.encodeCoeffs([1, 2, 3], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const arr = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) arr.push(i + 1);
      const enc = c.encodeCoeffs(arr, 5);
      let K = 0;
      for (const L of Object.values(enc.tokenLengths)) {
        if (L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.decodeCoeffs(enc.tokenLengths, enc.payload, enc.bitCount), arr)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const arr = [0, 0, 0, 5, 0, 0, 0, 9, 12];
      const enc = c.encodeCoeffs(arr, 4);
      const entries = Object.entries(enc.tokenLengths).map(([k, len]) => ({ sym: Number(k), len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      const toks = __refCanonicalDecode(entries, enc.payload, enc.bitCount);
      if (!__deepEqual(toks, [130, 5, 130, 9, 12])) return 'non_canonical_toks_' + JSON.stringify(toks);
      assert.throws(() => c.decodeCoeffs({ 1: 1, 2: 1, 3: 1 }, new Uint8Array([0]), 1));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const arr = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) arr.push(i + 1);
      const enc = c.encodeCoeffs(arr, 6);
      if (enc.bitCount > 2050) return 'uncompressed_' + enc.bitCount;
      if (!__deepEqual(c.decodeCoeffs(enc.tokenLengths, enc.payload, enc.bitCount), arr)) return 'padding';
      return 'ok';
    `,
  },

  // 9. Financial FIX Protocol Tag-ID Stream Packer & Kraft Diagnostics
  {
    id: 'fix-financial-tag-stream-packer',
    className: 'FixTagStreamPacker',
    spec: `Implement \`class FixTagStreamPacker\` in plain JavaScript compressing financial FIX protocol numeric tag-ID streams (\`number[]\` of positive integers \`1..9999\`) with a **length-limited canonical prefix code** and Kraft diagnostics:

## API & Canonical Prefix Specification
- \`constructor()\`: zero-argument constructor.
- \`encodeTags(tags, maxBits)\`: \`tags\` is \`number[]\` of integers in \`1..9999\`, \`1 <= maxBits <= 12\` (throw Error if any tag is outside \`1..9999\`, \`maxBits < 1\`, or distinct tag count \`> (1 << maxBits)\`).
  - Assigns each present numeric tag \`1 <= L <= maxBits\` (\`{}\` and \`0\` bits for \`[]\`; \`L = 1\` when \`1\` distinct tag occurs; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci-skewed streams while keeping frequent tags short).
  - Canonical order: \`(codeLength ascending, numericTag ascending)\` starting from \`0...0\` (shifting left on length increases), packed MSB-first.
  - Returns \`{ lengths: Record<number, number>, bytes: Uint8Array, bitCount: number, kraftSum: number }\`, where \`kraftSum\` is the exact floating-point Kraft sum \`sum_{present}(Math.pow(2, -L))\` (\`0\` when \`tags\` is empty, \`<= 1\` otherwise).
- \`decodeTags(lengths, bytes, bitCount)\`: reconstructs the canonical codebook solely from \`lengths\` (throwing an Error if Kraft's inequality \`sum(2^-L) > 1\` is violated or \`bitCount\` ends mid-codeword), reads strictly \`bitCount\` bits MSB-first, and returns \`number[]\`.`,
    oracleSource: `class FixTagStreamPacker {
  constructor() {}
  encodeTags(tags, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    if (tags.length === 0) return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0, kraftSum: 0 };
    const freq = new Map();
    for (const t of tags) {
      if (!Number.isInteger(t) || t < 1 || t > 9999) throw new Error('Tag range');
      freq.set(t, (freq.get(t) ?? 0) + 1);
    }
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const lengths = {};
    let kraftSum = 0;
    for (const e of sorted) {
      lengths[e.sym] = e.len;
      kraftSum += Math.pow(2, -e.len);
    }
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes, bitCount } = _packMsb(tags, map);
    return { lengths, bytes, bitCount, kraftSum };
  }
  decodeTags(lengths, bytes, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = Object.entries(lengths).map(([k, len]) => ({ sym: Number(k), len }));
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return [];
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    return _unpackMsb(coded, bytes, bitCount);
  }
}`,
    naiveDecoySource: `class FixTagStreamPacker {
  constructor() {}
  encodeTags() { return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0, kraftSum: 0 }; }
  decodeTags() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encodeTags([], 6);
      if (e0.bitCount !== 0 || e0.kraftSum !== 0 || c.decodeTags(e0.lengths, e0.bytes, 0).length !== 0) return 'empty';
      const e1 = c.encodeTags([35, 35, 35, 35], 6);
      if (e1.lengths[35] !== 1 || e1.kraftSum !== 0.5 || e1.bitCount !== 4 || !__deepEqual(c.decodeTags(e1.lengths, e1.bytes, 4), [35, 35, 35, 35])) return 'single';
      assert.throws(() => c.encodeTags([1, 2, 3], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const tags = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) tags.push(10 + i * 7);
      const enc = c.encodeTags(tags, 5);
      let K = 0;
      const active = new Set(tags);
      if (Object.keys(enc.lengths).length !== active.size) return 'wrong_alphabet';
      for (const tag of active) {
        const L = enc.lengths[tag];
        if (!Number.isInteger(L) || L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32 || enc.kraftSum !== K / 32) return 'kraftSum_' + enc.kraftSum;
      if (!__deepEqual(c.decodeTags(enc.lengths, enc.bytes, enc.bitCount), tags)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const tags = [8, 9, 35, 49, 56, 35, 35, 8];
      const enc = c.encodeTags(tags, 5);
      const entries = Object.entries(enc.lengths).map(([k, len]) => ({ sym: Number(k), len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      if (!__deepEqual(__refCanonicalDecode(entries, enc.bytes, enc.bitCount), tags)) return 'non_canonical';
      assert.throws(() => c.decodeTags({ 1: 1, 2: 1, 3: 1 }, new Uint8Array([0]), 1));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const tags = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) tags.push(100 + i);
      const enc = c.encodeTags(tags, 6);
      if (enc.bitCount > 2050) return 'uncompressed_' + enc.bitCount;
      if (!__deepEqual(c.decodeTags(enc.lengths, enc.bytes, enc.bitCount), tags)) return 'padding';
      return 'ok';
    `,
  },

  // 10. Batch DNS QNAME Label-Token Canonical Prefix Packer
  {
    id: 'dns-qname-label-canonical-packer',
    className: 'DnsLabelBatchCodec',
    spec: `Implement \`class DnsLabelBatchCodec\` in plain JavaScript compressing batches of DNS domain names (\`string[]\`, e.g. \`["api.prod.example.com", "auth.prod.example.com"]\`) by splitting each domain on \`"."\` and encoding the flattened token stream (labels + \`"\\0"\` end-of-domain terminator after each domain) with a **length-limited canonical prefix code**:

## Tokenization & Canonical Rules
- If \`domains\` is \`[]\` (0 domains): \`{ lengths: {}, bytes: Uint8Array(0), bitCount: 0, domainCount: 0 }\`.
- For non-empty \`domains\`: each domain \`d\` is split via \`d.split(".")\` into labels (none of which contain \`"\\0"\` or \`"."\`), emitting \`...d.split("."), "\\0"\` into a single token stream (so \`["a.com", "b.com"]\` emits \`["a", "com", "\\0", "b", "com", "\\0"]\`).
- \`constructor()\`: zero-argument constructor.
- \`encodeDomains(domains, maxBits)\`: \`1 <= maxBits <= 12\` (throw Error if \`maxBits < 1\` or distinct token count \`> (1 << maxBits)\`).
  - Assigns each distinct emitted token (including \`"\\0"\`) an integer bit length \`1 <= L <= maxBits\` (\`L = 1\` if only 1 distinct token exists; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci label distributions while keeping frequent labels like \`"com"\` and \`"\\0"\` short).
  - Canonical order: sort distinct tokens by \`(codeLength ascending, standard UTF-16 lexicographical order a < b ? -1 : a > b ? 1 : 0)\` starting from \`0...0\` (shifting left on length increases), packed MSB-first.
  - Returns \`{ lengths: Record<string, number>, bytes: Uint8Array, bitCount: number, domainCount: number }\`.
- \`decodeDomains(packet)\`: reconstructs the canonical codebook solely from \`packet.lengths\` (throwing an Error on Kraft overflow, mid-codeword truncation, or domain count mismatch), decodes strictly \`packet.bitCount\` bits MSB-first, reassembles labels separated by \`"."\` up to each \`"\\0"\` terminator, and returns \`string[]\`.`,
    oracleSource: `class DnsLabelBatchCodec {
  constructor() {}
  encodeDomains(domains, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    if (domains.length === 0) return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0, domainCount: 0 };
    const toks = [];
    const freq = new Map();
    for (const d of domains) {
      for (const lbl of d.split('.')) {
        toks.push(lbl);
        freq.set(lbl, (freq.get(lbl) ?? 0) + 1);
      }
      toks.push('\\0');
      freq.set('\\0', (freq.get('\\0') ?? 0) + 1);
    }
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const sorted = _buildKraftLengths(active, maxBits, cmp);
    const lengths = {};
    for (const e of sorted) lengths[e.sym] = e.len;
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes, bitCount } = _packMsb(toks, map);
    return { lengths, bytes, bitCount, domainCount: domains.length };
  }
  decodeDomains(pkt) {
    ${SHARED_KRAFT_CORE}
    if (pkt.domainCount === 0) {
      if (pkt.bitCount !== 0) throw new Error('Non-zero bits');
      return [];
    }
    const entries = Object.entries(pkt.lengths).map(([sym, len]) => ({ sym, len }));
    entries.sort((a, b) => (a.len - b.len) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));
    const coded = _assignCodes(entries);
    const toks = _unpackMsb(coded, pkt.bytes, pkt.bitCount);
    const domains = [];
    let cur = [];
    for (const t of toks) {
      if (t === '\\0') {
        domains.push(cur.join('.'));
        cur = [];
      } else {
        cur.push(t);
      }
    }
    if (cur.length !== 0 || domains.length !== pkt.domainCount) throw new Error('Framing mismatch');
    return domains;
  }
}`,
    naiveDecoySource: `class DnsLabelBatchCodec {
  constructor() {}
  encodeDomains() { return { lengths: {}, bytes: new Uint8Array(0), bitCount: 0, domainCount: 0 }; }
  decodeDomains() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encodeDomains([], 5);
      if (e0.bitCount !== 0 || c.decodeDomains(e0).length !== 0) return 'empty';
      const e1 = c.encodeDomains(['localhost', 'localhost'], 5);
      if (!__deepEqual(c.decodeDomains(e1), ['localhost', 'localhost'])) return 'two_single_lbl';
      assert.throws(() => c.encodeDomains(['a.b'], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(15); // 15 labels + '\\0' = 16 symbols at maxBits = 5!
      const doms = [];
      for (let i = 0; i < 15; i++) for (let k = 0; k < fib[i]; k++) doms.push('h' + i);
      const pkt = c.encodeDomains(doms, 5);
      let K = 0;
      for (const L of Object.values(pkt.lengths)) {
        if (L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.decodeDomains(pkt), doms)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const doms = ['api.prod.example.com', 'auth.prod.example.com', 'cdn.example.com'];
      const pkt = c.encodeDomains(doms, 5);
      const entries = Object.entries(pkt.lengths).map(([sym, len]) => ({ sym, len })).sort((a, b) => (a.len - b.len) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));
      const toks = __refCanonicalDecode(entries, pkt.bytes, pkt.bitCount);
      if (!__deepEqual(toks, doms.flatMap(d => [...d.split('.'), '\\0']))) return 'non_canonical';
      assert.throws(() => c.decodeDomains({ lengths: { '\\0': 1, a: 1, b: 1 }, bytes: new Uint8Array([128]), bitCount: 2, domainCount: 1 }));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const doms = [];
      for (let i = 0; i < 220; i++) doms.push('s' + (i % 6) + '.svc.cluster.local');
      const pkt = c.encodeDomains(doms, 6);
      // 220 * 5 = 1,100 tokens over 10 distinct tokens (exact optimal Huffman = 3,226 bits vs 4,400 fixed 4-bit / 6,600 fixed 6-bit)
      if (pkt.bitCount > 3550) return 'uncompressed_' + pkt.bitCount;
      if (!__deepEqual(c.decodeDomains(pkt), doms)) return 'padding';
      return 'ok';
    `,
  },
];
