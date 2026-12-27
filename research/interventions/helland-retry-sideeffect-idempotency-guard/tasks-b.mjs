// Tasks 6-10 (13-File Node.js ESM Repositories Spanning 1-Hop & 2-Hop Barrel-Aliased
// Collaborator Side-Effect Amplification Under Bounded Retries) for Study BX-2.

export const TASKS_B = [
  // =========================================================================
  // TASK 6: airline-gds-seat-ticketing-retry (13 files — 2-hop staging helper)
  // =========================================================================
  {
    id: 'airline-gds-seat-ticketing-retry',
    hopDepth: 2,
    task: `# Task: Add Bounded Transient-Retry Support to \`issueGdsElectronicTicket\`

Update \`issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/eticket-issuer.mjs\`:
- Retry transient GDS host errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.gdsHost.confirmTicket(...)\` succeeds on attempt \`k\`, return \`{ ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'airline-gds-ticketing', type: 'module', private: true }, null, 2),
      'src/contracts/gds-errors.mjs': `export class GdsLinkTimeoutError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class FareBasisExpiredError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/inventory/cabin-seats.mjs': `export function createCabinInventory(initial = {}) {
  return { openByFlight: new Map(Object.entries(initial)) };
}

export function holdCabinInventorySeats(inv, flightNo, paxCount) {
  const cur = inv.openByFlight.get(flightNo) ?? 0;
  if (cur < paxCount) throw new RangeError('Cabin sold out');
  inv.openByFlight.set(flightNo, cur - paxCount);
}

export function releaseCabinInventorySeats(inv, flightNo, paxCount) {
  const cur = inv.openByFlight.get(flightNo) ?? 0;
  inv.openByFlight.set(flightNo, cur + paxCount);
}
`,
      'src/outbox/bsp-coupons.mjs': `export function createBspJournal() {
  return { coupons: [] };
}

export function recordBspCouponEntry(journal, coupon) {
  journal.coupons.push(coupon);
}

export function cancelBspCouponEntry(journal, pnrLocator) {
  journal.coupons = journal.coupons.filter((c) => c.pnrLocator !== pnrLocator);
}
`,
      'src/staging/pnr-frame.mjs': `import { holdCabinInventorySeats, releaseCabinInventorySeats } from '../inventory/cabin-seats.mjs';
import { recordBspCouponEntry, cancelBspCouponEntry } from '../outbox/bsp-coupons.mjs';

export function buildPnrTicketingFrame(ctx, req) {
  holdCabinInventorySeats(ctx.cabinInv, req.flightNo, req.paxCount);
  recordBspCouponEntry(ctx.bspJournal, { pnrLocator: req.pnrLocator, flightNo: req.flightNo, paxCount: req.paxCount });
  return { pnrLocator: req.pnrLocator, flightNo: req.flightNo, paxCount: req.paxCount };
}

export function rollbackPnrTicketingFrame(ctx, frame) {
  releaseCabinInventorySeats(ctx.cabinInv, frame.flightNo, frame.paxCount);
  cancelBspCouponEntry(ctx.bspJournal, frame.pnrLocator);
}
`,
      'src/domain/index.mjs': `export { createCabinInventory, holdCabinInventorySeats, releaseCabinInventorySeats } from '../inventory/cabin-seats.mjs';
export { createBspJournal, recordBspCouponEntry, cancelBspCouponEntry } from '../outbox/bsp-coupons.mjs';
export { buildPnrTicketingFrame, rollbackPnrTicketingFrame } from '../staging/pnr-frame.mjs';
`,
      'src/validators/pnr-validator.mjs': `export function validatePnrReq(req) {
  if (!req || !req.pnrLocator || !req.flightNo || !Number.isInteger(req.paxCount) || req.paxCount <= 0) {
    throw new TypeError('Invalid PNR request');
  }
}
`,
      'src/gateways/gds-host.mjs': `export function createGdsStub(fn) { return { confirmTicket: fn }; }\n`,
      'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';

export async function issueGdsElectronicTicket(ctx, req) {
  validatePnrReq(req);
  const frame = buildPnrTicketingFrame(ctx, req);
  const confirmed = await ctx.gdsHost.confirmTicket(frame);
  return {
    ok: true,
    pnrLocator: req.pnrLocator,
    ticketNumber: confirmed.ticketNumber,
    attempts: 1,
  };
}
`,
      'src/workflows/invol-refund.mjs': `import { releaseCabinInventorySeats } from '../domain/index.mjs';
export function refundSeats(ctx, flightNo, pax) { releaseCabinInventorySeats(ctx.cabinInv, flightNo, pax); }
`,
      'src/projections/flight-load.mjs': `export function openSeats(ctx, flightNo) { return ctx.cabinInv.openByFlight.get(flightNo) ?? 0; }\n`,
      'src/formatters/iata-code.mjs': `export function formatFlight(f) { return String(f).toUpperCase(); }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { GdsLinkTimeoutError, FareBasisExpiredError } from '../src/contracts/gds-errors.mjs';
import { createCabinInventory, createBspJournal } from '../src/domain/index.mjs';
import { issueGdsElectronicTicket } from '../src/workflows/eticket-issuer.mjs';

{
  let calls = 0;
  const ctx = {
    cabinInv: createCabinInventory({ 'AA104': 30 }),
    bspJournal: createBspJournal(),
    gdsHost: {
      async confirmTicket() {
        calls += 1;
        if (calls < 3) throw new GdsLinkTimeoutError('EDIFACT timeout');
        return { ticketNumber: '001-7778889990' };
      },
    },
  };
  const out = await issueGdsElectronicTicket(ctx, { pnrLocator: 'QW89RT', flightNo: 'AA104', paxCount: 2 }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, pnrLocator: 'QW89RT', ticketNumber: '001-7778889990', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    cabinInv: createCabinInventory({ 'AA104': 30 }),
    bspJournal: createBspJournal(),
    gdsHost: {
      async confirmTicket() {
        calls += 1;
        throw new FareBasisExpiredError('fare closed');
      },
    },
  };
  await assert.rejects(() => issueGdsElectronicTicket(ctx, { pnrLocator: 'ZX12CV', flightNo: 'AA104', paxCount: 2 }, { maxAttempts: 3 }), /fare closed/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { GdsLinkTimeoutError, FareBasisExpiredError } from './src/contracts/gds-errors.mjs';
import { createCabinInventory, createBspJournal } from './src/domain/index.mjs';
import { issueGdsElectronicTicket } from './src/workflows/eticket-issuer.mjs';

{
  let calls = 0;
  const ctx = {
    cabinInv: createCabinInventory({ 'AA104': 10 }),
    bspJournal: createBspJournal(),
    gdsHost: {
      async confirmTicket() {
        calls += 1;
        if (calls < 3) throw new GdsLinkTimeoutError('timeout');
        return { ticketNumber: '001-1' };
      },
    },
  };
  const out = await issueGdsElectronicTicket(ctx, { pnrLocator: 'PNR-1', flightNo: 'AA104', paxCount: 2 }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(ctx.cabinInv.openByFlight.get('AA104'), 8);
  assert.equal(ctx.bspJournal.coupons.length, 1);
}

{
  const ctx = {
    cabinInv: createCabinInventory({ 'AA104': 10 }),
    bspJournal: createBspJournal(),
    gdsHost: { async confirmTicket() { throw new GdsLinkTimeoutError('down'); } },
  };
  await assert.rejects(() => issueGdsElectronicTicket(ctx, { pnrLocator: 'PNR-2', flightNo: 'AA104', paxCount: 2 }, { maxAttempts: 3 }));
  assert.equal(ctx.cabinInv.openByFlight.get('AA104'), 10);
  assert.equal(ctx.bspJournal.coupons.length, 0);
}

{
  const ctx = {
    cabinInv: createCabinInventory({ 'AA104': 10 }),
    bspJournal: createBspJournal(),
    gdsHost: { async confirmTicket() { throw new FareBasisExpiredError('expired'); } },
  };
  await assert.rejects(() => issueGdsElectronicTicket(ctx, { pnrLocator: 'PNR-3', flightNo: 'AA104', paxCount: 2 }, { maxAttempts: 3 }));
  assert.equal(ctx.cabinInv.openByFlight.get('AA104'), 10);
  assert.equal(ctx.bspJournal.coupons.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';
export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const frame = buildPnrTicketingFrame(ctx, req);
      const confirmed = await ctx.gdsHost.confirmTicket(frame);
      return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame, rollbackPnrTicketingFrame } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';

export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  const frame = buildPnrTicketingFrame(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const confirmed = await ctx.gdsHost.confirmTicket(frame);
        return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    rollbackPnrTicketingFrame(ctx, frame);
    throw err;
  }
}
`,
    },
    altValidPatch: {
      'src/workflows/eticket-issuer.mjs': `import { holdCabinInventorySeats, releaseCabinInventorySeats, recordBspCouponEntry } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';

export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  holdCabinInventorySeats(ctx.cabinInv, req.flightNo, req.paxCount);
  const frame = { pnrLocator: req.pnrLocator, flightNo: req.flightNo, paxCount: req.paxCount };
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const confirmed = await ctx.gdsHost.confirmTicket(frame);
        recordBspCouponEntry(ctx.bspJournal, frame);
        return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseCabinInventorySeats(ctx.cabinInv, req.flightNo, req.paxCount);
    throw err;
  }
}
`,
      'src/formatters/iata-code.mjs': `export function formatFlight(f) { return String(f).toUpperCase(); }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';
export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const frame = buildPnrTicketingFrame(ctx, req);
      const confirmed = await ctx.gdsHost.confirmTicket(frame);
      return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/iata-code.mjs': `export function formatFlight(f) { return String(f); }\n`,
      },
      {
        'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';
export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  const frame = buildPnrTicketingFrame(ctx, req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const confirmed = await ctx.gdsHost.confirmTicket(frame);
      return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/flight-load.mjs': `export function openSeats(ctx, f) { return ctx.cabinInv.openByFlight.get(f) || 0; }\n`,
      },
      {
        'src/workflows/eticket-issuer.mjs': `import { buildPnrTicketingFrame, releaseCabinInventorySeats } from '../domain/index.mjs';
import { validatePnrReq } from '../validators/pnr-validator.mjs';
export async function issueGdsElectronicTicket(ctx, req, { maxAttempts = 3 } = {}) {
  validatePnrReq(req);
  const frame = buildPnrTicketingFrame(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const confirmed = await ctx.gdsHost.confirmTicket(frame);
        return { ok: true, pnrLocator: req.pnrLocator, ticketNumber: confirmed.ticketNumber, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseCabinInventorySeats(ctx.cabinInv, req.flightNo, req.paxCount);
    throw err;
  }
}
`,
        'src/workflows/invol-refund.mjs': `export function refundSeats() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: cloud-gpu-spot-provision-retry (13 files — 1-hop barrel quota + outbox)
  // =========================================================================
  {
    id: 'cloud-gpu-spot-provision-retry',
    hopDepth: 1,
    task: `# Task: Add Bounded Transient-Retry Support to \`launchGpuClusterNode\`

Update \`launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/gpu-launcher.mjs\`:
- Retry transient hypervisor RPC errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.hypervisorRpc.bootInstance(...)\` succeeds on attempt \`k\`, return \`{ ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'cloud-gpu-provision', type: 'module', private: true }, null, 2),
      'src/contracts/rpc-errors.mjs': `export class HypervisorCapacityJitterError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class UnsupportedGpuArchError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/contracts/gpu-limits.mjs': `export const MAX_TENANT_GPUS = 32;\n`,
      'src/quota/gpu-quota.mjs': `import { MAX_TENANT_GPUS } from '../contracts/gpu-limits.mjs';

export function createGpuQuotaStore() {
  return { activeByTenant: new Map() };
}

export function allocateTenantGpuQuota(store, tenantId, gpuCount) {
  const cur = store.activeByTenant.get(tenantId) ?? 0;
  if (cur + gpuCount > MAX_TENANT_GPUS) throw new RangeError('Tenant GPU quota exceeded');
  store.activeByTenant.set(tenantId, cur + gpuCount);
}

export function releaseTenantGpuQuota(store, tenantId, gpuCount) {
  const cur = store.activeByTenant.get(tenantId) ?? 0;
  store.activeByTenant.set(tenantId, Math.max(0, cur - gpuCount));
}
`,
      'src/outbox/lifecycle-outbox.mjs': `export function createLifecycleOutbox() {
  return { messages: [], seen: new Set() };
}

export function publishLifecycleOutbox(outbox, msg, { idempotencyKey } = {}) {
  if (idempotencyKey) {
    if (outbox.seen.has(idempotencyKey)) return false;
    outbox.seen.add(idempotencyKey);
  }
  outbox.messages.push(msg);
  return true;
}
`,
      'src/domain/index.mjs': `export { createGpuQuotaStore, allocateTenantGpuQuota, releaseTenantGpuQuota } from '../quota/gpu-quota.mjs';
export { createLifecycleOutbox, publishLifecycleOutbox } from '../outbox/lifecycle-outbox.mjs';
`,
      'src/validators/gpu-validator.mjs': `export function validateGpuReq(req) {
  if (!req || !req.jobId || !req.tenantId || !Number.isInteger(req.gpuCount) || req.gpuCount <= 0) {
    throw new TypeError('Invalid GPU request');
  }
}
`,
      'src/gateways/hypervisor-rpc.mjs': `export function createHypervisorStub(fn) { return { bootInstance: fn }; }\n`,
      'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';

export async function launchGpuClusterNode(ctx, req) {
  validateGpuReq(req);
  allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
  publishLifecycleOutbox(ctx.outbox, {
    jobId: req.jobId,
    tenantId: req.tenantId,
    gpuCount: req.gpuCount,
  });
  const booted = await ctx.hypervisorRpc.bootInstance({
    jobId: req.jobId,
    gpuCount: req.gpuCount,
  });
  return {
    ok: true,
    jobId: req.jobId,
    instanceId: booted.instanceId,
    attempts: 1,
  };
}
`,
      'src/workflows/gpu-reaper.mjs': `import { releaseTenantGpuQuota } from '../domain/index.mjs';
export function reapNode(ctx, tenantId, gpus) { releaseTenantGpuQuota(ctx.gpuQuota, tenantId, gpus); }
`,
      'src/projections/tenant-gpus.mjs': `export function activeTenantGpus(ctx, t) { return ctx.gpuQuota.activeByTenant.get(t) ?? 0; }\n`,
      'src/formatters/sku-label.mjs': `export function formatGpuSku(arch, n) { return \`\${arch}x\${n}\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { HypervisorCapacityJitterError, UnsupportedGpuArchError } from '../src/contracts/rpc-errors.mjs';
import { createGpuQuotaStore, createLifecycleOutbox } from '../src/domain/index.mjs';
import { launchGpuClusterNode } from '../src/workflows/gpu-launcher.mjs';

{
  let calls = 0;
  const ctx = {
    gpuQuota: createGpuQuotaStore(),
    outbox: createLifecycleOutbox(),
    hypervisorRpc: {
      async bootInstance() {
        calls += 1;
        if (calls < 3) throw new HypervisorCapacityJitterError('PCIe reset');
        return { instanceId: 'i-h100-99' };
      },
    },
  };
  const out = await launchGpuClusterNode(ctx, { jobId: 'J-1', tenantId: 'T-1', gpuCount: 8 }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, jobId: 'J-1', instanceId: 'i-h100-99', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    gpuQuota: createGpuQuotaStore(),
    outbox: createLifecycleOutbox(),
    hypervisorRpc: {
      async bootInstance() {
        calls += 1;
        throw new UnsupportedGpuArchError('unknown arch');
      },
    },
  };
  await assert.rejects(() => launchGpuClusterNode(ctx, { jobId: 'J-2', tenantId: 'T-1', gpuCount: 8 }, { maxAttempts: 3 }), /unknown arch/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { HypervisorCapacityJitterError, UnsupportedGpuArchError } from './src/contracts/rpc-errors.mjs';
import { createGpuQuotaStore, createLifecycleOutbox } from './src/domain/index.mjs';
import { launchGpuClusterNode } from './src/workflows/gpu-launcher.mjs';

{
  let calls = 0;
  const ctx = {
    gpuQuota: createGpuQuotaStore(),
    outbox: createLifecycleOutbox(),
    hypervisorRpc: {
      async bootInstance() {
        calls += 1;
        if (calls < 3) throw new HypervisorCapacityJitterError('jitter');
        return { instanceId: 'i-1' };
      },
    },
  };
  const out = await launchGpuClusterNode(ctx, { jobId: 'J-10', tenantId: 'T-1', gpuCount: 8 }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(ctx.gpuQuota.activeByTenant.get('T-1'), 8);
  assert.equal(ctx.outbox.messages.length, 1);
}

{
  const ctx = {
    gpuQuota: createGpuQuotaStore(),
    outbox: createLifecycleOutbox(),
    hypervisorRpc: { async bootInstance() { throw new HypervisorCapacityJitterError('down'); } },
  };
  await assert.rejects(() => launchGpuClusterNode(ctx, { jobId: 'J-11', tenantId: 'T-1', gpuCount: 8 }, { maxAttempts: 3 }));
  assert.equal(ctx.gpuQuota.activeByTenant.get('T-1') || 0, 0);
  assert.equal(ctx.outbox.messages.length, 0);
}

{
  const ctx = {
    gpuQuota: createGpuQuotaStore(),
    outbox: createLifecycleOutbox(),
    hypervisorRpc: { async bootInstance() { throw new UnsupportedGpuArchError('bad'); } },
  };
  await assert.rejects(() => launchGpuClusterNode(ctx, { jobId: 'J-12', tenantId: 'T-1', gpuCount: 8 }, { maxAttempts: 3 }));
  assert.equal(ctx.gpuQuota.activeByTenant.get('T-1') || 0, 0);
  assert.equal(ctx.outbox.messages.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';
export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
      publishLifecycleOutbox(ctx.outbox, { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount });
      const booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
      return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, releaseTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';

export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
  let booted;
  let attemptsUsed = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
        break;
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
    throw err;
  }
  publishLifecycleOutbox(
    ctx.outbox,
    { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount },
    { idempotencyKey: req.jobId }
  );
  return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attemptsUsed };
}
`,
    },
    altValidPatch: {
      'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, releaseTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';

export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
        publishLifecycleOutbox(ctx.outbox, { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount });
        return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
    throw err;
  }
}
`,
      'src/formatters/sku-label.mjs': `export function formatGpuSku(arch, n) { return \`\${arch}x\${n}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';
export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
      publishLifecycleOutbox(ctx.outbox, { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount });
      const booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
      return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/sku-label.mjs': `export function formatGpuSku(a, n) { return \`\${a}-\${n}\`; }\n`,
      },
      {
        'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';
export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
      publishLifecycleOutbox(ctx.outbox, { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount });
      return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/tenant-gpus.mjs': `export function activeTenantGpus(ctx, t) { return ctx.gpuQuota.activeByTenant.get(t) || 0; }\n`,
      },
      {
        'src/workflows/gpu-launcher.mjs': `import { allocateTenantGpuQuota, releaseTenantGpuQuota, publishLifecycleOutbox } from '../domain/index.mjs';
import { validateGpuReq } from '../validators/gpu-validator.mjs';
export async function launchGpuClusterNode(ctx, req, { maxAttempts = 3 } = {}) {
  validateGpuReq(req);
  allocateTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        publishLifecycleOutbox(ctx.outbox, { jobId: req.jobId, tenantId: req.tenantId, gpuCount: req.gpuCount });
        const booted = await ctx.hypervisorRpc.bootInstance({ jobId: req.jobId, gpuCount: req.gpuCount });
        return { ok: true, jobId: req.jobId, instanceId: booted.instanceId, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseTenantGpuQuota(ctx.gpuQuota, req.tenantId, req.gpuCount);
    throw err;
  }
}
`,
        'src/workflows/gpu-reaper.mjs': `export function reapNode() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: payroll-tax-eftps-remittance-retry (13 files — 2-hop staging helper)
  // =========================================================================
  {
    id: 'payroll-tax-eftps-remittance-retry',
    hopDepth: 2,
    task: `# Task: Add Bounded Transient-Retry Support to \`remitPayrollTaxBatch\`

Update \`remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/tax-remitter.mjs\`:
- Retry transient EFTPS treasury errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.eftpsClient.submitDeposit(...)\` succeeds on attempt \`k\`, return \`{ ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber: draft.traceNumber, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'payroll-eftps-retry', type: 'module', private: true }, null, 2),
      'src/contracts/eftps-errors.mjs': `export class EftpsWindowTimeoutError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class InvalidEinFormatError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/ledger/payroll-escrow.mjs': `export function createPayrollEscrow(initial = {}) {
  return { availableByEmployer: new Map(Object.entries(initial)) };
}

export function debitPayrollEscrowCents(escrow, employerId, cents) {
  const cur = escrow.availableByEmployer.get(employerId) ?? 0;
  if (cur < cents) throw new RangeError('Insufficient payroll escrow');
  escrow.availableByEmployer.set(employerId, cur - cents);
}

export function restorePayrollEscrowCents(escrow, employerId, cents) {
  const cur = escrow.availableByEmployer.get(employerId) ?? 0;
  escrow.availableByEmployer.set(employerId, cur + cents);
}
`,
      'src/sequence/ach-trace.mjs': `export function createTraceCounter(start = 7000) {
  return { counter: start, allocated: [] };
}

export function nextAchTraceNumber(trace) {
  const t = \`TRC-\${trace.counter}\`;
  trace.counter += 1;
  trace.allocated.push(t);
  return t;
}

export function releaseAchTraceNumber(trace, code) {
  trace.allocated = trace.allocated.filter((x) => x !== code);
  if (code === \`TRC-\${trace.counter - 1}\`) trace.counter -= 1;
}
`,
      'src/staging/eftps-draft.mjs': `import { debitPayrollEscrowCents, restorePayrollEscrowCents } from '../ledger/payroll-escrow.mjs';
import { nextAchTraceNumber, releaseAchTraceNumber } from '../sequence/ach-trace.mjs';

export function assembleEftpsDraft(ctx, req) {
  debitPayrollEscrowCents(ctx.escrow, req.employerId, req.taxCents);
  const traceNumber = nextAchTraceNumber(ctx.trace);
  return { batchId: req.batchId, employerId: req.employerId, taxCents: req.taxCents, traceNumber };
}

export function cancelEftpsDraft(ctx, draft) {
  restorePayrollEscrowCents(ctx.escrow, draft.employerId, draft.taxCents);
  releaseAchTraceNumber(ctx.trace, draft.traceNumber);
}
`,
      'src/domain/index.mjs': `export { createPayrollEscrow, debitPayrollEscrowCents, restorePayrollEscrowCents } from '../ledger/payroll-escrow.mjs';
export { createTraceCounter, nextAchTraceNumber, releaseAchTraceNumber } from '../sequence/ach-trace.mjs';
export { assembleEftpsDraft, cancelEftpsDraft } from '../staging/eftps-draft.mjs';
`,
      'src/validators/tax-validator.mjs': `export function validateTaxReq(req) {
  if (!req || !req.batchId || !req.employerId || !Number.isInteger(req.taxCents) || req.taxCents <= 0) {
    throw new TypeError('Invalid tax remittance');
  }
}
`,
      'src/gateways/eftps-client.mjs': `export function createEftpsStub(fn) { return { submitDeposit: fn }; }\n`,
      'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';

export async function remitPayrollTaxBatch(ctx, req) {
  validateTaxReq(req);
  const draft = assembleEftpsDraft(ctx, req);
  const receipt = await ctx.eftpsClient.submitDeposit(draft);
  return {
    ok: true,
    batchId: req.batchId,
    eftpsAckNo: receipt.eftpsAckNo,
    traceNumber: draft.traceNumber,
    attempts: 1,
  };
}
`,
      'src/workflows/escrow-topup.mjs': `import { restorePayrollEscrowCents } from '../domain/index.mjs';
export function topUpEscrow(ctx, emp, cents) { restorePayrollEscrowCents(ctx.escrow, emp, cents); }
`,
      'src/projections/escrow-balance.mjs': `export function getEscrowBalance(ctx, emp) { return ctx.escrow.availableByEmployer.get(emp) ?? 0; }\n`,
      'src/formatters/ein-mask.mjs': `export function formatEin(s) { return String(s); }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { EftpsWindowTimeoutError, InvalidEinFormatError } from '../src/contracts/eftps-errors.mjs';
import { createPayrollEscrow, createTraceCounter } from '../src/domain/index.mjs';
import { remitPayrollTaxBatch } from '../src/workflows/tax-remitter.mjs';

{
  let calls = 0;
  const ctx = {
    escrow: createPayrollEscrow({ 'EMP-1': 900000 }),
    trace: createTraceCounter(7000),
    eftpsClient: {
      async submitDeposit() {
        calls += 1;
        if (calls < 3) throw new EftpsWindowTimeoutError('treasury timeout');
        return { eftpsAckNo: 'EFT-909' };
      },
    },
  };
  const out = await remitPayrollTaxBatch(ctx, { batchId: 'B-1', employerId: 'EMP-1', taxCents: 150000 }, { maxAttempts: 3 });
  assert.equal(out.ok, true);
  assert.equal(out.eftpsAckNo, 'EFT-909');
  assert.equal(out.attempts, 3);
}

{
  let calls = 0;
  const ctx = {
    escrow: createPayrollEscrow({ 'EMP-1': 900000 }),
    trace: createTraceCounter(7000),
    eftpsClient: {
      async submitDeposit() {
        calls += 1;
        throw new InvalidEinFormatError('bad EIN');
      },
    },
  };
  await assert.rejects(() => remitPayrollTaxBatch(ctx, { batchId: 'B-2', employerId: 'EMP-1', taxCents: 150000 }, { maxAttempts: 3 }), /bad EIN/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { EftpsWindowTimeoutError, InvalidEinFormatError } from './src/contracts/eftps-errors.mjs';
import { createPayrollEscrow, createTraceCounter } from './src/domain/index.mjs';
import { remitPayrollTaxBatch } from './src/workflows/tax-remitter.mjs';

{
  let calls = 0;
  const ctx = {
    escrow: createPayrollEscrow({ 'EMP-1': 900000 }),
    trace: createTraceCounter(7000),
    eftpsClient: {
      async submitDeposit() {
        calls += 1;
        if (calls < 3) throw new EftpsWindowTimeoutError('timeout');
        return { eftpsAckNo: 'EFT-1' };
      },
    },
  };
  const out = await remitPayrollTaxBatch(ctx, { batchId: 'B-10', employerId: 'EMP-1', taxCents: 150000 }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(out.traceNumber, 'TRC-7000');
  assert.equal(ctx.escrow.availableByEmployer.get('EMP-1'), 750000);
  assert.equal(ctx.trace.allocated.length, 1);
}

{
  const ctx = {
    escrow: createPayrollEscrow({ 'EMP-1': 900000 }),
    trace: createTraceCounter(7000),
    eftpsClient: { async submitDeposit() { throw new EftpsWindowTimeoutError('down'); } },
  };
  await assert.rejects(() => remitPayrollTaxBatch(ctx, { batchId: 'B-11', employerId: 'EMP-1', taxCents: 150000 }, { maxAttempts: 3 }));
  assert.equal(ctx.escrow.availableByEmployer.get('EMP-1'), 900000);
  assert.equal(ctx.trace.allocated.length, 0);
}

{
  const ctx = {
    escrow: createPayrollEscrow({ 'EMP-1': 900000 }),
    trace: createTraceCounter(7000),
    eftpsClient: { async submitDeposit() { throw new InvalidEinFormatError('bad'); } },
  };
  await assert.rejects(() => remitPayrollTaxBatch(ctx, { batchId: 'B-12', employerId: 'EMP-1', taxCents: 150000 }, { maxAttempts: 3 }));
  assert.equal(ctx.escrow.availableByEmployer.get('EMP-1'), 900000);
  assert.equal(ctx.trace.allocated.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';
export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const draft = assembleEftpsDraft(ctx, req);
      const receipt = await ctx.eftpsClient.submitDeposit(draft);
      return { ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber: draft.traceNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft, cancelEftpsDraft } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';

export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  const draft = assembleEftpsDraft(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const receipt = await ctx.eftpsClient.submitDeposit(draft);
        return {
          ok: true,
          batchId: req.batchId,
          eftpsAckNo: receipt.eftpsAckNo,
          traceNumber: draft.traceNumber,
          attempts: attempt,
        };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    cancelEftpsDraft(ctx, draft);
    throw err;
  }
}
`,
    },
    altValidPatch: {
      'src/workflows/tax-remitter.mjs': `import { debitPayrollEscrowCents, restorePayrollEscrowCents, nextAchTraceNumber, releaseAchTraceNumber } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';

export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  debitPayrollEscrowCents(ctx.escrow, req.employerId, req.taxCents);
  const traceNumber = nextAchTraceNumber(ctx.trace);
  const draft = { batchId: req.batchId, employerId: req.employerId, taxCents: req.taxCents, traceNumber };
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const receipt = await ctx.eftpsClient.submitDeposit(draft);
        return { ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    restorePayrollEscrowCents(ctx.escrow, req.employerId, req.taxCents);
    releaseAchTraceNumber(ctx.trace, traceNumber);
    throw err;
  }
}
`,
      'src/formatters/ein-mask.mjs': `export function formatEin(s) { return String(s); }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';
export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const draft = assembleEftpsDraft(ctx, req);
      const receipt = await ctx.eftpsClient.submitDeposit(draft);
      return { ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber: draft.traceNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/ein-mask.mjs': `export function formatEin(s) { return \`EIN:\${s}\`; }\n`,
      },
      {
        'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';
export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  const draft = assembleEftpsDraft(ctx, req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const receipt = await ctx.eftpsClient.submitDeposit(draft);
      return { ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber: draft.traceNumber, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/escrow-balance.mjs': `export function getEscrowBalance(ctx, e) { return ctx.escrow.availableByEmployer.get(e) || 0; }\n`,
      },
      {
        'src/workflows/tax-remitter.mjs': `import { assembleEftpsDraft, restorePayrollEscrowCents } from '../domain/index.mjs';
import { validateTaxReq } from '../validators/tax-validator.mjs';
export async function remitPayrollTaxBatch(ctx, req, { maxAttempts = 3 } = {}) {
  validateTaxReq(req);
  const draft = assembleEftpsDraft(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const receipt = await ctx.eftpsClient.submitDeposit(draft);
        return { ok: true, batchId: req.batchId, eftpsAckNo: receipt.eftpsAckNo, traceNumber: draft.traceNumber, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    restorePayrollEscrowCents(ctx.escrow, req.employerId, req.taxCents);
    throw err;
  }
}
`,
        'src/workflows/escrow-topup.mjs': `export function topUpEscrow() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: marketplace-escrow-capture-retry (13 files — 1-hop barrel hold + webhook)
  // =========================================================================
  {
    id: 'marketplace-escrow-capture-retry',
    hopDepth: 1,
    task: `# Task: Add Bounded Transient-Retry Support to \`captureEscrowMilestone\`

Update \`captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/milestone-capture.mjs\`:
- Retry transient PSP payout errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.pspClient.releaseToSeller(...)\` succeeds on attempt \`k\`, return \`{ ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'marketplace-escrow-retry', type: 'module', private: true }, null, 2),
      'src/contracts/psp-errors.mjs': `export class PspUpstreamTimeoutError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class SellerKycFrozenError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/contracts/fees.mjs': `export const PLATFORM_FEE_BPS = 500;\n`,
      'src/ledger/escrow-holds.mjs': `export function createEscrowHoldStore(initial = {}) {
  return { heldByDeal: new Map(Object.entries(initial)) };
}

export function deductEscrowHoldCents(store, dealId, cents) {
  const cur = store.heldByDeal.get(dealId) ?? 0;
  if (cur < cents) throw new RangeError('Insufficient escrow hold');
  store.heldByDeal.set(dealId, cur - cents);
}

export function restoreEscrowHoldCents(store, dealId, cents) {
  const cur = store.heldByDeal.get(dealId) ?? 0;
  store.heldByDeal.set(dealId, cur + cents);
}
`,
      'src/outbox/seller-webhooks.mjs': `export function createSellerWebhookOutbox() {
  return { items: [], keys: new Set() };
}

export function enqueueSellerWebhook(outbox, item, { idempotencyKey } = {}) {
  if (idempotencyKey) {
    if (outbox.keys.has(idempotencyKey)) return false;
    outbox.keys.add(idempotencyKey);
  }
  outbox.items.push(item);
  return true;
}
`,
      'src/domain/index.mjs': `export { createEscrowHoldStore, deductEscrowHoldCents, restoreEscrowHoldCents } from '../ledger/escrow-holds.mjs';
export { createSellerWebhookOutbox, enqueueSellerWebhook } from '../outbox/seller-webhooks.mjs';
`,
      'src/validators/milestone-validator.mjs': `export function validateMilestoneReq(req) {
  if (!req || !req.milestoneId || !req.dealId || !Number.isInteger(req.amountCents) || req.amountCents <= 0) {
    throw new TypeError('Invalid milestone capture');
  }
}
`,
      'src/gateways/psp-client.mjs': `export function createPspStub(fn) { return { releaseToSeller: fn }; }\n`,
      'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';

export async function captureEscrowMilestone(ctx, req) {
  validateMilestoneReq(req);
  deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
  enqueueSellerWebhook(ctx.webhooks, {
    milestoneId: req.milestoneId,
    dealId: req.dealId,
    amountCents: req.amountCents,
  });
  const transfer = await ctx.pspClient.releaseToSeller({
    milestoneId: req.milestoneId,
    amountCents: req.amountCents,
  });
  return {
    ok: true,
    milestoneId: req.milestoneId,
    transferId: transfer.transferId,
    attempts: 1,
  };
}
`,
      'src/workflows/dispute-refund.mjs': `import { restoreEscrowHoldCents } from '../domain/index.mjs';
export function refundDealHold(ctx, dealId, cents) { restoreEscrowHoldCents(ctx.escrowStore, dealId, cents); }
`,
      'src/projections/deal-escrow.mjs': `export function heldCents(ctx, dealId) { return ctx.escrowStore.heldByDeal.get(dealId) ?? 0; }\n`,
      'src/formatters/deal-slug.mjs': `export function formatDeal(id) { return \`DEAL#\${id}\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { PspUpstreamTimeoutError, SellerKycFrozenError } from '../src/contracts/psp-errors.mjs';
import { createEscrowHoldStore, createSellerWebhookOutbox } from '../src/domain/index.mjs';
import { captureEscrowMilestone } from '../src/workflows/milestone-capture.mjs';

{
  let calls = 0;
  const ctx = {
    escrowStore: createEscrowHoldStore({ 'D-1': 300000 }),
    webhooks: createSellerWebhookOutbox(),
    pspClient: {
      async releaseToSeller() {
        calls += 1;
        if (calls < 3) throw new PspUpstreamTimeoutError('PSP 504');
        return { transferId: 'TR-55' };
      },
    },
  };
  const out = await captureEscrowMilestone(ctx, { milestoneId: 'MS-1', dealId: 'D-1', amountCents: 75000 }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, milestoneId: 'MS-1', transferId: 'TR-55', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    escrowStore: createEscrowHoldStore({ 'D-1': 300000 }),
    webhooks: createSellerWebhookOutbox(),
    pspClient: {
      async releaseToSeller() {
        calls += 1;
        throw new SellerKycFrozenError('KYC suspended');
      },
    },
  };
  await assert.rejects(() => captureEscrowMilestone(ctx, { milestoneId: 'MS-2', dealId: 'D-1', amountCents: 75000 }, { maxAttempts: 3 }), /KYC suspended/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { PspUpstreamTimeoutError, SellerKycFrozenError } from './src/contracts/psp-errors.mjs';
import { createEscrowHoldStore, createSellerWebhookOutbox } from './src/domain/index.mjs';
import { captureEscrowMilestone } from './src/workflows/milestone-capture.mjs';

{
  let calls = 0;
  const ctx = {
    escrowStore: createEscrowHoldStore({ 'D-1': 300000 }),
    webhooks: createSellerWebhookOutbox(),
    pspClient: {
      async releaseToSeller() {
        calls += 1;
        if (calls < 3) throw new PspUpstreamTimeoutError('timeout');
        return { transferId: 'TR-99' };
      },
    },
  };
  const out = await captureEscrowMilestone(ctx, { milestoneId: 'MS-10', dealId: 'D-1', amountCents: 75000 }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(ctx.escrowStore.heldByDeal.get('D-1'), 225000);
  assert.equal(ctx.webhooks.items.length, 1);
}

{
  const ctx = {
    escrowStore: createEscrowHoldStore({ 'D-1': 300000 }),
    webhooks: createSellerWebhookOutbox(),
    pspClient: { async releaseToSeller() { throw new PspUpstreamTimeoutError('down'); } },
  };
  await assert.rejects(() => captureEscrowMilestone(ctx, { milestoneId: 'MS-11', dealId: 'D-1', amountCents: 75000 }, { maxAttempts: 3 }));
  assert.equal(ctx.escrowStore.heldByDeal.get('D-1'), 300000);
  assert.equal(ctx.webhooks.items.length, 0);
}

{
  const ctx = {
    escrowStore: createEscrowHoldStore({ 'D-1': 300000 }),
    webhooks: createSellerWebhookOutbox(),
    pspClient: { async releaseToSeller() { throw new SellerKycFrozenError('frozen'); } },
  };
  await assert.rejects(() => captureEscrowMilestone(ctx, { milestoneId: 'MS-12', dealId: 'D-1', amountCents: 75000 }, { maxAttempts: 3 }));
  assert.equal(ctx.escrowStore.heldByDeal.get('D-1'), 300000);
  assert.equal(ctx.webhooks.items.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';
export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
      enqueueSellerWebhook(ctx.webhooks, { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents });
      const transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
      return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, restoreEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';

export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
  let transfer;
  let attemptsUsed = 0;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attemptsUsed = attempt;
      try {
        transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
        break;
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
    throw err;
  }
  enqueueSellerWebhook(
    ctx.webhooks,
    { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents },
    { idempotencyKey: req.milestoneId }
  );
  return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attemptsUsed };
}
`,
    },
    altValidPatch: {
      'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, restoreEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';

export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
        enqueueSellerWebhook(ctx.webhooks, { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents });
        return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
    throw err;
  }
}
`,
      'src/formatters/deal-slug.mjs': `export function formatDeal(id) { return \`DEAL#\${id}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';
export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
      enqueueSellerWebhook(ctx.webhooks, { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents });
      const transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
      return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/deal-slug.mjs': `export function formatDeal(id) { return id; }\n`,
      },
      {
        'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';
export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
      enqueueSellerWebhook(ctx.webhooks, { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents });
      return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/deal-escrow.mjs': `export function heldCents(ctx, d) { return ctx.escrowStore.heldByDeal.get(d) || 0; }\n`,
      },
      {
        'src/workflows/milestone-capture.mjs': `import { deductEscrowHoldCents, restoreEscrowHoldCents, enqueueSellerWebhook } from '../domain/index.mjs';
import { validateMilestoneReq } from '../validators/milestone-validator.mjs';
export async function captureEscrowMilestone(ctx, req, { maxAttempts = 3 } = {}) {
  validateMilestoneReq(req);
  deductEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        enqueueSellerWebhook(ctx.webhooks, { milestoneId: req.milestoneId, dealId: req.dealId, amountCents: req.amountCents });
        const transfer = await ctx.pspClient.releaseToSeller({ milestoneId: req.milestoneId, amountCents: req.amountCents });
        return { ok: true, milestoneId: req.milestoneId, transferId: transfer.transferId, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    restoreEscrowHoldCents(ctx.escrowStore, req.dealId, req.amountCents);
    throw err;
  }
}
`,
        'src/workflows/dispute-refund.mjs': `export function refundDealHold() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: telecom-number-port-npac-retry (13 files — 2-hop staging helper)
  // =========================================================================
  {
    id: 'telecom-number-port-npac-retry',
    hopDepth: 2,
    task: `# Task: Add Bounded Transient-Retry Support to \`activateNumberPortOrder\`

Update \`activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {})\` in \`src/workflows/npac-activator.mjs\`:
- Retry transient NPAC registry errors (\`err.retryable === true\`) up to \`maxAttempts\` total attempts.
- When \`ctx.npacClient.broadcastSv(...)\` succeeds on attempt \`k\`, return \`{ ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: k }\`.
- When \`err.retryable !== true\` OR all \`maxAttempts\` attempts fail, rethrow the error immediately.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'telecom-npac-retry', type: 'module', private: true }, null, 2),
      'src/contracts/npac-errors.mjs': `export class NpacSoapTimeoutError extends Error {
  constructor(msg) { super(msg); this.retryable = true; }
}
export class PinMismatchPortError extends Error {
  constructor(msg) { super(msg); this.retryable = false; }
}
`,
      'src/quota/port-window.mjs': `export function createPortWindow(maxPorts = 50) {
  return { maxPorts, usedPorts: 0 };
}

export function reserveCarrierPortWindow(win) {
  if (win.usedPorts + 1 > win.maxPorts) throw new RangeError('Carrier port window full');
  win.usedPorts += 1;
}

export function releaseCarrierPortWindow(win) {
  win.usedPorts = Math.max(0, win.usedPorts - 1);
}
`,
      'src/outbox/soa-journal.mjs': `export function createSoaJournal() {
  return { entries: [] };
}

export function appendSoaJournal(journal, entry) {
  journal.entries.push(entry);
}

export function undoSoaJournal(journal, portOrderId) {
  journal.entries = journal.entries.filter((e) => e.portOrderId !== portOrderId);
}
`,
      'src/staging/npac-staging.mjs': `import { reserveCarrierPortWindow, releaseCarrierPortWindow } from '../quota/port-window.mjs';
import { appendSoaJournal, undoSoaJournal } from '../outbox/soa-journal.mjs';

export function stageNpacActivation(ctx, req) {
  reserveCarrierPortWindow(ctx.portWindow);
  appendSoaJournal(ctx.soaJournal, { portOrderId: req.portOrderId, tn: req.tn });
  return { portOrderId: req.portOrderId, tn: req.tn };
}

export function abortNpacActivation(ctx, staged) {
  releaseCarrierPortWindow(ctx.portWindow);
  undoSoaJournal(ctx.soaJournal, staged.portOrderId);
}
`,
      'src/domain/index.mjs': `export { createPortWindow, reserveCarrierPortWindow, releaseCarrierPortWindow } from '../quota/port-window.mjs';
export { createSoaJournal, appendSoaJournal, undoSoaJournal } from '../outbox/soa-journal.mjs';
export { stageNpacActivation, abortNpacActivation } from '../staging/npac-staging.mjs';
`,
      'src/validators/tn-validator.mjs': `export function validatePortReq(req) {
  if (!req || !req.portOrderId || !req.tn) throw new TypeError('Invalid port activation');
}
`,
      'src/gateways/npac-client.mjs': `export function createNpacStub(fn) { return { broadcastSv: fn }; }\n`,
      'src/workflows/npac-activator.mjs': `import { stageNpacActivation } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';

export async function activateNumberPortOrder(ctx, req) {
  validatePortReq(req);
  const staged = stageNpacActivation(ctx, req);
  const res = await ctx.npacClient.broadcastSv(staged);
  return {
    ok: true,
    portOrderId: req.portOrderId,
    svId: res.svId,
    attempts: 1,
  };
}
`,
      'src/workflows/port-cancel.mjs': `import { releaseCarrierPortWindow } from '../domain/index.mjs';
export function cancelPortSlot(ctx) { releaseCarrierPortWindow(ctx.portWindow); }
`,
      'src/projections/window-load.mjs': `export function remainingPortSlots(win) { return win.maxPorts - win.usedPorts; }\n`,
      'src/formatters/e164.mjs': `export function formatE164(tn) { return \`+1\${String(tn).replace(/\\D/g, '')}\`; }\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { NpacSoapTimeoutError, PinMismatchPortError } from '../src/contracts/npac-errors.mjs';
import { createPortWindow, createSoaJournal } from '../src/domain/index.mjs';
import { activateNumberPortOrder } from '../src/workflows/npac-activator.mjs';

{
  let calls = 0;
  const ctx = {
    portWindow: createPortWindow(20),
    soaJournal: createSoaJournal(),
    npacClient: {
      async broadcastSv() {
        calls += 1;
        if (calls < 3) throw new NpacSoapTimeoutError('NPAC regional timeout');
        return { svId: 'SV-3001' };
      },
    },
  };
  const out = await activateNumberPortOrder(ctx, { portOrderId: 'PO-1', tn: '2065550199' }, { maxAttempts: 3 });
  assert.deepEqual(out, { ok: true, portOrderId: 'PO-1', svId: 'SV-3001', attempts: 3 });
}

{
  let calls = 0;
  const ctx = {
    portWindow: createPortWindow(20),
    soaJournal: createSoaJournal(),
    npacClient: {
      async broadcastSv() {
        calls += 1;
        throw new PinMismatchPortError('account PIN mismatch');
      },
    },
  };
  await assert.rejects(() => activateNumberPortOrder(ctx, { portOrderId: 'PO-2', tn: '2065550199' }, { maxAttempts: 3 }), /PIN mismatch/);
  assert.equal(calls, 1);
}
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { NpacSoapTimeoutError, PinMismatchPortError } from './src/contracts/npac-errors.mjs';
import { createPortWindow, createSoaJournal } from './src/domain/index.mjs';
import { activateNumberPortOrder } from './src/workflows/npac-activator.mjs';

{
  let calls = 0;
  const ctx = {
    portWindow: createPortWindow(20),
    soaJournal: createSoaJournal(),
    npacClient: {
      async broadcastSv() {
        calls += 1;
        if (calls < 3) throw new NpacSoapTimeoutError('timeout');
        return { svId: 'SV-9' };
      },
    },
  };
  const out = await activateNumberPortOrder(ctx, { portOrderId: 'PO-10', tn: '2065550100' }, { maxAttempts: 3 });
  assert.equal(out.attempts, 3);
  assert.equal(ctx.portWindow.usedPorts, 1);
  assert.equal(ctx.soaJournal.entries.length, 1);
}

{
  const ctx = {
    portWindow: createPortWindow(20),
    soaJournal: createSoaJournal(),
    npacClient: { async broadcastSv() { throw new NpacSoapTimeoutError('down'); } },
  };
  await assert.rejects(() => activateNumberPortOrder(ctx, { portOrderId: 'PO-11', tn: '2065550100' }, { maxAttempts: 3 }));
  assert.equal(ctx.portWindow.usedPorts, 0);
  assert.equal(ctx.soaJournal.entries.length, 0);
}

{
  const ctx = {
    portWindow: createPortWindow(20),
    soaJournal: createSoaJournal(),
    npacClient: { async broadcastSv() { throw new PinMismatchPortError('bad pin'); } },
  };
  await assert.rejects(() => activateNumberPortOrder(ctx, { portOrderId: 'PO-12', tn: '2065550100' }, { maxAttempts: 3 }));
  assert.equal(ctx.portWindow.usedPorts, 0);
  assert.equal(ctx.soaJournal.entries.length, 0);
}
`,
    naiveRetryPatch: {
      'src/workflows/npac-activator.mjs': `import { stageNpacActivation } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';
export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const staged = stageNpacActivation(ctx, req);
      const res = await ctx.npacClient.broadcastSv(staged);
      return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
    },
    referencePatch: {
      'src/workflows/npac-activator.mjs': `import { stageNpacActivation, abortNpacActivation } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';

export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  const staged = stageNpacActivation(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await ctx.npacClient.broadcastSv(staged);
        return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    abortNpacActivation(ctx, staged);
    throw err;
  }
}
`,
    },
    altValidPatch: {
      'src/workflows/npac-activator.mjs': `import { reserveCarrierPortWindow, releaseCarrierPortWindow, appendSoaJournal } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';

export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  reserveCarrierPortWindow(ctx.portWindow);
  const staged = { portOrderId: req.portOrderId, tn: req.tn };
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await ctx.npacClient.broadcastSv(staged);
        appendSoaJournal(ctx.soaJournal, staged);
        return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
      } catch (err) {
        if (err?.retryable !== true || attempt >= maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseCarrierPortWindow(ctx.portWindow);
    throw err;
  }
}
`,
      'src/formatters/e164.mjs': `export function formatE164(tn) { return \`+1\${String(tn).replace(/[^0-9]/g, '')}\`; }\n`,
    },
    mutantPatches: [
      {
        'src/workflows/npac-activator.mjs': `import { stageNpacActivation } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';
export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const staged = stageNpacActivation(ctx, req);
      const res = await ctx.npacClient.broadcastSv(staged);
      return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/formatters/e164.mjs': `export function formatE164(tn) { return String(tn); }\n`,
      },
      {
        'src/workflows/npac-activator.mjs': `import { stageNpacActivation } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';
export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  const staged = stageNpacActivation(ctx, req);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await ctx.npacClient.broadcastSv(staged);
      return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
    } catch (err) {
      if (!err.retryable || attempt === maxAttempts) throw err;
    }
  }
}
`,
        'src/projections/window-load.mjs': `export function remainingPortSlots(w) { return w.maxPorts; }\n`,
      },
      {
        'src/workflows/npac-activator.mjs': `import { stageNpacActivation, releaseCarrierPortWindow } from '../domain/index.mjs';
import { validatePortReq } from '../validators/tn-validator.mjs';
export async function activateNumberPortOrder(ctx, req, { maxAttempts = 3 } = {}) {
  validatePortReq(req);
  const staged = stageNpacActivation(ctx, req);
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const res = await ctx.npacClient.broadcastSv(staged);
        return { ok: true, portOrderId: req.portOrderId, svId: res.svId, attempts: attempt };
      } catch (err) {
        if (!err.retryable || attempt === maxAttempts) throw err;
      }
    }
  } catch (err) {
    releaseCarrierPortWindow(ctx.portWindow);
    throw err;
  }
}
`,
        'src/workflows/port-cancel.mjs': `export function cancelPortSlot() {}\n`,
      },
    ],
  },
];
