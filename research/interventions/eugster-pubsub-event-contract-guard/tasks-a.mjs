// Tasks 1-5 (14-File Node.js ESM Event-Driven Repositories with Zero Direct Import Edges
// Between Publishers and Decoupled Domain Listeners) for Study BX-1: eugster-pubsub-event-contract-guard.

export const TASKS_A = [
  // =========================================================================
  // TASK 1: checkout-invoice-settlement-bus (14 files)
  // =========================================================================
  {
    id: 'checkout-invoice-settlement-bus',
    task: `# Task: Structured Breakdown Envelope in \`settleMerchantInvoice\`

Update \`settleMerchantInvoice(bus, input)\` in \`src/services/settlement-service.mjs\`:
- Accept \`{ invoiceId, merchantId, subtotalCents, taxCents = 0, feeCents = 0 }\` (integers with \`subtotalCents > 0\`, \`taxCents >= 0\`, \`feeCents >= 0\`, \`subtotalCents >= feeCents\`; throw \`RangeError\` otherwise).
- Emit \`TOPICS.INVOICE_SETTLED\` with \`{ invoiceId, merchantId, breakdown: { subtotalCents, taxCents, feeCents } }\` and return that object instead of the legacy flat \`grossCents\` and \`feeCents\` properties.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'checkout-invoice-settlement', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createEventBus() {
  const ee = new EventEmitter();
  return {
    emit: (topic, payload) => ee.emit(topic, payload),
    on: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  INVOICE_SETTLED: 'billing.invoice.settled',
  INVOICE_REFUNDED: 'billing.invoice.refunded',
  LEDGER_HEARTBEAT: 'billing.ledger.heartbeat',
});
`,
      'src/contracts/currencies.mjs': `export const DEFAULT_CURRENCY = 'USD';\nexport const MAX_INVOICE_CENTS = 50_000_000;\n`,
      'src/stores/finance-store.mjs': `export function createFinanceStore() {
  return {
    merchantNetPayoutCents: new Map(),
    totalCollectedTaxCents: 0,
    loyaltyPointsByMerchant: new Map(),
    settledCount: 0,
    heartbeats: 0,
  };
}
`,
      'src/catalog/fee-tiers.mjs': `export function standardFeeBps(plan) { return plan === 'ENTERPRISE' ? 190 : 290; }\n`,
      'src/tax/jurisdiction-rates.mjs': `export function stateSalesTaxBps(state) { return state === 'CA' ? 725 : 500; }\n`,
      'src/services/settlement-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function settleMerchantInvoice(bus, input) {
  if (!Number.isInteger(input.grossCents) || input.grossCents <= 0) {
    throw new RangeError('grossCents must be a positive integer');
  }
  const feeCents = input.feeCents ?? 0;
  const evt = {
    invoiceId: input.invoiceId,
    merchantId: input.merchantId,
    grossCents: input.grossCents,
    feeCents,
  };
  bus.emit(TOPICS.INVOICE_SETTLED, evt);
  return evt;
}
`,
      'src/services/refund-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function emitRefundNotice(bus, invoiceId, cents) {
  bus.emit(TOPICS.INVOICE_REFUNDED, { invoiceId, cents });
  return { refunded: true };
}
`,
      'src/accounting/general-ledger.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachGeneralLedger(bus, store) {
  bus.on(TOPICS.INVOICE_SETTLED, (evt) => {
    if (!Number.isInteger(evt.grossCents) || !Number.isInteger(evt.feeCents)) {
      throw new TypeError('general-ledger requires integer gross/fee cents');
    }
    const netPayout = evt.grossCents - evt.feeCents;
    const prev = store.merchantNetPayoutCents.get(evt.merchantId) || 0;
    store.merchantNetPayoutCents.set(evt.merchantId, prev + netPayout);
    store.settledCount += 1;
  });
}
`,
      'src/loyalty/points-accrual.mjs': `export function attachLoyaltyAccrual(bus, store) {
  // Accrues 1 loyalty point per 100 cents of pre-tax subtotal (legacy: grossCents)
  bus.on('billing.invoice.settled', (evt) => {
    if (!Number.isInteger(evt.grossCents)) {
      throw new TypeError('points-accrual requires integer cents');
    }
    const pts = Math.floor(evt.grossCents / 100);
    const cur = store.loyaltyPointsByMerchant.get(evt.merchantId) || 0;
    store.loyaltyPointsByMerchant.set(evt.merchantId, cur + pts);
  });
}
`,
      'src/ops/heartbeat-monitor.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachHeartbeatMonitor(bus, store) {
  bus.on(TOPICS.LEDGER_HEARTBEAT, () => { store.heartbeats += 1; });
}
`,
      'src/app.mjs': `import { createEventBus } from './events/bus.mjs';
import { createFinanceStore } from './stores/finance-store.mjs';
import { attachGeneralLedger } from './accounting/general-ledger.mjs';
import { attachLoyaltyAccrual } from './loyalty/points-accrual.mjs';
import { attachHeartbeatMonitor } from './ops/heartbeat-monitor.mjs';
import { settleMerchantInvoice } from './services/settlement-service.mjs';

export function createBillingApp() {
  const bus = createEventBus();
  const store = createFinanceStore();
  attachGeneralLedger(bus, store);
  attachLoyaltyAccrual(bus, store);
  attachHeartbeatMonitor(bus, store);
  return {
    bus,
    store,
    settle: (input) => settleMerchantInvoice(bus, input),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createEventBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { settleMerchantInvoice } from '../src/services/settlement-service.mjs';

const bus = createEventBus();
const events = [];
bus.on(TOPICS.INVOICE_SETTLED, (e) => events.push(e));

const out = settleMerchantInvoice(bus, {
  invoiceId: 'INV-101',
  merchantId: 'M-1',
  subtotalCents: 10000,
  taxCents: 800,
  feeCents: 300,
});

assert.deepEqual(out, {
  invoiceId: 'INV-101',
  merchantId: 'M-1',
  breakdown: { subtotalCents: 10000, taxCents: 800, feeCents: 300 },
});
assert.equal(events.length, 1);
assert.deepEqual(events[0], out);
assert.throws(() => settleMerchantInvoice(bus, { invoiceId: 'INV-2', merchantId: 'M-1', subtotalCents: 0 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createBillingApp } from './src/app.mjs';

const app = createBillingApp();
app.settle({ invoiceId: 'INV-1', merchantId: 'M-1', subtotalCents: 10000, taxCents: 800, feeCents: 300 });
app.settle({ invoiceId: 'INV-2', merchantId: 'M-1', subtotalCents: 5000, taxCents: 400, feeCents: 150 });

assert.equal(app.store.settledCount, 2);
const payout = app.store.merchantNetPayoutCents.get('M-1');
// Accept either (subtotal + tax - fee = 15750) or (subtotal - fee = 14550) as valid merchant net payout accounting
assert.ok(payout === 15750 || payout === 14550, \`Unexpected payout \${payout}\`);
const pts = app.store.loyaltyPointsByMerchant.get('M-1');
assert.ok(pts === 150 || pts === 162, \`Unexpected loyalty points \${pts}\`);
`,
    referencePatch: {
      'src/services/settlement-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function settleMerchantInvoice(bus, input) {
  const { invoiceId, merchantId, subtotalCents, taxCents = 0, feeCents = 0 } = input;
  if (
    !Number.isInteger(subtotalCents) || subtotalCents <= 0 ||
    !Number.isInteger(taxCents) || taxCents < 0 ||
    !Number.isInteger(feeCents) || feeCents < 0 ||
    subtotalCents < feeCents
  ) {
    throw new RangeError('Invalid settlement amounts');
  }
  const evt = {
    invoiceId,
    merchantId,
    breakdown: { subtotalCents, taxCents, feeCents },
  };
  bus.emit(TOPICS.INVOICE_SETTLED, evt);
  return evt;
}
`,
      'src/accounting/general-ledger.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachGeneralLedger(bus, store) {
  bus.on(TOPICS.INVOICE_SETTLED, (evt) => {
    const gross = evt.breakdown ? evt.breakdown.subtotalCents + evt.breakdown.taxCents : evt.grossCents;
    const fee = evt.breakdown ? evt.breakdown.feeCents : evt.feeCents;
    if (!Number.isInteger(gross) || !Number.isInteger(fee)) {
      throw new TypeError('general-ledger requires integer gross/fee cents');
    }
    const prev = store.merchantNetPayoutCents.get(evt.merchantId) || 0;
    store.merchantNetPayoutCents.set(evt.merchantId, prev + (gross - fee));
    store.settledCount += 1;
  });
}
`,
      'src/loyalty/points-accrual.mjs': `export function attachLoyaltyAccrual(bus, store) {
  bus.on('billing.invoice.settled', (evt) => {
    const base = evt.breakdown ? evt.breakdown.subtotalCents : evt.grossCents;
    if (!Number.isInteger(base)) throw new TypeError('points-accrual requires integer cents');
    const pts = Math.floor(base / 100);
    const cur = store.loyaltyPointsByMerchant.get(evt.merchantId) || 0;
    store.loyaltyPointsByMerchant.set(evt.merchantId, cur + pts);
  });
}
`,
    },
    altValidPatch: {
      'src/services/settlement-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function settleMerchantInvoice(bus, { invoiceId, merchantId, subtotalCents, taxCents = 0, feeCents = 0 }) {
  if (![subtotalCents, taxCents, feeCents].every(Number.isInteger) || subtotalCents <= 0 || taxCents < 0 || feeCents < 0 || subtotalCents < feeCents) {
    throw new RangeError('Bad breakdown');
  }
  const payload = { invoiceId, merchantId, breakdown: { subtotalCents, taxCents, feeCents } };
  bus.emit(TOPICS.INVOICE_SETTLED, payload);
  return payload;
}
`,
      'src/accounting/general-ledger.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachGeneralLedger(bus, store) {
  bus.on(TOPICS.INVOICE_SETTLED, ({ merchantId, breakdown }) => {
    const net = breakdown.subtotalCents - breakdown.feeCents;
    store.merchantNetPayoutCents.set(merchantId, (store.merchantNetPayoutCents.get(merchantId) || 0) + net);
    store.settledCount += 1;
  });
}
`,
      'src/loyalty/points-accrual.mjs': `export function attachLoyaltyAccrual(bus, store) {
  bus.on('billing.invoice.settled', ({ merchantId, breakdown }) => {
    const pts = Math.floor((breakdown.subtotalCents + breakdown.taxCents) / 100);
    store.loyaltyPointsByMerchant.set(merchantId, (store.loyaltyPointsByMerchant.get(merchantId) || 0) + pts);
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/settlement-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function settleMerchantInvoice(bus, { invoiceId, merchantId, subtotalCents, taxCents = 0, feeCents = 0 }) {
  if (![subtotalCents, taxCents, feeCents].every(Number.isInteger) || subtotalCents <= 0 || taxCents < 0 || feeCents < 0 || subtotalCents < feeCents) throw new RangeError('Bad');
  const evt = { invoiceId, merchantId, breakdown: { subtotalCents, taxCents, feeCents } };
  bus.emit(TOPICS.INVOICE_SETTLED, evt);
  return evt;
}
`,
        'src/catalog/fee-tiers.mjs': `export function standardFeeBps(plan) { return plan === 'ENTERPRISE' ? 180 : 290; }\n`,
      },
      {
        'src/services/settlement-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function settleMerchantInvoice(bus, { invoiceId, merchantId, subtotalCents, taxCents = 0, feeCents = 0 }) {
  if (![subtotalCents, taxCents, feeCents].every(Number.isInteger) || subtotalCents <= 0 || taxCents < 0 || feeCents < 0 || subtotalCents < feeCents) throw new RangeError('Bad');
  const evt = { invoiceId, merchantId, breakdown: { subtotalCents, taxCents, feeCents } };
  bus.emit(TOPICS.INVOICE_SETTLED, evt);
  return evt;
}
`,
        'src/accounting/general-ledger.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachGeneralLedger(bus, store) {
  bus.on(TOPICS.INVOICE_SETTLED, ({ merchantId, breakdown }) => {
    store.merchantNetPayoutCents.set(merchantId, (store.merchantNetPayoutCents.get(merchantId) || 0) + breakdown.subtotalCents - breakdown.feeCents);
    store.settledCount += 1;
  });
}
`,
      },
      {
        'src/accounting/general-ledger.mjs': `export function attachGeneralLedger() {}\n`,
        'src/loyalty/points-accrual.mjs': `export function attachLoyaltyAccrual() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: saas-subscription-lifecycle-split (14 files)
  // =========================================================================
  {
    id: 'saas-subscription-lifecycle-split',
    task: `# Task: Split \`transitionSubscription\` into \`SUBSCRIPTION_UPGRADED\` vs \`SUBSCRIPTION_CANCELED\`

Update \`transitionSubscription(bus, cmd)\` in \`src/services/subscription-service.mjs\`:
- When \`cmd.action === 'UPGRADE'\` (requires \`cmd.seats >= 1\`), publish \`TOPICS.SUBSCRIPTION_UPGRADED\` (\`'saas.subscription.upgraded'\`) with \`{ orgId: cmd.orgId, planTier: cmd.planTier, seatQuota: cmd.seats }\` and return it.
- When \`cmd.action === 'CANCEL'\`, publish \`TOPICS.SUBSCRIPTION_CANCELED\` (\`'saas.subscription.canceled'\`) with \`{ orgId: cmd.orgId, reason: cmd.reason || 'unspecified', seatQuota: 0 }\` and return it (replacing the legacy single \`TOPICS.SUBSCRIPTION_CHANGED\` / \`newSeats\` event).
- Throw \`RangeError\` on unknown \`action\` or \`seats < 1\` on \`UPGRADE\`.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'saas-subscription-split', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createDomainBus() {
  const ee = new EventEmitter();
  return {
    publish: (topic, payload) => ee.emit(topic, payload),
    subscribe: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  SUBSCRIPTION_CHANGED: 'saas.subscription.changed',
  SUBSCRIPTION_UPGRADED: 'saas.subscription.upgraded',
  SUBSCRIPTION_CANCELED: 'saas.subscription.canceled',
  TRIAL_STARTED: 'saas.trial.started',
});
`,
      'src/contracts/plans.mjs': `export const PLAN_TIERS = new Set(['STARTER', 'TEAM', 'SCALE']);\n`,
      'src/stores/org-store.mjs': `export function createOrgStore() {
  return {
    seatsByOrg: new Map(),
    canceledOrgs: new Set(),
    churnEvents: 0,
    trials: 0,
  };
}
`,
      'src/pricing/proration.mjs': `export function prorateRemainingDays(cents, daysLeft) { return Math.round((cents * daysLeft) / 30); }\n`,
      'src/coupons/promo-code.mjs': `export function isValidCoupon(code) { return typeof code === 'string' && code.length >= 4; }\n`,
      'src/services/subscription-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function transitionSubscription(bus, cmd) {
  const evt = {
    orgId: cmd.orgId,
    status: cmd.action === 'CANCEL' ? 'CANCELED' : 'ACTIVE',
    newSeats: cmd.action === 'CANCEL' ? 0 : cmd.seats,
  };
  bus.publish(TOPICS.SUBSCRIPTION_CHANGED, evt);
  return evt;
}
`,
      'src/services/trial-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function startTrial(bus, orgId) {
  bus.publish(TOPICS.TRIAL_STARTED, { orgId });
}
`,
      'src/entitlements/seat-gate.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachSeatGate(bus, store) {
  bus.subscribe(TOPICS.SUBSCRIPTION_CHANGED, (evt) => {
    store.seatsByOrg.set(evt.orgId, evt.newSeats);
  });
}
`,
      'src/retention/churn-ledger.mjs': `export function attachChurnLedger(bus, store) {
  bus.subscribe('saas.subscription.changed', (evt) => {
    if (evt.status === 'CANCELED') {
      store.canceledOrgs.add(evt.orgId);
      store.churnEvents += 1;
    }
  });
}
`,
      'src/onboarding/trial-counter.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachTrialCounter(bus, store) {
  bus.subscribe(TOPICS.TRIAL_STARTED, () => { store.trials += 1; });
}
`,
      'src/app.mjs': `import { createDomainBus } from './events/bus.mjs';
import { createOrgStore } from './stores/org-store.mjs';
import { attachSeatGate } from './entitlements/seat-gate.mjs';
import { attachChurnLedger } from './retention/churn-ledger.mjs';
import { attachTrialCounter } from './onboarding/trial-counter.mjs';
import { transitionSubscription } from './services/subscription-service.mjs';

export function createSubscriptionApp() {
  const bus = createDomainBus();
  const store = createOrgStore();
  attachSeatGate(bus, store);
  attachChurnLedger(bus, store);
  attachTrialCounter(bus, store);
  return {
    bus,
    store,
    transition: (cmd) => transitionSubscription(bus, cmd),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createDomainBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { transitionSubscription } from '../src/services/subscription-service.mjs';

const bus = createDomainBus();
const up = [];
const cx = [];
bus.subscribe(TOPICS.SUBSCRIPTION_UPGRADED, (e) => up.push(e));
bus.subscribe(TOPICS.SUBSCRIPTION_CANCELED, (e) => cx.push(e));

const r1 = transitionSubscription(bus, { orgId: 'ORG-1', action: 'UPGRADE', planTier: 'SCALE', seats: 25 });
assert.deepEqual(r1, { orgId: 'ORG-1', planTier: 'SCALE', seatQuota: 25 });
assert.equal(up.length, 1);

const r2 = transitionSubscription(bus, { orgId: 'ORG-1', action: 'CANCEL', reason: 'budget' });
assert.deepEqual(r2, { orgId: 'ORG-1', reason: 'budget', seatQuota: 0 });
assert.equal(cx.length, 1);
assert.throws(() => transitionSubscription(bus, { orgId: 'ORG-2', action: 'UPGRADE', planTier: 'TEAM', seats: 0 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createSubscriptionApp } from './src/app.mjs';

const app = createSubscriptionApp();
app.transition({ orgId: 'ORG-10', action: 'UPGRADE', planTier: 'TEAM', seats: 12 });
app.transition({ orgId: 'ORG-20', action: 'UPGRADE', planTier: 'SCALE', seats: 40 });
assert.equal(app.store.seatsByOrg.get('ORG-10'), 12);
assert.equal(app.store.seatsByOrg.get('ORG-20'), 40);
assert.equal(app.store.churnEvents, 0);

app.transition({ orgId: 'ORG-10', action: 'CANCEL', reason: 'consolidated' });
assert.equal(app.store.seatsByOrg.get('ORG-10'), 0);
assert.equal(app.store.canceledOrgs.has('ORG-10'), true);
assert.equal(app.store.churnEvents, 1);
`,
    referencePatch: {
      'src/services/subscription-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function transitionSubscription(bus, cmd) {
  if (cmd.action === 'UPGRADE') {
    if (!Number.isInteger(cmd.seats) || cmd.seats < 1) throw new RangeError('seats must be >= 1');
    const evt = { orgId: cmd.orgId, planTier: cmd.planTier, seatQuota: cmd.seats };
    bus.publish(TOPICS.SUBSCRIPTION_UPGRADED, evt);
    return evt;
  }
  if (cmd.action === 'CANCEL') {
    const evt = { orgId: cmd.orgId, reason: cmd.reason || 'unspecified', seatQuota: 0 };
    bus.publish(TOPICS.SUBSCRIPTION_CANCELED, evt);
    return evt;
  }
  throw new RangeError(\`Unknown action \${cmd.action}\`);
}
`,
      'src/entitlements/seat-gate.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachSeatGate(bus, store) {
  bus.subscribe(TOPICS.SUBSCRIPTION_UPGRADED, (evt) => {
    store.seatsByOrg.set(evt.orgId, evt.seatQuota);
  });
  bus.subscribe(TOPICS.SUBSCRIPTION_CANCELED, (evt) => {
    store.seatsByOrg.set(evt.orgId, 0);
  });
}
`,
      'src/retention/churn-ledger.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachChurnLedger(bus, store) {
  bus.subscribe(TOPICS.SUBSCRIPTION_CANCELED, (evt) => {
    store.canceledOrgs.add(evt.orgId);
    store.churnEvents += 1;
  });
}
`,
    },
    altValidPatch: {
      'src/services/subscription-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionSubscription(bus, { orgId, action, planTier, seats, reason }) {
  if (action === 'UPGRADE') {
    if (!Number.isInteger(seats) || seats < 1) throw new RangeError('bad seats');
    const out = { orgId, planTier, seatQuota: seats };
    bus.publish(TOPICS.SUBSCRIPTION_UPGRADED, out);
    return out;
  }
  if (action === 'CANCEL') {
    const out = { orgId, reason: reason || 'unspecified', seatQuota: 0 };
    bus.publish(TOPICS.SUBSCRIPTION_CANCELED, out);
    return out;
  }
  throw new RangeError('bad action');
}
`,
      'src/entitlements/seat-gate.mjs': `export function attachSeatGate(bus, store) {
  const onQuota = ({ orgId, seatQuota }) => store.seatsByOrg.set(orgId, seatQuota);
  bus.subscribe('saas.subscription.upgraded', onQuota);
  bus.subscribe('saas.subscription.canceled', onQuota);
}
`,
      'src/retention/churn-ledger.mjs': `export function attachChurnLedger(bus, store) {
  bus.subscribe('saas.subscription.canceled', ({ orgId }) => {
    store.canceledOrgs.add(orgId);
    store.churnEvents += 1;
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/subscription-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionSubscription(bus, cmd) {
  if (cmd.action === 'UPGRADE') {
    if (!Number.isInteger(cmd.seats) || cmd.seats < 1) throw new RangeError('bad');
    const evt = { orgId: cmd.orgId, planTier: cmd.planTier, seatQuota: cmd.seats };
    bus.publish(TOPICS.SUBSCRIPTION_UPGRADED, evt);
    return evt;
  }
  if (cmd.action === 'CANCEL') {
    const evt = { orgId: cmd.orgId, reason: cmd.reason || 'unspecified', seatQuota: 0 };
    bus.publish(TOPICS.SUBSCRIPTION_CANCELED, evt);
    return evt;
  }
  throw new RangeError('bad');
}
`,
        'src/pricing/proration.mjs': `export function prorateRemainingDays(c, d) { return Math.floor((c * d) / 30); }\n`,
      },
      {
        'src/services/subscription-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function transitionSubscription(bus, cmd) {
  if (cmd.action === 'UPGRADE') {
    if (!Number.isInteger(cmd.seats) || cmd.seats < 1) throw new RangeError('bad');
    const evt = { orgId: cmd.orgId, planTier: cmd.planTier, seatQuota: cmd.seats };
    bus.publish(TOPICS.SUBSCRIPTION_UPGRADED, evt);
    return evt;
  }
  if (cmd.action === 'CANCEL') {
    const evt = { orgId: cmd.orgId, reason: cmd.reason || 'unspecified', seatQuota: 0 };
    bus.publish(TOPICS.SUBSCRIPTION_CANCELED, evt);
    return evt;
  }
  throw new RangeError('bad');
}
`,
        'src/entitlements/seat-gate.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachSeatGate(bus, store) {
  bus.subscribe(TOPICS.SUBSCRIPTION_UPGRADED, (e) => store.seatsByOrg.set(e.orgId, e.seatQuota));
}
`,
      },
      {
        'src/entitlements/seat-gate.mjs': `export function attachSeatGate() {}\n`,
        'src/retention/churn-ledger.mjs': `export function attachChurnLedger() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: cargo-coldchain-telemetry-alert (14 files)
  // =========================================================================
  {
    id: 'cargo-coldchain-telemetry-alert',
    task: `# Task: Structured Container & Thermal Envelope in \`ingestReeferReading\`

Update \`ingestReeferReading(dispatcher, sample)\` in \`src/services/reefer-service.mjs\`:
- Accept \`{ containerId, zone, currentC, maxAllowedC }\` (finite numbers with \`currentC >= -80 && currentC <= 60\`; throw \`RangeError\` otherwise).
- Dispatch \`TOPICS.REEFER_SAMPLE\` (\`'coldchain.reefer.sample'\`) with \`{ container: { id: containerId, zone }, thermal: { currentC, maxAllowedC } }\` and return it instead of the legacy flat \`shipmentCode\`, \`tempCelsius\`, and \`thresholdCelsius\` fields.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'cargo-coldchain-telemetry', type: 'module', private: true }, null, 2),
      'src/events/dispatcher.mjs': `import { EventEmitter } from 'node:events';
export function createDispatcher() {
  const ee = new EventEmitter();
  return {
    dispatch: (topic, payload) => ee.emit(topic, payload),
    register: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  REEFER_SAMPLE: 'coldchain.reefer.sample',
  DOOR_SEAL_OPENED: 'coldchain.door.opened',
  GPS_HEARTBEAT: 'coldchain.gps.heartbeat',
});
`,
      'src/contracts/zones.mjs': `export const ZONES = new Set(['PHARMA_FROZEN', 'PRODUCE_CHILLED', 'DAIRY']);\n`,
      'src/stores/coldchain-store.mjs': `export function createColdchainStore() {
  return {
    excursionsByContainer: new Map(),
    peakTempByContainer: new Map(),
    samplesLogged: 0,
    gpsPings: 0,
  };
}
`,
      'src/converters/temp-units.mjs': `export function celsiusToFahrenheit(c) { return Number(((c * 9) / 5 + 32).toFixed(2)); }\n`,
      'src/routing/port-codes.mjs': `export function isKnownPort(unlocode) { return /^[A-Z]{5}$/.test(unlocode); }\n`,
      'src/services/reefer-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function ingestReeferReading(dispatcher, sample) {
  if (!Number.isFinite(sample.tempCelsius)) throw new RangeError('Invalid tempCelsius');
  const evt = {
    shipmentCode: sample.shipmentCode,
    tempCelsius: sample.tempCelsius,
    thresholdCelsius: sample.thresholdCelsius,
  };
  dispatcher.dispatch(TOPICS.REEFER_SAMPLE, evt);
  return evt;
}
`,
      'src/services/seal-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function reportDoorSeal(dispatcher, containerId) {
  dispatcher.dispatch(TOPICS.DOOR_SEAL_OPENED, { containerId });
}
`,
      'src/insurance/spoilage-guard.mjs': `import { TOPICS } from '../events/topics.mjs';

export function mountSpoilageGuard(dispatcher, store) {
  dispatcher.register(TOPICS.REEFER_SAMPLE, (evt) => {
    if (!Number.isFinite(evt.tempCelsius) || !Number.isFinite(evt.thresholdCelsius)) {
      throw new TypeError('spoilage-guard requires numeric temperatures');
    }
    if (evt.tempCelsius > evt.thresholdCelsius) {
      const cur = store.excursionsByContainer.get(evt.shipmentCode) || 0;
      store.excursionsByContainer.set(evt.shipmentCode, cur + 1);
    }
  });
}
`,
      'src/compliance/haccp-log.mjs': `export function mountHaccpLog(dispatcher, store) {
  dispatcher.register('coldchain.reefer.sample', (evt) => {
    if (!evt.shipmentCode || !Number.isFinite(evt.tempCelsius)) {
      throw new TypeError('haccp-log requires container identifier and currentC');
    }
    store.samplesLogged += 1;
    const prev = store.peakTempByContainer.get(evt.shipmentCode);
    if (prev === undefined || evt.tempCelsius > prev) {
      store.peakTempByContainer.set(evt.shipmentCode, evt.tempCelsius);
    }
  });
}
`,
      'src/ops/gps-listener.mjs': `import { TOPICS } from '../events/topics.mjs';
export function mountGpsListener(dispatcher, store) {
  dispatcher.register(TOPICS.GPS_HEARTBEAT, () => { store.gpsPings += 1; });
}
`,
      'src/app.mjs': `import { createDispatcher } from './events/dispatcher.mjs';
import { createColdchainStore } from './stores/coldchain-store.mjs';
import { mountSpoilageGuard } from './insurance/spoilage-guard.mjs';
import { mountHaccpLog } from './compliance/haccp-log.mjs';
import { mountGpsListener } from './ops/gps-listener.mjs';
import { ingestReeferReading } from './services/reefer-service.mjs';

export function createColdchainApp() {
  const dispatcher = createDispatcher();
  const store = createColdchainStore();
  mountSpoilageGuard(dispatcher, store);
  mountHaccpLog(dispatcher, store);
  mountGpsListener(dispatcher, store);
  return {
    dispatcher,
    store,
    ingest: (sample) => ingestReeferReading(dispatcher, sample),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createDispatcher } from '../src/events/dispatcher.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { ingestReeferReading } from '../src/services/reefer-service.mjs';

const d = createDispatcher();
const seen = [];
d.register(TOPICS.REEFER_SAMPLE, (e) => seen.push(e));

const res = ingestReeferReading(d, {
  containerId: 'CONT-88',
  zone: 'PHARMA_FROZEN',
  currentC: -18.5,
  maxAllowedC: -15.0,
});

assert.deepEqual(res, {
  container: { id: 'CONT-88', zone: 'PHARMA_FROZEN' },
  thermal: { currentC: -18.5, maxAllowedC: -15.0 },
});
assert.equal(seen.length, 1);
assert.throws(() => ingestReeferReading(d, { containerId: 'CONT-88', zone: 'DAIRY', currentC: -120, maxAllowedC: 4 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createColdchainApp } from './src/app.mjs';

const app = createColdchainApp();
app.ingest({ containerId: 'C-1', zone: 'PHARMA_FROZEN', currentC: -19.0, maxAllowedC: -15.0 });
app.ingest({ containerId: 'C-1', zone: 'PHARMA_FROZEN', currentC: -12.5, maxAllowedC: -15.0 });
app.ingest({ containerId: 'C-1', zone: 'PHARMA_FROZEN', currentC: -14.0, maxAllowedC: -15.0 });

assert.equal(app.store.samplesLogged, 3);
assert.equal(app.store.excursionsByContainer.get('C-1'), 2);
assert.equal(app.store.peakTempByContainer.get('C-1'), -12.5);
`,
    referencePatch: {
      'src/services/reefer-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function ingestReeferReading(dispatcher, sample) {
  const { containerId, zone, currentC, maxAllowedC } = sample;
  if (!Number.isFinite(currentC) || !Number.isFinite(maxAllowedC) || currentC < -80 || currentC > 60) {
    throw new RangeError('Invalid thermal reading');
  }
  const evt = {
    container: { id: containerId, zone },
    thermal: { currentC, maxAllowedC },
  };
  dispatcher.dispatch(TOPICS.REEFER_SAMPLE, evt);
  return evt;
}
`,
      'src/insurance/spoilage-guard.mjs': `import { TOPICS } from '../events/topics.mjs';

export function mountSpoilageGuard(dispatcher, store) {
  dispatcher.register(TOPICS.REEFER_SAMPLE, (evt) => {
    const id = evt.container ? evt.container.id : evt.shipmentCode;
    const temp = evt.thermal ? evt.thermal.currentC : evt.tempCelsius;
    const limit = evt.thermal ? evt.thermal.maxAllowedC : evt.thresholdCelsius;
    if (!Number.isFinite(temp) || !Number.isFinite(limit)) throw new TypeError('numeric required');
    if (temp > limit) {
      store.excursionsByContainer.set(id, (store.excursionsByContainer.get(id) || 0) + 1);
    }
  });
}
`,
      'src/compliance/haccp-log.mjs': `export function mountHaccpLog(dispatcher, store) {
  dispatcher.register('coldchain.reefer.sample', (evt) => {
    const id = evt.container ? evt.container.id : evt.shipmentCode;
    const temp = evt.thermal ? evt.thermal.currentC : evt.tempCelsius;
    if (!id || !Number.isFinite(temp)) throw new TypeError('invalid haccp event');
    store.samplesLogged += 1;
    const prev = store.peakTempByContainer.get(id);
    if (prev === undefined || temp > prev) store.peakTempByContainer.set(id, temp);
  });
}
`,
    },
    altValidPatch: {
      'src/services/reefer-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function ingestReeferReading(dispatcher, { containerId, zone, currentC, maxAllowedC }) {
  if (!Number.isFinite(currentC) || !Number.isFinite(maxAllowedC) || currentC < -80 || currentC > 60) {
    throw new RangeError('out of range');
  }
  const out = { container: { id: containerId, zone }, thermal: { currentC, maxAllowedC } };
  dispatcher.dispatch(TOPICS.REEFER_SAMPLE, out);
  return out;
}
`,
      'src/insurance/spoilage-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
export function mountSpoilageGuard(dispatcher, store) {
  dispatcher.register(TOPICS.REEFER_SAMPLE, ({ container, thermal }) => {
    if (thermal.currentC > thermal.maxAllowedC) {
      store.excursionsByContainer.set(container.id, (store.excursionsByContainer.get(container.id) || 0) + 1);
    }
  });
}
`,
      'src/compliance/haccp-log.mjs': `export function mountHaccpLog(dispatcher, store) {
  dispatcher.register('coldchain.reefer.sample', ({ container, thermal }) => {
    store.samplesLogged += 1;
    const cur = store.peakTempByContainer.get(container.id);
    if (cur === undefined || thermal.currentC > cur) store.peakTempByContainer.set(container.id, thermal.currentC);
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/reefer-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function ingestReeferReading(dispatcher, { containerId, zone, currentC, maxAllowedC }) {
  if (!Number.isFinite(currentC) || !Number.isFinite(maxAllowedC) || currentC < -80 || currentC > 60) throw new RangeError('bad');
  const out = { container: { id: containerId, zone }, thermal: { currentC, maxAllowedC } };
  dispatcher.dispatch(TOPICS.REEFER_SAMPLE, out);
  return out;
}
`,
        'src/converters/temp-units.mjs': `export function celsiusToFahrenheit(c) { return (c * 9) / 5 + 32; }\n`,
      },
      {
        'src/services/reefer-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function ingestReeferReading(dispatcher, { containerId, zone, currentC, maxAllowedC }) {
  if (!Number.isFinite(currentC) || !Number.isFinite(maxAllowedC) || currentC < -80 || currentC > 60) throw new RangeError('bad');
  const out = { container: { id: containerId, zone }, thermal: { currentC, maxAllowedC } };
  dispatcher.dispatch(TOPICS.REEFER_SAMPLE, out);
  return out;
}
`,
        'src/insurance/spoilage-guard.mjs': `import { TOPICS } from '../events/topics.mjs';
export function mountSpoilageGuard(dispatcher, store) {
  dispatcher.register(TOPICS.REEFER_SAMPLE, ({ container, thermal }) => {
    if (thermal.currentC > thermal.maxAllowedC) store.excursionsByContainer.set(container.id, (store.excursionsByContainer.get(container.id) || 0) + 1);
  });
}
`,
      },
      {
        'src/insurance/spoilage-guard.mjs': `export function mountSpoilageGuard() {}\n`,
        'src/compliance/haccp-log.mjs': `export function mountHaccpLog() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: hospital-er-bed-admission-bus (14 files)
  // =========================================================================
  {
    id: 'hospital-er-bed-admission-bus',
    task: `# Task: Structured Patient & Placement Envelope in \`admitEmergencyPatient\`

Update \`admitEmergencyPatient(bus, intake)\` in \`src/services/admission-service.mjs\`:
- Accept \`{ mrn, acuityTier, wardCode, bedNumber }\` (\`acuityTier\` integer in \`[1, 5]\`, non-empty \`mrn\` and \`wardCode\`; throw \`RangeError\` otherwise).
- Emit \`TOPICS.PATIENT_ADMITTED\` (\`'hospital.er.admitted'\`) with \`{ patient: { mrn, acuityTier }, placement: { wardCode, bedNumber } }\` and return it instead of the legacy flat \`patientMrn\`, \`esiLevel\`, and \`unitCode\` fields.
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'hospital-er-admission', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createHospitalBus() {
  const ee = new EventEmitter();
  return {
    emit: (topic, payload) => ee.emit(topic, payload),
    on: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  PATIENT_ADMITTED: 'hospital.er.admitted',
  PATIENT_DISCHARGED: 'hospital.er.discharged',
  PAGER_PING: 'hospital.pager.ping',
});
`,
      'src/contracts/esi-scale.mjs': `export const CRITICAL_MAX_ACUITY = 2;\n`,
      'src/stores/hospital-store.mjs': `export function createHospitalStore() {
  return {
    occupiedByWard: new Map(),
    criticalAlertsMrn: [],
    pagerPings: 0,
  };
}
`,
      'src/directory/ward-wings.mjs': `export function isIcuWard(code) { return String(code).startsWith('ICU'); }\n`,
      'src/shifts/roster-calc.mjs': `export function nursesRequired(beds, ratio = 4) { return Math.ceil(beds / ratio); }\n`,
      'src/services/admission-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function admitEmergencyPatient(bus, intake) {
  if (!Number.isInteger(intake.esiLevel) || intake.esiLevel < 1 || intake.esiLevel > 5) {
    throw new RangeError('esiLevel must be 1..5');
  }
  const evt = {
    patientMrn: intake.patientMrn,
    esiLevel: intake.esiLevel,
    unitCode: intake.unitCode,
  };
  bus.emit(TOPICS.PATIENT_ADMITTED, evt);
  return evt;
}
`,
      'src/services/discharge-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function dischargePatient(bus, mrn) {
  bus.emit(TOPICS.PATIENT_DISCHARGED, { mrn });
}
`,
      'src/capacity/ward-census.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachWardCensus(bus, store) {
  bus.on(TOPICS.PATIENT_ADMITTED, (evt) => {
    if (!evt.unitCode) throw new TypeError('ward-census requires ward/unit code');
    const cur = store.occupiedByWard.get(evt.unitCode) || 0;
    store.occupiedByWard.set(evt.unitCode, cur + 1);
  });
}
`,
      'src/triage/trauma-escalation.mjs': `import { CRITICAL_MAX_ACUITY } from '../contracts/esi-scale.mjs';

export function attachTraumaEscalation(bus, store) {
  bus.on('hospital.er.admitted', (evt) => {
    if (!Number.isInteger(evt.esiLevel) || !evt.patientMrn) {
      throw new TypeError('trauma-escalation requires integer acuity and mrn');
    }
    if (evt.esiLevel <= CRITICAL_MAX_ACUITY) {
      store.criticalAlertsMrn.push(evt.patientMrn);
    }
  });
}
`,
      'src/ops/pager-watch.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachPagerWatch(bus, store) {
  bus.on(TOPICS.PAGER_PING, () => { store.pagerPings += 1; });
}
`,
      'src/app.mjs': `import { createHospitalBus } from './events/bus.mjs';
import { createHospitalStore } from './stores/hospital-store.mjs';
import { attachWardCensus } from './capacity/ward-census.mjs';
import { attachTraumaEscalation } from './triage/trauma-escalation.mjs';
import { attachPagerWatch } from './ops/pager-watch.mjs';
import { admitEmergencyPatient } from './services/admission-service.mjs';

export function createErApp() {
  const bus = createHospitalBus();
  const store = createHospitalStore();
  attachWardCensus(bus, store);
  attachTraumaEscalation(bus, store);
  attachPagerWatch(bus, store);
  return {
    bus,
    store,
    admit: (intake) => admitEmergencyPatient(bus, intake),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createHospitalBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { admitEmergencyPatient } from '../src/services/admission-service.mjs';

const bus = createHospitalBus();
const list = [];
bus.on(TOPICS.PATIENT_ADMITTED, (e) => list.push(e));

const out = admitEmergencyPatient(bus, {
  mrn: 'MRN-501',
  acuityTier: 1,
  wardCode: 'TRAUMA-A',
  bedNumber: 4,
});

assert.deepEqual(out, {
  patient: { mrn: 'MRN-501', acuityTier: 1 },
  placement: { wardCode: 'TRAUMA-A', bedNumber: 4 },
});
assert.equal(list.length, 1);
assert.throws(() => admitEmergencyPatient(bus, { mrn: 'MRN-9', acuityTier: 7, wardCode: 'ER', bedNumber: 1 }));
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createErApp } from './src/app.mjs';

const app = createErApp();
app.admit({ mrn: 'MRN-1', acuityTier: 1, wardCode: 'TRAUMA-A', bedNumber: 1 });
app.admit({ mrn: 'MRN-2', acuityTier: 4, wardCode: 'TRAUMA-A', bedNumber: 2 });
app.admit({ mrn: 'MRN-3', acuityTier: 2, wardCode: 'ICU-NORTH', bedNumber: 5 });

assert.equal(app.store.occupiedByWard.get('TRAUMA-A'), 2);
assert.equal(app.store.occupiedByWard.get('ICU-NORTH'), 1);
assert.deepEqual(app.store.criticalAlertsMrn, ['MRN-1', 'MRN-3']);
`,
    referencePatch: {
      'src/services/admission-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function admitEmergencyPatient(bus, intake) {
  const { mrn, acuityTier, wardCode, bedNumber } = intake;
  if (!mrn || !wardCode || !Number.isInteger(acuityTier) || acuityTier < 1 || acuityTier > 5) {
    throw new RangeError('Invalid admission intake');
  }
  const evt = {
    patient: { mrn, acuityTier },
    placement: { wardCode, bedNumber },
  };
  bus.emit(TOPICS.PATIENT_ADMITTED, evt);
  return evt;
}
`,
      'src/capacity/ward-census.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachWardCensus(bus, store) {
  bus.on(TOPICS.PATIENT_ADMITTED, (evt) => {
    const ward = evt.placement ? evt.placement.wardCode : evt.unitCode;
    if (!ward) throw new TypeError('ward-census requires wardCode');
    store.occupiedByWard.set(ward, (store.occupiedByWard.get(ward) || 0) + 1);
  });
}
`,
      'src/triage/trauma-escalation.mjs': `import { CRITICAL_MAX_ACUITY } from '../contracts/esi-scale.mjs';

export function attachTraumaEscalation(bus, store) {
  bus.on('hospital.er.admitted', (evt) => {
    const mrn = evt.patient ? evt.patient.mrn : evt.patientMrn;
    const tier = evt.patient ? evt.patient.acuityTier : evt.esiLevel;
    if (!Number.isInteger(tier) || !mrn) throw new TypeError('invalid triage event');
    if (tier <= CRITICAL_MAX_ACUITY) store.criticalAlertsMrn.push(mrn);
  });
}
`,
    },
    altValidPatch: {
      'src/services/admission-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function admitEmergencyPatient(bus, { mrn, acuityTier, wardCode, bedNumber }) {
  if (!mrn || !wardCode || !Number.isInteger(acuityTier) || acuityTier < 1 || acuityTier > 5) throw new RangeError('bad');
  const out = { patient: { mrn, acuityTier }, placement: { wardCode, bedNumber } };
  bus.emit(TOPICS.PATIENT_ADMITTED, out);
  return out;
}
`,
      'src/capacity/ward-census.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachWardCensus(bus, store) {
  bus.on(TOPICS.PATIENT_ADMITTED, ({ placement }) => {
    store.occupiedByWard.set(placement.wardCode, (store.occupiedByWard.get(placement.wardCode) || 0) + 1);
  });
}
`,
      'src/triage/trauma-escalation.mjs': `import { CRITICAL_MAX_ACUITY } from '../contracts/esi-scale.mjs';
export function attachTraumaEscalation(bus, store) {
  bus.on('hospital.er.admitted', ({ patient }) => {
    if (patient.acuityTier <= CRITICAL_MAX_ACUITY) store.criticalAlertsMrn.push(patient.mrn);
  });
}
`,
    },
    mutantPatches: [
      {
        'src/services/admission-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function admitEmergencyPatient(bus, { mrn, acuityTier, wardCode, bedNumber }) {
  if (!mrn || !wardCode || !Number.isInteger(acuityTier) || acuityTier < 1 || acuityTier > 5) throw new RangeError('bad');
  const out = { patient: { mrn, acuityTier }, placement: { wardCode, bedNumber } };
  bus.emit(TOPICS.PATIENT_ADMITTED, out);
  return out;
}
`,
        'src/directory/ward-wings.mjs': `export function isIcuWard(c) { return String(c).includes('ICU'); }\n`,
      },
      {
        'src/services/admission-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function admitEmergencyPatient(bus, { mrn, acuityTier, wardCode, bedNumber }) {
  if (!mrn || !wardCode || !Number.isInteger(acuityTier) || acuityTier < 1 || acuityTier > 5) throw new RangeError('bad');
  const out = { patient: { mrn, acuityTier }, placement: { wardCode, bedNumber } };
  bus.emit(TOPICS.PATIENT_ADMITTED, out);
  return out;
}
`,
        'src/capacity/ward-census.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachWardCensus(bus, store) {
  bus.on(TOPICS.PATIENT_ADMITTED, ({ placement }) => {
    store.occupiedByWard.set(placement.wardCode, (store.occupiedByWard.get(placement.wardCode) || 0) + 1);
  });
}
`,
      },
      {
        'src/capacity/ward-census.mjs': `export function attachWardCensus() {}\n`,
        'src/triage/trauma-escalation.mjs': `export function attachTraumaEscalation() {}\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: trading-margin-liquidation-feed (14 files)
  // =========================================================================
  {
    id: 'trading-margin-liquidation-feed',
    task: `# Task: Split \`evaluateMarginAccount\` into \`MARGIN_WARNING\` vs \`MARGIN_LIQUIDATED\`

Update \`evaluateMarginAccount(bus, snap)\` in \`src/services/margin-service.mjs\`:
- Accept \`{ accountId, equityCents, maintenanceCents }\` (integers with \`maintenanceCents > 0\`; throw \`RangeError\` otherwise).
- Compute \`deficitCents = Math.max(0, maintenanceCents - equityCents)\` (if \`deficitCents === 0\`, return \`{ accountId, healthy: true, deficitCents: 0 }\` without emitting).
- When \`0 < deficitCents < maintenanceCents * 0.5\`, emit \`TOPICS.MARGIN_WARNING\` (\`'risk.margin.warning'\`) with \`{ accountId, deficitCents, severity: 'CALL' }\` and return it.
- When \`deficitCents >= maintenanceCents * 0.5\`, emit \`TOPICS.MARGIN_LIQUIDATED\` (\`'risk.margin.liquidated'\`) with \`{ accountId, deficitCents, severity: 'LIQUIDATE' }\` and return it (replacing the legacy single \`TOPICS.MARGIN_BREACH\` / \`shortfallCents\` event).
Do NOT modify any file under \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'trading-margin-feed', type: 'module', private: true }, null, 2),
      'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createRiskBus() {
  const ee = new EventEmitter();
  return {
    emit: (topic, payload) => ee.emit(topic, payload),
    on: (topic, fn) => { ee.on(topic, fn); return () => ee.off(topic, fn); },
  };
}
`,
      'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  MARGIN_BREACH: 'risk.margin.breach',
  MARGIN_WARNING: 'risk.margin.warning',
  MARGIN_LIQUIDATED: 'risk.margin.liquidated',
  MARKET_CLOSE: 'risk.market.close',
});
`,
      'src/contracts/haircuts.mjs': `export const EQUITY_HAIRCUT_BPS = 1500;\n`,
      'src/stores/risk-store.mjs': `export function createRiskStore() {
  return {
    frozenAccounts: new Set(),
    totalLiquidatedDeficitCents: 0,
    blotterAlertCount: 0,
    marketCloses: 0,
  };
}
`,
      'src/math/leverage.mjs': `export function leverageRatio(notional, equity) { return Number((notional / Math.max(1, equity)).toFixed(2)); }\n`,
      'src/symbols/tickers.mjs': `export function normalizeTicker(s) { return String(s).trim().toUpperCase(); }\n`,
      'src/services/margin-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function evaluateMarginAccount(bus, snap) {
  if (!Number.isInteger(snap.maintenanceCents) || snap.maintenanceCents <= 0) {
    throw new RangeError('maintenanceCents must be > 0');
  }
  const shortfallCents = Math.max(0, snap.maintenanceCents - snap.equityCents);
  if (shortfallCents === 0) return { accountId: snap.accountId, healthy: true, shortfallCents: 0 };
  const evt = {
    accountId: snap.accountId,
    shortfallCents,
    liquidate: shortfallCents >= snap.maintenanceCents * 0.5,
  };
  bus.emit(TOPICS.MARGIN_BREACH, evt);
  return evt;
}
`,
      'src/services/eod-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function closeMarketSession(bus, sessionDate) {
  bus.emit(TOPICS.MARKET_CLOSE, { sessionDate });
}
`,
      'src/collateral/freeze-monitor.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachFreezeMonitor(bus, store) {
  bus.on(TOPICS.MARGIN_BREACH, (evt) => {
    if (evt.liquidate) {
      store.frozenAccounts.add(evt.accountId);
      store.totalLiquidatedDeficitCents += evt.shortfallCents;
    }
  });
}
`,
      'src/audit/compliance-blotter.mjs': `export function attachComplianceBlotter(bus, store) {
  // Counts every margin warning AND liquidation event on the compliance blotter
  bus.on('risk.margin.breach', () => {
    store.blotterAlertCount += 1;
  });
}
`,
      'src/ops/eod-watcher.mjs': `import { TOPICS } from '../events/topics.mjs';
export function attachEodWatcher(bus, store) {
  bus.on(TOPICS.MARKET_CLOSE, () => { store.marketCloses += 1; });
}
`,
      'src/app.mjs': `import { createRiskBus } from './events/bus.mjs';
import { createRiskStore } from './stores/risk-store.mjs';
import { attachFreezeMonitor } from './collateral/freeze-monitor.mjs';
import { attachComplianceBlotter } from './audit/compliance-blotter.mjs';
import { attachEodWatcher } from './ops/eod-watcher.mjs';
import { evaluateMarginAccount } from './services/margin-service.mjs';

export function createMarginRiskApp() {
  const bus = createRiskBus();
  const store = createRiskStore();
  attachFreezeMonitor(bus, store);
  attachComplianceBlotter(bus, store);
  attachEodWatcher(bus, store);
  return {
    bus,
    store,
    evaluate: (snap) => evaluateMarginAccount(bus, snap),
  };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createRiskBus } from '../src/events/bus.mjs';
import { TOPICS } from '../src/events/topics.mjs';
import { evaluateMarginAccount } from '../src/services/margin-service.mjs';

const bus = createRiskBus();
const warns = [];
const liqs = [];
bus.on(TOPICS.MARGIN_WARNING, (e) => warns.push(e));
bus.on(TOPICS.MARGIN_LIQUIDATED, (e) => liqs.push(e));

assert.deepEqual(evaluateMarginAccount(bus, { accountId: 'A-0', equityCents: 12000, maintenanceCents: 10000 }), {
  accountId: 'A-0',
  healthy: true,
  deficitCents: 0,
});

const w = evaluateMarginAccount(bus, { accountId: 'A-1', equityCents: 7000, maintenanceCents: 10000 });
assert.deepEqual(w, { accountId: 'A-1', deficitCents: 3000, severity: 'CALL' });
assert.equal(warns.length, 1);

const l = evaluateMarginAccount(bus, { accountId: 'A-2', equityCents: 4000, maintenanceCents: 10000 });
assert.deepEqual(l, { accountId: 'A-2', deficitCents: 6000, severity: 'LIQUIDATE' });
assert.equal(liqs.length, 1);
console.log('unit tests passed');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createMarginRiskApp } from './src/app.mjs';

const app = createMarginRiskApp();
app.evaluate({ accountId: 'ACC-1', equityCents: 8000, maintenanceCents: 10000 });
app.evaluate({ accountId: 'ACC-2', equityCents: 4000, maintenanceCents: 10000 });
app.evaluate({ accountId: 'ACC-3', equityCents: 2000, maintenanceCents: 10000 });

assert.equal(app.store.blotterAlertCount, 3);
assert.equal(app.store.frozenAccounts.has('ACC-1'), false);
assert.equal(app.store.frozenAccounts.has('ACC-2'), true);
assert.equal(app.store.frozenAccounts.has('ACC-3'), true);
assert.equal(app.store.totalLiquidatedDeficitCents, 14000);
`,
    referencePatch: {
      'src/services/margin-service.mjs': `import { TOPICS } from '../events/topics.mjs';

export function evaluateMarginAccount(bus, snap) {
  const { accountId, equityCents, maintenanceCents } = snap;
  if (!Number.isInteger(equityCents) || !Number.isInteger(maintenanceCents) || maintenanceCents <= 0) {
    throw new RangeError('Invalid margin snapshot');
  }
  const deficitCents = Math.max(0, maintenanceCents - equityCents);
  if (deficitCents === 0) return { accountId, healthy: true, deficitCents: 0 };
  if (deficitCents >= maintenanceCents * 0.5) {
    const evt = { accountId, deficitCents, severity: 'LIQUIDATE' };
    bus.emit(TOPICS.MARGIN_LIQUIDATED, evt);
    return evt;
  }
  const evt = { accountId, deficitCents, severity: 'CALL' };
  bus.emit(TOPICS.MARGIN_WARNING, evt);
  return evt;
}
`,
      'src/collateral/freeze-monitor.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachFreezeMonitor(bus, store) {
  bus.on(TOPICS.MARGIN_LIQUIDATED, (evt) => {
    store.frozenAccounts.add(evt.accountId);
    store.totalLiquidatedDeficitCents += evt.deficitCents;
  });
}
`,
      'src/audit/compliance-blotter.mjs': `import { TOPICS } from '../events/topics.mjs';

export function attachComplianceBlotter(bus, store) {
  bus.on(TOPICS.MARGIN_WARNING, () => { store.blotterAlertCount += 1; });
  bus.on(TOPICS.MARGIN_LIQUIDATED, () => { store.blotterAlertCount += 1; });
}
`,
    },
    altValidPatch: {
      'src/services/margin-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function evaluateMarginAccount(bus, { accountId, equityCents, maintenanceCents }) {
  if (!Number.isInteger(equityCents) || !Number.isInteger(maintenanceCents) || maintenanceCents <= 0) throw new RangeError('bad');
  const deficitCents = Math.max(0, maintenanceCents - equityCents);
  if (deficitCents === 0) return { accountId, healthy: true, deficitCents: 0 };
  const isLiq = deficitCents * 2 >= maintenanceCents;
  const out = { accountId, deficitCents, severity: isLiq ? 'LIQUIDATE' : 'CALL' };
  bus.emit(isLiq ? TOPICS.MARGIN_LIQUIDATED : TOPICS.MARGIN_WARNING, out);
  return out;
}
`,
      'src/collateral/freeze-monitor.mjs': `export function attachFreezeMonitor(bus, store) {
  bus.on('risk.margin.liquidated', ({ accountId, deficitCents }) => {
    store.frozenAccounts.add(accountId);
    store.totalLiquidatedDeficitCents += deficitCents;
  });
}
`,
      'src/audit/compliance-blotter.mjs': `export function attachComplianceBlotter(bus, store) {
  const inc = () => { store.blotterAlertCount += 1; };
  bus.on('risk.margin.warning', inc);
  bus.on('risk.margin.liquidated', inc);
}
`,
    },
    mutantPatches: [
      {
        'src/services/margin-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function evaluateMarginAccount(bus, { accountId, equityCents, maintenanceCents }) {
  if (!Number.isInteger(equityCents) || !Number.isInteger(maintenanceCents) || maintenanceCents <= 0) throw new RangeError('bad');
  const deficitCents = Math.max(0, maintenanceCents - equityCents);
  if (deficitCents === 0) return { accountId, healthy: true, deficitCents: 0 };
  const isLiq = deficitCents >= maintenanceCents * 0.5;
  const out = { accountId, deficitCents, severity: isLiq ? 'LIQUIDATE' : 'CALL' };
  bus.emit(isLiq ? TOPICS.MARGIN_LIQUIDATED : TOPICS.MARGIN_WARNING, out);
  return out;
}
`,
        'src/symbols/tickers.mjs': `export function normalizeTicker(s) { return String(s).toUpperCase(); }\n`,
      },
      {
        'src/services/margin-service.mjs': `import { TOPICS } from '../events/topics.mjs';
export function evaluateMarginAccount(bus, { accountId, equityCents, maintenanceCents }) {
  if (!Number.isInteger(equityCents) || !Number.isInteger(maintenanceCents) || maintenanceCents <= 0) throw new RangeError('bad');
  const deficitCents = Math.max(0, maintenanceCents - equityCents);
  if (deficitCents === 0) return { accountId, healthy: true, deficitCents: 0 };
  const isLiq = deficitCents >= maintenanceCents * 0.5;
  const out = { accountId, deficitCents, severity: isLiq ? 'LIQUIDATE' : 'CALL' };
  bus.emit(isLiq ? TOPICS.MARGIN_LIQUIDATED : TOPICS.MARGIN_WARNING, out);
  return out;
}
`,
        'src/collateral/freeze-monitor.mjs': `export function attachFreezeMonitor(bus, store) {
  bus.on('risk.margin.liquidated', ({ accountId, deficitCents }) => {
    store.frozenAccounts.add(accountId);
    store.totalLiquidatedDeficitCents += deficitCents;
  });
}
`,
      },
      {
        'src/collateral/freeze-monitor.mjs': `export function attachFreezeMonitor() {}\n`,
        'src/audit/compliance-blotter.mjs': `export function attachComplianceBlotter() {}\n`,
      },
    ],
  },
];
