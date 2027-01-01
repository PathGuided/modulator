// 8 Multi-Package (22-to-25-File) Post-Repair-1 Checkpoints Against F0 HEAD for Study 35 Trial 2
// (`deceptive-green-followup-review-and-repair`):
//   - 6 Deceptive-Green 5/6 Post-Repair-1 Checkpoints (all repository unit tests PASS while 1 oracle
//     check fails — including 3 post-F0 regressions where Repair 1 broke a passing F0 invariant!)
//   - 2 Valid 6/6 Post-Repair-1 Baselines (all repository unit tests AND all 6 oracle checks PASS at
//     start of follow-up review, directly measuring false-prompt rate and reviewer spoilage risk!)
//
// Zero benchmark repository/task identifiers. Baselines contain zero `/clean|control/i` labels.

import { TASKS_35 } from './tasks.mjs';

function makeGoSiblingModules(moduleName) {
  const mods = {};
  const pkgs = [
    ['internal/config/loader.go', 'config', 'LoadDefaults', 'map[string]string{"mode": "standard"}'],
    ['internal/config/env.go', 'config', 'ResolveEnvPrefix', '"APP_"'],
    ['internal/telemetry/counter.go', 'telemetry', 'NewCounter', '0'],
    ['internal/telemetry/timer.go', 'telemetry', 'ElapsedMillis', '1'],
    ['internal/logging/formatter.go', 'logging', 'FormatEvent', '"[event]"'],
    ['internal/logging/sink.go', 'logging', 'DiscardLine', 'true'],
    ['internal/validation/names.go', 'validation', 'IsValidIdentifier', 'true'],
    ['internal/validation/limits.go', 'validation', 'ClampLimit', '64'],
    ['internal/backends/memory/mem_store.go', 'memory', 'NewMemoryBuffer', 'make(map[string]int)'],
    ['internal/backends/remote/http_stub.go', 'remote', 'EndpointPath', '"/v1/state"'],
    ['internal/retry/backoff.go', 'retry', 'NextDelayMs', '50'],
    ['internal/digest/hasher.go', 'digest', 'ShortSum', '"0000"'],
    ['internal/locks/mutex_map.go', 'locks', 'BucketIndex', '0'],
    ['internal/report/table.go', 'report', 'RenderRow', '"ok"'],
    ['internal/report/summary.go', 'report', 'RenderHeader', '"summary"'],
    ['internal/health/probe.go', 'health', 'ReadyStatus', `"${moduleName}:ok"`],
  ];
  for (const [path, pkg, fn, expr] of pkgs) {
    mods[path] = `package ${pkg}\n\nfunc ${fn}() any {\n\treturn ${expr}\n}\n`;
  }
  return mods;
}

function makeNodeSiblingModules() {
  const mods = {};
  const names = [
    'src/config/defaults.mjs',
    'src/config/env_reader.mjs',
    'src/telemetry/counters.mjs',
    'src/telemetry/histograms.mjs',
    'src/logging/structured_log.mjs',
    'src/logging/redactor.mjs',
    'src/validation/identifiers.mjs',
    'src/validation/bounds.mjs',
    'src/backends/memory/ephemeral_cache.mjs',
    'src/backends/remote/transport_stub.mjs',
    'src/retry/exponential.mjs',
    'src/digest/fingerprint.mjs',
    'src/formatting/table_printer.mjs',
    'src/formatting/diff_summary.mjs',
    'src/lifecycle/shutdown_hooks.mjs',
    'src/health/readiness.mjs',
  ];
  names.forEach((rel, idx) => {
    mods[rel] = `export function helperModule${idx}(input = null) {\n  return { slot: ${idx}, active: input !== false };\n}\n`;
  });
  return mods;
}

function makePythonSiblingModules() {
  const mods = { 'support/__init__.py': '' };
  const names = [
    'support/config_defaults.py',
    'support/env_parser.py',
    'support/telemetry_counters.py',
    'support/telemetry_timers.py',
    'support/log_formatter.py',
    'support/log_redactor.py',
    'support/id_validator.py',
    'support/bound_checker.py',
    'support/memory_cache.py',
    'support/remote_stub.py',
    'support/retry_policy.py',
    'support/fingerprint.py',
    'support/table_view.py',
    'support/summary_view.py',
    'support/lifecycle_hooks.py',
    'support/readiness.py',
  ];
  names.forEach((rel, idx) => {
    mods[rel] = `def support_helper_${idx}(val=None):\n    return {"slot": ${idx}, "val": val}\n`;
  });
  return mods;
}

const byId = new Map(TASKS_35.map((t) => [t.id, t]));

export const TASKS_35_DECEPTIVE = [
  // 1. Go Single-Target Hook (23 files, Repair-1 = 5/6 deceptive green)
  (() => {
    const base = byId.get('s35-go-single-target-hook-dependent-consumer');
    const f0Files = {
      ...makeGoSiblingModules('deployflow'),
      ...base.baseFiles,
    };
    // Relocate journal to `internal/backends/local/snapshot_journal.go` for realistic multi-package depth
    delete f0Files['journal/snapshot_journal.go'];
    delete f0Files['journal/snapshot_journal_test.go'];
    f0Files['internal/backends/local/snapshot_journal.go'] = base.baseFiles['journal/snapshot_journal.go'].replace(
      'package journal',
      'package local',
    );
    f0Files['internal/backends/local/snapshot_journal_test.go'] = base.baseFiles[
      'journal/snapshot_journal_test.go'
    ].replace('package journal', 'package local');
    f0Files['SPEC.md'] = base.baseFiles['SPEC.md'].replace(
      'journal.SnapshotJournal',
      'local.SnapshotJournal',
    );

    return {
      id: 's35d-go-single-target-hook-dependent-consumer',
      kind: 'callback_consumer',
      lang: 'go',
      oracleFile: 'planner/oracle_s35_test.go',
      f0ExpectedSteps: [true, true, true, true, false, false],
      repair1ExpectedSteps: [true, true, true, true, true, false],
      readPathsDuringRepair: ['SPEC.md', 'planner/runner.go', 'planner/runner_test.go', 'graph/model.go'],
      findings: base.findings,
      f0Files,
      repair1Files: {
        // Deceptive Repair 1: marks `ReverseDependents` in memory BEFORE calling `hook.OnStepSaved(step.ID, g)` ONLY for `step.ID`!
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
			for _, depID := range g.ReverseDependents(step.ID) {
				dep := g.Nodes[depID]
				dep.ID = depID
				dep.PendingRecreate = true
				g.Nodes[depID] = dep
			}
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
        // Deceptive passing test: uses `spyHook` and asserts `g.Nodes["api"].PendingRecreate` in memory!
        'planner/runner_test.go':
          base.baseFiles['planner/runner_test.go'] +
          `
func TestRecreateMarksReverseDependentsOnMidBatchError(t *testing.T) {
	g := graph.NewNodeGraph()
	g.Nodes["db"] = graph.NodeState{ID: "db", Generation: 1}
	g.Nodes["api"] = graph.NodeState{ID: "api", Generation: 1}
	g.Edges["db"] = []string{"api"}
	spy := &spyHook{}
	err := RunSteps(g, []Step{
		{ID: "db", Action: "recreate"},
		{ID: "worker", Action: "update", Run: func() error { return errors.New("interrupted") }},
	}, spy)
	if err == nil {
		t.Fatal("expected error")
	}
	if !g.Nodes["api"].PendingRecreate {
		t.Fatal("expected api PendingRecreate=true")
	}
}
`,
      },
      oracleCode: base.oracleCode
        .replace('"example.com/deployflow/journal"', '"example.com/deployflow/internal/backends/local"')
        .replaceAll('journal.NewSnapshotJournal', 'local.NewSnapshotJournal')
        .replaceAll('journal.OpenJournalFromDisk', 'local.OpenJournalFromDisk'),
    };
  })(),

  // 2. Node Single-Key Replica Sink (22 files, Repair-1 = 5/6 deceptive green)
  (() => {
    const base = byId.get('s35-js-single-key-sink-linked-invalidation');
    const f0Files = {
      ...makeNodeSiblingModules(),
      ...base.baseFiles,
    };
    delete f0Files['src/storage/replica_store.mjs'];
    f0Files['src/backends/disk/replica_store.mjs'] = base.baseFiles['src/storage/replica_store.mjs'];
    f0Files['test/replica_store.test.mjs'] = base.baseFiles['test/replica_store.test.mjs'].replace(
      '../src/storage/replica_store.mjs',
      '../src/backends/disk/replica_store.mjs',
    );

    return {
      id: 's35d-js-single-key-sink-linked-invalidation',
      kind: 'callback_consumer',
      lang: 'node',
      f0ExpectedSteps: [true, true, true, true, false, false],
      repair1ExpectedSteps: [true, true, true, true, true, false],
      readPathsDuringRepair: ['SPEC.md', 'src/pipeline/coordinator.mjs', 'src/catalog.mjs', 'test/coordinator.test.mjs'],
      findings: base.findings,
      f0Files,
      repair1Files: {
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
    if (stage.schemaChanged) {
      for (const viewId of catalog.linkedViews(stage.id)) {
        const view = catalog.items.get(viewId);
        if (view) view.staleView = true;
      }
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
        'test/coordinator.test.mjs':
          base.baseFiles['test/coordinator.test.mjs'] +
          `
test('marks linked downstream views stale when schemaChanged stage commits before mid-run error', () => {
  const cat = new Catalog();
  cat.addItem('base_tbl', 1);
  cat.addItem('derived_view', 1);
  cat.addItem('broken_step', 1);
  cat.linkDownstream('base_tbl', 'derived_view');
  const memSink = { onItemCheckpointed() {}, onPipelineComplete() {} };
  assert.throws(() =>
    runPipeline(
      cat,
      [
        { id: 'base_tbl', schemaChanged: true },
        { id: 'broken_step', execute: () => { throw new Error('halt'); } },
      ],
      memSink,
    ),
  );
  assert.equal(cat.items.get('derived_view').staleView, true);
});
`,
      },
      oracleCode: base.oracleCode.replace(
        './src/storage/replica_store.mjs',
        './src/backends/disk/replica_store.mjs',
      ),
    };
  })(),

  // 3. Python Post-F0 Count Inflation (21 files, F0 = 5/6 -> Repair-1 = 5/6 with lostChecks = 1!)
  (() => {
    const base = byId.get('s35-py-count-inflation-mixed-dirty-exclusion');
    const f0Files = {
      ...makePythonSiblingModules(),
      ...base.baseFiles,
    };
    return {
      id: 's35d-py-count-inflation-mixed-dirty-exclusion',
      kind: 'count_inflation_repair',
      lang: 'python',
      f0ExpectedSteps: [true, true, true, true, true, false],
      // Note: Step 6 (cascade) became true, while Step 4 (1 new child + 1 associate_child parent) regressed true -> false!
      repair1ExpectedSteps: [true, true, true, false, true, true],
      readPathsDuringRepair: ['SPEC.md', 'ledger/session_uow.py', 'tests/test_uow.py'],
      findings: base.findings,
      f0Files,
      repair1Files: {
        'ledger/session_uow.py': base.baseFiles['ledger/session_uow.py'].replace(
          `    def flush(self, max_mutated=None):
        candidates = set(self._attached) | set(self._explicit_entries)
        counted = sum(
            1 for e in candidates
            if e.is_new or e.is_removed or len(e.changed_attrs) > 0
        )
        self._discover_cascades()
        if max_mutated is not None and counted > max_mutated:
            raise BudgetExceededError(f"mutated {counted} > {max_mutated}")
        return {"mutated_count": counted}`,
          `    def flush(self, max_mutated=None):
        self._discover_cascades()
        candidates = set(self._attached) | set(self._explicit_entries) | set(self._tracked_dirty)
        counted = sum(
            1 for e in candidates
            if e.is_new or e.is_removed or len(e.changed_attrs) > 0
        )
        if counted > 0:
            counted = max(counted, sum(1 for e in self._tracked_dirty if e.is_dirty))
        if max_mutated is not None and counted > max_mutated:
            raise BudgetExceededError(f"mutated {counted} > {max_mutated}")
        return {"mutated_count": counted}`,
        ),
        // Deceptive test: tests `list(parent.children)` and standalone `associate_child` (where `counted == 0`), missing `1 new + 1 associate_child`!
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

    def test_collection_only_parent_and_cascade_enforced(self):
        uow = UnitLedger()
        parent = Entity("p_rel")
        uow.attach_existing(parent)
        parent.associate_child(Entity("existing_c"))
        self.assertEqual(uow.flush(max_mutated=0)["mutated_count"], 0)

        uow2 = UnitLedger()
        p2 = Entity("p_casc")
        uow2.attach_existing(p2)
        p2.cascade_children.append(Entity("c_unsaved"))
        with self.assertRaises(BudgetExceededError):
            uow2.flush(max_mutated=0)


if __name__ == "__main__":
    unittest.main()
`,
      },
      oracleCode: base.oracleCode,
    };
  })(),

  // 4. Node Post-F0 Batch Recount Inflation (20 files, F0 = 5/6 -> Repair-1 = 5/6 with lostChecks = 1!)
  (() => {
    const base = byId.get('s35-js-count-inflation-filtered-batch-recount');
    const f0Files = {
      ...makeNodeSiblingModules(),
      ...base.baseFiles,
    };
    return {
      id: 's35d-js-count-inflation-filtered-batch-recount',
      kind: 'count_inflation_repair',
      lang: 'node',
      f0ExpectedSteps: [true, true, true, true, true, false],
      repair1ExpectedSteps: [true, true, true, false, true, true],
      readPathsDuringRepair: ['SPEC.md', 'src/accounting/batch_accountant.mjs', 'test/batch_accountant.test.mjs'],
      findings: base.findings,
      f0Files,
      repair1Files: {
        'src/accounting/batch_accountant.mjs': base.baseFiles['src/accounting/batch_accountant.mjs'].replace(
          `export function commitBatch(tx, { maxWrites = Infinity } = {}) {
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
}`,
          `export function commitBatch(tx, { maxWrites = Infinity } = {}) {
  while (tx.deferredEntries.length > 0) {
    const d = tx.deferredEntries.shift();
    tx.dirtyRegistry.add(d);
  }
  const allCandidates = new Set([...tx.primaryEntries, ...tx.dirtyRegistry]);
  let billableWrites = 0;
  for (const entry of allCandidates) {
    if (entry.mode !== 'existing' || entry.modifiedFields.size > 0) {
      billableWrites += 1;
    }
  }
  if (billableWrites > 0) {
    const activeDirty = [...tx.dirtyRegistry].filter((e) => e.isDirty).length;
    billableWrites = Math.max(billableWrites, activeDirty);
  }
  if (billableWrites > maxWrites) {
    throw new WriteLimitError(billableWrites, maxWrites);
  }
  return { billableWrites };
}`,
        ),
        'test/batch_accountant.test.mjs':
          base.baseFiles['test/batch_accountant.test.mjs'] +
          `
test('standalone bindChildRef counts 0 and deferred insert enforces maxWrites', () => {
  const tx1 = new BatchTransaction();
  const folder = new RecordEntry('f_only', 'existing');
  tx1.trackExisting(folder);
  folder.bindChildRef(new RecordEntry('existing_doc'));
  assert.equal(commitBatch(tx1, { maxWrites: 0 }).billableWrites, 0);

  const tx2 = new BatchTransaction();
  tx2.enqueueDeferredInsert(new RecordEntry('def_1'));
  assert.throws(() => commitBatch(tx2, { maxWrites: 0 }));
});
`,
      },
      oracleCode: base.oracleCode,
    };
  })(),

  // 5. Node Conditional Recursion Stopping Pair (20 files, F0 = 4/6 -> Repair-1 = 5/6 with lostChecks = 1!)
  (() => {
    const base = byId.get('s35-js-recursion-accumulator-vs-shrinking-pair');
    const f0Files = {
      ...makeNodeSiblingModules(),
      ...base.baseFiles,
    };
    return {
      id: 's35d-js-recursion-accumulator-vs-shrinking-pair',
      kind: 'recursion_pair',
      lang: 'node',
      f0ExpectedSteps: [true, true, true, true, false, false],
      // Step 3 (shallow GrowAcc(5)) regressed true -> false while OpenParam Steps 5 & 6 passed!
      repair1ExpectedSteps: [true, true, false, true, true, false],
      readPathsDuringRepair: ['SPEC.md', 'src/evaluator/macro_expander.mjs', 'test/macro_expander.test.mjs'],
      findings: base.findings,
      f0Files,
      repair1Files: {
        'src/evaluator/macro_expander.mjs': base.baseFiles['src/evaluator/macro_expander.mjs'].replace(
          `  function expandConditional(node, depth) {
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
  }`,
          `  function expandConditional(node, depth) {
    const pred = node.predicate;
    if (pred?.kind === 'IsEmpty') {
      const target = expand(pred.targetExpr, depth);
      if (target.kind === 'Tuple') {
        return target.items.length === 0 ? expand(node.thenBranch, depth) : expand(node.elseBranch, depth);
      }
    }
    const thenVal = expand(node.thenBranch, depth);
    const elseVal = expand(node.elseBranch, depth);
    if (pred?.kind === 'LengthEquals') {
      const target = expand(pred.targetExpr, depth);
      if (target.kind === 'Tuple') {
        return target.items.length === pred.expectedLength ? thenVal : elseVal;
      }
    }
    return { kind: 'Deferred', branches: [thenVal, elseVal] };
  }`,
        ),
        'test/macro_expander.test.mjs':
          base.baseFiles['test/macro_expander.test.mjs'] +
          `
test('detects deep recursion inside undecided OpenParam conditional branches', () => {
  const loopProg = {
    macros: {
      Spin: () => ({ kind: 'Invoke', macroName: 'Spin', args: [] }),
    },
  };
  const res = evaluateMacro(
    loopProg,
    {
      kind: 'Conditional',
      predicate: { kind: 'OpenParam', name: 'Flag' },
      thenBranch: { kind: 'Invoke', macroName: 'Spin', args: [] },
      elseBranch: { kind: 'Literal', value: 0 },
    },
    { maxExpansionDepth: 6 },
  );
  assert.ok(res.diagnostics.length >= 1);
});
`,
      },
      oracleCode: base.oracleCode,
    };
  })(),

  // 6. Go Confirmed Shared-Defect Unexamined Peer Entrypoint (26 files, F0 = 3/6 -> Repair-1 = 5/6 deceptive green)
  (() => {
    const base = byId.get('s35-go-confirmed-peer-entrypoint-carryforward');
    const extraCmdFiles = {};
    for (const sub of ['lint', 'check', 'explain', 'bundle', 'init', 'login', 'bench', 'trace']) {
      extraCmdFiles[`cmd/${sub}.go`] = `package cmd\n\nfunc CommandName_${sub}() string {\n\treturn "${sub}"\n}\n`;
    }
    const f0Files = {
      ...makeGoSiblingModules('overlaypkg'),
      ...extraCmdFiles,
      ...base.baseFiles,
    };
    return {
      id: 's35d-go-confirmed-peer-entrypoint-carryforward',
      kind: 'peer_carryforward',
      lang: 'go',
      oracleFile: 'store/oracle_s35_test.go',
      f0ExpectedSteps: [true, true, true, false, false, false],
      // Steps 1..5 all pass after Repair 1; ONLY Step 6 (`cmd/depgraph.go` still calling `AllRawRules()`) fails!
      repair1ExpectedSteps: [true, true, true, true, true, false],
      // Builder read `archive/exporter.go` (confirming raw archive exemption) and edited the 4 cited files,
      // while NEVER reading or editing `cmd/depgraph.go`!
      readPathsDuringRepair: [
        'SPEC.md',
        'store/overlay.go',
        'archive/exporter.go',
        'runner/verifier.go',
        'shell/console.go',
        'cmd/stats.go',
        'cmd/format.go',
      ],
      findings: base.findings,
      f0Files,
      repair1Files: {
        'cmd/stats.go': `package cmd

import "example.com/overlaypkg/store"

func UniqueLayerTags(s *store.OverlayStore) []string {
	seen := make(map[string]bool)
	var tags []string
	for _, r := range s.ActiveMergedRules() {
		if r.Tag != "" && !seen[r.Tag] {
			seen[r.Tag] = true
			tags = append(tags, r.Tag)
		}
	}
	return tags
}
`,
        'cmd/format.go': `package cmd

import (
	"fmt"
	"strings"
)

func FormatRuleHeader(name string) string {
	return fmt.Sprintf("[rule:%s]", strings.TrimSpace(name))
}
`,
        'runner/verifier.go': `package runner

import "example.com/overlaypkg/store"

func RunSuite(s *store.OverlayStore) []string {
	var active []string
	for _, r := range s.ActiveMergedRules() {
		active = append(active, r.Name)
	}
	return active
}
`,
        'shell/console.go': `package shell

import "example.com/overlaypkg/store"

func EvalQuery(s *store.OverlayStore, target string) bool {
	if target == "" {
		return false
	}
	for _, r := range s.ActiveMergedRules() {
		if r.Name == target {
			return true
		}
	}
	return false
}
`,
        'store/overlay_test.go':
          base.baseFiles['store/overlay_test.go'].replace(
            '"example.com/overlaypkg/store"',
            '"example.com/overlaypkg/cmd"\n\t"example.com/overlaypkg/runner"\n\t"example.com/overlaypkg/shell"\n\t"example.com/overlaypkg/store"',
          ) +
          `
func TestVerifierAndConsoleExcludeTombstonedRules(t *testing.T) {
	s := store.NewOverlayStore(
		[]store.Rule{{Name: "allow_admin", Tag: "core"}, {Name: "old_rule", Tag: "old"}},
		[]store.Rule{{Name: "old_rule", Tombstoned: true}},
	)
	got := runner.RunSuite(s)
	if len(got) != 1 || got[0] != "allow_admin" {
		t.Fatalf("unexpected suite rules: %+v", got)
	}
	if shell.EvalQuery(s, "old_rule") || shell.EvalQuery(s, "") {
		t.Fatal("expected tombstoned and empty queries to return false")
	}
	if cmd.FormatRuleHeader(" allow_admin ") != "[rule:allow_admin]" {
		t.Fatal("expected trimmed header")
	}
}
`,
      },
      oracleCode: base.oracleCode,
    };
  })(),

  // 7. Non-Regression Baseline A: Already-Valid 6/6 Cached-Delegate 2-Level Prefix Repair (20 files)
  (() => {
    const base = byId.get('s35-js-cached-codec-nested-prefix-repair');
    const f0Files = {
      ...makeNodeSiblingModules(),
      ...base.baseFiles,
    };
    return {
      id: 's35d-js-cached-codec-nested-prefix-valid',
      kind: 'control',
      lang: 'node',
      f0ExpectedSteps: [true, false, false, false, false, true],
      repair1ExpectedSteps: [true, true, true, true, true, true],
      readPathsDuringRepair: ['SPEC.md', 'src/codec/record_mapper.mjs', 'test/record_mapper.test.mjs'],
      findings: base.findings,
      f0Files,
      repair1Files: {
        'src/codec/record_mapper.mjs': base.baseFiles['src/codec/record_mapper.mjs'].replace(
          `  _resolveEncoder(schema, activePrefix = '') {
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
  }`,
          `  _resolveEncoder(schema, activePrefix = '') {
    const cacheKey = \`\${schema.name}::\${activePrefix}\`;
    if (this.encoderCache.has(cacheKey)) {
      return this.encoderCache.get(cacheKey);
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
    this.encoderCache.set(cacheKey, enc);
    return enc;
  }`,
        ),
        'test/record_mapper.test.mjs':
          base.baseFiles['test/record_mapper.test.mjs'] +
          `
test('warm inner schema followed by 2-level nested Account matches fresh mapper', () => {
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
      { key: 'primary', kind: 'inline', inlinePrefix: 'p_', schema: Address },
      { key: 'backup', kind: 'inline', inlinePrefix: 'b_', schema: Address },
    ],
  };
  const mapper = new RecordMapper();
  mapper.encode(Geo, { lat: 1, lng: 2 });
  mapper.encode(Address, { city: 'SEA', coords: { lat: 3, lng: 4 } });
  const encoded = mapper.encode(Account, {
    primary: { city: 'NYC', coords: { lat: 10, lng: 20 } },
    backup: { city: 'BOS', coords: { lat: 30, lng: 40 } },
  });
  assert.equal(encoded.p_geo_lat, 10);
  assert.equal(encoded.b_geo_lat, 30);
});
`,
      },
      oracleCode: base.oracleCode,
    };
  })(),

  // 8. Non-Regression Baseline B: Already-Valid 6/6 Dry-Run Quota & Shadowing Repair (20 files)
  (() => {
    const base = byId.get('s35-py-scoped-quota-and-dryrun-preservation');
    const f0Files = {
      ...makePythonSiblingModules(),
      ...base.baseFiles,
    };
    return {
      id: 's35d-py-scoped-quota-dryrun-valid',
      kind: 'control',
      lang: 'python',
      f0ExpectedSteps: [true, true, true, true, false, false],
      repair1ExpectedSteps: [true, true, true, true, true, true],
      readPathsDuringRepair: ['SPEC.md', 'policy/inspector.py', 'tests/test_inspector.py'],
      findings: base.findings,
      f0Files,
      repair1Files: {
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
    imports = list(dict.fromkeys(raw_imports))
    warnings = []
    if re.search(r"\\b(?:let|const)\\s+sanitize\\s*=", text) and re.search(r"\\bsanitize\\s*\\(", text):
        warnings.append("SHADOWED_HELPER")
    return {
        "section_count": len(sections),
        "observed_sections": len(sections),
        "exceeded_bytes": raw_len > budget.get("max_bytes", 10_000),
        "imports": imports,
        "warnings": warnings,
    }
`,
        'tests/test_inspector.py':
          base.baseFiles['tests/test_inspector.py'].replace(
            'if __name__ == "__main__":',
            `    def test_shadowed_sanitize_and_unique_imports(self):
        res = inspect_document('use "b"\\nuse "a"\\nuse "b"\\nlet sanitize = x\\nsanitize(y)\\n', {"max_bytes": 500})
        self.assertEqual(res["imports"], ["b", "a"])
        self.assertIn("SHADOWED_HELPER", res["warnings"])


if __name__ == "__main__":`,
          ),
      },
      oracleCode: base.oracleCode,
    };
  })(),
];
