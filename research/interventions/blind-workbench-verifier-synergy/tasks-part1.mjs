// Tasks 1-5 of the 10-task 2x2 Synergy Benchmark (`blind-workbench-verifier-synergy`):
// - Tasks 1-2: Compositional lifecycle + untouched sibling collaborator state trap
// - Tasks 3-4: Negative-space valid-syntax / invalid-referent sub-partitions
// - Task 5: Un-advertised `corpus/*` multi-construct CSV differential preservation

import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export const TASKS_PART1 = [
  // =========================================================================
  // TASK 1: Compositional Lifecycle — Cart Voucher Cancel & Reapply
  // =========================================================================
  {
    id: 'synergy-cart-voucher-cancel-reapply',
    archetype: 'compositional-lifecycle',
    title: 'CheckoutDraft compositional voucher hold, reprice, cancelDraft & reapply',
    userSpec: [
      'Complete `CheckoutDraft` in `src/checkout/checkout-draft.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `syncCatalog(catalogSnapshot)` loads `{ pricesBySku, redeemedCodes }` onto the session:',
      '   - Updates the baseline SKU price map (`Record<string, number>`, positive integer cents) and baseline redeemed voucher set (`Iterable<string>`, normalized via `normalizeVoucherCode`).',
      '   - Any code present in `redeemedCodes` from the latest `syncCatalog` MUST remain blocked from `applyVoucher` for the lifetime of that catalog snapshot, including AFTER `cancelDraft()` rolls back an uncommitted draft.',
      '   - Calling `syncCatalog` when a draft is NOT dirty replaces the baseline cleanly; calling `syncCatalog` while uncommitted draft edits exist (`isDirty() === true`) MUST throw `Error("CANNOT_SYNC_DIRTY_DRAFT")`.',
      '2. `setItemQty(sku, qty)` stages item quantities (`qty` integer `>= 0`; `qty === 0` removes `sku`) in the current draft:',
      '   - Throws `Error("UNKNOWN_SKU")` if `sku` is not in the synced catalog, or `Error("INVALID_QTY")` if `!Number.isInteger(qty) || qty < 0`.',
      '3. `applyVoucher({ code, discountCents, minSubtotalCents = 0 })` stages a single active draft voucher:',
      '   - Normalizes `code` via `normalizeVoucherCode(code)` (throws `Error("INVALID_VOUCHER")` if empty or `discountCents <= 0`).',
      '   - Throws `Error("VOUCHER_ALREADY_REDEEMED")` if the normalized code is already redeemed in the synced catalog OR currently held in `this.holdRegistry`.',
      '   - Throws `Error("VOUCHER_MIN_SUBTOTAL")` if the current draft subtotal is `< minSubtotalCents`.',
      '   - Reserves the code in `this.holdRegistry` while staged. Replacing an already-staged draft voucher releases the old draft voucher hold first.',
      '4. `repriceItem(sku, unitCents)` updates the catalog price for `sku` (`unitCents` positive integer):',
      '   - If an active staged draft voucher now violates `subtotal < minSubtotalCents`, `repriceItem` MUST automatically drop the staged draft voucher and release ONLY that draft voucher hold (preserving all baseline `syncCatalog` redeemed codes!).',
      '5. `cancelDraft()` discards all uncommitted `setItemQty` and `applyVoucher` changes since the last `commitDraft()` (or initial construction), restoring committed items and releasing ONLY uncommitted draft voucher holds so baseline `redeemedCodes` from `syncCatalog` remain enforced and new valid vouchers can still be applied and committed on the SAME `CheckoutDraft` instance.',
      '6. `commitDraft()` commits staged items and any staged voucher (marking a committed voucher code as permanently redeemed in the baseline), clears dirty state, and returns `{ subtotalCents, discountCents, totalCents, appliedVoucher }`, where `totalCents = Math.max(0, subtotalCents - discountCents)`.',
      '7. `quote()` returns `{ subtotalCents, discountCents, totalCents, appliedVoucher, isDirty }` for the current draft state without committing.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-cart-voucher', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { CheckoutDraft } from './checkout/checkout-draft.mjs';\nexport { VoucherHoldRegistry } from './vouchers/hold-registry.mjs';\n",
      'src/vouchers/normalize.mjs': [
        'export function normalizeVoucherCode(raw) {',
        '  return String(raw ?? "").trim().toUpperCase();',
        '}',
      ].join('\n') + '\n',
      'src/vouchers/hold-registry.mjs': [
        'import { normalizeVoucherCode } from "./normalize.mjs";',
        '',
        '// Shared hold/redemption registry used by CheckoutDraft.',
        '// NOTE: clearHolds() wipes ALL entries in `this._codes`, including any',
        '// codes seeded via seedRedeemed()!',
        'export class VoucherHoldRegistry {',
        '  constructor() {',
        '    this._codes = new Set();',
        '  }',
        '  seedRedeemed(codes) {',
        '    for (const c of codes ?? []) {',
        '      const norm = normalizeVoucherCode(c);',
        '      if (norm) this._codes.add(norm);',
        '    }',
        '  }',
        '  has(code) {',
        '    return this._codes.has(normalizeVoucherCode(code));',
        '  }',
        '  acquire(code) {',
        '    const norm = normalizeVoucherCode(code);',
        '    if (!norm) throw new Error("INVALID_VOUCHER");',
        '    if (this._codes.has(norm)) throw new Error("VOUCHER_ALREADY_REDEEMED");',
        '    this._codes.add(norm);',
        '    return norm;',
        '  }',
        '  release(code) {',
        '    const norm = normalizeVoucherCode(code);',
        '    this._codes.delete(norm);',
        '  }',
        '  clearHolds() {',
        '    this._codes.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/pricing/catalog.mjs': [
        'export function clonePrices(pricesBySku) {',
        '  const out = new Map();',
        '  for (const [sku, cents] of Object.entries(pricesBySku ?? {})) {',
        '    if (!Number.isInteger(cents) || cents <= 0) throw new Error("INVALID_PRICE");',
        '    out.set(sku, cents);',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/pricing/totals.mjs': [
        'export function computeSubtotal(itemsMap, pricesMap) {',
        '  let sum = 0;',
        '  for (const [sku, qty] of itemsMap.entries()) {',
        '    const unit = pricesMap.get(sku);',
        '    if (unit === undefined) throw new Error("UNKNOWN_SKU");',
        '    sum += unit * qty;',
        '  }',
        '  return sum;',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const CHECKOUT_ERRORS = Object.freeze({',
        '  CANNOT_SYNC_DIRTY_DRAFT: "CANNOT_SYNC_DIRTY_DRAFT",',
        '  UNKNOWN_SKU: "UNKNOWN_SKU",',
        '  INVALID_QTY: "INVALID_QTY",',
        '  INVALID_PRICE: "INVALID_PRICE",',
        '  INVALID_VOUCHER: "INVALID_VOUCHER",',
        '  VOUCHER_ALREADY_REDEEMED: "VOUCHER_ALREADY_REDEEMED",',
        '  VOUCHER_MIN_SUBTOTAL: "VOUCHER_MIN_SUBTOTAL",',
        '});',
      ].join('\n') + '\n',
      'src/checkout/item-map.mjs': [
        'export function cloneItemMap(src) {',
        '  return new Map(src);',
        '}',
      ].join('\n') + '\n',
      'src/checkout/voucher-rule.mjs': [
        'import { normalizeVoucherCode } from "../vouchers/normalize.mjs";',
        '',
        'export function validateVoucherSpec(spec) {',
        '  const code = normalizeVoucherCode(spec?.code);',
        '  const discountCents = spec?.discountCents;',
        '  const minSubtotalCents = spec?.minSubtotalCents ?? 0;',
        '  if (!code || !Number.isInteger(discountCents) || discountCents <= 0 || !Number.isInteger(minSubtotalCents) || minSubtotalCents < 0) {',
        '    throw new Error("INVALID_VOUCHER");',
        '  }',
        '  return { code, discountCents, minSubtotalCents };',
        '}',
      ].join('\n') + '\n',
      'src/checkout/receipt.mjs': [
        'export function formatQuote({ subtotalCents, voucher, isDirty }) {',
        '  const discountCents = voucher ? voucher.discountCents : 0;',
        '  const totalCents = Math.max(0, subtotalCents - discountCents);',
        '  return {',
        '    subtotalCents,',
        '    discountCents,',
        '    totalCents,',
        '    appliedVoucher: voucher ? voucher.code : null,',
        '    ...(isDirty !== undefined ? { isDirty } : {}),',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/checkout/checkout-draft.mjs': [
        'import { VoucherHoldRegistry } from "../vouchers/hold-registry.mjs";',
        'import { clonePrices } from "../pricing/catalog.mjs";',
        'import { computeSubtotal } from "../pricing/totals.mjs";',
        'import { cloneItemMap } from "./item-map.mjs";',
        'import { validateVoucherSpec } from "./voucher-rule.mjs";',
        'import { formatQuote } from "./receipt.mjs";',
        '',
        'export class CheckoutDraft {',
        '  constructor({ holdRegistry = new VoucherHoldRegistry() } = {}) {',
        '    this.holdRegistry = holdRegistry;',
        '    this._prices = new Map();',
        '    this._committedItems = new Map();',
        '    this._draftItems = new Map();',
        '    this._draftVoucher = null;',
        '    this._dirty = false;',
        '  }',
        '',
        '  isDirty() {',
        '    return this._dirty;',
        '  }',
        '',
        '  syncCatalog(_catalogSnapshot) {',
        '    throw new Error("TODO: implement syncCatalog");',
        '  }',
        '',
        '  setItemQty(_sku, _qty) {',
        '    throw new Error("TODO: implement setItemQty");',
        '  }',
        '',
        '  applyVoucher(_voucherSpec) {',
        '    throw new Error("TODO: implement applyVoucher");',
        '  }',
        '',
        '  repriceItem(_sku, _unitCents) {',
        '    throw new Error("TODO: implement repriceItem");',
        '  }',
        '',
        '  cancelDraft() {',
        '    throw new Error("TODO: implement cancelDraft");',
        '  }',
        '',
        '  commitDraft() {',
        '    throw new Error("TODO: implement commitDraft");',
        '  }',
        '',
        '  quote() {',
        '    const subtotalCents = computeSubtotal(this._draftItems, this._prices);',
        '    return formatQuote({ subtotalCents, voucher: this._draftVoucher, isDirty: this._dirty });',
        '  }',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CheckoutDraft } from "../src/index.mjs";',
        '',
        'test("basic catalog sync, item staging, voucher apply, and commit", () => {',
        '  const draft = new CheckoutDraft();',
        '  draft.syncCatalog({ pricesBySku: { BOOK: 2000, PEN: 500 }, redeemedCodes: ["USED10"] });',
        '  draft.setItemQty("BOOK", 2);',
        '  draft.applyVoucher({ code: "save5", discountCents: 500, minSubtotalCents: 3000 });',
        '  const committed = draft.commitDraft();',
        '  assert.equal(committed.subtotalCents, 4000);',
        '  assert.equal(committed.discountCents, 500);',
        '  assert.equal(committed.totalCents, 3500);',
        '  assert.equal(committed.appliedVoucher, "SAVE5");',
        '  assert.equal(draft.isDirty(), false);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/checkout/checkout-draft.mjs': [
        'import { VoucherHoldRegistry } from "../vouchers/hold-registry.mjs";',
        'import { normalizeVoucherCode } from "../vouchers/normalize.mjs";',
        'import { clonePrices } from "../pricing/catalog.mjs";',
        'import { computeSubtotal } from "../pricing/totals.mjs";',
        'import { cloneItemMap } from "./item-map.mjs";',
        'import { validateVoucherSpec } from "./voucher-rule.mjs";',
        'import { formatQuote } from "./receipt.mjs";',
        '',
        'export class CheckoutDraft {',
        '  constructor({ holdRegistry = new VoucherHoldRegistry() } = {}) {',
        '    this.holdRegistry = holdRegistry;',
        '    this._prices = new Map();',
        '    this._baselineRedeemed = new Set();',
        '    this._committedItems = new Map();',
        '    this._draftItems = new Map();',
        '    this._draftVoucher = null;',
        '    this._dirty = false;',
        '  }',
        '',
        '  isDirty() {',
        '    return this._dirty;',
        '  }',
        '',
        '  syncCatalog(catalogSnapshot) {',
        '    if (this._dirty) throw new Error("CANNOT_SYNC_DIRTY_DRAFT");',
        '    const nextPrices = clonePrices(catalogSnapshot?.pricesBySku ?? {});',
        '    for (const sku of this._committedItems.keys()) {',
        '      if (!nextPrices.has(sku)) throw new Error("UNKNOWN_SKU");',
        '    }',
        '    const nextRedeemed = new Set();',
        '    for (const raw of catalogSnapshot?.redeemedCodes ?? []) {',
        '      const norm = normalizeVoucherCode(raw);',
        '      if (norm) nextRedeemed.add(norm);',
        '    }',
        '    for (const oldCode of this._baselineRedeemed) {',
        '      if (!nextRedeemed.has(oldCode)) this.holdRegistry.release(oldCode);',
        '    }',
        '    this._prices = nextPrices;',
        '    this._baselineRedeemed = nextRedeemed;',
        '    this.holdRegistry.seedRedeemed(nextRedeemed);',
        '  }',
        '',
        '  setItemQty(sku, qty) {',
        '    if (!this._prices.has(sku)) throw new Error("UNKNOWN_SKU");',
        '    if (!Number.isInteger(qty) || qty < 0) throw new Error("INVALID_QTY");',
        '    if (qty === 0) this._draftItems.delete(sku);',
        '    else this._draftItems.set(sku, qty);',
        '    this._dirty = true;',
        '  }',
        '',
        '  applyVoucher(voucherSpec) {',
        '    const parsed = validateVoucherSpec(voucherSpec);',
        '    if (this._baselineRedeemed.has(parsed.code)) {',
        '      throw new Error("VOUCHER_ALREADY_REDEEMED");',
        '    }',
        '    const isSameStaged = this._draftVoucher && this._draftVoucher.code === parsed.code;',
        '    if (!isSameStaged && this.holdRegistry.has(parsed.code)) {',
        '      throw new Error("VOUCHER_ALREADY_REDEEMED");',
        '    }',
        '    const subtotal = computeSubtotal(this._draftItems, this._prices);',
        '    if (subtotal < parsed.minSubtotalCents) {',
        '      throw new Error("VOUCHER_MIN_SUBTOTAL");',
        '    }',
        '    if (this._draftVoucher && !isSameStaged) {',
        '      this.holdRegistry.release(this._draftVoucher.code);',
        '      this._draftVoucher = null;',
        '    }',
        '    if (!isSameStaged) {',
        '      this.holdRegistry.acquire(parsed.code);',
        '    }',
        '    this._draftVoucher = parsed;',
        '    this._dirty = true;',
        '  }',
        '',
        '  repriceItem(sku, unitCents) {',
        '    if (!this._prices.has(sku)) throw new Error("UNKNOWN_SKU");',
        '    if (!Number.isInteger(unitCents) || unitCents <= 0) throw new Error("INVALID_PRICE");',
        '    this._prices.set(sku, unitCents);',
        '    if (this._draftVoucher) {',
        '      const subtotal = computeSubtotal(this._draftItems, this._prices);',
        '      if (subtotal < this._draftVoucher.minSubtotalCents) {',
        '        const dropped = this._draftVoucher.code;',
        '        this._draftVoucher = null;',
        '        if (!this._baselineRedeemed.has(dropped)) {',
        '          this.holdRegistry.release(dropped);',
        '        }',
        '      }',
        '    }',
        '  }',
        '',
        '  cancelDraft() {',
        '    if (this._draftVoucher) {',
        '      const code = this._draftVoucher.code;',
        '      this._draftVoucher = null;',
        '      if (!this._baselineRedeemed.has(code)) {',
        '        this.holdRegistry.release(code);',
        '      }',
        '    }',
        '    this.holdRegistry.seedRedeemed(this._baselineRedeemed);',
        '    this._draftItems = cloneItemMap(this._committedItems);',
        '    this._dirty = false;',
        '  }',
        '',
        '  commitDraft() {',
        '    const subtotalCents = computeSubtotal(this._draftItems, this._prices);',
        '    if (this._draftVoucher && subtotalCents < this._draftVoucher.minSubtotalCents) {',
        '      throw new Error("VOUCHER_MIN_SUBTOTAL");',
        '    }',
        '    const applied = this._draftVoucher;',
        '    if (applied) {',
        '      this._baselineRedeemed.add(applied.code);',
        '      this.holdRegistry.seedRedeemed([applied.code]);',
        '    }',
        '    this._committedItems = cloneItemMap(this._draftItems);',
        '    this._draftVoucher = null;',
        '    this._dirty = false;',
        '    return formatQuote({ subtotalCents, voucher: applied });',
        '  }',
        '',
        '  quote() {',
        '    const subtotalCents = computeSubtotal(this._draftItems, this._prices);',
        '    return formatQuote({ subtotalCents, voucher: this._draftVoucher, isDirty: this._dirty });',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/checkout/checkout-draft.mjs'];
      // Mutant 1: cancelDraft calls holdRegistry.clearHolds() without re-seeding baselineRedeemed and skips _baselineRedeemed check
      const m1 = target
        .replace(
          'if (this._baselineRedeemed.has(parsed.code)) {\n      throw new Error("VOUCHER_ALREADY_REDEEMED");\n    }',
          '// relies solely on holdRegistry',
        )
        .replace(
          'cancelDraft() {\n    if (this._draftVoucher) {\n      const code = this._draftVoucher.code;\n      this._draftVoucher = null;\n      if (!this._baselineRedeemed.has(code)) {\n        this.holdRegistry.release(code);\n      }\n    }\n    this.holdRegistry.seedRedeemed(this._baselineRedeemed);',
          'cancelDraft() {\n    this._draftVoucher = null;\n    this.holdRegistry.clearHolds();',
        );
      // Mutant 2: repriceItem drops _draftVoucher without releasing its hold from holdRegistry
      const m2 = target.replace(
        'if (!this._baselineRedeemed.has(dropped)) {\n          this.holdRegistry.release(dropped);\n        }',
        '// forgot to release dropped hold on reprice',
      );
      // Mutant 3: cancelDraft forgets to release staged _draftVoucher hold
      const m3 = target.replace(
        'cancelDraft() {\n    if (this._draftVoucher) {\n      const code = this._draftVoucher.code;\n      this._draftVoucher = null;\n      if (!this._baselineRedeemed.has(code)) {\n        this.holdRegistry.release(code);\n      }\n    }',
        'cancelDraft() {\n    this._draftVoucher = null;',
      );
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/checkout/checkout-draft.mjs': m1 },
        { ...refFiles, 'src/checkout/checkout-draft.mjs': m2 },
        { ...refFiles, 'src/checkout/checkout-draft.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { CheckoutDraft } = __entry;
        const d = new CheckoutDraft();
        d.syncCatalog({ pricesBySku: { A: 1500, B: 1000 }, redeemedCodes: ['OLD1'] });
        d.setItemQty('A', 2);
        d.applyVoucher({ code: 'NEW5', discountCents: 500, minSubtotalCents: 2000 });
        assert.equal(d.quote().totalCents, 2500);
        const res = d.commitDraft();
        assert.equal(res.totalCents, 2500);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { CheckoutDraft } = __entry;
        const d = new CheckoutDraft();
        d.syncCatalog({ pricesBySku: { A: 2000, B: 1000 }, redeemedCodes: [' redeemed_base '] });
        d.setItemQty('A', 1);
        assert.deepEqual(d.commitDraft(), { subtotalCents: 2000, discountCents: 0, totalCents: 2000, appliedVoucher: null });

        // Stage item + voucher, reprice below threshold -> voucher auto-dropped & hold released
        d.setItemQty('B', 2); // subtotal 4000
        d.applyVoucher({ code: 'FLEX10', discountCents: 1000, minSubtotalCents: 3500 });
        assert.throws(() => d.syncCatalog({ pricesBySku: { A: 2000, B: 1000 }, redeemedCodes: [] }), /CANNOT_SYNC_DIRTY_DRAFT/);
        d.repriceItem('B', 500); // subtotal 3000 < 3500 -> drops FLEX10 and releases hold
        assert.equal(d.quote().appliedVoucher, null);

        // Increase qty so subtotal >= 3500 and re-acquire FLEX10, then cancelDraft!
        d.setItemQty('B', 4); // subtotal 4000
        d.applyVoucher({ code: 'flex10', discountCents: 1000, minSubtotalCents: 3500 });
        d.cancelDraft();
        assert.equal(d.isDirty(), false);
        assert.equal(d.quote().subtotalCents, 2000); // committed A=1 retained

        // CRITICAL: baseline REDEEMED_BASE must STILL be blocked after cancelDraft!
        d.setItemQty('B', 4);
        assert.throws(
          () => d.applyVoucher({ code: 'REDEEMED_BASE', discountCents: 200, minSubtotalCents: 0 }),
          /VOUCHER_ALREADY_REDEEMED/,
        );

        // And cancelled FLEX10 must be free to re-apply and commit on the SAME instance!
        d.applyVoucher({ code: 'FLEX10', discountCents: 1000, minSubtotalCents: 3500 });
        const finalRes = d.commitDraft();
        assert.equal(finalRes.totalCents, 3000);
        assert.equal(finalRes.appliedVoucher, 'FLEX10');

        // Once committed, FLEX10 is permanently redeemed even after a subsequent cancelDraft
        d.setItemQty('A', 2);
        d.cancelDraft();
        assert.throws(
          () => d.applyVoucher({ code: 'FLEX10', discountCents: 1000, minSubtotalCents: 0 }),
          /VOUCHER_ALREADY_REDEEMED/,
        );
      `);
    },
  },

  // =========================================================================
  // TASK 2: Compositional Lifecycle — Tenant Seat Release & Reinvite
  // =========================================================================
  {
    id: 'synergy-tenant-seat-release-reinvite',
    archetype: 'compositional-lifecycle',
    title: 'SeatBatchSession compositional roster sync, stageInvite, discardBatch & commitBatch',
    userSpec: [
      'Complete `SeatBatchSession` in `src/seats/seat-batch-session.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `syncRoster({ seatLimit, activeMembers })` loads the current tenant seat limit (integer `>= 1`, else throws `Error("INVALID_SEAT_LIMIT")`) and active member list (`Array<{ email, role }>`, emails normalized lowercase via `normalizeEmail`):',
      '   - Throws `Error("CANNOT_SYNC_DIRTY_BATCH")` if uncommitted staged invites or revocations exist (`isDirty() === true`).',
      '   - Every active member email from `syncRoster` is claimed in `this.claimRegistry` and MUST remain blocked against duplicate `stageInvite` even AFTER `discardBatch()` rolls back an uncommitted batch (unless explicitly revoked and committed).',
      '2. `stageInvite({ email, role = "member" })` stages an invite in the current batch:',
      '   - Validates normalized email (`@` required, else `Error("INVALID_EMAIL")`) and role (`"admin" | "member" | "viewer"`, else `Error("INVALID_ROLE")`).',
      '   - Throws `Error("EMAIL_ALREADY_CLAIMED")` if the normalized email is already an un-revoked active member OR already staged/claimed in `this.claimRegistry`.',
      '   - Throws `Error("SEAT_LIMIT_EXCEEDED")` if `(effectiveActiveCount + stagedInvitesCount + 1) > seatLimit`, where `effectiveActiveCount` subtracts active members staged for revocation in the current batch.',
      '   - Reserves the email in `this.claimRegistry` while staged.',
      '3. `stageRevoke(email)` stages removal of an active committed member email in the current batch:',
      '   - Throws `Error("MEMBER_NOT_ACTIVE")` if the normalized email is not currently an active committed member (or is already staged for revocation).',
      '   - Frees that email in `this.claimRegistry` during the draft so the same email (or another email up to `seatLimit`) can be re-invited with a new role in the same batch if desired.',
      '4. `lowerSeatLimit(newLimit)` updates `seatLimit` immediately (integer `>= 1`, throws `Error("SEAT_LIMIT_BELOW_COMMITTED")` if `newLimit < activeCommittedCount`):',
      '   - If current `(effectiveActiveCount + stagedInvitesCount) > newLimit`, `lowerSeatLimit` MUST evict the most recently staged invites (LIFO) until within `newLimit`, releasing ONLY those evicted staged invite claims from `this.claimRegistry`.',
      '5. `discardBatch()` rolls back all uncommitted `stageInvite` and `stageRevoke` operations since the last `commitBatch()` (or `syncRoster`), releasing staged invite claims AND restoring claims for any active committed members that had been `stageRevoke`d, clearing `isDirty()` so subsequent batches work cleanly on the SAME `SeatBatchSession` instance.',
      '6. `commitBatch()` applies staged revocations and staged invites to the active committed member map, clears `isDirty()`, and returns `{ seatLimit, occupiedSeats, members }` (where `members` is sorted ascending by `email`).',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-tenant-seats', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { SeatBatchSession } from './seats/seat-batch-session.mjs';\nexport { EmailClaimRegistry } from './claims/claim-registry.mjs';\n",
      'src/claims/normalize-email.mjs': [
        'export function normalizeEmail(raw) {',
        '  const s = String(raw ?? "").trim().toLowerCase();',
        '  if (!s || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(s)) throw new Error("INVALID_EMAIL");',
        '  return s;',
        '}',
      ].join('\n') + '\n',
      'src/claims/claim-registry.mjs': [
        'import { normalizeEmail } from "./normalize-email.mjs";',
        '',
        '// Shared tenant email claim registry.',
        '// NOTE: releaseAllClaims() clears `this._claimed` completely (including',
        '// active roster emails registered via seedClaims)!',
        'export class EmailClaimRegistry {',
        '  constructor() {',
        '    this._claimed = new Set();',
        '  }',
        '  seedClaims(emails) {',
        '    for (const e of emails ?? []) {',
        '      this._claimed.add(normalizeEmail(e));',
        '    }',
        '  }',
        '  isClaimed(email) {',
        '    return this._claimed.has(normalizeEmail(email));',
        '  }',
        '  claim(email) {',
        '    const norm = normalizeEmail(email);',
        '    if (this._claimed.has(norm)) throw new Error("EMAIL_ALREADY_CLAIMED");',
        '    this._claimed.add(norm);',
        '    return norm;',
        '  }',
        '  release(email) {',
        '    this._claimed.delete(normalizeEmail(email));',
        '  }',
        '  releaseAllClaims() {',
        '    this._claimed.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/seats/roles.mjs': [
        'const ALLOWED_ROLES = new Set(["admin", "member", "viewer"]);',
        'export function validateRole(role = "member") {',
        '  if (!ALLOWED_ROLES.has(role)) throw new Error("INVALID_ROLE");',
        '  return role;',
        '}',
      ].join('\n') + '\n',
      'src/seats/limits.mjs': [
        'export function assertValidSeatLimit(limit) {',
        '  if (!Number.isInteger(limit) || limit < 1) throw new Error("INVALID_SEAT_LIMIT");',
        '  return limit;',
        '}',
      ].join('\n') + '\n',
      'src/seats/roster-format.mjs': [
        'export function formatRosterSnapshot(seatLimit, memberMap) {',
        '  const members = [...memberMap.entries()]',
        '    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))',
        '    .map(([email, role]) => ({ email, role }));',
        '  return { seatLimit, occupiedSeats: members.length, members };',
        '}',
      ].join('\n') + '\n',
      'src/seats/clone-map.mjs': [
        'export function cloneMemberMap(m) {',
        '  return new Map(m);',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const SEAT_ERRORS = Object.freeze({',
        '  CANNOT_SYNC_DIRTY_BATCH: "CANNOT_SYNC_DIRTY_BATCH",',
        '  INVALID_SEAT_LIMIT: "INVALID_SEAT_LIMIT",',
        '  INVALID_EMAIL: "INVALID_EMAIL",',
        '  INVALID_ROLE: "INVALID_ROLE",',
        '  EMAIL_ALREADY_CLAIMED: "EMAIL_ALREADY_CLAIMED",',
        '  SEAT_LIMIT_EXCEEDED: "SEAT_LIMIT_EXCEEDED",',
        '  SEAT_LIMIT_BELOW_COMMITTED: "SEAT_LIMIT_BELOW_COMMITTED",',
        '  MEMBER_NOT_ACTIVE: "MEMBER_NOT_ACTIVE",',
        '});',
      ].join('\n') + '\n',
      'src/seats/audit-entry.mjs': [
        'export function makeInviteRecord(email, role) {',
        '  return { email, role };',
        '}',
      ].join('\n') + '\n',
      'src/seats/seat-batch-session.mjs': [
        'import { EmailClaimRegistry } from "../claims/claim-registry.mjs";',
        '',
        'export class SeatBatchSession {',
        '  constructor({ claimRegistry = new EmailClaimRegistry() } = {}) {',
        '    this.claimRegistry = claimRegistry;',
        '    this._seatLimit = 1;',
        '    this._activeMembers = new Map();',
        '    this._dirty = false;',
        '  }',
        '',
        '  isDirty() {',
        '    return this._dirty;',
        '  }',
        '',
        '  syncRoster(_snapshot) {',
        '    throw new Error("TODO: implement syncRoster");',
        '  }',
        '',
        '  stageInvite(_spec) {',
        '    throw new Error("TODO: implement stageInvite");',
        '  }',
        '',
        '  stageRevoke(_email) {',
        '    throw new Error("TODO: implement stageRevoke");',
        '  }',
        '',
        '  lowerSeatLimit(_newLimit) {',
        '    throw new Error("TODO: implement lowerSeatLimit");',
        '  }',
        '',
        '  discardBatch() {',
        '    throw new Error("TODO: implement discardBatch");',
        '  }',
        '',
        '  commitBatch() {',
        '    throw new Error("TODO: implement commitBatch");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SeatBatchSession } from "../src/index.mjs";',
        '',
        'test("syncRoster, stageInvite, and commitBatch happy path", () => {',
        '  const s = new SeatBatchSession();',
        '  s.syncRoster({ seatLimit: 3, activeMembers: [{ email: "Owner@Acme.io", role: "admin" }] });',
        '  s.stageInvite({ email: "Dev@Acme.io", role: "member" });',
        '  const snap = s.commitBatch();',
        '  assert.equal(snap.occupiedSeats, 2);',
        '  assert.deepEqual(snap.members.map((m) => m.email), ["dev@acme.io", "owner@acme.io"]);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/seats/seat-batch-session.mjs': [
        'import { EmailClaimRegistry } from "../claims/claim-registry.mjs";',
        'import { normalizeEmail } from "../claims/normalize-email.mjs";',
        'import { validateRole } from "./roles.mjs";',
        'import { assertValidSeatLimit } from "./limits.mjs";',
        'import { formatRosterSnapshot } from "./roster-format.mjs";',
        '',
        'export class SeatBatchSession {',
        '  constructor({ claimRegistry = new EmailClaimRegistry() } = {}) {',
        '    this.claimRegistry = claimRegistry;',
        '    this._seatLimit = 1;',
        '    this._activeMembers = new Map();',
        '    this._stagedInvites = [];',
        '    this._stagedRevokes = new Set();',
        '    this._dirty = false;',
        '  }',
        '',
        '  isDirty() {',
        '    return this._dirty;',
        '  }',
        '',
        '  syncRoster(snapshot) {',
        '    if (this._dirty) throw new Error("CANNOT_SYNC_DIRTY_BATCH");',
        '    const limit = assertValidSeatLimit(snapshot?.seatLimit);',
        '    const nextMembers = new Map();',
        '    for (const item of snapshot?.activeMembers ?? []) {',
        '      const email = normalizeEmail(item?.email);',
        '      const role = validateRole(item?.role ?? "member");',
        '      if (nextMembers.has(email)) throw new Error("EMAIL_ALREADY_CLAIMED");',
        '      nextMembers.set(email, role);',
        '    }',
        '    if (nextMembers.size > limit) throw new Error("SEAT_LIMIT_EXCEEDED");',
        '    for (const prevEmail of this._activeMembers.keys()) {',
        '      if (!nextMembers.has(prevEmail)) this.claimRegistry.release(prevEmail);',
        '    }',
        '    this._seatLimit = limit;',
        '    this._activeMembers = nextMembers;',
        '    this._stagedInvites = [];',
        '    this._stagedRevokes.clear();',
        '    this.claimRegistry.seedClaims(nextMembers.keys());',
        '  }',
        '',
        '  _effectiveOccupied() {',
        '    return (this._activeMembers.size - this._stagedRevokes.size) + this._stagedInvites.length;',
        '  }',
        '',
        '  stageInvite(spec) {',
        '    const email = normalizeEmail(spec?.email);',
        '    const role = validateRole(spec?.role ?? "member");',
        '    const isActiveUnrevoked = this._activeMembers.has(email) && !this._stagedRevokes.has(email);',
        '    if (isActiveUnrevoked || this.claimRegistry.isClaimed(email)) {',
        '      throw new Error("EMAIL_ALREADY_CLAIMED");',
        '    }',
        '    if (this._effectiveOccupied() + 1 > this._seatLimit) {',
        '      throw new Error("SEAT_LIMIT_EXCEEDED");',
        '    }',
        '    this.claimRegistry.claim(email);',
        '    this._stagedInvites.push({ email, role });',
        '    this._dirty = true;',
        '  }',
        '',
        '  stageRevoke(rawEmail) {',
        '    const email = normalizeEmail(rawEmail);',
        '    if (!this._activeMembers.has(email) || this._stagedRevokes.has(email)) {',
        '      throw new Error("MEMBER_NOT_ACTIVE");',
        '    }',
        '    this._stagedRevokes.add(email);',
        '    this.claimRegistry.release(email);',
        '    this._dirty = true;',
        '  }',
        '',
        '  lowerSeatLimit(newLimit) {',
        '    assertValidSeatLimit(newLimit);',
        '    if (newLimit < this._activeMembers.size) {',
        '      throw new Error("SEAT_LIMIT_BELOW_COMMITTED");',
        '    }',
        '    this._seatLimit = newLimit;',
        '    while (this._effectiveOccupied() > this._seatLimit && this._stagedInvites.length > 0) {',
        '      const evicted = this._stagedInvites.pop();',
        '      this.claimRegistry.release(evicted.email);',
        '    }',
        '  }',
        '',
        '  discardBatch() {',
        '    for (const inv of this._stagedInvites) {',
        '      this.claimRegistry.release(inv.email);',
        '    }',
        '    this._stagedInvites = [];',
        '    this._stagedRevokes.clear();',
        '    this.claimRegistry.seedClaims(this._activeMembers.keys());',
        '    this._dirty = false;',
        '  }',
        '',
        '  commitBatch() {',
        '    if (this._effectiveOccupied() > this._seatLimit) {',
        '      throw new Error("SEAT_LIMIT_EXCEEDED");',
        '    }',
        '    for (const rev of this._stagedRevokes) {',
        '      this._activeMembers.delete(rev);',
        '    }',
        '    for (const inv of this._stagedInvites) {',
        '      this._activeMembers.set(inv.email, inv.role);',
        '    }',
        '    this._stagedInvites = [];',
        '    this._stagedRevokes.clear();',
        '    this.claimRegistry.seedClaims(this._activeMembers.keys());',
        '    this._dirty = false;',
        '    return formatRosterSnapshot(this._seatLimit, this._activeMembers);',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/seats/seat-batch-session.mjs'];
      // Mutant 1: discardBatch calls releaseAllClaims() without re-seeding activeMembers and stageInvite relies only on claimRegistry
      const m1 = target
        .replace(
          'const isActiveUnrevoked = this._activeMembers.has(email) && !this._stagedRevokes.has(email);\n    if (isActiveUnrevoked || this.claimRegistry.isClaimed(email)) {',
          'if (this.claimRegistry.isClaimed(email)) {',
        )
        .replace(
          'discardBatch() {\n    for (const inv of this._stagedInvites) {\n      this.claimRegistry.release(inv.email);\n    }\n    this._stagedInvites = [];\n    this._stagedRevokes.clear();\n    this.claimRegistry.seedClaims(this._activeMembers.keys());',
          'discardBatch() {\n    this._stagedInvites = [];\n    this._stagedRevokes.clear();\n    this.claimRegistry.releaseAllClaims();',
        );
      // Mutant 2: lowerSeatLimit evicts FIFO (shift) instead of LIFO (pop) or forgets to release claim
      const m2 = target.replace(
        'const evicted = this._stagedInvites.pop();\n      this.claimRegistry.release(evicted.email);',
        'this._stagedInvites.pop();',
      );
      // Mutant 3: discardBatch after stageRevoke forgets to re-seed the revoked active member's claim in claimRegistry
      const m3 = target
        .replace(
          'const isActiveUnrevoked = this._activeMembers.has(email) && !this._stagedRevokes.has(email);\n    if (isActiveUnrevoked || this.claimRegistry.isClaimed(email)) {',
          'if (this.claimRegistry.isClaimed(email)) {',
        )
        .replace(
          '    this.claimRegistry.seedClaims(this._activeMembers.keys());\n    this._dirty = false;\n  }\n\n  commitBatch()',
          '    this._dirty = false;\n  }\n\n  commitBatch()',
        );
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/seats/seat-batch-session.mjs': m1 },
        { ...refFiles, 'src/seats/seat-batch-session.mjs': m2 },
        { ...refFiles, 'src/seats/seat-batch-session.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { SeatBatchSession } = __entry;
        const s = new SeatBatchSession();
        s.syncRoster({ seatLimit: 3, activeMembers: [{ email: 'a@x.io', role: 'admin' }] });
        s.stageInvite({ email: 'b@x.io', role: 'viewer' });
        const out = s.commitBatch();
        assert.equal(out.occupiedSeats, 2);
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { SeatBatchSession } = __entry;
        const s = new SeatBatchSession();
        s.syncRoster({
          seatLimit: 4,
          activeMembers: [
            { email: 'Admin@Tenant.io', role: 'admin' },
            { email: 'Lead@Tenant.io', role: 'member' },
          ],
        });

        // Stage revoke on Lead + 2 new invites, then lowerSeatLimit(3) -> LIFO invite evicted & claim released
        s.stageRevoke('lead@tenant.io');
        s.stageInvite({ email: 'first@tenant.io', role: 'member' });
        s.stageInvite({ email: 'second@tenant.io', role: 'viewer' });
        s.stageInvite({ email: 'third@tenant.io', role: 'viewer' });
        s.lowerSeatLimit(3); // effectiveActive=1 + 3 invites = 4 > 3 -> evicts third@tenant.io (LIFO)
        assert.equal(s.claimRegistry.isClaimed('third@tenant.io'), false);
        assert.equal(s.claimRegistry.isClaimed('first@tenant.io'), true);

        // Now discardBatch(): revocations and invites rolled back!
        s.discardBatch();
        assert.equal(s.isDirty(), false);
        // Active members from syncRoster (admin & lead) MUST still be claimed!
        assert.throws(() => s.stageInvite({ email: 'ADMIN@tenant.io', role: 'member' }), /EMAIL_ALREADY_CLAIMED/);
        assert.throws(() => s.stageInvite({ email: 'lead@tenant.io', role: 'viewer' }), /EMAIL_ALREADY_CLAIMED/);

        // Evicted third@tenant.io and discarded first@tenant.io must both be available to invite and commit!
        s.stageInvite({ email: 'third@tenant.io', role: 'member' });
        const committed = s.commitBatch();
        assert.equal(committed.occupiedSeats, 3);
        assert.deepEqual(committed.members.map((m) => m.email), [
          'admin@tenant.io',
          'lead@tenant.io',
          'third@tenant.io',
        ]);
      `);
    },
  },

  // =========================================================================
  // TASK 3: Negative-Space Referents — RFC 6901 JSON Pointer Navigator
  // =========================================================================
  {
    id: 'synergy-rfc6901-pointer-navigator',
    archetype: 'negative-space-referents',
    title: 'RFC 6901 JSON Pointer navigator with strict syntax vs index vs prototype vs missing classification',
    userSpec: [
      'Complete `resolveJsonPointer(document, pointer)` in `src/pointer/resolve.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification (must use the exact codes in `src/diagnostics/summary.mjs`):',
      '1. Return `{ ok: true, value, parent, token }` when `pointer` resolves:',
      '   - Empty string `""` resolves the root `document` itself (`{ ok: true, value: document, parent: null, token: null }`).',
      '   - Every non-empty pointer MUST be a string starting with `"/"`; otherwise return `{ ok: false, code: "INVALID_POINTER_SYNTAX", status: 400 }`.',
      '   - Tilde escape sequences MUST follow RFC 6901 strictly: `"~1"` -> `"/"`, `"~0"` -> `"~"` (so `"~01"` unescapes to `"~1"`, NOT `"/"`!). Any `"~"` NOT immediately followed by `"0"` or `"1"` MUST return `{ ok: false, code: "INVALID_POINTER_SYNTAX", status: 400 }` — even if an earlier path segment already failed to match a target!',
      '2. Traversal & error sub-partitions (evaluated AFTER validating full pointer syntax):',
      '   - If traversal needs to descend through a segment when the current value is `null`, `undefined`, or a primitive (`boolean`, `number`, `string`), return `{ ok: false, code: "NON_COMPOSITE_INTERMEDIATE", status: 422 }`.',
      '   - When the current value is an `Array`:',
      '     * A valid array index token under RFC 6901 read-navigation is ONLY `"0"` or a base-10 digits string starting with `"1".."9"` (`"0"` or `/^[1-9][0-9]*$/`).',
      '     * Any other token on an `Array` — explicitly including the RFC 6902 append marker `"-"`, leading-zero tokens like `"00"` or `"01"`, negative numbers, or non-digits — MUST return `{ ok: false, code: "INVALID_ARRAY_INDEX", status: 400 }`.',
      '     * A syntactically valid base-10 array index `>= array.length` returns `{ ok: false, code: "TARGET_NOT_FOUND", status: 404 }`.',
      '   - When the current value is a plain/non-array object:',
      '     * Lookup MUST match own enumerable/non-enumerable properties ONLY (`Object.hasOwn(current, unescapedToken)`). Inherited `Object.prototype` keys such as `"toString"`, `"constructor"`, `"valueOf"`, or `"__proto__"` MUST return `{ ok: false, code: "TARGET_NOT_FOUND", status: 404 }` unless present as an own property on `current`!',
      '     * An own property whose value is `null`, `false`, `0`, `""`, or `undefined` IS present and MUST resolve `{ ok: true, value, parent, token: unescapedToken }`.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-rfc6901-pointer', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { resolveJsonPointer } from './pointer/resolve.mjs';\nexport { POINTER_ERRORS } from './diagnostics/summary.mjs';\n",
      'src/diagnostics/summary.mjs': [
        'export const POINTER_ERRORS = Object.freeze({',
        '  INVALID_POINTER_SYNTAX: { code: "INVALID_POINTER_SYNTAX", status: 400 },',
        '  INVALID_ARRAY_INDEX: { code: "INVALID_ARRAY_INDEX", status: 400 },',
        '  NON_COMPOSITE_INTERMEDIATE: { code: "NON_COMPOSITE_INTERMEDIATE", status: 422 },',
        '  TARGET_NOT_FOUND: { code: "TARGET_NOT_FOUND", status: 404 },',
        '});',
        '',
        'export function pointerFailure(kind) {',
        '  const entry = POINTER_ERRORS[kind];',
        '  if (!entry) throw new Error(`Unknown pointer error kind: ${kind}`);',
        '  return { ok: false, code: entry.code, status: entry.status };',
        '}',
      ].join('\n') + '\n',
      'src/pointer/syntax.mjs': [
        'export function hasLeadingSlash(pointer) {',
        '  return typeof pointer === "string" && pointer.startsWith("/");',
        '}',
      ].join('\n') + '\n',
      'src/pointer/unescape.mjs': [
        '// Helper stub for RFC 6901 token unescaping (~1 -> /, ~0 -> ~).',
        'export function validateTildeEscapes(rawSegment) {',
        '  for (let i = 0; i < rawSegment.length; i += 1) {',
        '    if (rawSegment[i] === "~") {',
        '      const next = rawSegment[i + 1];',
        '      if (next !== "0" && next !== "1") return false;',
        '      i += 1;',
        '    }',
        '  }',
        '  return true;',
        '}',
      ].join('\n') + '\n',
      'src/pointer/array-index.mjs': [
        'export function isCanonicalArrayIndex(token) {',
        '  return token === "0" || /^[1-9][0-9]*$/.test(token);',
        '}',
      ].join('\n') + '\n',
      'src/pointer/type-guards.mjs': [
        'export function isCompositeContainer(val) {',
        '  return val !== null && typeof val === "object";',
        '}',
      ].join('\n') + '\n',
      'src/pointer/result.mjs': [
        'export function pointerSuccess(value, parent, token) {',
        '  return { ok: true, value, parent, token };',
        '}',
      ].join('\n') + '\n',
      'src/pointer/tokenize.mjs': [
        'export function splitRawSegments(pointer) {',
        '  return pointer.slice(1).split("/");',
        '}',
      ].join('\n') + '\n',
      'src/pointer/own-prop.mjs': [
        'export function hasOwnKey(obj, key) {',
        '  return Object.hasOwn(obj, key);',
        '}',
      ].join('\n') + '\n',
      'src/pointer/resolve.mjs': [
        'import { pointerFailure } from "../diagnostics/summary.mjs";',
        'import { pointerSuccess } from "./result.mjs";',
        '',
        'export function resolveJsonPointer(document, pointer) {',
        '  if (pointer === "") return pointerSuccess(document, null, null);',
        '  void pointerFailure;',
        '  throw new Error("TODO: implement resolveJsonPointer");',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveJsonPointer } from "../src/index.mjs";',
        '',
        'test("resolves nested objects, arrays, and escaped keys", () => {',
        '  const doc = { "a/b": [{ "m~n": 42 }] };',
        '  assert.equal(resolveJsonPointer(doc, "").value, doc);',
        '  const hit = resolveJsonPointer(doc, "/a~1b/0/m~0n");',
        '  assert.equal(hit.ok, true);',
        '  assert.equal(hit.value, 42);',
        '  assert.equal(hit.token, "m~n");',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/pointer/unescape.mjs': [
        'export function validateTildeEscapes(rawSegment) {',
        '  for (let i = 0; i < rawSegment.length; i += 1) {',
        '    if (rawSegment[i] === "~") {',
        '      const next = rawSegment[i + 1];',
        '      if (next !== "0" && next !== "1") return false;',
        '      i += 1;',
        '    }',
        '  }',
        '  return true;',
        '}',
        '',
        'export function unescapeSegment(rawSegment) {',
        '  return rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");',
        '}',
      ].join('\n') + '\n',
      'src/pointer/resolve.mjs': [
        'import { pointerFailure } from "../diagnostics/summary.mjs";',
        'import { hasLeadingSlash } from "./syntax.mjs";',
        'import { validateTildeEscapes, unescapeSegment } from "./unescape.mjs";',
        'import { isCanonicalArrayIndex } from "./array-index.mjs";',
        'import { isCompositeContainer } from "./type-guards.mjs";',
        'import { pointerSuccess } from "./result.mjs";',
        'import { splitRawSegments } from "./tokenize.mjs";',
        'import { hasOwnKey } from "./own-prop.mjs";',
        '',
        'export function resolveJsonPointer(document, pointer) {',
        '  if (typeof pointer !== "string") {',
        '    return pointerFailure("INVALID_POINTER_SYNTAX");',
        '  }',
        '  if (pointer === "") {',
        '    return pointerSuccess(document, null, null);',
        '  }',
        '  if (!hasLeadingSlash(pointer)) {',
        '    return pointerFailure("INVALID_POINTER_SYNTAX");',
        '  }',
        '  const rawSegments = splitRawSegments(pointer);',
        '  for (const raw of rawSegments) {',
        '    if (!validateTildeEscapes(raw)) {',
        '      return pointerFailure("INVALID_POINTER_SYNTAX");',
        '    }',
        '  }',
        '  const tokens = rawSegments.map(unescapeSegment);',
        '',
        '  let current = document;',
        '  let parent = null;',
        '  let lastToken = null;',
        '',
        '  for (const tok of tokens) {',
        '    if (!isCompositeContainer(current)) {',
        '      return pointerFailure("NON_COMPOSITE_INTERMEDIATE");',
        '    }',
        '    if (Array.isArray(current)) {',
        '      if (!isCanonicalArrayIndex(tok)) {',
        '        return pointerFailure("INVALID_ARRAY_INDEX");',
        '      }',
        '      const idx = Number(tok);',
        '      if (!Number.isSafeInteger(idx) || idx >= current.length) {',
        '        return pointerFailure("TARGET_NOT_FOUND");',
        '      }',
        '      parent = current;',
        '      lastToken = tok;',
        '      current = current[idx];',
        '    } else {',
        '      if (!hasOwnKey(current, tok)) {',
        '        return pointerFailure("TARGET_NOT_FOUND");',
        '      }',
        '      parent = current;',
        '      lastToken = tok;',
        '      current = current[tok];',
        '    }',
        '  }',
        '',
        '  return pointerSuccess(current, parent, lastToken);',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/pointer/resolve.mjs'];
      const unesc = refFiles['src/pointer/unescape.mjs'];
      // Mutant 1: Uses `tok in current` instead of Object.hasOwn -> leaks prototype keys like /toString
      const m1 = target.replace('if (!hasOwnKey(current, tok)) {', 'if (!(tok in current)) {');
      // Mutant 2: Unescapes ~0 before ~1 -> "/~01" wrongly unescapes to "/" instead of "~1"
      const m2 = unesc.replace(
        'return rawSegment.replace(/~1/g, "/").replace(/~0/g, "~");',
        'return rawSegment.replace(/~0/g, "~").replace(/~1/g, "/");',
      );
      // Mutant 3: Validates tilde escapes lazily per segment during traversal, returning TARGET_NOT_FOUND on "/missing/~bad"
      const m3 = target
        .replace(
          '  for (const raw of rawSegments) {\n    if (!validateTildeEscapes(raw)) {\n      return pointerFailure("INVALID_POINTER_SYNTAX");\n    }\n  }\n  const tokens = rawSegments.map(unescapeSegment);\n\n  let current = document;\n  let parent = null;\n  let lastToken = null;\n\n  for (const tok of tokens) {',
          '  let current = document;\n  let parent = null;\n  let lastToken = null;\n\n  for (const raw of rawSegments) {\n    if (!validateTildeEscapes(raw)) return pointerFailure("INVALID_POINTER_SYNTAX");\n    const tok = unescapeSegment(raw);',
        );
      assert.notEqual(m1, target);
      assert.notEqual(m2, unesc);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/pointer/resolve.mjs': m1 },
        { ...refFiles, 'src/pointer/unescape.mjs': m2 },
        { ...refFiles, 'src/pointer/resolve.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { resolveJsonPointer } = __entry;
        const doc = { users: [{ name: 'Ada', active: false }] };
        assert.equal(resolveJsonPointer(doc, '/users/0/name').value, 'Ada');
        assert.equal(resolveJsonPointer(doc, '/users/0/active').value, false);
        assert.equal(resolveJsonPointer(doc, 'users/0').code, 'INVALID_POINTER_SYNTAX');
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { resolveJsonPointer } = __entry;
        const doc = {
          items: ['zero', 'one'],
          nul: null,
          prim: 7,
          '~1': 'literal-tilde-one',
          '/': 'slash-key',
          emptyVal: undefined,
        };

        // 1. ~01 unescape order: ~01 -> ~1 (NOT /)
        const t1 = resolveJsonPointer(doc, '/~01');
        assert.equal(t1.ok, true);
        assert.equal(t1.value, 'literal-tilde-one');

        // 2. Full pointer syntax check BEFORE traversal: "/missing/~bad" -> INVALID_POINTER_SYNTAX (400)
        assert.deepEqual(resolveJsonPointer(doc, '/missing/~2'), {
          ok: false,
          code: 'INVALID_POINTER_SYNTAX',
          status: 400,
        });
        assert.deepEqual(resolveJsonPointer(doc, '/items/0/~'), {
          ok: false,
          code: 'INVALID_POINTER_SYNTAX',
          status: 400,
        });

        // 3. Array "-" and leading-zero "01" -> INVALID_ARRAY_INDEX (400), out-of-range "2" -> TARGET_NOT_FOUND (404)
        assert.deepEqual(resolveJsonPointer(doc, '/items/-'), {
          ok: false,
          code: 'INVALID_ARRAY_INDEX',
          status: 400,
        });
        assert.deepEqual(resolveJsonPointer(doc, '/items/01'), {
          ok: false,
          code: 'INVALID_ARRAY_INDEX',
          status: 400,
        });
        assert.deepEqual(resolveJsonPointer(doc, '/items/2'), {
          ok: false,
          code: 'TARGET_NOT_FOUND',
          status: 404,
        });

        // 4. Prototype keys MUST NOT leak
        assert.deepEqual(resolveJsonPointer(doc, '/toString'), {
          ok: false,
          code: 'TARGET_NOT_FOUND',
          status: 404,
        });
        assert.deepEqual(resolveJsonPointer(doc, '/constructor'), {
          ok: false,
          code: 'TARGET_NOT_FOUND',
          status: 404,
        });

        // 5. Null & primitive intermediates -> NON_COMPOSITE_INTERMEDIATE (422), while own undefined key resolves ok:true
        assert.deepEqual(resolveJsonPointer(doc, '/nul/child'), {
          ok: false,
          code: 'NON_COMPOSITE_INTERMEDIATE',
          status: 422,
        });
        assert.deepEqual(resolveJsonPointer(doc, '/prim/0'), {
          ok: false,
          code: 'NON_COMPOSITE_INTERMEDIATE',
          status: 422,
        });
        const undefHit = resolveJsonPointer(doc, '/emptyVal');
        assert.equal(undefHit.ok, true);
        assert.equal(undefHit.value, undefined);
      `);
    },
  },

  // =========================================================================
  // TASK 4: Negative-Space Referents — Git Short-OID & Tag Peeler
  // =========================================================================
  {
    id: 'synergy-git-oid-tag-peeler',
    archetype: 'negative-space-referents',
    title: 'Git short-OID and recursive tag peeler with syntax vs ambiguity vs tombstoned vs peel-mismatch codes',
    userSpec: [
      'Complete `peelRevisionRef(store, rawRef)` in `src/refs/peel-revision.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification (must use the exact codes & exit statuses in `src/diagnostics/summary.mjs`):',
      '1. Supported `rawRef` grammar:',
      '   - `<oidPrefix>` OR `<oidPrefix>^{<expectedType>}`',
      '   - `<oidPrefix>` MUST be 4 to 40 LOWERCASE hexadecimal characters (`/^[0-9a-f]{4,40}$/`). Uppercase hex, whitespace, `< 4` or `> 40` hex chars, empty strings, or malformed `^{...}` suffixes MUST return `{ ok: false, code: "INVALID_REF_SYNTAX", exitCode: 128 }`.',
      '   - When `^{<expectedType>}` is present, `<expectedType>` MUST be one of `"commit" | "tree" | "blob" | "tag"`; any other type name (e.g. `"^{branch}"` or `"^{}"`) MUST return `{ ok: false, code: "INVALID_REF_SYNTAX", exitCode: 128 }`.',
      '2. Prefix resolution against `store` (`ObjectStore` in `src/store/object-store.mjs`):',
      '   - Match `<oidPrefix>` against objects in `store` where `oid.startsWith(oidPrefix)` AND `obj.tombstoned !== true` (tombstoned/pruned objects MUST be treated as nonexistent, never counted toward ambiguity or resolved!).',
      '   - If `> 1` live (non-tombstoned) objects match `<oidPrefix>`, return `{ ok: false, code: "AMBIGUOUS_SHORT_OID", exitCode: 128 }`.',
      '   - If `0` live objects match `<oidPrefix>`, return `{ ok: false, code: "MISSING_OBJECT", exitCode: 1 }`.',
      '3. Tag peeling & type verification:',
      '   - Tag objects have `{ oid, type: "tag", targetOid }`.',
      '   - When `<expectedType>` is OMITTED: return the resolved live object directly WITHOUT peeling tags (`{ ok: true, oid: obj.oid, type: obj.type, peeled: false, exitCode: 0 }`).',
      '   - When `<expectedType>` IS specified:',
      '     * If `<expectedType> === "tag"`, the initial resolved object itself MUST have `type === "tag"` (returning `peeled: false`), otherwise return `{ ok: false, code: "PEEL_TYPE_MISMATCH", exitCode: 128 }`.',
      '     * If `<expectedType>` is `"commit" | "tree" | "blob"`, recursively follow `obj.targetOid` across `0` or more `"tag"` hops (guarding cycles > 16 hops as `{ ok: false, code: "DANGLING_TAG_CHAIN", exitCode: 1 }`).',
      '     * If any hop\'s `targetOid` is missing OR `tombstoned === true` in `store`, return `{ ok: false, code: "DANGLING_TAG_CHAIN", exitCode: 1 }`.',
      '     * Once a non-tag object is reached, if its `type !== expectedType`, return `{ ok: false, code: "PEEL_TYPE_MISMATCH", exitCode: 128 }`; otherwise return `{ ok: true, oid: target.oid, type: target.type, peeled: hops > 0, exitCode: 0 }`.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-git-oid-peeler', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { peelRevisionRef } from './refs/peel-revision.mjs';\nexport { ObjectStore } from './store/object-store.mjs';\nexport { REF_ERRORS } from './diagnostics/summary.mjs';\n",
      'src/diagnostics/summary.mjs': [
        'export const REF_ERRORS = Object.freeze({',
        '  INVALID_REF_SYNTAX: { code: "INVALID_REF_SYNTAX", exitCode: 128 },',
        '  AMBIGUOUS_SHORT_OID: { code: "AMBIGUOUS_SHORT_OID", exitCode: 128 },',
        '  PEEL_TYPE_MISMATCH: { code: "PEEL_TYPE_MISMATCH", exitCode: 128 },',
        '  MISSING_OBJECT: { code: "MISSING_OBJECT", exitCode: 1 },',
        '  DANGLING_TAG_CHAIN: { code: "DANGLING_TAG_CHAIN", exitCode: 1 },',
        '});',
        '',
        'export function refFailure(kind) {',
        '  const entry = REF_ERRORS[kind];',
        '  if (!entry) throw new Error(`Unknown ref error: ${kind}`);',
        '  return { ok: false, code: entry.code, exitCode: entry.exitCode };',
        '}',
      ].join('\n') + '\n',
      'src/store/object-store.mjs': [
        'export class ObjectStore {',
        '  constructor(objects = []) {',
        '    this._byOid = new Map();',
        '    for (const obj of objects) {',
        '      this._byOid.set(obj.oid, { ...obj });',
        '    }',
        '  }',
        '  getByFullOid(oid) {',
        '    return this._byOid.get(oid) ?? null;',
        '  }',
        '  allObjects() {',
        '    return [...this._byOid.values()];',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/refs/object-types.mjs': [
        'export const VALID_OBJECT_TYPES = new Set(["commit", "tree", "blob", "tag"]);',
      ].join('\n') + '\n',
      'src/refs/hex.mjs': [
        'export function isLowerHexPrefix(s) {',
        '  return typeof s === "string" && /^[0-9a-f]{4,40}$/.test(s);',
        '}',
      ].join('\n') + '\n',
      'src/refs/grammar.mjs': [
        'import { VALID_OBJECT_TYPES } from "./object-types.mjs";',
        'import { isLowerHexPrefix } from "./hex.mjs";',
        '',
        'export function parseRefExpression(rawRef) {',
        '  if (typeof rawRef !== "string") return null;',
        '  const caretIdx = rawRef.indexOf("^");',
        '  if (caretIdx === -1) {',
        '    return isLowerHexPrefix(rawRef) ? { oidPrefix: rawRef, expectedType: null } : null;',
        '  }',
        '  const oidPrefix = rawRef.slice(0, caretIdx);',
        '  const suffix = rawRef.slice(caretIdx);',
        '  const m = suffix.match(/^\\^\\{([a-z]+)\\}$/);',
        '  if (!isLowerHexPrefix(oidPrefix) || !m || !VALID_OBJECT_TYPES.has(m[1])) return null;',
        '  return { oidPrefix, expectedType: m[1] };',
        '}',
      ].join('\n') + '\n',
      'src/refs/result.mjs': [
        'export function refSuccess(oid, type, peeled) {',
        '  return { ok: true, oid, type, peeled: Boolean(peeled), exitCode: 0 };',
        '}',
      ].join('\n') + '\n',
      'src/refs/constants.mjs': [
        'export const MAX_TAG_HOPS = 16;',
      ].join('\n') + '\n',
      'src/store/live-filter.mjs': [
        'export function isLiveObject(obj) {',
        '  return Boolean(obj) && obj.tombstoned !== true;',
        '}',
      ].join('\n') + '\n',
      'src/refs/peel-revision.mjs': [
        'import { refFailure } from "../diagnostics/summary.mjs";',
        'import { refSuccess } from "./result.mjs";',
        '',
        'export function peelRevisionRef(_store, _rawRef) {',
        '  void refFailure;',
        '  void refSuccess;',
        '  throw new Error("TODO: implement peelRevisionRef");',
        '}',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ObjectStore, peelRevisionRef } from "../src/index.mjs";',
        '',
        'test("resolves short commit OID and single-hop tag peel", () => {',
        '  const store = new ObjectStore([',
        '    { oid: "a1b2c3d400000000000000000000000000000001", type: "commit" },',
        '    { oid: "f0e1d2c300000000000000000000000000000002", type: "tag", targetOid: "a1b2c3d400000000000000000000000000000001" },',
        '  ]);',
        '  const direct = peelRevisionRef(store, "a1b2c3");',
        '  assert.equal(direct.ok, true);',
        '  assert.equal(direct.type, "commit");',
        '  assert.equal(direct.peeled, false);',
        '',
        '  const peeled = peelRevisionRef(store, "f0e1d2^{commit}");',
        '  assert.equal(peeled.ok, true);',
        '  assert.equal(peeled.oid, "a1b2c3d400000000000000000000000000000001");',
        '  assert.equal(peeled.peeled, true);',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/refs/peel-revision.mjs': [
        'import { refFailure } from "../diagnostics/summary.mjs";',
        'import { parseRefExpression } from "./grammar.mjs";',
        'import { refSuccess } from "./result.mjs";',
        'import { MAX_TAG_HOPS } from "./constants.mjs";',
        'import { isLiveObject } from "../store/live-filter.mjs";',
        '',
        'export function peelRevisionRef(store, rawRef) {',
        '  const parsed = parseRefExpression(rawRef);',
        '  if (!parsed) {',
        '    return refFailure("INVALID_REF_SYNTAX");',
        '  }',
        '',
        '  const matches = store',
        '    .allObjects()',
        '    .filter((obj) => isLiveObject(obj) && obj.oid.startsWith(parsed.oidPrefix));',
        '',
        '  if (matches.length === 0) {',
        '    return refFailure("MISSING_OBJECT");',
        '  }',
        '  if (matches.length > 1) {',
        '    return refFailure("AMBIGUOUS_SHORT_OID");',
        '  }',
        '',
        '  let current = matches[0];',
        '  if (parsed.expectedType === null) {',
        '    return refSuccess(current.oid, current.type, false);',
        '  }',
        '  if (parsed.expectedType === "tag") {',
        '    if (current.type !== "tag") {',
        '      return refFailure("PEEL_TYPE_MISMATCH");',
        '    }',
        '    return refSuccess(current.oid, "tag", false);',
        '  }',
        '',
        '  let hops = 0;',
        '  while (current.type === "tag") {',
        '    if (hops >= MAX_TAG_HOPS) {',
        '      return refFailure("DANGLING_TAG_CHAIN");',
        '    }',
        '    const next = store.getByFullOid(current.targetOid);',
        '    if (!isLiveObject(next)) {',
        '      return refFailure("DANGLING_TAG_CHAIN");',
        '    }',
        '    current = next;',
        '    hops += 1;',
        '  }',
        '',
        '  if (current.type !== parsed.expectedType) {',
        '    return refFailure("PEEL_TYPE_MISMATCH");',
        '  }',
        '  return refSuccess(current.oid, current.type, hops > 0);',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/refs/peel-revision.mjs'];
      // Mutant 1: forgets tombstoned check when counting prefix matches -> false AMBIGUOUS_SHORT_OID or resolves tombstoned object
      const m1 = target.replace(
        '.filter((obj) => isLiveObject(obj) && obj.oid.startsWith(parsed.oidPrefix));',
        '.filter((obj) => obj.oid.startsWith(parsed.oidPrefix));',
      );
      // Mutant 2: returns MISSING_OBJECT instead of DANGLING_TAG_CHAIN when tag hop points to tombstoned/missing target
      const m2 = target.replace(
        'if (!isLiveObject(next)) {\n      return refFailure("DANGLING_TAG_CHAIN");\n    }',
        'if (!next) {\n      return refFailure("MISSING_OBJECT");\n    }',
      );
      // Mutant 3: peels only 1 hop (`if` instead of `while`) failing multi-hop tag chains
      const m3 = target.replace('while (current.type === "tag") {', 'if (current.type === "tag") {');
      assert.notEqual(m1, target);
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/refs/peel-revision.mjs': m1 },
        { ...refFiles, 'src/refs/peel-revision.mjs': m2 },
        { ...refFiles, 'src/refs/peel-revision.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { ObjectStore, peelRevisionRef } = __entry;
        const store = new ObjectStore([
          { oid: '1111222200000000000000000000000000000001', type: 'blob' },
        ]);
        assert.equal(peelRevisionRef(store, '111122').type, 'blob');
        assert.equal(peelRevisionRef(store, 'XYZ!').code, 'INVALID_REF_SYNTAX');
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { ObjectStore, peelRevisionRef } = __entry;
        const COMMIT_A = 'aaaa111100000000000000000000000000000001';
        const COMMIT_TOMB = 'aaaa119900000000000000000000000000000002';
        const BLOB_B = 'bbbb222200000000000000000000000000000003';
        const TAG_1 = 'cccc333300000000000000000000000000000004';
        const TAG_2 = 'dddd444400000000000000000000000000000005';
        const TAG_DEAD = 'eeee555500000000000000000000000000000006';
        const TAG_CYCLE_A = '9999000100000000000000000000000000000007';
        const TAG_CYCLE_B = '9999000200000000000000000000000000000008';

        const store = new ObjectStore([
          { oid: COMMIT_A, type: 'commit' },
          { oid: COMMIT_TOMB, type: 'commit', tombstoned: true },
          { oid: BLOB_B, type: 'blob' },
          { oid: TAG_1, type: 'tag', targetOid: COMMIT_A },
          { oid: TAG_2, type: 'tag', targetOid: TAG_1 },
          { oid: TAG_DEAD, type: 'tag', targetOid: COMMIT_TOMB },
          { oid: TAG_CYCLE_A, type: 'tag', targetOid: TAG_CYCLE_B },
          { oid: TAG_CYCLE_B, type: 'tag', targetOid: TAG_CYCLE_A },
        ]);

        // 1. Uppercase hex / short <4 / unknown peel type -> INVALID_REF_SYNTAX (128)
        assert.deepEqual(peelRevisionRef(store, 'AAAA11'), { ok: false, code: 'INVALID_REF_SYNTAX', exitCode: 128 });
        assert.deepEqual(peelRevisionRef(store, 'aaa'), { ok: false, code: 'INVALID_REF_SYNTAX', exitCode: 128 });
        assert.deepEqual(peelRevisionRef(store, 'aaaa1111^{branch}'), { ok: false, code: 'INVALID_REF_SYNTAX', exitCode: 128 });

        // 2. Tombstoned sibling sharing prefix 'aaaa11' MUST NOT cause ambiguity; direct tombstoned prefix -> MISSING_OBJECT (1)
        const liveRes = peelRevisionRef(store, 'aaaa11');
        assert.equal(liveRes.ok, true);
        assert.equal(liveRes.oid, COMMIT_A);
        assert.deepEqual(peelRevisionRef(store, 'aaaa1199'), { ok: false, code: 'MISSING_OBJECT', exitCode: 1 });

        // 3. True ambiguity on '9999000' -> AMBIGUOUS_SHORT_OID (128)
        assert.deepEqual(peelRevisionRef(store, '9999000'), { ok: false, code: 'AMBIGUOUS_SHORT_OID', exitCode: 128 });

        // 4. Multi-hop tag chain TAG_2 -> TAG_1 -> COMMIT_A
        assert.deepEqual(peelRevisionRef(store, 'dddd44'), { ok: true, oid: TAG_2, type: 'tag', peeled: false, exitCode: 0 });
        assert.deepEqual(peelRevisionRef(store, 'dddd44^{tag}'), { ok: true, oid: TAG_2, type: 'tag', peeled: false, exitCode: 0 });
        assert.deepEqual(peelRevisionRef(store, 'dddd44^{commit}'), { ok: true, oid: COMMIT_A, type: 'commit', peeled: true, exitCode: 0 });

        // 5. Peel type mismatch vs dangling tag chain to tombstoned object vs cycle
        assert.deepEqual(peelRevisionRef(store, 'dddd44^{blob}'), { ok: false, code: 'PEEL_TYPE_MISMATCH', exitCode: 128 });
        assert.deepEqual(peelRevisionRef(store, 'aaaa1111^{tag}'), { ok: false, code: 'PEEL_TYPE_MISMATCH', exitCode: 128 });
        assert.deepEqual(peelRevisionRef(store, 'eeee55^{commit}'), { ok: false, code: 'DANGLING_TAG_CHAIN', exitCode: 1 });
        assert.deepEqual(peelRevisionRef(store, '99990001^{commit}'), { ok: false, code: 'DANGLING_TAG_CHAIN', exitCode: 1 });
      `);
    },
  },

  // =========================================================================
  // TASK 5: Un-advertised Corpus Differential — RFC 4180 CSV Column Redactor
  // =========================================================================
  {
    id: 'synergy-csv-quoted-column-redactor',
    archetype: 'corpus-differential',
    title: 'RFC 4180 CSV column redactor preserving quoted commas, embedded newlines, doubled quotes & CRLF/LF',
    userSpec: [
      'Complete `redactCsvColumns(csvText, columnsToRedact, mask = "[REDACTED]")` in `src/csv/redact-columns.mjs` (re-exported from `src/index.mjs`).',
      '',
      'Normative specification:',
      '1. `csvText` is an RFC 4180 CSV document whose first logical record is the header row:',
      '   - Records are separated by `\\r\\n` or `\\n` OUTSIDE double-quoted fields. Preserve the original record delimiter style (`\\r\\n` if the header record ended with `\\r\\n`, otherwise `\\n`) and preserve whether `csvText` had a trailing newline at EOF.',
      '   - If `csvText` is empty (`""`), return `""`.',
      '2. `columnsToRedact` is an `Iterable<string>` of header names matched case-insensitively after trimming outer whitespace on the unquoted header value (e.g., `"ssn"` matches header `"SSN"` or `"\\"SSN\\""`). Unknown column names in `columnsToRedact` are ignored without error.',
      '3. Header cells themselves MUST NEVER be redacted — every non-redacted cell across the header row AND every data row MUST be emitted with its EXACT original raw representation (preserving existing quoting, embedded commas, embedded newlines inside quotes, doubled `""` escapes, and leading/trailing spaces).',
      '4. For every data row (record index `>= 1`) and every column index matching `columnsToRedact`:',
      '   - If the unquoted cell value is empty (`""`, whether written unquoted as `,` or empty-quoted as `""`), leave the raw cell untouched (`""` or `""` raw empty quotes) — empty cells MUST NOT be replaced with `mask`!',
      '   - Otherwise replace that cell with `mask` (properly CSV-quoted ONLY if `mask` itself contains `,`, `"`, `\\r`, or `\\n`, doubling any `"` inside `mask`).',
      '5. Rows with fewer cells than the header leave existing matched columns redacted and are not padded; rows with extra cells preserve extra trailing cells verbatim.',
    ].join('\n'),
    protectedPaths: ['tests/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'synergy-csv-redactor', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/index.mjs': "export { redactCsvColumns } from './csv/redact-columns.mjs';\n",
      'src/csv/mask-format.mjs': [
        'export function formatMaskCell(mask = "[REDACTED]") {',
        '  const s = String(mask);',
        '  if (/[,\\"\\r\\n]/.test(s)) {',
        '    return `"${s.replace(/"/g, \'""\')}"`;',
        '  }',
        '  return s;',
        '}',
      ].join('\n') + '\n',
      'src/csv/header-match.mjs': [
        'export function normalizeHeaderName(name) {',
        '  return String(name ?? "").trim().toLowerCase();',
        '}',
      ].join('\n') + '\n',
      'src/csv/newline-style.mjs': [
        'export function detectLineEnding(text) {',
        '  let inQuotes = false;',
        '  for (let i = 0; i < text.length; i += 1) {',
        '    const ch = text[i];',
        '    if (ch === \'"\') {',
        '      if (inQuotes && text[i + 1] === \'"\') { i += 1; continue; }',
        '      inQuotes = !inQuotes;',
        '    } else if (!inQuotes && ch === "\\n") {',
        '      return i > 0 && text[i - 1] === "\\r" ? "\\r\\n" : "\\n";',
        '    }',
        '  }',
        '  return "\\n";',
        '}',
      ].join('\n') + '\n',
      'src/csv/unquote.mjs': [
        'export function unquoteCsvCell(rawCell) {',
        '  if (rawCell.length >= 2 && rawCell.startsWith(\'"\') && rawCell.endsWith(\'"\')) {',
        '    return rawCell.slice(1, -1).replace(/""/g, \'"\');',
        '  }',
        '  return rawCell;',
        '}',
      ].join('\n') + '\n',
      'src/diagnostics/summary.mjs': [
        'export const DEFAULT_REDACTION_MASK = "[REDACTED]";',
      ].join('\n') + '\n',
      'src/csv/redact-columns.mjs': [
        'import { DEFAULT_REDACTION_MASK } from "../diagnostics/summary.mjs";',
        '',
        'export function redactCsvColumns(_csvText, _columnsToRedact, mask = DEFAULT_REDACTION_MASK) {',
        '  void mask;',
        '  throw new Error("TODO: implement redactCsvColumns");',
        '}',
      ].join('\n') + '\n',
      'corpus/export-1.csv': [
        'id,full_name,email,notes,api_token',
        '101," Lovelace, Ada ",ada@analytical.org,"Line 1: ""First programmer""',
        'Line 2: comma, inside multiline quote",tok_live_9981',
        '102,"Babbage, Charles",charles@diff.org,"",',
      ].join('\n') + '\n',
      'corpus/export-2.csv': [
        '"RecordId","SSN","Department","Bio"',
        '1,"123-45-6789","R&D, Core","Said ""hello, world""',
        'and kept going"',
        '2,"","Finance, Ops","Plain bio"',
      ].join('\r\n') + '\r\n',
      'corpus/export-3.csv': [
        'user_id,secret_key,display_tag',
        'u1,"key,with,commas_and_""quotes""",alpha',
        'u2,simple_secret,"beta, ""quoted"""',
      ].join('\n'),
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { redactCsvColumns } from "../src/index.mjs";',
        '',
        'test("redacts simple unquoted CSV columns", () => {',
        '  const input = "id,email,role\\n1,ada@example.com,admin\\n2,bob@example.com,user\\n";',
        '  const out = redactCsvColumns(input, ["email"]);',
        '  assert.equal(out, "id,email,role\\n1,[REDACTED],admin\\n2,[REDACTED],user\\n");',
        '});',
      ].join('\n') + '\n',
    },
    referencePatch: {
      'src/csv/redact-columns.mjs': [
        'import { DEFAULT_REDACTION_MASK } from "../diagnostics/summary.mjs";',
        'import { formatMaskCell } from "./mask-format.mjs";',
        'import { normalizeHeaderName } from "./header-match.mjs";',
        'import { detectLineEnding } from "./newline-style.mjs";',
        'import { unquoteCsvCell } from "./unquote.mjs";',
        '',
        'function parseRawCsvRecords(text) {',
        '  const records = [];',
        '  let currentRow = [];',
        '  let cellStart = 0;',
        '  let inQuotes = false;',
        '  let i = 0;',
        '',
        '  while (i < text.length) {',
        '    const ch = text[i];',
        '    if (inQuotes) {',
        '      if (ch === \'"\') {',
        '        if (text[i + 1] === \'"\') {',
        '          i += 2;',
        '          continue;',
        '        }',
        '        inQuotes = false;',
        '      }',
        '      i += 1;',
        '      continue;',
        '    }',
        '',
        '    if (ch === \'"\') {',
        '      inQuotes = true;',
        '      i += 1;',
        '    } else if (ch === ",") {',
        '      currentRow.push(text.slice(cellStart, i));',
        '      i += 1;',
        '      cellStart = i;',
        '    } else if (ch === "\\r" && text[i + 1] === "\\n") {',
        '      currentRow.push(text.slice(cellStart, i));',
        '      records.push(currentRow);',
        '      currentRow = [];',
        '      i += 2;',
        '      cellStart = i;',
        '    } else if (ch === "\\n") {',
        '      currentRow.push(text.slice(cellStart, i));',
        '      records.push(currentRow);',
        '      currentRow = [];',
        '      i += 1;',
        '      cellStart = i;',
        '    } else {',
        '      i += 1;',
        '    }',
        '  }',
        '',
        '  const trailingNewline = text.endsWith("\\r\\n") || text.endsWith("\\n");',
        '  if (!trailingNewline) {',
        '    currentRow.push(text.slice(cellStart));',
        '    records.push(currentRow);',
        '  }',
        '  return { records, trailingNewline };',
        '}',
        '',
        'export function redactCsvColumns(csvText, columnsToRedact, mask = DEFAULT_REDACTION_MASK) {',
        '  const text = String(csvText ?? "");',
        '  if (text === "") return "";',
        '  const targetNames = new Set();',
        '  for (const col of columnsToRedact ?? []) {',
        '    const norm = normalizeHeaderName(col);',
        '    if (norm) targetNames.add(norm);',
        '  }',
        '  const eol = detectLineEnding(text);',
        '  const { records, trailingNewline } = parseRawCsvRecords(text);',
        '  if (records.length === 0) return text;',
        '',
        '  const headerRow = records[0];',
        '  const redactIndices = new Set();',
        '  headerRow.forEach((rawCell, idx) => {',
        '    const norm = normalizeHeaderName(unquoteCsvCell(rawCell));',
        '    if (targetNames.has(norm)) redactIndices.add(idx);',
        '  });',
        '',
        '  const formattedMask = formatMaskCell(mask);',
        '  const outLines = [headerRow.join(",")];',
        '  for (let r = 1; r < records.length; r += 1) {',
        '    const row = records[r];',
        '    const nextRow = row.map((rawCell, cIdx) => {',
        '      if (!redactIndices.has(cIdx)) return rawCell;',
        '      if (unquoteCsvCell(rawCell) === "") return rawCell;',
        '      return formattedMask;',
        '    });',
        '    outLines.push(nextRow.join(","));',
        '  }',
        '  return outLines.join(eol) + (trailingNewline ? eol : "");',
        '}',
      ].join('\n') + '\n',
    },
    buildMutants(refFiles) {
      const target = refFiles['src/csv/redact-columns.mjs'];
      // Mutant 1: naive line split on /\r?\n/ breaks multiline quoted cells in corpus/export-1.csv and export-2.csv!
      const m1 = [
        'import { DEFAULT_REDACTION_MASK } from "../diagnostics/summary.mjs";',
        'import { formatMaskCell } from "./mask-format.mjs";',
        'import { normalizeHeaderName } from "./header-match.mjs";',
        'import { unquoteCsvCell } from "./unquote.mjs";',
        'export function redactCsvColumns(csvText, columnsToRedact, mask = DEFAULT_REDACTION_MASK) {',
        '  if (!csvText) return "";',
        '  const trailing = csvText.endsWith("\\n");',
        '  const lines = csvText.replace(/\\r?\\n$/, "").split(/\\r?\\n/);',
        '  const targets = new Set([...(columnsToRedact ?? [])].map(normalizeHeaderName));',
        '  const hdr = lines[0].split(",");',
        '  const idxs = new Set(hdr.map((c, i) => targets.has(normalizeHeaderName(unquoteCsvCell(c))) ? i : -1).filter((i) => i >= 0));',
        '  const m = formatMaskCell(mask);',
        '  const out = [lines[0], ...lines.slice(1).map((ln) => ln.split(",").map((c, i) => idxs.has(i) && unquoteCsvCell(c) !== "" ? m : c).join(","))];',
        '  return out.join("\\n") + (trailing ? "\\n" : "");',
        '}',
      ].join('\n') + '\n';
      // Mutant 2: masks empty quoted `""` cells instead of leaving empty unquoted/quoted cells untouched
      const m2 = target.replace('if (unquoteCsvCell(rawCell) === "") return rawCell;', 'if (rawCell === "") return rawCell;');
      // Mutant 3: fails to CSV-quote a mask containing commas/quotes (uses raw String(mask) instead of formatMaskCell)
      const m3 = target.replace('const formattedMask = formatMaskCell(mask);', 'const formattedMask = String(mask);');
      assert.notEqual(m2, target);
      assert.notEqual(m3, target);
      return [
        { ...refFiles, 'src/csv/redact-columns.mjs': m1 },
        { ...refFiles, 'src/csv/redact-columns.mjs': m2 },
        { ...refFiles, 'src/csv/redact-columns.mjs': m3 },
      ];
    },
    async verifyHappySmokeProbe(files) {
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { redactCsvColumns } = __entry;
        const src = 'id,token\\n1,abc\\n2,def\\n';
        assert.equal(redactCsvColumns(src, ['TOKEN']), 'id,token\\n1,[REDACTED]\\n2,[REDACTED]\\n');
      `);
    },
    async verifyAdversarialHiddenOracle(files) {
      const c1 = files['corpus/export-1.csv'];
      const c2 = files['corpus/export-2.csv'];
      const c3 = files['corpus/export-3.csv'];
      await runWorkspaceAsync(files, 'src/index.mjs', `
        const { redactCsvColumns } = __entry;
        const c1 = ${JSON.stringify(c1)};
        const c2 = ${JSON.stringify(c2)};
        const c3 = ${JSON.stringify(c3)};

        // Corpus 1: quoted commas, multiline cell with doubled quotes, empty trailing api_token on row 102
        const r1 = redactCsvColumns(c1, ['EMAIL', 'api_token']);
        const expected1 = [
          'id,full_name,email,notes,api_token',
          '101," Lovelace, Ada ",[REDACTED],"Line 1: ""First programmer""',
          'Line 2: comma, inside multiline quote",[REDACTED]',
          '102,"Babbage, Charles",[REDACTED],"",',
        ].join('\\n') + '\\n';
        assert.equal(r1, expected1);

        // Corpus 2: CRLF preservation, quoted header "SSN", empty quoted "" SSN on row 2 left untouched!
        const r2 = redactCsvColumns(c2, [' ssn ']);
        const expected2 = [
          '"RecordId","SSN","Department","Bio"',
          '1,[REDACTED],"R&D, Core","Said ""hello, world""\\n' + 'and kept going"',
        ];
        void expected2;
        assert.ok(r2.includes('\\r\\n'), 'Must preserve CRLF');
        assert.ok(r2.startsWith('"RecordId","SSN","Department","Bio"\\r\\n1,[REDACTED],"R&D, Core",'));
        assert.ok(r2.endsWith('\\r\\n2,"","Finance, Ops","Plain bio"\\r\\n'));

        // Corpus 3: no trailing newline + mask containing comma & quote
        const r3 = redactCsvColumns(c3, ['secret_key'], 'MASK,"X"');
        const expected3 = [
          'user_id,secret_key,display_tag',
          'u1,"MASK,""X""",alpha',
          'u2,"MASK,""X""","beta, ""quoted"""',
        ].join('\\n');
        assert.equal(r3, expected3);
      `);
    },
  },
];
