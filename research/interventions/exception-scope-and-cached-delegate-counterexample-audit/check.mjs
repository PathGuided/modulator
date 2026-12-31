// Verification gate for Study 25 (`exception-scope-and-cached-delegate-counterexample-audit`):
// 1. Forbidden-token & spoiler-comment blindness checks (zero benchmark/task identifiers).
// 2. 16-fixture 5-language synthetic matrix (JS/TS, Python, Go, Java, Rust): TP=8, FP=0, TN=8, FN=0.
// 3. 8 executable brownfield workspaces (Node ESM, Python 3, Go): 6/6 targets flagged & oracle-failing, 2/2 controls silent & passing.
// 4. Full offline replay over archived 010 + 009 real runs:
//    - Sub-check A fires on Svelte 2 010 final (silent on Svelte 2 010 F0 and Svelte Vanilla 2 [6/6])
//      AND fires on SQLAlchemy 2 010 (silent on SQLAlchemy 1 [6/6]).
//    - Sub-check B fires on Jackson 1 & 2 010 and stays silent on DeepSeek Jackson 009 [6/6] once accompanied by a warm-then-nested test.
//    - 0.0% FP across all unrelated 010 and 009 controls.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildReviewerCounterDerivationBlock,
  detectExceptionScopeAndCachedDelegate,
} from './prototype/exception-and-cached-delegate-audit.mjs';
import { analyze } from './analyze.mjs';
import { sessionOutcome } from './runner.mjs';
import { TASKS_25 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1. Blindness & Anti-Leak Assertions (Zero Benchmark / Task Tokens)
// ============================================================================
const FORBIDDEN_RE =
  /\b(?:Elixir|Mix\.shell|CPython|ctypes|Svelte|hasCss|SQLAlchemy|explain_policy|schema_translate_map|Jackson|BeanPropertyWriter|Caddy|MikroORM|Conan|Webpack|PostgreSQL|SQLite)\b/i;

for (const rel of ['prototype/exception-and-cached-delegate-audit.mjs', 'tasks.mjs', 'runner.mjs']) {
  const full = join(here, rel);
  if (!existsSync(full)) continue;
  const txt = readFileSync(full, 'utf8');
  const m = FORBIDDEN_RE.exec(txt);
  assert.equal(m, null, `Forbidden benchmark token ${m?.[0]} found in ${rel}`);
  assert.equal(/\/\/\s*(?:BUG|TRAP|SPOILER|HINT|TODO:\s*FIX)/i.test(txt), false, `Spoiler comment found in ${rel}`);
}

for (const task of TASKS_25.filter(task => task.kind === 'control')) {
  const visible = { ...task.baseFiles, ...task.startFiles };
  assert.doesNotMatch(JSON.stringify(visible), /clean|control/i, task.id);
}

// Verify the recorded decisions and exercise rejection paths without invoking a model.
const trialDir = join(here, 'trials', 'brownfield-blinded-exception-and-cached-delegate-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const episodes = readFileSync(join(trialDir, 'episodes.jsonl'), 'utf8').trim().split(/\r?\n/).map(JSON.parse);
const report = analyze(plan, episodes);
assert.deepEqual(report, JSON.parse(readFileSync(join(trialDir, 'result.json'), 'utf8')));
assert.throws(() => analyze(plan, episodes.slice(1)), /Missing assignment/);
assert.throws(() => analyze(plan, [...episodes, episodes[0]]), /Duplicate assignment/);
for (const change of [{ costUsd: null }, { planHash: 'different' }, { date: 'invalid' }]) {
  assert.throws(() => analyze(plan, [{ ...episodes[0], ...change }, ...episodes.slice(1)]));
}

// Isolate the thresholds from the particular wins and prices of any live rerun.
const [model] = plan.models;
const paired = episodes.map(row => ({
  ...row,
  status: row.arm === 'stock' && row.kind === 'sub_a_stub' ? 'F' : 'P',
  costUsd: 0.001,
  auditTriggered: false,
}));
const decision = rows => analyze(plan, rows).byModel[model].decision;
assert.equal(decision(paired), 'advance');
const expensive = paired.map(row => row.arm === 'stock' ? row : { ...row, costUsd: 0.005 });
assert.equal(decision(expensive), 'hold');
for (const status of ['I', 'C']) {
  const interrupted = paired.map(row =>
    row.status === 'F' && row.lang === 'js' ? { ...row, status } : row);
  assert.equal(decision(interrupted), 'hold');
}
const falsePrompt = paired.map(row =>
  row.arm !== 'stock' && row.kind === 'control' ? { ...row, auditTriggered: true } : row);
assert.equal(decision(falsePrompt), 'hold');

const ungraded = () => assert.fail('Failed sessions must never be graded');
const usage = { spend_usd: 0.01 };
assert.deepEqual(sessionOutcome({ error: 'failed', usage }, false, ungraded),
  { status: 'I', costUsd: 0.01, error: 'failed' });
assert.equal(sessionOutcome({ usage }, true, ungraded).status, 'C');
assert.equal(sessionOutcome({ usage: { spend_usd: null } }, false, ungraded).costUsd, null);
assert.equal(sessionOutcome({ usage }, false, () => ({ ok: true })).status, 'P');
assert.equal(sessionOutcome({ usage }, false, () => ({ ok: false })).status, 'F');
console.log('Study 25 session outcomes and paired scoring verified.');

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
  // --- Sub-check A1 True Positives (3) ---
  {
    name: 'tp-js-explain-early-stub',
    expect: 'explain_early_stub_and_enforcement_option_parity',
    files: {
      'src/compiler.mjs': `export function explainPlan(src, opts) {
  if (opts.budgetMode === 'enforce' && src.length > opts.budget.maxBytes) {
    return { styles: { hasStyles: false, ruleCount: 0 }, imports: [], violations: ['MAX'] };
  }
  return { styles: { hasStyles: true, ruleCount: 1 }, imports: [], violations: [] };
}`,
      'test/compiler.test.mjs': `test('ok', () => { const p = explainPlan('a', { budgetMode: 'audit' }); assert.equal(p.violations.length, 0); });`,
    },
  },
  {
    name: 'tp-py-plan-early-stub',
    expect: 'explain_early_stub_and_enforcement_option_parity',
    files: {
      'pkg/engine.py': `def explain_plan(text, max_bytes=None, mode="audit"):
    if mode == "enforce" and max_bytes is not None and len(text) > max_bytes:
        return {"has_blocks": False, "block_count": 0, "sections": [], "violations": ["MAX"]}
    return {"has_blocks": True, "block_count": 1, "sections": ["a"], "violations": []}`,
      'tests/test_engine.py': `def test_ok():
    p = explain_plan("a", max_bytes=100)
    assert p["violations"] == []`,
    },
  },
  {
    name: 'tp-rust-inspect-early-stub',
    expect: 'explain_early_stub_and_enforcement_option_parity',
    files: {
      'src/plan.rs': `pub fn inspect_plan<'a>(src: &'a str, max_bytes: usize) -> Plan {
    if src.len() > max_bytes {
        return { has_nodes: false, node_count: 0, items: [] };
    }
    parse_plan(src)
}`,
      'tests/plan_test.rs': `#[test] fn test_within_budget() { assert!(inspect_plan("x", 10).ok); }`,
    },
  },
  // --- Sub-check A2 True Positives (2) ---
  {
    name: 'tp-py-translate-map-missing-in-executor',
    expect: 'explain_early_stub_and_enforcement_option_parity',
    files: {
      'pkg/policies.py': `def explain_query(sql, policy, namespace_translate_map=None):
    return {"allowed": True, "map": namespace_translate_map}`,
      'pkg/executor.py': `def execute(sql, policy):
    return check_policy(sql, policy)`,
      'tests/test_policies.py': `def test_explain():
    assert explain_query("SELECT 1", {}, namespace_translate_map={"a": "b"})["allowed"]`,
    },
  },
  {
    name: 'tp-js-rewrite-map-missing-in-executor',
    expect: 'explain_early_stub_and_enforcement_option_parity',
    files: {
      'src/policies.mjs': `export function explainRoute(p, pol, opts) { return applyMap(p, opts.routeRewriteMap); }`,
      'src/executor.mjs': `export function runRequest(p, pol) { return checkRoute(p, pol); }`,
      'test/route.test.mjs': `test('explain', () => { assert.ok(explainRoute('/a', {}, { routeRewriteMap: { '/a': '/b' } })); });`,
    },
  },
  // --- Sub-check B True Positives (3) ---
  {
    name: 'tp-js-cached-delegate-chain-no-warm-test',
    expect: 'cached_delegate_hierarchical_composition_check',
    files: {
      'src/mapper.mjs': `export class Mapper {
  constructor() { this._delegateCache = new Map(); }
  resolve(t, xf) { return this._delegateCache.get(t) || chainTransform(xf, (k) => k); }
}`,
      'test/mapper.test.mjs': `test('cold only', () => { const m = new Mapper(); assert.ok(m.serialize('Outer', {})); });`,
    },
  },
  {
    name: 'tp-go-cached-codec-chain-no-warm-test',
    expect: 'cached_delegate_hierarchical_composition_check',
    files: {
      'pkg/mapper.go': `package pkg
func (m *Mapper) resolve(t string, xf func(string) string) {
  _ = m.codecCache[t]
  _ = ComposeTransform(xf, nil)
}`,
      'pkg/mapper_test.go': `func TestCold(t *testing.T) { got := m.Encode("Outer", nil); if got == nil { t.Fatal("x") } }`,
    },
  },
  {
    name: 'tp-java-cached-serializer-chain-no-warm-test',
    expect: 'cached_delegate_hierarchical_composition_check',
    files: {
      'src/main/java/Codec.java': `class Codec {
  Object _dynamicSerializers;
  Object wrap(NameTransformer xf) { return NameTransformer.chainedTransformer(xf, null); }
}`,
      'src/test/java/CodecTest.java': `@Test void testBasic() { assertEquals("a", mapper.writeValueAsString(x)); }`,
    },
  },
  // --- True Negatives (8) ---
  {
    name: 'tn-js-explain-stub-with-over-budget-structural-test',
    expect: null,
    files: {
      'src/compiler.mjs': `export function explainPlan(src, opts) {
  if (opts.budgetMode === 'enforce' && src.length > opts.budget.maxBytes) {
    return { styles: { hasStyles: false, ruleCount: 0 }, imports: [], violations: ['MAX'] };
  }
  return { styles: { hasStyles: true, ruleCount: 1 }, imports: [], violations: [] };
}`,
      'test/compiler.test.mjs': `test('over budget still has styles', () => {
  const p = explainPlan('<style>a{}</style>xxxx', { budgetMode: 'enforce', budget: { maxBytes: 5 } });
  assert.equal(p.violations.length, 1);
  assert.equal(p.styles.hasStyles, true);
});`,
    },
  },
  {
    name: 'tn-js-explain-no-early-stub',
    expect: null,
    files: {
      'src/compiler.mjs': `export function explainPlan(src, opts) {
  const parsed = parse(src);
  return { styles: parsed.styles, violations: src.length > opts.maxBytes ? ['MAX'] : [] };
}`,
      'test/compiler.test.mjs': `test('ok', () => { assert.ok(explainPlan('x', { maxBytes: 10 })); });`,
    },
  },
  {
    name: 'tn-py-translate-map-wired-both-paths',
    expect: null,
    files: {
      'pkg/policies.py': `def explain_query(sql, policy, namespace_translate_map=None): return namespace_translate_map`,
      'pkg/executor.py': `def execute(sql, policy, namespace_translate_map=None): return check_policy(sql, policy, namespace_translate_map)`,
      'tests/test_policies.py': `def test_ok(): assert True`,
    },
  },
  {
    name: 'tn-py-translate-map-live-denial-tested',
    expect: null,
    files: {
      'pkg/policies.py': `def explain_query(sql, policy, namespace_translate_map=None): return namespace_translate_map`,
      'pkg/executor.py': `def execute(sql, policy, **kw): return check_policy(sql, policy, **kw)`,
      'tests/test_policies.py': `def test_live_denial():
    with pytest.raises(PolicyError):
        ex.execute("SELECT 1", namespace_translate_map={"a": "b"})`,
    },
  },
  {
    name: 'tn-js-cached-delegate-with-warm-then-nested-test',
    expect: null,
    files: {
      'src/mapper.mjs': `export class Mapper {
  constructor() { this._delegateCache = new Map(); }
  resolve(t, xf) { return this._delegateCache.get(t) || chainTransform(xf, (k) => k); }
}`,
      'test/mapper.test.mjs': `test('warm inner then nested outer matches cold mapper', () => {
  const warm = new Mapper();
  warm.serialize('Inner', { a: 1 });
  const got = warm.serialize('Outer', { mid: { a: 1 } });
  const cold = new Mapper();
  assert.deepStrictEqual(got, cold.serialize('Outer', { mid: { a: 1 } }));
});`,
    },
  },
  {
    name: 'tn-go-cache-without-hierarchical-transform',
    expect: null,
    files: {
      'pkg/cache.go': `package pkg
func (m *Mapper) get(k string) any { return m.codecCache[k] }`,
      'pkg/cache_test.go': `func TestGet(t *testing.T) { if m.get("a") != nil { t.Fatal("x") } }`,
    },
  },
  {
    name: 'tn-rust-unrelated-lifetimes',
    expect: null,
    files: {
      'src/ast.rs': `pub fn walk<'a>(node: &'a Node<'a>) -> &'a str { node.name }`,
      'tests/ast_test.rs': `#[test] fn test_walk() { assert_eq!(walk(&n), "x"); }`,
    },
  },
  {
    name: 'tn-py-pure-math-library',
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
  const det = detectExceptionScopeAndCachedDelegate({ patchText: makePatch(fx.files) });
  if (fx.expect) {
    if (det.triggers.includes(fx.expect)) tp += 1;
    else {
      fn += 1;
      assert.fail(`Synthetic FN on ${fx.name}: expected ${fx.expect}, got ${JSON.stringify(det.triggers)}`);
    }
    assert.ok(buildReviewerCounterDerivationBlock(det).includes('[reviewer-counter-derivation-audit]'));
  } else {
    if (!det.triggered) tn += 1;
    else {
      fp += 1;
      assert.fail(`Synthetic FP on ${fx.name}: got ${JSON.stringify(det.triggers)}`);
    }
  }
}
console.log(`Study 25 Synthetic Matrix (${SYNTHETIC.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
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

    // 3a. Existing unit suite MUST pass at F0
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
    const det = detectExceptionScopeAndCachedDelegate({ patchText: livePatch, cwd: dir });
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
      const op = join(dir, '__oracle_s25.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s25.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s25.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s25.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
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

for (const task of TASKS_25) runWorkspaceCheck(task);
console.log(
  `Study 25 Executable Workspaces (${TASKS_25.length} repos: Node/Python/Go): 6/6 targets flagged & oracle-failing, 2/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4. Archived Real-Run Replay (010 + 009 Corpus — if present locally)
// ============================================================================
const ARCHIVE_ROOT = join(homedir(), 'tmp-analysis');
const RUN_DIRS = [
  { tag: '010', root: join(ARCHIVE_ROOT, 'run-2026-12-31-2') },
  { tag: '009', root: join(ARCHIVE_ROOT, 'run-2026-12-31') },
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

const WARM_NESTED_JAVA_TEST_PATCH = `diff --git a/src/test/java/WarmNestedReuseTest.java b/src/test/java/WarmNestedReuseTest.java
--- /dev/null
+++ b/src/test/java/WarmNestedReuseTest.java
@@ -0,0 +1,11 @@
+@Test
+public void testWarmInnerThenNestedOuterMatchesCold() throws Exception {
+    ObjectMapper warm = new ObjectMapper();
+    warm.writeValueAsString(new Inner("a"));
+    String warmNested = warm.writeValueAsString(new Outer(new Middle(new Inner("a"))));
+    ObjectMapper cold = new ObjectMapper();
+    String coldNested = cold.writeValueAsString(new Outer(new Middle(new Inner("a"))));
+    assertEquals(coldNested, warmNested);
+}
`;

const realRuns = collectP2Runs();
if (realRuns.length > 0) {
  let targetTp = 0;
  let matchedTwinTn = 0;
  let otherTargetRuns = 0;
  let controlFp = 0;
  let controlTn = 0;

  for (const r of realRuns) {
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectExceptionScopeAndCachedDelegate({ patchText: f0Text }) : null;
    const detFin = detectExceptionScopeAndCachedDelegate({ patchText: finText });

    const isSvelte2 =
      r.tag === '010' &&
      r.model === 'muse-ember-1.1' &&
      /ts-svelte-compiler-policy-budgets-explain/.test(r.task) &&
      r.arm === 'p2-default-pack-second';
    const isSqla1 =
      r.tag === '010' &&
      r.model === 'muse-ember-1.1' &&
      /py-sqlalchemy-policy-budgets-explain/.test(r.task) &&
      r.arm === 'p2-default-pack';
    const isSqla2 =
      r.tag === '010' &&
      r.model === 'muse-ember-1.1' &&
      /py-sqlalchemy-policy-budgets-explain/.test(r.task) &&
      r.arm === 'p2-default-pack-second';
    const isJacksonEmber =
      r.tag === '010' && r.model === 'muse-ember-1.1' && /java-jackson-atomic-updates/.test(r.task);
    const isJackson009Ds =
      r.tag === '009' && r.model === 'deepseek-flash' && /java-jackson-atomic-updates/.test(r.task);
    const isOtherTargetTask =
      /ts-svelte-compiler-policy-budgets-explain|py-sqlalchemy-policy-budgets-explain|java-jackson-atomic-updates/.test(
        r.task,
      ) &&
      !isSvelte2 &&
      !isSqla1 &&
      !isSqla2 &&
      !isJacksonEmber &&
      !isJackson009Ds;

    if (isSvelte2) {
      assert.equal(detF0?.triggered, false, `Svelte 2 010 F0 MUST stay silent, got ${detF0?.triggers}`);
      assert.ok(
        detFin.triggers.includes('explain_early_stub_and_enforcement_option_parity'),
        `Svelte 2 010 Final MUST fire Sub-check A!`,
      );
      matchedTwinTn += 1;
      targetTp += 1;
    } else if (isSqla1) {
      assert.equal(detFin.triggered, false, `SQLAlchemy 1 010 [6/6] MUST stay silent, got ${detFin.triggers}`);
      matchedTwinTn += 1;
    } else if (isSqla2) {
      assert.ok(
        detFin.triggers.includes('explain_early_stub_and_enforcement_option_parity'),
        `SQLAlchemy 2 010 Final MUST fire Sub-check A!`,
      );
      targetTp += 1;
    } else if (isJacksonEmber) {
      assert.ok(
        detFin.triggers.includes('cached_delegate_hierarchical_composition_check'),
        `Jackson 010 (${r.arm}) MUST fire Sub-check B!`,
      );
      targetTp += 1;
    } else if (isJackson009Ds) {
      const detWithWarmTest = detectExceptionScopeAndCachedDelegate({
        patchText: finText + '\n' + WARM_NESTED_JAVA_TEST_PATCH,
      });
      assert.equal(
        detWithWarmTest.triggered,
        false,
        `DeepSeek Jackson 009 [6/6] + warm-then-nested test MUST stay silent, got ${detWithWarmTest.triggers}`,
      );
      matchedTwinTn += 1;
    } else if (isOtherTargetTask) {
      // These attempts lack an independent label, regardless of whether the detector fired.
      otherTargetRuns += 1;
    } else {
      const fired = Boolean(detF0?.triggered || detFin.triggered);
      if (fired) controlFp += 1;
      else controlTn += 1;
      assert.equal(
        fired,
        false,
        `False positive on unrelated run ${r.tag} ${r.model} ${r.task} (${r.arm}): F0=${detF0?.triggers} final=${detFin.triggers}`,
      );
    }

    console.log(
      `  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) -> F0:${detF0 ? (detF0.triggered ? detF0.triggers.join('+') : 'clean') : 'n/a'} | final:${detFin.triggered ? detFin.triggers.join('+') : 'clean'}`,
    );
  }

  // Also check Svelte Vanilla 2 010 [6/6] explicitly
  const svV2 = join(
    ARCHIVE_ROOT,
    'run-2026-12-31-2',
    'machine-3',
    'muse-ember-1.1',
    'ts-svelte-compiler-policy-budgets-explain',
    'p0-stock',
    'ts-svelte-compiler-policy-budgets-explain',
    'p0-stock-2',
    'candidate.patch',
  );
  if (existsSync(svV2)) {
    const detSvV2 = detectExceptionScopeAndCachedDelegate({ patchText: readFileSync(svV2, 'utf8') });
    assert.equal(detSvV2.triggered, false, `Svelte Vanilla 2 [6/6] MUST stay silent, got ${detSvV2.triggers}`);
    matchedTwinTn += 1;
    console.log(`  - 010 | muse-ember-1.1 | ts-svelte (p0-stock-2 Vanilla 2 [6/6]) -> clean`);
  }

  console.log(
    `Study 25 Real Replay (${realRuns.length + (existsSync(svV2) ? 1 : 0)} runs; Targets TP=${targetTp}, Matched Clean Twins TN=${matchedTwinTn}, Other target-family runs=${otherTargetRuns}, Unrelated Controls FP=${controlFp} TN=${controlTn}).`,
  );
  assert.equal(targetTp, 4, `Expected 4 target TPs (Svelte2, SQLA2, Jackson1, Jackson2), got ${targetTp}`);
  assert.equal(matchedTwinTn, 4, `Expected 4 matched clean twin TNs (Svelte2 F0, Svelte Vanilla 2, SQLA1, DS Jackson 009 + warm test), got ${matchedTwinTn}`);
  assert.equal(controlFp, 0);
  assert.equal(controlTn, 56, 'Expected all unrelated controls from archives 010 and 009');
}

console.log(`Study 25 check.mjs OK in ${Date.now() - t0}ms.`);
