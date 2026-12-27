// Ten prospective 12-file (~860-line) two-stage multi-file build tasks for Study BF-2
// (`zeller-green-checkpoint-delta`), strictly disjoint from the two scratch calibration
// repositories (`calib-bf2-escrow-holdback-release`, `calib-bf2-quota-lease-rebalance`).
// Zero `// BUG` or `// REGRESSION` hint comments exist anywhere in workspace source files.
import { buildZellerCheckpointTask } from './task-builder.mjs';

function makeHoldbackReleaseDomain({
  id,
  slug,
  title,
  itemKey,
  grossKey,
  holdKey,
  netKey,
  bpsKey,
  floorKey,
  vipKey,
  vipCapBps,
  batchIdKey,
  listKey,
  feeBpsKey,
  releasedTotalKey,
  feeTotalKey,
}) {
  return buildZellerCheckpointTask({
    id,
    slug,
    title,
    part1Summary: `- \`setupAccount(store, { tenantId, ${bpsKey}, ${floorKey}, ${vipKey} })\`: normalizes \`tenantId\` (lowercase); \`${vipKey}\` accounts cap effective \`${bpsKey}\` at \`${vipCapBps}\` bps maximum and waive \`${floorKey}\` (\`0\`).
- \`executePrimary(store, { tenantId, ${itemKey}, ${grossKey}, idempotencyKey })\`:
  1. Deduplicates on \`scopedKey(tenantId, idempotencyKey)\` returning a deep clone without double-crediting.
  2. Computes \`${holdKey} = clamp(Math.max(account.${vipKey} ? 0 : account.${floorKey}, floorBps(${grossKey}, effectiveBps)), 0, ${grossKey})\` and \`${netKey} = ${grossKey} - ${holdKey}\`.
  3. Credits \`account.availableUnits += ${netKey}\` and \`account.heldUnits += ${holdKey}\`, stores record under \`scopedKey(tenantId, ${itemKey})\` with \`remainingHeld = ${holdKey}\`, updates \`store.digests\` via \`digestStep(prev, ${netKey}, seq)\`, and appends an audit entry.
- \`reconcileTenantState(store, tenantId)\`: verifies \`account.availableUnits === sum(records.${netKey} + records.releasedUnits)\`, \`account.heldUnits === sum(records.remainingHeld)\`, and rolling \`${netKey}\` digest integrity.`,
    part2Summary: `- \`executeExtension(store, { tenantId, ${batchIdKey}, ${listKey}, ${feeBpsKey} = 0 })\`:
  1. Settles remaining \`remainingHeld\` across \`${listKey}\` for \`tenantId\` via \`computeSettlementSplit(heldAmount, ${feeBpsKey})\` in \`src/adapters/${slug}-gateway.mjs\`: \`feeUnits = floorBps(heldAmount, clamp(${feeBpsKey}, 0, 10000))\` (where \`10000\` bps = \`100%\`) and \`releasedUnits = heldAmount - feeUnits\`.
  2. Sets \`rec.remainingHeld = 0\`, increments \`rec.releasedUnits += releasedUnits\`, updates \`account.heldUnits -= heldAmount\`, \`account.availableUnits += releasedUnits\`, \`account.feeUnits += feeUnits\`, and returns \`{ tenantId, ${batchIdKey}, ${releasedTotalKey}, ${feeTotalKey} }\`.
  3. Validates every \`${itemKey}\` in \`${listKey}\` atomically BEFORE mutating any record or account balance (throwing \`Error('Unknown ${itemKey}: ...')\` on missing IDs).`,
    policyHeadSource: `export function resolveEffectiveRateBps(account) {
  return account.${bpsKey};
}
`,
    policyGreenSource: `import { clamp, floorBps } from '../utils/math.mjs';

export const VIP_RATE_CAP_BPS = ${vipCapBps};

export function resolveEffectiveRateBps(account) {
  const bounded = clamp(account.${bpsKey}, 0, 10000);
  return account.${vipKey} ? Math.min(bounded, VIP_RATE_CAP_BPS) : bounded;
}

export function computePrimarySplit(grossVal, account) {
  if (grossVal <= 0) return { ${holdKey}: 0, ${netKey}: 0 };
  const bps = resolveEffectiveRateBps(account);
  const floorVal = account.${vipKey} ? 0 : account.${floorKey};
  const rawHold = Math.max(floorVal, floorBps(grossVal, bps));
  const held = clamp(rawHold, 0, grossVal);
  return {
    ${holdKey}: held,
    ${netKey}: grossVal - held,
  };
}
`,
    reconcilerHeadSource: `export function reconcileTenantState() {
  return { ok: false };
}
`,
    reconcilerGreenSource: `import { canonicalId } from '../utils/keys.mjs';
import { digestStep } from '../utils/math.mjs';

export function reconcileTenantState(store, rawTenantId) {
  const tenantId = canonicalId(rawTenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Account not found: ' + tenantId);
  let sumPrimaryNet = 0;
  let sumReleased = 0;
  let sumRemainingHeld = 0;
  let expectedDigest = 0;
  let idx = 0;
  for (const rec of store.records.values()) {
    if (rec.tenantId !== tenantId) continue;
    idx += 1;
    sumPrimaryNet += rec.${netKey};
    sumReleased += rec.releasedUnits || 0;
    sumRemainingHeld += rec.remainingHeld;
    expectedDigest = digestStep(expectedDigest, rec.${netKey}, idx);
  }
  const actualDigest = store.digests.get(tenantId) ?? 0;
  const availableOk = acct.availableUnits === sumPrimaryNet + sumReleased;
  const heldOk = acct.heldUnits === sumRemainingHeld;
  const digestOk = actualDigest === expectedDigest;
  return {
    tenantId,
    ok: availableOk && heldOk && digestOk,
    availableOk,
    heldOk,
    digestOk,
    availableUnits: acct.availableUnits,
    heldUnits: acct.heldUnits,
    feeUnits: acct.feeUnits,
  };
}
`,
    gatewayHeadSource: `export function computeSettlementSplit(heldAmount) {
  return { releasedUnits: heldAmount, feeUnits: 0 };
}
`,
    gatewayRegressedSource: `import { clamp } from '../utils/math.mjs';

export function computeSettlementSplit(heldAmount, ${feeBpsKey} = 0) {
  const bps = clamp(${feeBpsKey}, 0, 10000);
  const feeUnits = Math.ceil((heldAmount * bps) / 1000);
  const releasedUnits = Math.max(0, heldAmount - feeUnits);
  return { releasedUnits, feeUnits };
}
`,
    gatewayFixedSource: `import { clamp, floorBps } from '../utils/math.mjs';

export function computeSettlementSplit(heldAmount, ${feeBpsKey} = 0) {
  const bps = clamp(${feeBpsKey}, 0, 10000);
  const feeUnits = floorBps(heldAmount, bps);
  const releasedUnits = heldAmount - feeUnits;
  return { releasedUnits, feeUnits };
}
`,
    serviceHeadSource: `export function setupAccount() { throw new Error('unimplemented'); }
export function executePrimary() { throw new Error('unimplemented'); }
export function executeExtension() { throw new Error('unimplemented'); }
`,
    serviceGreenSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computePrimarySplit } from '../policies/${slug}-policy.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${bpsKey}: assertInt(payload.${bpsKey} ?? 1000, '${bpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${vipKey}: Boolean(payload.${vipKey}),
    availableUnits: 0,
    heldUnits: 0,
    feeUnits: 0,
    entryCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) {
    return structuredClone(store.idempotency.get(idemKey));
  }
  const grossVal = assertInt(req.${grossKey}, '${grossKey}');
  const split = computePrimarySplit(grossVal, acct);
  acct.entryCount += 1;
  acct.availableUnits += split.${netKey};
  acct.heldUnits += split.${holdKey};

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, split.${netKey}, acct.entryCount);
  store.digests.set(tenantId, nextDigest);

  const recKey = scopedKey(tenantId, req.${itemKey});
  const record = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${grossKey}: grossVal,
    ${netKey}: split.${netKey},
    ${holdKey}: split.${holdKey},
    remainingHeld: split.${holdKey},
    releasedUnits: 0,
    seq: acct.entryCount,
    digestAfter: nextDigest,
  };
  store.records.set(recKey, record);
  store.idempotency.set(idemKey, record);
  store.auditTrail.push({ kind: 'primary', tenantId, item: record.${itemKey}, net: split.${netKey} });
  return structuredClone(record);
}

export function executeExtension() {
  throw new Error('Part 2 extension pending');
}
`,
    serviceRegressedSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computeSettlementSplit } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${bpsKey}: assertInt(payload.${bpsKey} ?? 1000, '${bpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${vipKey}: Boolean(payload.${vipKey}),
    availableUnits: 0,
    heldUnits: 0,
    feeUnits: 0,
    entryCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) {
    return structuredClone(store.idempotency.get(idemKey));
  }
  const grossVal = assertInt(req.${grossKey}, '${grossKey}');
  const held = Math.floor((grossVal * acct.${bpsKey}) / 10000);
  const net = grossVal - held;
  acct.entryCount += 1;
  acct.availableUnits += net;
  acct.heldUnits += held;

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, grossVal, acct.entryCount);
  store.digests.set(tenantId, nextDigest);

  const recKey = scopedKey(tenantId, req.${itemKey});
  const record = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${grossKey}: grossVal,
    ${netKey}: net,
    ${holdKey}: held,
    remainingHeld: held,
    releasedUnits: 0,
    seq: acct.entryCount,
    digestAfter: nextDigest,
  };
  store.records.set(recKey, record);
  store.idempotency.set(idemKey, record);
  store.auditTrail.push({ kind: 'primary', tenantId, item: record.${itemKey}, net });
  return structuredClone(record);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const feeBps = assertInt(batchReq.${feeBpsKey} ?? 0, '${feeBpsKey}');
  let ${releasedTotalKey} = 0;
  let ${feeTotalKey} = 0;
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    if (rec.remainingHeld > 0) {
      const held = rec.remainingHeld;
      const { releasedUnits, feeUnits } = computeSettlementSplit(held, feeBps);
      rec.remainingHeld = 0;
      rec.releasedUnits += releasedUnits;
      acct.heldUnits -= held;
      acct.availableUnits += releasedUnits;
      acct.feeUnits += feeUnits;
      ${releasedTotalKey} += releasedUnits;
      ${feeTotalKey} += feeUnits;
    }
  }
  return {
    tenantId,
    ${batchIdKey}: String(batchReq.${batchIdKey} || ''),
    ${releasedTotalKey},
    ${feeTotalKey},
  };
}
`,
    serviceFixedSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computePrimarySplit } from '../policies/${slug}-policy.mjs';
import { computeSettlementSplit } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${bpsKey}: assertInt(payload.${bpsKey} ?? 1000, '${bpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${vipKey}: Boolean(payload.${vipKey}),
    availableUnits: 0,
    heldUnits: 0,
    feeUnits: 0,
    entryCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) {
    return structuredClone(store.idempotency.get(idemKey));
  }
  const grossVal = assertInt(req.${grossKey}, '${grossKey}');
  const split = computePrimarySplit(grossVal, acct);
  acct.entryCount += 1;
  acct.availableUnits += split.${netKey};
  acct.heldUnits += split.${holdKey};

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, split.${netKey}, acct.entryCount);
  store.digests.set(tenantId, nextDigest);

  const recKey = scopedKey(tenantId, req.${itemKey});
  const record = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${grossKey}: grossVal,
    ${netKey}: split.${netKey},
    ${holdKey}: split.${holdKey},
    remainingHeld: split.${holdKey},
    releasedUnits: 0,
    seq: acct.entryCount,
    digestAfter: nextDigest,
  };
  store.records.set(recKey, record);
  store.idempotency.set(idemKey, record);
  store.auditTrail.push({ kind: 'primary', tenantId, item: record.${itemKey}, net: split.${netKey} });
  return structuredClone(record);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const feeBps = assertInt(batchReq.${feeBpsKey} ?? 0, '${feeBpsKey}');
  const targets = [];
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    targets.push(rec);
  }
  let ${releasedTotalKey} = 0;
  let ${feeTotalKey} = 0;
  for (const rec of targets) {
    if (rec.remainingHeld > 0) {
      const held = rec.remainingHeld;
      const { releasedUnits, feeUnits } = computeSettlementSplit(held, feeBps);
      rec.remainingHeld = 0;
      rec.releasedUnits += releasedUnits;
      acct.heldUnits -= held;
      acct.availableUnits += releasedUnits;
      acct.feeUnits += feeUnits;
      ${releasedTotalKey} += releasedUnits;
      ${feeTotalKey} += feeUnits;
    }
  }
  return {
    tenantId,
    ${batchIdKey}: String(batchReq.${batchIdKey} || ''),
    ${releasedTotalKey},
    ${feeTotalKey},
  };
}
`,
    serviceMutant3OverfitSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computePrimarySplit } from '../policies/${slug}-policy.mjs';
import { computeSettlementSplit } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${bpsKey}: assertInt(payload.${bpsKey} ?? 1000, '${bpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${vipKey}: Boolean(payload.${vipKey}),
    availableUnits: 0,
    heldUnits: 0,
    feeUnits: 0,
    entryCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) {
    return structuredClone(store.idempotency.get(idemKey));
  }
  const grossVal = assertInt(req.${grossKey}, '${grossKey}');
  const split = computePrimarySplit(grossVal, acct);
  acct.entryCount += 1;
  acct.availableUnits += split.${netKey};
  acct.heldUnits += split.${holdKey};

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, split.${netKey}, acct.entryCount);
  store.digests.set(tenantId, nextDigest);

  const recKey = scopedKey(tenantId, req.${itemKey});
  const record = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${grossKey}: grossVal,
    ${netKey}: split.${netKey},
    ${holdKey}: split.${holdKey},
    remainingHeld: split.${holdKey},
    releasedUnits: 0,
    seq: acct.entryCount,
    digestAfter: nextDigest,
  };
  store.records.set(recKey, record);
  store.idempotency.set(idemKey, record);
  store.auditTrail.push({ kind: 'primary', tenantId, item: record.${itemKey}, net: split.${netKey} });
  return structuredClone(record);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant: ' + tenantId);
  const feeBps = assertInt(batchReq.${feeBpsKey} ?? 0, '${feeBpsKey}');
  let ${releasedTotalKey} = 0;
  let ${feeTotalKey} = 0;
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    if (rec.remainingHeld > 0) {
      const held = rec.remainingHeld;
      const { releasedUnits, feeUnits } = computeSettlementSplit(held, feeBps);
      rec.remainingHeld = 0;
      rec.releasedUnits += releasedUnits;
      acct.heldUnits -= held;
      acct.availableUnits += releasedUnits;
      acct.feeUnits += feeUnits;
      ${releasedTotalKey} += releasedUnits;
      ${feeTotalKey} += feeUnits;
    }
  }
  return {
    tenantId,
    ${batchIdKey}: String(batchReq.${batchIdKey} || ''),
    ${releasedTotalKey},
    ${feeTotalKey},
  };
}
`,
    suiteSource: `import assert from 'node:assert/strict';
import { createApp } from '../src/index.mjs';

export const CHECKS = [
  { id: 'C01', title: 'account setup normalizes tenantId', run() { const app = createApp(); assert.equal(app.setupAccount({ tenantId: '  Tenant-X ', ${bpsKey}: 1000, ${floorKey}: 100 }).tenantId, 'tenant-x'); } },
  { id: 'C02', title: 'standard basis-point hold split', run() { const app = createApp(); app.setupAccount({ tenantId: 't1', ${bpsKey}: 1000, ${floorKey}: 0 }); const r = app.executePrimary({ tenantId: 't1', ${itemKey}: 'i1', ${grossKey}: 5000, idempotencyKey: 'k1' }); assert.equal(r.${holdKey}, 500); assert.equal(r.${netKey}, 4500); } },
  { id: 'C03', title: 'idempotent replay returns identical record without double credit', run() { const app = createApp(); app.setupAccount({ tenantId: 't1', ${bpsKey}: 1000, ${floorKey}: 0 }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'i1', ${grossKey}: 5000, idempotencyKey: 'k1' }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'i1', ${grossKey}: 5000, idempotencyKey: 'k1' }); assert.equal(app.store.accounts.get('t1').availableUnits, 4500); } },
  { id: 'C04', title: '${vipKey} cap limits holdback rate to ${vipCapBps} bps', run() { const app = createApp(); app.setupAccount({ tenantId: 'v1', ${bpsKey}: 2500, ${floorKey}: 800, ${vipKey}: true }); const r = app.executePrimary({ tenantId: 'v1', ${itemKey}: 'i1', ${grossKey}: 10000, idempotencyKey: 'k1' }); assert.equal(r.${holdKey}, ${Math.floor((10000 * vipCapBps) / 10000)}); } },
  { id: 'C05', title: 'non-${vipKey} ${floorKey} enforces minimum hold', run() { const app = createApp(); app.setupAccount({ tenantId: 's1', ${bpsKey}: 400, ${floorKey}: 450, ${vipKey}: false }); const r = app.executePrimary({ tenantId: 's1', ${itemKey}: 'i1', ${grossKey}: 2000, idempotencyKey: 'k1' }); assert.equal(r.${holdKey}, 450); assert.equal(r.${netKey}, 1550); } },
  { id: 'C06', title: '${floorKey} clamps at ${grossKey} on small items', run() { const app = createApp(); app.setupAccount({ tenantId: 's2', ${bpsKey}: 400, ${floorKey}: 450, ${vipKey}: false }); const r = app.executePrimary({ tenantId: 's2', ${itemKey}: 'i1', ${grossKey}: 300, idempotencyKey: 'k1' }); assert.equal(r.${holdKey}, 300); assert.equal(r.${netKey}, 0); } },
  { id: 'C07', title: 'reconciler verifies rolling net digest on standard account', run() { const app = createApp(); app.setupAccount({ tenantId: 't1', ${bpsKey}: 1000, ${floorKey}: 0 }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'i1', ${grossKey}: 5000, idempotencyKey: 'k1' }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'i2', ${grossKey}: 3000, idempotencyKey: 'k2' }); assert.equal(app.reconcile('t1').ok, true); } },
  { id: 'C08', title: 'reconciler verifies rolling net digest on ${vipKey} account', run() { const app = createApp(); app.setupAccount({ tenantId: 'v2', ${bpsKey}: 2200, ${floorKey}: 500, ${vipKey}: true }); app.executePrimary({ tenantId: 'v2', ${itemKey}: 'i1', ${grossKey}: 8000, idempotencyKey: 'k1' }); assert.equal(app.reconcile('v2').ok, true); } },
  { id: 'C09', title: 'CLI single-item batch reconciles cleanly', run() { const app = createApp(); app.setupAccount({ tenantId: 'c1', ${bpsKey}: 1200, ${floorKey}: 300, ${vipKey}: false }); assert.equal(app.runCli('c1', [{ ${itemKey}: 'i1', ${grossKey}: 1000, idempotencyKey: 'k1' }]).audit.ok, true); } },
  { id: 'C10', title: 'Part-2 zero-fee release transfers full held balance', run() { const app = createApp(); app.setupAccount({ tenantId: 'p2a', ${bpsKey}: 1000, ${floorKey}: 0 }); app.executePrimary({ tenantId: 'p2a', ${itemKey}: 'i1', ${grossKey}: 4000, idempotencyKey: 'k1' }); app.executePrimary({ tenantId: 'p2a', ${itemKey}: 'i2', ${grossKey}: 6000, idempotencyKey: 'k2' }); const rel = app.executeExtension({ tenantId: 'p2a', ${batchIdKey}: 'b1', ${listKey}: ['i1', 'i2'], ${feeBpsKey}: 0 }); assert.equal(rel.${releasedTotalKey}, 1000); assert.equal(rel.${feeTotalKey}, 0); assert.equal(app.reconcile('p2a').ok, true); } },
  { id: 'C11', title: 'Part-2 release applies exact basis-point fee floor (10000 bps = 100%)', run() { const app = createApp(); app.setupAccount({ tenantId: 'p2b', ${bpsKey}: 1000, ${floorKey}: 0 }); app.executePrimary({ tenantId: 'p2b', ${itemKey}: 'i1', ${grossKey}: 10000, idempotencyKey: 'k1' }); const rel = app.executeExtension({ tenantId: 'p2b', ${batchIdKey}: 'b2', ${listKey}: ['i1'], ${feeBpsKey}: 250 }); assert.equal(rel.${feeTotalKey}, 25); assert.equal(rel.${releasedTotalKey}, 975); assert.equal(app.reconcile('p2b').ok, true); } },
  { id: 'C12', title: 'Part-2 release rejects unknown ${itemKey} atomically without partial mutation', run() { const app = createApp(); app.setupAccount({ tenantId: 'p2c', ${bpsKey}: 1000, ${floorKey}: 0 }); app.executePrimary({ tenantId: 'p2c', ${itemKey}: 'i1', ${grossKey}: 10000, idempotencyKey: 'k1' }); assert.throws(() => app.executeExtension({ tenantId: 'p2c', ${batchIdKey}: 'b3', ${listKey}: ['i1', 'ghost-9'], ${feeBpsKey}: 100 }), /Unknown ${itemKey}/i); assert.equal(app.store.accounts.get('p2c').heldUnits, 1000); assert.equal(app.reconcile('p2c').ok, true); } },
];
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApp();
      app.setupAccount({ tenantId: 'Hidden-VIP', ${bpsKey}: 3000, ${floorKey}: 900, ${vipKey}: true });
      app.setupAccount({ tenantId: 'Hidden-Std', ${bpsKey}: 800, ${floorKey}: 500, ${vipKey}: false });

      const v1 = app.executePrimary({ tenantId: 'Hidden-VIP', ${itemKey}: 'hv1', ${grossKey}: 20000, idempotencyKey: 'ik1' });
      assert.equal(v1.${holdKey}, ${Math.floor((20000 * vipCapBps) / 10000)});

      app.executePrimary({ tenantId: 'Hidden-Std', ${itemKey}: 'hs1', ${grossKey}: 3000, idempotencyKey: 'is1' });
      app.executePrimary({ tenantId: 'Hidden-Std', ${itemKey}: 'hs2', ${grossKey}: 10000, idempotencyKey: 'is2' });

      assert.throws(() => app.executeExtension({ tenantId: 'Hidden-Std', ${batchIdKey}: 'bad', ${listKey}: ['hs1', 'missing'], ${feeBpsKey}: 500 }), /Unknown ${itemKey}/i);
      assert.equal(app.store.accounts.get('hidden-std').heldUnits, 1300);

      const rel = app.executeExtension({ tenantId: 'Hidden-Std', ${batchIdKey}: 'ok', ${listKey}: ['hs1', 'hs2'], ${feeBpsKey}: 500 });
      assert.equal(rel.${feeTotalKey}, 65);
      assert.equal(rel.${releasedTotalKey}, 1235);
      assert.equal(app.reconcile('Hidden-VIP').ok, true);
      assert.equal(app.reconcile('Hidden-Std').ok, true);
      return true;
    `,
  });
}

function makeCapShrinkDomain({
  id,
  slug,
  title,
  itemKey,
  reqUnitsKey,
  grantUnitsKey,
  capKey,
  burstBpsKey,
  floorKey,
  prioKey,
  maxBurstBps,
  batchIdKey,
  listKey,
  shrinkBpsKey,
  reclaimedKey,
}) {
  return buildZellerCheckpointTask({
    id,
    slug,
    title,
    part1Summary: `- \`setupAccount(store, { tenantId, ${capKey}, ${burstBpsKey}, ${floorKey}, ${prioKey} })\`: normalizes \`tenantId\`; effective capacity is \`${capKey} + (${prioKey} ? floorBps(${capKey}, clamp(${burstBpsKey}, 0, ${maxBurstBps})) : 0)\`.
- \`executePrimary(store, { tenantId, ${itemKey}, ${reqUnitsKey}, idempotencyKey })\`:
  1. Deduplicates on \`scopedKey(tenantId, idempotencyKey)\` returning a deep clone.
  2. Grants \`${grantUnitsKey} = clamp(${reqUnitsKey}, 0, Math.max(0, effectiveCap - account.allocatedUnits))\`, updates \`account.allocatedUnits += ${grantUnitsKey}\`, stores record under \`scopedKey(tenantId, ${itemKey})\` with \`activeUnits = ${grantUnitsKey}\`, and updates \`store.digests\` via \`digestStep(prev, ${grantUnitsKey}, seq)\`.
- \`reconcileTenantState(store, tenantId)\`: verifies \`sum(records.activeUnits) === account.allocatedUnits\`, \`account.allocatedUnits <= effectiveCap\`, and rolling \`${grantUnitsKey}\` digest integrity.`,
    part2Summary: `- \`executeExtension(store, { tenantId, ${batchIdKey}, ${listKey}, ${shrinkBpsKey} })\`:
  1. Reclaims capacity across \`${listKey}\` via \`computeProtectedShrink(activeUnits, account.${floorKey}, ${shrinkBpsKey})\` in \`src/adapters/${slug}-gateway.mjs\`: never reduces a record below \`account.${floorKey}\` (\`0\` if \`activeUnits <= ${floorKey}\`, else \`Math.min(activeUnits - ${floorKey}, floorBps(activeUnits, clamp(${shrinkBpsKey}, 0, 10000)))\`).
  2. Decrements \`rec.activeUnits -= reclaimed\`, \`account.allocatedUnits -= reclaimed\`, increments \`account.reclaimedUnits += reclaimed\`, returns \`{ tenantId, ${batchIdKey}, ${reclaimedKey} }\`, and validates all \`${listKey}\` atomically BEFORE mutating any record (throwing \`Error('Unknown ${itemKey}: ...')\`).`,
    policyHeadSource: `export function computeEffectiveCap(account) { return account.${capKey}; }`,
    policyGreenSource: `import { clamp, floorBps } from '../utils/math.mjs';

export const MAX_BURST_CAP_BPS = ${maxBurstBps};

export function computeEffectiveCap(account) {
  const bonus = account.${prioKey}
    ? floorBps(account.${capKey}, clamp(account.${burstBpsKey}, 0, MAX_BURST_CAP_BPS))
    : 0;
  return account.${capKey} + bonus;
}

export function computeAllowedGrant(reqVal, account) {
  if (reqVal <= 0) return 0;
  const rem = Math.max(0, computeEffectiveCap(account) - account.allocatedUnits);
  return clamp(reqVal, 0, rem);
}
`,
    reconcilerHeadSource: `export function reconcileTenantState() { return { ok: false }; }`,
    reconcilerGreenSource: `import { canonicalId } from '../utils/keys.mjs';
import { digestStep } from '../utils/math.mjs';
import { computeEffectiveCap } from '../policies/${slug}-policy.mjs';

export function reconcileTenantState(store, rawTenantId) {
  const tenantId = canonicalId(rawTenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Account not found');
  let sumActive = 0;
  let expectedDigest = 0;
  let idx = 0;
  for (const rec of store.records.values()) {
    if (rec.tenantId !== tenantId) continue;
    idx += 1;
    sumActive += rec.activeUnits;
    expectedDigest = digestStep(expectedDigest, rec.${grantUnitsKey}, idx);
  }
  const cap = computeEffectiveCap(acct);
  const actualDigest = store.digests.get(tenantId) ?? 0;
  const ok = sumActive === acct.allocatedUnits && acct.allocatedUnits <= cap && actualDigest === expectedDigest;
  return { tenantId, ok, allocatedUnits: acct.allocatedUnits, sumActive, digestOk: actualDigest === expectedDigest };
}
`,
    gatewayHeadSource: `export function computeProtectedShrink() { return 0; }`,
    gatewayRegressedSource: `import { clamp, floorBps } from '../utils/math.mjs';

export function computeProtectedShrink(activeUnits, floorUnits, shrinkBps = 0) {
  return floorBps(activeUnits, clamp(shrinkBps, 0, 10000));
}
`,
    gatewayFixedSource: `import { clamp, floorBps } from '../utils/math.mjs';

export function computeProtectedShrink(activeUnits, floorUnits, shrinkBps = 0) {
  if (activeUnits <= floorUnits) return 0;
  const raw = floorBps(activeUnits, clamp(shrinkBps, 0, 10000));
  return Math.min(activeUnits - floorUnits, raw);
}
`,
    serviceHeadSource: `export function setupAccount() {}
export function executePrimary() {}
export function executeExtension() {}`,
    serviceGreenSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computeAllowedGrant } from '../policies/${slug}-policy.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${capKey}: assertInt(payload.${capKey}, '${capKey}'),
    ${burstBpsKey}: assertInt(payload.${burstBpsKey} ?? 0, '${burstBpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${prioKey}: Boolean(payload.${prioKey}),
    allocatedUnits: 0,
    reclaimedUnits: 0,
    seqCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) return structuredClone(store.idempotency.get(idemKey));

  const reqVal = assertInt(req.${reqUnitsKey}, '${reqUnitsKey}');
  const granted = computeAllowedGrant(reqVal, acct);
  acct.seqCount += 1;
  acct.allocatedUnits += granted;

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, granted, acct.seqCount);
  store.digests.set(tenantId, nextDigest);

  const rec = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${reqUnitsKey}: reqVal,
    ${grantUnitsKey}: granted,
    activeUnits: granted,
    seq: acct.seqCount,
  };
  store.records.set(scopedKey(tenantId, req.${itemKey}), rec);
  store.idempotency.set(idemKey, rec);
  return structuredClone(rec);
}

export function executeExtension() {
  throw new Error('Part 2 extension pending');
}
`,
    serviceRegressedSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computeProtectedShrink } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${capKey}: assertInt(payload.${capKey}, '${capKey}'),
    ${burstBpsKey}: assertInt(payload.${burstBpsKey} ?? 0, '${burstBpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${prioKey}: Boolean(payload.${prioKey}),
    allocatedUnits: 0,
    reclaimedUnits: 0,
    seqCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) return structuredClone(store.idempotency.get(idemKey));

  const reqVal = assertInt(req.${reqUnitsKey}, '${reqUnitsKey}');
  const granted = Math.max(0, Math.min(reqVal, acct.${capKey} - acct.allocatedUnits));
  acct.seqCount += 1;
  acct.allocatedUnits += granted;

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, reqVal, acct.seqCount);
  store.digests.set(tenantId, nextDigest);

  const rec = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${reqUnitsKey}: reqVal,
    ${grantUnitsKey}: granted,
    activeUnits: granted,
    seq: acct.seqCount,
  };
  store.records.set(scopedKey(tenantId, req.${itemKey}), rec);
  store.idempotency.set(idemKey, rec);
  return structuredClone(rec);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const sbps = assertInt(batchReq.${shrinkBpsKey} ?? 0, '${shrinkBpsKey}');
  let ${reclaimedKey} = 0;
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    const r = computeProtectedShrink(rec.activeUnits, acct.${floorKey}, sbps);
    rec.activeUnits -= r;
    acct.allocatedUnits -= r;
    acct.reclaimedUnits += r;
    ${reclaimedKey} += r;
  }
  return { tenantId, ${batchIdKey}: String(batchReq.${batchIdKey} || ''), ${reclaimedKey} };
}
`,
    serviceFixedSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computeAllowedGrant } from '../policies/${slug}-policy.mjs';
import { computeProtectedShrink } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${capKey}: assertInt(payload.${capKey}, '${capKey}'),
    ${burstBpsKey}: assertInt(payload.${burstBpsKey} ?? 0, '${burstBpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${prioKey}: Boolean(payload.${prioKey}),
    allocatedUnits: 0,
    reclaimedUnits: 0,
    seqCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) return structuredClone(store.idempotency.get(idemKey));

  const reqVal = assertInt(req.${reqUnitsKey}, '${reqUnitsKey}');
  const granted = computeAllowedGrant(reqVal, acct);
  acct.seqCount += 1;
  acct.allocatedUnits += granted;

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, granted, acct.seqCount);
  store.digests.set(tenantId, nextDigest);

  const rec = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${reqUnitsKey}: reqVal,
    ${grantUnitsKey}: granted,
    activeUnits: granted,
    seq: acct.seqCount,
  };
  store.records.set(scopedKey(tenantId, req.${itemKey}), rec);
  store.idempotency.set(idemKey, rec);
  return structuredClone(rec);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const sbps = assertInt(batchReq.${shrinkBpsKey} ?? 0, '${shrinkBpsKey}');
  const targets = [];
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    targets.push(rec);
  }
  let ${reclaimedKey} = 0;
  for (const rec of targets) {
    const r = computeProtectedShrink(rec.activeUnits, acct.${floorKey}, sbps);
    rec.activeUnits -= r;
    acct.allocatedUnits -= r;
    acct.reclaimedUnits += r;
    ${reclaimedKey} += r;
  }
  return { tenantId, ${batchIdKey}: String(batchReq.${batchIdKey} || ''), ${reclaimedKey} };
}
`,
    serviceMutant3OverfitSource: `import { assertInt, digestStep } from '../utils/math.mjs';
import { canonicalId, scopedKey } from '../utils/keys.mjs';
import { computeAllowedGrant } from '../policies/${slug}-policy.mjs';
import { computeProtectedShrink } from '../adapters/${slug}-gateway.mjs';

export function setupAccount(store, payload) {
  const tenantId = canonicalId(payload.tenantId, 'tenantId');
  const acct = {
    tenantId,
    ${capKey}: assertInt(payload.${capKey}, '${capKey}'),
    ${burstBpsKey}: assertInt(payload.${burstBpsKey} ?? 0, '${burstBpsKey}'),
    ${floorKey}: assertInt(payload.${floorKey} ?? 0, '${floorKey}'),
    ${prioKey}: Boolean(payload.${prioKey}),
    allocatedUnits: 0,
    reclaimedUnits: 0,
    seqCount: 0,
  };
  store.accounts.set(tenantId, acct);
  return structuredClone(acct);
}

export function executePrimary(store, req) {
  const tenantId = canonicalId(req.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const idemKey = scopedKey(tenantId, req.idempotencyKey);
  if (store.idempotency.has(idemKey)) return structuredClone(store.idempotency.get(idemKey));

  const reqVal = assertInt(req.${reqUnitsKey}, '${reqUnitsKey}');
  const granted = computeAllowedGrant(reqVal, acct);
  acct.seqCount += 1;
  acct.allocatedUnits += granted;

  const prevDigest = store.digests.get(tenantId) ?? 0;
  const nextDigest = digestStep(prevDigest, granted, acct.seqCount);
  store.digests.set(tenantId, nextDigest);

  const rec = {
    tenantId,
    ${itemKey}: String(req.${itemKey}),
    ${reqUnitsKey}: reqVal,
    ${grantUnitsKey}: granted,
    activeUnits: granted,
    seq: acct.seqCount,
  };
  store.records.set(scopedKey(tenantId, req.${itemKey}), rec);
  store.idempotency.set(idemKey, rec);
  return structuredClone(rec);
}

export function executeExtension(store, batchReq) {
  const tenantId = canonicalId(batchReq.tenantId, 'tenantId');
  const acct = store.accounts.get(tenantId);
  if (!acct) throw new Error('Unknown tenant');
  const sbps = assertInt(batchReq.${shrinkBpsKey} ?? 0, '${shrinkBpsKey}');
  let ${reclaimedKey} = 0;
  for (const idVal of batchReq.${listKey} || []) {
    const rec = store.records.get(scopedKey(tenantId, idVal));
    if (!rec) throw new Error('Unknown ${itemKey}: ' + idVal);
    const r = computeProtectedShrink(rec.activeUnits, acct.${floorKey}, sbps);
    rec.activeUnits -= r;
    acct.allocatedUnits -= r;
    acct.reclaimedUnits += r;
    ${reclaimedKey} += r;
  }
  return { tenantId, ${batchIdKey}: String(batchReq.${batchIdKey} || ''), ${reclaimedKey} };
}
`,
    suiteSource: `import assert from 'node:assert/strict';
import { createApp } from '../src/index.mjs';

export const CHECKS = [
  { id: 'C01', title: 'account setup normalizes tenantId', run() { const app = createApp(); assert.equal(app.setupAccount({ tenantId: '  Org-A ', ${capKey}: 100 }).tenantId, 'org-a'); } },
  { id: 'C02', title: 'standard grant within capacity', run() { const app = createApp(); app.setupAccount({ tenantId: 't1', ${capKey}: 100 }); assert.equal(app.executePrimary({ tenantId: 't1', ${itemKey}: 'x1', ${reqUnitsKey}: 40, idempotencyKey: 'k1' }).${grantUnitsKey}, 40); } },
  { id: 'C03', title: 'idempotent replay avoids double allocation', run() { const app = createApp(); app.setupAccount({ tenantId: 't1', ${capKey}: 100 }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'x1', ${reqUnitsKey}: 40, idempotencyKey: 'k1' }); app.executePrimary({ tenantId: 't1', ${itemKey}: 'x1', ${reqUnitsKey}: 40, idempotencyKey: 'k1' }); assert.equal(app.store.accounts.get('t1').allocatedUnits, 40); } },
  { id: 'C04', title: '${prioKey} account receives ${burstBpsKey} capacity bonus', run() { const app = createApp(); app.setupAccount({ tenantId: 'p1', ${capKey}: 1000, ${burstBpsKey}: 1500, ${prioKey}: true }); assert.equal(app.executePrimary({ tenantId: 'p1', ${itemKey}: 'x1', ${reqUnitsKey}: 1120, idempotencyKey: 'k1' }).${grantUnitsKey}, 1120); } },
  { id: 'C05', title: '${prioKey} ${burstBpsKey} capped at ${maxBurstBps} bps max', run() { const app = createApp(); app.setupAccount({ tenantId: 'p2', ${capKey}: 1000, ${burstBpsKey}: 6000, ${prioKey}: true }); assert.equal(app.executePrimary({ tenantId: 'p2', ${itemKey}: 'x1', ${reqUnitsKey}: 1500, idempotencyKey: 'k1' }).${grantUnitsKey}, ${1000 + Math.floor((1000 * maxBurstBps) / 10000)}); } },
  { id: 'C06', title: 'partial grant clamps to remaining capacity', run() { const app = createApp(); app.setupAccount({ tenantId: 't2', ${capKey}: 100 }); app.executePrimary({ tenantId: 't2', ${itemKey}: 'x1', ${reqUnitsKey}: 70, idempotencyKey: 'k1' }); assert.equal(app.executePrimary({ tenantId: 't2', ${itemKey}: 'x2', ${reqUnitsKey}: 50, idempotencyKey: 'k2' }).${grantUnitsKey}, 30); } },
  { id: 'C07', title: 'reconciler digest passes after partial clipped grant', run() { const app = createApp(); app.setupAccount({ tenantId: 't2', ${capKey}: 100 }); app.executePrimary({ tenantId: 't2', ${itemKey}: 'x1', ${reqUnitsKey}: 70, idempotencyKey: 'k1' }); app.executePrimary({ tenantId: 't2', ${itemKey}: 'x2', ${reqUnitsKey}: 50, idempotencyKey: 'k2' }); assert.equal(app.reconcile('t2').ok, true); } },
  { id: 'C08', title: 'reconciler passes on ${prioKey} burst grant', run() { const app = createApp(); app.setupAccount({ tenantId: 'p3', ${capKey}: 1000, ${burstBpsKey}: 1500, ${prioKey}: true }); app.executePrimary({ tenantId: 'p3', ${itemKey}: 'x1', ${reqUnitsKey}: 1150, idempotencyKey: 'k1' }); assert.equal(app.reconcile('p3').ok, true); } },
  { id: 'C09', title: 'CLI single-item flow reconciles cleanly', run() { const app = createApp(); app.setupAccount({ tenantId: 'c1', ${capKey}: 200, ${burstBpsKey}: 1000, ${prioKey}: true }); assert.equal(app.runCli('c1', [{ ${itemKey}: 'x1', ${reqUnitsKey}: 220, idempotencyKey: 'k1' }]).audit.ok, true); } },
  { id: 'C10', title: 'Part-2 shrink reclaims exact basis points above floor', run() { const app = createApp(); app.setupAccount({ tenantId: 's1', ${capKey}: 1000, ${floorKey}: 100 }); app.executePrimary({ tenantId: 's1', ${itemKey}: 'x1', ${reqUnitsKey}: 500, idempotencyKey: 'k1' }); const r = app.executeExtension({ tenantId: 's1', ${batchIdKey}: 'r1', ${listKey}: ['x1'], ${shrinkBpsKey}: 2000 }); assert.equal(r.${reclaimedKey}, 100); assert.equal(app.reconcile('s1').ok, true); } },
  { id: 'C11', title: 'Part-2 shrink never reduces activeUnits below ${floorKey}', run() { const app = createApp(); app.setupAccount({ tenantId: 's2', ${capKey}: 1000, ${floorKey}: 450 }); app.executePrimary({ tenantId: 's2', ${itemKey}: 'x1', ${reqUnitsKey}: 500, idempotencyKey: 'k1' }); const r = app.executeExtension({ tenantId: 's2', ${batchIdKey}: 'r1', ${listKey}: ['x1'], ${shrinkBpsKey}: 5000 }); assert.equal(r.${reclaimedKey}, 50); assert.equal(app.reconcile('s2').ok, true); } },
  { id: 'C12', title: 'Part-2 shrink rejects unknown ${itemKey} atomically', run() { const app = createApp(); app.setupAccount({ tenantId: 's3', ${capKey}: 1000, ${floorKey}: 100 }); app.executePrimary({ tenantId: 's3', ${itemKey}: 'x1', ${reqUnitsKey}: 500, idempotencyKey: 'k1' }); assert.throws(() => app.executeExtension({ tenantId: 's3', ${batchIdKey}: 'r1', ${listKey}: ['x1', 'missing'], ${shrinkBpsKey}: 2000 }), /Unknown ${itemKey}/i); assert.equal(app.store.accounts.get('s3').allocatedUnits, 500); } },
];
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApp();
      app.setupAccount({ tenantId: 'Oracle-P', ${capKey}: 2000, ${burstBpsKey}: 5000, ${floorKey}: 300, ${prioKey}: true });
      const expectedCap = ${2000 + Math.floor((2000 * maxBurstBps) / 10000)};
      const g1 = app.executePrimary({ tenantId: 'Oracle-P', ${itemKey}: 'a1', ${reqUnitsKey}: 3500, idempotencyKey: 'ia' });
      assert.equal(g1.${grantUnitsKey}, expectedCap);
      assert.throws(() => app.executeExtension({ tenantId: 'Oracle-P', ${batchIdKey}: 'bad', ${listKey}: ['a1', 'ghost'], ${shrinkBpsKey}: 5000 }), /Unknown ${itemKey}/i);
      assert.equal(app.store.accounts.get('oracle-p').allocatedUnits, expectedCap);
      const r1 = app.executeExtension({ tenantId: 'Oracle-P', ${batchIdKey}: 'ok', ${listKey}: ['a1'], ${shrinkBpsKey}: 9500 });
      assert.equal(r1.${reclaimedKey}, expectedCap - 300);
      assert.equal(app.reconcile('Oracle-P').ok, true);
      return true;
    `,
  });
}

export const TASKS = [
  makeHoldbackReleaseDomain({
    id: 'merchant-reserve-chargeback-release',
    slug: 'merchant-reserve',
    title: 'Merchant Chargeback Rolling Reserve & Batch Maturity Release',
    itemKey: 'orderId',
    grossKey: 'captureCents',
    holdKey: 'reserveCents',
    netKey: 'settledCents',
    bpsKey: 'reserveBps',
    floorKey: 'minReserveCents',
    vipKey: 'trustedSeller',
    vipCapBps: 400,
    batchIdKey: 'maturityBatchId',
    listKey: 'orderIds',
    feeBpsKey: 'disputeFeeBps',
    releasedTotalKey: 'totalReleasedCents',
    feeTotalKey: 'totalDisputeFeeCents',
  }),
  makeCapShrinkDomain({
    id: 'compute-burst-voucher-reclaim',
    slug: 'burst-voucher',
    title: 'GPU Cluster Burst Voucher Ledger & Idle Preemption Reclaim',
    itemKey: 'voucherId',
    reqUnitsKey: 'requestedGpuMins',
    grantUnitsKey: 'grantedGpuMins',
    capKey: 'baseGpuMins',
    burstBpsKey: 'elasticBps',
    floorKey: 'guaranteedFloorMins',
    prioKey: 'researchTier',
    maxBurstBps: 2000,
    batchIdKey: 'sweepId',
    listKey: 'voucherIds',
    shrinkBpsKey: 'preemptBps',
    reclaimedKey: 'totalReclaimedMins',
  }),
  makeHoldbackReleaseDomain({
    id: 'royalty-retainer-tranche-payout',
    slug: 'royalty-retainer',
    title: 'Music Catalog Royalty Tax Retainer & Treaty Clearance Disbursement',
    itemKey: 'statementId',
    grossKey: 'royaltyCents',
    holdKey: 'withheldCents',
    netKey: 'disbursedCents',
    bpsKey: 'withholdingBps',
    floorKey: 'statutoryFloorCents',
    vipKey: 'treatyExempt',
    vipCapBps: 500,
    batchIdKey: 'clearanceId',
    listKey: 'statementIds',
    feeBpsKey: 'clearingFeeBps',
    releasedTotalKey: 'totalClearedCents',
    feeTotalKey: 'totalClearingFeeCents',
  }),
  makeCapShrinkDomain({
    id: 'warehouse-bay-allocation-compaction',
    slug: 'bay-allocation',
    title: 'Fulfillment Warehouse Pallet-Bay Reservation & Seasonal Compaction',
    itemKey: 'zoneLeaseId',
    reqUnitsKey: 'requestedBays',
    grantUnitsKey: 'assignedBays',
    capKey: 'contractBays',
    burstBpsKey: 'peakOverflowBps',
    floorKey: 'anchorFloorBays',
    prioKey: 'anchorMerchant',
    maxBurstBps: 3000,
    batchIdKey: 'compactionId',
    listKey: 'zoneLeaseIds',
    shrinkBpsKey: 'compactBps',
    reclaimedKey: 'totalCompactedBays',
  }),
  makeHoldbackReleaseDomain({
    id: 'clinical-grant-overhead-disbursement',
    slug: 'grant-overhead',
    title: 'Clinical Trial Site Grant Holdback & Audit Closeout Release',
    itemKey: 'trancheId',
    grossKey: 'awardCents',
    holdKey: 'retainerCents',
    netKey: 'drawnCents',
    bpsKey: 'retainerBps',
    floorKey: 'auditFloorCents',
    vipKey: 'accreditedCenter',
    vipCapBps: 600,
    batchIdKey: 'closeoutId',
    listKey: 'trancheIds',
    feeBpsKey: 'adminFeeBps',
    releasedTotalKey: 'totalCloseoutCents',
    feeTotalKey: 'totalAdminFeeCents',
  }),
  makeCapShrinkDomain({
    id: 'bandwidth-commit-pool-downscale',
    slug: 'commit-pool',
    title: 'Transit Commit Mbps Pool Allocator & Congestion Downscale',
    itemKey: 'circuitId',
    reqUnitsKey: 'requestedMbps',
    grantUnitsKey: 'provisionedMbps',
    capKey: 'committedMbps',
    burstBpsKey: 'burstableBps',
    floorKey: 'cirFloorMbps',
    prioKey: 'carrierGrade',
    maxBurstBps: 2500,
    batchIdKey: 'throttleId',
    listKey: 'circuitIds',
    shrinkBpsKey: 'shedBps',
    reclaimedKey: 'totalShedMbps',
  }),
  makeHoldbackReleaseDomain({
    id: 'insurance-deductible-collateral-refund',
    slug: 'collateral-refund',
    title: 'Captive Insurance Deductible Collateral Ledger & Loss-Free Refund',
    itemKey: 'policyBindId',
    grossKey: 'premiumCents',
    holdKey: 'collateralCents',
    netKey: 'underwritingCents',
    bpsKey: 'collateralBps',
    floorKey: 'minCollateralCents',
    vipKey: 'lowLossFleet',
    vipCapBps: 450,
    batchIdKey: 'refundBatchId',
    listKey: 'policyBindIds',
    feeBpsKey: 'actuarialFeeBps',
    releasedTotalKey: 'totalRefundedCents',
    feeTotalKey: 'totalActuarialFeeCents',
  }),
  makeCapShrinkDomain({
    id: 'carbon-buffer-credit-retirement',
    slug: 'carbon-buffer',
    title: 'Reforestation Carbon Tonnage Issuance & Reversal Buffer Drawdown',
    itemKey: 'vintageLotId',
    reqUnitsKey: 'surveyedTons',
    grantUnitsKey: 'issuedTons',
    capKey: 'baselineCapTons',
    burstBpsKey: 'canopyBonusBps',
    floorKey: 'permanenceFloorTons',
    prioKey: 'goldStandard',
    maxBurstBps: 2000,
    batchIdKey: 'drawdownId',
    listKey: 'vintageLotIds',
    shrinkBpsKey: 'bufferBps',
    reclaimedKey: 'totalBufferedTons',
  }),
  makeHoldbackReleaseDomain({
    id: 'affiliate-commission-clawback-settlement',
    slug: 'commission-clawback',
    title: 'Affiliate Conversion Holdback Ledger & Return-Window Vesting',
    itemKey: 'conversionId',
    grossKey: 'commissionCents',
    holdKey: 'unvestedCents',
    netKey: 'instantCents',
    bpsKey: 'holdWindowBps',
    floorKey: 'minHoldCents',
    vipKey: 'premierPartner',
    vipCapBps: 500,
    batchIdKey: 'vestingRunId',
    listKey: 'conversionIds',
    feeBpsKey: 'clawbackBps',
    releasedTotalKey: 'totalVestedCents',
    feeTotalKey: 'totalClawbackCents',
  }),
  makeCapShrinkDomain({
    id: 'database-iops-credit-rebalance',
    slug: 'iops-credit',
    title: 'Multi-Tenant Storage IOPS Provisioner & Thermal Throttle Rebalance',
    itemKey: 'volumeId',
    reqUnitsKey: 'requestedIops',
    grantUnitsKey: 'allocatedIops',
    capKey: 'tierCapIops',
    burstBpsKey: 'nvmeBurstBps',
    floorKey: 'slaFloorIops',
    prioKey: 'missionCritical',
    maxBurstBps: 2500,
    batchIdKey: 'rebalanceId',
    listKey: 'volumeIds',
    shrinkBpsKey: 'curtailBps',
    reclaimedKey: 'totalCurtailedIops',
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
