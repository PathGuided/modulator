import { readFileSync } from 'node:fs';
import { evaluateSketchCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const PROBABILISTIC_FILTER_ADVICE =
  'Balance false-positive rates, memory limits, deletions/expiration, and backing-store verification carefully so results stay exact while minimizing expensive backing-store reads.';

export const KIRSCH_ONE_SIDED_POLARITY_SHIELD_RULE = [
  'Structure memory-bounded probabilistic shielding using One-Sided Error Polarity & Kirsch-Mitzenmacher TypedArray Sketches (Bloom 1970; Cormode & Muthukrishnan 2005; Kirsch & Mitzenmacher 2006):',
  '1. **Kirsch-Mitzenmacher Independent 32-Bit Double Hashing & Full-Buffer Serialization:** Hash strings with two independent 32-bit FNV-1a / Murmur-mix accumulators `h1` and odd `h2 = (rawH2 | 1) >>> 0` so probe indices `idx_i = ((h1 + Math.imul(i, h2)) >>> 0) % M` (`k = 5`) are decorrelated without correlated `h * (i + 1)` collisions. Store ALL sketch state (including any epoch header) inside a single `Uint8Array(byteSize)` (`byteSize <= maxSketchBytes`), copying `raw.set(initialSketch)` on startup when `initialSketch` is provided and returning `new Uint8Array(raw)` from `exportSketch()` (never rely on unserialized closure `Set`/`Map` state).',
  '2. **Mutation- & Window-Safe One-Sided Sketch Backing:**',
  '   - *Set membership with dynamic deletes:* Use a **Counting Bloom Filter** (`Uint16Array(raw.buffer)` with `M = Math.floor(maxSketchBytes / 2)` 16-bit saturating counters, `k = 5`). Increment counters ONLY when the backing store confirms a key transitioned from absent to present, and decrement counters (`if (c > 0 && c < 0xffff) c--`) ONLY when the backing store confirms the deleted key actually existed (never clear 1-bit flags and never decrement on non-existent deletes!).',
  '   - *Frequency / volume threshold doorkeepers:* Use a **4-Row Count-Min Sketch** (`Uint32Array(raw.buffer)` with `rows = 4`, `cols = Math.floor(maxSketchBytes / 16)`), updating `table[r * cols + col_r] += delta`, subtracting ONLY the exact `removedAmount` returned by the backing store on purge/evict, and querying `est = min_{r=0..3} table[r * cols + col_r]` (guaranteeing `est(x) >= trueTotal(x)`).',
  '   - *Sliding time windows `[now - W, now]`:* Partition `raw` into a 32-byte `Float64Array(raw.buffer, 0, 4)` header storing `slotEpoch[0..3]` (initialized to `-1`) plus `4` rotating sub-epoch bitsets of `subSpan = Math.max(1, Math.ceil(W / 3))` (`slot = epoch % 4`; zero a slot\'s bytes whenever `slotEpoch[slot] !== epoch`), and report `mightContainActive` if ANY slot with `slotEpoch[s]` in `[Math.floor(Math.max(0, now - W) / subSpan), Math.floor(now / subSpan)]` has all `k = 5` bits set (never wipe a single Bloom filter at window boundaries!).',
  '3. **Strict One-Sided Polarity Routing:** Treat `sketch === NEGATIVE` (or `cms.estimate < threshold`) as **guaranteed absent/below-threshold** and return immediately with **zero** backing-store reads; treat `sketch === POSITIVE` (or `cms.estimate >= threshold`) strictly as an **uncertain candidate** and ALWAYS confirm against the authoritative backing store before returning a positive match, rejecting/blocking a request, or mutating state.',
].join('\n');

export function buildBloomSketchPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'probabilistic-filter-advice') {
    lines.push('', '### Filter Guidance', PROBABILISTIC_FILTER_ADVICE);
  } else if (arm === 'kirsch-one-sided-polarity-shield') {
    lines.push('', '### One-Sided Polarity & Sketch Architecture', KIRSCH_ONE_SIDED_POLARITY_SHIELD_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeBloomSketchSubmission(task, code) {
  return evaluateSketchCandidate(code, task.fnName, task, 500);
}

export function readTrialJson(name, trialId = 'one-sided-error-polarity-and-shielding') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
