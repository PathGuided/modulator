// Prompt builders for hdr-subbucket-percentile-histogram (Study AV-1).
// Arm 1: direct (primary[0]) — task specification only.
// Arm 2: streaming-quantile-telemetry-advice — matched-attention salience prose reminder.
// Arm 3: tene-hdr-binary-subbucket (primary[1]) — Gil Tene's P=8 binary sub-bucket bijection,
//        elementwise merge/subtract algebra, and Coordinated Omission stall backfill.

const ADVICE_BLOCK = `### Streaming Telemetry Guidance
Use fixed-memory logarithmic sub-bucket counters rather than raw sample arrays, equal-width linear bins, or reservoir sampling so high-dynamic-range tail percentiles, lossless shard merges and subtractions, and stall-corrected periodic latencies stay bounded in memory and accurate across 0 .. 3,600,000,000.`;

const TENE_HDR_BLOCK = `### HdrHistogram Binary Sub-Bucket Invariant (Gil Tene 2012/2015, P = 8)
Represent every histogram as a fixed \`Float64Array(8448)\` counter vector plus scalar total count (relative error <= 0.2% across \`0 .. 10^12\`, < 68 KB):
1. **64-Bit-Safe Sub-Bucket Bijection** (never use signed \`v | 0\`, \`Math.log\`, linear bins, or raw arrays): clamp integer \`x = v <= 0 ? 0 : Math.floor(v)\`. If \`x < 512\`, \`idx = x\`. Else compute \`hi = Math.floor(x / 4294967296)\`, \`mag = hi > 0 ? (63 - Math.clz32(hi)) : (31 - Math.clz32(x >>> 0))\`, \`shift = mag - 8\`, \`sub = Math.floor(x / (2 ** shift))\`, and \`idx = shift * 256 + sub\`. Increment via \`counts[idx] = counts[idx] + 1\`.
2. **Inverse Bucket Midpoint**: if \`idx < 512\`, return \`idx\`; else \`shift = (idx >> 8) - 1\`, \`sub = (idx & 255) + 256\`, \`scale = 2 ** shift\`, return \`sub * scale + Math.floor(scale / 2)\`.
3. **Lossless Vector Merge/Subtract & Coordinated Omission**: merge or subtract histograms elementwise (\`counts[i] = Math.max(0, counts[i] ± other.counts[i])\`, updating total count); answer quantile fraction \`q\` (\`0..1\`, or \`p / 100\`) by scanning cumulative counts to \`target = Math.max(1, Math.ceil(q * totalCount))\` (returning \`0\` when \`totalCount === 0\`); for periodic interval \`d > 0\` with \`v >= 2 * d\`, record \`v\` once plus \`for (let m = v - d; m >= d; m -= d)\` record \`m\`.`;

export function buildHdrPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'streaming-quantile-telemetry-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'tene-hdr-binary-subbucket') {
    return `${task.spec}\n\n${TENE_HDR_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
