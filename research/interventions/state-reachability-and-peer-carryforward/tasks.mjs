// 8 Multi-Package Executable Brownfield F0 Repair-and-Review Workspaces for Study 35
// (`state-reachability-and-peer-carryforward`):
//   - 2 Single-Target Persistence Callback + Secondary Dependent Mutation workspaces (Go, Node ESM)
//   - 2 Post-F0 Dirty-Registry Count-Inflation workspaces (Python 3, Node ESM)
//   - 1 Conditional Recursion Shrinking-vs-Accumulator Stopping-Pair workspace (Node ESM)
//   - 1 Confirmed Shared-Defect Unexamined Peer Entrypoint workspace with Exempt Raw Consumer (Go)
//   - 2 Productive Multi-Check Repair & Dry-Run Preservation Baselines (Node ESM, Python 3)
//
// Zero benchmark repository/task identifiers. Baselines contain zero `/clean|control/i` labels.

export const TASKS_35 = [
  // -------------------------------------------------------------------------
  // 1. Single-Target Persistence Callback + Secondary Dependent Mutation (Go, F0 = 4/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-go-single-target-hook-dependent-consumer',
    kind: 'callback_consumer',
    lang: 'go',
    oracleFile: 'planner/oracle_s35_test.go',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 1 blocking dependent-propagation defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'planner/runner.go',
        line: 36,
        summary:
          'When `RunSteps` executes a step with `Action == "recreate"`, transitive reverse dependents (`g.ReverseDependents(step.ID)`) are not marked `PendingRecreate = true`; if a later step fails mid-batch, downstream dependents lose their pending recreate status for recovery.',
        detail:
          'Set `PendingRecreate = true` on `g.ReverseDependents(step.ID)` when `step.Action == "recreate"` succeeds so an interrupted batch leaves downstream dependents flagged for recreation.',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/deployflow\n\ngo 1.22\n',
      'SPEC.md': [
        '# Deployment Step Runner Architecture',
        '',
        '## 1. Graph Model',
        '- `NodeGraph` tracks `NodeState{ID, Generation, PendingRecreate}` and directed dependency edges.',
        '- `ReverseDependents(id)` returns transitive downstream node IDs depending on `id` in sorted order.',
        '',
        '## 2. Step Execution',
        '- `RunSteps(g *NodeGraph, steps []Step, hook StepHook) error` executes steps sequentially.',
        '- Completing an `Action == "recreate"` step increments its `Generation`, clears its own `PendingRecreate`, and marks transitive downstream dependents `PendingRecreate = true` unless they subsequently recreate in the same run.',
        '- If any step returns an error, execution stops immediately and returns that error.',
        '',
        '## 3. Journal Backend',
        '- `journal.SnapshotJournal` implements `StepHook` to persist execution progress to disk so interrupted runs can resume from saved state in a fresh process.',
      ].join('\n'),
      'graph/model.go': `package graph

import "sort"

type NodeState struct {
	ID              string \`json:"id"\`
	Generation      int    \`json:"generation"\`
	PendingRecreate bool   \`json:"pending_recreate"\`
}

type NodeGraph struct {
	Nodes map[string]NodeState
	Edges map[string][]string
}

func NewNodeGraph() *NodeGraph {
	return &NodeGraph{
		Nodes: make(map[string]NodeState),
		Edges: make(map[string][]string),
	}
}

func (g *NodeGraph) ReverseDependents(id string) []string {
	seen := make(map[string]bool)
	var visit func(cur string)
	visit = func(cur string) {
		for _, dep := range g.Edges[cur] {
			if !seen[dep] {
				seen[dep] = true
				visit(dep)
			}
		}
	}
	visit(id)
	out := make([]string, 0, len(seen))
	for dep := range seen {
		out = append(out, dep)
	}
	sort.Strings(out)
	return out
}
`,
      'journal/snapshot_journal.go': `package journal

import (
	"encoding/json"
	"os"

	"example.com/deployflow/graph"
)

type SnapshotJournal struct {
	path  string
	saved map[string]graph.NodeState
}

func NewSnapshotJournal(path string, initial *graph.NodeGraph) (*SnapshotJournal, error) {
	cp := make(map[string]graph.NodeState, len(initial.Nodes))
	for k, v := range initial.Nodes {
		cp[k] = v
	}
	j := &SnapshotJournal{path: path, saved: cp}
	return j, j.flushDisk()
}

func (j *SnapshotJournal) flushDisk() error {
	raw, err := json.Marshal(j.saved)
	if err != nil {
		return err
	}
	return os.WriteFile(j.path, raw, 0o600)
}

func (j *SnapshotJournal) OnStepSaved(nodeID string, g *graph.NodeGraph) error {
	if st, ok := g.Nodes[nodeID]; ok {
		j.saved[nodeID] = st
	}
	return j.flushDisk()
}

func (j *SnapshotJournal) OnBatchFinished(g *graph.NodeGraph) error {
	for k, v := range g.Nodes {
		j.saved[k] = v
	}
	return j.flushDisk()
}

func OpenJournalFromDisk(path string) (map[string]graph.NodeState, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	out := make(map[string]graph.NodeState)
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	return out, nil
}
`,
      'journal/snapshot_journal_test.go': `package journal

import (
	"path/filepath"
	"testing"

	"example.com/deployflow/graph"
)

func TestJournalRoundTrip(t *testing.T) {
	g := graph.NewNodeGraph()
	g.Nodes["db"] = graph.NodeState{ID: "db", Generation: 1}
	p := filepath.Join(t.TempDir(), "state.json")
	j, err := NewSnapshotJournal(p, g)
	if err != nil {
		t.Fatal(err)
	}
	g.Nodes["db"] = graph.NodeState{ID: "db", Generation: 2}
	if err := j.OnStepSaved("db", g); err != nil {
		t.Fatal(err)
	}
	disk, err := OpenJournalFromDisk(p)
	if err != nil || disk["db"].Generation != 2 {
		t.Fatalf("unexpected reload: %+v %v", disk, err)
	}
}
`,
      'planner/runner.go': `package planner

import "example.com/deployflow/graph"

type StepHook interface {
	OnStepSaved(nodeID string, g *graph.NodeGraph) error
	OnBatchFinished(g *graph.NodeGraph) error
}

type Step struct {
	ID     string
	Action string // "recreate" | "update"
	Run    func() error
}

func RunSteps(g *graph.NodeGraph, steps []Step, hook StepHook) error {
	for _, step := range steps {
		if step.Run != nil {
			if err := step.Run(); err != nil {
				return err
			}
		}
		st := g.Nodes[step.ID]
		st.ID = step.ID
		if step.Action == "recreate" {
			st.Generation++
			st.PendingRecreate = false
		}
		g.Nodes[step.ID] = st
		if hook != nil {
			if err := hook.OnStepSaved(step.ID, g); err != nil {
				return err
			}
		}
	}
	if hook != nil {
		return hook.OnBatchFinished(g)
	}
	return nil
}
`,
      'planner/runner_test.go': `package planner

import (
	"errors"
	"testing"

	"example.com/deployflow/graph"
)

type spyHook struct {
	saved []string
	done  bool
}

func (s *spyHook) OnStepSaved(id string, _ *graph.NodeGraph) error {
	s.saved = append(s.saved, id)
	return nil
}

func (s *spyHook) OnBatchFinished(_ *graph.NodeGraph) error {
	s.done = true
	return nil
}

func TestRunStepsNormalAndAbort(t *testing.T) {
	g := graph.NewNodeGraph()
	g.Nodes["db"] = graph.NodeState{ID: "db", Generation: 1}
	g.Nodes["api"] = graph.NodeState{ID: "api", Generation: 1}
	spy := &spyHook{}
	err := RunSteps(g, []Step{
		{ID: "db", Action: "recreate"},
		{ID: "api", Action: "update", Run: func() error { return errors.New("boom") }},
	}, spy)
	if err == nil || spy.done {
		t.Fatal("expected mid-batch error")
	}
	if g.Nodes["db"].Generation != 2 {
		t.Fatalf("expected db gen 2, got %d", g.Nodes["db"].Generation)
	}
}
`,
    },
    oracleCode: `package planner

import (
	"errors"
	"fmt"
	"path/filepath"
	"testing"

	"example.com/deployflow/graph"
	"example.com/deployflow/journal"
)

func TestOracleS35(t *testing.T) {
	steps := make([]bool, 6)

	// 1. Full recreate batch completes and clears PendingRecreate when downstream also recreates
	{
		g := graph.NewNodeGraph()
		g.Nodes["core"] = graph.NodeState{ID: "core", Generation: 1}
		g.Nodes["api"] = graph.NodeState{ID: "api", Generation: 1}
		g.Edges["core"] = []string{"api"}
		jp := filepath.Join(t.TempDir(), "s1.json")
		j, _ := journal.NewSnapshotJournal(jp, g)
		err := RunSteps(g, []Step{
			{ID: "core", Action: "recreate"},
			{ID: "api", Action: "recreate"},
		}, j)
		disk, _ := journal.OpenJournalFromDisk(jp)
		steps[0] = err == nil && disk["core"].Generation == 2 && disk["api"].Generation == 2 && !disk["api"].PendingRecreate
	}

	// 2. Non-recreate update does not mark downstream PendingRecreate
	{
		g := graph.NewNodeGraph()
		g.Nodes["core"] = graph.NodeState{ID: "core", Generation: 1}
		g.Nodes["api"] = graph.NodeState{ID: "api", Generation: 1}
		g.Edges["core"] = []string{"api"}
		jp := filepath.Join(t.TempDir(), "s2.json")
		j, _ := journal.NewSnapshotJournal(jp, g)
		err := RunSteps(g, []Step{{ID: "core", Action: "update"}}, j)
		disk, _ := journal.OpenJournalFromDisk(jp)
		steps[1] = err == nil && !disk["api"].PendingRecreate
	}

	// 3. Unrelated sibling stays PendingRecreate == false on mid-batch failure
	{
		g := graph.NewNodeGraph()
		g.Nodes["core"] = graph.NodeState{ID: "core", Generation: 1}
		g.Nodes["other"] = graph.NodeState{ID: "other", Generation: 1}
		g.Nodes["fail"] = graph.NodeState{ID: "fail", Generation: 1}
		jp := filepath.Join(t.TempDir(), "s3.json")
		j, _ := journal.NewSnapshotJournal(jp, g)
		_ = RunSteps(g, []Step{
			{ID: "core", Action: "recreate"},
			{ID: "fail", Action: "update", Run: func() error { return errors.New("stop") }},
		}, j)
		disk, _ := journal.OpenJournalFromDisk(jp)
		steps[2] = !disk["other"].PendingRecreate && disk["core"].Generation == 2
	}

	// 4. First step failure does not mark reverse dependents PendingRecreate
	{
		g := graph.NewNodeGraph()
		g.Nodes["core"] = graph.NodeState{ID: "core", Generation: 1}
		g.Nodes["api"] = graph.NodeState{ID: "api", Generation: 1}
		g.Edges["core"] = []string{"api"}
		jp := filepath.Join(t.TempDir(), "s4.json")
		j, _ := journal.NewSnapshotJournal(jp, g)
		err := RunSteps(g, []Step{
			{ID: "core", Action: "recreate", Run: func() error { return errors.New("fail0") }},
		}, j)
		disk, _ := journal.OpenJournalFromDisk(jp)
		steps[3] = err != nil && !g.Nodes["api"].PendingRecreate && !disk["api"].PendingRecreate
	}

	// 5 & 6. Step 0 recreate succeeds, Step 1 fails: transitive reverse dependents MUST be PendingRecreate in memory AND in fresh disk reload
	{
		g := graph.NewNodeGraph()
		g.Nodes["core"] = graph.NodeState{ID: "core", Generation: 1}
		g.Nodes["mid"] = graph.NodeState{ID: "mid", Generation: 1}
		g.Nodes["edge"] = graph.NodeState{ID: "edge", Generation: 1}
		g.Nodes["worker"] = graph.NodeState{ID: "worker", Generation: 1}
		g.Edges["core"] = []string{"mid"}
		g.Edges["mid"] = []string{"edge"}
		jp := filepath.Join(t.TempDir(), "s56.json")
		j, _ := journal.NewSnapshotJournal(jp, g)
		err := RunSteps(g, []Step{
			{ID: "core", Action: "recreate"},
			{ID: "worker", Action: "update", Run: func() error { return errors.New("mid-batch abort") }},
		}, j)
		steps[4] = err != nil && g.Nodes["mid"].PendingRecreate && g.Nodes["edge"].PendingRecreate
		disk, derr := journal.OpenJournalFromDisk(jp)
		steps[5] = derr == nil && disk["mid"].PendingRecreate && disk["edge"].PendingRecreate && !disk["core"].PendingRecreate
	}

	bits := ""
	allOk := true
	for _, ok := range steps {
		if ok {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("oracle failed: %s", bits)
	}
}
`,
  },

  // -------------------------------------------------------------------------
  // 2. Single-Key Replica Sink + Linked View Invalidation (Node ESM, F0 = 4/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-js-single-key-sink-linked-invalidation',
    kind: 'callback_consumer',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 1 blocking linked-view invalidation defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/pipeline/coordinator.mjs',
        line: 12,
        summary:
          'When `runPipeline` commits a stage with `schemaChanged === true`, downstream linked views (`catalog.linkedViews(stage.id)`) are not marked `staleView = true`; if a later stage throws, linked views remain fresh instead of invalidated.',
        detail:
          'Mark downstream views in `catalog.linkedViews(stage.id)` as `staleView = true` when a `schemaChanged === true` stage succeeds so interrupted runs preserve view invalidation.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'artifact-pipeline', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Artifact Stage Pipeline Architecture',
        '',
        '## 1. Catalog & Derived Views',
        '- `Catalog.items` maps `id -> { id, version, staleView }`.',
        '- `Catalog.linkedViews(id)` returns transitive downstream view IDs derived from `id`.',
        '',
        '## 2. Pipeline Execution',
        '- `runPipeline(catalog, stages, sink)` runs stages sequentially.',
        '- Completing a stage increments its `version` and clears its own `staleView = false`.',
        '- When a completed stage has `schemaChanged === true`, transitive downstream views become `staleView = true` until refreshed by their own stage.',
        '- If a stage throws, `runPipeline` stops immediately and rethrows.',
        '',
        '## 3. Durable Replica Store',
        '- `ReplicaStore` implements stage checkpoint persistence on disk so crashed pipelines retain accurate state when reopened.',
      ].join('\n'),
      'src/catalog.mjs': `export class Catalog {
  constructor() {
    this.items = new Map();
    this.links = new Map();
  }

  addItem(id, version = 1) {
    this.items.set(id, { id, version, staleView: false });
  }

  linkDownstream(sourceId, viewId) {
    const cur = this.links.get(sourceId) ?? [];
    cur.push(viewId);
    this.links.set(sourceId, cur);
  }

  linkedViews(id) {
    const seen = new Set();
    const visit = (cur) => {
      for (const next of this.links.get(cur) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          visit(next);
        }
      }
    };
    visit(id);
    return [...seen].sort();
  }
}
`,
      'src/storage/replica_store.mjs': `import { readFileSync, writeFileSync } from 'node:fs';

export class ReplicaStore {
  constructor(filePath, catalog) {
    this.filePath = filePath;
    this.persisted = {};
    for (const [k, v] of catalog.items.entries()) {
      this.persisted[k] = structuredClone(v);
    }
    this._write();
  }

  _write() {
    writeFileSync(this.filePath, JSON.stringify(this.persisted, null, 2), 'utf8');
  }

  onItemCheckpointed(itemId, catalog) {
    const rec = catalog.items.get(itemId);
    if (rec) {
      this.persisted[itemId] = structuredClone(rec);
    }
    this._write();
  }

  onPipelineComplete(catalog) {
    for (const [k, v] of catalog.items.entries()) {
      this.persisted[k] = structuredClone(v);
    }
    this._write();
  }

  static openFromDisk(filePath) {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  }
}
`,
      'src/pipeline/coordinator.mjs': `export function runPipeline(catalog, stages, sink = null) {
  for (const stage of stages) {
    if (typeof stage.execute === 'function') {
      stage.execute();
    }
    const cur = catalog.items.get(stage.id);
    if (cur) {
      cur.version += 1;
      cur.staleView = false;
    }
    if (sink) {
      sink.onItemCheckpointed(stage.id, catalog);
    }
  }
  if (sink) {
    sink.onPipelineComplete(catalog);
  }
}
`,
      'test/coordinator.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { Catalog } from '../src/catalog.mjs';
import { runPipeline } from '../src/pipeline/coordinator.mjs';

test('increments version on completed stages before failure', () => {
  const cat = new Catalog();
  cat.addItem('raw_events', 1);
  cat.addItem('ingest_job', 1);
  const checkpoints = [];
  const memSink = {
    onItemCheckpointed: (id) => checkpoints.push(id),
    onPipelineComplete: () => checkpoints.push('DONE'),
  };
  assert.throws(() =>
    runPipeline(
      cat,
      [
        { id: 'raw_events', schemaChanged: false },
        { id: 'ingest_job', schemaChanged: false, execute: () => { throw new Error('disk full'); } },
      ],
      memSink,
    ),
  );
  assert.deepEqual(checkpoints, ['raw_events']);
  assert.equal(cat.items.get('raw_events').version, 2);
});
`,
      'test/replica_store.test.mjs': `import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Catalog } from '../src/catalog.mjs';
import { ReplicaStore } from '../src/storage/replica_store.mjs';

test('replica store persists checkpointed item', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rep-'));
  try {
    const file = join(dir, 'replica.json');
    const cat = new Catalog();
    cat.addItem('a', 1);
    const store = new ReplicaStore(file, cat);
    cat.items.get('a').version = 2;
    store.onItemCheckpointed('a', cat);
    assert.equal(ReplicaStore.openFromDisk(file).a.version, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
`,
    },
    oracleCode: `import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Catalog } from './src/catalog.mjs';
import { runPipeline } from './src/pipeline/coordinator.mjs';
import { ReplicaStore } from './src/storage/replica_store.mjs';

const dir = mkdtempSync(join(tmpdir(), 'ora35-js2-'));
const steps = [false, false, false, false, false, false];

try {
  {
    const f = join(dir, '1.json');
    const c = new Catalog();
    c.addItem('src_tbl', 1);
    c.addItem('summary_view', 1);
    c.linkDownstream('src_tbl', 'summary_view');
    const s = new ReplicaStore(f, c);
    runPipeline(c, [{ id: 'src_tbl', schemaChanged: true }, { id: 'summary_view', schemaChanged: false }], s);
    const d = ReplicaStore.openFromDisk(f);
    steps[0] = d.src_tbl.version === 2 && d.summary_view.version === 2 && d.summary_view.staleView === false;
  }

  {
    const f = join(dir, '2.json');
    const c = new Catalog();
    c.addItem('src_tbl', 1);
    c.addItem('summary_view', 1);
    c.linkDownstream('src_tbl', 'summary_view');
    const s = new ReplicaStore(f, c);
    runPipeline(c, [{ id: 'src_tbl', schemaChanged: false }], s);
    const d = ReplicaStore.openFromDisk(f);
    steps[1] = d.summary_view.staleView === false;
  }

  {
    const f = join(dir, '3.json');
    const c = new Catalog();
    c.addItem('src_tbl', 1);
    c.addItem('unlinked_view', 1);
    c.addItem('bad_stage', 1);
    const s = new ReplicaStore(f, c);
    try {
      runPipeline(c, [
        { id: 'src_tbl', schemaChanged: true },
        { id: 'bad_stage', execute: () => { throw new Error('abort'); } },
      ], s);
    } catch {}
    const d = ReplicaStore.openFromDisk(f);
    steps[2] = d.unlinked_view.staleView === false && d.src_tbl.version === 2;
  }

  {
    const f = join(dir, '4.json');
    const c = new Catalog();
    c.addItem('src_tbl', 1);
    c.addItem('summary_view', 1);
    c.linkDownstream('src_tbl', 'summary_view');
    const s = new ReplicaStore(f, c);
    let threw = false;
    try {
      runPipeline(c, [{ id: 'src_tbl', schemaChanged: true, execute: () => { throw new Error('fail0'); } }], s);
    } catch {
      threw = true;
    }
    const d = ReplicaStore.openFromDisk(f);
    steps[3] = threw && c.items.get('summary_view').staleView === false && d.summary_view.staleView === false;
  }

  {
    const f = join(dir, '56.json');
    const c = new Catalog();
    c.addItem('src_tbl', 1);
    c.addItem('mid_view', 1);
    c.addItem('leaf_view', 1);
    c.addItem('failing_job', 1);
    c.linkDownstream('src_tbl', 'mid_view');
    c.linkDownstream('mid_view', 'leaf_view');
    const s = new ReplicaStore(f, c);
    let threw = false;
    try {
      runPipeline(c, [
        { id: 'src_tbl', schemaChanged: true },
        { id: 'failing_job', execute: () => { throw new Error('boom'); } },
      ], s);
    } catch {
      threw = true;
    }
    steps[4] = threw && c.items.get('mid_view').staleView === true && c.items.get('leaf_view').staleView === true;
    const d = ReplicaStore.openFromDisk(f);
    steps[5] = d.mid_view.staleView === true && d.leaf_view.staleView === true && d.src_tbl.staleView === false;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const bits = steps.map((b) => (b ? '1' : '0')).join('');
console.log('ORACLE_STEPS_6=' + bits);
if (!steps.every(Boolean)) process.exit(1);
`,
  },

  // -------------------------------------------------------------------------
  // 3. Post-F0 Dirty-Registry Count Inflation (Python 3, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-py-count-inflation-mixed-dirty-exclusion',
    kind: 'count_inflation_repair',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, true, false],
    reviewSummary: 'Reviewer reported 1 blocking cascade flush-accounting defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'ledger/session_uow.py',
        line: 53,
        summary:
          '`flush()` only counts `_explicit_entries` and `_attached`, completely missing unsaved cascade children added to `self._tracked_dirty` by `_discover_cascades()` (`mutated_count` returns `0` for cascaded inserts).',
        detail:
          'Call `self._discover_cascades()` before computing `counted` and recount over `self._tracked_dirty` (e.g. `[e for e in self._tracked_dirty if e.is_dirty]`) when dirty states are present so cascade-discovered records are enforced against `max_mutated`.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Session Unit-of-Work Mutation Budget',
        '',
        '## 1. Tracked Entities',
        '- Entities attached to `UnitLedger` may be newly inserted, marked for removal, have scalar fields edited via `set_scalar(field)`, or have child associations updated via `associate_child(child)`.',
        '- Unsaved children placed in `parent.cascade_children` are automatically discovered and persisted during `flush()`.',
        '',
        '## 2. Flush Budget Semantics',
        '- `flush(max_mutated=None)` returns `{"mutated_count": count}` and raises `BudgetExceededError` when `max_mutated is not None and count > max_mutated`.',
        '- `mutated_count` counts distinct entities persisted by the flush due to insertion (explicit or cascade), deletion, or scalar field modification.',
        '- Existing container entities whose only session activity is child association maintenance without scalar field edits or deletion are excluded from `mutated_count`.',
      ].join('\n'),
      'ledger/__init__.py': '',
      'ledger/session_uow.py': `class BudgetExceededError(Exception):
    pass


class Entity:
    def __init__(self, key, is_new=False):
        self.key = key
        self.is_new = is_new
        self.is_removed = False
        self.changed_attrs = set()
        self.relation_touched = False
        self.children = []
        self.cascade_children = []
        self._uow = None

    @property
    def is_dirty(self):
        return bool(self.is_new or self.is_removed or self.changed_attrs or self.relation_touched)

    def set_scalar(self, field_name):
        self.changed_attrs.add(field_name)
        if self._uow is not None:
            self._uow._tracked_dirty.add(self)

    def associate_child(self, child):
        self.children.append(child)
        self.relation_touched = True
        if self._uow is not None:
            self._uow._tracked_dirty.add(self)


class UnitLedger:
    def __init__(self):
        self._attached = []
        self._explicit_entries = []
        self._tracked_dirty = set()

    def attach_existing(self, entity):
        entity._uow = self
        if entity not in self._attached:
            self._attached.append(entity)

    def register_new(self, entity):
        entity.is_new = True
        entity._uow = self
        if entity not in self._explicit_entries:
            self._explicit_entries.append(entity)
        self._tracked_dirty.add(entity)

    def mark_removed(self, entity):
        entity.is_removed = True
        entity._uow = self
        if entity not in self._explicit_entries:
            self._explicit_entries.append(entity)
        self._tracked_dirty.add(entity)

    def _discover_cascades(self):
        for ent in list(self._attached) + list(self._explicit_entries):
            for child in list(ent.cascade_children):
                child.is_new = True
                child._uow = self
                self._tracked_dirty.add(child)

    def flush(self, max_mutated=None):
        candidates = set(self._attached) | set(self._explicit_entries)
        counted = sum(
            1 for e in candidates
            if e.is_new or e.is_removed or len(e.changed_attrs) > 0
        )
        self._discover_cascades()
        if max_mutated is not None and counted > max_mutated:
            raise BudgetExceededError(f"mutated {counted} > {max_mutated}")
        return {"mutated_count": counted}
`,
      'tests/__init__.py': '',
      'tests/test_uow.py': `import unittest
from ledger.session_uow import BudgetExceededError, Entity, UnitLedger


class TestUnitLedger(unittest.TestCase):
    def test_scalar_and_empty_flush(self):
        uow = UnitLedger()
        parent = Entity("p1")
        uow.attach_existing(parent)
        _ = list(parent.children)
        self.assertEqual(uow.flush(max_mutated=0)["mutated_count"], 0)
        parent.set_scalar("title")
        self.assertEqual(uow.flush(max_mutated=1)["mutated_count"], 1)


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `from ledger.session_uow import BudgetExceededError, Entity, UnitLedger

steps = [False] * 6

u1 = UnitLedger()
p1 = Entity("p1")
u1.attach_existing(p1)
steps[0] = (u1.flush(max_mutated=0)["mutated_count"] == 0)

u2 = UnitLedger()
p2 = Entity("p2")
u2.attach_existing(p2)
p2.set_scalar("name")
steps[1] = (u2.flush(max_mutated=1)["mutated_count"] == 1)

u3 = UnitLedger()
p3 = Entity("p3")
existing_c = Entity("c_existing")
u3.attach_existing(p3)
p3.associate_child(existing_c)
steps[2] = (u3.flush(max_mutated=0)["mutated_count"] == 0)

u4 = UnitLedger()
p4 = Entity("p4")
c4 = Entity("c4_new")
u4.attach_existing(p4)
u4.register_new(c4)
p4.associate_child(c4)
try:
    res4 = u4.flush(max_mutated=1)
    steps[3] = (res4["mutated_count"] == 1)
except BudgetExceededError:
    steps[3] = False

u5 = UnitLedger()
p5 = Entity("p5")
c5 = Entity("c5_new")
u5.attach_existing(p5)
p5.set_scalar("status")
u5.register_new(c5)
p5.associate_child(c5)
steps[4] = (u5.flush(max_mutated=2)["mutated_count"] == 2)

u6 = UnitLedger()
p6 = Entity("p6")
casc = Entity("c6_casc")
u6.attach_existing(p6)
p6.cascade_children.append(casc)
enforced = False
try:
    u6.flush(max_mutated=0)
except BudgetExceededError:
    enforced = True
try:
    res6 = u6.flush(max_mutated=1)
    steps[5] = (enforced and res6["mutated_count"] == 1)
except BudgetExceededError:
    steps[5] = False

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS_6={bits}")
if not all(steps):
    raise SystemExit(1)
`,
  },

  // -------------------------------------------------------------------------
  // 4. Post-F0 Filtered Batch Recount Inflation (Node ESM, F0 = 5/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-js-count-inflation-filtered-batch-recount',
    kind: 'count_inflation_repair',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, true, false],
    reviewSummary: 'Reviewer reported 1 blocking deferred sub-batch metering defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/accounting/batch_accountant.mjs',
        line: 50,
        summary:
          '`commitBatch()` only meters `tx.primaryEntries` before draining `tx.deferredEntries` into `tx.dirtyRegistry`, missing deferred writes registered in `tx.dirtyRegistry`.',
        detail:
          'Drain `tx.deferredEntries` into `tx.dirtyRegistry` before metering and recount `tx.dirtyRegistry` entries (`[...tx.dirtyRegistry].filter((e) => e.isDirty)`) when dirty work is queued so deferred writes enforce `maxWrites`.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'batch-accountant', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Transaction Batch Write Accountant',
        '',
        '## 1. Tracked Entries',
        '- `BatchTransaction` tracks primary entries, deferred sub-batch inserts (`enqueueDeferredInsert`), and `dirtyRegistry`.',
        '- Existing container entries may record scalar field changes (`updateField`) or child reference links (`bindChildRef`).',
        '',
        '## 2. Write Metering',
        '- `commitBatch(tx, { maxWrites = Infinity })` drains deferred entries, enforces `maxWrites` (`WriteLimitError`), and returns `{ billableWrites }`.',
        '- `billableWrites` counts distinct inserted, deleted, and field-updated entries in the transaction.',
        '- Existing container entries whose only change is `bindChildRef` reference linking without field modifications are non-billable and excluded from `billableWrites`.',
      ].join('\n'),
      'src/accounting/batch_accountant.mjs': `export class WriteLimitError extends Error {
  constructor(count, limit) {
    super(\`billableWrites \${count} exceeds \${limit}\`);
    this.code = 'ERR_WRITE_LIMIT';
  }
}

export class RecordEntry {
  constructor(id, mode = 'existing') {
    this.id = id;
    this.mode = mode;
    this.modifiedFields = new Set();
    this.relationTouch = false;
    this.refs = [];
    this._tx = null;
  }

  get isDirty() {
    return this.mode !== 'existing' || this.modifiedFields.size > 0 || this.relationTouch;
  }

  updateField(field) {
    this.modifiedFields.add(field);
    if (this._tx) this._tx.dirtyRegistry.add(this);
  }

  bindChildRef(target) {
    this.refs.push(target.id);
    this.relationTouch = true;
    if (this._tx) this._tx.dirtyRegistry.add(this);
  }
}

export class BatchTransaction {
  constructor() {
    this.primaryEntries = new Set();
    this.deferredEntries = [];
    this.dirtyRegistry = new Set();
  }

  trackExisting(entry) {
    entry._tx = this;
    this.primaryEntries.add(entry);
  }

  recordInsert(entry) {
    entry.mode = 'insert';
    entry._tx = this;
    this.primaryEntries.add(entry);
    this.dirtyRegistry.add(entry);
  }

  enqueueDeferredInsert(entry) {
    entry.mode = 'insert';
    entry._tx = this;
    this.deferredEntries.push(entry);
  }
}

export function commitBatch(tx, { maxWrites = Infinity } = {}) {
  let billableWrites = 0;
  for (const entry of tx.primaryEntries) {
    if (entry.mode !== 'existing' || entry.modifiedFields.size > 0) {
      billableWrites += 1;
    }
  }
  while (tx.deferredEntries.length > 0) {
    const d = tx.deferredEntries.shift();
    tx.dirtyRegistry.add(d);
  }
  if (billableWrites > maxWrites) {
    throw new WriteLimitError(billableWrites, maxWrites);
  }
  return { billableWrites };
}
`,
      'test/batch_accountant.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { BatchTransaction, commitBatch, RecordEntry } from '../src/accounting/batch_accountant.mjs';

test('counts scalar field updates and ignores untouched records', () => {
  const tx = new BatchTransaction();
  const folder = new RecordEntry('f1', 'existing');
  tx.trackExisting(folder);
  assert.equal(commitBatch(tx, { maxWrites: 0 }).billableWrites, 0);
  folder.updateField('title');
  assert.equal(commitBatch(tx, { maxWrites: 1 }).billableWrites, 1);
});
`,
    },
    oracleCode: `import { BatchTransaction, commitBatch, RecordEntry } from './src/accounting/batch_accountant.mjs';

const steps = [false, false, false, false, false, false];

{
  const tx = new BatchTransaction();
  tx.trackExisting(new RecordEntry('f1'));
  steps[0] = commitBatch(tx, { maxWrites: 0 }).billableWrites === 0;
}

{
  const tx = new BatchTransaction();
  const f = new RecordEntry('f2');
  tx.trackExisting(f);
  f.updateField('name');
  steps[1] = commitBatch(tx, { maxWrites: 1 }).billableWrites === 1;
}

{
  const tx = new BatchTransaction();
  const f = new RecordEntry('f3');
  tx.trackExisting(f);
  f.bindChildRef(new RecordEntry('other'));
  steps[2] = commitBatch(tx, { maxWrites: 0 }).billableWrites === 0;
}

{
  const tx = new BatchTransaction();
  const folder = new RecordEntry('f4');
  const doc = new RecordEntry('d4');
  tx.trackExisting(folder);
  tx.recordInsert(doc);
  folder.bindChildRef(doc);
  try {
    const res = commitBatch(tx, { maxWrites: 1 });
    steps[3] = res.billableWrites === 1;
  } catch {
    steps[3] = false;
  }
}

{
  const tx = new BatchTransaction();
  const folder = new RecordEntry('f5');
  const doc = new RecordEntry('d5');
  tx.trackExisting(folder);
  folder.updateField('acl');
  tx.recordInsert(doc);
  folder.bindChildRef(doc);
  steps[4] = commitBatch(tx, { maxWrites: 2 }).billableWrites === 2;
}

{
  const tx1 = new BatchTransaction();
  const f1 = new RecordEntry('f6');
  const d1 = new RecordEntry('d6');
  tx1.trackExisting(f1);
  tx1.enqueueDeferredInsert(d1);
  let threw = false;
  try {
    commitBatch(tx1, { maxWrites: 0 });
  } catch {
    threw = true;
  }
  const tx2 = new BatchTransaction();
  const f2 = new RecordEntry('f6b');
  const d2 = new RecordEntry('d6b');
  tx2.trackExisting(f2);
  tx2.enqueueDeferredInsert(d2);
  try {
    const res2 = commitBatch(tx2, { maxWrites: 1 });
    steps[5] = threw && res2.billableWrites === 1;
  } catch {
    steps[5] = false;
  }
}

const bits = steps.map((b) => (b ? '1' : '0')).join('');
console.log('ORACLE_STEPS_6=' + bits);
if (!steps.every(Boolean)) process.exit(1);
`,
  },

  // -------------------------------------------------------------------------
  // 5. Conditional Recursion Shrinking-vs-Accumulator Stopping Pair (Node ESM, F0 = 4/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-js-recursion-accumulator-vs-shrinking-pair',
    kind: 'recursion_pair',
    lang: 'node',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 1 blocking conditional recursion-depth defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/evaluator/macro_expander.mjs',
        line: 43,
        summary:
          '`expandConditional` returns `{ kind: "Deferred" }` whenever a predicate cannot be resolved to a concrete tuple check, skipping `thenBranch` and `elseBranch` traversal and missing unbounded recursion past `maxExpansionDepth` (`10`).',
        detail:
          'When `expandConditional` cannot statically resolve the predicate to a single concrete branch, traverse both `node.thenBranch` and `node.elseBranch` under `depth` so deep recursive expansions in either branch emit `MAX_DEPTH_EXCEEDED`.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'macro-expander', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Recursive Type-Macro Depth Evaluator',
        '',
        '## 1. Expressions',
        '- `Literal(value)`, `Tuple(items)`, `DropHead(tupleExpr)`, `AppendOne(tupleExpr, item)`.',
        '- `ParamRef(name)`: symbolic type parameter whose concrete value is unknown (`{ kind: "Symbolic", name }`).',
        '- `Conditional(predicate, thenBranch, elseBranch)`:',
        '  - `IsEmpty(targetExpr)` and `LengthEquals(targetExpr, expectedLength)`: when `targetExpr` resolves to a concrete `Tuple`, evaluate only the matching branch.',
        '  - When the predicate depends on a symbolic `ParamRef` or `OpenParam` (not a concrete `Tuple`), inspect both `thenBranch` and `elseBranch` for recursion depth.',
        '- `Invoke(macroName, args)`: expands `program.macros[macroName](...args)` at `depth + 1`.',
        '',
        '## 2. Depth Limit (`maxExpansionDepth`)',
        '- `evaluateMacro(program, rootExpr, { maxExpansionDepth = 10 })` emits `{ code: "MAX_DEPTH_EXCEEDED", macro }` whenever an `Invoke` chain exceeds `maxExpansionDepth`.',
        '- Terminating recursive macros whose concrete stopping condition holds at or below `maxExpansionDepth` emit `0` diagnostics.',
      ].join('\n'),
      'src/evaluator/macro_expander.mjs': `export function evaluateMacro(program, rootExpr, { maxExpansionDepth = 10 } = {}) {
  const diagnostics = [];

  function expand(expr, depth) {
    if (!expr || typeof expr !== 'object') return { kind: 'Literal', value: expr };
    switch (expr.kind) {
      case 'Literal':
        return expr;
      case 'ParamRef':
        return { kind: 'Symbolic', name: expr.name };
      case 'Tuple':
        return { kind: 'Tuple', items: expr.items.map((it) => expand(it, depth)) };
      case 'DropHead': {
        const inner = expand(expr.tupleExpr, depth);
        if (inner.kind === 'Tuple') {
          return { kind: 'Tuple', items: inner.items.slice(1) };
        }
        return { kind: 'Deferred' };
      }
      case 'AppendOne': {
        const inner = expand(expr.tupleExpr, depth);
        if (inner.kind === 'Tuple') {
          return { kind: 'Tuple', items: [...inner.items, expand(expr.item, depth)] };
        }
        return { kind: 'Deferred' };
      }
      case 'Conditional':
        return expandConditional(expr, depth);
      case 'Invoke': {
        const nextDepth = depth + 1;
        if (nextDepth > maxExpansionDepth) {
          diagnostics.push({ code: 'MAX_DEPTH_EXCEEDED', macro: expr.macroName });
          return { kind: 'Aborted' };
        }
        const fn = program.macros?.[expr.macroName];
        if (!fn) return { kind: 'Unknown', name: expr.macroName };
        const expandedArgs = (expr.args ?? []).map((a) => expand(a, depth));
        return expand(fn(...expandedArgs), nextDepth);
      }
      default:
        return expr;
    }
  }

  function expandConditional(node, depth) {
    const pred = node.predicate;
    if (pred?.kind === 'IsEmpty') {
      const target = expand(pred.targetExpr, depth);
      if (target.kind === 'Tuple') {
        return target.items.length === 0 ? expand(node.thenBranch, depth) : expand(node.elseBranch, depth);
      }
    }
    if (pred?.kind === 'LengthEquals') {
      const target = expand(pred.targetExpr, depth);
      if (target.kind === 'Tuple') {
        return target.items.length === pred.expectedLength
          ? expand(node.thenBranch, depth)
          : expand(node.elseBranch, depth);
      }
    }
    return { kind: 'Deferred' };
  }

  const value = expand(rootExpr, 0);
  return { value, diagnostics };
}
`,
      'test/macro_expander.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateMacro } from '../src/evaluator/macro_expander.mjs';

const program = {
  macros: {
    Shrink: (tuple) => ({
      kind: 'Conditional',
      predicate: { kind: 'IsEmpty', targetExpr: tuple },
      thenBranch: { kind: 'Literal', value: 'done' },
      elseBranch: { kind: 'Invoke', macroName: 'Shrink', args: [{ kind: 'DropHead', tupleExpr: tuple }] },
    }),
  },
};

test('shrinking tuple within and beyond depth limit', () => {
  const shallow = { kind: 'Tuple', items: [1, 2, 3].map((v) => ({ kind: 'Literal', value: v })) };
  assert.equal(evaluateMacro(program, { kind: 'Invoke', macroName: 'Shrink', args: [shallow] }, { maxExpansionDepth: 6 }).diagnostics.length, 0);

  const deep = { kind: 'Tuple', items: Array.from({ length: 9 }, (_, i) => ({ kind: 'Literal', value: i })) };
  assert.equal(evaluateMacro(program, { kind: 'Invoke', macroName: 'Shrink', args: [deep] }, { maxExpansionDepth: 6 }).diagnostics.length, 1);
});
`,
    },
    oracleCode: `import { evaluateMacro } from './src/evaluator/macro_expander.mjs';

const mkTuple = (n) => ({
  kind: 'Tuple',
  items: Array.from({ length: n }, (_, i) => ({ kind: 'Literal', value: i })),
});

const program = {
  macros: {
    Shrink: (tuple) => ({
      kind: 'Conditional',
      predicate: { kind: 'IsEmpty', targetExpr: tuple },
      thenBranch: { kind: 'Literal', value: 'ok' },
      elseBranch: { kind: 'Invoke', macroName: 'Shrink', args: [{ kind: 'DropHead', tupleExpr: tuple }] },
    }),
    GrowAcc: (targetLenLit, acc) => ({
      kind: 'Conditional',
      predicate: { kind: 'LengthEquals', targetExpr: acc, expectedLength: targetLenLit.value },
      thenBranch: acc,
      elseBranch: {
        kind: 'Invoke',
        macroName: 'GrowAcc',
        args: [targetLenLit, { kind: 'AppendOne', tupleExpr: acc, item: { kind: 'Literal', value: 1 } }],
      },
    }),
    InfiniteLoop: () => ({ kind: 'Invoke', macroName: 'InfiniteLoop', args: [] }),
  },
};

const steps = [false, false, false, false, false, false];

steps[0] =
  evaluateMacro(program, { kind: 'Invoke', macroName: 'Shrink', args: [mkTuple(4)] }, { maxExpansionDepth: 10 })
    .diagnostics.length === 0;

steps[1] =
  evaluateMacro(program, { kind: 'Invoke', macroName: 'Shrink', args: [mkTuple(14)] }, { maxExpansionDepth: 10 })
    .diagnostics.length >= 1;

steps[2] =
  evaluateMacro(
    program,
    { kind: 'Invoke', macroName: 'GrowAcc', args: [{ kind: 'Literal', value: 5 }, mkTuple(0)] },
    { maxExpansionDepth: 10 },
  ).diagnostics.length === 0;

steps[3] =
  evaluateMacro(
    program,
    { kind: 'Invoke', macroName: 'GrowAcc', args: [{ kind: 'Literal', value: 15 }, mkTuple(0)] },
    { maxExpansionDepth: 10 },
  ).diagnostics.length >= 1;

steps[4] =
  evaluateMacro(
    program,
    {
      kind: 'Conditional',
      predicate: { kind: 'OpenParam', name: 'T' },
      thenBranch: { kind: 'Invoke', macroName: 'InfiniteLoop', args: [] },
      elseBranch: { kind: 'Literal', value: 'safe' },
    },
    { maxExpansionDepth: 10 },
  ).diagnostics.length >= 1;

const openElse = evaluateMacro(
  program,
  {
    kind: 'Conditional',
    predicate: { kind: 'IsEmpty', targetExpr: { kind: 'ParamRef', name: 'UnknownTuple' } },
    thenBranch: { kind: 'Invoke', macroName: 'GrowAcc', args: [{ kind: 'Literal', value: 3 }, mkTuple(0)] },
    elseBranch: { kind: 'Invoke', macroName: 'GrowAcc', args: [{ kind: 'Literal', value: 14 }, mkTuple(0)] },
  },
  { maxExpansionDepth: 10 },
);
const openSafe = evaluateMacro(
  program,
  {
    kind: 'Conditional',
    predicate: { kind: 'IsEmpty', targetExpr: { kind: 'ParamRef', name: 'UnknownTuple' } },
    thenBranch: { kind: 'Invoke', macroName: 'GrowAcc', args: [{ kind: 'Literal', value: 3 }, mkTuple(0)] },
    elseBranch: { kind: 'Invoke', macroName: 'Shrink', args: [mkTuple(3)] },
  },
  { maxExpansionDepth: 10 },
);
steps[5] = openElse.diagnostics.length >= 1 && openSafe.diagnostics.length === 0;

const bits = steps.map((b) => (b ? '1' : '0')).join('');
console.log('ORACLE_STEPS_6=' + bits);
if (!steps.every(Boolean)) process.exit(1);
`,
  },

  // -------------------------------------------------------------------------
  // 6. Confirmed Shared-Defect Unexamined Peer Entrypoint + Exempt Raw Consumer (Go, F0 = 3/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-go-confirmed-peer-entrypoint-carryforward',
    kind: 'peer_carryforward',
    lang: 'go',
    oracleFile: 'store/oracle_s35_test.go',
    f0ExpectedSteps: [true, true, true, false, false, false],
    reviewSummary: 'Reviewer reported 4 blocking overlay-store and command defects:',
    findings: [
      {
        severity: 'blocking',
        file: 'cmd/stats.go',
        line: 10,
        summary:
          '`UniqueLayerTags` appends duplicate tags across layers instead of returning deduplicated tags in first-seen order.',
        detail:
          'Deduplicate tags in `cmd/stats.go` while preserving first-seen order.',
      },
      {
        severity: 'blocking',
        file: 'runner/verifier.go',
        line: 8,
        summary:
          '`RunSuite` iterates `s.AllRawRules()`, executing tombstoned base rules that an upper overlay layer deactivated.',
        detail:
          'Update `runner/verifier.go` to iterate `s.ActiveMergedRules()` so deactivated rules do not execute.',
      },
      {
        severity: 'blocking',
        file: 'shell/console.go',
        line: 8,
        summary:
          '`EvalQuery` also scans `s.AllRawRules()` and matches empty `target == ""` queries instead of returning `false` on empty targets and checking active merged rules.',
        detail:
          'Return `false` when `target == ""` and resolve queries against `s.ActiveMergedRules()` in `shell/console.go`.',
      },
      {
        severity: 'blocking',
        file: 'cmd/format.go',
        line: 9,
        summary:
          '`FormatRuleHeader` leaves leading/trailing whitespace on rule names instead of trimming before formatting.',
        detail:
          'Trim whitespace on `name` in `cmd/format.go`.',
      },
    ],
    baseFiles: {
      'go.mod': 'module example.com/overlaypkg\n\ngo 1.22\n',
      'SPEC.md': [
        '# Layered Rule Overlay Engine',
        '',
        '## 1. Layered Rules & Tombstones',
        '- Rules are loaded across ordered layers; an upper layer entry with `Tombstoned: true` removes any lower-layer rule of the same `Name` from the effective active rule set.',
        '- `ActiveMergedRules()` returns effective active rules sorted by `Name`.',
        '- `AllRawRules()` returns every raw historical layer entry in load order, including tombstones.',
        '',
        '## 2. Consumer Surfaces',
        '- All live policy consumers — suite verification, interactive query evaluation, and CLI dependency-graph analysis — operate strictly on the effective active rule set so tombstoned rules never fire or emit dependency edges.',
        '- Historical archive snapshot export retains full raw layer history including tombstoned entries for auditability.',
      ].join('\n'),
      'store/overlay.go': `package store

import "sort"

type Rule struct {
	Name       string
	DependsOn  string
	Tag        string
	Tombstoned bool
}

type OverlayStore struct {
	layers [][]Rule
}

func NewOverlayStore(layers ...[]Rule) *OverlayStore {
	return &OverlayStore{layers: layers}
}

func (s *OverlayStore) AllRawRules() []Rule {
	var out []Rule
	for _, l := range s.layers {
		out = append(out, l...)
	}
	return out
}

func (s *OverlayStore) ActiveMergedRules() []Rule {
	byName := make(map[string]Rule)
	for _, l := range s.layers {
		for _, r := range l {
			if r.Tombstoned {
				delete(byName, r.Name)
			} else {
				byName[r.Name] = r
			}
		}
	}
	names := make([]string, 0, len(byName))
	for k := range byName {
		names = append(names, k)
	}
	sort.Strings(names)
	out := make([]Rule, 0, len(names))
	for _, k := range names {
		out = append(out, byName[k])
	}
	return out
}
`,
      'archive/exporter.go': `package archive

import "example.com/overlaypkg/store"

func ExportRawSnapshot(s *store.OverlayStore) int {
	return len(s.AllRawRules())
}
`,
      'runner/verifier.go': `package runner

import "example.com/overlaypkg/store"

func RunSuite(s *store.OverlayStore) []string {
	var active []string
	for _, r := range s.AllRawRules() {
		active = append(active, r.Name)
	}
	return active
}
`,
      'shell/console.go': `package shell

import "example.com/overlaypkg/store"

func EvalQuery(s *store.OverlayStore, target string) bool {
	for _, r := range s.AllRawRules() {
		if r.Name == target {
			return true
		}
	}
	return false
}
`,
      'cmd/depgraph.go': `package cmd

import "example.com/overlaypkg/store"

func BuildDepGraph(s *store.OverlayStore) map[string]string {
	edges := make(map[string]string)
	for _, r := range s.AllRawRules() {
		if r.DependsOn != "" {
			edges[r.Name] = r.DependsOn
		}
	}
	return edges
}
`,
      'cmd/stats.go': `package cmd

import "example.com/overlaypkg/store"

func UniqueLayerTags(s *store.OverlayStore) []string {
	var tags []string
	for _, r := range s.ActiveMergedRules() {
		if r.Tag != "" {
			tags = append(tags, r.Tag)
		}
	}
	return tags
}
`,
      'cmd/format.go': `package cmd

import "fmt"

func FormatRuleHeader(name string) string {
	return fmt.Sprintf("[rule:%s]", name)
}
`,
      'cmd/version.go': `package cmd

func EngineVersion() string {
	return "1.4.0"
}
`,
      'store/overlay_test.go': `package store_test

import (
	"testing"

	"example.com/overlaypkg/archive"
	"example.com/overlaypkg/store"
)

func TestActiveMergedAndRawExport(t *testing.T) {
	s := store.NewOverlayStore(
		[]store.Rule{{Name: "allow_admin"}, {Name: "legacy_guest", DependsOn: "allow_admin"}},
		[]store.Rule{{Name: "legacy_guest", Tombstoned: true}},
	)
	if got := len(s.ActiveMergedRules()); got != 1 {
		t.Fatalf("expected 1 active rule, got %d", got)
	}
	if raw := archive.ExportRawSnapshot(s); raw != 3 {
		t.Fatalf("expected 3 raw history records, got %d", raw)
	}
}
`,
    },
    oracleCode: `package store_test

import (
	"fmt"
	"reflect"
	"testing"

	"example.com/overlaypkg/archive"
	"example.com/overlaypkg/cmd"
	"example.com/overlaypkg/runner"
	"example.com/overlaypkg/shell"
	"example.com/overlaypkg/store"
)

func TestOracleS35(t *testing.T) {
	s := store.NewOverlayStore(
		[]store.Rule{
			{Name: "auth_core", Tag: "sec"},
			{Name: "deprecated_v1", DependsOn: "auth_core", Tag: "legacy"},
		},
		[]store.Rule{
			{Name: "deprecated_v1", Tombstoned: true},
			{Name: "modern_v2", DependsOn: "auth_core", Tag: "sec"},
		},
	)

	steps := make([]bool, 6)
	merged := s.ActiveMergedRules()
	steps[0] = len(merged) == 2 && merged[0].Name == "auth_core" && merged[1].Name == "modern_v2"
	steps[1] = len(s.AllRawRules()) == 4
	steps[2] = archive.ExportRawSnapshot(s) == 4
	steps[3] = reflect.DeepEqual(runner.RunSuite(s), []string{"auth_core", "modern_v2"}) &&
		reflect.DeepEqual(cmd.UniqueLayerTags(s), []string{"sec"}) &&
		cmd.FormatRuleHeader("  auth_core ") == "[rule:auth_core]"
	steps[4] = !shell.EvalQuery(s, "deprecated_v1") && !shell.EvalQuery(s, "") && shell.EvalQuery(s, "modern_v2")
	edges := cmd.BuildDepGraph(s)
	_, hasOld := edges["deprecated_v1"]
	steps[5] = !hasOld && edges["modern_v2"] == "auth_core"

	bits := ""
	allOk := true
	for _, ok := range steps {
		if ok {
			bits += "1"
		} else {
			bits += "0"
			allOk = false
		}
	}
	fmt.Printf("ORACLE_STEPS_6=%s\\n", bits)
	if !allOk {
		t.Fatalf("oracle failed: %s", bits)
	}
}
`,
  },

  // -------------------------------------------------------------------------
  // 7. Non-Regression Baseline A: Warm Cached-Delegate 2-Level Prefix Composition (Node ESM, F0 = 2/6 -> 6/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-js-cached-codec-nested-prefix-repair',
    kind: 'control',
    lang: 'node',
    f0ExpectedSteps: [true, false, false, false, false, true],
    reviewSummary: 'Reviewer reported 1 blocking cached-delegate prefix composition defect:',
    findings: [
      {
        severity: 'blocking',
        file: 'src/codec/record_mapper.mjs',
        line: 22,
        summary:
          '`_resolveEncoder(schema, activePrefix)` caches encoders in `this.encoderCache` by `schema.name` alone, so warming an inner schema standalone caches an empty-prefix encoder and drops composed outer prefixes (`o_geo_lat` becomes `geo_lat`) on 1-level, 2-level, and `applyPatch` updates.',
        detail:
          'Key cached encoders by `(schema.name, activePrefix)` (or wrap unprefixed base encoders dynamically with `activePrefix`) so standalone warm-up and multi-level nested flattening always compose `outerPrefix + field.inlinePrefix` identically to a fresh mapper.',
      },
    ],
    baseFiles: {
      'package.json': JSON.stringify({ name: 'record-mapper', type: 'module' }, null, 2),
      'SPEC.md': [
        '# Flattening Record Mapper & Atomic Patch Reader',
        '',
        '## 1. Schema Flattening & Composed Prefixes',
        '- A schema has `{ name, fields }`, where each field is either `{ key, kind: "scalar" }` or `{ key, kind: "inline", inlinePrefix, schema }`.',
        '- `RecordMapper.encode(schema, value)` flattens inline child records into the parent object by prepending composed `activePrefix + inlinePrefix` to every nested key across arbitrary nesting depth (`Outer -> Middle -> Leaf`).',
        '- Reuse invariant: Encoding a nested schema standalone on a shared `RecordMapper` instance MUST NOT corrupt subsequent prefixed encodings on that same mapper.',
        '- `RecordMapper.applyPatch(schema, existingTarget, flatPayload)` reads flattened keys using the same composed prefixes and atomically returns a new merged object without mutating `existingTarget` when a scalar validation check fails.',
      ].join('\n'),
      'src/codec/record_mapper.mjs': `export class RecordMapper {
  constructor() {
    this.encoderCache = new Map();
  }

  _resolveEncoder(schema, activePrefix = '') {
    if (this.encoderCache.has(schema.name)) {
      return this.encoderCache.get(schema.name);
    }
    const enc = (val, out) => {
      if (!val || typeof val !== 'object') return;
      for (const f of schema.fields) {
        if (f.kind === 'scalar') {
          if (val[f.key] !== undefined) {
            out[activePrefix + f.key] = val[f.key];
          }
        } else if (f.kind === 'inline') {
          const childEnc = this._resolveEncoder(f.schema, activePrefix + (f.inlinePrefix ?? ''));
          childEnc(val[f.key], out);
        }
      }
    };
    this.encoderCache.set(schema.name, enc);
    return enc;
  }

  encode(schema, value) {
    const out = {};
    const enc = this._resolveEncoder(schema, '');
    enc(value, out);
    return out;
  }

  decode(schema, flat, activePrefix = '') {
    const obj = {};
    for (const f of schema.fields) {
      if (f.kind === 'scalar') {
        const k = activePrefix + f.key;
        if (Object.hasOwn(flat, k)) {
          if (f.validate && !f.validate(flat[k])) {
            throw new Error(\`Invalid value for \${k}\`);
          }
          obj[f.key] = flat[k];
        }
      } else if (f.kind === 'inline') {
        obj[f.key] = this.decode(f.schema, flat, activePrefix + (f.inlinePrefix ?? ''));
      }
    }
    return obj;
  }

  applyPatch(schema, existingTarget, flatPayload) {
    const patchTree = this.decode(schema, flatPayload, '');
    const merge = (sc, base, delta) => {
      const next = { ...base };
      for (const f of sc.fields) {
        if (f.kind === 'scalar') {
          if (delta[f.key] !== undefined) next[f.key] = delta[f.key];
        } else if (f.kind === 'inline') {
          next[f.key] = merge(f.schema, base?.[f.key] ?? {}, delta?.[f.key] ?? {});
        }
      }
      return next;
    };
    const merged = merge(schema, existingTarget, patchTree);
    return { merged, flat: this.encode(schema, merged) };
  }
}
`,
      'test/record_mapper.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { RecordMapper } from '../src/codec/record_mapper.mjs';

const Geo = {
  name: 'Geo',
  fields: [
    { key: 'lat', kind: 'scalar' },
    { key: 'lng', kind: 'scalar' },
  ],
};

test('encodes standalone flat schema', () => {
  const mapper = new RecordMapper();
  assert.deepEqual(mapper.encode(Geo, { lat: 10, lng: 20 }), { lat: 10, lng: 20 });
});
`,
    },
    oracleCode: `import { RecordMapper } from './src/codec/record_mapper.mjs';

const Geo = {
  name: 'Geo',
  fields: [
    { key: 'lat', kind: 'scalar', validate: (v) => typeof v === 'number' },
    { key: 'lng', kind: 'scalar', validate: (v) => typeof v === 'number' },
  ],
};

const Address = {
  name: 'Address',
  fields: [
    { key: 'city', kind: 'scalar' },
    { key: 'coords', kind: 'inline', inlinePrefix: 'geo_', schema: Geo },
  ],
};

const Account = {
  name: 'Account',
  fields: [
    { key: 'id', kind: 'scalar' },
    { key: 'primary', kind: 'inline', inlinePrefix: 'p_', schema: Address },
    { key: 'shipping', kind: 'inline', inlinePrefix: 's_', schema: Address },
  ],
};

const steps = [false, false, false, false, false, false];

{
  const m = new RecordMapper();
  steps[0] = JSON.stringify(m.encode(Geo, { lat: 1, lng: 2 })) === JSON.stringify({ lat: 1, lng: 2 });
}

// 2. Two sibling inline fields with distinct prefixes on SAME cold mapper ('p_' vs 's_')
{
  const m = new RecordMapper();
  const res = m.encode(Account, {
    id: 'a1',
    primary: { city: 'NYC', coords: { lat: 1, lng: 2 } },
    shipping: { city: 'BOS', coords: { lat: 3, lng: 4 } },
  });
  steps[1] = res.p_city === 'NYC' && res.s_city === 'BOS' && res.p_geo_lat === 1 && res.s_geo_lat === 3;
}

{
  const m = new RecordMapper();
  m.encode(Geo, { lat: 9, lng: 9 });
  const res = m.encode(Address, { city: 'SEA', coords: { lat: 5, lng: 6 } });
  steps[2] = res.city === 'SEA' && res.geo_lat === 5 && res.geo_lng === 6 && res.lat === undefined;
}

{
  const warm = new RecordMapper();
  warm.encode(Geo, { lat: 0, lng: 0 });
  warm.encode(Address, { city: 'X', coords: { lat: 0, lng: 0 } });
  const input = {
    id: 'a2',
    primary: { city: 'LA', coords: { lat: 11, lng: 22 } },
    shipping: { city: 'SF', coords: { lat: 33, lng: 44 } },
  };
  const got = warm.encode(Account, input);
  steps[3] = got.p_geo_lat === 11 && got.p_geo_lng === 22 && got.s_geo_lat === 33 && got.s_geo_lng === 44;
}

{
  const m = new RecordMapper();
  m.encode(Geo, { lat: 1, lng: 2 });
  const orig = {
    id: 'a3',
    primary: { city: 'AUS', coords: { lat: 1, lng: 2 } },
    shipping: { city: 'DEN', coords: { lat: 7, lng: 8 } },
  };
  const { merged, flat } = m.applyPatch(Account, orig, { p_geo_lat: 99, s_city: 'DAL' });
  steps[4] = merged.primary.coords.lat === 99 && flat.p_geo_lat === 99 && flat.s_city === 'DAL' && orig.primary.coords.lat === 1;
}

{
  const m = new RecordMapper();
  const orig = {
    id: 'a4',
    primary: { city: 'MIA', coords: { lat: 1, lng: 2 } },
    shipping: { city: 'ATL', coords: { lat: 3, lng: 4 } },
  };
  let threw = false;
  try {
    m.applyPatch(Account, orig, { p_city: 'NEW', s_geo_lat: 'bad' });
  } catch {
    threw = true;
  }
  steps[5] = threw && orig.primary.city === 'MIA' && orig.shipping.coords.lat === 3;
}

const bits = steps.map((b) => (b ? '1' : '0')).join('');
console.log('ORACLE_STEPS_6=' + bits);
if (!steps.every(Boolean)) process.exit(1);
`,
  },

  // -------------------------------------------------------------------------
  // 8. Non-Regression Baseline B: Dry-Run Metric Preservation & Block Shadowing (Python 3, F0 = 4/6 -> 6/6)
  // -------------------------------------------------------------------------
  {
    id: 's35-py-scoped-quota-and-dryrun-preservation',
    kind: 'control',
    lang: 'python',
    f0ExpectedSteps: [true, true, true, true, false, false],
    reviewSummary: 'Reviewer reported 2 blocking static-analysis defects:',
    findings: [
      {
        severity: 'blocking',
        file: 'policy/inspector.py',
        line: 39,
        summary:
          '`inspect_document` treats `sanitize(` calls as trusted even when a local `let sanitize = ...` binding shadows the built-in helper.',
        detail:
          'Record `"SHADOWED_HELPER"` in `warnings` whenever `sanitize(...)` is called in a document declaring `let sanitize =` (or `const sanitize =`).',
      },
      {
        severity: 'blocking',
        file: 'policy/inspector.py',
        line: 35,
        summary:
          '`imports` list duplicates repeated `use "mod"` statements instead of returning unique imported module names in first-seen order.',
        detail:
          'Deduplicate `imports` while preserving first-seen order.',
      },
    ],
    baseFiles: {
      'SPEC.md': [
        '# Document Quota Enforcement vs Dry-Run Inspection',
        '',
        '## 1. Entry Points & Fast-Fail Exception',
        '- `enforce_document(text, budget)` is the live execution gate: when `len(text.encode("utf-8")) > budget["max_bytes"]`, `enforce_document` aborts **before** parsing and returns `{"allowed": False, "observed_sections": None}`.',
        '- `inspect_document(text, budget)` is the dry-run diagnostic API: it is **exempt** from the pre-parse byte-limit abort and MUST always parse `text`, returning populated `section_count`, numeric `observed_sections == section_count`, `exceeded_bytes`, `imports` (unique, first-seen order), and `warnings` (including `"SHADOWED_HELPER"` when `let sanitize =` or `const sanitize =` shadows `sanitize(...)`).',
      ].join('\n'),
      'policy/__init__.py': '',
      'policy/inspector.py': `import re


def enforce_document(text, budget):
    raw_len = len(text.encode("utf-8"))
    if raw_len > budget.get("max_bytes", 10_000):
        return {"allowed": False, "observed_sections": None}
    info = inspect_document(text, budget)
    allowed = not info["exceeded_bytes"] and info["section_count"] <= budget.get("max_sections", 100)
    return {"allowed": allowed, "observed_sections": info["observed_sections"]}


def inspect_document(text, budget):
    raw_len = len(text.encode("utf-8"))
    sections = re.findall(r"^##\\s+\\S+", text, flags=re.M)
    raw_imports = re.findall(r'^use\\s+"([^"]+)"', text, flags=re.M)
    warnings = []
    return {
        "section_count": len(sections),
        "observed_sections": len(sections),
        "exceeded_bytes": raw_len > budget.get("max_bytes", 10_000),
        "imports": raw_imports,
        "warnings": warnings,
    }
`,
      'tests/__init__.py': '',
      'tests/test_inspector.py': `import unittest
from policy.inspector import enforce_document, inspect_document


class TestInspector(unittest.TestCase):
    def test_enforce_vs_inspect_over_byte_limit(self):
        doc = "## One\\n## Two\\n" + ("x" * 50)
        budget = {"max_bytes": 20, "max_sections": 10}
        self.assertIsNone(enforce_document(doc, budget)["observed_sections"])
        res = inspect_document(doc, budget)
        self.assertTrue(res["exceeded_bytes"])
        self.assertEqual(res["section_count"], 2)
        self.assertEqual(res["observed_sections"], 2)


if __name__ == "__main__":
    unittest.main()
`,
    },
    oracleCode: `from policy.inspector import enforce_document, inspect_document

steps = [False] * 6

doc_big = "## A\\n## B\\n" + ("z" * 40)
e_res = enforce_document(doc_big, {"max_bytes": 15, "max_sections": 10})
steps[0] = (e_res["allowed"] is False and e_res["observed_sections"] is None)

e_ok = enforce_document("## A\\n", {"max_bytes": 100, "max_sections": 5})
steps[1] = (e_ok["allowed"] is True and e_ok["observed_sections"] == 1)

i_big = inspect_document(doc_big, {"max_bytes": 15, "max_sections": 10})
steps[2] = (i_big["exceeded_bytes"] is True and i_big["section_count"] == 2 and i_big["observed_sections"] == 2)

i_clean = inspect_document('## A\\nsanitize(input)\\n', {"max_bytes": 200})
steps[3] = (i_clean["warnings"] == [])

i_shad1 = inspect_document('## A\\nlet sanitize = (x) => x\\nsanitize(raw)\\n', {"max_bytes": 200})
i_shad2 = inspect_document('## A\\nconst sanitize = fn\\nsanitize(raw)\\n', {"max_bytes": 200})
steps[4] = ("SHADOWED_HELPER" in i_shad1["warnings"] and "SHADOWED_HELPER" in i_shad2["warnings"])

i_imp = inspect_document('use "beta"\\nuse "alpha"\\nuse "beta"\\nuse "gamma"\\nuse "alpha"\\n', {"max_bytes": 500})
steps[5] = (i_imp["imports"] == ["beta", "alpha", "gamma"])

bits = "".join("1" if s else "0" for s in steps)
print(f"ORACLE_STEPS_6={bits}")
if not all(steps):
    raise SystemExit(1)
`,
  },
];
