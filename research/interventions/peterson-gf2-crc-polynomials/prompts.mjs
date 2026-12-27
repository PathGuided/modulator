export const ARMS = [
  'direct',
  'error-detection-integrity-advice',
  'peterson-gf2-unsigned-division',
];

const ADVICE_BLOCK = `### Engineering Reminder
Ensure bit ordering, unsigned 32-bit arithmetic, initial/final XOR masks, leading/trailing zero sensitivity, and adjacent transposition / burst-error detection satisfy every requirement accurately.`;

const PETERSON_BLOCK = `### Peterson-Brown (1961) GF(2)[x] Polynomial Division & Non-Commutative Check Architecture
Ground your implementation in exact finite-field $GF(2)[x]$ / $GF(2^m)$ and non-commutative quasigroup algebra:
1. **Strict \`GF(2)\` Carry-Free XOR & JavaScript Unsigned Coercion (\`>>> 0\`):**
   - In $GF(2)[x]$, BOTH addition and subtraction are bitwise XOR (\`^\`) — never integer \`+\` or \`-\`.
   - In JavaScript, bitwise \`^\`, \`<<\`, \`|\`, and \`&\` coerce to **signed** 32-bit \`Int32\` (making bit 31 negative) and \`1 << 32\` wraps to \`1\`. Always compute width masks safely (\`const mask = width === 32 ? 0xFFFFFFFF : ((1 << width) - 1) >>> 0\`) and coerce 32-bit digests with \`>>> 0\`.
2. **Reflected LSB-First vs. Normal MSB-First Bit-Order Alignment:**
   - **Reflected (\`refin = true\`):** reflect the normal polynomial once across \`width\` bits (\`refPoly\`), feed each byte via \`crc = (crc ^ byte) >>> 0\`, and step 8 times via \`crc = ((crc >>> 1) ^ ((crc & 1) ? refPoly : 0)) >>> 0\`. (If \`refin !== refout\`, bit-reflect the \`width\`-bit register before \`^ xorout\`).
   - **Normal (\`refin = false\`):** \`topBit = (1 << (width - 1)) >>> 0\`; feed each byte aligned to the top of the register (for \`width >= 8\`, \`crc = (crc ^ (byte << (width - 8))) >>> 0\`; for \`width < 8\` or bit-by-bit, feed MSB-first \`bit = (byte >>> (7 - b)) & 1\` into \`topBit\`), stepping \`crc = (((crc << 1) ^ ((crc & topBit) ? poly : 0)) & mask) >>> 0\`.
3. **Affine Seed/XOR Decomposition for Concatenation, Differential Patching & Rolling Windows:**
   - With non-zero \`init = I\` and \`xorout = X\`, a finalized CRC is affine-linear over $GF(2)$: \`raw(M) = CRC(M) ^ X = L(M) ^ Z(|M|)\`, where \`L\` is linear (\`init = 0, xorout = 0\`) and \`Z(len)\` is \`init = I\` shifted through \`len\` zero bytes.
   - Therefore: **\`combine(crcA, crcB, lenB)\`** strips \`X\` (\`rawA = crcA ^ X\`, \`rawB = crcB ^ X\`), shifts \`rawA\` through \`lenB\` zero bytes (using $32 \\times 32$ $GF(2)$ operator-matrix binary exponentiation in $O(\\log \\text{lenB})$ for large lengths), cancels \`Z(lenB)\` via \`^ shiftZeros(I, lenB)\`, XORs \`rawB\`, and re-applies \`^ X\`. Similarly, differential byte edits \`oldByte ^ newByte\` at distance \`d\` from the end XOR \`oldCrc\` with \`shiftZeros(crc_init0_xor0([delta]), d)\` (with \`init = 0, xorout = 0\`!).
4. **Finite-Field $GF(2^m)$ Inverses & Anti-Symmetric Transposition Checks:**
   - Never use modular arithmetic \`% 16\` or \`% 256\` for parity equations or hex check digits (composite $2^m$ has zero divisors so even weights annihilate errors!). Instead multiply in $GF(2^m)$ modulo the primitive polynomial (e.g. $GF(2^8)$ mod \`0x11D\` via \`exp\`/\`log\` tables where \`inv(a) = exp[255 - log[a]]\`; or in $GF(2^4)$ mod \`0x13\` where \`state = gf16Mul(2, state) ^ digit\` with non-zero initial \`state = 1\` catches 100% of single-char, twin \`aa -> bb\`, leading-zero, and adjacent transposition \`ab <-> ba\` errors because \`(2 ^ 1) = 3\` is invertible in $GF(16)$).`;

export function buildGf2Prompt(task, arm) {
  let guidance = '';
  if (arm === 'error-detection-integrity-advice') {
    guidance = `\n\n${ADVICE_BLOCK}`;
  } else if (arm === 'peterson-gf2-unsigned-division') {
    guidance = `\n\n${PETERSON_BLOCK}`;
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `Implement the JavaScript integrity / error-detection module specified below.

### Specification
${task.spec}${guidance}

### Output Contract
Return ONLY one fenced \`\`\`js ... \`\`\` code block defining \`${task.entryFn}\` (and any private helper functions). Do not import external packages and do not include prose outside the code fence.`;
}
