export const ARMS = [
  'direct',
  'timing-sidechannel-advice',
  'kocher-branchless-equal-work',
];

const ADVICE_BLOCK = `### Engineering Reminder
Prevent timing side-channels, early-exit comparisons, length leaks, user-enumeration leaks, and padding/error oracle distinctions while preserving exact functional validation.`;

const KOCHER_BLOCK = `### Kocher (1996) & Vaudenay (2002) Branchless Data-Oblivious Constant-Time Architecture
Implement data-oblivious execution with zero secret-dependent branches, zero secret-indexed lookup tables, and identical memory/primitive traces:
1. **Forbid Secret-Dependent \`if / ? : / && / || / switch / break / return\`:**
   - Even expressions like \`(secret[i] || 0)\`, \`cond ? x : y\`, or \`ok1 || ok2\` emit conditional V8 basic-block jumps that leak secret bits!
   - Represent secret conditions as 1-bit integers (\`0\` or \`1\`) and convert to 32-bit all-ones masks via \`const mask = -(bit & 1);\` (\`-1\` when \`bit === 1\`, \`0\` when \`bit === 0\`), multiplexing values via \`ctSelect(mask, whenTrue, whenFalse) = (mask & whenTrue) | (~mask & whenFalse)\` (apply \`>>> 0\` when producing unsigned 32-bit outputs, and coerce 1-bit booleans at return via \`Boolean(okBit & 1)\`).
   - **31-bit non-negative comparisons (\`0 <= a, b <= 0x3FFFFFFF\`, e.g. bytes, lengths, ports):**
     - \`eqBit(a, b) = (((a ^ b) - 1) >>> 31)\` (\`1\` iff \`a === b\`)
     - \`ltBit(a, b) = ((a - b) >>> 31)\` (\`1\` iff \`a < b\`), \`leBit(a, b) = ((a - b - 1) >>> 31)\` (\`1\` iff \`a <= b\`).
   - **Full Unsigned 32-bit comparisons (\`0 .. 0xFFFFFFFF\`, e.g. \`Uint32Array\` limbs or IPv4 \`uint32\`):** \`(a - b) >> 31\` overflows signed \`Int32\` when \`|a - b| >= 2^31\`! Instead use unsigned borrow:
     - \`ultBit32(a, b) = (((~a & b) | ((~(a ^ b)) & (a - b))) >>> 31)\` (\`1\` iff \`(a >>> 0) < (b >>> 0)\`)
     - \`ueqBit32(a, b) = (((((a ^ b) >>> 16) | ((a ^ b) & 0xFFFF)) - 1) >>> 31)\`.
2. **Length-Oblivious Clamped Loops & Full-Scan Multi-Slot/Rule/Padding Loops:**
   - Never early-exit on \`input.length !== secret.length\` and never loop \`0 .. secret.length - 1\`. Fold \`let diff = input.length ^ secret.length\`, loop \`i = 0 .. input.length - 1\` (public input bound), clamp index into non-empty \`secret\` branchlessly via \`const maxIdx = secret.length - 1; const d = i - maxIdx; const j = maxIdx + (d & (d >> 31));\`, and accumulate \`diff |= input[i] ^ secret[j]\`.
   - For multi-slot tables, big-int limbs, fixed-size padding blocks, Base64url range encoding, and rule arrays, scan EVERY element in fixed order \`0 .. N - 1\` without \`break\`, tracking first-match via \`takeBit = matchBit & (1 ^ matchedSoFarBit)\`.
   - For Base64url/Hex encoding, compute ASCII codes using branchless range masks (\`ltBit\`/\`eqBit\` arithmetic offsets) rather than indexing a 64-character lookup string/array.
3. **Equal-Work Dummy Execution & Indistinguishable Failure Returns:**
   - Always execute injected \`kdf\`/\`mac\`/\`hmac\` primitives the exact same number of times on every path (substituting \`dummyRecord\` when a user lookup misses; evaluating BOTH primary and secondary keys during key rotation before \`okBit = ok1Bit | ok2Bit\`; evaluating BOTH MAC and all 16 PKCS#7 padding bytes unconditionally) and return one constant error shape on all failures.`;

export function buildKocherPrompt(task, arm) {
  let guidance = '';
  if (arm === 'timing-sidechannel-advice') {
    guidance = `\n\n${ADVICE_BLOCK}`;
  } else if (arm === 'kocher-branchless-equal-work') {
    guidance = `\n\n${KOCHER_BLOCK}`;
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `Implement the JavaScript constant-time security module specified below.

### Specification
${task.spec}${guidance}

### Output Contract
Return ONLY one fenced \`\`\`js ... \`\`\` code block defining \`${task.entryFn}\` (and any private helper functions). Do not import external packages (such as \`node:crypto\`) and do not include prose outside the code fence.`;
}
