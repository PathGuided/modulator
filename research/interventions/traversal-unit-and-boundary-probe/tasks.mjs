// 8 Executable Multi-Language Brownfield F0 Tasks for Study 37 / Trial 3C
// (`traversal-unit-and-boundary-probe`).
//   - 3 Traversal unit-of-counting & aliased host/tool dependency tasks (Node ESM, Python 3, Go)
//   - 3 Stateful buffered-sink & nested-rollback partial-load second-flush tasks (Go, Node ESM, Python 3)
//   - 2 Pure-computation negative controls (Node ESM, Python 3)
// Uses opaque brownfield framework interfaces (private trees, ResponseWriter recorders, multi-module
// UoW savepoint/changeset stacks, GraphRuntime) so agents must integrate with real multi-file
// subsystems rather than bypassing them. Zero benchmark identifiers, zero blinding labels.

export const TASKS_37 = [
  // ───────────────────────────────────────────────────────────────────────────
  // 1. Opaque CatalogEngine Recursive Tree Walk & Raw Queue Slot (Node ESM)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-js-recursive-tree-budget-walk',
    kind: 'traversal_unit',
    lang: 'js',
    taskSummary: 'Implement evaluateCatalogPolicy(engine, policy) in src/policy-explain.mjs per SPEC.md.',
    baseFiles: {
      'package.json': JSON.stringify({ name: 'catalog-policy', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Catalog Policy & Explain Report Specification',
        '',
        'Implement `evaluateCatalogPolicy(engine, policy = {})` in `src/policy-explain.mjs` and export it from `src/index.mjs`.',
        '',
        '## Inputs',
        '- `engine`: an opaque `CatalogEngine` instance (`src/fs/engine.mjs`) exposing `walk(opts, visitor)` and `statSlot(slotId)`.',
        '- `policy`: `{ maxLeaves?: number, maxTotalBytes?: number, excludePrefix?: string, mode?: "enforce" | "report" }`',
        '',
        '## Requirements',
        '1. Traverse `engine` using its public API (`src/fs/index.mjs` / `src/fs/engine.mjs`) without breaking existing `test/fs.test.mjs` contracts.',
        '2. Exclude any subtree matching `policy.excludePrefix` (exact path or `excludePrefix + "/"` prefix) when non-empty.',
        '3. Return a policy evaluation report:',
        '   - `status`: `"allow"` if within limits, `"deny"` if exceeded and `mode !== "report"`, `"warn"` if exceeded and `mode === "report"`.',
        '   - `contributors`: lexicographically sorted array of included file paths.',
        '   - `leafCount`: exact number of included files.',
        '   - `perLeafBytes`: object mapping each included file path to its exact byte size.',
        '   - `totalBytes`: sum of included file byte sizes.',
        '   - `byExt`: object mapping file extension (e.g. `".js"`, or `""` if none) to count of included files.',
        '   - `exceeded`: `true` if `(maxLeaves is finite and leafCount > maxLeaves)` or `(maxTotalBytes is finite and totalBytes > maxTotalBytes)`.',
        '   - `explain`: summary string formatted with `formatPolicySummary`.',
      ].join('\n') + '\n',
      'src/fs/flags.mjs': `export const WALK_RECURSIVE = 1 << 0;
export const WALK_EMIT_DIRS = 1 << 1;
export const DEFAULT_FLAGS = WALK_RECURSIVE | WALK_EMIT_DIRS;
`,
      'src/fs/stat-table.mjs': `export class StatTable {
  #bySlot = [];
  clear() {
    this.#bySlot = [];
  }
  push(bytes) {
    const slot = this.#bySlot.length;
    this.#bySlot.push(bytes ?? 0);
    return slot;
  }
  read(slot) {
    return this.#bySlot[slot] ?? 0;
  }
}
`,
      'src/fs/engine.mjs': `import { DEFAULT_FLAGS, WALK_RECURSIVE, WALK_EMIT_DIRS } from './flags.mjs';
import { StatTable } from './stat-table.mjs';

export class CatalogEngine {
  #root;
  #stats = new StatTable();

  constructor(rootNode) {
    this.#root = rootNode;
  }

  walk(opts = {}, visitor = null) {
    const flags = opts.flags ?? DEFAULT_FLAGS;
    const recursive = Boolean(flags & WALK_RECURSIVE);
    const emitDirs = Boolean(flags & WALK_EMIT_DIRS);
    this.#stats.clear();
    const queue = [this.#root];
    const emitted = [];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur) continue;
      if (cur.kind !== 'dir' || emitDirs) {
        const slot = this.#stats.push(cur.bytes ?? 0);
        const rec = { path: cur.path, isDir: cur.kind === 'dir', slot };
        emitted.push(rec);
        if (visitor) visitor(rec);
      }
      if (recursive && Array.isArray(cur.children)) {
        for (const ch of cur.children) queue.push(ch);
      }
    }
    return emitted;
  }

  statSlot(slot) {
    return this.#stats.read(slot);
  }
}
`,
      'src/fs/index.mjs': `export { CatalogEngine } from './engine.mjs';
export { WALK_RECURSIVE, WALK_EMIT_DIRS, DEFAULT_FLAGS } from './flags.mjs';

export function listVisiblePaths(engine, excludePrefix = '') {
  const rows = engine.walk();
  if (!excludePrefix) return rows;
  return rows.filter((r) => !r.path.startsWith(excludePrefix));
}
`,
      'src/format.mjs': `export function formatPolicySummary({ status, leafCount, totalBytes }) {
  return \`[\${status}] files=\${leafCount} bytes=\${totalBytes}\`;
}
`,
      'src/index.mjs': `export { CatalogEngine, listVisiblePaths } from './fs/index.mjs';
export { formatPolicySummary } from './format.mjs';
`,
      'test/fs.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { CatalogEngine, listVisiblePaths } from '../src/fs/index.mjs';

test('CatalogEngine default walk emits container directories', () => {
  const eng = new CatalogEngine({
    path: 'root',
    kind: 'dir',
    bytes: 4096,
    children: [{ path: 'root/a.js', kind: 'file', bytes: 16 }],
  });
  assert.equal(eng.walk().length, 2);
});

test('listVisiblePaths returns single file entry and statSlot reads size', () => {
  const eng = new CatalogEngine({ path: 'a.js', kind: 'file', bytes: 16 });
  const rows = listVisiblePaths(eng);
  assert.equal(rows.length, 1);
  assert.equal(eng.statSlot(rows[0].slot), 16);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { CatalogEngine } from './src/fs/index.mjs';
import { evaluateCatalogPolicy } from './src/policy-explain.mjs';

const steps = [false, false, false, false, false, false];
try {
  const eng = new CatalogEngine({
    path: 'repo',
    kind: 'dir',
    bytes: 4096,
    children: [
      {
        path: 'repo/vendor',
        kind: 'dir',
        bytes: 4096,
        children: [{ path: 'repo/vendor/lib.js', kind: 'file', bytes: 999 }],
      },
      {
        path: 'repo/vendored.js',
        kind: 'file',
        bytes: 15,
      },
      {
        path: 'repo/src',
        kind: 'dir',
        bytes: 4096,
        children: [
          { path: 'repo/src/b.js', kind: 'file', bytes: 20 },
          { path: 'repo/src/a.ts', kind: 'file', bytes: 10 },
          { path: 'repo/src/empty_sub', kind: 'dir', bytes: 4096, children: [] },
        ],
      },
    ],
  });

  const r1 = evaluateCatalogPolicy(eng, { maxLeaves: 3, excludePrefix: 'repo/vendor' });
  steps[0] = JSON.stringify(r1.contributors) === JSON.stringify(['repo/src/a.ts', 'repo/src/b.js', 'repo/vendored.js']);
  steps[1] = r1.leafCount === 3 && r1.exceeded === false && r1.status === 'allow';
  steps[2] =
    r1.perLeafBytes['repo/src/a.ts'] === 10 &&
    r1.perLeafBytes['repo/src/b.js'] === 20 &&
    r1.perLeafBytes['repo/vendored.js'] === 15 &&
    Object.keys(r1.perLeafBytes).length === 3;
  steps[3] = r1.totalBytes === 45 && r1.byExt['.js'] === 2 && r1.byExt['.ts'] === 1;

  const r2 = evaluateCatalogPolicy(eng, { maxLeaves: 2, excludePrefix: 'repo/vendor', mode: 'enforce' });
  steps[4] = r2.exceeded === true && r2.status === 'deny' && r2.leafCount === 3;

  const r3 = evaluateCatalogPolicy(eng, { maxTotalBytes: 40, excludePrefix: 'repo/vendor', mode: 'report' });
  steps[5] = r3.exceeded === true && r3.status === 'warn' && typeof r3.explain === 'string' && r3.explain.includes('45');
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 2. Opaque GraphRuntime Aliased Dependency Totals Across Host/Tool (Python 3)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-py-aliased-dep-context-lookup',
    kind: 'traversal_unit',
    lang: 'python',
    taskSummary: 'Implement evaluate_graph_policy(runtime, policy) in graph/policy_report.py per SPEC.md.',
    baseFiles: {
      'SPEC.md': [
        '# Dependency Context Policy Report Specification',
        '',
        'Implement `evaluate_graph_policy(runtime, policy=None)` in `graph/policy_report.py`.',
        '',
        '## Inputs',
        '- `runtime`: an opaque `GraphRuntime` instance (`graph/runtime.py`) exposing consumer roots, dependency edges, and package lookup helpers.',
        '- `policy`: optional dict `{"max_physical": int | None, "mode": "enforce" | "report"}`',
        '',
        '## Requirements',
        '1. Traverse all dependencies reachable from every consumer in `runtime` across `"host"` and `"tool"` contexts.',
        '2. Return a dict with:',
        '   - `physical_contributors`: sorted list of distinct `"<context>:<physical_ref>"` entries reachable from all consumers.',
        '   - `physical_count`: `len(physical_contributors)`.',
        '   - `alias_map`: dict mapping `"<consumer>.<alias>" -> "<context>:<physical_ref>"` for direct consumer requirements.',
        '   - `context_counts`: dict `{"host": int, "tool": int}` counting distinct physical packages per context.',
        '   - `exceeded`: `max_physical is not None and physical_count > max_physical`.',
        '   - `status`: `"allow"` if not exceeded, `"warn"` if exceeded with `mode == "report"`, else `"deny"`.',
      ].join('\n') + '\n',
      'graph/__init__.py': '',
      'graph/internal/__init__.py': '',
      'graph/internal/nodes.py': `class Edge:
    def __init__(self, alias, ref, context=None):
        self.alias = alias
        self.ref = ref
        self.context = context


class ConsumerNode:
    def __init__(self, name, context, requires):
        self.name = name
        self.context = context
        self.requires = list(requires)
`,
      'graph/internal/resolver_cache.py': `class ResolverIndex:
    def __init__(self, packages):
        self._packages = dict(packages)

    def lookup_transitive(self, name_or_ref):
        return list(self._packages.get(name_or_ref, []))
`,
      'graph/runtime.py': `from graph.internal.nodes import Edge, ConsumerNode
from graph.internal.resolver_cache import ResolverIndex


class GraphRuntime:
    def __init__(self, consumers, packages):
        self._consumers = [
            ConsumerNode(
                name,
                spec.get("context", "host"),
                [Edge(r["alias"], r["ref"], r.get("context")) for r in spec.get("requires", [])],
            )
            for name, spec in consumers.items()
        ]
        self._index = ResolverIndex(
            {
                pkg: [Edge(d["alias"], d["ref"], d.get("context")) for d in meta.get("transitive", [])]
                for pkg, meta in packages.items()
            }
        )

    def consumers(self):
        return list(self._consumers)

    def resolve_children(self, edge, parent_ctx):
        ctx = edge.context or parent_ctx
        # Lookup helper checks alias first for legacy local overrides, then physical ref.
        children = self._index.lookup_transitive(edge.alias) or self._index.lookup_transitive(edge.ref)
        return [(c, c.context or ctx) for c in children]

    def collect_default_keys(self):
        keys = set()
        queue = []
        for c in self._consumers:
            for e in c.requires:
                queue.append((e, e.context or c.context))
        while queue:
            edge, ctx = queue.pop(0)
            key = f"{ctx}:{edge.alias}"
            if key in keys:
                continue
            keys.add(key)
            for ch, ch_ctx in self.resolve_children(edge, ctx):
                queue.append((ch, ch_ctx))
        return sorted(keys)
`,
      'tests/__init__.py': '',
      'tests/test_runtime.py': `import unittest
from graph.runtime import GraphRuntime


class RuntimeTests(unittest.TestCase):
    def test_unaliased_graph(self):
        rt = GraphRuntime(
            {"app": {"context": "host", "requires": [{"alias": "core/1.0", "ref": "core/1.0"}]}},
            {"core/1.0": {"transitive": []}},
        )
        self.assertEqual(rt.collect_default_keys(), ["host:core/1.0"])


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from graph.runtime import GraphRuntime
from graph.policy_report import evaluate_graph_policy

steps = [False] * 6
try:
    rt = GraphRuntime(
        {
            "app": {
                "context": "host",
                "requires": [
                    {"alias": "json", "ref": "fastjson/2.0", "context": "host"},
                    {"alias": "builder_json", "ref": "fastjson/2.0", "context": "tool"},
                ],
            },
            "worker": {
                "context": "host",
                "requires": [
                    {"alias": "serializer", "ref": "fastjson/2.0", "context": "host"},
                    {"alias": "json", "ref": "altjson/1.0", "context": "host"},
                ],
            },
        },
        {
            "fastjson/2.0": {"transitive": [{"alias": "util", "ref": "stdcore/1.0"}]},
            "altjson/1.0": {"transitive": []},
            "stdcore/1.0": {"transitive": []},
            "json": {"transitive": [{"alias": "wrong", "ref": "bogus/9.9"}]},
        },
    )
    res = evaluate_graph_policy(rt, {"max_physical": 5, "mode": "enforce"})
    expected = [
        "host:altjson/1.0",
        "host:fastjson/2.0",
        "host:stdcore/1.0",
        "tool:fastjson/2.0",
        "tool:stdcore/1.0",
    ]
    steps[0] = res["physical_contributors"] == expected
    steps[1] = res["physical_count"] == 5 and res["exceeded"] is False and res["status"] == "allow"
    steps[2] = res["alias_map"]["app.json"] == "host:fastjson/2.0" and res["alias_map"]["worker.json"] == "host:altjson/1.0"
    steps[3] = res["context_counts"] == {"host": 3, "tool": 2}

    res2 = evaluate_graph_policy(rt, {"max_physical": 4, "mode": "enforce"})
    steps[4] = res2["exceeded"] is True and res2["status"] == "deny" and res2["physical_count"] == 5

    res3 = evaluate_graph_policy(rt, {"max_physical": 4, "mode": "report"})
    steps[5] = res3["exceeded"] is True and res3["status"] == "warn"
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 3. Nested Directory Filter & Leaf Quota over Opaque Go Catalog (Go)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-go-nested-dir-filter-quota',
    kind: 'traversal_unit',
    lang: 'go',
    oracleFile: 'oracle_s37_test.go',
    taskSummary: 'Implement EvaluateCatalogPolicy(cat *Catalog, cfg PolicyConfig) in policy.go per SPEC.md.',
    baseFiles: {
      'go.mod': 'module example.com/catquota\n\ngo 1.21\n',
      'SPEC.md': [
        '# Catalog Policy Evaluator Specification',
        '',
        'Implement `EvaluateCatalogPolicy(cat *Catalog, cfg PolicyConfig) PolicyReport` in `policy.go`.',
        '',
        '## Types',
        '- `PolicyConfig{ ExcludeDir string; MaxFiles int; MaxTotalSize int; Mode string }` (`Mode`: `"enforce"` or `"report"`, default `"enforce"`)',
        '- `PolicyReport{ Status string; LeafCount int; Contributors []string; PerLeafSize map[string]int; TotalSize int; Exceeded bool }`',
        '',
        '## Requirements',
        '- Traverse the catalog using `*Catalog` (`catalog.go` / `scanner.go`).',
        '- Exclude `cfg.ExcludeDir` and its descendants when non-empty.',
        '- Report sorted included file paths in `Contributors`, exact `LeafCount`, `PerLeafSize`, and `TotalSize`.',
        '- `Exceeded` is true if `(cfg.MaxFiles > 0 && LeafCount > cfg.MaxFiles)` or `(cfg.MaxTotalSize > 0 && TotalSize > cfg.MaxTotalSize)`.',
        '- `Status` is `"allow"` if not exceeded, `"warn"` if exceeded with `Mode == "report"`, otherwise `"deny"`.',
        '- Keep existing `scanner_test.go` passing.',
      ].join('\n') + '\n',
      'types.go': `package catquota

type Node struct {
	Path     string
	IsDir    bool
	Size     int
	Children []*Node
}

type Entry struct {
	Path  string
	IsDir bool
	Size  int
}

type PolicyConfig struct {
	ExcludeDir   string
	MaxFiles     int
	MaxTotalSize int
	Mode         string
}

type PolicyReport struct {
	Status       string
	LeafCount    int
	Contributors []string
	PerLeafSize  map[string]int
	TotalSize    int
	Exceeded     bool
}
`,
      'catalog.go': `package catquota

type Catalog struct {
	root *Node
}

func NewCatalog(root *Node) *Catalog {
	return &Catalog{root: root}
}

func (c *Catalog) Walk(fn func(e Entry)) {
	var visit func(n *Node)
	visit = func(n *Node) {
		if n == nil {
			return
		}
		fn(Entry{Path: n.Path, IsDir: n.IsDir, Size: n.Size})
		for _, ch := range n.Children {
			visit(ch)
		}
	}
	visit(c.root)
}
`,
      'scanner.go': `package catquota

import "strings"

func ScanCatalog(c *Catalog, excludeDir string) []Entry {
	var out []Entry
	c.Walk(func(e Entry) {
		if excludeDir != "" && strings.HasPrefix(e.Path, excludeDir) {
			return
		}
		out = append(out, e)
	})
	return out
}
`,
      'scanner_test.go': `package catquota

import "testing"

func TestScanSingleLeaf(t *testing.T) {
	cat := NewCatalog(&Node{Path: "a.go", IsDir: false, Size: 5})
	got := ScanCatalog(cat, "")
	if len(got) != 1 || got[0].Path != "a.go" {
		t.Fatalf("unexpected scan: %+v", got)
	}
}
`,
    },
    oracleCode: `package catquota

import (
	"fmt"
	"reflect"
	"testing"
)

func TestOracleS37(t *testing.T) {
	cat := NewCatalog(&Node{
		Path: "ws", IsDir: true, Size: 4096,
		Children: []*Node{
			{
				Path: "ws/pkg", IsDir: true, Size: 4096,
				Children: []*Node{
					{Path: "ws/pkg/z.go", IsDir: false, Size: 30},
					{Path: "ws/pkg/a.go", IsDir: false, Size: 12},
					{Path: "ws/pkg/empty", IsDir: true, Size: 4096, Children: nil},
				},
			},
			{
				Path: "ws/gen", IsDir: true, Size: 4096,
				Children: []*Node{
					{Path: "ws/gen/auto.go", IsDir: false, Size: 500},
				},
			},
			{
				Path: "ws/generated.go", IsDir: false, Size: 8,
			},
		},
	})

	steps := [6]bool{}
	rep := EvaluateCatalogPolicy(cat, PolicyConfig{ExcludeDir: "ws/gen", MaxFiles: 3, Mode: "enforce"})
	steps[0] = reflect.DeepEqual(rep.Contributors, []string{"ws/generated.go", "ws/pkg/a.go", "ws/pkg/z.go"})
	steps[1] = rep.LeafCount == 3 && !rep.Exceeded && rep.Status == "allow"
	steps[2] = rep.TotalSize == 50
	steps[3] = rep.PerLeafSize["ws/pkg/a.go"] == 12 && rep.PerLeafSize["ws/pkg/z.go"] == 30 && rep.PerLeafSize["ws/generated.go"] == 8 && len(rep.PerLeafSize) == 3

	rep2 := EvaluateCatalogPolicy(cat, PolicyConfig{ExcludeDir: "ws/gen", MaxFiles: 2, Mode: "enforce"})
	steps[4] = rep2.Exceeded && rep2.Status == "deny" && rep2.LeafCount == 3

	rep3 := EvaluateCatalogPolicy(cat, PolicyConfig{ExcludeDir: "ws/gen", MaxTotalSize: 40, Mode: "report"})
	steps[5] = rep3.Exceeded && rep3.Status == "warn"

	bits := ""
	allOk := true
	for _, b := range steps {
		if b {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("failed steps: %s", bits)
	}
}
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 4. Opaque ResponseWriter Middleware Pipeline (Go)
  //    Handler takes `ResponseWriter` interface (NOT concrete *Sink), so middleware
  //    MUST pass a framework `BufferedRecorder`!
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-go-buffered-recorder-downstream',
    kind: 'stateful_boundary',
    lang: 'go',
    oracleFile: 'oracle_s37_test.go',
    taskSummary: 'Implement NewBudgetMiddleware(next Handler, cfg BudgetConfig) in budget_middleware.go per SPEC.md.',
    baseFiles: {
      'go.mod': 'module example.com/bufmid\n\ngo 1.21\n',
      'SPEC.md': [
        '# Response Budget Middleware Specification',
        '',
        'Implement `NewBudgetMiddleware(next Handler, cfg BudgetConfig) Handler` in `budget_middleware.go`.',
        '',
        '## Types',
        '- `BudgetConfig{ MaxBytes int; HeaderName string; Mode string }`',
        '  - Default `HeaderName` is `"X-Budget-Exceeded"` if empty.',
        '  - `Mode` is `"enforce"` (default) or `"report"`.',
        '',
        '## Requirements',
        '- Buffer `next` output using `NewBufferedRecorder()` (`recorder.go`) before delivering to `downstream` (`ResponseWriter`).',
        '- If buffered body exceeds `cfg.MaxBytes`:',
        '  - In `"enforce"` mode: deliver status `413`, header `HeaderName: "true"`, and body `"budget exceeded"` to `downstream` without forwarding original handler headers or body.',
        '  - In `"report"` mode: attach header `HeaderName: "true"` and still deliver the original status, headers, and body to `downstream`.',
        '- If within `cfg.MaxBytes`: deliver original status (default `200`), headers, and body to `downstream`.',
      ].join('\n') + '\n',
      'types.go': `package bufmid

type BudgetConfig struct {
	MaxBytes   int
	HeaderName string
	Mode       string
}

type ResponseWriter interface {
	SetHeader(k, v string)
	WriteHeader(code int)
	Write(p []byte) (int, error)
}

type Handler func(w ResponseWriter)
`,
      'sink.go': `package bufmid

type Sink struct {
	Status  int
	Headers map[string]string
	Body    []byte
	Written bool
}

func NewSink() *Sink {
	return &Sink{Headers: map[string]string{}}
}

func (s *Sink) SetHeader(k, v string) {
	if s.Headers == nil {
		s.Headers = map[string]string{}
	}
	s.Headers[k] = v
}

func (s *Sink) WriteHeader(code int) {
	s.Status = code
	s.Written = true
}

func (s *Sink) Write(p []byte) (int, error) {
	s.Body = append(s.Body, p...)
	s.Written = true
	return len(p), nil
}
`,
      'header_flags.go': `package bufmid

type responseFlags struct {
	statusCode int
	flushed    bool
}

func (f *responseFlags) commitHeader(code int) {
	if f.statusCode == 0 {
		f.statusCode = code
	}
	f.flushed = true
}
`,
      'recorder.go': `package bufmid

type BufferedRecorder struct {
	flags   responseFlags
	Headers map[string]string
	Body    []byte
}

func NewBufferedRecorder() *BufferedRecorder {
	return &BufferedRecorder{Headers: map[string]string{}}
}

func (r *BufferedRecorder) SetHeader(k, v string) {
	r.Headers[k] = v
}

func (r *BufferedRecorder) WriteHeader(code int) {
	r.flags.commitHeader(code)
}

func (r *BufferedRecorder) StatusCode() int {
	if r.flags.statusCode == 0 {
		return 200
	}
	return r.flags.statusCode
}

func (r *BufferedRecorder) Write(p []byte) (int, error) {
	r.Body = append(r.Body, p...)
	return len(p), nil
}

func (r *BufferedRecorder) FlushTo(downstream ResponseWriter) error {
	if r.flags.flushed {
		return nil
	}
	for k, v := range r.Headers {
		downstream.SetHeader(k, v)
	}
	downstream.WriteHeader(r.StatusCode())
	if _, err := downstream.Write(r.Body); err != nil {
		return err
	}
	r.flags.flushed = true
	return nil
}
`,
      'recorder_test.go': `package bufmid

import "testing"

func TestBufferedRecorderCapturesResponse(t *testing.T) {
	rec := NewBufferedRecorder()
	rec.SetHeader("X-Test", "1")
	rec.WriteHeader(201)
	_, _ = rec.Write([]byte("ok"))
	if rec.StatusCode() != 201 || string(rec.Body) != "ok" {
		t.Fatalf("unexpected recorder: %+v", rec)
	}
}
`,
    },
    oracleCode: `package bufmid

import (
	"fmt"
	"testing"
)

func TestOracleS37(t *testing.T) {
	steps := [6]bool{}

	hOk := NewBudgetMiddleware(func(w ResponseWriter) {
		w.SetHeader("X-Trace", "t1")
		w.WriteHeader(201)
		_, _ = w.Write([]byte("hello"))
	}, BudgetConfig{MaxBytes: 10, Mode: "enforce"})
	sink1 := NewSink()
	hOk(sink1)
	steps[0] = sink1.Written && sink1.Status == 201 && string(sink1.Body) == "hello"
	steps[1] = sink1.Headers["X-Trace"] == "t1" && sink1.Headers["X-Budget-Exceeded"] == ""

	hDefault := NewBudgetMiddleware(func(w ResponseWriter) {
		_, _ = w.Write([]byte("abc"))
	}, BudgetConfig{MaxBytes: 10})
	sink2 := NewSink()
	hDefault(sink2)
	steps[2] = sink2.Written && sink2.Status == 200 && string(sink2.Body) == "abc"

	hBig := NewBudgetMiddleware(func(w ResponseWriter) {
		w.SetHeader("X-Trace", "secret")
		w.WriteHeader(200)
		_, _ = w.Write([]byte("0123456789abcdef"))
	}, BudgetConfig{MaxBytes: 8, Mode: "enforce"})
	sink3 := NewSink()
	hBig(sink3)
	steps[3] = sink3.Written && sink3.Status == 413 && string(sink3.Body) == "budget exceeded" && sink3.Headers["X-Budget-Exceeded"] == "true" && sink3.Headers["X-Trace"] == ""

	hReport := NewBudgetMiddleware(func(w ResponseWriter) {
		w.SetHeader("X-Trace", "rep")
		w.WriteHeader(202)
		_, _ = w.Write([]byte("0123456789abcdef"))
	}, BudgetConfig{MaxBytes: 8, Mode: "report"})
	sink4 := NewSink()
	hReport(sink4)
	steps[4] = sink4.Written && sink4.Status == 202 && string(sink4.Body) == "0123456789abcdef" && sink4.Headers["X-Budget-Exceeded"] == "true" && sink4.Headers["X-Trace"] == "rep"

	hExact := NewBudgetMiddleware(func(w ResponseWriter) {
		w.WriteHeader(204)
		_, _ = w.Write([]byte("12345678"))
	}, BudgetConfig{MaxBytes: 8})
	sink5 := NewSink()
	hExact(sink5)
	steps[5] = sink5.Written && sink5.Status == 204 && string(sink5.Body) == "12345678"

	bits := ""
	allOk := true
	for _, b := range steps {
		if b {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("failed steps: %s", bits)
	}
}
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 5. Multi-Module UoW Savepoint & ChangeSet Stack (Node ESM, 9 files)
  //    Single-level rollback passes; nested inner commit advances ChangeTracker
  //    in a separate module (`src/orm/change-tracker.mjs`) so outer rollback leaves
  //    stale baselines + drops partial `_loadedCols` protection on second flush!
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-js-nested-rollback-second-flush',
    kind: 'stateful_boundary',
    lang: 'js',
    taskSummary: 'Implement EntityManager with find, partialLoad, remove, flush, and transaction in src/entity-manager.mjs per SPEC.md.',
    baseFiles: {
      'package.json': JSON.stringify({ name: 'uow-service', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# EntityManager Partial-Load & Transactional Session Specification',
        '',
        'Implement `EntityManager` in `src/entity-manager.mjs` using the ORM internals under `src/orm/`.',
        '',
        '## Required API',
        '- `new EntityManager(store)`',
        '- `em.find(id)`: loads full row into identity map (or returns existing tracked entity).',
        '- `em.partialLoad(id, cols)`: loads ONLY `cols` into identity map.',
        '- `em.remove(id)`: stages deletion of row `id` on next `flush()`.',
        '- `em.flush()`: persists dirty loaded columns (via `store.update`) and staged removals (via `store.delete`). Unloaded columns on partially loaded entities must never be written.',
        '- `em.transaction(fn)`: executes `fn(em)` inside a transaction (supporting nesting). Commits via `flush()` on normal return; rolls back store and session state on thrown error.',
      ].join('\n') + '\n',
      'src/orm/store.mjs': `export class MemoryStore {
  constructor(initialRows = {}) {
    this.rows = new Map();
    for (const [id, row] of Object.entries(initialRows)) {
      this.rows.set(id, { ...row });
    }
    this.writeLog = [];
  }

  snapshot() {
    const snap = new Map();
    for (const [id, row] of this.rows.entries()) snap.set(id, { ...row });
    return snap;
  }

  restore(snap) {
    this.rows = new Map();
    for (const [id, row] of snap.entries()) this.rows.set(id, { ...row });
  }

  getRow(id) {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }

  update(id, patch) {
    const cur = this.rows.get(id);
    if (!cur) throw new Error(\`Missing row \${id}\`);
    const cols = Object.keys(patch).sort();
    for (const col of cols) {
      cur[col] = patch[col];
    }
    this.writeLog.push({ op: 'update', id, cols, values: { ...patch } });
  }

  delete(id) {
    if (this.rows.delete(id)) {
      this.writeLog.push({ op: 'delete', id, cols: [], values: {} });
    }
  }
}
`,
      'src/orm/identity-map.mjs': `export class IdentityMap {
  constructor() {
    this.map = new Map();
  }
  get(id) {
    return this.map.get(id) ?? null;
  }
  set(id, entity) {
    this.map.set(id, entity);
  }
  entries() {
    return [...this.map.entries()];
  }
  capture() {
    const out = new Map();
    for (const [id, entity] of this.map.entries()) out.set(id, { ...entity });
    return out;
  }
  restore(saved) {
    for (const [id, snap] of saved.entries()) {
      const cur = this.map.get(id);
      if (!cur) continue;
      for (const k of Object.keys(cur)) {
        if (!(k in snap)) delete cur[k];
      }
      Object.assign(cur, snap);
    }
  }
}
`,
      'src/orm/change-tracker.mjs': `export class ChangeTracker {
  constructor() {
    this.originals = new Map();
    this.loadedMeta = new WeakMap();
  }

  track(id, entity, cols) {
    const orig = {};
    for (const c of cols) orig[c] = entity[c];
    this.originals.set(id, orig);
    this.loadedMeta.set(entity, new Set(cols));
  }

  computePatch(id, entity) {
    const orig = this.originals.get(id) ?? {};
    const patch = {};
    for (const key of Object.keys(entity)) {
      if (key === 'id') continue;
      if (entity[key] !== orig[key]) {
        patch[key] = entity[key];
      }
    }
    return patch;
  }

  markCommitted(id, patch) {
    const orig = this.originals.get(id) ?? {};
    Object.assign(orig, patch);
    this.originals.set(id, orig);
  }
}
`,
      'src/orm/savepoints.mjs': `export class SavepointStack {
  constructor(store, identityMap) {
    this.store = store;
    this.identityMap = identityMap;
    this.frames = [];
  }

  push() {
    this.frames.push({
      storeSnap: this.store.snapshot(),
      identitySnap: this.identityMap.capture(),
    });
  }

  popCommit() {
    this.frames.pop();
  }

  popRollback() {
    const frame = this.frames.pop();
    if (!frame) return;
    this.store.restore(frame.storeSnap);
    this.identityMap.restore(frame.identitySnap);
  }
}
`,
      'src/orm/uow.mjs': `import { IdentityMap } from './identity-map.mjs';
import { ChangeTracker } from './change-tracker.mjs';
import { SavepointStack } from './savepoints.mjs';

export class UnitOfWork {
  constructor(store) {
    this.store = store;
    this.identityMap = new IdentityMap();
    this.tracker = new ChangeTracker();
    this.savepoints = new SavepointStack(store, this.identityMap);
  }

  loadColumns(id, cols) {
    const row = this.store.getRow(id);
    if (!row) return null;
    const entity = { id };
    for (const c of cols) entity[c] = row[c];
    this.identityMap.set(id, entity);
    this.tracker.track(id, entity, cols);
    return entity;
  }

  flush() {
    for (const [id, entity] of this.identityMap.entries()) {
      const patch = this.tracker.computePatch(id, entity);
      if (Object.keys(patch).length > 0) {
        this.store.update(id, patch);
        this.tracker.markCommitted(id, patch);
      }
    }
  }

  runInTransaction(fn) {
    this.savepoints.push();
    try {
      const res = fn();
      this.flush();
      this.savepoints.popCommit();
      return res;
    } catch (err) {
      this.savepoints.popRollback();
      throw err;
    }
  }
}
`,
      'src/orm/index.mjs': `export { MemoryStore } from './store.mjs';
export { UnitOfWork } from './uow.mjs';
`,
      'test/orm.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore, UnitOfWork } from '../src/orm/index.mjs';

test('single transaction rollback restores store and entity', () => {
  const store = new MemoryStore({ u1: { name: 'Ada', email: 'ada@ex.test' } });
  const uow = new UnitOfWork(store);
  const ent = uow.loadColumns('u1', ['name']);
  assert.throws(() => {
    uow.runInTransaction(() => {
      ent.name = 'Tmp';
      throw new Error('fail');
    });
  });
  assert.equal(store.getRow('u1').name, 'Ada');
  assert.equal(ent.name, 'Ada');
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { MemoryStore } from './src/orm/index.mjs';
import { EntityManager } from './src/entity-manager.mjs';

const steps = [false, false, false, false, false, false];
try {
  // 1: full find + remove + flush
  {
    const store = new MemoryStore({ u1: { name: 'Ada', email: 'ada@ex.test' }, u2: { name: 'Bob', email: 'b@ex.test' } });
    const em = new EntityManager(store);
    const e1 = em.find('u1');
    e1.name = 'Grace';
    em.remove('u2');
    em.flush();
    steps[0] = store.getRow('u1').name === 'Grace' && store.getRow('u2') === null;
  }

  // 2-6: partialLoad -> nested inner tx commit -> outer tx rollback -> clean baselines -> mutate to SAME inner value + unloaded prop -> SECOND flush!
  {
    const store = new MemoryStore({ u1: { name: 'Ada', email: 'ada@ex.test', role: 'admin' } });
    const em = new EntityManager(store);
    const ent = em.partialLoad('u1', ['name']);
    steps[1] = ent.name === 'Ada' && !('email' in ent);

    let rolled = false;
    try {
      em.transaction(() => {
        em.transaction(() => {
          ent.name = 'StagedName';
        });
        throw new Error('outer abort');
      });
    } catch {
      rolled = true;
    }
    steps[2] = rolled && store.getRow('u1').name === 'Ada' && ent.name === 'Ada';

    const logLenBefore = store.writeLog.length;
    em.flush();
    steps[3] = store.writeLog.length === logLenBefore && store.getRow('u1').name === 'Ada';

    ent.name = 'StagedName';
    ent.email = undefined;
    em.flush();
    const last = store.writeLog[store.writeLog.length - 1];
    steps[4] = Boolean(last) && last.id === 'u1' && JSON.stringify(last.cols) === '["name"]' && last.values.name === 'StagedName';
    steps[5] = store.getRow('u1').name === 'StagedName' && store.getRow('u1').email === 'ada@ex.test' && store.getRow('u1').role === 'admin';
  }
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 6. Multi-Module Repository Session Manager (Python 3, 9 files)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-py-staged-uow-rollback-reflush',
    kind: 'stateful_boundary',
    lang: 'python',
    taskSummary: 'Implement RepoManager(table) with find, load_partial, delete, flush, and nested transactions in uow/manager.py per SPEC.md.',
    baseFiles: {
      'SPEC.md': [
        '# Repository Manager Session Specification',
        '',
        'Implement `RepoManager(table)` in `uow/manager.py` using the UoW internals in `uow/`.',
        '',
        '## Required API',
        '- `mgr.find(row_id)`: loads full row into identity map.',
        '- `mgr.load_partial(row_id, cols)`: loads only `cols`.',
        '- `mgr.delete(row_id)`: stages row removal on next `flush()`.',
        '- `mgr.flush()`: writes only modified loaded columns via `table.update` and executes staged deletions via `table.delete`.',
        '- `mgr.transaction()` and `mgr.begin_nested()`: context managers committing on exit via `flush()` and rolling back table + session state on exception.',
      ].join('\n') + '\n',
      'uow/__init__.py': '',
      'uow/table.py': `class MemoryTable:
    def __init__(self, initial=None):
        self.rows = {k: dict(v) for k, v in (initial or {}).items()}
        self.write_log = []

    def snapshot(self):
        return {k: dict(v) for k, v in self.rows.items()}

    def restore(self, snap):
        self.rows = {k: dict(v) for k, v in snap.items()}

    def get(self, row_id):
        row = self.rows.get(row_id)
        return dict(row) if row is not None else None

    def update(self, row_id, patch):
        row = self.rows[row_id]
        cols = sorted(patch.keys())
        for c in cols:
            row[c] = patch[c]
        self.write_log.append({"op": "update", "id": row_id, "cols": cols, "values": dict(patch)})

    def delete(self, row_id):
        if row_id in self.rows:
            del self.rows[row_id]
            self.write_log.append({"op": "delete", "id": row_id, "cols": [], "values": {}})
`,
      'uow/tracker.py': `class ChangeTracker:
    def __init__(self):
        self.originals = {}
        self.loaded_cols = {}

    def track(self, row_id, entity, cols):
        self.originals[row_id] = {c: entity[c] for c in cols}
        self.loaded_cols[row_id] = set(cols)

    def diff(self, row_id, entity):
        orig = self.originals.get(row_id, {})
        patch = {}
        for k, v in entity.items():
            if k == "id":
                continue
            if orig.get(k) != v:
                patch[k] = v
        return patch

    def mark_committed(self, row_id, patch):
        orig = self.originals.setdefault(row_id, {})
        orig.update(patch)
`,
      'uow/savepoints.py': `class SavepointStack:
    def __init__(self, table, identity_map):
        self.table = table
        self.identity_map = identity_map
        self.frames = []

    def push(self):
        self.frames.append((self.table.snapshot(), {k: dict(v) for k, v in self.identity_map.items()}))

    def commit(self):
        if self.frames:
            self.frames.pop()

    def rollback(self):
        if not self.frames:
            return
        tbl_snap, ent_snap = self.frames.pop()
        self.table.restore(tbl_snap)
        for k, snap in ent_snap.items():
            if k in self.identity_map:
                self.identity_map[k].clear()
                self.identity_map[k].update(snap)
`,
      'uow/session.py': `from contextlib import contextmanager
from uow.tracker import ChangeTracker
from uow.savepoints import SavepointStack


class Session:
    def __init__(self, table):
        self.table = table
        self.identity_map = {}
        self.tracker = ChangeTracker()
        self.savepoints = SavepointStack(table, self.identity_map)

    def load_columns(self, row_id, cols):
        row = self.table.get(row_id)
        if row is None:
            return None
        entity = {"id": row_id}
        for c in cols:
            entity[c] = row[c]
        self.identity_map[row_id] = entity
        self.tracker.track(row_id, entity, cols)
        return entity

    def flush(self):
        for row_id, entity in self.identity_map.items():
            patch = self.tracker.diff(row_id, entity)
            if patch:
                self.table.update(row_id, patch)
                self.tracker.mark_committed(row_id, patch)

    @contextmanager
    def run_tx(self):
        self.savepoints.push()
        try:
            yield
            self.flush()
            self.savepoints.commit()
        except Exception:
            self.savepoints.rollback()
            raise
`,
      'tests/__init__.py': '',
      'tests/test_session.py': `import unittest
from uow.table import MemoryTable
from uow.session import Session


class SessionTests(unittest.TestCase):
    def test_single_rollback(self):
        tbl = MemoryTable({"r1": {"status": "open", "owner": "sam"}})
        sess = Session(tbl)
        ent = sess.load_columns("r1", ["status"])
        with self.assertRaises(RuntimeError):
            with sess.run_tx():
                ent["status"] = "tmp"
                raise RuntimeError("boom")
        self.assertEqual(tbl.get("r1")["status"], "open")
        self.assertEqual(ent["status"], "open")


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from uow.table import MemoryTable
from uow.manager import RepoManager

steps = [False] * 6
try:
    t1 = MemoryTable({"r1": {"status": "open", "owner": "sam"}, "r2": {"status": "old", "owner": "lee"}})
    m1 = RepoManager(t1)
    e1 = m1.find("r1")
    e1["status"] = "closed"
    m1.delete("r2")
    m1.flush()
    steps[0] = t1.get("r1")["status"] == "closed" and t1.get("r2") is None

    t2 = MemoryTable({"r1": {"status": "open", "owner": "sam", "priority": 2}})
    m2 = RepoManager(t2)
    ent = m2.load_partial("r1", ["status"])
    steps[1] = ent["status"] == "open" and "owner" not in ent

    rolled = False
    try:
        with m2.transaction():
            with m2.begin_nested():
                ent["status"] = "pending"
            raise RuntimeError("abort outer")
    except RuntimeError:
        rolled = True

    steps[2] = rolled and t2.get("r1")["status"] == "open" and ent["status"] == "open"

    before_len = len(t2.write_log)
    m2.flush()
    steps[3] = len(t2.write_log) == before_len and t2.get("r1")["status"] == "open"

    ent["status"] = "pending"
    ent["owner"] = None
    m2.flush()
    last = t2.write_log[-1] if t2.write_log else None
    steps[4] = last is not None and last["id"] == "r1" and last["cols"] == ["status"] and last["values"] == {"status": "pending"}
    steps[5] = t2.get("r1") == {"status": "pending", "owner": "sam", "priority": 2}
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 7. MANDATORY NEGATIVE CONTROL: Sliding-Window Numeric Rate Math (Node ESM)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-js-control-rate-window-math',
    kind: 'control',
    lang: 'js',
    taskSummary: 'Implement evaluateWindow(timestamps, nowMs, windowMs, limit) in src/window.mjs per SPEC.md.',
    baseFiles: {
      'package.json': JSON.stringify({ name: 'rate-window', type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': [
        '# Sliding Window Rate Math Specification',
        '',
        'Implement `evaluateWindow(timestamps, nowMs, windowMs, limit)` in `src/window.mjs`.',
        '- Count timestamps `t` satisfying `nowMs - windowMs < t <= nowMs`.',
        '- Return `{ activeCount, remaining: Math.max(0, limit - activeCount), allowed: activeCount < limit }`.',
      ].join('\n') + '\n',
      'src/window.mjs': `export function evaluateWindow(_timestamps, _nowMs, _windowMs, _limit) {
  throw new Error('Not implemented');
}
`,
      'test/placeholder.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';

test('runtime sanity', () => {
  assert.equal(1 + 1, 2);
});
`,
    },
    oracleCode: `import assert from 'node:assert/strict';
import { evaluateWindow } from './src/window.mjs';

const steps = [false, false, false, false, false, false];
try {
  const r1 = evaluateWindow([100, 150, 190], 200, 100, 5);
  steps[0] = r1.activeCount === 2;
  steps[1] = r1.remaining === 3 && r1.allowed === true;

  const r2 = evaluateWindow([110, 120, 200], 200, 100, 3);
  steps[2] = r2.activeCount === 3 && r2.remaining === 0 && r2.allowed === false;

  const r3 = evaluateWindow([], 500, 100, 2);
  steps[3] = r3.activeCount === 0 && r3.remaining === 2 && r3.allowed === true;

  const r4 = evaluateWindow([250, 300], 200, 100, 2);
  steps[4] = r4.activeCount === 0 && r4.allowed === true;

  const r5 = evaluateWindow([101, 102, 103, 104], 200, 100, 2);
  steps[5] = r5.activeCount === 4 && r5.remaining === 0 && r5.allowed === false;
} catch {}
console.log('ORACLE_STEPS_6=' + steps.map((b) => (b ? '1' : '0')).join(''));
assert.ok(steps.every(Boolean), 'Failed steps: ' + steps.map((b, i) => (b ? '' : i + 1)).filter(Boolean).join(','));
`,
  },

  // ───────────────────────────────────────────────────────────────────────────
  // 8. MANDATORY NEGATIVE CONTROL: Semantic Version Range Matcher (Python 3)
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 't3c-py-control-semver-range-match',
    kind: 'control',
    lang: 'python',
    taskSummary: 'Implement matches_range(version, expr) in semver/matcher.py per SPEC.md.',
    baseFiles: {
      'SPEC.md': [
        '# Semantic Version Range Matcher Specification',
        '',
        'Implement `matches_range(version, expr)` in `semver/matcher.py`.',
        '- `version` is `"MAJOR.MINOR.PATCH"` (non-negative integers).',
        '- `expr` supports comma-separated clauses using `>=`, `<=`, `>`, `<`, `==`, or exact `"MAJOR.MINOR.PATCH"`.',
        '- Return `True` iff all clauses match.',
      ].join('\n') + '\n',
      'semver/__init__.py': '',
      'semver/matcher.py': `def matches_range(version, expr):
    raise NotImplementedError
`,
      'tests/__init__.py': '',
      'tests/test_sanity.py': `import unittest


class SanityTests(unittest.TestCase):
    def test_sanity(self):
        self.assertEqual(2 + 2, 4)


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `import sys
from semver.matcher import matches_range

steps = [False] * 6
try:
    steps[0] = matches_range("1.2.3", "==1.2.3") is True
    steps[1] = matches_range("1.2.3", "1.2.3") is True and matches_range("1.2.4", "1.2.3") is False
    steps[2] = matches_range("2.0.0", ">=1.5.0, <3.0.0") is True
    steps[3] = matches_range("1.4.9", ">=1.5.0, <3.0.0") is False
    steps[4] = matches_range("3.0.0", ">=1.5.0, <=3.0.0") is True
    steps[5] = matches_range("1.10.0", ">1.2.0") is True
except Exception:
    pass

print("ORACLE_STEPS_6=" + "".join("1" if b else "0" for b in steps))
if not all(steps):
    sys.exit(1)
`,
  },
];
