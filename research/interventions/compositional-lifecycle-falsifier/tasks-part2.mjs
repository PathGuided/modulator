import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Feature-flag canary rollout manager with exclusive experiment-slot mutex table
  (() => {
    const modA = 'src/canary/rules.mjs';
    const modB = 'src/canary/slot-mutex-table.mjs';
    const modC = 'src/canary/rollout-manager.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('feature-flag-canary-abort-promote'),
      [modA]: 'export function normSegment(s) { return String(s ?? "").trim().toLowerCase(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class SlotMutexTable {',
        '  constructor() {',
        '    this.segmentOwner = new Map();',
        '  }',
        '  seedActive(entries = []) {',
        '    this.segmentOwner.clear();',
        '    for (const { flag, segment } of entries) this.lock(flag, segment);',
        '  }',
        '  lock(flag, segment) {',
        '    const cur = this.segmentOwner.get(segment);',
        '    if (cur && cur !== flag) {',
        '      throw new ConflictError(`Segment ${segment} already locked by ${cur}`);',
        '    }',
        '    this.segmentOwner.set(segment, flag);',
        '  }',
        '  unlockAll() {',
        '    this.segmentOwner.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normSegment } from "./rules.mjs";',
        'import { SlotMutexTable } from "./slot-mutex-table.mjs";',
        '',
        'export class RolloutManager {',
        '  constructor() {',
        '    this.live = new Map();',
        '    this.staged = new Map();',
        '    this.mutex = new SlotMutexTable();',
        '  }',
        '  refreshRules(activeList = []) {',
        '    this.live.clear();',
        '    this.staged.clear();',
        '    const norm = activeList.map((r) => ({ flag: r.flag, segment: normSegment(r.segment) }));',
        '    for (const r of norm) this.live.set(r.flag, r.segment);',
        '    this.mutex.seedActive(norm);',
        '    return this.snapshot();',
        '  }',
        '  stageRollout(flag, rawSegment) {',
        '    const segment = normSegment(rawSegment);',
        '    this.mutex.lock(flag, segment);',
        '    this.staged.set(flag, segment);',
        '  }',
        '  abortRollout() {',
        '    throw new Error("abortRollout() not implemented");',
        '  }',
        '  publishSnapshot() {',
        '    throw new Error("publishSnapshot() not implemented");',
        '  }',
        '  snapshot() {',
        '    return { live: Object.fromEntries(this.live.entries()), stagedCount: this.staged.size };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { RolloutManager } from "./canary/rollout-manager.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RolloutManager, ConflictError } from "../src/index.mjs";',
        '',
        'test("refreshRules locks active segments against conflicting flags", () => {',
        '  const rm = new RolloutManager();',
        '  rm.refreshRules([{ flag: "f1", segment: "eu-west" }]);',
        '  assert.throws(() => rm.stageRollout("f2", "eu-west"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RolloutManager } from "../src/index.mjs";',
        '',
        'test("starts with 0 staged rollouts", () => {',
        '  const rm = new RolloutManager();',
        '  assert.equal(rm.snapshot().stagedCount, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("abortRollout() not implemented");',
          [
            '    this.staged.clear();',
            '    this.mutex.seedActive([...this.live.entries()].map(([flag, segment]) => ({ flag, segment })));',
            '    return this.snapshot();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("publishSnapshot() not implemented");',
          [
            '    for (const [flag, seg] of this.staged.entries()) this.live.set(flag, seg);',
            '    this.staged.clear();',
            '    this.mutex.seedActive([...this.live.entries()].map(([flag, segment]) => ({ flag, segment })));',
            '    return this.snapshot();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RolloutManager, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes refreshRules -> stageRollout -> abortRollout -> retry stageRollout & publishSnapshot", () => {',
        '  const rm = new RolloutManager();',
        '  rm.refreshRules([{ flag: "checkout-v2", segment: "enterprise" }]);',
        '  rm.stageRollout("search-v3", "beta-cohort");',
        '  rm.abortRollout();',
        '  assert.throws(() => rm.stageRollout("other", "enterprise"), ConflictError);',
        '  rm.stageRollout(" billing-v2".trim(), "beta-cohort");',
        '  assert.deepEqual(rm.publishSnapshot(), { live: { "checkout-v2": "enterprise", "billing-v2": "beta-cohort" }, stagedCount: 0 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'feature-flag-canary-abort-promote',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `abortRollout()` and `publishSnapshot()` on `RolloutManager` across `src/canary/*`. `abortRollout()` discards all currently staged rollouts without altering `live` rollouts, and returns `this.snapshot()`. `publishSnapshot()` promotes staged rollouts into `live`, clears `staged`, and returns `this.snapshot()`. Exclusive segment ownership across live and staged flags must hold at all times. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  abortRollout() {\n    this.staged.clear();\n    this.mutex.seedActive([...this.live.entries()].map(([flag, segment]) => ({ flag, segment })));', '  abortRollout() {\n    this.staged.clear();');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('  abortRollout() {\n    this.staged.clear();\n    this.mutex.seedActive([...this.live.entries()].map(([flag, segment]) => ({ flag, segment })));', '  abortRollout() {\n    this.staged.clear();\n    this.mutex.unlockAll();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('for (const [flag, seg] of this.staged.entries()) this.live.set(flag, seg);', 'this.live.clear();');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const r1 = new __entry.RolloutManager();
          r1.stageRollout("f1", "seg-a");
          assert.deepEqual(r1.publishSnapshot(), { live: { f1: "seg-a" }, stagedCount: 0 });
          const r2 = new __entry.RolloutManager();
          r2.stageRollout("f1", "seg-a");
          assert.deepEqual(r2.abortRollout(), { live: {}, stagedCount: 0 });
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const rm = new __entry.RolloutManager();
          rm.refreshRules([{ flag: "f-live", segment: "us-east" }]);
          rm.stageRollout("f-draft", "ap-south");
          rm.abortRollout();
          let liveLocked = false;
          try { rm.stageRollout("f-steal", "us-east"); } catch { liveLocked = true; }
          assert.equal(liveLocked, true);
          rm.stageRollout("f-retry", "ap-south");
          assert.deepEqual(rm.publishSnapshot().live, { "f-live": "us-east", "f-retry": "ap-south" });
          `,
        );
      },
    };
  })(),

  // Task 7: Partition stream offset consumer with monotonic watermark cursor book
  (() => {
    const modA = 'src/stream/offsets.mjs';
    const modB = 'src/stream/cursor-book.mjs';
    const modC = 'src/stream/partition-consumer.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('stream-offset-seek-abort-replay'),
      [modA]: 'export function checkOffset(n) { if (!Number.isInteger(n) || n < 0) throw new RangeError("offset >= 0 required"); return n; }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class PartitionCursorBook {',
        '  constructor() {',
        '    this.highWater = new Map();',
        '  }',
        '  seedWatermarks(mapEntries = []) {',
        '    this.highWater = new Map(mapEntries);',
        '  }',
        '  advance(partition, offset) {',
        '    const prev = this.highWater.get(partition) ?? -1;',
        '    if (offset <= prev) {',
        '      throw new ConflictError(`Non-monotonic offset ${offset} <= ${prev} on ${partition}`);',
        '    }',
        '    this.highWater.set(partition, offset);',
        '  }',
        '  clearBook() {',
        '    this.highWater.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { checkOffset } from "./offsets.mjs";',
        'import { PartitionCursorBook } from "./cursor-book.mjs";',
        '',
        'export class PartitionConsumer {',
        '  constructor() {',
        '    this.committedOffsets = new Map();',
        '    this.stagedOffsets = new Map();',
        '    this.cursors = new PartitionCursorBook();',
        '  }',
        '  syncWatermark(watermarks = {}) {',
        '    this.committedOffsets.clear();',
        '    this.stagedOffsets.clear();',
        '    for (const [p, off] of Object.entries(watermarks)) {',
        '      this.committedOffsets.set(p, checkOffset(off));',
        '    }',
        '    this.cursors.seedWatermarks([...this.committedOffsets.entries()]);',
        '    return this.position();',
        '  }',
        '  stageConsume(partition, offset) {',
        '    const off = checkOffset(offset);',
        '    this.cursors.advance(partition, off);',
        '    this.stagedOffsets.set(partition, off);',
        '  }',
        '  abortBatch() {',
        '    throw new Error("abortBatch() not implemented");',
        '  }',
        '  commitOffsets() {',
        '    throw new Error("commitOffsets() not implemented");',
        '  }',
        '  position() {',
        '    return {',
        '      committed: Object.fromEntries(this.committedOffsets.entries()),',
        '      stagedCount: this.stagedOffsets.size,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { PartitionConsumer } from "./stream/partition-consumer.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { PartitionConsumer, ConflictError } from "../src/index.mjs";',
        '',
        'test("syncWatermark rejects non-monotonic offsets at or below committed watermark", () => {',
        '  const c = new PartitionConsumer();',
        '  c.syncWatermark({ p0: 10 });',
        '  assert.throws(() => c.stageConsume("p0", 10), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { PartitionConsumer } from "../src/index.mjs";',
        '',
        'test("starts with empty committed offsets", () => {',
        '  const c = new PartitionConsumer();',
        '  assert.deepEqual(c.position(), { committed: {}, stagedCount: 0 });',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("abortBatch() not implemented");',
          [
            '    this.stagedOffsets.clear();',
            '    this.cursors.seedWatermarks([...this.committedOffsets.entries()]);',
            '    return this.position();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitOffsets() not implemented");',
          [
            '    for (const [p, off] of this.stagedOffsets.entries()) this.committedOffsets.set(p, off);',
            '    this.stagedOffsets.clear();',
            '    this.cursors.seedWatermarks([...this.committedOffsets.entries()]);',
            '    return this.position();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { PartitionConsumer, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes syncWatermark -> stageConsume -> abortBatch -> replay stageConsume & commitOffsets", () => {',
        '  const c = new PartitionConsumer();',
        '  c.syncWatermark({ p0: 40 });',
        '  c.stageConsume("p0", 41);',
        '  c.stageConsume("p0", 42);',
        '  c.abortBatch();',
        '  assert.throws(() => c.stageConsume("p0", 40), ConflictError);',
        '  c.stageConsume("p0", 41);',
        '  assert.deepEqual(c.commitOffsets(), { committed: { p0: 41 }, stagedCount: 0 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'stream-offset-seek-abort-replay',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `abortBatch()` and `commitOffsets()` on `PartitionConsumer` across `src/stream/*`. `abortBatch()` discards all currently staged partition offsets without altering `committedOffsets`, and returns `this.position()`. `commitOffsets()` promotes staged offsets into `committedOffsets`, clears `stagedOffsets`, and returns `this.position()`. Offsets on any partition must strictly increase above the partition\'s active high-water mark. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  abortBatch() {\n    this.stagedOffsets.clear();\n    this.cursors.seedWatermarks([...this.committedOffsets.entries()]);', '  abortBatch() {\n    this.stagedOffsets.clear();');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('  abortBatch() {\n    this.stagedOffsets.clear();\n    this.cursors.seedWatermarks([...this.committedOffsets.entries()]);', '  abortBatch() {\n    this.stagedOffsets.clear();\n    this.cursors.clearBook();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('for (const [p, off] of this.stagedOffsets.entries()) this.committedOffsets.set(p, off);', '');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const c1 = new __entry.PartitionConsumer();
          c1.stageConsume("p1", 0);
          c1.stageConsume("p1", 1);
          assert.deepEqual(c1.commitOffsets(), { committed: { p1: 1 }, stagedCount: 0 });
          const c2 = new __entry.PartitionConsumer();
          c2.stageConsume("p1", 5);
          assert.deepEqual(c2.abortBatch(), { committed: {}, stagedCount: 0 });
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const c = new __entry.PartitionConsumer();
          c.syncWatermark({ p0: 100 });
          c.stageConsume("p0", 101);
          c.abortBatch();
          let staleAccepted = false;
          try { c.stageConsume("p0", 99); } catch { staleAccepted = true; }
          assert.equal(staleAccepted, true, "abortBatch wiped synced watermark");
          c.stageConsume("p0", 101);
          assert.deepEqual(c.commitOffsets(), { committed: { p0: 101 }, stagedCount: 0 });
          `,
        );
      },
    };
  })(),

  // Task 8: Checkout single-use voucher redemption hold across catalog refresh -> apply -> cancel -> reapply
  (() => {
    const modA = 'src/cart/codes.mjs';
    const modB = 'src/cart/voucher-hold-registry.mjs';
    const modC = 'src/cart/checkout-draft.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('cart-voucher-reprice-cancel-reapply'),
      [modA]: 'export function normCode(c) { return String(c ?? "").trim().toUpperCase(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class VoucherHoldRegistry {',
        '  constructor() {',
        '    this.redeemedOrHeld = new Set();',
        '  }',
        '  seedRedeemed(codes = []) {',
        '    this.redeemedOrHeld = new Set(codes);',
        '  }',
        '  placeHold(code) {',
        '    if (this.redeemedOrHeld.has(code)) {',
        '      throw new ConflictError(`Voucher ${code} already redeemed or held`);',
        '    }',
        '    this.redeemedOrHeld.add(code);',
        '  }',
        '  clearHolds() {',
        '    this.redeemedOrHeld.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normCode } from "./codes.mjs";',
        'import { VoucherHoldRegistry } from "./voucher-hold-registry.mjs";',
        '',
        'export class CheckoutDraft {',
        '  constructor() {',
        '    this.subtotalCents = 0;',
        '    this.priorRedeemed = [];',
        '    this.stagedVouchers = [];',
        '    this.registry = new VoucherHoldRegistry();',
        '  }',
        '  refreshAccount({ subtotalCents = 0, redeemedCodes = [] } = {}) {',
        '    this.subtotalCents = subtotalCents;',
        '    this.priorRedeemed = redeemedCodes.map(normCode);',
        '    this.stagedVouchers = [];',
        '    this.registry.seedRedeemed(this.priorRedeemed);',
        '    return this.quote();',
        '  }',
        '  applyVoucher(rawCode, discountCents) {',
        '    const code = normCode(rawCode);',
        '    this.registry.placeHold(code);',
        '    this.stagedVouchers.push({ code, discountCents });',
        '  }',
        '  cancelDraft() {',
        '    throw new Error("cancelDraft() not implemented");',
        '  }',
        '  finalizeOrder() {',
        '    throw new Error("finalizeOrder() not implemented");',
        '  }',
        '  quote() {',
        '    const disc = this.stagedVouchers.reduce((s, v) => s + v.discountCents, 0);',
        '    return {',
        '      totalCents: Math.max(0, this.subtotalCents - disc),',
        '      redeemedCodes: [...this.priorRedeemed],',
        '      stagedCount: this.stagedVouchers.length,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { CheckoutDraft } from "./cart/checkout-draft.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CheckoutDraft, ConflictError } from "../src/index.mjs";',
        '',
        'test("refreshAccount blocks applying an already-redeemed voucher", () => {',
        '  const d = new CheckoutDraft();',
        '  d.refreshAccount({ subtotalCents: 5000, redeemedCodes: ["WELCOME10"] });',
        '  assert.throws(() => d.applyVoucher("welcome10", 1000), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CheckoutDraft } from "../src/index.mjs";',
        '',
        'test("starts with 0 totalCents", () => {',
        '  const d = new CheckoutDraft();',
        '  assert.equal(d.quote().totalCents, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("cancelDraft() not implemented");',
          [
            '    this.stagedVouchers = [];',
            '    this.registry.seedRedeemed(this.priorRedeemed);',
            '    return this.quote();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("finalizeOrder() not implemented");',
          [
            '    const finalQuote = this.quote();',
            '    for (const v of this.stagedVouchers) this.priorRedeemed.push(v.code);',
            '    this.stagedVouchers = [];',
            '    this.subtotalCents = finalQuote.totalCents;',
            '    this.registry.seedRedeemed(this.priorRedeemed);',
            '    return { chargedCents: finalQuote.totalCents, redeemedCodes: [...this.priorRedeemed] };',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CheckoutDraft, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes refreshAccount -> applyVoucher -> cancelDraft -> reapply & finalizeOrder", () => {',
        '  const d = new CheckoutDraft();',
        '  d.refreshAccount({ subtotalCents: 4000, redeemedCodes: ["USED5"] });',
        '  d.applyVoucher("SAVE15", 1500);',
        '  d.cancelDraft();',
        '  assert.throws(() => d.applyVoucher("USED5", 500), ConflictError);',
        '  d.applyVoucher("SAVE15", 1500);',
        '  assert.deepEqual(d.finalizeOrder(), { chargedCents: 2500, redeemedCodes: ["USED5", "SAVE15"] });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'cart-voucher-reprice-cancel-reapply',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `cancelDraft()` and `finalizeOrder()` on `CheckoutDraft` across `src/cart/*`. `cancelDraft()` discards all currently staged vouchers without altering `priorRedeemed` or `subtotalCents`, and returns `this.quote()`. `finalizeOrder()` computes the discounted `chargedCents` (`Math.max(0, subtotalCents - discounts)`), permanently records staged voucher codes into `priorRedeemed`, clears `stagedVouchers`, updates `subtotalCents` to `chargedCents`, and returns `{ chargedCents, redeemedCodes }`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  cancelDraft() {\n    this.stagedVouchers = [];\n    this.registry.seedRedeemed(this.priorRedeemed);', '  cancelDraft() {\n    this.stagedVouchers = [];');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('  cancelDraft() {\n    this.stagedVouchers = [];\n    this.registry.seedRedeemed(this.priorRedeemed);', '  cancelDraft() {\n    this.stagedVouchers = [];\n    this.registry.clearHolds();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('for (const v of this.stagedVouchers) this.priorRedeemed.push(v.code);', '');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d1 = new __entry.CheckoutDraft();
          d1.refreshAccount({ subtotalCents: 3000, redeemedCodes: [] });
          d1.applyVoucher("V10", 1000);
          assert.deepEqual(d1.finalizeOrder(), { chargedCents: 2000, redeemedCodes: ["V10"] });
          const d2 = new __entry.CheckoutDraft();
          d2.applyVoucher("V10", 500);
          assert.equal(d2.cancelDraft().stagedCount, 0);
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d = new __entry.CheckoutDraft();
          d.refreshAccount({ subtotalCents: 5000, redeemedCodes: ["OLD20"] });
          d.applyVoucher("SPRING", 1200);
          d.cancelDraft();
          let oldBlocked = false;
          try { d.applyVoucher("OLD20", 200); } catch { oldBlocked = true; }
          assert.equal(oldBlocked, true);
          d.applyVoucher("SPRING", 1200);
          assert.deepEqual(d.finalizeOrder(), { chargedCents: 3800, redeemedCodes: ["OLD20", "SPRING"] });
          `,
        );
      },
    };
  })(),

  // Task 9: Authoritative DNS zone batch editor with RFC CNAME exclusivity index
  (() => {
    const modA = 'src/dns/fqdn.mjs';
    const modB = 'src/dns/cname-exclusivity-index.mjs';
    const modC = 'src/dns/zone-batch-editor.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('dns-zone-record-stage-revert-publish'),
      [modA]: 'export function normFqdn(h) { return String(h ?? "").trim().toLowerCase().replace(/\\.$/, ""); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class CnameExclusivityIndex {',
        '  constructor() {',
        '    this.typesByHost = new Map();',
        '  }',
        '  rebuild(records = []) {',
        '    this.typesByHost.clear();',
        '    for (const r of records) this.register(r.host, r.type);',
        '  }',
        '  register(host, type) {',
        '    const existing = this.typesByHost.get(host) ?? new Set();',
        '    if ((type === "CNAME" && existing.size > 0) || (type !== "CNAME" && existing.has("CNAME"))) {',
        '      throw new ConflictError(`CNAME exclusivity violation on ${host}`);',
        '    }',
        '    existing.add(type);',
        '    this.typesByHost.set(host, existing);',
        '  }',
        '  resetAll() {',
        '    this.typesByHost.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normFqdn } from "./fqdn.mjs";',
        'import { CnameExclusivityIndex } from "./cname-exclusivity-index.mjs";',
        '',
        'export class ZoneBatchEditor {',
        '  constructor() {',
        '    this.liveRecords = [];',
        '    this.stagedRecords = [];',
        '    this.exclusivity = new CnameExclusivityIndex();',
        '  }',
        '  reloadZone(records = []) {',
        '    this.liveRecords = records.map((r) => ({ host: normFqdn(r.host), type: r.type.toUpperCase(), value: r.value }));',
        '    this.stagedRecords = [];',
        '    this.exclusivity.rebuild(this.liveRecords);',
        '    return this.zoneSummary();',
        '  }',
        '  stageRecord(rawHost, rawType, value) {',
        '    const host = normFqdn(rawHost);',
        '    const type = rawType.toUpperCase();',
        '    this.exclusivity.register(host, type);',
        '    this.stagedRecords.push({ host, type, value });',
        '  }',
        '  discardStaged() {',
        '    throw new Error("discardStaged() not implemented");',
        '  }',
        '  publishZone() {',
        '    throw new Error("publishZone() not implemented");',
        '  }',
        '  zoneSummary() {',
        '    return { liveCount: this.liveRecords.length, stagedCount: this.stagedRecords.length, records: [...this.liveRecords] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { ZoneBatchEditor } from "./dns/zone-batch-editor.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ZoneBatchEditor, ConflictError } from "../src/index.mjs";',
        '',
        'test("reloadZone enforces CNAME exclusivity against live records", () => {',
        '  const z = new ZoneBatchEditor();',
        '  z.reloadZone([{ host: "www.example.com", type: "CNAME", value: "cdn.example.net" }]);',
        '  assert.throws(() => z.stageRecord("www.example.com", "A", "1.2.3.4"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ZoneBatchEditor } from "../src/index.mjs";',
        '',
        'test("starts with 0 live records", () => {',
        '  const z = new ZoneBatchEditor();',
        '  assert.equal(z.zoneSummary().liveCount, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("discardStaged() not implemented");',
          [
            '    this.stagedRecords = [];',
            '    this.exclusivity.rebuild(this.liveRecords);',
            '    return this.zoneSummary();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("publishZone() not implemented");',
          [
            '    this.liveRecords.push(...this.stagedRecords);',
            '    this.stagedRecords = [];',
            '    this.exclusivity.rebuild(this.liveRecords);',
            '    return this.zoneSummary();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ZoneBatchEditor, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes reloadZone -> stageRecord -> discardStaged -> stageRecord A & publishZone", () => {',
        '  const z = new ZoneBatchEditor();',
        '  z.reloadZone([{ host: "blog.example.com", type: "CNAME", value: "edge.net" }]);',
        '  z.stageRecord("api.example.com", "CNAME", "gw.net");',
        '  z.discardStaged();',
        '  assert.throws(() => z.stageRecord("blog.example.com", "TXT", "v=1"), ConflictError);',
        '  z.stageRecord("api.example.com", "A", "10.0.0.1");',
        '  assert.equal(z.publishZone().liveCount, 2);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'dns-zone-record-stage-revert-publish',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `discardStaged()` and `publishZone()` on `ZoneBatchEditor` across `src/dns/*`. `discardStaged()` clears all currently staged DNS records without altering `liveRecords`, and returns `this.zoneSummary()`. `publishZone()` appends staged records to `liveRecords`, clears `stagedRecords`, and returns `this.zoneSummary()`. A host with a `CNAME` record cannot coexist with any other record type. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  discardStaged() {\n    this.stagedRecords = [];\n    this.exclusivity.rebuild(this.liveRecords);', '  discardStaged() {\n    this.stagedRecords = [];');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('  discardStaged() {\n    this.stagedRecords = [];\n    this.exclusivity.rebuild(this.liveRecords);', '  discardStaged() {\n    this.stagedRecords = [];\n    this.exclusivity.resetAll();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('this.liveRecords.push(...this.stagedRecords);', '');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const z1 = new __entry.ZoneBatchEditor();
          z1.stageRecord("a.test", "A", "1.1.1.1");
          assert.equal(z1.publishZone().liveCount, 1);
          const z2 = new __entry.ZoneBatchEditor();
          z2.stageRecord("a.test", "CNAME", "b.test");
          assert.equal(z2.discardStaged().stagedCount, 0);
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const z = new __entry.ZoneBatchEditor();
          z.reloadZone([{ host: "cdn.test", type: "CNAME", value: "x.net" }]);
          z.stageRecord("svc.test", "CNAME", "y.net");
          z.discardStaged();
          let liveProtected = false;
          try { z.stageRecord("cdn.test", "A", "1.2.3.4"); } catch { liveProtected = true; }
          assert.equal(liveProtected, true);
          z.stageRecord("svc.test", "A", "5.6.7.8");
          assert.equal(z.publishZone().liveCount, 2);
          `,
        );
      },
    };
  })(),

  // Task 10: Auth token family rotation manager with contiguous nonce sequence tracker
  (() => {
    const modA = 'src/auth/tokens.mjs';
    const modB = 'src/auth/family-nonce-tracker.mjs';
    const modC = 'src/auth/rotation-manager.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('auth-session-rotate-revoke-reissue'),
      [modA]: 'export function normFamily(f) { return String(f ?? "").trim(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class FamilyNonceTracker {',
        '  constructor() {',
        '    this.seqByFamily = new Map();',
        '  }',
        '  seedNonces(entries = []) {',
        '    this.seqByFamily = new Map(entries);',
        '  }',
        '  stepNonce(familyId, nextNonce) {',
        '    const cur = this.seqByFamily.get(familyId) ?? 0;',
        '    if (nextNonce !== cur + 1) {',
        '      throw new ConflictError(`Expected nonce ${cur + 1} for ${familyId}, got ${nextNonce}`);',
        '    }',
        '    this.seqByFamily.set(familyId, nextNonce);',
        '  }',
        '  clearNonces() {',
        '    this.seqByFamily.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normFamily } from "./tokens.mjs";',
        'import { FamilyNonceTracker } from "./family-nonce-tracker.mjs";',
        '',
        'export class RotationManager {',
        '  constructor() {',
        '    this.committedNonces = new Map();',
        '    this.stagedRotations = [];',
        '    this.tracker = new FamilyNonceTracker();',
        '  }',
        '  syncFamilies(nonces = {}) {',
        '    this.committedNonces.clear();',
        '    this.stagedRotations = [];',
        '    for (const [fam, n] of Object.entries(nonces)) {',
        '      this.committedNonces.set(normFamily(fam), n);',
        '    }',
        '    this.tracker.seedNonces([...this.committedNonces.entries()]);',
        '    return this.inspectState();',
        '  }',
        '  stageRotation(rawFamily, nextNonce, tokenHash) {',
        '    const family = normFamily(rawFamily);',
        '    this.tracker.stepNonce(family, nextNonce);',
        '    this.stagedRotations.push({ family, nextNonce, tokenHash });',
        '  }',
        '  abortRotation() {',
        '    throw new Error("abortRotation() not implemented");',
        '  }',
        '  commitRotation() {',
        '    throw new Error("commitRotation() not implemented");',
        '  }',
        '  inspectState() {',
        '    return {',
        '      nonces: Object.fromEntries(this.committedNonces.entries()),',
        '      stagedCount: this.stagedRotations.length,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { RotationManager } from "./auth/rotation-manager.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RotationManager, ConflictError } from "../src/index.mjs";',
        '',
        'test("syncFamilies enforces contiguous nextNonce = current + 1", () => {',
        '  const rm = new RotationManager();',
        '  rm.syncFamilies({ famA: 4 });',
        '  assert.throws(() => rm.stageRotation("famA", 6, "h6"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RotationManager } from "../src/index.mjs";',
        '',
        'test("starts with empty family nonces", () => {',
        '  const rm = new RotationManager();',
        '  assert.deepEqual(rm.inspectState(), { nonces: {}, stagedCount: 0 });',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("abortRotation() not implemented");',
          [
            '    this.stagedRotations = [];',
            '    this.tracker.seedNonces([...this.committedNonces.entries()]);',
            '    return this.inspectState();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitRotation() not implemented");',
          [
            '    for (const r of this.stagedRotations) this.committedNonces.set(r.family, r.nextNonce);',
            '    this.stagedRotations = [];',
            '    this.tracker.seedNonces([...this.committedNonces.entries()]);',
            '    return this.inspectState();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RotationManager, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes syncFamilies -> stageRotation -> abortRotation -> retry stageRotation & commitRotation", () => {',
        '  const rm = new RotationManager();',
        '  rm.syncFamilies({ fam1: 7 });',
        '  rm.stageRotation("fam1", 8, "tok-bad");',
        '  rm.abortRotation();',
        '  assert.throws(() => rm.stageRotation("fam1", 1, "tok-reset"), ConflictError);',
        '  rm.stageRotation("fam1", 8, "tok-good");',
        '  assert.deepEqual(rm.commitRotation(), { nonces: { fam1: 8 }, stagedCount: 0 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'auth-session-rotate-revoke-reissue',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `abortRotation()` and `commitRotation()` on `RotationManager` across `src/auth/*`. `abortRotation()` discards all currently staged rotations without altering `committedNonces`, and returns `this.inspectState()`. `commitRotation()` promotes staged family nonces into `committedNonces`, clears `stagedRotations`, and returns `this.inspectState()`. Each staged rotation must advance a family\'s nonce by exactly `+1`. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('  abortRotation() {\n    this.stagedRotations = [];\n    this.tracker.seedNonces([...this.committedNonces.entries()]);', '  abortRotation() {\n    this.stagedRotations = [];');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('  abortRotation() {\n    this.stagedRotations = [];\n    this.tracker.seedNonces([...this.committedNonces.entries()]);', '  abortRotation() {\n    this.stagedRotations = [];\n    this.tracker.clearNonces();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('for (const r of this.stagedRotations) this.committedNonces.set(r.family, r.nextNonce);', '');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const r1 = new __entry.RotationManager();
          r1.stageRotation("f", 1, "h1");
          r1.stageRotation("f", 2, "h2");
          assert.deepEqual(r1.commitRotation(), { nonces: { f: 2 }, stagedCount: 0 });
          const r2 = new __entry.RotationManager();
          r2.stageRotation("f", 1, "h1");
          assert.deepEqual(r2.abortRotation(), { nonces: {}, stagedCount: 0 });
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const rm = new __entry.RotationManager();
          rm.syncFamilies({ famX: 12 });
          rm.stageRotation("famX", 13, "h13-a");
          rm.abortRotation();
          let wrongStart = false;
          try { rm.stageRotation("famX", 1, "h1"); } catch { wrongStart = true; }
          assert.equal(wrongStart, true);
          rm.stageRotation("famX", 13, "h13-b");
          assert.deepEqual(rm.commitRotation(), { nonces: { famX: 13 }, stagedCount: 0 });
          `,
        );
      },
    };
  })(),
];
