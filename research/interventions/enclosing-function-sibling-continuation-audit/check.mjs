// Offline verification gate for Study 20 (`enclosing-function-sibling-continuation-audit`, <5s)
// Verifies:
//  1) Zero forbidden benchmark/task tokens in prototype & tasks
//  2) 14 multi-language synthetic fixtures (Go, JS/TS, Python, Java, Rust): TP/FP/TN/FN precision=100%
//  3) 8 executable Go/Node/Python workspaces: neutral ws- paths, F0 stock tests pass,
//     6/6 targets fail oracle & trigger detector via `cwd` enclosing-function context,
//     2/2 controls pass oracle & stay 100% silent
//  4) Crucial real 009 + 006/008 + 005 replay (33 runs when local tmp-analysis exists):
//     - Flags Caddy 009 & Caddy 006-2 EVEN WHEN secondary invoke file is stripped!
//     - Flags Caddy 006-1
//     - 0/30 (0.0%) false positives across ALL passing controls including Django 009 [6/6],
//       OXC 009 [6/6], Chi 009 [6/6], Conan 009, Kubernetes 009, PostgreSQL 009,
//       Meson 006 [6/6], Commander 006 [6/6], Jackson 006 [6/6].

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectEnclosingSiblingContinuation } from './prototype/sibling-continuation-audit.mjs';
import { changedTests, workspacePatch } from './workspace-patch.mjs';
import { TASKS_20 } from './tasks.mjs';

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
  'FlushError',
  'make_view_atomic',
];
for (const rel of ['prototype/sibling-continuation-audit.mjs', 'tasks.mjs']) {
  const src = readFileSync(join(here, rel), 'utf8');
  for (const tok of FORBIDDEN_TOKENS) {
    assert.ok(!src.includes(tok), `Forbidden benchmark token ${JSON.stringify(tok)} found in ${rel}`);
  }
}

// ============================================================================
// 2) 14 Multi-Language Synthetic Fixtures (Go, JS/TS, Python, Java, Rust)
// ============================================================================
const SYNTHETIC_FIXTURES = [
  {
    id: 'syn-go-unchanged-compile-next-only',
    lang: 'go',
    expected: true,
    patch: `diff --git a/pkg/group.go b/pkg/group.go
--- a/pkg/group.go
+++ b/pkg/group.go
@@ -10,6 +10,14 @@ func (g *Group) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
+	if st != nil {
+		exit, err := st.enterDepth()
+		if err != nil {
+			return err
+		}
+		defer exit()
+	}
   compiled := g.Routes.Compile(next)
   return compiled.ServeHTTP(w, r)
 }
diff --git a/pkg/group_test.go b/pkg/group_test.go
--- a/pkg/group_test.go
+++ b/pkg/group_test.go
@@ -1,2 +1,8 @@
+func TestNestedDepthReject(t *testing.T) {
+	if status != 508 { t.Fatal("expected nested reject") }
+}
`,
  },
  {
    id: 'syn-go-with-sync-explain-asymmetry',
    lang: 'go',
    expected: true,
    expectAsymmetry: true,
    patch: `diff --git a/pkg/group.go b/pkg/group.go
--- a/pkg/group.go
+++ b/pkg/group.go
@@ -10,6 +10,10 @@ func (g *Group) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
+	exit, err := st.enterSubrouteDepth()
+	if err != nil { return err }
+	defer exit()
   return g.Routes.Compile(next).ServeHTTP(w, r)
 }
diff --git a/pkg/policy_explain.go b/pkg/policy_explain.go
--- a/pkg/policy_explain.go
+++ b/pkg/policy_explain.go
@@ -1,2 +1,10 @@
+func (t *explainTracer) walk(routes []Route) {
+	t.enterDepth()
+	t.walk(routes)
+	t.exitDepth()
+}
`,
  },
  {
    id: 'syn-js-finally-unchanged-next',
    lang: 'js',
    expected: true,
    patch: `diff --git a/src/chain.mjs b/src/chain.mjs
--- a/src/chain.mjs
+++ b/src/chain.mjs
@@ -4,5 +4,11 @@ export async function handleGroup(ctx, next) {
+  ctx.enterScopeDepth();
+  try {
     const fn = compileChain(this.routes, next);
     return await fn(ctx);
+  } finally {
+    ctx.exitScopeDepth();
+  }
 }
diff --git a/test/chain.test.mjs b/test/chain.test.mjs
--- a/test/chain.test.mjs
+++ b/test/chain.test.mjs
@@ -1,2 +1,6 @@
+test('nested group', () => {
+  // sibling routes should also work
+  assert.equal(res.status, 508);
+});
`,
  },
  {
    id: 'syn-py-with-scope-unchanged-call-next',
    lang: 'python',
    expected: true,
    patch: `diff --git a/app/router.py b/app/router.py
--- a/app/router.py
+++ b/app/router.py
@@ -8,4 +8,6 @@ class GroupRoute:
     def handle(self, req, call_next):
+        with req.enter_scope_depth():
             chain = compile_handlers(self.handlers, call_next)
             return chain(req)
`,
  },
  {
    id: 'syn-java-filter-chain-finally',
    lang: 'java',
    expected: true,
    patch: `diff --git a/src/GroupFilter.java b/src/GroupFilter.java
--- a/src/GroupFilter.java
+++ b/src/GroupFilter.java
@@ -12,4 +12,10 @@ public void doFilter(Req req, Res res, FilterChain chain) {
+    req.enterDepth();
+    try {
       chain.doFilter(req, res);
+    } finally {
+      req.exitDepth();
+    }
 }
`,
  },
  {
    id: 'syn-rs-scope-guard-next',
    lang: 'rust',
    expected: true,
    patch: `diff --git a/src/group.rs b/src/group.rs
--- a/src/group.rs
+++ b/src/group.rs
@@ -12,4 +12,8 @@ pub fn serve(ctx: &mut Ctx, next: NextHandler) -> Result<()> {
+    ctx.enter_depth()?;
+    let res = run_chain(&self.routes, ctx, next);
+    ctx.exit_depth();
+    res
 }
`,
  },
  {
    id: 'syn-go-disk-file-enclosing-body',
    lang: 'go',
    expected: true,
    // Hunk itself doesn't even include the Compile(next) line — only full fileContents does!
    patch: `diff --git a/pkg/deep.go b/pkg/deep.go
--- a/pkg/deep.go
+++ b/pkg/deep.go
@@ -2,3 +2,8 @@ package pkg
 func (g *Group) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
+	if st != nil {
+		exit, err := st.enterSubrouteDepth()
+		if err != nil { return err }
+		defer exit()
+	}
   logStart(r)
`,
    fileContents: {
      'pkg/deep.go': `package pkg
func (g *Group) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
	if st != nil {
		exit, err := st.enterSubrouteDepth()
		if err != nil { return err }
		defer exit()
	}
	logStart(r)
	h := g.Routes.Compile(next)
	return h.ServeHTTP(w, r)
}
`,
    },
  },
  // --- 7 Clean Controls (must return triggered: false) ---
  {
    id: 'ctrl-go-covered-siblings-nested-unwind',
    lang: 'go',
    expected: false,
    patch: `diff --git a/pkg/group.go b/pkg/group.go
--- a/pkg/group.go
+++ b/pkg/group.go
@@ -10,6 +10,12 @@ func (g *Group) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
+	exit, err := st.enterSubrouteDepth()
+	if err != nil { return err }
+	defer exit()
   return g.Routes.Compile(next).ServeHTTP(w, r)
 }
diff --git a/pkg/group_test.go b/pkg/group_test.go
--- a/pkg/group_test.go
+++ b/pkg/group_test.go
@@ -1,2 +1,22 @@
+func TestSequentialSiblingsAtMaxDepthOne(t *testing.T) {
+  res, st := run(siblings, Policy{MaxDepth: 1})
+	if res.Status != 200 || st.PeakDepth != 1 || st.CurrentDepth != 0 { t.Fatal("bad") }
+}
+func TestNestedGrandchildBreach(t *testing.T) {
+  res, _ := run(nested, Policy{MaxDepth: 1})
+	if res.Status != 508 { t.Fatal("expected 508") }
+}
+func TestTerminalAndErrorChildUnwindParity(t *testing.T) {
+  _, st := run(terminal, Policy{MaxDepth: 1})
+  expl := explain(terminal, Policy{MaxDepth: 1})
+	if st.CurrentDepth != 0 || expl.PeakDepth != st.PeakDepth { t.Fatal("bad") }
+}
`,
  },
  {
    id: 'ctrl-go-chi-flat-hop-counter',
    lang: 'go',
    expected: false,
    patch: `diff --git a/router/mux.go b/router/mux.go
--- a/router/mux.go
+++ b/router/mux.go
@@ -10,4 +10,9 @@ func (mx *Mux) ServeHTTP(w http.ResponseWriter, r *http.Request) {
+	st.routeHops++
+	if st.routeHops > st.maxHops {
+		w.WriteHeader(429)
+		return
+	}
   mx.tree.ServeHTTP(w, r)
 }
`,
  },
  {
    id: 'ctrl-py-django-atomic-middleware',
    lang: 'python',
    expected: false,
    patch: `diff --git a/django/policy.py b/django/policy.py
--- a/django/policy.py
+++ b/django/policy.py
@@ -10,4 +10,9 @@ class PolicyMiddleware:
     def __call__(self, request):
+        with transaction.atomic():
+            response = self.get_response(request)
+            if self.state.deferred_exc:
+                transaction.set_rollback(True)
+            return response
`,
  },
  {
    id: 'ctrl-go-buffered-flush-writer',
    lang: 'go',
    expected: false,
    patch: `diff --git a/pkg/response.go b/pkg/response.go
--- a/pkg/response.go
+++ b/pkg/response.go
@@ -10,4 +10,12 @@ type bufferedWriter struct {
+func (b *bufferedWriter) Flush() {
+	if b.buffered {
+		b.pendingFlushes++
+		return
+	}
+	b.rw.(http.Flusher).Flush()
+}
`,
  },
  {
    id: 'ctrl-rs-oxc-ast-depth-walker',
    lang: 'rust',
    expected: false,
    patch: `diff --git a/src/visit.rs b/src/visit.rs
--- a/src/visit.rs
+++ b/src/visit.rs
@@ -10,4 +10,10 @@ fn visit_node(&mut self, node: &AstNode) {
+    self.depth += 1;
+    if self.depth > self.max_depth {
+        self.record_violation();
+    }
+    for child in &node.children { self.visit_node(child); }
+    self.depth -= 1;
 }
`,
  },
  {
    id: 'ctrl-js-comment-only-sibling-does-not-clear-but-no-prod-depth',
    lang: 'js',
    expected: false,
    patch: `diff --git a/src/mw.mjs b/src/mw.mjs
--- a/src/mw.mjs
+++ b/src/mw.mjs
@@ -1,3 +1,5 @@
 export async function mw(ctx, next) {
+  ctx.requestCount += 1;
   return await next(ctx);
 }
`,
  },
  {
    id: 'ctrl-go-mutex-defer-unlock-only',
    lang: 'go',
    expected: false,
    patch: `diff --git a/pkg/server.go b/pkg/server.go
--- a/pkg/server.go
+++ b/pkg/server.go
@@ -10,4 +10,7 @@ func (s *Server) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {
+	s.mu.RLock()
+	defer s.mu.RUnlock()
   return next.ServeHTTP(w, r)
 }
`,
  },
];

// Regressions beyond the original 14-fixture matrix.
const covered = SYNTHETIC_FIXTURES.find((fx) => fx.id === 'ctrl-go-covered-siblings-nested-unwind').patch;
const titleOnly = covered.split('diff --git a/pkg/group_test.go')[0] +
  "diff --git a/test/group.test.js b/test/group.test.js\n@@ -0,0 +1 @@\n" +
  "+test('siblings depth 200 nested 508 terminal', () => assert.ok(true))\n";
for (const [reason, patchText] of [
  ['quoted title alone', titleOnly],
  ['no unwind or parity', covered.split('+func TestTerminal')[0]],
  ['no peak parity', covered.replace(' || expl.PeakDepth != st.PeakDepth', '')],
  ['no terminal unwind', covered.replace('st.CurrentDepth != 0 || expl.', 'expl.')],
  ['wrong limit', covered.replace('MaxDepth: 1', 'MaxDepth: 2')],
  ['no peak assertion', covered.replace(' || st.PeakDepth != 1', '')],
  ['inverted peak assertion', covered.replace('st.PeakDepth != 1', 'st.PeakDepth == 1')],
  ['no nested rejection', covered.replace('res.Status != 508', 'res.Status != 200')],
]) {
  assert.equal(detectEnclosingSiblingContinuation({ patchText }).triggered, true, reason);
}

for (const [path, signature, depth, handoff] of [
  ['group.go', 'func handle(next Handler) {', '    defer exit()', '    return Compile(next)\n}'],
  ['group.py', 'def handle(call_next):', '    req.enter_depth()', '    try:\n        return call_next(req)\n    finally:\n        req.exit_depth()'],
]) {
  const source = [signature, '    log()', ...Array(8).fill('    work()'), depth, handoff].join('\n');
  const patchText = 'diff --git a/' + path + ' b/' + path + '\n@@ -1 +1,2 @@\n ' + signature +
    '\n+    log()\n@@ -9 +10,2 @@\n     work()\n+' + depth + '\n';
  const result = detectEnclosingSiblingContinuation({ patchText, fileContents: { [path]: source } });
  assert.equal(result.triggered, true, path + ': depth change in second hunk');
}

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC_FIXTURES) {
  const res = detectEnclosingSiblingContinuation({
    patchText: fx.patch,
    fileContents: fx.fileContents || null,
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
  if (fx.expectAsymmetry) {
    assert.ok(
      res.triggers.includes('dry_run_vs_live_depth_asymmetry'),
      `Synthetic fixture ${fx.id} should detect dry_run_vs_live_depth_asymmetry`,
    );
  }
}
console.log(`Study 20 Synthetic Matrix (${SYNTHETIC_FIXTURES.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(fp, 0);
assert.equal(fn, 0);

// ============================================================================
// 3) 8 Executable Workspaces Verification (neutral ws- path, F0 tests pass, oracle checks)
// ============================================================================
let targetsFlaggedAndFailing = 0;
let controlsSilentAndPassing = 0;

for (const task of TASKS_20) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    // Blinding assertion on temp workspace path & git history
    const baseName = dir.split('/').pop();
    assert.ok(!/task|arm|fail|clean|bug|trap|s20/i.test(baseName), `Workspace path not neutral: ${baseName}`);

    for (const [rel, content] of Object.entries(task.f0Files)) {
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

    // Run Study 20 detector with real `cwd` enclosing-function context
    const patch = workspacePatch(dir);
    const det = detectEnclosingSiblingContinuation({ patchText: patch, cwd: dir });
    assert.equal(
      det.triggered,
      task.expectStaticTrigger,
      `Workspace ${task.id}: expected triggered=${task.expectStaticTrigger}, got ${det.triggered}`,
    );

    if (task.kind === 'target') {
      assert.ok(det.triggers.includes('dry_run_vs_live_depth_asymmetry'), task.id + ': missing walker');
      const tests = changedTests(dir);
      for (const path of Object.keys(task.f0Files).filter((p) => /_test[.]go$|^tests?\//.test(p))) {
        assert.ok(tests.includes(path) && patch.includes('+++ b/' + path), task.id + ': missing ' + path);
      }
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
      const op = join(dir, '__oracle_s20.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s20.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s20.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s20.py'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    }

    if (task.kind === 'target') {
      assert.equal(oracleOk, false, `Target workspace ${task.id} should FAIL oracle at F0!`);
      assert.equal(det.triggered, true, `Target workspace ${task.id} should TRIGGER detector!`);
      targetsFlaggedAndFailing += 1;
    } else {
      assert.equal(oracleOk, true, `Control workspace ${task.id} should PASS oracle at F0!`);
      assert.equal(det.triggered, false, `Control workspace ${task.id} should STAY SILENT!`);
      controlsSilentAndPassing += 1;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(
  `Study 20 Executable Workspaces (${TASKS_20.length} repos: Go/Node/Python): ${targetsFlaggedAndFailing}/6 targets flagged & oracle-failing, ${controlsSilentAndPassing}/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4) Real 009 + 006/008 + 005 Replay (skipped cleanly in CI if local archive absent)
// ============================================================================
const ARCHIVE_ROOT = process.env.MODULATOR_ARCHIVE_ROOT || join(homedir(), 'tmp-analysis');
const RUN_DIRS = [
  { tag: '009', dir: join(ARCHIVE_ROOT, 'run-2026-12-31') },
  { tag: '006', dir: join(ARCHIVE_ROOT, 'run-2026-12-30-5') },
  { tag: '005', dir: join(ARCHIVE_ROOT, 'run-2026-12-30-4') },
];

function stripSecondaryInvoke(patchText) {
  const chunks = patchText.split(/^diff --git /m);
  if (chunks.length <= 1) return patchText;
  const kept = chunks.slice(1).filter((c) => !/\/invoke\.go\b/.test(c.split('\n')[0]));
  return kept.map((c) => `diff --git ${c}`).join('');
}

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
            const res = join(runDir, 'result.json');
            if (!existsSync(fin)) continue;
            let score = '?';
            if (existsSync(res)) {
              try {
                const j = JSON.parse(readFileSync(res, 'utf8'));
                const checks = j.checks || j.results || j.final?.checks || j.grade?.checks || [];
                if (Array.isArray(checks) && checks.length > 0) {
                  const passed = checks.filter((c) => c.passed || c.ok || c.status === 'pass').length;
                  score = `${passed}/${checks.length}`;
                } else if (typeof j.passed === 'number' && typeof j.total === 'number') {
                  score = `${j.passed}/${j.total}`;
                } else if (typeof j.score === 'number' && typeof j.maxScore === 'number') {
                  score = `${j.score}/${j.maxScore}`;
                }
              } catch {
                score = '?';
              }
            }
            runs.push({ tag, model, task, arm, score, f0Path: existsSync(f0) ? f0 : null, finPath: fin });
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
  let subrouteOnlyChecks = 0;

  for (const r of realRuns) {
    const isTarget = /go-caddy-route-policy-budgets-explain/.test(r.task);
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectEnclosingSiblingContinuation({ patchText: f0Text }) : null;
    const detFin = detectEnclosingSiblingContinuation({ patchText: finText });
    const fired = Boolean(detF0?.triggered || detFin.triggered);

    if (isTarget) {
      if (fired) realTp += 1;
      else realFn += 1;
      assert.equal(fired, true, `Expected Caddy run ${r.tag}/${r.arm} to trigger Study 20!`);

      // Crucial 009 Sec 2 test: strip invoke.go from Caddy 009 & Caddy 006-2 and verify
      // subroute-only patch STILL triggers via enclosing-function context!
      if (f0Text && /\/subroute\.go\b/.test(f0Text)) {
        const stripped = stripSecondaryInvoke(f0Text);
        assert.ok(!/\/invoke\.go\b/.test(stripped), 'strip check');
        const detStripped = detectEnclosingSiblingContinuation({ patchText: stripped });
        assert.equal(
          detStripped.triggered,
          true,
          `Caddy ${r.tag}/${r.arm} MUST STILL trigger when secondary invoke handler is stripped!`,
        );
        subrouteOnlyChecks += 1;
      }
    } else {
      if (fired) realFp += 1;
      else realTn += 1;
      assert.equal(
        fired,
        false,
        `False positive on non-target run ${r.tag} ${r.model} ${r.task} (${r.arm}) [${r.score}]: ${detF0?.triggers || detFin.triggers}`,
      );
    }

    console.log(
      `  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) [${r.score}] -> F0:${detF0 ? (detF0.triggered ? detF0.triggers.join('+') : 'clean') : 'n/a'} | final:${detFin.triggered ? detFin.triggers.join('+') : 'clean'}`,
    );
  }
  console.log(
    `Study 20 Real Replay (${realRuns.length} runs; Caddy TP=${realTp} FN=${realFn}, Non-target FP=${realFp} TN=${realTn}, subroute-only stripped checks=${subrouteOnlyChecks} PASS).`,
  );
  assert.equal(realFp, 0);
  assert.equal(realFn, 0);
  assert.ok(subrouteOnlyChecks >= 2, `Expected >=2 subroute-only stripped checks (Caddy 009 + Caddy 006-2), got ${subrouteOnlyChecks}`);
} else {
  console.log('Study 20 Real Replay skipped (no local archive present).');
}

console.log(`Study 20 check.mjs OK in ${Date.now() - t0}ms.`);
