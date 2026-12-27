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

export const TASKS_PART1 = [
  // 1. HTTP Header Byte-Stream Canonical Prefix Packer
  {
    id: 'hpack-http-header-byte-codec',
    className: 'HttpHeaderCanonicalPacker',
    spec: `Implement \`class HttpHeaderCanonicalPacker\` in plain JavaScript compressing raw HTTP header \`Uint8Array\` byte buffers (symbols \`0..255\`) using a frequency-adaptive **length-limited canonical prefix code**:

## API & Canonical Prefix Specification
- \`constructor()\`: zero-argument stateless constructor.
- \`computeLengths(bytes, maxBits)\`: \`bytes\` is a \`Uint8Array\` and \`1 <= maxBits <= 12\` (throw an \`Error\` if distinct byte count \`> (1 << maxBits)\` or \`maxBits < 1\`).
  - Returns a \`Uint8Array(256)\` where \`lengths[b] === 0\` for absent byte values and \`1 <= lengths[b] <= maxBits\` for present byte values:
    - If \`bytes.length === 0\`, all 256 entries are \`0\`.
    - If only \`1\` distinct byte value appears, its length MUST be \`1\` (never \`0\`).
    - Code lengths MUST satisfy Kraft's inequality \`sum_{present}(2^-L_b) <= 1\` even on deep Fibonacci-skewed distributions while assigning shorter lengths to higher-frequency bytes (not fixed-width uniform lengths).
- **Canonical Codeword Assignment (uniquely determined by \`lengths\`):**
  - Order present byte values \`b\` by \`(lengths[b] ascending, b ascending)\`.
  - The first symbol receives the \`L_0\`-bit all-zero codeword \`0...0\`; each subsequent symbol of equal length increments the binary codeword by \`+1\`, and whenever length increases from \`L_{prev}\` to \`L_{cur}\`, the incremented codeword is shifted left (appending \`L_{cur} - L_{prev}\` zero bits).
- \`encode(bytes, maxBits)\`: packs each byte's canonical codeword MSB-first (from bit 7 down to bit 0 of each output byte, zero-padding unused low bits of the final byte) and returns \`{ lengths: Uint8Array, payload: Uint8Array, bitCount: number }\`.
- \`decode(lengths, payload, bitCount)\`: reconstructs the canonical codebook solely from \`lengths\` (throwing an \`Error\` if \`lengths\` violates Kraft's inequality or if \`bitCount\` terminates mid-codeword), reads strictly \`bitCount\` bits MSB-first from \`payload\`, and returns the decoded \`Uint8Array\`.`,
    oracleSource: `class HttpHeaderCanonicalPacker {
  constructor() {}
  computeLengths(bytes, maxBits) {
    ${SHARED_KRAFT_CORE}
    const freq = new Int32Array(256);
    for (let i = 0; i < bytes.length; i++) freq[bytes[i]]++;
    const active = [];
    for (let b = 0; b < 256; b++) if (freq[b] > 0) active.push({ sym: b, freq: freq[b] });
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const tbl = new Uint8Array(256);
    for (const e of sorted) tbl[e.sym] = e.len;
    return tbl;
  }
  encode(bytes, maxBits) {
    ${SHARED_KRAFT_CORE}
    const lengths = this.computeLengths(bytes, maxBits);
    const entries = [];
    for (let b = 0; b < 256; b++) if (lengths[b] > 0) entries.push({ sym: b, len: lengths[b] });
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: payload, bitCount } = _packMsb(bytes, map);
    return { lengths, payload, bitCount };
  }
  decode(lengths, payload, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = [];
    for (let b = 0; b < 256; b++) if (lengths[b] > 0) entries.push({ sym: b, len: lengths[b] });
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits with empty table');
      return new Uint8Array(0);
    }
    const coded = _assignCodes(entries);
    return new Uint8Array(_unpackMsb(coded, payload, bitCount));
  }
}`,
    naiveDecoySource: `class HttpHeaderCanonicalPacker {
  constructor() {}
  computeLengths(bytes, maxBits) {
    // Naive Math.min(depth, maxBits) clamp without Kraft redistribution!
    const freq = new Int32Array(256);
    for (const b of bytes) freq[b]++;
    const active = [];
    for (let b = 0; b < 256; b++) if (freq[b] > 0) active.push({ sym: b, freq: freq[b] });
    const tbl = new Uint8Array(256);
    if (active.length <= 1) { if (active[0]) tbl[active[0].sym] = 1; return tbl; }
    let nodes = active.map((x, i) => ({ freq: x.freq, idxs: [i] }));
    const L = new Int32Array(active.length);
    while (nodes.length > 1) {
      nodes.sort((a, b) => a.freq - b.freq);
      const a = nodes.shift(), b = nodes.shift();
      for (const i of a.idxs) L[i]++;
      for (const i of b.idxs) L[i]++;
      nodes.push({ freq: a.freq + b.freq, idxs: [...a.idxs, ...b.idxs] });
    }
    for (let i = 0; i < active.length; i++) tbl[active[i].sym] = Math.min(L[i], maxBits);
    return tbl;
  }
  encode(bytes, maxBits) {
    return { lengths: this.computeLengths(bytes, maxBits), payload: new Uint8Array(0), bitCount: 0 };
  }
  decode() { return new Uint8Array(0); }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.encode(new Uint8Array(0), 6);
      if (e0.bitCount !== 0 || c.decode(e0.lengths, e0.payload, 0).length !== 0) return 'empty_failed';
      const single = new Uint8Array(11).fill(65);
      const e1 = c.encode(single, 6);
      if (e1.lengths[65] !== 1 || e1.bitCount !== 11 || !__deepEqual(c.decode(e1.lengths, e1.payload, 11), single)) return 'single_failed';
      let threw = false;
      try { c.encode(new Uint8Array([0, 1, 2, 3, 4]), 2); } catch { threw = true; }
      if (!threw) return 'overflow_alphabet_accepted';
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16); // unconstrained Huffman depth = 15 > maxBits = 5!
      const arr = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) arr.push(40 + i);
      const src = new Uint8Array(arr);
      const enc = c.encode(src, 5);
      let K = 0;
      for (let b = 0; b < 256; b++) {
        const L = enc.lengths[b];
        if (L > 0) {
          if (L > 5) return 'over_maxBits_' + L;
          K += 1 << (5 - L);
        }
      }
      if (K > 32) return 'kraft_overflow_' + K;
      if (!__deepEqual(c.decode(enc.lengths, enc.payload, enc.bitCount), src)) return 'fib_roundtrip_failed';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const src = new Uint8Array([10, 20, 10, 30, 10, 20, 40, 50, 10]);
      const enc = c.encode(src, 5);
      const entries = [];
      for (let b = 0; b < 256; b++) if (enc.lengths[b] > 0) entries.push({ sym: b, len: enc.lengths[b] });
      entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      const indep = new Uint8Array(__refCanonicalDecode(entries, enc.payload, enc.bitCount));
      if (!__deepEqual(indep, src)) return 'non_canonical_wire_bits';
      // Corrupt lengths to violate Kraft (three length-1 symbols!)
      const badL = new Uint8Array(256);
      badL[1] = 1; badL[2] = 1; badL[3] = 1;
      let threw = false;
      try { c.decode(badL, new Uint8Array([0]), 1); } catch { threw = true; }
      if (!threw) return 'accepted_invalid_kraft_table';
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      // Skewed 8-symbol distribution (960 bytes, bitCount % 8 !== 0 trap + entropy compression check!)
      const weights = [601, 200, 80, 40, 20, 10, 5, 5]; // 961 bytes!
      const arr = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) arr.push(97 + i);
      const src = new Uint8Array(arr);
      const enc = c.encode(src, 6);
      if (enc.bitCount > 2050) return 'uncompressed_fixed_width_' + enc.bitCount;
      if (!__deepEqual(c.decode(enc.lengths, enc.payload, enc.bitCount), src)) return 'padding_overread_or_corrupt';
      return 'ok';
    `,
  },

  // 2. Signed Time-Series Delta + ZigZag + Length-Limited Canonical Prefix Packer
  {
    id: 'telemetry-delta-zigzag-bitpacker',
    className: 'TelemetryDeltaPrefixCodec',
    spec: `Implement \`class TelemetryDeltaPrefixCodec\` in plain JavaScript compressing signed integer sensor series using **first-difference + ZigZag mapping + length-limited canonical prefix coding**:

## Delta + ZigZag Transform
- Empty series \`[]\`: \`{ count: 0, firstValue: 0, codeLengths: {}, dataBytes: Uint8Array(0), bitCount: 0 }\`.
- Single-element series \`[v0]\`: \`{ count: 1, firstValue: v0, codeLengths: {}, dataBytes: Uint8Array(0), bitCount: 0 }\`.
- Series \`[v0, v1, ..., v_{m-1}]\` (\`m >= 2\`):
  - Compute \`m - 1\` signed deltas \`d_k = v_k - v_{k-1}\` for \`k = 1 .. m - 1\`.
  - Map each signed integer \`d\` to a non-negative ZigZag symbol \`zz(d) = d >= 0 ? 2 * d : -2 * d - 1\` (\`0 -> 0, -1 -> 1, +1 -> 2, -2 -> 3, ...\`).

## Length-Limited Canonical Prefix Coding over \`zz\` Symbols
- \`constructor()\`: zero-argument constructor.
- \`encodeSeries(values, maxBits)\`: \`values\` is \`number[]\` of integers, \`1 <= maxBits <= 12\` (throw Error if distinct ZigZag symbol count \`> (1 << maxBits)\` or \`maxBits < 1\`).
  - Assigns each present ZigZag integer \`sym\` a code length \`1 <= L <= maxBits\` (\`L = 1\` when only 1 distinct ZigZag symbol occurs; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci-skewed delta distributions while assigning short lengths to frequent deltas).
  - Canonical order: sort present numeric ZigZag symbols by \`(codeLength ascending, numericSymbol ascending)\`, assigning consecutive MSB-first prefix codewords starting from \`0...0\` (shifting left by \`L_i - L_{i-1}\` on length increases).
  - Packs the \`m - 1\` ZigZag symbols MSB-first into \`dataBytes\` and returns \`{ count: values.length, firstValue: values[0] ?? 0, codeLengths: Record<number, number>, dataBytes: Uint8Array, bitCount: number }\`.
- \`decodeSeries(packet)\`: reconstructs the canonical codebook solely from \`packet.codeLengths\` (throwing an Error if \`codeLengths\` violates Kraft's inequality or bitstream truncates mid-symbol), decodes exactly \`packet.count - 1\` ZigZag deltas from strictly \`packet.bitCount\` bits, inverts ZigZag + prefix sum from \`packet.firstValue\`, and returns \`number[]\`.`,
    oracleSource: `class TelemetryDeltaPrefixCodec {
  constructor() {}
  encodeSeries(values, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    const m = values.length;
    if (m === 0) return { count: 0, firstValue: 0, codeLengths: {}, dataBytes: new Uint8Array(0), bitCount: 0 };
    if (m === 1) return { count: 1, firstValue: values[0], codeLengths: {}, dataBytes: new Uint8Array(0), bitCount: 0 };
    const zzs = [];
    const freq = new Map();
    for (let i = 1; i < m; i++) {
      const d = values[i] - values[i - 1];
      const z = d >= 0 ? 2 * d : -2 * d - 1;
      zzs.push(z);
      freq.set(z, (freq.get(z) ?? 0) + 1);
    }
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const codeLengths = {};
    for (const e of sorted) codeLengths[e.sym] = e.len;
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: dataBytes, bitCount } = _packMsb(zzs, map);
    return { count: m, firstValue: values[0], codeLengths, dataBytes, bitCount };
  }
  decodeSeries(pkt) {
    ${SHARED_KRAFT_CORE}
    if (pkt.count === 0) return [];
    if (pkt.count === 1) return [pkt.firstValue];
    const entries = Object.entries(pkt.codeLengths).map(([k, len]) => ({ sym: Number(k), len }));
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const zzs = _unpackMsb(coded, pkt.dataBytes, pkt.bitCount);
    if (zzs.length !== pkt.count - 1) throw new Error('Count mismatch');
    const out = [pkt.firstValue];
    let cur = pkt.firstValue;
    for (const z of zzs) {
      const d = (z & 1) === 0 ? z / 2 : -((z + 1) / 2);
      cur += d;
      out.push(cur);
    }
    return out;
  }
}`,
    naiveDecoySource: `class TelemetryDeltaPrefixCodec {
  constructor() {}
  encodeSeries() { return { count: 0, firstValue: 0, codeLengths: {}, dataBytes: new Uint8Array(0), bitCount: 0 }; }
  decodeSeries() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      if (!__deepEqual(c.decodeSeries(c.encodeSeries([], 5)), [])) return 'empty';
      if (!__deepEqual(c.decodeSeries(c.encodeSeries([42], 5)), [42])) return 'len1';
      // Constant ramp [10, 13, 16, 19, 22] -> 1 distinct ZigZag delta (zz(3)=6) -> L must be 1!
      const ramp = [10, 13, 16, 19, 22, 25];
      const er = c.encodeSeries(ramp, 5);
      if (er.codeLengths[6] !== 1 || er.bitCount !== 5 || !__deepEqual(c.decodeSeries(er), ramp)) return 'single_delta_failed';
      assert.throws(() => c.encodeSeries([0, 1, 3, 6], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(15);
      const vals = [1000];
      let cur = 1000;
      for (let i = 0; i < 15; i++) {
        const delta = (i % 2 === 0 ? 1 : -1) * (i + 1);
        for (let k = 0; k < fib[i]; k++) { cur += delta; vals.push(cur); }
      }
      const pkt = c.encodeSeries(vals, 5);
      let K = 0;
      for (const L of Object.values(pkt.codeLengths)) {
        if (L < 1 || L > 5) return 'bad_L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.decodeSeries(pkt), vals)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const vals = [100, 100, 101, 100, 99, 99, 104, 90, 90];
      const pkt = c.encodeSeries(vals, 5);
      const entries = Object.entries(pkt.codeLengths).map(([k, len]) => ({ sym: Number(k), len })).sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      const zzs = __refCanonicalDecode(entries, pkt.dataBytes, pkt.bitCount);
      if (!__deepEqual(zzs, [0, 2, 1, 1, 0, 10, 27, 0])) return 'non_canonical_zz';
      assert.throws(() => c.decodeSeries({ count: 2, firstValue: 0, codeLengths: { 0: 1, 2: 1, 4: 1 }, dataBytes: new Uint8Array([0]), bitCount: 1 }));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const vals = [500];
      let cur = 500;
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) { cur += i; vals.push(cur); }
      const pkt = c.encodeSeries(vals, 6);
      if (pkt.bitCount > 2050) return 'not_compressed_' + pkt.bitCount;
      if (!__deepEqual(c.decodeSeries(pkt), vals)) return 'padding_or_decode';
      return 'ok';
    `,
  },

  // 3. Structured Log String-Token Dictionary Canonical Frame Codec
  {
    id: 'log-token-dictionary-frame-codec',
    className: 'StructuredLogTokenCodec',
    spec: `Implement \`class StructuredLogTokenCodec\` in plain JavaScript compressing arrays of log tokens (\`string[]\`) using a frequency-adaptive **length-limited canonical prefix code**:

## API & Canonical Specification
- \`constructor()\`: zero-argument constructor.
- \`packTokens(tokens, maxBits)\`: \`tokens\` is \`string[]\` (tokens may be arbitrary strings including \`""\`), \`1 <= maxBits <= 12\` (throw Error if distinct token count \`> (1 << maxBits)\` or \`maxBits < 1\`).
  - Assigns each distinct token \`tok\` an integer bit length \`1 <= L <= maxBits\` (\`{ }\` and \`0\` bits when \`tokens.length === 0\`; \`L = 1\` when only \`1\` distinct token appears; satisfies Kraft's inequality \`sum(2^-L) <= 1\` even on deep Fibonacci frequency distributions while keeping frequent tokens short).
  - Canonical ordering: sort distinct tokens by \`(codeLength ascending, standard UTF-16 lexicographical comparison a < b ? -1 : a > b ? 1 : 0)\`, assigning consecutive MSB-first prefix codewords from all-zeros \`0...0\` (left-shifting by \`L_i - L_{i-1}\` when length increases).
  - Returns \`{ tokenLengths: Record<string, number>, bitstream: Uint8Array, bitCount: number }\`.
- \`unpackTokens(tokenLengths, bitstream, bitCount)\`: reconstructs the canonical codebook solely from \`tokenLengths\` (throwing an Error if Kraft's inequality is violated or \`bitCount\` ends mid-codeword), reads strictly \`bitCount\` bits MSB-first, and returns the decoded \`string[]\`.`,
    oracleSource: `class StructuredLogTokenCodec {
  constructor() {}
  packTokens(tokens, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    if (tokens.length === 0) return { tokenLengths: {}, bitstream: new Uint8Array(0), bitCount: 0 };
    const freq = new Map();
    for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
    const active = [...freq.entries()].map(([sym, f]) => ({ sym, freq: f }));
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const sorted = _buildKraftLengths(active, maxBits, cmp);
    const tokenLengths = Object.create(null);
    for (const e of sorted) tokenLengths[e.sym] = e.len;
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: bitstream, bitCount } = _packMsb(tokens, map);
    return { tokenLengths: { ...tokenLengths }, bitstream, bitCount };
  }
  unpackTokens(tokenLengths, bitstream, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = Object.entries(tokenLengths).map(([sym, len]) => ({ sym, len }));
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return [];
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));
    const coded = _assignCodes(entries);
    return _unpackMsb(coded, bitstream, bitCount);
  }
}`,
    naiveDecoySource: `class StructuredLogTokenCodec {
  constructor() {}
  packTokens() { return { tokenLengths: {}, bitstream: new Uint8Array(0), bitCount: 0 }; }
  unpackTokens() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const p0 = c.packTokens([], 5);
      if (p0.bitCount !== 0 || c.unpackTokens(p0.tokenLengths, p0.bitstream, 0).length !== 0) return 'empty';
      const p1 = c.packTokens(['INFO', 'INFO', 'INFO', 'INFO', 'INFO'], 5);
      if (p1.tokenLengths.INFO !== 1 || p1.bitCount !== 5 || !__deepEqual(c.unpackTokens(p1.tokenLengths, p1.bitstream, 5), ['INFO', 'INFO', 'INFO', 'INFO', 'INFO'])) return 'single';
      assert.throws(() => c.packTokens(['a', 'b', 'c'], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const toks = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) toks.push('tok_' + String(i).padStart(2, '0'));
      const p = c.packTokens(toks, 5);
      let K = 0;
      for (const L of Object.values(p.tokenLengths)) {
        if (L < 1 || L > 5) return 'L_' + L;
        K += 1 << (5 - L);
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.unpackTokens(p.tokenLengths, p.bitstream, p.bitCount), toks)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const toks = ['GET', '200', 'GET', '/api', 'GET', '200', '500'];
      const p = c.packTokens(toks, 4);
      const entries = Object.entries(p.tokenLengths).map(([sym, len]) => ({ sym, len })).sort((a, b) => (a.len - b.len) || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0));
      if (!__deepEqual(__refCanonicalDecode(entries, p.bitstream, p.bitCount), toks)) return 'non_canonical';
      let threw = false;
      try { c.unpackTokens({ a: 1, b: 1, c: 2 }, new Uint8Array([0]), 1); } catch { threw = true; }
      if (!threw) return 'bad_kraft_accepted';
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const toks = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) toks.push('lvl' + i);
      const p = c.packTokens(toks, 6);
      if (p.bitCount > 2050) return 'uncompressed_' + p.bitCount;
      if (!__deepEqual(c.unpackTokens(p.tokenLengths, p.bitstream, p.bitCount), toks)) return 'padding_leak';
      return 'ok';
    `,
  },

  // 4. Grayscale Image Scanline Mod-256 Residual Canonical Codec
  {
    id: 'grayscale-scanline-residual-codec',
    className: 'ScanlineResidualCodec',
    spec: `Implement \`class ScanlineResidualCodec\` in plain JavaScript compressing 8-bit grayscale scanlines (\`Uint8Array\`) via **mod-256 left-pixel prediction residuals** encoded with a **length-limited canonical prefix code**:

## Predictor & Canonical Coding Rules
- \`constructor()\`: zero-argument constructor.
- Left-predictor residual transform on \`pixels\` (\`Uint8Array\`):
  - For \`i = 0\`, \`r[0] = pixels[0]\`.
  - For \`i >= 1\`, \`r[i] = (pixels[i] - pixels[i - 1]) & 0xff\` (integer in \`0..255\`).
  - (Inverse on decode: \`pixels[0] = r[0]\`, \`pixels[i] = (pixels[i - 1] + r[i]) & 0xff\`.)
- \`compressRow(pixels, maxBits)\`: \`1 <= maxBits <= 12\` (throw Error if distinct residual count \`> (1 << maxBits)\` or \`maxBits < 1\`):
  - Computes a 256-entry \`Uint8Array(256)\` \`residualLengths\` (\`0\` for absent residuals, \`1 <= L <= maxBits\` for present residuals, \`L = 1\` when only 1 distinct residual occurs, satisfying Kraft's inequality \`sum(2^-L) <= 1\` even on Fibonacci residual distributions while keeping frequent residuals short).
  - Canonical order: \`(residualLengths[r] ascending, r ascending)\` starting at \`0...0\`, packed MSB-first into \`payload\`.
  - Returns \`{ residualLengths: Uint8Array, payload: Uint8Array, bitCount: number }\`.
- \`decompressRow(residualLengths, payload, bitCount)\`: reconstructs the canonical codebook solely from \`residualLengths\` (throwing an Error if Kraft's inequality is violated or \`bitCount\` truncates mid-codeword), decodes strictly \`bitCount\` bits MSB-first, inverts the mod-256 predictor, and returns the reconstructed \`Uint8Array\`.`,
    oracleSource: `class ScanlineResidualCodec {
  constructor() {}
  compressRow(pixels, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    const n = pixels.length;
    const residualLengths = new Uint8Array(256);
    if (n === 0) return { residualLengths, payload: new Uint8Array(0), bitCount: 0 };
    const res = new Uint8Array(n);
    const freq = new Int32Array(256);
    res[0] = pixels[0];
    freq[res[0]]++;
    for (let i = 1; i < n; i++) {
      const r = (pixels[i] - pixels[i - 1]) & 0xff;
      res[i] = r;
      freq[r]++;
    }
    const active = [];
    for (let r = 0; r < 256; r++) if (freq[r] > 0) active.push({ sym: r, freq: freq[r] });
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    for (const e of sorted) residualLengths[e.sym] = e.len;
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: payload, bitCount } = _packMsb(res, map);
    return { residualLengths, payload, bitCount };
  }
  decompressRow(residualLengths, payload, bitCount) {
    ${SHARED_KRAFT_CORE}
    const entries = [];
    for (let r = 0; r < 256; r++) if (residualLengths[r] > 0) entries.push({ sym: r, len: residualLengths[r] });
    if (entries.length === 0) {
      if (bitCount !== 0) throw new Error('Non-zero bits');
      return new Uint8Array(0);
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const res = _unpackMsb(coded, payload, bitCount);
    const out = new Uint8Array(res.length);
    if (res.length > 0) {
      out[0] = res[0];
      for (let i = 1; i < res.length; i++) out[i] = (out[i - 1] + res[i]) & 0xff;
    }
    return out;
  }
}`,
    naiveDecoySource: `class ScanlineResidualCodec {
  constructor() {}
  compressRow() { return { residualLengths: new Uint8Array(256), payload: new Uint8Array(0), bitCount: 0 }; }
  decompressRow() { return new Uint8Array(0); }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const e0 = c.compressRow(new Uint8Array(0), 5);
      if (e0.bitCount !== 0 || c.decompressRow(e0.residualLengths, e0.payload, 0).length !== 0) return 'empty';
      // All-zero scanline -> all residuals === 0 (1 distinct residual -> L=1!)
      const zRow = new Uint8Array(9);
      const ez = c.compressRow(zRow, 5);
      if (ez.residualLengths[0] !== 1 || ez.bitCount !== 9 || !__deepEqual(c.decompressRow(ez.residualLengths, ez.payload, 9), zRow)) return 'single_res';
      assert.throws(() => c.compressRow(new Uint8Array([1, 3, 6]), 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const residuals = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) residuals.push(i + 1);
      const px = new Uint8Array(residuals.length);
      px[0] = residuals[0];
      for (let i = 1; i < residuals.length; i++) px[i] = (px[i - 1] + residuals[i]) & 0xff;
      const enc = c.compressRow(px, 5);
      let K = 0;
      for (let r = 0; r < 256; r++) {
        const L = enc.residualLengths[r];
        if (L > 0) {
          if (L > 5) return 'over_' + L;
          K += 1 << (5 - L);
        }
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.decompressRow(enc.residualLengths, enc.payload, enc.bitCount), px)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const px = new Uint8Array([10, 10, 11, 9, 10, 255, 0]);
      const enc = c.compressRow(px, 5);
      const entries = [];
      for (let r = 0; r < 256; r++) if (enc.residualLengths[r] > 0) entries.push({ sym: r, len: enc.residualLengths[r] });
      entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      const res = __refCanonicalDecode(entries, enc.payload, enc.bitCount);
      if (!__deepEqual(res, [10, 0, 1, 254, 1, 245, 1])) return 'non_canonical_res';
      const badLengths = new Uint8Array(256);
      badLengths.fill(1, 0, 3);
      assert.throws(() => c.decompressRow(badLengths, new Uint8Array([0]), 1));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const res = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) res.push(i);
      const px = new Uint8Array(res.length);
      px[0] = res[0];
      for (let i = 1; i < res.length; i++) px[i] = (px[i - 1] + res[i]) & 0xff;
      const enc = c.compressRow(px, 6);
      if (enc.bitCount > 2050) return 'uncompressed_' + enc.bitCount;
      if (!__deepEqual(c.decompressRow(enc.residualLengths, enc.payload, enc.bitCount), px)) return 'padding';
      return 'ok';
    `,
  },

  // 5. Self-Contained Binary Wire-Frame Columnar Category Packer (0..127)
  {
    id: 'sparse-columnar-enum-frame-packer',
    className: 'ColumnarCategoryCodec',
    spec: `Implement \`class ColumnarCategoryCodec\` in plain JavaScript serializing integer category columns (values \`0..127\`) into a self-contained binary wire frame with a 128-byte canonical code-length header:

## Exact Binary Wire Frame Layout (\`Uint8Array\`)
1. Bytes \`0..3\`: Big-Endian unsigned 32-bit integer \`rowCount\` (\`categories.length\`).
2. Bytes \`4..7\`: Big-Endian unsigned 32-bit integer \`bitCount\` (exact number of payload bits).
3. Bytes \`8..135\` (\`128\` bytes): \`lengths[0..127]\`, where \`lengths[cat] === 0\` if absent and \`1 <= lengths[cat] <= maxBits\` if present (\`L = 1\` if only 1 distinct category appears; \`sum_{present}(2^-L) <= 1\`; shorter lengths for more frequent categories).
4. Bytes \`136 .. 136 + ceil(bitCount / 8) - 1\`: MSB-first packed canonical codewords, where canonical codes are ordered by \`(lengths[cat] ascending, cat ascending)\` starting from \`0...0\` (shifting left on length increases).

## Methods
- \`constructor()\`: zero-argument constructor.
- \`serializeColumn(categories, maxBits)\`: \`categories\` is \`number[]\` of integers in \`0..127\`, \`1 <= maxBits <= 12\` (throw Error if any value is outside \`0..127\` or distinct count \`> (1 << maxBits)\`). Returns the \`Uint8Array\` wire frame.
- \`deserializeColumn(frameBytes)\`: validates header & Kraft's inequality on \`frameBytes.subarray(8, 136)\` (throwing an Error on truncated frame, Kraft overflow, or rowCount mismatch), reads strictly \`bitCount\` bits MSB-first, and returns \`number[]\`.`,
    oracleSource: `class ColumnarCategoryCodec {
  constructor() {}
  serializeColumn(categories, maxBits) {
    ${SHARED_KRAFT_CORE}
    if (!(Number.isInteger(maxBits) && maxBits >= 1)) throw new Error('Bad maxBits');
    const freq = new Int32Array(128);
    for (const c of categories) {
      if (!Number.isInteger(c) || c < 0 || c > 127) throw new Error('Range');
      freq[c]++;
    }
    const active = [];
    for (let c = 0; c < 128; c++) if (freq[c] > 0) active.push({ sym: c, freq: freq[c] });
    const sorted = _buildKraftLengths(active, maxBits, (a, b) => a - b);
    const coded = _assignCodes(sorted);
    const map = new Map(coded.map((e) => [e.sym, e]));
    const { bytes: payload, bitCount } = categories.length ? _packMsb(categories, map) : { bytes: new Uint8Array(0), bitCount: 0 };
    const frame = new Uint8Array(136 + payload.length);
    const n = categories.length;
    frame[0] = (n >>> 24) & 0xff; frame[1] = (n >>> 16) & 0xff; frame[2] = (n >>> 8) & 0xff; frame[3] = n & 0xff;
    frame[4] = (bitCount >>> 24) & 0xff; frame[5] = (bitCount >>> 16) & 0xff; frame[6] = (bitCount >>> 8) & 0xff; frame[7] = bitCount & 0xff;
    for (const e of sorted) frame[8 + e.sym] = e.len;
    frame.set(payload, 136);
    return frame;
  }
  deserializeColumn(frameBytes) {
    ${SHARED_KRAFT_CORE}
    if (!frameBytes || frameBytes.length < 136) throw new Error('Truncated header');
    const rowCount = ((frameBytes[0] << 24) | (frameBytes[1] << 16) | (frameBytes[2] << 8) | frameBytes[3]) >>> 0;
    const bitCount = ((frameBytes[4] << 24) | (frameBytes[5] << 16) | (frameBytes[6] << 8) | frameBytes[7]) >>> 0;
    if (136 + ((bitCount + 7) >> 3) > frameBytes.length) throw new Error('Truncated payload');
    const entries = [];
    for (let c = 0; c < 128; c++) {
      const L = frameBytes[8 + c];
      if (L > 0) entries.push({ sym: c, len: L });
    }
    if (rowCount === 0) {
      if (bitCount !== 0) throw new Error('Bad empty frame');
      return [];
    }
    entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
    const coded = _assignCodes(entries);
    const out = _unpackMsb(coded, frameBytes.subarray(136), bitCount);
    if (out.length !== rowCount) throw new Error('Row count mismatch');
    return out;
  }
}`,
    naiveDecoySource: `class ColumnarCategoryCodec {
  constructor() {}
  serializeColumn() { return new Uint8Array(136); }
  deserializeColumn() { return []; }
}`,
    gate1Script: `
      const c = new __CandidateClass();
      const f0 = c.serializeColumn([], 5);
      if (f0.length !== 136 || !__deepEqual(c.deserializeColumn(f0), [])) return 'empty';
      const f1 = c.serializeColumn([7, 7, 7, 7, 7], 5);
      if (f1[8 + 7] !== 1 || !__deepEqual(c.deserializeColumn(f1), [7, 7, 7, 7, 7])) return 'single';
      assert.throws(() => c.serializeColumn([1, 2, 3], 1));
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass();
      const fib = __fibWeights(16);
      const cats = [];
      for (let i = 0; i < 16; i++) for (let k = 0; k < fib[i]; k++) cats.push(i * 3);
      const f = c.serializeColumn(cats, 5);
      let K = 0;
      for (let s = 0; s < 128; s++) {
        const L = f[8 + s];
        if (L > 0) {
          if (L > 5) return 'over_' + L;
          K += 1 << (5 - L);
        }
      }
      if (K > 32) return 'kraft_' + K;
      if (!__deepEqual(c.deserializeColumn(f), cats)) return 'fib_roundtrip';
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass();
      const cats = [1, 2, 1, 3, 1, 2, 4];
      const f = c.serializeColumn(cats, 4);
      const bitCount = ((f[4] << 24) | (f[5] << 16) | (f[6] << 8) | f[7]) >>> 0;
      const entries = [];
      for (let s = 0; s < 128; s++) if (f[8 + s] > 0) entries.push({ sym: s, len: f[8 + s] });
      entries.sort((a, b) => (a.len - b.len) || (a.sym - b.sym));
      if (!__deepEqual(__refCanonicalDecode(entries, f.subarray(136), bitCount), cats)) return 'non_canonical_wire';
      const badFrame = new Uint8Array(137);
      badFrame[3] = badFrame[7] = 1; // One row, one bit.
      badFrame.fill(1, 8, 11); // Three symbols with one-bit codes.
      assert.throws(() => c.deserializeColumn(badFrame));
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass();
      const weights = [601, 200, 80, 40, 20, 10, 5, 5];
      const cats = [];
      for (let i = 0; i < 8; i++) for (let k = 0; k < weights[i]; k++) cats.push(i);
      const f = c.serializeColumn(cats, 6);
      const bitCount = ((f[4] << 24) | (f[5] << 16) | (f[6] << 8) | f[7]) >>> 0;
      if (bitCount > 2050) return 'uncompressed_' + bitCount;
      if (!__deepEqual(c.deserializeColumn(f), cats)) return 'padding';
      return 'ok';
    `,
  },
];
