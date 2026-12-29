import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Parameterized SQL WHERE clause builder with savepoints
  (() => {
    const modA = 'src/sql/defaults.mjs';
    const modB = 'src/sql/savepoint-book.mjs';
    const modC = 'src/sql/clause-builder.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('sql-where-binding-checkpoint'),
      [modA]: 'export const DEFAULT_CLAUSES = ["tenant_active = ?"];\nexport const DEFAULT_PARAMS = [true];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class ClauseSavepointBook {',
        '  constructor() {',
        '    this.records = [];',
        '  }',
        '  mark(name, state) {',
        '    this.records.push({ name, state });',
        '  }',
        '  fetch(name) {',
        '    const hit = this.records.find((r) => r.name === name);',
        '    if (!hit) throw new SavepointError(`Unknown SQL savepoint ${name}`);',
        '    return hit.state;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_CLAUSES, DEFAULT_PARAMS } from "./defaults.mjs";',
        'import { ClauseSavepointBook } from "./savepoint-book.mjs";',
        '',
        'export class SqlClauseBuilder {',
        '  constructor(opts = {}) {',
        '    this.table = opts.table ?? "accounts";',
        '    this.clauses = Array.isArray(opts.seedClauses) ? opts.seedClauses : [...DEFAULT_CLAUSES];',
        '    this.params = Array.isArray(opts.seedParams) ? opts.seedParams : [...DEFAULT_PARAMS];',
        '    this.book = new ClauseSavepointBook();',
        '  }',
        '  where(clause, ...values) {',
        '    this.clauses.push(clause);',
        '    this.params.push(...values);',
        '    return this;',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  build() {',
        '    const whereSql = this.clauses.length ? ` WHERE ${this.clauses.join(" AND ")}` : "";',
        '    return { sql: `SELECT * FROM ${this.table}${whereSql}`, params: [...this.params] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_CLAUSES, DEFAULT_PARAMS } from "./sql/defaults.mjs";\nexport { SqlClauseBuilder } from "./sql/clause-builder.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SqlClauseBuilder, DEFAULT_CLAUSES, DEFAULT_PARAMS } from "../src/index.mjs";',
        '',
        'test("appends WHERE predicates and parameters cleanly", () => {',
        '  const qb = new SqlClauseBuilder({ table: "invoices" });',
        '  qb.where("amount_cents >= ?", 5000);',
        '  assert.deepEqual(qb.build(), {',
        '    sql: "SELECT * FROM invoices WHERE tenant_active = ? AND amount_cents >= ?",',
        '    params: [true, 5000],',
        '  });',
        '  assert.deepEqual(DEFAULT_CLAUSES, ["tenant_active = ?"]);',
        '  assert.deepEqual(DEFAULT_PARAMS, [true]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SqlClauseBuilder } from "../src/index.mjs";',
        '',
        'test("builds default query", () => {',
        '  const qb = new SqlClauseBuilder();',
        '  assert.equal(qb.build().params.length, 1);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class ClauseSavepointBook {',
        '  constructor() { this.records = []; }',
        '  mark(name, state) {',
        '    const idx = this.records.findIndex((r) => r.name === name);',
        '    const copy = { clauses: [...state.clauses], params: [...state.params] };',
        '    if (idx >= 0) { this.records = this.records.slice(0, idx + 1); this.records[idx] = { name, state: copy }; }',
        '    else this.records.push({ name, state: copy });',
        '  }',
        '  restore(name) {',
        '    const idx = this.records.findIndex((r) => r.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown SQL savepoint ${name}`);',
        '    this.records = this.records.slice(0, idx + 1);',
        '    const s = this.records[idx].state;',
        '    return { clauses: [...s.clauses], params: [...s.params] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.book.mark(name, { clauses: this.clauses, params: this.params });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.book.restore(name);\n    this.clauses = s.clauses;\n    this.params = s.params;\n    return this.build();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SqlClauseBuilder } from "../src/index.mjs";',
        '',
        'test("restores SQL clauses and bindings", () => {',
        '  const qb = new SqlClauseBuilder({ seedClauses: ["org_id = ?"], seedParams: [42] });',
        '  qb.snapshot("base");',
        '  qb.where("status = ?", "open");',
        '  qb.restore("base");',
        '  assert.deepEqual(qb.build().params, [42]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC]
        .replace(
          'this.clauses = Array.isArray(opts.seedClauses) ? opts.seedClauses : [...DEFAULT_CLAUSES];',
          'this.clauses = Array.isArray(opts.seedClauses) ? [...opts.seedClauses] : [...DEFAULT_CLAUSES];',
        )
        .replace(
          'this.params = Array.isArray(opts.seedParams) ? opts.seedParams : [...DEFAULT_PARAMS];',
          'this.params = Array.isArray(opts.seedParams) ? [...opts.seedParams] : [...DEFAULT_PARAMS];',
        );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { SqlClauseBuilder } from "../src/index.mjs";',
        '',
        'test("restores query savepoint without mutating caller seedClauses or seedParams", () => {',
        '  const callerClauses = ["org_id = ?"];',
        '  const callerParams = [42];',
        '  const qb = new SqlClauseBuilder({ seedClauses: callerClauses, seedParams: callerParams });',
        '  qb.snapshot("base");',
        '  qb.where("deleted_at IS NULL").where("tier = ?", "pro");',
        '  qb.restore("base");',
        '  assert.deepEqual(callerClauses, ["org_id = ?"]);',
        '  assert.deepEqual(callerParams, [42]);',
        '  assert.deepEqual(qb.build().params, [42]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'sql-where-binding-checkpoint',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `snapshot(name)` and `restore(name)` on `SqlClauseBuilder` across `src/sql/*`. `snapshot(name)` captures `clauses` and `params` (overwriting `name` and discarding newer savepoints if `name` exists). `restore(name)` rolls back intermediate `.where(...)` additions cleanly without side effects, prunes savepoints recorded after `name`, preserves `name` for repeated restores, and returns `this.build()` (throwing an Error on unknown `name`). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { clauses: [...s.clauses], params: [...s.params] };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.records = this.records.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const qb = new __entry.SqlClauseBuilder();
          assert.notEqual(qb.clauses, __entry.DEFAULT_CLAUSES);
          assert.notEqual(qb.params, __entry.DEFAULT_PARAMS);
          qb.snapshot("q0");
          qb.where("region = ?", "us");
          qb.snapshot("q1");
          qb.where("limit_ok = ?", true);
          const b = qb.restore("q0");
          assert.deepEqual(b.params, [true]);
          let q1Gone = false;
          try { qb.restore("q1"); } catch { q1Gone = true; }
          assert.equal(q1Gone, true);
          qb.where("other = ?", 9);
          assert.deepEqual(qb.restore("q0").params, [true]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const seedClauses = ["team_id = ?"];
          const seedParams = ["t-100"];
          const qb = new __entry.SqlClauseBuilder({ table: "jobs", seedClauses, seedParams });
          qb.snapshot("s");
          qb.where("priority > ?", 3);
          qb.restore("s");
          assert.deepEqual(seedClauses, ["team_id = ?"]);
          assert.deepEqual(seedParams, ["t-100"]);
          seedParams.push("caller-mut");
          assert.deepEqual(qb.build().params, ["t-100"]);
          `,
        );
      },
    };
  })(),

  // Task 7: Streaming event window buffer with drain/rollback savepoints
  (() => {
    const modA = 'src/events/defaults.mjs';
    const modB = 'src/events/window-savepoint-log.mjs';
    const modC = 'src/events/event-window-buffer.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('event-batch-cursor-savepoint'),
      [modA]: 'export const DEFAULT_WINDOW = ["heartbeat"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class WindowSavepointLog {',
        '  constructor() {',
        '    this.log = [];',
        '  }',
        '  append(name, snap) {',
        '    this.log.push({ name, snap });',
        '  }',
        '  get(name) {',
        '    const hit = this.log.find((e) => e.name === name);',
        '    if (!hit) throw new SavepointError(`Missing window savepoint ${name}`);',
        '    return hit.snap;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_WINDOW } from "./defaults.mjs";',
        'import { WindowSavepointLog } from "./window-savepoint-log.mjs";',
        '',
        'export class EventWindowBuffer {',
        '  constructor(opts = {}) {',
        '    this.events = opts.initialEvents ?? [...DEFAULT_WINDOW];',
        '    this.drainedCount = 0;',
        '    this.savepoints = new WindowSavepointLog();',
        '  }',
        '  ingest(eventName) {',
        '    this.events.push(eventName);',
        '  }',
        '  drainOldest(count = 1) {',
        '    const removed = this.events.splice(0, count);',
        '    this.drainedCount += removed.length;',
        '    return removed;',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  state() {',
        '    return { events: [...this.events], drainedCount: this.drainedCount };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_WINDOW } from "./events/defaults.mjs";\nexport { EventWindowBuffer } from "./events/event-window-buffer.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EventWindowBuffer, DEFAULT_WINDOW } from "../src/index.mjs";',
        '',
        'test("ingests and drains oldest events without altering DEFAULT_WINDOW", () => {',
        '  const buf = new EventWindowBuffer();',
        '  buf.ingest("click");',
        '  const drained = buf.drainOldest(1);',
        '  assert.deepEqual(drained, ["heartbeat"]);',
        '  assert.deepEqual(buf.state(), { events: ["click"], drainedCount: 1 });',
        '  assert.deepEqual(DEFAULT_WINDOW, ["heartbeat"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EventWindowBuffer } from "../src/index.mjs";',
        '',
        'test("starts with 0 drained events", () => {',
        '  const buf = new EventWindowBuffer();',
        '  assert.equal(buf.state().drainedCount, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class WindowSavepointLog {',
        '  constructor() { this.log = []; }',
        '  append(name, snap) {',
        '    const idx = this.log.findIndex((e) => e.name === name);',
        '    const copy = { events: [...snap.events], drainedCount: snap.drainedCount };',
        '    if (idx >= 0) { this.log = this.log.slice(0, idx + 1); this.log[idx] = { name, snap: copy }; }',
        '    else this.log.push({ name, snap: copy });',
        '  }',
        '  restore(name) {',
        '    const idx = this.log.findIndex((e) => e.name === name);',
        '    if (idx === -1) throw new SavepointError(`Missing window savepoint ${name}`);',
        '    this.log = this.log.slice(0, idx + 1);',
        '    const s = this.log[idx].snap;',
        '    return { events: [...s.events], drainedCount: s.drainedCount };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.savepoints.append(name, { events: this.events, drainedCount: this.drainedCount });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.savepoints.restore(name);\n    this.events = s.events;\n    this.drainedCount = s.drainedCount;\n    return this.state();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EventWindowBuffer } from "../src/index.mjs";',
        '',
        'test("rolls back drained batch", () => {',
        '  const buf = new EventWindowBuffer({ initialEvents: ["e1", "e2"] });',
        '  buf.snapshot("batch-start");',
        '  buf.drainOldest(2);',
        '  buf.restore("batch-start");',
        '  assert.deepEqual(buf.state().events, ["e1", "e2"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.events = opts.initialEvents ?? [...DEFAULT_WINDOW];',
        'this.events = opts.initialEvents ? [...opts.initialEvents] : [...DEFAULT_WINDOW];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { EventWindowBuffer } from "../src/index.mjs";',
        '',
        'test("rolls back drained batch without splicing caller initialEvents array", () => {',
        '  const callerEvents = ["e1", "e2"];',
        '  const buf = new EventWindowBuffer({ initialEvents: callerEvents });',
        '  buf.snapshot("batch-start");',
        '  buf.drainOldest(1);',
        '  buf.ingest("e3");',
        '  buf.restore("batch-start");',
        '  assert.deepEqual(callerEvents, ["e1", "e2"]);',
        '  assert.deepEqual(buf.state().events, ["e1", "e2"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'event-batch-cursor-savepoint',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `snapshot(name)` and `restore(name)` on `EventWindowBuffer` across `src/events/*`. `snapshot(name)` records `events` and `drainedCount` (overwriting `name` and discarding newer savepoints if `name` exists). `restore(name)` rolls back intermediate `ingest`/`drainOldest` operations cleanly without side effects, prunes savepoints recorded after `name`, keeps `name` valid across repeated restores, and returns `this.state()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { events: [...s.events], drainedCount: s.drainedCount };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.log = this.log.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const buf = new __entry.EventWindowBuffer();
          assert.notEqual(buf.events, __entry.DEFAULT_WINDOW);
          buf.snapshot("w0");
          buf.ingest("ev-a");
          buf.snapshot("w1");
          buf.drainOldest(2);
          assert.deepEqual(buf.restore("w0"), { events: ["heartbeat"], drainedCount: 0 });
          let w1Pruned = false;
          try { buf.restore("w1"); } catch { w1Pruned = true; }
          assert.equal(w1Pruned, true);
          buf.drainOldest(1);
          assert.deepEqual(buf.restore("w0").events, ["heartbeat"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const callerBatch = ["ord.created", "ord.paid"];
          const opts = { initialEvents: callerBatch };
          const buf = new __entry.EventWindowBuffer(opts);
          buf.snapshot("tx");
          buf.drainOldest(1);
          buf.ingest("ord.failed");
          buf.restore("tx");
          assert.equal(opts.initialEvents, callerBatch);
          assert.deepEqual(callerBatch, ["ord.created", "ord.paid"]);
          callerBatch.splice(0, 1);
          assert.deepEqual(buf.state().events, ["ord.created", "ord.paid"]);
          `,
        );
      },
    };
  })(),

  // Task 8: RBAC policy temporary grant simulator with frame rollback
  (() => {
    const modA = 'src/rbac/defaults.mjs';
    const modB = 'src/rbac/grant-frame-stack.mjs';
    const modC = 'src/rbac/role-grant-simulator.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('rbac-grant-simulation-frame'),
      [modA]: 'export const DEFAULT_PERMISSIONS = ["profile:read"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class GrantFrameStack {',
        '  constructor() {',
        '    this.frames = [];',
        '  }',
        '  push(name, frame) {',
        '    this.frames.push({ name, frame });',
        '  }',
        '  peek(name) {',
        '    const f = this.frames.find((x) => x.name === name);',
        '    if (!f) throw new SavepointError(`Unknown grant frame ${name}`);',
        '    return f.frame;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_PERMISSIONS } from "./defaults.mjs";',
        'import { GrantFrameStack } from "./grant-frame-stack.mjs";',
        '',
        'export class RoleGrantSimulator {',
        '  constructor(opts = {}) {',
        '    this.role = opts.role ?? "member";',
        '    this.permissions = Array.isArray(opts.basePermissions) ? opts.basePermissions : [...DEFAULT_PERMISSIONS];',
        '    this.frames = new GrantFrameStack();',
        '  }',
        '  grant(perm) {',
        '    if (!this.permissions.includes(perm)) this.permissions.push(perm);',
        '  }',
        '  revoke(perm) {',
        '    const idx = this.permissions.indexOf(perm);',
        '    if (idx >= 0) this.permissions.splice(idx, 1);',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  effectivePermissions() {',
        '    return { role: this.role, permissions: [...this.permissions] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_PERMISSIONS } from "./rbac/defaults.mjs";\nexport { RoleGrantSimulator } from "./rbac/role-grant-simulator.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RoleGrantSimulator, DEFAULT_PERMISSIONS } from "../src/index.mjs";',
        '',
        'test("grants and revokes permissions without altering DEFAULT_PERMISSIONS", () => {',
        '  const sim = new RoleGrantSimulator({ role: "operator" });',
        '  sim.grant("deploy:create");',
        '  sim.revoke("profile:read");',
        '  assert.deepEqual(sim.effectivePermissions(), { role: "operator", permissions: ["deploy:create"] });',
        '  assert.deepEqual(DEFAULT_PERMISSIONS, ["profile:read"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RoleGrantSimulator } from "../src/index.mjs";',
        '',
        'test("constructs simulator", () => {',
        '  const sim = new RoleGrantSimulator();',
        '  assert.equal(sim.effectivePermissions().role, "member");',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class GrantFrameStack {',
        '  constructor() { this.frames = []; }',
        '  push(name, frame) {',
        '    const idx = this.frames.findIndex((x) => x.name === name);',
        '    const copy = { permissions: [...frame.permissions] };',
        '    if (idx >= 0) { this.frames = this.frames.slice(0, idx + 1); this.frames[idx] = { name, frame: copy }; }',
        '    else this.frames.push({ name, frame: copy });',
        '  }',
        '  restore(name) {',
        '    const idx = this.frames.findIndex((x) => x.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown grant frame ${name}`);',
        '    this.frames = this.frames.slice(0, idx + 1);',
        '    return { permissions: [...this.frames[idx].frame.permissions] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.frames.push(name, { permissions: this.permissions });')
        .replace('    throw new Error("restore not implemented");', '    const f = this.frames.restore(name);\n    this.permissions = f.permissions;\n    return this.effectivePermissions();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RoleGrantSimulator } from "../src/index.mjs";',
        '',
        'test("restores temporary permission escalations", () => {',
        '  const sim = new RoleGrantSimulator({ basePermissions: ["audit:read"] });',
        '  sim.snapshot("base");',
        '  sim.grant("admin:all");',
        '  sim.restore("base");',
        '  assert.deepEqual(sim.effectivePermissions().permissions, ["audit:read"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.permissions = Array.isArray(opts.basePermissions) ? opts.basePermissions : [...DEFAULT_PERMISSIONS];',
        'this.permissions = Array.isArray(opts.basePermissions) ? [...opts.basePermissions] : [...DEFAULT_PERMISSIONS];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RoleGrantSimulator } from "../src/index.mjs";',
        '',
        'test("restores temporary escalations without mutating caller basePermissions", () => {',
        '  const callerPerms = ["audit:read", "logs:view"];',
        '  const sim = new RoleGrantSimulator({ basePermissions: callerPerms });',
        '  sim.snapshot("base");',
        '  sim.revoke("audit:read");',
        '  sim.grant("admin:all");',
        '  sim.restore("base");',
        '  assert.deepEqual(callerPerms, ["audit:read", "logs:view"]);',
        '  assert.deepEqual(sim.effectivePermissions().permissions, ["audit:read", "logs:view"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'rbac-grant-simulation-frame',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named simulation frames `snapshot(name)` and `restore(name)` on `RoleGrantSimulator` across `src/rbac/*`. `snapshot(name)` captures `permissions` (overwriting `name` and discarding newer frames if `name` exists). `restore(name)` rolls back temporary `grant`/`revoke` changes cleanly without side effects, prunes any frames saved after `name`, keeps `name` reusable across repeated restores, and returns `this.effectivePermissions()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { permissions: [...this.frames[idx].frame.permissions] };', 'return this.frames[idx].frame;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.frames = this.frames.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sim = new __entry.RoleGrantSimulator();
          assert.notEqual(sim.permissions, __entry.DEFAULT_PERMISSIONS);
          sim.snapshot("f1");
          sim.grant("billing:write");
          sim.snapshot("f2");
          sim.revoke("profile:read");
          assert.deepEqual(sim.restore("f1").permissions, ["profile:read"]);
          let f2Gone = false;
          try { sim.restore("f2"); } catch { f2Gone = true; }
          assert.equal(f2Gone, true);
          sim.grant("other:perm");
          assert.deepEqual(sim.restore("f1").permissions, ["profile:read"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const basePermissions = ["repo:read", "issue:write"];
          const opts = { role: "triage", basePermissions };
          const sim = new __entry.RoleGrantSimulator(opts);
          sim.snapshot("start");
          sim.revoke("repo:read");
          sim.grant("repo:admin");
          sim.restore("start");
          assert.equal(opts.basePermissions, basePermissions);
          assert.deepEqual(basePermissions, ["repo:read", "issue:write"]);
          basePermissions.push("caller-extra");
          assert.deepEqual(sim.effectivePermissions().permissions, ["repo:read", "issue:write"]);
          `,
        );
      },
    };
  })(),

  // Task 9: Compiler lexical scope binding Map analyzer with scope checkpoints
  (() => {
    const modA = 'src/scope/defaults.mjs';
    const modB = 'src/scope/scope-checkpoint-table.mjs';
    const modC = 'src/scope/lexical-scope-analyzer.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('lexical-scope-symbol-table'),
      [modA]: 'export const DEFAULT_BINDINGS = [["print", "builtin"]];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class ScopeCheckpointTable {',
        '  constructor() {',
        '    this.rows = [];',
        '  }',
        '  save(name, state) {',
        '    this.rows.push({ name, state });',
        '  }',
        '  load(name) {',
        '    const r = this.rows.find((x) => x.name === name);',
        '    if (!r) throw new SavepointError(`Unknown scope checkpoint ${name}`);',
        '    return r.state;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_BINDINGS } from "./defaults.mjs";',
        'import { ScopeCheckpointTable } from "./scope-checkpoint-table.mjs";',
        '',
        'export class LexicalScopeAnalyzer {',
        '  constructor(opts = {}) {',
        '    this.depth = opts.depth ?? 0;',
        '    this.bindings = opts.outerBindings instanceof Map',
        '      ? opts.outerBindings',
        '      : new Map(opts.outerBindings ?? DEFAULT_BINDINGS);',
        '    this.checkpoints = new ScopeCheckpointTable();',
        '  }',
        '  declare(ident, kind = "let") {',
        '    this.bindings.set(ident, kind);',
        '  }',
        '  drop(ident) {',
        '    this.bindings.delete(ident);',
        '  }',
        '  enterBlock() {',
        '    this.depth += 1;',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  dump() {',
        '    return { depth: this.depth, entries: [...this.bindings.entries()] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_BINDINGS } from "./scope/defaults.mjs";\nexport { LexicalScopeAnalyzer } from "./scope/lexical-scope-analyzer.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LexicalScopeAnalyzer, DEFAULT_BINDINGS } from "../src/index.mjs";',
        '',
        'test("declares and drops symbols without mutating DEFAULT_BINDINGS", () => {',
        '  const sc = new LexicalScopeAnalyzer();',
        '  sc.enterBlock();',
        '  sc.declare("count", "const");',
        '  assert.deepEqual(sc.dump(), { depth: 1, entries: [["print", "builtin"], ["count", "const"]] });',
        '  assert.deepEqual(DEFAULT_BINDINGS, [["print", "builtin"]]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LexicalScopeAnalyzer } from "../src/index.mjs";',
        '',
        'test("starts at depth 0", () => {',
        '  const sc = new LexicalScopeAnalyzer();',
        '  assert.equal(sc.dump().depth, 0);',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class ScopeCheckpointTable {',
        '  constructor() { this.rows = []; }',
        '  save(name, state) {',
        '    const idx = this.rows.findIndex((x) => x.name === name);',
        '    const copy = { depth: state.depth, bindings: new Map(state.bindings) };',
        '    if (idx >= 0) { this.rows = this.rows.slice(0, idx + 1); this.rows[idx] = { name, state: copy }; }',
        '    else this.rows.push({ name, state: copy });',
        '  }',
        '  restore(name) {',
        '    const idx = this.rows.findIndex((x) => x.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown scope checkpoint ${name}`);',
        '    this.rows = this.rows.slice(0, idx + 1);',
        '    const s = this.rows[idx].state;',
        '    return { depth: s.depth, bindings: new Map(s.bindings) };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.checkpoints.save(name, { depth: this.depth, bindings: this.bindings });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.checkpoints.restore(name);\n    this.depth = s.depth;\n    this.bindings = s.bindings;\n    return this.dump();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LexicalScopeAnalyzer } from "../src/index.mjs";',
        '',
        'test("restores lexical scope depth and bindings", () => {',
        '  const sc = new LexicalScopeAnalyzer({ outerBindings: new Map([["arg0", "param"]]) });',
        '  sc.snapshot("fn-entry");',
        '  sc.enterBlock();',
        '  sc.declare("tmp", "let");',
        '  sc.restore("fn-entry");',
        '  assert.deepEqual(sc.dump(), { depth: 0, entries: [["arg0", "param"]] });',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        '    this.bindings = opts.outerBindings instanceof Map\n      ? opts.outerBindings\n      : new Map(opts.outerBindings ?? DEFAULT_BINDINGS);',
        '    this.bindings = new Map(opts.outerBindings ?? DEFAULT_BINDINGS);',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LexicalScopeAnalyzer } from "../src/index.mjs";',
        '',
        'test("restores scope checkpoints without mutating caller outerBindings Map", () => {',
        '  const callerMap = new Map([["arg0", "param"]]);',
        '  const sc = new LexicalScopeAnalyzer({ outerBindings: callerMap });',
        '  sc.snapshot("fn-entry");',
        '  sc.enterBlock();',
        '  sc.drop("arg0");',
        '  sc.declare("shadow", "const");',
        '  sc.restore("fn-entry");',
        '  assert.deepEqual([...callerMap.entries()], [["arg0", "param"]]);',
        '  assert.deepEqual(sc.dump().entries, [["arg0", "param"]]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'lexical-scope-symbol-table',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement named scope checkpoints `snapshot(name)` and `restore(name)` on `LexicalScopeAnalyzer` across `src/scope/*`. `snapshot(name)` saves `depth` and `bindings` (overwriting `name` and discarding newer checkpoints if `name` exists). `restore(name)` rolls back intermediate block declarations and drops cleanly without side effects, prunes checkpoints recorded after `name`, keeps `name` reusable across repeated restores, and returns `this.dump()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { depth: s.depth, bindings: new Map(s.bindings) };', 'return s;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.rows = this.rows.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const sc = new __entry.LexicalScopeAnalyzer();
          sc.snapshot("b0");
          sc.enterBlock();
          sc.declare("x", "let");
          sc.snapshot("b1");
          sc.declare("y", "const");
          assert.deepEqual(sc.restore("b0"), { depth: 0, entries: [["print", "builtin"]] });
          let b1Gone = false;
          try { sc.restore("b1"); } catch { b1Gone = true; }
          assert.equal(b1Gone, true);
          sc.declare("z", "var");
          assert.deepEqual(sc.restore("b0").entries, [["print", "builtin"]]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const outerBindings = new Map([["req", "param"], ["ctx", "param"]]);
          const opts = { depth: 1, outerBindings };
          const sc = new __entry.LexicalScopeAnalyzer(opts);
          sc.snapshot("entry");
          sc.drop("ctx");
          sc.declare("localTmp", "let");
          sc.restore("entry");
          assert.equal(opts.outerBindings, outerBindings);
          assert.deepEqual([...outerBindings.entries()], [["req", "param"], ["ctx", "param"]]);
          outerBindings.set("callerAdded", "const");
          assert.deepEqual(sc.dump().entries, [["req", "param"], ["ctx", "param"]]);
          `,
        );
      },
    };
  })(),

  // Task 10: CSV import column-order staging mapper with schema-rollback savepoints
  (() => {
    const modA = 'src/csv/defaults.mjs';
    const modB = 'src/csv/mapping-savepoint-store.mjs';
    const modC = 'src/csv/column-staging-mapper.mjs';
    const snapTest = 'tests/snapshot.test.mjs';
    const files = {
      ...makeCommonFiles('csv-column-mapping-staging'),
      [modA]: 'export const DEFAULT_COLUMNS = ["id"];\n',
      [modB]: [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class MappingSavepointStore {',
        '  constructor() {',
        '    this.saves = [];',
        '  }',
        '  put(name, snap) {',
        '    this.saves.push({ name, snap });',
        '  }',
        '  get(name) {',
        '    const s = this.saves.find((x) => x.name === name);',
        '    if (!s) throw new SavepointError(`Unknown mapping savepoint ${name}`);',
        '    return s.snap;',
        '  }',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { DEFAULT_COLUMNS } from "./defaults.mjs";',
        'import { MappingSavepointStore } from "./mapping-savepoint-store.mjs";',
        '',
        'export class ColumnStagingMapper {',
        '  constructor(opts = {}) {',
        '    this.delimiter = opts.delimiter ?? ",";',
        '    this.columns = Array.isArray(opts.columnOrder) ? opts.columnOrder : [...DEFAULT_COLUMNS];',
        '    this.store = new MappingSavepointStore();',
        '  }',
        '  appendColumn(col) {',
        '    if (!this.columns.includes(col)) this.columns.push(col);',
        '  }',
        '  sortAlphabetically() {',
        '    this.columns.sort();',
        '  }',
        '  dropColumn(col) {',
        '    const idx = this.columns.indexOf(col);',
        '    if (idx >= 0) this.columns.splice(idx, 1);',
        '  }',
        '  snapshot(name) {',
        '    throw new Error("snapshot not implemented");',
        '  }',
        '  restore(name) {',
        '    throw new Error("restore not implemented");',
        '  }',
        '  schema() {',
        '    return { delimiter: this.delimiter, columns: [...this.columns] };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { DEFAULT_COLUMNS } from "./csv/defaults.mjs";\nexport { ColumnStagingMapper } from "./csv/column-staging-mapper.mjs";\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ColumnStagingMapper, DEFAULT_COLUMNS } from "../src/index.mjs";',
        '',
        'test("appends and sorts columns without altering DEFAULT_COLUMNS", () => {',
        '  const m = new ColumnStagingMapper({ delimiter: ";" });',
        '  m.appendColumn("email");',
        '  m.sortAlphabetically();',
        '  assert.deepEqual(m.schema(), { delimiter: ";", columns: ["email", "id"] });',
        '  assert.deepEqual(DEFAULT_COLUMNS, ["id"]);',
        '});',
      ].join('\n') + '\n',
      [snapTest]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ColumnStagingMapper } from "../src/index.mjs";',
        '',
        'test("uses comma delimiter by default", () => {',
        '  const m = new ColumnStagingMapper();',
        '  assert.equal(m.schema().delimiter, ",");',
        '});',
      ].join('\n') + '\n',
    };

    const naivePointerRebindPatch = (base) => {
      const f = structuredClone(base);
      f[modB] = [
        'import { SavepointError } from "../errors/domain-error.mjs";',
        '',
        'export class MappingSavepointStore {',
        '  constructor() { this.saves = []; }',
        '  put(name, snap) {',
        '    const idx = this.saves.findIndex((x) => x.name === name);',
        '    const copy = { columns: [...snap.columns] };',
        '    if (idx >= 0) { this.saves = this.saves.slice(0, idx + 1); this.saves[idx] = { name, snap: copy }; }',
        '    else this.saves.push({ name, snap: copy });',
        '  }',
        '  restore(name) {',
        '    const idx = this.saves.findIndex((x) => x.name === name);',
        '    if (idx === -1) throw new SavepointError(`Unknown mapping savepoint ${name}`);',
        '    this.saves = this.saves.slice(0, idx + 1);',
        '    return { columns: [...this.saves[idx].snap.columns] };',
        '  }',
        '}',
      ].join('\n') + '\n';
      f[modC] = f[modC]
        .replace('    throw new Error("snapshot not implemented");', '    this.store.put(name, { columns: this.columns });')
        .replace('    throw new Error("restore not implemented");', '    const s = this.store.restore(name);\n    this.columns = s.columns;\n    return this.schema();');
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ColumnStagingMapper } from "../src/index.mjs";',
        '',
        'test("restores column order after sort", () => {',
        '  const m = new ColumnStagingMapper({ columnOrder: ["zip", "city"] });',
        '  m.snapshot("raw");',
        '  m.sortAlphabetically();',
        '  m.restore("raw");',
        '  assert.deepEqual(m.schema().columns, ["zip", "city"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    const referencePatch = (base) => {
      const f = naivePointerRebindPatch(base);
      f[modC] = f[modC].replace(
        'this.columns = Array.isArray(opts.columnOrder) ? opts.columnOrder : [...DEFAULT_COLUMNS];',
        'this.columns = Array.isArray(opts.columnOrder) ? [...opts.columnOrder] : [...DEFAULT_COLUMNS];',
      );
      f[snapTest] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { ColumnStagingMapper } from "../src/index.mjs";',
        '',
        'test("restores column order without sorting or mutating caller columnOrder array", () => {',
        '  const callerColumns = ["zip", "city", "addr"];',
        '  const m = new ColumnStagingMapper({ columnOrder: callerColumns });',
        '  m.snapshot("raw");',
        '  m.sortAlphabetically();',
        '  m.dropColumn("zip");',
        '  m.restore("raw");',
        '  assert.deepEqual(callerColumns, ["zip", "city", "addr"]);',
        '  assert.deepEqual(m.schema().columns, ["zip", "city", "addr"]);',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'csv-column-mapping-staging',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `snapshot(name)` and `restore(name)` on `ColumnStagingMapper` across `src/csv/*`. `snapshot(name)` records `columns` (overwriting `name` and discarding newer savepoints if `name` exists). `restore(name)` rolls back intermediate column additions, sorting, and drops cleanly without side effects, prunes savepoints recorded after `name`, keeps `name` reusable across repeated restores, and returns `this.schema()` (throwing an Error if `name` is unknown). Add tests and run `node --test`.',
      naivePointerRebindPatch,
      referencePatch,
      buildMutants(base) {
        const m1 = naivePointerRebindPatch(base);
        const m2 = referencePatch(base);
        m2[modB] = m2[modB].replace('return { columns: [...this.saves[idx].snap.columns] };', 'return this.saves[idx].snap;');
        const m3 = referencePatch(base);
        m3[modB] = m3[modB].replace('this.saves = this.saves.slice(0, idx + 1);\n', '');
        return [m1, m2, m3];
      },
      async verifyInternalAndDefaultProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const m = new __entry.ColumnStagingMapper();
          assert.notEqual(m.columns, __entry.DEFAULT_COLUMNS);
          m.snapshot("c0");
          m.appendColumn("amount");
          m.snapshot("c1");
          m.sortAlphabetically();
          assert.deepEqual(m.restore("c0").columns, ["id"]);
          let c1Gone = false;
          try { m.restore("c1"); } catch { c1Gone = true; }
          assert.equal(c1Gone, true);
          m.appendColumn("later");
          assert.deepEqual(m.restore("c0").columns, ["id"]);
          `,
        );
      },
      async verifyCallerFrameOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const columnOrder = ["sku", "amount", "currency"];
          const opts = { delimiter: "|", columnOrder };
          const m = new __entry.ColumnStagingMapper(opts);
          m.snapshot("orig");
          m.sortAlphabetically();
          m.dropColumn("sku");
          m.restore("orig");
          assert.equal(opts.columnOrder, columnOrder);
          assert.deepEqual(columnOrder, ["sku", "amount", "currency"]);
          columnOrder.reverse();
          assert.deepEqual(m.schema().columns, ["sku", "amount", "currency"]);
          `,
        );
      },
    };
  })(),
];
