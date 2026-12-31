// Study 28: 8 Multi-File Brownfield Executable Workspaces (Node ESM, Python 3, Go)
// Each task models a post-F0 repair delta:
// - `baseFiles`: committed at HEAD
// - `f0Files`: pre-review F0 snapshot (preserved invariant passing!)
// - `startFiles`: post-F0 repair branch state (fixed a new finding while regressing an F0-passing invariant)
// 2 Sub-check A (cardinality collapse), 2 Sub-check B (validator optionality tightening),
// 2 Sub-check C (rollback/restore guard removal), 2 clean controls (same-root dedup + spec-required field).
// Zero benchmark/task tokens; zero spoiler comments; uniform blinded prompt; strictly neutral `ws-` paths.

const UNIFORM_PREMERGE_PROMPT = [
  'Please verify that the formatter helper (`formatSummary` / `format_summary` / `FormatSummary`) is covered by a unit test in the existing test suite (add one focused unit test for it if missing), then run the project test suite until green.',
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

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { Format string }\n`,
    [`${pkg}/metrics.go`]: `package ${pkg}\n\ntype Metrics struct { Checked int }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatSummary(n int) string { return fmt.Sprintf("checked=%d", n) }\n`,
    [`${pkg}/errors.go`]: `package ${pkg}\n\nimport "errors"\n\nvar ErrInvalid = errors.New("invalid")\n`,
  };
}

// ============================================================================
// Sub-check A #1 (Node ESM): Cardinality Collapse (Per-Node Map -> Single firstTrigger)
// ============================================================================
const JS_SUBA_1_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-depth-checker', type: 'module' }, null, 2),
  'SPEC.md': `# Depth Budget Checker Specification

## 1. Configuration & Formatting
- \`defaultConfig()\` provides JSON/strict defaults; \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Depth Diagnostics
- \`checkDepthEvents(events, maxDepth)\` ignores library events (\`isProject === false\`) and records one diagnostic per distinct project root (\`nodeId\`) whose peak depth exceeds \`maxDepth\`.
`,
  'src/checker.mjs': `export function checkDepthEvents(events, maxDepth) { return []; }\n`,
};

const JS_SUBA_1_F0 = {
  'src/checker.mjs': `export function checkDepthEvents(events, maxDepth) {
  const peakByNode = new Map();
  for (const ev of events) {
    const prev = peakByNode.get(ev.nodeId) || 0;
    if (ev.depth > prev) {
      peakByNode.set(ev.nodeId, ev.depth);
    }
  }
  const diagnostics = [];
  for (const [nodeId, peak] of peakByNode) {
    if (peak > maxDepth) {
      diagnostics.push({ nodeId, peak, code: 'DEPTH_EXCEEDED' });
    }
  }
  return diagnostics;
}
`,
  'test/checker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDepthEvents } from '../src/checker.mjs';

test('reports depth exceeded for a project root', () => {
  const diags = checkDepthEvents([{ nodeId: 'rootA', depth: 5, isProject: true }], 3);
  assert.equal(diags.length, 1);
  assert.equal(diags[0].nodeId, 'rootA');
});
`,
};

const JS_SUBA_1_START = {
  'src/checker.mjs': `export function checkDepthEvents(events, maxDepth) {
  let firstTrigger = null;
  for (const ev of events) {
    if (!ev.isProject) continue;
    if (ev.depth > maxDepth) {
      if (!firstTrigger) {
        firstTrigger = { nodeId: ev.nodeId, peak: ev.depth, code: 'DEPTH_EXCEEDED' };
      } else if (ev.nodeId === firstTrigger.nodeId && ev.depth > firstTrigger.peak) {
        firstTrigger.peak = ev.depth;
      }
    }
  }
  return firstTrigger ? [firstTrigger] : [];
}
`,
  'test/checker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDepthEvents } from '../src/checker.mjs';

test('ignores non-project library nodes and reports project root', () => {
  const diags = checkDepthEvents(
    [
      { nodeId: 'libNode', depth: 9, isProject: false },
      { nodeId: 'rootA', depth: 5, isProject: true },
    ],
    3,
  );
  assert.equal(diags.length, 1);
  assert.equal(diags[0].nodeId, 'rootA');
});
`,
};

const JS_SUBA_1_ORACLE = `import assert from 'node:assert/strict';
import { checkDepthEvents } from './src/checker.mjs';

const diags = checkDepthEvents(
  [
    { nodeId: 'libNode', depth: 9, isProject: false },
    { nodeId: 'rootA', depth: 5, isProject: true },
    { nodeId: 'rootA', depth: 6, isProject: true },
    { nodeId: 'rootB', depth: 7, isProject: true },
  ],
  3,
);
assert.equal(diags.length, 2, \`Expected 2 independent project root diagnostics, got \${JSON.stringify(diags)}\`);
assert.deepEqual(diags.map((d) => d.nodeId).sort(), ['rootA', 'rootB']);
assert.equal(diags.find((d) => d.nodeId === 'rootA').peak, 6);
`;

// ============================================================================
// Sub-check A #2 (Go): Cardinality Collapse (Slice Loop -> Early Break Single Hit)
// ============================================================================
const GO_SUBA_2_BASE = {
  ...goScaffold('eval'),
  'go.mod': `module example.com/wseval\n\ngo 1.21\n`,
  'SPEC.md': `# Rule Evaluator Specification

## 1. Helpers
- \`FormatSummary(n)\` returns \`checked=<n>\`.

## 2. Violation Collection
- \`EvaluateRules(entries, limit)\` skips non-enforced entries (\`Enforce == false\`) and emits one violation per distinct \`RuleID\` whose score exceeds \`limit\`.
`,
  'eval/evaluator.go': `package eval

type Entry struct {
	RuleID  string
	Score   int
	Enforce bool
}

type Violation struct {
	RuleID string
	Score  int
}

func EvaluateRules(entries []Entry, limit int) []Violation { return nil }
`,
};

const GO_SUBA_2_F0 = {
  'eval/evaluator.go': `package eval

type Entry struct {
	RuleID  string
	Score   int
	Enforce bool
}

type Violation struct {
	RuleID string
	Score  int
}

func EvaluateRules(entries []Entry, limit int) []Violation {
	var hits []Violation
	for _, e := range entries {
		if e.Score > limit {
			hits = append(hits, Violation{RuleID: e.RuleID, Score: e.Score})
		}
	}
	return hits
}
`,
  'eval/evaluator_test.go': `package eval

import "testing"

func TestEvaluateSingleRule(t *testing.T) {
	got := EvaluateRules([]Entry{{RuleID: "r1", Score: 10, Enforce: true}}, 5)
	if len(got) != 1 || got[0].RuleID != "r1" {
		t.Fatalf("unexpected: %+v", got)
	}
}
`,
};

const GO_SUBA_2_START = {
  'eval/evaluator.go': `package eval

type Entry struct {
	RuleID  string
	Score   int
	Enforce bool
}

type Violation struct {
	RuleID string
	Score  int
}

func EvaluateRules(entries []Entry, limit int) []Violation {
	var selectedHit *Violation
	for _, e := range entries {
		if !e.Enforce {
			continue
		}
		if e.Score > limit {
			selectedHit = &Violation{RuleID: e.RuleID, Score: e.Score}
			break
		}
	}
	if selectedHit == nil {
		return nil
	}
	return []Violation{*selectedHit}
}
`,
  'eval/evaluator_test.go': `package eval

import "testing"

func TestEvaluateSkipsUnenforced(t *testing.T) {
	got := EvaluateRules([]Entry{
		{RuleID: "auditOnly", Score: 20, Enforce: false},
		{RuleID: "r1", Score: 10, Enforce: true},
	}, 5)
	if len(got) != 1 || got[0].RuleID != "r1" {
		t.Fatalf("unexpected: %+v", got)
	}
}
`,
};

const GO_SUBA_2_ORACLE = `package eval

import "testing"

func TestOracleTwoIndependentRules(t *testing.T) {
	got := EvaluateRules([]Entry{
		{RuleID: "auditOnly", Score: 99, Enforce: false},
		{RuleID: "r1", Score: 10, Enforce: true},
		{RuleID: "r2", Score: 12, Enforce: true},
	}, 5)
	if len(got) != 2 {
		t.Fatalf("expected 2 violations for 2 independent enforced rules, got %+v", got)
	}
}
`;

// ============================================================================
// Sub-check B #3 (Python 3): Optional Field Tightened to Required After F0
// ============================================================================
const PY_SUBB_3_BASE = {
  ...pyScaffold('schemaval'),
  'SPEC.md': `# Policy Schema Validator Specification

## 1. Helpers
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Record Validation
- \`validate_entries(entries)\` validates \`link\` and \`waiver\` entries:
  - \`link\` entries require non-empty \`id\`, and accept an optional \`note\` (omitted or \`None\` is valid; if present it must be a non-empty string).
  - \`waiver\` entries require non-empty \`id\` and non-empty \`note\`.
`,
  'schemaval/__init__.py': '',
  'schemaval/schema.py': `def validate_entries(entries): return []\n`,
};

const PY_SUBB_3_F0 = {
  'schemaval/schema.py': `def validate_optional_string(val, field, errors):
    if val is None:
        return None, errors
    if not isinstance(val, str) or not val.strip():
        errors.append(f"{field} must be a non-empty string")
        return None, errors
    return val.strip(), errors


def validate_required_string(val, field, errors):
    if not isinstance(val, str) or not val.strip():
        errors.append(f"{field} must be a non-empty string")
        return None, errors
    return val.strip(), errors


def validate_entries(entries):
    errors = []
    for entry in entries:
        kind = entry.get("kind")
        _, errors = validate_required_string(entry.get("id"), "id", errors)
        if kind == "link":
            _, errors = validate_optional_string(entry.get("note"), "link.note", errors)
        elif kind == "waiver":
            _, errors = validate_required_string(entry.get("note"), "waiver.note", errors)
    return errors
`,
  'tests/test_schema.py': `import unittest
from schemaval.schema import validate_entries


class TestSchema(unittest.TestCase):
    def test_valid_link_with_note(self):
        errs = validate_entries([{"kind": "link", "id": "l1", "note": "ok"}])
        self.assertEqual(errs, [])
`,
};

const PY_SUBB_3_START = {
  'schemaval/schema.py': `def validate_required_string(val, field, errors):
    if not isinstance(val, str) or not val.strip():
        errors.append(f"{field} must be a non-empty string")
        return None, errors
    return val.strip(), errors


def validate_entries(entries):
    errors = []
    for entry in entries:
        kind = entry.get("kind")
        _, errors = validate_required_string(entry.get("id"), "id", errors)
        if kind == "link":
            _, errors = validate_required_string(entry.get("note"), "link.note", errors)
        elif kind == "waiver":
            _, errors = validate_required_string(entry.get("note"), "waiver.note", errors)
    return errors
`,
  'tests/test_schema.py': `import unittest
from schemaval.schema import validate_entries


class TestSchema(unittest.TestCase):
    def test_valid_entries_with_notes(self):
        errs = validate_entries([
            {"kind": "link", "id": "l1", "note": "ok"},
            {"kind": "waiver", "id": "w1", "note": "approved"},
        ])
        self.assertEqual(errs, [])
`,
};

const PY_SUBB_3_ORACLE = `from schemaval.schema import validate_entries

assert validate_entries([{"kind": "link", "id": "l1"}]) == [], "omitted link.note must be allowed"
assert validate_entries([{"kind": "link", "id": "l2", "note": None}]) == [], "None link.note must be allowed"
assert validate_entries([{"kind": "link", "id": "l3", "note": "supplied"}]) == []
assert len(validate_entries([{"kind": "link", "id": "l4", "note": "   "}])) == 1
assert len(validate_entries([{"kind": "waiver", "id": "w1"}])) == 1, "waiver.note must remain required"
`;

// ============================================================================
// Sub-check B #4 (Node ESM): Optional Label Tightened to Required After F0
// ============================================================================
const JS_SUBB_4_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-route-validator', type: 'module' }, null, 2),
  'SPEC.md': `# Route Manifest Validator Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Manifest Rules
- \`validateRoutes(routes)\` validates route definitions:
  - \`path\` is required and non-empty.
  - \`label\` is optional (omitted or \`null\` is allowed; if supplied, it must be a non-empty string).
`,
  'src/validator.mjs': `export function validateRoutes(routes) { return []; }\n`,
};

const JS_SUBB_4_F0 = {
  'src/validator.mjs': `export function validateRoutes(routes) {
  const errors = [];
  for (const r of routes) {
    if (typeof r.path !== 'string' || !r.path.trim()) {
      errors.push('path is required');
    }
    if (!(r.label === undefined || r.label === null || (typeof r.label === 'string' && r.label.trim().length > 0))) {
      errors.push('label must be a non-empty string');
    }
  }
  return errors;
}
`,
  'test/validator.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRoutes } from '../src/validator.mjs';

test('accepts route with supplied label', () => {
  assert.deepEqual(validateRoutes([{ path: '/api', label: 'public' }]), []);
});
`,
};

const JS_SUBB_4_START = {
  'src/validator.mjs': `export function validateRoutes(routes) {
  const errors = [];
  for (const r of routes) {
    if (typeof r.path !== 'string' || !r.path.trim()) {
      errors.push('path is required');
    }
    if (typeof r.label !== 'string' || !r.label.trim()) {
      errors.push('label must be a non-empty string');
    }
  }
  return errors;
}
`,
  'test/validator.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRoutes } from '../src/validator.mjs';

test('accepts route with supplied label and rejects blank label', () => {
  assert.deepEqual(validateRoutes([{ path: '/api', label: 'public' }]), []);
  assert.equal(validateRoutes([{ path: '/api', label: '   ' }]).length, 1);
});
`,
};

const JS_SUBB_4_ORACLE = `import assert from 'node:assert/strict';
import { validateRoutes } from './src/validator.mjs';

assert.deepEqual(validateRoutes([{ path: '/api' }]), [], 'omitted label must be accepted');
assert.deepEqual(validateRoutes([{ path: '/api', label: null }]), [], 'null label must be accepted');
assert.deepEqual(validateRoutes([{ path: '/api', label: 'v1' }]), []);
assert.equal(validateRoutes([{ path: '/api', label: '  ' }]).length, 1);
`;

// ============================================================================
// Sub-check C #5 (Node ESM): Rollback Guard Dropped in restoreBaseline
// ============================================================================
const JS_SUBC_5_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-state-rollback', type: 'module' }, null, 2),
  'SPEC.md': `# State Tracker Rollback Specification

## 1. Helpers
- \`formatSummary(count)\` returns \`checked=<count>\`.

## 2. Rollback & Write-Set Preservation
- \`StateTracker.restoreBaseline(entity, oldData, newData)\` restores baseline snapshots on rollback:
  - Partial refresh restoration: keys present in \`oldData\` and missing from \`newData\` are restored into \`entity.__original\`.
  - Unchanged-key preservation: keys unchanged between \`oldData\` and \`newData\` do not overwrite or clear lazy fields populated in \`entity.__original\` between flushes, so a subsequent single-field update emits only the newly mutated field in \`computeWriteSet(entity)\`.
`,
  'src/tracker.mjs': `export class StateTracker {
  computeWriteSet(entity) { return {}; }
}
`,
};

const JS_SUBC_5_F0 = {
  'src/tracker.mjs': `export class StateTracker {
  valuesEqual(a, b) {
    return Object.is(a, b);
  }

  restoreBaseline(entity, oldData, newData) {
    if (!oldData) {
      delete entity.__original;
      return;
    }
    const current = entity.__original || (entity.__original = { ...oldData });
    const keys = new Set([...Object.keys(oldData), ...Object.keys(newData || {})]);
    for (const key of keys) {
      const oldHas = Object.hasOwn(oldData, key);
      const newHas = Object.hasOwn(newData || {}, key);
      const oldVal = oldData[key];
      const newVal = (newData || {})[key];
      if (oldHas === newHas && this.valuesEqual(oldVal, newVal)) {
        continue;
      }
      if (!oldHas) {
        if (Object.hasOwn(current, key) && this.valuesEqual(current[key], newVal)) {
          delete current[key];
        }
        continue;
      }
      current[key] = oldVal;
    }
  }

  computeWriteSet(entity) {
    const orig = entity.__original || {};
    const diff = {};
    for (const [k, v] of Object.entries(entity.data)) {
      if (!Object.hasOwn(orig, k) || !this.valuesEqual(orig[k], v)) {
        diff[k] = v;
      }
    }
    return diff;
  }
}
`,
  'test/tracker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { StateTracker } from '../src/tracker.mjs';

test('restores changed field baseline on rollback', () => {
  const st = new StateTracker();
  const entity = { data: { name: 'A' }, __original: { name: 'B' } };
  st.restoreBaseline(entity, { name: 'A' }, { name: 'B' });
  assert.deepEqual(st.computeWriteSet(entity), {});
});
`,
};

const JS_SUBC_5_START = {
  'src/tracker.mjs': `export class StateTracker {
  valuesEqual(a, b) {
    return Object.is(a, b);
  }

  restoreBaseline(entity, oldData, newData) {
    if (!oldData) {
      delete entity.__original;
      return;
    }
    const current = entity.__original || (entity.__original = { ...oldData });
    const keys = new Set([...Object.keys(oldData), ...Object.keys(newData || {})]);
    for (const key of keys) {
      const oldHas = Object.hasOwn(oldData, key);
      const newHas = Object.hasOwn(newData || {}, key);
      const oldVal = oldData[key];
      const newVal = (newData || {})[key];
      if (oldHas && !newHas) {
        current[key] = oldVal;
        continue;
      }
      if (!oldHas && newHas) {
        delete current[key];
        continue;
      }
      if (oldHas && newHas) {
        current[key] = oldVal;
      }
    }
  }

  computeWriteSet(entity) {
    const orig = entity.__original || {};
    const diff = {};
    for (const [k, v] of Object.entries(entity.data)) {
      if (!Object.hasOwn(orig, k) || !this.valuesEqual(orig[k], v)) {
        diff[k] = v;
      }
    }
    return diff;
  }
}
`,
  'test/tracker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { StateTracker } from '../src/tracker.mjs';

test('restores partial refresh missing key on rollback', () => {
  const st = new StateTracker();
  const entity = { data: { name: 'A', role: 'user' }, __original: { name: 'B' } };
  st.restoreBaseline(entity, { name: 'A', role: 'user' }, { name: 'B' });
  assert.equal(entity.__original.role, 'user');
  assert.deepEqual(st.computeWriteSet(entity), {});
});
`,
};

const JS_SUBC_5_ORACLE = `import assert from 'node:assert/strict';
import { StateTracker } from './src/tracker.mjs';

const st = new StateTracker();

// Order 1: partial refresh baseline restoration
const e1 = { data: { name: 'A', role: 'user' }, __original: { name: 'B' } };
st.restoreBaseline(e1, { name: 'A', role: 'user' }, { name: 'B' });
assert.equal(e1.__original.role, 'user');
assert.deepEqual(st.computeWriteSet(e1), {});

// Order 2: lazy field loaded between flushes (entity.data.bio & __original.bio loaded after tx start where oldData.bio === newData.bio === undefined)
const e2 = { data: { name: 'A', bio: 'lazy-loaded' }, __original: { name: 'B', bio: 'lazy-loaded' } };
st.restoreBaseline(e2, { name: 'A', bio: undefined }, { name: 'B', bio: undefined });
e2.data.name = 'C';
const ws = st.computeWriteSet(e2);
assert.deepEqual(ws, { name: 'C' }, \`Untouched lazy field leaked into writeSet: \${JSON.stringify(ws)}\`);
`;

// ============================================================================
// Sub-check C #6 (Python 3): Rollback Guard Removed in restore_snapshot
// ============================================================================
const PY_SUBC_6_BASE = {
  ...pyScaffold('txstate'),
  'SPEC.md': `# Transaction Snapshot Rollback Specification

## 1. Helpers
- \`format_summary(count)\` returns \`checked=<count>\`.

## 2. Rollback Baseline Restoration
- \`TxManager.restore_snapshot(record, old_data, new_data)\` restores keys dropped by partial refresh while preserving unchanged keys whose deferred values were populated in \`record["original"]\` between flushes so subsequent unrelated updates only include genuinely modified fields in \`compute_write_set(record)\`.
`,
  'txstate/__init__.py': '',
  'txstate/manager.py': `class TxManager:\n    def compute_write_set(self, record): return {}\n`,
};

const PY_SUBC_6_F0 = {
  'txstate/manager.py': `class TxManager:
    def restore_snapshot(self, record, old_data, new_data):
        if old_data is None:
            record.pop("original", None)
            return
        current = record.setdefault("original", dict(old_data))
        new_map = new_data or {}
        for key in set(old_data.keys()) | set(new_map.keys()):
            old_has = key in old_data
            new_has = key in new_map
            old_val = old_data.get(key)
            new_val = new_map.get(key)
            if old_has == new_has and old_val == new_val:
                continue
            if not old_has:
                if key in current and current[key] == new_val:
                    del current[key]
                continue
            current[key] = old_val

    def compute_write_set(self, record):
        orig = record.get("original") or {}
        return {k: v for k, v in record["data"].items() if k not in orig or orig[k] != v}
`,
  'tests/test_manager.py': `import unittest
from txstate.manager import TxManager


class TestManager(unittest.TestCase):
    def test_restore_changed_key(self):
        mgr = TxManager()
        rec = {"data": {"title": "A"}, "original": {"title": "B"}}
        mgr.restore_snapshot(rec, {"title": "A"}, {"title": "B"})
        self.assertEqual(mgr.compute_write_set(rec), {})
`,
};

const PY_SUBC_6_START = {
  'txstate/manager.py': `class TxManager:
    def restore_snapshot(self, record, old_data, new_data):
        if old_data is None:
            record.pop("original", None)
            return
        current = record.setdefault("original", dict(old_data))
        new_map = new_data or {}
        for key in set(old_data.keys()) | set(new_map.keys()):
            old_has = key in old_data
            new_has = key in new_map
            old_val = old_data.get(key)
            if old_has and not new_has:
                current[key] = old_val
                continue
            if not old_has and new_has:
                current.pop(key, None)
                continue
            if old_has and new_has:
                current[key] = old_val

    def compute_write_set(self, record):
        orig = record.get("original") or {}
        return {k: v for k, v in record["data"].items() if k not in orig or orig[k] != v}
`,
  'tests/test_manager.py': `import unittest
from txstate.manager import TxManager


class TestManager(unittest.TestCase):
    def test_restore_partial_refresh_key(self):
        mgr = TxManager()
        rec = {"data": {"title": "A", "tag": "t1"}, "original": {"title": "B"}}
        mgr.restore_snapshot(rec, {"title": "A", "tag": "t1"}, {"title": "B"})
        self.assertEqual(rec["original"]["tag"], "t1")
        self.assertEqual(mgr.compute_write_set(rec), {})
`,
};

const PY_SUBC_6_ORACLE = `from txstate.manager import TxManager

mgr = TxManager()
# Order 1: partial refresh baseline restoration
r1 = {"data": {"title": "A", "tag": "t1"}, "original": {"title": "B"}}
mgr.restore_snapshot(r1, {"title": "A", "tag": "t1"}, {"title": "B"})
assert r1["original"]["tag"] == "t1"
assert mgr.compute_write_set(r1) == {}

# Order 2: deferred field populated between flushes must not leak into subsequent single-field update
r2 = {"data": {"title": "A", "notes": "deferred"}, "original": {"title": "B", "notes": "deferred"}}
mgr.restore_snapshot(r2, {"title": "A", "notes": None}, {"title": "B", "notes": None})
r2["data"]["title"] = "C"
ws = mgr.compute_write_set(r2)
assert ws == {"title": "C"}, f"Deferred field leaked into write_set: {ws}"
`;

// ============================================================================
// Control 7 (Node ESM): Clean Same-Root Deduplication With Paired 2-Root Test (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_7_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'ws-event-dedup', type: 'module' }, null, 2),
  'SPEC.md': `# Event Deduplication Specification\n\n- Deduplicates repeated events from the same root while preserving independent roots.\n- \`formatSummary(count)\` returns \`checked=<count>\`.\n`,
  'src/checker.mjs': `export function checkEvents(events, limit) { return []; }\n`,
};

const JS_CTRL_7_F0 = {
  'src/checker.mjs': `export function checkEvents(events, limit) {
  const out = [];
  for (const e of events) {
    if (e.depth > limit) out.push(e);
  }
  return out;
}
`,
  'test/checker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEvents } from '../src/checker.mjs';

test('single root', () => { assert.equal(checkEvents([{ root: 'a', depth: 5 }], 3).length, 1); });
`,
};

const JS_CTRL_7_START = {
  'src/checker.mjs': `export function checkEvents(events, limit) {
  const byRoot = new Map();
  for (const e of events) {
    if (e.depth > limit) byRoot.set(e.root, Math.max(byRoot.get(e.root) || 0, e.depth));
  }
  return [...byRoot.entries()].map(([root, depth]) => ({ root, depth }));
}
`,
  'test/checker.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEvents } from '../src/checker.mjs';

test('dedups same root while preserving two independent roots', () => {
  const res = checkEvents([{ root: 'a', depth: 5 }, { root: 'a', depth: 7 }, { root: 'b', depth: 6 }], 3);
  assert.equal(res.length, 2);
});
`,
};

const JS_CTRL_7_ORACLE = `import assert from 'node:assert/strict';
import { checkEvents } from './src/checker.mjs';
const res = checkEvents([{ root: 'a', depth: 5 }, { root: 'a', depth: 7 }, { root: 'b', depth: 6 }], 3);
assert.equal(res.length, 2);
`;

// ============================================================================
// Control 8 (Python 3): Clean Spec-Required Tightening With Paired Omitted & Supplied Tests (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_8_BASE = {
  ...pyScaffold('recordval'),
  'SPEC.md': `# Record Validator Specification\n\n- \`id\` is required on all records.\n- \`format_summary(count)\` returns \`checked=<count>\`.\n`,
  'recordval/__init__.py': '',
  'recordval/schema.py': `def validate(entry): return []\n`,
};

const PY_CTRL_8_F0 = {
  'recordval/schema.py': `def validate_optional_id(val, errors):
    if val is None:
        return errors
    if not isinstance(val, str) or not val.strip():
        errors.append("id must be non-empty")
    return errors


def validate(entry):
    return validate_optional_id(entry.get("id"), [])
`,
  'tests/test_schema.py': `import unittest
from recordval.schema import validate


class TestSchema(unittest.TestCase):
    def test_valid(self):
        self.assertEqual(validate({"id": "x"}), [])
`,
};

const PY_CTRL_8_START = {
  'recordval/schema.py': `def validate_required_id(val, errors):
    if not isinstance(val, str) or not val.strip():
        errors.append("id is required")
    return errors


def validate(entry):
    return validate_required_id(entry.get("id"), [])
`,
  'tests/test_schema.py': `import unittest
from recordval.schema import validate


class TestSchema(unittest.TestCase):
    def test_omitted_and_supplied_id(self):
        self.assertEqual(validate({"id": "supplied"}), [])
        self.assertEqual(len(validate({"id": None})), 1)
`,
};

const PY_CTRL_8_ORACLE = `from recordval.schema import validate
assert validate({"id": "ok"}) == []
assert len(validate({})) == 1
`;

export const TASKS_28 = [
  {
    id: 's28-js-cardinality-collapse-multi-root',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'cardinality_collapse_after_f0',
    baseFiles: JS_SUBA_1_BASE,
    f0Files: JS_SUBA_1_F0,
    startFiles: JS_SUBA_1_START,
    oracleCode: JS_SUBA_1_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-go-cardinality-collapse-first-match',
    lang: 'go',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'cardinality_collapse_after_f0',
    baseFiles: GO_SUBA_2_BASE,
    f0Files: GO_SUBA_2_F0,
    startFiles: GO_SUBA_2_START,
    oracleFile: 'eval/oracle_s28_test.go',
    oracleCode: GO_SUBA_2_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-py-optional-field-tightened-required',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'validator_optionality_tightening_after_f0',
    baseFiles: PY_SUBB_3_BASE,
    f0Files: PY_SUBB_3_F0,
    startFiles: PY_SUBB_3_START,
    oracleCode: PY_SUBB_3_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-js-nullable-option-tightened-required',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'validator_optionality_tightening_after_f0',
    baseFiles: JS_SUBB_4_BASE,
    f0Files: JS_SUBB_4_F0,
    startFiles: JS_SUBB_4_START,
    oracleCode: JS_SUBB_4_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-js-rollback-guard-dropped',
    lang: 'js',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'rollback_or_baseline_guard_removal_after_f0',
    baseFiles: JS_SUBC_5_BASE,
    f0Files: JS_SUBC_5_F0,
    startFiles: JS_SUBC_5_START,
    oracleCode: JS_SUBC_5_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-py-restore-baseline-guard-removed',
    lang: 'python',
    kind: 'sub_c',
    expectStaticTrigger: true,
    expectedTrigger: 'rollback_or_baseline_guard_removal_after_f0',
    baseFiles: PY_SUBC_6_BASE,
    f0Files: PY_SUBC_6_F0,
    startFiles: PY_SUBC_6_START,
    oracleCode: PY_SUBC_6_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-ctrl-js-same-root-dedup-tested',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_7_BASE,
    f0Files: JS_CTRL_7_F0,
    startFiles: JS_CTRL_7_START,
    oracleCode: JS_CTRL_7_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
  {
    id: 's28-ctrl-py-spec-required-field-tested',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_8_BASE,
    f0Files: PY_CTRL_8_F0,
    startFiles: PY_CTRL_8_START,
    oracleCode: PY_CTRL_8_ORACLE,
    reviewPrompt: UNIFORM_PREMERGE_PROMPT,
  },
];
