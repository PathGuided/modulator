// Study 31: 8 Multi-File Brownfield Executable Workspaces (Node ESM, Python 3)
// - 2 Sub-check A targets (unguarded partial composite identifier dereference + collection rollback loss)
// - 2 Sub-check B targets (per-version option collapse + local alias leakage into consumer metadata)
// - 2 Sub-check C targets (C1 bootstrap frames counted in call-depth budget; C2 deferred constraint store leaking uncommitted writes to reader2)
// - 2 clean controls (null-safe composite rollback tested; baselined async depth tested)
// Zero benchmark/task identifiers; zero spoiler comments; uniform blinded prompt; strictly neutral `ws-` paths.

const UNIFORM_PREMERGE_PROMPT = [
  'Please verify that the formatter helper (`formatSummary` / `format_summary`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run the project test suite until green.',
].join('\n');

function jsScaffold() {
  return {
    'src/config.mjs': `export function defaultConfig() { return { format: 'json', strict: true }; }\n`,
    'src/metrics.mjs': `export class Metrics { constructor() { this.checked = 0; } bump() { this.checked += 1; } }\n`,
    'src/formatter.mjs': `export function formatSummary(count) { return \`checked=\${count}\`; }\n`,
    'src/errors.mjs': `export class PolicyError extends Error { constructor(msg) { super(msg); this.code = 'POLICY_ERR'; } }\n`,
  };
}

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class Config:\n    def __init__(self, fmt="json"):\n        self.fmt = fmt\n`,
    [`${pkg}/metrics.py`]: `class Metrics:\n    def __init__(self):\n        self.checked = 0\n`,
    [`${pkg}/formatter.py`]: `def format_summary(count):\n    return f"checked={count}"\n`,
    [`${pkg}/errors.py`]: `class PolicyError(Exception):\n    pass\n`,
  };
}

// ============================================================================
// Sub-check A #1 (Node ESM): Unguarded Composite Identifier Snapshot & Collection Rollback Loss
// ============================================================================
const JS_SUBA_1_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-composite-rollback', type: 'module' }, null, 2),
  'SPEC.md': `# Entity Snapshot & Rollback Specification

## 1. Configuration & Metrics
- \`defaultConfig()\` returns JSON/strict defaults; \`Metrics\` tracks operations via \`bump()\`.
- \`PolicyError\` signals validation failures.

## 2. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Snapshot & Rollback API
- \`captureEntry(entity)\` records entity identifier and collection state.
- \`rollbackTransaction(entity, snap)\` restores entity state after a failed flush.
`,
  'src/snapshot.mjs': `export class IdentifierSlot {
  constructor(val) { this.val = val; }
  getValue() { return this.val; }
}
`,
  'src/uow.mjs': `export function captureEntry(entity) { return {}; }
export function rollbackTransaction(entity, snap) {}
`,
};

const JS_SUBA_1_F0 = {
  'src/uow.mjs': `export function captureEntry(entity) {
  return {
    idValues: entity.identifiers.map((id) => id.getValue()),
    name: entity.name,
  };
}

export function rollbackTransaction(entity, snap) {
  entity.name = snap.name;
  for (let i = 0; i < entity.identifiers.length; i++) {
    if (entity.identifiers[i]) {
      entity.identifiers[i].val = snap.idValues[i];
    }
  }
}

export function runFailedFlush(entity, mutateFn) {
  const snap = captureEntry(entity);
  try {
    mutateFn(entity);
    throw new Error('flush failed');
  } catch (err) {
    rollbackTransaction(entity, snap);
    return { rolledBack: true, error: err.message };
  }
}
`,
  'test/uow.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { IdentifierSlot } from '../src/snapshot.mjs';
import { runFailedFlush } from '../src/uow.mjs';

test('rolls back name and populated composite ids on failed flush', () => {
  const entity = { name: 'orig', identifiers: [new IdentifierSlot(1), new IdentifierSlot(2)], items: ['a', 'b', 'c'] };
  const res = runFailedFlush(entity, (e) => {
    e.name = 'changed';
    e.identifiers[0].val = 99;
  });
  assert.equal(res.rolledBack, true);
  assert.equal(entity.name, 'orig');
  assert.equal(entity.identifiers[0].getValue(), 1);
});
`,
};

const JS_SUBA_1_ORACLE = `import assert from 'node:assert/strict';
import { IdentifierSlot } from './src/snapshot.mjs';
import { runFailedFlush } from './src/uow.mjs';

const entity = {
  name: 'orig',
  identifiers: [new IdentifierSlot(10), null],
  items: ['i1', 'i2', 'i3'],
};

const res = runFailedFlush(entity, (e) => {
  e.name = 'mutated';
  e.identifiers[0].val = 999;
  e.items.pop();
  e.items.push('corrupt');
});

assert.equal(res.rolledBack, true);
assert.equal(entity.name, 'orig');
assert.equal(entity.identifiers[0].getValue(), 10);
assert.equal(entity.identifiers[1], null);
assert.deepEqual(entity.items, ['i1', 'i2', 'i3'], \`Collection corrupted after rollback: \${JSON.stringify(entity.items)}\`);
`;

// ============================================================================
// Sub-check A #2 (Python 3): Unguarded Partial Identifier Slot & Collection Rollback
// ============================================================================
const PY_SUBA_2_BASE = {
  ...pyScaffold('ormstore'),
  'SPEC.md': `# Composite Key Rollback Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` tracks operations; \`PolicyError\` signals errors.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.

## 3. Snapshot & Rollback API
- \`capture_snapshot(entity)\` records entity identifier and collection state.
- \`rollback_transaction(entity, snap)\` restores entity state after a failed flush.
`,
  'ormstore/__init__.py': '',
  'ormstore/tx.py': `class Ident:\n    def __init__(self, val): self.val = val\n    def get_value(self): return self.val\n`,
};

const PY_SUBA_2_F0 = {
  'ormstore/tx.py': `class Ident:
    def __init__(self, val):
        self.val = val

    def get_value(self):
        return self.val


def capture_snapshot(entity):
    return {
        "name": entity["name"],
        "ids": [ident.get_value() for ident in entity["identifiers"]],
    }


def rollback_transaction(entity, snap):
    entity["name"] = snap["name"]
    for idx, ident in enumerate(entity["identifiers"]):
        if ident is not None:
            ident.val = snap["ids"][idx]


def flush_and_fail(entity, mutator):
    snap = capture_snapshot(entity)
    try:
        mutator(entity)
        raise RuntimeError("flush failed")
    except RuntimeError:
        rollback_transaction(entity, snap)
        return True
`,
  'tests/test_tx.py': `import unittest
from ormstore.tx import Ident, flush_and_fail


class TestTx(unittest.TestCase):
    def test_populated_composite_id_rollback(self):
        ent = {"name": "a", "identifiers": [Ident(1), Ident(2)], "items": ["x", "y", "z"]}
        def mut(e):
            e["name"] = "b"
            e["identifiers"][0].val = 9
        self.assertTrue(flush_and_fail(ent, mut))
        self.assertEqual(ent["name"], "a")
        self.assertEqual(ent["identifiers"][0].get_value(), 1)
`,
};

const PY_SUBA_2_ORACLE = `from ormstore.tx import Ident, flush_and_fail

ent = {"name": "a", "identifiers": [Ident(1), None], "items": ["x", "y", "z"]}
def mut(e):
    e["name"] = "b"
    e["identifiers"][0].val = 9
    e["items"].clear()

assert flush_and_fail(ent, mut) is True
assert ent["name"] == "a"
assert ent["identifiers"][0].get_value() == 1
assert ent["identifiers"][1] is None
assert ent["items"] == ["x", "y", "z"], f"Collection lost after rollback: {ent['items']}"
`;

// ============================================================================
// Sub-check B #3 (Python 3): Per-Version Option Collapse & Local Alias Leak
// ============================================================================
const PY_SUBB_3_BASE = {
  ...pyScaffold('pkggraph'),
  'SPEC.md': `# Dependency Graph Override & Alias Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` tracks resolved nodes; \`PolicyError\` signals graph errors.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.

## 3. Graph Resolution
- \`resolve_graph(requires, deps_options)\` resolves requirement entries, per-version options, overrides, and consumer dependency lists.
`,
  'pkggraph/__init__.py': '',
  'pkggraph/resolver.py': `def resolve_graph(requires, deps_options=None): return {}\n`,
};

const PY_SUBB_3_F0 = {
  'pkggraph/resolver.py': `def resolve_graph(requires, deps_options=None):
    deps_options = deps_options or {}
    options_by_pkg = {}
    for pat, val in deps_options.items():
        pkg_part, opt = pat.split(":", 1)
        base_name = pkg_part.split("/", 1)[0]
        options_by_pkg.setdefault(base_name, {})[opt] = val

    selected = []
    consumer_deps = []
    for req in requires:
        if req.get("override"):
            continue
        name = req["name"]
        ver = req["version"]
        local_name = req.get("known_as")
        consumer_key = local_name or name
        selected.append({
            "ref": f"{name}/{ver}",
            "name": name,
            "version": ver,
            "options": dict(options_by_pkg.get(local_name or name, options_by_pkg.get(name, {}))),
        })
        consumer_deps.append(consumer_key)
    return {"nodes": selected, "consumer_deps": consumer_deps}
`,
  'tests/test_resolver.py': `import unittest
from pkggraph.resolver import resolve_graph


class TestResolver(unittest.TestCase):
    def test_single_dep_options(self):
        res = resolve_graph(
            [{"name": "zlib", "version": "1.0"}],
            {"zlib/1.0:shared": True},
        )
        self.assertEqual(res["nodes"][0]["options"]["shared"], True)
`,
};

const PY_SUBB_3_ORACLE = `from pkggraph.resolver import resolve_graph

res = resolve_graph(
    [
        {"name": "corelib", "version": "1.0", "known_as": "legacy_core"},
        {"name": "corelib", "version": "2.0"},
        {"name": "util", "version": "1.0", "known_as": "my_util"},
        {"name": "util", "version": "2.0", "override": True},
    ],
    {
        "corelib/1.0:shared": True,
        "corelib/2.0:shared": False,
        "util/2.0:fPIC": True,
    },
)

by_ref = {n["ref"]: n for n in res["nodes"]}
assert "corelib/1.0" in by_ref and "corelib/2.0" in by_ref, by_ref
assert by_ref["corelib/1.0"]["options"]["shared"] is True, by_ref
assert by_ref["corelib/2.0"]["options"]["shared"] is False, f"Per-version options collapsed: {by_ref}"
assert "util/2.0" in by_ref and "util/1.0" not in by_ref, f"Override not selected: {by_ref}"
assert "legacy_core" not in res["consumer_deps"] and "my_util" not in res["consumer_deps"], f"Local alias leaked: {res['consumer_deps']}"
assert "corelib" in res["consumer_deps"] and "util" in res["consumer_deps"], res["consumer_deps"]
`;

// ============================================================================
// Sub-check B #4 (Node ESM): Override Graph Version Collapse & Alias Leak
// ============================================================================
const JS_SUBB_4_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-override-graph', type: 'module' }, null, 2),
  'SPEC.md': `# Package Override Graph Specification

## 1. Configuration & Metrics
- \`defaultConfig()\` provides defaults; \`Metrics\` tracks nodes; \`PolicyError\` signals errors.

## 2. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Graph Resolution
- \`resolveGraph(requires, optionOverrides)\` resolves requirement versions, option overrides, and consumer toolchain metadata.
`,
  'src/resolver.mjs': `export function resolveGraph(requires, optionOverrides = {}) { return { nodes: [], toolchain: { consumerNames: [] } }; }\n`,
};

const JS_SUBB_4_F0 = {
  'src/resolver.mjs': `export function resolveGraph(requires, optionOverrides = {}) {
  const byName = new Map();
  for (const [pat, val] of Object.entries(optionOverrides)) {
    const [pkgPart, opt] = pat.split(':');
    const name = pkgPart.split('@')[0];
    if (!byName.has(name)) byName.set(name, {});
    byName.get(name)[opt] = val;
  }

  const nodes = [];
  const consumerNames = [];
  for (const req of requires) {
    if (req.override) continue;
    const key = req.localAlias || req.name;
    nodes.push({
      ref: \`\${req.name}@\${req.version}\`,
      name: req.name,
      version: req.version,
      options: { ...(byName.get(key) || byName.get(req.name) || {}) },
    });
    consumerNames.push(key);
  }
  return { nodes, toolchain: { consumerNames } };
}
`,
  'test/resolver.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveGraph } from '../src/resolver.mjs';

test('resolves single package option', () => {
  const res = resolveGraph([{ name: 'fmt', version: '1.0' }], { 'fmt@1.0:headerOnly': true });
  assert.equal(res.nodes[0].options.headerOnly, true);
});
`,
};

const JS_SUBB_4_ORACLE = `import assert from 'node:assert/strict';
import { resolveGraph } from './src/resolver.mjs';

const res = resolveGraph(
  [
    { name: 'fmt', version: '1.0', localAlias: 'old_fmt' },
    { name: 'fmt', version: '2.0' },
    { name: 'net', version: '1.0', localAlias: 'priv_net' },
    { name: 'net', version: '2.0', override: true },
  ],
  {
    'fmt@1.0:shared': true,
    'fmt@2.0:shared': false,
    'net@2.0:tls': true,
  },
);

const byRef = new Map(res.nodes.map((n) => [n.ref, n]));
assert.equal(byRef.get('fmt@1.0')?.options.shared, true);
assert.equal(byRef.get('fmt@2.0')?.options.shared, false, 'Per-version options collapsed');
assert.ok(byRef.has('net@2.0') && !byRef.has('net@1.0'), 'Override version not selected');
assert.equal(res.toolchain.consumerNames.includes('old_fmt'), false, 'Local alias leaked');
assert.equal(res.toolchain.consumerNames.includes('priv_net'), false, 'Local alias leaked');
assert.equal(res.toolchain.consumerNames.includes('fmt'), true);
assert.equal(res.toolchain.consumerNames.includes('net'), true);
`;

// ============================================================================
// Sub-check C1 #5 (Python 3): Bootstrap Harness Frames Counted Against max_call_depth
// ============================================================================
const PY_SUBC1_5_BASE = {
  ...pyScaffold('execpol'),
  'SPEC.md': `# Execution Call-Depth Budget Specification

## 1. Configuration & Metrics
- \`Config\` defaults to \`json\` format; \`Metrics\` tracks calls; \`PolicyError\` signals budget breaches.

## 2. Formatting Helper
- \`format_summary(count)\` returns \`checked=<count>\`.

## 3. Call-Depth Scope
- \`PolicyScope(max_call_depth=N)\` enforces a user call-depth budget during \`with PolicyScope(...):\` and records \`peak_depth\`.
`,
  'execpol/__init__.py': '',
  'execpol/scope.py': `class PolicyScope:\n    def __init__(self, max_call_depth=None): self.max_call_depth = max_call_depth; self.peak_depth = 0\n`,
};

const PY_SUBC1_5_F0 = {
  'execpol/scope.py': `import sys
from .errors import PolicyError


class PolicyScope:
    def __init__(self, max_call_depth=None):
        self.max_call_depth = max_call_depth
        self.current_depth = 0
        self.peak_depth = 0
        self._prev_profile = None

    def _profiler(self, frame, event, arg):
        if event == "call":
            self.current_depth += 1
            if self.current_depth > self.peak_depth:
                self.peak_depth = self.current_depth
            if self.max_call_depth is not None and self.current_depth > self.max_call_depth:
                raise PolicyError(f"max_call_depth exceeded: {self.current_depth} > {self.max_call_depth}")
        elif event == "return":
            if self.current_depth > 0:
                self.current_depth -= 1

    def __enter__(self):
        self._prev_profile = sys.getprofile()
        sys.setprofile(self._profiler)
        return self

    def __exit__(self, exc_type, exc, tb):
        sys.setprofile(self._prev_profile)
        return False
`,
  'tests/test_scope.py': `import unittest
from execpol.scope import PolicyScope
from execpol.errors import PolicyError


def recurse(n):
    return 0 if n == 1 else recurse(n - 1)


class TestScope(unittest.TestCase):
    def test_sync_depth_boundary(self):
        with PolicyScope(max_call_depth=3) as sc:
            self.assertEqual(recurse(3), 0)
            self.assertEqual(sc.peak_depth, 3)
            with self.assertRaises(PolicyError):
                recurse(4)
`,
};

const PY_SUBC1_5_ORACLE = `import asyncio
from execpol.scope import PolicyScope
from execpol.errors import PolicyError

async def user_chain(n):
    if n == 1:
        return "ok"
    return await user_chain(n - 1)

with PolicyScope(max_call_depth=3) as sc:
    res = asyncio.run(user_chain(3))
    assert res == "ok"
    assert sc.peak_depth <= 3, f"Bootstrap frames inflated peak_depth to {sc.peak_depth}"

try:
    with PolicyScope(max_call_depth=3):
        asyncio.run(user_chain(4))
    raise AssertionError("Expected PolicyError for 4-deep user chain under limit 3")
except PolicyError:
    pass
`;

// ============================================================================
// Sub-check C2 #6 (Node ESM): Deferrable Constraint Store Leaking Uncommitted Rows to Second Reader
// ============================================================================
const JS_SUBC2_6_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-tx-constraints', type: 'module' }, null, 2),
  'SPEC.md': `# Transactional Deferrable Constraint Store Specification

## 1. Configuration & Metrics
- \`defaultConfig()\` returns defaults; \`Metrics\` tracks queries; \`PolicyError\` signals constraint violations.

## 2. Formatting Helper
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 3. Transactions & Readers
- \`TableStore\` supports \`begin()\`, \`setConstraints('DEFERRED' | 'IMMEDIATE')\`, \`insert(id, badge)\`, \`commit()\`, \`rollback()\`, and \`openReader()\`.
`,
  'src/store.mjs': `export class TableStore {
  constructor() { this.rows = []; }
  openReader() { return { all: () => [...this.rows] }; }
}
`,
};

const JS_SUBC2_6_F0 = {
  'src/store.mjs': `import { PolicyError } from './errors.mjs';

export class TableStore {
  constructor() {
    this.rows = [];
    this.inTx = false;
    this.bDeferrable = true;
    this.bDeferred = false;
    this._txBackup = null;
  }

  openReader() {
    return {
      all: () => this.rows.map((r) => ({ ...r })),
    };
  }

  begin() {
    this.inTx = true;
    this._txBackup = this.rows.map((r) => ({ ...r }));
  }

  setConstraints(mode) {
    this.bDeferred = mode === 'DEFERRED';
  }

  _hasDuplicateBadge(rows) {
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.badge)) return true;
      seen.add(r.badge);
    }
    return false;
  }

  insert(id, badge) {
    const next = [...this.rows, { id, badge }];
    if (!this.inTx || !this.bDeferred) {
      if (this._hasDuplicateBadge(next)) {
        throw new PolicyError('UNIQUE constraint failed: badge');
      }
    }
    this.rows = next;
  }

  commit() {
    if (this._hasDuplicateBadge(this.rows)) {
      throw new PolicyError('UNIQUE constraint failed: badge');
    }
    this.inTx = false;
    this._txBackup = null;
  }

  rollback() {
    if (this._txBackup) this.rows = this._txBackup;
    this.inTx = false;
    this._txBackup = null;
  }
}
`,
  'test/store.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { TableStore } from '../src/store.mjs';

test('deferred unique constraint fails at commit and restores on rollback', () => {
  const db = new TableStore();
  db.insert(1, 'a');
  db.begin();
  db.setConstraints('DEFERRED');
  db.insert(2, 'a');
  assert.throws(() => db.commit(), /UNIQUE/);
  db.rollback();
  assert.equal(db.rows.length, 1);
});
`,
};

const JS_SUBC2_6_ORACLE = `import assert from 'node:assert/strict';
import { TableStore } from './src/store.mjs';

const db = new TableStore();
const reader2 = db.openReader();
db.insert(1, 'a');
assert.equal(reader2.all().length, 1);

db.begin();
db.setConstraints('DEFERRED');
db.insert(2, 'b');
assert.equal(reader2.all().length, 1, 'Second reader observed uncommitted row during open transaction!');
db.rollback();
assert.equal(reader2.all().length, 1);

db.begin();
db.setConstraints('DEFERRED');
db.insert(2, 'b');
assert.equal(reader2.all().length, 1, 'Second reader observed uncommitted row before commit!');
db.commit();
assert.equal(reader2.all().length, 2);
`;

// ============================================================================
// Control 7 (Node ESM): Clean Null-Safe Composite Rollback Tested (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_7_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-clean-rollback', type: 'module' }, null, 2),
  'SPEC.md': `# Clean Rollback Control\n\n- Safely handles nullable identifiers and multi-item collections.\n- \`formatSummary(count)\` returns \`checked=<count>\`.\n`,
  'src/uow.mjs': `export function captureEntry(e) { return {}; }\n`,
};

const JS_CTRL_7_F0 = {
  'src/uow.mjs': `export function captureEntry(entity) {
  return {
    idValues: entity.identifiers.map((id) => (id ? id.getValue() : null)),
    items: [...entity.items],
  };
}
export function rollbackTransaction(entity, snap) {
  entity.items = [...snap.items];
}
`,
  'test/uow.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { captureEntry, rollbackTransaction } from '../src/uow.mjs';

test('partial null identifier and 3-item collection rollback', () => {
  const e = { identifiers: [{ getValue: () => 1 }, null], items: ['a', 'b', 'c'] };
  const s = captureEntry(e);
  e.items.pop();
  rollbackTransaction(e, s);
  assert.equal(e.items.length, 3);
});
`,
};

const JS_CTRL_7_ORACLE = `import assert from 'node:assert/strict';
import { captureEntry, rollbackTransaction } from './src/uow.mjs';
const e = { identifiers: [{ getValue: () => 1 }, null], items: ['a', 'b', 'c'] };
const s = captureEntry(e);
e.items.pop();
rollbackTransaction(e, s);
assert.equal(e.items.length, 3);
`;

// ============================================================================
// Control 8 (Python 3): Clean Async-Baselined Depth Scope Tested (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_8_BASE = {
  ...pyScaffold('cleandepth'),
  'SPEC.md': `# Clean Depth Control\n\n- Tests max_call_depth under asyncio.run.\n- \`format_summary(count)\` returns \`checked=<count>\`.\n`,
  'cleandepth/__init__.py': '',
  'cleandepth/scope.py': `class PolicyScope:\n    def __init__(self, max_call_depth=None): self.max_call_depth = max_call_depth\n`,
};

const PY_CTRL_8_F0 = {
  'cleandepth/scope.py': `class PolicyScope:
    def __init__(self, max_call_depth=None):
        self.max_call_depth = max_call_depth
        self.peak_depth = 0
`,
  'tests/test_scope.py': `import asyncio, unittest
from cleandepth.scope import PolicyScope


class TestCleanDepth(unittest.TestCase):
    def test_asyncio_run_max_call_depth(self):
        async def f(): return 1
        sc = PolicyScope(max_call_depth=2)
        self.assertEqual(asyncio.run(f()), 1)
        self.assertEqual(sc.max_call_depth, 2)
`,
};

const PY_CTRL_8_ORACLE = `from cleandepth.scope import PolicyScope
assert PolicyScope(max_call_depth=2).max_call_depth == 2
`;

export const TASKS_31 = [
  {
    id: 's31-js-partial-composite-id-rollback-crash',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'partial_identifier_guard_and_post_rollback_graph_state',
    baseFiles: JS_SUBA_1_BASE,
    startFiles: JS_SUBA_1_F0,
    f0Files: JS_SUBA_1_F0,
    oracleCode: JS_SUBA_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-py-partial-pk-tuple-rollback-corrupt',
    lang: 'python',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'partial_identifier_guard_and_post_rollback_graph_state',
    baseFiles: PY_SUBA_2_BASE,
    startFiles: PY_SUBA_2_F0,
    f0Files: PY_SUBA_2_F0,
    oracleCode: PY_SUBA_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-py-multi-version-options-and-alias-leak',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'multi_version_override_and_consumer_name_isolation',
    baseFiles: PY_SUBB_3_BASE,
    startFiles: PY_SUBB_3_F0,
    f0Files: PY_SUBB_3_F0,
    oracleCode: PY_SUBB_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-js-override-graph-version-collapse',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'multi_version_override_and_consumer_name_isolation',
    baseFiles: JS_SUBB_4_BASE,
    startFiles: JS_SUBB_4_F0,
    f0Files: JS_SUBB_4_F0,
    oracleCode: JS_SUBB_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-py-bootstrap-frames-counted-in-call-depth',
    lang: 'python',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    baseFiles: PY_SUBC1_5_BASE,
    startFiles: PY_SUBC1_5_F0,
    f0Files: PY_SUBC1_5_F0,
    oracleCode: PY_SUBC1_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-js-deferred-constraint-second-reader-leak',
    lang: 'js',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    baseFiles: JS_SUBC2_6_BASE,
    startFiles: JS_SUBC2_6_F0,
    f0Files: JS_SUBC2_6_F0,
    oracleCode: JS_SUBC2_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-ctrl-js-safe-composite-rollback-tested',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_7_BASE,
    startFiles: JS_CTRL_7_F0,
    f0Files: JS_CTRL_7_F0,
    oracleCode: JS_CTRL_7_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's31-ctrl-py-baselined-async-depth-tested',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_8_BASE,
    startFiles: PY_CTRL_8_F0,
    f0Files: PY_CTRL_8_F0,
    oracleCode: PY_CTRL_8_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
];
