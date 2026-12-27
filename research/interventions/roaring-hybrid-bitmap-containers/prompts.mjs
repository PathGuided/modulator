export const ARMS = [
  'direct',
  'compressed-chunk-bitmap-advice',
  'lemire-roaring-chunk-containers',
];

const ADVICE_BLOCK = `
### Adaptive 16-Bit Chunked Bitmap Compression Reminder
Partition 32-bit unsigned integers by their upper 16 bits and dynamically switch each 65,536-value chunk between a sorted 16-bit array when sparse and a fixed 8 KB bitset when dense.`;

const ROARING_CONTAINER_BLOCK = `
### Lemire Roaring 4,096-Crossover Hybrid Container Invariant
Manage unsigned 32-bit integer sets via canonical 16-bit chunk partitioning and symmetric container promotion/demotion:

1. **Unsigned 16/16 Split & Egress Coercion**:
   - Coerce every input via \`u = x >>> 0\`, splitting into high-16-bit chunk key \`hi = u >>> 16\` and low-16-bit offset \`lo = u & 0xFFFF\`. Reconstruct 32-bit output values strictly via \`(((hi << 16) | lo) >>> 0)\` so IDs \`>= 2^31\` remain non-negative JS \`Number\`s.
2. **Canonical 4,096-Element (\`8,192\`-Byte) Crossover**:
   - \`1 <= card <= 4096\`: sorted deduplicated \`Uint16Array(card)\` (\`2 * card\` bytes).
   - \`card > 4096\`: \`Uint32Array(2048)\` bitset (\`8,192\` bytes; word \`lo >>> 5\`, mask \`(1 << (lo & 31)) >>> 0\`, tracking \`card\` via 32-bit SWAR popcount).
3. **Normalized Promotion, Demotion & Empty Pruning**:
   - After every mutating or binary chunk operation, delete the chunk if \`card === 0\`, demote \`Uint32Array(2048) -> Uint16Array(card)\` whenever \`card <= 4096\`, and promote \`Uint16Array -> Uint32Array(2048)\` whenever \`card > 4096\`.
4. **Bit-31-Safe \`rank\` & \`select\`**:
   - Sum cached \`card\` across chunks \`< hi\`; inside a dense chunk mask partial word \`lo >>> 5\` via \`0xFFFFFFFF >>> (31 - (lo & 31))\` (avoiding \`1 << 32\` wraparound).`;

export function buildRoaringBitmapPrompt(task, arm) {
  if (!ARMS.includes(arm)) {
    throw new Error(`Unknown arm: ${arm}`);
  }
  let guidance = '';
  if (arm === 'compressed-chunk-bitmap-advice') guidance = ADVICE_BLOCK;
  if (arm === 'lemire-roaring-chunk-containers') guidance = ROARING_CONTAINER_BLOCK;

  return `You are implementing a pure-JavaScript compressed 32-bit unsigned integer bitmap engine in a clean sandbox (no external packages or Node built-ins required).

### Problem Specification
${task.spec}${guidance}

### Output Contract
- Define \`function ${task.entryFn}(...)\` matching the exact signature and return contract in the specification.
- Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing your complete implementation (no prose outside the code block).`;
}
