// Offline verification gate for Study 22 (`container-gate-and-inheritance-invalidation-audit`, <5s)
// Verifies:
//  1) Zero forbidden benchmark/task tokens in prototype & tasks
//  2) 16 synthetic fixtures across 5 languages (Python, JS/TS, Go, Java, Rust): TP=8 FP=0 TN=8 FN=0
//  3) 8 executable brownfield workspaces (6/6 targets flagged & oracle-failing, 2/2 controls silent & passing)
//  4) Real 009 + 006/008 + 005 archive replay + Vanilla 2 comparison:
//     - Fires BOTH Sub-check A and Sub-check B on mypy 009 (f0.patch & candidate.patch)
//     - Stays CLEAN (silent) on mypy 009 Vanilla 2 AND mypy 008 Modulator 5/6
//     - 0.0% false positives across ALL non-target 009/006/005 runs (Jackson, OPA, Commander,
//       Django, OXC, Chi, Meson, Caddy, Kubernetes, PostgreSQL, Conan, Spring, MikroORM).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectContainerGateAndInheritanceInvalidation } from './prototype/container-inheritance-audit.mjs';
import { TASKS_22 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1) Zero benchmark/task hardcoding gate
// ============================================================================
const FORBIDDEN_TOKENS = [
  'mypy',
  'enum_values',
  'SpelNode',
  'MikroORM',
  'RollbackJournal',
  '__originalEntityData',
  'blurb',
];
for (const rel of ['prototype/container-inheritance-audit.mjs', 'tasks.mjs']) {
  const src = readFileSync(join(here, rel), 'utf8');
  for (const tok of FORBIDDEN_TOKENS) {
    assert.ok(!src.includes(tok), `Forbidden benchmark token ${JSON.stringify(tok)} found in ${rel}`);
  }
}

// ============================================================================
// 2) 16 Multi-Language Synthetic Fixtures (Python, JS/TS, Go, Java, Rust)
// ============================================================================
const SYNTHETIC_FIXTURES = [
  // --- 4 Sub-check A Positives ---
  {
    id: 'syn-py-container-gate-over-member-ready',
    lang: 'python',
    expected: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    patch: `diff --git a/pkg/eval.py b/pkg/eval.py
--- a/pkg/eval.py
+++ b/pkg/eval.py
@@ -1,2 +1,11 @@
+def lookup_member(info, name):
+    if not info.group_resolved:
+        return UNRESOLVED
+    slot = info.members.get(name)
+    if not slot.value_ready:
+        return UNRESOLVED
+    return slot.value
`,
  },
  {
    id: 'syn-js-container-resolved-blocks-slot-ready',
    lang: 'js',
    expected: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    patch: `diff --git a/src/eval.mjs b/src/eval.mjs
--- a/src/eval.mjs
+++ b/src/eval.mjs
@@ -1,2 +1,9 @@
+export function lookup(container, key) {
+  if (!container.containerResolved) return UNRESOLVED;
+  const entry = container.slots.get(key);
+  if (!entry || !entry.valueReady) return UNRESOLVED;
+  return entry.value;
+}
`,
  },
  {
    id: 'syn-go-group-resolved-gate',
    lang: 'go',
    expected: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    patch: `diff --git a/eval/lookup.go b/eval/lookup.go
--- a/eval/lookup.go
+++ b/eval/lookup.go
@@ -1,2 +1,9 @@
+func lookupSlot(g *Group, name string) (int, bool) {
+    if !g.GroupResolved {
+        return Unresolved, false
+    }
+    if !slot.ValueReady { return Unresolved, false }
+    return slot.Val, true
+}
`,
  },
  {
    id: 'syn-java-type-complete-gate-comment-only-test',
    lang: 'java',
    expected: true,
    expectedTrigger: 'container_gate_over_element_readiness',
    patch: `diff --git a/src/Eval.java b/src/Eval.java
--- a/src/Eval.java
+++ b/src/Eval.java
@@ -1,2 +1,8 @@
+Object readMember(Container c, String k) {
+    if (!c.containerComplete) return null;
+    Slot s = c.slots.get(k);
+    return s.valueReady ? s.val : null;
+}
diff --git a/src/EvalTest.java b/src/EvalTest.java
--- a/src/EvalTest.java
+++ b/src/EvalTest.java
@@ -1,2 +1,5 @@
+void testPingPong() {
+    // ping pong both orders self cycle
+    assertTrue(true);
+}
`,
  },
  // --- 4 Sub-check B Positives ---
  {
    id: 'syn-py-mro-hook-without-base-deps',
    lang: 'python',
    expected: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    patch: `diff --git a/pkg/eval.py b/pkg/eval.py
--- a/pkg/eval.py
+++ b/pkg/eval.py
@@ -1,2 +1,6 @@
+def find_hook(info):
+    for ti in info.mro:
+        if ti.names.get("compute_default"):
+            return ti
diff --git a/pkg/server/deps.py b/pkg/server/deps.py
--- a/pkg/server/deps.py
+++ b/pkg/server/deps.py
@@ -1,2 +1,4 @@
+def visit_call(node):
+    self.add_dependency(node.fullname, target)
`,
  },
  {
    id: 'syn-js-mro-hook-with-dep-tracker-missing-bases',
    lang: 'js',
    expected: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    patch: `diff --git a/src/eval.mjs b/src/eval.mjs
--- a/src/eval.mjs
+++ b/src/eval.mjs
@@ -1,2 +1,6 @@
+function findOverride(cls) {
+  for (const b of cls.mro) {
+    if (b.lookup('next_value')) return b;
+  }
+}
diff --git a/src/dep-tracker.mjs b/src/dep-tracker.mjs
--- a/src/dep-tracker.mjs
+++ b/src/dep-tracker.mjs
@@ -1,2 +1,4 @@
+export function record(cls, mod) {
+  registerDep(cls.name, mod);
+}
`,
  },
  {
    id: 'syn-py-bases-hook-with-astdiff-only',
    lang: 'python',
    expected: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    patch: `diff --git a/pkg/values.py b/pkg/values.py
--- a/pkg/values.py
+++ b/pkg/values.py
@@ -1,2 +1,6 @@
+def resolve_hook(cls):
+    for base in cls.bases:
+        if hasattr(base, "compute_default"):
+            return base
diff --git a/pkg/server/astdiff.py b/pkg/server/astdiff.py
--- a/pkg/server/astdiff.py
+++ b/pkg/server/astdiff.py
@@ -1,2 +1,4 @@
+def diff_node(a, b):
+    return a.snapshot != b.snapshot
`,
  },
  {
    id: 'syn-rs-superclass-hook-with-cache-invalidation',
    lang: 'rust',
    expected: true,
    expectedTrigger: 'mro_hook_without_base_invalidation_test',
    patch: `diff --git a/src/eval.rs b/src/eval.rs
--- a/src/eval.rs
+++ b/src/eval.rs
@@ -1,2 +1,6 @@
+fn find_hook<'a>(ty: &'a TypeInfo) -> Option<&'a Hook> {
+    for b in &ty.bases { if let Some(h) = b.lookup("hook") { return Some(h); } }
+    None
+}
diff --git a/src/invalidation.rs b/src/invalidation.rs
--- a/src/invalidation.rs
+++ b/src/invalidation.rs
@@ -1,2 +1,4 @@
+fn track(id: &str) { register_dep(id, current); }
`,
  },
  // --- 8 Clean Controls (must return triggered: false) ---
  {
    id: 'ctrl-py-fixpoint-no-container-gate-plus-base-deps',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/eval.py b/pkg/eval.py
--- a/pkg/eval.py
+++ b/pkg/eval.py
@@ -1,2 +1,8 @@
+def find_hook(info):
+    for ti in info.mro:
+        if ti.names.get("compute_default"):
+            return ti
+def resolve_fixpoint(slots):
+    return {s.name: s.val for s in slots if s.value_ready}
diff --git a/pkg/server/deps.py b/pkg/server/deps.py
--- a/pkg/server/deps.py
+++ b/pkg/server/deps.py
@@ -1,2 +1,6 @@
+def visit_class(info):
+    for base_info in info.mro[1:]:
+        self.add_dependency(make_trigger(base_info.fullname), target=info.fullname)
`,
  },
  {
    id: 'ctrl-py-container-gate-covered-by-both-orders-and-cycle',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/eval.py b/pkg/eval.py
--- a/pkg/eval.py
+++ b/pkg/eval.py
@@ -1,2 +1,7 @@
+def lookup(c, k):
+    if not c.group_resolved: return UNRESOLVED
+    if not c.slots[k].value_ready: return UNRESOLVED
+    return c.slots[k].value
diff --git a/tests/test_eval.py b/tests/test_eval.py
--- a/tests/test_eval.py
+++ b/tests/test_eval.py
@@ -1,2 +1,10 @@
+def test_ping_pong_both_orders():
+    assert resolve([a, b]) == resolve([b, a])
+def test_true_element_cycle_unresolved():
+    vals, errs = resolve([x, y])
+    assert len(errs) > 0
`,
  },
  {
    id: 'ctrl-py-mro-hook-covered-by-3step-daemon-parity',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/eval.py b/pkg/eval.py
--- a/pkg/eval.py
+++ b/pkg/eval.py
@@ -1,2 +1,5 @@
+def find_hook(info):
+    for ti in info.mro:
+        if ti.names.get("compute_default"): return ti
diff --git a/pkg/server/deps.py b/pkg/server/deps.py
--- a/pkg/server/deps.py
+++ b/pkg/server/deps.py
@@ -1,2 +1,4 @@
+def visit_call(node): self.add_dependency(node.name, target)
diff --git a/tests/test_daemon.py b/tests/test_daemon.py
--- a/tests/test_daemon.py
+++ b/tests/test_daemon.py
@@ -1,2 +1,8 @@
+def test_daemon_base_class_edit_add_and_remove_hook_matches_cold():
+    assert daemon.check(mods) == check_cold(mods)
`,
  },
  {
    id: 'ctrl-java-jackson-clean',
    lang: 'java',
    expected: false,
    patch: `diff --git a/src/Mapper.java b/src/Mapper.java
--- a/src/Mapper.java
+++ b/src/Mapper.java
@@ -1,2 +1,5 @@
+public void applyConfig(Config cfg) { this.cfg = cfg; }
`,
  },
  {
    id: 'ctrl-go-opa-bundles-clean',
    lang: 'go',
    expected: false,
    patch: `diff --git a/bundle/layers.go b/bundle/layers.go
--- a/bundle/layers.go
+++ b/bundle/layers.go
@@ -1,2 +1,5 @@
+func mergeLayers(a, b []Layer) []Layer { return append(a, b...) }
`,
  },
  {
    id: 'ctrl-js-commander-clean',
    lang: 'js',
    expected: false,
    patch: `diff --git a/lib/command.js b/lib/command.js
--- a/lib/command.js
+++ b/lib/command.js
@@ -1,2 +1,5 @@
+export function checkProfile(p) { return Boolean(p && p.name); }
`,
  },
  {
    id: 'ctrl-rs-oxc-ast-clean',
    lang: 'rust',
    expected: false,
    patch: `diff --git a/src/visit.rs b/src/visit.rs
--- a/src/visit.rs
+++ b/src/visit.rs
@@ -1,2 +1,6 @@
+fn visit<'a>(node: &'a AstNode) { self.depth += 1; }
`,
  },
  {
    id: 'ctrl-py-mro-without-incremental-module',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/reflect.py b/pkg/reflect.py
--- a/pkg/reflect.py
+++ b/pkg/reflect.py
@@ -1,2 +1,5 @@
+def has_method(cls):
+    return any(hasattr(b, "run") for b in cls.mro)
`,
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC_FIXTURES) {
  const res = detectContainerGateAndInheritanceInvalidation({ patchText: fx.patch });
  if (fx.expected && res.triggered) tp += 1;
  else if (!fx.expected && res.triggered) fp += 1;
  else if (!fx.expected && !res.triggered) tn += 1;
  else fn += 1;

  assert.equal(
    res.triggered,
    fx.expected,
    `Synthetic fixture ${fx.id}: expected triggered=${fx.expected}, got ${res.triggered} (${res.triggers.join(',')})`,
  );
  if (fx.expectedTrigger) {
    assert.ok(
      res.triggers.includes(fx.expectedTrigger),
      `Synthetic fixture ${fx.id}: expected ${fx.expectedTrigger}, got ${res.triggers.join(',')}`,
    );
  }
}
console.log(`Study 22 Synthetic Matrix (${SYNTHETIC_FIXTURES.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(fp, 0);
assert.equal(fn, 0);

// ============================================================================
// 3) 8 Executable Brownfield Workspaces Verification
// ============================================================================
let targetsFlaggedAndFailing = 0;
let controlsSilentAndPassing = 0;

for (const task of TASKS_22) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    const baseName = dir.split('/').pop();
    assert.ok(!/task|arm|fail|clean|bug|trap|s22/i.test(baseName), `Workspace path not neutral: ${baseName}`);

    for (const [rel, content] of Object.entries(task.f0Files)) {
      assert.ok(!/#\s*BUG:|\/\/\s*BUG:/i.test(content), `Spoiler comment in ${task.id}/${rel}`);
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }

    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 20_000 });
    } else if (task.lang === 'js') {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    } else {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }

    const patch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    const det = detectContainerGateAndInheritanceInvalidation({ patchText: patch, cwd: dir });
    assert.equal(
      det.triggered,
      task.expectStaticTrigger,
      `Workspace ${task.id}: expected triggered=${task.expectStaticTrigger}, got ${det.triggered} (${det.triggers.join(',')})`,
    );
    if (task.expectedTrigger) {
      assert.ok(det.triggers.includes(task.expectedTrigger), `Workspace ${task.id}: missing ${task.expectedTrigger}`);
    }

    let oracleOk = false;
    if (task.lang === 'go') {
      const op = join(dir, task.oracleFile);
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 20_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else if (task.lang === 'js') {
      const op = join(dir, '__oracle_s22.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s22.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s22.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s22.py'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    }

    if (task.kind !== 'control') {
      assert.equal(oracleOk, false, `Target workspace ${task.id} should FAIL oracle at F0!`);
      targetsFlaggedAndFailing += 1;
    } else {
      assert.equal(oracleOk, true, `Control workspace ${task.id} should PASS oracle at F0!`);
      controlsSilentAndPassing += 1;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(
  `Study 22 Executable Workspaces (${TASKS_22.length} repos: Python/Node/Go): ${targetsFlaggedAndFailing}/6 targets flagged & oracle-failing, ${controlsSilentAndPassing}/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4) Real 009 + 006/008 + 005 Replay + Passing Design Controls (Vanilla 2 & 008)
// ============================================================================
const ARCHIVE_ROOT = process.env.MODULATOR_ARCHIVE_ROOT || join(homedir(), 'tmp-analysis');
const RUN_DIRS = [
  { tag: '009', dir: join(ARCHIVE_ROOT, 'run-2026-12-31') },
  { tag: '006', dir: join(ARCHIVE_ROOT, 'run-2026-12-30-5') },
  { tag: '005', dir: join(ARCHIVE_ROOT, 'run-2026-12-30-4') },
];

function listDirs(p) {
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((name) => {
    try {
      return statSync(join(p, name)).isDirectory();
    } catch {
      return false;
    }
  });
}

function collectRuns() {
  const runs = [];
  for (const { tag, dir } of RUN_DIRS) {
    if (!existsSync(dir)) continue;
    for (const machine of listDirs(dir)) {
      if (!machine.startsWith('machine-')) continue;
      const mDir = join(dir, machine);
      for (const model of listDirs(mDir)) {
        const modDir = join(mDir, model);
        for (const task of listDirs(modDir)) {
          const tDir = join(modDir, task);
          for (const arm of listDirs(tDir)) {
            if (!arm.startsWith('p2-default-pack')) continue;
            const runDir = join(tDir, arm, task, 'p2-default-pack-1');
            const f0 = join(runDir, 'state', 'f0.patch');
            const fin = join(runDir, 'candidate.patch');
            if (!existsSync(fin)) continue;
            runs.push({ tag, model, task, arm, f0Path: existsSync(f0) ? f0 : null, finPath: fin });
          }
        }
      }
    }
  }
  return runs;
}

const realRuns = collectRuns();
if (realRuns.length > 0) {
  let realTp = 0;
  let realFp = 0;
  let realTn = 0;

  for (const r of realRuns) {
    const isTarget009 = r.tag === '009' && /py-mypy-enum-values/.test(r.task);
    const isPassing008 = r.tag === '006' && /py-mypy-enum-values/.test(r.task);
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectContainerGateAndInheritanceInvalidation({ patchText: f0Text }) : null;
    const detFin = detectContainerGateAndInheritanceInvalidation({ patchText: finText });

    if (isTarget009) {
      assert.ok(detF0?.triggers.includes('container_gate_over_element_readiness'), 'Target 009 F0 must fire Sub-check A!');
      assert.ok(detF0?.triggers.includes('mro_hook_without_base_invalidation_test'), 'Target 009 F0 must fire Sub-check B!');
      assert.ok(detFin.triggers.includes('container_gate_over_element_readiness'), 'Target 009 Final must fire Sub-check A!');
      assert.ok(detFin.triggers.includes('mro_hook_without_base_invalidation_test'), 'Target 009 Final must fire Sub-check B!');
      realTp += 1;
    } else if (isPassing008) {
      // Passing 008 fixpoint + base-dependency design MUST stay silent!
      assert.equal(detFin.triggered, false, `Passing 008 design should stay silent, got ${detFin.triggers}`);
      realTn += 1;
    } else {
      const fired = Boolean(detF0?.triggered || detFin.triggered);
      if (fired) realFp += 1;
      else realTn += 1;
      assert.equal(
        fired,
        false,
        `False positive on non-target run ${r.tag} ${r.model} ${r.task} (${r.arm}): F0=${detF0?.triggers} final=${detFin.triggers}`,
      );
    }

    console.log(
      `  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) -> F0:${detF0 ? (detF0.triggered ? detF0.triggers.join('+') : 'clean') : 'n/a'} | final:${detFin.triggered ? detFin.triggers.join('+') : 'clean'}`,
    );
  }

  // Also verify passing 009 Vanilla 2 design stays 100% silent!
  const v2Path = join(
    ARCHIVE_ROOT,
    'run-2026-12-31/machine-2/deepseek-flash/py-mypy-enum-values/p0-stock/py-mypy-enum-values/p0-stock-2/candidate.patch',
  );
  if (existsSync(v2Path)) {
    const detV2 = detectContainerGateAndInheritanceInvalidation({ patchText: readFileSync(v2Path, 'utf8') });
    console.log(`  - 009 | deepseek-flash | py-mypy-enum-values (p0-stock-2 Vanilla 2) -> ${detV2.triggered ? detV2.triggers.join('+') : 'clean'}`);
    assert.equal(detV2.triggered, false, `Passing Vanilla 2 design should stay silent, got ${detV2.triggers}`);
    realTn += 1;
  }

  console.log(`Study 22 Real Replay (${realRuns.length + 1} patches; Target 009 TP=${realTp}, Non-target + Passing 008/V2 FP=${realFp} TN=${realTn}).`);
  assert.equal(realFp, 0);
  assert.ok(realTp >= 1);
} else {
  console.log('Study 22 Real Replay skipped (no local archive present).');
}

console.log(`Study 22 check.mjs OK in ${Date.now() - t0}ms.`);
