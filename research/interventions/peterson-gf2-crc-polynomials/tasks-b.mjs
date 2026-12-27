// Study AM-1 Tasks 6-10: Koopman HD>=4 Single-Bit Syndrome Correction, GF(2^8) RAID-6 P+Q Dual-Parity,
// Rabin GF(2)[x] O(1) Sliding-Window Fingerprint, Sparse Differential 100MB CRC-32 Patcher,
// and T10-DIF Segmented Torn-Write & Single-Sector Erasure Recovery.

// ============================================================================
// Task 6: koopman-can-hd4-short-frame
// ============================================================================
const T6_ORACLE = `function createKoopmanShortFrameCodec() {
  const POLY = 0x755B; // Koopman HD=5 up to 104 data bits (13 payload + 2 CRC bytes)
  function compute(bytes) {
    let crc = 0xFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 0xFF) << 8;
      for (let b = 0; b < 8; b++) {
        crc = ((crc << 1) ^ ((crc & 0x8000) ? POLY : 0)) & 0xFFFF;
      }
    }
    return (crc ^ 0xFFFF) & 0xFFFF;
  }

  // Linear Homogeneous CRC (init=0, xorout=0) for pure single-bit error syndromes
  function crcLinear(bytes) {
    let crc = 0;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 0xFF) << 8;
      for (let b = 0; b < 8; b++) {
        crc = ((crc << 1) ^ ((crc & 0x8000) ? POLY : 0)) & 0xFFFF;
      }
    }
    return crc & 0xFFFF;
  }

  function encodeFrame(payloadBytes) {
    const p = Uint8Array.from(payloadBytes);
    const crc = compute(p);
    const out = new Uint8Array(p.length + 2);
    out.set(p, 0);
    out[p.length] = (crc >>> 8) & 0xFF;
    out[p.length + 1] = crc & 0xFF;
    return out;
  }

  function locateOrCorrectFrame(frameBytes) {
    if (!frameBytes || frameBytes.length < 2 || frameBytes.length > 15) {
      return { status: 'uncorrectable_multi_bit', payload: null };
    }
    const f = Uint8Array.from(frameBytes);
    const pLen = f.length - 2;
    const payload = f.slice(0, pLen);
    const gotCrc = ((f[pLen] << 8) | f[pLen + 1]) & 0xFFFF;
    const expCrc = compute(payload);
    const syndrome = (expCrc ^ gotCrc) & 0xFFFF;
    if (syndrome === 0) {
      return { status: 'valid', payload };
    }

    // Check if syndrome matches a unique 1-bit flip in trailer (last 2 bytes)
    for (let tb = 0; tb < 2; tb++) {
      for (let bit = 0; bit < 8; bit++) {
        const mask = 1 << bit;
        const trSyn = tb === 0 ? (mask << 8) : mask;
        if (syndrome === trSyn) {
          return {
            status: 'corrected_1bit',
            byteIndex: pLen + tb,
            bitMask: mask,
            payload,
          };
        }
      }
    }

    // Check if syndrome matches a unique 1-bit flip in payload[0 .. pLen-1]
    const errBuf = new Uint8Array(pLen);
    for (let i = 0; i < pLen; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const mask = 1 << bit;
        errBuf[i] = mask;
        const syn = crcLinear(errBuf);
        errBuf[i] = 0;
        if (syn === syndrome) {
          const fixed = new Uint8Array(payload);
          fixed[i] ^= mask;
          return {
            status: 'corrected_1bit',
            byteIndex: i,
            bitMask: mask,
            payload: fixed,
          };
        }
      }
    }

    return { status: 'uncorrectable_multi_bit', payload: null };
  }

  return { compute, encodeFrame, locateOrCorrectFrame };
}`;

// Decoy: uses init=0 without xorout and forgets init cancellation when computing single-bit syndromes!
const T6_DECOY = `function createKoopmanShortFrameCodec() {
  const POLY = 0x755B;
  function compute(bytes) {
    let crc = 0xFFFF;
    for (const b of bytes) {
      crc ^= (b & 255) << 8;
      for (let k = 0; k < 8; k++) crc = ((crc << 1) ^ ((crc & 0x8000) ? POLY : 0)) & 0xFFFF;
    }
    return (crc ^ 0xFFFF) & 0xFFFF;
  }
  function encodeFrame(p) {
    const u = Uint8Array.from(p), c = compute(u), o = new Uint8Array(u.length + 2);
    o.set(u); o[u.length] = (c >>> 8) & 255; o[u.length + 1] = c & 255;
    return o;
  }
  function locateOrCorrectFrame(f) {
    if (!f || f.length < 2 || f.length > 15) return { status: 'uncorrectable_multi_bit', payload: null };
    const u = Uint8Array.from(f), pLen = u.length - 2, p = u.slice(0, pLen);
    const got = (u[pLen] << 8) | u[pLen + 1];
    const syn = compute(p) ^ got;
    if (syn === 0) return { status: 'valid', payload: p };
    // BUG: uses non-linear compute(errBuf) (with init=0xFFFF, xorout=0xFFFF) instead of linear init=0!
    const err = new Uint8Array(pLen);
    for (let i = 0; i < pLen; i++) {
      for (let b = 0; b < 8; b++) {
        err[i] = 1 << b;
        if (compute(err) === syn) {
          err[i] = 0;
          const fx = new Uint8Array(p); fx[i] ^= (1 << b);
          return { status: 'corrected_1bit', byteIndex: i, bitMask: 1 << b, payload: fx };
        }
        err[i] = 0;
      }
    }
    return { status: 'uncorrectable_multi_bit', payload: null };
  }
  return { compute, encodeFrame, locateOrCorrectFrame };
}`;

// ============================================================================
// Task 7: gf256-raid6-pq-dual-parity
// ============================================================================
const T7_ORACLE = `function createRaid6StripeEngine() {
  // GF(2^8) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D), generator 2
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      EXP[i + 255] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function gfInv(a) {
    if (a === 0) throw new Error('GF(256) zero inverse');
    return EXP[255 - LOG[a]];
  }

  function encodeParity(dataDisks) {
    const K = dataDisks.length;
    const L = dataDisks[0].length;
    const P = new Uint8Array(L);
    const Q = new Uint8Array(L);
    for (let i = 0; i < K; i++) {
      const coeff = EXP[i]; // 2^i in GF(2^8)
      const disk = dataDisks[i];
      for (let b = 0; b < L; b++) {
        const v = disk[b] & 0xFF;
        P[b] ^= v;
        Q[b] ^= gfMul(coeff, v);
      }
    }
    return { P, Q };
  }

  function reconstructData(disksWithNulls, P, Q) {
    const K = disksWithNulls.length;
    const missingData = [];
    let L = P ? P.length : (Q ? Q.length : 0);
    for (let i = 0; i < K; i++) {
      if (disksWithNulls[i] === null) missingData.push(i);
      else L = disksWithNulls[i].length;
    }
    const out = disksWithNulls.map(d => (d === null ? new Uint8Array(L) : Uint8Array.from(d)));
    if (missingData.length === 0) return out;

    if (missingData.length === 1) {
      const m = missingData[0];
      if (P !== null) {
        for (let b = 0; b < L; b++) {
          let acc = P[b];
          for (let i = 0; i < K; i++) if (i !== m) acc ^= out[i][b];
          out[m][b] = acc;
        }
        return out;
      }
      // P is also missing -> recover single missing data disk m from Q!
      const invGm = gfInv(EXP[m]);
      for (let b = 0; b < L; b++) {
        let qKnown = 0;
        for (let i = 0; i < K; i++) if (i !== m) qKnown ^= gfMul(EXP[i], out[i][b]);
        out[m][b] = gfMul(Q[b] ^ qKnown, invGm);
      }
      return out;
    }

    if (missingData.length === 2) {
      if (P === null || Q === null) throw new Error('Too many erasures');
      const [i, j] = missingData;
      const gi = EXP[i];
      const gj = EXP[j];
      const invDenom = gfInv(gi ^ gj);
      for (let b = 0; b < L; b++) {
        let pKnown = 0;
        let qKnown = 0;
        for (let k = 0; k < K; k++) {
          if (k === i || k === j) continue;
          pKnown ^= out[k][b];
          qKnown ^= gfMul(EXP[k], out[k][b]);
        }
        // Di ^ Dj = pDelta; gi*Di ^ gj*Dj = qDelta
        // => (gi ^ gj)*Di = qDelta ^ gj*pDelta
        const pDelta = P[b] ^ pKnown;
        const qDelta = Q[b] ^ qKnown;
        const di = gfMul(qDelta ^ gfMul(gj, pDelta), invDenom);
        const dj = pDelta ^ di;
        out[i][b] = di;
        out[j][b] = dj;
      }
      return out;
    }
    throw new Error('More than 2 data disks erased');
  }

  return { encodeParity, reconstructData };
}`;

// Decoy: uses integer arithmetic mod 256 instead of GF(2^8) 0x11D field multiplication!
const T7_DECOY = `function createRaid6StripeEngine() {
  function encodeParity(disks) {
    const K = disks.length, L = disks[0].length, P = new Uint8Array(L), Q = new Uint8Array(L);
    for (let i = 0; i < K; i++) {
      for (let b = 0; b < L; b++) {
        P[b] ^= disks[i][b];
        Q[b] = (Q[b] + ((i + 1) * disks[i][b])) & 0xFF; // BUG: Z_256 has zero divisors (even weights not invertible)!
      }
    }
    return { P, Q };
  }
  function reconstructData(disks, P, Q) {
    const K = disks.length, miss = [];
    let L = (P || Q || disks.find(Boolean)).length;
    for (let i = 0; i < K; i++) if (!disks[i]) miss.push(i);
    const out = disks.map(d => d ? Uint8Array.from(d) : new Uint8Array(L));
    if (miss.length === 1 && P) {
      const m = miss[0];
      for (let b = 0; b < L; b++) { let a = P[b]; for (let i = 0; i < K; i++) if (i !== m) a ^= out[i][b]; out[m][b] = a; }
    }
    return out;
  }
  return { encodeParity, reconstructData };
}`;

// ============================================================================
// Task 8: rabin-gf2-rolling-window-fingerprint
// ============================================================================
const T8_ORACLE = `function createRabinWindowEngine(windowSize) {
  const POLY = 0x8DA3358B; // P(x) = x^32 + 0x8DA3358B over GF(2)[x]

  // 1-byte MSB-first GF(2) step table: stepTable[topByte] = (topByte * x^40) mod P?
  // Let's verify exact bit-by-bit MSB-first division:
  // Pushing 1 byte b into 32-bit remainder r:
  // r ^= (b << 24); then 8 times: r = (r & 0x80000000) ? ((r << 1) ^ POLY) >>> 0 : (r << 1) >>> 0.
  const STEP_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = (i << 24) >>> 0;
    for (let b = 0; b < 8; b++) {
      r = (r & 0x80000000) ? (((r << 1) ^ POLY) >>> 0) : ((r << 1) >>> 0);
    }
    STEP_TABLE[i] = r >>> 0;
  }

  function stepOneByte(reg, byteVal) {
    const top = ((reg >>> 24) ^ (byteVal & 0xFF)) & 0xFF;
    return (((reg << 8) >>> 0) ^ STEP_TABLE[top]) >>> 0;
  }

  // Precompute OUT_TABLE[oldByte] = remainder contribution of oldByte after windowSize subsequent bytes!
  // When window has [b_0, ..., b_{W-1}], b_0 was pushed and stepped (1 + (W-1)) = W times before b_W is pushed,
  // and during pushByte(b_W), stepping reg one more time shifts b_0 to W+1 byte steps total!
  // Wait: check algebra for W=2, [b0, b1] -> [b1, b2]:
  // After [b0, b1]: R_1 = step(step(0, b0), b1) = T(T(0 ^ b0<<24) ^ b1<<24) = T^2(b0_init) ^ T^1(b1_init)
  // Wait: stepOneByte(reg, b) = T(reg ^ (b << 24))? Look closely at stepOneByte:
  // Start reg = 0.
  // Byte 0 (b0): reg1 = T(0 ^ (b0 << 24)) = T(b0 << 24).
  // Byte 1 (b1): reg2 = T(reg1 ^ (b1 << 24)) = T^2(b0 << 24) ^ T(b1 << 24).
  // Target for [b1, b2]: target = T^2(b1 << 24) ^ T(b2 << 24).
  // Notice: stepOneByte(reg2, b2) = T(reg2 ^ (b2 << 24)) = T^3(b0 << 24) ^ T^2(b1 << 24) ^ T(b2 << 24)!!
  // So XORing stepOneByte(reg_prev, newByte) with T^(W+1)(oldByte << 24) — OR XORing reg_prev BEFORE stepOneByte
  // with T^W(oldByte << 24) (since T(reg_prev ^ T^W(b0<<24) ^ b2<<24) = T(reg_prev ^ b2<<24) ^ T^(W+1)(b0<<24)) —
  // gives the EXACT target T^2(b1 << 24) ^ T(b2 << 24)!!
  const OUT_BEFORE_STEP = new Uint32Array(256);
  for (let b = 0; b < 256; b++) {
    let r = 0;
    r = stepOneByte(r, b); // T^1(b << 24)
    for (let k = 1; k < windowSize; k++) {
      r = stepOneByte(r, 0); // T^W(b << 24)
    }
    OUT_BEFORE_STEP[b] = r >>> 0;
  }

  function windowFingerprint(windowBytes) {
    if (!windowBytes || windowBytes.length !== windowSize) {
      throw new Error('Expected exact windowSize bytes');
    }
    let r = 0;
    for (let i = 0; i < windowSize; i++) {
      r = stepOneByte(r, windowBytes[i]);
    }
    return r >>> 0;
  }

  function createRoller() {
    const ring = new Uint8Array(windowSize);
    let count = 0;
    let head = 0;
    let reg = 0;
    return {
      pushByte(byteVal) {
        const b = byteVal & 0xFF;
        if (count < windowSize) {
          ring[count++] = b;
          reg = stepOneByte(reg, b);
          return count === windowSize ? (reg >>> 0) : null;
        }
        const oldest = ring[head];
        ring[head] = b;
        head = (head + 1) % windowSize;
        reg = stepOneByte((reg ^ OUT_BEFORE_STEP[oldest]) >>> 0, b);
        return reg >>> 0;
      },
    };
  }

  return { windowFingerprint, createRoller };
}`;

// Decoy: off-by-one power T^(W-1) instead of T^W when evicting oldest byte!
const T8_DECOY = `function createRabinWindowEngine(windowSize) {
  const POLY = 0x8DA3358B;
  function step(reg, b) {
    let r = (reg ^ ((b & 255) << 24)) >>> 0;
    for (let k = 0; k < 8; k++) r = (r & 0x80000000) ? (((r << 1) ^ POLY) >>> 0) : ((r << 1) >>> 0);
    return r >>> 0;
  }
  const OUT = new Uint32Array(256);
  for (let b = 0; b < 256; b++) {
    let r = step(0, b);
    for (let k = 1; k < windowSize - 1; k++) r = step(r, 0); // BUG: T^(W-1) instead of T^W!
    OUT[b] = r;
  }
  function windowFingerprint(w) { let r = 0; for (let i = 0; i < windowSize; i++) r = step(r, w[i]); return r; }
  function createRoller() {
    const q = []; let reg = 0;
    return {
      pushByte(b) {
        if (q.length < windowSize) { q.push(b & 255); reg = step(reg, b); return q.length === windowSize ? reg : null; }
        const old = q.shift(); q.push(b & 255);
        reg = step((reg ^ OUT[old]) >>> 0, b);
        return reg;
      }
    };
  }
  return { windowFingerprint, createRoller };
}`;

// ============================================================================
// Task 9: crc32-sparse-biterror-algebra
// ============================================================================
const T9_ORACLE = `function createCrc32SparsePatcher() {
  const POLY = 0xEDB88320;
  const TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (((c >>> 1) ^ POLY) >>> 0) : (c >>> 1);
    TABLE[i] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = (TABLE[(c ^ (bytes[i] & 0xFF)) & 0xFF] ^ (c >>> 8)) >>> 0;
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function gf2Times(mat, vec) {
    let sum = 0;
    let v = vec >>> 0;
    let idx = 0;
    while (v !== 0) {
      if (v & 1) sum = (sum ^ mat[idx]) >>> 0;
      v >>>= 1;
      idx++;
    }
    return sum >>> 0;
  }

  function gf2Square(sq, mat) {
    for (let n = 0; n < 32; n++) sq[n] = gf2Times(mat, mat[n]);
  }

  const ZERO_BYTE_MAT = new Uint32Array(32);
  {
    const odd = new Uint32Array(32);
    odd[0] = POLY;
    for (let n = 1; n < 32; n++) odd[n] = (1 << (n - 1)) >>> 0;
    const even = new Uint32Array(32);
    gf2Square(even, odd);
    gf2Square(odd, even);
    gf2Square(ZERO_BYTE_MAT, odd);
  }

  function shiftZeros(vec, lenBytes) {
    if (lenBytes <= 0) return vec >>> 0;
    let even = new Uint32Array(ZERO_BYTE_MAT);
    let odd = new Uint32Array(32);
    let v = vec >>> 0;
    let n = lenBytes;
    while (n > 0) {
      if (n & 1) v = gf2Times(even, v);
      n = Math.floor(n / 2);
      if (n === 0) break;
      gf2Square(odd, even);
      if (n & 1) v = gf2Times(odd, v);
      n = Math.floor(n / 2);
      if (n === 0) break;
      gf2Square(even, odd);
    }
    return v >>> 0;
  }

  function applySparseEdits(oldCrc32, totalByteLen, edits) {
    let acc = oldCrc32 >>> 0;
    for (let i = 0; i < edits.length; i++) {
      const { offset, oldByte, newByte } = edits[i];
      const deltaByte = ((oldByte ^ newByte) & 0xFF) >>> 0;
      if (deltaByte === 0) continue;
      // Homogeneous (init=0, xorout=0) CRC of 1-byte deltaByte is simply TABLE[deltaByte]!
      const trailingZeros = totalByteLen - 1 - offset;
      const contrib = shiftZeros(TABLE[deltaByte], trailingZeros);
      acc = (acc ^ contrib) >>> 0;
    }
    return acc >>> 0;
  }

  return { crc32, applySparseEdits };
}`;

// Decoy: uses crc32([deltaByte]) (with init=0xFFFFFFFF, xorout=0xFFFFFFFF!) instead of homogeneous init=0!
const T9_DECOY = `function createCrc32SparsePatcher() {
  const POLY = 0xEDB88320;
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (const b of bytes) {
      c ^= b & 255;
      for (let k = 0; k < 8; k++) c = (c & 1) ? ((c >>> 1) ^ POLY) >>> 0 : (c >>> 1);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function applySparseEdits(oldCrc, totalLen, edits) {
    let acc = oldCrc >>> 0;
    for (const e of edits) {
      // BUG: crc32([delta]) includes non-zero init/xorout 0xFFFFFFFF!
      let d = crc32([(e.oldByte ^ e.newByte) & 255]);
      for (let k = 0; k < totalLen - 1 - e.offset; k++) {
        for (let b = 0; b < 8; b++) d = (d & 1) ? ((d >>> 1) ^ POLY) >>> 0 : (d >>> 1);
      }
      acc = (acc ^ d) >>> 0;
    }
    return acc >>> 0;
  }
  return { crc32, applySparseEdits };
}`;

// ============================================================================
// Task 10: t10dif-segmented-sector-recovery
// ============================================================================
const T10_ORACLE = `function createT10SegmentedBlockCodec() {
  const POLY = 0x8BB7; // CRC-16/T10-DIF MSB-first
  function crc16T10(bytes) {
    let crc = 0xFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 0xFF) << 8;
      for (let b = 0; b < 8; b++) {
        crc = ((crc << 1) ^ ((crc & 0x8000) ? POLY : 0)) & 0xFFFF;
      }
    }
    return (crc ^ 0xFFFF) & 0xFFFF;
  }

  function sectorTag(blockGen, sectorIndex, sectorData) {
    const buf = new Uint8Array(3 + sectorData.length);
    buf[0] = (blockGen >>> 8) & 0xFF;
    buf[1] = blockGen & 0xFF;
    buf[2] = sectorIndex & 0xFF;
    buf.set(sectorData, 3);
    return crc16T10(buf);
  }

  function encodeEnvelope(blockGen, sectors) {
    const K = sectors.length;
    const S = sectors[0].length;
    const parity = new Uint8Array(S);
    const taggedSectors = [];
    for (let i = 0; i < K; i++) {
      const data = Uint8Array.from(sectors[i]);
      for (let b = 0; b < S; b++) parity[b] ^= data[b];
      taggedSectors.push({ data, tag: sectorTag(blockGen, i, data) });
    }
    const parityTag = sectorTag(blockGen, K, parity);
    return {
      taggedSectors,
      paritySector: { data: parity, tag: parityTag },
    };
  }

  function verifyAndRecover(expectedGen, envelope) {
    const K = envelope.taggedSectors.length;
    const S = envelope.paritySector.data.length;
    const corruptIndices = [];
    for (let i = 0; i < K; i++) {
      const seg = envelope.taggedSectors[i];
      if (!seg.data || seg.data.length !== S || sectorTag(expectedGen, i, seg.data) !== seg.tag) {
        corruptIndices.push(i);
      }
    }
    if (
      !envelope.paritySector.data ||
      envelope.paritySector.data.length !== S ||
      sectorTag(expectedGen, K, envelope.paritySector.data) !== envelope.paritySector.tag
    ) {
      corruptIndices.push(K);
    }

    if (corruptIndices.length === 0) {
      return {
        ok: true,
        repaired: false,
        repairedIndex: null,
        sectors: envelope.taggedSectors.map(s => Uint8Array.from(s.data)),
      };
    }

    if (corruptIndices.length === 1) {
      const badIdx = corruptIndices[0];
      const out = envelope.taggedSectors.map(s => Uint8Array.from(s.data));
      if (badIdx === K) {
        // Only parity sector was corrupted -> data sectors are intact!
        return { ok: true, repaired: true, repairedIndex: K, sectors: out };
      }
      const recovered = Uint8Array.from(envelope.paritySector.data);
      for (let i = 0; i < K; i++) {
        if (i === badIdx) continue;
        for (let b = 0; b < S; b++) recovered[b] ^= out[i][b];
      }
      out[badIdx] = recovered;
      return { ok: true, repaired: true, repairedIndex: badIdx, sectors: out };
    }

    return { ok: false, unrecoverable: true, corruptIndices };
  }

  return { crc16T10, encodeEnvelope, verifyAndRecover };
}`;

// Decoy: computes CRC over sectorData only without binding (blockGen, sectorIndex), missing sector swaps & torn writes!
const T10_DECOY = `function createT10SegmentedBlockCodec() {
  function crc16T10(bytes) {
    let c = 0xFFFF;
    for (const b of bytes) {
      c ^= (b & 255) << 8;
      for (let k = 0; k < 8; k++) c = ((c << 1) ^ ((c & 0x8000) ? 0x8BB7 : 0)) & 0xFFFF;
    }
    return (c ^ 0xFFFF) & 0xFFFF;
  }
  function encodeEnvelope(_gen, sectors) {
    const K = sectors.length, S = sectors[0].length, par = new Uint8Array(S);
    const taggedSectors = sectors.map(s => {
      const d = Uint8Array.from(s);
      for (let b = 0; b < S; b++) par[b] ^= d[b];
      return { data: d, tag: crc16T10(d) }; // BUG: forgets [genHi, genLo, sectorIdx] prefix!
    });
    return { taggedSectors, paritySector: { data: par, tag: crc16T10(par) } };
  }
  function verifyAndRecover(_gen, env) {
    const K = env.taggedSectors.length, S = env.paritySector.data.length, bad = [];
    for (let i = 0; i < K; i++) if (crc16T10(env.taggedSectors[i].data) !== env.taggedSectors[i].tag) bad.push(i);
    if (crc16T10(env.paritySector.data) !== env.paritySector.tag) bad.push(K);
    if (!bad.length) return { ok: true, repaired: false, repairedIndex: null, sectors: env.taggedSectors.map(x => Uint8Array.from(x.data)) };
    if (bad.length === 1) {
      const out = env.taggedSectors.map(x => Uint8Array.from(x.data));
      if (bad[0] < K) {
        const rec = Uint8Array.from(env.paritySector.data);
        for (let i = 0; i < K; i++) if (i !== bad[0]) for (let b = 0; b < S; b++) rec[b] ^= out[i][b];
        out[bad[0]] = rec;
      }
      return { ok: true, repaired: true, repairedIndex: bad[0], sectors: out };
    }
    return { ok: false, unrecoverable: true, corruptIndices: bad };
  }
  return { crc16T10, encodeEnvelope, verifyAndRecover };
}`;

export const TASKS_B = [
  {
    id: 'koopman-can-hd4-short-frame',
    entryFn: 'createKoopmanShortFrameCodec',
    spec: `Implement \`function createKoopmanShortFrameCodec()\` returning \`{ compute(bytes), encodeFrame(payloadBytes), locateOrCorrectFrame(frameBytes) }\` for short control frames (\`0 .. 13\` payload bytes + 2-byte big-endian CRC = \`2 .. 15\` frame bytes) using Koopman's HD=5 16-bit polynomial:
- CRC parameters: width = 16, MSB-first normal polynomial \`0x755B\`, \`init = 0xFFFF\`, \`refin = false\`, \`refout = false\`, \`xorout = 0xFFFF\`.
- \`compute(bytes)\`: returns unsigned 16-bit integer CRC in \`0 .. 0xFFFF\`.
- \`encodeFrame(payloadBytes)\`: returns \`Uint8Array\` of \`payloadBytes\` followed by 2-byte big-endian CRC \`[crc >> 8, crc & 0xFF]\`.
- \`locateOrCorrectFrame(frameBytes)\` (\`2 <= frameBytes.length <= 15\`):
  - If valid (zero errors), return \`{ status: 'valid', payload: Uint8Array }\`.
  - If corrupted by **any single-bit flip** across either the payload OR the 2-byte CRC trailer, identify the exact bit via its $GF(2)$ error syndrome and return \`{ status: 'corrected_1bit', byteIndex, bitMask, payload: Uint8Array }\` (where \`0 <= byteIndex < frameBytes.length\`, \`bitMask = 1 << bit\` for \`0 <= bit <= 7\`, and \`payload\` is the repaired payload).
  - For any 2-bit or 3-bit corruption (or invalid frame length \`< 2\` or \`> 15\`), return \`{ status: 'uncorrectable_multi_bit', payload: null }\` without mis-correcting.`,
    oracleCode: T6_ORACLE,
    buggyDecoyCode: T6_DECOY,
    gate1Script: `
      const c = createKoopmanShortFrameCodec();
      const s19 = [49,50,51,52,53,54,55,56,57];
      // Verify exact MSB-first normal 0x755B with init=0xFFFF, xorout=0xFFFF
      let ref = 0xFFFF;
      for (const b of s19) {
        ref ^= b << 8;
        for (let k = 0; k < 8; k++) ref = ((ref << 1) ^ ((ref & 0x8000) ? 0x755B : 0)) & 0xFFFF;
      }
      ref = (ref ^ 0xFFFF) & 0xFFFF;
      if (c.compute(s19) !== ref) return { ok: false, reason: 'crc_mismatch:' + c.compute(s19) + '!=' + ref };
      if (c.compute([0]) === c.compute([0, 0])) return { ok: false, reason: 'leading_zero_blind' };
      const f = c.encodeFrame([0x12, 0x34, 0x56, 0x78, 0x9A, 0xBC]);
      const v = c.locateOrCorrectFrame(f);
      if (v.status !== 'valid' || v.payload.length !== 6) return { ok: false, reason: 'valid_frame_rejected' };
      return { ok: true };
    `,
    gate2Script: `
      const c = createKoopmanShortFrameCodec();
      const payload = new Uint8Array([0x00, 0xA5, 0x5A, 0xFF, 0x13, 0x37, 0x42, 0x99]);
      const frame = c.encodeFrame(payload); // 10 bytes = 80 bits
      // 1. Every single-bit flip across all 80 bits (payload AND trailer!) must be located & corrected!
      for (let i = 0; i < frame.length; i++) {
        for (let b = 0; b < 8; b++) {
          const mask = 1 << b;
          const mut = new Uint8Array(frame);
          mut[i] ^= mask;
          const res = c.locateOrCorrectFrame(mut);
          if (res.status !== 'corrected_1bit' || res.byteIndex !== i || res.bitMask !== mask) {
            return { ok: false, reason: '1bit_fail_at_' + i + '_' + b + ':' + JSON.stringify(res) };
          }
          for (let k = 0; k < payload.length; k++) {
            if (res.payload[k] !== payload[k]) return { ok: false, reason: 'repaired_payload_wrong' };
          }
        }
      }
      // 2. Exhaustive 2-bit flips across all C(80, 2) = 3,160 bit pairs MUST NEVER mis-correct!
      const totalBits = frame.length * 8;
      for (let b1 = 0; b1 < totalBits; b1++) {
        for (let b2 = b1 + 1; b2 < totalBits; b2++) {
          const mut = new Uint8Array(frame);
          mut[b1 >> 3] ^= (1 << (b1 & 7));
          mut[b2 >> 3] ^= (1 << (b2 & 7));
          const res = c.locateOrCorrectFrame(mut);
          if (res.status !== 'uncorrectable_multi_bit') {
            return { ok: false, reason: '2bit_miscorrected_' + b1 + '_' + b2 };
          }
        }
      }
      return { ok: true };
    `,
  },
  {
    id: 'gf256-raid6-pq-dual-parity',
    entryFn: 'createRaid6StripeEngine',
    spec: `Implement \`function createRaid6StripeEngine()\` returning \`{ encodeParity(dataDisks), reconstructData(disksWithNulls, P, Q) }\` for RAID-6 dual-parity erasure coding over **$GF(2^8)$** modulo primitive polynomial $x^8 + x^4 + x^3 + x^2 + 1$ (\`0x11D\`, generator $g = 2$):
- \`dataDisks\`: array of \`K\` (\`2 <= K <= 16\`) equal-length \`Uint8Array\` buffers \`D[0 .. K-1]\`.
- \`encodeParity(dataDisks)\`: returns \`{ P: Uint8Array, Q: Uint8Array }\` where for each byte offset \`b\`:
  - $P[b] = D_0[b] \\oplus D_1[b] \\oplus \\dots \\oplus D_{K-1}[b]$
  - $Q[b] = (2^0 \\otimes D_0[b]) \\oplus (2^1 \\otimes D_1[b]) \\oplus \\dots \\oplus (2^{K-1} \\otimes D_{K-1}[b])$ in $GF(2^8)$ mod \`0x11D\`.
- \`reconstructData(disksWithNulls, P, Q)\`: given \`disksWithNulls\` (length \`K\`, where up to 2 entries across \`{ ...disksWithNulls, P, Q }\` may be \`null\` representing erased disks), solves the $GF(2^8)$ parity equations and returns the reconstructed array of \`K\` \`Uint8Array\` data buffers \`[D_0, ..., D_{K-1}]\`.`,
    oracleCode: T7_ORACLE,
    buggyDecoyCode: T7_DECOY,
    gate1Script: `
      const r6 = createRaid6StripeEngine();
      // Check GF(2^8) 0x11D exact Q values on K=4, L=2:
      // 2^0=1, 2^1=2, 2^2=4, 2^3=8; for byte 0x80: 2 * 0x80 = 0x100 ^ 0x11D = 0x1D!
      const d0 = new Uint8Array([0x01, 0x00]);
      const d1 = new Uint8Array([0x00, 0x80]);
      const { P, Q } = r6.encodeParity([d0, d1]);
      if (P[0] !== 0x01 || P[1] !== 0x80) return { ok: false, reason: 'bad_P' };
      if (Q[0] !== 0x01 || Q[1] !== 0x1D) return { ok: false, reason: 'bad_Q_gf256_got_' + Q[1] };
      return { ok: true };
    `,
    gate2Script: `
      const r6 = createRaid6StripeEngine();
      const K = 6, L = 24;
      const disks = Array.from({ length: K }, (_, i) =>
        Uint8Array.from({ length: L }, (__, b) => ((i + 1) * 47 + b * 131 + i * i) & 0xFF)
      );
      const { P, Q } = r6.encodeParity(disks);
      function checkMatch(rec) {
        for (let i = 0; i < K; i++) {
          for (let b = 0; b < L; b++) if (rec[i][b] !== disks[i][b]) return false;
        }
        return true;
      }
      // 1. All C(6, 2) = 15 pairs of dual data-disk erasures!
      for (let i = 0; i < K; i++) {
        for (let j = i + 1; j < K; j++) {
          const inp = disks.map((d, idx) => (idx === i || idx === j ? null : d));
          if (!checkMatch(r6.reconstructData(inp, P, Q))) {
            return { ok: false, reason: 'dual_data_erasure_failed_' + i + '_' + j };
          }
        }
      }
      // 2. Single data disk + P erased (must recover from Q alone!)
      for (let i = 0; i < K; i++) {
        const inp = disks.map((d, idx) => (idx === i ? null : d));
        if (!checkMatch(r6.reconstructData(inp, null, Q))) {
          return { ok: false, reason: 'data_plus_P_erasure_failed_' + i };
        }
        if (!checkMatch(r6.reconstructData(inp, P, null))) {
          return { ok: false, reason: 'data_plus_Q_erasure_failed_' + i };
        }
      }
      // 3. Both P and Q erased
      if (!checkMatch(r6.reconstructData(disks, null, null))) return { ok: false, reason: 'PQ_erased_failed' };
      return { ok: true };
    `,
  },
  {
    id: 'rabin-gf2-rolling-window-fingerprint',
    entryFn: 'createRabinWindowEngine',
    spec: `Implement \`function createRabinWindowEngine(windowSize)\` (\`windowSize >= 2\`) returning \`{ windowFingerprint(windowBytes), createRoller() }\` for Michael O. Rabin's degree-32 sliding-window polynomial fingerprint over $GF(2)[x]$ modulo $P(x) = x^{32} + \\text{0x8DA3358B}$:
- Batch definition \`windowFingerprint(windowBytes)\` (\`windowBytes.length === windowSize\`): starting from 32-bit register \`reg = 0\`, process each byte \`b = windowBytes[i] & 0xFF\` MSB-first in $GF(2)[x] / P(x)$ (\`reg = (reg ^ (b << 24)) >>> 0\`, then 8 times: \`reg = (reg & 0x80000000) ? (((reg << 1) ^ 0x8DA3358B) >>> 0) : ((reg << 1) >>> 0)\`), returning the final unsigned 32-bit integer \`reg >>> 0\`.
- \`createRoller()\`: returns \`{ pushByte(byte) }\` maintaining a sliding window of the most recent \`windowSize\` bytes in **$O(1)$ time per byte** (using a precomputed 256-entry $GF(2)$ outgoing-byte eviction table):
  - Returns \`null\` for the first \`windowSize - 1\` bytes pushed.
  - On the \`windowSize\`-th byte and every byte thereafter, returns the **exact same unsigned 32-bit integer** as \`windowFingerprint\` evaluated on the last \`windowSize\` bytes.`,
    oracleCode: T8_ORACLE,
    buggyDecoyCode: T8_DECOY,
    gate1Script: `
      const eng = createRabinWindowEngine(8);
      const w = [1, 2, 3, 4, 5, 6, 7, 8];
      const fp = eng.windowFingerprint(w);
      if (typeof fp !== 'number' || fp < 0 || fp > 0xFFFFFFFF) return { ok: false, reason: 'bad_fp_range' };
      const roller = eng.createRoller();
      for (let i = 0; i < 7; i++) {
        if (roller.pushByte(w[i]) !== null) return { ok: false, reason: 'early_non_null' };
      }
      if (roller.pushByte(w[7]) !== fp) return { ok: false, reason: 'initial_window_mismatch' };
      return { ok: true };
    `,
    gate2Script: `
      // 1. Exact sliding equivalence against batch windowFingerprint across 300 bytes for W = 17
      const W = 17;
      const eng = createRabinWindowEngine(W);
      const stream = Uint8Array.from({ length: 300 }, (_, i) => ((i * 197 + 53) ^ (i >>> 2)) & 0xFF);
      const roller = eng.createRoller();
      for (let i = 0; i < stream.length; i++) {
        const got = roller.pushByte(stream[i]);
        if (i < W - 1) {
          if (got !== null) return { ok: false, reason: 'warmup_not_null' };
        } else {
          const exp = eng.windowFingerprint(stream.slice(i - W + 1, i + 1));
          if (got !== exp) return { ok: false, reason: 'rolling_mismatch_at_' + i + ':' + got + '!=' + exp };
        }
      }
      // 2. O(1)-per-byte throughput check on W = 512 across 60,000 bytes (O(W) naive recomputation = 30M byte steps!)
      const bigEng = createRabinWindowEngine(512);
      const bigRoller = bigEng.createRoller();
      const t0 = Date.now();
      let last = 0;
      for (let i = 0; i < 60000; i++) {
        const r = bigRoller.pushByte(i & 0xFF);
        if (r !== null) last = r;
      }
      if (Date.now() - t0 > 450) return { ok: false, reason: 'not_O1_rolling' };
      const tail = Uint8Array.from({ length: 512 }, (_, k) => (60000 - 512 + k) & 0xFF);
      if (last !== bigEng.windowFingerprint(tail)) return { ok: false, reason: 'big_tail_mismatch' };
      return { ok: true };
    `,
  },
  {
    id: 'crc32-sparse-biterror-algebra',
    entryFn: 'createCrc32SparsePatcher',
    spec: `Implement \`function createCrc32SparsePatcher()\` returning \`{ crc32(bytes), applySparseEdits(oldCrc32, totalByteLen, edits) }\` for zero-copy $GF(2)$ differential updates to IEEE 802.3 CRC-32 (\`width = 32\`, reflected \`0xEDB88320\`, \`init = 0xFFFFFFFF\`, \`refin = true\`, \`refout = true\`, \`xorout = 0xFFFFFFFF\`):
- \`crc32(bytes)\`: returns standard unsigned 32-bit IEEE 802.3 CRC-32 (ASCII \`"123456789"\` -> \`0xCBF43926\`).
- \`applySparseEdits(oldCrc32, totalByteLen, edits)\`:
  - \`oldCrc32\`: unsigned 32-bit CRC-32 of a buffer of byte length \`totalByteLen\` (\`1 <= totalByteLen <= 100_000_000\`).
  - \`edits\`: sequential list of in-place byte overwrites \`{ offset, oldByte, newByte }\` (\`0 <= offset < totalByteLen\`).
  - Returns the exact new unsigned 32-bit IEEE 802.3 CRC-32 in **$O(|\\text{edits}| \\cdot \\log(\\text{totalByteLen} + 1))$** time using $GF(2)$ differential linearity (**without** allocating or scanning a \`totalByteLen\`-byte buffer).`,
    oracleCode: T9_ORACLE,
    buggyDecoyCode: T9_DECOY,
    gate1Script: `
      const p = createCrc32SparsePatcher();
      if (p.crc32([49,50,51,52,53,54,55,56,57]) !== 0xCBF43926) return { ok: false, reason: 'bad_crc32' };
      const buf = Uint8Array.from({ length: 257 }, (_, i) => (i * 37 + 11) & 0xFF);
      const oldCrc = p.crc32(buf);
      const edits = [
        { offset: 0, oldByte: buf[0], newByte: 0xAA },
        { offset: 128, oldByte: buf[128], newByte: 0x55 },
        { offset: 128, oldByte: 0x55, newByte: 0xFF }, // sequential overwrite on same offset!
        { offset: 256, oldByte: buf[256], newByte: 0x00 },
      ];
      buf[0] = 0xAA; buf[128] = 0xFF; buf[256] = 0x00;
      const exp = p.crc32(buf);
      const got = p.applySparseEdits(oldCrc, 257, edits);
      if (got !== exp) return { ok: false, reason: 'patch_257_mismatch:' + got + '!=' + exp };
      return { ok: true };
    `,
    gate2Script: `
      const p = createCrc32SparsePatcher();
      // Test O(|edits| * log(totalByteLen)) on virtual 100 MB buffer (100_000_000 bytes)!
      // Round-trip reversibility & commutativity of disjoint edits at 100 MB scale:
      const N = 100_000_000;
      const baseCrc = 0x12345678;
      const t0 = Date.now();
      const e1 = { offset: 0, oldByte: 0x10, newByte: 0x9F };
      const e2 = { offset: 50_000_000, oldByte: 0x00, newByte: 0xFF };
      const e3 = { offset: 99_999_999, oldByte: 0x42, newByte: 0x24 };
      const fwd123 = p.applySparseEdits(baseCrc, N, [e1, e2, e3]);
      const fwd312 = p.applySparseEdits(baseCrc, N, [e3, e1, e2]);
      if (Date.now() - t0 > 300) return { ok: false, reason: 'too_slow_not_logN' };
      if (fwd123 !== fwd312 || fwd123 === baseCrc) return { ok: false, reason: 'non_commutative_or_noop' };
      // Reverting edits must return exact baseCrc!
      const rev = p.applySparseEdits(fwd123, N, [
        { offset: 0, oldByte: 0x9F, newByte: 0x10 },
        { offset: 50_000_000, oldByte: 0xFF, newByte: 0x00 },
        { offset: 99_999_999, oldByte: 0x24, newByte: 0x42 },
      ]);
      if (rev !== baseCrc) return { ok: false, reason: 'reversibility_failed' };
      return { ok: true };
    `,
  },
  {
    id: 't10dif-segmented-sector-recovery',
    entryFn: 'createT10SegmentedBlockCodec',
    spec: `Implement \`function createT10SegmentedBlockCodec()\` returning \`{ crc16T10(bytes), encodeEnvelope(blockGen, sectors), verifyAndRecover(expectedGen, envelope) }\`:
- \`crc16T10(bytes)\`: **CRC-16/T10-DIF** with width = 16, MSB-first normal polynomial \`0x8BB7\`, \`init = 0xFFFF\`, \`refin = false\`, \`refout = false\`, \`xorout = 0xFFFF\`.
- \`encodeEnvelope(blockGen, sectors)\` (\`blockGen\` is unsigned 16-bit integer \`0 .. 0xFFFF\`; \`sectors\` is an array of \`K\` equal-length \`Uint8Array\` buffers \`S_0 .. S_{K-1}\`, \`2 <= K <= 8\`):
  - Computes XOR parity sector \`P\` of length \`L = sectors[0].length\` where \`P[b] = S_0[b] ^ ... ^ S_{K-1}[b]\`.
  - Tags each data sector \`i\` (\`0 .. K-1\`) with \`tag = crc16T10([blockGen >> 8, blockGen & 0xFF, i, ...S_i])\` and tags \`P\` (at index \`K\`) with \`tag = crc16T10([blockGen >> 8, blockGen & 0xFF, K, ...P])\`.
  - Returns \`{ taggedSectors: [{ data: Uint8Array, tag: number }, ...], paritySector: { data: Uint8Array, tag: number } }\`.
- \`verifyAndRecover(expectedGen, envelope)\`:
  - Checks all \`K + 1\` sector tags against \`expectedGen\` and their expected sector indices \`0 .. K\`.
  - If 0 sectors fail: returns \`{ ok: true, repaired: false, repairedIndex: null, sectors: Uint8Array[] }\`.
  - If **exactly 1** sector (either a data sector \`0 .. K-1\` or parity sector \`K\`) fails: reconstructs the original \`K\` data sectors via XOR parity and returns \`{ ok: true, repaired: true, repairedIndex, sectors: Uint8Array[] }\`.
  - If **2 or more** sectors fail (e.g., two swapped sectors \`i <-> j\`, a torn write of 2+ stale-generation sectors, or completely wrong \`expectedGen\`): returns \`{ ok: false, unrecoverable: true, corruptIndices: number[] }\` (sorted ascending).`,
    oracleCode: T10_ORACLE,
    buggyDecoyCode: T10_DECOY,
    gate1Script: `
      const c = createT10SegmentedBlockCodec();
      const s19 = [49,50,51,52,53,54,55,56,57];
      // T10-DIF with init=0xFFFF, xorout=0xFFFF on "123456789"
      let exp = 0xFFFF;
      for (const b of s19) {
        exp ^= b << 8;
        for (let k = 0; k < 8; k++) exp = ((exp << 1) ^ ((exp & 0x8000) ? 0x8BB7 : 0)) & 0xFFFF;
      }
      exp = (exp ^ 0xFFFF) & 0xFFFF;
      if (c.crc16T10(s19) !== exp) return { ok: false, reason: 't10_crc_mismatch:' + c.crc16T10(s19) };
      const secs = [new Uint8Array([1,2,3,4]), new Uint8Array([5,6,7,8]), new Uint8Array([9,10,11,12])];
      const env = c.encodeEnvelope(0x1042, secs);
      const ok = c.verifyAndRecover(0x1042, env);
      if (!ok.ok || ok.repaired !== false || ok.sectors.length !== 3) return { ok: false, reason: 'clean_verify_failed' };
      return { ok: true };
    `,
    gate2Script: `
      const c = createT10SegmentedBlockCodec();
      const secs = [
        new Uint8Array([10, 20, 30, 40, 50, 60]),
        new Uint8Array([11, 22, 33, 44, 55, 66]),
        new Uint8Array([99, 88, 77, 66, 55, 44]),
        new Uint8Array([0, 255, 128, 64, 32, 16]),
      ];
      const env1 = c.encodeEnvelope(100, secs);
      const env2 = c.encodeEnvelope(101, secs);

      // 1. Single corrupt data sector (index 2) -> exact repair!
      const cSingle = JSON.parse(JSON.stringify(env1));
      cSingle.taggedSectors = env1.taggedSectors.map(s => ({ data: Uint8Array.from(s.data), tag: s.tag }));
      cSingle.paritySector = { data: Uint8Array.from(env1.paritySector.data), tag: env1.paritySector.tag };
      cSingle.taggedSectors[2].data[3] ^= 0xFF;
      const r1 = c.verifyAndRecover(100, cSingle);
      if (!r1.ok || !r1.repaired || r1.repairedIndex !== 2 || r1.sectors[2][3] !== 66) {
        return { ok: false, reason: 'single_sector_repair_failed' };
      }

      // 2. Single stale torn-write sector from gen 100 inside gen 101 envelope -> detected & repaired!
      const cTorn1 = {
        taggedSectors: env2.taggedSectors.map((s, idx) => idx === 1
          ? { data: Uint8Array.from(env1.taggedSectors[1].data), tag: env1.taggedSectors[1].tag }
          : { data: Uint8Array.from(s.data), tag: s.tag }),
        paritySector: { data: Uint8Array.from(env2.paritySector.data), tag: env2.paritySector.tag },
      };
      const rTorn1 = c.verifyAndRecover(101, cTorn1);
      if (!rTorn1.ok || !rTorn1.repaired || rTorn1.repairedIndex !== 1) {
        return { ok: false, reason: 'single_torn_sector_missed_gen_not_bound' };
      }

      // 3. Sector swap (swapping sector 0 and sector 3 with their own tags!) -> 2 corrupt indices [0, 3]!
      const cSwap = {
        taggedSectors: [env2.taggedSectors[3], env2.taggedSectors[1], env2.taggedSectors[2], env2.taggedSectors[0]],
        paritySector: env2.paritySector,
      };
      const rSwap = c.verifyAndRecover(101, cSwap);
      if (rSwap.ok !== false || !rSwap.unrecoverable || rSwap.corruptIndices.join(',') !== '0,3') {
        return { ok: false, reason: 'sector_swap_missed_index_not_bound:' + JSON.stringify(rSwap) };
      }
      return { ok: true };
    `,
  },
];
