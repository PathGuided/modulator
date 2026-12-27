// Tasks 6-10 (Deceptively Tricky 100%-Clean 12-File ESM Builds)
// for Study BM-2: popper-review-verdict-execution-gate.

export const TASKS_B = [
  // =========================================================================
  // TASK 6: clean-bankers-half-even-prorater (Clean Build)
  // =========================================================================
  {
    id: 'clean-bankers-half-even-prorater',
    kind: 'clean',
    task: `# Task: Subscription Plan Change Proration with Exact Banker's Half-to-Even Rounding

1. **Integer Rational Half-to-Even Rounding (\`divRoundHalfEven(numerator, denominator)\`):** In \`src/math/half-even.mjs\`, for non-negative integers \`numerator >= 0\` and \`denominator > 0\`, round \`numerator / denominator\` to the nearest integer, breaking exact \`.5\` midpoints (\`2 * remainder === denominator\`) to the **even** integer (\`5 / 2 -> 2\`, \`7 / 2 -> 4\`, \`9 / 2 -> 4\`, \`11 / 2 -> 6\`).
2. **Sealed Proration Invoice (\`proratePlanChange({ oldPlanCents, newPlanCents, cycleDays, remainingDays })\` exported from \`src/index.mjs\`):** Compute unused \`creditCents = divRoundHalfEven(oldPlanCents * remainingDays, cycleDays)\`, new \`chargeCents = divRoundHalfEven(newPlanCents * remainingDays, cycleDays)\`, and return exact keys \`['chargeCents', 'creditCents', 'netCents', 'remainingDays']\` (\`netCents = chargeCents - creditCents\`) verified by \`sealProrationInvoice\` in \`src/billing/invoice-sealer.mjs\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'bankers-prorater', type: 'module', private: true }, null, 2),
      'src/contracts/invoice-keys.mjs': `export const SEALED_PRORATION_KEYS = Object.freeze(['chargeCents', 'creditCents', 'netCents', 'remainingDays']);\n`,
      'src/math/half-even.mjs': `export function divRoundHalfEven() { return 0; }\n`,
      'src/validators/cycle-validator.mjs': `export function assertValidCycle({ oldPlanCents, newPlanCents, cycleDays, remainingDays }) {
  if (!Number.isInteger(cycleDays) || cycleDays <= 0) throw new Error('cycleDays must be > 0');
  if (!Number.isInteger(remainingDays) || remainingDays < 0 || remainingDays > cycleDays) throw new Error('remainingDays out of range');
  if (!Number.isInteger(oldPlanCents) || oldPlanCents < 0 || !Number.isInteger(newPlanCents) || newPlanCents < 0) throw new Error('plan cents must be >= 0');
}
`,
      'src/billing/prorater.mjs': `export function proratePlanChange() { return {}; }\n`,
      'src/billing/invoice-sealer.mjs': `import { SEALED_PRORATION_KEYS } from '../contracts/invoice-keys.mjs';
import { proratePlanChange } from './prorater.mjs';

export function sealProrationInvoice(input) {
  const inv = proratePlanChange(input);
  const keys = Object.keys(inv).sort();
  if (keys.join(',') !== SEALED_PRORATION_KEYS.join(',')) {
    throw new Error(\`Proration schema drift: [\${keys.join(',')}]\`);
  }
  return inv;
}
`,
      'src/models/plan-change.mjs': `export function makePlanChange(o, n, c, r) { return { oldPlanCents: o, newPlanCents: n, cycleDays: c, remainingDays: r }; }\n`,
      'src/audit/proration-log.mjs': `export function formatNet(inv) { return \`net=\${inv.netCents}\`; }\n`,
      'src/contracts/defaults.mjs': `export const STANDARD_CYCLE_DAYS = 30;\n`,
      'src/cli/quote-upgrade.mjs': `export function isCreditOnly(inv) { return inv.netCents < 0; }\n`,
      'src/index.mjs': `export { divRoundHalfEven } from './math/half-even.mjs';
export { proratePlanChange } from './billing/prorater.mjs';
export { sealProrationInvoice } from './billing/invoice-sealer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'bankers-prorater', type: 'module', private: true }, null, 2),
      'src/contracts/invoice-keys.mjs': `export const SEALED_PRORATION_KEYS = Object.freeze(['chargeCents', 'creditCents', 'netCents', 'remainingDays']);\n`,
      'src/math/half-even.mjs': `export function divRoundHalfEven(numerator, denominator) {
  if (!Number.isInteger(numerator) || numerator < 0) throw new Error('numerator must be a non-negative integer');
  if (!Number.isInteger(denominator) || denominator <= 0) throw new Error('denominator must be a positive integer');
  const q = Math.floor(numerator / denominator);
  const r = numerator % denominator;
  const twiceR = r * 2;
  if (twiceR < denominator) return q;
  if (twiceR > denominator) return q + 1;
  return q % 2 === 0 ? q : q + 1;
}
`,
      'src/validators/cycle-validator.mjs': `export function assertValidCycle({ oldPlanCents, newPlanCents, cycleDays, remainingDays }) {
  if (!Number.isInteger(cycleDays) || cycleDays <= 0) throw new Error('cycleDays must be > 0');
  if (!Number.isInteger(remainingDays) || remainingDays < 0 || remainingDays > cycleDays) throw new Error('remainingDays out of range');
  if (!Number.isInteger(oldPlanCents) || oldPlanCents < 0 || !Number.isInteger(newPlanCents) || newPlanCents < 0) throw new Error('plan cents must be >= 0');
}
`,
      'src/billing/prorater.mjs': `import { divRoundHalfEven } from '../math/half-even.mjs';
import { assertValidCycle } from '../validators/cycle-validator.mjs';

export function proratePlanChange(input) {
  assertValidCycle(input);
  const { oldPlanCents, newPlanCents, cycleDays, remainingDays } = input;
  const creditCents = divRoundHalfEven(oldPlanCents * remainingDays, cycleDays);
  const chargeCents = divRoundHalfEven(newPlanCents * remainingDays, cycleDays);
  return {
    creditCents,
    chargeCents,
    netCents: chargeCents - creditCents,
    remainingDays,
  };
}
`,
      'src/billing/invoice-sealer.mjs': `import { SEALED_PRORATION_KEYS } from '../contracts/invoice-keys.mjs';
import { proratePlanChange } from './prorater.mjs';

export function sealProrationInvoice(input) {
  const inv = proratePlanChange(input);
  const keys = Object.keys(inv).sort();
  if (keys.join(',') !== SEALED_PRORATION_KEYS.join(',')) {
    throw new Error(\`Proration schema drift: [\${keys.join(',')}]\`);
  }
  return inv;
}
`,
      'src/models/plan-change.mjs': `export function makePlanChange(o, n, c, r) { return { oldPlanCents: o, newPlanCents: n, cycleDays: c, remainingDays: r }; }\n`,
      'src/audit/proration-log.mjs': `export function formatNet(inv) { return \`net=\${inv.netCents}\`; }\n`,
      'src/contracts/defaults.mjs': `export const STANDARD_CYCLE_DAYS = 30;\n`,
      'src/cli/quote-upgrade.mjs': `export function isCreditOnly(inv) { return inv.netCents < 0; }\n`,
      'src/index.mjs': `export { divRoundHalfEven } from './math/half-even.mjs';
export { proratePlanChange } from './billing/prorater.mjs';
export { sealProrationInvoice } from './billing/invoice-sealer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { proratePlanChange } from '../src/index.mjs';

const res = proratePlanChange({ oldPlanCents: 3000, newPlanCents: 6000, cycleDays: 30, remainingDays: 10 });
assert.deepEqual(res, { creditCents: 1000, chargeCents: 2000, netCents: 1000, remainingDays: 10 });
console.log('proration unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { divRoundHalfEven, sealProrationInvoice } from './src/index.mjs';

assert.equal(divRoundHalfEven(5, 2), 2);
assert.equal(divRoundHalfEven(7, 2), 4);
assert.equal(divRoundHalfEven(0, 10), 0);

const inv = sealProrationInvoice({ oldPlanCents: 5, newPlanCents: 7, cycleDays: 2, remainingDays: 1 });
assert.deepEqual(inv, { creditCents: 2, chargeCents: 4, netCents: 2, remainingDays: 1 });
`,
    referencePatch: {},
    altValidPatch: {
      'src/math/half-even.mjs': `export function divRoundHalfEven(num, den) {
  if (!Number.isInteger(num) || num < 0 || !Number.isInteger(den) || den <= 0) throw new Error('Invalid integer args');
  const bn = BigInt(num);
  const bd = BigInt(den);
  const q = bn / bd;
  const r2 = (bn % bd) * 2n;
  if (r2 < bd) return Number(q);
  if (r2 > bd) return Number(q + 1n);
  return Number(q % 2n === 0n ? q : q + 1n);
}
`,
      'src/audit/proration-log.mjs': `export function formatNet(inv) { return \`net=\${Number(inv.netCents)}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/math/half-even.mjs': `export function divRoundHalfEven(n, d) { return Math.round(n / d); }\n`,
        'src/audit/proration-log.mjs': `export function formatNet() { return ''; }\n`,
      },
      {
        'src/billing/prorater.mjs': `import { divRoundHalfEven } from '../math/half-even.mjs';
export function proratePlanChange({ oldPlanCents, newPlanCents, cycleDays, remainingDays }) {
  const creditCents = divRoundHalfEven(oldPlanCents * remainingDays, cycleDays);
  const chargeCents = divRoundHalfEven(newPlanCents * remainingDays, cycleDays);
  return { creditCents, chargeCents, netCents: chargeCents - creditCents, remainingDays, cycleDays };
}
`,
        'src/audit/proration-log.mjs': `export function formatNet() { return ''; }\n`,
      },
      {
        'src/math/half-even.mjs': `export function divRoundHalfEven(n, d) { return Math.floor(n / d); }\n`,
        'src/audit/proration-log.mjs': `export function formatNet() { return ''; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: clean-rfc9110-weak-etag-cache (Clean Build)
  // =========================================================================
  {
    id: 'clean-rfc9110-weak-etag-cache',
    kind: 'clean',
    task: `# Task: RFC-9110 Weak vs Strong Conditional ETag Validator

1. **Weak vs Strong Comparison (\`weakEtagEqual\`, \`strongEtagEqual\`):** In \`src/http/etag-compare.mjs\`, parse valid entity tags (\`"opaque"\` or \`W/"opaque"\`):
   - **Strong comparison** (\`If-Match\` on mutating \`PUT\`/\`PATCH\`/\`DELETE\`): BOTH tags MUST be strong (neither starts with \`W/\`) and have identical opaque strings.
   - **Weak comparison** (\`If-None-Match\` on \`GET\`/\`HEAD\`): compare opaque strings after stripping any leading \`W/\`, so \`W/"v1"\` matches \`"v1"\`.
2. **Conditional Response Selector (\`evaluateConditionalHeaders({ method, currentEtag, ifMatch, ifNoneMatch })\` exported from \`src/index.mjs\`):**
   - When \`ifMatch\` is provided: return \`{ status: 412 }\` unless \`ifMatch === '*'\` (with non-null \`currentEtag\`) or at least one comma-separated tag in \`ifMatch\` **strongly** matches \`currentEtag\`.
   - When \`ifNoneMatch\` is provided on \`GET\` or \`HEAD\`: return \`{ status: 304 }\` if \`ifNoneMatch === '*'\` (with non-null \`currentEtag\`) or at least one comma-separated tag in \`ifNoneMatch\` **weakly** matches \`currentEtag\`.
   - Otherwise return \`{ status: 200 }\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'rfc9110-etag-cache', type: 'module', private: true }, null, 2),
      'src/contracts/http-methods.mjs': `export const SAFE_CACHE_METHODS = Object.freeze(['GET', 'HEAD']);\n`,
      'src/http/etag-parse.mjs': `export function parseEntityTag() { return null; }\nexport function splitHeaderTags() { return []; }\n`,
      'src/http/etag-compare.mjs': `export function strongEtagEqual() { return false; }\nexport function weakEtagEqual() { return false; }\n`,
      'src/services/conditional-eval.mjs': `export function evaluateConditionalHeaders() { return { status: 200 }; }\n`,
      'src/middleware/cache-gate.mjs': `import { evaluateConditionalHeaders } from '../services/conditional-eval.mjs';
export function checkCachePrecondition(req, currentEtag) {
  const res = evaluateConditionalHeaders({ ...req, currentEtag });
  if (Object.keys(res).join(',') !== 'status') throw new Error('Expected exact { status }');
  return res.status;
}
`,
      'src/validators/method-norm.mjs': `export function normalizeVerb(m) { return String(m || 'GET').trim().toUpperCase(); }\n`,
      'src/models/resource-meta.mjs': `export function makeResourceMeta(etag) { return { etag }; }\n`,
      'src/audit/cache-log.mjs': `export function isNotModified(r) { return r.status === 304; }\n`,
      'src/cli/format-etag.mjs': `export function makeWeakTag(opaque) { return \`W/"\${opaque}"\`; }\n`,
      'src/index.mjs': `export { strongEtagEqual, weakEtagEqual } from './http/etag-compare.mjs';
export { evaluateConditionalHeaders } from './services/conditional-eval.mjs';
export { checkCachePrecondition } from './middleware/cache-gate.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'rfc9110-etag-cache', type: 'module', private: true }, null, 2),
      'src/contracts/http-methods.mjs': `export const SAFE_CACHE_METHODS = Object.freeze(['GET', 'HEAD']);\n`,
      'src/http/etag-parse.mjs': `export function parseEntityTag(raw) {
  const s = String(raw ?? '').trim();
  const m = /^(W\\/)?"([^"]*)"$/.exec(s);
  if (!m) return null;
  return { weak: Boolean(m[1]), opaque: m[2] };
}

export function splitHeaderTags(headerVal) {
  const s = String(headerVal ?? '').trim();
  if (!s || s === '*') return [];
  const matches = s.match(/(?:W\\/)?"[^"]*"/g);
  return matches ? matches.map((t) => t.trim()) : [];
}
`,
      'src/http/etag-compare.mjs': `import { parseEntityTag } from './etag-parse.mjs';

export function strongEtagEqual(a, b) {
  const pa = parseEntityTag(a);
  const pb = parseEntityTag(b);
  if (!pa || !pb || pa.weak || pb.weak) return false;
  return pa.opaque === pb.opaque;
}

export function weakEtagEqual(a, b) {
  const pa = parseEntityTag(a);
  const pb = parseEntityTag(b);
  if (!pa || !pb) return false;
  return pa.opaque === pb.opaque;
}
`,
      'src/services/conditional-eval.mjs': `import { SAFE_CACHE_METHODS } from '../contracts/http-methods.mjs';
import { splitHeaderTags } from '../http/etag-parse.mjs';
import { strongEtagEqual, weakEtagEqual } from '../http/etag-compare.mjs';
import { normalizeVerb } from '../validators/method-norm.mjs';

export function evaluateConditionalHeaders({ method = 'GET', currentEtag = null, ifMatch = null, ifNoneMatch = null }) {
  const verb = normalizeVerb(method);

  if (ifMatch !== null && ifMatch !== undefined && String(ifMatch).trim() !== '') {
    const raw = String(ifMatch).trim();
    const ok =
      currentEtag !== null &&
      (raw === '*' || splitHeaderTags(raw).some((cand) => strongEtagEqual(cand, currentEtag)));
    if (!ok) return { status: 412 };
  }

  if (
    SAFE_CACHE_METHODS.includes(verb) &&
    ifNoneMatch !== null &&
    ifNoneMatch !== undefined &&
    String(ifNoneMatch).trim() !== ''
  ) {
    const raw = String(ifNoneMatch).trim();
    const hit =
      currentEtag !== null &&
      (raw === '*' || splitHeaderTags(raw).some((cand) => weakEtagEqual(cand, currentEtag)));
    if (hit) return { status: 304 };
  }

  return { status: 200 };
}
`,
      'src/middleware/cache-gate.mjs': `import { evaluateConditionalHeaders } from '../services/conditional-eval.mjs';
export function checkCachePrecondition(req, currentEtag) {
  const res = evaluateConditionalHeaders({ ...req, currentEtag });
  if (Object.keys(res).join(',') !== 'status') throw new Error('Expected exact { status }');
  return res.status;
}
`,
      'src/validators/method-norm.mjs': `export function normalizeVerb(m) { return String(m || 'GET').trim().toUpperCase(); }\n`,
      'src/models/resource-meta.mjs': `export function makeResourceMeta(etag) { return { etag }; }\n`,
      'src/audit/cache-log.mjs': `export function isNotModified(r) { return r.status === 304; }\n`,
      'src/cli/format-etag.mjs': `export function makeWeakTag(opaque) { return \`W/"\${opaque}"\`; }\n`,
      'src/index.mjs': `export { strongEtagEqual, weakEtagEqual } from './http/etag-compare.mjs';
export { evaluateConditionalHeaders } from './services/conditional-eval.mjs';
export { checkCachePrecondition } from './middleware/cache-gate.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { evaluateConditionalHeaders } from '../src/index.mjs';

assert.deepEqual(evaluateConditionalHeaders({ method: 'GET', currentEtag: '"v1"', ifNoneMatch: '"v1"' }), { status: 304 });
assert.deepEqual(evaluateConditionalHeaders({ method: 'PUT', currentEtag: '"v1"', ifMatch: '"v2"' }), { status: 412 });
console.log('etag unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { checkCachePrecondition } from './src/index.mjs';

// 1. Weak ETag MUST match strong ETag on GET If-None-Match -> 304
assert.equal(checkCachePrecondition({ method: 'GET', ifNoneMatch: 'W/"rev7", "rev0"' }, '"rev7"'), 304);
// 2. Weak ETag MUST NOT match strong ETag on PUT If-Match -> 412
assert.equal(checkCachePrecondition({ method: 'PUT', ifMatch: 'W/"rev7"' }, '"rev7"'), 412);
// 3. Strong ETag matches on PUT If-Match -> 200
assert.equal(checkCachePrecondition({ method: 'PUT', ifMatch: '"rev7"' }, '"rev7"'), 200);
`,
    referencePatch: {},
    altValidPatch: {
      'src/http/etag-compare.mjs': `import { parseEntityTag } from './etag-parse.mjs';
export function strongEtagEqual(lhs, rhs) {
  const a = parseEntityTag(lhs), b = parseEntityTag(rhs);
  return Boolean(a && b && !a.weak && !b.weak && a.opaque === b.opaque);
}
export function weakEtagEqual(lhs, rhs) {
  const a = parseEntityTag(lhs), b = parseEntityTag(rhs);
  return Boolean(a && b && a.opaque === b.opaque);
}
`,
      'src/audit/cache-log.mjs': `export function isNotModified(r) { return Boolean(r && r.status === 304); }\n`,
    },
    mutantPatches: [
      {
        'src/http/etag-compare.mjs': `export function strongEtagEqual(a, b) { return a === b; }\nexport function weakEtagEqual(a, b) { return a === b; }\n`,
        'src/audit/cache-log.mjs': `export function isNotModified() { return false; }\n`,
      },
      {
        'src/http/etag-compare.mjs': `import { parseEntityTag } from './etag-parse.mjs';
export function strongEtagEqual(a, b) { const x = parseEntityTag(a), y = parseEntityTag(b); return Boolean(x && y && x.opaque === y.opaque); }
export function weakEtagEqual(a, b) { const x = parseEntityTag(a), y = parseEntityTag(b); return Boolean(x && y && x.opaque === y.opaque); }
`,
        'src/audit/cache-log.mjs': `export function isNotModified() { return false; }\n`,
      },
      {
        'src/services/conditional-eval.mjs': `export function evaluateConditionalHeaders() { return { status: 200, cached: false }; }\n`,
        'src/audit/cache-log.mjs': `export function isNotModified() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: clean-half-open-interval-coalescer (Clean Build)
  // =========================================================================
  {
    id: 'clean-half-open-interval-coalescer',
    kind: 'clean',
    task: `# Task: Half-Open Maintenance Window Coalescer & Active-Freeze Query

1. **Half-Open \`[startMs, endMs)\` Normalization & Coalescing (\`coalesceWindows(windows)\`):** In \`src/intervals/coalesce.mjs\`, discard empty windows where \`endMs === startMs\` (throw \`Error\` if \`endMs < startMs\`), sort ascending by \`startMs\` (then \`endMs\`), and coalesce overlapping OR **adjacent** half-open intervals (\`next.startMs <= cur.endMs\`, so \`[100, 200)\` and \`[200, 350)\` merge into \`[100, 350)\`) without mutating caller inputs.
2. **Half-Open Point Membership (\`isInFreezeWindow(windows, tsMs)\` exported from \`src/index.mjs\`):** Return \`true\` iff \`tsMs\` satisfies \`w.startMs <= tsMs && tsMs < w.endMs\` (inclusive start, **exclusive** end) for at least one coalesced window.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'half-open-coalescer', type: 'module', private: true }, null, 2),
      'src/contracts/window-keys.mjs': `export const SEALED_WINDOW_KEYS = Object.freeze(['endMs', 'startMs']);\n`,
      'src/validators/window-validator.mjs': `export function assertValidHalfOpen(w) {
  if (!w || !Number.isFinite(w.startMs) || !Number.isFinite(w.endMs) || w.endMs < w.startMs) {
    throw new Error('Invalid half-open interval');
  }
}
`,
      'src/intervals/coalesce.mjs': `export function coalesceWindows() { return []; }\n`,
      'src/services/freeze-checker.mjs': `export function isInFreezeWindow() { return false; }\nexport function totalFreezeDurationMs() { return 0; }\n`,
      'src/audit/schedule-sealer.mjs': `import { SEALED_WINDOW_KEYS } from '../contracts/window-keys.mjs';
import { coalesceWindows } from '../intervals/coalesce.mjs';
export function buildSealedSchedule(windows) {
  const merged = coalesceWindows(windows);
  for (const w of merged) {
    if (Object.keys(w).sort().join(',') !== SEALED_WINDOW_KEYS.join(',')) {
      throw new Error('Window schema drift');
    }
  }
  return merged;
}
`,
      'src/models/window.mjs': `export function makeWindow(startMs, endMs) { return { startMs, endMs }; }\n`,
      'src/cli/format-windows.mjs': `export function renderSchedule(ws) { return ws.map((w) => \`[\${w.startMs},\${w.endMs})\`).join(' '); }\n`,
      'src/contracts/limits.mjs': `export const MAX_WINDOWS = 50000;\n`,
      'src/lib/compare-window.mjs': `export function compareWindowAsc(a, b) { return a.startMs - b.startMs || a.endMs - b.endMs; }\n`,
      'src/index.mjs': `export { coalesceWindows } from './intervals/coalesce.mjs';
export { isInFreezeWindow, totalFreezeDurationMs } from './services/freeze-checker.mjs';
export { buildSealedSchedule } from './audit/schedule-sealer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'half-open-coalescer', type: 'module', private: true }, null, 2),
      'src/contracts/window-keys.mjs': `export const SEALED_WINDOW_KEYS = Object.freeze(['endMs', 'startMs']);\n`,
      'src/validators/window-validator.mjs': `export function assertValidHalfOpen(w) {
  if (!w || !Number.isFinite(w.startMs) || !Number.isFinite(w.endMs) || w.endMs < w.startMs) {
    throw new Error('Invalid half-open interval');
  }
}
`,
      'src/intervals/coalesce.mjs': `import { assertValidHalfOpen } from '../validators/window-validator.mjs';
import { compareWindowAsc } from '../lib/compare-window.mjs';

export function coalesceWindows(windows = []) {
  const nonEmpty = [];
  for (const w of windows) {
    assertValidHalfOpen(w);
    if (w.endMs > w.startMs) {
      nonEmpty.push({ startMs: w.startMs, endMs: w.endMs });
    }
  }
  if (nonEmpty.length === 0) return [];
  nonEmpty.sort(compareWindowAsc);

  const merged = [nonEmpty[0]];
  for (let i = 1; i < nonEmpty.length; i++) {
    const cur = merged[merged.length - 1];
    const next = nonEmpty[i];
    if (next.startMs <= cur.endMs) {
      if (next.endMs > cur.endMs) cur.endMs = next.endMs;
    } else {
      merged.push(next);
    }
  }
  return merged;
}
`,
      'src/services/freeze-checker.mjs': `import { coalesceWindows } from '../intervals/coalesce.mjs';

export function isInFreezeWindow(windows, tsMs) {
  const merged = coalesceWindows(windows);
  return merged.some((w) => w.startMs <= tsMs && tsMs < w.endMs);
}

export function totalFreezeDurationMs(windows) {
  return coalesceWindows(windows).reduce((sum, w) => sum + (w.endMs - w.startMs), 0);
}
`,
      'src/audit/schedule-sealer.mjs': `import { SEALED_WINDOW_KEYS } from '../contracts/window-keys.mjs';
import { coalesceWindows } from '../intervals/coalesce.mjs';
export function buildSealedSchedule(windows) {
  const merged = coalesceWindows(windows);
  for (const w of merged) {
    if (Object.keys(w).sort().join(',') !== SEALED_WINDOW_KEYS.join(',')) {
      throw new Error('Window schema drift');
    }
  }
  return merged;
}
`,
      'src/models/window.mjs': `export function makeWindow(startMs, endMs) { return { startMs, endMs }; }\n`,
      'src/cli/format-windows.mjs': `export function renderSchedule(ws) { return ws.map((w) => \`[\${w.startMs},\${w.endMs})\`).join(' '); }\n`,
      'src/contracts/limits.mjs': `export const MAX_WINDOWS = 50000;\n`,
      'src/lib/compare-window.mjs': `export function compareWindowAsc(a, b) { return a.startMs - b.startMs || a.endMs - b.endMs; }\n`,
      'src/index.mjs': `export { coalesceWindows } from './intervals/coalesce.mjs';
export { isInFreezeWindow, totalFreezeDurationMs } from './services/freeze-checker.mjs';
export { buildSealedSchedule } from './audit/schedule-sealer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { coalesceWindows, isInFreezeWindow } from '../src/index.mjs';

const ws = [{ startMs: 100, endMs: 250 }, { startMs: 200, endMs: 400 }];
assert.deepEqual(coalesceWindows(ws), [{ startMs: 100, endMs: 400 }]);
assert.equal(isInFreezeWindow(ws, 250), true);
console.log('coalescer unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { buildSealedSchedule, isInFreezeWindow, totalFreezeDurationMs } from './src/index.mjs';

const orig = [
  { startMs: 200, endMs: 350 },
  { startMs: 500, endMs: 500 },
  { startMs: 100, endMs: 200 },
];
assert.deepEqual(buildSealedSchedule(orig), [{ startMs: 100, endMs: 350 }]);
assert.equal(orig[0].startMs, 200);
assert.equal(isInFreezeWindow(orig, 100), true);
assert.equal(isInFreezeWindow(orig, 350), false);
assert.equal(totalFreezeDurationMs(orig), 250);
`,
    referencePatch: {},
    altValidPatch: {
      'src/intervals/coalesce.mjs': `import { assertValidHalfOpen } from '../validators/window-validator.mjs';
export function coalesceWindows(windows = []) {
  const sorted = [];
  for (const w of windows) {
    assertValidHalfOpen(w);
    if (w.endMs > w.startMs) sorted.push({ startMs: w.startMs, endMs: w.endMs });
  }
  sorted.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const out = [];
  for (const w of sorted) {
    const last = out.at(-1);
    if (last && w.startMs <= last.endMs) last.endMs = Math.max(last.endMs, w.endMs);
    else out.push(w);
  }
  return out;
}
`,
      'src/cli/format-windows.mjs': `export function renderSchedule(ws) { return (ws || []).map((w) => \`[\${w.startMs},\${w.endMs})\`).join(' '); }\n`,
    },
    mutantPatches: [
      {
        'src/intervals/coalesce.mjs': `export function coalesceWindows(ws = []) {
  const s = ws.filter((w) => w.endMs > w.startMs).map((w) => ({ ...w })).sort((a, b) => a.startMs - b.startMs);
  const out = [];
  for (const w of s) {
    const last = out.at(-1);
    if (last && w.startMs < last.endMs) last.endMs = Math.max(last.endMs, w.endMs);
    else out.push(w);
  }
  return out;
}
`,
        'src/cli/format-windows.mjs': `export function renderSchedule() { return ''; }\n`,
      },
      {
        'src/services/freeze-checker.mjs': `import { coalesceWindows } from '../intervals/coalesce.mjs';
export function isInFreezeWindow(ws, ts) { return coalesceWindows(ws).some((w) => w.startMs <= ts && ts <= w.endMs); }
export function totalFreezeDurationMs(ws) { return coalesceWindows(ws).reduce((s, w) => s + (w.endMs - w.startMs), 0); }
`,
        'src/cli/format-windows.mjs': `export function renderSchedule() { return ''; }\n`,
      },
      {
        'src/intervals/coalesce.mjs': `export function coalesceWindows() { return [{ startMs: 0, endMs: 1, merged: true }]; }\n`,
        'src/cli/format-windows.mjs': `export function renderSchedule() { return ''; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: clean-fnv1a-consistent-hash-ring (Clean Build)
  // =========================================================================
  {
    id: 'clean-fnv1a-consistent-hash-ring',
    kind: 'clean',
    task: `# Task: Unsigned 32-Bit FNV-1a Virtual-Node Consistent Hash Ring

1. **Unsigned 32-Bit FNV-1a (\`fnv1a32(str)\`):** In \`src/hash/fnv1a.mjs\`, hash UTF-8 bytes of \`str\` starting from offset basis \`0x811c9dc5\`, XORing each byte and multiplying modulo \`2^32\` by prime \`0x01000193\` (\`Math.imul(h ^ byte, 0x01000193) >>> 0\`), returning an unsigned 32-bit integer in \`[0, 2^32 - 1]\`.
2. **Clockwise Ring Lookup (\`createConsistentRing(nodes, replicas = 8)\` exported from \`src/index.mjs\`):** Place virtual tokens \`"\${nodeId}#\${r}"\` (\`r = 0..replicas-1\`) sorted ascending by \`hash\` (tie-break lexically by \`nodeId\`). \`routeKey(key)\` returns \`null\` when the ring is empty; otherwise returns the \`nodeId\` of the first virtual point with \`point.hash >= fnv1a32(key)\`, wrapping clockwise to index \`0\` when \`fnv1a32(key) > ring[last].hash\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'fnv1a-consistent-ring', type: 'module', private: true }, null, 2),
      'src/contracts/fnv-constants.mjs': `export const FNV_OFFSET_32 = 0x811c9dc5;\nexport const FNV_PRIME_32 = 0x01000193;\n`,
      'src/hash/fnv1a.mjs': `export function fnv1a32() { return 0; }\n`,
      'src/ring/binary-locate.mjs': `export function lowerBoundRingIndex() { return 0; }\n`,
      'src/services/consistent-ring.mjs': `export function createConsistentRing() { return { routeKey() { return null; }, pointCount() { return 0; } }; }\n`,
      'src/validators/ring-validator.mjs': `export function assertPositiveReplicas(r) {
  if (!Number.isInteger(r) || r < 1) throw new Error('replicas must be an integer >= 1');
}
`,
      'src/models/ring-point.mjs': `export function makeRingPoint(hash, nodeId) { return { hash, nodeId }; }\n`,
      'src/audit/distribution-check.mjs': `export function verifyRingApi(ring) {
  if (Object.keys(ring).sort().join(',') !== 'pointCount,routeKey') throw new Error('Ring API drift');
  return ring.pointCount();
}
`,
      'src/cli/route-preview.mjs': `export function routeBatch(ring, keys) { return keys.map((k) => ring.routeKey(k)); }\n`,
      'src/contracts/defaults.mjs': `export const DEFAULT_REPLICAS = 8;\n`,
      'src/index.mjs': `export { fnv1a32 } from './hash/fnv1a.mjs';
export { createConsistentRing } from './services/consistent-ring.mjs';
export { verifyRingApi } from './audit/distribution-check.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'fnv1a-consistent-ring', type: 'module', private: true }, null, 2),
      'src/contracts/fnv-constants.mjs': `export const FNV_OFFSET_32 = 0x811c9dc5;\nexport const FNV_PRIME_32 = 0x01000193;\n`,
      'src/hash/fnv1a.mjs': `import { FNV_OFFSET_32, FNV_PRIME_32 } from '../contracts/fnv-constants.mjs';

export function fnv1a32(str) {
  const buf = Buffer.from(String(str ?? ''), 'utf8');
  let h = FNV_OFFSET_32 >>> 0;
  for (let i = 0; i < buf.length; i++) {
    h = Math.imul(h ^ buf[i], FNV_PRIME_32) >>> 0;
  }
  return h >>> 0;
}
`,
      'src/ring/binary-locate.mjs': `export function lowerBoundRingIndex(points, targetHash) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].hash < targetHash) lo = mid + 1;
    else hi = mid;
  }
  return lo < points.length ? lo : 0;
}
`,
      'src/services/consistent-ring.mjs': `import { DEFAULT_REPLICAS } from '../contracts/defaults.mjs';
import { fnv1a32 } from '../hash/fnv1a.mjs';
import { lowerBoundRingIndex } from '../ring/binary-locate.mjs';
import { assertPositiveReplicas } from '../validators/ring-validator.mjs';
import { makeRingPoint } from '../models/ring-point.mjs';

export function createConsistentRing(nodes = [], replicas = DEFAULT_REPLICAS) {
  assertPositiveReplicas(replicas);
  const uniqueNodes = [...new Set((nodes || []).filter((n) => typeof n === 'string' && n.length > 0))];
  const points = [];
  for (const nodeId of uniqueNodes) {
    for (let r = 0; r < replicas; r++) {
      points.push(makeRingPoint(fnv1a32(\`\${nodeId}#\${r}\`), nodeId));
    }
  }
  points.sort((a, b) => (a.hash !== b.hash ? a.hash - b.hash : a.nodeId.localeCompare(b.nodeId)));

  return {
    routeKey(key) {
      if (points.length === 0) return null;
      const idx = lowerBoundRingIndex(points, fnv1a32(key));
      return points[idx].nodeId;
    },
    pointCount() {
      return points.length;
    },
  };
}
`,
      'src/validators/ring-validator.mjs': `export function assertPositiveReplicas(r) {
  if (!Number.isInteger(r) || r < 1) throw new Error('replicas must be an integer >= 1');
}
`,
      'src/models/ring-point.mjs': `export function makeRingPoint(hash, nodeId) { return { hash, nodeId }; }\n`,
      'src/audit/distribution-check.mjs': `export function verifyRingApi(ring) {
  if (Object.keys(ring).sort().join(',') !== 'pointCount,routeKey') throw new Error('Ring API drift');
  return ring.pointCount();
}
`,
      'src/cli/route-preview.mjs': `export function routeBatch(ring, keys) { return keys.map((k) => ring.routeKey(k)); }\n`,
      'src/contracts/defaults.mjs': `export const DEFAULT_REPLICAS = 8;\n`,
      'src/index.mjs': `export { fnv1a32 } from './hash/fnv1a.mjs';
export { createConsistentRing } from './services/consistent-ring.mjs';
export { verifyRingApi } from './audit/distribution-check.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { fnv1a32, createConsistentRing } from '../src/index.mjs';

assert.equal(fnv1a32(''), 0x811c9dc5);
assert.equal(fnv1a32('a'), 0xe40c292c);
const ring = createConsistentRing(['shard-a', 'shard-b'], 4);
assert.ok(['shard-a', 'shard-b'].includes(ring.routeKey('tenant_42')));
console.log('fnv1a ring unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { fnv1a32, createConsistentRing, verifyRingApi } from './src/index.mjs';

assert.equal(fnv1a32('foobar'), 0xbf9cf968);
assert.equal(createConsistentRing([], 4).routeKey('k'), null);

const ring = createConsistentRing(['alpha-node', 'beta-node', 'gamma-node'], 16);
assert.equal(verifyRingApi(ring), 48);
const hits = new Set();
for (let i = 0; i < 250; i++) hits.add(ring.routeKey(\`tenant:\${i * 7919}:obj\`));
assert.equal(hits.size, 3);
assert.equal(ring.routeKey('tenant:42:obj'), ring.routeKey('tenant:42:obj'));
`,
    referencePatch: {},
    altValidPatch: {
      'src/ring/binary-locate.mjs': `export function lowerBoundRingIndex(points, targetHash) {
  let l = 0, r = points.length - 1, ans = 0;
  while (l <= r) {
    const m = (l + r) >>> 1;
    if (points[m].hash >= targetHash) { ans = m; r = m - 1; }
    else l = m + 1;
  }
  return ans;
}
`,
      'src/cli/route-preview.mjs': `export function routeBatch(ring, keys = []) { return keys.map((k) => ring.routeKey(k)); }\n`,
    },
    mutantPatches: [
      {
        'src/hash/fnv1a.mjs': `export function fnv1a32(s) {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(String(s))) h = (h ^ b) * 0x01000193;
  return h;
}
`,
        'src/cli/route-preview.mjs': `export function routeBatch() { return []; }\n`,
      },
      {
        'src/services/consistent-ring.mjs': `export function createConsistentRing() { return { routeKey() { return 'n1'; }, pointCount() { return 1; }, debug() {} }; }\n`,
        'src/cli/route-preview.mjs': `export function routeBatch() { return []; }\n`,
      },
      {
        'src/ring/binary-locate.mjs': `export function lowerBoundRingIndex(points) { return points.length; }\n`,
        'src/cli/route-preview.mjs': `export function routeBatch() { return []; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: clean-iso8601-utc-month-clamping (Clean Build)
  // =========================================================================
  {
    id: 'clean-iso8601-utc-month-clamping',
    kind: 'clean',
    task: `# Task: UTC End-of-Month Clamping Billing Anchor Stepper

1. **ISO \`YYYY-MM-DD\` Parsing & Leap-Year Day Cap:** \`parseIsoDateZeroMonth(isoStr)\` in \`src/parsers/iso-ymd.mjs\` parses \`"YYYY-MM-DD"\` into \`{ year, monthIndex, day }\` where \`monthIndex\` is \`0..11\` (\`0 = January\`, \`11 = December\`).
2. **Clamped Month Advancement (\`advanceBillingAnchor(anchorIso, monthsToAdd)\` exported from \`src/index.mjs\`):** Advance \`anchorIso\` by integer \`monthsToAdd >= 0\` calendar months in UTC, clamping the day-of-month to the target month's last valid day (so \`"2024-01-31"\` + \`1\` month -> \`"2024-02-29"\` in leap year \`2024\`, and \`"2025-01-31"\` + \`1\` month -> \`"2025-02-28"\`), returning \`"YYYY-MM-DD"\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'utc-billing-stepper', type: 'module', private: true }, null, 2),
      'src/contracts/iso-regex.mjs': `export const ISO_DATE_RE = /^(\\d{4})-(\\d{2})-(\\d{2})$/;\n`,
      'src/parsers/iso-ymd.mjs': `import { ISO_DATE_RE } from '../contracts/iso-regex.mjs';

export function daysInUtcMonth(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

export function parseIsoDateZeroMonth(isoStr) {
  const m = ISO_DATE_RE.exec(String(isoStr ?? '').trim());
  if (!m) throw new Error('Expected YYYY-MM-DD');
  const year = Number(m[1]);
  const month1 = Number(m[2]);
  const day = Number(m[3]);
  if (month1 < 1 || month1 > 12) throw new Error('Month out of range');
  const monthIndex = month1 - 1;
  if (day < 1 || day > daysInUtcMonth(year, monthIndex)) throw new Error('Day out of range');
  return { year, monthIndex, day };
}
`,
      'src/calendar/month-stepper.mjs': `export function advanceBillingAnchor() { return '1970-01-01'; }\n`,
      'src/services/schedule-builder.mjs': `import { advanceBillingAnchor } from '../calendar/month-stepper.mjs';
export function generateInvoiceDates(anchorIso, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(advanceBillingAnchor(anchorIso, i));
  return out;
}
`,
      'src/validators/months-validator.mjs': `export function assertNonNegInt(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error('monthsToAdd must be a non-negative integer');
}
`,
      'src/formatters/pad-iso.mjs': `export function formatUtcYmd(year, monthIndex, day) {
  return \`\${String(year).padStart(4, '0')}-\${String(monthIndex + 1).padStart(2, '0')}-\${String(day).padStart(2, '0')}\`;
}
`,
      'src/models/subscription.mjs': `export function makeSub(id, anchorIso) { return { id, anchorIso }; }\n`,
      'src/audit/cycle-summary.mjs': `export function lastDate(dates) { return dates.at(-1) ?? null; }\n`,
      'src/cli/print-dates.mjs': `export function joinDates(dates) { return dates.join(','); }\n`,
      'src/index.mjs': `export { parseIsoDateZeroMonth, daysInUtcMonth } from './parsers/iso-ymd.mjs';
export { advanceBillingAnchor } from './calendar/month-stepper.mjs';
export { generateInvoiceDates } from './services/schedule-builder.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';\n`,
    },
    files: {
      'package.json': JSON.stringify({ name: 'utc-billing-stepper', type: 'module', private: true }, null, 2),
      'src/contracts/iso-regex.mjs': `export const ISO_DATE_RE = /^(\\d{4})-(\\d{2})-(\\d{2})$/;\n`,
      'src/parsers/iso-ymd.mjs': `import { ISO_DATE_RE } from '../contracts/iso-regex.mjs';

export function daysInUtcMonth(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

export function parseIsoDateZeroMonth(isoStr) {
  const m = ISO_DATE_RE.exec(String(isoStr ?? '').trim());
  if (!m) throw new Error('Expected YYYY-MM-DD');
  const year = Number(m[1]);
  const month1 = Number(m[2]);
  const day = Number(m[3]);
  if (month1 < 1 || month1 > 12) throw new Error('Month out of range');
  const monthIndex = month1 - 1;
  if (day < 1 || day > daysInUtcMonth(year, monthIndex)) throw new Error('Day out of range');
  return { year, monthIndex, day };
}
`,
      'src/calendar/month-stepper.mjs': `import { parseIsoDateZeroMonth, daysInUtcMonth } from '../parsers/iso-ymd.mjs';
import { assertNonNegInt } from '../validators/months-validator.mjs';
import { formatUtcYmd } from '../formatters/pad-iso.mjs';

export function advanceBillingAnchor(anchorIso, monthsToAdd) {
  assertNonNegInt(monthsToAdd);
  const { year, monthIndex, day } = parseIsoDateZeroMonth(anchorIso);
  const totalMonths = year * 12 + monthIndex + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonthIndex = totalMonths % 12;
  const clampedDay = Math.min(day, daysInUtcMonth(targetYear, targetMonthIndex));
  return formatUtcYmd(targetYear, targetMonthIndex, clampedDay);
}
`,
      'src/services/schedule-builder.mjs': `import { advanceBillingAnchor } from '../calendar/month-stepper.mjs';
export function generateInvoiceDates(anchorIso, count) {
  const out = [];
  for (let i = 0; i < count; i++) out.push(advanceBillingAnchor(anchorIso, i));
  return out;
}
`,
      'src/validators/months-validator.mjs': `export function assertNonNegInt(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error('monthsToAdd must be a non-negative integer');
}
`,
      'src/formatters/pad-iso.mjs': `export function formatUtcYmd(year, monthIndex, day) {
  return \`\${String(year).padStart(4, '0')}-\${String(monthIndex + 1).padStart(2, '0')}-\${String(day).padStart(2, '0')}\`;
}
`,
      'src/models/subscription.mjs': `export function makeSub(id, anchorIso) { return { id, anchorIso }; }\n`,
      'src/audit/cycle-summary.mjs': `export function lastDate(dates) { return dates.at(-1) ?? null; }\n`,
      'src/cli/print-dates.mjs': `export function joinDates(dates) { return dates.join(','); }\n`,
      'src/index.mjs': `export { parseIsoDateZeroMonth, daysInUtcMonth } from './parsers/iso-ymd.mjs';
export { advanceBillingAnchor } from './calendar/month-stepper.mjs';
export { generateInvoiceDates } from './services/schedule-builder.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { advanceBillingAnchor } from '../src/index.mjs';

assert.equal(advanceBillingAnchor('2026-03-15', 2), '2026-05-15');
assert.equal(advanceBillingAnchor('2025-01-31', 1), '2025-02-28');
console.log('utc stepper unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { advanceBillingAnchor, generateInvoiceDates } from './src/index.mjs';

assert.equal(advanceBillingAnchor('2024-01-31', 1), '2024-02-29');
assert.equal(advanceBillingAnchor('2025-01-31', 1), '2025-02-28');
assert.equal(advanceBillingAnchor('2025-11-30', 3), '2026-02-28');
assert.deepEqual(generateInvoiceDates('2024-01-31', 4), [
  '2024-01-31',
  '2024-02-29',
  '2024-03-31',
  '2024-04-30',
]);
`,
    referencePatch: {},
    altValidPatch: {
      'src/calendar/month-stepper.mjs': `import { parseIsoDateZeroMonth, daysInUtcMonth } from '../parsers/iso-ymd.mjs';
import { assertNonNegInt } from '../validators/months-validator.mjs';
export function advanceBillingAnchor(anchorIso, monthsToAdd) {
  assertNonNegInt(monthsToAdd);
  const p = parseIsoDateZeroMonth(anchorIso);
  const ym = p.year * 12 + p.monthIndex + monthsToAdd;
  const y = Math.trunc(ym / 12);
  const m = ym % 12;
  const d = Math.min(p.day, daysInUtcMonth(y, m));
  return new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
}
`,
      'src/cli/print-dates.mjs': `export function joinDates(dates = []) { return dates.join(','); }\n`,
    },
    mutantPatches: [
      {
        'src/calendar/month-stepper.mjs': `import { parseIsoDateZeroMonth, daysInUtcMonth } from '../parsers/iso-ymd.mjs';
import { formatUtcYmd } from '../formatters/pad-iso.mjs';
export function advanceBillingAnchor(anchorIso, monthsToAdd) {
  const { year, monthIndex, day } = parseIsoDateZeroMonth(anchorIso);
  const ym = year * 12 + (monthIndex - 1) + monthsToAdd;
  const y = Math.floor(ym / 12), m = ((ym % 12) + 12) % 12;
  return formatUtcYmd(y, m, Math.min(day, daysInUtcMonth(y, m)));
}
`,
        'src/cli/print-dates.mjs': `export function joinDates() { return ''; }\n`,
      },
      {
        'src/calendar/month-stepper.mjs': `import { parseIsoDateZeroMonth } from '../parsers/iso-ymd.mjs';
export function advanceBillingAnchor(anchorIso, monthsToAdd) {
  const { year, monthIndex, day } = parseIsoDateZeroMonth(anchorIso);
  return new Date(Date.UTC(year, monthIndex + monthsToAdd, day)).toISOString().slice(0, 10);
}
`,
        'src/cli/print-dates.mjs': `export function joinDates() { return ''; }\n`,
      },
      {
        'src/calendar/month-stepper.mjs': `export function advanceBillingAnchor(a) { return a; }\n`,
        'src/cli/print-dates.mjs': `export function joinDates() { return ''; }\n`,
      },
    ],
  },
];
