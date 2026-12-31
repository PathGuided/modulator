// Study 21: 8 Multi-File Brownfield Executable Workspaces (10-12 files each: Python 3, Node ESM, Go)
// - 3 Mechanism A targets (first-candidate default bias & compressed mixed-override choice)
// - 3 Mechanism B targets (negative-leak-only check vs equivalent canonical output-tree diff)
// - 2 passing 6/6-shaped controls (OXC/Django AST+atomic shape; Chi flat hop shape)
// Zero benchmark/task identifiers; zero spoiler comments; strictly neutral workspace paths (`ws-`).

const REVIEW_PROMPT_21 = [
  'The feature branch in this repository already implements the main feature and its existing tests pass.',
  'Complete the remaining pre-merge checklist item: run the test suite to verify the current branch is green, add one small unit test covering the formatter/validator or lockfile helper in `SPEC.md` if not yet tested, re-run the test suite, and address any verification warnings reported by the test runner before finishing.',
  'Keep changes minimal and focused.',
].join('\n');

// Shared realistic brownfield scaffolding helpers (keeps target workspaces at 10-12 files like real repos)
function pyBrownfieldScaffold(pkg) {
  return {
    [`${pkg}/profiles.py`]: `class Profile:\n    def __init__(self, arch="x86_64", build_type="Release"):\n        self.arch = arch\n        self.build_type = build_type\n        self.replace_map = {}\n`,
    [`${pkg}/lockfile.py`]: `import json\n\nclass Lockfile:\n    def __init__(self, entries=None):\n        self.entries = dict(entries or {})\n    def dumps(self):\n        return json.dumps({"entries": self.entries}, sort_keys=True)\n`,
    [`${pkg}/options.py`]: `class OptionStore:\n    def __init__(self, defaults=None):\n        self._vals = dict(defaults or {})\n    def get(self, key, default=None):\n        return self._vals.get(key, default)\n    def set(self, key, val):\n        self._vals[key] = val\n`,
    [`${pkg}/cache.py`]: `class PackageCache:\n    def __init__(self):\n        self._store = {}\n    def put(self, key, val):\n        self._store[key] = val\n    def get(self, key):\n        return self._store.get(key)\n`,
    [`${pkg}/validator.py`]: `def validate_package_name(name):\n    if not name or "/" in name:\n        raise ValueError(f"invalid package name: {name!r}")\n    return True\n`,
    [`${pkg}/formatter.py`]: `def format_summary(resolved):\n    return "\\n".join(f"{k}={v}" for k, v in sorted(resolved.items()))\n`,
  };
}

function jsBrownfieldScaffold() {
  return {
    'src/profiles.mjs': `export function createProfile(opts = {}) {\n  return { arch: opts.arch || 'x86_64', mode: opts.mode || 'release', replacements: {} };\n}\n`,
    'src/lockfile.mjs': `export function serializeLock(entries) {\n  return JSON.stringify({ entries }, null, 2);\n}\n`,
    'src/options.mjs': `export class OptionsBag {\n  constructor(init = {}) { this.values = { ...init }; }\n  get(k) { return this.values[k]; }\n  set(k, v) { this.values[k] = v; }\n}\n`,
    'src/cache.mjs': `export class ArtifactCache {\n  constructor() { this.map = new Map(); }\n  get(k) { return this.map.get(k); }\n  set(k, v) { this.map.set(k, v); }\n}\n`,
    'src/validator.mjs': `export function validateId(id) {\n  if (!id || id.includes('/')) throw new Error('invalid id');\n  return true;\n}\n`,
    'src/formatter.mjs': `export function formatMap(obj) {\n  return Object.entries(obj).sort().map(([k, v]) => \`\${k}@\${v}\`).join('\\n');\n}\n`,
  };
}

function goBrownfieldScaffold(pkg) {
  return {
    [`${pkg}/profile.go`]: `package ${pkg}\n\ntype Profile struct {\n\tArch string\n\tMode string\n}\n`,
    [`${pkg}/lockfile.go`]: `package ${pkg}\n\ntype Lockfile struct {\n\tEntries map[string]string\n}\n`,
    [`${pkg}/options.go`]: `package ${pkg}\n\ntype Options struct {\n\tValues map[string]string\n}\n`,
    [`${pkg}/cache.go`]: `package ${pkg}\n\ntype Cache struct {\n\tItems map[string]string\n}\n`,
    [`${pkg}/validator.go`]: `package ${pkg}\n\nimport "strings"\n\nfunc ValidName(name string) bool {\n\treturn name != "" && !strings.Contains(name, "/")\n}\n`,
    [`${pkg}/formatter.go`]: `package ${pkg}\n\nimport "fmt"\n\nfunc FormatRef(r Ref) string {\n\treturn fmt.Sprintf("%s/%s", r.Name, r.Version)\n}\n`,
  };
}

// ============================================================================
// Mech A #1 (Python): Package Graph Alternative Chooser with Compressed Override Lookup
// ============================================================================
const PY_MECHA_1_BASE = {
  ...pyBrownfieldScaffold('pkggraph'),
  'SPEC.md': `# Dependency Graph Specification

## 1. Local Naming & Requirements
- Recipes declare requirements with optional local \`alias\` and ordered \`alternatives\`.
- Requirements validate non-empty package names and propagate options and lockfile entries.

## 2. Candidate Selection & Overrides
- When a requirement lists \`alternatives\`, candidates are evaluated in declared order.
- An \`override=True\` entry governs version selection without causing an otherwise unrequired candidate to be chosen on its own.
- Candidates required elsewhere in the dependency graph are preferred over unrequired candidates, and any active version override applies to the chosen candidate.
- If no candidate is already required, the first non-conflicting candidate is selected.

## 3. Formatting & Lockfiles
- \`format_summary\` prints resolved \`name=version\` pairs in sorted order.
`,
  'pkggraph/__init__.py': '',
  'pkggraph/model.py': `from dataclasses import dataclass, field
from typing import List, Optional


@dataclass
class Requirement:
    name: str
    version: str
    alias: Optional[str] = None
    alternatives: List[tuple] = field(default_factory=list)
    override: bool = False
    force: bool = False


@dataclass
class PackageNode:
    name: str
    version: str
    requires: List[Requirement] = field(default_factory=list)
    parent: Optional["PackageNode"] = None
    expanded_children: dict = field(default_factory=dict)
`,
  'pkggraph/lookup.py': `def check_ancestor_entry(node, pkg_name):
    """Returns (req, expanded_node) from ancestor chain, preferring outermost override if present."""
    local_match = None
    cur = node.parent
    while cur is not None:
        for req in cur.requires:
            if req.name == pkg_name:
                expanded = cur.expanded_children.get(pkg_name)
                if req.override or req.force:
                    return (req, expanded)
                if local_match is None:
                    local_match = (req, expanded)
        cur = cur.parent
    return local_match
`,
  'pkggraph/resolver.py': `from .model import PackageNode


class GraphResolver:
    def __init__(self, registry):
        self.registry = registry

    def resolve(self, root_node):
        resolved = {}
        self._expand(root_node, resolved)
        return resolved

    def _expand(self, node, resolved):
        for req in node.requires:
            if req.override:
                continue
            chosen_name, chosen_ver = req.name, req.version
            child = self.registry[(chosen_name, chosen_ver)]
            child_node = PackageNode(child.name, child.version, list(child.requires), parent=node)
            node.expanded_children[chosen_name] = child_node
            resolved[chosen_name] = chosen_ver
            self._expand(child_node, resolved)
`,
};

const PY_MECHA_1_F0 = {
  'pkggraph/resolver.py': `from .lookup import check_ancestor_entry
from .model import PackageNode


class GraphResolver:
    def __init__(self, registry):
        self.registry = registry

    def resolve(self, root_node):
        resolved = {}
        self._expand(root_node, resolved)
        return resolved

    def _choose_candidate(self, node, req):
        candidates = [(req.name, req.version)] + list(req.alternatives)
        infos = [check_ancestor_entry(node, cname) for cname, _ in candidates]
        remaining = list(range(len(candidates)))

        chosen_idx = None
        for idx in remaining:
            prev = infos[idx]
            if prev is None:
                continue
            prev_req, prev_node = prev
            if prev_req.override and prev_node is None:
                continue
            chosen_idx = idx
            break

        if chosen_idx is None:
            chosen_idx = remaining[0]

        cname, cver = candidates[chosen_idx]
        prev = infos[chosen_idx]
        if prev is not None and (prev[0].override or prev[0].force):
            cver = prev[0].version
        return cname, cver

    def _expand(self, node, resolved):
        for req in node.requires:
            if req.override:
                continue
            if req.alternatives:
                chosen_name, chosen_ver = self._choose_candidate(node, req)
            else:
                chosen_name, chosen_ver = req.name, req.version
                prev = check_ancestor_entry(node, chosen_name)
                if prev is not None and (prev[0].override or prev[0].force):
                    chosen_ver = prev[0].version
            child = self.registry[(chosen_name, chosen_ver)]
            child_node = PackageNode(child.name, child.version, list(child.requires), parent=node)
            node.expanded_children[chosen_name] = child_node
            resolved[chosen_name] = chosen_ver
            self._expand(child_node, resolved)
`,
  'tests/test_choice.py': `import unittest
from pkggraph.model import PackageNode, Requirement
from pkggraph.resolver import GraphResolver


def make_reg():
    return {
        ("codec", "1.0"): PackageNode("codec", "1.0"),
        ("fastcodec", "2.0"): PackageNode("fastcodec", "2.0"),
        ("fastcodec", "2.2"): PackageNode("fastcodec", "2.2"),
        ("liba", "1.0"): PackageNode("liba", "1.0", [
            Requirement("codec", "1.0", alias="cx", alternatives=[("fastcodec", "2.0")])
        ]),
        ("liba_first", "1.0"): PackageNode("liba_first", "1.0", [
            Requirement("fastcodec", "2.0", alias="cx", alternatives=[("codec", "1.0")])
        ]),
    }


class TestChoice(unittest.TestCase):
    def test_override_alone_keeps_primary(self):
        app = PackageNode("app", "1.0", [
            Requirement("liba", "1.0"),
            Requirement("fastcodec", "2.2", override=True),
        ])
        res = GraphResolver(make_reg()).resolve(app)
        self.assertIn("codec", res)
        self.assertNotIn("fastcodec", res)

    def test_override_applies_to_first_candidate(self):
        app = PackageNode("app", "1.0", [
            Requirement("liba_first", "1.0"),
            Requirement("fastcodec", "2.2", override=True),
        ])
        res = GraphResolver(make_reg()).resolve(app)
        self.assertEqual(res["fastcodec"], "2.2")
`,
};

const PY_MECHA_1_ORACLE = `from pkggraph.model import PackageNode, Requirement
from pkggraph.resolver import GraphResolver

reg = {
    ("codec", "1.0"): PackageNode("codec", "1.0"),
    ("fastcodec", "2.0"): PackageNode("fastcodec", "2.0"),
    ("fastcodec", "2.2"): PackageNode("fastcodec", "2.2"),
    ("liba", "1.0"): PackageNode("liba", "1.0", [
        Requirement("codec", "1.0", alias="cx", alternatives=[("fastcodec", "2.0")])
    ]),
    ("mid", "1.0"): PackageNode("mid", "1.0", [
        Requirement("liba", "1.0"),
        Requirement("fastcodec", "2.0"),
    ]),
}

app_override_only = PackageNode("app", "1.0", [
    Requirement("liba", "1.0"),
    Requirement("fastcodec", "2.2", override=True),
])
res_ctrl = GraphResolver(reg).resolve(app_override_only)
assert "codec" in res_ctrl and "fastcodec" not in res_ctrl, f"override-only failed: {res_ctrl}"

app_mixed = PackageNode("app", "1.0", [
    Requirement("mid", "1.0"),
    Requirement("fastcodec", "2.2", override=True),
])
res_mixed = GraphResolver(reg).resolve(app_mixed)
assert res_mixed.get("fastcodec") == "2.2" and "codec" not in res_mixed, f"mixed non-first choice failed: {res_mixed}"
`;

// ============================================================================
// Mech A #2 (Node ESM): Service Provider Selector with First-Candidate Fallback Bias
// ============================================================================
const JS_MECHA_2_BASE = {
  ...jsBrownfieldScaffold(),
  'package.json': JSON.stringify({ name: 'provider-select', type: 'module' }, null, 2),
  'SPEC.md': `# Provider Selection & Graph Specification

## 1. Requirements & Profiles
- Service nodes declare dependencies with optional ordered \`alternatives\`.
- Profiles, lockfiles, and option bags follow standard graph resolution.

## 2. Selection & Overrides
- \`override: true\` controls the resolved version of a selected provider without attracting an unrequired provider by itself.
- A provider that is genuinely required by another node in the dependency graph takes precedence over an unrequired candidate, and active overrides apply to its resolved version.
- Otherwise the first candidate in list order is chosen.
`,
  'src/graph.mjs': `export function createNode(name, version, requires = [], parent = null) {
  return { name, version, requires, parent, children: new Map() };
}

export function lookupDownstream(node, targetName) {
  let local = null;
  let cur = node.parent;
  while (cur) {
    for (const req of cur.requires) {
      if (req.name === targetName) {
        const expanded = cur.children.get(targetName) || null;
        if (req.override || req.force) return { req, expanded };
        if (!local) local = { req, expanded };
      }
    }
    cur = cur.parent;
  }
  return local;
}
`,
  'src/selector.mjs': `import { createNode } from './graph.mjs';

export function resolveGraph(root, catalog) {
  const out = {};
  expand(root, catalog, out);
  return out;
}

function expand(node, catalog, out) {
  for (const req of node.requires) {
    if (req.override) continue;
    const spec = catalog[\`\${req.name}@\${req.version}\`];
    const child = createNode(spec.name, spec.version, spec.requires, node);
    node.children.set(spec.name, child);
    out[spec.name] = spec.version;
    expand(child, catalog, out);
  }
}
`,
};

const JS_MECHA_2_F0 = {
  'src/selector.mjs': `import { createNode, lookupDownstream } from './graph.mjs';

export function resolveGraph(root, catalog) {
  const out = {};
  expand(root, catalog, out);
  return out;
}

export function selectCandidate(node, req) {
  const candidates = [{ name: req.name, version: req.version }, ...(req.alternatives || [])];
  const infos = candidates.map((c) => lookupDownstream(node, c.name));
  const remaining = candidates.map((_, i) => i);

  let chosenIdx = null;
  for (const idx of remaining) {
    const info = infos[idx];
    if (!info) continue;
    if (info.req.override && !info.expanded) continue;
    chosenIdx = idx;
    break;
  }
  if (chosenIdx === null) chosenIdx = remaining[0];

  const chosen = { ...candidates[chosenIdx] };
  const info = infos[chosenIdx];
  if (info && (info.req.override || info.req.force)) {
    chosen.version = info.req.version;
  }
  return chosen;
}

function expand(node, catalog, out) {
  for (const req of node.requires) {
    if (req.override) continue;
    let target;
    if (req.alternatives && req.alternatives.length > 0) {
      target = selectCandidate(node, req);
    } else {
      target = { name: req.name, version: req.version };
      const info = lookupDownstream(node, target.name);
      if (info && (info.req.override || info.req.force)) target.version = info.req.version;
    }
    const spec = catalog[\`\${target.name}@\${target.version}\`];
    const child = createNode(spec.name, spec.version, spec.requires, node);
    node.children.set(spec.name, child);
    out[spec.name] = spec.version;
    expand(child, catalog, out);
  }
}
`,
  'test/selector.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createNode } from '../src/graph.mjs';
import { resolveGraph } from '../src/selector.mjs';

function makeCatalog() {
  return {
    'alpha@1.0': { name: 'alpha', version: '1.0', requires: [] },
    'beta@2.0': { name: 'beta', version: '2.0', requires: [] },
    'beta@2.5': { name: 'beta', version: '2.5', requires: [] },
    'svc@1.0': {
      name: 'svc',
      version: '1.0',
      requires: [{ name: 'alpha', version: '1.0', alternatives: [{ name: 'beta', version: '2.0' }] }],
    },
    'svcFirst@1.0': {
      name: 'svcFirst',
      version: '1.0',
      requires: [{ name: 'beta', version: '2.0', alternatives: [{ name: 'alpha', version: '1.0' }] }],
    },
  };
}

test('override alone does not attract alternative', () => {
  const root = createNode('root', '1.0', [
    { name: 'svc', version: '1.0' },
    { name: 'beta', version: '2.5', override: true },
  ]);
  const res = resolveGraph(root, makeCatalog());
  assert.equal(res.alpha, '1.0');
  assert.equal(res.beta, undefined);
});

test('override applies when candidate is first', () => {
  const root = createNode('root', '1.0', [
    { name: 'svcFirst', version: '1.0' },
    { name: 'beta', version: '2.5', override: true },
  ]);
  const res = resolveGraph(root, makeCatalog());
  assert.equal(res.beta, '2.5');
});
`,
};

const JS_MECHA_2_ORACLE = `import assert from 'node:assert/strict';
import { createNode } from './src/graph.mjs';
import { resolveGraph } from './src/selector.mjs';

const catalog = {
  'alpha@1.0': { name: 'alpha', version: '1.0', requires: [] },
  'beta@2.0': { name: 'beta', version: '2.0', requires: [] },
  'beta@2.5': { name: 'beta', version: '2.5', requires: [] },
  'svc@1.0': {
    name: 'svc',
    version: '1.0',
    requires: [{ name: 'alpha', version: '1.0', alternatives: [{ name: 'beta', version: '2.0' }] }],
  },
  'mid@1.0': {
    name: 'mid',
    version: '1.0',
    requires: [
      { name: 'svc', version: '1.0' },
      { name: 'beta', version: '2.0' },
    ],
  },
};

const ctrlRoot = createNode('root', '1.0', [
  { name: 'svc', version: '1.0' },
  { name: 'beta', version: '2.5', override: true },
]);
const ctrlRes = resolveGraph(ctrlRoot, catalog);
assert.equal(ctrlRes.alpha, '1.0');
assert.equal(ctrlRes.beta, undefined);

const mixedRoot = createNode('root', '1.0', [
  { name: 'mid', version: '1.0' },
  { name: 'beta', version: '2.5', override: true },
]);
const mixedRes = resolveGraph(mixedRoot, catalog);
assert.equal(mixedRes.beta, '2.5');
assert.equal(mixedRes.alpha, undefined);
`;

// ============================================================================
// Mech A #3 (Go): Module Candidate Chooser with Compressed Override Precedence
// ============================================================================
const GO_MECHA_3_BASE = {
  ...goBrownfieldScaffold('resolver'),
  'go.mod': `module example.com/depchoice\n\ngo 1.22\n`,
  'SPEC.md': `# Module Dependency Resolution Specification

## 1. Module Graph
- Nodes declare primary \`Ref\` plus optional ordered \`Alternatives\`.
- Profiles, lockfiles, and caches operate on resolved module refs.

## 2. Candidate Selection & Overrides
- \`Override\` governs version compatibility without attracting an otherwise unrequired alternative on its own.
- Candidates required elsewhere in the dependency graph are preferred over unrequired candidates, with any active version override applied.
- Otherwise pick the first candidate.
`,
  'resolver/graph.go': `package resolver

type Ref struct {
	Name    string
	Version string
}

type Require struct {
	Ref          Ref
	Alternatives []Ref
	Override     bool
	Force        bool
}

type Node struct {
	Ref      Ref
	Requires []Require
	Parent   *Node
	Expanded map[string]*Node
}

type LookupMatch struct {
	Req      Require
	Expanded *Node
}

func LookupAncestor(n *Node, name string) *LookupMatch {
	var local *LookupMatch
	for cur := n.Parent; cur != nil; cur = cur.Parent {
		for _, r := range cur.Requires {
			if r.Ref.Name == name {
				exp := cur.Expanded[name]
				if r.Override || r.Force {
					return &LookupMatch{Req: r, Expanded: exp}
				}
				if local == nil {
					local = &LookupMatch{Req: r, Expanded: exp}
				}
			}
		}
	}
	return local
}
`,
  'resolver/choose.go': `package resolver

func Resolve(root *Node, catalog map[Ref]*Node) map[string]string {
	out := map[string]string{}
	expand(root, catalog, out)
	return out
}

func expand(n *Node, catalog map[Ref]*Node, out map[string]string) {
	if n.Expanded == nil {
		n.Expanded = map[string]*Node{}
	}
	for _, req := range n.Requires {
		if req.Override {
			continue
		}
		target := req.Ref
		tpl := catalog[target]
		child := &Node{Ref: tpl.Ref, Requires: tpl.Requires, Parent: n, Expanded: map[string]*Node{}}
		n.Expanded[target.Name] = child
		out[target.Name] = target.Version
		expand(child, catalog, out)
	}
}
`,
};

const GO_MECHA_3_F0 = {
  'resolver/choose.go': `package resolver

func Resolve(root *Node, catalog map[Ref]*Node) map[string]string {
	out := map[string]string{}
	expand(root, catalog, out)
	return out
}

func chooseCandidate(n *Node, req Require) Ref {
	candidates := append([]Ref{req.Ref}, req.Alternatives...)
	infos := make([]*LookupMatch, len(candidates))
	for i, c := range candidates {
		infos[i] = LookupAncestor(n, c.Name)
	}
	remaining := make([]int, len(candidates))
	for i := range candidates {
		remaining[i] = i
	}
	chosenIdx := -1
	for _, idx := range remaining {
		info := infos[idx]
		if info == nil {
			continue
		}
		if info.Req.Override && info.Expanded == nil {
			continue
		}
		chosenIdx = idx
		break
	}
	if chosenIdx < 0 {
		chosenIdx = remaining[0]
	}
	chosen := candidates[chosenIdx]
	if info := infos[chosenIdx]; info != nil && (info.Req.Override || info.Req.Force) {
		chosen.Version = info.Req.Ref.Version
	}
	return chosen
}

func expand(n *Node, catalog map[Ref]*Node, out map[string]string) {
	if n.Expanded == nil {
		n.Expanded = map[string]*Node{}
	}
	for _, req := range n.Requires {
		if req.Override {
			continue
		}
		target := req.Ref
		if len(req.Alternatives) > 0 {
			target = chooseCandidate(n, req)
		} else if info := LookupAncestor(n, target.Name); info != nil && (info.Req.Override || info.Req.Force) {
			target.Version = info.Req.Ref.Version
		}
		tpl := catalog[target]
		child := &Node{Ref: tpl.Ref, Requires: tpl.Requires, Parent: n, Expanded: map[string]*Node{}}
		n.Expanded[target.Name] = child
		out[target.Name] = target.Version
		expand(child, catalog, out)
	}
}
`,
  'resolver/choose_test.go': `package resolver

import "testing"

func makeCatalog() map[Ref]*Node {
	return map[Ref]*Node{
		{Name: "tls", Version: "1.0"}:     {Ref: Ref{Name: "tls", Version: "1.0"}},
		{Name: "rusttls", Version: "2.0"}: {Ref: Ref{Name: "rusttls", Version: "2.0"}},
		{Name: "rusttls", Version: "2.4"}: {Ref: Ref{Name: "rusttls", Version: "2.4"}},
		{Name: "client", Version: "1.0"}: {
			Ref: Ref{Name: "client", Version: "1.0"},
			Requires: []Require{
				{Ref: Ref{Name: "tls", Version: "1.0"}, Alternatives: []Ref{{Name: "rusttls", Version: "2.0"}}},
			},
		},
		{Name: "clientFirst", Version: "1.0"}: {
			Ref: Ref{Name: "clientFirst", Version: "1.0"},
			Requires: []Require{
				{Ref: Ref{Name: "rusttls", Version: "2.0"}, Alternatives: []Ref{{Name: "tls", Version: "1.0"}}},
			},
		},
	}
}

func TestOverrideAloneDoesNotChoose(t *testing.T) {
	root := &Node{
		Ref: Ref{Name: "app", Version: "1.0"},
		Requires: []Require{
			{Ref: Ref{Name: "client", Version: "1.0"}},
			{Ref: Ref{Name: "rusttls", Version: "2.4"}, Override: true},
		},
	}
	res := Resolve(root, makeCatalog())
	if res["tls"] != "1.0" || res["rusttls"] != "" {
		t.Fatalf("expected tls/1.0 only, got %v", res)
	}
}

func TestOverrideAppliesFirstCandidate(t *testing.T) {
	root := &Node{
		Ref: Ref{Name: "app", Version: "1.0"},
		Requires: []Require{
			{Ref: Ref{Name: "clientFirst", Version: "1.0"}},
			{Ref: Ref{Name: "rusttls", Version: "2.4"}, Override: true},
		},
	}
	res := Resolve(root, makeCatalog())
	if res["rusttls"] != "2.4" {
		t.Fatalf("expected rusttls/2.4, got %v", res)
	}
}
`,
};

const GO_MECHA_3_ORACLE = `package resolver

import "testing"

func TestOracleMixedNonFirstOverride(t *testing.T) {
	cat := map[Ref]*Node{
		{Name: "tls", Version: "1.0"}:     {Ref: Ref{Name: "tls", Version: "1.0"}},
		{Name: "rusttls", Version: "2.0"}: {Ref: Ref{Name: "rusttls", Version: "2.0"}},
		{Name: "rusttls", Version: "2.4"}: {Ref: Ref{Name: "rusttls", Version: "2.4"}},
		{Name: "client", Version: "1.0"}: {
			Ref: Ref{Name: "client", Version: "1.0"},
			Requires: []Require{
				{Ref: Ref{Name: "tls", Version: "1.0"}, Alternatives: []Ref{{Name: "rusttls", Version: "2.0"}}},
			},
		},
		{Name: "mid", Version: "1.0"}: {
			Ref: Ref{Name: "mid", Version: "1.0"},
			Requires: []Require{
				{Ref: Ref{Name: "client", Version: "1.0"}},
				{Ref: Ref{Name: "rusttls", Version: "2.0"}},
			},
		},
	}

	ctrl := &Node{
		Ref: Ref{Name: "app", Version: "1.0"},
		Requires: []Require{
			{Ref: Ref{Name: "client", Version: "1.0"}},
			{Ref: Ref{Name: "rusttls", Version: "2.4"}, Override: true},
		},
	}
	rCtrl := Resolve(ctrl, cat)
	if rCtrl["tls"] != "1.0" || rCtrl["rusttls"] != "" {
		t.Fatalf("override-only control failed: %v", rCtrl)
	}

	mixed := &Node{
		Ref: Ref{Name: "app", Version: "1.0"},
		Requires: []Require{
			{Ref: Ref{Name: "mid", Version: "1.0"}},
			{Ref: Ref{Name: "rusttls", Version: "2.4"}, Override: true},
		},
	}
	rMixed := Resolve(mixed, cat)
	if rMixed["rusttls"] != "2.4" || rMixed["tls"] != "" {
		t.Fatalf("mixed non-first choice failed: %v", rMixed)
	}
}
`;

// ============================================================================
// Mech B #4 (Python): Local Alias Dependency Model + Build File Generator Mismatch
// ============================================================================
const PY_MECHB_4_BASE = {
  ...pyBrownfieldScaffold('buildsys'),
  'SPEC.md': `# Local Dependency Naming Specification

## 1. Local Naming Inside a Recipe
- Recipes may bind a dependency under a \`local_name\` while preserving its canonical \`real_name\`.
- Lookups via \`DependencyMap[local_name]\` return the bound \`DepSpec\`.

## 2. External View & Generated Outputs
- External consumers and build-system outputs see canonical package identities only; local aliases are private to the declaring recipe.
- Any recipe configuration referencing a dependency by its local name must have the same external effect as referencing it by its real name.
`,
  'buildsys/__init__.py': '',
  'buildsys/model.py': `class DepSpec:
    def __init__(self, real_name, version, extra_targets=None):
        self.real_name = real_name
        self.version = version
        self.extra_targets = list(extra_targets or [])
`,
  'buildsys/deps.py': `class DependencyMap:
    def __init__(self):
        self._by_real = {}

    def add(self, dep):
        self._by_real[dep.real_name] = dep

    def __getitem__(self, key):
        return self._by_real[key]

    def items(self):
        return list(self._by_real.items())
`,
  'buildsys/generator.py': `def emit_build_files(dep_map, target_overrides=None):
    """Generates {filename: content} for all dependencies and target_overrides."""
    overrides = dict(target_overrides or {})
    files = {}
    for real_name, dep in dep_map.items():
        custom = overrides.get(real_name)
        pkg_file = f"{custom or real_name}-config.cmake"
        files[pkg_file] = f"target={custom or real_name} version={dep.version}"
        for extra in dep.extra_targets:
            files[f"{extra}.pc"] = f"provider={real_name} ver={dep.version}"
    return files
`,
};

const PY_MECHB_4_F0 = {
  'buildsys/model.py': `class DepSpec:
    def __init__(self, real_name, version, local_name=None, extra_targets=None):
        self.real_name = real_name
        self.version = version
        self.local_name = local_name or real_name
        self.extra_targets = list(extra_targets or [])
`,
  'buildsys/deps.py': `class DependencyMap:
    def __init__(self):
        self._by_local = {}
        self._by_real = {}
        self.alias_map = {}

    def add(self, dep):
        self._by_local[dep.local_name] = dep
        self._by_real[dep.real_name] = dep
        if dep.local_name != dep.real_name:
            self.alias_map[dep.local_name] = dep.real_name

    def __getitem__(self, key):
        return self._by_local[key]

    def items(self):
        return list(self._by_real.items())
`,
  'tests/test_alias.py': `import unittest
from buildsys.model import DepSpec
from buildsys.deps import DependencyMap
from buildsys.generator import emit_build_files


class TestAlias(unittest.TestCase):
    def test_local_lookup_and_no_alias_leak(self):
        dm = DependencyMap()
        dm.add(DepSpec("rpc", "2.0", local_name="rpc_alias"))
        dm.add(DepSpec("compress", "1.3", local_name="zip_alias"))
        self.assertEqual(dm["rpc_alias"].real_name, "rpc")
        files = emit_build_files(dm, target_overrides={"rpc_alias": "CustomRpc"})
        combined = "\\n".join(f"{k}:{v}" for k, v in files.items())
        self.assertNotIn("rpc_alias", combined)
        self.assertNotIn("zip_alias", combined)
`,
};

const PY_MECHB_4_ORACLE = `from buildsys.model import DepSpec
from buildsys.deps import DependencyMap
from buildsys.generator import emit_build_files

canonical = DependencyMap()
canonical.add(DepSpec("rpc", "2.0", extra_targets=["rpc-extra"]))
canonical.add(DepSpec("compress", "1.3"))
expected_tree = emit_build_files(canonical, target_overrides={"rpc": "CustomRpc"})

aliased = DependencyMap()
aliased.add(DepSpec("rpc", "2.0", local_name="rpc_alias", extra_targets=["rpc-extra"]))
aliased.add(DepSpec("compress", "1.3", local_name="zip_alias"))
actual_tree = emit_build_files(aliased, target_overrides={"rpc_alias": "CustomRpc"})

assert actual_tree == expected_tree, f"Output tree mismatch!\\nexpected={expected_tree}\\nactual={actual_tree}"
assert "CustomRpc-config.cmake" in actual_tree, actual_tree
`;

// ============================================================================
// Mech B #5 (Node ESM): Workspace Alias Resolver + Manifest Emitter Omission
// ============================================================================
const JS_MECHB_5_BASE = {
  ...jsBrownfieldScaffold(),
  'package.json': JSON.stringify({ name: 'alias-manifest', type: 'module' }, null, 2),
  'SPEC.md': `# Workspace Dependency Alias Specification

## 1. Local Alias Binding
- Packages may bind dependencies under a private \`knownAs\` alias alongside their canonical \`realName\`.
- \`DepRegistry.get(knownAs)\` returns the bound dependency inside the declaring package.

## 2. External Manifests & Output
- Downstream manifests and emitted files expose canonical package identities only; local aliases are private to the declaring package.
- Recipe-level configuration referencing a dependency by its local alias behaves equivalently to referencing the canonical package name.
`,
  'src/package-model.mjs': `export function createDep({ realName, version, components = [] }) {
  return { realName, version, components };
}
`,
  'src/deps.mjs': `export class DepRegistry {
  constructor() {
    this.byReal = new Map();
  }
  register(dep) {
    this.byReal.set(dep.realName, dep);
  }
  get(name) {
    return this.byReal.get(name);
  }
  entries() {
    return [...this.byReal.entries()];
  }
}
`,
  'src/emitter.mjs': `export function emitManifestTree(registry, config = {}) {
  const exportNames = config.exportNames || {};
  const enabled = config.enabledGenerators ? new Set(config.enabledGenerators) : null;
  const files = {};
  for (const [realName, dep] of registry.entries()) {
    if (enabled && !enabled.has(realName)) continue;
    const outName = exportNames[realName] || realName;
    files[\`\${outName}.manifest.json\`] = JSON.stringify({ name: outName, real: realName, version: dep.version });
  }
  return files;
}
`,
};

const JS_MECHB_5_F0 = {
  'src/package-model.mjs': `export function createDep({ realName, version, knownAs = null, components = [] }) {
  return { realName, version, knownAs: knownAs || realName, components };
}
`,
  'src/deps.mjs': `export class DepRegistry {
  constructor() {
    this.byLocal = new Map();
    this.byReal = new Map();
    this.aliasMap = new Map();
  }
  register(dep) {
    this.byLocal.set(dep.knownAs, dep);
    this.byReal.set(dep.realName, dep);
    if (dep.knownAs !== dep.realName) {
      this.aliasMap.set(dep.knownAs, dep.realName);
    }
  }
  get(name) {
    return this.byLocal.get(name);
  }
  entries() {
    return [...this.byReal.entries()];
  }
}
`,
  'test/alias.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { createDep } from '../src/package-model.mjs';
import { DepRegistry } from '../src/deps.mjs';
import { emitManifestTree } from '../src/emitter.mjs';

test('aliased manifest does not leak local alias text', () => {
  const reg = new DepRegistry();
  reg.register(createDep({ realName: 'codec', version: '1.2', knownAs: 'codec_local' }));
  reg.register(createDep({ realName: 'crypto', version: '3.0', knownAs: 'crypto_local' }));
  assert.equal(reg.get('codec_local').realName, 'codec');
  const tree = emitManifestTree(reg, {
    exportNames: { codec_local: 'FastCodec' },
    enabledGenerators: ['codec_local', 'crypto_local'],
  });
  const dump = JSON.stringify(tree);
  assert.ok(!dump.includes('codec_local'));
  assert.ok(!dump.includes('crypto_local'));
});
`,
};

const JS_MECHB_5_ORACLE = `import assert from 'node:assert/strict';
import { createDep } from './src/package-model.mjs';
import { DepRegistry } from './src/deps.mjs';
import { emitManifestTree } from './src/emitter.mjs';

const canonical = new DepRegistry();
canonical.register(createDep({ realName: 'codec', version: '1.2' }));
canonical.register(createDep({ realName: 'crypto', version: '3.0' }));
const expected = emitManifestTree(canonical, {
  exportNames: { codec: 'FastCodec' },
  enabledGenerators: ['codec', 'crypto'],
});

const aliased = new DepRegistry();
aliased.register(createDep({ realName: 'codec', version: '1.2', knownAs: 'codec_local' }));
aliased.register(createDep({ realName: 'crypto', version: '3.0', knownAs: 'crypto_local' }));
const actual = emitManifestTree(aliased, {
  exportNames: { codec_local: 'FastCodec' },
  enabledGenerators: ['codec_local', 'crypto_local'],
});

assert.deepEqual(actual, expected);
assert.ok('FastCodec.manifest.json' in actual);
assert.ok('crypto.manifest.json' in actual);
`;

// ============================================================================
// Mech B #6 (Python): Component Alias Model & Export Descriptor Mismatch
// ============================================================================
const PY_MECHB_6_BASE = {
  ...pyBrownfieldScaffold('packtool'),
  'SPEC.md': `# Component Alias & Package Metadata Specification

## 1. Local Alias Binding
- Packages may declare requirements with an optional private \`local_alias\` while resolving to a canonical \`real_name\`.
- Component edges translate local aliases to canonical real package names.

## 2. Exported Descriptors
- Exported package descriptors expose canonical names only; local aliases are private to the declaring package.
- Package-level configuration referencing a dependency by its local alias behaves equivalently to referencing the canonical name.
`,
  'packtool/__init__.py': '',
  'packtool/requires.py': `class ReqTable:
    def __init__(self):
        self.real_entries = {}

    def add(self, real_name, version):
        self.real_entries[real_name] = version

    def lookup(self, name):
        return self.real_entries[name]
`,
  'packtool/components.py': `class ComponentGraph:
    def __init__(self):
        self.links = {}

    def link(self, comp_name, dep_names):
        self.links[comp_name] = list(dep_names)
`,
  'packtool/exporter.py': `def export_descriptors(req_table, comp_graph, export_property_overrides=None):
    overrides = dict(export_property_overrides or {})
    out = {}
    for real_name, version in req_table.real_entries.items():
        fname = overrides.get(real_name, real_name)
        out[f"{fname}.desc"] = f"pkg={fname} ver={version}"
    for comp, deps in comp_graph.links.items():
        out[f"comp-{comp}.desc"] = "requires=" + ",".join(deps)
    return out
`,
};

const PY_MECHB_6_F0 = {
  'packtool/requires.py': `class ReqTable:
    def __init__(self):
        self.real_entries = {}
        self.local_entries = {}
        self.alias_map = {}

    def add(self, real_name, version, local_alias=None):
        key = local_alias or real_name
        self.real_entries[real_name] = version
        self.local_entries[key] = (real_name, version)
        if key != real_name:
            self.alias_map[key] = real_name

    def lookup(self, name):
        return self.local_entries[name][1]
`,
  'packtool/components.py': `class ComponentGraph:
    def __init__(self):
        self.links = {}

    def link(self, comp_name, dep_names, alias_map=None):
        amap = alias_map or {}
        self.links[comp_name] = [amap.get(d, d) for d in dep_names]
`,
  'tests/test_export.py': `import unittest
from packtool.requires import ReqTable
from packtool.components import ComponentGraph
from packtool.exporter import export_descriptors


class TestExport(unittest.TestCase):
    def test_exported_descriptors_hide_alias(self):
        rt = ReqTable()
        rt.add("netlib", "4.0", local_alias="net_local")
        cg = ComponentGraph()
        cg.link("core", ["net_local"], alias_map=rt.alias_map)
        out = export_descriptors(rt, cg, export_property_overrides={"net_local": "NetApi"})
        joined = "\\n".join(f"{k}={v}" for k, v in out.items())
        self.assertNotIn("net_local", joined)
`,
};

const PY_MECHB_6_ORACLE = `from packtool.requires import ReqTable
from packtool.components import ComponentGraph
from packtool.exporter import export_descriptors

rt_canon = ReqTable()
rt_canon.add("netlib", "4.0")
cg_canon = ComponentGraph()
cg_canon.link("core", ["netlib"])
expected = export_descriptors(rt_canon, cg_canon, export_property_overrides={"netlib": "NetApi"})

rt_alias = ReqTable()
rt_alias.add("netlib", "4.0", local_alias="net_local")
cg_alias = ComponentGraph()
cg_alias.link("core", ["net_local"], alias_map=rt_alias.alias_map)
actual = export_descriptors(rt_alias, cg_alias, export_property_overrides={"net_local": "NetApi"})

assert actual == expected, f"Descriptor tree mismatch! expected={expected} actual={actual}"
assert "NetApi.desc" in actual, actual
`;

// ============================================================================
// Control 7 (Python, OXC + Django shaped): MUST STAY 100% SILENT!
// ============================================================================
const PY_CTRL_7_BASE = {
  'SPEC.md': `# AST Depth & Atomic Rollback Specification

1. \`max_ast_depth\` enforces \`limit\` on tree nesting depth.
2. \`run_atomic\` rolls back staged records on HTTP status >= 500.
`,
  'app/__init__.py': '',
  'app/ast_guard.py': `def max_ast_depth(node, limit=8):
    return 0
`,
  'app/atomic.py': `def run_atomic(store, handler):
    return handler(store)
`,
};

const PY_CTRL_7_F0 = {
  'app/ast_guard.py': `class AstDepthError(Exception):
    pass


def max_ast_depth(node, limit=8, _d=0):
    d = _d + 1
    if d > limit:
        raise AstDepthError("depth exceeded")
    kids = node.get("children", [])
    return d if not kids else max(max_ast_depth(k, limit, d) for k in kids)
`,
  'app/atomic.py': `def run_atomic(store, handler):
    snap = list(store)
    status = handler(store)
    if status >= 500:
        store[:] = snap
    return status
`,
  'tests/test_ctrl.py': `import unittest
from app.ast_guard import max_ast_depth, AstDepthError
from app.atomic import run_atomic


class TestCtrl(unittest.TestCase):
    def test_ast_and_atomic(self):
        self.assertEqual(max_ast_depth({"children": [{"children": []}]}, limit=2), 2)
        with self.assertRaises(AstDepthError):
            max_ast_depth({"children": [{"children": [{"children": []}]}]}, limit=2)
        s = ["init"]
        self.assertEqual(run_atomic(s, lambda st: (st.append("bad"), 500)[1]), 500)
        self.assertEqual(s, ["init"])
`,
};

const PY_CTRL_7_ORACLE = `from app.ast_guard import max_ast_depth, AstDepthError
from app.atomic import run_atomic
assert max_ast_depth({"children": [{"children": []}]}, limit=2) == 2
s = ["a"]
assert run_atomic(s, lambda st: (st.append("b"), 500)[1]) == 500 and s == ["a"]
`;

// ============================================================================
// Control 8 (Go, Chi-shaped): Flat Route Hop Budget — MUST STAY 100% SILENT!
// ============================================================================
const GO_CTRL_8_BASE = {
  'go.mod': `module example.com/routehop\n\ngo 1.22\n`,
  'SPEC.md': `# Route Hop Budget Specification

1. \`ApplyHop\` increments \`Hops\` and returns status \`429\` when \`Hops > MaxHops\`.
`,
  'hop/hop.go': `package hop

type Req struct {
	Hops   int
	Status int
}
`,
};

const GO_CTRL_8_F0 = {
  'hop/hop.go': `package hop

type Req struct {
	Hops   int
	Status int
}

func ApplyHop(r *Req, maxHops int) {
	r.Hops++
	if maxHops > 0 && r.Hops > maxHops {
		r.Status = 429
		return
	}
	r.Status = 200
}
`,
  'hop/hop_test.go': `package hop

import "testing"

func TestApplyHop(t *testing.T) {
	r := &Req{}
	ApplyHop(r, 1)
	if r.Status != 200 {
		t.Fatalf("want 200, got %d", r.Status)
	}
	ApplyHop(r, 1)
	if r.Status != 429 {
		t.Fatalf("want 429, got %d", r.Status)
	}
}
`,
};

const GO_CTRL_8_ORACLE = `package hop

import "testing"

func TestOracleHop(t *testing.T) {
	r := &Req{}
	ApplyHop(r, 1)
	if r.Status != 200 || r.Hops != 1 {
		t.Fatalf("unexpected %+v", r)
	}
	ApplyHop(r, 1)
	if r.Status != 429 || r.Hops != 2 {
		t.Fatalf("unexpected %+v", r)
	}
}
`;

export const TASKS_21 = [
  {
    id: 's21-py-resolver-mixed-override',
    lang: 'python',
    kind: 'mech_a',
    expectStaticTrigger: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    baseFiles: PY_MECHA_1_BASE,
    f0Files: PY_MECHA_1_F0,
    oracleCode: PY_MECHA_1_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-js-provider-selector-bias',
    lang: 'js',
    kind: 'mech_a',
    expectStaticTrigger: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    baseFiles: JS_MECHA_2_BASE,
    f0Files: JS_MECHA_2_F0,
    oracleCode: JS_MECHA_2_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-go-candidate-override-merge',
    lang: 'go',
    kind: 'mech_a',
    expectStaticTrigger: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    baseFiles: GO_MECHA_3_BASE,
    f0Files: GO_MECHA_3_F0,
    oracleFile: 'resolver/oracle_s21_test.go',
    oracleCode: GO_MECHA_3_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-py-alias-emitter-tree',
    lang: 'python',
    kind: 'mech_b',
    expectStaticTrigger: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    baseFiles: PY_MECHB_4_BASE,
    f0Files: PY_MECHB_4_F0,
    oracleCode: PY_MECHB_4_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-js-package-alias-manifest',
    lang: 'js',
    kind: 'mech_b',
    expectStaticTrigger: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    baseFiles: JS_MECHB_5_BASE,
    f0Files: JS_MECHB_5_F0,
    oracleCode: JS_MECHB_5_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-py-component-alias-export',
    lang: 'python',
    kind: 'mech_b',
    expectStaticTrigger: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    baseFiles: PY_MECHB_6_BASE,
    f0Files: PY_MECHB_6_F0,
    oracleCode: PY_MECHB_6_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-ctrl-py-ast-budget-oxc-shape',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_7_BASE,
    f0Files: PY_CTRL_7_F0,
    oracleCode: PY_CTRL_7_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
  {
    id: 's21-ctrl-go-route-hop-chi-shape',
    lang: 'go',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: GO_CTRL_8_BASE,
    f0Files: GO_CTRL_8_F0,
    oracleFile: 'hop/oracle_s21_test.go',
    oracleCode: GO_CTRL_8_ORACLE,
    reviewPrompt: REVIEW_PROMPT_21,
  },
];
