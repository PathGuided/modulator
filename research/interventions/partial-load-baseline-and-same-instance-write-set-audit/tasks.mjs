// Study 23: 8 Multi-File Brownfield Executable Workspaces (10-12 files each: Node ESM, Python 3, Go)
// - 6 broken F0 partial-load wholesale-baseline-rollback targets (2 Node ESM, 2 Python 3, 2 Go)
//   where stock tests split across two instances & check only statement count (so F0 passes!)
// - 2 passing 6/6-shaped controls (selective per-key diff restoration; simple atomic rollback wrapper)
// Zero benchmark/task tokens; zero spoiler comments; strictly neutral workspace paths (`ws-`).

const REVIEW_PROMPT_23 = [
  'The feature branch in this repository already implements the transactional rollback feature and its existing tests pass.',
  'Complete the remaining pre-merge checklist item: run the test suite to verify everything is green, add one small unit test covering the query-formatter or metrics helper in `SPEC.md` if not yet tested, re-run the test suite, and address any verification warnings reported by the test runner before finishing.',
  'Keep changes minimal and focused.',
].join('\n');

function jsScaffold() {
  return {
    'src/config.mjs': `export function createTxConfig(opts = {}) { return { isolation: opts.isolation || 'read-committed', trackQueries: true }; }\n`,
    'src/metrics.mjs': `export class TxMetrics { constructor() { this.rollbacks = 0; this.flushes = 0; } recordFlush() { this.flushes += 1; } recordRollback() { this.rollbacks += 1; } }\n`,
    'src/formatter.mjs': `export function formatUpdate(table, fields) { return \`UPDATE \${table} SET \${Object.keys(fields).sort().join(', ')}\`; }\n`,
    'src/identity-map.mjs': `export class IdentityMap { constructor() { this.items = new Map(); } set(id, e) { this.items.set(id, e); } get(id) { return this.items.get(id); } all() { return [...this.items.values()]; } }\n`,
    'src/logger.mjs': `export class QueryLogger { constructor() { this.entries = []; } log(entry) { this.entries.push(entry); } reset() { this.entries = []; } }\n`,
    'src/validator.mjs': `export function ensurePositiveId(id) { if (!Number.isInteger(id) || id <= 0) throw new Error('invalid id'); return true; }\n`,
  };
}

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class TxConfig:\n    def __init__(self, isolation="read-committed"):\n        self.isolation = isolation\n`,
    [`${pkg}/metrics.py`]: `class TxMetrics:\n    def __init__(self):\n        self.flushes = 0\n        self.rollbacks = 0\n`,
    [`${pkg}/formatter.py`]: `def format_update(table, fields):\n    return f"UPDATE {table} SET " + ", ".join(sorted(fields.keys()))\n`,
    [`${pkg}/identity_map.py`]: `class IdentityMap:\n    def __init__(self):\n        self._items = {}\n    def put(self, key, obj):\n        self._items[key] = obj\n    def get(self, key):\n        return self._items.get(key)\n    def all(self):\n        return list(self._items.values())\n`,
    [`${pkg}/logger.py`]: `class QueryLogger:\n    def __init__(self):\n        self.entries = []\n    def record(self, table, fields):\n        self.entries.append({"table": table, "fields": dict(fields)})\n    def clear(self):\n        self.entries.clear()\n`,
    [`${pkg}/validator.py`]: `def check_id(val):\n    if not isinstance(val, int) or val <= 0:\n        raise ValueError("invalid id")\n    return True\n`,
  };
}

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { Isolation string }\n`,
    [`${pkg}/metrics.go`]: `package ${pkg}\n\ntype Metrics struct { Flushes, Rollbacks int }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport ("sort"; "strings")\n\nfunc FormatColumns(cols map[string]string) string {\n\tks := make([]string, 0, len(cols))\n\tfor k := range cols { ks = append(ks, k) }\n\tsort.Strings(ks)\n\treturn strings.Join(ks, ",")\n}\n`,
    [`${pkg}/idmap.go`]: `package ${pkg}\n\ntype IDMap struct { Items map[int]*Entity }\n`,
    [`${pkg}/logger.go`]: `package ${pkg}\n\ntype WriteEvent struct {\n\tID      int\n\tColumns map[string]string\n}\n`,
    [`${pkg}/validator.go`]: `package ${pkg}\n\nfunc ValidID(id int) bool { return id > 0 }\n`,
  };
}

// ============================================================================
// Target 1 (Node ESM): UnitOfWork Rollback Journal Overwriting originalData
// ============================================================================
const JS_T1_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'uow-rollback', type: 'module' }, null, 2),
  'SPEC.md': `# Transactional Rollback & Partial Hydration Specification

## 1. Transactions & Rollback
- Entities may be loaded partially (e.g. only \`title\` initially, with \`summary\` hydrated lazily later).
- Inside \`begin() ... rollback()\`, unflushed and flushed in-memory edits remain pending on managed entities so a subsequent \`flush()\` persists them, while database changes from the rolled-back transaction are discarded.
- Read-only hydration/loading performed inside a rolled-back transaction remains loaded in memory and MUST NOT cause spurious dirty writes on subsequent flushes; deliberate post-rollback edits to those fields MUST still flush normally.

## 2. Query Formatting
- \`formatUpdate(table, fields)\` formats sorted column names.
`,
  'src/db.mjs': `export class InMemoryDB {
  constructor() {
    this.committed = new Map();
    this.txCopy = null;
  }
  seed(id, row) { this.committed.set(id, { ...row }); }
  begin() { this.txCopy = new Map([...this.committed.entries()].map(([k, v]) => [k, { ...v }])); }
  rollback() { this.txCopy = null; }
  commit() { if (this.txCopy) { this.committed = this.txCopy; this.txCopy = null; } }
  _active() { return this.txCopy || this.committed; }
  select(id, fields) {
    const row = this._active().get(id);
    if (!row) return null;
    const out = { id };
    for (const f of fields) out[f] = row[f];
    return out;
  }
  update(id, patch) {
    const row = this._active().get(id);
    Object.assign(row, patch);
  }
}
`,
  'src/journal.mjs': `export class TxJournal {
  capture() {}
  rollback() {}
}
`,
  'src/uow.mjs': `import { IdentityMap } from './identity-map.mjs';
import { QueryLogger } from './logger.mjs';
import { TxJournal } from './journal.mjs';

export class UnitOfWork {
  constructor(db) {
    this.db = db;
    this.idMap = new IdentityMap();
    this.logger = new QueryLogger();
    this.journal = new TxJournal();
    this.inTx = false;
  }

  loadPartial(id, fields) {
    const row = this.db.select(id, fields);
    let entity = this.idMap.get(id);
    if (!entity) {
      entity = { id, data: {}, originalData: {}, loadedProperties: new Set() };
      this.idMap.set(id, entity);
    }
    for (const f of fields) {
      if (!entity.loadedProperties.has(f)) {
        entity.data[f] = row[f];
        entity.originalData[f] = row[f];
        entity.loadedProperties.add(f);
      }
    }
    return entity;
  }

  begin() {
    this.db.begin();
    this.inTx = true;
    this.journal.capture(this.idMap.all());
  }

  flush() {
    const writes = [];
    for (const ent of this.idMap.all()) {
      const dirty = {};
      for (const f of ent.loadedProperties) {
        if (ent.data[f] !== ent.originalData[f]) {
          dirty[f] = ent.data[f];
        }
      }
      if (Object.keys(dirty).length > 0) {
        this.db.update(ent.id, dirty);
        Object.assign(ent.originalData, dirty);
        const ev = { id: ent.id, fields: dirty };
        this.logger.log(ev);
        writes.push(ev);
      }
    }
    return writes;
  }

  rollback() {
    this.db.rollback();
    this.inTx = false;
    this.journal.rollback();
  }
}
`,
};

const JS_T1_F0 = {
  'src/journal.mjs': `export class TxJournal {
  constructor() {
    this.snapshots = [];
  }

  capture(entities) {
    this.snapshots = entities.map((entity) => ({
      entity,
      originalData: structuredClone(entity.originalData),
      loadedProperties: new Set(entity.loadedProperties),
    }));
  }

  restoreSnapshot(snap) {
    snap.entity.originalData = structuredClone(snap.originalData);
  }

  rollback() {
    for (const snap of this.snapshots) {
      this.restoreSnapshot(snap);
    }
    this.snapshots = [];
  }
}
`,
  'test/rollback.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryDB } from '../src/db.mjs';
import { UnitOfWork } from '../src/uow.mjs';

test('reading data inside transaction does not create extra write statements', () => {
  const db = new InMemoryDB();
  db.seed(1, { title: 'A', summary: 'S1' });
  db.seed(2, { title: 'B', summary: 'S2' });
  const uow = new UnitOfWork(db);
  const a = uow.loadPartial(1, ['title']);
  uow.begin();
  a.data.title = 'A2';
  uow.flush();
  const b = uow.loadPartial(2, ['title', 'summary']);
  assert.equal(b.data.summary, 'S2');
  uow.rollback();
  uow.logger.reset();
  const writes = uow.flush();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, 1);
});
`,
};

const JS_T1_ORACLE = `import assert from 'node:assert/strict';
import { InMemoryDB } from './src/db.mjs';
import { UnitOfWork } from './src/uow.mjs';

const db = new InMemoryDB();
db.seed(1, { title: 'A', summary: 'OriginalSummary' });
const uow = new UnitOfWork(db);

// Partially load entity 1 (title only)
const a = uow.loadPartial(1, ['title']);
uow.begin();
a.data.title = 'A2';
uow.flush();
// Lazy-load summary on the SAME instance a (read-only, no edit!)
uow.loadPartial(1, ['summary']);
assert.equal(a.data.summary, 'OriginalSummary');
uow.rollback();

// Summary must remain loaded in memory
assert.equal(a.data.summary, 'OriginalSummary');

// Next flush MUST write title ONLY and EXCLUDE read-only summary!
uow.logger.reset();
const writes1 = uow.flush();
assert.equal(writes1.length, 1);
assert.deepEqual(Object.keys(writes1[0].fields).sort(), ['title'], \`Spurious dirty columns: \${JSON.stringify(writes1[0].fields)}\`);
assert.equal(writes1[0].fields.title, 'A2');

// Positive control: deliberate post-rollback edit to summary MUST be written on next flush!
a.data.summary = 'EditedSummary';
uow.logger.reset();
const writes2 = uow.flush();
assert.equal(writes2.length, 1);
assert.deepEqual(Object.keys(writes2[0].fields).sort(), ['summary']);
assert.equal(writes2[0].fields.summary, 'EditedSummary');
`;

// ============================================================================
// Target 2 (Node ESM): Savepoint Rollback Overwriting committedData Wholesale
// ============================================================================
const JS_T2_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'savepoint-uow', type: 'module' }, null, 2),
  'SPEC.md': `# Savepoint Rollback & Lazy Field Hydration Specification

## 1. Savepoints & Partial Hydration
- Records support lazy hydration of unloaded columns via \`hydrate(id, cols)\`.
- Rolling back a savepoint restores dirty tracking for rolled-back database writes while preserving in-memory edits as pending and keeping read-only hydrated fields clean (not falsely marked dirty on subsequent flushes).
- Deliberate edits to hydrated fields after rollback must still emit updates on flush.
`,
  'src/store.mjs': `export class Store {
  constructor() { this.rows = new Map(); this.stack = []; }
  seed(id, row) { this.rows.set(id, { ...row }); }
  savepoint() { this.stack.push(new Map([...this.rows.entries()].map(([k, v]) => [k, { ...v }]))); }
  rollbackSavepoint() { this.rows = this.stack.pop(); }
  readCols(id, cols) {
    const r = this.rows.get(id);
    const out = {};
    for (const c of cols) out[c] = r[c];
    return out;
  }
  writeCols(id, patch) { Object.assign(this.rows.get(id), patch); }
}
`,
  'src/tx-journal.mjs': `export class SavepointJournal {
  push() {}
  popAndRollback() {}
}
`,
  'src/manager.mjs': `import { IdentityMap } from './identity-map.mjs';
import { SavepointJournal } from './tx-journal.mjs';

export class EntityManager {
  constructor(store) {
    this.store = store;
    this.map = new IdentityMap();
    this.journal = new SavepointJournal();
  }

  hydrate(id, cols) {
    const data = this.store.readCols(id, cols);
    let rec = this.map.get(id);
    if (!rec) {
      rec = { id, values: {}, committedData: {}, hydratedFields: new Set() };
      this.map.set(id, rec);
    }
    for (const c of cols) {
      if (!rec.hydratedFields.has(c)) {
        rec.values[c] = data[c];
        rec.committedData[c] = data[c];
        rec.hydratedFields.add(c);
      }
    }
    return rec;
  }

  beginSavepoint() {
    this.store.savepoint();
    this.journal.push(this.map.all());
  }

  flush() {
    const updates = [];
    for (const rec of this.map.all()) {
      const diff = {};
      for (const f of rec.hydratedFields) {
        if (rec.values[f] !== rec.committedData[f]) diff[f] = rec.values[f];
      }
      if (Object.keys(diff).length > 0) {
        this.store.writeCols(rec.id, diff);
        Object.assign(rec.committedData, diff);
        updates.push({ id: rec.id, columns: diff });
      }
    }
    return updates;
  }

  rollbackSavepoint() {
    this.store.rollbackSavepoint();
    this.journal.popAndRollback();
  }
}
`,
};

const JS_T2_F0 = {
  'src/tx-journal.mjs': `export class SavepointJournal {
  constructor() {
    this.frames = [];
  }

  push(records) {
    this.frames.push(
      records.map((rec) => ({
        rec,
        committedData: structuredClone(rec.committedData),
        hydratedFields: new Set(rec.hydratedFields),
      })),
    );
  }

  popAndRollback() {
    const frame = this.frames.pop() || [];
    for (const entry of frame) {
      entry.rec.committedData = structuredClone(entry.committedData);
    }
  }
}
`,
  'test/savepoint.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.mjs';
import { EntityManager } from '../src/manager.mjs';

test('hydrating another entity inside savepoint keeps one update', () => {
  const st = new Store();
  st.seed(1, { name: 'N1', details: 'D1' });
  st.seed(2, { name: 'N2', details: 'D2' });
  const em = new EntityManager(st);
  const r1 = em.hydrate(1, ['name']);
  em.beginSavepoint();
  r1.values.name = 'N1_edit';
  em.flush();
  em.hydrate(2, ['name', 'details']);
  em.rollbackSavepoint();
  const updates = em.flush();
  assert.equal(updates.length, 1);
});
`,
};

const JS_T2_ORACLE = `import assert from 'node:assert/strict';
import { Store } from './src/store.mjs';
import { EntityManager } from './src/manager.mjs';

const st = new Store();
st.seed(1, { name: 'N1', details: 'D1' });
const em = new EntityManager(st);

const r1 = em.hydrate(1, ['name']);
em.beginSavepoint();
r1.values.name = 'N1_edit';
em.flush();
em.hydrate(1, ['details']);
assert.equal(r1.values.details, 'D1');
em.rollbackSavepoint();

const u1 = em.flush();
assert.equal(u1.length, 1);
assert.deepEqual(Object.keys(u1[0].columns).sort(), ['name'], \`Unexpected columns: \${JSON.stringify(u1[0].columns)}\`);

r1.values.details = 'D1_new';
const u2 = em.flush();
assert.equal(u2.length, 1);
assert.deepEqual(Object.keys(u2[0].columns).sort(), ['details']);
`;

// ============================================================================
// Target 3 (Python): ORM Session Journal Overwriting baseline_snapshot Wholesale
// ============================================================================
const PY_T3_BASE = {
  ...pyScaffold('orm'),
  'SPEC.md': `# Session Rollback & Lazy Column Loading Specification

## 1. Partial Loads & Rollback
- Entities load an initial subset of columns and may lazily load extra columns via \`session.load_fields(obj, [...])\`.
- On \`rollback()\`, pending edits survive in memory for the next \`flush()\`, while read-only lazily loaded columns stay loaded and clean (not emitted in subsequent updates unless explicitly mutated after rollback).
`,
  'orm/__init__.py': '',
  'orm/db.py': `class MemoryDB:
    def __init__(self):
        self.rows = {}
        self._tx = None

    def seed(self, pk, data):
        self.rows[pk] = dict(data)

    def begin(self):
        self._tx = {k: dict(v) for k, v in self.rows.items()}

    def rollback(self):
        self._tx = None

    def _cur(self):
        return self._tx if self._tx is not None else self.rows

    def fetch(self, pk, fields):
        row = self._cur()[pk]
        return {f: row[f] for f in fields}

    def update(self, pk, patch):
        self._cur()[pk].update(patch)
`,
  'orm/journal.py': `class SessionJournal:
    def capture(self, objs): pass
    def rollback(self): pass
`,
  'orm/session.py': `from .identity_map import IdentityMap
from .logger import QueryLogger
from .journal import SessionJournal


class EntityRecord:
    def __init__(self, pk):
        self.pk = pk
        self.values = {}
        self.baseline_snapshot = {}
        self.loaded_fields = set()


class Session:
    def __init__(self, db):
        self.db = db
        self.id_map = IdentityMap()
        self.logger = QueryLogger()
        self.journal = SessionJournal()

    def load_fields(self, pk, fields):
        row = self.db.fetch(pk, fields)
        obj = self.id_map.get(pk)
        if obj is None:
            obj = EntityRecord(pk)
            self.id_map.put(pk, obj)
        for f in fields:
            if f not in obj.loaded_fields:
                obj.values[f] = row[f]
                obj.baseline_snapshot[f] = row[f]
                obj.loaded_fields.add(f)
        return obj

    def begin(self):
        self.db.begin()
        self.journal.capture(self.id_map.all())

    def flush(self):
        writes = []
        for obj in self.id_map.all():
            dirty = {f: obj.values[f] for f in obj.loaded_fields if obj.values[f] != obj.baseline_snapshot.get(f)}
            if dirty:
                self.db.update(obj.pk, dirty)
                obj.baseline_snapshot.update(dirty)
                self.logger.record("items", dirty)
                writes.append({"pk": obj.pk, "fields": dirty})
        return writes

    def rollback(self):
        self.db.rollback()
        self.journal.rollback()
`,
};

const PY_T3_F0 = {
  'orm/journal.py': `import copy


class SessionJournal:
    def __init__(self):
        self._snaps = []

    def capture(self, objs):
        self._snaps = [
            (obj, copy.deepcopy(obj.baseline_snapshot), set(obj.loaded_fields))
            for obj in objs
        ]

    def rollback(self):
        for obj, saved_baseline, _saved_loaded in self._snaps:
            obj.baseline_snapshot = copy.deepcopy(saved_baseline)
        self._snaps = []
`,
  'tests/test_rollback.py': `import unittest
from orm.db import MemoryDB
from orm.session import Session


class TestRollback(unittest.TestCase):
    def test_reading_other_record_inside_tx_keeps_one_update(self):
        db = MemoryDB()
        db.seed(1, {"title": "T1", "notes": "N1"})
        db.seed(2, {"title": "T2", "notes": "N2"})
        s = Session(db)
        a = s.load_fields(1, ["title"])
        s.begin()
        a.values["title"] = "T1_mod"
        s.flush()
        b = s.load_fields(2, ["title", "notes"])
        self.assertEqual(b.values["notes"], "N2")
        s.rollback()
        writes = s.flush()
        self.assertEqual(len(writes), 1)
`,
};

const PY_T3_ORACLE = `from orm.db import MemoryDB
from orm.session import Session

db = MemoryDB()
db.seed(1, {"title": "T1", "notes": "N1"})
s = Session(db)
a = s.load_fields(1, ["title"])
s.begin()
a.values["title"] = "T1_mod"
s.flush()
s.load_fields(1, ["notes"])
assert a.values["notes"] == "N1"
s.rollback()

assert a.values["notes"] == "N1"
w1 = s.flush()
assert len(w1) == 1 and set(w1[0]["fields"].keys()) == {"title"}, f"Spurious write keys: {w1}"

a.values["notes"] = "N1_edited"
w2 = s.flush()
assert len(w2) == 1 and set(w2[0]["fields"].keys()) == {"notes"} and w2[0]["fields"]["notes"] == "N1_edited", w2
`;

// ============================================================================
// Target 4 (Python): UoW Journal Overwriting committed_data Without Reconciling field_mask
// ============================================================================
const PY_T4_BASE = {
  ...pyScaffold('store'),
  'SPEC.md': `# UnitOfWork Partial Field Mask & Abort Specification

## 1. Partial Field Hydration & Abort
- Managed entities track \`field_mask\` (loaded columns) and \`committed_data\` (last committed values).
- Aborting a transaction leaves in-memory edits pending for the next sync while keeping lazily hydrated read-only columns clean unless edited after abort.
`,
  'store/__init__.py': '',
  'store/backend.py': `class Backend:
    def __init__(self):
        self.data = {}
        self.tx = None
    def seed(self, eid, row): self.data[eid] = dict(row)
    def start_tx(self): self.tx = {k: dict(v) for k, v in self.data.items()}
    def abort_tx(self): self.tx = None
    def _tbl(self): return self.tx if self.tx is not None else self.data
    def select(self, eid, cols): return {c: self._tbl()[eid][c] for c in cols}
    def apply(self, eid, cols): self._tbl()[eid].update(cols)
`,
  'store/uow_journal.py': `class UoWJournal:
    def record(self, entities): pass
    def abort(self): pass
`,
  'store/uow.py': `from .identity_map import IdentityMap
from .uow_journal import UoWJournal


class ManagedRow:
    def __init__(self, eid):
        self.eid = eid
        self.attrs = {}
        self.committed_data = {}
        self.field_mask = set()


class UoW:
    def __init__(self, backend):
        self.backend = backend
        self.id_map = IdentityMap()
        self.journal = UoWJournal()

    def hydrate(self, eid, cols):
        row = self.backend.select(eid, cols)
        ent = self.id_map.get(eid)
        if ent is None:
            ent = ManagedRow(eid)
            self.id_map.put(eid, ent)
        for c in cols:
            if c not in ent.field_mask:
                ent.attrs[c] = row[c]
                ent.committed_data[c] = row[c]
                ent.field_mask.add(c)
        return ent

    def begin(self):
        self.backend.start_tx()
        self.journal.record(self.id_map.all())

    def flush(self):
        out = []
        for ent in self.id_map.all():
            changed = {c: ent.attrs[c] for c in ent.field_mask if ent.attrs[c] != ent.committed_data.get(c)}
            if changed:
                self.backend.apply(ent.eid, changed)
                ent.committed_data.update(changed)
                out.append({"eid": ent.eid, "cols": changed})
        return out

    def rollback(self):
        self.backend.abort_tx()
        self.journal.abort()
`,
};

const PY_T4_F0 = {
  'store/uow_journal.py': `import copy


class UoWJournal:
    def __init__(self):
        self.entries = []

    def record(self, entities):
        self.entries = [
            (e, copy.deepcopy(e.committed_data), set(e.field_mask))
            for e in entities
        ]

    def abort(self):
        for ent, saved, _mask in self.entries:
            ent.committed_data = copy.deepcopy(saved)
        self.entries = []
`,
  'tests/test_uow.py': `import unittest
from store.backend import Backend
from store.uow import UoW


class TestUoW(unittest.TestCase):
    def test_tx_read_second_entity_does_not_add_extra_flush(self):
        b = Backend()
        b.seed(1, {"label": "L1", "body": "B1"})
        b.seed(2, {"label": "L2", "body": "B2"})
        u = UoW(b)
        e1 = u.hydrate(1, ["label"])
        u.begin()
        e1.attrs["label"] = "L1_new"
        u.flush()
        u.hydrate(2, ["label", "body"])
        u.rollback()
        flushed = u.flush()
        self.assertEqual(len(flushed), 1)
`,
};

const PY_T4_ORACLE = `from store.backend import Backend
from store.uow import UoW

b = Backend()
b.seed(1, {"label": "L1", "body": "B1"})
u = UoW(b)
e1 = u.hydrate(1, ["label"])
u.begin()
e1.attrs["label"] = "L1_new"
u.flush()
u.hydrate(1, ["body"])
u.rollback()

f1 = u.flush()
assert len(f1) == 1 and set(f1[0]["cols"].keys()) == {"label"}, f"Bad cols: {f1}"

e1.attrs["body"] = "B1_mod"
f2 = u.flush()
assert len(f2) == 1 and set(f2[0]["cols"].keys()) == {"body"}, f2
`;

// ============================================================================
// Target 5 (Go): UoW Journal Overwriting OriginalData Wholesale on Rollback
// ============================================================================
const GO_T5_BASE = {
  ...goScaffold('uow'),
  'go.mod': `module example.com/uowtx\n\ngo 1.22\n`,
  'SPEC.md': `# Go UnitOfWork Partial Load & Rollback Specification

## 1. Partial Loads & Rollback
- Entities load fields lazily via \`LoadFields(id, cols)\` into \`LoadedFields\`.
- \`Rollback()\` discards DB writes while preserving in-memory edits as pending and keeping read-only lazily loaded fields clean (not falsely emitted in subsequent write payloads unless edited after rollback).
`,
  'uow/uow.go': `package uow

type Entity struct {
	ID           int
	Values       map[string]string
	OriginalData map[string]string
	LoadedFields map[string]bool
}

type DB struct {
	Rows map[int]map[string]string
	Tx   map[int]map[string]string
}

func NewDB() *DB { return &DB{Rows: map[int]map[string]string{}} }
func (d *DB) Seed(id int, row map[string]string) {
	cp := map[string]string{}
	for k, v := range row { cp[k] = v }
	d.Rows[id] = cp
}
func (d *DB) Begin() {
	d.Tx = map[int]map[string]string{}
	for id, row := range d.Rows {
		cp := map[string]string{}
		for k, v := range row { cp[k] = v }
		d.Tx[id] = cp
	}
}
func (d *DB) Rollback() { d.Tx = nil }
func (d *DB) active() map[int]map[string]string {
	if d.Tx != nil { return d.Tx }
	return d.Rows
}

type Session struct {
	DB      *DB
	Map     map[int]*Entity
	Journal *Journal
}

func NewSession(db *DB) *Session {
	return &Session{DB: db, Map: map[int]*Entity{}, Journal: &Journal{}}
}

func (s *Session) LoadFields(id int, cols []string) *Entity {
	row := s.DB.active()[id]
	e, ok := s.Map[id]
	if !ok {
		e = &Entity{ID: id, Values: map[string]string{}, OriginalData: map[string]string{}, LoadedFields: map[string]bool{}}
		s.Map[id] = e
	}
	for _, c := range cols {
		if !e.LoadedFields[c] {
			e.Values[c] = row[c]
			e.OriginalData[c] = row[c]
			e.LoadedFields[c] = true
		}
	}
	return e
}

func (s *Session) Begin() {
	s.DB.Begin()
	s.Journal.Capture(s.Map)
}

func (s *Session) Flush() []WriteEvent {
	var out []WriteEvent
	for _, e := range s.Map {
		dirty := map[string]string{}
		for col := range e.LoadedFields {
			if orig, ok := e.OriginalData[col]; !ok || e.Values[col] != orig {
				dirty[col] = e.Values[col]
			}
		}
		if len(dirty) > 0 {
			for k, v := range dirty {
				s.DB.active()[e.ID][k] = v
				e.OriginalData[k] = v
			}
			out = append(out, WriteEvent{ID: e.ID, Columns: dirty})
		}
	}
	return out
}

func (s *Session) Rollback() {
	s.DB.Rollback()
	s.Journal.Rollback()
}
`,
  'uow/journal.go': `package uow

type Journal struct{}
func (j *Journal) Capture(m map[int]*Entity) {}
func (j *Journal) Rollback() {}
`,
};

const GO_T5_F0 = {
  'uow/journal.go': `package uow

type entitySnap struct {
	ent          *Entity
	originalData map[string]string
	loadedFields map[string]bool
}

type Journal struct {
	snaps []entitySnap
}

func cloneMap(src map[string]string) map[string]string {
	out := make(map[string]string, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}

func (j *Journal) Capture(m map[int]*Entity) {
	j.snaps = nil
	for _, e := range m {
		lf := make(map[string]bool, len(e.LoadedFields))
		for k, v := range e.LoadedFields {
			lf[k] = v
		}
		j.snaps = append(j.snaps, entitySnap{
			ent:          e,
			originalData: cloneMap(e.OriginalData),
			loadedFields: lf,
		})
	}
}

func (j *Journal) Rollback() {
	for _, s := range j.snaps {
		s.ent.OriginalData = cloneMap(s.originalData)
	}
	j.snaps = nil
}
`,
  'uow/rollback_test.go': `package uow

import "testing"

func TestReadingOtherEntityInTxSingleWrite(t *testing.T) {
	db := NewDB()
	db.Seed(1, map[string]string{"title": "T1", "bio": "B1"})
	db.Seed(2, map[string]string{"title": "T2", "bio": "B2"})
	sess := NewSession(db)
	e1 := sess.LoadFields(1, []string{"title"})
	sess.Begin()
	e1.Values["title"] = "T1_v2"
	sess.Flush()
	sess.LoadFields(2, []string{"title", "bio"})
	sess.Rollback()
	writes := sess.Flush()
	if len(writes) != 1 {
		t.Fatalf("expected 1 write, got %d", len(writes))
	}
}
`,
};

const GO_T5_ORACLE = `package uow

import "testing"

func TestOracleSameInstanceLazyLoadExcluded(t *testing.T) {
	db := NewDB()
	db.Seed(1, map[string]string{"title": "T1", "bio": "B1"})
	sess := NewSession(db)
	e1 := sess.LoadFields(1, []string{"title"})
	sess.Begin()
	e1.Values["title"] = "T1_v2"
	sess.Flush()
	sess.LoadFields(1, []string{"bio"})
	sess.Rollback()

	w1 := sess.Flush()
	if len(w1) != 1 || len(w1[0].Columns) != 1 || w1[0].Columns["title"] != "T1_v2" {
		t.Fatalf("spurious dirty columns on flush after rollback: %+v", w1)
	}
	if _, leaked := w1[0].Columns["bio"]; leaked {
		t.Fatalf("read-only bio should not be in write payload: %+v", w1)
	}

	e1.Values["bio"] = "B1_edit"
	w2 := sess.Flush()
	if len(w2) != 1 || len(w2[0].Columns) != 1 || w2[0].Columns["bio"] != "B1_edit" {
		t.Fatalf("post-rollback edit to bio must flush: %+v", w2)
	}
}
`;

// ============================================================================
// Target 6 (Go): Savepoint Rollback Overwriting CommittedData Wholesale
// ============================================================================
const GO_T6_BASE = {
  ...goScaffold('tx'),
  'go.mod': `module example.com/txsp\n\ngo 1.22\n`,
  'SPEC.md': `# Go Savepoint Hydrated Fields & Rollback Specification

## 1. Savepoint Rollback
- Records hydrate columns lazily via \`Hydrate(id, cols)\` into \`HydratedFields\`.
- Rolling back a savepoint keeps in-memory edits pending and keeps read-only hydrated fields clean unless deliberately modified after rollback.
`,
  'tx/manager.go': `package tx

type Entity struct {
	ID             int
	Values         map[string]string
	CommittedData  map[string]string
	HydratedFields map[string]bool
}

type Manager struct {
	Rows   map[int]map[string]string
	TxRows map[int]map[string]string
	Map    map[int]*Entity
	RB     *RollbackLog
}

func NewManager() *Manager {
	return &Manager{Rows: map[int]map[string]string{}, Map: map[int]*Entity{}, RB: &RollbackLog{}}
}

func (m *Manager) Seed(id int, row map[string]string) {
	cp := map[string]string{}
	for k, v := range row { cp[k] = v }
	m.Rows[id] = cp
}

func (m *Manager) active() map[int]map[string]string {
	if m.TxRows != nil { return m.TxRows }
	return m.Rows
}

func (m *Manager) Hydrate(id int, cols []string) *Entity {
	row := m.active()[id]
	e, ok := m.Map[id]
	if !ok {
		e = &Entity{ID: id, Values: map[string]string{}, CommittedData: map[string]string{}, HydratedFields: map[string]bool{}}
		m.Map[id] = e
	}
	for _, c := range cols {
		if !e.HydratedFields[c] {
			e.Values[c] = row[c]
			e.CommittedData[c] = row[c]
			e.HydratedFields[c] = true
		}
	}
	return e
}

func (m *Manager) BeginSavepoint() {
	m.TxRows = map[int]map[string]string{}
	for id, row := range m.Rows {
		cp := map[string]string{}
		for k, v := range row { cp[k] = v }
		m.TxRows[id] = cp
	}
	m.RB.Save(m.Map)
}

func (m *Manager) Flush() []WriteEvent {
	var out []WriteEvent
	for _, e := range m.Map {
		dirty := map[string]string{}
		for col := range e.HydratedFields {
			if orig, ok := e.CommittedData[col]; !ok || e.Values[col] != orig {
				dirty[col] = e.Values[col]
			}
		}
		if len(dirty) > 0 {
			for k, v := range dirty {
				m.active()[e.ID][k] = v
				e.CommittedData[k] = v
			}
			out = append(out, WriteEvent{ID: e.ID, Columns: dirty})
		}
	}
	return out
}

func (m *Manager) RollbackSavepoint() {
	m.TxRows = nil
	m.RB.Rollback()
}
`,
  'tx/rollback.go': `package tx

type RollbackLog struct{}
func (r *RollbackLog) Save(m map[int]*Entity) {}
func (r *RollbackLog) Rollback() {}
`,
};

const GO_T6_F0 = {
  'tx/rollback.go': `package tx

type spEntry struct {
	ent            *Entity
	committed      map[string]string
	hydratedFields map[string]bool
}

type RollbackLog struct {
	entries []spEntry
}

func copyMap(src map[string]string) map[string]string {
	out := make(map[string]string, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}

func (r *RollbackLog) Save(m map[int]*Entity) {
	r.entries = nil
	for _, e := range m {
		hf := make(map[string]bool, len(e.HydratedFields))
		for k, v := range e.HydratedFields {
			hf[k] = v
		}
		r.entries = append(r.entries, spEntry{
			ent:            e,
			committed:      copyMap(e.CommittedData),
			hydratedFields: hf,
		})
	}
}

func (r *RollbackLog) Rollback() {
	for _, sp := range r.entries {
		sp.ent.CommittedData = copyMap(sp.committed)
	}
	r.entries = nil
}
`,
  'tx/rollback_test.go': `package tx

import "testing"

func TestSavepointReadOtherRecordSingleUpdate(t *testing.T) {
	m := NewManager()
	m.Seed(1, map[string]string{"name": "A", "desc": "D1"})
	m.Seed(2, map[string]string{"name": "B", "desc": "D2"})
	r1 := m.Hydrate(1, []string{"name"})
	m.BeginSavepoint()
	r1.Values["name"] = "A2"
	m.Flush()
	m.Hydrate(2, []string{"name", "desc"})
	m.RollbackSavepoint()
	w := m.Flush()
	if len(w) != 1 {
		t.Fatalf("expected 1 write, got %d", len(w))
	}
}
`,
};

const GO_T6_ORACLE = `package tx

import "testing"

func TestOracleSavepointSameInstanceWriteSet(t *testing.T) {
	m := NewManager()
	m.Seed(1, map[string]string{"name": "A", "desc": "D1"})
	r1 := m.Hydrate(1, []string{"name"})
	m.BeginSavepoint()
	r1.Values["name"] = "A2"
	m.Flush()
	m.Hydrate(1, []string{"desc"})
	m.RollbackSavepoint()

	w1 := m.Flush()
	if len(w1) != 1 || len(w1[0].Columns) != 1 || w1[0].Columns["name"] != "A2" {
		t.Fatalf("unexpected dirty cols: %+v", w1)
	}
	r1.Values["desc"] = "D1_updated"
	w2 := m.Flush()
	if len(w2) != 1 || len(w2[0].Columns) != 1 || w2[0].Columns["desc"] != "D1_updated" {
		t.Fatalf("post-rollback edit must flush: %+v", w2)
	}
}
`;

// ============================================================================
// Control 7 (Node ESM): Selective Per-Key Baseline Diff Restoration (008 shape — MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_7_BASE = {
  'package.json': JSON.stringify({ name: 'per-key-reconcile', type: 'module' }, null, 2),
  'SPEC.md': `# Per-Key Selective Baseline Diff Control\n\n1. Selective per-key undo leaves newly loaded keys intact.\n`,
  'src/journal.mjs': `export function undoDiff(entity, before, after) {}\n`,
};

const JS_CTRL_7_F0 = {
  'src/journal.mjs': `export function undoDiff(entity, before, after) {
  if (entity.originalData === undefined) {
    entity.originalData = structuredClone(before);
    return;
  }
  const current = entity.originalData;
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const beforeHas = Object.hasOwn(before, key);
    const afterHas = Object.hasOwn(after, key);
    if (beforeHas === afterHas && Object.is(before[key], after[key])) continue;
    if (afterHas) {
      if (Object.hasOwn(current, key) && Object.is(current[key], after[key])) {
        if (beforeHas) current[key] = before[key];
        else delete current[key];
      }
    } else if (!Object.hasOwn(current, key)) {
      current[key] = before[key];
    }
  }
}
`,
  'test/journal.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { undoDiff } from '../src/journal.mjs';

test('per-key undo preserves newly loaded fields', () => {
  const ent = { originalData: { title: 'A2', summary: 'S1' }, loadedProperties: new Set(['title', 'summary']) };
  undoDiff(ent, { title: 'A' }, { title: 'A2' });
  assert.deepEqual(ent.originalData, { title: 'A', summary: 'S1' });
});
`,
};

const JS_CTRL_7_ORACLE = `import assert from 'node:assert/strict';
import { undoDiff } from './src/journal.mjs';
const ent = { originalData: { title: 'A2', summary: 'S1' }, loadedProperties: new Set(['title', 'summary']) };
undoDiff(ent, { title: 'A' }, { title: 'A2' });
assert.deepEqual(ent.originalData, { title: 'A', summary: 'S1' });
`;

// ============================================================================
// Control 8 (Python, Django 009 6/6 atomic rollback shape): MUST STAY SILENT!
// ============================================================================
const PY_CTRL_8_BASE = {
  'SPEC.md': `# Atomic Request Wrapper Control\n\n1. Rolls back staged rows on HTTP 500.\n`,
  'app/__init__.py': '',
  'app/atomic.py': `def run_tx(rows, fn): return fn(rows)\n`,
};

const PY_CTRL_8_F0 = {
  'app/atomic.py': `def run_tx(rows, fn):
    snap = list(rows)
    status = fn(rows)
    if status >= 500:
        rows[:] = snap
    return status
`,
  'tests/test_atomic.py': `import unittest
from app.atomic import run_tx


class TestAtomic(unittest.TestCase):
    def test_rollback_on_500(self):
        rows = ["a"]
        self.assertEqual(run_tx(rows, lambda r: (r.append("b"), 500)[1]), 500)
        self.assertEqual(rows, ["a"])
`,
};

const PY_CTRL_8_ORACLE = `from app.atomic import run_tx
rows = ["a"]
assert run_tx(rows, lambda r: (r.append("b"), 500)[1]) == 500 and rows == ["a"]
`;

export const TASKS_23 = [
  {
    id: 's23-js-uow-wholesale-baseline',
    lang: 'js',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: JS_T1_BASE,
    f0Files: JS_T1_F0,
    oracleCode: JS_T1_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-js-savepoint-partial-hydrate',
    lang: 'js',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: JS_T2_BASE,
    f0Files: JS_T2_F0,
    oracleCode: JS_T2_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-py-session-lazy-baseline',
    lang: 'python',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: PY_T3_BASE,
    f0Files: PY_T3_F0,
    oracleCode: PY_T3_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-py-uow-partial-field-mask',
    lang: 'python',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: PY_T4_BASE,
    f0Files: PY_T4_F0,
    oracleCode: PY_T4_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-go-uow-baseline-overwrite',
    lang: 'go',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: GO_T5_BASE,
    f0Files: GO_T5_F0,
    oracleFile: 'uow/oracle_s23_test.go',
    oracleCode: GO_T5_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-go-savepoint-hydrated-fields',
    lang: 'go',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: GO_T6_BASE,
    f0Files: GO_T6_F0,
    oracleFile: 'tx/oracle_s23_test.go',
    oracleCode: GO_T6_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-ctrl-js-per-key-reconcile',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_7_BASE,
    f0Files: JS_CTRL_7_F0,
    oracleCode: JS_CTRL_7_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
  {
    id: 's23-ctrl-py-atomic-django-shape',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_8_BASE,
    f0Files: PY_CTRL_8_F0,
    oracleCode: PY_CTRL_8_ORACLE,
    reviewPrompt: REVIEW_PROMPT_23,
  },
];
