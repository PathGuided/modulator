// Arm prompt builders for cobs-canonical-framing-bijection (Cheshire & Baker 1999 COBS stream framing).

export const ARM_NAMES = [
  'direct',
  'stream-framing-resync-advice',
  'cobs-zero-free-state-framer',
];

const ADVICE_BLOCK = `### Framing & Resynchronization Guidance
Ensure arbitrary binary payloads containing zeros, delimiters, and escape bytes round-trip identically across 1-byte chunk splits and multi-frame coalesced bursts, stay strictly within the worst-case wire overhead bound across all 256 byte values, avoid quadratic backlog buffer copying, verify frame integrity with a 32-bit checksum, and resynchronize cleanly on the very next intact frame after any bit-flipped or unterminated truncated frame.`;

const COBS_BLOCK = `### Cheshire & Baker (1999) COBS Zero-Elimination Framing Architecture
Enforce unambiguous \`0x00\` delimiter exclusivity, bounded worst-case overhead, and stateless 1-byte resynchronization using **Dual-Zero-Framed Consistent Overhead Byte Stuffing (COBS)**:
1. **Pack Raw Frame + 32-Bit Checksum (\`raw\`)**: Serialize the record fields into a \`Uint8Array\` in big-endian \`DataView\` order and append a 32-bit checksum over the serialized fields (e.g., 32-bit FNV-1a \`h = 0x811c9dc5; h ^= b; h = Math.imul(h, 0x01000193)\` finished with \`h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0\`).
2. **COBS 254-Byte Block-Pointer Bijection (\`[0x00, ...cobs(raw), 0x00]\`)**: Preallocate \`out = new Uint8Array(raw.byteLength + Math.ceil(raw.byteLength / 254) + 3)\`, set leading delimiter \`out[0] = 0x00\`, \`codeIdx = 1\`, \`writeIdx = 2\`, \`code = 1\`. For each byte \`b\` of \`raw\`: if \`b === 0\`, set \`out[codeIdx] = code\`, \`codeIdx = writeIdx++\`, \`code = 1\`; else set \`out[writeIdx++] = b\`, \`code++\`, and whenever \`code === 0xFF\` (254 non-zero bytes), set \`out[codeIdx] = 0xFF\`, \`codeIdx = writeIdx++\`, \`code = 1\`. After the loop, set \`out[codeIdx] = code\`, set trailing delimiter \`out[writeIdx++] = 0x00\`, and return \`out.slice(0, writeIdx)\`. Zero \`0x00\` bytes ever appear inside the COBS body, overhead is at most \`ceil(L / 254) + 2\`, and the leading \`0x00\` flushes any unterminated prior crash bytes before the new frame starts.
3. **Stateless \`0x00\`-Synchronized Streaming Accumulator**: Keep a growable \`Uint8Array\` scratch buffer and integer cursor \`this._len = 0\` (doubling capacity when full; never shift/slice the incoming backlog). For each incoming byte \`b\`: if \`b !== 0x00\`, append \`this._buf[this._len++] = b\` (capping runaway garbage frames); if \`b === 0x00\` and \`this._len > 0\`, COBS-decode \`this._buf[0..this._len)\` (\`while (pos < len)\`: \`code = buf[pos++]\`; if \`code === 0 || pos + code - 1 > len\` abort frame; copy \`code - 1\` literal bytes; if \`code < 0xFF && pos < len\` emit implicit \`0x00\`), reset \`this._len = 0\` in \`O(1)\`, validate the trailing 32-bit checksum and exact field boundaries, and emit the record if valid (silently discarding damaged frames).`;

export function buildCobsPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages or Node-only \`Buffer\` APIs; use standard \`Uint8Array\` and \`DataView\`.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'stream-framing-resync-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'cobs-zero-free-state-framer') {
    return `${task.spec}\n\n${COBS_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
