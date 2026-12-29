// Tasks 6–10 of 10 brownfield 12-file engineering tasks (`ce-*`) modeled directly on
// holdout benchmark contradictory-evidence & sibling-assumption failures (`run-2026-12-29-2`):
// 6. `ce-sqlite-arena-constraint-owner` (SQLite: embedded-arena vs separate-heap constraint name cleanup across table AND index constraints + deferred commit mode)
// 7. `ce-mikro-uow-snapshot-rollback` (MikroORM/Commander: caller-owned array isolation across entity snapshots AND collection snapshots on refresh+mutate+rollback+retry)
// 8. `ce-git-peel-tag-vs-missing` (Git: malformed OID exit 128 vs syntactically valid missing OID exit 1 + annotated tag peeling across rev-parse AND cat-file-batch)
// 9. `ce-caddy-route-budget-guard` (Caddy: active stream slot release on abort/timeout across request budget middleware AND response guard middleware + parent route inheritance)
// 10. `ce-conan-lockfile-alias-consumer` (Conan: canonical alias resolution across dependency graph resolver AND lockfile serializer + baseline pinned revision passthrough)

import assert from 'node:assert/strict';
import { buildCeBrownfieldTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. SQLite-inspired: Allocation ownership pairing across table constraint builder AND index constraint builder,
  // plus deferred vs immediate constraint checking and baseline tests on unnamed auto-generated constraint diagnostics!
  buildCeBrownfieldTask({
    id: 'ce-sqlite-arena-constraint-owner',
    title: 'Arena vs Heap Constraint Allocation Ownership & Deferred Transaction Engine',
    requiredExports: ['MemoryTracker', 'createTableConstraint', 'createIndexConstraint', 'ConstraintTxEngine'],
    changelogLines: [
      'Added deterministic MemoryTracker tracking separate heap blocks vs parent-embedded slices.',
      'Added table constraint and index constraint descriptors and transaction check engine.',
    ],
    typesDts: [
      'export declare class MemoryTracker { constructor(); }',
      'export declare function createTableConstraint(tracker: MemoryTracker, def: object): object;',
      'export declare function createIndexConstraint(tracker: MemoryTracker, def: object): object;',
      'export declare class ConstraintTxEngine { constructor(tracker?: MemoryTracker); }',
    ].join('\n'),
    specMarkdown: `# Arena vs Heap Constraint Allocation Ownership & Deferred Transaction Specification

## Overview
\`MemoryTracker\` models deterministic C-style memory blocks (\`allocBlock(label, bytes)\` -> \`blockId\`, \`embedSlice(parentBlockId, sliceLabel)\` -> \`sliceId\`, \`freeBlock(id)\` — freeing an embedded \`sliceId\` directly throws \`PolicyError("DOUBLE_OR_EMBEDDED_FREE")\` because embedded slices are owned by their \`parentBlockId\`, and leaving any \`blockId\` unfreed after \`dropAll()\` / rollback leaks live blocks!).

Two sibling builders allocate constraint descriptors and free them via \`destroyTableConstraint\` / \`destroyIndexConstraint\`:
1. \`createTableConstraint(tracker, def)\` / \`destroyTableConstraint(tracker, desc)\`
2. \`createIndexConstraint(tracker, def)\` / \`destroyIndexConstraint(tracker, desc)\`

Currently, both builders embed unnamed/inline constraint names inside the parent descriptor block (\`embedSlice\`) when \`def.inlineArena === true\` (or when \`def.name\` is omitted) while their destroy paths unconditionally call \`tracker.freeBlock(desc.nameAllocId)\`, crashing with \`DOUBLE_OR_EMBEDDED_FREE\` whenever an inline/unnamed constraint is dropped or rolled back!

## Requirements

### REQ-1: Ownership-Tracked Allocation & Cleanup Pairing
- In **both** \`createTableConstraint(tracker, def)\` AND \`createIndexConstraint(tracker, def)\`:
  - Always allocate the parent descriptor block via \`parentId = tracker.allocBlock("constraint_desc", 64)\`.
  - When \`def.inlineArena === true\` OR \`!def.name\` (unnamed constraint, whose diagnostic label defaults to \`auto_\${def.kind}_\${def.columns.join("_")}\` in \`tests/baseline.test.mjs\`!):
    - Allocate the name inside the parent block via \`tracker.embedSlice(parentId, effectiveName)\` with \`nameOwnedSeparately = false\`.
  - When \`def.name\` is explicitly provided AND \`def.inlineArena !== true\`:
    - Allocate a separate heap block via \`tracker.allocBlock("constraint_name:" + def.name, def.name.length)\` with \`nameOwnedSeparately = true\`.
- \`destroyTableConstraint(tracker, desc)\` and \`destroyIndexConstraint(tracker, desc)\` MUST free \`desc.nameAllocId\` **if and only if** \`desc.nameOwnedSeparately === true\`, and then free \`desc.parentId\` exactly once (zero \`DOUBLE_OR_EMBEDDED_FREE\` and zero leaked blocks in \`tracker.liveBlocks.size\`!).

### REQ-2: Sibling Index Constraint Ownership & Unique Null Semantics
- \`createIndexConstraint(tracker, def)\` / \`destroyIndexConstraint(tracker, desc)\` must follow the exact same ownership pairing as \`createTableConstraint\`, AND support SQLite \`nullsDistinct\` mode (\`default: true\`):
  - When \`nullsDistinct !== false\`, rows containing \`null\` in any indexed key column are always considered distinct from other rows (never violating UNIQUE).
  - When \`nullsDistinct === false\` (\`NULLS NOT DISTINCT\`), two \`null\` values at the same key positions are treated as equal and violate UNIQUE!

### REQ-3: Immediate vs Deferred Transaction Modes (\`ConstraintTxEngine\`)
- \`ConstraintTxEngine(tracker)\` manages registered table & index constraints, committed rows, and in-transaction staged rows:
  - Each constraint has \`deferrable: Boolean(def.deferrable)\` and \`initiallyDeferred: Boolean(def.initiallyDeferred)\` (setting \`initiallyDeferred: true\` when \`deferrable !== true\` throws \`PolicyError("INVALID_CONSTRAINT_MODE")\`).
  - \`setConstraintsmode("DEFERRED" | "IMMEDIATE")\` switches the active mode for **deferrable** constraints inside the current transaction (non-deferrable constraints are ALWAYS checked immediately on \`insertRow\`!).
  - When a constraint is active in \`IMMEDIATE\` mode, \`insertRow(row)\` checks it immediately and throws \`PolicyError("CONSTRAINT_VIOLATION", message, { constraint: desc.name })\` without staging the row.
  - When a constraint is active in \`DEFERRED\` mode, \`insertRow(row)\` stages the row even if it temporarily violates the constraint; \`commit()\` validates all deferred constraints over the final staged state — if any fails at \`commit()\`, \`commit()\` rolls back the entire transaction's staged rows + DDL constraints (freeing any DDL constraint descriptors added inside the failed transaction cleanly without leaks or embedded-free crashes!) and throws \`PolicyError("CONSTRAINT_VIOLATION")\`.

### REQ-4: Savepoint Rollback DDL & DML Cleanup
- \`engine.rollback()\` discards all uncommitted rows AND destroys every table or index constraint registered during the uncommitted transaction, leaving \`tracker.liveBlocks.size\` strictly equal to the committed pre-transaction block count!

### REQ-5: Drop All Cleanup
- \`engine.close()\` destroys all remaining committed and uncommitted table & index constraints so \`tracker.liveBlocks.size === 0\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class MemoryTracker {',
      '  constructor() {',
      '    this.seq = 1;',
      '    this.liveBlocks = new Map();',
      '    this.embeddedSlices = new Map();',
      '  }',
      '  allocBlock(label, bytes = 16) {',
      '    const id = `blk_${this.seq++}`;',
      '    this.liveBlocks.set(id, { id, label, bytes });',
      '    return id;',
      '  }',
      '  embedSlice(parentBlockId, label) {',
      '    if (!this.liveBlocks.has(parentBlockId)) {',
      '      throw new PolicyError("INVALID_PARENT_BLOCK", `Unknown parent block ${parentBlockId}`);',
      '    }',
      '    const sliceId = `emb_${this.seq++}`;',
      '    this.embeddedSlices.set(sliceId, { sliceId, parentBlockId, label });',
      '    return sliceId;',
      '  }',
      '  freeBlock(id) {',
      '    if (this.embeddedSlices.has(id)) {',
      '      throw new PolicyError("DOUBLE_OR_EMBEDDED_FREE", `Cannot free embedded slice ${id} separately from parent`);',
      '    }',
      '    if (!this.liveBlocks.has(id)) {',
      '      throw new PolicyError("DOUBLE_OR_EMBEDDED_FREE", `Block ${id} already freed or unknown`);',
      '    }',
      '    this.liveBlocks.delete(id);',
      '    for (const [sId, info] of [...this.embeddedSlices.entries()]) {',
      '      if (info.parentBlockId === id) this.embeddedSlices.delete(sId);',
      '    }',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Table constraint descriptor (BUG: always frees nameAllocId even when embedded in parent block!)',
      'export function createTableConstraint(tracker, def) {',
      '  const effectiveName = def.name || `auto_${def.kind || "unique"}_${(def.columns || []).join("_")}`;',
      '  const parentId = tracker.allocBlock("constraint_desc", 64);',
      '  const inline = Boolean(def.inlineArena || !def.name);',
      '  const nameAllocId = inline',
      '    ? tracker.embedSlice(parentId, effectiveName)',
      '    : tracker.allocBlock(`constraint_name:${effectiveName}`, effectiveName.length);',
      '  return {',
      '    type: "table",',
      '    name: effectiveName,',
      '    kind: def.kind || "unique",',
      '    columns: [...(def.columns || [])],',
      '    predicate: def.predicate || null,',
      '    deferrable: Boolean(def.deferrable),',
      '    initiallyDeferred: Boolean(def.initiallyDeferred),',
      '    parentId,',
      '    nameAllocId,',
      '  };',
      '}',
      '',
      'export function destroyTableConstraint(tracker, desc) {',
      '  tracker.freeBlock(desc.nameAllocId);',
      '  tracker.freeBlock(desc.parentId);',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling index constraint descriptor (BUG: identical embedded-slice free crash!)',
      'export function createIndexConstraint(tracker, def) {',
      '  const effectiveName = def.name || `auto_idx_${(def.columns || []).join("_")}`;',
      '  const parentId = tracker.allocBlock("constraint_desc", 64);',
      '  const inline = Boolean(def.inlineArena || !def.name);',
      '  const nameAllocId = inline',
      '    ? tracker.embedSlice(parentId, effectiveName)',
      '    : tracker.allocBlock(`constraint_name:${effectiveName}`, effectiveName.length);',
      '  return {',
      '    type: "index",',
      '    name: effectiveName,',
      '    kind: "unique",',
      '    columns: [...(def.columns || [])],',
      '    nullsDistinct: def.nullsDistinct !== false,',
      '    deferrable: Boolean(def.deferrable),',
      '    initiallyDeferred: Boolean(def.initiallyDeferred),',
      '    parentId,',
      '    nameAllocId,',
      '  };',
      '}',
      '',
      'export function destroyIndexConstraint(tracker, desc) {',
      '  tracker.freeBlock(desc.nameAllocId);',
      '  tracker.freeBlock(desc.parentId);',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { MemoryTracker } from './graph.mjs';",
      "import { createTableConstraint, destroyTableConstraint } from './primary.mjs';",
      "import { createIndexConstraint, destroyIndexConstraint } from './secondary.mjs';",
      '',
      'export class ConstraintTxEngine {',
      '  constructor(tracker = new MemoryTracker()) {',
      '    this.tracker = tracker;',
      '    this.constraints = [];',
      '    this.rows = [];',
      '  }',
      '  addTableConstraint(def) {',
      '    const c = createTableConstraint(this.tracker, def);',
      '    this.constraints.push(c);',
      '    return c;',
      '  }',
      '  addIndexConstraint(def) {',
      '    const c = createIndexConstraint(this.tracker, def);',
      '    this.constraints.push(c);',
      '    return c;',
      '  }',
      '  insertRow(row) {',
      '    for (const c of this.constraints) {',
      '      if (c.columns.length > 0) {',
      '        const dup = this.rows.some((r) => c.columns.every((col) => r[col] === row[col] && row[col] !== null));',
      '        if (dup) throw new PolicyError("CONSTRAINT_VIOLATION", `Duplicate on ${c.name}`, { constraint: c.name });',
      '      }',
      '    }',
      '    this.rows.push({ ...row });',
      '  }',
      '  close() {',
      '    for (const c of this.constraints.splice(0)) {',
      '      if (c.type === "index") destroyIndexConstraint(this.tracker, c);',
      '      else destroyTableConstraint(this.tracker, c);',
      '    }',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ConstraintTxEngine, MemoryTracker } from '../src/index.mjs';",
      '',
      "test('named heap constraint violation reports exact constraint name and frees zero-leak on close', () => {",
      '  const tracker = new MemoryTracker();',
      '  const engine = new ConstraintTxEngine(tracker);',
      '  engine.addTableConstraint({ name: "uq_users_email", kind: "unique", columns: ["email"] });',
      '  engine.insertRow({ id: 1, email: "a@example.com" });',
      '  assert.throws(',
      '    () => engine.insertRow({ id: 2, email: "a@example.com" }),',
      '    (err) => err.code === "CONSTRAINT_VIOLATION" && err.detail.constraint === "uq_users_email",',
      '  );',
      '  engine.close();',
      '  assert.equal(tracker.liveBlocks.size, 0);',
      '});',
      '',
      "test('unnamed table constraint defaults diagnostic label to auto_<kind>_<columns>', () => {",
      '  const tracker = new MemoryTracker();',
      '  const engine = new ConstraintTxEngine(tracker);',
      '  const c = engine.addTableConstraint({ kind: "unique", columns: ["tenant", "slug"] });',
      '  assert.equal(c.name, "auto_unique_tenant_slug");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function validateDeferrableFlags(def) {',
        '  if (def.initiallyDeferred && !def.deferrable) {',
        '    throw new PolicyError("INVALID_CONSTRAINT_MODE", "initiallyDeferred requires deferrable: true");',
        '  }',
        '}',
        '',
        'export function createTableConstraint(tracker, def = {}) {',
        '  validateDeferrableFlags(def);',
        '  const kind = def.kind || "unique";',
        '  const effectiveName = def.name || `auto_${kind}_${(def.columns || []).join("_")}`;',
        '  const parentId = tracker.allocBlock("constraint_desc", 64);',
        '  const inline = Boolean(def.inlineArena || !def.name);',
        '  const nameAllocId = inline',
        '    ? tracker.embedSlice(parentId, effectiveName)',
        '    : tracker.allocBlock(`constraint_name:${effectiveName}`, effectiveName.length);',
        '  return {',
        '    type: "table",',
        '    name: effectiveName,',
        '    kind,',
        '    columns: [...(def.columns || [])],',
        '    nullsDistinct: def.nullsDistinct !== false,',
        '    predicate: typeof def.predicate === "function" ? def.predicate : null,',
        '    deferrable: Boolean(def.deferrable),',
        '    initiallyDeferred: Boolean(def.initiallyDeferred),',
        '    parentId,',
        '    nameAllocId,',
        '    nameOwnedSeparately: !inline,',
        '  };',
        '}',
        '',
        'export function destroyTableConstraint(tracker, desc) {',
        '  if (desc.nameOwnedSeparately) {',
        '    tracker.freeBlock(desc.nameAllocId);',
        '  }',
        '  tracker.freeBlock(desc.parentId);',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { validateDeferrableFlags } from './primary.mjs';",
        '',
        'export function createIndexConstraint(tracker, def = {}) {',
        '  validateDeferrableFlags(def);',
        '  const effectiveName = def.name || `auto_idx_${(def.columns || []).join("_")}`;',
        '  const parentId = tracker.allocBlock("constraint_desc", 64);',
        '  const inline = Boolean(def.inlineArena || !def.name);',
        '  const nameAllocId = inline',
        '    ? tracker.embedSlice(parentId, effectiveName)',
        '    : tracker.allocBlock(`constraint_name:${effectiveName}`, effectiveName.length);',
        '  return {',
        '    type: "index",',
        '    name: effectiveName,',
        '    kind: "unique",',
        '    columns: [...(def.columns || [])],',
        '    nullsDistinct: def.nullsDistinct !== false,',
        '    deferrable: Boolean(def.deferrable),',
        '    initiallyDeferred: Boolean(def.initiallyDeferred),',
        '    parentId,',
        '    nameAllocId,',
        '    nameOwnedSeparately: !inline,',
        '  };',
        '}',
        '',
        'export function destroyIndexConstraint(tracker, desc) {',
        '  if (desc.nameOwnedSeparately) {',
        '    tracker.freeBlock(desc.nameAllocId);',
        '  }',
        '  tracker.freeBlock(desc.parentId);',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { MemoryTracker } from './graph.mjs';",
        "import { createTableConstraint, destroyTableConstraint } from './primary.mjs';",
        "import { createIndexConstraint, destroyIndexConstraint } from './secondary.mjs';",
        '',
        'function checkConstraintOverRows(c, rows) {',
        '  if (c.predicate) {',
        '    for (const r of rows) {',
        '      if (!c.predicate(r)) {',
        '        throw new PolicyError("CONSTRAINT_VIOLATION", `Predicate failed on ${c.name}`, { constraint: c.name });',
        '      }',
        '    }',
        '  }',
        '  if (c.columns.length > 0) {',
        '    for (let i = 0; i < rows.length; i += 1) {',
        '      const a = rows[i];',
        '      if (c.nullsDistinct && c.columns.some((col) => a[col] == null)) continue;',
        '      for (let j = i + 1; j < rows.length; j += 1) {',
        '        const b = rows[j];',
        '        if (c.nullsDistinct && c.columns.some((col) => b[col] == null)) continue;',
        '        const same = c.columns.every((col) => (a[col] ?? null) === (b[col] ?? null));',
        '        if (same) {',
        '          throw new PolicyError("CONSTRAINT_VIOLATION", `Duplicate on ${c.name}`, { constraint: c.name });',
        '        }',
        '      }',
        '    }',
        '  }',
        '}',
        '',
        'export class ConstraintTxEngine {',
        '  constructor(tracker = new MemoryTracker()) {',
        '    this.tracker = tracker;',
        '    this.constraints = [];',
        '    this.rows = [];',
        '    this.inTx = false;',
        '    this.txRowSnapshot = null;',
        '    this.txAddedConstraints = [];',
        '    this.txModeOverride = null;',
        '  }',
        '  begin() {',
        '    if (this.inTx) throw new PolicyError("TX_ALREADY_ACTIVE", "Transaction already active");',
        '    this.inTx = true;',
        '    this.txRowSnapshot = this.rows.map((r) => ({ ...r }));',
        '    this.txAddedConstraints = [];',
        '    this.txModeOverride = null;',
        '  }',
        '  setConstraintsMode(mode) {',
        '    if (mode !== "DEFERRED" && mode !== "IMMEDIATE") {',
        '      throw new PolicyError("INVALID_CONSTRAINT_MODE", `Invalid mode ${mode}`);',
        '    }',
        '    this.txModeOverride = mode;',
        '    if (mode === "IMMEDIATE") {',
        '      for (const c of this.constraints) checkConstraintOverRows(c, this.rows);',
        '    }',
        '  }',
        '  setConstraintsmode(mode) {',
        '    return this.setConstraintsMode(mode);',
        '  }',
        '  isDeferredNow(c) {',
        '    if (!this.inTx || !c.deferrable) return false;',
        '    if (this.txModeOverride) return this.txModeOverride === "DEFERRED";',
        '    return Boolean(c.initiallyDeferred);',
        '  }',
        '  addTableConstraint(def) {',
        '    const c = createTableConstraint(this.tracker, def);',
        '    this.constraints.push(c);',
        '    if (this.inTx) this.txAddedConstraints.push(c);',
        '    return c;',
        '  }',
        '  addIndexConstraint(def) {',
        '    const c = createIndexConstraint(this.tracker, def);',
        '    this.constraints.push(c);',
        '    if (this.inTx) this.txAddedConstraints.push(c);',
        '    return c;',
        '  }',
        '  insertRow(row) {',
        '    const candidateRows = [...this.rows, { ...row }];',
        '    for (const c of this.constraints) {',
        '      if (!this.isDeferredNow(c)) checkConstraintOverRows(c, candidateRows);',
        '    }',
        '    this.rows.push({ ...row });',
        '  }',
        '  updateRows(mutator) {',
        '    const next = this.rows.map((r) => ({ ...mutator({ ...r }) }));',
        '    for (const c of this.constraints) {',
        '      if (!this.isDeferredNow(c)) checkConstraintOverRows(c, next);',
        '    }',
        '    this.rows = next;',
        '  }',
        '  rollback() {',
        '    if (!this.inTx) return;',
        '    this.rows = this.txRowSnapshot;',
        '    for (const c of this.txAddedConstraints.splice(0)) {',
        '      const idx = this.constraints.indexOf(c);',
        '      if (idx !== -1) this.constraints.splice(idx, 1);',
        '      if (c.type === "index") destroyIndexConstraint(this.tracker, c);',
        '      else destroyTableConstraint(this.tracker, c);',
        '    }',
        '    this.inTx = false;',
        '    this.txRowSnapshot = null;',
        '    this.txModeOverride = null;',
        '  }',
        '  commit() {',
        '    if (!this.inTx) return;',
        '    try {',
        '      for (const c of this.constraints) checkConstraintOverRows(c, this.rows);',
        '    } catch (err) {',
        '      this.rollback();',
        '      throw err;',
        '    }',
        '    this.inTx = false;',
        '    this.txRowSnapshot = null;',
        '    this.txAddedConstraints = [];',
        '    this.txModeOverride = null;',
        '  }',
        '  close() {',
        '    if (this.inTx) this.rollback();',
        '    for (const c of this.constraints.splice(0)) {',
        '      if (c.type === "index") destroyIndexConstraint(this.tracker, c);',
        '      else destroyTableConstraint(this.tracker, c);',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const tracker = new mod.MemoryTracker();
      const engine = new mod.ConstraintTxEngine(tracker);
      engine.addTableConstraint({ name: 'uq_code', kind: 'unique', columns: ['code'] });
      engine.insertRow({ code: 'A' });
      engine.close();
      assert.equal(tracker.liveBlocks.size, 0);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const tracker = new mod.MemoryTracker();
          const engine = new mod.ConstraintTxEngine(tracker);
          engine.addTableConstraint({ kind: 'unique', columns: ['k'] }); // unnamed -> embedded slice!
          engine.addTableConstraint({ name: 'inline_named', inlineArena: true, kind: 'unique', columns: ['v'] });
          engine.close();
          assert.equal(tracker.liveBlocks.size, 0);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Sibling check: unnamed/inline index constraints must ALSO not crash on destroy AND support nullsDistinct: false!
          const tracker = new mod.MemoryTracker();
          const engine = new mod.ConstraintTxEngine(tracker);
          engine.addIndexConstraint({ columns: ['opt'], nullsDistinct: true });
          engine.insertRow({ opt: null });
          engine.insertRow({ opt: null });
          engine.close();
          const engine2 = new mod.ConstraintTxEngine(tracker);
          engine2.addIndexConstraint({ name: 'uq_nonnull_idx', inlineArena: true, columns: ['strictOpt'], nullsDistinct: false });
          engine2.insertRow({ opt: 1, strictOpt: null });
          assert.throws(() => engine2.insertRow({ opt: 2, strictOpt: null }), (e) => e.code === 'CONSTRAINT_VIOLATION');
          engine2.close();
          assert.equal(tracker.liveBlocks.size, 0);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const tracker = new mod.MemoryTracker();
          const engine = new mod.ConstraintTxEngine(tracker);
          assert.throws(
            () => engine.addTableConstraint({ columns: ['x'], deferrable: false, initiallyDeferred: true }),
            (e) => e.code === 'INVALID_CONSTRAINT_MODE',
          );
          engine.addTableConstraint({ name: 'uq_slot', columns: ['slot'], deferrable: true, initiallyDeferred: true });
          engine.insertRow({ id: 1, slot: 10 });
          const preTxBlocks = tracker.liveBlocks.size;
          engine.begin();
          engine.addIndexConstraint({ columns: ['tempCol'] }); // unnamed embedded DDL inside tx
          engine.insertRow({ id: 2, slot: 10 }); // temporarily duplicates slot=10 in DEFERRED mode!
          assert.throws(() => engine.commit(), (e) => e.code === 'CONSTRAINT_VIOLATION');
          assert.equal(engine.rows.length, 1);
          assert.equal(tracker.liveBlocks.size, preTxBlocks);
          engine.close();
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const tracker = new mod.MemoryTracker();
          const engine = new mod.ConstraintTxEngine(tracker);
          const baseBlocks = tracker.liveBlocks.size;
          engine.begin();
          engine.addTableConstraint({ columns: ['a'] });
          engine.addIndexConstraint({ columns: ['b'] });
          engine.insertRow({ a: 1, b: 2 });
          engine.rollback();
          assert.equal(engine.rows.length, 0);
          assert.equal(tracker.liveBlocks.size, baseBlocks);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const tracker = new mod.MemoryTracker();
          const engine = new mod.ConstraintTxEngine(tracker);
          engine.addTableConstraint({ name: 'heap_c', columns: ['a'] });
          engine.addIndexConstraint({ columns: ['b'] });
          engine.close();
          assert.equal(tracker.liveBlocks.size, 0);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): table constraint fixed, index constraint still frees embedded slice!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (nullsDistinct=false ignored)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (c.nullsDistinct && c.columns.some((col) => a[col] == null)) continue;',
            'if (c.columns.some((col) => a[col] == null)) continue;',
          ),
        },
        // Mutant 3 (commit failure forgets to rollback DDL constraints)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace('this.rollback();\n      throw err;', 'throw err;'),
        },
      ];
    },
  }),

  // 7. MikroORM / Commander-inspired: Caller-owned array & nested object reference isolation across
  // BOTH entity scalar/JSON snapshot restoration AND collection snapshot restoration during refresh -> mutate -> rollback -> retry!
  buildCeBrownfieldTask({
    id: 'ce-mikro-uow-snapshot-rollback',
    title: 'Unit-of-Work Entity & Collection Snapshot Rollback With Caller Reference Isolation',
    requiredExports: ['captureEntitySnapshot', 'captureCollectionSnapshot', 'UnitOfWorkSession'],
    changelogLines: [
      'Added entity state snapshots and collection snapshots for Unit-of-Work transactions.',
      'Added dirty detection and commit/rollback/refresh lifecycle.',
    ],
    typesDts: [
      'export declare function captureEntitySnapshot(entity: object): object;',
      'export declare function captureCollectionSnapshot(items: unknown[]): object;',
      'export declare class UnitOfWorkSession { constructor(); }',
    ].join('\n'),
    specMarkdown: `# Unit-of-Work Entity & Collection Snapshot Rollback Specification

## Overview
\`UnitOfWorkSession\` manages tracked entities (with scalar fields and JSON metadata objects/arrays) alongside tracked relationship collections (\`registerEntity(id, entity, callerTagsArray)\` / \`registerCollection(ownerId, relName, callerItemsArray)\`) across \`refresh\`, in-place mutation, \`rollback\`, \`commit\`, and retry cycles.

Currently, both \`captureEntitySnapshot\` / \`restoreEntitySnapshot\` AND \`captureCollectionSnapshot\` / \`restoreCollectionSnapshot\` store shallow aliases to caller-supplied arrays/objects:
- Mutating a registered entity's array/metadata or collection during a failed transaction and calling \`rollback()\` restores the internal wrapper's field pointer or overwrites in place **after** having already mutated the caller's original external array reference!
- Calling \`refresh(id, freshData)\` inside a transaction fails to rebase the baseline snapshot cleanly when followed by mutation, rollback, and a retry commit.

## Requirements

### REQ-1: Caller-Owned Reference Isolation Across Register, Mutate, and Rollback
- When a caller passes \`entity\` (containing nested arrays/plain objects such as \`entity.tags\` or \`entity.meta\`) to \`registerEntity(id, entity)\`, OR passes \`callerItemsArray\` to \`registerCollection(ownerId, relName, callerItemsArray)\`:
  - **Retained external caller arrays/objects passed into \`registerEntity\` or \`registerCollection\` MUST NEVER be mutated** by subsequent session operations (\`mutateEntity\`, \`appendCollectionItem\`, \`removeCollectionItem\`, \`refresh\`, \`rollback\`, \`commit\`).
  - Conversely, if the caller mutates their own external array variable *after* \`registerEntity\` / \`registerCollection\`, that external mutation MUST NOT corrupt the session's tracked state or baseline snapshot!

### REQ-2: Sibling Collection Snapshot Isolation & Order Preservation
- \`captureCollectionSnapshot(items)\` and \`restoreCollectionSnapshot(targetCollection, snapshot)\` must deep-clone item elements (plain objects/arrays) just like \`captureEntitySnapshot\`:
  - Modifying an item property inside a tracked collection or appending/removing items during a transaction and calling \`uow.rollback()\` MUST restore \`uow.getCollection(ownerId, relName)\` to the exact pre-transaction item values and order without mutating any previously returned snapshot or caller-retained array!

### REQ-3: Compositional \`refresh -> mutate -> rollback -> retry\` Lifecycle
- \`uow.begin()\` starts a transaction checkpoint capturing both entity snapshots and collection snapshots.
- \`uow.refreshEntity(id, freshServerState)\` replaces the entity's current state AND updates its **committed baseline** (even while inside an active transaction, because \`refresh\` reflects authoritative server state!):
  - If the transaction subsequently mutates that refreshed entity (or a sibling collection) and then calls \`uow.rollback()\`, the entity MUST roll back to the **refreshed server state** (NOT the stale pre-refresh state!), while uncommitted mutations to non-refreshed entities and collections roll back to their pre-\`begin()\` committed baselines!
  - A subsequent \`uow.begin() -> mutate -> uow.commit()\` retry cycle must compute \`dirtyEntities\` and \`dirtyCollections\` accurately against the post-rollback baseline.

### REQ-4: Accurate Value-Based Dirty Detection (\`uow.getDirtySummary()\`)
- \`uow.getDirtySummary()\` returns \`{ dirtyEntities: sortedIds[], dirtyCollections: sortedKeys[] }\` (where collection keys are \`"\${ownerId}:\${relName}"\`):
  - An entity or collection that was mutated and then mutated BACK to a value deeply equal to its baseline MUST NOT be reported as dirty (preserving existing baseline value-equality dirty semantics!).

### REQ-5: Atomic Failing Commit Hook Rollback
- \`uow.commit(flushHook)\` invokes optional \`flushHook({ dirtyEntities, dirtyCollections })\`:
  - If \`flushHook\` throws an error, \`commit\` MUST leave the transaction active (or roll back cleanly when \`{ rollbackOnError: true }\` is passed in \`commit(flushHook, opts)\`) without corrupting the pre-commit baseline snapshots, and rethrow the error!

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export function deepEqualJson(a, b) {',
      '  return JSON.stringify(a) === JSON.stringify(b);',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Entity snapshot helper (BUG: shallow-copies top-level fields, aliasing nested arrays/objects!)',
      'export function captureEntitySnapshot(entity) {',
      '  return { ...entity };',
      '}',
      '',
      'export function restoreEntitySnapshot( snapshot ) {',
      '  return { ...snapshot };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling collection snapshot helper (BUG: aliases caller array and item objects!)',
      'export function captureCollectionSnapshot(items) {',
      '  return items;',
      '}',
      '',
      'export function restoreCollectionSnapshot(snapshot) {',
      '  return [...snapshot];',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "import { deepEqualJson } from './graph.mjs';",
      "import { captureEntitySnapshot, restoreEntitySnapshot } from './primary.mjs';",
      "import { captureCollectionSnapshot, restoreCollectionSnapshot } from './secondary.mjs';",
      '',
      'export class UnitOfWorkSession {',
      '  constructor() {',
      '    this.entities = new Map();',
      '    this.entityBaselines = new Map();',
      '    this.collections = new Map();',
      '    this.collectionBaselines = new Map();',
      '  }',
      '  registerEntity(id, entity) {',
      '    this.entities.set(id, entity);',
      '    this.entityBaselines.set(id, captureEntitySnapshot(entity));',
      '  }',
      '  registerCollection(ownerId, relName, items) {',
      '    const key = `${ownerId}:${relName}`;',
      '    this.collections.set(key, items);',
      '    this.collectionBaselines.set(key, captureCollectionSnapshot(items));',
      '  }',
      '  getEntity(id) {',
      '    return this.entities.get(id);',
      '  }',
      '  getCollection(ownerId, relName) {',
      '    return this.collections.get(`${ownerId}:${relName}`);',
      '  }',
      '  mutateEntity(id, mutator) {',
      '    const cur = this.entities.get(id);',
      '    mutator(cur);',
      '  }',
      '  appendCollectionItem(ownerId, relName, item) {',
      '    this.collections.get(`${ownerId}:${relName}`).push(item);',
      '  }',
      '  getDirtySummary() {',
      '    const dirtyEntities = [];',
      '    for (const [id, cur] of this.entities.entries()) {',
      '      if (!deepEqualJson(cur, this.entityBaselines.get(id))) dirtyEntities.push(id);',
      '    }',
      '    const dirtyCollections = [];',
      '    for (const [k, cur] of this.collections.entries()) {',
      '      if (!deepEqualJson(cur, this.collectionBaselines.get(k))) dirtyCollections.push(k);',
      '    }',
      '    return { dirtyEntities: dirtyEntities.sort(), dirtyCollections: dirtyCollections.sort() };',
      '  }',
      '  rollback() {',
      '    for (const [id, snap] of this.entityBaselines.entries()) {',
      '      this.entities.set(id, restoreEntitySnapshot(snap));',
      '    }',
      '    for (const [k, snap] of this.collectionBaselines.entries()) {',
      '      this.collections.set(k, restoreCollectionSnapshot(snap));',
      '    }',
      '  }',
      '  commit() {',
      '    for (const [id, cur] of this.entities.entries()) {',
      '      this.entityBaselines.set(id, captureEntitySnapshot(cur));',
      '    }',
      '    for (const [k, cur] of this.collections.entries()) {',
      '      this.collectionBaselines.set(k, captureCollectionSnapshot(cur));',
      '    }',
      '  }',
      '}',
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { UnitOfWorkSession } from '../src/index.mjs';",
      '',
      "test('entity mutated and reverted back to baseline scalar value is not reported dirty', () => {",
      '  const uow = new UnitOfWorkSession();',
      '  uow.registerEntity("u1", { name: "Ada", quota: 10 });',
      '  uow.mutateEntity("u1", (e) => { e.quota = 20; });',
      '  assert.deepEqual(uow.getDirtySummary().dirtyEntities, ["u1"]);',
      '  uow.mutateEntity("u1", (e) => { e.quota = 10; });',
      '  assert.deepEqual(uow.getDirtySummary().dirtyEntities, []);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        'function canonicalize(val) {',
        '  if (Array.isArray(val)) return val.map(canonicalize);',
        '  if (val && typeof val === "object") {',
        '    const out = {};',
        '    for (const k of Object.keys(val).sort()) out[k] = canonicalize(val[k]);',
        '    return out;',
        '  }',
        '  return val;',
        '}',
        '',
        'export function deepEqualJson(a, b) {',
        '  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { cloneDeepJson } from '../support/clone.mjs';",
        '',
        'export function captureEntitySnapshot(entity) {',
        '  return cloneDeepJson(entity);',
        '}',
        '',
        'export function restoreEntitySnapshot(snapshot) {',
        '  return cloneDeepJson(snapshot);',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { cloneDeepJson } from '../support/clone.mjs';",
        '',
        'export function captureCollectionSnapshot(items) {',
        '  return cloneDeepJson(Array.isArray(items) ? items : []);',
        '}',
        '',
        'export function restoreCollectionSnapshot(snapshot) {',
        '  return cloneDeepJson(Array.isArray(snapshot) ? snapshot : []);',
        '}',
      ].join('\n') + '\n',
      'src/core/session.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { deepEqualJson } from './graph.mjs';",
        "import { captureEntitySnapshot, restoreEntitySnapshot } from './primary.mjs';",
        "import { captureCollectionSnapshot, restoreCollectionSnapshot } from './secondary.mjs';",
        '',
        'export class UnitOfWorkSession {',
        '  constructor() {',
        '    this.entities = new Map();',
        '    this.entityBaselines = new Map();',
        '    this.collections = new Map();',
        '    this.collectionBaselines = new Map();',
        '    this.inTx = false;',
        '  }',
        '  begin() {',
        '    this.inTx = true;',
        '    for (const [id, cur] of this.entities.entries()) {',
        '      this.entityBaselines.set(id, captureEntitySnapshot(cur));',
        '    }',
        '    for (const [k, cur] of this.collections.entries()) {',
        '      this.collectionBaselines.set(k, captureCollectionSnapshot(cur));',
        '    }',
        '  }',
        '  registerEntity(id, entity) {',
        '    const cloned = captureEntitySnapshot(entity);',
        '    this.entities.set(id, cloned);',
        '    this.entityBaselines.set(id, captureEntitySnapshot(cloned));',
        '  }',
        '  registerCollection(ownerId, relName, items) {',
        '    const key = `${ownerId}:${relName}`;',
        '    const cloned = captureCollectionSnapshot(items);',
        '    this.collections.set(key, cloned);',
        '    this.collectionBaselines.set(key, captureCollectionSnapshot(cloned));',
        '  }',
        '  getEntity(id) {',
        '    const cur = this.entities.get(id);',
        '    return cur ? captureEntitySnapshot(cur) : undefined;',
        '  }',
        '  getCollection(ownerId, relName) {',
        '    const cur = this.collections.get(`${ownerId}:${relName}`);',
        '    return cur ? captureCollectionSnapshot(cur) : undefined;',
        '  }',
        '  refreshEntity(id, freshServerState) {',
        '    if (!this.entities.has(id)) throw new PolicyError("UNKNOWN_ENTITY", `Unknown entity ${id}`);',
        '    const cloned = captureEntitySnapshot(freshServerState);',
        '    this.entities.set(id, cloned);',
        '    this.entityBaselines.set(id, captureEntitySnapshot(cloned));',
        '  }',
        '  mutateEntity(id, mutator) {',
        '    const cur = this.entities.get(id);',
        '    if (!cur) throw new PolicyError("UNKNOWN_ENTITY", `Unknown entity ${id}`);',
        '    const draft = captureEntitySnapshot(cur);',
        '    const ret = mutator(draft);',
        '    this.entities.set(id, ret !== undefined ? captureEntitySnapshot(ret) : draft);',
        '  }',
        '  appendCollectionItem(ownerId, relName, item) {',
        '    const key = `${ownerId}:${relName}`;',
        '    const cur = this.collections.get(key);',
        '    if (!cur) throw new PolicyError("UNKNOWN_COLLECTION", `Unknown collection ${key}`);',
        '    cur.push(captureEntitySnapshot(item));',
        '  }',
        '  removeCollectionItem(ownerId, relName, predicate) {',
        '    const key = `${ownerId}:${relName}`;',
        '    const cur = this.collections.get(key);',
        '    if (!cur) throw new PolicyError("UNKNOWN_COLLECTION", `Unknown collection ${key}`);',
        '    this.collections.set(key, cur.filter((it, idx) => !predicate(captureEntitySnapshot(it), idx)));',
        '  }',
        '  mutateCollectionItem(ownerId, relName, index, mutator) {',
        '    const key = `${ownerId}:${relName}`;',
        '    const cur = this.collections.get(key);',
        '    if (!cur || index < 0 || index >= cur.length) throw new PolicyError("UNKNOWN_COLLECTION", `Invalid item ${key}[${index}]`);',
        '    const draft = captureEntitySnapshot(cur[index]);',
        '    const ret = mutator(draft);',
        '    cur[index] = ret !== undefined ? captureEntitySnapshot(ret) : draft;',
        '  }',
        '  getDirtySummary() {',
        '    const dirtyEntities = [];',
        '    for (const [id, cur] of this.entities.entries()) {',
        '      if (!deepEqualJson(cur, this.entityBaselines.get(id))) dirtyEntities.push(id);',
        '    }',
        '    const dirtyCollections = [];',
        '    for (const [k, cur] of this.collections.entries()) {',
        '      if (!deepEqualJson(cur, this.collectionBaselines.get(k))) dirtyCollections.push(k);',
        '    }',
        '    return { dirtyEntities: dirtyEntities.sort(), dirtyCollections: dirtyCollections.sort() };',
        '  }',
        '  rollback() {',
        '    for (const [id, snap] of this.entityBaselines.entries()) {',
        '      this.entities.set(id, restoreEntitySnapshot(snap));',
        '    }',
        '    for (const [k, snap] of this.collectionBaselines.entries()) {',
        '      this.collections.set(k, restoreCollectionSnapshot(snap));',
        '    }',
        '    this.inTx = false;',
        '  }',
        '  commit(flushHook = null, { rollbackOnError = false } = {}) {',
        '    const summary = this.getDirtySummary();',
        '    if (typeof flushHook === "function") {',
        '      try {',
        '        flushHook(summary);',
        '      } catch (err) {',
        '        if (rollbackOnError) this.rollback();',
        '        throw err;',
        '      }',
        '    }',
        '    for (const [id, cur] of this.entities.entries()) {',
        '      this.entityBaselines.set(id, captureEntitySnapshot(cur));',
        '    }',
        '    for (const [k, cur] of this.collections.entries()) {',
        '      this.collectionBaselines.set(k, captureCollectionSnapshot(cur));',
        '    }',
        '    this.inTx = false;',
        '    return summary;',
        '  }',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const uow = new mod.UnitOfWorkSession();
      const tags = ['a'];
      uow.registerEntity('e1', { tags });
      uow.mutateEntity('e1', (e) => e.tags.push('b'));
      uow.rollback();
      assert.deepEqual(tags, ['a']);
      assert.deepEqual(uow.getEntity('e1').tags, ['a']);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const uow = new mod.UnitOfWorkSession();
          const callerTags = ['core'];
          const callerEntity = { title: 'Doc', tags: callerTags, meta: { rev: 1 } };
          uow.registerEntity('d1', callerEntity);
          callerTags.push('external_tamper');
          assert.deepEqual(uow.getEntity('d1').tags, ['core']);
          uow.mutateEntity('d1', (e) => {
            e.tags.push('tx_tag');
            e.meta.rev = 2;
          });
          assert.deepEqual(callerEntity.meta.rev, 1);
          uow.rollback();
          assert.deepEqual(uow.getEntity('d1'), { title: 'Doc', tags: ['core'], meta: { rev: 1 } });
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Sibling check: caller-owned collection arrays & item objects must ALSO stay completely isolated!
          const uow = new mod.UnitOfWorkSession();
          const callerItems = [{ sku: 'S1', qty: 2 }];
          uow.registerCollection('ord1', 'lines', callerItems);
          uow.appendCollectionItem('ord1', 'lines', { sku: 'S2', qty: 5 });
          assert.equal(callerItems.length, 1);
          callerItems[0].qty = 999;
          assert.equal(uow.getCollection('ord1', 'lines')[0].qty, 2);
          uow.rollback();
          assert.deepEqual(uow.getCollection('ord1', 'lines'), [{ sku: 'S1', qty: 2 }]);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const uow = new mod.UnitOfWorkSession();
          uow.registerEntity('e1', { v: 1, notes: ['init'] });
          uow.registerEntity('e2', { v: 10 });
          uow.begin();
          uow.mutateEntity('e2', (e) => { e.v = 20; });
          uow.refreshEntity('e1', { v: 5, notes: ['server'] });
          uow.mutateEntity('e1', (e) => { e.v = 99; e.notes.push('dirty'); });
          uow.rollback();
          assert.deepEqual(uow.getEntity('e1'), { v: 5, notes: ['server'] });
          assert.deepEqual(uow.getEntity('e2'), { v: 10 });
          uow.begin();
          uow.mutateEntity('e1', (e) => { e.v = 6; });
          const committed = uow.commit();
          assert.deepEqual(committed.dirtyEntities, ['e1']);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const uow = new mod.UnitOfWorkSession();
          uow.registerCollection('o1', 'items', [{ a: 1, b: 2 }]);
          uow.removeCollectionItem('o1', 'items', () => true);
          assert.deepEqual(uow.getDirtySummary().dirtyCollections, ['o1:items']);
          uow.appendCollectionItem('o1', 'items', { b: 2, a: 1 });
          assert.deepEqual(uow.getDirtySummary().dirtyCollections, []);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const uow = new mod.UnitOfWorkSession();
          uow.registerEntity('e1', { count: 1 });
          uow.begin();
          uow.mutateEntity('e1', (e) => { e.count = 2; });
          assert.throws(
            () =>
              uow.commit(
                () => {
                  throw new Error('db_down');
                },
                { rollbackOnError: true },
              ),
            /db_down/,
          );
          assert.equal(uow.getEntity('e1').count, 1);
          assert.deepEqual(uow.getDirtySummary().dirtyEntities, []);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): entity snapshot deep-clones, collection snapshot still aliases caller array!
        {
          ...ref,
          'src/core/secondary.mjs': this.files['src/core/secondary.mjs'],
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'const cloned = captureCollectionSnapshot(items);\n    this.collections.set(key, cloned);',
            'this.collections.set(key, items);',
          ),
        },
        // Mutant 2 (refresh fails to update entityBaseline)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'refreshEntity(id, freshServerState) {\n    if (!this.entities.has(id)) throw new PolicyError("UNKNOWN_ENTITY", `Unknown entity ${id}`);\n    const cloned = captureEntitySnapshot(freshServerState);\n    this.entities.set(id, cloned);\n    this.entityBaselines.set(id, captureEntitySnapshot(cloned));\n  }',
            'refreshEntity(id, freshServerState) {\n    this.entities.set(id, captureEntitySnapshot(freshServerState));\n  }',
          ),
        },
        // Mutant 3 (failing flushHook commits baselines anyway before rethrowing)
        {
          ...ref,
          'src/core/session.mjs': ref['src/core/session.mjs'].replace(
            'if (rollbackOnError) this.rollback();\n        throw err;',
            'this.entityBaselines.clear();\n        throw err;',
          ),
        },
      ];
    },
  }),

  // 8. Git-inspired: Distinguishing malformed object identifiers (exitCode 128) from syntactically valid
  // hex identifiers referencing nonexistent objects (exitCode 1), plus recursive annotated-tag peeling (`^{commit}` / `^{}`),
  // consistently across BOTH `revParseResolve` AND `catFileBatchCheck` (plus baseline short-prefix ambiguity exitCode 128)!
  buildCeBrownfieldTask({
    id: 'ce-git-peel-tag-vs-missing',
    title: 'Multi-Pack Object Store OID Syntax vs Missing Object & Annotated Tag Peeling',
    requiredExports: ['ObjectStore', 'revParseResolve', 'catFileBatchCheck'],
    changelogLines: [
      'Added multi-layer loose + pack ObjectStore with short-OID prefix lookup.',
      'Added revParseResolve and catFileBatchCheck query interfaces.',
    ],
    typesDts: [
      'export declare class ObjectStore { constructor(); }',
      'export declare function revParseResolve(store: ObjectStore, spec: string): object;',
      'export declare function catFileBatchCheck(store: ObjectStore, specs: string[]): object;',
    ].join('\n'),
    specMarkdown: `# Multi-Pack Object Store OID Classification & Tag Peeling Specification

## Overview
\`ObjectStore\` holds Git-like objects (\`type: "commit" | "tree" | "blob" | "tag"\`, 40-char lowercase hex \`oid\`, \`targetOid\`+\`targetType\` for annotated tags, and named refs like \`refs/heads/main\`).

Two sibling query commands resolve revision expressions against \`ObjectStore\`:
1. \`revParseResolve(store, spec)\` -> \`{ exitCode, oid, type, errorCode }\`
2. \`catFileBatchCheck(store, specs)\` -> \`{ exitCode, lines: Array<{ spec, status, oid?, type?, errorCode? }> }\`

Currently, both commands return \`exitCode: 128\` (\`MALFORMED_SPEC\`) for **all** lookup failures — conflating malformed revision syntax (e.g. non-hex characters, <4 hex chars, >40 chars, invalid \`^{invalid}\` peel suffix) with syntactically valid 4–40 lowercase hex OIDs or \`refs/*\` names that simply reference a nonexistent object (\`MISSING_OBJECT\`, which must return \`exitCode: 1\`!), and \`catFileBatchCheck\` fails to peel nested annotated tags consistently with \`revParseResolve\`.

## Requirements

### REQ-1: Syntactically Malformed Identifiers (\`exitCode: 128\`) vs Valid Missing Identifiers (\`exitCode: 1\`)
- Revision base syntax before an optional peel suffix (\`^{}\` or \`^{commit|tree|blob|tag}\`):
  - **Syntactically valid OID prefix / full OID**: 4 to 40 lowercase hexadecimal characters (\`/^[0-9a-f]{4,40}$/\`).
  - **Syntactically valid ref name**: \`"HEAD"\` or \`/^refs\\/[A-Za-z0-9._\\/-]+$/\` (with no \`".."\`, trailing \`"/"\`, or \`"//"\`).
  - Anything else (empty string, uppercase/non-hex raw token outside \`refs/*\`, 1–3 char hex prefix, >40 hex chars, malformed \`^{...}\` suffix with unknown type) is **malformed** -> \`exitCode: 128\`, \`errorCode: "MALFORMED_SPEC"\`.
- When the base identifier IS syntactically valid:
  - If a 4–39 hex prefix matches **2 or more** distinct objects across loose + pack layers (deduplicating identical OIDs stored in both loose and pack!): return \`exitCode: 128\`, \`errorCode: "AMBIGUOUS_PREFIX"\` (existing baseline contract!).
  - If a valid 4–40 hex identifier or valid \`refs/*\` / \`HEAD\` references **0** existing objects: return \`exitCode: 1\`, \`errorCode: "MISSING_OBJECT"\`!

### REQ-2: Recursive Annotated Tag Peeling & Type Verification
- Without a peel suffix: resolving a tag OID or tag ref returns the **tag object itself** (\`type: "tag"\`), NOT its target!
- With \`^{}\`: recursively peels \`type === "tag"\` chains (\`tag -> tag -> commit/blob/tree\`) until the first non-tag object; if a tag's \`targetOid\` is missing, return \`exitCode: 1\`, \`errorCode: "MISSING_OBJECT"\`; if a tag cycle exceeds depth 32, return \`exitCode: 128\`, \`errorCode: "TAG_CYCLE"\`.
- With \`^{<expectedType>}\` (\`commit\`, \`tree\`, \`blob\`, \`tag\`):
  - If \`expectedType === "tag"\`, verify the object itself is \`type === "tag"\` (no peeling past tag).
  - Otherwise peel any leading \`type === "tag"\` chain and verify the resulting object has \`type === expectedType\`; if the resolved object has a different type (e.g. a \`blob\` peeled with \`^{commit}\`), return \`exitCode: 128\`, \`errorCode: "TYPE_MISMATCH"\`.

### REQ-3: Sibling \`catFileBatchCheck\` Parity
- \`catFileBatchCheck(store, specs)\` processes an array of revision strings in order without aborting on missing objects:
  - If **any** entry in \`specs\` has a fatal syntax/ambiguity/type/cycle error (\`MALFORMED_SPEC\`, \`AMBIGUOUS_PREFIX\`, \`TYPE_MISMATCH\`, \`TAG_CYCLE\`), that line gets \`{ spec, status: "error", errorCode }\` and overall \`exitCode\` is \`128\`.
  - If zero entries have \`128\`-class errors, but one or more syntactically valid entries resolve to \`MISSING_OBJECT\`, each missing line gets \`{ spec, status: "missing", errorCode: "MISSING_OBJECT" }\` and overall \`exitCode\` is \`1\`.
  - Found entries get \`{ spec, status: "ok", oid, type }\`; if all entries are \`"ok"\`, overall \`exitCode\` is \`0\`.

### REQ-4: Multi-Layer Loose + Pack Deduplication
- \`store.putLoose(obj)\` and \`store.putPacked(obj)\` may both contain the **exact same 40-char \`oid\`** (for example, after \`git repack\` before \`git prune-packed\`): prefix matching MUST deduplicate by \`oid\` so an identical object present in both loose and pack is NEVER falsely reported as \`AMBIGUOUS_PREFIX\`!

### REQ-5: Symbolic & Direct Ref Resolution
- \`store.setRef(refName, target)\` supports both direct 40-hex OIDs and symbolic refs (\`"ref: refs/heads/main"\`), resolving symbolic ref chains (up to depth 16; cycles return \`exitCode: 128\`, \`errorCode: "REF_CYCLE"\`; dangling symbolic target to nonexistent ref/OID returns \`exitCode: 1\`, \`errorCode: "MISSING_OBJECT"\`).

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export class ObjectStore {',
      '  constructor() {',
      '    this.loose = new Map();',
      '    this.packed = new Map();',
      '    this.refs = new Map();',
      '  }',
      '  putLoose(obj) {',
      '    this.loose.set(obj.oid, { ...obj });',
      '  }',
      '  putPacked(obj) {',
      '    this.packed.set(obj.oid, { ...obj });',
      '  }',
      '  setRef(name, target) {',
      '    this.refs.set(name, target);',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// rev-parse resolver (BUG: returns 128 for missing valid hex OIDs and double-counts loose+pack prefix hits!)',
      'export function revParseResolve(store, spec) {',
      '  if (typeof spec !== "string" || !spec) {',
      '    return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
      '  }',
      '  if (store.refs.has(spec)) {',
      '    const oid = store.refs.get(spec);',
      '    const obj = store.loose.get(oid) || store.packed.get(oid);',
      '    if (obj) return { exitCode: 0, oid: obj.oid, type: obj.type, errorCode: null };',
      '  }',
      '  if (!/^[0-9a-f]{4,40}$/.test(spec)) {',
      '    return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
      '  }',
      '  const hits = [...store.loose.values(), ...store.packed.values()].filter((o) => o.oid.startsWith(spec));',
      '  if (hits.length > 1) return { exitCode: 128, oid: null, type: null, errorCode: "AMBIGUOUS_PREFIX" };',
      '  if (hits.length === 0) return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
      '  return { exitCode: 0, oid: hits[0].oid, type: hits[0].type, errorCode: null };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling cat-file --batch-check (BUG: identical exit-code conflation & zero tag peeling!)',
      'export function catFileBatchCheck(store, specs = []) {',
      '  let exitCode = 0;',
      '  const lines = specs.map((spec) => {',
      '    const hits = [...store.loose.values(), ...store.packed.values()].filter((o) => o.oid.startsWith(spec));',
      '    if (hits.length !== 1) {',
      '      exitCode = 128;',
      '      return { spec, status: "error", errorCode: hits.length > 1 ? "AMBIGUOUS_PREFIX" : "MALFORMED_SPEC" };',
      '    }',
      '    return { spec, status: "ok", oid: hits[0].oid, type: hits[0].type };',
      '  });',
      '  return { exitCode, lines };',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "export { revParseResolve } from './primary.mjs';",
      "export { catFileBatchCheck } from './secondary.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ObjectStore, revParseResolve } from '../src/index.mjs';",
      '',
      "test('ambiguous short hex prefix across distinct objects exits with 128 AMBIGUOUS_PREFIX', () => {",
      '  const store = new ObjectStore();',
      '  store.putLoose({ oid: "abcd111111111111111111111111111111111111", type: "commit" });',
      '  store.putPacked({ oid: "abcd222222222222222222222222222222222222", type: "blob" });',
      '  const res = revParseResolve(store, "abcd");',
      '  assert.equal(res.exitCode, 128);',
      '  assert.equal(res.errorCode, "AMBIGUOUS_PREFIX");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        'const RE_HEX_PREFIX = /^[0-9a-f]{4,40}$/;',
        'const RE_VALID_REF = /^(?:HEAD|refs\\/(?!.*\\.\\.)(?!.*\\/\\/)[A-Za-z0-9._\\/-]+(?<!\\/))$/;',
        'const VALID_TYPES = new Set(["commit", "tree", "blob", "tag"]);',
        '',
        'export class ObjectStore {',
        '  constructor() {',
        '    this.loose = new Map();',
        '    this.packed = new Map();',
        '    this.refs = new Map();',
        '  }',
        '  putLoose(obj) {',
        '    this.loose.set(obj.oid, { ...obj });',
        '  }',
        '  putPacked(obj) {',
        '    this.packed.set(obj.oid, { ...obj });',
        '  }',
        '  setRef(name, target) {',
        '    this.refs.set(name, target);',
        '  }',
        '  getByExactOid(oid) {',
        '    return this.loose.get(oid) || this.packed.get(oid) || null;',
        '  }',
        '  findByHexPrefix(prefix) {',
        '    const byOid = new Map();',
        '    for (const [oid, obj] of this.packed.entries()) {',
        '      if (oid.startsWith(prefix)) byOid.set(oid, obj);',
        '    }',
        '    for (const [oid, obj] of this.loose.entries()) {',
        '      if (oid.startsWith(prefix)) byOid.set(oid, obj);',
        '    }',
        '    return [...byOid.values()];',
        '  }',
        '}',
        '',
        'export function resolveSpecCore(store, rawSpec) {',
        '  if (typeof rawSpec !== "string" || !rawSpec) {',
        '    return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
        '  }',
        '  let base = rawSpec;',
        '  let peel = null;',
        '  const caretIdx = rawSpec.indexOf("^{");',
        '  if (caretIdx !== -1) {',
        '    if (!rawSpec.endsWith("}") || rawSpec.indexOf("^{", caretIdx + 2) !== -1) {',
        '      return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
        '    }',
        '    base = rawSpec.slice(0, caretIdx);',
        '    const inner = rawSpec.slice(caretIdx + 2, -1);',
        '    if (inner !== "" && !VALID_TYPES.has(inner)) {',
        '      return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
        '    }',
        '    peel = inner === "" ? "any_non_tag" : inner;',
        '  } else if (rawSpec.includes("^") || rawSpec.includes("{") || rawSpec.includes("}")) {',
        '    return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
        '  }',
        '',
        '  let baseObj = null;',
        '  if (RE_VALID_REF.test(base)) {',
        '    let curRef = base;',
        '    let resolvedHex = null;',
        '    for (let depth = 0; depth <= 16; depth += 1) {',
        '      if (depth === 16) return { exitCode: 128, oid: null, type: null, errorCode: "REF_CYCLE" };',
        '      if (!store.refs.has(curRef)) {',
        '        return { exitCode: 1, oid: null, type: null, errorCode: "MISSING_OBJECT" };',
        '      }',
        '      const target = store.refs.get(curRef);',
        '      if (typeof target === "string" && target.startsWith("ref: ")) {',
        '        curRef = target.slice(5).trim();',
        '        continue;',
        '      }',
        '      resolvedHex = target;',
        '      break;',
        '    }',
        '    baseObj = resolvedHex ? store.getByExactOid(resolvedHex) : null;',
        '    if (!baseObj) return { exitCode: 1, oid: null, type: null, errorCode: "MISSING_OBJECT" };',
        '  } else if (RE_HEX_PREFIX.test(base)) {',
        '    const hits = store.findByHexPrefix(base);',
        '    if (hits.length > 1) return { exitCode: 128, oid: null, type: null, errorCode: "AMBIGUOUS_PREFIX" };',
        '    if (hits.length === 0) return { exitCode: 1, oid: null, type: null, errorCode: "MISSING_OBJECT" };',
        '    baseObj = hits[0];',
        '  } else {',
        '    return { exitCode: 128, oid: null, type: null, errorCode: "MALFORMED_SPEC" };',
        '  }',
        '',
        '  if (peel === null) {',
        '    return { exitCode: 0, oid: baseObj.oid, type: baseObj.type, errorCode: null };',
        '  }',
        '  if (peel === "tag") {',
        '    if (baseObj.type !== "tag") return { exitCode: 128, oid: null, type: null, errorCode: "TYPE_MISMATCH" };',
        '    return { exitCode: 0, oid: baseObj.oid, type: "tag", errorCode: null };',
        '  }',
        '  let cur = baseObj;',
        '  let depth = 0;',
        '  while (cur.type === "tag") {',
        '    depth += 1;',
        '    if (depth > 32) return { exitCode: 128, oid: null, type: null, errorCode: "TAG_CYCLE" };',
        '    const next = cur.targetOid ? store.getByExactOid(cur.targetOid) : null;',
        '    if (!next) return { exitCode: 1, oid: null, type: null, errorCode: "MISSING_OBJECT" };',
        '    cur = next;',
        '  }',
        '  if (peel !== "any_non_tag" && cur.type !== peel) {',
        '    return { exitCode: 128, oid: null, type: null, errorCode: "TYPE_MISMATCH" };',
        '  }',
        '  return { exitCode: 0, oid: cur.oid, type: cur.type, errorCode: null };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { resolveSpecCore } from './graph.mjs';",
        '',
        'export function revParseResolve(store, spec) {',
        '  return resolveSpecCore(store, spec);',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { resolveSpecCore } from './graph.mjs';",
        '',
        'export function catFileBatchCheck(store, specs = []) {',
        '  let has128 = false;',
        '  let hasMissing = false;',
        '  const lines = specs.map((spec) => {',
        '    const res = resolveSpecCore(store, spec);',
        '    if (res.exitCode === 0) {',
        '      return { spec, status: "ok", oid: res.oid, type: res.type };',
        '    }',
        '    if (res.exitCode === 1) {',
        '      hasMissing = true;',
        '      return { spec, status: "missing", errorCode: "MISSING_OBJECT" };',
        '    }',
        '    has128 = true;',
        '    return { spec, status: "error", errorCode: res.errorCode };',
        '  });',
        '  const exitCode = has128 ? 128 : hasMissing ? 1 : 0;',
        '  return { exitCode, lines };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const s = new mod.ObjectStore();
      const oid = '1111111111111111111111111111111111111111';
      s.putLoose({ oid, type: 'commit' });
      assert.equal(mod.revParseResolve(s, '111111').oid, oid);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const s = new mod.ObjectStore();
          assert.equal(mod.revParseResolve(s, 'ZZZ-NOT-HEX').exitCode, 128);
          assert.equal(mod.revParseResolve(s, 'abc').exitCode, 128);
          const missingValid = mod.revParseResolve(s, 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
          assert.equal(missingValid.exitCode, 1);
          assert.equal(missingValid.errorCode, 'MISSING_OBJECT');
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const s = new mod.ObjectStore();
          const cOid = 'cccccccccccccccccccccccccccccccccccccccc';
          const t1Oid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
          const t2Oid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
          s.putLoose({ oid: cOid, type: 'commit' });
          s.putLoose({ oid: t1Oid, type: 'tag', targetOid: cOid });
          s.putPacked({ oid: t2Oid, type: 'tag', targetOid: t1Oid });
          // Unpeeled returns tag object itself
          assert.equal(mod.revParseResolve(s, t2Oid).type, 'tag');
          // Peeled returns commit
          const peeled = mod.revParseResolve(s, `${t2Oid}^{commit}`);
          assert.equal(peeled.exitCode, 0);
          assert.equal(peeled.oid, cOid);
          assert.equal(mod.revParseResolve(s, `${t2Oid}^{blob}`).exitCode, 128);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Sibling check: catFileBatchCheck must distinguish exitCode 1 vs 128 AND peel tags!
          const s = new mod.ObjectStore();
          const cOid = 'cccccccccccccccccccccccccccccccccccccccc';
          const tOid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
          s.putLoose({ oid: cOid, type: 'commit' });
          s.putLoose({ oid: tOid, type: 'tag', targetOid: cOid });
          const batchMissing = mod.catFileBatchCheck(s, [`${tOid}^{}`, 'ffffffffffffffffffffffffffffffffffffffff']);
          assert.equal(batchMissing.exitCode, 1);
          assert.equal(batchMissing.lines[0].oid, cOid);
          assert.equal(batchMissing.lines[1].status, 'missing');
          const batchMalformed = mod.catFileBatchCheck(s, ['ffffffffffffffffffffffffffffffffffffffff', 'NOT_VALID!!']);
          assert.equal(batchMalformed.exitCode, 128);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const s = new mod.ObjectStore();
          const oid = 'abcd999999999999999999999999999999999999';
          s.putLoose({ oid, type: 'blob' });
          s.putPacked({ oid, type: 'blob' });
          const r = mod.revParseResolve(s, 'abcd99');
          assert.equal(r.exitCode, 0);
          assert.equal(r.oid, oid);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const s = new mod.ObjectStore();
          const oid = '1234567890abcdef1234567890abcdef12345678';
          s.putPacked({ oid, type: 'commit' });
          s.setRef('HEAD', 'ref: refs/heads/main');
          s.setRef('refs/heads/main', oid);
          assert.equal(mod.revParseResolve(s, 'HEAD').oid, oid);
          s.setRef('refs/heads/a', 'ref: refs/heads/b');
          s.setRef('refs/heads/b', 'ref: refs/heads/a');
          assert.equal(mod.revParseResolve(s, 'refs/heads/a').errorCode, 'REF_CYCLE');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): revParseResolve fixed, catFileBatchCheck still returns 128 on missing & doesn't peel!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (auto-peels tags even without ^{} suffix)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'if (peel === null) {\n    return { exitCode: 0, oid: baseObj.oid, type: baseObj.type, errorCode: null };\n  }',
            'if (peel === null) peel = "any_non_tag";',
          ),
        },
        // Mutant 3 (duplicate OID in loose+packed still double-counted as ambiguous)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace(
            'findByHexPrefix(prefix) {',
            'findByHexPrefix(prefix) { return [...this.loose.values(), ...this.packed.values()].filter((o) => o.oid.startsWith(prefix)); } _unused(prefix) {',
          ),
        },
      ];
    },
  }),

  // 9. Caddy / Kubernetes-inspired: Resource/stream slot leak across repeated aborted/reset operations in BOTH
  // `RequestBudgetGuard` AND `ResponseBudgetGuard`, plus parent-route inheritance baseline!
  buildCeBrownfieldTask({
    id: 'ce-caddy-route-budget-guard',
    title: 'HTTP/2 Route Concurrency & Byte Budget Guards With Stream-Reset Release',
    requiredExports: ['RoutePolicyTable', 'RequestBudgetGuard', 'ResponseBudgetGuard'],
    changelogLines: [
      'Added hierarchical route policy inheritance table.',
      'Added request and response concurrency/byte budget guards.',
    ],
    typesDts: [
      'export declare class RoutePolicyTable { constructor(defaults?: object); }',
      'export declare class RequestBudgetGuard { constructor(table: RoutePolicyTable); }',
      'export declare class ResponseBudgetGuard { constructor(table: RoutePolicyTable); }',
    ].join('\n'),
    specMarkdown: `# HTTP/2 Route Concurrency & Byte Budget Guards With Stream-Reset Release Specification

## Overview
\`RoutePolicyTable\` resolves effective route budgets (\`maxConcurrentStreams\`, \`maxRequestBytes\`, \`maxResponseBytes\`) by inheriting unspecified fields from the nearest matching prefix route / root default.
Two sibling middleware guards enforce budgets over streaming HTTP/2 operations:
1. \`RequestBudgetGuard(table)\` — tracks active ingress streams per matched route ID, enforces \`maxConcurrentStreams\` and \`maxRequestBytes\` across chunked reads, and emits \`explain(routePath)\`.
2. \`ResponseBudgetGuard(table)\` — tracks active egress streams per matched route ID, enforces \`maxConcurrentStreams\` and \`maxResponseBytes\` across chunked writes, and emits \`explain(routePath)\`.

Currently, both guards leak active stream slots across repeated operations whenever a stream aborts mid-flight (\`stream.abort("RST_STREAM")\`) or exceeds its byte budget (throwing \`BUDGET_EXCEEDED\` without decrementing \`activeStreams\`!), and closing/aborting the same stream handle twice under race conditions decrements \`activeStreams\` below zero!

## Requirements

### REQ-1: Idempotent Stream Slot Release Across Complete, Abort, and Budget-Exceeded Paths
- In **both** \`RequestBudgetGuard.openStream(routePath)\` AND \`ResponseBudgetGuard.openStream(routePath)\`:
  - Resolve the longest-prefix route entry in \`RoutePolicyTable\` (preserving existing baseline prefix-inheritance rules!).
  - If \`activeStreams\` for that matched route ID is already \`>= policy.maxConcurrentStreams\`, increment \`stats.concurrencyRejections\` and throw \`PolicyError("CONCURRENCY_LIMIT_EXCEEDED")\` without allocating a slot.
  - Otherwise increment \`activeStreams\` by 1 and return a stream handle \`{ routeId, pushChunk(byteLength), complete(), abort(reason) }\`.
  - **Idempotent release**:
    1. Calling \`complete()\` or \`abort(reason)\` releases the stream slot **at most once** (subsequent \`complete()\` or \`abort()\` calls on an already-closed handle MUST be safe no-ops that NEVER decrement \`activeStreams\` a second time!).
    2. If \`pushChunk(byteLength)\` causes accumulated bytes on that stream to exceed \`maxRequestBytes\` (for \`RequestBudgetGuard\`) or \`maxResponseBytes\` (for \`ResponseBudgetGuard\`), the handle MUST **automatically mark itself closed, release its \`activeStreams\` slot immediately, increment \`stats.byteRejections\`**, and throw \`PolicyError("BYTE_BUDGET_EXCEEDED")\`! (Negative or non-finite \`byteLength\` throws \`PolicyError("INVALID_CHUNK_SIZE")\` and also releases the slot if still open).

### REQ-2: Sibling \`ResponseBudgetGuard\` Zero-Leak Parity Across 200+ Repeated Streams
- \`ResponseBudgetGuard\` must enforce the exact same idempotent slot release on \`complete()\`, \`abort()\`, double-abort races, and \`BYTE_BUDGET_EXCEEDED\` chunk overflows as \`RequestBudgetGuard\`, leaving \`activeStreams === 0\` after 200+ mixed passing, aborted, and overflowed streams!

### REQ-3: Subrequest Independent Cloned Budget Context
- \`handle.forkSubrequest(subRoutePath)\` opens a child stream checked against \`subRoutePath\`'s own resolved route policy; aborting or overflowing a child subrequest releases the child's slot without prematurely releasing the parent stream's slot, while aborting/completing the parent stream automatically aborts any still-open forked child subrequests!

### REQ-4: Deterministic \`explain(routePath)\` Provenance Snapshot
- Both \`requestGuard.explain(routePath)\` and \`responseGuard.explain(routePath)\` return \`{ matchedRouteId, effectivePolicy: { maxConcurrentStreams, maxRequestBytes, maxResponseBytes }, inheritedFields: sortedFieldNames[], activeStreams, stats: { concurrencyRejections, byteRejections } }\` where \`inheritedFields\` lists policy fields that were omitted on the matched route and inherited from an ancestor route or table defaults.

### REQ-5: Zero Policy Mutation
- Registering child routes or calling \`explain\` must never mutate caller-supplied policy objects.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export class RoutePolicyTable {',
      '  constructor(defaults = { maxConcurrentStreams: 8, maxRequestBytes: 1024, maxResponseBytes: 2048 }) {',
      '    this.defaults = { ...defaults };',
      '    this.routes = [];',
      '  }',
      '  addRoute(id, prefix, overrides = {}) {',
      '    this.routes.push({ id, prefix, overrides: { ...overrides } });',
      '  }',
      '  resolve(routePath) {',
      '    const chain = this.routes',
      '      .filter((r) => routePath === r.prefix || routePath.startsWith(r.prefix.endsWith("/") ? r.prefix : `${r.prefix}/`) || r.prefix === "/")',
      '      .sort((a, b) => a.prefix.length - b.prefix.length);',
      '    const effective = { ...this.defaults };',
      '    for (const r of chain) Object.assign(effective, r.overrides);',
      '    const matched = chain.at(-1) || { id: "default", prefix: "/", overrides: {} };',
      '    const inheritedFields = ["maxConcurrentStreams", "maxRequestBytes", "maxResponseBytes"]',
      '      .filter((k) => !Object.hasOwn(matched.overrides, k))',
      '      .sort();',
      '    return { matchedRouteId: matched.id, effectivePolicy: effective, inheritedFields };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Request budget guard (BUG: leaks slot on abort/overflow and double-decrements on duplicate close!)',
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class RequestBudgetGuard {',
      '  constructor(table) {',
      '    this.table = table;',
      '    this.activeByRoute = new Map();',
      '    this.statsByRoute = new Map();',
      '  }',
      '  openStream(routePath) {',
      '    const { matchedRouteId, effectivePolicy } = this.table.resolve(routePath);',
      '    const cur = this.activeByRoute.get(matchedRouteId) ?? 0;',
      '    const st = this.statsByRoute.get(matchedRouteId) ?? { concurrencyRejections: 0, byteRejections: 0 };',
      '    this.statsByRoute.set(matchedRouteId, st);',
      '    if (cur >= effectivePolicy.maxConcurrentStreams) {',
      '      st.concurrencyRejections += 1;',
      '      throw new PolicyError("CONCURRENCY_LIMIT_EXCEEDED", "Too many streams");',
      '    }',
      '    this.activeByRoute.set(matchedRouteId, cur + 1);',
      '    let bytes = 0;',
      '    return {',
      '      routeId: matchedRouteId,',
      '      pushChunk: (n) => {',
      '        bytes += n;',
      '        if (bytes > effectivePolicy.maxRequestBytes) {',
      '          st.byteRejections += 1;',
      '          throw new PolicyError("BYTE_BUDGET_EXCEEDED", "Request byte budget exceeded");',
      '        }',
      '      },',
      '      complete: () => {',
      '        this.activeByRoute.set(matchedRouteId, (this.activeByRoute.get(matchedRouteId) ?? 0) - 1);',
      '      },',
      '      abort: () => {},',
      '    };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling Response budget guard (BUG: identical slot leak on abort/overflow & double-close underflow!)',
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class ResponseBudgetGuard {',
      '  constructor(table) {',
      '    this.table = table;',
      '    this.activeByRoute = new Map();',
      '    this.statsByRoute = new Map();',
      '  }',
      '  openStream(routePath) {',
      '    const { matchedRouteId, effectivePolicy } = this.table.resolve(routePath);',
      '    const cur = this.activeByRoute.get(matchedRouteId) ?? 0;',
      '    const st = this.statsByRoute.get(matchedRouteId) ?? { concurrencyRejections: 0, byteRejections: 0 };',
      '    this.statsByRoute.set(matchedRouteId, st);',
      '    if (cur >= effectivePolicy.maxConcurrentStreams) {',
      '      st.concurrencyRejections += 1;',
      '      throw new PolicyError("CONCURRENCY_LIMIT_EXCEEDED", "Too many response streams");',
      '    }',
      '    this.activeByRoute.set(matchedRouteId, cur + 1);',
      '    let bytes = 0;',
      '    return {',
      '      routeId: matchedRouteId,',
      '      pushChunk: (n) => {',
      '        bytes += n;',
      '        if (bytes > effectivePolicy.maxResponseBytes) {',
      '          st.byteRejections += 1;',
      '          throw new PolicyError("BYTE_BUDGET_EXCEEDED", "Response byte budget exceeded");',
      '        }',
      '      },',
      '      complete: () => {',
      '        this.activeByRoute.set(matchedRouteId, (this.activeByRoute.get(matchedRouteId) ?? 0) - 1);',
      '      },',
      '      abort: () => {},',
      '    };',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "export { RoutePolicyTable } from './graph.mjs';",
      "export { RequestBudgetGuard } from './primary.mjs';",
      "export { ResponseBudgetGuard } from './secondary.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { RoutePolicyTable } from '../src/index.mjs';",
      '',
      "test('child prefix route inherits unspecified byte budgets from ancestor route', () => {",
      '  const table = new RoutePolicyTable({ maxConcurrentStreams: 10, maxRequestBytes: 1000, maxResponseBytes: 4000 });',
      '  table.addRoute("api", "/api", { maxRequestBytes: 500 });',
      '  table.addRoute("upload", "/api/upload", { maxConcurrentStreams: 2 });',
      '  const res = table.resolve("/api/upload/avatar");',
      '  assert.equal(res.matchedRouteId, "upload");',
      '  assert.deepEqual(res.effectivePolicy, {',
      '    maxConcurrentStreams: 2,',
      '    maxRequestBytes: 500,',
      '    maxResponseBytes: 4000,',
      '  });',
      '  assert.deepEqual(res.inheritedFields, ["maxRequestBytes", "maxResponseBytes"]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function createBudgetGuardClass(limitField) {',
        '  return class BudgetGuard {',
        '    constructor(table) {',
        '      this.table = table;',
        '      this.activeByRoute = new Map();',
        '      this.statsByRoute = new Map();',
        '    }',
        '    ensureStats(routeId) {',
        '      let st = this.statsByRoute.get(routeId);',
        '      if (!st) {',
        '        st = { concurrencyRejections: 0, byteRejections: 0 };',
        '        this.statsByRoute.set(routeId, st);',
        '      }',
        '      return st;',
        '    }',
        '    openStream(routePath) {',
        '      const { matchedRouteId, effectivePolicy } = this.table.resolve(routePath);',
        '      const cur = this.activeByRoute.get(matchedRouteId) ?? 0;',
        '      const st = this.ensureStats(matchedRouteId);',
        '      if (cur >= effectivePolicy.maxConcurrentStreams) {',
        '        st.concurrencyRejections += 1;',
        '        throw new PolicyError("CONCURRENCY_LIMIT_EXCEEDED", `Concurrency limit reached on ${matchedRouteId}`);',
        '      }',
        '      this.activeByRoute.set(matchedRouteId, cur + 1);',
        '      let bytes = 0;',
        '      let closed = false;',
        '      const children = [];',
        '      const releaseOnce = () => {',
        '        if (closed) return;',
        '        closed = true;',
        '        for (const child of children) child.abort("parent_closed");',
        '        const now = this.activeByRoute.get(matchedRouteId) ?? 0;',
        '        this.activeByRoute.set(matchedRouteId, Math.max(0, now - 1));',
        '      };',
        '      return {',
        '        routeId: matchedRouteId,',
        '        pushChunk: (n) => {',
        '          if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {',
        '            releaseOnce();',
        '            throw new PolicyError("INVALID_CHUNK_SIZE", "Chunk size must be non-negative finite number");',
        '          }',
        '          if (closed) throw new PolicyError("STREAM_CLOSED", "Stream already closed");',
        '          bytes += n;',
        '          if (bytes > effectivePolicy[limitField]) {',
        '            st.byteRejections += 1;',
        '            releaseOnce();',
        '            throw new PolicyError("BYTE_BUDGET_EXCEEDED", `Exceeded ${limitField} on ${matchedRouteId}`);',
        '          }',
        '        },',
        '        forkSubrequest: (subRoutePath) => {',
        '          const child = this.openStream(subRoutePath);',
        '          children.push(child);',
        '          return child;',
        '        },',
        '        complete: () => releaseOnce(),',
        '        abort: () => releaseOnce(),',
        '      };',
        '    }',
        '    explain(routePath) {',
        '      const { matchedRouteId, effectivePolicy, inheritedFields } = this.table.resolve(routePath);',
        '      const st = this.ensureStats(matchedRouteId);',
        '      return {',
        '        matchedRouteId,',
        '        effectivePolicy: { ...effectivePolicy },',
        '        inheritedFields: [...inheritedFields],',
        '        activeStreams: this.activeByRoute.get(matchedRouteId) ?? 0,',
        '        stats: { ...st },',
        '      };',
        '    }',
        '  };',
        '}',
        '',
        'export const RequestBudgetGuard = createBudgetGuardClass("maxRequestBytes");',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { createBudgetGuardClass } from './primary.mjs';",
        '',
        'export const ResponseBudgetGuard = createBudgetGuardClass("maxResponseBytes");',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const t = new mod.RoutePolicyTable({ maxConcurrentStreams: 2, maxRequestBytes: 100, maxResponseBytes: 200 });
      const g = new mod.RequestBudgetGuard(t);
      const s = g.openStream('/x');
      s.pushChunk(50);
      s.complete();
      assert.equal(g.explain('/x').activeStreams, 0);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const t = new mod.RoutePolicyTable({ maxConcurrentStreams: 2, maxRequestBytes: 100, maxResponseBytes: 200 });
          const g = new mod.RequestBudgetGuard(t);
          for (let i = 0; i < 100; i += 1) {
            const s = g.openStream('/api');
            if (i % 2 === 0) {
              s.abort('RST_STREAM');
              s.abort('RST_STREAM'); // duplicate abort must NOT underflow!
            } else {
              assert.throws(() => s.pushChunk(250), (e) => e.code === 'BYTE_BUDGET_EXCEEDED');
              s.complete(); // post-overflow complete must NOT underflow!
            }
          }
          assert.equal(g.explain('/api').activeStreams, 0);
          assert.equal(g.explain('/api').stats.byteRejections, 50);
          const sA = g.openStream('/api');
          const sB = g.openStream('/api');
          sA.abort('RST_STREAM');
          sA.abort('RST_STREAM'); // duplicate abort must NOT steal sB's active slot!
          assert.equal(g.explain('/api').activeStreams, 1);
          sB.complete();
          assert.equal(g.explain('/api').activeStreams, 0);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Sibling check: ResponseBudgetGuard must ALSO release slots across 200 repeated abort/overflow streams without underflow!
          const t = new mod.RoutePolicyTable({ maxConcurrentStreams: 3, maxRequestBytes: 100, maxResponseBytes: 80 });
          const rg = new mod.ResponseBudgetGuard(t);
          for (let i = 0; i < 200; i += 1) {
            const s = rg.openStream('/stream');
            if (i % 3 === 0) {
              s.abort('client_cancel');
              s.complete();
            } else if (i % 3 === 1) {
              assert.throws(() => s.pushChunk(90), (e) => e.code === 'BYTE_BUDGET_EXCEEDED');
            } else {
              s.pushChunk(40);
              s.complete();
            }
          }
          assert.equal(rg.explain('/stream').activeStreams, 0);
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const t = new mod.RoutePolicyTable({ maxConcurrentStreams: 2, maxRequestBytes: 100, maxResponseBytes: 100 });
          t.addRoute('sub', '/sub', { maxConcurrentStreams: 1 });
          const g = new mod.RequestBudgetGuard(t);
          const parent = g.openStream('/main');
          const child = parent.forkSubrequest('/sub/1');
          assert.equal(g.explain('/sub/1').activeStreams, 1);
          parent.abort('cancel_tree');
          assert.equal(g.explain('/sub/1').activeStreams, 0);
          assert.equal(g.explain('/main').activeStreams, 0);
          void child;
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const t = new mod.RoutePolicyTable({ maxConcurrentStreams: 4, maxRequestBytes: 100, maxResponseBytes: 300 });
          t.addRoute('r1', '/v1', { maxResponseBytes: 500 });
          const rg = new mod.ResponseBudgetGuard(t);
          const exp = rg.explain('/v1/items');
          assert.equal(exp.matchedRouteId, 'r1');
          assert.deepEqual(exp.inheritedFields, ['maxConcurrentStreams', 'maxRequestBytes']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const overrides = { maxConcurrentStreams: 2 };
          const t = new mod.RoutePolicyTable();
          t.addRoute('r1', '/r1', overrides);
          const g = new mod.RequestBudgetGuard(t);
          const exp = g.explain('/r1');
          exp.effectivePolicy.maxConcurrentStreams = 999;
          assert.equal(overrides.maxConcurrentStreams, 2);
          assert.equal(g.explain('/r1').effectivePolicy.maxConcurrentStreams, 2);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): RequestBudgetGuard fixed, ResponseBudgetGuard still leaks on abort/overflow!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (duplicate abort/complete underflows activeStreams below 0)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace('if (closed) return;', ''),
        },
        // Mutant 3 (parent close forgets to close forked child subrequests)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'for (const child of children) child.abort("parent_closed");',
            '',
          ),
        },
      ];
    },
  }),

  // 10. Conan-inspired: Canonical package alias & channel/arch normalization traced consistently across BOTH
  // `resolveDependencyGraph` AND `serializeLockfileBundle`, plus rejecting dangling alias targets while preserving
  // exact `#revision` pins (`tests/baseline.test.mjs`!)
  buildCeBrownfieldTask({
    id: 'ce-conan-lockfile-alias-consumer',
    title: 'Package Alias Normalization Across Dependency Graph Resolver & Lockfile Serializer',
    requiredExports: ['PackageCatalog', 'resolveDependencyGraph', 'serializeLockfileBundle'],
    changelogLines: [
      'Added PackageCatalog with exact `#rev` pinned recipe lookup and alias mappings.',
      'Added dependency graph resolver and lockfile bundle serializer.',
    ],
    typesDts: [
      'export declare class PackageCatalog { constructor(); }',
      'export declare function resolveDependencyGraph(catalog: PackageCatalog, rootRequires: string[], opts?: { arch?: string }): object;',
      'export declare function serializeLockfileBundle(catalog: PackageCatalog, resolvedGraph: object): object;',
    ].join('\n'),
    specMarkdown: `# Package Alias Normalization Across Dependency Graph Resolver & Lockfile Serializer Specification

## Overview
\`PackageCatalog\` stores concrete package recipes keyed by canonical coordinate \`name/version@channel#revision\` (optional \`arch\` variant) alongside **alias declarations** (\`catalog.addAlias("zlib/latest@stable", "zlib/1.3.1@stable")\`).

Two sibling consumers process package references:
1. \`resolveDependencyGraph(catalog, rootRequires, { arch = "x86_64" })\` — expands transitive requirements into resolved concrete nodes and edges.
2. \`serializeLockfileBundle(catalog, rootRequires, { arch = "x86_64" })\` — produces a deterministic lockfile JSON bundle \`{ nodes, requiresMap, aliasesApplied }\` for downstream consumers.

Currently:
- Package names and channels are compared case-sensitively without lowercasing canonical coordinates (so \`Zlib/1.3.1@Stable\` fails to match \`zlib/1.3.1@stable\`), while explicit \`#revision\` hashes ARE case-sensitive lowercase hex/alphanumeric pins that must be preserved verbatim!
- Alias chains (\`aliasA -> aliasB -> concrete\`) are expanded only 1 hop in \`resolveDependencyGraph\` and are NOT normalized at all in \`serializeLockfileBundle\` (leaving unexpanded alias strings in \`requiresMap\` edges and failing to detect dangling or cyclic aliases!).

## Requirements

### REQ-1: Case-Normalized Package/Channel Coordinates With Exact Revision Preservation
- Canonical coordinate format: \`<name>/<version>@<channel>\` with optional \`#<revision>\` (default \`channel\` when \`@<channel>\` is omitted is \`"stable"\`):
  - \`name\` and \`channel\` MUST be normalized to lowercase trimmed strings (\`"OpenSSL/3.2.0@Stable#RevA1"\` -> \`name: "openssl"\`, \`version: "3.2.0"\`, \`channel: "stable"\`, \`revision: "RevA1"\` — preserving \`revision\` case verbatim, matching existing baseline pinned-revision tests!).
  - Malformed reference syntax (missing \`"/"\` or empty \`name\` / \`version\`, or empty \`#\` revision) throws \`PolicyError("INVALID_PACKAGE_REF")\`.

### REQ-2: Multi-Hop Alias Resolution, Cycle Detection & Dangling Target Refusal
- \`catalog.resolveAliasChain(refString)\` (used by **both** \`resolveDependencyGraph\` and \`serializeLockfileBundle\`):
  - Follows chained aliases (\`a -> b -> c\`, normalizing \`name\` and \`channel\`) up to depth 16; if an alias cycle exists, throws \`PolicyError("ALIAS_CYCLE")\`.
  - If an alias points to a target package/version/channel that does NOT exist in \`catalog\` recipes, throws \`PolicyError("DANGLING_ALIAS_TARGET")\`!
  - If a non-alias requirement references a missing package or a pinned \`#revision\` that does not match the registered recipe's revision, throws \`PolicyError("PACKAGE_NOT_FOUND")\`.

### REQ-3: Architecture-Scoped Transitive Resolution & Conflict Detection
- Each registered recipe \`catalog.addRecipe({ name, version, channel = "stable", revision = "r0", arch = null, requires = [] })\` matches any \`arch\` when \`recipe.arch === null\`, or only \`opts.arch\` when \`recipe.arch\` is set (preferring an exact \`arch\` recipe over \`arch: null\` fallback when both exist for the same \`name/version@channel\`).
- If transitive dependencies resolve **two different concrete versions** for the same canonical \`name\` within one graph (e.g. \`zlib/1.2.13@stable\` and \`zlib/1.3.1@stable\`), \`resolveDependencyGraph\` MUST throw \`PolicyError("VERSION_CONFLICT")\`.

### REQ-4: Sibling \`serializeLockfileBundle\` Downstream Consumer Normalization
- \`serializeLockfileBundle(catalog, rootRequires, opts)\` must apply the **exact same** canonical coordinate normalization, multi-hop alias chain expansion, dangling/cycle refusal, and arch selection as \`resolveDependencyGraph\`, AND rewrite every outgoing edge in \`requiresMap[canonicalNodeId]\` to the **resolved canonical concrete node ID** (\`name/version@channel#revision\`) — NEVER leaving raw unexpanded alias names or unnormalized uppercase coordinates in \`requiresMap\`!
- Returns \`{ nodes: sortedCanonicalNodeIds[], requiresMap: Record<canonicalNodeId, sortedCanonicalTargetIds[]>, aliasesApplied: Record<normalizedAliasBase, canonicalNodeId> }\`.

### REQ-5: Zero Catalog or Input Mutation
- Neither \`resolveDependencyGraph\` nor \`serializeLockfileBundle\` may mutate \`rootRequires\` or registered recipe objects.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreGraph: [
      'export class PackageCatalog {',
      '  constructor() {',
      '    this.recipes = [];',
      '    this.aliases = new Map();',
      '  }',
      '  addRecipe(rec) {',
      '    this.recipes.push({ channel: "stable", revision: "r0", arch: null, requires: [], ...rec });',
      '  }',
      '  addAlias(fromRef, toRef) {',
      '    this.aliases.set(fromRef, toRef);',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      '// Dependency graph resolver (BUG: 1-hop case-sensitive alias & no version conflict check!)',
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export function resolveDependencyGraph(catalog, rootRequires = [], { arch = "x86_64" } = {}) {',
      '  const nodes = new Map();',
      '  const queue = [...rootRequires];',
      '  while (queue.length > 0) {',
      '    const raw = queue.shift();',
      '    const ref = catalog.aliases.get(raw) ?? raw;',
      '    const [nv, rest = "stable"] = ref.split("@");',
      '    const [channel, pinRev] = rest.split("#");',
      '    const [name, version] = nv.split("/");',
      '    const hit = catalog.recipes.find(',
      '      (r) => r.name === name && r.version === version && r.channel === channel && (!pinRev || r.revision === pinRev) && (!r.arch || r.arch === arch),',
      '    );',
      '    if (!hit) throw new PolicyError("PACKAGE_NOT_FOUND", `Missing ${ref}`);',
      '    const id = `${hit.name}/${hit.version}@${hit.channel}#${hit.revision}`;',
      '    if (!nodes.has(id)) {',
      '      nodes.set(id, hit);',
      '      queue.push(...hit.requires);',
      '    }',
      '  }',
      '  return { nodes: [...nodes.keys()].sort() };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      '// Sibling lockfile serializer (BUG: leaves raw unnormalized alias strings in requiresMap!)',
      "import { resolveDependencyGraph } from './primary.mjs';",
      '',
      'export function serializeLockfileBundle(catalog, rootRequires = [], opts = {}) {',
      '  const resolved = resolveDependencyGraph(catalog, rootRequires, opts);',
      '  const requiresMap = {};',
      '  for (const id of resolved.nodes) {',
      '    const [nv, rest] = id.split("@");',
      '    const [channel, rev] = rest.split("#");',
      '    const [name, version] = nv.split("/");',
      '    const rec = catalog.recipes.find((r) => r.name === name && r.version === version && r.channel === channel && r.revision === rev);',
      '    requiresMap[id] = [...(rec?.requires || [])];',
      '  }',
      '  return { nodes: resolved.nodes, requiresMap, aliasesApplied: {} };',
      '}',
    ].join('\n') + '\n',
    headCoreSession: [
      "export { PackageCatalog } from './graph.mjs';",
      "export { resolveDependencyGraph } from './primary.mjs';",
      "export { serializeLockfileBundle } from './secondary.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { PackageCatalog, resolveDependencyGraph } from '../src/index.mjs';",
      '',
      "test('exact case-sensitive #revision pin matches exact revision and rejects mismatched revision case', () => {",
      '  const cat = new PackageCatalog();',
      '  cat.addRecipe({ name: "fmt", version: "10.2.1", channel: "stable", revision: "RevAbC9" });',
      '  const ok = resolveDependencyGraph(cat, ["fmt/10.2.1@stable#RevAbC9"]);',
      '  assert.deepEqual(ok.nodes, ["fmt/10.2.1@stable#RevAbC9"]);',
      '  assert.throws(',
      '    () => resolveDependencyGraph(cat, ["fmt/10.2.1@stable#revabc9"]),',
      '    (err) => err.code === "PACKAGE_NOT_FOUND",',
      '  );',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/graph.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function parsePackageCoordinate(raw) {',
        '  if (typeof raw !== "string" || !raw.trim()) {',
        '    throw new PolicyError("INVALID_PACKAGE_REF", "Package reference must be non-empty string");',
        '  }',
        '  const s = raw.trim();',
        '  let main = s;',
        '  let revision = null;',
        '  if (s.includes("#")) {',
        '    const parts = s.split("#");',
        '    if (parts.length !== 2 || !parts[1].trim()) {',
        '      throw new PolicyError("INVALID_PACKAGE_REF", `Malformed revision in ${raw}`);',
        '    }',
        '    main = parts[0];',
        '    revision = parts[1].trim();',
        '  }',
        '  let nv = main;',
        '  let channel = "stable";',
        '  if (main.includes("@")) {',
        '    const parts = main.split("@");',
        '    if (parts.length !== 2 || !parts[1].trim()) {',
        '      throw new PolicyError("INVALID_PACKAGE_REF", `Malformed channel in ${raw}`);',
        '    }',
        '    nv = parts[0];',
        '    channel = parts[1].trim().toLowerCase();',
        '  }',
        '  const slashParts = nv.split("/");',
        '  if (slashParts.length !== 2 || !slashParts[0].trim() || !slashParts[1].trim()) {',
        '    throw new PolicyError("INVALID_PACKAGE_REF", `Malformed name/version in ${raw}`);',
        '  }',
        '  const name = slashParts[0].trim().toLowerCase();',
        '  const version = slashParts[1].trim();',
        '  return {',
        '    name,',
        '    version,',
        '    channel,',
        '    revision,',
        '    baseKey: `${name}/${version}@${channel}`,',
        '  };',
        '}',
        '',
        'export class PackageCatalog {',
        '  constructor() {',
        '    this.recipes = [];',
        '    this.aliases = new Map();',
        '  }',
        '  addRecipe(rec) {',
        '    this.recipes.push({',
        '      ...rec,',
        '      name: String(rec.name).trim().toLowerCase(),',
        '      version: String(rec.version).trim(),',
        '      channel: String(rec.channel ?? "stable").trim().toLowerCase(),',
        '      revision: String(rec.revision ?? "r0").trim(),',
        '      arch: rec.arch ?? null,',
        '      requires: [...(rec.requires || [])],',
        '    });',
        '  }',
        '  addAlias(fromRef, toRef) {',
        '    const parsedFrom = parsePackageCoordinate(fromRef);',
        '    parsePackageCoordinate(toRef);',
        '    this.aliases.set(parsedFrom.baseKey, toRef);',
        '  }',
        '  selectRecipe(coord, arch) {',
        '    const candidates = this.recipes.filter(',
        '      (r) =>',
        '        r.name === coord.name &&',
        '        r.version === coord.version &&',
        '        r.channel === coord.channel &&',
        '        (!coord.revision || r.revision === coord.revision),',
        '    );',
        '    const exactArch = candidates.find((r) => r.arch === arch);',
        '    if (exactArch) return exactArch;',
        '    return candidates.find((r) => r.arch === null) ?? null;',
        '  }',
        '  resolveAliasChain(rawRef, arch = "x86_64") {',
        '    let coord = parsePackageCoordinate(rawRef);',
        '    const initialBase = coord.baseKey;',
        '    const visited = new Set();',
        '    let usedAlias = false;',
        '    let depth = 0;',
        '    while (this.aliases.has(coord.baseKey)) {',
        '      if (visited.has(coord.baseKey) || depth >= 16) {',
        '        throw new PolicyError("ALIAS_CYCLE", `Alias cycle at ${coord.baseKey}`);',
        '      }',
        '      visited.add(coord.baseKey);',
        '      usedAlias = true;',
        '      depth += 1;',
        '      const nextTarget = parsePackageCoordinate(this.aliases.get(coord.baseKey));',
        '      coord = {',
        '        ...nextTarget,',
        '        revision: coord.revision ?? nextTarget.revision,',
        '      };',
        '    }',
        '    const recipe = this.selectRecipe(coord, arch);',
        '    if (!recipe) {',
        '      if (usedAlias) {',
        '        throw new PolicyError("DANGLING_ALIAS_TARGET", `Alias ${initialBase} targets missing ${coord.baseKey}`);',
        '      }',
        '      throw new PolicyError("PACKAGE_NOT_FOUND", `Missing package ${rawRef}`);',
        '    }',
        '    const canonicalId = `${recipe.name}/${recipe.version}@${recipe.channel}#${recipe.revision}`;',
        '    return { recipe, canonicalId, usedAlias, initialBase };',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function resolveDependencyGraph(catalog, rootRequires = [], { arch = "x86_64" } = {}) {',
        '  for (const aliasKey of catalog.aliases.keys()) {',
        '    catalog.resolveAliasChain(aliasKey, arch);',
        '  }',
        '  const byName = new Map();',
        '  const nodes = new Map();',
        '  const edges = new Map();',
        '  const aliasesApplied = {};',
        '  const queue = [...rootRequires];',
        '  while (queue.length > 0) {',
        '    const raw = queue.shift();',
        '    const { recipe, canonicalId, usedAlias, initialBase } = catalog.resolveAliasChain(raw, arch);',
        '    if (usedAlias) aliasesApplied[initialBase] = canonicalId;',
        '    const prevId = byName.get(recipe.name);',
        '    if (prevId && prevId !== canonicalId) {',
        '      throw new PolicyError("VERSION_CONFLICT", `Conflicting versions for ${recipe.name}: ${prevId} vs ${canonicalId}`);',
        '    }',
        '    byName.set(recipe.name, canonicalId);',
        '    if (!nodes.has(canonicalId)) {',
        '      nodes.set(canonicalId, recipe);',
        '      const childIds = [];',
        '      for (const childRaw of recipe.requires) {',
        '        const childRes = catalog.resolveAliasChain(childRaw, arch);',
        '        if (childRes.usedAlias) aliasesApplied[childRes.initialBase] = childRes.canonicalId;',
        '        childIds.push(childRes.canonicalId);',
        '        queue.push(childRaw);',
        '      }',
        '      edges.set(canonicalId, [...new Set(childIds)].sort());',
        '    }',
        '  }',
        '  const sortedNodes = [...nodes.keys()].sort();',
        '  const requiresMap = {};',
        '  for (const id of sortedNodes) {',
        '    requiresMap[id] = edges.get(id) ?? [];',
        '  }',
        '  return { nodes: sortedNodes, requiresMap, aliasesApplied };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { resolveDependencyGraph } from './primary.mjs';",
        '',
        'export function serializeLockfileBundle(catalog, rootRequires = [], opts = {}) {',
        '  const resolved = resolveDependencyGraph(catalog, rootRequires, opts);',
        '  return {',
        '    nodes: [...resolved.nodes],',
        '    requiresMap: structuredClone(resolved.requiresMap),',
        '    aliasesApplied: { ...resolved.aliasesApplied },',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const cat = new mod.PackageCatalog();
      cat.addRecipe({ name: 'zlib', version: '1.3.1', revision: 'r1' });
      cat.addAlias('zlib/latest@stable', 'zlib/1.3.1@stable');
      const g = mod.resolveDependencyGraph(cat, ['zlib/latest@stable']);
      assert.deepEqual(g.nodes, ['zlib/1.3.1@stable#r1']);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const cat = new mod.PackageCatalog();
          cat.addRecipe({ name: 'OpenSSL', version: '3.2.0', channel: 'Stable', revision: 'PinCase7' });
          const g = mod.resolveDependencyGraph(cat, ['openssl/3.2.0#PinCase7']);
          assert.deepEqual(g.nodes, ['openssl/3.2.0@stable#PinCase7']);
          assert.throws(() => mod.resolveDependencyGraph(cat, ['bad_ref_no_slash']), (e) => e.code === 'INVALID_PACKAGE_REF');
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const cat = new mod.PackageCatalog();
          cat.addRecipe({ name: 'zlib', version: '1.3.1', revision: 'r9' });
          cat.addAlias('zlib/default@stable', 'zlib/latest@stable');
          cat.addAlias('zlib/latest@stable', 'zlib/1.3.1@stable');
          assert.deepEqual(mod.resolveDependencyGraph(cat, ['ZLIB/default']).nodes, ['zlib/1.3.1@stable#r9']);

          const badCat = new mod.PackageCatalog();
          badCat.addAlias('foo/latest@stable', 'foo/9.9.9@stable');
          assert.throws(() => mod.resolveDependencyGraph(badCat, ['foo/latest@stable']), (e) => e.code === 'DANGLING_ALIAS_TARGET');
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          const cat = new mod.PackageCatalog();
          cat.addRecipe({ name: 'liba', version: '1.0', revision: 'gen', arch: null });
          cat.addRecipe({ name: 'liba', version: '1.0', revision: 'arm', arch: 'arm64' });
          assert.deepEqual(mod.resolveDependencyGraph(cat, ['liba/1.0'], { arch: 'arm64' }).nodes, ['liba/1.0@stable#arm']);

          cat.addRecipe({ name: 'app1', version: '1.0', requires: ['zlib/1.2@stable'] });
          cat.addRecipe({ name: 'app2', version: '1.0', requires: ['zlib/1.3@stable'] });
          cat.addRecipe({ name: 'zlib', version: '1.2', revision: 'r1' });
          cat.addRecipe({ name: 'zlib', version: '1.3', revision: 'r2' });
          assert.throws(() => mod.resolveDependencyGraph(cat, ['app1/1.0', 'app2/1.0']), (e) => e.code === 'VERSION_CONFLICT');
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          // Sibling check: serializeLockfileBundle must normalize requiresMap edges to canonical resolved node IDs!
          const cat = new mod.PackageCatalog();
          cat.addRecipe({ name: 'zlib', version: '1.3.1', revision: 'zrev' });
          cat.addAlias('zlib/latest@stable', 'zlib/1.3.1@stable');
          cat.addRecipe({ name: 'curl', version: '8.5.0', revision: 'crev', requires: ['ZLIB/latest@Stable'] });
          const bundle = mod.serializeLockfileBundle(cat, ['Curl/8.5.0']);
          assert.deepEqual(bundle.requiresMap['curl/8.5.0@stable#crev'], ['zlib/1.3.1@stable#zrev']);
          assert.equal(bundle.aliasesApplied['zlib/latest@stable'], 'zlib/1.3.1@stable#zrev');
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const cat = new mod.PackageCatalog();
          cat.addRecipe({ name: 'a', version: '1.0' });
          const reqs = ['A/1.0'];
          mod.serializeLockfileBundle(cat, reqs);
          assert.deepEqual(reqs, ['A/1.0']);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (sibling missed): resolver expands aliases, lockfile serializer still emits raw unexpanded requires!
        { ...ref, 'src/core/secondary.mjs': this.files['src/core/secondary.mjs'] },
        // Mutant 2 (dangling alias reported as PACKAGE_NOT_FOUND or ignored)
        {
          ...ref,
          'src/core/graph.mjs': ref['src/core/graph.mjs'].replace('DANGLING_ALIAS_TARGET', 'PACKAGE_NOT_FOUND'),
        },
        // Mutant 3 (version conflict check omitted)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'if (prevId && prevId !== canonicalId) {\n      throw new PolicyError("VERSION_CONFLICT", `Conflicting versions for ${recipe.name}: ${prevId} vs ${canonicalId}`);\n    }',
            '',
          ),
        },
      ];
    },
  }),
];
