// Study AM-1 Tasks 1-5: IEEE 802.3 CRC-32 Combine, Castagnoli CRC-32C Frame, CCITT-FALSE CRC-16,
// Rocksoft Parameterized CRC (widths 8..32), and GF(2^4) / Damm Hex Anti-Symmetric Check-Character Codec.

// ============================================================================
// Task 1: ieee8023-crc32-stream-combine
// ============================================================================
const T1_ORACLE = `function createCrc32StreamEngine() {
  const POLY = 0xEDB88320;
  const TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? ((c >>> 1) ^ POLY) >>> 0 : (c >>> 1);
    }
    TABLE[i] = c >>> 0;
  }

  function stepBytes(reg, bytes) {
    let c = reg >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      c = (TABLE[(c ^ (bytes[i] & 0xFF)) & 0xFF] ^ (c >>> 8)) >>> 0;
    }
    return c >>> 0;
  }

  function crc32(bytes) {
    return (stepBytes(0xFFFFFFFF, bytes) ^ 0xFFFFFFFF) >>> 0;
  }

  function createHasher() {
    let state = 0xFFFFFFFF;
    return {
      update(chunk) {
        state = stepBytes(state, chunk);
        return this;
      },
      digest() {
        return (state ^ 0xFFFFFFFF) >>> 0;
      },
    };
  }

  // 32x32 GF(2) matrix helpers for O(log lenB) zero-byte shifting (Mark Adler / zlib algebra)
  function gf2MatrixTimes(mat, vec) {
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

  function gf2MatrixSquare(sq, mat) {
    for (let n = 0; n < 32; n++) {
      sq[n] = gf2MatrixTimes(mat, mat[n]);
    }
  }

  // Build 1-zero-byte operator matrix
  const ONE_ZERO_BYTE = new Uint32Array(32);
  {
    const odd = new Uint32Array(32);
    odd[0] = POLY;
    for (let n = 1; n < 32; n++) odd[n] = (1 << (n - 1)) >>> 0;
    const even = new Uint32Array(32);
    gf2MatrixSquare(even, odd);      // 2 bits
    gf2MatrixSquare(odd, even);      // 4 bits
    gf2MatrixSquare(ONE_ZERO_BYTE, odd); // 8 bits = 1 byte
  }

  function shiftZeros(vec, lenBytes) {
    if (lenBytes <= 0) return vec >>> 0;
    let even = new Uint32Array(ONE_ZERO_BYTE);
    let odd = new Uint32Array(32);
    let v = vec >>> 0;
    let n = lenBytes;
    while (n > 0) {
      if (n & 1) v = gf2MatrixTimes(even, v);
      n = Math.floor(n / 2);
      if (n === 0) break;
      gf2MatrixSquare(odd, even);
      if (n & 1) v = gf2MatrixTimes(odd, v);
      n = Math.floor(n / 2);
      if (n === 0) break;
      gf2MatrixSquare(even, odd);
    }
    return v >>> 0;
  }

  function combine(crcA, crcB, lenB) {
    if (lenB <= 0) return crcA >>> 0;
    // General affine GF(2) decomposition: raw = crc ^ X; shiftZeros(rawA, lenB) ^ rawB ^ shiftZeros(I, lenB) ^ X.
    // Since I === X === 0xFFFFFFFF, shiftZeros(crcA ^ I, lenB) ^ shiftZeros(I, lenB) === shiftZeros(crcA, lenB)!
    const rawA = (crcA ^ 0xFFFFFFFF) >>> 0;
    const rawB = (crcB ^ 0xFFFFFFFF) >>> 0;
    const shiftedA = shiftZeros(rawA, lenB);
    const shiftedInit = shiftZeros(0xFFFFFFFF, lenB);
    return (shiftedA ^ rawB ^ shiftedInit ^ 0xFFFFFFFF) >>> 0;
  }

  return { crc32, createHasher, combine };
}`;

// Decoy: forgets unsigned >>> 0 and forgets shiftZeros(INIT, lenB) cancellation in combine!
const T1_DECOY = `function createCrc32StreamEngine() {
  const POLY = 0xEDB88320;
  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (const b of bytes) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (c >>> 1) ^ POLY : (c >>> 1);
    }
    return c ^ 0xFFFFFFFF; // BUG 1: signed Int32 negative for 0xCBF43926!
  }
  function createHasher() {
    const buf = [];
    return { update(ch) { buf.push(...ch); }, digest() { return crc32(buf); } };
  }
  function combine(crcA, crcB, lenB) {
    let c = crcA ^ 0xFFFFFFFF; // BUG 2: forgets to cancel shiftZeros(0xFFFFFFFF, lenB)!
    for (let i = 0; i < lenB; i++) {
      for (let k = 0; k < 8; k++) c = (c & 1) ? (c >>> 1) ^ POLY : (c >>> 1);
    }
    return (c ^ crcB) >>> 0;
  }
  return { crc32, createHasher, combine };
}`;

// ============================================================================
// Task 2: castagnoli-crc32c-frame-codec
// ============================================================================
const T2_ORACLE = `function createCrc32cFrameCodec() {
  const POLY = 0x82F63B78; // Reflected 0x1EDC6F41
  const TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? ((c >>> 1) ^ POLY) >>> 0 : (c >>> 1);
    }
    TABLE[i] = c >>> 0;
  }

  function compute(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c = (TABLE[(c ^ (bytes[i] & 0xFF)) & 0xFF] ^ (c >>> 8)) >>> 0;
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function encodeFrame(payloadBytes) {
    const p = Uint8Array.from(payloadBytes);
    const crc = compute(p);
    const out = new Uint8Array(p.length + 4);
    out.set(p, 0);
    out[p.length] = crc & 0xFF;
    out[p.length + 1] = (crc >>> 8) & 0xFF;
    out[p.length + 2] = (crc >>> 16) & 0xFF;
    out[p.length + 3] = (crc >>> 24) & 0xFF;
    return out;
  }

  function verifyFrame(frameBytes) {
    if (!frameBytes || frameBytes.length < 4) return { valid: false, payload: null };
    const f = Uint8Array.from(frameBytes);
    const payload = f.slice(0, f.length - 4);
    const expected = compute(payload);
    const got = (
      (f[f.length - 4]) |
      (f[f.length - 3] << 8) |
      (f[f.length - 2] << 16) |
      (f[f.length - 1] << 24)
    ) >>> 0;
    if (expected !== got) return { valid: false, payload: null };
    return { valid: true, payload };
  }

  return { compute, encodeFrame, verifyFrame };
}`;

// Decoy: shifts right with unreflected normal polynomial 0x1EDC6F41 instead of reflected 0x82F63B78!
const T2_DECOY = `function createCrc32cFrameCodec() {
  function compute(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i] & 0xFF;
      for (let k = 0; k < 8; k++) c = (c & 1) ? ((c >>> 1) ^ 0x1EDC6F41) >>> 0 : (c >>> 1);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function encodeFrame(p) {
    const u = Uint8Array.from(p), crc = compute(u), out = new Uint8Array(u.length + 4);
    out.set(u); out[u.length] = crc & 255; out[u.length+1] = (crc>>>8)&255; out[u.length+2] = (crc>>>16)&255; out[u.length+3] = (crc>>>24)&255;
    return out;
  }
  function verifyFrame(f) {
    if (!f || f.length < 4) return { valid: false, payload: null };
    const p = Uint8Array.from(f).slice(0, f.length - 4);
    const got = (f[f.length-4] | (f[f.length-3]<<8) | (f[f.length-2]<<16) | (f[f.length-1]<<24)) >>> 0;
    return compute(p) === got ? { valid: true, payload: p } : { valid: false, payload: null };
  }
  return { compute, encodeFrame, verifyFrame };
}`;

// ============================================================================
// Task 3: ccitt-false-crc16-packet-guard
// ============================================================================
const T3_ORACLE = `function createCcittFalseCrc16() {
  const POLY = 0x1021;
  function compute(bytes) {
    let crc = 0xFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 0xFF) << 8;
      for (let b = 0; b < 8; b++) {
        crc = ((crc << 1) ^ ((crc & 0x8000) ? POLY : 0)) & 0xFFFF;
      }
    }
    return crc & 0xFFFF;
  }

  function encodeBigEndianFrame(payloadBytes) {
    const p = Uint8Array.from(payloadBytes);
    const crc = compute(p);
    const out = new Uint8Array(p.length + 2);
    out.set(p, 0);
    out[p.length] = (crc >>> 8) & 0xFF;
    out[p.length + 1] = crc & 0xFF;
    return out;
  }

  function verifyBigEndianFrame(frameBytes) {
    if (!frameBytes || frameBytes.length < 2) return { valid: false, residue: -1 };
    const residue = compute(frameBytes);
    return { valid: residue === 0, residue };
  }

  return { compute, encodeBigEndianFrame, verifyBigEndianFrame };
}`;

// Decoy: uses XMODEM init=0x0000 instead of CCITT-FALSE init=0xFFFF (leading-zero blind & wrong check 0x31C3!)
const T3_DECOY = `function createCcittFalseCrc16() {
  function compute(bytes) {
    let crc = 0x0000; // BUG: XMODEM zero init is blind to leading 0x00 bytes!
    for (let i = 0; i < bytes.length; i++) {
      crc ^= (bytes[i] & 0xFF) << 8;
      for (let b = 0; b < 8; b++) crc = ((crc << 1) ^ ((crc & 0x8000) ? 0x1021 : 0)) & 0xFFFF;
    }
    return crc;
  }
  function encodeBigEndianFrame(p) {
    const u = Uint8Array.from(p), c = compute(u), o = new Uint8Array(u.length + 2);
    o.set(u); o[u.length] = (c >>> 8) & 255; o[u.length + 1] = c & 255;
    return o;
  }
  function verifyBigEndianFrame(f) {
    if (!f || f.length < 2) return { valid: false, residue: -1 };
    const r = compute(f);
    return { valid: r === 0, residue: r };
  }
  return { compute, encodeBigEndianFrame, verifyBigEndianFrame };
}`;

// ============================================================================
// Task 4: rocksoft-parameterized-crc-engine
// ============================================================================
const T4_ORACLE = `function computeParameterizedCrc(params, bytes) {
  const { width, poly, init, refin, refout, xorout } = params;
  const mask = width === 32 ? 0xFFFFFFFF : (((1 << width) - 1) >>> 0);
  const topBit = (1 << (width - 1)) >>> 0;

  function reflectBits(val, bits) {
    let v = val >>> 0;
    let r = 0;
    for (let i = 0; i < bits; i++) {
      r = ((r << 1) | (v & 1)) >>> 0;
      v >>>= 1;
    }
    return r >>> 0;
  }

  let reg = (init & mask) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    const rawByte = bytes[i] & 0xFF;
    const inByte = refin ? reflectBits(rawByte, 8) : rawByte;
    for (let b = 7; b >= 0; b--) {
      const inBit = (inByte >>> b) & 1;
      const msb = ((reg & topBit) !== 0 ? 1 : 0) ^ inBit;
      reg = (((reg << 1) >>> 0) & mask) >>> 0;
      if (msb) reg = ((reg ^ poly) & mask) >>> 0;
    }
  }
  if (refout) reg = reflectBits(reg, width);
  return ((reg ^ xorout) & mask) >>> 0;
}`;

// Decoy: uses (1 << width) - 1 which wraps to 0 on width=32 in JS!
const T4_DECOY = `function computeParameterizedCrc(params, bytes) {
  const { width, poly, init, refin, refout, xorout } = params;
  const mask = (1 << width) - 1; // BUG: 1 << 32 === 1 in JS, so mask === 0 on width=32!
  const topBit = 1 << (width - 1);
  function ref(v, n) { let r = 0; for (let i = 0; i < n; i++) { r = (r << 1) | (v & 1); v >>>= 1; } return r; }
  let reg = init & mask;
  for (let i = 0; i < bytes.length; i++) {
    const b = refin ? ref(bytes[i] & 255, 8) : (bytes[i] & 255);
    reg ^= (b << (width - 8));
    for (let k = 0; k < 8; k++) reg = (reg & topBit) ? ((reg << 1) ^ poly) & mask : (reg << 1) & mask;
  }
  if (refout) reg = ref(reg, width);
  return (reg ^ xorout) & mask;
}`;

// ============================================================================
// Task 5: damm-gf16-hex-check-codec
// ============================================================================
const T5_ORACLE = `function createHexAntiSymmetricCheckCodec() {
  const HEX = '0123456789ABCDEF';
  // GF(2^4) modulo primitive polynomial x^4 + x + 1 (0x13)
  function gf16Mul2(x) {
    const shifted = x << 1;
    return (shifted & 0x10) ? ((shifted ^ 0x13) & 0x0F) : (shifted & 0x0F);
  }

  function parseHexVal(ch) {
    const idx = HEX.indexOf(ch);
    return idx;
  }

  function runRecurrence(str) {
    // Non-zero initial state 1 prevents leading-'0' insertion/deletion blindness!
    let state = 1;
    for (let i = 0; i < str.length; i++) {
      const d = parseHexVal(str[i]);
      if (d < 0) return -1;
      state = gf16Mul2(state) ^ d;
    }
    return state;
  }

  function appendCheckChar(hexStr) {
    if (typeof hexStr !== 'string' || hexStr.length === 0) throw new Error('Invalid hex string');
    const st = runRecurrence(hexStr);
    if (st < 0) throw new Error('Invalid hex character');
    // Appending c = gf16Mul2(st) ensures next step gf16Mul2(st) ^ c === 0!
    const check = gf16Mul2(st);
    return hexStr + HEX[check];
  }

  function validate(checkedHexStr) {
    if (typeof checkedHexStr !== 'string' || checkedHexStr.length < 2) return false;
    const st = runRecurrence(checkedHexStr);
    return st === 0;
  }

  return { appendCheckChar, validate };
}`;

// Decoy: positional weighted sum mod 16 (even weights 2, 4, 8 annihilate '0' <-> '8' single-char errors in Z_16!)
const T5_DECOY = `function createHexAntiSymmetricCheckCodec() {
  const HEX = '0123456789ABCDEF';
  function appendCheckChar(hexStr) {
    let sum = 1;
    for (let i = 0; i < hexStr.length; i++) sum = (sum + (i + 1) * HEX.indexOf(hexStr[i])) % 16;
    const c = (16 - (sum % 16)) % 16;
    return hexStr + HEX[c];
  }
  function validate(s) {
    if (typeof s !== 'string' || s.length < 2 || !/^[0-9A-F]+$/.test(s)) return false;
    return appendCheckChar(s.slice(0, -1)) === s;
  }
  return { appendCheckChar, validate };
}`;

export const TASKS_A = [
  {
    id: 'ieee8023-crc32-stream-combine',
    entryFn: 'createCrc32StreamEngine',
    spec: `Implement \`function createCrc32StreamEngine()\` returning \`{ crc32(bytes), createHasher(), combine(crcA, crcB, lenB) }\` for standard IEEE 802.3 / Ethernet / ZIP CRC-32:
- Parameters: width = 32, normal polynomial \`0x04C11DB7\` (reflected \`0xEDB88320\`), \`init = 0xFFFFFFFF\`, \`refin = true\`, \`refout = true\`, \`xorout = 0xFFFFFFFF\`.
- \`crc32(bytes)\` (\`bytes\` is \`Uint8Array\` or number array \`0..255\`): returns the exact **unsigned** 32-bit integer in \`0 .. 0xFFFFFFFF\` (ASCII \`"123456789"\` -> \`0xCBF43926\`; \`[]\` -> \`0\`; \`[0]\` -> \`0xD202EF8D\`).
- \`createHasher()\`: returns \`{ update(chunk), digest() }\` where \`update(chunk)\` ingests a byte chunk and \`digest()\` returns the finalized unsigned 32-bit CRC-32 of all bytes ingested so far **without mutating internal state** (further \`update\` calls continue seamlessly).
- \`combine(crcA, crcB, lenB)\`: given \`crcA = crc32(A)\`, \`crcB = crc32(B)\`, and integer byte length \`lenB = B.length\` (\`0 <= lenB <= 10_000_000\`), returns \`crc32(A || B)\` in $O(\\log(\\text{lenB} + 1))$ time over $GF(2)$ without access to the raw bytes of \`A\` or \`B\`.`,
    oracleCode: T1_ORACLE,
    buggyDecoyCode: T1_DECOY,
    gate1Script: `
      const eng = createCrc32StreamEngine();
      const s19 = [49,50,51,52,53,54,55,56,57];
      const c19 = eng.crc32(s19);
      if (c19 !== 0xCBF43926 || c19 < 0) return { ok: false, reason: 'check_123456789_got_' + c19 };
      if (eng.crc32([]) !== 0) return { ok: false, reason: 'empty_not_0' };
      if (eng.crc32([0]) !== 0xD202EF8D) return { ok: false, reason: 'single_zero_got_' + eng.crc32([0]) };
      const h = eng.createHasher();
      h.update([49, 50, 51]);
      const mid = h.digest();
      if (mid !== eng.crc32([49, 50, 51])) return { ok: false, reason: 'mid_digest_wrong' };
      h.update([52, 53, 54, 55, 56, 57]);
      if (h.digest() !== 0xCBF43926) return { ok: false, reason: 'digest_mutated_stream_state' };
      return { ok: true };
    `,
    gate2Script: `
      const eng = createCrc32StreamEngine();
      if (eng.crc32([0, 1, 2]) === eng.crc32([1, 2])) return { ok: false, reason: 'leading_zero_blind' };
      if (eng.crc32([1, 2, 0]) === eng.crc32([1, 2])) return { ok: false, reason: 'trailing_zero_blind' };
      // Test small & medium exact chunk concatenations
      const a = [0xde, 0xad, 0xbe, 0xef, 0x00, 0x11];
      const b = Array.from({ length: 513 }, (_, i) => (i * 73 + 19) & 0xFF);
      const expAB = eng.crc32(a.concat(b));
      const gotAB = eng.combine(eng.crc32(a), eng.crc32(b), b.length);
      if (gotAB !== expAB) return { ok: false, reason: 'combine_513_mismatch:' + gotAB + '!=' + expAB };
      if (eng.combine(eng.crc32(a), eng.crc32([]), 0) !== eng.crc32(a)) return { ok: false, reason: 'combine_len0_failed' };
      if (eng.combine(eng.crc32([]), eng.crc32(b), b.length) !== eng.crc32(b)) return { ok: false, reason: 'combine_emptyA_failed' };
      // Test O(log lenB) scalability & associativity at lenB = 5_000_000!
      const cA = eng.crc32([1, 2, 3]);
      const cB = eng.crc32([4, 5]);
      const cC = eng.crc32([6, 7, 8]);
      const t0 = Date.now();
      const left = eng.combine(eng.combine(cA, cB, 2_500_000), cC, 2_500_000);
      const right = eng.combine(cA, eng.combine(cB, cC, 2_500_000), 5_000_000);
      if (Date.now() - t0 > 400) return { ok: false, reason: 'combine_not_logarithmic' };
      if (left !== right || left < 0) return { ok: false, reason: 'combine_large_non_associative' };
      return { ok: true };
    `,
  },
  {
    id: 'castagnoli-crc32c-frame-codec',
    entryFn: 'createCrc32cFrameCodec',
    spec: `Implement \`function createCrc32cFrameCodec()\` returning \`{ compute(bytes), encodeFrame(payloadBytes), verifyFrame(frameBytes) }\` for iSCSI / ext4 **CRC-32C (Castagnoli)**:
- Parameters: width = 32, normal polynomial \`0x1EDC6F41\` (reflected \`0x82F63B78\`), \`init = 0xFFFFFFFF\`, \`refin = true\`, \`refout = true\`, \`xorout = 0xFFFFFFFF\`.
- \`compute(bytes)\`: returns the exact unsigned 32-bit integer CRC-32C (ASCII \`"123456789"\` -> \`0xE3069283\`; 32 zero bytes -> \`0x8A9136AA\`).
- \`encodeFrame(payloadBytes)\`: returns a \`Uint8Array\` of length \`payloadBytes.length + 4\` containing \`payloadBytes\` followed by the 4-byte **little-endian** CRC-32C trailer.
- \`verifyFrame(frameBytes)\`: returns \`{ valid: true, payload: Uint8Array }\` when \`frameBytes.length >= 4\` and the 4-byte little-endian trailer matches \`compute(payload)\`; otherwise returns \`{ valid: false, payload: null }\`.`,
    oracleCode: T2_ORACLE,
    buggyDecoyCode: T2_DECOY,
    gate1Script: `
      const c = createCrc32cFrameCodec();
      const s19 = [49,50,51,52,53,54,55,56,57];
      if (c.compute(s19) !== 0xE3069283) return { ok: false, reason: 'crc32c_123456789_got_' + c.compute(s19) };
      if (c.compute(new Array(32).fill(0)) !== 0x8A9136AA) return { ok: false, reason: 'crc32c_32zeros_got_' + c.compute(new Array(32).fill(0)) };
      const inc32 = Array.from({ length: 32 }, (_, i) => i);
      if (c.compute(inc32) !== 0x46DD794E) return { ok: false, reason: 'crc32c_inc32_mismatch' };
      return { ok: true };
    `,
    gate2Script: `
      const c = createCrc32cFrameCodec();
      const payload = new Uint8Array([0x00, 0x10, 0x20, 0xff, 0x80, 0x00]);
      const frame = c.encodeFrame(payload);
      if (!(frame instanceof Uint8Array) || frame.length !== 10) return { ok: false, reason: 'frame_len' };
      // Universal Castagnoli GF(2) residue invariant: compute(payload || le32(crc)) === 0x48674BC7!
      if (c.compute(frame) !== 0x48674BC7) return { ok: false, reason: 'residue_invariant_endian_wrong:' + c.compute(frame) };
      const okRes = c.verifyFrame(frame);
      if (!okRes.valid || okRes.payload.length !== 6) return { ok: false, reason: 'valid_rejected' };
      if (c.verifyFrame([1, 2, 3]).valid !== false) return { ok: false, reason: 'short_frame_accepted' };
      // Every 1-bit flip across entire frame must fail
      for (let i = 0; i < frame.length; i++) {
        for (let b = 0; b < 8; b++) {
          const mut = new Uint8Array(frame);
          mut[i] ^= (1 << b);
          if (c.verifyFrame(mut).valid !== false) return { ok: false, reason: 'missed_1bit_flip' };
        }
      }
      // Leading 0x00 insertion must fail
      const prepended = new Uint8Array(frame.length + 1);
      prepended.set(frame, 1);
      if (c.verifyFrame(prepended).valid !== false) return { ok: false, reason: 'leading_zero_accepted' };
      return { ok: true };
    `,
  },
  {
    id: 'ccitt-false-crc16-packet-guard',
    entryFn: 'createCcittFalseCrc16',
    spec: `Implement \`function createCcittFalseCrc16()\` returning \`{ compute(bytes), encodeBigEndianFrame(payloadBytes), verifyBigEndianFrame(frameBytes) }\` for **CRC-16/CCITT-FALSE**:
- Parameters: width = 16, MSB-first normal polynomial \`0x1021\`, \`init = 0xFFFF\`, \`refin = false\`, \`refout = false\`, \`xorout = 0x0000\`.
- \`compute(bytes)\`: returns unsigned 16-bit integer in \`0 .. 0xFFFF\` (ASCII \`"123456789"\` -> \`0x29B1\`; empty \`[]\` -> \`0xFFFF\`).
- \`encodeBigEndianFrame(payloadBytes)\`: returns a \`Uint8Array\` containing \`payloadBytes\` followed by the 2-byte **big-endian** CRC-16 (\`[crc >> 8, crc & 0xFF]\`).
- \`verifyBigEndianFrame(frameBytes)\`: returns \`{ valid: boolean, residue: number }\` where \`residue = compute(frameBytes)\` for \`frameBytes.length >= 2\` (valid iff \`residue === 0x0000\`; for \`frameBytes.length < 2\`, returns \`{ valid: false, residue: -1 }\`).`,
    oracleCode: T3_ORACLE,
    buggyDecoyCode: T3_DECOY,
    gate1Script: `
      const c = createCcittFalseCrc16();
      const s19 = [49,50,51,52,53,54,55,56,57];
      if (c.compute(s19) !== 0x29B1) return { ok: false, reason: 'ccitt_false_123456789_got_' + c.compute(s19) };
      if (c.compute([]) !== 0xFFFF) return { ok: false, reason: 'empty_not_0xFFFF' };
      if (c.compute([0x00]) === c.compute([0x00, 0x00])) return { ok: false, reason: 'leading_zero_blind' };
      return { ok: true };
    `,
    gate2Script: `
      const c = createCcittFalseCrc16();
      for (const p of [[], [0], [0, 0], [0xA5, 0x5A, 0xFF, 0x01, 0x80]]) {
        const f = c.encodeBigEndianFrame(p);
        const v = c.verifyBigEndianFrame(f);
        if (!v.valid || v.residue !== 0) return { ok: false, reason: 'zero_syndrome_failed' };
        // Prepending 0x00 must break validity
        const pre = new Uint8Array(f.length + 1);
        pre.set(f, 1);
        if (c.verifyBigEndianFrame(pre).valid !== false) return { ok: false, reason: 'leading_zero_frame_accepted' };
        // Any 16-bit burst error must break validity
        const burst = new Uint8Array(f);
        burst[0] ^= 0x81;
        burst[burst.length - 1] ^= 0x13;
        if (c.verifyBigEndianFrame(burst).valid !== false) return { ok: false, reason: 'burst_accepted' };
      }
      if (c.verifyBigEndianFrame([0x00]).valid !== false) return { ok: false, reason: 'len1_accepted' };
      return { ok: true };
    `,
  },
  {
    id: 'rocksoft-parameterized-crc-engine',
    entryFn: 'computeParameterizedCrc',
    spec: `Implement \`function computeParameterizedCrc(params, bytes)\` implementing Ross Williams' parameterized Rocksoft CRC model for **any integer width \`8 <= width <= 32\`** (including non-byte-multiple widths such as \`12\` or \`15\`, and full \`width = 32\`):
- \`params = { width, poly, init, refin, refout, xorout }\`:
  - \`width\`: integer in \`8 .. 32\`.
  - \`poly\`: unreflected normal polynomial truncated to \`width\` bits (implicit $x^{\\text{width}}$ term omitted).
  - \`init\`: initial \`width\`-bit register value before processing \`bytes\`.
  - \`refin\`: \`boolean\` — if \`true\`, each input byte is processed LSB-first (bit 0 to bit 7); if \`false\`, MSB-first (bit 7 down to bit 0).
  - \`refout\`: \`boolean\` — if \`true\`, the \`width\`-bit register is bit-reflected across all \`width\` bits after processing all bytes and before \`^ xorout\`.
  - \`xorout\`: \`width\`-bit value XORed with the final register.
- Returns the exact unsigned integer CRC in \`0 .. (2^width - 1)\`.`,
    oracleCode: T4_ORACLE,
    buggyDecoyCode: T4_DECOY,
    gate1Script: `
      const s19 = [49,50,51,52,53,54,55,56,57];
      const catalog = [
        ['CRC-8/SMBUS',     { width: 8,  poly: 0x07,       init: 0x00,       refin: false, refout: false, xorout: 0x00 },       0xF4],
        ['CRC-8/MAXIM',     { width: 8,  poly: 0x31,       init: 0x00,       refin: true,  refout: true,  xorout: 0x00 },       0xA1],
        ['CRC-15/CAN',      { width: 15, poly: 0x4599,     init: 0x0000,     refin: false, refout: false, xorout: 0x0000 },     0x059E],
        ['CRC-16/ARC',      { width: 16, poly: 0x8005,     init: 0x0000,     refin: true,  refout: true,  xorout: 0x0000 },     0xBB3D],
        ['CRC-16/T10-DIF',  { width: 16, poly: 0x8BB7,     init: 0x0000,     refin: false, refout: false, xorout: 0x0000 },     0xD0DB],
        ['CRC-24/OPENPGP',  { width: 24, poly: 0x864CFB,   init: 0xB704CE,   refin: false, refout: false, xorout: 0x000000 },   0x21CF02],
        ['CRC-32/BZIP2',    { width: 32, poly: 0x04C11DB7, init: 0xFFFFFFFF, refin: false, refout: false, xorout: 0xFFFFFFFF }, 0xFC891918],
        ['CRC-32/ISO-HDLC', { width: 32, poly: 0x04C11DB7, init: 0xFFFFFFFF, refin: true,  refout: true,  xorout: 0xFFFFFFFF }, 0xCBF43926],
      ];
      for (const [name, p, exp] of catalog) {
        const got = computeParameterizedCrc(p, s19);
        if (got !== exp || got < 0) return { ok: false, reason: name + '_got_' + got + '_exp_' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      const s19 = [49,50,51,52,53,54,55,56,57];
      // Asymmetric refin !== refout & non-palindrome init (CRC-12/UMTS: w=12, poly=0x80F, init=0x000, refin=false, refout=true, xorout=0x000 -> 0xDAF)
      const umts12 = computeParameterizedCrc({ width: 12, poly: 0x80F, init: 0x000, refin: false, refout: true, xorout: 0x000 }, s19);
      if (umts12 !== 0xDAF) return { ok: false, reason: 'crc12_umts_asymmetric_refout_got_' + umts12 };
      // CRC-16/TMS37157 (asymmetric non-palindrome init=0x89EC with refin=true, refout=true, poly=0x1021, xorout=0x0000 -> 0x26B1)
      const tms = computeParameterizedCrc({ width: 16, poly: 0x1021, init: 0x89EC, refin: true, refout: true, xorout: 0x0000 }, s19);
      if (tms !== 0x26B1) return { ok: false, reason: 'crc16_tms37157_init_reflection_got_' + tms };
      return { ok: true };
    `,
  },
  {
    id: 'damm-gf16-hex-check-codec',
    entryFn: 'createHexAntiSymmetricCheckCodec',
    spec: `Implement \`function createHexAntiSymmetricCheckCodec()\` returning \`{ appendCheckChar(hexStr), validate(checkedHexStr) }\` for transposition-proof uppercase hexadecimal (\`'0'..'9'\`, \`'A'..'F'\`) identifiers:
- \`appendCheckChar(hexStr)\`: given a non-empty uppercase hex string \`hexStr\`, returns \`hexStr + checkChar\` (appending exactly 1 uppercase hex character \`'0'..'F'\`) such that \`validate(result) === true\`.
- \`validate(checkedHexStr)\`: returns \`true\` for valid encoded identifiers and \`false\` for malformed strings (length \`< 2\` or any character outside \`0-9A-F\`) or corrupted identifiers.
- Strict algebraic error-detection guarantees:
  1. **100% single-character substitution detection:** changing ANY single hex character at any index (including \`0 <-> 8\` or \`4 <-> C\`) MUST flip \`validate\` to \`false\`.
  2. **100% adjacent transposition detection:** swapping ANY two distinct adjacent characters \`...XY... -> ...YX...\` (\`X !== Y\`, across all 240 distinct hex pairs including \`08 <-> 80\`, \`09 <-> 90\`, \`0F <-> F0\`) MUST flip \`validate\` to \`false\`.
  3. **100% adjacent twin-error detection:** replacing any adjacent identical pair \`...XX... -> ...YY...\` (\`X !== Y\`) MUST flip \`validate\` to \`false\`.
  4. **Leading-zero sensitivity:** prepending \`'0'\` to any valid identifier (or stripping a leading \`'0'\` from a valid identifier of length \`>= 3\`) MUST flip \`validate\` to \`false\`.`,
    oracleCode: T5_ORACLE,
    buggyDecoyCode: T5_DECOY,
    gate1Script: `
      const c = createHexAntiSymmetricCheckCodec();
      const HEX = '0123456789ABCDEF';
      if (c.validate('') !== false || c.validate('A') !== false || c.validate('12g4') !== false) {
        return { ok: false, reason: 'format_guard_failed' };
      }
      const seeds = ['0', '00', '08', '80', '09AF', 'DEAD10BEEF', 'F00D42CAFE'];
      for (const s of seeds) {
        const enc = c.appendCheckChar(s);
        if (typeof enc !== 'string' || enc.length !== s.length + 1 || !c.validate(enc)) {
          return { ok: false, reason: 'roundtrip_failed_' + s };
        }
        // Leading zero sensitivity
        if (c.validate('0' + enc) !== false) return { ok: false, reason: 'leading_zero_prepend_blind_' + enc };
        if (enc[0] === '0' && enc.length >= 3 && c.validate(enc.slice(1)) !== false) {
          return { ok: false, reason: 'leading_zero_strip_blind_' + enc };
        }
        // Every single-char corruption across all positions and all 15 other hex digits
        for (let i = 0; i < enc.length; i++) {
          for (let h = 0; h < 16; h++) {
            if (HEX[h] === enc[i]) continue;
            const mut = enc.slice(0, i) + HEX[h] + enc.slice(i + 1);
            if (c.validate(mut) !== false) return { ok: false, reason: 'missed_single_err_' + enc + '_to_' + mut };
          }
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      const c = createHexAntiSymmetricCheckCodec();
      const HEX = '0123456789ABCDEF';
      // Exhaustively test ALL 240 distinct adjacent pairs XY <-> YX and ALL 240 twin errors XX -> YY!
      for (let x = 0; x < 16; x++) {
        for (let y = 0; y < 16; y++) {
          if (x === y) continue;
          const base = 'A' + HEX[x] + HEX[y] + '5';
          const enc = c.appendCheckChar(base);
          // Swap positions 1 and 2 (XY -> YX)
          const swapped = enc[0] + enc[2] + enc[1] + enc.slice(3);
          if (c.validate(swapped) !== false) {
            return { ok: false, reason: 'missed_transposition_' + HEX[x] + HEX[y] };
          }
          // Swap last payload char & check char if distinct
          if (enc[enc.length - 2] !== enc[enc.length - 1]) {
            const endSwap = enc.slice(0, -2) + enc[enc.length - 1] + enc[enc.length - 2];
            if (c.validate(endSwap) !== false) return { ok: false, reason: 'missed_check_transposition' };
          }
          // Twin error XX -> YY
          const twinEnc = c.appendCheckChar('7' + HEX[x] + HEX[x] + 'B');
          const twinMut = twinEnc[0] + HEX[y] + HEX[y] + twinEnc.slice(3);
          if (c.validate(twinMut) !== false) {
            return { ok: false, reason: 'missed_twin_error_' + HEX[x] + '_to_' + HEX[y] };
          }
        }
      }
      return { ok: true };
    `,
  },
];
