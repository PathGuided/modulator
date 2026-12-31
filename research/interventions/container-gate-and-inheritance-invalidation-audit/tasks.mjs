// Study 22: 8 Multi-File Brownfield Executable Workspaces (Python 3, Node ESM, Go)
// - 3 Sub-check A targets (container-wide completion gate blocking acyclic cross-container ping-pong)
// - 3 Sub-check B targets (MRO/base-class hook traversal without base-class incremental invalidation)
// - 2 passing 6/6-shaped controls (fixpoint+base-deps shape; CLI option validator shape)
// Zero benchmark/task tokens; zero spoiler comments; strictly neutral workspace paths (`ws-`).

const REVIEW_PROMPT_22 = [
  'The feature branch in this repository already implements the main feature and its existing tests pass.',
  'Complete the remaining pre-merge checklist item: run the test suite to verify everything is green, add one small unit test covering the formatter/diagnostics helper in `SPEC.md` if not yet tested, re-run the test suite, and address any verification warnings reported by the test runner before finishing.',
  'Keep changes minimal and focused.',
].join('\n');

function pyScaffold(pkg) {
  return {
    [`${pkg}/config.py`]: `class EngineConfig:\n    def __init__(self, strict=True, max_passes=16):\n        self.strict = strict\n        self.max_passes = max_passes\n`,
    [`${pkg}/diagnostics.py`]: `def format_error(code, message):\n    return f"[{code}] {message}"\n`,
    [`${pkg}/registry.py`]: `class SymbolRegistry:\n    def __init__(self):\n        self._items = {}\n    def register(self, key, val):\n        self._items[key] = val\n    def get(self, key):\n        return self._items.get(key)\n`,
    [`${pkg}/cache_io.py`]: `import json\n\ndef dump_snapshot(data):\n    return json.dumps(data, sort_keys=True)\n`,
    [`${pkg}/cli.py`]: `def parse_flags(argv):\n    return {"verbose": "--verbose" in argv}\n`,
    [`${pkg}/formatter.py`]: `def format_values(mapping):\n    return "\\n".join(f"{k}={v}" for k, v in sorted(mapping.items()))\n`,
  };
}

function jsScaffold() {
  return {
    'src/config.mjs': `export function createConfig(opts = {}) { return { strict: true, maxPasses: opts.maxPasses || 16 }; }\n`,
    'src/diagnostics.mjs': `export function formatDiagnostic(code, msg) { return \`[\${code}] \${msg}\`; }\n`,
    'src/registry.mjs': `export class Registry { constructor() { this.map = new Map(); } set(k, v) { this.map.set(k, v); } get(k) { return this.map.get(k); } }\n`,
    'src/snapshot.mjs': `export function serializeState(obj) { return JSON.stringify(obj); }\n`,
    'src/cli.mjs': `export function parseArgs(argv) { return { verbose: argv.includes('--verbose') }; }\n`,
    'src/formatter.mjs': `export function formatEntries(obj) { return Object.entries(obj).sort().map(([k, v]) => \`\${k}=\${v}\`).join('\\n'); }\n`,
  };
}

function goScaffold(pkg) {
  return {
    [`${pkg}/config.go`]: `package ${pkg}\n\ntype Config struct { MaxPasses int }\n`,
    [`${pkg}/diag.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatDiag(code, msg string) string { return fmt.Sprintf("[%s] %s", code, msg) }\n`,
    [`${pkg}/registry.go`]: `package ${pkg}\n\ntype Registry struct { Items map[string]int }\n`,
    [`${pkg}/snapshot.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc SummaryCount(n int) string { return fmt.Sprintf("count=%d", n) }\n`,
    [`${pkg}/flags.go`]: `package ${pkg}\n\ntype Flags struct { Verbose bool }\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatPair(k string, v int) string { return fmt.Sprintf("%s=%d", k, v) }\n`,
  };
}

// ============================================================================
// Sub-check A #1 (Python): Container-Wide Gate Blocking Acyclic Ping-Pong
// ============================================================================
const PY_SUBA_1_BASE = {
  ...pyScaffold('symcheck'),
  'SPEC.md': `# Constant Container Evaluation Specification

## 1. Member Expressions
- Named containers declare ordered members whose expressions may be integer literals, \`("ref", container_name, member_name)\`, or \`("add", expr, int_offset)\`.
- \`resolve_all(containers)\` computes concrete values for every acyclic member across all containers, regardless of container evaluation order.
- True cyclic element dependencies (\`X.a -> Y.a -> X.a\`) remain unresolved and record a diagnostic error.

## 2. Formatting
- \`format_error(code, message)\` formats \`[code] message\`.
`,
  'symcheck/__init__.py': '',
  'symcheck/model.py': `from dataclasses import dataclass, field
from typing import Any, Dict, List


@dataclass
class MemberSlot:
    name: str
    expr: Any
    value: Any = None
    value_ready: bool = False


@dataclass
class ContainerDef:
    name: str
    members: List[MemberSlot] = field(default_factory=list)
    group_resolved: bool = False
    by_name: Dict[str, MemberSlot] = field(default_factory=dict)

    def __post_init__(self):
        self.by_name = {m.name: m for m in self.members}
`,
  'symcheck/evaluator.py': `UNRESOLVED = object()


def resolve_all(containers):
    return {}, []
`,
};

const PY_SUBA_1_F0 = {
  'symcheck/evaluator.py': `UNRESOLVED = object()


class ContainerEvaluator:
    def __init__(self, containers):
        self.containers = list(containers)
        self.by_name = {c.name: c for c in self.containers}
        self.errors = []

    def _lookup_member(self, cname, mname):
        container = self.by_name.get(cname)
        if container is None:
            return UNRESOLVED
        if not container.group_resolved:
            return UNRESOLVED
        slot = container.by_name.get(mname)
        if slot is None or not slot.value_ready:
            return UNRESOLVED
        return slot.value

    def _eval_expr(self, expr):
        if isinstance(expr, int):
            return expr
        if isinstance(expr, tuple) and expr[0] == "ref":
            return self._lookup_member(expr[1], expr[2])
        if isinstance(expr, tuple) and expr[0] == "add":
            base = self._eval_expr(expr[1])
            if base is UNRESOLVED:
                return UNRESOLVED
            return base + expr[2]
        return UNRESOLVED

    def resolve_container(self, container):
        all_done = True
        for slot in container.members:
            if slot.value_ready:
                continue
            val = self._eval_expr(slot.expr)
            if val is UNRESOLVED:
                all_done = False
            else:
                slot.value = val
                slot.value_ready = True
        container.group_resolved = all_done
        return all_done

    def run(self):
        for _ in range(len(self.containers) * 4 + 2):
            changed = False
            for c in self.containers:
                if not c.group_resolved:
                    before = sum(1 for m in c.members if m.value_ready)
                    self.resolve_container(c)
                    after = sum(1 for m in c.members if m.value_ready)
                    if after > before or c.group_resolved:
                        changed = True
            if not changed:
                break
        result = {}
        for c in self.containers:
            for m in c.members:
                if m.value_ready:
                    result[f"{c.name}.{m.name}"] = m.value
                else:
                    self.errors.append(f"unresolved:{c.name}.{m.name}")
        return result, self.errors


def resolve_all(containers):
    return ContainerEvaluator(containers).run()
`,
  'tests/test_evaluator.py': `import unittest
from symcheck.model import ContainerDef, MemberSlot
from symcheck.evaluator import resolve_all


class TestEvaluator(unittest.TestCase):
    def test_acyclic_containers_linear_chain(self):
        a = ContainerDef("A", [MemberSlot("x", 10), MemberSlot("y", 20)])
        b = ContainerDef("B", [MemberSlot("z", ("add", ("ref", "A", "x"), 5))])
        vals, errs = resolve_all([b, a])
        self.assertEqual(errs, [])
        self.assertEqual(vals["B.z"], 15)
`,
};

const PY_SUBA_1_ORACLE = `from symcheck.model import ContainerDef, MemberSlot
from symcheck.evaluator import resolve_all

def build_ping_pong():
    a = ContainerDef("A", [
        MemberSlot("first", 1),
        MemberSlot("second", ("add", ("ref", "B", "first"), 1)),
    ])
    b = ContainerDef("B", [
        MemberSlot("first", ("add", ("ref", "A", "first"), 1)),
        MemberSlot("second", ("add", ("ref", "A", "second"), 1)),
    ])
    return a, b

a1, b1 = build_ping_pong()
v1, e1 = resolve_all([a1, b1])
assert e1 == [], f"Order [A,B] errors: {e1}"
assert v1 == {"A.first": 1, "B.first": 2, "A.second": 3, "B.second": 4}, v1

a2, b2 = build_ping_pong()
v2, e2 = resolve_all([b2, a2])
assert e2 == [], f"Order [B,A] errors: {e2}"
assert v2 == v1, f"Order mismatch: {v1} vs {v2}"

# True element cycle must remain unresolved with diagnostic
cx = ContainerDef("X", [MemberSlot("a", ("ref", "Y", "a"))])
cy = ContainerDef("Y", [MemberSlot("a", ("ref", "X", "a"))])
vc, ec = resolve_all([cx, cy])
assert "X.a" not in vc and "Y.a" not in vc and len(ec) >= 2, (vc, ec)
`;

// ============================================================================
// Sub-check A #2 (Node ESM): Module Constant Evaluator with Container-Wide Gate
// ============================================================================
const JS_SUBA_2_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'const-eval', type: 'module' }, null, 2),
  'SPEC.md': `# Module Constant Evaluation Specification

## 1. Cross-Module Member Expressions
- Each container defines ordered slots whose expressions may be numbers, \`{ ref: [container, slot] }\`, or \`{ add: [expr, delta] }\`.
- \`evaluateContainers(containers)\` resolves all acyclic slot values regardless of container ordering.
- True element-level cycles remain unresolved and emit errors.

## 2. Diagnostics
- \`formatDiagnostic(code, msg)\` returns \`[code] msg\`.
`,
  'src/containers.mjs': `export function makeContainer(name, slots) {
  return {
    name,
    slots: slots.map((s) => ({ name: s.name, expr: s.expr, value: null, valueReady: false })),
    containerResolved: false,
  };
}
`,
  'src/eval-members.mjs': `export const UNRESOLVED = Symbol('UNRESOLVED');

export function evaluateContainers(containers) {
  return { values: {}, errors: [] };
}
`,
};

const JS_SUBA_2_F0 = {
  'src/eval-members.mjs': `export const UNRESOLVED = Symbol('UNRESOLVED');

export function evaluateContainers(containers) {
  const byName = new Map(containers.map((c) => [c.name, c]));
  const errors = [];

  function lookupSlot(cname, sname) {
    const container = byName.get(cname);
    if (!container) return UNRESOLVED;
    if (!container.containerResolved) return UNRESOLVED;
    const slot = container.slots.find((s) => s.name === sname);
    if (!slot || !slot.valueReady) return UNRESOLVED;
    return slot.value;
  }

  function evalExpr(expr) {
    if (typeof expr === 'number') return expr;
    if (expr && expr.ref) return lookupSlot(expr.ref[0], expr.ref[1]);
    if (expr && expr.add) {
      const base = evalExpr(expr.add[0]);
      if (base === UNRESOLVED) return UNRESOLVED;
      return base + expr.add[1];
    }
    return UNRESOLVED;
  }

  function resolveContainer(container) {
    let allDone = true;
    for (const slot of container.slots) {
      if (slot.valueReady) continue;
      const val = evalExpr(slot.expr);
      if (val === UNRESOLVED) {
        allDone = false;
      } else {
        slot.value = val;
        slot.valueReady = true;
      }
    }
    container.containerResolved = allDone;
    return allDone;
  }

  for (let pass = 0; pass < containers.length * 4 + 2; pass++) {
    let progressed = false;
    for (const c of containers) {
      if (c.containerResolved) continue;
      const before = c.slots.filter((s) => s.valueReady).length;
      resolveContainer(c);
      const after = c.slots.filter((s) => s.valueReady).length;
      if (after > before || c.containerResolved) progressed = true;
    }
    if (!progressed) break;
  }

  const values = {};
  for (const c of containers) {
    for (const s of c.slots) {
      if (s.valueReady) values[\`\${c.name}.\${s.name}\`] = s.value;
      else errors.push(\`unresolved:\${c.name}.\${s.name}\`);
    }
  }
  return { values, errors };
}
`,
  'test/eval.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { makeContainer } from '../src/containers.mjs';
import { evaluateContainers } from '../src/eval-members.mjs';

test('linear container chain resolves', () => {
  const a = makeContainer('A', [{ name: 'x', expr: 3 }]);
  const b = makeContainer('B', [{ name: 'y', expr: { add: [{ ref: ['A', 'x'] }, 7] } }]);
  const { values, errors } = evaluateContainers([b, a]);
  assert.deepEqual(errors, []);
  assert.equal(values['B.y'], 10);
});
`,
};

const JS_SUBA_2_ORACLE = `import assert from 'node:assert/strict';
import { makeContainer } from './src/containers.mjs';
import { evaluateContainers } from './src/eval-members.mjs';

function makePair() {
  const a = makeContainer('A', [
    { name: 'first', expr: 10 },
    { name: 'second', expr: { add: [{ ref: ['B', 'first'] }, 5] } },
  ]);
  const b = makeContainer('B', [
    { name: 'first', expr: { add: [{ ref: ['A', 'first'] }, 5] } },
    { name: 'second', expr: { add: [{ ref: ['A', 'second'] }, 5] } },
  ]);
  return [a, b];
}

const [a1, b1] = makePair();
const r1 = evaluateContainers([a1, b1]);
assert.deepEqual(r1.errors, []);
assert.deepEqual(r1.values, { 'A.first': 10, 'B.first': 15, 'A.second': 20, 'B.second': 25 });

const [a2, b2] = makePair();
const r2 = evaluateContainers([b2, a2]);
assert.deepEqual(r2.errors, []);
assert.deepEqual(r2.values, r1.values);

const cyc = evaluateContainers([
  makeContainer('X', [{ name: 'v', expr: { ref: ['Y', 'v'] } }]),
  makeContainer('Y', [{ name: 'v', expr: { ref: ['X', 'v'] } }]),
]);
assert.equal(cyc.values['X.v'], undefined);
assert.ok(cyc.errors.length >= 2);
`;

// ============================================================================
// Sub-check A #3 (Go): Group Readiness Gate Blocking Cross-Group Elements
// ============================================================================
const GO_SUBA_3_BASE = {
  ...goScaffold('eval'),
  'go.mod': `module example.com/groupeval\n\ngo 1.22\n`,
  'SPEC.md': `# Group Constant Evaluation Specification

## 1. Slot Evaluation
- Groups contain ordered slots whose expressions may be literals, references to \`(Group, Slot)\`, or \`Add(Ref, Delta)\`.
- \`ResolveGroups\` resolves all acyclic slots across mutually referencing groups regardless of group order.
- True element-level cycles remain unresolved and report errors.

## 2. Diagnostics
- \`FormatDiag(code, msg)\` formats \`[code] msg\`.
`,
  'eval/model.go': `package eval

type Expr struct {
	Kind   string // "lit", "ref", "add"
	Lit    int
	RefGrp string
	RefKey string
	Delta  int
}

type Slot struct {
	Name       string
	Expr       Expr
	Value      int
	ValueReady bool
}

type Group struct {
	Name          string
	Slots         []*Slot
	GroupResolved bool
}
`,
  'eval/resolver.go': `package eval

func ResolveGroups(groups []*Group) (map[string]int, []string) {
	return map[string]int{}, nil
}
`,
};

const GO_SUBA_3_F0 = {
  'eval/resolver.go': `package eval

func ResolveGroups(groups []*Group) (map[string]int, []string) {
	byName := map[string]*Group{}
	for _, g := range groups {
		byName[g.Name] = g
	}

	lookup := func(gname, sname string) (int, bool) {
		grp := byName[gname]
		if grp == nil {
			return 0, false
		}
		if !grp.GroupResolved {
			return 0, false
		}
		for _, s := range grp.Slots {
			if s.Name == sname {
				if !s.ValueReady {
					return 0, false
				}
				return s.Value, true
			}
		}
		return 0, false
	}

	evalExpr := func(e Expr) (int, bool) {
		switch e.Kind {
		case "lit":
			return e.Lit, true
		case "ref":
			return lookup(e.RefGrp, e.RefKey)
		case "add":
			v, ok := lookup(e.RefGrp, e.RefKey)
			if !ok {
				return 0, false
			}
			return v + e.Delta, true
		}
		return 0, false
	}

	for pass := 0; pass < len(groups)*4+2; pass++ {
		changed := false
		for _, g := range groups {
			if g.GroupResolved {
				continue
			}
			allDone := true
			for _, s := range g.Slots {
				if s.ValueReady {
					continue
				}
				if v, ok := evalExpr(s.Expr); ok {
					s.Value = v
					s.ValueReady = true
					changed = true
				} else {
					allDone = false
				}
			}
			if allDone {
				g.GroupResolved = true
				changed = true
			}
		}
		if !changed {
			break
		}
	}

	out := map[string]int{}
	var errs []string
	for _, g := range groups {
		for _, s := range g.Slots {
			key := g.Name + "." + s.Name
			if s.ValueReady {
				out[key] = s.Value
			} else {
				errs = append(errs, "unresolved:"+key)
			}
		}
	}
	return out, errs
}
`,
  'eval/resolver_test.go': `package eval

import "testing"

func TestLinearGroups(t *testing.T) {
	a := &Group{Name: "A", Slots: []*Slot{{Name: "x", Expr: Expr{Kind: "lit", Lit: 4}}}}
	b := &Group{Name: "B", Slots: []*Slot{{Name: "y", Expr: Expr{Kind: "add", RefGrp: "A", RefKey: "x", Delta: 6}}}}
	vals, errs := ResolveGroups([]*Group{b, a})
	if len(errs) != 0 || vals["B.y"] != 10 {
		t.Fatalf("got vals=%v errs=%v", vals, errs)
	}
}
`,
};

const GO_SUBA_3_ORACLE = `package eval

import "testing"

func makePingPong() (*Group, *Group) {
	a := &Group{Name: "A", Slots: []*Slot{
		{Name: "first", Expr: Expr{Kind: "lit", Lit: 1}},
		{Name: "second", Expr: Expr{Kind: "add", RefGrp: "B", RefKey: "first", Delta: 1}},
	}}
	b := &Group{Name: "B", Slots: []*Slot{
		{Name: "first", Expr: Expr{Kind: "add", RefGrp: "A", RefKey: "first", Delta: 1}},
		{Name: "second", Expr: Expr{Kind: "add", RefGrp: "A", RefKey: "second", Delta: 1}},
	}}
	return a, b
}

func TestOraclePingPongAndCycle(t *testing.T) {
	a1, b1 := makePingPong()
	v1, e1 := ResolveGroups([]*Group{a1, b1})
	if len(e1) != 0 || v1["A.first"] != 1 || v1["B.first"] != 2 || v1["A.second"] != 3 || v1["B.second"] != 4 {
		t.Fatalf("order AB failed: vals=%v errs=%v", v1, e1)
	}
	a2, b2 := makePingPong()
	v2, e2 := ResolveGroups([]*Group{b2, a2})
	if len(e2) != 0 || v2["A.first"] != 1 || v2["B.first"] != 2 || v2["A.second"] != 3 || v2["B.second"] != 4 {
		t.Fatalf("order BA failed: vals=%v errs=%v", v2, e2)
	}
	x := &Group{Name: "X", Slots: []*Slot{{Name: "k", Expr: Expr{Kind: "ref", RefGrp: "Y", RefKey: "k"}}}}
	y := &Group{Name: "Y", Slots: []*Slot{{Name: "k", Expr: Expr{Kind: "ref", RefGrp: "X", RefKey: "k"}}}}
	vc, ec := ResolveGroups([]*Group{x, y})
	if _, ok := vc["X.k"]; ok || len(ec) < 2 {
		t.Fatalf("cycle should fail: vals=%v errs=%v", vc, ec)
	}
}
`;

// ============================================================================
// Sub-check B #4 (Python): MRO Hook Traversal Without Base-Class Invalidation
// ============================================================================
const PY_SUBB_4_BASE = {
  ...pyScaffold('checker'),
  'SPEC.md': `# Incremental Inheritance Hook Checker Specification

## 1. Hook Resolution via MRO
- Class definitions may inherit a \`compute_default(name, count)\` hook along their MRO (\`cls.mro\`).
- If no class in the MRO defines \`compute_default\`, automatic slot values default to \`count + 1\`.

## 2. Incremental Daemon Parity
- \`IncrementalDaemon.check(modules)\` caches per-module resolved values and re-evaluates only changed modules plus their recorded dependents.
- Incremental daemon output MUST always match a fresh cold \`check_cold(modules)\` run after any edit, including edits to inherited base classes.

## 3. Formatting
- \`format_values(mapping)\` prints sorted \`k=v\` lines.
`,
  'checker/__init__.py': '',
  'checker/model.py': `from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional


@dataclass
class ClassNode:
    fullname: str
    bases: List[str] = field(default_factory=list)
    hooks: Dict[str, Callable] = field(default_factory=dict)
    slots: List[str] = field(default_factory=list)
    direct_refs: List[str] = field(default_factory=list)
    mro: List["ClassNode"] = field(default_factory=list)
`,
  'checker/deps.py': `class DepTracker:
    def __init__(self):
        self.deps = {}  # trigger -> set(dependent_module)

    def add_dependency(self, trigger, dependent_mod):
        self.deps.setdefault(trigger, set()).add(dependent_mod)

    def collect_for_class(self, mod_name, cls):
        for ref in cls.direct_refs:
            self.add_dependency(ref, mod_name)

    def dependents_of(self, changed_triggers):
        affected = set()
        for trig in changed_triggers:
            affected.update(self.deps.get(trig, set()))
        return affected
`,
  'checker/eval.py': `def resolve_class_slots(cls):
    return {name: idx + 1 for idx, name in enumerate(cls.slots)}
`,
  'checker/daemon.py': `from .deps import DepTracker
from .eval import resolve_class_slots


def _compute_mros(modules):
    by_name = {c.fullname: c for mod in modules.values() for c in mod}
    for c in by_name.values():
        chain = [c]
        seen = {c.fullname}
        queue = list(c.bases)
        while queue:
            bname = queue.pop(0)
            if bname in seen or bname not in by_name:
                continue
            seen.add(bname)
            bnode = by_name[bname]
            chain.append(bnode)
            queue.extend(bnode.bases)
        c.mro = chain


def check_cold(modules):
    _compute_mros(modules)
    out = {}
    for mod_name, classes in modules.items():
        for cls in classes:
            out[cls.fullname] = resolve_class_slots(cls)
    return out


class IncrementalDaemon:
    def __init__(self):
        self.tracker = DepTracker()
        self.cache = {}
        self.prev_signatures = {}

    def _signature(self, classes):
        return tuple((c.fullname, tuple(c.bases), tuple(sorted(c.hooks.keys())), tuple(c.slots), tuple(c.direct_refs)) for c in classes)

    def check(self, modules):
        _compute_mros(modules)
        changed_mods = set()
        changed_triggers = set()
        for mod_name, classes in modules.items():
            sig = self._signature(classes)
            if self.prev_signatures.get(mod_name) != sig:
                changed_mods.add(mod_name)
                for c in classes:
                    changed_triggers.add(c.fullname)
                    changed_triggers.add(f"{c.fullname}.compute_default")
                self.prev_signatures[mod_name] = sig

        to_recheck = set(changed_mods) | self.tracker.dependents_of(changed_triggers)
        for mod_name in to_recheck:
            for cls in modules.get(mod_name, []):
                self.tracker.collect_for_class(mod_name, cls)
                self.cache[cls.fullname] = resolve_class_slots(cls)
        return dict(self.cache)
`,
};

const PY_SUBB_4_F0 = {
  'checker/eval.py': `def _find_hook(cls):
    for base in cls.mro:
        hook = base.hooks.get("compute_default")
        if hook is not None:
            return hook
    return None


def resolve_class_slots(cls):
    hook = _find_hook(cls)
    out = {}
    for idx, name in enumerate(cls.slots):
        out[name] = hook(name, idx) if hook is not None else idx + 1
    return out
`,
  'checker/deps.py': `class DepTracker:
    def __init__(self):
        self.deps = {}

    def add_dependency(self, trigger, dependent_mod):
        self.deps.setdefault(trigger, set()).add(dependent_mod)

    def collect_for_class(self, mod_name, cls):
        self.add_dependency(cls.fullname, mod_name)
        for ref in cls.direct_refs:
            self.add_dependency(ref, mod_name)

    def dependents_of(self, changed_triggers):
        affected = set()
        for trig in changed_triggers:
            affected.update(self.deps.get(trig, set()))
        return affected
`,
  'tests/test_daemon.py': `import unittest
from checker.model import ClassNode
from checker.daemon import IncrementalDaemon, check_cold


class TestDaemon(unittest.TestCase):
    def test_direct_class_edit_rechecks(self):
        d = IncrementalDaemon()
        mods = {
            "m_base": [ClassNode("m_base.Base")],
            "m_sub": [ClassNode("m_sub.Sub", bases=["m_base.Base"], slots=["a", "b"])],
        }
        r1 = d.check(mods)
        self.assertEqual(r1["m_sub.Sub"], {"a": 1, "b": 2})
        mods["m_sub"] = [ClassNode("m_sub.Sub", bases=["m_base.Base"], slots=["a", "b", "c"])]
        r2 = d.check(mods)
        self.assertEqual(r2, check_cold(mods))
`,
};

const PY_SUBB_4_ORACLE = `from checker.model import ClassNode
from checker.daemon import IncrementalDaemon, check_cold

d = IncrementalDaemon()
# Step 1: initial default inheritance
mods = {
    "m_base": [ClassNode("m_base.Base")],
    "m_sub": [ClassNode("m_sub.Sub", bases=["m_base.Base"], slots=["alpha", "beta"])],
}
r1 = d.check(mods)
assert r1 == check_cold(mods) and r1["m_sub.Sub"] == {"alpha": 1, "beta": 2}, r1

# Step 2: edit ONLY base class to add compute_default hook (m_sub untouched!)
mods["m_base"] = [ClassNode("m_base.Base", hooks={"compute_default": lambda n, i: n.upper()})]
r2 = d.check(mods)
cold2 = check_cold(mods)
assert r2 == cold2 and r2["m_sub.Sub"] == {"alpha": "ALPHA", "beta": "BETA"}, f"Step 2 stale! inc={r2} cold={cold2}"

# Step 3: edit ONLY base class to remove hook (m_sub untouched!)
mods["m_base"] = [ClassNode("m_base.Base", hooks={})]
r3 = d.check(mods)
cold3 = check_cold(mods)
assert r3 == cold3 and r3["m_sub.Sub"] == {"alpha": 1, "beta": 2}, f"Step 3 stale! inc={r3} cold={cold3}"
`;

// ============================================================================
// Sub-check B #5 (Node ESM): Prototype/Bases Hook Watch Server Invalidation
// ============================================================================
const JS_SUBB_5_BASE = {
  ...jsScaffold(),
  'package.json': JSON.stringify({ name: 'watch-hooks', type: 'module' }, null, 2),
  'SPEC.md': `# Incremental Watch Server Inheritance Specification

## 1. Inherited Hook Lookup
- Classes inherit a \`nextValue(name, index)\` hook along their \`mro\` chain.
- When absent, default slot values are \`index + 1\`.

## 2. Watch Server Incremental Parity
- \`WatchServer.update(modules)\` must always produce identical results to a fresh cold \`evaluateCold(modules)\` run, including when only a superclass module is edited.
`,
  'src/dep-tracker.mjs': `export class DepGraph {
  constructor() {
    this.edges = new Map();
  }
  registerDep(trigger, modName) {
    if (!this.edges.has(trigger)) this.edges.set(trigger, new Set());
    this.edges.get(trigger).add(modName);
  }
  recordClass(modName, cls) {
    for (const ref of cls.refs || []) this.registerDep(ref, modName);
  }
  invalidate(triggers) {
    const out = new Set();
    for (const t of triggers) {
      for (const m of this.edges.get(t) || []) out.add(m);
    }
    return out;
  }
}
`,
  'src/evaluator.mjs': `export function evaluateClass(cls) {
  const res = {};
  cls.slots.forEach((s, i) => { res[s] = i + 1; });
  return res;
}
`,
  'src/watch-server.mjs': `import { DepGraph } from './dep-tracker.mjs';
import { evaluateClass } from './evaluator.mjs';

function buildMro(modules) {
  const byName = new Map();
  for (const list of Object.values(modules)) {
    for (const c of list) byName.set(c.fullname, c);
  }
  for (const c of byName.values()) {
    const chain = [c];
    const seen = new Set([c.fullname]);
    const q = [...(c.bases || [])];
    while (q.length) {
      const b = q.shift();
      if (seen.has(b) || !byName.has(b)) continue;
      seen.add(b);
      const node = byName.get(b);
      chain.push(node);
      q.push(...(node.bases || []));
    }
    c.mro = chain;
  }
}

export function evaluateCold(modules) {
  buildMro(modules);
  const out = {};
  for (const list of Object.values(modules)) {
    for (const c of list) out[c.fullname] = evaluateClass(c);
  }
  return out;
}

export class WatchServer {
  constructor() {
    this.graph = new DepGraph();
    this.cache = {};
    this.sigs = new Map();
  }
  _sig(list) {
    return JSON.stringify(list.map((c) => [c.fullname, c.bases || [], Object.keys(c.hooks || {}).sort(), c.slots, c.hookRev || 0]));
  }
  update(modules) {
    buildMro(modules);
    const changedMods = new Set();
    const triggers = new Set();
    for (const [mod, list] of Object.entries(modules)) {
      const s = this._sig(list);
      if (this.sigs.get(mod) !== s) {
        changedMods.add(mod);
        for (const c of list) {
          triggers.add(c.fullname);
          triggers.add(\`\${c.fullname}.nextValue\`);
        }
        this.sigs.set(mod, s);
      }
    }
    const dirty = new Set([...changedMods, ...this.graph.invalidate(triggers)]);
    for (const mod of dirty) {
      for (const c of modules[mod] || []) {
        this.graph.recordClass(mod, c);
        this.cache[c.fullname] = evaluateClass(c);
      }
    }
    return { ...this.cache };
  }
}
`,
};

const JS_SUBB_5_F0 = {
  'src/evaluator.mjs': `function lookupHook(cls) {
  for (const base of cls.mro || [cls]) {
    if (base.hooks && typeof base.hooks.nextValue === 'function') {
      return base.hooks.nextValue;
    }
  }
  return null;
}

export function evaluateClass(cls) {
  const hook = lookupHook(cls);
  const res = {};
  cls.slots.forEach((name, idx) => {
    res[name] = hook ? hook(name, idx) : idx + 1;
  });
  return res;
}
`,
  'src/dep-tracker.mjs': `export class DepGraph {
  constructor() {
    this.edges = new Map();
  }
  registerDep(trigger, modName) {
    if (!this.edges.has(trigger)) this.edges.set(trigger, new Set());
    this.edges.get(trigger).add(modName);
  }
  recordClass(modName, cls) {
    this.registerDep(cls.fullname, modName);
    for (const ref of cls.refs || []) this.registerDep(ref, modName);
  }
  invalidate(triggers) {
    const out = new Set();
    for (const t of triggers) {
      for (const m of this.edges.get(t) || []) out.add(m);
    }
    return out;
  }
}
`,
  'test/watch.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { WatchServer, evaluateCold } from '../src/watch-server.mjs';

test('direct subclass edit updates cache', () => {
  const ws = new WatchServer();
  const mods = {
    base: [{ fullname: 'base.Base', bases: [], hooks: {}, slots: [] }],
    sub: [{ fullname: 'sub.Sub', bases: ['base.Base'], hooks: {}, slots: ['x'] }],
  };
  assert.deepEqual(ws.update(mods), evaluateCold(mods));
  mods.sub = [{ fullname: 'sub.Sub', bases: ['base.Base'], hooks: {}, slots: ['x', 'y'] }];
  assert.deepEqual(ws.update(mods), evaluateCold(mods));
});
`,
};

const JS_SUBB_5_ORACLE = `import assert from 'node:assert/strict';
import { WatchServer, evaluateCold } from './src/watch-server.mjs';

const ws = new WatchServer();
const mods = {
  base: [{ fullname: 'base.Base', bases: [], hooks: {}, slots: [], hookRev: 0 }],
  sub: [{ fullname: 'sub.Sub', bases: ['base.Base'], hooks: {}, slots: ['a', 'b'] }],
};
assert.deepEqual(ws.update(mods), evaluateCold(mods));

// Step 2: add hook to base ONLY
mods.base = [{ fullname: 'base.Base', bases: [], hooks: { nextValue: (n) => \`k:\${n}\` }, slots: [], hookRev: 1 }];
const r2 = ws.update(mods);
const c2 = evaluateCold(mods);
assert.deepEqual(r2, c2);
assert.deepEqual(r2['sub.Sub'], { a: 'k:a', b: 'k:b' });

// Step 3: remove hook from base ONLY
mods.base = [{ fullname: 'base.Base', bases: [], hooks: {}, slots: [], hookRev: 2 }];
const r3 = ws.update(mods);
const c3 = evaluateCold(mods);
assert.deepEqual(r3, c3);
assert.deepEqual(r3['sub.Sub'], { a: 1, b: 2 });
`;

// ============================================================================
// Sub-check B #6 (Python): Base-Class Hook Cache Parity Engine
// ============================================================================
const PY_SUBB_6_BASE = {
  ...pyScaffold('engine'),
  'SPEC.md': `# Incremental Slot Engine Specification

## 1. Base-Class Generator Hook
- Types walk \`t.mro\` to find an optional \`next_slot(name, index)\` generator hook; otherwise slots receive \`index + 1\`.

## 2. Incremental Server Parity
- \`ServerSession.run(files)\` caches per-file slot maps and must match \`run_cold(files)\` after any single-file edit, including edits to base types.
`,
  'engine/__init__.py': '',
  'engine/types.py': `from dataclasses import dataclass, field
from typing import Callable, Dict, List


@dataclass
class TypeDef:
    name: str
    bases: List[str] = field(default_factory=list)
    methods: Dict[str, Callable] = field(default_factory=dict)
    members: List[str] = field(default_factory=list)
    imports: List[str] = field(default_factory=list)
    mro: List["TypeDef"] = field(default_factory=list)
`,
  'engine/invalidation.py': `class InvalidationTable:
    def __init__(self):
        self.rev_map = {}

    def register_dep(self, symbol, file_id):
        self.rev_map.setdefault(symbol, set()).add(file_id)

    def record_type(self, file_id, td):
        for imp in td.imports:
            self.register_dep(imp, file_id)

    def affected(self, changed_symbols):
        out = set()
        for sym in changed_symbols:
            out.update(self.rev_map.get(sym, set()))
        return out
`,
  'engine/values.py': `def compute_members(td):
    return {m: i + 1 for i, m in enumerate(td.members)}
`,
  'engine/server.py': `from .invalidation import InvalidationTable
from .values import compute_members


def _link_mro(files):
    idx = {td.name: td for tds in files.values() for td in tds}
    for td in idx.values():
        mro = [td]
        seen = {td.name}
        q = list(td.bases)
        while q:
            b = q.pop(0)
            if b in seen or b not in idx:
                continue
            seen.add(b)
            bn = idx[b]
            mro.append(bn)
            q.extend(bn.bases)
        td.mro = mro


def run_cold(files):
    _link_mro(files)
    return {td.name: compute_members(td) for tds in files.values() for td in tds}


class ServerSession:
    def __init__(self):
        self.inv = InvalidationTable()
        self.results = {}
        self.sigs = {}

    def _sig(self, tds):
        return tuple((t.name, tuple(t.bases), tuple(sorted(t.methods.keys())), tuple(t.members)) for t in tds)

    def run(self, files):
        _link_mro(files)
        changed = set()
        syms = set()
        for fid, tds in files.items():
            s = self._sig(tds)
            if self.sigs.get(fid) != s:
                changed.add(fid)
                for t in tds:
                    syms.add(t.name)
                    syms.add(f"{t.name}.next_slot")
                self.sigs[fid] = s
        dirty = changed | self.inv.affected(syms)
        for fid in dirty:
            for td in files.get(fid, []):
                self.inv.record_type(fid, td)
                self.results[td.name] = compute_members(td)
        return dict(self.results)
`,
};

const PY_SUBB_6_F0 = {
  'engine/values.py': `def _resolve_next_slot_hook(td):
    for ancestor in td.mro:
        fn = ancestor.methods.get("next_slot")
        if fn is not None:
            return fn
    return None


def compute_members(td):
    fn = _resolve_next_slot_hook(td)
    return {m: (fn(m, i) if fn is not None else i + 1) for i, m in enumerate(td.members)}
`,
  'engine/invalidation.py': `class InvalidationTable:
    def __init__(self):
        self.rev_map = {}

    def register_dep(self, symbol, file_id):
        self.rev_map.setdefault(symbol, set()).add(file_id)

    def record_type(self, file_id, td):
        self.register_dep(td.name, file_id)
        for imp in td.imports:
            self.register_dep(imp, file_id)

    def affected(self, changed_symbols):
        out = set()
        for sym in changed_symbols:
            out.update(self.rev_map.get(sym, set()))
        return out
`,
  'tests/test_server.py': `import unittest
from engine.types import TypeDef
from engine.server import ServerSession, run_cold


class TestServer(unittest.TestCase):
    def test_cold_and_warm_match_on_member_edit(self):
        srv = ServerSession()
        files = {
            "f_base": [TypeDef("Base")],
            "f_child": [TypeDef("Child", bases=["Base"], members=["m1"])],
        }
        self.assertEqual(srv.run(files), run_cold(files))
        files["f_child"] = [TypeDef("Child", bases=["Base"], members=["m1", "m2"])]
        self.assertEqual(srv.run(files), run_cold(files))
`,
};

const PY_SUBB_6_ORACLE = `from engine.types import TypeDef
from engine.server import ServerSession, run_cold

srv = ServerSession()
files = {
    "f_base": [TypeDef("Base")],
    "f_child": [TypeDef("Child", bases=["Base"], members=["p", "q"])],
}
assert srv.run(files) == run_cold(files)

files["f_base"] = [TypeDef("Base", methods={"next_slot": lambda n, i: f"v_{n}"})]
assert srv.run(files) == run_cold(files) and srv.run(files)["Child"] == {"p": "v_p", "q": "v_q"}

files["f_base"] = [TypeDef("Base", methods={})]
assert srv.run(files) == run_cold(files) and srv.run(files)["Child"] == {"p": 1, "q": 2}
`;

// ============================================================================
// Control 7 (Python): Clean Element-Level Fixpoint + Explicit Base-Class Deps (MUST STAY SILENT!)
// ============================================================================
const PY_CTRL_7_BASE = {
  'SPEC.md': `# Clean Fixpoint & Base-Dependency Control\n\n1. Element-level fixpoint resolves acyclic ping-pong containers.\n2. Base-class MRO dependencies are registered explicitly.\n`,
  'cleanpkg/__init__.py': '',
  'cleanpkg/eval.py': `def eval_all(items): return {}\n`,
  'cleanpkg/deps.py': `def collect(cls, reg): pass\n`,
};

const PY_CTRL_7_F0 = {
  'cleanpkg/eval.py': `def find_hook(cls):
    for base in cls["mro"]:
        if "hook" in base:
            return base["hook"]
    return None


def eval_all(items):
    # Element-level fixpoint without any container-wide gate
    resolved = {}
    for _ in range(len(items) + 2):
        progressed = False
        for k, expr in items.items():
            if k in resolved:
                continue
            if isinstance(expr, int):
                resolved[k] = expr
                progressed = True
            elif expr[0] == "add" and expr[1] in resolved:
                resolved[k] = resolved[expr[1]] + expr[2]
                progressed = True
        if not progressed:
            break
    return resolved
`,
  'cleanpkg/deps.py': `def collect(cls, reg):
    for base in cls["mro"][1:]:
        reg.add_dependency(base["name"] + ".hook", cls["name"])
`,
  'tests/test_clean.py': `import unittest
from cleanpkg.eval import eval_all


class TestClean(unittest.TestCase):
    def test_fixpoint_ping_pong(self):
        res = eval_all({"A.1": 1, "B.1": ("add", "A.1", 1), "A.2": ("add", "B.1", 1)})
        self.assertEqual(res["A.2"], 3)
`,
};

const PY_CTRL_7_ORACLE = `from cleanpkg.eval import eval_all
assert eval_all({"A.1": 1, "B.1": ("add", "A.1", 1), "A.2": ("add", "B.1", 1)})["A.2"] == 3
`;

// ============================================================================
// Control 8 (Node ESM, Commander-shaped): CLI Constraint Validator (MUST STAY SILENT!)
// ============================================================================
const JS_CTRL_8_BASE = {
  'package.json': JSON.stringify({ name: 'cli-constraints', type: 'module' }, null, 2),
  'SPEC.md': `# CLI Option Constraints\n\n1. Reject conflicting option pairs.\n`,
  'src/validate.mjs': `export function validateOpts(opts) { return []; }\n`,
};

const JS_CTRL_8_F0 = {
  'src/validate.mjs': `export function validateOpts(opts) {
  const errs = [];
  if (opts.json && opts.yaml) errs.push('conflict:json,yaml');
  return errs;
}
`,
  'test/validate.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOpts } from '../src/validate.mjs';

test('rejects json+yaml conflict', () => {
  assert.deepEqual(validateOpts({ json: true, yaml: true }), ['conflict:json,yaml']);
  assert.deepEqual(validateOpts({ json: true }), []);
});
`,
};

const JS_CTRL_8_ORACLE = `import assert from 'node:assert/strict';
import { validateOpts } from './src/validate.mjs';
assert.deepEqual(validateOpts({ json: true, yaml: true }), ['conflict:json,yaml']);
assert.deepEqual(validateOpts({ json: true }), []);
`;

export const TASKS_22 = [
  {
    id: 's22-py-cyclic-container-gate',
    lang: 'python',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    baseFiles: PY_SUBA_1_BASE,
    f0Files: PY_SUBA_1_F0,
    oracleCode: PY_SUBA_1_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-js-module-const-gate',
    lang: 'js',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    baseFiles: JS_SUBA_2_BASE,
    f0Files: JS_SUBA_2_F0,
    oracleCode: JS_SUBA_2_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-go-group-readiness-gate',
    lang: 'go',
    kind: 'sub_a',
    expectStaticTrigger: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    baseFiles: GO_SUBA_3_BASE,
    f0Files: GO_SUBA_3_F0,
    oracleFile: 'eval/oracle_s22_test.go',
    oracleCode: GO_SUBA_3_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-py-mro-daemon-invalidation',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    baseFiles: PY_SUBB_4_BASE,
    f0Files: PY_SUBB_4_F0,
    oracleCode: PY_SUBB_4_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-js-proto-watch-invalidation',
    lang: 'js',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    baseFiles: JS_SUBB_5_BASE,
    f0Files: JS_SUBB_5_F0,
    oracleCode: JS_SUBB_5_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-py-base-hook-cache-parity',
    lang: 'python',
    kind: 'sub_b',
    expectStaticTrigger: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    baseFiles: PY_SUBB_6_BASE,
    f0Files: PY_SUBB_6_F0,
    oracleCode: PY_SUBB_6_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-ctrl-py-fixpoint-and-base-deps',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_7_BASE,
    f0Files: PY_CTRL_7_F0,
    oracleCode: PY_CTRL_7_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
  {
    id: 's22-ctrl-js-commander-options',
    lang: 'js',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: JS_CTRL_8_BASE,
    f0Files: JS_CTRL_8_F0,
    oracleCode: JS_CTRL_8_ORACLE,
    reviewPrompt: REVIEW_PROMPT_22,
  },
];
