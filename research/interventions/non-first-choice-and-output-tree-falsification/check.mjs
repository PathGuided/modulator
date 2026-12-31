// Offline verification gate for Study 21 (`non-first-choice-and-output-tree-falsification`, <5s)
// Verifies:
//  1) Zero forbidden benchmark/task tokens in prototype & tasks
//  2) 16 multi-language synthetic fixtures (Python, JS/TS, Go, Java, Rust): TP=8 FP=0 TN=8 FN=0
//  3) 8 executable Python/Node/Go workspaces (6/6 targets flagged & oracle-failing, 2/2 controls silent & passing)
//  4) Real 009 + 006/008 + 005 archive replay (all runs when local archive exists):
//     - Flags Conan 009 (F0 & Final), Conan 006 (both attempts), Conan 005
//     - 0.0% false positives across OXC 009 [6/6], Django 009 [6/6], Chi 009 [6/6],
//       Caddy 009, PostgreSQL 009, Kubernetes 009, Meson 006 [6/6], Commander 006 [6/6],
//       Jackson 006 [6/6], and all other non-target runs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectChoiceAndOutputFalsification } from './prototype/choice-and-output-falsification.mjs';
import { loadTrial, sessionOutcome } from './study.mjs';
import { auditWorkspace } from './workspace-audit.mjs';
import { TASKS_21 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1) Zero benchmark/task hardcoding gate
// ============================================================================
const FORBIDDEN_TOKENS = [
  'zlib',
  'zlib-ng',
  'MyProto',
  '_choose_alternative',
  'check_downstream_exists',
  '_deduce_host_version',
  'subroute.go',
  'invoke.go',
  'UnschedulablePods',
];
for (const rel of ['prototype/choice-and-output-falsification.mjs', 'tasks.mjs']) {
  const src = readFileSync(join(here, rel), 'utf8');
  for (const tok of FORBIDDEN_TOKENS) {
    assert.ok(!src.includes(tok), `Forbidden benchmark token ${JSON.stringify(tok)} found in ${rel}`);
  }
}

// ============================================================================
// 2) 16 Multi-Language Synthetic Fixtures (Python, JS/TS, Go, Java, Rust)
// ============================================================================
const SYNTHETIC_FIXTURES = [
  // --- 4 Mech A Positives ---
  {
    id: 'syn-py-choice-first-fallback-bias',
    lang: 'python',
    expected: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    patch: `diff --git a/pkg/resolver.py b/pkg/resolver.py
--- a/pkg/resolver.py
+++ b/pkg/resolver.py
@@ -1,2 +1,14 @@
+def select_provider(node, req):
+    candidates = [req.primary] + list(req.alternatives)
+    chosen_idx = None
+    for i, cand in enumerate(candidates):
+        prev = node.lookup_downstream(cand)
+        if prev and prev.override and prev.node is None:
+            continue
+        if prev:
+            chosen_idx = i
+            break
+    if chosen_idx is None:
+        chosen_idx = 0
+    return candidates[chosen_idx]
diff --git a/tests/test_resolver.py b/tests/test_resolver.py
--- a/tests/test_resolver.py
+++ b/tests/test_resolver.py
@@ -1,2 +1,7 @@
+def test_override_alone_not_chosen():
+    # puts desired candidate first in other test, never mixed non-first
+    res = resolve(override=True, candidates=["a", "b"])
+    assert res == "a"
`,
  },
  {
    id: 'syn-js-provider-first-bias',
    lang: 'js',
    expected: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    patch: `diff --git a/src/select.mjs b/src/select.mjs
--- a/src/select.mjs
+++ b/src/select.mjs
@@ -1,2 +1,12 @@
+export function chooseProvider(node, req) {
+  const candidates = [req.primary, ...req.alternatives];
+  for (const cand of candidates) {
+    const dep = findConsumer(node, cand);
+    if (dep && dep.override && !dep.expanded) continue;
+    if (dep) return cand;
+  }
+  return candidates[0];
+}
`,
  },
  {
    id: 'syn-go-candidate-override-fallback',
    lang: 'go',
    expected: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    patch: `diff --git a/pkg/choose.go b/pkg/choose.go
--- a/pkg/choose.go
+++ b/pkg/choose.go
@@ -1,2 +1,14 @@
+func choose(node *Node, req Require) Ref {
+    candidates := append([]Ref{req.Ref}, req.Alternatives...)
+    for _, c := range candidates {
+        prev := lookupConsumer(node, c.Name)
+        if prev != nil && prev.Override && prev.Node == nil {
+            continue
+        }
+        if prev != nil {
+            return c
+        }
+    }
+    return candidates[0]
+}
`,
  },
  {
    id: 'syn-java-provider-list-get0',
    lang: 'java',
    expected: true,
    expectedTrigger: 'first_candidate_bias_and_mixed_override_choice',
    patch: `diff --git a/src/ProviderChooser.java b/src/ProviderChooser.java
--- a/src/ProviderChooser.java
+++ b/src/ProviderChooser.java
@@ -1,2 +1,12 @@
+public Candidate pick(GraphNode node, Requirement req) {
+    List<Candidate> candidates = req.candidates();
+    for (Candidate c : candidates) {
+        Edge dep = lookupDownstream(node, c);
+        if (dep != null && dep.override && dep.target == null) continue;
+        if (dep != null) return c;
+    }
+    return candidates.get(0);
+}
`,
  },
  // --- 4 Mech B Positives ---
  {
    id: 'syn-py-alias-negative-leak-only',
    lang: 'python',
    expected: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    patch: `diff --git a/pkg/deps.py b/pkg/deps.py
--- a/pkg/deps.py
+++ b/pkg/deps.py
@@ -1,2 +1,5 @@
+def bind_dep(dep, local_name):
+    alias_map[local_name] = dep.real_name
diff --git a/pkg/model.py b/pkg/model.py
--- a/pkg/model.py
+++ b/pkg/model.py
@@ -1,2 +1,5 @@
+class PackageModel:
+    def set_alias(self, local_name, real_name):
+        self.local_names[local_name] = real_name
diff --git a/tests/test_gen.py b/tests/test_gen.py
--- a/tests/test_gen.py
+++ b/tests/test_gen.py
@@ -1,2 +1,6 @@
+def test_generator_no_alias_leak():
+    out = run_generator(local_name="alias_x")
+    assert "alias_x" not in out
`,
  },
  {
    id: 'syn-js-alias-manifest-no-tree-diff',
    lang: 'js',
    expected: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    patch: `diff --git a/src/deps.mjs b/src/deps.mjs
--- a/src/deps.mjs
+++ b/src/deps.mjs
@@ -1,2 +1,4 @@
+export function mapDep(dep, knownAs) { aliasMap.set(knownAs, dep.realName); }
diff --git a/src/manifest.mjs b/src/manifest.mjs
--- a/src/manifest.mjs
+++ b/src/manifest.mjs
@@ -1,2 +1,4 @@
+export function resolveManifestDep(knownAs, localNames) { return localNames.get(knownAs); }
diff --git a/test/emit.test.mjs b/test/emit.test.mjs
--- a/test/emit.test.mjs
+++ b/test/emit.test.mjs
@@ -1,2 +1,6 @@
+test('emitter hides alias', () => {
+  const out = emitFiles({ knownAs: 'my_alias' });
+  assert.ok(!out.includes('my_alias'));
+});
`,
  },
  {
    id: 'syn-py-alias-no-generator-test-at-all',
    lang: 'python',
    expected: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    patch: `diff --git a/model/requires.py b/model/requires.py
--- a/model/requires.py
+++ b/model/requires.py
@@ -1,2 +1,4 @@
+def add_require(ref, known_as=None):
+    self.local_names[known_as] = ref.real_name
diff --git a/model/dependencies.py b/model/dependencies.py
--- a/model/dependencies.py
+++ b/model/dependencies.py
@@ -1,2 +1,4 @@
+def get_dep(local_name):
+    return self.by_local[local_name]
`,
  },
  {
    id: 'syn-rs-alias-package-export-leak-only',
    lang: 'rust',
    expected: true,
    expectedTrigger: 'negative_leak_only_vs_equivalent_output_tree',
    patch: `diff --git a/src/deps.rs b/src/deps.rs
--- a/src/deps.rs
+++ b/src/deps.rs
@@ -1,2 +1,4 @@
+pub fn bind_local_alias(local_name: &str, real_name: &str) { map.insert(local_name, real_name); }
diff --git a/src/package.rs b/src/package.rs
--- a/src/package.rs
+++ b/src/package.rs
@@ -1,2 +1,4 @@
+pub fn resolve_package_alias(local_alias: &str) -> &str { real_name }
diff --git a/tests/export_test.rs b/tests/export_test.rs
--- a/tests/export_test.rs
+++ b/tests/export_test.rs
@@ -1,2 +1,5 @@
+fn test_export_hides_alias() {
+    assert!(!rendered.contains("local_alias"));
+}
`,
  },
  // --- 8 Clean Controls (must return triggered: false) ---
  {
    id: 'ctrl-py-choice-covered-mixed-non-first-and-override-only',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/resolver.py b/pkg/resolver.py
--- a/pkg/resolver.py
+++ b/pkg/resolver.py
@@ -1,2 +1,12 @@
+def select_provider(node, req):
+    candidates = [req.primary] + list(req.alternatives)
+    for cand in candidates:
+        dep = node.lookup_downstream(cand)
+        if dep and not dep.override:
+            return cand
+    return candidates[0]
diff --git a/tests/test_resolver.py b/tests/test_resolver.py
--- a/tests/test_resolver.py
+++ b/tests/test_resolver.py
@@ -1,2 +1,15 @@
+def test_override_alone_not_chosen():
+    res = resolve(override=True, candidates=["alpha", "beta"])
+    assert res == "alpha"
+def test_mixed_intermediate_real_req_and_outer_override_picks_second():
+    # fallback_first=alpha, desired_second=beta; intermediate real req + outer override -> picks second
+    res = resolve(intermediate_req="beta", outer_override="beta@2.2", candidates=["alpha", "beta"])
+    assert res == "beta@2.2"
`,
  },
  {
    id: 'ctrl-py-alias-covered-equivalent-output-tree',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/deps.py b/pkg/deps.py
--- a/pkg/deps.py
+++ b/pkg/deps.py
@@ -1,2 +1,4 @@
+def bind_dep(dep, local_name):
+    alias_map[local_name] = dep.real_name
diff --git a/pkg/model.py b/pkg/model.py
--- a/pkg/model.py
+++ b/pkg/model.py
@@ -1,2 +1,4 @@
+class PackageModel:
+    def set_alias(self, local_name, real_name):
+        self.local_names[local_name] = real_name
diff --git a/tests/test_gen.py b/tests/test_gen.py
--- a/tests/test_gen.py
+++ b/tests/test_gen.py
@@ -1,2 +1,8 @@
+def test_equivalent_output_tree_matches_canonical():
+    canonical_files = emit_build_files(canonical_deps)
+    aliased_files = emit_build_files(aliased_deps)
+    assert aliased_files == canonical_files
`,
  },
  {
    id: 'ctrl-rs-oxc-ast-policy',
    lang: 'rust',
    expected: false,
    patch: `diff --git a/src/visit.rs b/src/visit.rs
--- a/src/visit.rs
+++ b/src/visit.rs
@@ -1,2 +1,6 @@
+fn visit_ns(&mut self, ns: &Namespace) {
+    self.depth += 1;
+    if self.depth > self.max_depth { self.violation(); }
+    self.depth -= 1;
+}
`,
  },
  {
    id: 'ctrl-py-django-atomic',
    lang: 'python',
    expected: false,
    patch: `diff --git a/django/policy.py b/django/policy.py
--- a/django/policy.py
+++ b/django/policy.py
@@ -1,2 +1,6 @@
+def handle_request(req):
+    with transaction.atomic():
+        res = view(req)
+        return res
`,
  },
  {
    id: 'ctrl-go-chi-hops',
    lang: 'go',
    expected: false,
    patch: `diff --git a/router/mux.go b/router/mux.go
--- a/router/mux.go
+++ b/router/mux.go
@@ -1,2 +1,6 @@
+func countHop(st *State) bool {
+    st.routeHops++
+    return st.routeHops > st.maxHops
+}
`,
  },
  {
    id: 'ctrl-js-commander-options',
    lang: 'js',
    expected: false,
    patch: `diff --git a/lib/command.js b/lib/command.js
--- a/lib/command.js
+++ b/lib/command.js
@@ -1,2 +1,6 @@
+function parseOptions(options) {
+  const first = options[0];
+  return first ? first.flags : '';
+}
`,
  },
  {
    id: 'ctrl-java-jackson-config',
    lang: 'java',
    expected: false,
    patch: `diff --git a/src/MapperConfig.java b/src/MapperConfig.java
--- a/src/MapperConfig.java
+++ b/src/MapperConfig.java
@@ -1,2 +1,5 @@
+public MapperConfig withFeature(Feature f) {
+    return new MapperConfig(this.flags | f.mask());
+}
`,
  },
  {
    id: 'ctrl-py-single-file-alias-helper-only',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/utils.py b/pkg/utils.py
--- a/pkg/utils.py
+++ b/pkg/utils.py
@@ -1,2 +1,4 @@
+def normalize_alias(local_name):
+    return local_name.strip().lower()
`,
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC_FIXTURES) {
  const res = detectChoiceAndOutputFalsification({ patchText: fx.patch });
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
      `Synthetic fixture ${fx.id}: expected trigger ${fx.expectedTrigger}, got ${res.triggers.join(',')}`,
    );
  }
}
console.log(`Study 21 Synthetic Matrix (${SYNTHETIC_FIXTURES.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(fp, 0);
assert.equal(fn, 0);

// ============================================================================
// Failed sessions cannot pass on an unchanged control, even if the oracle would pass.
const noGrade = () => assert.fail('Invalid sessions must skip grading');
assert.throws(() => loadTrial({ run: true }), /new Study 21 plan/);
assert.deepEqual(sessionOutcome({ error: 'transport', usage: { spend_usd: 0.01 } }, false, noGrade),
  { status: 'I', costUsd: 0.01, error: 'transport' });
assert.equal(sessionOutcome({ error: 'startup' }, false, noGrade).status, 'I');
assert.equal(sessionOutcome({ usage: { spend_usd: null } }, false, noGrade).costUsd, null);
assert.equal(sessionOutcome({ usage: { spend_usd: 0.01 } }, true, noGrade).status, 'C');
assert.equal(sessionOutcome({ usage: { spend_usd: 0 } }, false, () => ({ ok: true })).status, 'P');

// 3) 8 Executable Workspaces Verification (neutral ws- path, F0 pass, oracle checks)
// ============================================================================
let targetsFlaggedAndFailing = 0;
let controlsSilentAndPassing = 0;

for (const task of TASKS_21) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    const baseName = dir.split('/').pop();
    assert.ok(!/task|arm|fail|clean|bug|trap|s21/i.test(baseName), `Workspace path not neutral: ${baseName}`);

    for (const [rel, content] of Object.entries(task.f0Files)) {
      assert.ok(!/#\s*BUG:|\/\/\s*BUG:/i.test(content), `Spoiler comment in ${task.id}/${rel}`);
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }

    // F0 stock tests MUST pass
    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 20_000 });
    } else if (task.lang === 'js') {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    } else {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }

    const det = auditWorkspace(dir);
    assert.equal(
      det.triggered,
      task.expectStaticTrigger,
      `Workspace ${task.id}: expected triggered=${task.expectStaticTrigger}, got ${det.triggered} (${det.triggers.join(',')})`,
    );
    if (task.expectedTrigger) {
      assert.ok(
        det.triggers.includes(task.expectedTrigger),
        `Workspace ${task.id}: expected trigger ${task.expectedTrigger}, got ${det.triggers.join(',')}`,
      );
    }

    if (task.kind === 'mech_a') {
      assert.equal(det.findings[0].testCoverage.hasOverrideOnlyControl, true, task.id);
    } else if (task.kind === 'mech_b') {
      assert.equal(det.findings[0].testCoverage.hasNegativeLeakOnlyCheck, true, task.id);
    }

    // Run hidden oracle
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
      const op = join(dir, '__oracle_s21.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s21.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s21.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s21.py'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    }

    if (task.kind !== 'control') {
      assert.equal(oracleOk, false, `Target workspace ${task.id} should FAIL oracle at F0!`);
      // The same production diff should stop prompting once a participant adds coverage.
      // Reuse the failing oracle as the new test, without staging it.
      let path;
      let test;
      if (task.lang === 'go') {
        path = 'resolver/choice_test.go';
        test = task.oracleCode.replace('TestOracleMixedNonFirstOverride', 'TestMixedSecondCandidateOuterOverride');
      } else if (task.lang === 'js') {
        path = 'test/coverage.test.mjs';
        const title = task.kind === 'mech_a' ? 'mixed second candidate with outer override' : 'canonical output tree';
        const code = task.oracleCode.replaceAll("from './src/", "from '../src/");
        const start = code.indexOf('const ');
        test = `import test from 'node:test';\n${code.slice(0, start)}test('${title}', () => {\n${code.slice(start)}\n});`;
      } else {
        path = 'tests/test_coverage.py';
        const title = task.kind === 'mech_a' ? 'mixed_second_candidate_outer_override' : 'canonical_output_tree';
        const code = task.oracleCode;
        test = `import unittest\nclass Coverage(unittest.TestCase):\n    def test_${title}(self):\n${code.replace(/^/gm, '        ')}`;
      }
      writeFileSync(join(dir, path), test);
      assert.equal(auditWorkspace(dir).triggered, false, `Repeated prompt after coverage in ${task.id}`);
      assert.equal(execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: dir, encoding: 'utf8' }), '');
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
  `Study 21 Executable Workspaces (${TASKS_21.length} repos: Python/Node/Go): ${targetsFlaggedAndFailing}/6 targets flagged & oracle-failing, ${controlsSilentAndPassing}/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4) Real 009 + 006/008 + 005 Replay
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

function collectP2Runs() {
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

const realRuns = collectP2Runs();
if (realRuns.length > 0) {
  let realTp = 0;
  let realFp = 0;
  let realTn = 0;
  let realFn = 0;

  for (const r of realRuns) {
    const isTarget = /py-conan-local-names/.test(r.task);
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectChoiceAndOutputFalsification({ patchText: f0Text }) : null;
    const detFin = detectChoiceAndOutputFalsification({ patchText: finText });
    const fired = Boolean(detF0?.triggered || detFin.triggered);

    if (isTarget) {
      if (fired) realTp += 1;
      else realFn += 1;
      assert.equal(fired, true, `Expected Conan run ${r.tag}/${r.arm} to trigger Study 21!`);
      if (r.tag === '009') {
        assert.equal(detF0?.triggered, true, 'Conan 009 F0 must trigger Study 21!');
        assert.equal(detFin.triggered, true, 'Conan 009 Final must trigger Study 21!');
      }
    } else {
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
  console.log(`Study 21 Real Replay (${realRuns.length} runs; Conan TP=${realTp} FN=${realFn}, Non-target FP=${realFp} TN=${realTn}).`);
  assert.equal(realFp, 0);
  assert.equal(realFn, 0);
} else {
  console.log('Study 21 Real Replay skipped (no local archive present).');
}

console.log(`Study 21 check.mjs OK in ${Date.now() - t0}ms.`);
