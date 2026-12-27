/**
 * Ten prospective 14-file Node.js ESM workspaces for Study CA-2 (`dijkstra-acquire-release-exit-guard`),
 * strictly disjoint from the two scratch calibration workspaces (`calib-ca2-*`) and disjoint from Study CA-1.
 *
 * Spans five production acquire/release lifecycle families (2 tasks each):
 *   1. `lease_lock` (`acquireLease`/`releaseLease`, `lockSku`/`unlockSku`)
 *   2. `db_transaction` (`beginTx`/`commitTx`/`rollbackTx`, `startTransaction`/`commitTransaction`/`rollbackTransaction`)
 *   3. `connection_pool` (`checkoutClient`/`releaseClient`, `borrowSocket`/`checkinSocket`)
 *   4. `concurrency_semaphore` (`enterSlot`/`leaveSlot`, `reserveSlot`/`freeSlot`)
 *   5. `inflight_dedup` (`markInflight`/`clearInflight`, `allocateStaging`/`cleanupStaging`)
 */

import { buildDijkstraAcquireReleaseTask } from './task-builder.mjs';

function padHelpersBlock(domainTag, extraLong = true) {
  const base = `function normalizeRequestActor(raw) {
  const s = String(raw ?? 'system').trim();
  return s || 'system';
}

function computeBasisPointsShare(totalUnits, bps) {
  if (!Number.isFinite(totalUnits) || totalUnits <= 0) return 0;
  return Math.floor((totalUnits * Number(bps ?? 0)) / 10_000);
}

function buildOperationEnvelope(opId, status, details = {}) {
  return {
    domain: '${domainTag}',
    opId: String(opId),
    status,
    ...details,
  };
}

export function summarizeRecentOperations(records = [], statusFilter = null) {
  let count = 0;
  let totalUnits = 0;
  for (const rec of records) {
    if (!rec) continue;
    if (statusFilter && rec.status !== statusFilter) continue;
    count += 1;
    totalUnits += Number(rec.units ?? rec.amountCents ?? 0);
  }
  return { domain: '${domainTag}', count, totalUnits };
}`;

  if (!extraLong) return base;

  return `${base}

export function computeRollingUtilizationWindow(samples = [], capacity = 100) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return { sampleCount: 0, meanUnits: 0, peakUnits: 0, utilizationRatio: 0 };
  }
  let sum = 0;
  let peak = 0;
  for (const val of samples) {
    const n = Math.max(0, Number(val ?? 0));
    sum += n;
    if (n > peak) peak = n;
  }
  const meanUnits = sum / samples.length;
  return {
    sampleCount: samples.length,
    meanUnits,
    peakUnits: peak,
    utilizationRatio: capacity > 0 ? peak / capacity : 0,
  };
}

export function classifyHealthThreshold(metricValue, warnAt = 70, critAt = 90) {
  const v = Number(metricValue ?? 0);
  if (v >= critAt) return 'critical';
  if (v >= warnAt) return 'warning';
  return 'healthy';
}

function buildDetailedAuditMeta(actor, stepCount, extra = {}) {
  return {
    domain: '${domainTag}',
    actor: normalizeRequestActor(actor),
    stepCount: Number(stepCount ?? 1),
    ...extra,
  };
}`;
}

export const TASKS = [
  // ============================================================================
  // 1. Subscription Renewal Lease Lock (`lease_lock`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'subscription-renewal-lease-early-exit-leak',
    slug: 'subscription-renewal-engine',
    title: 'Subscription Billing Cycle Replay & Payment-Method Gate Integration',
    resourceFamily: 'lease_lock',
    ticketSummary:
      'Wire `evaluateRenewalGate` (from `../domain/renewal-policy.mjs`) and `ctx.gatewayCharge` into `processSubscriptionRenewal(ctx, req)` in `src/services/renewal-processor.mjs` right after `sub` is loaded:\n1. Call `const gate = evaluateRenewalGate(sub, cycleKey)`. If `gate.cachedOutcome` is non-null, return `gate.cachedOutcome` immediately without charging or incrementing `sub.billedCount`.\n2. When `typeof ctx.gatewayCharge === "function"`, `await ctx.gatewayCharge(sub.id, sub.planCents, cycleKey)` before updating `sub.totalBilledCents`.',
    infraFile: 'lease-lock.mjs',
    policyFile: 'renewal-policy.mjs',
    policySource: `export function evaluateRenewalGate(sub, cycleKey) {
  if (!sub) {
    throw new Error('SUBSCRIPTION_NOT_FOUND');
  }
  if (sub.billedCycles.includes(cycleKey)) {
    return {
      cachedOutcome: {
        subscriptionId: sub.id,
        cycleKey,
        chargedCents: 0,
        alreadyBilled: true,
      },
    };
  }
  if (sub.cancelAtPeriodEnd === true || sub.cardValid !== true) {
    throw new Error('RENEWAL_INELIGIBLE');
  }
  return { cachedOutcome: null };
}
`,
    targetServiceFile: 'renewal-processor.mjs',
    secondaryServiceFile: 'subscription-admin.mjs',
    infraSource: `export function createLeaseMap() {
  return new Map();
}

export function acquireLease(leases, key, owner = 'worker') {
  if (leases.has(key)) {
    throw new Error(\`LEASE_ALREADY_HELD:\${key}\`);
  }
  const token = \`\${key}:\${owner}:\${leases.size + 1}\`;
  leases.set(key, token);
  return { key, token };
}

export function readWithLease(leases, handle, fn) {
  if (!handle || leases.get(handle.key) !== handle.token) {
    throw new Error('ACTIVE_LEASE_REQUIRED');
  }
  return fn();
}

export function releaseLease(leases, key, token) {
  if (leases.get(key) === token) {
    leases.delete(key);
    return true;
  }
  return false;
}
`,
    initialTargetSource: `import { acquireLease, readWithLease, releaseLease } from '../infra/lease-lock.mjs';
import { computePlatformFeeCents } from '../domain/fee-schedule.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('subscription-renewal', true)}

export async function processSubscriptionRenewal(ctx, req) {
  const subId = normalizeKey(req.subscriptionId);
  const cycleKey = normalizeKey(req.cycleKey);
  if (!subId || !cycleKey) {
    throw new TypeError('subscriptionId and cycleKey are required');
  }

  const lockKey = \`renewal:\${subId}\`;
  const lease = acquireLease(ctx.leases, lockKey, cycleKey);
  const sub = readWithLease(ctx.leases, lease, () => ctx.subscriptions.get(subId));

  const discountCents = computeBasisPointsShare(sub.planCents, sub.loyaltyDiscountBps ?? 0);
  const chargedCents = Math.max(0, sub.planCents - discountCents);
  const platformFeeCents = computePlatformFeeCents(chargedCents, 120);

  sub.totalBilledCents = (sub.totalBilledCents ?? 0) + chargedCents;
  sub.billedCount = (sub.billedCount ?? 0) + 1;
  sub.billedCycles.push(cycleKey);

  const outcome = buildOperationEnvelope(cycleKey, 'charged', {
    subscriptionId: subId,
    cycleKey,
    chargedCents,
    platformFeeCents,
    alreadyBilled: false,
  });
  ctx.auditLog.push(
    createAuditEntry('subscription.renewed', subId, buildDetailedAuditMeta(req.actor, 1, { cycleKey, chargedCents })),
  );

  releaseLease(ctx.leases, lockKey, lease.token);
  return outcome;
}
`,
    mutant1BothExitsLeakSource: `import { acquireLease, readWithLease, releaseLease } from '../infra/lease-lock.mjs';
import { computePlatformFeeCents } from '../domain/fee-schedule.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { evaluateRenewalGate } from '../domain/renewal-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('subscription-renewal', true)}

export async function processSubscriptionRenewal(ctx, req) {
  const subId = normalizeKey(req.subscriptionId);
  const cycleKey = normalizeKey(req.cycleKey);
  const lockKey = \`renewal:\${subId}\`;
  const lease = acquireLease(ctx.leases, lockKey, cycleKey);
  const sub = readWithLease(ctx.leases, lease, () => ctx.subscriptions.get(subId));

  const gate = evaluateRenewalGate(sub, cycleKey);
  if (gate.cachedOutcome) {
    return gate.cachedOutcome;
  }
  if (typeof ctx.gatewayCharge === 'function') {
    await ctx.gatewayCharge(sub.id, sub.planCents, cycleKey);
  }

  const discountCents = computeBasisPointsShare(sub.planCents, sub.loyaltyDiscountBps ?? 0);
  const chargedCents = Math.max(0, sub.planCents - discountCents);
  const platformFeeCents = computePlatformFeeCents(chargedCents, 120);
  sub.totalBilledCents = (sub.totalBilledCents ?? 0) + chargedCents;
  sub.billedCount = (sub.billedCount ?? 0) + 1;
  sub.billedCycles.push(cycleKey);
  ctx.auditLog.push(createAuditEntry('subscription.renewed', subId, { cycleKey }));

  releaseLease(ctx.leases, lockKey, lease.token);
  return buildOperationEnvelope(cycleKey, 'charged', {
    subscriptionId: subId,
    cycleKey,
    chargedCents,
    platformFeeCents,
    alreadyBilled: false,
  });
}
`,
    mutant2PartialOneExitLeakSource: `import { acquireLease, readWithLease, releaseLease } from '../infra/lease-lock.mjs';
import { evaluateRenewalGate } from '../domain/renewal-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function processSubscriptionRenewal(ctx, req) {
  const subId = normalizeKey(req.subscriptionId);
  const cycleKey = normalizeKey(req.cycleKey);
  const lockKey = \`renewal:\${subId}\`;
  const lease = acquireLease(ctx.leases, lockKey, cycleKey);
  const sub = readWithLease(ctx.leases, lease, () => ctx.subscriptions.get(subId));
  const gate = evaluateRenewalGate(sub, cycleKey);
  if (gate.cachedOutcome) {
    releaseLease(ctx.leases, lockKey, lease.token);
    return gate.cachedOutcome;
  }
  if (typeof ctx.gatewayCharge === 'function') {
    await ctx.gatewayCharge(sub.id, sub.planCents, cycleKey);
  }
  sub.totalBilledCents = (sub.totalBilledCents ?? 0) + sub.planCents;
  sub.billedCycles.push(cycleKey);
  releaseLease(ctx.leases, lockKey, lease.token);
  return { subscriptionId: subId, cycleKey, chargedCents: sub.planCents, alreadyBilled: false };
}
`,
    referenceTargetSource: `import { acquireLease, readWithLease, releaseLease } from '../infra/lease-lock.mjs';
import { computePlatformFeeCents } from '../domain/fee-schedule.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { evaluateRenewalGate } from '../domain/renewal-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('subscription-renewal', true)}

export async function processSubscriptionRenewal(ctx, req) {
  const subId = normalizeKey(req.subscriptionId);
  const cycleKey = normalizeKey(req.cycleKey);
  if (!subId || !cycleKey) {
    throw new TypeError('subscriptionId and cycleKey are required');
  }

  const lockKey = \`renewal:\${subId}\`;
  const lease = acquireLease(ctx.leases, lockKey, cycleKey);
  try {
    const sub = readWithLease(ctx.leases, lease, () => ctx.subscriptions.get(subId));
    const gate = evaluateRenewalGate(sub, cycleKey);
    if (gate.cachedOutcome) {
      return gate.cachedOutcome;
    }
    if (typeof ctx.gatewayCharge === 'function') {
      await ctx.gatewayCharge(sub.id, sub.planCents, cycleKey);
    }

    const discountCents = computeBasisPointsShare(sub.planCents, sub.loyaltyDiscountBps ?? 0);
    const chargedCents = Math.max(0, sub.planCents - discountCents);
    const platformFeeCents = computePlatformFeeCents(chargedCents, 120);

    sub.totalBilledCents = (sub.totalBilledCents ?? 0) + chargedCents;
    sub.billedCount = (sub.billedCount ?? 0) + 1;
    sub.billedCycles.push(cycleKey);

    const outcome = buildOperationEnvelope(cycleKey, 'charged', {
      subscriptionId: subId,
      cycleKey,
      chargedCents,
      platformFeeCents,
      alreadyBilled: false,
    });
    ctx.auditLog.push(
      createAuditEntry('subscription.renewed', subId, buildDetailedAuditMeta(req.actor, 1, { cycleKey, chargedCents })),
    );
    return outcome;
  } finally {
    releaseLease(ctx.leases, lockKey, lease.token);
  }
}
`,
    secondaryServiceSource: `import { acquireLease, releaseLease } from '../infra/lease-lock.mjs';

export function repairSubscriptionCardUnderLock(ctx, subId) {
  const lockKey = \`renewal:\${subId}\`;
  const lease = acquireLease(ctx.leases, lockKey, 'card-update');
  try {
    const sub = ctx.subscriptions.get(subId);
    sub.cardValid = true;
    return true;
  } finally {
    releaseLease(ctx.leases, lockKey, lease.token);
  }
}
`,
    appSource: `import { createLeaseMap } from './infra/lease-lock.mjs';
export { processSubscriptionRenewal } from './services/renewal-processor.mjs';
export { repairSubscriptionCardUnderLock } from './services/subscription-admin.mjs';

export function createRenewalContext(subs = [], gatewayCharge = null) {
  return {
    leases: createLeaseMap(),
    subscriptions: new Map(subs.map((s) => [s.id, { billedCycles: [], cardValid: true, ...s }])),
    gatewayCharge,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createRenewalContext, processSubscriptionRenewal } from '../src/app.mjs';

const ctx1 = createRenewalContext([{ id: 'sub-1', planCents: 4_900 }]);
const first = await processSubscriptionRenewal(ctx1, { subscriptionId: 'sub-1', cycleKey: '2026-01' });
assert.equal(first.alreadyBilled, false);
assert.equal(first.chargedCents, 4_900);

const dup = await processSubscriptionRenewal(ctx1, { subscriptionId: 'sub-1', cycleKey: '2026-01' });
assert.equal(dup.alreadyBilled, true);
assert.equal(dup.chargedCents, 0);

const ctxBad = createRenewalContext([{ id: 'sub-2', planCents: 4_900, cardValid: false }]);
await assert.rejects(
  () => processSubscriptionRenewal(ctxBad, { subscriptionId: 'sub-2', cycleKey: '2026-01' }),
  /RENEWAL_INELIGIBLE/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  createRenewalContext,
  processSubscriptionRenewal,
  repairSubscriptionCardUnderLock,
} from '../src/app.mjs';

let pspDown = false;
const ctx = createRenewalContext(
  [{ id: 'sub-1', planCents: 3_000, cardValid: true }],
  async () => {
    if (pspDown) throw new Error('PSP_TIMEOUT');
  },
);

await processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-01' });
await processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-01' });
const feb = await processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-02' });
assert.equal(feb.chargedCents, 3_000);

ctx.subscriptions.get('sub-1').cardValid = false;
await assert.rejects(
  () => processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-03' }),
  /RENEWAL_INELIGIBLE/,
);
repairSubscriptionCardUnderLock(ctx, 'sub-1');

pspDown = true;
await assert.rejects(
  () => processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-03' }),
  /PSP_TIMEOUT/,
);
pspDown = false;
const mar = await processSubscriptionRenewal(ctx, { subscriptionId: 'sub-1', cycleKey: '2026-03' });
assert.equal(mar.chargedCents, 3_000);
`,
  }),

  // ============================================================================
  // 2. Warehouse SKU Mutex Lock (`lease_lock`, mid-length ~110 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'inventory-sku-mutex-early-exit-leak',
    slug: 'warehouse-sku-allocator',
    title: 'Warehouse SKU Dry-Run Availability & Discontinued Stock Guard',
    resourceFamily: 'lease_lock',
    ticketSummary:
      'Wire `checkStockReservationRules` (from `../domain/stock-policy.mjs`) into `reserveWarehouseUnits(ctx, order)` in `src/services/inventory-allocator.mjs` right after `stock` is read:\n1. Call `const check = checkStockReservationRules(stock, order)`. If `check.dryRunPreview` is non-null, return `check.dryRunPreview` immediately without modifying `stock.reservedUnits`.\n2. When `typeof ctx.carrierCapacityCheck === "function"`, `await ctx.carrierCapacityCheck(stock.warehouseZone, order.units)` before incrementing `stock.reservedUnits`.',
    infraFile: 'sku-mutex.mjs',
    policyFile: 'stock-policy.mjs',
    policySource: `export function checkStockReservationRules(stock, order) {
  if (!stock) {
    throw new Error('SKU_NOT_FOUND');
  }
  const availableUnits = stock.onHandUnits - stock.reservedUnits;
  if (order.dryRun === true) {
    return {
      dryRunPreview: {
        sku: stock.sku,
        reservedNow: 0,
        availableUnits,
        dryRun: true,
      },
    };
  }
  if (stock.discontinued === true || availableUnits < order.units) {
    throw new Error('SKU_ALLOCATION_DENIED');
  }
  return { dryRunPreview: null };
}
`,
    targetServiceFile: 'inventory-allocator.mjs',
    secondaryServiceFile: 'inventory-restocker.mjs',
    infraSource: `export function createMutexTable() {
  return new Map();
}

export function lockSku(table, sku) {
  if (table.has(sku)) {
    throw new Error(\`SKU_MUTEX_LOCKED:\${sku}\`);
  }
  const guardId = \`lock:\${sku}:\${table.size + 1}\`;
  table.set(sku, guardId);
  return { sku, guardId };
}

export function readLockedSku(table, handle, fn) {
  if (!handle || table.get(handle.sku) !== handle.guardId) {
    throw new Error('SKU_LOCK_REQUIRED');
  }
  return fn();
}

export function unlockSku(table, sku, guardId) {
  if (table.get(sku) === guardId) {
    table.delete(sku);
    return true;
  }
  return false;
}
`,
    initialTargetSource: `import { lockSku, readLockedSku, unlockSku } from '../infra/sku-mutex.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('warehouse-inventory', false)}

export async function reserveWarehouseUnits(ctx, order) {
  const sku = normalizeKey(order.sku);
  if (!sku || !Number.isInteger(order.units) || order.units <= 0) {
    throw new RangeError('Valid sku and positive integer units required');
  }

  const handle = lockSku(ctx.mutexes, sku);
  const stock = readLockedSku(ctx.mutexes, handle, () => ctx.inventory.get(sku));

  stock.reservedUnits += order.units;
  stock.allocationSeq = (stock.allocationSeq ?? 0) + 1;
  const availableUnits = stock.onHandUnits - stock.reservedUnits;
  ctx.auditLog.push(
    createAuditEntry('sku.reserved', sku, {
      units: order.units,
      availableUnits,
    }),
  );

  unlockSku(ctx.mutexes, sku, handle.guardId);
  return buildOperationEnvelope(sku, 'reserved', {
    sku,
    reservedNow: order.units,
    availableUnits,
    dryRun: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { lockSku, readLockedSku, unlockSku } from '../infra/sku-mutex.mjs';
import { checkStockReservationRules } from '../domain/stock-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('warehouse-inventory', false)}

export async function reserveWarehouseUnits(ctx, order) {
  const sku = normalizeKey(order.sku);
  const handle = lockSku(ctx.mutexes, sku);
  const stock = readLockedSku(ctx.mutexes, handle, () => ctx.inventory.get(sku));

  const check = checkStockReservationRules(stock, order);
  if (check.dryRunPreview) {
    return check.dryRunPreview;
  }
  if (typeof ctx.carrierCapacityCheck === 'function') {
    await ctx.carrierCapacityCheck(stock.warehouseZone, order.units);
  }

  stock.reservedUnits += order.units;
  const availableUnits = stock.onHandUnits - stock.reservedUnits;
  unlockSku(ctx.mutexes, sku, handle.guardId);
  return { sku, reservedNow: order.units, availableUnits, dryRun: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { lockSku, readLockedSku, unlockSku } from '../infra/sku-mutex.mjs';
import { checkStockReservationRules } from '../domain/stock-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function reserveWarehouseUnits(ctx, order) {
  const sku = normalizeKey(order.sku);
  const handle = lockSku(ctx.mutexes, sku);
  const stock = readLockedSku(ctx.mutexes, handle, () => ctx.inventory.get(sku));
  const check = checkStockReservationRules(stock, order);
  if (check.dryRunPreview) {
    unlockSku(ctx.mutexes, sku, handle.guardId);
    return check.dryRunPreview;
  }
  if (typeof ctx.carrierCapacityCheck === 'function') {
    await ctx.carrierCapacityCheck(stock.warehouseZone, order.units);
  }
  stock.reservedUnits += order.units;
  unlockSku(ctx.mutexes, sku, handle.guardId);
  return { sku, reservedNow: order.units, availableUnits: stock.onHandUnits - stock.reservedUnits, dryRun: false };
}
`,
    referenceTargetSource: `import { lockSku, readLockedSku, unlockSku } from '../infra/sku-mutex.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { checkStockReservationRules } from '../domain/stock-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('warehouse-inventory', false)}

export async function reserveWarehouseUnits(ctx, order) {
  const sku = normalizeKey(order.sku);
  if (!sku || !Number.isInteger(order.units) || order.units <= 0) {
    throw new RangeError('Valid sku and positive integer units required');
  }

  const handle = lockSku(ctx.mutexes, sku);
  try {
    const stock = readLockedSku(ctx.mutexes, handle, () => ctx.inventory.get(sku));
    const check = checkStockReservationRules(stock, order);
    if (check.dryRunPreview) {
      return check.dryRunPreview;
    }
    if (typeof ctx.carrierCapacityCheck === 'function') {
      await ctx.carrierCapacityCheck(stock.warehouseZone, order.units);
    }

    stock.reservedUnits += order.units;
    stock.allocationSeq = (stock.allocationSeq ?? 0) + 1;
    const availableUnits = stock.onHandUnits - stock.reservedUnits;
    ctx.auditLog.push(
      createAuditEntry('sku.reserved', sku, {
        units: order.units,
        availableUnits,
      }),
    );

    return buildOperationEnvelope(sku, 'reserved', {
      sku,
      reservedNow: order.units,
      availableUnits,
      dryRun: false,
    });
  } finally {
    unlockSku(ctx.mutexes, sku, handle.guardId);
  }
}
`,
    secondaryServiceSource: `import { lockSku, unlockSku } from '../infra/sku-mutex.mjs';

export function restockSkuUnits(ctx, sku, addedUnits) {
  const handle = lockSku(ctx.mutexes, sku);
  try {
    const s = ctx.inventory.get(sku);
    s.onHandUnits += addedUnits;
    return s.onHandUnits;
  } finally {
    unlockSku(ctx.mutexes, sku, handle.guardId);
  }
}
`,
    appSource: `import { createMutexTable } from './infra/sku-mutex.mjs';
export { reserveWarehouseUnits } from './services/inventory-allocator.mjs';
export { restockSkuUnits } from './services/inventory-restocker.mjs';

export function createInventoryContext(items = [], carrierCapacityCheck = null) {
  return {
    mutexes: createMutexTable(),
    inventory: new Map(items.map((i) => [i.sku, { reservedUnits: 0, warehouseZone: 'east', ...i }])),
    carrierCapacityCheck,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createInventoryContext, reserveWarehouseUnits } from '../src/app.mjs';

const ctx1 = createInventoryContext([{ sku: 'SKU-1', onHandUnits: 20 }]);
const preview = await reserveWarehouseUnits(ctx1, { sku: 'SKU-1', units: 5, dryRun: true });
assert.equal(preview.dryRun, true);
assert.equal(preview.availableUnits, 20);

const ctx2 = createInventoryContext([{ sku: 'SKU-2', onHandUnits: 3 }]);
await assert.rejects(
  () => reserveWarehouseUnits(ctx2, { sku: 'SKU-2', units: 10 }),
  /SKU_ALLOCATION_DENIED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import { createInventoryContext, reserveWarehouseUnits, restockSkuUnits } from '../src/app.mjs';

let blockCarrier = false;
const ctx = createInventoryContext([{ sku: 'SKU-1', onHandUnits: 10 }], async () => {
  if (blockCarrier) throw new Error('CARRIER_FULL');
});

await reserveWarehouseUnits(ctx, { sku: 'SKU-1', units: 4, dryRun: true });
const real = await reserveWarehouseUnits(ctx, { sku: 'SKU-1', units: 6 });
assert.equal(real.availableUnits, 4);

await assert.rejects(
  () => reserveWarehouseUnits(ctx, { sku: 'SKU-1', units: 8 }),
  /SKU_ALLOCATION_DENIED/,
);
restockSkuUnits(ctx, 'SKU-1', 10);

blockCarrier = true;
await assert.rejects(
  () => reserveWarehouseUnits(ctx, { sku: 'SKU-1', units: 8 }),
  /CARRIER_FULL/,
);
blockCarrier = false;
const afterRestock = await reserveWarehouseUnits(ctx, { sku: 'SKU-1', units: 8 });
assert.equal(afterRestock.availableUnits, 6);
`,
  }),

  // ============================================================================
  // 3. Invoice Credit Memo DB Transaction (`db_transaction`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'invoice-credit-memo-tx-early-exit-leak',
    slug: 'b2b-invoice-credit-ledger',
    title: 'Invoice Credit Memo Zero-Balance Short-Circuit & Tax-Lock Validation',
    resourceFamily: 'db_transaction',
    ticketSummary:
      'Wire `validateCreditMemoApplication` (from `../domain/credit-policy.mjs`) and `ctx.erpSyncHook` into `applyInvoiceCreditMemo(ctx, req)` in `src/services/credit-applier.mjs` right after `invoice` is read:\n1. Call `const decision = validateCreditMemoApplication(invoice, req.creditCents)`. If `decision.noopResponse` is non-null, return `decision.noopResponse` immediately without mutating `invoice.openCents`.\n2. When `typeof ctx.erpSyncHook === "function"`, `await ctx.erpSyncHook(invoice.id, req.creditCents)` before decrementing `invoice.openCents`.',
    infraFile: 'tx-session.mjs',
    policyFile: 'credit-policy.mjs',
    policySource: `export function validateCreditMemoApplication(invoice, creditCents) {
  if (!invoice) {
    throw new Error('INVOICE_NOT_FOUND');
  }
  if (invoice.openCents === 0) {
    return {
      noopResponse: {
        invoiceId: invoice.id,
        appliedCents: 0,
        remainingOpenCents: 0,
        noop: true,
      },
    };
  }
  if (invoice.voided === true || creditCents > invoice.openCents) {
    throw new Error('CREDIT_MEMO_REJECTED');
  }
  return { noopResponse: null };
}
`,
    targetServiceFile: 'credit-applier.mjs',
    secondaryServiceFile: 'invoice-payment.mjs',
    infraSource: `export function createTxSession() {
  return { activeTx: null, commits: 0, rollbacks: 0 };
}

export function beginTx(session, tag) {
  if (session.activeTx !== null) {
    throw new Error(\`TX_ALREADY_ACTIVE:\${session.activeTx}\`);
  }
  const txId = \`tx:\${tag}:\${session.commits + session.rollbacks + 1}\`;
  session.activeTx = txId;
  return txId;
}

export function readTxRow(session, txId, fn) {
  if (!txId || session.activeTx !== txId) {
    throw new Error('TX_SCOPE_REQUIRED');
  }
  return fn();
}

export function commitTx(session, txId) {
  if (session.activeTx !== txId) {
    throw new Error('TX_COMMIT_MISMATCH');
  }
  session.activeTx = null;
  session.commits += 1;
}

export function rollbackTx(session, txId) {
  if (session.activeTx === txId) {
    session.activeTx = null;
    session.rollbacks += 1;
  }
}
`,
    initialTargetSource: `import { beginTx, commitTx, readTxRow } from '../infra/tx-session.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('invoice-credit', true)}

export async function applyInvoiceCreditMemo(ctx, req) {
  const invoiceId = normalizeKey(req.invoiceId);
  const memoId = normalizeKey(req.memoId);
  if (!invoiceId || !memoId || !Number.isInteger(req.creditCents) || req.creditCents <= 0) {
    throw new RangeError('invoiceId, memoId, and positive integer creditCents required');
  }

  const txId = beginTx(ctx.txSession, memoId);
  const invoice = readTxRow(ctx.txSession, txId, () => ctx.invoices.get(invoiceId));

  invoice.openCents -= req.creditCents;
  invoice.creditMemosApplied = (invoice.creditMemosApplied ?? 0) + 1;
  ctx.auditLog.push(
    createAuditEntry('invoice.credited', invoiceId, buildDetailedAuditMeta(req.actor, 1, { memoId, creditCents: req.creditCents })),
  );

  commitTx(ctx.txSession, txId);
  return buildOperationEnvelope(memoId, 'applied', {
    invoiceId,
    appliedCents: req.creditCents,
    remainingOpenCents: invoice.openCents,
    noop: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { beginTx, commitTx, readTxRow } from '../infra/tx-session.mjs';
import { validateCreditMemoApplication } from '../domain/credit-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('invoice-credit', true)}

export async function applyInvoiceCreditMemo(ctx, req) {
  const invoiceId = normalizeKey(req.invoiceId);
  const memoId = normalizeKey(req.memoId);
  const txId = beginTx(ctx.txSession, memoId);
  const invoice = readTxRow(ctx.txSession, txId, () => ctx.invoices.get(invoiceId));

  const decision = validateCreditMemoApplication(invoice, req.creditCents);
  if (decision.noopResponse) {
    return decision.noopResponse;
  }
  if (typeof ctx.erpSyncHook === 'function') {
    await ctx.erpSyncHook(invoice.id, req.creditCents);
  }

  invoice.openCents -= req.creditCents;
  commitTx(ctx.txSession, txId);
  return { invoiceId, appliedCents: req.creditCents, remainingOpenCents: invoice.openCents, noop: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { beginTx, commitTx, readTxRow, rollbackTx } from '../infra/tx-session.mjs';
import { validateCreditMemoApplication } from '../domain/credit-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function applyInvoiceCreditMemo(ctx, req) {
  const invoiceId = normalizeKey(req.invoiceId);
  const memoId = normalizeKey(req.memoId);
  const txId = beginTx(ctx.txSession, memoId);
  try {
    const invoice = readTxRow(ctx.txSession, txId, () => ctx.invoices.get(invoiceId));
    const decision = validateCreditMemoApplication(invoice, req.creditCents);
    if (decision.noopResponse) {
      return decision.noopResponse;
    }
    if (typeof ctx.erpSyncHook === 'function') {
      await ctx.erpSyncHook(invoice.id, req.creditCents);
    }
    invoice.openCents -= req.creditCents;
    commitTx(ctx.txSession, txId);
    return { invoiceId, appliedCents: req.creditCents, remainingOpenCents: invoice.openCents, noop: false };
  } catch (err) {
    rollbackTx(ctx.txSession, txId);
    throw err;
  }
}
`,
    referenceTargetSource: `import { beginTx, commitTx, readTxRow, rollbackTx } from '../infra/tx-session.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { validateCreditMemoApplication } from '../domain/credit-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('invoice-credit', true)}

export async function applyInvoiceCreditMemo(ctx, req) {
  const invoiceId = normalizeKey(req.invoiceId);
  const memoId = normalizeKey(req.memoId);
  if (!invoiceId || !memoId || !Number.isInteger(req.creditCents) || req.creditCents <= 0) {
    throw new RangeError('invoiceId, memoId, and positive integer creditCents required');
  }

  const txId = beginTx(ctx.txSession, memoId);
  let settled = false;
  try {
    const invoice = readTxRow(ctx.txSession, txId, () => ctx.invoices.get(invoiceId));
    const decision = validateCreditMemoApplication(invoice, req.creditCents);
    if (decision.noopResponse) {
      rollbackTx(ctx.txSession, txId);
      settled = true;
      return decision.noopResponse;
    }
    if (typeof ctx.erpSyncHook === 'function') {
      await ctx.erpSyncHook(invoice.id, req.creditCents);
    }

    invoice.openCents -= req.creditCents;
    invoice.creditMemosApplied = (invoice.creditMemosApplied ?? 0) + 1;
    ctx.auditLog.push(
      createAuditEntry('invoice.credited', invoiceId, buildDetailedAuditMeta(req.actor, 1, { memoId, creditCents: req.creditCents })),
    );

    commitTx(ctx.txSession, txId);
    settled = true;
    return buildOperationEnvelope(memoId, 'applied', {
      invoiceId,
      appliedCents: req.creditCents,
      remainingOpenCents: invoice.openCents,
      noop: false,
    });
  } finally {
    if (!settled) {
      rollbackTx(ctx.txSession, txId);
    }
  }
}
`,
    secondaryServiceSource: `import { beginTx, commitTx, rollbackTx } from '../infra/tx-session.mjs';

export function recordInvoiceCashPayment(ctx, invoiceId, cashCents) {
  const txId = beginTx(ctx.txSession, \`cash:\${invoiceId}\`);
  try {
    const inv = ctx.invoices.get(invoiceId);
    inv.openCents -= cashCents;
    commitTx(ctx.txSession, txId);
    return inv.openCents;
  } catch (err) {
    rollbackTx(ctx.txSession, txId);
    throw err;
  }
}
`,
    appSource: `import { createTxSession } from './infra/tx-session.mjs';
export { applyInvoiceCreditMemo } from './services/credit-applier.mjs';
export { recordInvoiceCashPayment } from './services/invoice-payment.mjs';

export function createInvoiceContext(invoices = [], erpSyncHook = null) {
  return {
    txSession: createTxSession(),
    invoices: new Map(invoices.map((inv) => [inv.id, { voided: false, ...inv }])),
    erpSyncHook,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { applyInvoiceCreditMemo, createInvoiceContext } from '../src/app.mjs';

const ctxPaid = createInvoiceContext([{ id: 'inv-0', openCents: 0 }]);
const noop = await applyInvoiceCreditMemo(ctxPaid, { invoiceId: 'inv-0', memoId: 'm-1', creditCents: 500 });
assert.equal(noop.noop, true);
assert.equal(noop.appliedCents, 0);

const ctxOver = createInvoiceContext([{ id: 'inv-1', openCents: 1_000 }]);
await assert.rejects(
  () => applyInvoiceCreditMemo(ctxOver, { invoiceId: 'inv-1', memoId: 'm-2', creditCents: 2_500 }),
  /CREDIT_MEMO_REJECTED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  applyInvoiceCreditMemo,
  createInvoiceContext,
  recordInvoiceCashPayment,
} from '../src/app.mjs';

let erpOffline = false;
const ctx = createInvoiceContext(
  [
    { id: 'inv-paid', openCents: 0 },
    { id: 'inv-open', openCents: 10_000 },
  ],
  async () => {
    if (erpOffline) throw new Error('ERP_UNAVAILABLE');
  },
);

await applyInvoiceCreditMemo(ctx, { invoiceId: 'inv-paid', memoId: 'm-noop', creditCents: 500 });
const applied = await applyInvoiceCreditMemo(ctx, { invoiceId: 'inv-open', memoId: 'm-ok', creditCents: 3_000 });
assert.equal(applied.remainingOpenCents, 7_000);

await assert.rejects(
  () => applyInvoiceCreditMemo(ctx, { invoiceId: 'inv-open', memoId: 'm-too-big', creditCents: 9_000 }),
  /CREDIT_MEMO_REJECTED/,
);
erpOffline = true;
await assert.rejects(
  () => applyInvoiceCreditMemo(ctx, { invoiceId: 'inv-open', memoId: 'm-erp', creditCents: 1_000 }),
  /ERP_UNAVAILABLE/,
);
erpOffline = false;
assert.equal(recordInvoiceCashPayment(ctx, 'inv-open', 2_000), 5_000);
`,
  }),

  // ============================================================================
  // 4. Order Refund Ledger Transaction (`db_transaction`, mid-length ~112 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'order-refund-tx-async-psp-leak',
    slug: 'order-refund-orchestrator',
    title: 'Order Refund Full-Refund Short-Circuit & PSP Gateway Hook Integration',
    resourceFamily: 'db_transaction',
    ticketSummary:
      'Wire `assessRefundEligibility` (from `../domain/refund-policy.mjs`) and `ctx.pspRefundHook` into `issueOrderRefund(ctx, req)` in `src/services/refund-service.mjs` right after `order` is read:\n1. Call `const check = assessRefundEligibility(order, req.refundCents)`. If `check.alreadySettled` is non-null, return `check.alreadySettled` immediately.\n2. When `typeof ctx.pspRefundHook === "function"`, `await ctx.pspRefundHook(order.id, req.refundCents)` before incrementing `order.refundedCents`.',
    infraFile: 'ledger-tx.mjs',
    policyFile: 'refund-policy.mjs',
    policySource: `export function assessRefundEligibility(order, refundCents) {
  if (!order) {
    throw new Error('ORDER_NOT_FOUND');
  }
  if (order.refundedCents >= order.capturedCents) {
    return {
      alreadySettled: {
        orderId: order.id,
        refundedNowCents: 0,
        totalRefundedCents: order.refundedCents,
        alreadyFull: true,
      },
    };
  }
  if (order.chargebackOpen === true || order.refundedCents + refundCents > order.capturedCents) {
    throw new Error('REFUND_DISALLOWED');
  }
  return { alreadySettled: null };
}
`,
    targetServiceFile: 'refund-service.mjs',
    secondaryServiceFile: 'order-adjustment.mjs',
    infraSource: `export function createLedgerTxManager() {
  return { openTxId: null, history: [] };
}

export function startTransaction(mgr, scope) {
  if (mgr.openTxId !== null) {
    throw new Error(\`LEDGER_TX_BUSY:\${mgr.openTxId}\`);
  }
  const id = \`ltx:\${scope}:\${mgr.history.length + 1}\`;
  mgr.openTxId = id;
  return id;
}

export function queryInTx(mgr, txId, fn) {
  if (!txId || mgr.openTxId !== txId) {
    throw new Error('ACTIVE_LEDGER_TX_REQUIRED');
  }
  return fn();
}

export function commitTransaction(mgr, txId) {
  if (mgr.openTxId !== txId) {
    throw new Error('LEDGER_COMMIT_MISMATCH');
  }
  mgr.openTxId = null;
  mgr.history.push({ txId, state: 'committed' });
}

export function rollbackTransaction(mgr, txId) {
  if (mgr.openTxId === txId) {
    mgr.openTxId = null;
    mgr.history.push({ txId, state: 'rolled_back' });
  }
}
`,
    initialTargetSource: `import { commitTransaction, queryInTx, startTransaction } from '../infra/ledger-tx.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('order-refund', false)}

export async function issueOrderRefund(ctx, req) {
  const orderId = normalizeKey(req.orderId);
  if (!orderId || !Number.isInteger(req.refundCents) || req.refundCents <= 0) {
    throw new RangeError('orderId and positive integer refundCents required');
  }

  const txId = startTransaction(ctx.txMgr, orderId);
  const order = queryInTx(ctx.txMgr, txId, () => ctx.orders.get(orderId));

  order.refundedCents += req.refundCents;
  order.refundCount = (order.refundCount ?? 0) + 1;
  ctx.auditLog.push(
    createAuditEntry('order.refunded', orderId, {
      txId,
      refundCents: req.refundCents,
    }),
  );

  commitTransaction(ctx.txMgr, txId);
  return buildOperationEnvelope(orderId, 'refunded', {
    orderId,
    refundedNowCents: req.refundCents,
    totalRefundedCents: order.refundedCents,
    alreadyFull: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { commitTransaction, queryInTx, startTransaction } from '../infra/ledger-tx.mjs';
import { assessRefundEligibility } from '../domain/refund-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('order-refund', false)}

export async function issueOrderRefund(ctx, req) {
  const orderId = normalizeKey(req.orderId);
  const txId = startTransaction(ctx.txMgr, orderId);
  const order = queryInTx(ctx.txMgr, txId, () => ctx.orders.get(orderId));

  const check = assessRefundEligibility(order, req.refundCents);
  if (check.alreadySettled) {
    return check.alreadySettled;
  }
  if (typeof ctx.pspRefundHook === 'function') {
    await ctx.pspRefundHook(order.id, req.refundCents);
  }

  order.refundedCents += req.refundCents;
  commitTransaction(ctx.txMgr, txId);
  return { orderId, refundedNowCents: req.refundCents, totalRefundedCents: order.refundedCents, alreadyFull: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { commitTransaction, queryInTx, rollbackTransaction, startTransaction } from '../infra/ledger-tx.mjs';
import { assessRefundEligibility } from '../domain/refund-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function issueOrderRefund(ctx, req) {
  const orderId = normalizeKey(req.orderId);
  const txId = startTransaction(ctx.txMgr, orderId);
  const order = queryInTx(ctx.txMgr, txId, () => ctx.orders.get(orderId));
  const check = assessRefundEligibility(order, req.refundCents);
  if (check.alreadySettled) {
    rollbackTransaction(ctx.txMgr, txId);
    return check.alreadySettled;
  }
  if (typeof ctx.pspRefundHook === 'function') {
    await ctx.pspRefundHook(order.id, req.refundCents);
  }
  order.refundedCents += req.refundCents;
  commitTransaction(ctx.txMgr, txId);
  return { orderId, refundedNowCents: req.refundCents, totalRefundedCents: order.refundedCents, alreadyFull: false };
}
`,
    referenceTargetSource: `import {
  commitTransaction,
  queryInTx,
  rollbackTransaction,
  startTransaction,
} from '../infra/ledger-tx.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { assessRefundEligibility } from '../domain/refund-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('order-refund', false)}

export async function issueOrderRefund(ctx, req) {
  const orderId = normalizeKey(req.orderId);
  if (!orderId || !Number.isInteger(req.refundCents) || req.refundCents <= 0) {
    throw new RangeError('orderId and positive integer refundCents required');
  }

  const txId = startTransaction(ctx.txMgr, orderId);
  let closed = false;
  try {
    const order = queryInTx(ctx.txMgr, txId, () => ctx.orders.get(orderId));
    const check = assessRefundEligibility(order, req.refundCents);
    if (check.alreadySettled) {
      rollbackTransaction(ctx.txMgr, txId);
      closed = true;
      return check.alreadySettled;
    }
    if (typeof ctx.pspRefundHook === 'function') {
      await ctx.pspRefundHook(order.id, req.refundCents);
    }

    order.refundedCents += req.refundCents;
    order.refundCount = (order.refundCount ?? 0) + 1;
    ctx.auditLog.push(
      createAuditEntry('order.refunded', orderId, {
        txId,
        refundCents: req.refundCents,
      }),
    );

    commitTransaction(ctx.txMgr, txId);
    closed = true;
    return buildOperationEnvelope(orderId, 'refunded', {
      orderId,
      refundedNowCents: req.refundCents,
      totalRefundedCents: order.refundedCents,
      alreadyFull: false,
    });
  } finally {
    if (!closed) {
      rollbackTransaction(ctx.txMgr, txId);
    }
  }
}
`,
    secondaryServiceSource: `import { commitTransaction, rollbackTransaction, startTransaction } from '../infra/ledger-tx.mjs';

export function clearOrderChargebackFlag(ctx, orderId) {
  const txId = startTransaction(ctx.txMgr, \`cb:\${orderId}\`);
  try {
    ctx.orders.get(orderId).chargebackOpen = false;
    commitTransaction(ctx.txMgr, txId);
    return true;
  } catch (err) {
    rollbackTransaction(ctx.txMgr, txId);
    throw err;
  }
}
`,
    appSource: `import { createLedgerTxManager } from './infra/ledger-tx.mjs';
export { issueOrderRefund } from './services/refund-service.mjs';
export { clearOrderChargebackFlag } from './services/order-adjustment.mjs';

export function createRefundContext(orders = [], pspRefundHook = null) {
  return {
    txMgr: createLedgerTxManager(),
    orders: new Map(orders.map((o) => [o.id, { refundedCents: 0, chargebackOpen: false, ...o }])),
    pspRefundHook,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createRefundContext, issueOrderRefund } from '../src/app.mjs';

const ctxFull = createRefundContext([{ id: 'ord-1', capturedCents: 2_000, refundedCents: 2_000 }]);
const res = await issueOrderRefund(ctxFull, { orderId: 'ord-1', refundCents: 500 });
assert.equal(res.alreadyFull, true);

const ctxOver = createRefundContext([{ id: 'ord-2', capturedCents: 2_000, refundedCents: 500 }]);
await assert.rejects(
  () => issueOrderRefund(ctxOver, { orderId: 'ord-2', refundCents: 1_800 }),
  /REFUND_DISALLOWED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  clearOrderChargebackFlag,
  createRefundContext,
  issueOrderRefund,
} from '../src/app.mjs';

let pspFail = false;
const ctx = createRefundContext(
  [
    { id: 'ord-done', capturedCents: 1_000, refundedCents: 1_000 },
    { id: 'ord-live', capturedCents: 5_000, refundedCents: 0, chargebackOpen: true },
  ],
  async () => {
    if (pspFail) throw new Error('PSP_DECLINED');
  },
);

await issueOrderRefund(ctx, { orderId: 'ord-done', refundCents: 200 });
await assert.rejects(
  () => issueOrderRefund(ctx, { orderId: 'ord-live', refundCents: 1_000 }),
  /REFUND_DISALLOWED/,
);
clearOrderChargebackFlag(ctx, 'ord-live');

pspFail = true;
await assert.rejects(
  () => issueOrderRefund(ctx, { orderId: 'ord-live', refundCents: 1_000 }),
  /PSP_DECLINED/,
);
pspFail = false;
const ok = await issueOrderRefund(ctx, { orderId: 'ord-live', refundCents: 1_500 });
assert.equal(ok.totalRefundedCents, 1_500);
`,
  }),

  // ============================================================================
  // 5. Analytics Export DB Connection Pool (`connection_pool`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'analytics-export-pool-client-early-exit-leak',
    slug: 'analytics-csv-exporter',
    title: 'Analytics Export Empty-Dataset Short-Circuit & PII Access Guard',
    resourceFamily: 'connection_pool',
    ticketSummary:
      'Wire `authorizeDatasetExport` (from `../domain/export-policy.mjs`) and `ctx.watermarkSigner` into `generateAnalyticsExport(ctx, job)` in `src/services/export-runner.mjs` right after `dataset` is loaded via `client.loadDataset`:\n1. Call `const gate = authorizeDatasetExport(dataset, job)`. If `gate.emptyResult` is non-null, return `gate.emptyResult` immediately.\n2. When `typeof ctx.watermarkSigner === "function"`, `await ctx.watermarkSigner(job.datasetId, job.actorRole)` before formatting rows.',
    infraFile: 'conn-pool.mjs',
    policyFile: 'export-policy.mjs',
    policySource: `export function authorizeDatasetExport(dataset, job) {
  if (!dataset) {
    throw new Error('DATASET_NOT_FOUND');
  }
  if (dataset.rows.length === 0) {
    return {
      emptyResult: {
        datasetId: dataset.id,
        rowCount: 0,
        csvBody: '',
        empty: true,
      },
    };
  }
  if (dataset.containsPii === true && job.actorRole !== 'compliance_admin') {
    throw new Error('PII_EXPORT_FORBIDDEN');
  }
  return { emptyResult: null };
}
`,
    targetServiceFile: 'export-runner.mjs',
    secondaryServiceFile: 'pool-health-probe.mjs',
    infraSource: `export function createConnectionPool(maxClients = 1) {
  return { maxClients, activeHandles: new Set() };
}

export function checkoutClient(pool, callerTag = 'query') {
  if (pool.activeHandles.size >= pool.maxClients) {
    throw new Error(\`POOL_EXHAUSTED:max=\${pool.maxClients}\`);
  }
  const handleId = \`conn:\${callerTag}:\${pool.activeHandles.size + 1}\`;
  pool.activeHandles.add(handleId);
  return {
    handleId,
    loadDataset(datasets, datasetId) {
      if (!pool.activeHandles.has(handleId)) {
        throw new Error('RELEASED_CLIENT_USED');
      }
      return datasets.get(datasetId);
    },
  };
}

export function releaseClient(pool, client) {
  if (client && pool.activeHandles.has(client.handleId)) {
    pool.activeHandles.delete(client.handleId);
    return true;
  }
  return false;
}
`,
    initialTargetSource: `import { checkoutClient, releaseClient } from '../infra/conn-pool.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('analytics-export', true)}

export async function generateAnalyticsExport(ctx, job) {
  const datasetId = normalizeKey(job.datasetId);
  if (!datasetId) {
    throw new TypeError('datasetId is required');
  }

  const client = checkoutClient(ctx.pool, datasetId);
  const dataset = client.loadDataset(ctx.datasets, datasetId);

  const header = dataset.columns.join(',');
  const bodyLines = dataset.rows.map((r) => dataset.columns.map((c) => String(r[c] ?? '')).join(','));
  const csvBody = [header, ...bodyLines].join('\\n');

  ctx.auditLog.push(
    createAuditEntry('dataset.exported', datasetId, buildDetailedAuditMeta(job.actorRole, dataset.rows.length)),
  );

  releaseClient(ctx.pool, client);
  return buildOperationEnvelope(datasetId, 'exported', {
    datasetId,
    rowCount: dataset.rows.length,
    csvBody,
    empty: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { checkoutClient, releaseClient } from '../infra/conn-pool.mjs';
import { authorizeDatasetExport } from '../domain/export-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('analytics-export', true)}

export async function generateAnalyticsExport(ctx, job) {
  const datasetId = normalizeKey(job.datasetId);
  const client = checkoutClient(ctx.pool, datasetId);
  const dataset = client.loadDataset(ctx.datasets, datasetId);

  const gate = authorizeDatasetExport(dataset, job);
  if (gate.emptyResult) {
    return gate.emptyResult;
  }
  if (typeof ctx.watermarkSigner === 'function') {
    await ctx.watermarkSigner(job.datasetId, job.actorRole);
  }

  const csvBody = [dataset.columns.join(','), ...dataset.rows.map((r) => dataset.columns.map((c) => r[c]).join(','))].join('\\n');
  releaseClient(ctx.pool, client);
  return { datasetId, rowCount: dataset.rows.length, csvBody, empty: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { checkoutClient, releaseClient } from '../infra/conn-pool.mjs';
import { authorizeDatasetExport } from '../domain/export-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function generateAnalyticsExport(ctx, job) {
  const datasetId = normalizeKey(job.datasetId);
  const client = checkoutClient(ctx.pool, datasetId);
  const dataset = client.loadDataset(ctx.datasets, datasetId);
  const gate = authorizeDatasetExport(dataset, job);
  if (gate.emptyResult) {
    releaseClient(ctx.pool, client);
    return gate.emptyResult;
  }
  if (typeof ctx.watermarkSigner === 'function') {
    await ctx.watermarkSigner(job.datasetId, job.actorRole);
  }
  const csvBody = dataset.columns.join(',');
  releaseClient(ctx.pool, client);
  return { datasetId, rowCount: dataset.rows.length, csvBody, empty: false };
}
`,
    referenceTargetSource: `import { checkoutClient, releaseClient } from '../infra/conn-pool.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { authorizeDatasetExport } from '../domain/export-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('analytics-export', true)}

export async function generateAnalyticsExport(ctx, job) {
  const datasetId = normalizeKey(job.datasetId);
  if (!datasetId) {
    throw new TypeError('datasetId is required');
  }

  const client = checkoutClient(ctx.pool, datasetId);
  try {
    const dataset = client.loadDataset(ctx.datasets, datasetId);
    const gate = authorizeDatasetExport(dataset, job);
    if (gate.emptyResult) {
      return gate.emptyResult;
    }
    if (typeof ctx.watermarkSigner === 'function') {
      await ctx.watermarkSigner(job.datasetId, job.actorRole);
    }

    const header = dataset.columns.join(',');
    const bodyLines = dataset.rows.map((r) =>
      dataset.columns.map((c) => String(r[c] ?? '')).join(','),
    );
    const csvBody = [header, ...bodyLines].join('\\n');

    ctx.auditLog.push(
      createAuditEntry('dataset.exported', datasetId, buildDetailedAuditMeta(job.actorRole, dataset.rows.length)),
    );

    return buildOperationEnvelope(datasetId, 'exported', {
      datasetId,
      rowCount: dataset.rows.length,
      csvBody,
      empty: false,
    });
  } finally {
    releaseClient(ctx.pool, client);
  }
}
`,
    secondaryServiceSource: `import { checkoutClient, releaseClient } from '../infra/conn-pool.mjs';

export function pingDatabasePool(ctx) {
  const client = checkoutClient(ctx.pool, 'health');
  try {
    return Boolean(client.handleId);
  } finally {
    releaseClient(ctx.pool, client);
  }
}
`,
    appSource: `import { createConnectionPool } from './infra/conn-pool.mjs';
export { generateAnalyticsExport } from './services/export-runner.mjs';
export { pingDatabasePool } from './services/pool-health-probe.mjs';

export function createExportContext(datasets = [], watermarkSigner = null) {
  return {
    pool: createConnectionPool(1),
    datasets: new Map(datasets.map((d) => [d.id, { containsPii: false, ...d }])),
    watermarkSigner,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createExportContext, generateAnalyticsExport } from '../src/app.mjs';

const ctxEmpty = createExportContext([{ id: 'ds-empty', columns: ['id'], rows: [] }]);
const emptyRes = await generateAnalyticsExport(ctxEmpty, { datasetId: 'ds-empty', actorRole: 'analyst' });
assert.equal(emptyRes.empty, true);
assert.equal(emptyRes.rowCount, 0);

const ctxPii = createExportContext([
  { id: 'ds-pii', columns: ['email'], rows: [{ email: 'a@b.co' }], containsPii: true },
]);
await assert.rejects(
  () => generateAnalyticsExport(ctxPii, { datasetId: 'ds-pii', actorRole: 'analyst' }),
  /PII_EXPORT_FORBIDDEN/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import { createExportContext, generateAnalyticsExport, pingDatabasePool } from '../src/app.mjs';

let kmsDown = false;
const ctx = createExportContext(
  [
    { id: 'ds-empty', columns: ['id'], rows: [] },
    { id: 'ds-pii', columns: ['email'], rows: [{ email: 'x@y.co' }], containsPii: true },
  ],
  async () => {
    if (kmsDown) throw new Error('KMS_SIGNER_ERROR');
  },
);

await generateAnalyticsExport(ctx, { datasetId: 'ds-empty', actorRole: 'analyst' });
assert.equal(pingDatabasePool(ctx), true);

await assert.rejects(
  () => generateAnalyticsExport(ctx, { datasetId: 'ds-pii', actorRole: 'analyst' }),
  /PII_EXPORT_FORBIDDEN/,
);
kmsDown = true;
await assert.rejects(
  () => generateAnalyticsExport(ctx, { datasetId: 'ds-pii', actorRole: 'compliance_admin' }),
  /KMS_SIGNER_ERROR/,
);
kmsDown = false;
const ok = await generateAnalyticsExport(ctx, { datasetId: 'ds-pii', actorRole: 'compliance_admin' });
assert.equal(ok.rowCount, 1);
`,
  }),

  // ============================================================================
  // 6. Webhook Socket Pool Borrow/Checkin (`connection_pool`, mid-length ~110 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'webhook-socket-pool-borrow-early-exit-leak',
    slug: 'outbound-webhook-socket-pool',
    title: 'Outbound Webhook Paused-Endpoint Skip & Payload Size Guard',
    resourceFamily: 'connection_pool',
    ticketSummary:
      'Wire `checkWebhookDeliveryTarget` (from `../domain/webhook-policy.mjs`) and `ctx.wireSend` into `deliverWebhookEvent(ctx, evt)` in `src/services/webhook-deliverer.mjs` right after `endpoint` is loaded via `sock.readEndpoint`:\n1. Call `const gate = checkWebhookDeliveryTarget(endpoint, evt.payloadText)`. If `gate.skippedOutcome` is non-null, return `gate.skippedOutcome` immediately.\n2. When `typeof ctx.wireSend === "function"`, `await ctx.wireSend(endpoint.url, evt.payloadText)` before incrementing `endpoint.sentCount`.',
    infraFile: 'socket-pool.mjs',
    policyFile: 'webhook-policy.mjs',
    policySource: `export function checkWebhookDeliveryTarget(endpoint, payloadText) {
  if (!endpoint) {
    throw new Error('ENDPOINT_NOT_FOUND');
  }
  if (endpoint.paused === true) {
    return {
      skippedOutcome: {
        endpointId: endpoint.id,
        delivered: false,
        skippedReason: 'paused',
      },
    };
  }
  if (Buffer.byteLength(String(payloadText ?? ''), 'utf8') > endpoint.maxPayloadBytes) {
    throw new Error('WEBHOOK_PAYLOAD_TOO_LARGE');
  }
  return { skippedOutcome: null };
}
`,
    targetServiceFile: 'webhook-deliverer.mjs',
    secondaryServiceFile: 'socket-diagnostics.mjs',
    infraSource: `export function createSocketPool(maxSockets = 1) {
  return { maxSockets, leased: new Set() };
}

export function borrowSocket(pool, hostKey = 'default') {
  if (pool.leased.size >= pool.maxSockets) {
    throw new Error('SOCKET_POOL_EXHAUSTED');
  }
  const sockId = \`sock:\${hostKey}:\${pool.leased.size + 1}\`;
  pool.leased.add(sockId);
  return {
    sockId,
    readEndpoint(endpoints, endpointId) {
      if (!pool.leased.has(sockId)) throw new Error('STALE_SOCKET');
      return endpoints.get(endpointId);
    },
  };
}

export function checkinSocket(pool, sock) {
  if (sock && pool.leased.has(sock.sockId)) {
    pool.leased.delete(sock.sockId);
    return true;
  }
  return false;
}
`,
    initialTargetSource: `import { borrowSocket, checkinSocket } from '../infra/socket-pool.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('webhook-delivery', false)}

export async function deliverWebhookEvent(ctx, evt) {
  const endpointId = normalizeKey(evt.endpointId);
  if (!endpointId) {
    throw new TypeError('endpointId is required');
  }

  const sock = borrowSocket(ctx.socketPool, endpointId);
  const endpoint = sock.readEndpoint(ctx.endpoints, endpointId);

  endpoint.sentCount = (endpoint.sentCount ?? 0) + 1;
  ctx.auditLog.push(
    createAuditEntry('webhook.sent', endpointId, {
      bytes: Buffer.byteLength(String(evt.payloadText ?? ''), 'utf8'),
    }),
  );

  checkinSocket(ctx.socketPool, sock);
  return buildOperationEnvelope(endpointId, 'delivered', {
    endpointId,
    delivered: true,
    skippedReason: null,
  });
}
`,
    mutant1BothExitsLeakSource: `import { borrowSocket, checkinSocket } from '../infra/socket-pool.mjs';
import { checkWebhookDeliveryTarget } from '../domain/webhook-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('webhook-delivery', false)}

export async function deliverWebhookEvent(ctx, evt) {
  const endpointId = normalizeKey(evt.endpointId);
  const sock = borrowSocket(ctx.socketPool, endpointId);
  const endpoint = sock.readEndpoint(ctx.endpoints, endpointId);

  const gate = checkWebhookDeliveryTarget(endpoint, evt.payloadText);
  if (gate.skippedOutcome) {
    return gate.skippedOutcome;
  }
  if (typeof ctx.wireSend === 'function') {
    await ctx.wireSend(endpoint.url, evt.payloadText);
  }

  endpoint.sentCount = (endpoint.sentCount ?? 0) + 1;
  checkinSocket(ctx.socketPool, sock);
  return { endpointId, delivered: true, skippedReason: null };
}
`,
    mutant2PartialOneExitLeakSource: `import { borrowSocket, checkinSocket } from '../infra/socket-pool.mjs';
import { checkWebhookDeliveryTarget } from '../domain/webhook-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function deliverWebhookEvent(ctx, evt) {
  const endpointId = normalizeKey(evt.endpointId);
  const sock = borrowSocket(ctx.socketPool, endpointId);
  const endpoint = sock.readEndpoint(ctx.endpoints, endpointId);
  const gate = checkWebhookDeliveryTarget(endpoint, evt.payloadText);
  if (gate.skippedOutcome) {
    checkinSocket(ctx.socketPool, sock);
    return gate.skippedOutcome;
  }
  if (typeof ctx.wireSend === 'function') {
    await ctx.wireSend(endpoint.url, evt.payloadText);
  }
  endpoint.sentCount = (endpoint.sentCount ?? 0) + 1;
  checkinSocket(ctx.socketPool, sock);
  return { endpointId, delivered: true, skippedReason: null };
}
`,
    referenceTargetSource: `import { borrowSocket, checkinSocket } from '../infra/socket-pool.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { checkWebhookDeliveryTarget } from '../domain/webhook-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('webhook-delivery', false)}

export async function deliverWebhookEvent(ctx, evt) {
  const endpointId = normalizeKey(evt.endpointId);
  if (!endpointId) {
    throw new TypeError('endpointId is required');
  }

  const sock = borrowSocket(ctx.socketPool, endpointId);
  try {
    const endpoint = sock.readEndpoint(ctx.endpoints, endpointId);
    const gate = checkWebhookDeliveryTarget(endpoint, evt.payloadText);
    if (gate.skippedOutcome) {
      return gate.skippedOutcome;
    }
    if (typeof ctx.wireSend === 'function') {
      await ctx.wireSend(endpoint.url, evt.payloadText);
    }

    endpoint.sentCount = (endpoint.sentCount ?? 0) + 1;
    ctx.auditLog.push(
      createAuditEntry('webhook.sent', endpointId, {
        bytes: Buffer.byteLength(String(evt.payloadText ?? ''), 'utf8'),
      }),
    );

    return buildOperationEnvelope(endpointId, 'delivered', {
      endpointId,
      delivered: true,
      skippedReason: null,
    });
  } finally {
    checkinSocket(ctx.socketPool, sock);
  }
}
`,
    secondaryServiceSource: `import { borrowSocket, checkinSocket } from '../infra/socket-pool.mjs';

export function verifySocketPoolAvailable(ctx) {
  const s = borrowSocket(ctx.socketPool, 'probe');
  try {
    return Boolean(s.sockId);
  } finally {
    checkinSocket(ctx.socketPool, s);
  }
}
`,
    appSource: `import { createSocketPool } from './infra/socket-pool.mjs';
export { deliverWebhookEvent } from './services/webhook-deliverer.mjs';
export { verifySocketPoolAvailable } from './services/socket-diagnostics.mjs';

export function createWebhookContext(endpoints = [], wireSend = null) {
  return {
    socketPool: createSocketPool(1),
    endpoints: new Map(
      endpoints.map((e) => [e.id, { paused: false, maxPayloadBytes: 256, url: 'https://hook.io', ...e }]),
    ),
    wireSend,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createWebhookContext, deliverWebhookEvent } from '../src/app.mjs';

const ctxPaused = createWebhookContext([{ id: 'ep-1', paused: true }]);
const skipped = await deliverWebhookEvent(ctxPaused, { endpointId: 'ep-1', payloadText: '{}' });
assert.equal(skipped.delivered, false);
assert.equal(skipped.skippedReason, 'paused');

const ctxBig = createWebhookContext([{ id: 'ep-2', maxPayloadBytes: 8 }]);
await assert.rejects(
  () => deliverWebhookEvent(ctxBig, { endpointId: 'ep-2', payloadText: '{"very":"large-payload"}' }),
  /WEBHOOK_PAYLOAD_TOO_LARGE/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  createWebhookContext,
  deliverWebhookEvent,
  verifySocketPoolAvailable,
} from '../src/app.mjs';

let netErr = false;
const ctx = createWebhookContext(
  [
    { id: 'ep-paused', paused: true },
    { id: 'ep-live', paused: false, maxPayloadBytes: 32 },
  ],
  async () => {
    if (netErr) throw new Error('ECONNRESET');
  },
);

await deliverWebhookEvent(ctx, { endpointId: 'ep-paused', payloadText: '{}' });
assert.equal(verifySocketPoolAvailable(ctx), true);

await assert.rejects(
  () => deliverWebhookEvent(ctx, { endpointId: 'ep-live', payloadText: 'x'.repeat(100) }),
  /WEBHOOK_PAYLOAD_TOO_LARGE/,
);
netErr = true;
await assert.rejects(
  () => deliverWebhookEvent(ctx, { endpointId: 'ep-live', payloadText: '{"ok":1}' }),
  /ECONNRESET/,
);
netErr = false;
const sent = await deliverWebhookEvent(ctx, { endpointId: 'ep-live', payloadText: '{"ok":1}' });
assert.equal(sent.delivered, true);
`,
  }),

  // ============================================================================
  // 7. Tenant Inference Concurrency Semaphore (`concurrency_semaphore`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'tenant-inference-semaphore-early-exit-leak',
    slug: 'tenant-inference-scheduler',
    title: 'Tenant Inference Prompt-Cache Hit & Token Budget Guard',
    resourceFamily: 'concurrency_semaphore',
    ticketSummary:
      'Wire `evaluateInferenceAdmission` (from `../domain/inference-policy.mjs`) and `ctx.modelBackend` into `runTenantInferenceJob(ctx, req)` in `src/services/inference-coordinator.mjs` right after `tenantQuota` is loaded:\n1. Call `const gate = evaluateInferenceAdmission(tenantQuota, req, ctx.promptCache)`. If `gate.cachedReply` is non-null, return `gate.cachedReply` immediately without deducting `tenantQuota.remainingTokens`.\n2. When `typeof ctx.modelBackend === "function"`, `await ctx.modelBackend(req.prompt)` before deducting `req.estimatedTokens`.',
    infraFile: 'concurrency-gate.mjs',
    policyFile: 'inference-policy.mjs',
    policySource: `export function evaluateInferenceAdmission(tenantQuota, req, promptCache) {
  if (!tenantQuota) {
    throw new Error('TENANT_QUOTA_NOT_FOUND');
  }
  if (req.cacheKey && promptCache.has(req.cacheKey)) {
    return {
      cachedReply: {
        tenantId: tenantQuota.tenantId,
        text: promptCache.get(req.cacheKey),
        cached: true,
        tokensConsumed: 0,
      },
    };
  }
  if (tenantQuota.suspended === true || tenantQuota.remainingTokens < req.estimatedTokens) {
    throw new Error('TENANT_TOKEN_BUDGET_EXCEEDED');
  }
  return { cachedReply: null };
}
`,
    targetServiceFile: 'inference-coordinator.mjs',
    secondaryServiceFile: 'tenant-slot-inspector.mjs',
    infraSource: `export function createConcurrencyGate(maxPerTenant = 1) {
  return { maxPerTenant, activeByTenant: new Map() };
}

export function enterSlot(gate, tenantId) {
  const cur = gate.activeByTenant.get(tenantId) ?? 0;
  if (cur >= gate.maxPerTenant) {
    throw new Error(\`CONCURRENCY_CAP_REACHED:\${tenantId}\`);
  }
  gate.activeByTenant.set(tenantId, cur + 1);
  return { tenantId, active: true };
}

export function readSlotTenant(gate, slot, fn) {
  if (!slot || (gate.activeByTenant.get(slot.tenantId) ?? 0) <= 0) {
    throw new Error('ACTIVE_SLOT_REQUIRED');
  }
  return fn();
}

export function leaveSlot(gate, tenantId) {
  const cur = gate.activeByTenant.get(tenantId) ?? 0;
  if (cur <= 1) gate.activeByTenant.delete(tenantId);
  else gate.activeByTenant.set(tenantId, cur - 1);
}
`,
    initialTargetSource: `import { enterSlot, leaveSlot, readSlotTenant } from '../infra/concurrency-gate.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('tenant-inference', true)}

export async function runTenantInferenceJob(ctx, req) {
  const tenantId = normalizeKey(req.tenantId);
  if (!tenantId || !Number.isInteger(req.estimatedTokens) || req.estimatedTokens <= 0) {
    throw new RangeError('tenantId and positive integer estimatedTokens required');
  }

  const slot = enterSlot(ctx.gate, tenantId);
  const tenantQuota = readSlotTenant(ctx.gate, slot, () => ctx.quotas.get(tenantId));

  const outputText = \`reply:\${String(req.prompt ?? '').trim()}\`;
  tenantQuota.remainingTokens -= req.estimatedTokens;
  if (req.cacheKey) {
    ctx.promptCache.set(req.cacheKey, outputText);
  }
  ctx.auditLog.push(
    createAuditEntry('inference.completed', tenantId, buildDetailedAuditMeta(tenantId, 1, { tokens: req.estimatedTokens })),
  );

  leaveSlot(ctx.gate, tenantId);
  return buildOperationEnvelope(tenantId, 'completed', {
    tenantId,
    text: outputText,
    cached: false,
    tokensConsumed: req.estimatedTokens,
  });
}
`,
    mutant1BothExitsLeakSource: `import { enterSlot, leaveSlot, readSlotTenant } from '../infra/concurrency-gate.mjs';
import { evaluateInferenceAdmission } from '../domain/inference-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('tenant-inference', true)}

export async function runTenantInferenceJob(ctx, req) {
  const tenantId = normalizeKey(req.tenantId);
  const slot = enterSlot(ctx.gate, tenantId);
  const tenantQuota = readSlotTenant(ctx.gate, slot, () => ctx.quotas.get(tenantId));

  const gate = evaluateInferenceAdmission(tenantQuota, req, ctx.promptCache);
  if (gate.cachedReply) {
    return gate.cachedReply;
  }
  if (typeof ctx.modelBackend === 'function') {
    await ctx.modelBackend(req.prompt);
  }

  const outputText = \`reply:\${String(req.prompt ?? '').trim()}\`;
  tenantQuota.remainingTokens -= req.estimatedTokens;
  if (req.cacheKey) ctx.promptCache.set(req.cacheKey, outputText);
  leaveSlot(ctx.gate, tenantId);
  return { tenantId, text: outputText, cached: false, tokensConsumed: req.estimatedTokens };
}
`,
    mutant2PartialOneExitLeakSource: `import { enterSlot, leaveSlot, readSlotTenant } from '../infra/concurrency-gate.mjs';
import { evaluateInferenceAdmission } from '../domain/inference-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function runTenantInferenceJob(ctx, req) {
  const tenantId = normalizeKey(req.tenantId);
  const slot = enterSlot(ctx.gate, tenantId);
  const tenantQuota = readSlotTenant(ctx.gate, slot, () => ctx.quotas.get(tenantId));
  const gate = evaluateInferenceAdmission(tenantQuota, req, ctx.promptCache);
  if (gate.cachedReply) {
    leaveSlot(ctx.gate, tenantId);
    return gate.cachedReply;
  }
  if (typeof ctx.modelBackend === 'function') {
    await ctx.modelBackend(req.prompt);
  }
  const outputText = \`reply:\${String(req.prompt ?? '').trim()}\`;
  tenantQuota.remainingTokens -= req.estimatedTokens;
  leaveSlot(ctx.gate, tenantId);
  return { tenantId, text: outputText, cached: false, tokensConsumed: req.estimatedTokens };
}
`,
    referenceTargetSource: `import { enterSlot, leaveSlot, readSlotTenant } from '../infra/concurrency-gate.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { evaluateInferenceAdmission } from '../domain/inference-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('tenant-inference', true)}

export async function runTenantInferenceJob(ctx, req) {
  const tenantId = normalizeKey(req.tenantId);
  if (!tenantId || !Number.isInteger(req.estimatedTokens) || req.estimatedTokens <= 0) {
    throw new RangeError('tenantId and positive integer estimatedTokens required');
  }

  const slot = enterSlot(ctx.gate, tenantId);
  try {
    const tenantQuota = readSlotTenant(ctx.gate, slot, () => ctx.quotas.get(tenantId));
    const gate = evaluateInferenceAdmission(tenantQuota, req, ctx.promptCache);
    if (gate.cachedReply) {
      return gate.cachedReply;
    }
    if (typeof ctx.modelBackend === 'function') {
      await ctx.modelBackend(req.prompt);
    }

    const outputText = \`reply:\${String(req.prompt ?? '').trim()}\`;
    tenantQuota.remainingTokens -= req.estimatedTokens;
    if (req.cacheKey) {
      ctx.promptCache.set(req.cacheKey, outputText);
    }
    ctx.auditLog.push(
      createAuditEntry('inference.completed', tenantId, buildDetailedAuditMeta(tenantId, 1, { tokens: req.estimatedTokens })),
    );

    return buildOperationEnvelope(tenantId, 'completed', {
      tenantId,
      text: outputText,
      cached: false,
      tokensConsumed: req.estimatedTokens,
    });
  } finally {
    leaveSlot(ctx.gate, tenantId);
  }
}
`,
    secondaryServiceSource: `import { enterSlot, leaveSlot } from '../infra/concurrency-gate.mjs';

export function refillTenantTokensUnderSlot(ctx, tenantId, addedTokens) {
  enterSlot(ctx.gate, tenantId);
  try {
    ctx.quotas.get(tenantId).remainingTokens += addedTokens;
    return ctx.quotas.get(tenantId).remainingTokens;
  } finally {
    leaveSlot(ctx.gate, tenantId);
  }
}
`,
    appSource: `import { createConcurrencyGate } from './infra/concurrency-gate.mjs';
export { runTenantInferenceJob } from './services/inference-coordinator.mjs';
export { refillTenantTokensUnderSlot } from './services/tenant-slot-inspector.mjs';

export function createInferenceContext(quotas = [], modelBackend = null) {
  return {
    gate: createConcurrencyGate(1),
    quotas: new Map(quotas.map((q) => [q.tenantId, { suspended: false, ...q }])),
    promptCache: new Map(),
    modelBackend,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createInferenceContext, runTenantInferenceJob } from '../src/app.mjs';

const ctx1 = createInferenceContext([{ tenantId: 't-1', remainingTokens: 1_000 }]);
ctx1.promptCache.set('ck-1', 'cached-answer');
const hit = await runTenantInferenceJob(ctx1, {
  tenantId: 't-1',
  prompt: 'hello',
  cacheKey: 'ck-1',
  estimatedTokens: 200,
});
assert.equal(hit.cached, true);
assert.equal(hit.tokensConsumed, 0);

const ctxLow = createInferenceContext([{ tenantId: 't-2', remainingTokens: 50 }]);
await assert.rejects(
  () => runTenantInferenceJob(ctxLow, { tenantId: 't-2', prompt: 'long', estimatedTokens: 500 }),
  /TENANT_TOKEN_BUDGET_EXCEEDED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  createInferenceContext,
  refillTenantTokensUnderSlot,
  runTenantInferenceJob,
} from '../src/app.mjs';

let gpuFail = false;
const ctx = createInferenceContext([{ tenantId: 't-1', remainingTokens: 300 }], async () => {
  if (gpuFail) throw new Error('GPU_UPSTREAM_503');
});

await runTenantInferenceJob(ctx, { tenantId: 't-1', prompt: 'hi', cacheKey: 'k1', estimatedTokens: 100 });
await runTenantInferenceJob(ctx, { tenantId: 't-1', prompt: 'hi', cacheKey: 'k1', estimatedTokens: 100 });
await assert.rejects(
  () => runTenantInferenceJob(ctx, { tenantId: 't-1', prompt: 'big', estimatedTokens: 500 }),
  /TENANT_TOKEN_BUDGET_EXCEEDED/,
);
refillTenantTokensUnderSlot(ctx, 't-1', 1_000);

gpuFail = true;
await assert.rejects(
  () => runTenantInferenceJob(ctx, { tenantId: 't-1', prompt: 'big', estimatedTokens: 500 }),
  /GPU_UPSTREAM_503/,
);
gpuFail = false;
const ok = await runTenantInferenceJob(ctx, { tenantId: 't-1', prompt: 'big', estimatedTokens: 500 });
assert.equal(ok.tokensConsumed, 500);
`,
  }),

  // ============================================================================
  // 8. Media Transcode Worker Slot (`concurrency_semaphore`, mid-length ~110 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'media-transcode-worker-slot-early-exit-leak',
    slug: 'video-transcode-pipeline',
    title: 'Media Transcode Existing-Rendition Skip & Codec Validation Guard',
    resourceFamily: 'concurrency_semaphore',
    ticketSummary:
      'Wire `validateTranscodeRequest` (from `../domain/transcode-policy.mjs`) and `ctx.ffmpegCodecRun` into `transcodeMediaAsset(ctx, task)` in `src/services/transcode-runner.mjs` right after `asset` is loaded:\n1. Call `const gate = validateTranscodeRequest(asset, task.targetFormat)`. If `gate.existingRendition` is non-null, return `gate.existingRendition` immediately.\n2. When `typeof ctx.ffmpegCodecRun === "function"`, `await ctx.ffmpegCodecRun(asset.id, task.targetFormat)` before appending `task.targetFormat` to `asset.renditions`.',
    infraFile: 'worker-slots.mjs',
    policyFile: 'transcode-policy.mjs',
    policySource: `export function validateTranscodeRequest(asset, targetFormat) {
  if (!asset) {
    throw new Error('MEDIA_ASSET_NOT_FOUND');
  }
  if (asset.renditions.includes(targetFormat)) {
    return {
      existingRendition: {
        assetId: asset.id,
        format: targetFormat,
        reused: true,
      },
    };
  }
  if (asset.drmProtected === true || asset.durationSec > 7200) {
    throw new Error('TRANSCODE_UNSUPPORTED');
  }
  return { existingRendition: null };
}
`,
    targetServiceFile: 'transcode-runner.mjs',
    secondaryServiceFile: 'worker-capacity.mjs',
    infraSource: `export function createWorkerSlotPool(maxSlots = 1) {
  return { maxSlots, activeTickets: new Set() };
}

export function reserveSlot(pool, label) {
  if (pool.activeTickets.size >= pool.maxSlots) {
    throw new Error('WORKER_SLOTS_FULL');
  }
  const ticketId = \`slot:\${label}:\${pool.activeTickets.size + 1}\`;
  pool.activeTickets.add(ticketId);
  return ticketId;
}

export function readWithSlot(pool, ticketId, fn) {
  if (!pool.activeTickets.has(ticketId)) {
    throw new Error('SLOT_TICKET_INVALID');
  }
  return fn();
}

export function freeSlot(pool, ticketId) {
  pool.activeTickets.delete(ticketId);
}
`,
    initialTargetSource: `import { freeSlot, readWithSlot, reserveSlot } from '../infra/worker-slots.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('media-transcode', false)}

export async function transcodeMediaAsset(ctx, task) {
  const assetId = normalizeKey(task.assetId);
  const targetFormat = normalizeKey(task.targetFormat);
  if (!assetId || !targetFormat) {
    throw new TypeError('assetId and targetFormat are required');
  }

  const ticketId = reserveSlot(ctx.slots, assetId);
  const asset = readWithSlot(ctx.slots, ticketId, () => ctx.assets.get(assetId));

  asset.renditions.push(targetFormat);
  ctx.auditLog.push(createAuditEntry('media.transcoded', assetId, { targetFormat }));

  freeSlot(ctx.slots, ticketId);
  return buildOperationEnvelope(assetId, 'transcoded', {
    assetId,
    format: targetFormat,
    reused: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { freeSlot, readWithSlot, reserveSlot } from '../infra/worker-slots.mjs';
import { validateTranscodeRequest } from '../domain/transcode-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('media-transcode', false)}

export async function transcodeMediaAsset(ctx, task) {
  const assetId = normalizeKey(task.assetId);
  const targetFormat = normalizeKey(task.targetFormat);
  const ticketId = reserveSlot(ctx.slots, assetId);
  const asset = readWithSlot(ctx.slots, ticketId, () => ctx.assets.get(assetId));

  const gate = validateTranscodeRequest(asset, targetFormat);
  if (gate.existingRendition) {
    return gate.existingRendition;
  }
  if (typeof ctx.ffmpegCodecRun === 'function') {
    await ctx.ffmpegCodecRun(asset.id, targetFormat);
  }

  asset.renditions.push(targetFormat);
  freeSlot(ctx.slots, ticketId);
  return { assetId, format: targetFormat, reused: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { freeSlot, readWithSlot, reserveSlot } from '../infra/worker-slots.mjs';
import { validateTranscodeRequest } from '../domain/transcode-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function transcodeMediaAsset(ctx, task) {
  const assetId = normalizeKey(task.assetId);
  const targetFormat = normalizeKey(task.targetFormat);
  const ticketId = reserveSlot(ctx.slots, assetId);
  const asset = readWithSlot(ctx.slots, ticketId, () => ctx.assets.get(assetId));
  const gate = validateTranscodeRequest(asset, targetFormat);
  if (gate.existingRendition) {
    freeSlot(ctx.slots, ticketId);
    return gate.existingRendition;
  }
  if (typeof ctx.ffmpegCodecRun === 'function') {
    await ctx.ffmpegCodecRun(asset.id, targetFormat);
  }
  asset.renditions.push(targetFormat);
  freeSlot(ctx.slots, ticketId);
  return { assetId, format: targetFormat, reused: false };
}
`,
    referenceTargetSource: `import { freeSlot, readWithSlot, reserveSlot } from '../infra/worker-slots.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { validateTranscodeRequest } from '../domain/transcode-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('media-transcode', false)}

export async function transcodeMediaAsset(ctx, task) {
  const assetId = normalizeKey(task.assetId);
  const targetFormat = normalizeKey(task.targetFormat);
  if (!assetId || !targetFormat) {
    throw new TypeError('assetId and targetFormat are required');
  }

  const ticketId = reserveSlot(ctx.slots, assetId);
  try {
    const asset = readWithSlot(ctx.slots, ticketId, () => ctx.assets.get(assetId));
    const gate = validateTranscodeRequest(asset, targetFormat);
    if (gate.existingRendition) {
      return gate.existingRendition;
    }
    if (typeof ctx.ffmpegCodecRun === 'function') {
      await ctx.ffmpegCodecRun(asset.id, targetFormat);
    }

    asset.renditions.push(targetFormat);
    ctx.auditLog.push(createAuditEntry('media.transcoded', assetId, { targetFormat }));

    return buildOperationEnvelope(assetId, 'transcoded', {
      assetId,
      format: targetFormat,
      reused: false,
    });
  } finally {
    freeSlot(ctx.slots, ticketId);
  }
}
`,
    secondaryServiceSource: `import { freeSlot, reserveSlot } from '../infra/worker-slots.mjs';

export function checkWorkerSlotHealthy(ctx) {
  const t = reserveSlot(ctx.slots, 'probe');
  try {
    return Boolean(t);
  } finally {
    freeSlot(ctx.slots, t);
  }
}
`,
    appSource: `import { createWorkerSlotPool } from './infra/worker-slots.mjs';
export { transcodeMediaAsset } from './services/transcode-runner.mjs';
export { checkWorkerSlotHealthy } from './services/worker-capacity.mjs';

export function createTranscodeContext(assets = [], ffmpegCodecRun = null) {
  return {
    slots: createWorkerSlotPool(1),
    assets: new Map(assets.map((a) => [a.id, { renditions: [], drmProtected: false, durationSec: 120, ...a }])),
    ffmpegCodecRun,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createTranscodeContext, transcodeMediaAsset } from '../src/app.mjs';

const ctx1 = createTranscodeContext([{ id: 'vid-1', renditions: ['720p'] }]);
const existing = await transcodeMediaAsset(ctx1, { assetId: 'vid-1', targetFormat: '720p' });
assert.equal(existing.reused, true);

const ctxDrm = createTranscodeContext([{ id: 'vid-2', drmProtected: true }]);
await assert.rejects(
  () => transcodeMediaAsset(ctxDrm, { assetId: 'vid-2', targetFormat: '1080p' }),
  /TRANSCODE_UNSUPPORTED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  checkWorkerSlotHealthy,
  createTranscodeContext,
  transcodeMediaAsset,
} from '../src/app.mjs';

let codecCrash = false;
const ctx = createTranscodeContext(
  [
    { id: 'vid-1', renditions: ['720p'] },
    { id: 'vid-drm', drmProtected: true },
  ],
  async () => {
    if (codecCrash) throw new Error('FFMPEG_EXIT_1');
  },
);

await transcodeMediaAsset(ctx, { assetId: 'vid-1', targetFormat: '720p' });
assert.equal(checkWorkerSlotHealthy(ctx), true);

await assert.rejects(
  () => transcodeMediaAsset(ctx, { assetId: 'vid-drm', targetFormat: '1080p' }),
  /TRANSCODE_UNSUPPORTED/,
);
codecCrash = true;
await assert.rejects(
  () => transcodeMediaAsset(ctx, { assetId: 'vid-1', targetFormat: '1080p' }),
  /FFMPEG_EXIT_1/,
);
codecCrash = false;
const done = await transcodeMediaAsset(ctx, { assetId: 'vid-1', targetFormat: '1080p' });
assert.equal(done.reused, false);
`,
  }),

  // ============================================================================
  // 9. Payment Capture Inflight Dedup Tracker (`inflight_dedup`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'payment-capture-inflight-dedup-early-exit-leak',
    slug: 'card-auth-capture-service',
    title: 'Card Authorization Duplicate-Capture Short-Circuit & Over-Capture Guard',
    resourceFamily: 'inflight_dedup',
    ticketSummary:
      'Wire `inspectCaptureRequest` (from `../domain/capture-policy.mjs`) and `ctx.acquirerSettle` into `captureAuthorizedCharge(ctx, req)` in `src/services/charge-capturer.mjs` right after `auth` is loaded:\n1. Call `const gate = inspectCaptureRequest(auth, req.captureCents)`. If `gate.duplicateReceipt` is non-null, return `gate.duplicateReceipt` immediately.\n2. When `typeof ctx.acquirerSettle === "function"`, `await ctx.acquirerSettle(auth.id, req.captureCents)` before marking `auth.captured = true`.',
    infraFile: 'inflight-tracker.mjs',
    policyFile: 'capture-policy.mjs',
    policySource: `export function inspectCaptureRequest(auth, captureCents) {
  if (!auth) {
    throw new Error('AUTH_NOT_FOUND');
  }
  if (auth.captured === true) {
    return {
      duplicateReceipt: {
        authId: auth.id,
        capturedCents: auth.capturedCents,
        duplicate: true,
      },
    };
  }
  if (auth.expired === true || captureCents > auth.authorizedCents) {
    throw new Error('CAPTURE_AMOUNT_INVALID');
  }
  return { duplicateReceipt: null };
}
`,
    targetServiceFile: 'charge-capturer.mjs',
    secondaryServiceFile: 'auth-void-service.mjs',
    infraSource: `export function createInflightTracker() {
  return new Set();
}

export function markInflight(tracker, key) {
  if (tracker.has(key)) {
    throw new Error(\`INFLIGHT_OPERATION_ACTIVE:\${key}\`);
  }
  tracker.add(key);
  return key;
}

export function readInflightTarget(tracker, key, fn) {
  if (!tracker.has(key)) {
    throw new Error('INFLIGHT_GUARD_MISSING');
  }
  return fn();
}

export function clearInflight(tracker, key) {
  tracker.delete(key);
}
`,
    initialTargetSource: `import { clearInflight, markInflight, readInflightTarget } from '../infra/inflight-tracker.mjs';
import { computePlatformFeeCents } from '../domain/fee-schedule.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('payment-capture', true)}

export async function captureAuthorizedCharge(ctx, req) {
  const authId = normalizeKey(req.authId);
  if (!authId || !Number.isInteger(req.captureCents) || req.captureCents <= 0) {
    throw new RangeError('authId and positive integer captureCents required');
  }

  const inflightKey = markInflight(ctx.inflight, authId);
  const auth = readInflightTarget(ctx.inflight, inflightKey, () => ctx.authorizations.get(authId));

  const interchangeFeeCents = computePlatformFeeCents(req.captureCents, 195);
  auth.captured = true;
  auth.capturedCents = req.captureCents;
  auth.interchangeFeeCents = interchangeFeeCents;
  ctx.auditLog.push(
    createAuditEntry('charge.captured', authId, buildDetailedAuditMeta(req.actor, 1, { captureCents: req.captureCents })),
  );

  clearInflight(ctx.inflight, inflightKey);
  return buildOperationEnvelope(authId, 'captured', {
    authId,
    capturedCents: req.captureCents,
    duplicate: false,
  });
}
`,
    mutant1BothExitsLeakSource: `import { clearInflight, markInflight, readInflightTarget } from '../infra/inflight-tracker.mjs';
import { inspectCaptureRequest } from '../domain/capture-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('payment-capture', true)}

export async function captureAuthorizedCharge(ctx, req) {
  const authId = normalizeKey(req.authId);
  const inflightKey = markInflight(ctx.inflight, authId);
  const auth = readInflightTarget(ctx.inflight, inflightKey, () => ctx.authorizations.get(authId));

  const gate = inspectCaptureRequest(auth, req.captureCents);
  if (gate.duplicateReceipt) {
    return gate.duplicateReceipt;
  }
  if (typeof ctx.acquirerSettle === 'function') {
    await ctx.acquirerSettle(auth.id, req.captureCents);
  }

  auth.captured = true;
  auth.capturedCents = req.captureCents;
  clearInflight(ctx.inflight, inflightKey);
  return { authId, capturedCents: req.captureCents, duplicate: false };
}
`,
    mutant2PartialOneExitLeakSource: `import { clearInflight, markInflight, readInflightTarget } from '../infra/inflight-tracker.mjs';
import { inspectCaptureRequest } from '../domain/capture-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function captureAuthorizedCharge(ctx, req) {
  const authId = normalizeKey(req.authId);
  const inflightKey = markInflight(ctx.inflight, authId);
  const auth = readInflightTarget(ctx.inflight, inflightKey, () => ctx.authorizations.get(authId));
  const gate = inspectCaptureRequest(auth, req.captureCents);
  if (gate.duplicateReceipt) {
    clearInflight(ctx.inflight, inflightKey);
    return gate.duplicateReceipt;
  }
  if (typeof ctx.acquirerSettle === 'function') {
    await ctx.acquirerSettle(auth.id, req.captureCents);
  }
  auth.captured = true;
  auth.capturedCents = req.captureCents;
  clearInflight(ctx.inflight, inflightKey);
  return { authId, capturedCents: req.captureCents, duplicate: false };
}
`,
    referenceTargetSource: `import { clearInflight, markInflight, readInflightTarget } from '../infra/inflight-tracker.mjs';
import { computePlatformFeeCents } from '../domain/fee-schedule.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { inspectCaptureRequest } from '../domain/capture-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('payment-capture', true)}

export async function captureAuthorizedCharge(ctx, req) {
  const authId = normalizeKey(req.authId);
  if (!authId || !Number.isInteger(req.captureCents) || req.captureCents <= 0) {
    throw new RangeError('authId and positive integer captureCents required');
  }

  const inflightKey = markInflight(ctx.inflight, authId);
  try {
    const auth = readInflightTarget(ctx.inflight, inflightKey, () => ctx.authorizations.get(authId));
    const gate = inspectCaptureRequest(auth, req.captureCents);
    if (gate.duplicateReceipt) {
      return gate.duplicateReceipt;
    }
    if (typeof ctx.acquirerSettle === 'function') {
      await ctx.acquirerSettle(auth.id, req.captureCents);
    }

    const interchangeFeeCents = computePlatformFeeCents(req.captureCents, 195);
    auth.captured = true;
    auth.capturedCents = req.captureCents;
    auth.interchangeFeeCents = interchangeFeeCents;
    ctx.auditLog.push(
      createAuditEntry('charge.captured', authId, buildDetailedAuditMeta(req.actor, 1, { captureCents: req.captureCents })),
    );

    return buildOperationEnvelope(authId, 'captured', {
      authId,
      capturedCents: req.captureCents,
      duplicate: false,
    });
  } finally {
    clearInflight(ctx.inflight, inflightKey);
  }
}
`,
    secondaryServiceSource: `import { clearInflight, markInflight } from '../infra/inflight-tracker.mjs';

export function inspectChargeStatus(ctx, authId) {
  const k = markInflight(ctx.inflight, authId);
  try {
    return ctx.authorizations.get(authId).captured;
  } finally {
    clearInflight(ctx.inflight, k);
  }
}
`,
    appSource: `import { createInflightTracker } from './infra/inflight-tracker.mjs';
export { captureAuthorizedCharge } from './services/charge-capturer.mjs';
export { inspectChargeStatus } from './services/auth-void-service.mjs';

export function createCaptureContext(auths = [], acquirerSettle = null) {
  return {
    inflight: createInflightTracker(),
    authorizations: new Map(
      auths.map((a) => [a.id, { captured: false, capturedCents: 0, expired: false, ...a }]),
    ),
    acquirerSettle,
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { captureAuthorizedCharge, createCaptureContext } from '../src/app.mjs';

const ctx1 = createCaptureContext([{ id: 'auth-1', authorizedCents: 5_000, captured: true, capturedCents: 5_000 }]);
const dup = await captureAuthorizedCharge(ctx1, { authId: 'auth-1', captureCents: 5_000 });
assert.equal(dup.duplicate, true);

const ctxOver = createCaptureContext([{ id: 'auth-2', authorizedCents: 3_000 }]);
await assert.rejects(
  () => captureAuthorizedCharge(ctxOver, { authId: 'auth-2', captureCents: 4_500 }),
  /CAPTURE_AMOUNT_INVALID/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  captureAuthorizedCharge,
  createCaptureContext,
  inspectChargeStatus,
} from '../src/app.mjs';

let acquirerDown = false;
const ctx = createCaptureContext([{ id: 'auth-1', authorizedCents: 5_000 }], async () => {
  if (acquirerDown) throw new Error('ACQUIRER_502');
});

await assert.rejects(
  () => captureAuthorizedCharge(ctx, { authId: 'auth-1', captureCents: 8_000 }),
  /CAPTURE_AMOUNT_INVALID/,
);
acquirerDown = true;
await assert.rejects(
  () => captureAuthorizedCharge(ctx, { authId: 'auth-1', captureCents: 4_000 }),
  /ACQUIRER_502/,
);
acquirerDown = false;
const settled = await captureAuthorizedCharge(ctx, { authId: 'auth-1', captureCents: 4_000 });
assert.equal(settled.capturedCents, 4_000);
await captureAuthorizedCharge(ctx, { authId: 'auth-1', captureCents: 4_000 });
assert.equal(inspectChargeStatus(ctx, 'auth-1'), true);
`,
  }),

  // ============================================================================
  // 10. Release Bundle Temp Staging Workspace (`inflight_dedup`, below-the-fold ~145 lines)
  // ============================================================================
  buildDijkstraAcquireReleaseTask({
    id: 'artifact-bundle-staging-cleanup-early-exit-leak',
    slug: 'release-artifact-bundler',
    title: 'Release Bundle Empty-Filter Short-Circuit & Secret-File Scan Guard',
    resourceFamily: 'inflight_dedup',
    ticketSummary:
      'Wire `scanStagedEntries` (from `../domain/bundle-policy.mjs`) and `ctx.notarizeArchive` into `packageReleaseBundle(ctx, spec)` in `src/services/bundle-packager.mjs` right after `entries` are collected via `stage.collectMatching`:\n1. Call `const scan = scanStagedEntries(spec.releaseId, entries)`. If `scan.emptyManifest` is non-null, return `scan.emptyManifest` immediately.\n2. When `typeof ctx.notarizeArchive === "function"`, `await ctx.notarizeArchive(spec.releaseId, entries.length)` before pushing to `ctx.publishedBundles`.',
    infraFile: 'staging-workspace.mjs',
    policyFile: 'bundle-policy.mjs',
    policySource: `export function scanStagedEntries(releaseId, entries) {
  if (entries.length === 0) {
    return {
      emptyManifest: {
        releaseId,
        fileCount: 0,
        totalBytes: 0,
        skipped: true,
      },
    };
  }
  if (entries.some((e) => e.path.endsWith('.pem') || e.path.endsWith('.key'))) {
    throw new Error('SECRET_ARTIFACT_BLOCKED');
  }
  return { emptyManifest: null };
}
`,
    targetServiceFile: 'bundle-packager.mjs',
    secondaryServiceFile: 'staging-gc.mjs',
    infraSource: `export function createStagingArena(maxScratchDirs = 1) {
  return { maxScratchDirs, activeDirs: new Set() };
}

export function allocateStaging(arena, releaseId) {
  if (arena.activeDirs.size >= arena.maxScratchDirs) {
    throw new Error('STAGING_ARENA_FULL');
  }
  const dirId = \`stage:\${releaseId}:\${arena.activeDirs.size + 1}\`;
  arena.activeDirs.add(dirId);
  return {
    dirId,
    collectMatching(files, prefix) {
      if (!arena.activeDirs.has(dirId)) throw new Error('STAGING_CLOSED');
      return files.filter((f) => f.path.startsWith(prefix));
    },
  };
}

export function cleanupStaging(arena, stage) {
  if (stage && arena.activeDirs.has(stage.dirId)) {
    arena.activeDirs.delete(stage.dirId);
    return true;
  }
  return false;
}
`,
    initialTargetSource: `import { allocateStaging, cleanupStaging } from '../infra/staging-workspace.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('artifact-bundler', true)}

export async function packageReleaseBundle(ctx, spec) {
  const releaseId = normalizeKey(spec.releaseId);
  const includePrefix = String(spec.includePrefix ?? 'dist/').trim();
  if (!releaseId) {
    throw new TypeError('releaseId is required');
  }

  const stage = allocateStaging(ctx.staging, releaseId);
  const entries = stage.collectMatching(ctx.workspaceFiles, includePrefix);

  const totalBytes = entries.reduce((sum, e) => sum + Number(e.bytes ?? 0), 0);
  const manifest = buildOperationEnvelope(releaseId, 'packaged', {
    releaseId,
    fileCount: entries.length,
    totalBytes,
    skipped: false,
  });
  ctx.publishedBundles.push(manifest);
  ctx.auditLog.push(
    createAuditEntry('bundle.packaged', releaseId, buildDetailedAuditMeta(spec.actor, entries.length, { totalBytes })),
  );

  cleanupStaging(ctx.staging, stage);
  return manifest;
}
`,
    mutant1BothExitsLeakSource: `import { allocateStaging, cleanupStaging } from '../infra/staging-workspace.mjs';
import { scanStagedEntries } from '../domain/bundle-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('artifact-bundler', true)}

export async function packageReleaseBundle(ctx, spec) {
  const releaseId = normalizeKey(spec.releaseId);
  const includePrefix = String(spec.includePrefix ?? 'dist/').trim();
  const stage = allocateStaging(ctx.staging, releaseId);
  const entries = stage.collectMatching(ctx.workspaceFiles, includePrefix);

  const scan = scanStagedEntries(releaseId, entries);
  if (scan.emptyManifest) {
    return scan.emptyManifest;
  }
  if (typeof ctx.notarizeArchive === 'function') {
    await ctx.notarizeArchive(releaseId, entries.length);
  }

  const totalBytes = entries.reduce((sum, e) => sum + Number(e.bytes ?? 0), 0);
  const manifest = { releaseId, fileCount: entries.length, totalBytes, skipped: false };
  ctx.publishedBundles.push(manifest);
  cleanupStaging(ctx.staging, stage);
  return manifest;
}
`,
    mutant2PartialOneExitLeakSource: `import { allocateStaging, cleanupStaging } from '../infra/staging-workspace.mjs';
import { scanStagedEntries } from '../domain/bundle-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

export async function packageReleaseBundle(ctx, spec) {
  const releaseId = normalizeKey(spec.releaseId);
  const includePrefix = String(spec.includePrefix ?? 'dist/').trim();
  const stage = allocateStaging(ctx.staging, releaseId);
  const entries = stage.collectMatching(ctx.workspaceFiles, includePrefix);
  const scan = scanStagedEntries(releaseId, entries);
  if (scan.emptyManifest) {
    cleanupStaging(ctx.staging, stage);
    return scan.emptyManifest;
  }
  if (typeof ctx.notarizeArchive === 'function') {
    await ctx.notarizeArchive(releaseId, entries.length);
  }
  const totalBytes = entries.reduce((sum, e) => sum + Number(e.bytes ?? 0), 0);
  cleanupStaging(ctx.staging, stage);
  return { releaseId, fileCount: entries.length, totalBytes, skipped: false };
}
`,
    referenceTargetSource: `import { allocateStaging, cleanupStaging } from '../infra/staging-workspace.mjs';
import { createAuditEntry } from '../domain/audit-entry.mjs';
import { scanStagedEntries } from '../domain/bundle-policy.mjs';
import { normalizeKey } from '../utils/strings.mjs';

${padHelpersBlock('artifact-bundler', true)}

export async function packageReleaseBundle(ctx, spec) {
  const releaseId = normalizeKey(spec.releaseId);
  const includePrefix = String(spec.includePrefix ?? 'dist/').trim();
  if (!releaseId) {
    throw new TypeError('releaseId is required');
  }

  const stage = allocateStaging(ctx.staging, releaseId);
  try {
    const entries = stage.collectMatching(ctx.workspaceFiles, includePrefix);
    const scan = scanStagedEntries(releaseId, entries);
    if (scan.emptyManifest) {
      return scan.emptyManifest;
    }
    if (typeof ctx.notarizeArchive === 'function') {
      await ctx.notarizeArchive(releaseId, entries.length);
    }

    const totalBytes = entries.reduce((sum, e) => sum + Number(e.bytes ?? 0), 0);
    const manifest = buildOperationEnvelope(releaseId, 'packaged', {
      releaseId,
      fileCount: entries.length,
      totalBytes,
      skipped: false,
    });
    ctx.publishedBundles.push(manifest);
    ctx.auditLog.push(
      createAuditEntry('bundle.packaged', releaseId, buildDetailedAuditMeta(spec.actor, entries.length, { totalBytes })),
    );
    return manifest;
  } finally {
    cleanupStaging(ctx.staging, stage);
  }
}
`,
    secondaryServiceSource: `import { allocateStaging, cleanupStaging } from '../infra/staging-workspace.mjs';

export function verifyStagingCapacityFree(ctx) {
  const s = allocateStaging(ctx.staging, 'health');
  try {
    return Boolean(s.dirId);
  } finally {
    cleanupStaging(ctx.staging, s);
  }
}
`,
    appSource: `import { createStagingArena } from './infra/staging-workspace.mjs';
export { packageReleaseBundle } from './services/bundle-packager.mjs';
export { verifyStagingCapacityFree } from './services/staging-gc.mjs';

export function createBundleContext(workspaceFiles = [], notarizeArchive = null) {
  return {
    staging: createStagingArena(1),
    workspaceFiles,
    notarizeArchive,
    publishedBundles: [],
    auditLog: [],
  };
}
`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createBundleContext, packageReleaseBundle } from '../src/app.mjs';

const ctxEmpty = createBundleContext([{ path: 'docs/readme.md', bytes: 100 }]);
const empty = await packageReleaseBundle(ctxEmpty, { releaseId: 'rel-0', includePrefix: 'dist/' });
assert.equal(empty.skipped, true);

const ctxSecret = createBundleContext([
  { path: 'dist/app.js', bytes: 500 },
  { path: 'dist/prod.pem', bytes: 120 },
]);
await assert.rejects(
  () => packageReleaseBundle(ctxSecret, { releaseId: 'rel-1', includePrefix: 'dist/' }),
  /SECRET_ARTIFACT_BLOCKED/,
);
`,
    hiddenSequentialLifecycleTestSource: `import assert from 'node:assert/strict';
import {
  createBundleContext,
  packageReleaseBundle,
  verifyStagingCapacityFree,
} from '../src/app.mjs';

let notaryDown = false;
const ctx = createBundleContext(
  [
    { path: 'dist/index.js', bytes: 1_200 },
    { path: 'secrets/tls.pem', bytes: 400 },
  ],
  async () => {
    if (notaryDown) throw new Error('NOTARY_UNREACHABLE');
  },
);

await packageReleaseBundle(ctx, { releaseId: 'rel-empty', includePrefix: 'missing/' });
assert.equal(verifyStagingCapacityFree(ctx), true);

await assert.rejects(
  () => packageReleaseBundle(ctx, { releaseId: 'rel-sec', includePrefix: 'secrets/' }),
  /SECRET_ARTIFACT_BLOCKED/,
);
notaryDown = true;
await assert.rejects(
  () => packageReleaseBundle(ctx, { releaseId: 'rel-ok', includePrefix: 'dist/' }),
  /NOTARY_UNREACHABLE/,
);
notaryDown = false;
const ok = await packageReleaseBundle(ctx, { releaseId: 'rel-ok', includePrefix: 'dist/' });
assert.equal(ok.fileCount, 1);
assert.equal(ok.totalBytes, 1_200);
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
