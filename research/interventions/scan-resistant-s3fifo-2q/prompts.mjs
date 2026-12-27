// Arm prompt builders for scan-resistant-s3fifo-2q (Johnson & Shasha 1994 2Q; Yang et al. SOSP 2023 S3-FIFO).

export const ARM_NAMES = [
  'direct',
  'scan-shift-cache-advice',
  'yang-s3fifo-probation-ghost',
];

const ADVICE_BLOCK = `### Cache Eviction & Capacity Guidance
Keep live cached value objects strictly within \`capacity\` at all times without retaining evicted values in shadow structures, achieve high hit rates on hot working sets, protect hot entries from being flushed by large one-time sequential scans, adapt quickly when the hot working set shifts to a new cohort of keys without permanently locking old high-frequency keys, and maintain amortized \`O(1)\` time per operation.`;

const S3FIFO_BLOCK = `### Yang et al. (SOSP 2023) S3-FIFO Three-Queue Scan & Phase-Shift Architecture
Enforce scan resistance, fast working-set phase-shift aging, strict \`<= capacity\` live-value retention, and \`O(1)\` amortized operations using **S3-FIFO**:
1. **Three Bounded FIFO Queues (\`S\`, \`M\`, and Key-Only Ghost \`G\`)**: Set \`sCap = Math.max(1, Math.floor(capacity * 0.10))\` (10% Small probationary \`Map\`) and \`mCap = capacity - sCap\` (90% Main \`Map\`), plus Ghost \`G\` (\`gCap = capacity\`, storing **canonical keys only — NEVER value objects!**). Pair each FIFO \`Map\` with a head-indexed queue \`(q = [], head = 0)\` and monotonic entry generation \`id\` (lazy-skip stale/deleted \`(key, id)\` pairs on pop, and compact \`q = q.slice(head); head = 0\` when \`head > 1024 && head * 2 >= q.length\`; never call \`Array.shift()\` or scan all entries). Encode composite keys unambiguously (e.g., \`JSON.stringify([...])\` or \`\\0\`-separated fields).
2. **Zero-Move Saturating Frequency Counter (\`0..3\`)**: On \`get\` hit (or \`put\` updating a key already in \`S\` or \`M\`), increment \`entry.freq = Math.min(3, entry.freq + 1)\` (and update \`entry.value\` on \`put\`) in place without moving queue positions. On delete/invalidation, remove matching live keys from \`S\` and \`M\`.
3. **Ghost-Guided Admission & Clock-Decay Eviction**: On \`put\` of a non-live key, first free space \`while (S.size + M.size >= capacity)\`: if \`S.size >= sCap\`, pop oldest live entry from \`S\` — if \`entry.freq > 0\`, enqueue into \`M\` with \`freq = 0\`, else drop \`entry.value\` and enqueue its **key only** into \`G\` (evicting oldest key from \`G\` when \`G.size >= capacity\`); otherwise (\`S.size < sCap\`), loop popping oldest live entry from \`M\` — if \`entry.freq > 0\`, re-enqueue at \`M\` tail with \`entry.freq - 1\`, else drop it and finish that eviction step. Finally, if \`G.has(key)\`, delete \`key\` from \`G\` and enqueue \`{ value, freq: 0 }\` directly into \`M\`; else enqueue \`{ value, freq: 0 }\` into \`S\`.`;

export function buildS3FifoPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'scan-shift-cache-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'yang-s3fifo-probation-ghost') {
    return `${task.spec}\n\n${S3FIFO_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
