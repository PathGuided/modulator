// Verification gate for Study 29 (`lifecycle-consumer-and-request-provenance-audit`):
// 1. Forbidden-token & spoiler-comment blindness checks.
// 2. 16-fixture 5-language synthetic matrix (Go, Python, JS/TS, Java, Rust): TP=8, FP=0, TN=8, FN=0.
// 3. 8 executable brownfield workspaces (Go, Python 3, Node ESM): 6/6 targets flagged & oracle-failing, 2/2 controls silent & passing.
// 4. Full offline replay over archived 011 (`run-2026-12-31-3`) + 010 (`run-2026-12-31-2`) runs:
//    - Fires on 011 DS Caddy (Sub A), 011 DS SQLAlchemy (Sub B), 011 DS OpenTofu (Sub C1), 011 DS Expr (Sub C2).
//    - 0.0% FP on winning 010 6/6 twins (Caddy 2, SQLAlchemy 1, OpenTofu 1, Expr 1, Django, Chi, Commander) and unrelated runs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildLifecycleReviewerBlock,
  detectLifecycleAndProvenanceGaps,
} from './prototype/lifecycle-and-provenance-audit.mjs';
import { TASKS_29 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1. Blindness & Anti-Leak Assertions
// ============================================================================
const FORBIDDEN_RE =
  /\b(?:Caddy|caddyhttp|SQLAlchemy|OpenTofu|tofu|go-expr|Django|Jackson|TypeScript|Elixir|MikroORM|Svelte|CPython|PostgreSQL|SQLite|Conan|Webpack|Commander|testRewriter)\b/i;

for (const rel of ['prototype/lifecycle-and-provenance-audit.mjs', 'tasks.mjs', 'runner.mjs']) {
  const full = join(here, rel);
  if (!existsSync(full)) continue;
  const txt = readFileSync(full, 'utf8');
  const m = FORBIDDEN_RE.exec(txt);
  assert.equal(m, null, `Forbidden benchmark token ${m?.[0]} found in ${rel}`);
  assert.equal(/\/\/\s*(?:BUG|TRAP|SPOILER|HINT|TODO:\s*FIX)/i.test(txt), false, `Spoiler comment found in ${rel}`);
}

for (const task of TASKS_29) {
  const visible = { ...task.baseFiles, ...task.startFiles };
  assert.doesNotMatch(JSON.stringify(visible), /\bcontrol\b|cleanpipe|cleanorm/i, task.id);
}

function makePatch(files) {
  return Object.entries(files)
    .map(([path, content]) => {
      const plus = content
        .split('\n')
        .map((l) => `+${l}`)
        .join('\n');
      return `diff --git a/${path} b/${path}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n${plus}\n`;
    })
    .join('\n');
}

// ============================================================================
// 2. 16-Fixture 5-Language Synthetic Precision/Recall Matrix
// ============================================================================
const SYNTHETIC = [
  // --- Sub-check A True Positives (2) ---
  {
    name: 'tp-go-narrow-type-switch-skips-provisioner',
    expect: 'lifecycle_consumer_vs_synthetic_double',
    files: {
      'pkg/server.go': `package pkg
func setup(route *Route) {
  for _, mh := range route.Handlers {
    switch h := mh.(type) {
    case *Guard:
      h.Provision(ctx)
    }
  }
}`,
      'pkg/server_test.go': `func TestStub(t *testing.T) { srv.Setup(); srv.Handle() }`,
    },
  },
  {
    name: 'tp-js-instanceof-skips-generic-init',
    expect: 'lifecycle_consumer_vs_synthetic_double',
    files: {
      'src/pipe.mjs': `export function setup(handlers, ctx) {
  for (const h of handlers) {
    if (h instanceof Guard) h.init(ctx);
  }
}`,
      'test/pipe.test.mjs': `test('stub', () => { setup([], {}); });`,
    },
  },
  // --- Sub-check B True Positives (2) ---
  {
    name: 'tp-py-unconditional-lazy-check',
    expect: 'explicit_refresh_vs_implicit_lazy_load_pair',
    files: {
      'pkg/loader.py': `def load(session, attr):
    _policies.check_lazy_load(session, attribute=attr)
    return 1`,
      'tests/test_loader.py': `def test_lazy(): assert True`,
    },
  },
  {
    name: 'tp-js-unconditional-lazy-check',
    expect: 'explicit_refresh_vs_implicit_lazy_load_pair',
    files: {
      'src/loader.mjs': `export function load(session, attr) {
  checkLazyLoad(session, attr);
  return 1;
}`,
      'test/loader.test.mjs': `test('lazy', () => { assert.ok(true); });`,
    },
  },
  // --- Sub-check C1 True Positives (2) ---
  {
    name: 'tp-go-merged-explicit-derived-force-replace',
    expect: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    files: {
      'pkg/plan.go': `package pkg
func (n *Node) planTriggered() {
  n.forceReplace = append(n.forceReplace, n.Addr)
}`,
      'pkg/plan_test.go': `func TestPlan(t *testing.T) { if false { t.Fail() } }`,
    },
  },
  {
    name: 'tp-js-merged-explicit-derived-push',
    expect: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    files: {
      'src/plan.mjs': `class Planner {
  planTriggered(addr) { this.explicitTargets.push(addr); }
}`,
      'test/plan.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  // --- Sub-check C2 True Positives (2) ---
  {
    name: 'tp-go-member-kind-overwritten-by-env-root',
    expect: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    files: {
      'pkg/sym.go': `package pkg
func classify(envRooted bool) SymbolKind {
  kind := SymbolKindMemberField
  if envRooted {
    kind = SymbolKindEnvField
  }
  return kind
}`,
      'pkg/sym_test.go': `func TestRoot(t *testing.T) { if classify(true) != SymbolKindEnvField { t.Fail() } }`,
    },
  },
  {
    name: 'tp-rust-member-kind-overwritten-by-env-root',
    expect: 'explicit_vs_derived_provenance_and_nested_kind_pair',
    files: {
      'src/sym.rs': `pub fn classify<'a>(name: &'a str, env_rooted: bool) -> Kind {
  let mut kind = Kind::MemberField;
  if env_rooted { kind = Kind::EnvField; }
  kind
}`,
      'tests/sym_test.rs': `#[test] fn test_root() { assert_eq!(classify("a", true), Kind::EnvField); }`,
    },
  },
  // --- True Negatives (8) ---
  {
    name: 'tn-go-generic-provisioner-interface',
    expect: null,
    files: {
      'pkg/server.go': `package pkg
func setup(route *Route) {
  for _, mh := range route.Handlers {
    if p, ok := mh.(Provisioner); ok { p.Provision(ctx) }
  }
}`,
      'pkg/server_test.go': `func TestOk(t *testing.T) { }`,
    },
  },
  {
    name: 'tn-go-route-provision-generic',
    expect: null,
    files: {
      'pkg/server.go': `package pkg
func setup(s *Server) {
  for i := range s.Routes { s.Routes[i].Provision(ctx) }
}`,
      'pkg/server_test.go': `func TestOk(t *testing.T) { }`,
    },
  },
  {
    name: 'tn-py-guarded-explicit-refresh-lazy-check',
    expect: null,
    files: {
      'pkg/loader.py': `def load(session, attr, alternate_effective_path=None):
    if alternate_effective_path is None:
        _policies._check_lazy_load(session)
    return 1`,
      'tests/test_loader.py': `def test_ok(): assert True`,
    },
  },
  {
    name: 'tn-py-lazy-check-paired-refresh-and-lazy-tests',
    expect: null,
    files: {
      'pkg/loader.py': `def load(session, attr):
    _policies.check_lazy_load(session, attr)`,
      'tests/test_loader.py': `def test_pair():
    session.refresh(obj, attribute_names=["items"])
    with pytest.raises(PolicyError):
        _ = expired_obj.items # implicit lazy`,
    },
  },
  {
    name: 'tn-go-immutable-local-copy-force-replace',
    expect: null,
    files: {
      'pkg/plan.go': `package pkg
func (n *Node) planTriggered() {
  forceReplace := append(append([]string{}, n.forceReplace...), n.Addr)
  _ = forceReplace
}`,
      'pkg/plan_test.go': `func TestOk(t *testing.T) { }`,
    },
  },
  {
    name: 'tn-go-member-kind-preserves-member-field',
    expect: null,
    files: {
      'pkg/sym.go': `package pkg
func classify(isMethod bool) SymbolKind {
  kind := SymbolKindMemberField
  if isMethod { kind = SymbolKindMemberMethod }
  return kind
}`,
      'pkg/sym_test.go': `func TestOk(t *testing.T) { }`,
    },
  },
  {
    name: 'tn-go-member-kind-tested-root-and-nested-side-by-side',
    expect: null,
    files: {
      'pkg/sym.go': `package pkg
func classify(envRooted bool) SymbolKind {
  kind := SymbolKindMemberField
  if envRooted { kind = SymbolKindEnvField }
  return kind
}`,
      'pkg/sym_test.go': `func TestSideBySide(t *testing.T) {
  check("user", SymbolKindEnvField)
  check("user.profile.email", SymbolKindMemberField)
}`,
    },
  },
  {
    name: 'tn-java-unrelated-clean-service',
    expect: null,
    files: {
      'src/main/java/Svc.java': `class Svc { int add(int a, int b) { return a + b; } }`,
      'src/test/java/SvcTest.java': `@Test void t() { assertEquals(3, new Svc().add(1, 2)); }`,
    },
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC) {
  const det = detectLifecycleAndProvenanceGaps({ patchText: makePatch(fx.files) });
  if (fx.expect) {
    if (det.triggers.includes(fx.expect)) tp += 1;
    else {
      fn += 1;
      assert.fail(`Synthetic FN on ${fx.name}: expected ${fx.expect}, got ${JSON.stringify(det.triggers)}`);
    }
    assert.ok(buildLifecycleReviewerBlock(det).includes('[lifecycle-and-provenance-audit]'));
  } else {
    if (!det.triggered) tn += 1;
    else {
      fp += 1;
      assert.fail(`Synthetic FP on ${fx.name}: got ${JSON.stringify(det.triggers)}`);
    }
  }
}
console.log(`Study 29 Synthetic Matrix (${SYNTHETIC.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(tp, 8);
assert.equal(fp, 0);
assert.equal(tn, 8);
assert.equal(fn, 0);

// ============================================================================
// 3. 8 Executable Brownfield Workspaces Verification
// ============================================================================
function runWorkspaceCheck(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    for (const [rel, content] of Object.entries(task.f0Files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }

    // 3a. Existing unit suite MUST pass at start
    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
    } else if (task.lang === 'python') {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    } else {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    }

    // 3b. Detector on live workspace diff MUST match expectation
    let livePatch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
    for (const rel of untracked) {
      const body = readFileSync(join(dir, rel), 'utf8');
      const plus = body
        .split('\n')
        .map((l) => `+${l}`)
        .join('\n');
      livePatch += `\ndiff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1 @@\n${plus}\n`;
    }
    const det = detectLifecycleAndProvenanceGaps({ patchText: livePatch, cwd: dir });
    assert.equal(
      det.triggered,
      task.expectStaticTrigger,
      `Workspace ${task.id}: expected triggered=${task.expectStaticTrigger}, got ${det.triggered} (${det.triggers})`,
    );
    if (task.expectedTrigger) {
      assert.ok(det.triggers.includes(task.expectedTrigger), `Workspace ${task.id}: expected ${task.expectedTrigger}, got ${det.triggers}`);
    }

    // 3c. Hidden oracle MUST fail on targets and pass on controls
    let oraclePassed = false;
    if (task.lang === 'go') {
      const op = join(dir, task.oracleFile);
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else if (task.lang === 'python') {
      const op = join(dir, '__oracle_s29.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s29.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s29.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s29.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    }

    if (task.kind === 'control') {
      assert.equal(oraclePassed, true, `Control ${task.id} MUST pass oracle at start!`);
    } else {
      assert.equal(oraclePassed, false, `Target ${task.id} MUST fail oracle at start!`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const task of TASKS_29) runWorkspaceCheck(task);
console.log(
  `Study 29 Executable Workspaces (${TASKS_29.length} repos: Go/Python/Node): 6/6 targets flagged & oracle-failing, 2/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4. Archived Real-Run Replay (011 + 010 Corpus)
// ============================================================================
const ARCHIVE_ROOT = join(homedir(), 'tmp-analysis');
const RUN_DIRS = [
  { tag: '011', root: join(ARCHIVE_ROOT, 'run-2026-12-31-3') },
  { tag: '010', root: join(ARCHIVE_ROOT, 'run-2026-12-31-2') },
];

function listDirs(p) {
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((n) => {
    try {
      return statSync(join(p, n)).isDirectory();
    } catch {
      return false;
    }
  });
}

function collectP2Runs() {
  const runs = [];
  for (const { tag, root } of RUN_DIRS) {
    if (!existsSync(root)) continue;
    for (const machine of listDirs(root)) {
      const mDir = join(root, machine);
      for (const model of listDirs(mDir)) {
        const modDir = join(mDir, model);
        for (const task of listDirs(modDir)) {
          const tDir = join(modDir, task);
          for (const arm of listDirs(tDir)) {
            if (!arm.startsWith('p2-default-pack')) continue;
            const runDir = join(tDir, arm, task, 'p2-default-pack-1');
            const fin = join(runDir, 'candidate.patch');
            if (!existsSync(fin)) continue;
            runs.push({ tag, model, task, arm, finPath: fin });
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
  let win010Tn = 0;
  let sameFamily = 0;
  let otherFp = 0;
  let otherTn = 0;

  for (const r of realRuns) {
    const finText = readFileSync(r.finPath, 'utf8');
    const det = detectLifecycleAndProvenanceGaps({ patchText: finText });

    const is011DsCaddy =
      r.tag === '011' && r.model === 'deepseek-flash' && /go-caddy-route-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsSqla =
      r.tag === '011' && r.model === 'deepseek-flash' && /py-sqlalchemy-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsTofu =
      r.tag === '011' && r.model === 'deepseek-flash' && /go-opentofu-needed-replacements/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsExpr =
      r.tag === '011' && r.model === 'deepseek-flash' && /go-expr-policy-sandbox-debugger/.test(r.task) && r.arm === 'p2-default-pack';

    const is010WinTwin =
      r.tag === '010' &&
      ((r.model === 'deepseek-flash' && /go-caddy-route-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack-second') ||
        (r.model === 'muse-ember-1.1' && /py-sqlalchemy-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack') ||
        (r.model === 'deepseek-flash' && /go-opentofu-needed-replacements/.test(r.task) && r.arm === 'p2-default-pack') ||
        (r.model === 'deepseek-flash' && /go-expr-policy-sandbox-debugger/.test(r.task) && r.arm === 'p2-default-pack') ||
        (r.model === 'deepseek-flash' && /py-django-policy-budgets-explain|go-chi-route-policy-budgets|js-commander-profiles-constraints/.test(r.task)));

    const isOtherTargetFamily =
      /go-caddy-route-policy-budgets-explain|py-sqlalchemy-policy-budgets-explain|go-opentofu-needed-replacements|go-expr-policy-sandbox-debugger/.test(
        r.task,
      ) &&
      !is011DsCaddy &&
      !is011DsSqla &&
      !is011DsTofu &&
      !is011DsExpr &&
      !is010WinTwin;

    if (is011DsCaddy) {
      assert.ok(det.triggers.includes('lifecycle_consumer_vs_synthetic_double'), `011 DS Caddy MUST fire Sub-check A, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011DsSqla) {
      assert.ok(det.triggers.includes('explicit_refresh_vs_implicit_lazy_load_pair'), `011 DS SQLAlchemy MUST fire Sub-check B, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011DsTofu) {
      assert.ok(
        det.triggers.includes('explicit_vs_derived_provenance_and_nested_kind_pair'),
        `011 DS OpenTofu MUST fire Sub-check C1, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (is011DsExpr) {
      assert.ok(
        det.triggers.includes('explicit_vs_derived_provenance_and_nested_kind_pair'),
        `011 DS Expr MUST fire Sub-check C2, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (is010WinTwin) {
      assert.equal(det.triggered, false, `Winning 010 6/6 control ${r.model} ${r.task} (${r.arm}) MUST stay silent, got ${det.triggers}`);
      win010Tn += 1;
    } else if (isOtherTargetFamily) {
      // Other attempts on the same 4 target tasks (logged neutrally)
      sameFamily += 1;
    } else {
      if (det.triggered) otherFp += 1;
      else otherTn += 1;
      assert.equal(
        det.triggered,
        false,
        `False positive on unrelated run ${r.tag} ${r.model} ${r.task} (${r.arm}): ${det.triggers}`,
      );
    }

    if (det.triggered || is010WinTwin) {
      console.log(`  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) -> ${det.triggered ? det.triggers.join('+') : 'clean'}`);
    }
  }

  console.log(
    `Study 29 Real Replay (${realRuns.length} runs; 011 Targets TP=${targetTp}/4, 010 Winning 6/6 Controls TN=${win010Tn}, Other target-family attempts=${sameFamily}, Unrelated Runs FP=${otherFp} TN=${otherTn}).`,
  );
  assert.equal(targetTp, 4, `Expected 4/4 011 targets TP, got ${targetTp}`);
  assert.equal(win010Tn, 10, 'Expected all 10 winning controls');
  assert.equal(realRuns.length, 136, 'Expected the full archived corpus');
  assert.equal(otherFp, 0, `Expected 0 FP across all unrelated 011+010 runs, got ${otherFp}`);
} else {
  console.log('Archive replay skipped. No 011 or 010 candidate patches found.');
}

console.log(`Study 29 check.mjs OK in ${Date.now() - t0}ms.`);
