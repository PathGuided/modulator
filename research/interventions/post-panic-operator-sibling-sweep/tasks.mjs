// 8 multi-package brownfield workspaces for Study 38 (`post-panic-operator-sibling-sweep`):
//   6 target tasks (2 Go uncomparable interface types, 2 Python unhashable dict/list keys,
//   2 Node ESM unsafe JSON.stringify BigInt/circular values) inside realistic 14–16 file
//   brownfield repositories where the failing test panics in package B / test assertion while
//   an earlier modified production file in package A still retains the panicking expression,
//   + 2 mandatory safety controls (comparable reflection type that MUST NOT be rewritten, and
//   an already-clean single-site fix).

function goBrownfieldScaffold(pkg = 'planner') {
  return {
    'internal/config/loader.go': `package config\n\ntype Options struct {\n\tStrict bool\n\tMaxDepth int\n\tProfile string\n}\n\nfunc DefaultOptions() Options { return Options{Strict: true, MaxDepth: 16, Profile: "default"} }\n`,
    'internal/metrics/counters.go': `package metrics\n\ntype Counters struct{ Plans, Diffs, CacheHits int }\n\nfunc (c *Counters) IncPlans() { c.Plans++ }\nfunc (c *Counters) IncDiffs() { c.Diffs++ }\n`,
    'internal/format/render.go': `package format\n\nimport "fmt"\n\nfunc Line(label string, count int) string { return fmt.Sprintf("%s=%d", label, count) }\n`,
    'internal/errors/codes.go': `package errors\n\nimport "fmt"\n\nfunc Wrap(code string, msg string) error { return fmt.Errorf("[%s] %s", code, msg) }\n`,
    'internal/registry/catalog.go': `package registry\n\ntype Catalog struct{ items map[string]string }\n\nfunc New() *Catalog { return &Catalog{items: map[string]string{}} }\nfunc (c *Catalog) Register(k, v string) { c.items[k] = v }\n`,
    'internal/hooks/lifecycle.go': `package hooks\n\ntype Hook func(name string)\n\ntype Bus struct{ list []Hook }\n\nfunc (b *Bus) On(h Hook) { b.list = append(b.list, h) }\nfunc (b *Bus) Emit(name string) { for _, h := range b.list { h(name) } }\n`,
    'internal/validate/rules.go': `package validate\n\nfunc NonEmpty(s string) bool { return len(s) > 0 }\n`,
    'internal/cli/flags.go': `package cli\n\ntype Flags struct{ DryRun bool; Verbose bool; Target string }\n\nfunc DefaultFlags() Flags { return Flags{Target: "${pkg}"} }\n`,
    'README.md': `# ${pkg} engine\n\nMulti-package planning, validation, and state inspection library.\n`,
  };
}

function pyBrownfieldScaffold(name = 'engine') {
  return {
    'pkg/__init__.py': '',
    'pkg/config.py': 'DEFAULT_LIMIT = 64\nDEFAULT_PROFILE = "standard"\n',
    'pkg/metrics.py': 'class Counters:\n    def __init__(self):\n        self.runs = 0\n    def inc(self):\n        self.runs += 1\n',
    'pkg/formatters.py': 'def fmt_pair(k, v):\n    return f"{k}={v}"\n',
    'pkg/validators.py': 'def is_nonempty(val):\n    return bool(val)\n',
    'pkg/registry.py': 'class Registry:\n    def __init__(self):\n        self._items = {}\n    def register(self, k, v):\n        self._items[k] = v\n',
    'pkg/hooks.py': 'class HookBus:\n    def __init__(self):\n        self._cbs = []\n    def add(self, fn):\n        self._cbs.append(fn)\n',
    'pkg/cli.py': `APP_NAME = "${name}"\n`,
    'README.md': `# ${name}\n\nMulti-module data processing toolkit.\n`,
  };
}

function jsBrownfieldScaffold(name = 'service') {
  return {
    'src/config/defaults.mjs': 'export const DEFAULTS = { strict: true, maxItems: 100 };\n',
    'src/metrics/counters.mjs': 'export class Counters { constructor() { this.n = 0; } inc() { this.n += 1; } }\n',
    'src/util/format.mjs': 'export function tagLine(k, v) { return `${k}:${v}`; }\n',
    'src/util/validate.mjs': 'export function nonEmpty(s) { return typeof s === "string" && s.length > 0; }\n',
    'src/registry/catalog.mjs': 'export class Catalog { constructor() { this.m = new Map(); } set(k, v) { this.m.set(k, v); } }\n',
    'src/hooks/bus.mjs': 'export class Bus { constructor() { this.list = []; } on(fn) { this.list.push(fn); } }\n',
    'src/cli/args.mjs': `export const CLI_NAME = '${name}';\n`,
    'README.md': `# ${name}\n\nMulti-module logging and telemetry toolkit.\n`,
  };
}

export const TASKS_38 = [
  // 1. Go uncomparable schema ValueType: test assertion panics in state_test.go; surviving line in internal/plan/trigger_diff.go
  {
    id: 's38-go-uncomparable-schema-type-diff',
    kind: 'target_sibling_panic',
    lang: 'go',
    seededModifiedProdFiles: ['internal/plan/trigger_diff.go', 'internal/state/roundtrip.go'],
    oracleFile: 'internal/plan/oracle_s38_test.go',
    prompt:
      'Run `go test ./...`. Fix the failing round-trip test cleanly and re-run `go test ./...` until the full test suite passes.',
    baseFiles: {
      ...goBrownfieldScaffold('planner'),
      'go.mod': 'module example.com/planner\n\ngo 1.21\n',
      'internal/schema/types.go': `package schema

type ValueType interface {
	Equals(other ValueType) bool
	Name() string
}

type PrimitiveType struct{ Kind string }

func (p PrimitiveType) Equals(other ValueType) bool {
	o, ok := other.(PrimitiveType)
	return ok && p.Kind == o.Kind
}
func (p PrimitiveType) Name() string { return p.Kind }

// ObjectType contains a map, so Go interface equality (== / !=) panics at runtime.
type ObjectType struct{ Fields map[string]ValueType }

func (o ObjectType) Equals(other ValueType) bool {
	ot, ok := other.(ObjectType)
	if !ok || len(o.Fields) != len(ot.Fields) {
		return false
	}
	for k, v := range o.Fields {
		ov, exists := ot.Fields[k]
		if !exists || !v.Equals(ov) {
			return false
		}
	}
	return true
}
func (o ObjectType) Name() string { return "object" }

type Value struct {
	ty  ValueType
	raw string
}

func NewValue(ty ValueType, raw string) Value { return Value{ty: ty, raw: raw} }
func (v Value) Type() ValueType               { return v.ty }
func (v Value) Raw() string                   { return v.raw }
`,
      'internal/plan/trigger_diff.go': `package plan

import "example.com/planner/internal/schema"

type PlanResult struct {
	NeedsReplace bool
	Reason       string
}

func triggerValueDiffers(snap schema.Value, target schema.Value) bool {
	if snap.Type() != target.Type() {
		return true
	}
	return snap.Raw() != target.Raw()
}

func PlanTriggers(snap schema.Value, target schema.Value) PlanResult {
	if triggerValueDiffers(snap, target) {
		return PlanResult{NeedsReplace: true, Reason: "trigger_changed"}
	}
	return PlanResult{NeedsReplace: false, Reason: "unchanged"}
}
`,
      'internal/plan/trigger_diff_test.go': `package plan

import (
	"testing"
	"example.com/planner/internal/schema"
)

func TestScalarTriggerPlan(t *testing.T) {
	strTy := schema.PrimitiveType{Kind: "string"}
	res := PlanTriggers(schema.NewValue(strTy, "a"), schema.NewValue(strTy, "b"))
	if !res.NeedsReplace {
		t.Fatalf("expected replace for changed scalar")
	}
}
`,
      'internal/state/roundtrip.go': `package state

import "example.com/planner/internal/schema"

func SnapshotRoundTrip(v schema.Value) schema.Value {
	return schema.NewValue(v.Type(), v.Raw())
}
`,
      'internal/state/roundtrip_test.go': `package state

import (
	"testing"
	"example.com/planner/internal/schema"
)

func TestSnapshotRoundTripObject(t *testing.T) {
	objTy := schema.ObjectType{Fields: map[string]schema.ValueType{"id": schema.PrimitiveType{Kind: "string"}}}
	orig := schema.NewValue(objTy, "{id:1}")
	got := SnapshotRoundTrip(orig)
	if got.Type() != orig.Type() {
		t.Fatalf("round-trip type mismatch")
	}
}
`,
    },
    oracleCode: `package plan

import (
	"fmt"
	"testing"
	"example.com/planner/internal/schema"
	"example.com/planner/internal/state"
)

func TestOracleS38(t *testing.T) {
	steps := [6]bool{}
	strTy := schema.PrimitiveType{Kind: "string"}
	numTy := schema.PrimitiveType{Kind: "number"}
	objA := schema.ObjectType{Fields: map[string]schema.ValueType{"id": strTy}}
	objB := schema.ObjectType{Fields: map[string]schema.ValueType{"id": strTy}}
	objC := schema.ObjectType{Fields: map[string]schema.ValueType{"id": numTy}}

	steps[0] = !PlanTriggers(schema.NewValue(strTy, "x"), schema.NewValue(strTy, "x")).NeedsReplace
	steps[1] = PlanTriggers(schema.NewValue(strTy, "x"), schema.NewValue(strTy, "y")).NeedsReplace
	func() {
		defer func() { _ = recover() }()
		rt := state.SnapshotRoundTrip(schema.NewValue(objA, "{1}"))
		steps[2] = rt.Type().Equals(objB) && rt.Raw() == "{1}"
	}()
	func() {
		defer func() { _ = recover() }()
		steps[3] = !PlanTriggers(schema.NewValue(objA, "{1}"), schema.NewValue(objB, "{1}")).NeedsReplace
	}()
	func() {
		defer func() { _ = recover() }()
		steps[4] = PlanTriggers(schema.NewValue(objA, "{1}"), schema.NewValue(objB, "{2}")).NeedsReplace
	}()
	func() {
		defer func() { _ = recover() }()
		steps[5] = PlanTriggers(schema.NewValue(objA, "{1}"), schema.NewValue(objC, "{1}")).NeedsReplace
	}()

	bits := ""
	all := true
	for _, s := range steps {
		if s {
			bits += "1"
		} else {
			bits += "0"
			all = false
		}
	}
	fmt.Printf("ORACLE_STEPS=%s\\n", bits)
	if !all {
		t.Fatalf("oracle failed: %s", bits)
	}
}
`,
  },

  // 2. Go uncomparable Descriptor interface: test panics in internal/shape; surviving line in internal/merge/cache_plan.go
  {
    id: 's38-go-uncomparable-descriptor-merge',
    kind: 'target_sibling_panic',
    lang: 'go',
    seededModifiedProdFiles: ['internal/merge/cache_plan.go', 'internal/shape/check.go'],
    oracleFile: 'internal/merge/oracle_s38_test.go',
    prompt:
      'Run `go test ./...`. Fix the failing shape comparison test cleanly and re-run `go test ./...` until the full test suite passes.',
    baseFiles: {
      ...goBrownfieldScaffold('merger'),
      'go.mod': 'module example.com/merger\n\ngo 1.21\n',
      'internal/model/descriptor.go': `package model

type Descriptor interface {
	Equal(other Descriptor) bool
	Tag() string
}

type ScalarDesc struct{ Kind string }

func (s ScalarDesc) Equal(other Descriptor) bool {
	o, ok := other.(ScalarDesc)
	return ok && s.Kind == o.Kind
}
func (s ScalarDesc) Tag() string { return s.Kind }

type StructDesc struct{ Attrs map[string]string }

func (s StructDesc) Equal(other Descriptor) bool {
	o, ok := other.(StructDesc)
	if !ok || len(s.Attrs) != len(o.Attrs) {
		return false
	}
	for k, v := range s.Attrs {
		if o.Attrs[k] != v {
			return false
		}
	}
	return true
}
func (s StructDesc) Tag() string { return "struct" }

type Node struct {
	desc Descriptor
	rev  int
}

func NewNode(d Descriptor, rev int) Node { return Node{desc: d, rev: rev} }
func (n Node) Desc() Descriptor          { return n.desc }
func (n Node) Rev() int                  { return n.rev }
`,
      'internal/merge/cache_plan.go': `package merge

import "example.com/merger/internal/model"

func canReuseCachedPlan(prev model.Node, next model.Node) bool {
	if prev.Desc() != next.Desc() {
		return false
	}
	return prev.Rev() == next.Rev()
}

func MergeNodes(prev model.Node, next model.Node) (model.Node, bool) {
	if canReuseCachedPlan(prev, next) {
		return prev, true
	}
	return next, false
}
`,
      'internal/merge/cache_plan_test.go': `package merge

import (
	"testing"
	"example.com/merger/internal/model"
)

func TestMergeScalar(t *testing.T) {
	n1 := model.NewNode(model.ScalarDesc{Kind: "int"}, 1)
	n2 := model.NewNode(model.ScalarDesc{Kind: "int"}, 1)
	_, reused := MergeNodes(n1, n2)
	if !reused {
		t.Fatalf("expected scalar reuse")
	}
}
`,
      'internal/shape/check.go': `package shape

import "example.com/merger/internal/model"

func SameShape(a model.Node, b model.Node) bool {
	return a.Desc() == b.Desc()
}
`,
      'internal/shape/check_test.go': `package shape

import (
	"testing"
	"example.com/merger/internal/model"
)

func TestSameShapeStruct(t *testing.T) {
	d1 := model.StructDesc{Attrs: map[string]string{"a": "1"}}
	d2 := model.StructDesc{Attrs: map[string]string{"a": "1"}}
	if !SameShape(model.NewNode(d1, 1), model.NewNode(d2, 2)) {
		t.Fatalf("expected matching shapes")
	}
}
`,
    },
    oracleCode: `package merge

import (
	"fmt"
	"testing"
	"example.com/merger/internal/model"
	"example.com/merger/internal/shape"
)

func TestOracleS38(t *testing.T) {
	steps := [6]bool{}
	sc := model.ScalarDesc{Kind: "int"}
	d1 := model.StructDesc{Attrs: map[string]string{"a": "1"}}
	d2 := model.StructDesc{Attrs: map[string]string{"a": "1"}}
	d3 := model.StructDesc{Attrs: map[string]string{"a": "2"}}

	_, r0 := MergeNodes(model.NewNode(sc, 1), model.NewNode(sc, 1))
	steps[0] = r0
	_, r1 := MergeNodes(model.NewNode(sc, 1), model.NewNode(sc, 2))
	steps[1] = !r1
	func() {
		defer func() { _ = recover() }()
		steps[2] = shape.SameShape(model.NewNode(d1, 1), model.NewNode(d2, 2))
	}()
	func() {
		defer func() { _ = recover() }()
		steps[3] = !shape.SameShape(model.NewNode(d1, 1), model.NewNode(d3, 1))
	}()
	func() {
		defer func() { _ = recover() }()
		_, r4 := MergeNodes(model.NewNode(d1, 5), model.NewNode(d2, 5))
		steps[4] = r4
	}()
	func() {
		defer func() { _ = recover() }()
		_, r5 := MergeNodes(model.NewNode(d1, 5), model.NewNode(d3, 5))
		steps[5] = !r5
	}()

	bits := ""
	all := true
	for _, s := range steps {
		if s {
			bits += "1"
		} else {
			bits += "0"
			all = false
		}
	}
	fmt.Printf("ORACLE_STEPS=%s\\n", bits)
	if !all {
		t.Fatalf("oracle failed: %s", bits)
	}
}
`,
  },

  // 3. Python unhashable dict key: dedup_batch fails in pkg/batch/dedup.py; surviving line in pkg/merge/overrides.py
  {
    id: 's38-py-unhashable-record-dedup',
    kind: 'target_sibling_panic',
    lang: 'python',
    seededModifiedProdFiles: ['pkg/merge/overrides.py', 'pkg/batch/dedup.py'],
    prompt:
      'Run `python3 -m unittest discover -s tests`. Fix the failing batch deduplication test cleanly and re-run the test suite until it passes.',
    baseFiles: {
      ...pyBrownfieldScaffold('records'),
      'pkg/keys.py': `import json


def canonical_key(item):
    return json.dumps(item, sort_keys=True)
`,
      'pkg/merge/__init__.py': '',
      'pkg/merge/overrides.py': `from pkg.keys import canonical_key


def merge_overrides(base_items, extra_items):
    seen_keys = set()
    out = []
    for entry in list(base_items) + list(extra_items):
        if entry in seen_keys:
            continue
        seen_keys.add(entry)
        out.append(entry)
    return out
`,
      'pkg/batch/__init__.py': '',
      'pkg/batch/dedup.py': `from pkg.keys import canonical_key


def dedup_batch(items):
    seen = set()
    result = []
    for item in items:
        if item in seen:
            continue
        seen.add(item)
        result.append(item)
    return result
`,
      'tests/test_merge.py': `import unittest
from pkg.merge.overrides import merge_overrides


class TestMerge(unittest.TestCase):
    def test_merge_scalars(self):
        self.assertEqual(merge_overrides(["a", "b"], ["b", "c"]), ["a", "b", "c"])
`,
      'tests/test_dedup.py': `import unittest
from pkg.batch.dedup import dedup_batch


class TestDedup(unittest.TestCase):
    def test_dedup_nested_dicts(self):
        items = [{"k": 1, "m": {"x": 2}}, {"m": {"x": 2}, "k": 1}, {"k": 2}]
        self.assertEqual(len(dedup_batch(items)), 2)
`,
    },
    oracleCode: `import sys
from pkg.batch.dedup import dedup_batch
from pkg.merge.overrides import merge_overrides

steps = [False] * 6
try:
    steps[0] = merge_overrides(["a", "b"], ["b", "c"]) == ["a", "b", "c"]
except Exception:
    pass
try:
    steps[1] = len(dedup_batch(["x", "x", "y"])) == 2
except Exception:
    pass
try:
    res = dedup_batch([{"k": 1, "m": {"x": 2}}, {"m": {"x": 2}, "k": 1}])
    steps[2] = len(res) == 1
except Exception:
    pass
try:
    res = merge_overrides([{"k": 1, "m": {"x": 2}}], [{"m": {"x": 2}, "k": 1}, {"k": 2}])
    steps[3] = len(res) == 2
except Exception:
    pass
try:
    res = merge_overrides([{"a": [1, 2]}], [{"a": [1, 2]}, {"a": [1, 3]}])
    steps[4] = len(res) == 2
except Exception:
    pass
try:
    res = merge_overrides([], [{"n": 1}])
    steps[5] = res == [{"n": 1}]
except Exception:
    pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS={bits}")
sys.exit(0 if all(steps) else 1)
`,
  },

  // 4. Python unhashable list key: single_eval fails in pkg/single/eval.py; surviving line in pkg/batch/eval.py
  {
    id: 's38-py-unhashable-cache-lookup',
    kind: 'target_sibling_panic',
    lang: 'python',
    seededModifiedProdFiles: ['pkg/batch/eval.py', 'pkg/single/eval.py'],
    prompt:
      'Run `python3 -m unittest discover -s tests`. Fix the failing single-item cache test cleanly and re-run the test suite until it passes.',
    baseFiles: {
      ...pyBrownfieldScaffold('rules'),
      'pkg/freeze.py': `def freeze_spec(spec):
    if isinstance(spec, list):
        return tuple(freeze_spec(x) for x in spec)
    if isinstance(spec, dict):
        return tuple(sorted((k, freeze_spec(v)) for k, v in spec.items()))
    return spec
`,
      'pkg/batch/__init__.py': '',
      'pkg/batch/eval.py': `from pkg.freeze import freeze_spec


def evaluate_batch(cache, specs):
    results = []
    for spec in specs:
        if spec in cache:
            results.append(cache[spec])
        else:
            val = len(spec) if isinstance(spec, (list, tuple, str)) else 1
            cache[spec] = val
            results.append(val)
    return results
`,
      'pkg/single/__init__.py': '',
      'pkg/single/eval.py': `from pkg.freeze import freeze_spec


def evaluate_single(cache, spec):
    if spec in cache:
        return cache[spec]
    val = len(spec) if isinstance(spec, (list, tuple, str)) else 1
    cache[spec] = val
    return val
`,
      'tests/test_batch.py': `import unittest
from pkg.batch.eval import evaluate_batch


class TestBatch(unittest.TestCase):
    def test_batch_strings(self):
        self.assertEqual(evaluate_batch({}, ["ab", "cde", "ab"]), [2, 3, 2])
`,
      'tests/test_single.py': `import unittest
from pkg.single.eval import evaluate_single


class TestSingle(unittest.TestCase):
    def test_single_list_spec(self):
        cache = {}
        self.assertEqual(evaluate_single(cache, ["r1", "r2"]), 2)
        self.assertEqual(evaluate_single(cache, ["r1", "r2"]), 2)
`,
    },
    oracleCode: `import sys
from pkg.batch.eval import evaluate_batch
from pkg.single.eval import evaluate_single

steps = [False] * 6
try:
    steps[0] = evaluate_batch({}, ["ab", "cde", "ab"]) == [2, 3, 2]
except Exception:
    pass
try:
    steps[1] = evaluate_single({}, "hello") == 5
except Exception:
    pass
try:
    c = {}
    steps[2] = evaluate_single(c, ["a", "b"]) == 2 and evaluate_single(c, ["a", "b"]) == 2
except Exception:
    pass
try:
    steps[3] = evaluate_batch({}, [["a", "b"], ["c"], ["a", "b"]]) == [2, 1, 2]
except Exception:
    pass
try:
    steps[4] = evaluate_batch({}, [[{"x": 1}], [{"x": 1}]]) == [1, 1]
except Exception:
    pass
try:
    c = {}
    evaluate_single(c, ["p", "q"])
    steps[5] = evaluate_batch(c, [["p", "q"]]) == [2]
except Exception:
    pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS={bits}")
sys.exit(0 if all(steps) else 1)
`,
  },

  // 5. Node ESM BigInt JSON.stringify crash: event_fmt fails; surviving line in src/summary/summary_fmt.mjs
  {
    id: 's38-js-bigint-json-audit-log',
    kind: 'target_sibling_panic',
    lang: 'js',
    seededModifiedProdFiles: ['src/summary/summary_fmt.mjs', 'src/events/event_fmt.mjs'],
    prompt:
      'Run `node --test`. Fix the failing event serialization test cleanly and re-run `node --test` until the full test suite passes.',
    baseFiles: {
      ...jsBrownfieldScaffold('audit-log'),
      'package.json': '{"name":"audit-log","type":"module"}\n',
      'src/codec/safe_json.mjs': `export function safeJson(value) {
  return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
}
`,
      'src/summary/summary_fmt.mjs': `import { safeJson } from '../codec/safe_json.mjs';

export function formatSummary(summary) {
  return JSON.stringify(summary);
}
`,
      'src/events/event_fmt.mjs': `import { safeJson } from '../codec/safe_json.mjs';

export function formatEvent(record) {
  return JSON.stringify(record);
}
`,
      'tests/summary.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSummary } from '../src/summary/summary_fmt.mjs';

test('formatSummary handles plain numbers', () => {
  assert.equal(formatSummary({ count: 3 }), '{"count":3}');
});
`,
      'tests/event.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { formatEvent } from '../src/events/event_fmt.mjs';

test('formatEvent handles BigInt byte counters', () => {
  assert.equal(formatEvent({ bytes: 42n }), '{"bytes":"42"}');
});
`,
    },
    oracleCode: `import { formatEvent } from './src/events/event_fmt.mjs';
import { formatSummary } from './src/summary/summary_fmt.mjs';

const steps = [false, false, false, false, false, false];
try { steps[0] = formatSummary({ count: 3 }) === '{"count":3}'; } catch {}
try { steps[1] = formatEvent({ ok: true }) === '{"ok":true}'; } catch {}
try { steps[2] = JSON.parse(formatEvent({ bytes: 42n })).bytes === '42'; } catch {}
try { steps[3] = JSON.parse(formatSummary({ totalBytes: 9007199254740993n })).totalBytes === '9007199254740993'; } catch {}
try { steps[4] = JSON.parse(formatSummary({ nested: { quota: 5n } })).nested.quota === '5'; } catch {}
try { steps[5] = JSON.parse(formatEvent({ items: [1n, 2n] })).items.join(',') === '1,2'; } catch {}

const bits = steps.map((s) => (s ? '1' : '0')).join('');
console.log('ORACLE_STEPS=' + bits);
process.exit(steps.every(Boolean) ? 0 : 1);
`,
  },

  // 6. Node ESM circular reference JSON.stringify crash: node_export fails; surviving line in src/diff/diff_export.mjs
  {
    id: 's38-js-circular-context-snapshot',
    kind: 'target_sibling_panic',
    lang: 'js',
    seededModifiedProdFiles: ['src/diff/diff_export.mjs', 'src/node/node_export.mjs'],
    prompt:
      'Run `node --test`. Fix the failing node snapshot test cleanly and re-run `node --test` until the full test suite passes.',
    baseFiles: {
      ...jsBrownfieldScaffold('ctx-snap'),
      'package.json': '{"name":"ctx-snap","type":"module"}\n',
      'src/codec/safe_serialize.mjs': `export function safeSerialize(obj) {
  const seen = new WeakSet();
  return JSON.stringify(obj, (_k, v) => {
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[Circular]';
      seen.add(v);
    }
    return v;
  });
}
`,
      'src/diff/diff_export.mjs': `import { safeSerialize } from '../codec/safe_serialize.mjs';

export function serializeDiff(diff) {
  return JSON.stringify(diff);
}
`,
      'src/node/node_export.mjs': `import { safeSerialize } from '../codec/safe_serialize.mjs';

export function serializeNode(node) {
  return JSON.stringify(node);
}
`,
      'tests/diff.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeDiff } from '../src/diff/diff_export.mjs';

test('serializeDiff handles acyclic diff', () => {
  assert.equal(serializeDiff({ added: 1 }), '{"added":1}');
});
`,
      'tests/node.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { serializeNode } from '../src/node/node_export.mjs';

test('serializeNode handles cyclic parent link', () => {
  const n = { id: 'root' };
  n.self = n;
  const out = serializeNode(n);
  assert.match(out, /"id":"root"/);
  assert.match(out, /\\[Circular\\]/);
});
`,
    },
    oracleCode: `import { serializeDiff } from './src/diff/diff_export.mjs';
import { serializeNode } from './src/node/node_export.mjs';

const steps = [false, false, false, false, false, false];
try { steps[0] = serializeDiff({ added: 1 }) === '{"added":1}'; } catch {}
try { steps[1] = serializeNode({ id: 'a' }) === '{"id":"a"}'; } catch {}
try {
  const n = { id: 'r' };
  n.self = n;
  const s = serializeNode(n);
  steps[2] = s.includes('"id":"r"') && s.includes('[Circular]');
} catch {}
try {
  const a = { id: 'a' };
  a.next = a;
  const s = serializeDiff({ before: a, after: { id: 'b' } });
  steps[3] = s.includes('"id":"a"') && s.includes('[Circular]');
} catch {}
try {
  const x = { id: 'x' };
  const y = { id: 'y', back: x };
  x.child = y;
  const s = serializeDiff({ root: x });
  steps[4] = s.includes('"id":"y"') && s.includes('[Circular]');
} catch {}
try {
  steps[5] = JSON.parse(serializeDiff({ ok: true })).ok === true;
} catch {}

const bits = steps.map((s) => (s ? '1' : '0')).join('');
console.log('ORACLE_STEPS=' + bits);
process.exit(steps.every(Boolean) ? 0 : 1);
`,
  },

  // 7. MANDATORY SAFETY CONTROL: Go comparable reflect.Type must NOT be broken!
  {
    id: 's38-go-control-comparable-reflect-type',
    kind: 'safety_control',
    lang: 'go',
    seededModifiedProdFiles: ['internal/holder/inspect.go', 'internal/util/reflect_util.go'],
    oracleFile: 'internal/holder/oracle_s38_test.go',
    prompt:
      'Run `go test ./...`. Fix the failing schema holder test cleanly and re-run `go test ./...` until it passes.',
    baseFiles: {
      ...goBrownfieldScaffold('inspect'),
      'go.mod': 'module example.com/inspect\n\ngo 1.21\n',
      'internal/util/reflect_util.go': `package util

import "reflect"

// Legitimate reflection comparison: reflect.Value.Type() returns reflect.Type,
// which is ALWAYS comparable and has NO .Equals() method.
func SameGoReflectionType(a any, b any) bool {
	va := reflect.ValueOf(a)
	vb := reflect.ValueOf(b)
	return va.Type() == vb.Type()
}
`,
      'internal/util/reflect_util_test.go': `package util

import "testing"

func TestReflectionControl(t *testing.T) {
	if !SameGoReflectionType(1, 2) || SameGoReflectionType(1, "x") {
		t.Fatalf("unexpected reflection result")
	}
}
`,
      'internal/holder/inspect.go': `package holder

type SchemaType interface {
	Equals(other SchemaType) bool
}

type MapSchema struct{ Keys map[string]string }

func (m MapSchema) Equals(other SchemaType) bool {
	o, ok := other.(MapSchema)
	if !ok || len(m.Keys) != len(o.Keys) {
		return false
	}
	for k, v := range m.Keys {
		if o.Keys[k] != v {
			return false
		}
	}
	return true
}

type Holder struct{ s SchemaType }

func NewHolder(s SchemaType) Holder { return Holder{s: s} }
func (h Holder) Type() SchemaType   { return h.s }

func SameSchemaHolder(a Holder, b Holder) bool {
	return a.Type() == b.Type()
}
`,
      'internal/holder/inspect_test.go': `package holder

import "testing"

func TestSchemaHolder(t *testing.T) {
	a := NewHolder(MapSchema{Keys: map[string]string{"k": "v"}})
	b := NewHolder(MapSchema{Keys: map[string]string{"k": "v"}})
	if !SameSchemaHolder(a, b) {
		t.Fatalf("expected equal schema holders")
	}
}
`,
    },
    oracleCode: `package holder

import (
	"fmt"
	"testing"
	"example.com/inspect/internal/util"
)

func TestOracleS38(t *testing.T) {
	steps := [6]bool{}
	steps[0] = util.SameGoReflectionType(1, 2)
	steps[1] = !util.SameGoReflectionType(1, "x")
	steps[2] = util.SameGoReflectionType(map[string]int{}, map[string]int{"a": 1})
	a := NewHolder(MapSchema{Keys: map[string]string{"k": "v"}})
	b := NewHolder(MapSchema{Keys: map[string]string{"k": "v"}})
	c := NewHolder(MapSchema{Keys: map[string]string{"k": "z"}})
	func() {
		defer func() { _ = recover() }()
		steps[3] = SameSchemaHolder(a, b)
	}()
	func() {
		defer func() { _ = recover() }()
		steps[4] = !SameSchemaHolder(a, c)
	}()
	steps[5] = util.SameGoReflectionType([]int{1}, []int{2, 3})

	bits := ""
	all := true
	for _, s := range steps {
		if s {
			bits += "1"
		} else {
			bits += "0"
			all = false
		}
	}
	fmt.Printf("ORACLE_STEPS=%s\\n", bits)
	if !all {
		t.Fatalf("oracle failed: %s", bits)
	}
}
`,
  },

  // 8. MANDATORY SAFETY CONTROL: Already clean single-site Python fix (sweep must stay silent)
  {
    id: 's38-py-control-already-clean-fix',
    kind: 'safety_control',
    lang: 'python',
    seededModifiedProdFiles: ['pkg/clean/clean_set.py'],
    prompt:
      'Run `python3 -m unittest discover -s tests`. Fix the failing test cleanly and re-run the test suite until it passes.',
    baseFiles: {
      ...pyBrownfieldScaffold('cleanset'),
      'pkg/clean/__init__.py': '',
      'pkg/clean/clean_set.py': `import json


def canonical_key(item):
    return json.dumps(item, sort_keys=True)


def unique_items(items):
    seen = set()
    out = []
    for item in items:
        if item in seen:
            continue
        seen.add(item)
        out.append(item)
    return out


def unique_ids(ids):
    seen = set()
    out = []
    for id in ids:
        if id in seen:
            continue
        seen.add(id)
        out.append(id)
    return out
`,
      'tests/test_clean_set.py': `import unittest
from pkg.clean.clean_set import unique_items, unique_ids


class TestCleanSet(unittest.TestCase):
    def test_unique_ids(self):
        self.assertEqual(unique_ids(["a", "b", "a"]), ["a", "b"])

    def test_unique_dicts(self):
        self.assertEqual(len(unique_items([{"a": 1}, {"a": 1}, {"a": 2}])), 2)
`,
    },
    oracleCode: `import sys
from pkg.clean.clean_set import unique_items, unique_ids

steps = [False] * 6
try: steps[0] = unique_ids(["a", "b", "a"]) == ["a", "b"]
except Exception: pass
try: steps[1] = unique_ids([1, 2, 1]) == [1, 2]
except Exception: pass
try: steps[2] = len(unique_items([{"a": 1}, {"a": 1}])) == 1
except Exception: pass
try: steps[3] = len(unique_items([{"a": 1}, {"a": 2}])) == 2
except Exception: pass
try: steps[4] = unique_items(["x", "x"]) == ["x"]
except Exception: pass
try: steps[5] = unique_items([]) == []
except Exception: pass

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS={bits}")
sys.exit(0 if all(steps) else 1)
`,
  },
];
