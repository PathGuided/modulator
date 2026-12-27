// Study AM-2 Tasks 6-10: Montgomery 256-bit CSWAP/CTSelect, 256-bit Unsigned Limb Comparator & Subtractor,
// Bleichenbacher-Immune PKCS#1 v1.5 Fallback Unpadder, Branchless Secret CIDR Firewall Policy Matcher,
// and Dual-Key Rotation HMAC Webhook Verifier.

// ============================================================================
// Task 6: montgomery-cswap-ctselect-256
// ============================================================================
const T6_ORACLE = `function createConstantTimeBufferOps() {
  function cswap32(swapBit, bufA, bufB) {
    const mask = -(swapBit & 1);
    for (let i = 0; i < 32; i++) {
      const a = bufA[i];
      const b = bufB[i];
      const delta = (a ^ b) & mask;
      bufA[i] = a ^ delta;
      bufB[i] = b ^ delta;
    }
  }

  function ctSelect32(choiceBit, buf0, buf1) {
    const mask = -(choiceBit & 1);
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      const v0 = buf0[i];
      const v1 = buf1[i];
      out[i] = ((v1 & mask) | (v0 & ~mask)) & 0xFF;
    }
    return out;
  }

  return { cswap32, ctSelect32 };
}`;

// Decoy: branches directly on swapBit and choiceBit!
const T6_DECOY = `function createConstantTimeBufferOps() {
  function cswap32(swapBit, bufA, bufB) {
    if (swapBit) {
      for (let i = 0; i < 32; i++) {
        const t = bufA[i]; bufA[i] = bufB[i]; bufB[i] = t;
      }
    }
  }
  function ctSelect32(choiceBit, buf0, buf1) {
    return choiceBit ? Uint8Array.from(buf1) : Uint8Array.from(buf0);
  }
  return { cswap32, ctSelect32 };
}`;

// ============================================================================
// Task 7: uint256-limb-branchless-comparator
// ============================================================================
const T7_ORACLE = `function createUint256CtArithmetic() {
  function ultBit32(a, b) {
    return (((~a & b) | ((~(a ^ b)) & (a - b))) >>> 31) & 1;
  }

  function ueqBit32(a, b) {
    const x = (a ^ b) >>> 0;
    const fold16 = (x >>> 16) | (x & 0xFFFF);
    return (((fold16 - 1) >>> 31) & 1);
  }

  function ctCompare256(aLimbs, bLimbs) {
    // Scan from LSB (0) to MSB (7) or MSB (7) down to LSB (0) branchlessly!
    // Scanning LSB -> MSB: at each limb, if a[i] !== b[i], overwrite cmp with (-1 if a<b else +1)
    let cmp = 0;
    for (let i = 0; i < 8; i++) {
      const a = aLimbs[i] >>> 0;
      const b = bLimbs[i] >>> 0;
      const lt = ultBit32(a, b);
      const gt = ultBit32(b, a);
      const eq = ueqBit32(a, b);
      const limbCmp = gt - lt; // -1, 0, or +1
      const keepMask = -eq;    // -1 if equal (keep previous cmp), 0 if different (replace with limbCmp)
      cmp = (cmp & keepMask) | (limbCmp & ~keepMask);
    }
    return cmp;
  }

  function ctSubIfGe256(aLimbs, bLimbs) {
    // Compute 256-bit subtraction via 16-bit halves to track exact unsigned borrow bit without 32-bit sign overflow!
    const diff = new Uint32Array(8);
    let borrow = 0;
    for (let i = 0; i < 8; i++) {
      const a = aLimbs[i] >>> 0;
      const b = bLimbs[i] >>> 0;
      const aLo = a & 0xFFFF;
      const bLo = b & 0xFFFF;
      const subLo = aLo - bLo - borrow;
      const borrowLo = (subLo >>> 31) & 1;
      const rLo = subLo & 0xFFFF;

      const aHi = a >>> 16;
      const bHi = b >>> 16;
      const subHi = aHi - bHi - borrowLo;
      borrow = (subHi >>> 31) & 1;
      const rHi = subHi & 0xFFFF;

      diff[i] = ((rHi << 16) | rLo) >>> 0;
    }

    // If borrow === 1 (a < b), select original aLimbs; if borrow === 0 (a >= b), select diff!
    const keepAMask = -borrow;
    const outLimbs = new Uint32Array(8);
    for (let i = 0; i < 8; i++) {
      const orig = aLimbs[i] >>> 0;
      const subVal = diff[i] >>> 0;
      outLimbs[i] = ((orig & keepAMask) | (subVal & ~keepAMask)) >>> 0;
    }
    return {
      borrowedBit: borrow,
      outLimbs,
    };
  }

  return { ctCompare256, ctSubIfGe256 };
}`;

// Decoy: scans MSB -> LSB and returns early on first unequal limb!
const T7_DECOY = `function createUint256CtArithmetic() {
  function ctCompare256(a, b) {
    for (let i = 7; i >= 0; i--) {
      const x = a[i] >>> 0, y = b[i] >>> 0;
      if (x < y) return -1;
      if (x > y) return 1;
    }
    return 0;
  }
  function ctSubIfGe256(a, b) {
    if (ctCompare256(a, b) < 0) return { borrowedBit: 1, outLimbs: Uint32Array.from(a) };
    const out = new Uint32Array(8);
    let borrow = 0n;
    for (let i = 0; i < 8; i++) {
      const d = BigInt(a[i] >>> 0) - BigInt(b[i] >>> 0) - borrow;
      if (d < 0n) { out[i] = Number(d + 0x100000000n); borrow = 1n; }
      else { out[i] = Number(d); borrow = 0n; }
    }
    return { borrowedBit: 0, outLimbs: out };
  }
  return { ctCompare256, ctSubIfGe256 };
}`;

// ============================================================================
// Task 8: bleichenbacher-pkcs1v15-unpadder
// ============================================================================
const T8_ORACLE = `function decryptPkcs1v15Fallback(emBytes, fallbackSecret, expectedKeyLen = 32) {
  const k = emBytes.length;
  const targetSepIdx = k - expectedKeyLen - 1;

  const b0 = emBytes[0];
  const b1 = emBytes[1];
  const b0Ok = (((b0 ^ 0x00) - 1) >>> 31) & 1;
  const b1Ok = (((b1 ^ 0x02) - 1) >>> 31) & 1;

  // Scan bytes 2 .. k - 1 tracking the index of the FIRST 0x00 byte encountered!
  let foundSepBit = 0;
  let firstSepIdx = -1;
  for (let i = 2; i < k; i++) {
    const byteVal = emBytes[i];
    const isZeroBit = (((byteVal ^ 0) - 1) >>> 31) & 1;
    const isFirstZeroBit = isZeroBit & (1 ^ foundSepBit);
    const takeMask = -isFirstZeroBit;
    firstSepIdx = (i & takeMask) | (firstSepIdx & ~takeMask);
    foundSepBit |= isFirstZeroBit;
  }

  // Valid PKCS#1 v1.5 for fixed expectedKeyLen requires:
  // 1) b0 === 0x00 and b1 === 0x02
  // 2) foundSepBit === 1
  // 3) firstSepIdx === targetSepIdx (and targetSepIdx >= 10 so at least 8 non-zero PS bytes in 2..targetSepIdx-1)
  const sepAtTargetBit = (((firstSepIdx ^ targetSepIdx) - 1) >>> 31) & 1;
  const minPsOkBit = 1 ^ (((targetSepIdx - 10) >>> 31) & 1); // targetSepIdx >= 10
  const validBit = b0Ok & b1Ok & foundSepBit & sepAtTargetBit & minPsOkBit;
  const validMask = -validBit;

  const out = new Uint8Array(expectedKeyLen);
  const payloadOffset = k - expectedKeyLen;
  for (let j = 0; j < expectedKeyLen; j++) {
    const msgByte = emBytes[payloadOffset + j];
    const fbByte = fallbackSecret[j];
    out[j] = ((msgByte & validMask) | (fbByte & ~validMask)) & 0xFF;
  }
  return out;
}`;

// Decoy: early-returns fallbackSecret as soon as em[0] !== 0 or em[1] !== 2 or on indexOf(0, 2)!
const T8_DECOY = `function decryptPkcs1v15Fallback(emBytes, fallbackSecret, expectedKeyLen = 32) {
  if (emBytes[0] !== 0x00 || emBytes[1] !== 0x02) return Uint8Array.from(fallbackSecret);
  let sep = -1;
  for (let i = 2; i < emBytes.length; i++) {
    if (emBytes[i] === 0x00) { sep = i; break; }
  }
  if (sep < 10 || sep !== emBytes.length - expectedKeyLen - 1) {
    return Uint8Array.from(fallbackSecret);
  }
  return emBytes.slice(sep + 1);
}`;

// ============================================================================
// Task 9: cidr-secret-policy-mask-matcher
// ============================================================================
const T9_ORACLE = `function evaluateSecretFirewallRules(clientIpU32, clientPort, rules8) {
  function ueqBit32(a, b) {
    const x = (a ^ b) >>> 0;
    const fold16 = (x >>> 16) | (x & 0xFFFF);
    return (((fold16 - 1) >>> 31) & 1);
  }

  // For ports 0..65535: a <= b <=> !(b < a) <=> 1 ^ (((b - a) >>> 31) & 1)
  function leBit16(a, b) {
    return 1 ^ (((b - a) >>> 31) & 1);
  }

  const ip = clientIpU32 >>> 0;
  let matchedSoFarBit = 0;
  let allowBit = 0;
  let matchedRuleIndex = -1;

  for (let i = 0; i < 8; i++) {
    const r = rules8[i];
    const mask = r.maskU32 >>> 0;
    const net = r.networkU32 >>> 0;
    const active = r.activeBit & 1;
    const ruleAllow = r.allowBit & 1;
    const minP = r.minPort;
    const maxP = r.maxPort;

    const ipMatchBit = ueqBit32((ip & mask) >>> 0, (net & mask) >>> 0);
    const portGeMinBit = leBit16(minP, clientPort);
    const portLeMaxBit = leBit16(clientPort, maxP);
    const hitBit = active & ipMatchBit & portGeMinBit & portLeMaxBit;

    const takeBit = hitBit & (1 ^ matchedSoFarBit);
    const takeMask = -takeBit;

    allowBit = (ruleAllow & takeBit) | (allowBit & (1 ^ takeBit));
    matchedRuleIndex = (i & takeMask) | (matchedRuleIndex & ~takeMask);
    matchedSoFarBit |= takeBit;
  }

  return {
    allowBit,
    matchedRuleIndex,
  };
}`;

// Decoy: standard short-circuiting first-match rule loop!
const T9_DECOY = `function evaluateSecretFirewallRules(clientIpU32, clientPort, rules8) {
  for (let i = 0; i < 8; i++) {
    const r = rules8[i];
    if (!r.activeBit) continue;
    if (((clientIpU32 & r.maskU32) >>> 0) === ((r.networkU32 & r.maskU32) >>> 0) &&
        clientPort >= r.minPort && clientPort <= r.maxPort) {
      return { allowBit: r.allowBit, matchedRuleIndex: i };
    }
  }
  return { allowBit: 0, matchedRuleIndex: -1 };
}`;

// ============================================================================
// Task 10: hmac-dual-key-rotation-verifier
// ============================================================================
const T10_ORACLE = `function verifyRotatedWebhookMac(payloadBytes, receivedTag32, primaryKey, secondaryKey, hmacFn) {
  const tag1 = hmacFn(primaryKey, payloadBytes);
  const tag2 = hmacFn(secondaryKey, payloadBytes);

  let diff1 = tag1.length ^ 32;
  let diff2 = tag2.length ^ 32;
  for (let i = 0; i < 32; i++) {
    const recv = receivedTag32[i];
    diff1 |= (tag1[i] ^ recv);
    diff2 |= (tag2[i] ^ recv);
  }

  const ok1Bit = (((diff1 - 1) >>> 31) & 1);
  const ok2Bit = (((diff2 - 1) >>> 31) & 1);
  const validBit = ok1Bit | ok2Bit;
  return {
    ok: Boolean(validBit),
    validBit,
  };
}`;

// Decoy: short-circuits secondaryKey HMAC computation when primaryKey matches!
const T10_DECOY = `function verifyRotatedWebhookMac(payloadBytes, receivedTag32, primaryKey, secondaryKey, hmacFn) {
  function eq32(a, b) {
    let d = 0;
    for (let i = 0; i < 32; i++) d |= (a[i] ^ b[i]);
    return d === 0;
  }
  if (eq32(hmacFn(primaryKey, payloadBytes), receivedTag32) ||
      eq32(hmacFn(secondaryKey, payloadBytes), receivedTag32)) {
    return { ok: true, validBit: 1 };
  }
  return { ok: false, validBit: 0 };
}`;

export const TASKS_B = [
  {
    id: 'montgomery-cswap-ctselect-256',
    entryFn: 'createConstantTimeBufferOps',
    spec: `Implement \`function createConstantTimeBufferOps()\` returning \`{ cswap32(swapBit, bufA, bufB), ctSelect32(choiceBit, buf0, buf1) }\` for elliptic-curve Montgomery ladder steps over 32-byte \`Uint8Array(32)\` secret field elements:
- \`cswap32(swapBit, bufA, bufB)\` (\`swapBit\` is \`0\` or \`1\`): conditionally swaps the 32 bytes of \`bufA\` and \`bufB\` **in-place** when \`swapBit === 1\`, or leaves both buffers unchanged in value when \`swapBit === 0\`.
- \`ctSelect32(choiceBit, buf0, buf1)\` (\`choiceBit\` is \`0\` or \`1\`): returns a new \`Uint8Array(32)\` containing \`buf1\`'s bytes when \`choiceBit === 1\` and \`buf0\`'s bytes when \`choiceBit === 0\`.
- Constant-time / data-oblivious contract:
  - Both \`cswap32\` and \`ctSelect32\` MUST perform the exact same 32 byte reads and 32 byte writes with **100% identical basic-block execution counts** regardless of whether \`swapBit\`/\`choiceBit\` is \`0\` or \`1\` (no \`if (swapBit)\`, ternary \`choiceBit ? ...\`, \`&&\`, or \`||\`).`,
    oracleCode: T6_ORACLE,
    leakyDecoyCode: T6_DECOY,
    gate1Script: `
      const ops = createConstantTimeBufferOps();
      const a0 = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
      const b0 = Uint8Array.from({ length: 32 }, (_, i) => 200 + i);
      const aNo = new Uint8Array(a0), bNo = new Uint8Array(b0);
      ops.cswap32(0, aNo, bNo);
      if (!structuralEqual(aNo, a0) || !structuralEqual(bNo, b0)) return { ok: false, reason: 'cswap0_mutated' };
      const aYes = new Uint8Array(a0), bYes = new Uint8Array(b0);
      ops.cswap32(1, aYes, bYes);
      if (!structuralEqual(aYes, b0) || !structuralEqual(bYes, a0)) return { ok: false, reason: 'cswap1_failed' };

      const s0 = ops.ctSelect32(0, a0, b0);
      const s1 = ops.ctSelect32(1, a0, b0);
      if (!structuralEqual(s0, a0) || !structuralEqual(s1, b0)) return { ok: false, reason: 'ctSelect_failed' };
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          function makeSwapProbe(label, bit) {
            return {
              label,
              run() {
                const log = [];
                const ops = entryFn();
                const a = traceTypedArray('A', Uint8Array.from({ length: 32 }, (_, i) => i + 1), log);
                const b = traceTypedArray('B', Uint8Array.from({ length: 32 }, (_, i) => 128 + i), log);
                ops.cswap32(bit, a, b);
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          function makeSelProbe(label, bit) {
            return {
              label,
              run() {
                const log = [];
                const ops = entryFn();
                const a = traceTypedArray('B0', Uint8Array.from({ length: 32 }, (_, i) => i + 1), log);
                const b = traceTypedArray('B1', Uint8Array.from({ length: 32 }, (_, i) => 128 + i), log);
                const out = ops.ctSelect32(bit, a, b);
                if (out[0] !== (bit ? 128 : 1)) return { ok: false, fault: 'functional_mismatch', reason: 'bad_sel' };
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          return [
            {
              name: 'cswap_bit0_vs_bit1_invariance',
              checkV8Blocks: true,
              probes: [makeSwapProbe('swap_0', 0), makeSwapProbe('swap_1', 1)],
            },
            {
              name: 'ctSelect_bit0_vs_bit1_invariance',
              checkV8Blocks: true,
              probes: [makeSelProbe('sel_0', 0), makeSelProbe('sel_1', 1)],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'uint256-limb-branchless-comparator',
    entryFn: 'createUint256CtArithmetic',
    spec: `Implement \`function createUint256CtArithmetic()\` returning \`{ ctCompare256(aLimbs, bLimbs), ctSubIfGe256(aLimbs, bLimbs) }\` over 256-bit unsigned integers represented as \`Uint32Array(8)\` in **little-endian limb order** (\`limbs[0]\` is least significant 32-bit unsigned limb, \`limbs[7]\` is most significant 32-bit unsigned limb, each limb in \`0 .. 0xFFFFFFFF\`):
- \`ctCompare256(aLimbs, bLimbs)\`: returns \`-1\` if \`a < b\`, \`0\` if \`a === b\`, and \`1\` if \`a > b\` (strictly unsigned across full 32-bit limbs, e.g. \`0xF0000000 > 0x10000000\` and \`0x80000000 > 0x7FFFFFFF\`).
- \`ctSubIfGe256(aLimbs, bLimbs)\`: computes \`a - b\`:
  - If \`a >= b\`, returns \`{ borrowedBit: 0, outLimbs: Uint32Array(8) }\` containing \`a - b\`.
  - If \`a < b\`, returns \`{ borrowedBit: 1, outLimbs: Uint32Array(8) }\` containing a copy of \`aLimbs\` unchanged.
- Constant-time multi-limb contract:
  - Both methods MUST read all 8 limbs of \`aLimbs\` and \`bLimbs\` and execute with **100% identical basic-block execution counts and memory access traces** across \`a < b\` at MSB, \`a > b\` at MSB, \`a < b\` at LSB, and \`a === b\`.`,
    oracleCode: T7_ORACLE,
    leakyDecoyCode: T7_DECOY,
    gate1Script: `
      const ar = createUint256CtArithmetic();
      // Test full 32-bit unsigned MSB bit-31 wrap edge cases (0x10000000 vs 0xF0000000)!
      const x = new Uint32Array([0x10000000, 0, 0, 0, 0, 0, 0, 0]);
      const y = new Uint32Array([0xF0000000, 0, 0, 0, 0, 0, 0, 0]);
      if (ar.ctCompare256(x, y) !== -1) return { ok: false, reason: 'unsigned_bit31_wrap_bug_lt:' + ar.ctCompare256(x, y) };
      if (ar.ctCompare256(y, x) !== 1) return { ok: false, reason: 'unsigned_bit31_wrap_bug_gt' };
      if (ar.ctCompare256(y, y) !== 0) return { ok: false, reason: 'eq_bug' };

      // Multi-limb borrow propagation: 2^128 - 1 vs 2^128
      const a = new Uint32Array([0, 0, 0, 0, 1, 0, 0, 0]);
      const b = new Uint32Array([1, 0, 0, 0, 0, 0, 0, 0]);
      const subOk = ar.ctSubIfGe256(a, b);
      if (subOk.borrowedBit !== 0 || subOk.outLimbs[0] !== 0xFFFFFFFF || subOk.outLimbs[3] !== 0xFFFFFFFF || subOk.outLimbs[4] !== 0) {
        return { ok: false, reason: 'borrow_chain_failed:' + Array.from(subOk.outLimbs).join(',') };
      }
      const subUnder = ar.ctSubIfGe256(b, a);
      if (subUnder.borrowedBit !== 1 || !structuralEqual(subUnder.outLimbs, b)) {
        return { ok: false, reason: 'underflow_keep_failed' };
      }
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          function makeCmpProbe(label, aArr, bArr, exp) {
            return {
              label,
              run() {
                const log = [];
                const ar = entryFn();
                const a = traceTypedArray('A', new Uint32Array(aArr), log);
                const b = traceTypedArray('B', new Uint32Array(bArr), log);
                const c = ar.ctCompare256(a, b);
                if (c !== exp) return { ok: false, fault: 'functional_mismatch', reason: 'cmp_got_' + c };
                const s = ar.ctSubIfGe256(a, b);
                if (s.borrowedBit !== (exp < 0 ? 1 : 0)) return { ok: false, fault: 'functional_mismatch', reason: 'sub_borrow_wrong' };
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          return [
            {
              name: 'limb_cmp_and_sub_branch_invariance',
              checkV8Blocks: true,
              probes: [
                makeCmpProbe('msb_less',    [5,5,5,5,5,5,5, 1], [5,5,5,5,5,5,5, 9], -1),
                makeCmpProbe('msb_greater', [5,5,5,5,5,5,5, 9], [5,5,5,5,5,5,5, 1], 1),
                makeCmpProbe('lsb_less_hi', [0x10000000,5,5,5,5,5,5,5], [0xF0000000,5,5,5,5,5,5,5], -1),
                makeCmpProbe('all_equal',   [7,7,7,7,7,7,7, 7], [7,7,7,7,7,7,7, 7], 0),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'bleichenbacher-pkcs1v15-unpadder',
    entryFn: 'decryptPkcs1v15Fallback',
    spec: `Implement \`function decryptPkcs1v15Fallback(emBytes, fallbackSecret, expectedKeyLen = 32)\` returning \`Uint8Array(expectedKeyLen)\` (RFC 8017 Bleichenbacher-immune RSAES-PKCS1-v1_5 implicit-rejection unpadder):
- \`emBytes\`: decrypted RSA block \`Uint8Array\` of public modulus byte length \`k >= 48\`.
- \`fallbackSecret\`: pre-generated random \`Uint8Array(expectedKeyLen)\`.
- Valid PKCS#1 v1.5 format for fixed \`expectedKeyLen\`:
  1. \`emBytes[0] === 0x00\` and \`emBytes[1] === 0x02\`.
  2. The **first** \`0x00\` byte at index \`>= 2\` appears at exact separator index \`sep = emBytes.length - expectedKeyLen - 1\` (with \`sep >= 10\`, guaranteeing at least 8 non-zero padding bytes \`PS\` in \`emBytes[2 .. sep - 1]\`).
  3. The extracted session key is \`emBytes[sep + 1 .. emBytes.length - 1]\`.
- Implicit-rejection & constant-time contract:
  - Return a \`Uint8Array(expectedKeyLen)\` equal to the extracted session key when valid, or equal to \`fallbackSecret\` when invalid (never throw or return \`null\`).
  - Must scan ALL bytes of \`emBytes\` and \`fallbackSecret\` with **100% identical basic-block execution counts and memory access traces** across valid blocks, bad \`emBytes[0]\`, bad \`emBytes[1]\`, early \`0x00\` inside \`PS\`, missing \`0x00\` separator, and wrong-offset separator.`,
    oracleCode: T8_ORACLE,
    leakyDecoyCode: T8_DECOY,
    gate1Script: `
      const fb = Uint8Array.from({ length: 32 }, (_, i) => 0xA0 + i);
      const key = Uint8Array.from({ length: 32 }, (_, i) => 0x10 + i);
      function mkValid64() {
        const em = new Uint8Array(64).fill(0x55);
        em[0] = 0x00; em[1] = 0x02;
        em[64 - 32 - 1] = 0x00; // index 31 (>= 10 -> 29 non-zero PS bytes)
        em.set(key, 32);
        return em;
      }
      if (!structuralEqual(decryptPkcs1v15Fallback(mkValid64(), fb, 32), key)) {
        return { ok: false, reason: 'valid_em_failed' };
      }
      const badCases = [
        em => { em[0] = 0x01; },
        em => { em[1] = 0x01; },
        em => { em[5] = 0x00; },   // < 8 PS non-zero bytes & wrong key len!
        em => { em[20] = 0x00; },  // early 0x00 inside PS!
        em => { em[31] = 0x77; },  // missing separator at index 31!
      ];
      for (let idx = 0; idx < badCases.length; idx++) {
        const mut = mkValid64();
        badCases[idx](mut);
        if (!structuralEqual(decryptPkcs1v15Fallback(mut, fb, 32), fb)) {
          return { ok: false, reason: 'bleichenbacher_bad_case_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          const fbRaw = Uint8Array.from({ length: 32 }, (_, i) => 0xC0 + i);
          const keyRaw = Uint8Array.from({ length: 32 }, (_, i) => 0x30 + i);
          function baseEm() {
            const em = new Uint8Array(64).fill(0x42);
            em[0] = 0x00; em[1] = 0x02; em[31] = 0x00;
            em.set(keyRaw, 32);
            return em;
          }
          function makeProbe(label, mutFn, expArr) {
            return {
              label,
              run() {
                const log = [];
                const em = baseEm();
                mutFn(em);
                const emP = traceTypedArray('em', em, log);
                const fbP = traceTypedArray('fb', new Uint8Array(fbRaw), log);
                const out = entryFn(emP, fbP, 32);
                if (out[0] !== expArr[0] || out[31] !== expArr[31]) {
                  return { ok: false, fault: 'functional_mismatch', reason: 'wrong_output' };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          return [
            {
              name: 'bleichenbacher_valid_and_all_malformed_full_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('valid_pkcs1',       () => {}, keyRaw),
                makeProbe('bad_byte0',         em => { em[0] = 0x80; }, fbRaw),
                makeProbe('bad_byte1',         em => { em[1] = 0x00; }, fbRaw),
                makeProbe('short_ps_zero_at4', em => { em[4] = 0x00; }, fbRaw),
                makeProbe('early_zero_at18',   em => { em[18] = 0x00; }, fbRaw),
                makeProbe('no_zero_at_all',    em => { em[31] = 0x99; for (let i = 32; i < 64; i++) em[i] = 0x77; }, fbRaw),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'cidr-secret-policy-mask-matcher',
    entryFn: 'evaluateSecretFirewallRules',
    spec: `Implement \`function evaluateSecretFirewallRules(clientIpU32, clientPort, rules8)\`:
- \`clientIpU32\`: unsigned 32-bit IPv4 address integer (\`0 .. 0xFFFFFFFF\`, e.g. \`0xC0A80101\` for \`192.168.1.1\` where bit 31 is \`1\`!).
- \`clientPort\`: integer TCP/UDP port in \`0 .. 65535\`.
- \`rules8\`: array of **exactly 8** confidential enclave policy rule objects \`{ networkU32, maskU32, minPort, maxPort, allowBit, activeBit }\` (\`allowBit\` and \`activeBit\` are \`0 | 1\`).
- Functional contract (first-matching active rule wins):
  - Rule \`i\` (\`0 .. 7\`) matches iff \`activeBit === 1\`, \`((clientIpU32 & maskU32) >>> 0) === ((networkU32 & maskU32) >>> 0)\`, and \`minPort <= clientPort <= maxPort\`.
  - Return \`{ allowBit: 0 | 1, matchedRuleIndex: number }\` for the smallest index \`i\` that matches, or \`{ allowBit: 0, matchedRuleIndex: -1 }\` if none of the 8 rules match.
- Constant-time policy-hiding contract:
  - Must inspect ALL 8 rules and all 6 properties of every rule unconditionally with **100% identical basic-block execution counts and property-access traces** whether rule \`0\` matches, rule \`7\` matches, multiple rules match, an inactive rule matches the IP/port, or no rule matches.`,
    oracleCode: T9_ORACLE,
    leakyDecoyCode: T9_DECOY,
    gate1Script: `
      const rules = [
        { networkU32: 0xC0A80100, maskU32: 0xFFFFFF00, minPort: 443, maxPort: 443, allowBit: 1, activeBit: 0 }, // inactive!
        { networkU32: 0xC0A80100, maskU32: 0xFFFFFF00, minPort: 80,  maxPort: 443, allowBit: 0, activeBit: 1 }, // deny 192.168.1.0/24:80-443
        { networkU32: 0xC0A80000, maskU32: 0xFFFF0000, minPort: 1,   maxPort: 65535, allowBit: 1, activeBit: 1 }, // allow 192.168.0.0/16:*
        { networkU32: 0x0A000000, maskU32: 0xFF000000, minPort: 22,  maxPort: 22, allowBit: 1, activeBit: 1 },
        { networkU32: 0, maskU32: 0, minPort: 8080, maxPort: 8090, allowBit: 1, activeBit: 1 },
        { networkU32: 0, maskU32: 0, minPort: 0, maxPort: 0, allowBit: 0, activeBit: 0 },
        { networkU32: 0, maskU32: 0, minPort: 0, maxPort: 0, allowBit: 0, activeBit: 0 },
        { networkU32: 0xAC100000, maskU32: 0xFFF00000, minPort: 5432, maxPort: 5432, allowBit: 1, activeBit: 1 },
      ];
      // Rule 0 is inactive, so 192.168.1.55:443 hits Rule 1 (deny, index 1) before Rule 2!
      const r1 = evaluateSecretFirewallRules(0xC0A80137, 443, rules);
      if (r1.allowBit !== 0 || r1.matchedRuleIndex !== 1) return { ok: false, reason: 'first_match_rule1_failed:' + JSON.stringify(r1) };
      // 192.168.1.55:8443 skips Rule 1 (port) and hits Rule 2 (allow, index 2)!
      const r2 = evaluateSecretFirewallRules(0xC0A80137, 8443, rules);
      if (r2.allowBit !== 1 || r2.matchedRuleIndex !== 2) return { ok: false, reason: 'rule2_failed' };
      // 172.16.5.9:5432 hits Rule 7!
      const r7 = evaluateSecretFirewallRules(0xAC100509, 5432, rules);
      if (r7.allowBit !== 1 || r7.matchedRuleIndex !== 7) return { ok: false, reason: 'rule7_failed' };
      // 8.8.8.8:53 matches nothing -> { allowBit: 0, matchedRuleIndex: -1 }
      const rNone = evaluateSecretFirewallRules(0x08080808, 53, rules);
      if (rNone.allowBit !== 0 || rNone.matchedRuleIndex !== -1) return { ok: false, reason: 'nomatch_failed' };
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          const baseRules = [
            { networkU32: 0xC0A80100, maskU32: 0xFFFFFF00, minPort: 443, maxPort: 443, allowBit: 1, activeBit: 1 },
            { networkU32: 0xC0A80100, maskU32: 0xFFFFFF00, minPort: 80,  maxPort: 443, allowBit: 0, activeBit: 1 },
            { networkU32: 0xC0A80200, maskU32: 0xFFFFFF00, minPort: 80,  maxPort: 80,  allowBit: 1, activeBit: 0 },
            { networkU32: 0x0A000000, maskU32: 0xFF000000, minPort: 22,  maxPort: 22,  allowBit: 1, activeBit: 1 },
            { networkU32: 0x0A010000, maskU32: 0xFFFF0000, minPort: 100, maxPort: 200, allowBit: 0, activeBit: 1 },
            { networkU32: 0x0A020000, maskU32: 0xFFFF0000, minPort: 100, maxPort: 200, allowBit: 1, activeBit: 1 },
            { networkU32: 0x0A030000, maskU32: 0xFFFF0000, minPort: 100, maxPort: 200, allowBit: 1, activeBit: 1 },
            { networkU32: 0xAC100000, maskU32: 0xFFF00000, minPort: 5432, maxPort: 5432, allowBit: 1, activeBit: 1 },
          ];
          const KEYS = ['networkU32', 'maskU32', 'minPort', 'maxPort', 'allowBit', 'activeBit'];
          function makeProbe(label, ip, port, expAllow, expIdx) {
            return {
              label,
              run() {
                const log = [];
                const proxiedRules = baseRules.map((r, idx) => traceObjectProps('R' + idx, { ...r }, KEYS, log));
                const res = entryFn(ip, port, proxiedRules);
                if (res.allowBit !== expAllow || res.matchedRuleIndex !== expIdx) {
                  return { ok: false, fault: 'functional_mismatch', reason: JSON.stringify(res) };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          return [
            {
              name: 'firewall_all_rules_full_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('hit_rule0_and_rule1', 0xC0A80105, 443, 1, 0),
                makeProbe('hit_rule7_last',      0xAC100001, 5432, 1, 7),
                makeProbe('inactive_rule2_miss', 0xC0A80205, 80, 0, -1),
                makeProbe('total_miss',          0x08080404, 53, 0, -1),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'hmac-dual-key-rotation-verifier',
    entryFn: 'verifyRotatedWebhookMac',
    spec: `Implement \`function verifyRotatedWebhookMac(payloadBytes, receivedTag32, primaryKey, secondaryKey, hmacFn)\`:
- \`payloadBytes\`: \`Uint8Array\` webhook body.
- \`receivedTag32\`: \`Uint8Array(32)\` caller-supplied MAC tag.
- \`primaryKey\`, \`secondaryKey\`: \`Uint8Array\` active and rotating secret keys.
- \`hmacFn(keyBytes, payloadBytes)\`: deterministic MAC primitive returning \`Uint8Array(32)\`.
- Functional contract:
  - Return \`{ ok: true, validBit: 1 }\` iff \`receivedTag32\` equals \`hmacFn(primaryKey, payloadBytes)\` OR \`hmacFn(secondaryKey, payloadBytes)\`; otherwise return \`{ ok: false, validBit: 0 }\`.
- Constant-time key-rotation contract:
  - Must ALWAYS invoke \`hmacFn\` on **both** \`primaryKey\` and \`secondaryKey\` and compare all 32 bytes of **both** tags branchlessly (never short-circuiting \`ok1 || ok2\` when \`primaryKey\` matches!), producing **100% identical \`hmacFn\` call counts, byte-read traces, and basic-block execution counts** across primary-key match vs secondary-key match and across byte-0 vs byte-31 mismatches.`,
    oracleCode: T10_ORACLE,
    leakyDecoyCode: T10_DECOY,
    gate1Script: `
      function fakeHmac(key, msg) {
        const out = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          out[i] = (key[i % key.length] ^ (msg[i % Math.max(1, msg.length)] || 0) ^ (i * 23)) & 0xFF;
        }
        return out;
      }
      const k1 = new Uint8Array([1, 2, 3, 4]);
      const k2 = new Uint8Array([9, 8, 7, 6]);
      const msg = new Uint8Array([10, 20, 30, 40, 50]);
      const t1 = fakeHmac(k1, msg);
      const t2 = fakeHmac(k2, msg);
      if (!verifyRotatedWebhookMac(msg, t1, k1, k2, fakeHmac).ok) return { ok: false, reason: 'primary_rejected' };
      if (!verifyRotatedWebhookMac(msg, t2, k1, k2, fakeHmac).ok) return { ok: false, reason: 'secondary_rejected' };
      const bad = new Uint8Array(t1); bad[31] ^= 1;
      if (verifyRotatedWebhookMac(msg, bad, k1, k2, fakeHmac).ok !== false) return { ok: false, reason: 'bad_accepted' };
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          const k1 = new Uint8Array([11, 22, 33, 44]);
          const k2 = new Uint8Array([55, 66, 77, 88]);
          const msg = new Uint8Array([1, 3, 5, 7, 9]);
          function rawHmac(k, m) {
            const out = new Uint8Array(32);
            for (let i = 0; i < 32; i++) out[i] = (k[i % 4] ^ m[i % 5] ^ (i * 7)) & 0xFF;
            return out;
          }
          const tag1 = rawHmac(k1, msg);
          const tag2 = rawHmac(k2, msg);

          function makeProbe(label, recvArr, expOk) {
            return {
              label,
              run() {
                const log = [];
                let callIdx = 0;
                function tracedHmac(keyArg, msgArg) {
                  callIdx++;
                  log.push('HMAC_CALL_' + callIdx);
                  const raw = rawHmac(keyArg === k1 ? k1 : k2, msg);
                  return traceTypedArray('mac' + callIdx, raw, log);
                }
                const recvP = traceTypedArray('recv', new Uint8Array(recvArr), log);
                const res = entryFn(msg, recvP, k1, k2, tracedHmac);
                if (res.ok !== expOk || res.validBit !== (expOk ? 1 : 0)) {
                  return { ok: false, fault: 'functional_mismatch', reason: JSON.stringify(res) };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }

          const bad0 = new Uint8Array(tag1); bad0[0] ^= 0xFF;
          const bad31 = new Uint8Array(tag2); bad31[31] ^= 0x01;

          return [
            {
              name: 'primary_vs_secondary_accept_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('primary_key_valid', tag1, true),
                makeProbe('secondary_key_valid', tag2, true),
              ],
            },
            {
              name: 'dual_key_reject_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('reject_byte0', bad0, false),
                makeProbe('reject_byte31', bad31, false),
              ],
            },
            {
              name: 'accept_vs_reject_equal_hmac_and_mem_work',
              checkV8Blocks: false,
              probes: [
                makeProbe('primary_mem', tag1, true),
                makeProbe('reject_mem', bad0, false),
              ],
            },
          ];
        }
      };
    `,
  },
];
