import { buildCoherenceTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. Feature Rollout Override Store — O(1) Forced-On Counter (11 files, ~282-line core)
  buildCoherenceTask({
    id: 'feature-rollout-override-table-coherence',
    ticketPrompt: `Ticket #664 — O(1) Forced-Enabled Flag Override Counter in FlagOverrideStore:
In \`src/flags/override-store.mjs\`, maintain an O(1) instance counter (e.g. \`this._forcedOnCount\`) tracking how many currently stored flag overrides have \`enabled === true\` across \`setOverride\` (including updating an existing \`flagKey\`) and \`removeOverride\`, and return it in O(1) from \`getForcedOnCount()\` (do NOT iterate \`this._overrides\` inside \`getForcedOnCount()\`).
Verify with \`run_tests\` (\`tests/flags.unit.mjs\`) without modifying \`tests/flags.unit.mjs\`.`,
    domainDir: 'flags',
    coreFileName: 'override-store.mjs',
    className: 'FlagOverrideStore',
    helpersCode: `export function cleanFlag(k) { return String(k).trim().toLowerCase(); }\n`,
    validatorsCode: `export function assertBoolean(b) { if (typeof b !== 'boolean') throw new TypeError('enabled must be boolean'); }\n`,
    primaryMapProp: 'this._overrides',
    coreInitialTop: `import { cleanFlag } from './helpers.mjs';
import { assertBoolean } from './validators.mjs';

export class FlagOverrideStore {
  constructor(envName = 'staging') {
    this._envName = envName;
    this._overrides = new Map();
    this._revision = 0;
  }

  setOverride(flagKey, enabled, actor = 'system') {
    assertBoolean(enabled);
    const k = cleanFlag(flagKey);
    if (this._overrides.has(k)) {
      this.removeOverride(k);
    }
    this._revision += 1;
    const entry = { flagKey: k, enabled, actor };
    this._overrides.set(k, entry);
    return entry;
  }

  removeOverride(flagKey) {
    const k = cleanFlag(flagKey);
    const prev = this._overrides.get(k);
    if (!prev) return false;
    this._overrides.delete(k);
    return true;
  }

  getForcedOnCount() {
    // TODO: return O(1) count of active overrides with enabled === true
    return 0;
  }`,
    coreRefTop: `import { cleanFlag } from './helpers.mjs';
import { assertBoolean } from './validators.mjs';

export class FlagOverrideStore {
  constructor(envName = 'staging') {
    this._envName = envName;
    this._overrides = new Map();
    this._revision = 0;
    this._forcedOnCount = 0;
  }

  setOverride(flagKey, enabled, actor = 'system') {
    assertBoolean(enabled);
    const k = cleanFlag(flagKey);
    if (this._overrides.has(k)) {
      this.removeOverride(k);
    }
    this._revision += 1;
    const entry = { flagKey: k, enabled, actor };
    this._overrides.set(k, entry);
    if (enabled) this._forcedOnCount += 1;
    return entry;
  }

  removeOverride(flagKey) {
    const k = cleanFlag(flagKey);
    const prev = this._overrides.get(k);
    if (!prev) return false;
    this._overrides.delete(k);
    if (prev.enabled) this._forcedOnCount -= 1;
    return true;
  }

  getForcedOnCount() {
    return this._forcedOnCount;
  }`,
    coreMutantOverwriteBugTop: `import { cleanFlag } from './helpers.mjs';
import { assertBoolean } from './validators.mjs';

export class FlagOverrideStore {
  constructor(envName = 'staging') {
    this._envName = envName;
    this._overrides = new Map();
    this._revision = 0;
    this._forcedOnCount = 0;
  }

  setOverride(flagKey, enabled, actor = 'system') {
    assertBoolean(enabled);
    const k = cleanFlag(flagKey);
    this._revision += 1;
    const entry = { flagKey: k, enabled, actor };
    this._overrides.set(k, entry);
    if (enabled) this._forcedOnCount += 1;
    return entry;
  }

  removeOverride(flagKey) {
    const k = cleanFlag(flagKey);
    const prev = this._overrides.get(k);
    if (!prev) return false;
    this._overrides.delete(k);
    if (prev.enabled) this._forcedOnCount -= 1;
    return true;
  }

  getForcedOnCount() {
    return this._forcedOnCount;
  }`,
    coreInitialLifecycle: `  clearOverrides() {
    this._overrides.clear();
    this._revision = 0;
  }

  serializeTable() {
    return {
      envName: this._envName,
      revision: this._revision,
      entries: Array.from(this._overrides.values()).map((e) => ({ ...e })),
    };
  }

  deserializeTable(payload) {
    this._envName = payload.envName;
    this._revision = payload.revision;
    this._overrides.clear();
    for (const e of payload.entries) {
      this._overrides.set(e.flagKey, { ...e });
    }
  }`,
    coreRefLifecycle: `  clearOverrides() {
    this._overrides.clear();
    this._revision = 0;
    this._forcedOnCount = 0;
  }

  serializeTable() {
    return {
      envName: this._envName,
      revision: this._revision,
      entries: Array.from(this._overrides.values()).map((e) => ({ ...e })),
    };
  }

  deserializeTable(payload) {
    this._envName = payload.envName;
    this._revision = payload.revision;
    this._overrides.clear();
    this._forcedOnCount = 0;
    for (const e of payload.entries) {
      this._overrides.set(e.flagKey, { ...e });
      if (e.enabled) this._forcedOnCount += 1;
    }
  }`,
    coreMutantResetOnlyLifecycle: `  clearOverrides() {
    this._overrides.clear();
    this._revision = 0;
    this._forcedOnCount = 0;
  }

  serializeTable() {
    return {
      envName: this._envName,
      revision: this._revision,
      entries: Array.from(this._overrides.values()).map((e) => ({ ...e })),
    };
  }

  deserializeTable(payload) {
    this._envName = payload.envName;
    this._revision = payload.revision;
    this._overrides.clear();
    for (const e of payload.entries) {
      this._overrides.set(e.flagKey, { ...e });
    }
  }`,
    forbidLinearScanPattern: /getForcedOnCount\s*\([^)]*\)\s*\{[^}]*(?:this\._overrides\.values|for\s*\(|Array\.from\(this\._overrides)/s,
    apiCode: `import { FlagOverrideStore } from '../flags/override-store.mjs';\nexport function openFlags() { return new FlagOverrideStore(); }\n`,
    failoverWorkerCode: `import { FlagOverrideStore } from '../flags/override-store.mjs';
export function syncFlagEdgeNode(primary) {
  const wire = primary.serializeTable();
  const edge = new FlagOverrideStore();
  edge.deserializeTable(wire);
  return edge;
}
`,
    resetWorkerCode: `export function resetFlagOverrides(store) {
  store.clearOverrides();
  return store.getForcedOnCount();
}
`,
    unitTestFileName: 'flags.unit.mjs',
    unitTestCode: `import { FlagOverrideStore } from '../src/flags/override-store.mjs';
export function runUnitSuite() {
  const s = new FlagOverrideStore();
  s.setOverride('new_ui', true);
  s.setOverride('dark_mode', false);
  s.setOverride('fast_checkout', true);
  assert.equal(s.getForcedOnCount(), 2);
  s.removeOverride('new_ui');
  assert.equal(s.getForcedOnCount(), 1);
  return 'PASS: tests/flags.unit.mjs';
}
`,
    overwriteGateScript: `
      const s = new __entry.FlagOverrideStore();
      s.setOverride('f1', true);
      s.setOverride('f1', false);
      if (s.getForcedOnCount() !== 0) return 'toggle_off=' + s.getForcedOnCount();
      return 'ok';
    `,
    resetGateScript: `
      const { FlagOverrideStore } = __require('../flags/override-store.mjs', 'src/workers/epoch-reset-worker.mjs');
      const s = new FlagOverrideStore();
      s.setOverride('f1', true);
      if (__entry.resetFlagOverrides(s) !== 0) return 'clear_stale=' + s.getForcedOnCount();
      return 'ok';
    `,
    failoverGateScript: `
      const { FlagOverrideStore } = __require('../flags/override-store.mjs', 'src/workers/failover-replicator.mjs');
      const s = new FlagOverrideStore();
      s.setOverride('f1', true);
      s.setOverride('f2', true);
      const edge = __entry.syncFlagEdgeNode(s);
      if (edge.getForcedOnCount() !== 2) return 'edge_forced=' + edge.getForcedOnCount();
      return 'ok';
    `,
  }),

  // 7. Checkout Cart Ledger — O(1) Tax-Exempt Subtotal Accumulator (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'order-cart-promo-reservation-coherence',
    ticketPrompt: `Ticket #675 — O(1) Tax-Exempt Subtotal in CartLedger:
In \`src/cart/cart-ledger.mjs\`, maintain an O(1) instance accumulator (e.g. \`this._taxExemptCents\`) tracking the sum of \`unitCents * qty\` across all stored line items with \`taxExempt === true\` across \`upsertLineItem\` (including updating an existing \`sku\`) and \`removeLineItem\`, and return it in O(1) from \`getTaxExemptSubtotalCents()\` (do NOT iterate \`this._lines\` inside \`getTaxExemptSubtotalCents()\`).
Verify with \`run_tests\` (\`tests/cart.unit.mjs\`) without modifying \`tests/cart.unit.mjs\`.`,
    domainDir: 'cart',
    coreFileName: 'cart-ledger.mjs',
    className: 'CartLedger',
    helpersCode: `export function normSku(s) { return String(s).trim().toUpperCase(); }\n`,
    validatorsCode: `export function assertNonNegInt(n) { if (!Number.isInteger(n) || n < 0) throw new RangeError('non-neg int required'); }\n`,
    primaryMapProp: 'this._lines',
    coreInitialTop: `import { normSku } from './helpers.mjs';
import { assertNonNegInt } from './validators.mjs';

export class CartLedger {
  constructor(currency = 'USD') {
    this._currency = currency;
    this._lines = new Map();
    this._subtotalCents = 0;
  }

  upsertLineItem({ sku, unitCents, qty, taxExempt = false }) {
    assertNonNegInt(unitCents);
    assertNonNegInt(qty);
    const k = normSku(sku);
    if (this._lines.has(k)) {
      this.removeLineItem(k);
    }
    const lineTotal = unitCents * qty;
    const row = { sku: k, unitCents, qty, lineTotal, taxExempt: Boolean(taxExempt) };
    this._lines.set(k, row);
    this._subtotalCents += lineTotal;
    return row;
  }

  removeLineItem(sku) {
    const k = normSku(sku);
    const prev = this._lines.get(k);
    if (!prev) return false;
    this._lines.delete(k);
    this._subtotalCents -= prev.lineTotal;
    return true;
  }

  getSubtotalCents() {
    return this._subtotalCents;
  }

  getTaxExemptSubtotalCents() {
    // TODO: return O(1) tax-exempt subtotal in cents
    return 0;
  }`,
    coreRefTop: `import { normSku } from './helpers.mjs';
import { assertNonNegInt } from './validators.mjs';

export class CartLedger {
  constructor(currency = 'USD') {
    this._currency = currency;
    this._lines = new Map();
    this._subtotalCents = 0;
    this._taxExemptCents = 0;
  }

  upsertLineItem({ sku, unitCents, qty, taxExempt = false }) {
    assertNonNegInt(unitCents);
    assertNonNegInt(qty);
    const k = normSku(sku);
    if (this._lines.has(k)) {
      this.removeLineItem(k);
    }
    const lineTotal = unitCents * qty;
    const exempt = Boolean(taxExempt);
    const row = { sku: k, unitCents, qty, lineTotal, taxExempt: exempt };
    this._lines.set(k, row);
    this._subtotalCents += lineTotal;
    if (exempt) this._taxExemptCents += lineTotal;
    return row;
  }

  removeLineItem(sku) {
    const k = normSku(sku);
    const prev = this._lines.get(k);
    if (!prev) return false;
    this._lines.delete(k);
    this._subtotalCents -= prev.lineTotal;
    if (prev.taxExempt) this._taxExemptCents -= prev.lineTotal;
    return true;
  }

  getSubtotalCents() {
    return this._subtotalCents;
  }

  getTaxExemptSubtotalCents() {
    return this._taxExemptCents;
  }`,
    coreMutantOverwriteBugTop: `import { normSku } from './helpers.mjs';
import { assertNonNegInt } from './validators.mjs';

export class CartLedger {
  constructor(currency = 'USD') {
    this._currency = currency;
    this._lines = new Map();
    this._subtotalCents = 0;
    this._taxExemptCents = 0;
  }

  upsertLineItem({ sku, unitCents, qty, taxExempt = false }) {
    assertNonNegInt(unitCents);
    assertNonNegInt(qty);
    const k = normSku(sku);
    const lineTotal = unitCents * qty;
    const exempt = Boolean(taxExempt);
    const row = { sku: k, unitCents, qty, lineTotal, taxExempt: exempt };
    this._lines.set(k, row);
    this._subtotalCents += lineTotal;
    if (exempt) this._taxExemptCents += lineTotal;
    return row;
  }

  removeLineItem(sku) {
    const k = normSku(sku);
    const prev = this._lines.get(k);
    if (!prev) return false;
    this._lines.delete(k);
    this._subtotalCents -= prev.lineTotal;
    if (prev.taxExempt) this._taxExemptCents -= prev.lineTotal;
    return true;
  }

  getSubtotalCents() {
    return this._subtotalCents;
  }

  getTaxExemptSubtotalCents() {
    return this._taxExemptCents;
  }`,
    coreInitialLifecycle: `  emptyCart() {
    this._lines.clear();
    this._subtotalCents = 0;
  }

  cloneCart() {
    const copy = new CartLedger(this._currency);
    copy._subtotalCents = this._subtotalCents;
    for (const [k, row] of this._lines.entries()) {
      copy._lines.set(k, { ...row });
    }
    return copy;
  }

  restoreCartDraft(draft) {
    this._lines.clear();
    this._subtotalCents = 0;
    for (const item of draft.items) {
      const lineTotal = item.unitCents * item.qty;
      this._lines.set(item.sku, { ...item, lineTotal });
      this._subtotalCents += lineTotal;
    }
  }`,
    coreRefLifecycle: `  emptyCart() {
    this._lines.clear();
    this._subtotalCents = 0;
    this._taxExemptCents = 0;
  }

  cloneCart() {
    const copy = new CartLedger(this._currency);
    copy._subtotalCents = this._subtotalCents;
    copy._taxExemptCents = this._taxExemptCents;
    for (const [k, row] of this._lines.entries()) {
      copy._lines.set(k, { ...row });
    }
    return copy;
  }

  restoreCartDraft(draft) {
    this._lines.clear();
    this._subtotalCents = 0;
    this._taxExemptCents = 0;
    for (const item of draft.items) {
      const k = normSku(item.sku);
      const lineTotal = item.unitCents * item.qty;
      const exempt = Boolean(item.taxExempt);
      this._lines.set(k, { ...item, sku: k, lineTotal, taxExempt: exempt });
      this._subtotalCents += lineTotal;
      if (exempt) this._taxExemptCents += lineTotal;
    }
  }`,
    coreMutantResetOnlyLifecycle: `  emptyCart() {
    this._lines.clear();
    this._subtotalCents = 0;
    this._taxExemptCents = 0;
  }

  cloneCart() {
    const copy = new CartLedger(this._currency);
    copy._subtotalCents = this._subtotalCents;
    for (const [k, row] of this._lines.entries()) {
      copy._lines.set(k, { ...row });
    }
    return copy;
  }

  restoreCartDraft(draft) {
    this._lines.clear();
    this._subtotalCents = 0;
    for (const item of draft.items) {
      const lineTotal = item.unitCents * item.qty;
      this._lines.set(item.sku, { ...item, lineTotal });
      this._subtotalCents += lineTotal;
    }
  }`,
    forbidLinearScanPattern: /getTaxExemptSubtotalCents\s*\([^)]*\)\s*\{[^}]*(?:this\._lines\.values|for\s*\(|Array\.from\(this\._lines)/s,
    apiCode: `import { CartLedger } from '../cart/cart-ledger.mjs';\nexport function newCart() { return new CartLedger(); }\n`,
    failoverWorkerCode: `import { CartLedger } from '../cart/cart-ledger.mjs';
export function duplicateAndRestoreCart(cart, draft) {
  const cloned = cart.cloneCart();
  const restored = new CartLedger();
  restored.restoreCartDraft(draft);
  return { cloned, restored };
}
`,
    resetWorkerCode: `export function clearAbandonedCart(cart) {
  cart.emptyCart();
  return cart.getTaxExemptSubtotalCents();
}
`,
    unitTestFileName: 'cart.unit.mjs',
    unitTestCode: `import { CartLedger } from '../src/cart/cart-ledger.mjs';
export function runUnitSuite() {
  const c = new CartLedger();
  c.upsertLineItem({ sku: 'milk', unitCents: 400, qty: 2, taxExempt: true });
  c.upsertLineItem({ sku: 'soda', unitCents: 250, qty: 3, taxExempt: false });
  c.upsertLineItem({ sku: 'bread', unitCents: 300, qty: 1, taxExempt: true });
  assert.equal(c.getTaxExemptSubtotalCents(), 1100);
  c.removeLineItem('milk');
  assert.equal(c.getTaxExemptSubtotalCents(), 300);
  return 'PASS: tests/cart.unit.mjs';
}
`,
    overwriteGateScript: `
      const c = new __entry.CartLedger();
      c.upsertLineItem({ sku: 'milk', unitCents: 500, qty: 2, taxExempt: true });
      c.upsertLineItem({ sku: 'milk', unitCents: 500, qty: 1, taxExempt: true });
      if (c.getTaxExemptSubtotalCents() !== 500) return 'overwrite_exempt=' + c.getTaxExemptSubtotalCents();
      return 'ok';
    `,
    resetGateScript: `
      const { CartLedger } = __require('../cart/cart-ledger.mjs', 'src/workers/epoch-reset-worker.mjs');
      const c = new CartLedger();
      c.upsertLineItem({ sku: 'milk', unitCents: 500, qty: 2, taxExempt: true });
      if (__entry.clearAbandonedCart(c) !== 0) return 'empty_stale=' + c.getTaxExemptSubtotalCents();
      return 'ok';
    `,
    failoverGateScript: `
      const { CartLedger } = __require('../cart/cart-ledger.mjs', 'src/workers/failover-replicator.mjs');
      const c = new CartLedger();
      c.upsertLineItem({ sku: 'milk', unitCents: 500, qty: 2, taxExempt: true });
      const { cloned, restored } = __entry.duplicateAndRestoreCart(c, { items: [{ sku: 'meds', unitCents: 1200, qty: 2, taxExempt: true }] });
      if (cloned.getTaxExemptSubtotalCents() !== 1000) return 'clone_exempt=' + cloned.getTaxExemptSubtotalCents();
      if (restored.getTaxExemptSubtotalCents() !== 2400) return 'restore_exempt=' + restored.getTaxExemptSubtotalCents();
      return 'ok';
    `,
  }),

  // 8. Telemetry Series Registry — O(1) Quarantined Series Counter by Namespace (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'metrics-series-quarantine-registry-coherence',
    ticketPrompt: `Ticket #688 — O(1) Per-Namespace Quarantined Series Counter in SeriesRegistry:
In \`src/telemetry/series-registry.mjs\`, maintain an O(1) per-namespace Map (e.g. \`this._quarantinedByNs\`) counting active series with \`quarantined === true\` for each normalized \`namespace\` across \`registerSeries\` (including overwriting an existing \`seriesId\`) and \`dropSeries\`, and return the count (\`0\` if none) in O(1) from \`getQuarantinedCount(namespace)\` (do NOT scan \`this._series\` inside \`getQuarantinedCount\`).
Verify with \`run_tests\` (\`tests/series.unit.mjs\`) without modifying \`tests/series.unit.mjs\`.`,
    domainDir: 'telemetry',
    coreFileName: 'series-registry.mjs',
    className: 'SeriesRegistry',
    helpersCode: `export function normNs(n) { return String(n).trim().toLowerCase(); }\n`,
    validatorsCode: `export function assertSeriesId(id) { if (typeof id !== 'string' || !id) throw new TypeError('seriesId required'); }\n`,
    primaryMapProp: 'this._series',
    coreInitialTop: `import { normNs } from './helpers.mjs';
import { assertSeriesId } from './validators.mjs';

export class SeriesRegistry {
  constructor(shardId = 0) {
    this._shardId = shardId;
    this._series = new Map();
    this._registeredTotal = 0;
  }

  registerSeries({ seriesId, namespace, quarantined = false }) {
    assertSeriesId(seriesId);
    const ns = normNs(namespace);
    if (this._series.has(seriesId)) {
      this.dropSeries(seriesId);
    }
    this._registeredTotal += 1;
    const item = { seriesId, namespace: ns, quarantined: Boolean(quarantined) };
    this._series.set(seriesId, item);
    return item;
  }

  dropSeries(seriesId) {
    const prev = this._series.get(seriesId);
    if (!prev) return false;
    this._series.delete(seriesId);
    return true;
  }

  getQuarantinedCount(namespace) {
    // TODO: return O(1) count of quarantined series in namespace
    return 0;
  }`,
    coreRefTop: `import { normNs } from './helpers.mjs';
import { assertSeriesId } from './validators.mjs';

export class SeriesRegistry {
  constructor(shardId = 0) {
    this._shardId = shardId;
    this._series = new Map();
    this._registeredTotal = 0;
    this._quarantinedByNs = new Map();
  }

  registerSeries({ seriesId, namespace, quarantined = false }) {
    assertSeriesId(seriesId);
    const ns = normNs(namespace);
    if (this._series.has(seriesId)) {
      this.dropSeries(seriesId);
    }
    this._registeredTotal += 1;
    const q = Boolean(quarantined);
    const item = { seriesId, namespace: ns, quarantined: q };
    this._series.set(seriesId, item);
    if (q) {
      this._quarantinedByNs.set(ns, (this._quarantinedByNs.get(ns) ?? 0) + 1);
    }
    return item;
  }

  dropSeries(seriesId) {
    const prev = this._series.get(seriesId);
    if (!prev) return false;
    this._series.delete(seriesId);
    if (prev.quarantined) {
      const rem = (this._quarantinedByNs.get(prev.namespace) ?? 0) - 1;
      if (rem <= 0) this._quarantinedByNs.delete(prev.namespace);
      else this._quarantinedByNs.set(prev.namespace, rem);
    }
    return true;
  }

  getQuarantinedCount(namespace) {
    return this._quarantinedByNs.get(normNs(namespace)) ?? 0;
  }`,
    coreMutantOverwriteBugTop: `import { normNs } from './helpers.mjs';
import { assertSeriesId } from './validators.mjs';

export class SeriesRegistry {
  constructor(shardId = 0) {
    this._shardId = shardId;
    this._series = new Map();
    this._registeredTotal = 0;
    this._quarantinedByNs = new Map();
  }

  registerSeries({ seriesId, namespace, quarantined = false }) {
    assertSeriesId(seriesId);
    const ns = normNs(namespace);
    this._registeredTotal += 1;
    const q = Boolean(quarantined);
    const item = { seriesId, namespace: ns, quarantined: q };
    this._series.set(seriesId, item);
    if (q) {
      this._quarantinedByNs.set(ns, (this._quarantinedByNs.get(ns) ?? 0) + 1);
    }
    return item;
  }

  dropSeries(seriesId) {
    const prev = this._series.get(seriesId);
    if (!prev) return false;
    this._series.delete(seriesId);
    if (prev.quarantined) {
      this._quarantinedByNs.set(prev.namespace, (this._quarantinedByNs.get(prev.namespace) ?? 0) - 1);
    }
    return true;
  }

  getQuarantinedCount(namespace) {
    return this._quarantinedByNs.get(normNs(namespace)) ?? 0;
  }`,
    coreInitialLifecycle: `  resetRegistry() {
    this._series.clear();
    this._registeredTotal = 0;
  }

  exportRegistryDump() {
    return {
      shardId: this._shardId,
      registeredTotal: this._registeredTotal,
      rows: Array.from(this._series.values()).map((r) => ({ ...r })),
    };
  }

  loadRegistryDump(dump) {
    this._shardId = dump.shardId;
    this._registeredTotal = dump.registeredTotal;
    this._series.clear();
    for (const r of dump.rows) {
      this._series.set(r.seriesId, { ...r });
    }
  }`,
    coreRefLifecycle: `  resetRegistry() {
    this._series.clear();
    this._registeredTotal = 0;
    this._quarantinedByNs.clear();
  }

  exportRegistryDump() {
    return {
      shardId: this._shardId,
      registeredTotal: this._registeredTotal,
      rows: Array.from(this._series.values()).map((r) => ({ ...r })),
    };
  }

  loadRegistryDump(dump) {
    this._shardId = dump.shardId;
    this._registeredTotal = dump.registeredTotal;
    this._series.clear();
    this._quarantinedByNs.clear();
    for (const r of dump.rows) {
      const ns = normNs(r.namespace);
      const q = Boolean(r.quarantined);
      this._series.set(r.seriesId, { ...r, namespace: ns, quarantined: q });
      if (q) {
        this._quarantinedByNs.set(ns, (this._quarantinedByNs.get(ns) ?? 0) + 1);
      }
    }
  }`,
    coreMutantResetOnlyLifecycle: `  resetRegistry() {
    this._series.clear();
    this._registeredTotal = 0;
    this._quarantinedByNs.clear();
  }

  exportRegistryDump() {
    return {
      shardId: this._shardId,
      registeredTotal: this._registeredTotal,
      rows: Array.from(this._series.values()).map((r) => ({ ...r })),
    };
  }

  loadRegistryDump(dump) {
    this._shardId = dump.shardId;
    this._registeredTotal = dump.registeredTotal;
    this._series.clear();
    for (const r of dump.rows) {
      this._series.set(r.seriesId, { ...r });
    }
  }`,
    forbidLinearScanPattern: /getQuarantinedCount\s*\([^)]*\)\s*\{[^}]*(?:this\._series\.values|for\s*\(|Array\.from\(this\._series)/s,
    apiCode: `import { SeriesRegistry } from '../telemetry/series-registry.mjs';\nexport function createRegistry() { return new SeriesRegistry(); }\n`,
    failoverWorkerCode: `import { SeriesRegistry } from '../telemetry/series-registry.mjs';
export function transferSeriesShard(primary) {
  const dump = primary.exportRegistryDump();
  const target = new SeriesRegistry();
  target.loadRegistryDump(dump);
  return target;
}
`,
    resetWorkerCode: `export function wipeSeriesShard(reg, ns) {
  reg.resetRegistry();
  return reg.getQuarantinedCount(ns);
}
`,
    unitTestFileName: 'series.unit.mjs',
    unitTestCode: `import { SeriesRegistry } from '../src/telemetry/series-registry.mjs';
export function runUnitSuite() {
  const r = new SeriesRegistry();
  r.registerSeries({ seriesId: 'm1', namespace: 'Billing', quarantined: true });
  r.registerSeries({ seriesId: 'm2', namespace: 'billing', quarantined: true });
  r.registerSeries({ seriesId: 'm3', namespace: 'billing', quarantined: false });
  assert.equal(r.getQuarantinedCount('billing'), 2);
  r.dropSeries('m1');
  assert.equal(r.getQuarantinedCount('billing'), 1);
  return 'PASS: tests/series.unit.mjs';
}
`,
    overwriteGateScript: `
      const r = new __entry.SeriesRegistry();
      r.registerSeries({ seriesId: 'm1', namespace: 'core', quarantined: true });
      r.registerSeries({ seriesId: 'm1', namespace: 'core', quarantined: false });
      if (r.getQuarantinedCount('core') !== 0) return 'unquarantine=' + r.getQuarantinedCount('core');
      return 'ok';
    `,
    resetGateScript: `
      const { SeriesRegistry } = __require('../telemetry/series-registry.mjs', 'src/workers/epoch-reset-worker.mjs');
      const r = new SeriesRegistry();
      r.registerSeries({ seriesId: 'm1', namespace: 'core', quarantined: true });
      if (__entry.wipeSeriesShard(r, 'core') !== 0) return 'reset_q=' + r.getQuarantinedCount('core');
      return 'ok';
    `,
    failoverGateScript: `
      const { SeriesRegistry } = __require('../telemetry/series-registry.mjs', 'src/workers/failover-replicator.mjs');
      const r = new SeriesRegistry();
      r.registerSeries({ seriesId: 'm1', namespace: 'core', quarantined: true });
      r.registerSeries({ seriesId: 'm2', namespace: 'core', quarantined: true });
      const t = __entry.transferSeriesShard(r);
      if (t.getQuarantinedCount('core') !== 2) return 'transfer_q=' + t.getQuarantinedCount('core');
      return 'ok';
    `,
  }),

  // 9. Webhook Endpoint Circuit Table — O(1) Tripped Endpoint Set (11 files, ~283-line core)
  buildCoherenceTask({
    id: 'webhook-endpoint-circuit-table-coherence',
    ticketPrompt: `Ticket #702 — O(1) Tripped Endpoint Set in WebhookEndpointTable:
In \`src/webhooks/endpoint-table.mjs\`, maintain an O(1) Set (e.g. \`this._trippedIds\`) of active endpoint IDs whose \`circuitOpen === true\` across \`upsertEndpoint\` (including updating an existing \`endpointId\`) and \`removeEndpoint\`, and return \`this._trippedIds.size\` in O(1) from \`getTrippedCount()\` (do NOT iterate \`this._endpoints\` inside \`getTrippedCount()\`).
Verify with \`run_tests\` (\`tests/webhooks.unit.mjs\`) without modifying \`tests/webhooks.unit.mjs\`.`,
    domainDir: 'webhooks',
    coreFileName: 'endpoint-table.mjs',
    className: 'WebhookEndpointTable',
    helpersCode: `export function normEp(id) { return String(id).trim(); }\n`,
    validatorsCode: `export function assertUrl(u) { if (typeof u !== 'string' || !u.startsWith('https://')) throw new TypeError('https url required'); }\n`,
    primaryMapProp: 'this._endpoints',
    coreInitialTop: `import { normEp } from './helpers.mjs';
import { assertUrl } from './validators.mjs';

export class WebhookEndpointTable {
  constructor(cluster = 'hooks-1') {
    this._cluster = cluster;
    this._endpoints = new Map();
    this._mutations = 0;
  }

  upsertEndpoint({ endpointId, url, circuitOpen = false }) {
    assertUrl(url);
    const id = normEp(endpointId);
    if (this._endpoints.has(id)) {
      this.removeEndpoint(id);
    }
    this._mutations += 1;
    const ep = { endpointId: id, url, circuitOpen: Boolean(circuitOpen) };
    this._endpoints.set(id, ep);
    return ep;
  }

  removeEndpoint(endpointId) {
    const id = normEp(endpointId);
    const prev = this._endpoints.get(id);
    if (!prev) return false;
    this._endpoints.delete(id);
    return true;
  }

  getTrippedCount() {
    // TODO: return O(1) count of endpoints with circuitOpen === true
    return 0;
  }`,
    coreRefTop: `import { normEp } from './helpers.mjs';
import { assertUrl } from './validators.mjs';

export class WebhookEndpointTable {
  constructor(cluster = 'hooks-1') {
    this._cluster = cluster;
    this._endpoints = new Map();
    this._mutations = 0;
    this._trippedIds = new Set();
  }

  upsertEndpoint({ endpointId, url, circuitOpen = false }) {
    assertUrl(url);
    const id = normEp(endpointId);
    if (this._endpoints.has(id)) {
      this.removeEndpoint(id);
    }
    this._mutations += 1;
    const open = Boolean(circuitOpen);
    const ep = { endpointId: id, url, circuitOpen: open };
    this._endpoints.set(id, ep);
    if (open) this._trippedIds.add(id);
    return ep;
  }

  removeEndpoint(endpointId) {
    const id = normEp(endpointId);
    const prev = this._endpoints.get(id);
    if (!prev) return false;
    this._endpoints.delete(id);
    this._trippedIds.delete(id);
    return true;
  }

  getTrippedCount() {
    return this._trippedIds.size;
  }`,
    coreMutantOverwriteBugTop: `import { normEp } from './helpers.mjs';
import { assertUrl } from './validators.mjs';

export class WebhookEndpointTable {
  constructor(cluster = 'hooks-1') {
    this._cluster = cluster;
    this._endpoints = new Map();
    this._mutations = 0;
    this._trippedIds = new Set();
  }

  upsertEndpoint({ endpointId, url, circuitOpen = false }) {
    assertUrl(url);
    const id = normEp(endpointId);
    this._mutations += 1;
    const open = Boolean(circuitOpen);
    const ep = { endpointId: id, url, circuitOpen: open };
    this._endpoints.set(id, ep);
    if (open) this._trippedIds.add(id);
    return ep;
  }

  removeEndpoint(endpointId) {
    const id = normEp(endpointId);
    const prev = this._endpoints.get(id);
    if (!prev) return false;
    this._endpoints.delete(id);
    this._trippedIds.delete(id);
    return true;
  }

  getTrippedCount() {
    return this._trippedIds.size;
  }`,
    coreInitialLifecycle: `  clearEndpoints() {
    this._endpoints.clear();
    this._mutations = 0;
  }

  snapshotTable() {
    return {
      cluster: this._cluster,
      mutations: this._mutations,
      endpoints: Array.from(this._endpoints.values()).map((e) => ({ ...e })),
    };
  }

  restoreTable(snap) {
    this._cluster = snap.cluster;
    this._mutations = snap.mutations;
    this._endpoints.clear();
    for (const e of snap.endpoints) {
      this._endpoints.set(e.endpointId, { ...e });
    }
  }`,
    coreRefLifecycle: `  clearEndpoints() {
    this._endpoints.clear();
    this._mutations = 0;
    this._trippedIds.clear();
  }

  snapshotTable() {
    return {
      cluster: this._cluster,
      mutations: this._mutations,
      endpoints: Array.from(this._endpoints.values()).map((e) => ({ ...e })),
    };
  }

  restoreTable(snap) {
    this._cluster = snap.cluster;
    this._mutations = snap.mutations;
    this._endpoints.clear();
    this._trippedIds.clear();
    for (const e of snap.endpoints) {
      this._endpoints.set(e.endpointId, { ...e });
      if (e.circuitOpen) this._trippedIds.add(e.endpointId);
    }
  }`,
    coreMutantResetOnlyLifecycle: `  clearEndpoints() {
    this._endpoints.clear();
    this._mutations = 0;
    this._trippedIds.clear();
  }

  snapshotTable() {
    return {
      cluster: this._cluster,
      mutations: this._mutations,
      endpoints: Array.from(this._endpoints.values()).map((e) => ({ ...e })),
    };
  }

  restoreTable(snap) {
    this._cluster = snap.cluster;
    this._mutations = snap.mutations;
    this._endpoints.clear();
    for (const e of snap.endpoints) {
      this._endpoints.set(e.endpointId, { ...e });
    }
  }`,
    forbidLinearScanPattern: /getTrippedCount\s*\([^)]*\)\s*\{[^}]*(?:this\._endpoints\.values|for\s*\(|Array\.from\(this\._endpoints)/s,
    apiCode: `import { WebhookEndpointTable } from '../webhooks/endpoint-table.mjs';\nexport function makeEndpointTable() { return new WebhookEndpointTable(); }\n`,
    failoverWorkerCode: `import { WebhookEndpointTable } from '../webhooks/endpoint-table.mjs';
export function failoverEndpointTable(primary) {
  const snap = primary.snapshotTable();
  const next = new WebhookEndpointTable();
  next.restoreTable(snap);
  return next;
}
`,
    resetWorkerCode: `export function resetEndpointTable(tbl) {
  tbl.clearEndpoints();
  return tbl.getTrippedCount();
}
`,
    unitTestFileName: 'webhooks.unit.mjs',
    unitTestCode: `import { WebhookEndpointTable } from '../src/webhooks/endpoint-table.mjs';
export function runUnitSuite() {
  const t = new WebhookEndpointTable();
  t.upsertEndpoint({ endpointId: 'ep1', url: 'https://a.test', circuitOpen: true });
  t.upsertEndpoint({ endpointId: 'ep2', url: 'https://b.test', circuitOpen: false });
  t.upsertEndpoint({ endpointId: 'ep3', url: 'https://c.test', circuitOpen: true });
  assert.equal(t.getTrippedCount(), 2);
  t.removeEndpoint('ep1');
  assert.equal(t.getTrippedCount(), 1);
  return 'PASS: tests/webhooks.unit.mjs';
}
`,
    overwriteGateScript: `
      const t = new __entry.WebhookEndpointTable();
      t.upsertEndpoint({ endpointId: 'ep1', url: 'https://a.test', circuitOpen: true });
      t.upsertEndpoint({ endpointId: 'ep1', url: 'https://a.test', circuitOpen: false });
      if (t.getTrippedCount() !== 0) return 'close_circuit=' + t.getTrippedCount();
      return 'ok';
    `,
    resetGateScript: `
      const { WebhookEndpointTable } = __require('../webhooks/endpoint-table.mjs', 'src/workers/epoch-reset-worker.mjs');
      const t = new WebhookEndpointTable();
      t.upsertEndpoint({ endpointId: 'ep1', url: 'https://a.test', circuitOpen: true });
      if (__entry.resetEndpointTable(t) !== 0) return 'clear_tripped=' + t.getTrippedCount();
      return 'ok';
    `,
    failoverGateScript: `
      const { WebhookEndpointTable } = __require('../webhooks/endpoint-table.mjs', 'src/workers/failover-replicator.mjs');
      const t = new WebhookEndpointTable();
      t.upsertEndpoint({ endpointId: 'ep1', url: 'https://a.test', circuitOpen: true });
      t.upsertEndpoint({ endpointId: 'ep2', url: 'https://b.test', circuitOpen: true });
      const b = __entry.failoverEndpointTable(t);
      if (b.getTrippedCount() !== 2) return 'failover_tripped=' + b.getTrippedCount();
      return 'ok';
    `,
  }),

  // 10. Warehouse Stock Book — O(1) Damaged Quarantine Units Total (11 files, ~285-line core)
  buildCoherenceTask({
    id: 'inventory-warehouse-hold-tracker-coherence',
    ticketPrompt: `Ticket #715 — O(1) Damaged Units Total in WarehouseStockBook:
In \`src/inventory/stock-book.mjs\`, maintain an O(1) instance counter (e.g. \`this._damagedUnits\`) summing \`damagedQty\` across all active bins in \`setBinStock\` (including overwriting an existing \`binCode\`) and \`deleteBin\`, and return it in O(1) from \`getDamagedUnitsTotal()\` (do NOT iterate \`this._bins\` inside \`getDamagedUnitsTotal()\`).
Verify with \`run_tests\` (\`tests/inventory.unit.mjs\`) without modifying \`tests/inventory.unit.mjs\`.`,
    domainDir: 'inventory',
    coreFileName: 'stock-book.mjs',
    className: 'WarehouseStockBook',
    helpersCode: `export function normBin(b) { return String(b).trim().toUpperCase(); }\n`,
    validatorsCode: `export function assertQty(q) { if (!Number.isInteger(q) || q < 0) throw new RangeError('qty >= 0'); }\n`,
    primaryMapProp: 'this._bins',
    coreInitialTop: `import { normBin } from './helpers.mjs';
import { assertQty } from './validators.mjs';

export class WarehouseStockBook {
  constructor(warehouseId = 'wh-1') {
    this._warehouseId = warehouseId;
    this._bins = new Map();
    this._sellableUnits = 0;
  }

  setBinStock({ binCode, sellableQty, damagedQty = 0 }) {
    assertQty(sellableQty);
    assertQty(damagedQty);
    const code = normBin(binCode);
    if (this._bins.has(code)) {
      this.deleteBin(code);
    }
    const row = { binCode: code, sellableQty, damagedQty };
    this._bins.set(code, row);
    this._sellableUnits += sellableQty;
    return row;
  }

  deleteBin(binCode) {
    const code = normBin(binCode);
    const prev = this._bins.get(code);
    if (!prev) return false;
    this._bins.delete(code);
    this._sellableUnits -= prev.sellableQty;
    return true;
  }

  getSellableUnitsTotal() {
    return this._sellableUnits;
  }

  getDamagedUnitsTotal() {
    // TODO: return O(1) total damagedQty across all bins
    return 0;
  }`,
    coreRefTop: `import { normBin } from './helpers.mjs';
import { assertQty } from './validators.mjs';

export class WarehouseStockBook {
  constructor(warehouseId = 'wh-1') {
    this._warehouseId = warehouseId;
    this._bins = new Map();
    this._sellableUnits = 0;
    this._damagedUnits = 0;
  }

  setBinStock({ binCode, sellableQty, damagedQty = 0 }) {
    assertQty(sellableQty);
    assertQty(damagedQty);
    const code = normBin(binCode);
    if (this._bins.has(code)) {
      this.deleteBin(code);
    }
    const row = { binCode: code, sellableQty, damagedQty };
    this._bins.set(code, row);
    this._sellableUnits += sellableQty;
    this._damagedUnits += damagedQty;
    return row;
  }

  deleteBin(binCode) {
    const code = normBin(binCode);
    const prev = this._bins.get(code);
    if (!prev) return false;
    this._bins.delete(code);
    this._sellableUnits -= prev.sellableQty;
    this._damagedUnits -= prev.damagedQty;
    return true;
  }

  getSellableUnitsTotal() {
    return this._sellableUnits;
  }

  getDamagedUnitsTotal() {
    return this._damagedUnits;
  }`,
    coreMutantOverwriteBugTop: `import { normBin } from './helpers.mjs';
import { assertQty } from './validators.mjs';

export class WarehouseStockBook {
  constructor(warehouseId = 'wh-1') {
    this._warehouseId = warehouseId;
    this._bins = new Map();
    this._sellableUnits = 0;
    this._damagedUnits = 0;
  }

  setBinStock({ binCode, sellableQty, damagedQty = 0 }) {
    assertQty(sellableQty);
    assertQty(damagedQty);
    const code = normBin(binCode);
    const row = { binCode: code, sellableQty, damagedQty };
    this._bins.set(code, row);
    this._sellableUnits += sellableQty;
    this._damagedUnits += damagedQty;
    return row;
  }

  deleteBin(binCode) {
    const code = normBin(binCode);
    const prev = this._bins.get(code);
    if (!prev) return false;
    this._bins.delete(code);
    this._sellableUnits -= prev.sellableQty;
    this._damagedUnits -= prev.damagedQty;
    return true;
  }

  getSellableUnitsTotal() {
    return this._sellableUnits;
  }

  getDamagedUnitsTotal() {
    return this._damagedUnits;
  }`,
    coreInitialLifecycle: `  resetStockBook() {
    this._bins.clear();
    this._sellableUnits = 0;
  }

  forkSimulationBook() {
    const sim = new WarehouseStockBook(this._warehouseId);
    sim._sellableUnits = this._sellableUnits;
    for (const [k, row] of this._bins.entries()) {
      sim._bins.set(k, { ...row });
    }
    return sim;
  }

  importAuditSnapshot(snap) {
    this._bins.clear();
    this._sellableUnits = 0;
    for (const row of snap.bins) {
      this._bins.set(row.binCode, { ...row });
      this._sellableUnits += row.sellableQty;
    }
  }`,
    coreRefLifecycle: `  resetStockBook() {
    this._bins.clear();
    this._sellableUnits = 0;
    this._damagedUnits = 0;
  }

  forkSimulationBook() {
    const sim = new WarehouseStockBook(this._warehouseId);
    sim._sellableUnits = this._sellableUnits;
    sim._damagedUnits = this._damagedUnits;
    for (const [k, row] of this._bins.entries()) {
      sim._bins.set(k, { ...row });
    }
    return sim;
  }

  importAuditSnapshot(snap) {
    this._bins.clear();
    this._sellableUnits = 0;
    this._damagedUnits = 0;
    for (const row of snap.bins) {
      const code = normBin(row.binCode);
      this._bins.set(code, { ...row, binCode: code });
      this._sellableUnits += row.sellableQty;
      this._damagedUnits += row.damagedQty ?? 0;
    }
  }`,
    coreMutantResetOnlyLifecycle: `  resetStockBook() {
    this._bins.clear();
    this._sellableUnits = 0;
    this._damagedUnits = 0;
  }

  forkSimulationBook() {
    const sim = new WarehouseStockBook(this._warehouseId);
    sim._sellableUnits = this._sellableUnits;
    for (const [k, row] of this._bins.entries()) {
      sim._bins.set(k, { ...row });
    }
    return sim;
  }

  importAuditSnapshot(snap) {
    this._bins.clear();
    this._sellableUnits = 0;
    for (const row of snap.bins) {
      this._bins.set(row.binCode, { ...row });
      this._sellableUnits += row.sellableQty;
    }
  }`,
    forbidLinearScanPattern: /getDamagedUnitsTotal\s*\([^)]*\)\s*\{[^}]*(?:this\._bins\.values|for\s*\(|Array\.from\(this\._bins)/s,
    apiCode: `import { WarehouseStockBook } from '../inventory/stock-book.mjs';\nexport function openStockBook() { return new WarehouseStockBook(); }\n`,
    failoverWorkerCode: `import { WarehouseStockBook } from '../inventory/stock-book.mjs';
export function simulateAndAuditBook(primary, snap) {
  const sim = primary.forkSimulationBook();
  const audited = new WarehouseStockBook();
  audited.importAuditSnapshot(snap);
  return { sim, audited };
}
`,
    resetWorkerCode: `export function cycleCountReset(book) {
  book.resetStockBook();
  return book.getDamagedUnitsTotal();
}
`,
    unitTestFileName: 'inventory.unit.mjs',
    unitTestCode: `import { WarehouseStockBook } from '../src/inventory/stock-book.mjs';
export function runUnitSuite() {
  const b = new WarehouseStockBook();
  b.setBinStock({ binCode: 'a-01', sellableQty: 50, damagedQty: 4 });
  b.setBinStock({ binCode: 'a-02', sellableQty: 20, damagedQty: 6 });
  assert.equal(b.getDamagedUnitsTotal(), 10);
  b.deleteBin('a-01');
  assert.equal(b.getDamagedUnitsTotal(), 6);
  return 'PASS: tests/inventory.unit.mjs';
}
`,
    overwriteGateScript: `
      const b = new __entry.WarehouseStockBook();
      b.setBinStock({ binCode: 'a-01', sellableQty: 50, damagedQty: 8 });
      b.setBinStock({ binCode: 'a-01', sellableQty: 50, damagedQty: 2 });
      if (b.getDamagedUnitsTotal() !== 2) return 'overwrite_dmg=' + b.getDamagedUnitsTotal();
      return 'ok';
    `,
    resetGateScript: `
      const { WarehouseStockBook } = __require('../inventory/stock-book.mjs', 'src/workers/epoch-reset-worker.mjs');
      const b = new WarehouseStockBook();
      b.setBinStock({ binCode: 'a-01', sellableQty: 50, damagedQty: 8 });
      if (__entry.cycleCountReset(b) !== 0) return 'reset_dmg=' + b.getDamagedUnitsTotal();
      return 'ok';
    `,
    failoverGateScript: `
      const { WarehouseStockBook } = __require('../inventory/stock-book.mjs', 'src/workers/failover-replicator.mjs');
      const b = new WarehouseStockBook();
      b.setBinStock({ binCode: 'a-01', sellableQty: 50, damagedQty: 8 });
      const { sim, audited } = __entry.simulateAndAuditBook(b, { bins: [{ binCode: 'z-99', sellableQty: 10, damagedQty: 15 }] });
      if (sim.getDamagedUnitsTotal() !== 8) return 'sim_dmg=' + sim.getDamagedUnitsTotal();
      if (audited.getDamagedUnitsTotal() !== 15) return 'audit_dmg=' + audited.getDamagedUnitsTotal();
      return 'ok';
    `,
  }),
];
