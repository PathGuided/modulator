// Tasks 1-5 for roaring-hybrid-bitmap-containers (strictly disjoint from all calibration tasks).

export function makeRoaringKernelHelper(mode) {
  const rankMaskExpr = mode === 'signed-bug'
    ? '((1 << ((tLo & 31) + 1)) - 1)'
    : '(0xFFFFFFFF >>> (31 - (tLo & 31)))';
  const selectCoercePrefix = mode === 'signed-bug' ? '(' : '(((';
  const selectCoerceSuffix = mode === 'signed-bug' ? ')' : ') >>> 0))';
  const demoteCheck = mode === 'no-demote'
    ? 'false'
    : "(c.kind === 'bits' && c.card <= 4096)";

  return `
    function createRoaringCore() {
      const chunks = new Map();
      function pop32(v) {
        v = v - ((v >>> 1) & 0x55555555);
        v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
        return (((v + (v >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
      }
      function bsearch(arr, len, t) {
        let l = 0, h = len - 1;
        while (l <= h) {
          const m = (l + h) >>> 1;
          if (arr[m] === t) return m;
          if (arr[m] < t) l = m + 1;
          else h = m - 1;
        }
        return ~l;
      }
      function arrToBits(arr) {
        const b = new Uint32Array(2048);
        for (let i = 0; i < arr.length; i++) b[arr[i] >>> 5] = (b[arr[i] >>> 5] | ((1 << (arr[i] & 31)) >>> 0)) >>> 0;
        return { kind: 'bits', card: arr.length, data: b };
      }
      function bitsToArr(b, card) {
        const out = new Uint16Array(card);
        let p = 0;
        for (let w = 0; w < 2048; w++) {
          let word = b[w];
          while (word !== 0) {
            const lsb = word & -word;
            out[p] = (w << 5) + (31 - Math.clz32(lsb));
            p = p + 1;
            word = word ^ lsb;
          }
        }
        return { kind: 'arr', card, data: out };
      }
      function norm(c) {
        if (!c || c.card === 0) return null;
        if (c.kind === 'arr' && c.card > 4096) return arrToBits(c.data);
        if (${demoteCheck}) return bitsToArr(c.data, c.card);
        return c;
      }
      function sortedKeys() {
        return [...chunks.keys()].sort((a, b) => a - b);
      }
      function add(x) {
        const u = x >>> 0, hi = u >>> 16, lo = u & 0xFFFF;
        const c = chunks.get(hi);
        if (!c) {
          const a = new Uint16Array(1);
          a[0] = lo;
          chunks.set(hi, { kind: 'arr', card: 1, data: a });
          return;
        }
        if (c.kind === 'arr') {
          const idx = bsearch(c.data, c.card, lo);
          if (idx >= 0) return;
          const ins = ~idx;
          if (c.card + 1 > 4096) {
            const b = arrToBits(c.data);
            b.data[lo >>> 5] = (b.data[lo >>> 5] | ((1 << (lo & 31)) >>> 0)) >>> 0;
            b.card = b.card + 1;
            chunks.set(hi, b);
          } else {
            const nx = new Uint16Array(c.card + 1);
            nx.set(c.data.subarray(0, ins), 0);
            nx[ins] = lo;
            nx.set(c.data.subarray(ins), ins + 1);
            chunks.set(hi, { kind: 'arr', card: c.card + 1, data: nx });
          }
        } else {
          const w = lo >>> 5, m = (1 << (lo & 31)) >>> 0;
          if ((c.data[w] & m) === 0) {
            c.data[w] = (c.data[w] | m) >>> 0;
            c.card = c.card + 1;
          }
        }
      }
      function remove(x) {
        const u = x >>> 0, hi = u >>> 16, lo = u & 0xFFFF;
        const c = chunks.get(hi);
        if (!c) return;
        if (c.kind === 'arr') {
          const idx = bsearch(c.data, c.card, lo);
          if (idx < 0) return;
          if (c.card === 1) { chunks.delete(hi); return; }
          const nx = new Uint16Array(c.card - 1);
          nx.set(c.data.subarray(0, idx), 0);
          nx.set(c.data.subarray(idx + 1), idx);
          chunks.set(hi, { kind: 'arr', card: c.card - 1, data: nx });
        } else {
          const w = lo >>> 5, m = (1 << (lo & 31)) >>> 0;
          if ((c.data[w] & m) !== 0) {
            c.data[w] = (c.data[w] & ~m) >>> 0;
            c.card = c.card - 1;
            const nc = norm(c);
            if (!nc) chunks.delete(hi); else chunks.set(hi, nc);
          }
        }
      }
      function addRange(low, high) {
        const l = low >>> 0, h = high >>> 0;
        if (l > h) return;
        const hs = l >>> 16, he = h >>> 16;
        for (let hi = hs; hi <= he; hi++) {
          const a = hi === hs ? (l & 0xFFFF) : 0, b = hi === he ? (h & 0xFFFF) : 0xFFFF;
          const c = chunks.get(hi);
          if (a === 0 && b === 0xFFFF) {
            const bits = new Uint32Array(2048);
            bits.fill(0xFFFFFFFF);
            chunks.set(hi, { kind: 'bits', card: 65536, data: bits });
            continue;
          }
          if (!c && (b - a + 1) <= 4096) {
            const arr = new Uint16Array(b - a + 1);
            for (let v = a; v <= b; v++) arr[v - a] = v;
            chunks.set(hi, { kind: 'arr', card: b - a + 1, data: arr });
            continue;
          }
          const bits = c ? (c.kind === 'bits' ? new Uint32Array(c.data) : arrToBits(c.data).data) : new Uint32Array(2048);
          for (let v = a; v <= b; v++) bits[v >>> 5] = (bits[v >>> 5] | ((1 << (v & 31)) >>> 0)) >>> 0;
          let cnt = 0;
          for (let w = 0; w < 2048; w++) cnt = cnt + pop32(bits[w]);
          chunks.set(hi, norm({ kind: 'bits', card: cnt, data: bits }));
        }
      }
      function has(x) {
        const u = x >>> 0, c = chunks.get(u >>> 16);
        if (!c) return false;
        const lo = u & 0xFFFF;
        return c.kind === 'arr' ? bsearch(c.data, c.card, lo) >= 0 : (c.data[lo >>> 5] & ((1 << (lo & 31)) >>> 0)) !== 0;
      }
      function card() {
        let s = 0;
        for (const c of chunks.values()) s = s + c.card;
        return s;
      }
      function rank(x) {
        const u = x >>> 0, tHi = u >>> 16, tLo = u & 0xFFFF;
        let sum = 0;
        for (const hi of sortedKeys()) {
          if (hi > tHi) break;
          const c = chunks.get(hi);
          if (hi < tHi) { sum = sum + c.card; continue; }
          if (c.kind === 'arr') {
            const idx = bsearch(c.data, c.card, tLo);
            sum = sum + (idx >= 0 ? idx + 1 : ~idx);
          } else {
            const we = tLo >>> 5;
            for (let w = 0; w < we; w++) sum = sum + pop32(c.data[w]);
            const mask = ${rankMaskExpr};
            sum = sum + pop32((c.data[we] & mask) >>> 0);
          }
        }
        return sum;
      }
      function select(k) {
        if (!Number.isInteger(k) || k < 0) return null;
        let rem = k;
        for (const hi of sortedKeys()) {
          const c = chunks.get(hi);
          if (rem >= c.card) { rem = rem - c.card; continue; }
          if (c.kind === 'arr') return ${selectCoercePrefix}(hi << 16) | c.data[rem]${selectCoerceSuffix};
          for (let w = 0; w < 2048; w++) {
            const pc = pop32(c.data[w]);
            if (rem >= pc) { rem = rem - pc; continue; }
            for (let b = 0; b < 32; b++) {
              if ((c.data[w] & ((1 << b) >>> 0)) !== 0) {
                if (rem === 0) return ${selectCoercePrefix}(hi << 16) | ((w << 5) + b)${selectCoerceSuffix};
                rem = rem - 1;
              }
            }
          }
        }
        return null;
      }
      function toBits(c) { return c.kind === 'bits' ? c.data : arrToBits(c.data).data; }
      function binOp(other, kind) {
        const out = createRoaringCore();
        const oMap = other._c();
        const keys = kind === 'and'
          ? [...chunks.keys()]
          : (kind === 'andNot' ? [...chunks.keys()] : [...new Set([...chunks.keys(), ...oMap.keys()])]);
        for (const hi of keys) {
          const c1 = chunks.get(hi), c2 = oMap.get(hi);
          if (kind === 'and') {
            if (!c1 || !c2) continue;
          } else if (kind === 'andNot') {
            if (!c1) continue;
            if (!c2) {
              out._c().set(hi, { kind: c1.kind, card: c1.card, data: c1.kind === 'arr' ? new Uint16Array(c1.data) : new Uint32Array(c1.data) });
              continue;
            }
          } else {
            if (!c1 || !c2) {
              const s = c1 || c2;
              out._c().set(hi, { kind: s.kind, card: s.card, data: s.kind === 'arr' ? new Uint16Array(s.data) : new Uint32Array(s.data) });
              continue;
            }
          }
          const b1 = toBits(c1), b2 = toBits(c2), res = new Uint32Array(2048);
          let cnt = 0;
          for (let w = 0; w < 2048; w++) {
            const v = kind === 'and' ? (b1[w] & b2[w]) : (kind === 'andNot' ? (b1[w] & (~b2[w])) : (kind === 'or' ? (b1[w] | b2[w]) : (b1[w] ^ b2[w])));
            res[w] = v >>> 0;
            cnt = cnt + pop32(res[w]);
          }
          const nc = norm({ kind: 'bits', card: cnt, data: res });
          if (nc) out._c().set(hi, nc);
        }
        return out;
      }
      function buffers() {
        return sortedKeys().map(hi => chunks.get(hi).data);
      }
      return { add, remove, addRange, has, card, rank, select, binOp, buffers, _c: () => chunks };
    }
  `;
}

export function makeRoaringThreeGates(methods) {
  const { add, remove, addRange, has, count, rank, select, opA, opAName, opB, opBName, bufs } = methods;
  // opAName is 'and' or 'or'; opBName is 'andNot' or 'xor' (shrinking dense set!)
  const g1 = `
    const s = __candFn();
    s.${add}(0);
    s.${add}(31);
    s.${add}(2147483648);
    s.${add}(3500000000);
    s.${add}(4294967295);
    if (s.${count}() !== 5) return { ok: false, reason: 'count_5' };
    if (!s.${has}(2147483648) || !s.${has}(4294967295)) return { ok: false, reason: 'missing_high_u32' };
    if (s.${select}(2) !== 2147483648 || s.${select}(3) !== 3500000000 || s.${select}(4) !== 4294967295) {
      return { ok: false, fault: 'unsigned_u32_or_bit31_rank_select_bug', reason: 'neg_or_wrong_select_' + s.${select}(2) };
    }
    if (s.${select}(5) !== null || s.${select}(-1) !== null) return { ok: false, reason: 'oob_select_not_null' };
    // Dense chunk bit-31 rank wraparound check (lo & 31 === 31)!
    const d = __candFn();
    d.${addRange}(65536, 65536 + 5000);
    if (d.${rank}(65536 + 31) !== 32 || d.${rank}(65536 + 63) !== 64 || d.${rank}(65536 + 5000) !== 5001) {
      return { ok: false, fault: 'unsigned_u32_or_bit31_rank_select_bug', reason: 'bit31_rank_' + d.${rank}(65536 + 31) };
    }
    d.${remove}(65536 + 31);
    if (d.${has}(65536 + 31) || d.${rank}(65536 + 31) !== 31) return { ok: false, reason: 'remove_dense_bit31' };
    return { ok: true };
  `;

  const g2 = `
    function sumBytes(inst) {
      const arr = inst.${bufs}();
      if (!Array.isArray(arr)) return -1;
      let total = 0;
      for (let i = 0; i < arr.length; i++) {
        if (!ArrayBuffer.isView(arr[i]) || (arr[i] instanceof DataView)) return -1;
        total = total + arr[i].byteLength;
      }
      return total;
    }
    // 1. 800 sparse IDs across 4 distant high-u32 chunks (200 IDs/chunk -> 1600 bytes in Uint16Array)
    const sp = __candFn();
    const bases = [0, 100000000, 2200000000, 4000000000];
    for (let b = 0; b < 4; b++) {
      for (let i = 0; i < 200; i++) sp.${add}((bases[b] + i * 13) >>> 0);
    }
    const spBytes = sumBytes(sp);
    if (sp.${count}() !== 800 || spBytes <= 0 || spBytes > 2200) {
      return { ok: false, fault: 'hybrid_container_memory_violation', reason: 'sparse_bytes_' + spBytes };
    }
    // 2. 100,000 stride-2 non-contiguous IDs across [3000000000, 3000200000) (defeats Set, Uint16Array-only, and RLE!)
    const dn = __candFn();
    for (let i = 0; i < 100000; i++) dn.${add}((3000000000 + 2 * i) >>> 0);
    const dnBytes = sumBytes(dn);
    if (dn.${count}() !== 100000 || dnBytes <= 0 || dnBytes > 36864) {
      return { ok: false, fault: 'hybrid_container_memory_violation', reason: 'stride2_dense_bytes_' + dnBytes };
    }
    return { ok: true };
  `;

  const g3 = `
    function sumBytes(inst) {
      const arr = inst.${bufs}();
      if (!Array.isArray(arr)) return -1;
      let total = 0;
      for (let i = 0; i < arr.length; i++) {
        if (!ArrayBuffer.isView(arr[i]) || (arr[i] instanceof DataView)) return -1;
        total = total + arr[i].byteLength;
      }
      return total;
    }
    const a = __candFn(), b = __candFn();
    for (let i = 0; i < 100000; i++) {
      const id = (3000000000 + 2 * i) >>> 0;
      a.${add}(id);
      if (i >= 15) b.${add}(id);
    }
    const shrunk = a.${opB}(b);
    const empty = shrunk.${opB}(shrunk);
    const shBytes = sumBytes(shrunk);
    if (shrunk.${count}() !== 15 || shBytes <= 0 || shBytes > 128) {
      return { ok: false, fault: 'missing_demotion_or_empty_chunk_leak', reason: 'demote_bytes_' + shBytes + '_card_' + shrunk.${count}() };
    }
    if (shrunk.${select}(0) !== 3000000000 || shrunk.${select}(14) !== 3000000028) {
      return { ok: false, fault: 'missing_demotion_or_empty_chunk_leak', reason: 'demote_select_' + shrunk.${select}(0) };
    }
    if (empty.${count}() !== 0 || sumBytes(empty) !== 0 || empty.${bufs}().length !== 0) {
      return { ok: false, fault: 'missing_demotion_or_empty_chunk_leak', reason: 'empty_not_pruned_' + sumBytes(empty) };
    }
    // A right-only element distinguishes XOR from difference.
    const left = __candFn(), right = __candFn();
    left.${add}(1); left.${add}(2);
    right.${add}(2); right.${add}(3);
    function matches(set, values) {
      return set.${count}() === values.length && values.every((v, i) => set.${select}(i) === v);
    }
    if (!matches(left.${opA}(right), ${opAName === 'and' ? '[2]' : '[1, 2, 3]'}) ||
        !matches(left.${opB}(right), ${opBName === 'andNot' ? '[1]' : '[1, 3]'}) ||
        !matches(left, [1, 2]) || !matches(right, [2, 3])) {
      return { ok: false, fault: 'binary_set_algebra', reason: 'overlapping_sets' };
    }
    return { ok: true };
  `;

  return { gate1Script: g1, gate2Script: g2, gate3Script: g3 };
}

function buildWrapperCode(entryFn, methods, mode) {
  const { add, remove, addRange, has, count, rank, select, opA, opAName, opB, opBName, bufs } = methods;
  return `function ${entryFn}() {
    ${makeRoaringKernelHelper(mode)}
    function wrap(core) {
      return {
        ${add}: (x) => core.add(x),
        ${remove}: (x) => core.remove(x),
        ${addRange}: (a, b) => core.addRange(a, b),
        ${has}: (x) => core.has(x),
        ${count}: () => core.card(),
        ${rank}: (x) => core.rank(x),
        ${select}: (k) => core.select(k),
        ${opA}: (other) => wrap(core.binOp(other._core(), '${opAName}')),
        ${opB}: (other) => wrap(core.binOp(other._core(), '${opBName}')),
        ${bufs}: () => core.buffers(),
        _core: () => core,
      };
    }
    return wrap(createRoaringCore());
  }`;
}

function makeTask(id, entryFn, domainNoun, itemNoun, methods) {
  const { add, remove, addRange, has, count, rank, select, opA, opAName, opB, opBName, bufs } = methods;
  const opADesc = opAName === 'and' ? 'set intersection (`this ∩ other`)' : 'set union (`this ∪ other`)';
  const opBDesc = opBName === 'andNot' ? 'set difference (`this \\ other`)' : 'symmetric difference (`this Δ other`)';

  const spec = `Implement \`function ${entryFn}()\` managing a compressed set of unsigned 32-bit ${domainNoun} (\`0 <= ${itemNoun} <= 4294967295\`) backed by adaptive TypedArray chunk containers:
Return \`{ ${add}, ${remove}, ${addRange}, ${has}, ${count}, ${rank}, ${select}, ${opA}, ${opB}, ${bufs} }\`:
- \`${add}(${itemNoun})\`, \`${remove}(${itemNoun})\`, \`${addRange}(lowInclusive, highInclusive)\` (\`0 <= lowInclusive <= highInclusive <= 4294967295\`).
- \`${has}(${itemNoun})\` -> boolean; \`${count}()\` -> exact number of stored elements.
- \`${rank}(${itemNoun})\` -> count of stored elements \`<= (${itemNoun} >>> 0)\`.
- \`${select}(k)\` (\`0 <= k < ${count}()\`) -> \`k\`-th smallest unsigned 32-bit element as a non-negative JS \`Number\` in \`0 .. 4294967295\` (or \`null\` if \`k\` is out of bounds).
- \`${opA}(other)\` -> returns a new \`${entryFn}()\` instance representing ${opADesc}.
- \`${opB}(other)\` -> returns a new \`${entryFn}()\` instance representing ${opBDesc}.
- \`${bufs}()\` -> returns the array of active non-empty TypedArray views storing the chunks (all set data must reside in these TypedArrays, with empty chunks omitted), keeping \`sum(buf.byteLength)\` within:
  - \`<= 2,200\` bytes for \`800\` sparse IDs scattered across \`4\` distant regions of \`0 .. 4294967295\`;
  - \`<= 36,864\` bytes for \`100,000\` stride-2 even IDs (\`3000000000 + 2 * i\`);
  - \`<= 128\` bytes when set operations or removals shrink a dense set down to \`15\` elements (\`0\` bytes when empty).`;

  return {
    id,
    entryFn,
    spec,
    oracleCode: buildWrapperCode(entryFn, methods, 'oracle'),
    signedBitwiseDecoyCode: buildWrapperCode(entryFn, methods, 'signed-bug'),
    noDemotionDecoyCode: buildWrapperCode(entryFn, methods, 'no-demote'),
    ...makeRoaringThreeGates(methods),
  };
}

export const TASKS_A = [
  makeTask('roaring-ipv4-blocklist-cidr-engine', 'createIpv4BlocklistBitmap', 'numeric IPv4 addresses', 'ip', {
    add: 'blockIp', remove: 'unblockIp', addRange: 'blockCidrRange', has: 'isBlocked', count: 'blockedCount',
    rank: 'rankIp', select: 'selectIp', opA: 'intersectBlocklist', opAName: 'and', opB: 'subtractAllowlist', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('columnar-olap-rowgroup-predicate-bitmap', 'createRowGroupPredicateBitmap', 'columnar row IDs', 'rowId', {
    add: 'setRow', remove: 'clearRow', addRange: 'setRowRange', has: 'testRow', count: 'rowCount',
    rank: 'rankRow', select: 'selectRow', opA: 'andPredicate', opAName: 'and', opB: 'xorPredicate', opBName: 'xor', bufs: 'chunkBuffers',
  }),
  makeTask('social-graph-adjacency-outneighbor-set', 'createCompressedNeighborSet', 'graph vertex peer IDs', 'peerId', {
    add: 'linkPeer', remove: 'unlinkPeer', addRange: 'linkIdRange', has: 'hasPeer', count: 'degree',
    rank: 'rankPeer', select: 'kthPeer', opA: 'commonNeighbors', opAName: 'and', opB: 'diffNeighbors', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('timeseries-metric-series-id-index', 'createMetricSeriesBitmap', 'time-series metric IDs', 'seriesId', {
    add: 'addSeries', remove: 'dropSeries', addRange: 'addSeriesSpan', has: 'hasSeries', count: 'seriesCount',
    rank: 'rankSeries', select: 'selectSeries', opA: 'andSeries', opAName: 'and', opB: 'andNotSeries', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
  makeTask('dedup-chunk-fingerprint-bloom-exact-set', 'createExactHash32Set', '32-bit chunk fingerprints', 'hash32', {
    add: 'recordHash', remove: 'evictHash', addRange: 'recordHashRange', has: 'hasHash', count: 'hashCount',
    rank: 'rankHash', select: 'selectHash', opA: 'unionHashes', opAName: 'or', opB: 'diffHashes', opBName: 'andNot', bufs: 'chunkBuffers',
  }),
];

export { makeTask };
