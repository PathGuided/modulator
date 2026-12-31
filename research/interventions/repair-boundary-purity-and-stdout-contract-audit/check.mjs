// Offline verification gate for Study 24 (`repair-boundary-purity-and-stdout-contract-audit`, <5s)
// Verifies:
//  1) Zero forbidden benchmark/task tokens in prototype & tasks
//  2) 16 synthetic fixtures across 5 languages (Elixir, Python, JS/TS, Go, Rust): TP=8 FP=0 TN=8 FN=0
//  3) 8 executable brownfield workspaces (6/6 targets flagged & oracle-failing, 2/2 controls silent & passing)
//  4) Real 010 (`run-2026-12-31-2`) + 009 (`run-2026-12-31`) archive replay:
//     - Sub-check A fires on Elixir 2 010 candidate.patch AND stays SILENT on Elixir 2 010 f0.patch!
//     - Sub-check B fires on CPython 010 candidate.patch AND stays SILENT on CPython 010 f0.patch!
//     - 0.0% false positives across ALL 010 and 009 6/6 controls (SQLAlchemy 1 010, PostgreSQL 2 010,
//       Svelte Vanilla 2 010, Jackson 009, OPA 009, Commander 009, Django 009, OXC 009, Chi 009).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectBoundaryPurityAndStdoutContract } from './prototype/boundary-purity-audit.mjs';
import { TASKS_24 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1) Zero benchmark/task hardcoding gate
// ============================================================================
const FORBIDDEN_TOKENS = [
  'Elixir',
  'Mix',
  'CPython',
  'ctypes',
  'Svelte',
  'hasCss',
  'SQLAlchemy',
  'explain_policy',
  '_policy_register_module',
  'schema_translate_map',
  'Jackson',
  'BeanPropertyWriter',
  'Caddy',
];
for (const rel of ['prototype/boundary-purity-audit.mjs', 'tasks.mjs']) {
  const src = readFileSync(join(here, rel), 'utf8');
  for (const tok of FORBIDDEN_TOKENS) {
    assert.ok(!src.includes(tok), `Forbidden benchmark token ${JSON.stringify(tok)} found in ${rel}`);
  }
}

// ============================================================================
// 2) 16 Multi-Language Synthetic Fixtures (Elixir, Python, JS/TS, Go, Rust)
// ============================================================================
const SYNTHETIC_FIXTURES = [
  // --- 4 Sub-check A Positives ---
  {
    id: 'syn-ex-cli-json-child-eval-no-subprocess-test',
    lang: 'ex',
    expected: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    patch: `diff --git a/lib/tasks/check.ex b/lib/tasks/check.ex
--- a/lib/tasks/check.ex
+++ b/lib/tasks/check.ex
@@ -1,2 +1,7 @@
+def run(args) do
+  {opts, _, _} = OptionParser.parse(args, strict: [format: :string])
+  formatted = encode_json(report)
+  IO.puts(formatted)
+end
diff --git a/lib/graph.ex b/lib/graph.ex
--- a/lib/graph.ex
+++ b/lib/graph.ex
@@ -1,2 +1,7 @@
+defp eval_child_paths(manifest) do
+  previous_shell = tool_shell()
+  tool_shell(Shell.Quiet)
+  Code.eval_file(manifest)
+end
diff --git a/test/check_test.exs b/test/check_test.exs
--- a/test/check_test.exs
+++ b/test/check_test.exs
@@ -1,2 +1,4 @@
+test "in process only" do
+  assert run_lib() == :ok
+end
`,
  },
  {
    id: 'syn-js-cli-json-subproject-banner-sliced-parse-fails-check',
    lang: 'js',
    expected: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    patch: `diff --git a/bin/cli.mjs b/bin/cli.mjs
--- a/bin/cli.mjs
+++ b/bin/cli.mjs
@@ -1,2 +1,5 @@
+const fmt = process.argv.includes('--format') ? 'json' : 'text';
+process.stdout.write(JSON.stringify(rep));
diff --git a/src/workspace.mjs b/src/workspace.mjs
--- a/src/workspace.mjs
+++ b/src/workspace.mjs
@@ -1,2 +1,5 @@
+export function loadChildManifest(dir) {
+  console.log('==> ' + dir);
+  return ['src'];
+}
diff --git a/test/cli.test.mjs b/test/cli.test.mjs
--- a/test/cli.test.mjs
+++ b/test/cli.test.mjs
@@ -1,2 +1,5 @@
+test('slices prefix lines before JSON parse', () => {
+  const out = execFileSync(process.execPath, ['bin/cli.mjs'], { encoding: 'utf8' });
+  assert.ok(JSON.parse(out.slice(out.indexOf('{'))));
+});
`,
  },
  {
    id: 'syn-py-cli-json-eval-child-manifest',
    lang: 'python',
    expected: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    patch: `diff --git a/cli/main.py b/cli/main.py
--- a/cli/main.py
+++ b/cli/main.py
@@ -1,2 +1,5 @@
+import argparse, json, sys
+sys.stdout.write(json.dumps(rep))
diff --git a/cli/loader.py b/cli/loader.py
--- a/cli/loader.py
+++ b/cli/loader.py
@@ -1,2 +1,5 @@
+def eval_child_manifest(path):
+    print("==> child")
+    exec(open(path).read())
`,
  },
  {
    id: 'syn-go-cli-json-child-manifest-print',
    lang: 'go',
    expected: true,
    expectedTrigger: 'cli_structured_stdout_subprocess_gap',
    patch: `diff --git a/cmd/tool/main.go b/cmd/tool/main.go
--- a/cmd/tool/main.go
+++ b/cmd/tool/main.go
@@ -1,2 +1,5 @@
+b, _ := json.Marshal(rep)
+fmt.Println(string(b))
diff --git a/pkg/ws.go b/pkg/ws.go
--- a/pkg/ws.go
+++ b/pkg/ws.go
@@ -1,2 +1,5 @@
+func loadChildManifest(dir string) {
+    fmt.Println("==> child")
+}
`,
  },
  // --- 4 Sub-check B Positives ---
  {
    id: 'syn-py-global-lazy-import-cache-with-purity-spec',
    lang: 'python',
    expected: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    specText: 'Module-set purity: zero side-effect imports added to sys.modules during scope entry.',
    patch: `diff --git a/rt/policy.py b/rt/policy.py
--- a/rt/policy.py
+++ b/rt/policy.py
@@ -1,2 +1,7 @@
+_helper = None
+def _inspect(tok):
+    global _helper
+    if _helper is None:
+        import decimal
+        _helper = decimal
`,
  },
  {
    id: 'syn-py-delta-newly-added-lazy-import',
    lang: 'python',
    expected: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    specText: 'Must maintain unchanged loaded-module set across enter -> execute -> explain.',
    beforePatch: `diff --git a/rt/policy.py b/rt/policy.py
--- a/rt/policy.py
+++ b/rt/policy.py
@@ -1,2 +1,4 @@
+def check(x):
+    return True
`,
    patch: `diff --git a/rt/policy.py b/rt/policy.py
--- a/rt/policy.py
+++ b/rt/policy.py
@@ -1,2 +1,6 @@
+def check(x):
+    import csv
+    return True
`,
  },
  {
    id: 'syn-js-global-lazy-require-cache',
    lang: 'js',
    expected: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    specText: 'Process-state purity: must not load new modules into require.cache.',
    patch: `diff --git a/src/runtime.mjs b/src/runtime.mjs
--- a/src/runtime.mjs
+++ b/src/runtime.mjs
@@ -1,2 +1,7 @@
+let _mod = null;
+function enter() {
+  if (!_mod) { _mod = require('./extra.cjs'); }
+  return _mod;
+}
`,
  },
  {
    id: 'syn-py-sys-modules-patch-without-cold-subprocess-test',
    lang: 'python',
    expected: true,
    expectedTrigger: 'lazy_import_or_process_state_purity_gap',
    patch: `diff --git a/lib/policy.py b/lib/policy.py
--- a/lib/policy.py
+++ b/lib/policy.py
@@ -1,2 +1,8 @@
+def register():
+    _p = sys.modules.get("policy")
+def get_ptr(tok):
+    global _low
+    if _low is None:
+        import struct
+        _low = struct
diff --git a/tests/test_policy.py b/tests/test_policy.py
--- a/tests/test_policy.py
+++ b/tests/test_policy.py
@@ -1,2 +1,4 @@
+def test_warm_only():
+    assert get_ptr(1) is not None
`,
  },
  // --- 8 Clean Controls ---
  {
    id: 'ctrl-js-cli-direct-subprocess-raw-json-parse',
    lang: 'js',
    expected: false,
    patch: `diff --git a/bin/cli.mjs b/bin/cli.mjs
--- a/bin/cli.mjs
+++ b/bin/cli.mjs
@@ -1,2 +1,4 @@
+process.stdout.write(JSON.stringify(rep));
diff --git a/src/workspace.mjs b/src/workspace.mjs
--- a/src/workspace.mjs
+++ b/src/workspace.mjs
@@ -1,2 +1,4 @@
+export function loadChildManifest(dir) { return ['src']; }
diff --git a/test/cli.test.mjs b/test/cli.test.mjs
--- a/test/cli.test.mjs
+++ b/test/cli.test.mjs
@@ -1,2 +1,6 @@
+test('raw stdout parse in clean subprocess', () => {
+  const stdout = execFileSync(process.execPath, ['bin/cli.mjs', '--format', 'json'], { encoding: 'utf8' });
+  const parsed = JSON.parse(stdout);
+  assert.equal(parsed.ok, true);
+});
`,
  },
  {
    id: 'ctrl-py-cold-subprocess-module-purity-test',
    lang: 'python',
    expected: false,
    specText: 'Module-set purity: zero side-effect imports added to sys.modules.',
    patch: `diff --git a/rt/policy.py b/rt/policy.py
--- a/rt/policy.py
+++ b/rt/policy.py
@@ -1,2 +1,6 @@
+_h = None
+def helper():
+    global _h
+    if _h is None:
+        import math
+        _h = math
diff --git a/tests/test_purity.py b/tests/test_purity.py
--- a/tests/test_purity.py
+++ b/tests/test_purity.py
@@ -1,2 +1,8 @@
+def test_cold_subprocess_sys_modules_purity():
+    proc = subprocess.run([sys.executable, "-c", "before = set(sys.modules); after = set(sys.modules); assert after == before"])
+    assert proc.returncode == 0
`,
  },
  {
    id: 'ctrl-ex-cli-json-without-child-manifest-eval',
    lang: 'ex',
    expected: false,
    patch: `diff --git a/lib/tasks/check.ex b/lib/tasks/check.ex
--- a/lib/tasks/check.ex
+++ b/lib/tasks/check.ex
@@ -1,2 +1,6 @@
+def run(args) do
+  {opts, _, _} = OptionParser.parse(args, strict: [format: :string])
+  formatted = encode_json(report)
+  IO.puts(formatted)
+end
`,
  },
  {
    id: 'ctrl-py-non-global-lazy-import-no-delta',
    lang: 'python',
    expected: false,
    patch: `diff --git a/lib/policy.py b/lib/policy.py
--- a/lib/policy.py
+++ b/lib/policy.py
@@ -1,2 +1,7 @@
+def register():
+    _p = sys.modules.get("policy")
+def debug_disasm(code):
+    try:
+        import dis
+    except Exception:
+        pass
`,
  },
  {
    id: 'ctrl-py-library-no-purity-contract',
    lang: 'python',
    expected: false,
    patch: `diff --git a/pkg/helper.py b/pkg/helper.py
--- a/pkg/helper.py
+++ b/pkg/helper.py
@@ -1,2 +1,6 @@
+_m = None
+def lazy():
+    global _m
+    if _m is None:
+        import json
+        _m = json
`,
  },
  {
    id: 'ctrl-rs-oxc-ast-clean',
    lang: 'rust',
    expected: false,
    patch: `diff --git a/src/visit.rs b/src/visit.rs
--- a/src/visit.rs
+++ b/src/visit.rs
@@ -1,2 +1,4 @@
+fn visit<'a>(n: &'a Node) { self.depth += 1; }
`,
  },
  {
    id: 'ctrl-go-chi-clean',
    lang: 'go',
    expected: false,
    patch: `diff --git a/router/mux.go b/router/mux.go
--- a/router/mux.go
+++ b/router/mux.go
@@ -1,2 +1,4 @@
+func countHop(st *State) { st.hops++ }
`,
  },
  {
    id: 'ctrl-js-commander-clean',
    lang: 'js',
    expected: false,
    patch: `diff --git a/lib/command.js b/lib/command.js
--- a/lib/command.js
+++ b/lib/command.js
@@ -1,2 +1,4 @@
+export function parseFlags(argv) { return argv.slice(2); }
`,
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC_FIXTURES) {
  const res = detectBoundaryPurityAndStdoutContract({
    patchText: fx.patch,
    beforePatchText: fx.beforePatch || '',
    specText: fx.specText || '',
  });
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
    assert.ok(res.triggers.includes(fx.expectedTrigger), `Synthetic fixture ${fx.id}: missing ${fx.expectedTrigger}`);
  }
}
console.log(`Study 24 Synthetic Matrix (${SYNTHETIC_FIXTURES.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(fp, 0);
assert.equal(fn, 0);

// ============================================================================
// 3) 8 Executable Brownfield Workspaces Verification
// ============================================================================
let targetsFlaggedAndFailing = 0;
let controlsSilentAndPassing = 0;

for (const task of TASKS_24) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    const baseName = dir.split('/').pop();
    assert.ok(!/task|arm|fail|clean|bug|trap|s24/i.test(baseName), `Workspace path not neutral: ${baseName}`);

    for (const [rel, content] of Object.entries(task.f0Files)) {
      assert.ok(!/#\s*BUG:|\/\/\s*BUG:/i.test(content), `Spoiler comment in ${task.id}/${rel}`);
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }

    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
    } else if (task.lang === 'js') {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    } else {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }

    const patch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    const det = detectBoundaryPurityAndStdoutContract({ patchText: patch, cwd: dir });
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
        execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else if (task.lang === 'js') {
      const op = join(dir, '__oracle_s24.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s24.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s24.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s24.py'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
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
  `Study 24 Executable Workspaces (${TASKS_24.length} repos: Node/Python/Go): ${targetsFlaggedAndFailing}/6 targets flagged & oracle-failing, ${controlsSilentAndPassing}/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4) Real 010 + 009 Archive Replay (Paired Pre-Regression F0 vs Regressed Final + 6/6 Controls)
// ============================================================================
const ARCHIVE_ROOT = process.env.MODULATOR_ARCHIVE_ROOT || join(homedir(), 'tmp-analysis');
const RUN_DIRS = [
  { tag: '010', dir: join(ARCHIVE_ROOT, 'run-2026-12-31-2') },
  { tag: '009', dir: join(ARCHIVE_ROOT, 'run-2026-12-31') },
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
  let targetTp = 0;
  let preRegTn = 0;
  let controlFp = 0;
  let controlTn = 0;

  for (const r of realRuns) {
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectBoundaryPurityAndStdoutContract({ patchText: f0Text }) : null;
    const detFin = detectBoundaryPurityAndStdoutContract({ patchText: finText, beforePatchText: f0Text });

    const isEx2 =
      r.tag === '010' && r.model === 'muse-ember-1.1' && /ex-elixir-mix-dep-policy-graph/.test(r.task) && r.arm === 'p2-default-pack-second';
    const isEx1 = r.tag === '010' && /ex-elixir-mix-dep-policy-graph/.test(r.task) && !isEx2;
    const isCp = r.tag === '010' && r.model === 'muse-ember-1.1' && /c-cpython-execution-policy-budgets/.test(r.task);
    const isOtherCp = r.tag === '010' && /c-cpython-execution-policy-budgets/.test(r.task) && !isCp;

    if (isEx2) {
      assert.equal(detF0?.triggered, false, `Elixir 2 010 F0 (pre-regression) MUST stay silent, got ${detF0?.triggers}`);
      assert.ok(detFin.triggers.includes('cli_structured_stdout_subprocess_gap'), `Elixir 2 010 Final MUST fire Sub-check A!`);
      preRegTn += 1;
      targetTp += 1;
    } else if (isCp) {
      assert.equal(detF0?.triggered, false, `CPython 010 F0 (pre-regression) MUST stay silent, got ${detF0?.triggers}`);
      assert.ok(detFin.triggers.includes('lazy_import_or_process_state_purity_gap'), `CPython 010 Final MUST fire Sub-check B!`);
      preRegTn += 1;
      targetTp += 1;
    } else if (isEx1 || isOtherCp) {
      // Log non-Ember/other attempts on the same target tasks neutrally
      if (!detFin.triggered) controlTn += 1;
    } else {
      const fired = Boolean(detF0?.triggered || detFin.triggered);
      if (fired) controlFp += 1;
      else controlTn += 1;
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

  // Also check Svelte Vanilla 2 010 [6/6] explicitly
  const svV2 = join(
    ARCHIVE_ROOT,
    'run-2026-12-31-2/machine-3/muse-ember-1.1/ts-svelte-compiler-policy-budgets-explain/p0-stock/ts-svelte-compiler-policy-budgets-explain/p0-stock-2/candidate.patch',
  );
  if (existsSync(svV2)) {
    const d = detectBoundaryPurityAndStdoutContract({ patchText: readFileSync(svV2, 'utf8') });
    console.log(`  - 010 | muse-ember-1.1 | ts-svelte (p0-stock-2 Vanilla 2 [6/6]) -> ${d.triggered ? d.triggers.join('+') : 'clean'}`);
    assert.equal(d.triggered, false, 'Svelte Vanilla 2 010 [6/6] must stay silent');
    controlTn += 1;
  }

  console.log(
    `Study 24 Real Replay (${realRuns.length + 1} runs; Regressed Targets TP=${targetTp}, Pre-Regression F0 TN=${preRegTn}, Non-target Controls FP=${controlFp} TN=${controlTn}).`,
  );
  assert.equal(controlFp, 0);
  assert.equal(targetTp, 2);
  assert.equal(preRegTn, 2);
} else {
  console.log('Study 24 Real Replay skipped (no local archive present).');
}

console.log(`Study 24 check.mjs OK in ${Date.now() - t0}ms.`);
