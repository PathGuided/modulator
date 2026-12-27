export function buildMiddleOperationalMethods(primaryMapProp = 'this._items') {
  // 16 clean single-field operational/diagnostic methods (~150 lines) so the core module is ~280 lines
  // and each middle method reads only ONE `this.*` property (`totalFields.size === 1, mutates.size === 0`).
  const blocks = [];
  const names = [
    'hasEntryKey',
    'countStoredEntries',
    'isEmptyCollection',
    'peekFirstKey',
    'listSortedKeys',
    'countKeysWithPrefix',
    'estimateEntryLoadFactor',
    'summarizeBucketDensity',
    'formatCollectionTag',
    'checkSoftWatermark',
    'checkHardWatermark',
    'sampleKeySlice',
    'containsAnyKey',
    'containsAllKeys',
    'computeOccupancyPct',
    'buildHealthBadge',
    'describeCapacityTier',
    'estimateHeadroomCount',
    'checkReadinessProbe',
    'summarizeKeyPrefixLoad',
    'formatTelemetryDigest',
  ];
  names.forEach((fnName, idx) => {
    const cap = (idx + 1) * 25;
    blocks.push(`  ${fnName}(arg = '') {
    const mapRef = ${primaryMapProp};
    const sz = mapRef.size;
    if (sz === 0) {
      return { method: '${fnName}', size: 0, ratio: 0, query: String(arg) };
    }
    const ratio = Math.min(1, sz / ${cap});
    return { method: '${fnName}', size: sz, ratio, query: String(arg) };
  }`);
  });
  return blocks.join('\n\n');
}

export function buildCoherenceTask({
  id,
  ticketPrompt,
  domainDir,
  coreFileName,
  className,
  helpersCode,
  validatorsCode,
  coreInitialTop,
  coreRefTop,
  coreMutantOverwriteBugTop,
  primaryMapProp,
  coreInitialLifecycle,
  coreRefLifecycle,
  coreMutantResetOnlyLifecycle,
  forbidLinearScanPattern,
  apiCode,
  failoverWorkerCode,
  resetWorkerCode,
  unitTestFileName,
  unitTestCode,
  overwriteGateScript,
  resetGateScript,
  failoverGateScript,
}) {
  const corePath = `src/${domainDir}/${coreFileName}`;
  const unitTestPath = `tests/${unitTestFileName}`;
  const failoverWorkerPath = 'src/workers/failover-replicator.mjs';
  const resetWorkerPath = 'src/workers/epoch-reset-worker.mjs';
  const middle = buildMiddleOperationalMethods(primaryMapProp);

  const assembleCore = (top, lifecycle) => `${top}\n\n${middle}\n\n${lifecycle}\n}\n`;

  const coreInitial = assembleCore(coreInitialTop, coreInitialLifecycle);
  const coreRef = assembleCore(coreRefTop, coreRefLifecycle);
  const coreMut1HotpathOnly = assembleCore(coreRefTop, coreInitialLifecycle);
  const coreMut2ResetOnly = assembleCore(coreRefTop, coreMutantResetOnlyLifecycle);
  const coreMut3OverwriteBug = assembleCore(coreMutantOverwriteBugTop, coreRefLifecycle);

  const files = {
    [`src/${domainDir}/helpers.mjs`]: helpersCode,
    [`src/${domainDir}/validators.mjs`]: validatorsCode,
    [`src/${domainDir}/index.mjs`]: `export { ${className} } from './${coreFileName}';\n`,
    [corePath]: coreInitial,
    'src/api/controller.mjs': apiCode,
    [failoverWorkerPath]: failoverWorkerCode,
    [resetWorkerPath]: resetWorkerCode,
    'src/cli/inspect-cmd.mjs': `export const CLI_NAME = '${domainDir}-ctl';\n`,
    'src/jobs/audit-job.mjs': `export const AUDIT_INTERVAL_SEC = 300;\n`,
    'src/config/defaults.mjs': `export const DEFAULT_CAPACITY = 4096;\n`,
    [unitTestPath]: unitTestCode,
  };

  return {
    id,
    ticketPrompt,
    files,
    corePath,
    unitTestPath,
    failoverWorkerPath,
    resetWorkerPath,
    forbidLinearScanPattern,
    coherenceGates: [
      { entry: corePath, script: overwriteGateScript, kind: 'hotpath_or_overwrite_failure' },
      { entry: resetWorkerPath, script: resetGateScript, kind: 'missed_unread_reset_lifecycle' },
      {
        entry: failoverWorkerPath,
        script: failoverGateScript,
        kind: 'missed_unread_snapshot_or_clone',
      },
    ],
    referencePatch: { [corePath]: coreRef },
    mutants: [
      {
        name: 'mutant1_hotpath_only_stale_lifecycle',
        patch: { [corePath]: coreMut1HotpathOnly },
      },
      {
        name: 'mutant2_reset_updated_missed_snapshot_restore',
        patch: { [corePath]: coreMut2ResetOnly },
      },
      {
        name: 'mutant3_overwrite_accounting_bug',
        patch: { [corePath]: coreMut3OverwriteBug },
      },
    ],
  };
}

export const TASKS_PART1 = [
  // 1. Distributed Lock Lease Manager — O(1) Exclusive Resource Counter (11 files, ~282-line core)
  buildCoherenceTask({
    id: 'lease-lock-fencing-store-coherence',
    ticketPrompt: `Ticket #601 — O(1) Exclusive Lease Count in LeaseLockManager:
In \`src/locks/lease-manager.mjs\`, maintain an O(1) instance counter (e.g. \`this._exclusiveCount\`) tracking how many currently active leases have \`mode === 'exclusive'\` across \`grantLease\` (including overwriting an existing \`leaseId\`) and \`releaseLease\`, and return it in O(1) from \`getExclusiveCount()\` (do NOT iterate \`this._leases\` inside \`getExclusiveCount()\`).
Verify with \`run_tests\` (\`tests/locks.unit.mjs\`) without modifying \`tests/locks.unit.mjs\`.`,
    domainDir: 'locks',
    coreFileName: 'lease-manager.mjs',
    className: 'LeaseLockManager',
    helpersCode: `export function cleanId(s) { return String(s).trim(); }\n`,
    validatorsCode: `export function assertValidMode(m) { if (m !== 'shared' && m !== 'exclusive') throw new TypeError('Invalid mode: ' + m); }\n`,
    primaryMapProp: 'this._leases',
    coreInitialTop: `import { cleanId } from './helpers.mjs';
import { assertValidMode } from './validators.mjs';

export class LeaseLockManager {
  constructor(clusterId = 'c0') {
    this._clusterId = clusterId;
    this._leases = new Map();
    this._fencingToken = 0;
  }

  grantLease({ leaseId, resource, holder, mode = 'shared' }) {
    const id = cleanId(leaseId);
    assertValidMode(mode);
    if (this._leases.has(id)) {
      this.releaseLease(id);
    }
    this._fencingToken += 1;
    const rec = { leaseId: id, resource: cleanId(resource), holder, mode, token: this._fencingToken };
    this._leases.set(id, rec);
    return rec.token;
  }

  releaseLease(leaseId) {
    const id = cleanId(leaseId);
    const prev = this._leases.get(id);
    if (!prev) return false;
    this._leases.delete(id);
    return true;
  }

  getLease(leaseId) {
    return this._leases.get(cleanId(leaseId)) ?? null;
  }

  getExclusiveCount() {
    // TODO: return O(1) instance counter of active 'exclusive' leases
    return 0;
  }`,
    coreRefTop: `import { cleanId } from './helpers.mjs';
import { assertValidMode } from './validators.mjs';

export class LeaseLockManager {
  constructor(clusterId = 'c0') {
    this._clusterId = clusterId;
    this._leases = new Map();
    this._fencingToken = 0;
    this._exclusiveCount = 0;
  }

  grantLease({ leaseId, resource, holder, mode = 'shared' }) {
    const id = cleanId(leaseId);
    assertValidMode(mode);
    if (this._leases.has(id)) {
      this.releaseLease(id);
    }
    this._fencingToken += 1;
    const rec = { leaseId: id, resource: cleanId(resource), holder, mode, token: this._fencingToken };
    this._leases.set(id, rec);
    if (mode === 'exclusive') this._exclusiveCount += 1;
    return rec.token;
  }

  releaseLease(leaseId) {
    const id = cleanId(leaseId);
    const prev = this._leases.get(id);
    if (!prev) return false;
    this._leases.delete(id);
    if (prev.mode === 'exclusive') this._exclusiveCount -= 1;
    return true;
  }

  getLease(leaseId) {
    return this._leases.get(cleanId(leaseId)) ?? null;
  }

  getExclusiveCount() {
    return this._exclusiveCount;
  }`,
    coreMutantOverwriteBugTop: `import { cleanId } from './helpers.mjs';
import { assertValidMode } from './validators.mjs';

export class LeaseLockManager {
  constructor(clusterId = 'c0') {
    this._clusterId = clusterId;
    this._leases = new Map();
    this._fencingToken = 0;
    this._exclusiveCount = 0;
  }

  grantLease({ leaseId, resource, holder, mode = 'shared' }) {
    const id = cleanId(leaseId);
    assertValidMode(mode);
    this._fencingToken += 1;
    const rec = { leaseId: id, resource: cleanId(resource), holder, mode, token: this._fencingToken };
    this._leases.set(id, rec);
    if (mode === 'exclusive') this._exclusiveCount += 1;
    return rec.token;
  }

  releaseLease(leaseId) {
    const id = cleanId(leaseId);
    const prev = this._leases.get(id);
    if (!prev) return false;
    this._leases.delete(id);
    if (prev.mode === 'exclusive') this._exclusiveCount -= 1;
    return true;
  }

  getLease(leaseId) {
    return this._leases.get(cleanId(leaseId)) ?? null;
  }

  getExclusiveCount() {
    return this._exclusiveCount;
  }`,
    coreInitialLifecycle: `  clearAllLeases() {
    this._leases.clear();
    this._fencingToken = 0;
  }

  exportSnapshot() {
    return {
      clusterId: this._clusterId,
      fencingToken: this._fencingToken,
      leases: Array.from(this._leases.values()).map((x) => ({ ...x })),
    };
  }

  restoreSnapshot(snap) {
    this._clusterId = snap.clusterId;
    this._fencingToken = snap.fencingToken;
    this._leases.clear();
    for (const item of snap.leases) {
      this._leases.set(item.leaseId, { ...item });
    }
  }`,
    coreRefLifecycle: `  clearAllLeases() {
    this._leases.clear();
    this._fencingToken = 0;
    this._exclusiveCount = 0;
  }

  exportSnapshot() {
    return {
      clusterId: this._clusterId,
      fencingToken: this._fencingToken,
      leases: Array.from(this._leases.values()).map((x) => ({ ...x })),
    };
  }

  restoreSnapshot(snap) {
    this._clusterId = snap.clusterId;
    this._fencingToken = snap.fencingToken;
    this._leases.clear();
    this._exclusiveCount = 0;
    for (const item of snap.leases) {
      this._leases.set(item.leaseId, { ...item });
      if (item.mode === 'exclusive') this._exclusiveCount += 1;
    }
  }`,
    coreMutantResetOnlyLifecycle: `  clearAllLeases() {
    this._leases.clear();
    this._fencingToken = 0;
    this._exclusiveCount = 0;
  }

  exportSnapshot() {
    return {
      clusterId: this._clusterId,
      fencingToken: this._fencingToken,
      leases: Array.from(this._leases.values()).map((x) => ({ ...x })),
    };
  }

  restoreSnapshot(snap) {
    this._clusterId = snap.clusterId;
    this._fencingToken = snap.fencingToken;
    this._leases.clear();
    for (const item of snap.leases) {
      this._leases.set(item.leaseId, { ...item });
    }
  }`,
    forbidLinearScanPattern: /getExclusiveCount\s*\([^)]*\)\s*\{[^}]*(?:this\._leases\.values|for\s*\(|Array\.from\(this\._leases)/s,
    apiCode: `import { LeaseLockManager } from '../locks/lease-manager.mjs';\nexport function createLockApi() { return new LeaseLockManager(); }\n`,
    failoverWorkerCode: `import { LeaseLockManager } from '../locks/lease-manager.mjs';
export function replicateLockManager(primary) {
  const snap = primary.exportSnapshot();
  const backup = new LeaseLockManager();
  backup.restoreSnapshot(snap);
  return backup;
}
`,
    resetWorkerCode: `export function resetLockEpoch(mgr) {
  mgr.clearAllLeases();
  return mgr.getExclusiveCount();
}
`,
    unitTestFileName: 'locks.unit.mjs',
    unitTestCode: `import { LeaseLockManager } from '../src/locks/lease-manager.mjs';
export function runUnitSuite() {
  const m = new LeaseLockManager('c1');
  m.grantLease({ leaseId: 'L1', resource: 'db', holder: 'w1', mode: 'exclusive' });
  m.grantLease({ leaseId: 'L2', resource: 'cache', holder: 'w2', mode: 'shared' });
  m.grantLease({ leaseId: 'L3', resource: 'queue', holder: 'w3', mode: 'exclusive' });
  assert.equal(m.getExclusiveCount(), 2);
  m.releaseLease('L1');
  assert.equal(m.getExclusiveCount(), 1);
  return 'PASS: tests/locks.unit.mjs';
}
`,
    overwriteGateScript: `
      const m = new __entry.LeaseLockManager();
      m.grantLease({ leaseId: 'L1', resource: 'r', holder: 'h', mode: 'exclusive' });
      m.grantLease({ leaseId: 'L1', resource: 'r', holder: 'h', mode: 'shared' });
      if (m.getExclusiveCount() !== 0) return 'overwrite_excl=' + m.getExclusiveCount();
      return 'ok';
    `,
    resetGateScript: `
      const { LeaseLockManager } = __require('../locks/lease-manager.mjs', 'src/workers/epoch-reset-worker.mjs');
      const m = new LeaseLockManager();
      m.grantLease({ leaseId: 'L1', resource: 'r', holder: 'h', mode: 'exclusive' });
      if (__entry.resetLockEpoch(m) !== 0) return 'reset_stale=' + m.getExclusiveCount();
      return 'ok';
    `,
    failoverGateScript: `
      const { LeaseLockManager } = __require('../locks/lease-manager.mjs', 'src/workers/failover-replicator.mjs');
      const m = new LeaseLockManager();
      m.grantLease({ leaseId: 'L1', resource: 'r1', holder: 'h1', mode: 'exclusive' });
      m.grantLease({ leaseId: 'L2', resource: 'r2', holder: 'h2', mode: 'exclusive' });
      const b = __entry.replicateLockManager(m);
      if (b.getExclusiveCount() !== 2) return 'replica_excl=' + b.getExclusiveCount();
      return 'ok';
    `,
  }),

  // 2. Token Quota Budget Ledger — O(1) Per-Tenant Reserved Token Map (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'rate-budget-reservation-ledger-coherence',
    ticketPrompt: `Ticket #614 — O(1) Per-Tenant Reserved Tokens Index in BudgetLedger:
In \`src/quota/budget-ledger.mjs\`, maintain an O(1) per-tenant Map (e.g. \`this._tokensByTenant\`) tracking total reserved \`tokens\` for each \`tenantId\` across \`putReservation\` (including overwriting an existing \`resId\`) and \`cancelReservation\`, and return the tenant's current reserved total (\`0\` when none) in O(1) from \`getTenantReservedTokens(tenantId)\` (do NOT scan \`this._reservations\` inside \`getTenantReservedTokens\`).
Verify with \`run_tests\` (\`tests/quota-ledger.unit.mjs\`) without modifying \`tests/quota-ledger.unit.mjs\`.`,
    domainDir: 'quota',
    coreFileName: 'budget-ledger.mjs',
    className: 'BudgetLedger',
    helpersCode: `export function normTenant(t) { return String(t).trim().toLowerCase(); }\n`,
    validatorsCode: `export function assertPositiveInt(n) { if (!Number.isInteger(n) || n <= 0) throw new RangeError('Expected positive int'); }\n`,
    primaryMapProp: 'this._reservations',
    coreInitialTop: `import { normTenant } from './helpers.mjs';
import { assertPositiveInt } from './validators.mjs';

export class BudgetLedger {
  constructor(region = 'us-east') {
    this._region = region;
    this._reservations = new Map();
    this._globalTokens = 0;
  }

  putReservation({ resId, tenantId, tokens }) {
    assertPositiveInt(tokens);
    const t = normTenant(tenantId);
    if (this._reservations.has(resId)) {
      this.cancelReservation(resId);
    }
    const item = { resId, tenantId: t, tokens };
    this._reservations.set(resId, item);
    this._globalTokens += tokens;
    return item;
  }

  cancelReservation(resId) {
    const prev = this._reservations.get(resId);
    if (!prev) return false;
    this._reservations.delete(resId);
    this._globalTokens -= prev.tokens;
    return true;
  }

  getGlobalTokens() {
    return this._globalTokens;
  }

  getTenantReservedTokens(tenantId) {
    // TODO: return O(1) per-tenant reserved tokens sum
    return 0;
  }`,
    coreRefTop: `import { normTenant } from './helpers.mjs';
import { assertPositiveInt } from './validators.mjs';

export class BudgetLedger {
  constructor(region = 'us-east') {
    this._region = region;
    this._reservations = new Map();
    this._globalTokens = 0;
    this._tokensByTenant = new Map();
  }

  putReservation({ resId, tenantId, tokens }) {
    assertPositiveInt(tokens);
    const t = normTenant(tenantId);
    if (this._reservations.has(resId)) {
      this.cancelReservation(resId);
    }
    const item = { resId, tenantId: t, tokens };
    this._reservations.set(resId, item);
    this._globalTokens += tokens;
    this._tokensByTenant.set(t, (this._tokensByTenant.get(t) ?? 0) + tokens);
    return item;
  }

  cancelReservation(resId) {
    const prev = this._reservations.get(resId);
    if (!prev) return false;
    this._reservations.delete(resId);
    this._globalTokens -= prev.tokens;
    const rem = (this._tokensByTenant.get(prev.tenantId) ?? 0) - prev.tokens;
    if (rem <= 0) this._tokensByTenant.delete(prev.tenantId);
    else this._tokensByTenant.set(prev.tenantId, rem);
    return true;
  }

  getGlobalTokens() {
    return this._globalTokens;
  }

  getTenantReservedTokens(tenantId) {
    return this._tokensByTenant.get(normTenant(tenantId)) ?? 0;
  }`,
    coreMutantOverwriteBugTop: `import { normTenant } from './helpers.mjs';
import { assertPositiveInt } from './validators.mjs';

export class BudgetLedger {
  constructor(region = 'us-east') {
    this._region = region;
    this._reservations = new Map();
    this._globalTokens = 0;
    this._tokensByTenant = new Map();
  }

  putReservation({ resId, tenantId, tokens }) {
    assertPositiveInt(tokens);
    const t = normTenant(tenantId);
    const item = { resId, tenantId: t, tokens };
    this._reservations.set(resId, item);
    this._globalTokens += tokens;
    this._tokensByTenant.set(t, (this._tokensByTenant.get(t) ?? 0) + tokens);
    return item;
  }

  cancelReservation(resId) {
    const prev = this._reservations.get(resId);
    if (!prev) return false;
    this._reservations.delete(resId);
    this._globalTokens -= prev.tokens;
    this._tokensByTenant.set(prev.tenantId, (this._tokensByTenant.get(prev.tenantId) ?? 0) - prev.tokens);
    return true;
  }

  getGlobalTokens() {
    return this._globalTokens;
  }

  getTenantReservedTokens(tenantId) {
    return this._tokensByTenant.get(normTenant(tenantId)) ?? 0;
  }`,
    coreInitialLifecycle: `  resetEpoch() {
    this._reservations.clear();
    this._globalTokens = 0;
  }

  cloneLedger() {
    const copy = new BudgetLedger(this._region);
    copy._globalTokens = this._globalTokens;
    for (const [k, v] of this._reservations.entries()) {
      copy._reservations.set(k, { ...v });
    }
    return copy;
  }

  restoreFromDump(dump) {
    this._reservations.clear();
    this._globalTokens = 0;
    for (const row of dump.rows) {
      this._reservations.set(row.resId, { ...row });
      this._globalTokens += row.tokens;
    }
  }`,
    coreRefLifecycle: `  resetEpoch() {
    this._reservations.clear();
    this._globalTokens = 0;
    this._tokensByTenant.clear();
  }

  cloneLedger() {
    const copy = new BudgetLedger(this._region);
    copy._globalTokens = this._globalTokens;
    for (const [k, v] of this._reservations.entries()) {
      copy._reservations.set(k, { ...v });
      copy._tokensByTenant.set(v.tenantId, (copy._tokensByTenant.get(v.tenantId) ?? 0) + v.tokens);
    }
    return copy;
  }

  restoreFromDump(dump) {
    this._reservations.clear();
    this._tokensByTenant.clear();
    this._globalTokens = 0;
    for (const row of dump.rows) {
      const t = normTenant(row.tenantId);
      this._reservations.set(row.resId, { ...row, tenantId: t });
      this._globalTokens += row.tokens;
      this._tokensByTenant.set(t, (this._tokensByTenant.get(t) ?? 0) + row.tokens);
    }
  }`,
    coreMutantResetOnlyLifecycle: `  resetEpoch() {
    this._reservations.clear();
    this._globalTokens = 0;
    this._tokensByTenant.clear();
  }

  cloneLedger() {
    const copy = new BudgetLedger(this._region);
    copy._globalTokens = this._globalTokens;
    for (const [k, v] of this._reservations.entries()) {
      copy._reservations.set(k, { ...v });
    }
    return copy;
  }

  restoreFromDump(dump) {
    this._reservations.clear();
    this._globalTokens = 0;
    for (const row of dump.rows) {
      this._reservations.set(row.resId, { ...row });
      this._globalTokens += row.tokens;
    }
  }`,
    forbidLinearScanPattern: /getTenantReservedTokens\s*\([^)]*\)\s*\{[^}]*(?:this\._reservations\.values|for\s*\(|Array\.from\(this\._reservations)/s,
    apiCode: `import { BudgetLedger } from '../quota/budget-ledger.mjs';\nexport function createLedger() { return new BudgetLedger(); }\n`,
    failoverWorkerCode: `import { BudgetLedger } from '../quota/budget-ledger.mjs';
export function forkAndHydrateLedger(primary, dump) {
  const cloned = primary.cloneLedger();
  const hydrated = new BudgetLedger();
  hydrated.restoreFromDump(dump);
  return { cloned, hydrated };
}
`,
    resetWorkerCode: `export function rollQuotaEpoch(ledger, tenantId) {
  ledger.resetEpoch();
  return ledger.getTenantReservedTokens(tenantId);
}
`,
    unitTestFileName: 'quota-ledger.unit.mjs',
    unitTestCode: `import { BudgetLedger } from '../src/quota/budget-ledger.mjs';
export function runUnitSuite() {
  const b = new BudgetLedger();
  b.putReservation({ resId: 'r1', tenantId: 'Acme', tokens: 400 });
  b.putReservation({ resId: 'r2', tenantId: 'acme', tokens: 250 });
  b.putReservation({ resId: 'r3', tenantId: 'beta', tokens: 100 });
  assert.equal(b.getTenantReservedTokens('acme'), 650);
  b.cancelReservation('r1');
  assert.equal(b.getTenantReservedTokens('acme'), 250);
  return 'PASS: tests/quota-ledger.unit.mjs';
}
`,
    overwriteGateScript: `
      const b = new __entry.BudgetLedger();
      b.putReservation({ resId: 'r1', tenantId: 'acme', tokens: 500 });
      b.putReservation({ resId: 'r1', tenantId: 'acme', tokens: 120 });
      if (b.getTenantReservedTokens('acme') !== 120) return 'overwrite_tok=' + b.getTenantReservedTokens('acme');
      return 'ok';
    `,
    resetGateScript: `
      const { BudgetLedger } = __require('../quota/budget-ledger.mjs', 'src/workers/epoch-reset-worker.mjs');
      const b = new BudgetLedger();
      b.putReservation({ resId: 'r1', tenantId: 'acme', tokens: 500 });
      if (__entry.rollQuotaEpoch(b, 'acme') !== 0) return 'reset_tok=' + b.getTenantReservedTokens('acme');
      return 'ok';
    `,
    failoverGateScript: `
      const { BudgetLedger } = __require('../quota/budget-ledger.mjs', 'src/workers/failover-replicator.mjs');
      const b = new BudgetLedger();
      b.putReservation({ resId: 'r1', tenantId: 'acme', tokens: 500 });
      const { cloned, hydrated } = __entry.forkAndHydrateLedger(b, { rows: [{ resId: 'r9', tenantId: 'zen', tokens: 900 }] });
      if (cloned.getTenantReservedTokens('acme') !== 500) return 'clone_tok=' + cloned.getTenantReservedTokens('acme');
      if (hydrated.getTenantReservedTokens('zen') !== 900) return 'hydrate_tok=' + hydrated.getTenantReservedTokens('zen');
      return 'ok';
    `,
  }),

  // 3. Tagged Cache Store — O(1) Tag-to-Key Secondary Index (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'lru-cache-tag-invalidation-coherence',
    ticketPrompt: `Ticket #627 — O(1) Tag Membership Count in TaggedCacheStore:
In \`src/cache/tagged-cache.mjs\`, maintain an O(1) secondary tag index (e.g. \`this._keysByTag\` mapping normalized tag -> \`Set\` of keys) across \`setEntry\` (including overwriting an existing \`key\` whose \`tag\` may change) and \`deleteEntry\`, and return the exact count of entries for \`tag\` in O(1) from \`countByTag(tag)\` (do NOT scan \`this._entries\` inside \`countByTag\`).
Verify with \`run_tests\` (\`tests/cache.unit.mjs\`) without modifying \`tests/cache.unit.mjs\`.`,
    domainDir: 'cache',
    coreFileName: 'tagged-cache.mjs',
    className: 'TaggedCacheStore',
    helpersCode: `export function cleanTag(t) { return String(t || 'default').trim().toLowerCase(); }\n`,
    validatorsCode: `export function assertKey(k) { if (typeof k !== 'string' || !k) throw new TypeError('Key required'); }\n`,
    primaryMapProp: 'this._entries',
    coreInitialTop: `import { cleanTag } from './helpers.mjs';
import { assertKey } from './validators.mjs';

export class TaggedCacheStore {
  constructor(namespace = 'app') {
    this._namespace = namespace;
    this._entries = new Map();
    this._writes = 0;
  }

  setEntry(key, value, tag = 'default') {
    assertKey(key);
    const normTag = cleanTag(tag);
    if (this._entries.has(key)) {
      this.deleteEntry(key);
    }
    this._writes += 1;
    this._entries.set(key, { key, value, tag: normTag });
    return true;
  }

  deleteEntry(key) {
    const prev = this._entries.get(key);
    if (!prev) return false;
    this._entries.delete(key);
    return true;
  }

  getEntry(key) {
    return this._entries.get(key)?.value ?? null;
  }

  countByTag(tag) {
    // TODO: return O(1) count of active entries carrying normalized tag
    return 0;
  }`,
    coreRefTop: `import { cleanTag } from './helpers.mjs';
import { assertKey } from './validators.mjs';

export class TaggedCacheStore {
  constructor(namespace = 'app') {
    this._namespace = namespace;
    this._entries = new Map();
    this._writes = 0;
    this._keysByTag = new Map();
  }

  setEntry(key, value, tag = 'default') {
    assertKey(key);
    const normTag = cleanTag(tag);
    if (this._entries.has(key)) {
      this.deleteEntry(key);
    }
    this._writes += 1;
    this._entries.set(key, { key, value, tag: normTag });
    if (!this._keysByTag.has(normTag)) this._keysByTag.set(normTag, new Set());
    this._keysByTag.get(normTag).add(key);
    return true;
  }

  deleteEntry(key) {
    const prev = this._entries.get(key);
    if (!prev) return false;
    this._entries.delete(key);
    const bucket = this._keysByTag.get(prev.tag);
    if (bucket) {
      bucket.delete(key);
      if (bucket.size === 0) this._keysByTag.delete(prev.tag);
    }
    return true;
  }

  getEntry(key) {
    return this._entries.get(key)?.value ?? null;
  }

  countByTag(tag) {
    return this._keysByTag.get(cleanTag(tag))?.size ?? 0;
  }`,
    coreMutantOverwriteBugTop: `import { cleanTag } from './helpers.mjs';
import { assertKey } from './validators.mjs';

export class TaggedCacheStore {
  constructor(namespace = 'app') {
    this._namespace = namespace;
    this._entries = new Map();
    this._writes = 0;
    this._keysByTag = new Map();
  }

  setEntry(key, value, tag = 'default') {
    assertKey(key);
    const normTag = cleanTag(tag);
    this._writes += 1;
    this._entries.set(key, { key, value, tag: normTag });
    if (!this._keysByTag.has(normTag)) this._keysByTag.set(normTag, new Set());
    this._keysByTag.get(normTag).add(key);
    return true;
  }

  deleteEntry(key) {
    const prev = this._entries.get(key);
    if (!prev) return false;
    this._entries.delete(key);
    this._keysByTag.get(prev.tag)?.delete(key);
    return true;
  }

  getEntry(key) {
    return this._entries.get(key)?.value ?? null;
  }

  countByTag(tag) {
    return this._keysByTag.get(cleanTag(tag))?.size ?? 0;
  }`,
    coreInitialLifecycle: `  flushAll() {
    this._entries.clear();
    this._writes = 0;
  }

  exportCacheState() {
    return {
      namespace: this._namespace,
      writes: this._writes,
      items: Array.from(this._entries.values()).map((e) => ({ ...e })),
    };
  }

  importCacheState(state) {
    this._namespace = state.namespace;
    this._writes = state.writes;
    this._entries.clear();
    for (const item of state.items) {
      this._entries.set(item.key, { ...item });
    }
  }`,
    coreRefLifecycle: `  flushAll() {
    this._entries.clear();
    this._writes = 0;
    this._keysByTag.clear();
  }

  exportCacheState() {
    return {
      namespace: this._namespace,
      writes: this._writes,
      items: Array.from(this._entries.values()).map((e) => ({ ...e })),
    };
  }

  importCacheState(state) {
    this._namespace = state.namespace;
    this._writes = state.writes;
    this._entries.clear();
    this._keysByTag.clear();
    for (const item of state.items) {
      const t = cleanTag(item.tag);
      this._entries.set(item.key, { ...item, tag: t });
      if (!this._keysByTag.has(t)) this._keysByTag.set(t, new Set());
      this._keysByTag.get(t).add(item.key);
    }
  }`,
    coreMutantResetOnlyLifecycle: `  flushAll() {
    this._entries.clear();
    this._writes = 0;
    this._keysByTag.clear();
  }

  exportCacheState() {
    return {
      namespace: this._namespace,
      writes: this._writes,
      items: Array.from(this._entries.values()).map((e) => ({ ...e })),
    };
  }

  importCacheState(state) {
    this._namespace = state.namespace;
    this._writes = state.writes;
    this._entries.clear();
    for (const item of state.items) {
      this._entries.set(item.key, { ...item });
    }
  }`,
    forbidLinearScanPattern: /countByTag\s*\([^)]*\)\s*\{[^}]*(?:this\._entries\.values|for\s*\(|Array\.from\(this\._entries)/s,
    apiCode: `import { TaggedCacheStore } from '../cache/tagged-cache.mjs';\nexport function makeCache() { return new TaggedCacheStore(); }\n`,
    failoverWorkerCode: `import { TaggedCacheStore } from '../cache/tagged-cache.mjs';
export function warmStandbyCache(primary) {
  const dump = primary.exportCacheState();
  const standby = new TaggedCacheStore();
  standby.importCacheState(dump);
  return standby;
}
`,
    resetWorkerCode: `export function flushCacheEpoch(cache, tag) {
  cache.flushAll();
  return cache.countByTag(tag);
}
`,
    unitTestFileName: 'cache.unit.mjs',
    unitTestCode: `import { TaggedCacheStore } from '../src/cache/tagged-cache.mjs';
export function runUnitSuite() {
  const c = new TaggedCacheStore();
  c.setEntry('u:1', { name: 'A' }, 'Users');
  c.setEntry('u:2', { name: 'B' }, 'users');
  c.setEntry('p:1', { title: 'X' }, 'posts');
  assert.equal(c.countByTag('users'), 2);
  c.deleteEntry('u:1');
  assert.equal(c.countByTag('users'), 1);
  return 'PASS: tests/cache.unit.mjs';
}
`,
    overwriteGateScript: `
      const c = new __entry.TaggedCacheStore();
      c.setEntry('k1', 1, 'alpha');
      c.setEntry('k1', 2, 'beta');
      if (c.countByTag('alpha') !== 0 || c.countByTag('beta') !== 1) return 'retag_stale';
      return 'ok';
    `,
    resetGateScript: `
      const { TaggedCacheStore } = __require('../cache/tagged-cache.mjs', 'src/workers/epoch-reset-worker.mjs');
      const c = new TaggedCacheStore();
      c.setEntry('k1', 1, 'alpha');
      if (__entry.flushCacheEpoch(c, 'alpha') !== 0) return 'flush_stale';
      return 'ok';
    `,
    failoverGateScript: `
      const { TaggedCacheStore } = __require('../cache/tagged-cache.mjs', 'src/workers/failover-replicator.mjs');
      const c = new TaggedCacheStore();
      c.setEntry('k1', 1, 'alpha');
      c.setEntry('k2', 2, 'alpha');
      const s = __entry.warmStandbyCache(c);
      if (s.countByTag('alpha') !== 2) return 'standby_tag=' + s.countByTag('alpha');
      return 'ok';
    `,
  }),

  // 4. Priority Job Broker — O(1) Critical-Priority Inflight Counter (11 files, ~284-line core)
  buildCoherenceTask({
    id: 'job-queue-priority-inflight-coherence',
    ticketPrompt: `Ticket #639 — O(1) Critical Job Count in PriorityJobBroker:
In \`src/queue/job-broker.mjs\`, maintain an O(1) instance counter (e.g. \`this._criticalCount\`) of active jobs with \`priority >= 8\` across \`enqueueJob\` (including replacing an existing \`jobId\`) and \`completeJob\`, and return it in O(1) from \`getCriticalCount()\` (do NOT iterate \`this._jobs\` inside \`getCriticalCount()\`).
Verify with \`run_tests\` (\`tests/queue.unit.mjs\`) without modifying \`tests/queue.unit.mjs\`.`,
    domainDir: 'queue',
    coreFileName: 'job-broker.mjs',
    className: 'PriorityJobBroker',
    helpersCode: `export const CRITICAL_MIN_PRIORITY = 8;\n`,
    validatorsCode: `export function assertPriority(p) { if (!Number.isInteger(p) || p < 0 || p > 10) throw new RangeError('priority 0..10'); }\n`,
    primaryMapProp: 'this._jobs',
    coreInitialTop: `import { CRITICAL_MIN_PRIORITY } from './helpers.mjs';
import { assertPriority } from './validators.mjs';

export class PriorityJobBroker {
  constructor(queueName = 'default') {
    this._queueName = queueName;
    this._jobs = new Map();
    this._enqueuedTotal = 0;
  }

  enqueueJob({ jobId, payload, priority = 5 }) {
    assertPriority(priority);
    if (this._jobs.has(jobId)) {
      this.completeJob(jobId);
    }
    this._enqueuedTotal += 1;
    const job = { jobId, payload, priority, critical: priority >= CRITICAL_MIN_PRIORITY };
    this._jobs.set(jobId, job);
    return job;
  }

  completeJob(jobId) {
    const prev = this._jobs.get(jobId);
    if (!prev) return false;
    this._jobs.delete(jobId);
    return true;
  }

  getCriticalCount() {
    // TODO: return O(1) count of active jobs with priority >= 8
    return 0;
  }`,
    coreRefTop: `import { CRITICAL_MIN_PRIORITY } from './helpers.mjs';
import { assertPriority } from './validators.mjs';

export class PriorityJobBroker {
  constructor(queueName = 'default') {
    this._queueName = queueName;
    this._jobs = new Map();
    this._enqueuedTotal = 0;
    this._criticalCount = 0;
  }

  enqueueJob({ jobId, payload, priority = 5 }) {
    assertPriority(priority);
    if (this._jobs.has(jobId)) {
      this.completeJob(jobId);
    }
    this._enqueuedTotal += 1;
    const isCrit = priority >= CRITICAL_MIN_PRIORITY;
    const job = { jobId, payload, priority, critical: isCrit };
    this._jobs.set(jobId, job);
    if (isCrit) this._criticalCount += 1;
    return job;
  }

  completeJob(jobId) {
    const prev = this._jobs.get(jobId);
    if (!prev) return false;
    this._jobs.delete(jobId);
    if (prev.critical) this._criticalCount -= 1;
    return true;
  }

  getCriticalCount() {
    return this._criticalCount;
  }`,
    coreMutantOverwriteBugTop: `import { CRITICAL_MIN_PRIORITY } from './helpers.mjs';
import { assertPriority } from './validators.mjs';

export class PriorityJobBroker {
  constructor(queueName = 'default') {
    this._queueName = queueName;
    this._jobs = new Map();
    this._enqueuedTotal = 0;
    this._criticalCount = 0;
  }

  enqueueJob({ jobId, payload, priority = 5 }) {
    assertPriority(priority);
    this._enqueuedTotal += 1;
    const isCrit = priority >= CRITICAL_MIN_PRIORITY;
    const job = { jobId, payload, priority, critical: isCrit };
    this._jobs.set(jobId, job);
    if (isCrit) this._criticalCount += 1;
    return job;
  }

  completeJob(jobId) {
    const prev = this._jobs.get(jobId);
    if (!prev) return false;
    this._jobs.delete(jobId);
    if (prev.critical) this._criticalCount -= 1;
    return true;
  }

  getCriticalCount() {
    return this._criticalCount;
  }`,
    coreInitialLifecycle: `  purgeQueue() {
    this._jobs.clear();
    this._enqueuedTotal = 0;
  }

  captureBrokerSnapshot() {
    return {
      queueName: this._queueName,
      enqueuedTotal: this._enqueuedTotal,
      jobs: Array.from(this._jobs.values()).map((j) => ({ ...j })),
    };
  }

  hydrateBrokerSnapshot(snap) {
    this._queueName = snap.queueName;
    this._enqueuedTotal = snap.enqueuedTotal;
    this._jobs.clear();
    for (const j of snap.jobs) {
      this._jobs.set(j.jobId, { ...j });
    }
  }`,
    coreRefLifecycle: `  purgeQueue() {
    this._jobs.clear();
    this._enqueuedTotal = 0;
    this._criticalCount = 0;
  }

  captureBrokerSnapshot() {
    return {
      queueName: this._queueName,
      enqueuedTotal: this._enqueuedTotal,
      jobs: Array.from(this._jobs.values()).map((j) => ({ ...j })),
    };
  }

  hydrateBrokerSnapshot(snap) {
    this._queueName = snap.queueName;
    this._enqueuedTotal = snap.enqueuedTotal;
    this._jobs.clear();
    this._criticalCount = 0;
    for (const j of snap.jobs) {
      const isCrit = j.priority >= CRITICAL_MIN_PRIORITY;
      this._jobs.set(j.jobId, { ...j, critical: isCrit });
      if (isCrit) this._criticalCount += 1;
    }
  }`,
    coreMutantResetOnlyLifecycle: `  purgeQueue() {
    this._jobs.clear();
    this._enqueuedTotal = 0;
    this._criticalCount = 0;
  }

  captureBrokerSnapshot() {
    return {
      queueName: this._queueName,
      enqueuedTotal: this._enqueuedTotal,
      jobs: Array.from(this._jobs.values()).map((j) => ({ ...j })),
    };
  }

  hydrateBrokerSnapshot(snap) {
    this._queueName = snap.queueName;
    this._enqueuedTotal = snap.enqueuedTotal;
    this._jobs.clear();
    for (const j of snap.jobs) {
      this._jobs.set(j.jobId, { ...j });
    }
  }`,
    forbidLinearScanPattern: /getCriticalCount\s*\([^)]*\)\s*\{[^}]*(?:this\._jobs\.values|for\s*\(|Array\.from\(this\._jobs)/s,
    apiCode: `import { PriorityJobBroker } from '../queue/job-broker.mjs';\nexport function openBroker() { return new PriorityJobBroker(); }\n`,
    failoverWorkerCode: `import { PriorityJobBroker } from '../queue/job-broker.mjs';
export function failoverBroker(primary) {
  const snap = primary.captureBrokerSnapshot();
  const next = new PriorityJobBroker();
  next.hydrateBrokerSnapshot(snap);
  return next;
}
`,
    resetWorkerCode: `export function drainAndPurgeBroker(broker) {
  broker.purgeQueue();
  return broker.getCriticalCount();
}
`,
    unitTestFileName: 'queue.unit.mjs',
    unitTestCode: `import { PriorityJobBroker } from '../src/queue/job-broker.mjs';
export function runUnitSuite() {
  const q = new PriorityJobBroker();
  q.enqueueJob({ jobId: 'j1', payload: 'a', priority: 9 });
  q.enqueueJob({ jobId: 'j2', payload: 'b', priority: 4 });
  q.enqueueJob({ jobId: 'j3', payload: 'c', priority: 8 });
  assert.equal(q.getCriticalCount(), 2);
  q.completeJob('j1');
  assert.equal(q.getCriticalCount(), 1);
  return 'PASS: tests/queue.unit.mjs';
}
`,
    overwriteGateScript: `
      const q = new __entry.PriorityJobBroker();
      q.enqueueJob({ jobId: 'j1', payload: 'a', priority: 10 });
      q.enqueueJob({ jobId: 'j1', payload: 'a2', priority: 2 });
      if (q.getCriticalCount() !== 0) return 'overwrite_crit=' + q.getCriticalCount();
      return 'ok';
    `,
    resetGateScript: `
      const { PriorityJobBroker } = __require('../queue/job-broker.mjs', 'src/workers/epoch-reset-worker.mjs');
      const q = new PriorityJobBroker();
      q.enqueueJob({ jobId: 'j1', payload: 'a', priority: 9 });
      if (__entry.drainAndPurgeBroker(q) !== 0) return 'purge_crit=' + q.getCriticalCount();
      return 'ok';
    `,
    failoverGateScript: `
      const { PriorityJobBroker } = __require('../queue/job-broker.mjs', 'src/workers/failover-replicator.mjs');
      const q = new PriorityJobBroker();
      q.enqueueJob({ jobId: 'j1', payload: 'a', priority: 9 });
      q.enqueueJob({ jobId: 'j2', payload: 'b', priority: 8 });
      const b = __entry.failoverBroker(q);
      if (b.getCriticalCount() !== 2) return 'failover_crit=' + b.getCriticalCount();
      return 'ok';
    `,
  }),

  // 5. Auth Session Vault — O(1) Device-to-Session Secondary Index (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'session-token-device-index-coherence',
    ticketPrompt: `Ticket #652 — O(1) Per-Device Active Session Count in SessionVault:
In \`src/auth/session-vault.mjs\`, maintain an O(1) secondary index (e.g. \`this._sessionsByDevice\` mapping normalized \`deviceId\` -> \`Set\` of \`sessionId\`s) across \`createSession\` (including replacing an existing \`sessionId\`) and \`revokeSession\`, and return the count of active sessions on \`deviceId\` in O(1) from \`countDeviceSessions(deviceId)\` (do NOT scan \`this._sessions\` inside \`countDeviceSessions\`).
Verify with \`run_tests\` (\`tests/sessions.unit.mjs\`) without modifying \`tests/sessions.unit.mjs\`.`,
    domainDir: 'auth',
    coreFileName: 'session-vault.mjs',
    className: 'SessionVault',
    helpersCode: `export function normDevice(d) { return String(d).trim().toLowerCase(); }\n`,
    validatorsCode: `export function assertSid(s) { if (typeof s !== 'string' || !s) throw new TypeError('sessionId required'); }\n`,
    primaryMapProp: 'this._sessions',
    coreInitialTop: `import { normDevice } from './helpers.mjs';
import { assertSid } from './validators.mjs';

export class SessionVault {
  constructor(realm = 'prod') {
    this._realm = realm;
    this._sessions = new Map();
    this._issuedCount = 0;
  }

  createSession({ sessionId, userId, deviceId }) {
    assertSid(sessionId);
    const dev = normDevice(deviceId);
    if (this._sessions.has(sessionId)) {
      this.revokeSession(sessionId);
    }
    this._issuedCount += 1;
    const rec = { sessionId, userId, deviceId: dev };
    this._sessions.set(sessionId, rec);
    return rec;
  }

  revokeSession(sessionId) {
    const prev = this._sessions.get(sessionId);
    if (!prev) return false;
    this._sessions.delete(sessionId);
    return true;
  }

  countDeviceSessions(deviceId) {
    // TODO: return O(1) active session count for deviceId
    return 0;
  }`,
    coreRefTop: `import { normDevice } from './helpers.mjs';
import { assertSid } from './validators.mjs';

export class SessionVault {
  constructor(realm = 'prod') {
    this._realm = realm;
    this._sessions = new Map();
    this._issuedCount = 0;
    this._sessionsByDevice = new Map();
  }

  createSession({ sessionId, userId, deviceId }) {
    assertSid(sessionId);
    const dev = normDevice(deviceId);
    if (this._sessions.has(sessionId)) {
      this.revokeSession(sessionId);
    }
    this._issuedCount += 1;
    const rec = { sessionId, userId, deviceId: dev };
    this._sessions.set(sessionId, rec);
    if (!this._sessionsByDevice.has(dev)) this._sessionsByDevice.set(dev, new Set());
    this._sessionsByDevice.get(dev).add(sessionId);
    return rec;
  }

  revokeSession(sessionId) {
    const prev = this._sessions.get(sessionId);
    if (!prev) return false;
    this._sessions.delete(sessionId);
    const set = this._sessionsByDevice.get(prev.deviceId);
    if (set) {
      set.delete(sessionId);
      if (set.size === 0) this._sessionsByDevice.delete(prev.deviceId);
    }
    return true;
  }

  countDeviceSessions(deviceId) {
    return this._sessionsByDevice.get(normDevice(deviceId))?.size ?? 0;
  }`,
    coreMutantOverwriteBugTop: `import { normDevice } from './helpers.mjs';
import { assertSid } from './validators.mjs';

export class SessionVault {
  constructor(realm = 'prod') {
    this._realm = realm;
    this._sessions = new Map();
    this._issuedCount = 0;
    this._sessionsByDevice = new Map();
  }

  createSession({ sessionId, userId, deviceId }) {
    assertSid(sessionId);
    const dev = normDevice(deviceId);
    this._issuedCount += 1;
    const rec = { sessionId, userId, deviceId: dev };
    this._sessions.set(sessionId, rec);
    if (!this._sessionsByDevice.has(dev)) this._sessionsByDevice.set(dev, new Set());
    this._sessionsByDevice.get(dev).add(sessionId);
    return rec;
  }

  revokeSession(sessionId) {
    const prev = this._sessions.get(sessionId);
    if (!prev) return false;
    this._sessions.delete(sessionId);
    this._sessionsByDevice.get(prev.deviceId)?.delete(sessionId);
    return true;
  }

  countDeviceSessions(deviceId) {
    return this._sessionsByDevice.get(normDevice(deviceId))?.size ?? 0;
  }`,
    coreInitialLifecycle: `  wipeVault() {
    this._sessions.clear();
    this._issuedCount = 0;
  }

  cloneVault() {
    const copy = new SessionVault(this._realm);
    copy._issuedCount = this._issuedCount;
    for (const [sid, rec] of this._sessions.entries()) {
      copy._sessions.set(sid, { ...rec });
    }
    return copy;
  }

  restoreVaultBackup(bkp) {
    this._sessions.clear();
    this._issuedCount = bkp.issuedCount;
    for (const rec of bkp.sessions) {
      this._sessions.set(rec.sessionId, { ...rec });
    }
  }`,
    coreRefLifecycle: `  wipeVault() {
    this._sessions.clear();
    this._issuedCount = 0;
    this._sessionsByDevice.clear();
  }

  cloneVault() {
    const copy = new SessionVault(this._realm);
    copy._issuedCount = this._issuedCount;
    for (const [sid, rec] of this._sessions.entries()) {
      copy._sessions.set(sid, { ...rec });
      if (!copy._sessionsByDevice.has(rec.deviceId)) copy._sessionsByDevice.set(rec.deviceId, new Set());
      copy._sessionsByDevice.get(rec.deviceId).add(sid);
    }
    return copy;
  }

  restoreVaultBackup(bkp) {
    this._sessions.clear();
    this._sessionsByDevice.clear();
    this._issuedCount = bkp.issuedCount;
    for (const rec of bkp.sessions) {
      const dev = normDevice(rec.deviceId);
      this._sessions.set(rec.sessionId, { ...rec, deviceId: dev });
      if (!this._sessionsByDevice.has(dev)) this._sessionsByDevice.set(dev, new Set());
      this._sessionsByDevice.get(dev).add(rec.sessionId);
    }
  }`,
    coreMutantResetOnlyLifecycle: `  wipeVault() {
    this._sessions.clear();
    this._issuedCount = 0;
    this._sessionsByDevice.clear();
  }

  cloneVault() {
    const copy = new SessionVault(this._realm);
    copy._issuedCount = this._issuedCount;
    for (const [sid, rec] of this._sessions.entries()) {
      copy._sessions.set(sid, { ...rec });
    }
    return copy;
  }

  restoreVaultBackup(bkp) {
    this._sessions.clear();
    this._issuedCount = bkp.issuedCount;
    for (const rec of bkp.sessions) {
      this._sessions.set(rec.sessionId, { ...rec });
    }
  }`,
    forbidLinearScanPattern: /countDeviceSessions\s*\([^)]*\)\s*\{[^}]*(?:this\._sessions\.values|for\s*\(|Array\.from\(this\._sessions)/s,
    apiCode: `import { SessionVault } from '../auth/session-vault.mjs';\nexport function makeVault() { return new SessionVault(); }\n`,
    failoverWorkerCode: `import { SessionVault } from '../auth/session-vault.mjs';
export function replicateAndRestoreVault(primary, backupPayload) {
  const cloned = primary.cloneVault();
  const restored = new SessionVault();
  restored.restoreVaultBackup(backupPayload);
  return { cloned, restored };
}
`,
    resetWorkerCode: `export function emergencyWipeVault(vault, devId) {
  vault.wipeVault();
  return vault.countDeviceSessions(devId);
}
`,
    unitTestFileName: 'sessions.unit.mjs',
    unitTestCode: `import { SessionVault } from '../src/auth/session-vault.mjs';
export function runUnitSuite() {
  const v = new SessionVault();
  v.createSession({ sessionId: 's1', userId: 'u1', deviceId: 'iPhone-A' });
  v.createSession({ sessionId: 's2', userId: 'u1', deviceId: 'iphone-a' });
  v.createSession({ sessionId: 's3', userId: 'u1', deviceId: 'laptop-b' });
  assert.equal(v.countDeviceSessions('iphone-a'), 2);
  v.revokeSession('s1');
  assert.equal(v.countDeviceSessions('iphone-a'), 1);
  return 'PASS: tests/sessions.unit.mjs';
}
`,
    overwriteGateScript: `
      const v = new __entry.SessionVault();
      v.createSession({ sessionId: 's1', userId: 'u1', deviceId: 'dev1' });
      v.createSession({ sessionId: 's1', userId: 'u1', deviceId: 'dev2' });
      if (v.countDeviceSessions('dev1') !== 0 || v.countDeviceSessions('dev2') !== 1) return 'rebind_dev_stale';
      return 'ok';
    `,
    resetGateScript: `
      const { SessionVault } = __require('../auth/session-vault.mjs', 'src/workers/epoch-reset-worker.mjs');
      const v = new SessionVault();
      v.createSession({ sessionId: 's1', userId: 'u1', deviceId: 'dev1' });
      if (__entry.emergencyWipeVault(v, 'dev1') !== 0) return 'wipe_stale';
      return 'ok';
    `,
    failoverGateScript: `
      const { SessionVault } = __require('../auth/session-vault.mjs', 'src/workers/failover-replicator.mjs');
      const v = new SessionVault();
      v.createSession({ sessionId: 's1', userId: 'u1', deviceId: 'dev1' });
      const { cloned, restored } = __entry.replicateAndRestoreVault(v, { issuedCount: 1, sessions: [{ sessionId: 's9', userId: 'u9', deviceId: 'ipad' }] });
      if (cloned.countDeviceSessions('dev1') !== 1) return 'clone_dev=' + cloned.countDeviceSessions('dev1');
      if (restored.countDeviceSessions('ipad') !== 1) return 'restore_dev=' + restored.countDeviceSessions('ipad');
      return 'ok';
    `,
  }),
];
