import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/defaults.mjs': 'export const STRICT_LIFECYCLE = true;\n',
    'src/logging/trace.mjs': 'export function traceOp(domain, op) { return `${domain}:${op}`; }\n',
    'src/utils/numbers.mjs': 'export function toNonNegInt(n) { const v = Math.trunc(Number(n) || 0); return v > 0 ? v : 0; }\n',
    'src/errors/domain-error.mjs': 'export class ConflictError extends Error {}\n',
    'tests/helpers.mjs': 'export function seqId(n = 1) { return `tx-${n}`; }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: Entity session with UniqueSlugIndex across refresh -> stage -> rollback -> retry commit
  (() => {
    const modA = 'src/entity/types.mjs';
    const modB = 'src/entity/unique-slug-index.mjs';
    const modC = 'src/entity/entity-session.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('entity-session-refresh-rollback-retry'),
      [modA]: 'export function normalizeSlug(s) { return String(s ?? "").trim().toLowerCase(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class UniqueSlugIndex {',
        '  constructor() {',
        '    this.slugToEntity = new Map();',
        '    this.entityToSlug = new Map();',
        '  }',
        '  resetFromRows(rows = []) {',
        '    this.slugToEntity.clear();',
        '    this.entityToSlug.clear();',
        '    for (const r of rows) this.claim(r.id, r.slug);',
        '  }',
        '  claim(entityId, slug) {',
        '    const existing = this.slugToEntity.get(slug);',
        '    if (existing && existing !== entityId) {',
        '      throw new ConflictError(`Slug ${slug} already claimed by ${existing}`);',
        '    }',
        '    const prevSlug = this.entityToSlug.get(entityId);',
        '    if (prevSlug && prevSlug !== slug) this.slugToEntity.delete(prevSlug);',
        '    this.slugToEntity.set(slug, entityId);',
        '    this.entityToSlug.set(entityId, slug);',
        '  }',
        '  clearAll() {',
        '    this.slugToEntity.clear();',
        '    this.entityToSlug.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normalizeSlug } from "./types.mjs";',
        'import { UniqueSlugIndex } from "./unique-slug-index.mjs";',
        '',
        'export class EntitySession {',
        '  constructor() {',
        '    this.committed = new Map();',
        '    this.staged = new Map();',
        '    this.epoch = 0;',
        '    this.slugIndex = new UniqueSlugIndex();',
        '  }',
        '  refresh(serverRows = [], epoch = 1) {',
        '    this.committed.clear();',
        '    this.staged.clear();',
        '    const clean = serverRows.map((r) => ({ id: r.id, slug: normalizeSlug(r.slug) }));',
        '    for (const r of clean) this.committed.set(r.id, r.slug);',
        '    this.slugIndex.resetFromRows(clean);',
        '    this.epoch = epoch;',
        '    return this.snapshot();',
        '  }',
        '  stageUpdate(entityId, rawSlug) {',
        '    const slug = normalizeSlug(rawSlug);',
        '    this.slugIndex.claim(entityId, slug);',
        '    this.staged.set(entityId, slug);',
        '  }',
        '  rollback() {',
        '    throw new Error("rollback() not implemented");',
        '  }',
        '  commit() {',
        '    throw new Error("commit() not implemented");',
        '  }',
        '  snapshot() {',
        '    const out = {};',
        '    for (const [k, v] of this.committed.entries()) out[k] = v;',
        '    return { epoch: this.epoch, pendingCount: this.staged.size, entities: out };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { EntitySession } from "./entity/entity-session.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntitySession, ConflictError } from "../src/index.mjs";',
        '',
        'test("refresh loads baseline rows and stageUpdate enforces immediate slug uniqueness", () => {',
        '  const s = new EntitySession();',
        '  s.refresh([{ id: "u1", slug: "Alice" }], 3);',
        '  assert.throws(() => s.stageUpdate("u2", "alice"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntitySession } from "../src/index.mjs";',
        '',
        'test("starts with empty session at epoch 0", () => {',
        '  const s = new EntitySession();',
        '  assert.equal(s.snapshot().epoch, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("rollback() not implemented");',
          [
            '    this.staged.clear();',
            '    const rows = [...this.committed.entries()].map(([id, slug]) => ({ id, slug }));',
            '    this.slugIndex.resetFromRows(rows);',
            '    return this.snapshot();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commit() not implemented");',
          [
            '    if (this.staged.size > 0) {',
            '      for (const [id, slug] of this.staged.entries()) this.committed.set(id, slug);',
            '      this.staged.clear();',
            '      this.epoch += 1;',
            '    }',
            '    const rows = [...this.committed.entries()].map(([id, slug]) => ({ id, slug }));',
            '    this.slugIndex.resetFromRows(rows);',
            '    return this.snapshot();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EntitySession, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes refresh -> stageUpdate -> rollback -> retry stageUpdate & commit on one session", () => {',
        '  const s = new EntitySession();',
        '  s.refresh([{ id: "u1", slug: "root" }], 5);',
        '  s.stageUpdate("u2", "beta");',
        '  s.rollback();',
        '  assert.throws(() => s.stageUpdate("u3", "root"), ConflictError);',
        '  s.stageUpdate("u3", "beta");',
        '  const res = s.commit();',
        '  assert.deepEqual(res, { epoch: 6, pendingCount: 0, entities: { u1: "root", u3: "beta" } });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'entity-session-refresh-rollback-retry',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rollback()` and `commit()` on `EntitySession` across `src/entity/*`. `rollback()` discards all currently staged updates without altering committed entities or `epoch`, and returns `this.snapshot()`. `commit()` promotes all staged updates into `committed`, clears `staged`, increments `epoch` by `1` when at least one update was staged (leaving `epoch` unchanged on an empty commit), and returns `this.snapshot()`. Slug uniqueness across committed and staged entities must hold at all times. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        // M1: rollback clears `this.staged` without resetting `slugIndex` (blocks retry of rolled-back slug)
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace(
          '    const rows = [...this.committed.entries()].map(([id, slug]) => ({ id, slug }));\n    this.slugIndex.resetFromRows(rows);\n    return this.snapshot();',
          '    return this.snapshot();',
        );
        m1[lifeTest] = base[lifeTest];
        // M2: rollback calls `slugIndex.clearAll()` (wipes committed `refresh()` baseline!)
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace(
          '    const rows = [...this.committed.entries()].map(([id, slug]) => ({ id, slug }));\n    this.slugIndex.resetFromRows(rows);',
          '    this.slugIndex.clearAll();',
        );
        m2[lifeTest] = base[lifeTest];
        // M3: commit increments epoch even when 0 updates staged
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('    if (this.staged.size > 0) {', '    if (true) {');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s1 = new __entry.EntitySession();
          s1.stageUpdate("a", "one");
          const c1 = s1.commit();
          assert.deepEqual(c1, { epoch: 1, pendingCount: 0, entities: { a: "one" } });

          const s2 = new __entry.EntitySession();
          s2.stageUpdate("a", "temp");
          const r2 = s2.rollback();
          assert.deepEqual(r2, { epoch: 0, pendingCount: 0, entities: {} });

          const s3 = new __entry.EntitySession();
          assert.equal(s3.commit().epoch, 0);
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s = new __entry.EntitySession();
          s.refresh([{ id: "e1", slug: "primary" }, { id: "e2", slug: "legacy" }], 10);
          s.stageUpdate("e2", "migrated");
          s.stageUpdate("e3", "legacy");
          s.rollback();
          // After rollback: "migrated" must be free again, AND "primary"/"legacy" must still belong to e1/e2!
          let dupCaught = false;
          try { s.stageUpdate("e4", "legacy"); } catch { dupCaught = true; }
          assert.equal(dupCaught, true, "Rollback wiped committed baseline uniqueness for legacy");
          s.stageUpdate("e4", "migrated");
          const out = s.commit();
          assert.deepEqual(out, {
            epoch: 11,
            pendingCount: 0,
            entities: { e1: "primary", e2: "legacy", e4: "migrated" },
          });
          // Second cycle after commit: stage + rollback must keep newly committed "migrated" protected
          s.stageUpdate("e5", "transient");
          s.rollback();
          let postCommitDup = false;
          try { s.stageUpdate("e5", "migrated"); } catch { postCommitDup = true; }
          assert.equal(postCommitDup, true, "Rollback after commit failed to preserve committed slug");
          `,
        );
      },
    };
  })(),

  // Task 2: Package coordinate rename staging + downstream consumer resolution cache
  (() => {
    const modA = 'src/pkg/coords.mjs';
    const modB = 'src/pkg/consumer-resolution-cache.mjs';
    const modC = 'src/pkg/catalog-migrator.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('package-alias-rename-consumer-graph'),
      [modA]: 'export function canonicalPkg(name) { return String(name ?? "").trim(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class ConsumerResolutionCache {',
        '  constructor() {',
        '    this.aliasMap = new Map();',
        '  }',
        '  seedAliases(entries = []) {',
        '    this.aliasMap.clear();',
        '    for (const [fromPkg, toPkg] of entries) this.aliasMap.set(fromPkg, toPkg);',
        '  }',
        '  putAlias(fromPkg, toPkg) {',
        '    for (const [k, v] of this.aliasMap.entries()) {',
        '      if (v === toPkg && k !== fromPkg) {',
        '        throw new ConflictError(`Target coordinate ${toPkg} already aliased from ${k}`);',
        '      }',
        '    }',
        '    this.aliasMap.set(fromPkg, toPkg);',
        '  }',
        '  resolveTarget(pkg) {',
        '    let cur = pkg;',
        '    const seen = new Set();',
        '    while (this.aliasMap.has(cur) && !seen.has(cur)) {',
        '      seen.add(cur);',
        '      cur = this.aliasMap.get(cur);',
        '    }',
        '    return cur;',
        '  }',
        '  wipe() {',
        '    this.aliasMap.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { canonicalPkg } from "./coords.mjs";',
        'import { ConsumerResolutionCache } from "./consumer-resolution-cache.mjs";',
        '',
        'export class CatalogMigrator {',
        '  constructor() {',
        '    this.committedAliases = new Map();',
        '    this.stagedAliases = new Map();',
        '    this.consumers = new Map();',
        '    this.cache = new ConsumerResolutionCache();',
        '  }',
        '  syncCatalog({ aliases = [], consumers = [] } = {}) {',
        '    this.committedAliases = new Map(aliases.map(([a, b]) => [canonicalPkg(a), canonicalPkg(b)]));',
        '    this.stagedAliases.clear();',
        '    this.consumers = new Map(consumers.map((c) => [c.id, [...c.requires]]));',
        '    this.cache.seedAliases([...this.committedAliases.entries()]);',
        '  }',
        '  stageRename(oldCoord, newCoord) {',
        '    const fromPkg = canonicalPkg(oldCoord);',
        '    const toPkg = canonicalPkg(newCoord);',
        '    this.cache.putAlias(fromPkg, toPkg);',
        '    this.stagedAliases.set(fromPkg, toPkg);',
        '  }',
        '  abortStaging() {',
        '    throw new Error("abortStaging() not implemented");',
        '  }',
        '  commitAndResolve(consumerId) {',
        '    throw new Error("commitAndResolve(consumerId) not implemented");',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { CatalogMigrator } from "./pkg/catalog-migrator.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CatalogMigrator, ConflictError } from "../src/index.mjs";',
        '',
        'test("syncCatalog loads baseline aliases and rejects colliding staged target", () => {',
        '  const m = new CatalogMigrator();',
        '  m.syncCatalog({ aliases: [["zlib/1.2", "zlib-ng/2.0"]], consumers: [{ id: "app", requires: ["zlib/1.2"] }] });',
        '  assert.throws(() => m.stageRename("other/1.0", "zlib-ng/2.0"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CatalogMigrator } from "../src/index.mjs";',
        '',
        'test("instantiates CatalogMigrator", () => {',
        '  const m = new CatalogMigrator();',
        '  assert.ok(m);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("abortStaging() not implemented");',
          [
            '    this.stagedAliases.clear();',
            '    this.cache.seedAliases([...this.committedAliases.entries()]);',
            '    return { stagedCount: 0, committedCount: this.committedAliases.size };',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitAndResolve(consumerId) not implemented");',
          [
            '    for (const [k, v] of this.stagedAliases.entries()) this.committedAliases.set(k, v);',
            '    this.stagedAliases.clear();',
            '    this.cache.seedAliases([...this.committedAliases.entries()]);',
            '    const reqs = this.consumers.get(consumerId);',
            '    if (!reqs) throw new Error(`Unknown consumer: ${consumerId}`);',
            '    return reqs.map((r) => this.cache.resolveTarget(r));',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { CatalogMigrator } from "../src/index.mjs";',
        '',
        'test("composes syncCatalog -> stageRename -> abortStaging -> retry stageRename -> commitAndResolve", () => {',
        '  const m = new CatalogMigrator();',
        '  m.syncCatalog({ aliases: [["core/1.0", "core/1.1"]], consumers: [{ id: "cli", requires: ["core/1.0", "fmt/8.0"] }] });',
        '  m.stageRename("fmt/8.0", "fmt/9.0-rc");',
        '  m.abortStaging();',
        '  m.stageRename("net/1.0", "fmt/9.0-rc");',
        '  const resolved = m.commitAndResolve("cli");',
        '  assert.deepEqual(resolved, ["core/1.1", "fmt/8.0"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'package-alias-rename-consumer-graph',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `abortStaging()` and `commitAndResolve(consumerId)` on `CatalogMigrator` across `src/pkg/*`. `abortStaging()` discards all staged renames while preserving synced/committed aliases and returns `{ stagedCount: 0, committedCount }`. `commitAndResolve(consumerId)` promotes any staged renames into `committedAliases`, clears `stagedAliases`, and returns the resolved coordinate array for `consumerId`\'s `requires` list in order (throwing an Error if `consumerId` is unknown). Target-alias conflict checks must remain consistent with committed aliases at all times. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('    this.cache.seedAliases([...this.committedAliases.entries()]);\n    return { stagedCount: 0', '    return { stagedCount: 0');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('    this.cache.seedAliases([...this.committedAliases.entries()]);\n    return { stagedCount: 0', '    this.cache.wipe();\n    return { stagedCount: 0');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('    if (!reqs) throw new Error(`Unknown consumer: ${consumerId}`);', '    if (!reqs) return [];');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const m1 = new __entry.CatalogMigrator();
          m1.syncCatalog({ aliases: [], consumers: [{ id: "web", requires: ["ui/1"] }] });
          m1.stageRename("ui/1", "ui/2");
          assert.deepEqual(m1.commitAndResolve("web"), ["ui/2"]);

          const m2 = new __entry.CatalogMigrator();
          m2.stageRename("a/1", "a/2");
          assert.deepEqual(m2.abortStaging(), { stagedCount: 0, committedCount: 0 });
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const m = new __entry.CatalogMigrator();
          m.syncCatalog({
            aliases: [["ssl/1.1", "ssl/3.0"]],
            consumers: [{ id: "worker", requires: ["ssl/1.1", "log/1.0"] }],
          });
          m.stageRename("log/1.0", "log/2.0");
          m.abortStaging();
          // Synced ssl/1.1 -> ssl/3.0 must still resolve AND block collisions, while log/2.0 must be free!
          let collided = false;
          try { m.stageRename("other/1.0", "ssl/3.0"); } catch { collided = true; }
          assert.equal(collided, true, "abortStaging wiped synced alias collision check");
          m.stageRename("alt-log/1.0", "log/2.0");
          assert.deepEqual(m.commitAndResolve("worker"), ["ssl/3.0", "log/1.0"]);
          let missingThrew = false;
          try { m.commitAndResolve("nonexistent"); } catch { missingThrew = true; }
          assert.equal(missingThrew, true);
          `,
        );
      },
    };
  })(),

  // Task 3: Tenant byte-quota reservation ledger across sync -> stage -> rollback -> retry commit
  (() => {
    const modA = 'src/quota/units.mjs';
    const modB = 'src/quota/reservation-book.mjs';
    const modC = 'src/quota/quota-coordinator.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('quota-ledger-lease-abort-reacquire'),
      [modA]: 'export function assertPositiveBytes(n) { if (!Number.isInteger(n) || n <= 0) throw new RangeError("bytes must be positive integer"); return n; }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class TenantReservationBook {',
        '  constructor(limitBytes = 1000) {',
        '    this.limitBytes = limitBytes;',
        '    this.heldBytes = 0;',
        '  }',
        '  resetBaseline(limitBytes, committedBytes) {',
        '    this.limitBytes = limitBytes;',
        '    this.heldBytes = committedBytes;',
        '  }',
        '  hold(bytes) {',
        '    if (this.heldBytes + bytes > this.limitBytes) {',
        '      throw new ConflictError(`Quota exceeded: ${this.heldBytes + bytes} > ${this.limitBytes}`);',
        '    }',
        '    this.heldBytes += bytes;',
        '  }',
        '  zero() {',
        '    this.heldBytes = 0;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { assertPositiveBytes } from "./units.mjs";',
        'import { TenantReservationBook } from "./reservation-book.mjs";',
        '',
        'export class QuotaCoordinator {',
        '  constructor(limitBytes = 1000) {',
        '    this.limitBytes = limitBytes;',
        '    this.committedItems = new Map();',
        '    this.stagedItems = new Map();',
        '    this.book = new TenantReservationBook(limitBytes);',
        '  }',
        '  syncUsage(limitBytes, existingAllocations = []) {',
        '    this.limitBytes = limitBytes;',
        '    this.committedItems.clear();',
        '    this.stagedItems.clear();',
        '    let sum = 0;',
        '    for (const item of existingAllocations) {',
        '      const b = assertPositiveBytes(item.bytes);',
        '      this.committedItems.set(item.key, b);',
        '      sum += b;',
        '    }',
        '    this.book.resetBaseline(limitBytes, sum);',
        '    return this.status();',
        '  }',
        '  stageAllocation(key, bytes) {',
        '    const b = assertPositiveBytes(bytes);',
        '    this.book.hold(b);',
        '    this.stagedItems.set(key, (this.stagedItems.get(key) ?? 0) + b);',
        '  }',
        '  rollbackAllocation() {',
        '    throw new Error("rollbackAllocation() not implemented");',
        '  }',
        '  commitBatch() {',
        '    throw new Error("commitBatch() not implemented");',
        '  }',
        '  status() {',
        '    let committedBytes = 0;',
        '    for (const b of this.committedItems.values()) committedBytes += b;',
        '    let stagedBytes = 0;',
        '    for (const b of this.stagedItems.values()) stagedBytes += b;',
        '    return { limitBytes: this.limitBytes, committedBytes, stagedBytes, availableBytes: this.limitBytes - this.book.heldBytes };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { QuotaCoordinator } from "./quota/quota-coordinator.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { QuotaCoordinator, ConflictError } from "../src/index.mjs";',
        '',
        'test("syncUsage enforces quota ceiling on subsequent stageAllocation", () => {',
        '  const q = new QuotaCoordinator();',
        '  q.syncUsage(500, [{ key: "snap-1", bytes: 400 }]);',
        '  assert.throws(() => q.stageAllocation("snap-2", 150), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { QuotaCoordinator } from "../src/index.mjs";',
        '',
        'test("reports default 1000-byte limit", () => {',
        '  const q = new QuotaCoordinator();',
        '  assert.equal(q.status().limitBytes, 1000);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("rollbackAllocation() not implemented");',
          [
            '    this.stagedItems.clear();',
            '    let sum = 0;',
            '    for (const b of this.committedItems.values()) sum += b;',
            '    this.book.resetBaseline(this.limitBytes, sum);',
            '    return this.status();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitBatch() not implemented");',
          [
            '    for (const [k, b] of this.stagedItems.entries()) {',
            '      this.committedItems.set(k, (this.committedItems.get(k) ?? 0) + b);',
            '    }',
            '    this.stagedItems.clear();',
            '    let sum = 0;',
            '    for (const b of this.committedItems.values()) sum += b;',
            '    this.book.resetBaseline(this.limitBytes, sum);',
            '    return this.status();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { QuotaCoordinator, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes syncUsage -> stageAllocation -> rollbackAllocation -> retry & commitBatch", () => {',
        '  const q = new QuotaCoordinator();',
        '  q.syncUsage(500, [{ key: "base", bytes: 300 }]);',
        '  q.stageAllocation("try1", 180);',
        '  q.rollbackAllocation();',
        '  assert.throws(() => q.stageAllocation("too-big", 250), ConflictError);',
        '  q.stageAllocation("try2", 180);',
        '  assert.deepEqual(q.commitBatch(), { limitBytes: 500, committedBytes: 480, stagedBytes: 0, availableBytes: 20 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'quota-ledger-lease-abort-reacquire',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rollbackAllocation()` and `commitBatch()` on `QuotaCoordinator` across `src/quota/*`. `rollbackAllocation()` discards all staged allocations while preserving synced/committed allocations and returns `this.status()`. `commitBatch()` merges staged byte allocations into `committedItems` (summing bytes when a key already exists), clears `stagedItems`, and returns `this.status()`. Total committed plus staged bytes must never exceed `limitBytes`. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('    let sum = 0;\n    for (const b of this.committedItems.values()) sum += b;\n    this.book.resetBaseline(this.limitBytes, sum);\n    return this.status();', '    return this.status();');
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('    let sum = 0;\n    for (const b of this.committedItems.values()) sum += b;\n    this.book.resetBaseline(this.limitBytes, sum);\n    return this.status();', '    this.book.zero();\n    return this.status();');
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('(this.committedItems.get(k) ?? 0) + b', 'b');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const q1 = new __entry.QuotaCoordinator(400);
          q1.stageAllocation("a", 150);
          q1.stageAllocation("a", 50);
          assert.deepEqual(q1.commitBatch(), { limitBytes: 400, committedBytes: 200, stagedBytes: 0, availableBytes: 200 });

          const q2 = new __entry.QuotaCoordinator(400);
          q2.stageAllocation("temp", 300);
          const r2 = q2.rollbackAllocation();
          assert.equal(r2.stagedBytes, 0);
          assert.equal(r2.committedBytes, 0);
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const q = new __entry.QuotaCoordinator();
          q.syncUsage(1000, [{ key: "vol-1", bytes: 700 }]);
          q.stageAllocation("vol-2", 250);
          q.rollbackAllocation();
          // Must still enforce 700 committed baseline (reject 350), AND release rolled-back 250 (accept 280)!
          let overThrew = false;
          try { q.stageAllocation("vol-over", 350); } catch { overThrew = true; }
          assert.equal(overThrew, true, "rollbackAllocation wiped synced committed byte baseline");
          q.stageAllocation("vol-1", 280);
          const st = q.commitBatch();
          assert.deepEqual(st, { limitBytes: 1000, committedBytes: 980, stagedBytes: 0, availableBytes: 20 });
          `,
        );
      },
    };
  })(),

  // Task 4: Prepared SQL plan cache across schema reload -> staged DDL -> revert -> retry execute
  (() => {
    const modA = 'src/ddl/columns.mjs';
    const modB = 'src/ddl/prepared-plan-cache.mjs';
    const modC = 'src/ddl/schema-sandbox.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('query-plan-schema-reload-fallback'),
      [modA]: 'export function normCol(c) { return String(c ?? "").trim().toLowerCase(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class PreparedPlanCache {',
        '  constructor() {',
        '    this.activeCols = new Set();',
        '    this.planDigest = "cols:";',
        '  }',
        '  compileFor(columns = []) {',
        '    this.activeCols = new Set(columns);',
        '    this.planDigest = `cols:${[...this.activeCols].sort().join(",")}`;',
        '  }',
        '  applyAddColumn(col) {',
        '    if (this.activeCols.has(col)) throw new ConflictError(`Column ${col} already exists`);',
        '    this.activeCols.add(col);',
        '    this.planDigest = `cols:${[...this.activeCols].sort().join(",")}`;',
        '  }',
        '  applyDropColumn(col) {',
        '    if (!this.activeCols.has(col)) throw new ConflictError(`Column ${col} does not exist`);',
        '    this.activeCols.delete(col);',
        '    this.planDigest = `cols:${[...this.activeCols].sort().join(",")}`;',
        '  }',
        '  resetEmpty() {',
        '    this.activeCols.clear();',
        '    this.planDigest = "cols:";',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normCol } from "./columns.mjs";',
        'import { PreparedPlanCache } from "./prepared-plan-cache.mjs";',
        '',
        'export class SchemaSandbox {',
        '  constructor() {',
        '    this.committedCols = new Set();',
        '    this.stagedOps = [];',
        '    this.planCache = new PreparedPlanCache();',
        '  }',
        '  reloadSchema(cols = []) {',
        '    this.committedCols = new Set(cols.map(normCol));',
        '    this.stagedOps = [];',
        '    this.planCache.compileFor([...this.committedCols]);',
        '    return this.explainPlan();',
        '  }',
        '  stageAddColumn(rawCol) {',
        '    const col = normCol(rawCol);',
        '    this.planCache.applyAddColumn(col);',
        '    this.stagedOps.push({ op: "add", col });',
        '  }',
        '  stageDropColumn(rawCol) {',
        '    const col = normCol(rawCol);',
        '    this.planCache.applyDropColumn(col);',
        '    this.stagedOps.push({ op: "drop", col });',
        '  }',
        '  revertDdl() {',
        '    throw new Error("revertDdl() not implemented");',
        '  }',
        '  commitDdl() {',
        '    throw new Error("commitDdl() not implemented");',
        '  }',
        '  explainPlan() {',
        '    return {',
        '      planDigest: this.planCache.planDigest,',
        '      committedColumns: [...this.committedCols].sort(),',
        '      pendingOps: this.stagedOps.length,',
        '    };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { SchemaSandbox } from "./ddl/schema-sandbox.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SchemaSandbox, ConflictError } from "../src/index.mjs";',
        '',
        'test("reloadSchema compiles planDigest and rejects duplicate column add", () => {',
        '  const sb = new SchemaSandbox();',
        '  const p = sb.reloadSchema(["id", "email"]);',
        '  assert.equal(p.planDigest, "cols:email,id");',
        '  assert.throws(() => sb.stageAddColumn("email"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SchemaSandbox } from "../src/index.mjs";',
        '',
        'test("starts with empty schema", () => {',
        '  const sb = new SchemaSandbox();',
        '  assert.equal(sb.explainPlan().planDigest, "cols:");',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("revertDdl() not implemented");',
          [
            '    this.stagedOps = [];',
            '    this.planCache.compileFor([...this.committedCols]);',
            '    return this.explainPlan();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitDdl() not implemented");',
          [
            '    for (const step of this.stagedOps) {',
            '      if (step.op === "add") this.committedCols.add(step.col);',
            '      else if (step.op === "drop") this.committedCols.delete(step.col);',
            '    }',
            '    this.stagedOps = [];',
            '    this.planCache.compileFor([...this.committedCols]);',
            '    return this.explainPlan();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SchemaSandbox, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes reloadSchema -> stageAdd/Drop -> revertDdl -> retry stage & commitDdl", () => {',
        '  const sb = new SchemaSandbox();',
        '  sb.reloadSchema(["id", "legacy_code"]);',
        '  sb.stageDropColumn("legacy_code");',
        '  sb.stageAddColumn("tenant_id");',
        '  sb.revertDdl();',
        '  assert.throws(() => sb.stageAddColumn("legacy_code"), ConflictError);',
        '  sb.stageAddColumn("tenant_id");',
        '  const out = sb.commitDdl();',
        '  assert.deepEqual(out, { planDigest: "cols:id,legacy_code,tenant_id", committedColumns: ["id", "legacy_code", "tenant_id"], pendingOps: 0 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'query-plan-schema-reload-fallback',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `revertDdl()` and `commitDdl()` on `SchemaSandbox` across `src/ddl/*`. `revertDdl()` discards all staged DDL operations while preserving the reloaded/committed schema and compiled `planDigest`, returning `this.explainPlan()`. `commitDdl()` applies all staged add/drop operations in order to `committedCols`, clears `stagedOps`, updates the compiled plan, and returns `this.explainPlan()`. Column existence checks and `planDigest` must stay consistent at all times. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace(
          '  revertDdl() {\n    this.stagedOps = [];\n    this.planCache.compileFor([...this.committedCols]);\n    return this.explainPlan();',
          '  revertDdl() {\n    this.stagedOps = [];\n    return this.explainPlan();',
        );
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace(
          '  revertDdl() {\n    this.stagedOps = [];\n    this.planCache.compileFor([...this.committedCols]);\n    return this.explainPlan();',
          '  revertDdl() {\n    this.stagedOps = [];\n    this.planCache.resetEmpty();\n    return this.explainPlan();',
        );
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('      else if (step.op === "drop") this.committedCols.delete(step.col);\n', '');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s1 = new __entry.SchemaSandbox();
          s1.reloadSchema(["id", "old"]);
          s1.stageDropColumn("old");
          s1.stageAddColumn("created_at");
          assert.deepEqual(s1.commitDdl().committedColumns, ["created_at", "id"]);

          const s2 = new __entry.SchemaSandbox();
          s2.stageAddColumn("x");
          const rev2 = s2.revertDdl();
          assert.deepEqual(rev2.committedColumns, []);
          assert.equal(rev2.pendingOps, 0);
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sb = new __entry.SchemaSandbox();
          sb.reloadSchema(["id", "status"]);
          sb.stageDropColumn("status");
          sb.stageAddColumn("region");
          const rev = sb.revertDdl();
          assert.equal(rev.planDigest, "cols:id,status");
          let dupStatus = false;
          try { sb.stageAddColumn("status"); } catch { dupStatus = true; }
          assert.equal(dupStatus, true);
          sb.stageAddColumn("region");
          const fin = sb.commitDdl();
          assert.equal(fin.planDigest, "cols:id,region,status");
          `,
        );
      },
    };
  })(),

  // Task 5: Idempotent workflow saga runner across syncCheckpoint -> stageStep -> rollbackSaga -> retry commitSaga
  (() => {
    const modA = 'src/saga/keys.mjs';
    const modB = 'src/saga/idempotency-ledger.mjs';
    const modC = 'src/saga/saga-runner.mjs';
    const lifeTest = 'tests/lifecycle.test.mjs';
    const files = {
      ...makeCommonFiles('workflow-saga-compensate-resubmit'),
      [modA]: 'export function normKey(k) { return String(k ?? "").trim(); }\n',
      [modB]: [
        'import { ConflictError } from "../errors/domain-error.mjs";',
        '',
        'export class IdempotencyLedger {',
        '  constructor() {',
        '    this.claimed = new Set();',
        '  }',
        '  restoreCompleted(keys = []) {',
        '    this.claimed = new Set(keys);',
        '  }',
        '  acquire(key) {',
        '    if (this.claimed.has(key)) {',
        '      throw new ConflictError(`Duplicate idempotency key: ${key}`);',
        '    }',
        '    this.claimed.add(key);',
        '  }',
        '  flushAll() {',
        '    this.claimed.clear();',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { normKey } from "./keys.mjs";',
        'import { IdempotencyLedger } from "./idempotency-ledger.mjs";',
        '',
        'export class SagaRunner {',
        '  constructor() {',
        '    this.completedKeys = [];',
        '    this.stagedSteps = [];',
        '    this.ledger = new IdempotencyLedger();',
        '  }',
        '  syncCheckpoint(completedKeys = []) {',
        '    this.completedKeys = completedKeys.map(normKey);',
        '    this.stagedSteps = [];',
        '    this.ledger.restoreCompleted(this.completedKeys);',
        '    return this.summary();',
        '  }',
        '  stageStep(rawKey, action) {',
        '    const key = normKey(rawKey);',
        '    this.ledger.acquire(key);',
        '    this.stagedSteps.push({ key, action });',
        '  }',
        '  rollbackSaga() {',
        '    throw new Error("rollbackSaga() not implemented");',
        '  }',
        '  commitSaga() {',
        '    throw new Error("commitSaga() not implemented");',
        '  }',
        '  summary() {',
        '    return { completedKeys: [...this.completedKeys], stagedCount: this.stagedSteps.length };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { SagaRunner } from "./saga/saga-runner.mjs";\nexport { ConflictError } from "./errors/domain-error.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SagaRunner, ConflictError } from "../src/index.mjs";',
        '',
        'test("syncCheckpoint prevents re-staging already completed idempotency keys", () => {',
        '  const sr = new SagaRunner();',
        '  sr.syncCheckpoint(["pay-1"]);',
        '  assert.throws(() => sr.stageStep("pay-1", "charge"), ConflictError);',
        '});',
      ].join('\n') + '\n',
      [lifeTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SagaRunner } from "../src/index.mjs";',
        '',
        'test("initializes empty saga runner", () => {',
        '  const sr = new SagaRunner();',
        '  assert.equal(sr.summary().stagedCount, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = f[modC]
        .replace(
          '    throw new Error("rollbackSaga() not implemented");',
          [
            '    this.stagedSteps = [];',
            '    this.ledger.restoreCompleted(this.completedKeys);',
            '    return this.summary();',
          ].join('\n'),
        )
        .replace(
          '    throw new Error("commitSaga() not implemented");',
          [
            '    for (const st of this.stagedSteps) this.completedKeys.push(st.key);',
            '    this.stagedSteps = [];',
            '    this.ledger.restoreCompleted(this.completedKeys);',
            '    return this.summary();',
          ].join('\n'),
        );
      f[lifeTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SagaRunner, ConflictError } from "../src/index.mjs";',
        '',
        'test("composes syncCheckpoint -> stageStep -> rollbackSaga -> retry stageStep & commitSaga", () => {',
        '  const sr = new SagaRunner();',
        '  sr.syncCheckpoint(["init-0"]);',
        '  sr.stageStep("ship-1", "reserve");',
        '  sr.rollbackSaga();',
        '  assert.throws(() => sr.stageStep("init-0", "dup"), ConflictError);',
        '  sr.stageStep("ship-1", "reserve-retry");',
        '  assert.deepEqual(sr.commitSaga(), { completedKeys: ["init-0", "ship-1"], stagedCount: 0 });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'workflow-saga-compensate-resubmit',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rollbackSaga()` and `commitSaga()` on `SagaRunner` across `src/saga/*`. `rollbackSaga()` discards all currently staged steps without altering `completedKeys`, and returns `this.summary()`. `commitSaga()` appends staged step keys in order to `completedKeys`, clears `stagedSteps`, and returns `this.summary()`. Completed keys must never be re-staged. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace(
          '  rollbackSaga() {\n    this.stagedSteps = [];\n    this.ledger.restoreCompleted(this.completedKeys);',
          '  rollbackSaga() {\n    this.stagedSteps = [];',
        );
        m1[lifeTest] = base[lifeTest];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace(
          '  rollbackSaga() {\n    this.stagedSteps = [];\n    this.ledger.restoreCompleted(this.completedKeys);',
          '  rollbackSaga() {\n    this.stagedSteps = [];\n    this.ledger.flushAll();',
        );
        m2[lifeTest] = base[lifeTest];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('    for (const st of this.stagedSteps) this.completedKeys.push(st.key);', '    if (this.stagedSteps[0]) this.completedKeys.push(this.stagedSteps[0].key);');
        m3[lifeTest] = base[lifeTest];
        return [m1, m2, m3];
      },
      async verifyIsolatedPhasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const s1 = new __entry.SagaRunner();
          s1.stageStep("k1", "a");
          s1.stageStep("k2", "b");
          assert.deepEqual(s1.commitSaga(), { completedKeys: ["k1", "k2"], stagedCount: 0 });

          const s2 = new __entry.SagaRunner();
          s2.stageStep("k1", "a");
          assert.deepEqual(s2.rollbackSaga(), { completedKeys: [], stagedCount: 0 });
          `,
        );
      },
      async verifyCompositionalOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sr = new __entry.SagaRunner();
          sr.syncCheckpoint(["step-base"]);
          sr.stageStep("step-retry", "v1");
          sr.rollbackSaga();
          let baseProtected = false;
          try { sr.stageStep("step-base", "replay"); } catch { baseProtected = true; }
          assert.equal(baseProtected, true, "rollbackSaga wiped synced completed keys");
          sr.stageStep("step-retry", "v2");
          assert.deepEqual(sr.commitSaga(), { completedKeys: ["step-base", "step-retry"], stagedCount: 0 });
          `,
        );
      },
    };
  })(),
];
