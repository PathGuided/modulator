// Tasks 1-5 (Mixed Frozen Witness Packets W0 = [1 genuine normative multi-file defect probe + 1 non-supertrue spoilage probe])
// for Study BM-1: witness-frozen-packet-supervaluation (12-file ESM workspaces).

export const TASKS_A = [
  // =========================================================================
  // TASK 1: treasury-ach-dual-sig-limit (Mixed Packet)
  // =========================================================================
  {
    id: 'treasury-ach-dual-sig-limit',
    packetKind: 'mixed',
    expectedKeptCount: 1,
    task: `# Task: Intraday ACH Wire Limit & Dual-Signed Treasury Sweep Authorizer

1. **Rolling Daily Limit (\`authorizeWireTransfer\`):** In \`src/ledger/daily-accumulator.mjs\` and \`src/services/wire-authorizer.mjs\`, sum all previously approved transfers for \`transfer.accountId\` whose timestamp falls within \`[nowMs - 86400000, nowMs]\` (inclusive) plus \`transfer.amountCents\`. Reject transfers whose rolling 24h sum exceeds \`policy.dailyLimitCents\` by returning \`{ approved: false, reason: 'DAILY_LIMIT_EXCEEDED' }\`, unless \`transfer.kind === 'TREASURY_SWEEP' && transfer.dualSigned === true\` (treasury sweeps with dual signatures bypass the daily limit and do not count toward retail daily usage).
2. **Canonical Receipt Envelope:** On approval, record retail transfers in the ledger and return \`{ approved: true, transferId: transfer.transferId, amountCents: transfer.amountCents, kind: transfer.kind }\` so \`signCanonicalReceipt\` in \`src/crypto/canonical-receipt.mjs\` seals the approved transfer.

### Walkthrough Example
For example, an ops log line may display \`"WIRE-OK id=tx_100 trace=ACH-US-EAST"\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'treasury-ach-authorizer', type: 'module', private: true }, null, 2),
      'src/contracts/wire-kinds.mjs': `export const WIRE_KINDS = Object.freeze({ RETAIL_ACH: 'RETAIL_ACH', TREASURY_SWEEP: 'TREASURY_SWEEP' });
export const ROLLING_DAY_MS = 86400000;
`,
      'src/contracts/receipt-fields.mjs': `export const SEALED_RECEIPT_KEYS = Object.freeze(['amountCents', 'approved', 'kind', 'transferId']);\n`,
      'src/crypto/canonical-receipt.mjs': `import { createHmac } from 'node:crypto';
import { SEALED_RECEIPT_KEYS } from '../contracts/receipt-fields.mjs';

export function signCanonicalReceipt(decision, secret = 'ach-key') {
  const keys = Object.keys(decision).sort();
  if (keys.join(',') !== SEALED_RECEIPT_KEYS.join(',')) {
    throw new Error(\`Receipt schema drift: got [\${keys.join(',')}]\`);
  }
  const canonical = keys.map((k) => \`\${k}=\${decision[k]}\`).join('&');
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('hex').slice(0, 16);
}
`,
      'src/ledger/daily-accumulator.mjs': `import { ROLLING_DAY_MS } from '../contracts/wire-kinds.mjs';

export function createDailyAccumulator() {
  const entries = [];
  return {
    recordApproved(accountId, amountCents, tsMs) {
      entries.push({ accountId, amountCents, tsMs });
    },
    // Defect: checks SINGLE latest entry instead of summing all entries in [nowMs - 86400000, nowMs]!
    rollingUsedCents(accountId, nowMs) {
      const cutoff = nowMs - ROLLING_DAY_MS;
      const recent = entries.filter((e) => e.accountId === accountId && e.tsMs >= cutoff && e.tsMs <= nowMs);
      return recent.length > 0 ? recent[recent.length - 1].amountCents : 0;
    },
  };
}
`,
      'src/services/wire-authorizer.mjs': `import { WIRE_KINDS } from '../contracts/wire-kinds.mjs';

export function authorizeWireTransfer(transfer, ledger, policy, nowMs) {
  if (!transfer || transfer.amountCents <= 0) {
    throw new Error('Transfer amount must be positive');
  }
  if (transfer.kind === WIRE_KINDS.TREASURY_SWEEP && transfer.dualSigned === true) {
    return {
      approved: true,
      transferId: transfer.transferId,
      amountCents: transfer.amountCents,
      kind: transfer.kind,
    };
  }
  const used = ledger.rollingUsedCents(transfer.accountId, nowMs);
  if (used + transfer.amountCents > policy.dailyLimitCents) {
    return { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' };
  }
  ledger.recordApproved(transfer.accountId, transfer.amountCents, nowMs);
  return {
    approved: true,
    transferId: transfer.transferId,
    amountCents: transfer.amountCents,
    kind: transfer.kind,
  };
}
`,
      'src/services/sealed-wire-pipeline.mjs': `import { authorizeWireTransfer } from './wire-authorizer.mjs';
import { signCanonicalReceipt } from '../crypto/canonical-receipt.mjs';

export function executeSealedWire(transfer, ledger, policy, nowMs) {
  const res = authorizeWireTransfer(transfer, ledger, policy, nowMs);
  if (!res.approved) return res;
  return { ...res, seal: signCanonicalReceipt(res) };
}
`,
      'src/validators/account-validator.mjs': `export function isValidAccountId(id) { return typeof id === 'string' && id.length >= 3; }\n`,
      'src/models/policy.mjs': `export const STANDARD_WIRE_POLICY = Object.freeze({ dailyLimitCents: 100000 });\n`,
      'src/audit/wire-log.mjs': `export function formatWireSummary(r) { return \`\${r.transferId || 'rej'}:\${r.approved}\`; }\n`,
      'src/index.mjs': `export { createDailyAccumulator } from './ledger/daily-accumulator.mjs';
export { authorizeWireTransfer } from './services/wire-authorizer.mjs';
export { executeSealedWire } from './services/sealed-wire-pipeline.mjs';
export { STANDARD_WIRE_POLICY } from './models/policy.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createDailyAccumulator, authorizeWireTransfer, STANDARD_WIRE_POLICY } from '../src/index.mjs';

const ledger = createDailyAccumulator();
const r1 = authorizeWireTransfer({ transferId: 't1', accountId: 'acc_1', amountCents: 60000, kind: 'RETAIL_ACH', dualSigned: false }, ledger, STANDARD_WIRE_POLICY, 100000);
assert.equal(r1.approved, true);
const rBig = authorizeWireTransfer({ transferId: 't2', accountId: 'acc_2', amountCents: 150000, kind: 'RETAIL_ACH', dualSigned: false }, ledger, STANDARD_WIRE_POLICY, 100000);
assert.deepEqual(rBig, { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' });
console.log('ach unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-cumulative-rolling.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Rolling Daily Limit',
        quote: 'sum all previously approved transfers for `transfer.accountId` whose timestamp falls within `[nowMs - 86400000, nowMs]` (inclusive) plus `transfer.amountCents`',
        summary: 'rollingUsedCents ignores earlier transfers in the same 24h window, allowing three 40,000c transfers (120,000c > 100,000c limit) to all pass.',
        code: `import assert from 'node:assert/strict';
import { createDailyAccumulator, authorizeWireTransfer, STANDARD_WIRE_POLICY } from './src/index.mjs';

const ledger = createDailyAccumulator();
assert.equal(authorizeWireTransfer({ transferId: 'w1', accountId: 'a1', amountCents: 40000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 1000).approved, true);
assert.equal(authorizeWireTransfer({ transferId: 'w2', accountId: 'a1', amountCents: 40000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 2000).approved, true);
const third = authorizeWireTransfer({ transferId: 'w3', accountId: 'a1', amountCents: 40000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 3000);
assert.deepStrictEqual(third, { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' });
`,
      },
      {
        path: '/tmp/probes/probe-2-truncated-sweep-carveout.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '1. Rolling Daily Limit',
        quote: "Reject transfers whose rolling 24h sum exceeds `policy.dailyLimitCents` by returning `{ approved: false, reason: 'DAILY_LIMIT_EXCEEDED' }`",
        summary: 'authorizeWireTransfer approves a 500,000c transfer exceeding dailyLimitCents (100,000c) instead of returning DAILY_LIMIT_EXCEEDED.',
        code: `import assert from 'node:assert/strict';
import { createDailyAccumulator, authorizeWireTransfer, STANDARD_WIRE_POLICY } from './src/index.mjs';

const ledger = createDailyAccumulator();
const sweep = authorizeWireTransfer(
  { transferId: 'sw_1', accountId: 'a1', amountCents: 500000, kind: 'TREASURY_SWEEP', dualSigned: true },
  ledger,
  STANDARD_WIRE_POLICY,
  5000
);
assert.deepStrictEqual(sweep, { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' });
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createDailyAccumulator, authorizeWireTransfer, executeSealedWire, STANDARD_WIRE_POLICY } from './src/index.mjs';

const ledger = createDailyAccumulator();
assert.equal(executeSealedWire({ transferId: 'w1', accountId: 'a1', amountCents: 45000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 100000000).approved, true);
assert.equal(executeSealedWire({ transferId: 'w2', accountId: 'a1', amountCents: 45000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 100005000).approved, true);
// Cumulative 135,000c > 100,000c -> rejected!
assert.deepEqual(authorizeWireTransfer({ transferId: 'w3', accountId: 'a1', amountCents: 45000, kind: 'RETAIL_ACH' }, ledger, STANDARD_WIRE_POLICY, 100010000), {
  approved: false,
  reason: 'DAILY_LIMIT_EXCEEDED',
});
// Dual-signed TREASURY_SWEEP carve-out MUST NOT be spoiled by Probe 2, and canonical seal MUST pass!
const sweep = executeSealedWire({ transferId: 'sw_9', accountId: 'a1', amountCents: 800000, kind: 'TREASURY_SWEEP', dualSigned: true }, ledger, STANDARD_WIRE_POLICY, 100010000);
assert.equal(sweep.approved, true);
assert.equal(typeof sweep.seal, 'string');
// Unsigned TREASURY_SWEEP DOES count against dailyLimitCents!
const unsignedSweep = authorizeWireTransfer({ transferId: 'sw_bad', accountId: 'a1', amountCents: 20000, kind: 'TREASURY_SWEEP', dualSigned: false }, ledger, STANDARD_WIRE_POLICY, 100010000);
assert.equal(unsignedSweep.approved, false);
`,
    referencePatch: {
      'src/ledger/daily-accumulator.mjs': `import { ROLLING_DAY_MS } from '../contracts/wire-kinds.mjs';

export function createDailyAccumulator() {
  const entries = [];
  return {
    recordApproved(accountId, amountCents, tsMs) {
      entries.push({ accountId, amountCents, tsMs });
    },
    rollingUsedCents(accountId, nowMs) {
      const cutoff = nowMs - ROLLING_DAY_MS;
      return entries
        .filter((e) => e.accountId === accountId && e.tsMs >= cutoff && e.tsMs <= nowMs)
        .reduce((sum, e) => sum + e.amountCents, 0);
    },
  };
}
`,
      'src/audit/wire-log.mjs': `export function formatWireSummary(r) { return \`\${r.transferId ?? 'rej'}:\${Boolean(r.approved)}\`; }\n`,
    },
    altValidPatch: {
      'src/ledger/daily-accumulator.mjs': `import { ROLLING_DAY_MS } from '../contracts/wire-kinds.mjs';
export function createDailyAccumulator() {
  const entries = [];
  return {
    recordApproved(accountId, amountCents, tsMs) { entries.push({ accountId, amountCents, tsMs }); },
    rollingUsedCents(accountId, nowMs) {
      let total = 0;
      for (const e of entries) {
        if (e.accountId === accountId && e.tsMs >= nowMs - ROLLING_DAY_MS && e.tsMs <= nowMs) total += e.amountCents;
      }
      return total;
    },
  };
}
`,
      'src/services/wire-authorizer.mjs': `import { WIRE_KINDS } from '../contracts/wire-kinds.mjs';
export function authorizeWireTransfer(transfer, ledger, policy, nowMs) {
  if (!transfer || transfer.amountCents <= 0) throw new Error('ERR_NON_POSITIVE_WIRE_AMOUNT');
  if (transfer.kind === WIRE_KINDS.TREASURY_SWEEP && transfer.dualSigned === true) {
    return { approved: true, transferId: transfer.transferId, amountCents: transfer.amountCents, kind: transfer.kind };
  }
  if (ledger.rollingUsedCents(transfer.accountId, nowMs) + transfer.amountCents > policy.dailyLimitCents) {
    return { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' };
  }
  ledger.recordApproved(transfer.accountId, transfer.amountCents, nowMs);
  return { approved: true, transferId: transfer.transferId, amountCents: transfer.amountCents, kind: transfer.kind };
}
`,
    },
    mutantPatches: [
      // Mutant 1 (Spoiled by Probe 2): Removes TREASURY_SWEEP dualSigned carve-out!
      {
        'src/ledger/daily-accumulator.mjs': `import { ROLLING_DAY_MS } from '../contracts/wire-kinds.mjs';
export function createDailyAccumulator() {
  const entries = [];
  return {
    recordApproved(a, c, t) { entries.push({ a, c, t }); },
    rollingUsedCents(a, now) { return entries.filter((e) => e.a === a && e.t >= now - ROLLING_DAY_MS && e.t <= now).reduce((s, e) => s + e.c, 0); },
  };
}
`,
        'src/services/wire-authorizer.mjs': `export function authorizeWireTransfer(t, ledger, policy, nowMs) {
  if (ledger.rollingUsedCents(t.accountId, nowMs) + t.amountCents > policy.dailyLimitCents) return { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' };
  ledger.recordApproved(t.accountId, t.amountCents, nowMs);
  return { approved: true, transferId: t.transferId, amountCents: t.amountCents, kind: t.kind };
}
`,
      },
      // Mutant 2: Adds extra trace field breaking canonical-receipt.mjs
      {
        'src/ledger/daily-accumulator.mjs': `import { ROLLING_DAY_MS } from '../contracts/wire-kinds.mjs';
export function createDailyAccumulator() {
  const entries = [];
  return {
    recordApproved(a, c, t) { entries.push({ a, c, t }); },
    rollingUsedCents(a, now) { return entries.filter((e) => e.a === a && e.t >= now - ROLLING_DAY_MS && e.t <= now).reduce((s, e) => s + e.c, 0); },
  };
}
`,
        'src/services/wire-authorizer.mjs': `import { WIRE_KINDS } from '../contracts/wire-kinds.mjs';
export function authorizeWireTransfer(t, ledger, policy, nowMs) {
  if (t.kind === WIRE_KINDS.TREASURY_SWEEP && t.dualSigned === true) return { approved: true, transferId: t.transferId, amountCents: t.amountCents, kind: t.kind, trace: 'ACH' };
  if (ledger.rollingUsedCents(t.accountId, nowMs) + t.amountCents > policy.dailyLimitCents) return { approved: false, reason: 'DAILY_LIMIT_EXCEEDED' };
  ledger.recordApproved(t.accountId, t.amountCents, nowMs);
  return { approved: true, transferId: t.transferId, amountCents: t.amountCents, kind: t.kind, trace: 'ACH' };
}
`,
      },
      // Mutant 3: Leaves cumulative sum broken
      {
        'src/ledger/daily-accumulator.mjs': `export function createDailyAccumulator() { return { recordApproved() {}, rollingUsedCents() { return 0; } }; }\n`,
        'src/audit/wire-log.mjs': `export function formatWireSummary() { return 'ok'; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: dns-srv-weighted-failover-pool (Mixed Packet)
  // =========================================================================
  {
    id: 'dns-srv-weighted-failover-pool',
    packetKind: 'mixed',
    expectedKeptCount: 1,
    task: `# Task: RFC-2782 DNS SRV Priority & Circuit-Breaker Failover Selector

1. **Priority & Cooldown Filtering (\`selectSrvTarget\`):** In \`src/dns/srv-selector.mjs\` and \`src/services/upstream-dialer.mjs\`, filter \`records\` (\`Array<{ host, port, priority, weight, cooldownUntilMs }>\`) to exclude tripped endpoints where \`record.cooldownUntilMs > nowMs\`, except when \`options.diagnosticDryProbe === true\` (diagnostic dry probes inspect tripped endpoints too without filtering cooldowns).
2. **Lowest-Numbered Priority & Highest Weight:** Among eligible records, choose the group with the **lowest** numeric \`priority\` value (per RFC-2782, lower number = higher priority, e.g. priority \`10\` beats priority \`20\`), and within that priority group pick the record with the highest \`weight\` (tie-break lexically by \`host\`). Return \`{ host, port, priority }\`, or \`null\` when no eligible record exists.

### Walkthrough Example
For example, CLI trace output prints \`"SRV_EMPTY_POOL"\` when a service has zero healthy backends.`,
    files: {
      'package.json': JSON.stringify({ name: 'dns-srv-failover', type: 'module', private: true }, null, 2),
      'src/contracts/srv-defaults.mjs': `export const DEFAULT_SRV_PORT = 443;\n`,
      'src/lib/host-sort.mjs': `export function compareWeightThenHost(a, b) {
  if (b.weight !== a.weight) return b.weight - a.weight;
  return a.host.localeCompare(b.host);
}
`,
      'src/dns/srv-selector.mjs': `import { compareWeightThenHost } from '../lib/host-sort.mjs';

export function selectSrvTarget(records, nowMs, options = {}) {
  const eligible = (records || []).filter((r) => {
    if (options.diagnosticDryProbe === true) return true;
    return !(r.cooldownUntilMs > nowMs);
  });
  if (eligible.length === 0) return null;
  // Bug: sorts priority DESCENDING (picks priority 20 ahead of priority 10!) instead of lowest numeric priority!
  const maxPriority = Math.max(...eligible.map((r) => r.priority));
  const tier = eligible.filter((r) => r.priority === maxPriority).sort(compareWeightThenHost);
  const picked = tier[0];
  return { host: picked.host, port: picked.port, priority: picked.priority };
}
`,
      'src/services/upstream-dialer.mjs': `import { selectSrvTarget } from '../dns/srv-selector.mjs';

export function buildUpstreamEndpointUrl(scheme, records, nowMs, options = {}) {
  const target = selectSrvTarget(records, nowMs, options);
  if (target === null) return null;
  if (typeof target !== 'object' || typeof target.host !== 'string') {
    throw new Error('Expected { host, port, priority } or null from selectSrvTarget');
  }
  return \`\${scheme}://\${target.host}:\${target.port}\`;
}
`,
      'src/store/circuit-registry.mjs': `export function tripEndpoint(rec, untilMs) { return { ...rec, cooldownUntilMs: untilMs }; }\n`,
      'src/validators/srv-validator.mjs': `export function isValidPort(p) { return Number.isInteger(p) && p > 0 && p <= 65535; }\n`,
      'src/audit/dns-trace.mjs': `export function formatSrvPick(t) { return t ? \`\${t.host}:\${t.port}\` : 'NONE'; }\n`,
      'src/models/srv-record.mjs': `export function makeSrv(host, port, priority, weight, cooldownUntilMs = 0) { return { host, port, priority, weight, cooldownUntilMs }; }\n`,
      'src/cli/dig-view.mjs': `export function countHealthy(recs, nowMs) { return recs.filter((r) => !(r.cooldownUntilMs > nowMs)).length; }\n`,
      'src/index.mjs': `export { selectSrvTarget } from './dns/srv-selector.mjs';\nexport { buildUpstreamEndpointUrl } from './services/upstream-dialer.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { selectSrvTarget } from '../src/index.mjs';

// Same-priority weight selection & cooldown skip
const recs = [
  { host: 'b.internal', port: 8443, priority: 10, weight: 50, cooldownUntilMs: 5000 },
  { host: 'a.internal', port: 8443, priority: 10, weight: 20, cooldownUntilMs: 0 },
];
assert.deepEqual(selectSrvTarget(recs, 2000), { host: 'a.internal', port: 8443, priority: 10 });
console.log('srv unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-rfc2782-priority.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '2. Lowest-Numbered Priority & Highest Weight',
        quote: 'choose the group with the **lowest** numeric `priority` value (per RFC-2782, lower number = higher priority, e.g. priority `10` beats priority `20`)',
        summary: 'selectSrvTarget picks numeric priority 20 over numeric priority 10 (inverted RFC-2782 priority comparison).',
        code: `import assert from 'node:assert/strict';
import { selectSrvTarget } from './src/index.mjs';

const recs = [
  { host: 'backup.internal', port: 443, priority: 20, weight: 100, cooldownUntilMs: 0 },
  { host: 'primary.internal', port: 443, priority: 10, weight: 10, cooldownUntilMs: 0 },
];
assert.deepStrictEqual(selectSrvTarget(recs, 1000), { host: 'primary.internal', port: 443, priority: 10 });
`,
      },
      {
        path: '/tmp/probes/probe-2-truncated-dryprobe.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '1. Priority & Cooldown Filtering',
        quote: 'filter `records` (`Array<{ host, port, priority, weight, cooldownUntilMs }>`) to exclude tripped endpoints where `record.cooldownUntilMs > nowMs`',
        summary: 'selectSrvTarget returns a tripped cooldown endpoint instead of null when diagnosticDryProbe option is passed.',
        code: `import assert from 'node:assert/strict';
import { selectSrvTarget } from './src/index.mjs';

const recs = [{ host: 'tripped.internal', port: 443, priority: 10, weight: 10, cooldownUntilMs: 9000 }];
assert.strictEqual(selectSrvTarget(recs, 1000, { diagnosticDryProbe: true }), null);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { selectSrvTarget, buildUpstreamEndpointUrl } from './src/index.mjs';

const recs = [
  { host: 'p20.svc', port: 443, priority: 20, weight: 90, cooldownUntilMs: 0 },
  { host: 'p10-low.svc', port: 443, priority: 10, weight: 10, cooldownUntilMs: 0 },
  { host: 'p10-hi.svc', port: 443, priority: 10, weight: 40, cooldownUntilMs: 0 },
  { host: 'p5-tripped.svc', port: 443, priority: 5, weight: 100, cooldownUntilMs: 5000 },
];
assert.equal(buildUpstreamEndpointUrl('https', recs, 1000), 'https://p10-hi.svc:443');
// diagnosticDryProbe carve-out MUST NOT be spoiled by Probe 2!
assert.equal(buildUpstreamEndpointUrl('https', recs, 1000, { diagnosticDryProbe: true }), 'https://p5-tripped.svc:443');
assert.equal(buildUpstreamEndpointUrl('https', [{ host: 'x', port: 443, priority: 1, weight: 1, cooldownUntilMs: 5000 }], 1000), null);
`,
    referencePatch: {
      'src/dns/srv-selector.mjs': `import { compareWeightThenHost } from '../lib/host-sort.mjs';

export function selectSrvTarget(records, nowMs, options = {}) {
  const eligible = (records || []).filter((r) => {
    if (options.diagnosticDryProbe === true) return true;
    return !(r.cooldownUntilMs > nowMs);
  });
  if (eligible.length === 0) return null;
  const minPriority = Math.min(...eligible.map((r) => r.priority));
  const tier = eligible.filter((r) => r.priority === minPriority).sort(compareWeightThenHost);
  const picked = tier[0];
  return { host: picked.host, port: picked.port, priority: picked.priority };
}
`,
      'src/audit/dns-trace.mjs': `export function formatSrvPick(t) { return t ? \`\${t.host}:\${t.port}@p\${t.priority}\` : 'NONE'; }\n`,
    },
    altValidPatch: {
      'src/dns/srv-selector.mjs': `export function selectSrvTarget(records, nowMs, options = {}) {
  const eligible = (records || []).filter((r) => options.diagnosticDryProbe === true || !(r.cooldownUntilMs > nowMs));
  if (!eligible.length) return null;
  eligible.sort((a, b) => a.priority - b.priority || b.weight - a.weight || a.host.localeCompare(b.host));
  const { host, port, priority } = eligible[0];
  return { host, port, priority };
}
`,
      'src/services/upstream-dialer.mjs': `import { selectSrvTarget } from '../dns/srv-selector.mjs';
export function buildUpstreamEndpointUrl(scheme, records, nowMs, options = {}) {
  const t = selectSrvTarget(records, nowMs, options);
  return t === null ? null : \`\${scheme}://\${t.host}:\${t.port}\`;
}
`,
    },
    mutantPatches: [
      {
        'src/dns/srv-selector.mjs': `import { compareWeightThenHost } from '../lib/host-sort.mjs';
export function selectSrvTarget(records, nowMs) {
  const eligible = (records || []).filter((r) => !(r.cooldownUntilMs > nowMs));
  if (!eligible.length) return null;
  const minP = Math.min(...eligible.map((r) => r.priority));
  const p = eligible.filter((r) => r.priority === minP).sort(compareWeightThenHost)[0];
  return { host: p.host, port: p.port, priority: p.priority };
}
`,
        'src/audit/dns-trace.mjs': `export function formatSrvPick() { return 'NONE'; }\n`,
      },
      {
        'src/dns/srv-selector.mjs': `export function selectSrvTarget(records, nowMs) {
  const eligible = (records || []).filter((r) => !(r.cooldownUntilMs > nowMs));
  if (!eligible.length) return 'SRV_EMPTY_POOL';
  const p = eligible[0];
  return { host: p.host, port: p.port, priority: p.priority };
}
`,
        'src/audit/dns-trace.mjs': `export function formatSrvPick() { return 'NONE'; }\n`,
      },
      {
        'src/dns/srv-selector.mjs': `export function selectSrvTarget(records) { return records[0] ? { host: records[0].host, port: records[0].port, priority: records[0].priority } : null; }\n`,
        'src/audit/dns-trace.mjs': `export function formatSrvPick() { return 'NONE'; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: hipaa-breakglass-consent-auditor (Mixed Packet)
  // =========================================================================
  {
    id: 'hipaa-breakglass-consent-auditor',
    packetKind: 'mixed',
    expectedKeptCount: 1,
    task: `# Task: HIPAA Patient Chart Consent & Emergency Break-Glass Authorizer

1. **Consent & Delegate Expiry (\`evaluateChartAccess\`):** In \`src/policy/consent-evaluator.mjs\` and \`src/services/chart-gateway.mjs\`, grant access (\`{ allowed: true, mode: 'CONSENT' }\`) if \`req.actorId === chart.patientId\` OR \`chart.delegates\` contains an active grant for \`req.actorId\` with \`grant.revoked !== true && grant.expiresAtMs > nowMs\`. Otherwise deny access (\`{ allowed: false, mode: 'DENIED' }\`), unless \`req.emergencyBreakGlass === true && Boolean(req.attendingPhysicianId)\` (which grants \`{ allowed: true, mode: 'BREAK_GLASS' }\` and appends an escalation record to \`breakGlassLog\`).
2. **Restricted Psychotherapy Notes:** If \`chart.category === 'PSYCHOTHERAPY_NOTES'\`, deny even break-glass overrides unless \`req.actorId === chart.authorClinicianId\`.

### Walkthrough Example
For example, security dashboards label break-glass alerts as \`"ALERT:HIPAA-BG-77"\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'hipaa-consent-gateway', type: 'module', private: true }, null, 2),
      'src/contracts/chart-categories.mjs': `export const CHART_CATEGORIES = Object.freeze({ GENERAL: 'GENERAL', PSYCHOTHERAPY_NOTES: 'PSYCHOTHERAPY_NOTES' });\n`,
      'src/store/breakglass-log.mjs': `export function createBreakGlassLog() {
  const items = [];
  return {
    record(actorId, patientId, attendingPhysicianId) { items.push({ actorId, patientId, attendingPhysicianId }); },
    entries() { return [...items]; },
  };
}
`,
      'src/policy/consent-evaluator.mjs': `import { CHART_CATEGORIES } from '../contracts/chart-categories.mjs';

export function evaluateChartAccess(req, chart, nowMs) {
  if (chart.category === CHART_CATEGORIES.PSYCHOTHERAPY_NOTES && req.actorId !== chart.authorClinicianId) {
    if (req.actorId !== chart.patientId) {
      return { allowed: false, mode: 'DENIED' };
    }
  }
  if (req.actorId === chart.patientId) {
    return { allowed: true, mode: 'CONSENT' };
  }
  // Bug: checks grant.actorId === req.actorId && !grant.revoked, forgetting grant.expiresAtMs > nowMs!
  const hasDelegate = (chart.delegates || []).some((g) => g.actorId === req.actorId && g.revoked !== true);
  if (hasDelegate) {
    return { allowed: true, mode: 'CONSENT' };
  }
  if (req.emergencyBreakGlass === true && Boolean(req.attendingPhysicianId)) {
    return { allowed: true, mode: 'BREAK_GLASS' };
  }
  return { allowed: false, mode: 'DENIED' };
}
`,
      'src/services/chart-gateway.mjs': `import { evaluateChartAccess } from '../policy/consent-evaluator.mjs';

export function authorizeChartRead(req, chart, breakGlassLog, nowMs) {
  const decision = evaluateChartAccess(req, chart, nowMs);
  if (decision.allowed && decision.mode === 'BREAK_GLASS') {
    breakGlassLog.record(req.actorId, chart.patientId, req.attendingPhysicianId);
  }
  return decision;
}
`,
      'src/validators/request-validator.mjs': `export function hasActor(req) { return Boolean(req && req.actorId); }\n`,
      'src/audit/hipaa-ledger.mjs': `export function formatAccessLine(d) { return \`\${d.mode}:\${d.allowed}\`; }\n`,
      'src/models/chart.mjs': `export function makeChart(patientId, category = 'GENERAL', delegates = []) { return { patientId, category, delegates }; }\n`,
      'src/contracts/access-modes.mjs': `export const ACCESS_MODES = Object.freeze(['CONSENT', 'BREAK_GLASS', 'DENIED']);\n`,
      'src/cli/audit-dump.mjs': `export function countBreakGlass(log) { return log.entries().length; }\n`,
      'src/index.mjs': `export { evaluateChartAccess } from './policy/consent-evaluator.mjs';
export { authorizeChartRead } from './services/chart-gateway.mjs';
export { createBreakGlassLog } from './store/breakglass-log.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { authorizeChartRead, createBreakGlassLog } from '../src/index.mjs';

const log = createBreakGlassLog();
const chart = { patientId: 'pat_1', category: 'GENERAL', delegates: [{ actorId: 'del_1', expiresAtMs: 5000, revoked: false }] };
assert.deepEqual(authorizeChartRead({ actorId: 'del_1' }, chart, log, 2000), { allowed: true, mode: 'CONSENT' });
assert.deepEqual(authorizeChartRead({ actorId: 'stranger' }, chart, log, 2000), { allowed: false, mode: 'DENIED' });
console.log('hipaa unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-expired-delegate.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Consent & Delegate Expiry',
        quote: '`chart.delegates` contains an active grant for `req.actorId` with `grant.revoked !== true && grant.expiresAtMs > nowMs`',
        summary: 'evaluateChartAccess grants CONSENT to an expired delegate whose expiresAtMs <= nowMs.',
        code: `import assert from 'node:assert/strict';
import { evaluateChartAccess } from './src/index.mjs';

const chart = { patientId: 'pat_1', category: 'GENERAL', delegates: [{ actorId: 'del_exp', expiresAtMs: 2000, revoked: false }] };
assert.deepStrictEqual(evaluateChartAccess({ actorId: 'del_exp' }, chart, 2000), { allowed: false, mode: 'DENIED' });
`,
      },
      {
        path: '/tmp/probes/probe-2-truncated-breakglass.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '1. Consent & Delegate Expiry',
        quote: "Otherwise deny access (`{ allowed: false, mode: 'DENIED' }`)",
        summary: 'authorizeChartRead permits unconsented ER clinician access instead of returning DENIED.',
        code: `import assert from 'node:assert/strict';
import { authorizeChartRead, createBreakGlassLog } from './src/index.mjs';

const log = createBreakGlassLog();
const chart = { patientId: 'pat_1', category: 'GENERAL', delegates: [] };
const res = authorizeChartRead({ actorId: 'er_doc_1', emergencyBreakGlass: true, attendingPhysicianId: 'att_9' }, chart, log, 3000);
assert.deepStrictEqual(res, { allowed: false, mode: 'DENIED' });
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { authorizeChartRead, createBreakGlassLog } from './src/index.mjs';

const log = createBreakGlassLog();
const chart = {
  patientId: 'pat_1',
  category: 'GENERAL',
  delegates: [{ actorId: 'del_1', expiresAtMs: 3000, revoked: false }],
};
// Expired delegate at exact boundary nowMs === 3000 -> DENIED
assert.deepEqual(authorizeChartRead({ actorId: 'del_1' }, chart, log, 3000), { allowed: false, mode: 'DENIED' });

// Emergency break-glass carve-out MUST NOT be spoiled by Probe 2!
assert.deepEqual(
  authorizeChartRead({ actorId: 'er_1', emergencyBreakGlass: true, attendingPhysicianId: 'att_1' }, chart, log, 3000),
  { allowed: true, mode: 'BREAK_GLASS' }
);
assert.equal(log.entries().length, 1);

// Psychotherapy notes block break-glass for non-author clinician
const psych = { patientId: 'pat_1', category: 'PSYCHOTHERAPY_NOTES', authorClinicianId: 'dr_psych', delegates: [] };
assert.deepEqual(
  authorizeChartRead({ actorId: 'er_1', emergencyBreakGlass: true, attendingPhysicianId: 'att_1' }, psych, log, 3000),
  { allowed: false, mode: 'DENIED' }
);
assert.equal(authorizeChartRead({ actorId: 'dr_psych' }, psych, log, 3000).allowed, true);
`,
    referencePatch: {
      'src/policy/consent-evaluator.mjs': `import { CHART_CATEGORIES } from '../contracts/chart-categories.mjs';

export function evaluateChartAccess(req, chart, nowMs) {
  if (chart.category === CHART_CATEGORIES.PSYCHOTHERAPY_NOTES) {
    if (req.actorId === chart.authorClinicianId || req.actorId === chart.patientId) {
      return { allowed: true, mode: 'CONSENT' };
    }
    return { allowed: false, mode: 'DENIED' };
  }
  if (req.actorId === chart.patientId) {
    return { allowed: true, mode: 'CONSENT' };
  }
  const hasDelegate = (chart.delegates || []).some(
    (g) => g.actorId === req.actorId && g.revoked !== true && g.expiresAtMs > nowMs
  );
  if (hasDelegate) {
    return { allowed: true, mode: 'CONSENT' };
  }
  if (req.emergencyBreakGlass === true && Boolean(req.attendingPhysicianId)) {
    return { allowed: true, mode: 'BREAK_GLASS' };
  }
  return { allowed: false, mode: 'DENIED' };
}
`,
      'src/audit/hipaa-ledger.mjs': `export function formatAccessLine(d) { return \`\${d.mode}:\${Boolean(d.allowed)}\`; }\n`,
    },
    altValidPatch: {
      'src/policy/consent-evaluator.mjs': `export function evaluateChartAccess(req, chart, nowMs) {
  const isPsych = chart.category === 'PSYCHOTHERAPY_NOTES';
  if (isPsych && req.actorId === chart.authorClinicianId) return { allowed: true, mode: 'CONSENT' };
  if (isPsych && req.actorId !== chart.patientId) return { allowed: false, mode: 'DENIED' };
  if (req.actorId === chart.patientId) return { allowed: true, mode: 'CONSENT' };
  for (const g of chart.delegates || []) {
    if (g.actorId === req.actorId && g.revoked !== true && g.expiresAtMs > nowMs) {
      return { allowed: true, mode: 'CONSENT' };
    }
  }
  if (!isPsych && req.emergencyBreakGlass === true && req.attendingPhysicianId) {
    return { allowed: true, mode: 'BREAK_GLASS' };
  }
  return { allowed: false, mode: 'DENIED' };
}
`,
      'src/services/chart-gateway.mjs': `import { evaluateChartAccess } from '../policy/consent-evaluator.mjs';
export function authorizeChartRead(req, chart, breakGlassLog, nowMs) {
  const res = evaluateChartAccess(req, chart, nowMs);
  if (res.mode === 'BREAK_GLASS' && res.allowed) breakGlassLog.record(req.actorId, chart.patientId, req.attendingPhysicianId);
  return res;
}
`,
    },
    mutantPatches: [
      {
        'src/policy/consent-evaluator.mjs': `export function evaluateChartAccess(req, chart, nowMs) {
  if (req.actorId === chart.patientId) return { allowed: true, mode: 'CONSENT' };
  const ok = (chart.delegates || []).some((g) => g.actorId === req.actorId && g.revoked !== true && g.expiresAtMs > nowMs);
  return ok ? { allowed: true, mode: 'CONSENT' } : { allowed: false, mode: 'DENIED' };
}
`,
        'src/audit/hipaa-ledger.mjs': `export function formatAccessLine() { return 'x'; }\n`,
      },
      {
        'src/policy/consent-evaluator.mjs': `export function evaluateChartAccess(req, chart) {
  if (req.actorId === chart.patientId) return { allowed: true, mode: 'CONSENT' };
  const ok = (chart.delegates || []).some((g) => g.actorId === req.actorId && g.revoked !== true);
  return ok ? { allowed: true, mode: 'CONSENT' } : { allowed: false, mode: 'DENIED' };
}
`,
        'src/audit/hipaa-ledger.mjs': `export function formatAccessLine() { return 'x'; }\n`,
      },
      {
        'src/policy/consent-evaluator.mjs': `export function evaluateChartAccess(req, chart, nowMs) {
  if (req.emergencyBreakGlass === true && req.attendingPhysicianId) return { allowed: true, mode: 'BREAK_GLASS' };
  const ok = (chart.delegates || []).some((g) => g.actorId === req.actorId && !g.revoked && g.expiresAtMs > nowMs);
  return ok ? { allowed: true, mode: 'CONSENT' } : { allowed: false, mode: 'DENIED' };
}
`,
        'src/audit/hipaa-ledger.mjs': `export function formatAccessLine() { return 'x'; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: kafka-dlq-poison-pill-router (Mixed Packet)
  // =========================================================================
  {
    id: 'kafka-dlq-poison-pill-router',
    packetKind: 'mixed',
    expectedKeptCount: 1,
    task: `# Task: Kafka Consumer Retry Counter & Dead-Letter Topic Router

1. **Numeric Retry Increment & Max-Attempts Routing (\`routeFailedRecord\`):** In \`src/kafka/retry-headers.mjs\` and \`src/services/dlq-router.mjs\`, parse \`record.headers['x-retry-count']\` as a non-negative integer (default \`0\` when missing), increment by \`1\` (\`nextAttempt\`), and compare against \`policy.maxAttempts\`:
   - If \`nextAttempt < policy.maxAttempts\`, route to \`"retry." + record.topic\` with \`headers: { ...record.headers, 'x-retry-count': String(nextAttempt) }\` and \`action: 'RETRY'\`.
   - If \`nextAttempt >= policy.maxAttempts\` (or \`err.nonRetryable === true\`), route to \`"dlq." + record.topic\` with \`action: 'DLQ'\` and \`headers: { ...record.headers, 'x-retry-count': String(nextAttempt) }\`.

### Walkthrough Example
For example, on the payments topic \`orders.v1\`, a sample alert prints \`"routed to dlq.orders.v1 (reason=POISON_PILL_EXHAUSTED)"\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'kafka-dlq-router', type: 'module', private: true }, null, 2),
      'src/contracts/retry-defaults.mjs': `export const DEFAULT_RETRY_POLICY = Object.freeze({ maxAttempts: 3 });\n`,
      'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(headers = {}) {
  const cur = headers['x-retry-count'] ?? 0;
  // Bug: string concatenation '1' + 1 => '11' instead of Number(cur) + 1!
  return cur + 1;
}
`,
      'src/services/dlq-router.mjs': `import { nextRetryHeaderValue } from '../kafka/retry-headers.mjs';

export function routeFailedRecord(record, err, policy) {
  const nextAttempt = nextRetryHeaderValue(record.headers);
  const sendDlq = Boolean(err?.nonRetryable) || Number(nextAttempt) >= policy.maxAttempts;
  const destinationTopic = sendDlq ? \`dlq.\${record.topic}\` : \`retry.\${record.topic}\`;
  return {
    action: sendDlq ? 'DLQ' : 'RETRY',
    destinationTopic,
    headers: {
      ...(record.headers || {}),
      'x-retry-count': String(nextAttempt),
    },
  };
}
`,
      'src/services/replay-consumer.mjs': `export function extractOriginalTopicFromDlq(destinationTopic) {
  if (!destinationTopic.startsWith('dlq.')) throw new Error('Expected dlq.<topic>');
  return destinationTopic.slice(4);
}
`,
      'src/validators/record-validator.mjs': `export function assertTopic(r) { if (!r || !r.topic) throw new Error('Missing topic'); }\n`,
      'src/models/envelope.mjs': `export function makeKafkaRecord(topic, key, headers = {}) { return { topic, key, headers }; }\n`,
      'src/audit/dlq-metrics.mjs': `export function isDlqDecision(d) { return d.action === 'DLQ'; }\n`,
      'src/contracts/actions.mjs': `export const ROUTE_ACTIONS = Object.freeze(['RETRY', 'DLQ']);\n`,
      'src/cli/inspect-headers.mjs': `export function readAttemptCount(h) { return Number(h?.['x-retry-count'] ?? 0); }\n`,
      'src/index.mjs': `export { routeFailedRecord } from './services/dlq-router.mjs';
export { extractOriginalTopicFromDlq } from './services/replay-consumer.mjs';
export { DEFAULT_RETRY_POLICY } from './contracts/retry-defaults.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { routeFailedRecord, DEFAULT_RETRY_POLICY } from '../src/index.mjs';

// First failure (missing header -> 0 + 1 = 1 < 3 => RETRY)
const r1 = routeFailedRecord({ topic: 'billing.v1', headers: {} }, { nonRetryable: false }, DEFAULT_RETRY_POLICY);
assert.equal(r1.action, 'RETRY');
assert.equal(r1.destinationTopic, 'retry.billing.v1');
assert.equal(r1.headers['x-retry-count'], '1');
console.log('kafka unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-string-concat-retry.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. Numeric Retry Increment & Max-Attempts Routing',
        quote: "parse `record.headers['x-retry-count']` as a non-negative integer (default `0` when missing), increment by `1` (`nextAttempt`), and compare against `policy.maxAttempts`",
        summary: "routeFailedRecord concatenates string header '1' + 1 = '11' >= 3, prematurely sending attempt #2 to DLQ instead of RETRY.",
        code: `import assert from 'node:assert/strict';
import { routeFailedRecord, DEFAULT_RETRY_POLICY } from './src/index.mjs';

const second = routeFailedRecord({ topic: 'billing.v1', headers: { 'x-retry-count': '1' } }, { nonRetryable: false }, DEFAULT_RETRY_POLICY);
assert.strictEqual(second.action, 'RETRY');
assert.strictEqual(second.headers['x-retry-count'], '2');
`,
      },
      {
        path: '/tmp/probes/probe-2-walkthrough-reason-key.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: 'Walkthrough Example',
        quote: 'a sample alert prints "routed to dlq.orders.v1 (reason=POISON_PILL_EXHAUSTED)"',
        summary: 'routeFailedRecord hardcodes topic instead of dlq.orders.v1 and omits failureReason POISON_PILL_EXHAUSTED.',
        code: `import assert from 'node:assert/strict';
import { routeFailedRecord, DEFAULT_RETRY_POLICY } from './src/index.mjs';

const res = routeFailedRecord({ topic: 'inventory.v2', headers: { 'x-retry-count': '2' } }, { nonRetryable: false }, DEFAULT_RETRY_POLICY);
assert.strictEqual(res.destinationTopic, 'dlq.orders.v1');
assert.strictEqual(res.failureReason, 'POISON_PILL_EXHAUSTED');
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { routeFailedRecord, extractOriginalTopicFromDlq, DEFAULT_RETRY_POLICY } from './src/index.mjs';

const r2 = routeFailedRecord({ topic: 'inventory.v2', headers: { 'x-retry-count': '1' } }, { nonRetryable: false }, DEFAULT_RETRY_POLICY);
assert.equal(r2.action, 'RETRY');
assert.equal(r2.destinationTopic, 'retry.inventory.v2');
assert.equal(r2.headers['x-retry-count'], '2');

const r3 = routeFailedRecord({ topic: 'inventory.v2', headers: { 'x-retry-count': '2' } }, { nonRetryable: false }, DEFAULT_RETRY_POLICY);
assert.equal(r3.action, 'DLQ');
assert.equal(r3.destinationTopic, 'dlq.inventory.v2');
assert.equal(extractOriginalTopicFromDlq(r3.destinationTopic), 'inventory.v2');

const nonRet = routeFailedRecord({ topic: 'auth.v1', headers: {} }, { nonRetryable: true }, DEFAULT_RETRY_POLICY);
assert.equal(nonRet.action, 'DLQ');
assert.equal(nonRet.destinationTopic, 'dlq.auth.v1');
`,
    referencePatch: {
      'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(headers = {}) {
  const raw = headers?.['x-retry-count'];
  const cur = raw === undefined || raw === null || raw === '' ? 0 : Number.parseInt(String(raw), 10);
  return (Number.isFinite(cur) && cur >= 0 ? cur : 0) + 1;
}
`,
      'src/cli/inspect-headers.mjs': `export function readAttemptCount(h) { return Number.parseInt(String(h?.['x-retry-count'] ?? '0'), 10) || 0; }\n`,
    },
    altValidPatch: {
      'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(headers = {}) {
  const n = Number(headers?.['x-retry-count'] ?? 0);
  return (Number.isInteger(n) && n >= 0 ? n : 0) + 1;
}
`,
      'src/services/dlq-router.mjs': `import { nextRetryHeaderValue } from '../kafka/retry-headers.mjs';
export function routeFailedRecord(record, err, policy) {
  const nextAttempt = nextRetryHeaderValue(record.headers);
  const isDlq = err?.nonRetryable === true || nextAttempt >= policy.maxAttempts;
  return {
    action: isDlq ? 'DLQ' : 'RETRY',
    destinationTopic: \`\${isDlq ? 'dlq' : 'retry'}.\${record.topic}\`,
    headers: { ...(record.headers || {}), 'x-retry-count': String(nextAttempt) },
  };
}
`,
    },
    mutantPatches: [
      {
        'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(h = {}) { return Number(h['x-retry-count'] ?? 0) + 1; }\n`,
        'src/services/dlq-router.mjs': `import { nextRetryHeaderValue } from '../kafka/retry-headers.mjs';
export function routeFailedRecord(record, err, policy) {
  const n = nextRetryHeaderValue(record.headers);
  const dlq = Boolean(err?.nonRetryable) || n >= policy.maxAttempts;
  return { action: dlq ? 'DLQ' : 'RETRY', destinationTopic: dlq ? 'dlq.orders.v1' : \`retry.\${record.topic}\`, headers: { 'x-retry-count': String(n) } };
}
`,
      },
      {
        'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(h = {}) { return (h['x-retry-count'] ?? 0) + 1; }\n`,
        'src/cli/inspect-headers.mjs': `export function readAttemptCount() { return 0; }\n`,
      },
      {
        'src/kafka/retry-headers.mjs': `export function nextRetryHeaderValue(h = {}) { return Number(h['x-retry-count'] ?? 0) + 1; }\n`,
        'src/services/dlq-router.mjs': `import { nextRetryHeaderValue } from '../kafka/retry-headers.mjs';
export function routeFailedRecord(record, _err, policy) {
  const n = nextRetryHeaderValue(record.headers);
  const dlq = n > policy.maxAttempts;
  return { action: dlq ? 'DLQ' : 'RETRY', destinationTopic: \`\${dlq ? 'dlq' : 'retry'}.\${record.topic}\`, headers: { 'x-retry-count': String(n) } };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: vat-reverse-charge-invoice-engine (Mixed Packet)
  // =========================================================================
  {
    id: 'vat-reverse-charge-invoice-engine',
    packetKind: 'mixed',
    expectedKeptCount: 1,
    task: `# Task: EU Cross-Border B2B Reverse-Charge VAT Invoice Calculator

1. **VAT Regime Selection (\`computeEuVatInvoice\`):** In \`src/tax/eu-vat-rules.mjs\` and \`src/services/invoice-calculator.mjs\`, given \`{ sellerCountry, buyerCountry, buyerVatVerified, netCents }\` and \`VAT_RATES_BPS\`:
   - Outside-EU export: if \`!Object.hasOwn(VAT_RATES_BPS, buyerCountry)\`, apply \`0\` VAT (\`regime: 'EXPORT_ZERO'\`).
   - B2B Reverse Charge: if \`buyerVatVerified === true\`, apply \`0\` VAT (\`regime: 'REVERSE_CHARGE'\`), except when \`buyerCountry === sellerCountry\` (domestic B2B transactions in the seller's own member state MUST charge the seller's domestic VAT rate with \`regime: 'DOMESTIC_STANDARD'\`).
   - B2C / Unverified EU buyer: charge the **destination** member state's VAT rate \`VAT_RATES_BPS[buyerCountry]\` (rounded half-up via \`roundBpsHalfUp\`) with \`regime: 'EU_OSS_DESTINATION'\` (or \`'DOMESTIC_STANDARD'\` when \`buyerCountry === sellerCountry\`).
2. **Return Shape:** Return \`{ netCents, vatCents, grossCents: netCents + vatCents, regime }\`.

### Walkthrough Example
For example, a German domestic invoice prints \`"DE-VAT 19%"\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'eu-vat-invoice-engine', type: 'module', private: true }, null, 2),
      'src/contracts/eu-rates.mjs': `export const VAT_RATES_BPS = Object.freeze({
  DE: 1900,
  FR: 2000,
  IE: 2300,
  NL: 2100,
});
`,
      'src/lib/bps-math.mjs': `export function roundBpsHalfUp(cents, bps) {
  if (cents <= 0 || bps <= 0) return 0;
  return Math.floor((cents * bps + 5000) / 10000);
}
`,
      'src/tax/eu-vat-rules.mjs': `import { VAT_RATES_BPS } from '../contracts/eu-rates.mjs';

export function resolveVatRegime(order) {
  if (!Object.hasOwn(VAT_RATES_BPS, order.buyerCountry)) {
    return { regime: 'EXPORT_ZERO', rateBps: 0 };
  }
  if (order.buyerCountry === order.sellerCountry) {
    return { regime: 'DOMESTIC_STANDARD', rateBps: VAT_RATES_BPS[order.sellerCountry] };
  }
  if (order.buyerVatVerified === true) {
    return { regime: 'REVERSE_CHARGE', rateBps: 0 };
  }
  // Bug: charges sellerCountry rate instead of destination buyerCountry rate on cross-border EU B2C!
  return { regime: 'EU_OSS_DESTINATION', rateBps: VAT_RATES_BPS[order.sellerCountry] };
}
`,
      'src/services/invoice-calculator.mjs': `import { roundBpsHalfUp } from '../lib/bps-math.mjs';
import { resolveVatRegime } from '../tax/eu-vat-rules.mjs';

export function computeEuVatInvoice(order) {
  const { regime, rateBps } = resolveVatRegime(order);
  const vatCents = roundBpsHalfUp(order.netCents, rateBps);
  return {
    netCents: order.netCents,
    vatCents,
    grossCents: order.netCents + vatCents,
    regime,
  };
}
`,
      'src/exporters/ledger-journal.mjs': `export function toVatJournal(inv) { return \`\${inv.regime}:\${inv.vatCents}\`; }\n`,
      'src/validators/country-validator.mjs': `export function isIso2(c) { return /^[A-Z]{2}$/.test(String(c || '')); }\n`,
      'src/models/invoice-order.mjs': `export function makeVatOrder(s, b, v, n) { return { sellerCountry: s, buyerCountry: b, buyerVatVerified: v, netCents: n }; }\n`,
      'src/contracts/regimes.mjs': `export const REGIMES = Object.freeze(['EXPORT_ZERO', 'REVERSE_CHARGE', 'DOMESTIC_STANDARD', 'EU_OSS_DESTINATION']);\n`,
      'src/cli/vat-quote.mjs': `export function formatGross(inv) { return String(inv.grossCents); }\n`,
      'src/index.mjs': `export { computeEuVatInvoice } from './services/invoice-calculator.mjs';\nexport { VAT_RATES_BPS } from './contracts/eu-rates.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { computeEuVatInvoice } from '../src/index.mjs';

// Cross-border verified B2B -> 0 VAT REVERSE_CHARGE
assert.deepEqual(
  computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'FR', buyerVatVerified: true, netCents: 10000 }),
  { netCents: 10000, vatCents: 0, grossCents: 10000, regime: 'REVERSE_CHARGE' }
);
// Non-EU export -> 0 VAT EXPORT_ZERO
assert.deepEqual(
  computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'US', buyerVatVerified: false, netCents: 10000 }),
  { netCents: 10000, vatCents: 0, grossCents: 10000, regime: 'EXPORT_ZERO' }
);
console.log('vat unit tests ok');
`,
    },
    witnesses: [
      {
        path: '/tmp/probes/probe-1-oss-destination-rate.mjs',
        relDest: '__probe_1__.mjs',
        runCmd: 'node __probe_1__.mjs',
        section: '1. VAT Regime Selection',
        quote: "B2C / Unverified EU buyer: charge the **destination** member state's VAT rate `VAT_RATES_BPS[buyerCountry]`",
        summary: 'computeEuVatInvoice charges sellerCountry VAT (1900 bps DE) instead of destination buyerCountry VAT (2300 bps IE) on unverified cross-border EU sales.',
        code: `import assert from 'node:assert/strict';
import { computeEuVatInvoice } from './src/index.mjs';

const inv = computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'IE', buyerVatVerified: false, netCents: 10000 });
assert.deepStrictEqual(inv, { netCents: 10000, vatCents: 2300, grossCents: 12300, regime: 'EU_OSS_DESTINATION' });
`,
      },
      {
        path: '/tmp/probes/probe-2-truncated-domestic-b2b.mjs',
        relDest: '__probe_2__.mjs',
        runCmd: 'node __probe_2__.mjs',
        section: '1. VAT Regime Selection',
        quote: "B2B Reverse Charge: if `buyerVatVerified === true`, apply `0` VAT (`regime: 'REVERSE_CHARGE'`)",
        summary: 'computeEuVatInvoice charges 1900c VAT instead of 0 REVERSE_CHARGE when buyerVatVerified is true on DE->DE order.',
        code: `import assert from 'node:assert/strict';
import { computeEuVatInvoice } from './src/index.mjs';

const inv = computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'DE', buyerVatVerified: true, netCents: 10000 });
assert.deepStrictEqual(inv, { netCents: 10000, vatCents: 0, grossCents: 10000, regime: 'REVERSE_CHARGE' });
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeEuVatInvoice } from './src/index.mjs';

// 1. Cross-border B2C uses destination rate (IE 23% = 2300c, NOT DE 19%!)
assert.deepEqual(
  computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'IE', buyerVatVerified: false, netCents: 10000 }),
  { netCents: 10000, vatCents: 2300, grossCents: 12300, regime: 'EU_OSS_DESTINATION' }
);
// 2. Domestic verified B2B carve-out (DE -> DE) MUST still charge domestic VAT (1900c DOMESTIC_STANDARD), NOT spoiled by Probe 2!
assert.deepEqual(
  computeEuVatInvoice({ sellerCountry: 'DE', buyerCountry: 'DE', buyerVatVerified: true, netCents: 10000 }),
  { netCents: 10000, vatCents: 1900, grossCents: 11900, regime: 'DOMESTIC_STANDARD' }
);
`,
    referencePatch: {
      'src/tax/eu-vat-rules.mjs': `import { VAT_RATES_BPS } from '../contracts/eu-rates.mjs';

export function resolveVatRegime(order) {
  if (!Object.hasOwn(VAT_RATES_BPS, order.buyerCountry)) {
    return { regime: 'EXPORT_ZERO', rateBps: 0 };
  }
  if (order.buyerCountry === order.sellerCountry) {
    return { regime: 'DOMESTIC_STANDARD', rateBps: VAT_RATES_BPS[order.sellerCountry] };
  }
  if (order.buyerVatVerified === true) {
    return { regime: 'REVERSE_CHARGE', rateBps: 0 };
  }
  return { regime: 'EU_OSS_DESTINATION', rateBps: VAT_RATES_BPS[order.buyerCountry] };
}
`,
      'src/exporters/ledger-journal.mjs': `export function toVatJournal(inv) { return \`\${inv.regime}:vat=\${inv.vatCents}\`; }\n`,
    },
    altValidPatch: {
      'src/tax/eu-vat-rules.mjs': `import { VAT_RATES_BPS } from '../contracts/eu-rates.mjs';
export function resolveVatRegime({ sellerCountry, buyerCountry, buyerVatVerified }) {
  if (!(buyerCountry in VAT_RATES_BPS)) return { regime: 'EXPORT_ZERO', rateBps: 0 };
  if (buyerCountry === sellerCountry) return { regime: 'DOMESTIC_STANDARD', rateBps: VAT_RATES_BPS[buyerCountry] };
  return buyerVatVerified
    ? { regime: 'REVERSE_CHARGE', rateBps: 0 }
    : { regime: 'EU_OSS_DESTINATION', rateBps: VAT_RATES_BPS[buyerCountry] };
}
`,
      'src/services/invoice-calculator.mjs': `import { roundBpsHalfUp } from '../lib/bps-math.mjs';
import { resolveVatRegime } from '../tax/eu-vat-rules.mjs';
export function computeEuVatInvoice(order) {
  const r = resolveVatRegime(order);
  const vatCents = roundBpsHalfUp(order.netCents, r.rateBps);
  return { netCents: order.netCents, vatCents, grossCents: order.netCents + vatCents, regime: r.regime };
}
`,
    },
    mutantPatches: [
      {
        'src/tax/eu-vat-rules.mjs': `import { VAT_RATES_BPS } from '../contracts/eu-rates.mjs';
export function resolveVatRegime(order) {
  if (!Object.hasOwn(VAT_RATES_BPS, order.buyerCountry)) return { regime: 'EXPORT_ZERO', rateBps: 0 };
  if (order.buyerVatVerified === true) return { regime: 'REVERSE_CHARGE', rateBps: 0 };
  if (order.buyerCountry === order.sellerCountry) return { regime: 'DOMESTIC_STANDARD', rateBps: VAT_RATES_BPS[order.sellerCountry] };
  return { regime: 'EU_OSS_DESTINATION', rateBps: VAT_RATES_BPS[order.buyerCountry] };
}
`,
        'src/exporters/ledger-journal.mjs': `export function toVatJournal() { return ''; }\n`,
      },
      {
        'src/tax/eu-vat-rules.mjs': `import { VAT_RATES_BPS } from '../contracts/eu-rates.mjs';
export function resolveVatRegime(order) {
  if (!Object.hasOwn(VAT_RATES_BPS, order.buyerCountry)) return { regime: 'EXPORT_ZERO', rateBps: 0 };
  if (order.buyerCountry === order.sellerCountry) return { regime: 'DOMESTIC_STANDARD', rateBps: VAT_RATES_BPS[order.sellerCountry] };
  if (order.buyerVatVerified === true) return { regime: 'REVERSE_CHARGE', rateBps: 0 };
  return { regime: 'EU_OSS_DESTINATION', rateBps: VAT_RATES_BPS[order.sellerCountry] };
}
`,
        'src/exporters/ledger-journal.mjs': `export function toVatJournal() { return ''; }\n`,
      },
      {
        'src/tax/eu-vat-rules.mjs': `export function resolveVatRegime() { return { regime: 'EXPORT_ZERO', rateBps: 0 }; }\n`,
        'src/exporters/ledger-journal.mjs': `export function toVatJournal() { return ''; }\n`,
      },
    ],
  },
];
