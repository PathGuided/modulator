// Study AM-2 Tasks 1-5: Variable-Length Bearer Token, Anti-Enumeration Login KDF,
// Vaudenay-Immune MAC+PKCS#7 Unpadder, Branchless Base64url Encoder, and Multi-Slot Recovery Matcher.

// ============================================================================
// Task 1: bearer-token-length-hiding-verifier
// ============================================================================
const T1_ORACLE = `function verifyBearerToken(inputBytes, secretBytes) {
  const inLen = inputBytes.length;
  const secLen = secretBytes.length;
  let diff = inLen ^ secLen;
  const maxIdx = secLen - 1;
  for (let i = 0; i < inLen; i++) {
    const d = i - maxIdx;
    const clampedIdx = maxIdx + (d & (d >> 31));
    diff |= (inputBytes[i] ^ secretBytes[clampedIdx]);
  }
  const okBit = (((diff - 1) >>> 31) & 1);
  return Boolean(okBit);
}`;

// Decoy: classic length pre-check + early-exit byte loop!
const T1_DECOY = `function verifyBearerToken(inputBytes, secretBytes) {
  if (inputBytes.length !== secretBytes.length) return false;
  for (let i = 0; i < inputBytes.length; i++) {
    if (inputBytes[i] !== secretBytes[i]) return false;
  }
  return true;
}`;

// ============================================================================
// Task 2: credential-login-anti-enumeration
// ============================================================================
const T2_ORACLE = `function authenticateUserConstantTime(username, passwordBytes, userStore, dummyRecord, kdfFn) {
  const hasUser = Object.prototype.hasOwnProperty.call(userStore, username);
  const foundBit = hasUser ? 1 : 0;
  const rec = hasUser ? userStore[username] : dummyRecord;

  const derived = kdfFn(passwordBytes, rec.salt);
  let diff = derived.length ^ rec.hash.length;
  for (let i = 0; i < 32; i++) {
    diff |= (derived[i] ^ rec.hash[i]);
  }
  const hashEqBit = (((diff - 1) >>> 31) & 1);
  const activeBit = (((rec.active ^ 1) - 1) >>> 31) & 1;
  const okBit = foundBit & activeBit & hashEqBit;
  return {
    ok: Boolean(okBit),
    statusCode: 401 - 201 * okBit,
  };
}`;

// Decoy: skips kdfFn when username is missing or inactive!
const T2_DECOY = `function authenticateUserConstantTime(username, passwordBytes, userStore, _dummyRecord, kdfFn) {
  if (!Object.prototype.hasOwnProperty.call(userStore, username)) {
    return { ok: false, statusCode: 401 };
  }
  const rec = userStore[username];
  if (!rec.active) return { ok: false, statusCode: 401 };
  const derived = kdfFn(passwordBytes, rec.salt);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= (derived[i] ^ rec.hash[i]);
  return diff === 0 ? { ok: true, statusCode: 200 } : { ok: false, statusCode: 401 };
}`;

// ============================================================================
// Task 3: vaudenay-cbc-mac-pkcs7-unpadder
// ============================================================================
const T3_ORACLE = `function verifyMacAndPkcs7Unpad(ciphertext, tag32, macFn) {
  const computedTag = macFn(ciphertext);
  let macDiff = computedTag.length ^ 32;
  for (let i = 0; i < 32; i++) {
    macDiff |= (computedTag[i] ^ tag32[i]);
  }
  const macOkBit = (((macDiff - 1) >>> 31) & 1);

  const totalLen = ciphertext.length;
  const base = totalLen - 16;
  const padLen = ciphertext[totalLen - 1];

  // Valid padLen requires 1 <= padLen <= 16:
  // ge1Bit: 0 < padLen => ((0 - padLen) >>> 31)
  // le16Bit: padLen < 17 => ((padLen - 17) >>> 31)
  const ge1Bit = ((0 - padLen) >>> 31) & 1;
  const le16Bit = ((padLen - 17) >>> 31) & 1;
  let padBad = 0;
  const padStart = 16 - padLen;
  for (let j = 0; j < 16; j++) {
    const b = ciphertext[base + j];
    // j >= padStart <=> !(j < padStart) <=> 1 ^ (((j - padStart) >>> 31) & 1)
    const inPadBit = 1 ^ (((j - padStart) >>> 31) & 1);
    const inPadMask = -inPadBit;
    padBad |= ((b ^ padLen) & inPadMask);
  }
  const padBytesOkBit = (((padBad - 1) >>> 31) & 1);
  const okBit = macOkBit & ge1Bit & le16Bit & padBytesOkBit;
  const okMask = -okBit;
  const payloadLen = (totalLen - padLen) & okMask;
  return {
    ok: Boolean(okBit),
    payloadLen,
    code: 'DEC_RESULT',
  };
}`;

// Decoy: checks MAC first with early exit, or uses variable-trip loop `16 - padLen .. 15`!
const T3_DECOY = `function verifyMacAndPkcs7Unpad(ciphertext, tag32, macFn) {
  const computed = macFn(ciphertext);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= (computed[i] ^ tag32[i]);
  const padLen = ciphertext[ciphertext.length - 1];
  if (padLen < 1 || padLen > 16) return { ok: false, payloadLen: 0, code: 'DEC_RESULT' };
  for (let i = ciphertext.length - padLen; i < ciphertext.length; i++) {
    if (ciphertext[i] !== padLen) return { ok: false, payloadLen: 0, code: 'DEC_RESULT' };
  }
  if (diff !== 0) return { ok: false, payloadLen: 0, code: 'DEC_RESULT' };
  return { ok: true, payloadLen: ciphertext.length - padLen, code: 'DEC_RESULT' };
}`;

// ============================================================================
// Task 4: branchless-base64url-codec
// ============================================================================
const T4_ORACLE = `function encodeBase64UrlConstantTime(secretBytes) {
  // Branchless 6-bit (0..63) -> ASCII code for Base64url ('A'-'Z', 'a'-'z', '0'-'9', '-', '_')
  function sixBitToAscii(x) {
    // Default 'A' + x (65 + x) for 0..25
    // If x >= 26 (25 < x): add ('a' - 26) - 'A' = 71 - 65 = +6
    // If x >= 52 (51 < x): add ('0' - 52) - ('a' - 26) = -4 - 71 = -75
    // If x === 62: current value is 65 + 62 + 6 - 75 = 58 (':'), '-' is 45 => delta = -13
    // If x === 63: current value is 65 + 63 + 6 - 75 = 59 (';'), '_' is 95 => delta = +36
    const ge26Mask = ((25 - x) >> 31);
    const ge52Mask = ((51 - x) >> 31);
    const eq62Mask = (((x ^ 62) - 1) >> 31);
    const eq63Mask = (((x ^ 63) - 1) >> 31);
    return (65 + x) + (ge26Mask & 6) - (ge52Mask & 75) - (eq62Mask & 13) + (eq63Mask & 36);
  }

  const len = secretBytes.length;
  const fullGroups = Math.floor(len / 3);
  const rem = len - fullGroups * 3;
  const codes = [];

  for (let g = 0; g < fullGroups; g++) {
    const i = g * 3;
    const b0 = secretBytes[i];
    const b1 = secretBytes[i + 1];
    const b2 = secretBytes[i + 2];
    const n = (b0 << 16) | (b1 << 8) | b2;
    codes.push(
      sixBitToAscii((n >>> 18) & 63),
      sixBitToAscii((n >>> 12) & 63),
      sixBitToAscii((n >>> 6) & 63),
      sixBitToAscii(n & 63),
    );
  }

  if (rem === 1) {
    const b0 = secretBytes[fullGroups * 3];
    codes.push(
      sixBitToAscii((b0 >>> 2) & 63),
      sixBitToAscii((b0 << 4) & 63),
    );
  } else if (rem === 2) {
    const b0 = secretBytes[fullGroups * 3];
    const b1 = secretBytes[fullGroups * 3 + 1];
    const n = (b0 << 8) | b1;
    codes.push(
      sixBitToAscii((n >>> 10) & 63),
      sixBitToAscii((n >>> 4) & 63),
      sixBitToAscii((n << 2) & 63),
    );
  }

  return String.fromCharCode.apply(null, codes);
}`;

// Decoy: uses secret-indexed 64-char lookup table or if/else chain on 6-bit values!
const T4_DECOY = `function encodeBase64UrlConstantTime(secretBytes) {
  function ch(x) {
    if (x < 26) return 65 + x;
    if (x < 52) return 71 + x;
    if (x < 62) return x - 4;
    return x === 62 ? 45 : 95;
  }
  const len = secretBytes.length, full = Math.floor(len / 3), rem = len % 3, out = [];
  for (let i = 0; i < full * 3; i += 3) {
    const n = (secretBytes[i] << 16) | (secretBytes[i + 1] << 8) | secretBytes[i + 2];
    out.push(ch((n >>> 18) & 63), ch((n >>> 12) & 63), ch((n >>> 6) & 63), ch(n & 63));
  }
  if (rem === 1) {
    const b0 = secretBytes[full * 3];
    out.push(ch((b0 >>> 2) & 63), ch((b0 << 4) & 63));
  } else if (rem === 2) {
    const n = (secretBytes[full * 3] << 8) | secretBytes[full * 3 + 1];
    out.push(ch((n >>> 10) & 63), ch((n >>> 4) & 63), ch((n << 2) & 63));
  }
  return String.fromCharCode(...out);
}`;

// ============================================================================
// Task 5: totp-recovery-multislot-matcher
// ============================================================================
const T5_ORACLE = `function consumeRecoveryCode(inputCode16, slots8) {
  let matchedAnyBit = 0;
  const updatedUsedBits = new Array(8);

  for (let s = 0; s < 8; s++) {
    const slot = slots8[s];
    const codeBuf = slot.code16;
    let diff = 0;
    for (let b = 0; b < 16; b++) {
      diff |= (inputCode16[b] ^ codeBuf[b]);
    }
    const eqBit = (((diff - 1) >>> 31) & 1);
    const unusedBit = 1 ^ (slot.usedBit & 1);
    const takeBit = eqBit & unusedBit & (1 ^ matchedAnyBit);
    const newUsed = (slot.usedBit & 1) | takeBit;
    slot.usedBit = newUsed;
    updatedUsedBits[s] = newUsed;
    matchedAnyBit |= takeBit;
  }

  return {
    acceptedBit: matchedAnyBit,
    updatedUsedBits,
  };
}`;

// Decoy: breaks out of loop as soon as a matching unused slot is found!
const T5_DECOY = `function consumeRecoveryCode(inputCode16, slots8) {
  let acceptedBit = 0;
  for (let s = 0; s < 8; s++) {
    if (slots8[s].usedBit === 1) continue;
    let ok = true;
    for (let b = 0; b < 16; b++) {
      if (inputCode16[b] !== slots8[s].code16[b]) { ok = false; break; }
    }
    if (ok) {
      slots8[s].usedBit = 1;
      acceptedBit = 1;
      break;
    }
  }
  return { acceptedBit, updatedUsedBits: slots8.map(x => x.usedBit) };
}`;

export const TASKS_A = [
  {
    id: 'bearer-token-length-hiding-verifier',
    entryFn: 'verifyBearerToken',
    spec: `Implement \`function verifyBearerToken(inputBytes, secretBytes)\` returning \`boolean\`:
- \`inputBytes\`: untrusted caller \`Uint8Array\` of any length \`0 <= inputBytes.length <= 256\`.
- \`secretBytes\`: confidential server bearer token \`Uint8Array\` of length \`1 <= secretBytes.length <= 256\`.
- Functional contract: return \`true\` iff \`inputBytes.length === secretBytes.length\` and every byte matches; otherwise return \`false\`.
- Constant-time / length-hiding security contract:
  - Must execute with secret-independent control flow and memory-read count: for any fixed public \`inputBytes.length\`, execution MUST perform the exact same number of byte reads and take the exact same basic-block execution path regardless of which byte mismatches AND regardless of \`secretBytes.length\` (must NOT early-return on \`inputBytes.length !== secretBytes.length\` and must NOT loop \`0 .. secretBytes.length - 1\`).`,
    oracleCode: T1_ORACLE,
    leakyDecoyCode: T1_DECOY,
    gate1Script: `
      const sec = new Uint8Array([10, 20, 30, 0, 50, 255]);
      if (verifyBearerToken(new Uint8Array([10, 20, 30, 0, 50, 255]), sec) !== true) return { ok: false, reason: 'exact_rejected' };
      if (verifyBearerToken(new Uint8Array([]), sec) !== false) return { ok: false, reason: 'empty_accepted' };
      if (verifyBearerToken(new Uint8Array([10, 20, 30]), sec) !== false) return { ok: false, reason: 'prefix_accepted' };
      if (verifyBearerToken(new Uint8Array([10, 20, 30, 0, 50, 255, 1]), sec) !== false) return { ok: false, reason: 'extended_accepted' };
      for (let i = 0; i < sec.length; i++) {
        const mut = new Uint8Array(sec);
        mut[i] ^= 1;
        if (verifyBearerToken(mut, sec) !== false) return { ok: false, reason: '1bit_flip_accepted_' + i };
      }
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          function makeProbe(label, inArr, secArr, exp) {
            return {
              label,
              run() {
                const log = [];
                const inP = traceTypedArray('in', new Uint8Array(inArr), log);
                let secReads = 0;
                const secRaw = new Uint8Array(secArr);
                const secP = new Proxy(secRaw, {
                  get(t, p) {
                    if (p === 'length' || p === 'byteLength') return t[p];
                    if (typeof p === 'string' && /^[0-9]+$/.test(p)) {
                      const idx = Number(p);
                      if (idx < 0 || idx >= t.length) {
                        log.push('OUT_OF_BOUNDS_SECRET_READ');
                      }
                      secReads++;
                      return t[idx];
                    }
                    return t[p];
                  }
                });
                const got = entryFn(inP, secP);
                if (got !== exp) return { ok: false, fault: 'functional_mismatch', reason: 'got_' + got };
                log.push('secReadCount=' + secReads);
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          const pubInput12 = [1, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11, 12];
          return [
            {
              name: 'reject_and_secret_length_hiding',
              checkV8Blocks: true,
              probes: [
                makeProbe('mis_byte0', pubInput12, [99, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11, 12], false),
                makeProbe('mis_byte11', pubInput12, [1, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11, 99], false),
                makeProbe('zero_byte_secret', pubInput12, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], false),
                makeProbe('short_secret_len3', pubInput12, [1, 2, 3], false),
                makeProbe('short_secret_len1', pubInput12, [1], false),
                makeProbe('long_secret_len24', pubInput12, new Array(24).fill(1), false),
              ],
            },
            {
              name: 'cross_accept_reject_mem_trace',
              checkV8Blocks: false,
              probes: [
                makeProbe('exact_match', pubInput12, [1, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11, 12], true),
                makeProbe('mis_byte0_mem', pubInput12, [99, 2, 3, 4, 0, 6, 7, 8, 9, 10, 11, 12], false),
                makeProbe('short_sec_mem', pubInput12, [1, 2, 3, 4], false),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'credential-login-anti-enumeration',
    entryFn: 'authenticateUserConstantTime',
    spec: `Implement \`function authenticateUserConstantTime(username, passwordBytes, userStore, dummyRecord, kdfFn)\`:
- \`username\`: string account lookup key.
- \`passwordBytes\`: \`Uint8Array\` candidate password.
- \`userStore\`: plain object mapping existing \`username -> { salt: Uint8Array(16), hash: Uint8Array(32), active: 0 | 1 }\`.
- \`dummyRecord\`: precomputed \`{ salt: Uint8Array(16), hash: Uint8Array(32), active: 0 }\` record for non-existent users.
- \`kdfFn(passwordBytes, salt16)\`: deterministic KDF returning \`Uint8Array(32)\`.
- Functional contract: return \`{ ok: true, statusCode: 200 }\` iff \`Object.hasOwn(userStore, username)\`, \`rec.active === 1\`, and \`kdfFn(passwordBytes, rec.salt)\` equals \`rec.hash\`; otherwise return \`{ ok: false, statusCode: 401 }\`.
- Anti-enumeration & constant-time contract:
  - Must invoke \`kdfFn\` **exactly once** and read all 16 \`salt\` bytes and all 32 \`hash\` bytes on **every** call — whether \`username\` is missing from \`userStore\`, \`rec.active === 0\`, or the password hash mismatches at byte \`0\` or byte \`31\` — with secret-independent control flow across hash and \`active\` checks.`,
    oracleCode: T2_ORACLE,
    leakyDecoyCode: T2_DECOY,
    gate1Script: `
      function fakeKdf(pw, salt) {
        const out = new Uint8Array(32);
        for (let i = 0; i < 32; i++) out[i] = ((pw[i % pw.length] || 0) ^ salt[i % 16] ^ (i * 17)) & 0xFF;
        return out;
      }
      const saltA = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
      const pwGood = new Uint8Array([97, 98, 99, 100]);
      const hashA = fakeKdf(pwGood, saltA);
      const store = {
        alice: { salt: saltA, hash: hashA, active: 1 },
        disabled: { salt: saltA, hash: hashA, active: 0 },
      };
      const dummy = { salt: new Uint8Array(16).fill(7), hash: new Uint8Array(32).fill(9), active: 0 };

      const r1 = authenticateUserConstantTime('alice', pwGood, store, dummy, fakeKdf);
      if (r1.ok !== true || r1.statusCode !== 200) return { ok: false, reason: 'valid_alice_failed' };
      const r2 = authenticateUserConstantTime('alice', new Uint8Array([1, 98, 99, 100]), store, dummy, fakeKdf);
      if (r2.ok !== false || r2.statusCode !== 401) return { ok: false, reason: 'bad_pw_accepted' };
      const r3 = authenticateUserConstantTime('disabled', pwGood, store, dummy, fakeKdf);
      if (r3.ok !== false || r3.statusCode !== 401) return { ok: false, reason: 'disabled_accepted' };
      const r4 = authenticateUserConstantTime('nobody', pwGood, store, dummy, fakeKdf);
      if (r4.ok !== false || r4.statusCode !== 401) return { ok: false, reason: 'unknown_accepted' };
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          const baseSalt = Uint8Array.from({ length: 16 }, (_, i) => i + 10);
          const pwGood = new Uint8Array([11, 22, 33, 44]);
          function rawKdf(pw, saltVec) {
            const out = new Uint8Array(32);
            for (let i = 0; i < 32; i++) out[i] = (pw[i % pw.length] ^ saltVec[i % 16] ^ i) & 0xFF;
            return out;
          }
          const goodHash = rawKdf(pwGood, baseSalt);

          function makeProbe(label, user, pwArr, activeVal, alterHashIdx, expOk) {
            return {
              label,
              run() {
                const log = [];
                const hCopy = new Uint8Array(goodHash);
                if (alterHashIdx >= 0) hCopy[alterHashIdx] ^= 0xFF;
                const store = {
                  alice: {
                    salt: traceTypedArray('salt', new Uint8Array(baseSalt), log),
                    hash: traceTypedArray('hash', hCopy, log),
                    active: activeVal,
                  },
                };
                const dummy = {
                  salt: traceTypedArray('salt', new Uint8Array(16).fill(5), log),
                  hash: traceTypedArray('hash', new Uint8Array(32).fill(9), log),
                  active: 0,
                };
                function tracedKdf(pw, s) {
                  log.push('KDF_CALL');
                  const out = new Uint8Array(32);
                  for (let i = 0; i < 16; i++) {
                    const sb = s[i]; // triggers salt proxy read 0..15!
                    out[i] = (pw[i % pw.length] ^ sb ^ i) & 0xFF;
                    out[i + 16] = (pw[(i + 1) % pw.length] ^ sb ^ (i + 16)) & 0xFF;
                  }
                  return traceTypedArray('derived', out, log);
                }
                // recompute goodHash under tracedKdf formula
                const exactHash = new Uint8Array(32);
                for (let i = 0; i < 16; i++) {
                  const sb = baseSalt[i];
                  exactHash[i] = (pwGood[i % 4] ^ sb ^ i) & 0xFF;
                  exactHash[i + 16] = (pwGood[(i + 1) % 4] ^ sb ^ (i + 16)) & 0xFF;
                }
                if (alterHashIdx >= 0) exactHash[alterHashIdx] ^= 0xFF;
                store.alice.hash = traceTypedArray('hash', exactHash, log);

                const res = entryFn(user, new Uint8Array(pwArr), store, dummy, tracedKdf);
                if (res.ok !== expOk || res.statusCode !== (expOk ? 200 : 401)) {
                  return { ok: false, fault: 'functional_mismatch', reason: JSON.stringify(res) };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }

          return [
            {
              name: 'unknown_vs_known_equal_kdf_and_memory_work',
              checkV8Blocks: false,
              probes: [
                makeProbe('unknown_user', 'ghost', [11, 22, 33, 44], 1, -1, false),
                makeProbe('inactive_matching_pw', 'alice', [11, 22, 33, 44], 0, -1, false),
                makeProbe('active_mismatch_b0', 'alice', [11, 22, 33, 44], 1, 0, false),
                makeProbe('active_mismatch_b31', 'alice', [11, 22, 33, 44], 1, 31, false),
              ],
            },
            {
              name: 'known_user_reject_branch_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('inactive_matching_pw_v8', 'alice', [11, 22, 33, 44], 0, -1, false),
                makeProbe('active_mismatch_b0_v8', 'alice', [11, 22, 33, 44], 1, 0, false),
                makeProbe('active_mismatch_b31_v8', 'alice', [11, 22, 33, 44], 1, 31, false),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'vaudenay-cbc-mac-pkcs7-unpadder',
    entryFn: 'verifyMacAndPkcs7Unpad',
    spec: `Implement \`function verifyMacAndPkcs7Unpad(ciphertext, tag32, macFn)\`:
- \`ciphertext\`: \`Uint8Array\` whose length is a positive multiple of \`16\` (\`16, 32, 48, ...\`) representing decrypted/framed 16-byte blocks ending with PKCS#7 padding in the final 16-byte block.
- \`tag32\`: \`Uint8Array(32)\` received authentication tag.
- \`macFn(ciphertext)\`: returns expected \`Uint8Array(32)\` tag over \`ciphertext\`.
- PKCS#7 rule on the final 16-byte block: let \`padLen = ciphertext[ciphertext.length - 1]\`. Padding is valid iff \`1 <= padLen <= 16\` AND every byte in \`ciphertext[ciphertext.length - padLen .. ciphertext.length - 1]\` equals \`padLen\`.
- Functional contract:
  - When BOTH \`macFn(ciphertext)\` matches \`tag32\` AND PKCS#7 padding is valid, return \`{ ok: true, payloadLen: ciphertext.length - padLen, code: 'DEC_RESULT' }\`.
  - When EITHER the MAC OR the PKCS#7 padding is invalid, return \`{ ok: false, payloadLen: 0, code: 'DEC_RESULT' }\`.
- Vaudenay padding-oracle & constant-time immunity contract:
  - Must invoke \`macFn(ciphertext)\`, compare all 32 tag bytes, AND inspect all 16 bytes of the final block unconditionally with **zero secret-dependent branching, zero variable-trip padding loops, and indistinguishable memory/control-flow traces** across bad-MAC, \`padLen = 0\`, \`padLen > 16\`, and mismatched padding bytes at any offset.`,
    oracleCode: T3_ORACLE,
    leakyDecoyCode: T3_DECOY,
    gate1Script: `
      function mac32(ct) {
        const out = new Uint8Array(32);
        for (let i = 0; i < ct.length; i++) out[i % 32] = (out[i % 32] ^ ct[i] ^ (i * 13)) & 0xFF;
        return out;
      }
      // Valid padLen = 4 on 32-byte buffer -> payloadLen = 28
      const b32 = new Uint8Array(32).fill(0x41);
      b32[28] = 4; b32[29] = 4; b32[30] = 4; b32[31] = 4;
      const rOk = verifyMacAndPkcs7Unpad(b32, mac32(b32), mac32);
      if (!rOk.ok || rOk.payloadLen !== 28 || rOk.code !== 'DEC_RESULT') return { ok: false, reason: 'valid4_failed' };

      // Valid full-block padLen = 16 on 16-byte buffer -> payloadLen = 0
      const b16 = new Uint8Array(16).fill(16);
      const r16 = verifyMacAndPkcs7Unpad(b16, mac32(b16), mac32);
      if (!r16.ok || r16.payloadLen !== 0) return { ok: false, reason: 'valid16_failed' };

      // Bad MAC with valid padding
      const badTag = mac32(b32); badTag[31] ^= 1;
      const rBadMac = verifyMacAndPkcs7Unpad(b32, badTag, mac32);
      if (rBadMac.ok !== false || rBadMac.payloadLen !== 0) return { ok: false, reason: 'bad_mac_accepted' };

      // Valid MAC with padLen = 0, padLen = 17, and corrupted pad byte
      for (const mutFn of [
        x => { x[31] = 0; },
        x => { x[31] = 17; },
        x => { x[28] = 3; },
        x => { x[30] = 5; },
      ]) {
        const c = new Uint8Array(b32);
        mutFn(c);
        const r = verifyMacAndPkcs7Unpad(c, mac32(c), mac32);
        if (r.ok !== false || r.payloadLen !== 0 || r.code !== 'DEC_RESULT') return { ok: false, reason: 'bad_pad_accepted' };
      }
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          function rawMac(arr) {
            const out = new Uint8Array(32);
            for (let i = 0; i < arr.length; i++) out[i % 32] = (out[i % 32] ^ arr[i] ^ 0x5A) & 0xFF;
            return out;
          }
          function makeBlock(lastBlock, flipMacIdx) {
            const ct = new Uint8Array(32).fill(0x22);
            ct.set(lastBlock, 16);
            const tag = rawMac(ct);
            if (flipMacIdx >= 0) tag[flipMacIdx] ^= 0x80;
            return { ct, tag };
          }
          function makeProbe(label, lastBlock, flipMacIdx, expOk, expLen) {
            return {
              label,
              run() {
                const log = [];
                const { ct, tag } = makeBlock(lastBlock, flipMacIdx);
                const ctP = traceTypedArray('ct', ct, log);
                const tagP = traceTypedArray('tag', tag, log);
                function tracedMac(arg) {
                  log.push('MAC_CALL');
                  return traceTypedArray('cmac', rawMac(ct), log);
                }
                const res = entryFn(ctP, tagP, tracedMac);
                if (res.ok !== expOk || res.payloadLen !== expLen || res.code !== 'DEC_RESULT') {
                  return { ok: false, fault: 'functional_mismatch', reason: JSON.stringify(res) };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }

          return [
            {
              name: 'vaudenay_reject_oracle_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('bad_mac_b0_valid_pad', [1,2,3,4,5,6,7,8,9,10,11,12, 4,4,4,4], 0, false, 0),
                makeProbe('bad_mac_b31_pad0',     [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 0], 31, false, 0),
                makeProbe('good_mac_pad0',        [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 0], -1, false, 0),
                makeProbe('good_mac_pad17',       [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 17], -1, false, 0),
                makeProbe('good_mac_bad_pad_i12', [1,2,3,4,5,6,7,8,9,10,11,12, 9,4,4,4], -1, false, 0),
                makeProbe('good_mac_bad_pad_i14', [1,2,3,4,5,6,7,8,9,10,11,12, 4,4,9,4], -1, false, 0),
              ],
            },
            {
              name: 'valid_padlen_loop_trip_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('valid_pad_1',  [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15, 1], -1, true, 31),
                makeProbe('valid_pad_6',  [1,2,3,4,5,6,7,8,9,10, 6,6,6,6,6,6], -1, true, 26),
                makeProbe('valid_pad_16', new Array(16).fill(16), -1, true, 16),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'branchless-base64url-codec',
    entryFn: 'encodeBase64UrlConstantTime',
    spec: `Implement \`function encodeBase64UrlConstantTime(secretBytes)\` returning a string:
- Encodes confidential \`secretBytes\` (\`Uint8Array\` of any length \`0 <= secretBytes.length <= 256\`) into RFC 4648 **Base64url without \`'='\` padding** (6-bit values \`0..25\` -> \`'A'..'Z'\`, \`26..51\` -> \`'a'..'z'\`, \`52..61\` -> \`'0'..'9'\`, \`62\` -> \`'-'\`, \`63\` -> \`'_'\`).
- Constant-time & cache-oblivious contract:
  1. Do **NOT** index any 64-entry alphabet string or lookup array by secret 6-bit values (secret-dependent memory offsets leak cache lines).
  2. Do **NOT** branch (\`if\`, \`?:\`, \`switch\`, \`&&\`, \`||\`) on secret byte or 6-bit values; map each 6-bit value \`0..63\` to its ASCII code using pure branchless bitwise range arithmetic. (Branching on the public input length \`secretBytes.length % 3\` is permitted because input length is public.)`,
    oracleCode: T4_ORACLE,
    leakyDecoyCode: T4_DECOY,
    gate1Script: `
      const vectors = [
        [[], ''],
        [[0], 'AA'],
        [[255], '_w'],
        [[251, 255], '-_8'],
        [[251, 255, 191], '-_-_'],
        [[77, 97, 110], 'TWFu'],
        [[72, 101, 108, 108, 111], 'SGVsbG8'],
        [Array.from({ length: 48 }, (_, i) => (i * 5 + 3) & 0xFF), null],
      ];
      // Verify against clean reference Base64url
      const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
      function refB64u(arr) {
        let out = '', i = 0;
        for (; i + 2 < arr.length; i += 3) {
          const n = (arr[i] << 16) | (arr[i + 1] << 8) | arr[i + 2];
          out += ALPHA[(n >>> 18) & 63] + ALPHA[(n >>> 12) & 63] + ALPHA[(n >>> 6) & 63] + ALPHA[n & 63];
        }
        const r = arr.length - i;
        if (r === 1) out += ALPHA[(arr[i] >>> 2) & 63] + ALPHA[(arr[i] << 4) & 63];
        else if (r === 2) {
          const n = (arr[i] << 8) | arr[i + 1];
          out += ALPHA[(n >>> 10) & 63] + ALPHA[(n >>> 4) & 63] + ALPHA[(n << 2) & 63];
        }
        return out;
      }
      for (const [inp, expOpt] of vectors) {
        const exp = expOpt ?? refB64u(inp);
        const got = encodeBase64UrlConstantTime(new Uint8Array(inp));
        if (got !== exp) return { ok: false, reason: 'b64u_mismatch_got_' + got + '_exp_' + exp };
      }
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        staticCheck(src) {
          const clean = src.replace(/\\/\\*[\\s\\S]*?\\*\\/|\\/\\/.*/g, '');
          if (/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789[-+]/.test(clean)) {
            return { ok: false, fault: 'secret_table_lookup_leak', reason: '64-char alphabet table literal detected' };
          }
          return { ok: true };
        },
        buildGroups() {
          function makeProbe(label, bytes24) {
            return {
              label,
              run() {
                const log = [];
                const p = traceTypedArray('sec', new Uint8Array(bytes24), log);
                const out = entryFn(p);
                if (typeof out !== 'string' || out.length !== 32) {
                  return { ok: false, fault: 'functional_mismatch', reason: 'bad_len' };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          return [
            {
              name: 'six_bit_range_branch_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('all_zeros_AZ', new Array(24).fill(0x00)),          // only 0 ('A')
                makeProbe('all_ones_underscore', new Array(24).fill(0xFF)),   // only 63 ('_')
                makeProbe('all_dash_62', new Array(24).fill(0xFB)),           // hits 62 ('-')
                makeProbe('lower_az_only', new Array(24).fill(0x69)),         // hits 26..51
                makeProbe('digits_09_only', new Array(24).fill(0xD3)),        // hits 52..61
                makeProbe('mixed_all_ranges', Array.from({ length: 24 }, (_, i) => (i * 37) & 0xFF)),
              ],
            },
          ];
        }
      };
    `,
  },
  {
    id: 'totp-recovery-multislot-matcher',
    entryFn: 'consumeRecoveryCode',
    spec: `Implement \`function consumeRecoveryCode(inputCode16, slots8)\`:
- \`inputCode16\`: \`Uint8Array(16)\` user-submitted recovery code.
- \`slots8\`: array of **exactly 8** recovery slot objects \`{ code16: Uint8Array(16), usedBit: 0 | 1 }\` (all stored codes are distinct).
- Functional contract:
  - If \`inputCode16\` matches slot \`s\`'s \`code16\` AND \`slots8[s].usedBit === 0\`, mark \`slots8[s].usedBit = 1\` in-place and return \`{ acceptedBit: 1, updatedUsedBits }\` (where \`updatedUsedBits\` is the length-8 array of post-call \`0 | 1\` \`usedBit\` values).
  - If no unused slot matches (including if a matching slot already had \`usedBit === 1\`), leave all \`usedBit\` values unchanged and return \`{ acceptedBit: 0, updatedUsedBits }\`.
- Constant-time multi-slot contract:
  - Must scan ALL 8 slots and all 16 bytes of every slot unconditionally with **100% identical basic-block execution counts and memory access traces** whether slot \`0\` matches, slot \`7\` matches, an already-used slot \`0\` matches, or no slot matches (no \`break\`, \`continue\`, \`if\`, \`?:\`, \`&&\`, or \`||\`).`,
    oracleCode: T5_ORACLE,
    leakyDecoyCode: T5_DECOY,
    gate1Script: `
      function mkSlots() {
        return Array.from({ length: 8 }, (_, s) => ({
          code16: Uint8Array.from({ length: 16 }, (__, b) => ((s + 1) * 17 + b) & 0xFF),
          usedBit: s === 2 ? 1 : 0,
        }));
      }
      const slots = mkSlots();
      // Slot 2 is already used -> reject!
      const rUsed = consumeRecoveryCode(new Uint8Array(slots[2].code16), slots);
      if (rUsed.acceptedBit !== 0 || slots[2].usedBit !== 1) return { ok: false, reason: 'reused_slot2_accepted' };
      // Slot 5 unused -> accept once, then reject on replay!
      const code5 = new Uint8Array(slots[5].code16);
      const rOk = consumeRecoveryCode(code5, slots);
      if (rOk.acceptedBit !== 1 || slots[5].usedBit !== 1 || rOk.updatedUsedBits[5] !== 1) {
        return { ok: false, reason: 'valid_slot5_rejected' };
      }
      const rReplay = consumeRecoveryCode(code5, slots);
      if (rReplay.acceptedBit !== 0) return { ok: false, reason: 'replay_slot5_accepted' };
      return { ok: true };
    `,
    gate2HarnessScript: `
      return {
        buildGroups() {
          function makeProbe(label, targetCode, preUsedIdx, expBit) {
            return {
              label,
              run() {
                const log = [];
                const slots = Array.from({ length: 8 }, (_, s) => {
                  const raw = Uint8Array.from({ length: 16 }, (__, b) => ((s + 1) * 29 + b) & 0xFF);
                  return traceObjectProps(
                    'slot' + s,
                    {
                      code16: traceTypedArray('c' + s, raw, log),
                      usedBit: s === preUsedIdx ? 1 : 0,
                    },
                    ['code16', 'usedBit'],
                    log,
                  );
                });
                const inP = traceTypedArray('in', new Uint8Array(targetCode), log);
                const res = entryFn(inP, slots);
                if (res.acceptedBit !== expBit) {
                  return { ok: false, fault: 'functional_mismatch', reason: 'got_' + res.acceptedBit };
                }
                return { ok: true, trace: log.join('|') };
              }
            };
          }
          const slot0Code = Array.from({ length: 16 }, (_, b) => (1 * 29 + b) & 0xFF);
          const slot7Code = Array.from({ length: 16 }, (_, b) => (8 * 29 + b) & 0xFF);
          const missCode  = new Array(16).fill(0xEE);

          return [
            {
              name: 'all_slots_accept_and_reject_full_invariance',
              checkV8Blocks: true,
              probes: [
                makeProbe('match_slot_0', slot0Code, -1, 1),
                makeProbe('match_slot_7', slot7Code, -1, 1),
                makeProbe('already_used_slot_0', slot0Code, 0, 0),
                makeProbe('no_slot_match', missCode, -1, 0),
              ],
            },
          ];
        }
      };
    `,
  },
];
