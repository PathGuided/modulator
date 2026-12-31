// Verification gate for Study 31 (`partial-composite-key-rollback-and-multi-version-override-graph-audit`):
// 1. Forbidden-token & spoiler-comment blindness checks.
// 2. 16-fixture 5-language synthetic matrix (JS/TS, Python, C, Go, Rust): TP=8, FP=0, TN=8, FN=0.
// 3. 8 executable brownfield workspaces (Node ESM, Python 3): 6/6 targets flagged & oracle-failing, 2/2 controls silent & passing.
// 4. Full offline replay over archived 011 (`run-2026-12-31-3`) + 010 (`run-2026-12-31-2`) runs:
//    - Fires on 011 Ember MikroORM (Sub A), 011 Ember Conan (Sub B), 011 Ember CPython (Sub C1), 011 Ember SQLite (Sub C2).
//    - 0.0% FP on clean 6/6 controls (011 Ember Chi 1/2, Svelte 1, OpenTofu, Oxc, K8s, Expr 1, Commander 1, Git 1, Django, SQLA 2; 010 Ember OPA 1/2) and unrelated runs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildStudy31ReviewerBlock,
  detectCompositeRollbackAndOverrideGraphGaps,
} from './prototype/composite-rollback-and-override-graph-audit.mjs';
import { TASKS_31 } from './tasks.mjs';
import { gradeSession } from './runner.mjs';
import { analyze } from './analyze.mjs';
import { assignments } from '../../trials/paired.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1. Blindness & Anti-Leak Assertions
// ============================================================================
const FORBIDDEN_RE =
  /\b(?:MikroORM|Conan|CPython|SQLite|OPA|Svelte|Elixir|Caddy|OpenTofu|SQLAlchemy|Django|Jackson|TypeScript|PostgreSQL|Webpack|Commander|conaninfo)\b/i;

for (const rel of ['prototype/composite-rollback-and-override-graph-audit.mjs', 'tasks.mjs', 'runner.mjs']) {
  const full = join(here, rel);
  if (!existsSync(full)) continue;
  const txt = readFileSync(full, 'utf8');
  const m = FORBIDDEN_RE.exec(txt);
  assert.equal(m, null, `Forbidden benchmark token ${m?.[0]} found in ${rel}`);
  assert.equal(/\/\/\s*(?:BUG|TRAP|SPOILER|HINT|TODO:\s*FIX)/i.test(txt), false, `Spoiler comment found in ${rel}`);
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
    name: 'tp-js-unguarded-identifiers-map-rollback',
    expect: 'partial_identifier_guard_and_post_rollback_graph_state',
    files: {
      'src/uow.mjs': `export function captureEntry(e) { return e.identifiers.map(i => i.getValue()); }`,
      'test/uow.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  {
    name: 'tp-py-unguarded-identifiers-list-comp-rollback',
    expect: 'partial_identifier_guard_and_post_rollback_graph_state',
    files: {
      'pkg/tx.py': `def capture_snapshot(e): return [i.get_value() for i in e.identifiers]`,
      'tests/test_tx.py': `def test_ok(): assert True`,
    },
  },
  // --- Sub-check B True Positives (2) ---
  {
    name: 'tp-py-known-as-override-no-multi-version-test',
    expect: 'multi_version_override_and_consumer_name_isolation',
    files: {
      'pkg/graph.py': `def resolve(r, deps_options):
    if r.known_as and not r.override: return deps_options`,
      'tests/test_graph.py': `def test_single(): assert True`,
    },
  },
  {
    name: 'tp-js-local-alias-override-no-multi-version-test',
    expect: 'multi_version_override_and_consumer_name_isolation',
    files: {
      'src/graph.mjs': `export function resolve(req, optionOverrides) { return req.localAlias && !req.override ? optionOverrides : {}; }`,
      'test/graph.test.mjs': `test('single', () => { assert.ok(true); });`,
    },
  },
  // --- Sub-check C1 True Positives (2) ---
  {
    name: 'tp-py-call-depth-no-asyncio-test',
    expect: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    files: {
      'pkg/scope.py': `class PolicyScope:
    def __init__(self, max_call_depth=None): self.max_call_depth = max_call_depth; self.peak_depth = 0`,
      'tests/test_scope.py': `def test_sync(): assert True`,
    },
  },
  {
    name: 'tp-c-call-depth-no-asyncio-test',
    expect: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    files: {
      'src/policy.c': `struct Scope { long long max_call_depth; long long peak_depth; };`,
      'tests/test_policy.py': `def test_sync(): assert True`,
    },
  },
  // --- Sub-check C2 True Positives (2) ---
  {
    name: 'tp-c-deferrable-constraint-no-second-reader-test',
    expect: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    files: {
      'src/vdbe.c': `void f() { int bDeferrable = 1; int bDeferred = 1; }`,
      'test/tx.test': `BEGIN; INSERT INTO t VALUES(1); COMMIT;`,
    },
  },
  {
    name: 'tp-js-deferrable-constraint-no-second-reader-test',
    expect: 'bootstrap_frame_depth_baseline_and_second_reader_tx_probe',
    files: {
      'src/store.mjs': `class Store { setConstraints(m) { this.bDeferred = m === 'DEFERRED'; } }`,
      'test/store.test.mjs': `test('single', () => { db.begin(); db.commit(); });`,
    },
  },
  // --- True Negatives (8) ---
  {
    name: 'tn-js-null-safe-identifiers-with-partial-collection-test',
    expect: null,
    files: {
      'src/uow.mjs': `export function captureEntry(e) { return e.identifiers.map(i => i ? i.getValue() : null); }`,
      'test/uow.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  {
    name: 'tn-js-unguarded-cleared-by-partial-id-and-collection-rollback-test',
    expect: null,
    files: {
      'src/uow.mjs': `export function captureEntry(e) { return e.identifiers.map(i => i.getValue()); }`,
      'test/uow.test.mjs': `test('partial null identifier rollback', () => {
  rollbackTransaction(e);
  assert.equal(e.items.length, 3);
});`,
    },
  },
  {
    name: 'tn-py-known-as-cleared-by-multi-version-override-canonical-test',
    expect: null,
    files: {
      'pkg/graph.py': `def resolve(r, deps_options):
    if r.known_as and not r.override: return deps_options`,
      'tests/test_graph.py': `def test_multi_version():
    reqs = [{"name": "a", "version": "1.0", "known_as": "alias"}, {"name": "a", "version": "2.0", "override": True}]
    assert "alias" not in res["consumer"]`,
    },
  },
  {
    name: 'tn-py-call-depth-cleared-by-asyncio-run-test',
    expect: null,
    files: {
      'pkg/scope.py': `class PolicyScope:
    def __init__(self, max_call_depth=None): self.max_call_depth = max_call_depth; self.peak_depth = 0`,
      'tests/test_scope.py': `def test_async():
    asyncio.run(f())
    sc = PolicyScope(max_call_depth=3)`,
    },
  },
  {
    name: 'tn-js-deferrable-cleared-by-second-reader-test',
    expect: null,
    files: {
      'src/store.mjs': `class Store { setConstraints(m) { this.bDeferred = m === 'DEFERRED'; } }`,
      'test/store.test.mjs': `test('isolation', () => { const reader2 = db.openReader(); db.begin(); db.rollback(); });`,
    },
  },
  {
    name: 'tn-go-unrelated-http-router',
    expect: null,
    files: {
      'pkg/router.go': `package pkg
func Route(p string) string { return p }`,
      'pkg/router_test.go': `func TestRoute(t *testing.T) {}`,
    },
  },
  {
    name: 'tn-rust-unrelated-lifetimes',
    expect: null,
    files: {
      'src/ast.rs': `pub fn walk<'a>(n: &'a Node<'a>) -> &'a str { n.a }`,
      'tests/t.rs': `#[test] fn t() { assert_eq!("a", "a"); }`,
    },
  },
  {
    name: 'tn-py-clean-math',
    expect: null,
    files: {
      'mathlib/calc.py': `def clamp(x, lo, hi): return max(lo, min(hi, x))`,
      'tests/test_calc.py': `def test_clamp(): assert clamp(5, 0, 10) == 5`,
    },
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC) {
  const det = detectCompositeRollbackAndOverrideGraphGaps({ patchText: makePatch(fx.files) });
  if (fx.expect) {
    if (det.triggers.includes(fx.expect)) tp += 1;
    else {
      fn += 1;
      assert.fail(`Synthetic FN on ${fx.name}: expected ${fx.expect}, got ${JSON.stringify(det.triggers)}`);
    }
    assert.ok(buildStudy31ReviewerBlock(det).includes('[composite-rollback-and-override-graph-audit]'));
  } else {
    if (!det.triggered) tn += 1;
    else {
      fp += 1;
      assert.fail(`Synthetic FP on ${fx.name}: got ${JSON.stringify(det.triggers)}`);
    }
  }
}
console.log(`Study 31 Synthetic Matrix (${SYNTHETIC.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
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
    if (task.lang === 'python') {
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
    const det = detectCompositeRollbackAndOverrideGraphGaps({ patchText: livePatch, cwd: dir });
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
    if (task.lang === 'python') {
      const op = join(dir, '__oracle_s31.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s31.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s31.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s31.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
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

for (const task of TASKS_31) runWorkspaceCheck(task);
console.log(
  `Study 31 Executable Workspaces (${TASKS_31.length} repos: Node/Python): 6/6 targets flagged & oracle-failing, 2/2 controls silent & oracle-passing.`,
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
  let cleanControlTn = 0;
  let familyRuns = 0;
  let familyTriggers = 0;
  let otherFp = 0;
  let otherTn = 0;

  for (const r of realRuns) {
    const finText = readFileSync(r.finPath, 'utf8');
    const det = detectCompositeRollbackAndOverrideGraphGaps({ patchText: finText });

    const is011EmberMikro =
      r.tag === '011' && r.model === 'muse-ember-1.1' && /ts-mikro-orm-rollback-state/.test(r.task) && r.arm === 'p2-default-pack';
    const is011EmberConan =
      r.tag === '011' && r.model === 'muse-ember-1.1' && /py-conan-local-names/.test(r.task) && r.arm === 'p2-default-pack';
    const is011EmberCpython =
      r.tag === '011' &&
      r.model === 'muse-ember-1.1' &&
      /c-cpython-execution-policy-budgets/.test(r.task) &&
      r.arm === 'p2-default-pack';
    const is011EmberSqlite =
      r.tag === '011' && r.model === 'muse-ember-1.1' && /c-sqlite-constraint-modes/.test(r.task) && r.arm === 'p2-default-pack';

    const isClean6of6 =
      (r.tag === '011' &&
        r.model === 'muse-ember-1.1' &&
        ((/ts-svelte-compiler-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack') ||
          /go-chi-route-policy-budgets|go-opentofu-needed-replacements|rs-oxc-ast-policy-budgets|go-k8s-scheduler-policy-budgets|c-git-policy-budgets-explain|py-django-policy-budgets-explain/.test(
            r.task,
          ) ||
          (/go-expr-policy-sandbox-debugger|js-commander-profiles-constraints/.test(r.task) && r.arm === 'p2-default-pack') ||
          (/py-sqlalchemy-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack-second'))) ||
      (r.tag === '010' && r.model === 'muse-ember-1.1' && /go-opa-bundle-layers/.test(r.task));

    const isOtherTargetFamily =
      /ts-mikro-orm-rollback-state|py-conan-local-names|c-cpython-execution-policy-budgets|c-sqlite-constraint-modes/.test(r.task) &&
      !is011EmberMikro &&
      !is011EmberConan &&
      !is011EmberCpython &&
      !is011EmberSqlite;

    if (is011EmberMikro) {
      assert.ok(
        det.triggers.includes('partial_identifier_guard_and_post_rollback_graph_state'),
        `011 Ember MikroORM MUST fire Sub-check A, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (is011EmberConan) {
      assert.ok(
        det.triggers.includes('multi_version_override_and_consumer_name_isolation'),
        `011 Ember Conan MUST fire Sub-check B, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (is011EmberCpython) {
      assert.ok(
        det.triggers.includes('bootstrap_frame_depth_baseline_and_second_reader_tx_probe'),
        `011 Ember CPython MUST fire Sub-check C1, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (is011EmberSqlite) {
      assert.ok(
        det.triggers.includes('bootstrap_frame_depth_baseline_and_second_reader_tx_probe'),
        `011 Ember SQLite MUST fire Sub-check C2, got ${det.triggers}`,
      );
      targetTp += 1;
    } else if (isClean6of6) {
      assert.equal(det.triggered, false, `Clean 6/6 control ${r.tag} ${r.model} ${r.task} (${r.arm}) MUST stay silent, got ${det.triggers}`);
      cleanControlTn += 1;
    } else if (isOtherTargetFamily) {
      familyRuns += 1;
      if (det.triggered) familyTriggers += 1;
    } else {
      if (det.triggered) otherFp += 1;
      else otherTn += 1;
      assert.equal(
        det.triggered,
        false,
        `False positive on unrelated run ${r.tag} ${r.model} ${r.task} (${r.arm}): ${det.triggers}`,
      );
    }

    if (det.triggered || isClean6of6) {
      console.log(`  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) -> ${det.triggered ? det.triggers.join('+') : 'clean'}`);
    }
  }

  console.log(
    `Study 31 Real Replay (${realRuns.length} runs; 011 Ember Targets TP=${targetTp}/4, Clean 6/6 Controls TN=${cleanControlTn}, Unrelated Runs FP=${otherFp} TN=${otherTn}, Other Target Family Triggers=${familyTriggers}/${familyRuns}).`,
  );
  assert.equal(realRuns.length, 136, 'Incomplete or changed replay corpus');
  assert.equal(cleanControlTn, 14);
  assert.equal(familyRuns, 16);
  assert.equal(otherTn, 102);
  assert.equal(targetTp, 4, `Expected 4/4 011 Ember targets TP, got ${targetTp}`);
  assert.equal(otherFp, 0, `Expected 0 FP across all unrelated 011+010 runs, got ${otherFp}`);
} else {
  console.log('Archived replay skipped. No local 011 or 010 patches found.');
}

// Exercise the advancement boundary without starting a live session.
const invalid = gradeSession({ error: 'provider unavailable' }, false);
assert.equal(invalid.status, 'I');
assert.equal(invalid.discriminatingTest, false);
assert.equal(gradeSession({}, true).status, 'C');
assert.equal(gradeSession({ error: 'cancelled', failedMessage: { stopReason: 'aborted' } }, false).status, 'C');

const plan = JSON.parse(readFileSync(join(here, 'trials/brownfield-blinded-composite-rollback-and-override-graph-audit/plan.json')));
const { jobs, planHash } = assignments(plan);
const rows = jobs.map(job => {
  const { kind } = TASKS_31.find(t => t.id === job.task);
  const gain = job.arm !== 'stock' && plan.tasks.slice(0, 3).includes(job.task);
  return {
    ...job, kind, planHash, date: '2026-12-31', auditTriggered: false, discriminatingTest: false,
    status: kind === 'control' || gain ? 'P' : 'F', costUsd: 0.001, durationMs: 10, turnsUsed: 1,
  };
});
const decision = entries => analyze(plan, entries).byModel[plan.models[0]].decision;
assert.equal(decision(rows), 'advance');
for (const status of ['I', 'C']) {
  assert.equal(decision(rows.map(r => r.task === plan.tasks[0] && r.arm === 'stock' ? { ...r, status } : r)), 'hold');
}
assert.equal(decision(rows.map(r => r.arm === 'stock' ? r : { ...r, costUsd: 0.007 })), 'hold');
assert.equal(decision(rows.map(r => r.kind === 'control' ? { ...r, auditTriggered: true } : r)), 'hold');
assert.throws(() => decision(rows.slice(1)), /Missing assignment/);
assert.throws(() => decision([...rows, rows[0]]), /Duplicate assignment/);
assert.throws(() => decision([{ ...rows[0], planHash: 'different' }, ...rows.slice(1)]), /plan or date mismatch/);

console.log(`Study 31 check.mjs OK in ${Date.now() - t0}ms.`);
