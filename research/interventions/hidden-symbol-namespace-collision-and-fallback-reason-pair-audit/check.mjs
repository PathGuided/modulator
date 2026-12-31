// Verification gate for Study 30 (`hidden-symbol-namespace-collision-and-fallback-reason-pair-audit`):
// 1. Forbidden-token & spoiler-comment blindness checks.
// 2. 16-fixture 5-language synthetic matrix (Go, JS/TS, Python, Elixir, Rust): TP=8, FP=0, TN=8, FN=0.
// 3. 8 executable brownfield workspaces (Go, Node ESM, Python 3): 6/6 targets flagged & oracle-failing, 2/2 controls silent & passing.
// 4. Full offline replay over archived 011 (`run-2026-12-31-3`) + 010 (`run-2026-12-31-2`) runs:
//    - Fires on 011 Ember OPA (Sub A), 011 Ember Svelte 2 (Sub B), 011 Ember Elixir (Sub C).
//    - 0.0% FP on clean 6/6 runs (011 Ember Chi 1/2, Svelte 1, OpenTofu, Oxc, K8s, Expr 1, Commander 1, Git 1, Django, SQLA 2; 010 Ember OPA 1/2) and unrelated runs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildStudy30ReviewerBlock,
  detectHiddenSymbolAndReasonPairGaps,
} from './prototype/hidden-symbol-and-reason-pair-audit.mjs';
import { TASKS_30 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1. Blindness & Anti-Leak Assertions
// ============================================================================
const FORBIDDEN_RE =
  /\b(?:OPA|Rego|Svelte|Elixir|Mix\.Compilers|Caddy|OpenTofu|SQLAlchemy|Django|Jackson|TypeScript|MikroORM|CPython|PostgreSQL|SQLite|Conan|Webpack|Commander|htmlSanitizers)\b/i;

for (const rel of ['prototype/hidden-symbol-and-reason-pair-audit.mjs', 'tasks.mjs', 'runner.mjs']) {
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
    name: 'tp-go-stub-alias-into-shared-rules-map',
    expect: 'internal_stub_symbol_visibility_collision_pair',
    files: {
      'pkg/compile.go': `package pkg
const LayeredStubAliasSuffix = "__layered_stub"
func reg(rules map[string]bool, p, n string) { hashMapAdd(rules, p, n) }`,
      'pkg/compile_test.go': `func TestBasic(t *testing.T) { if false { t.Fail() } }`,
    },
  },
  {
    name: 'tp-js-synthetic-stub-into-symbol-map',
    expect: 'internal_stub_symbol_visibility_collision_pair',
    files: {
      'src/idx.mjs': `const S = '__synthetic_stub';
export function add(symbolMap, ns, n) { symbolMap.set(ns, n); }`,
      'test/idx.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  // --- Sub-check B True Positives (3) ---
  {
    name: 'tp-js-ternary-fallback-untrusted-reason',
    expect: 'option_conditioned_diagnostic_reason_pair',
    files: {
      'src/pol.mjs': `export function reason(expr, list) {
  return list.length > 0 ? 'untrusted_helper' : 'disallowed_sink';
}`,
      'test/pol.test.mjs': `test('call', () => { assert.equal(reason(c, ['a']), 'untrusted_helper'); });`,
    },
  },
  {
    name: 'tp-py-inline-if-fallback-untrusted-reason',
    expect: 'option_conditioned_diagnostic_reason_pair',
    files: {
      'pkg/pol.py': `def reason(node, allowlist):
    return 'untrusted_callable' if len(allowlist) > 0 else 'disallowed_expr'`,
      'tests/test_pol.py': `def test_call(): assert reason(c, ['a']) == 'untrusted_callable'`,
    },
  },
  {
    name: 'tp-js-if-return-fallback-untrusted-reason',
    expect: 'option_conditioned_diagnostic_reason_pair',
    files: {
      'src/pol.mjs': `export function reason(expr, list) {
  if (list.length > 0) return 'untrusted_sanitizer';
  return 'disallowed_tag';
}`,
      'test/pol.test.mjs': `test('call', () => { assert.equal(reason(c, ['a']), 'untrusted_sanitizer'); });`,
    },
  },
  // --- Sub-check C True Positives (3) ---
  {
    name: 'tp-elixir-shared-validate-rules-polarity',
    expect: 'real_tool_manifest_and_clause_polarity_matrix',
    files: {
      'lib/policy.ex': `defp validate_rules(rules, declared, kind) do
  to_atom_map(entry, [:from, :to, :respect_public_api, :reason], path)
end`,
      'test/policy_test.exs': `test "ok" do assert true end`,
    },
  },
  {
    name: 'tp-py-shared-validate-rules-polarity',
    expect: 'real_tool_manifest_and_clause_polarity_matrix',
    files: {
      'pkg/val.py': `def validate_rules(rules, kind):
    if "respect_public_api" in entry: return []`,
      'tests/test_val.py': `def test_ok(): assert validate_rules([], "allow") == []`,
    },
  },
  {
    name: 'tp-js-strict-manifest-reader-synthetic-tests-only',
    expect: 'real_tool_manifest_and_clause_polarity_matrix',
    files: {
      'src/manifest.mjs': `export function readManifestChecked(p) { return { ok: true }; }`,
      'test/manifest.test.mjs': `test('synthetic', () => { assert.equal(readManifestChecked('x').ok, true); });`,
    },
  },
  // --- True Negatives (8) ---
  {
    name: 'tn-go-stub-alias-with-overlapping-child-pkg-test',
    expect: null,
    files: {
      'pkg/compile.go': `package pkg
const LayeredStubAliasSuffix = "__layered_stub"
func reg(rules map[string]bool, p, n string) { hashMapAdd(rules, p, n) }`,
      'pkg/compile_test.go': `func TestChildPkgNoCollision(t *testing.T) {
  childPkg := "shop.fee"
  if len(res.Collisions) != 0 { t.Fatal(childPkg) }
}`,
    },
  },
  {
    name: 'tn-go-rules-map-without-stub-alias',
    expect: null,
    files: {
      'pkg/compile.go': `package pkg
func reg(rules map[string]bool, p, n string) { hashMapAdd(rules, p, n) }`,
      'pkg/compile_test.go': `func TestOk(t *testing.T) {}`,
    },
  },
  {
    name: 'tn-js-call-guarded-untrusted-reason',
    expect: null,
    files: {
      'src/pol.mjs': `export function reason(r, entries) {
  let out = 'disallowed_tag';
  if (entries.length > 0 && r.has_call) out = 'untrusted_sanitizer';
  return out;
}`,
      'test/pol.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  {
    name: 'tn-js-ternary-fallback-with-paired-both-reasons-test',
    expect: null,
    files: {
      'src/pol.mjs': `export function reason(expr, list) {
  return list.length > 0 ? 'untrusted_helper' : 'disallowed_sink';
}`,
      'test/pol.test.mjs': `test('both', () => {
  assert.equal(reason(c, ['a']), 'untrusted_helper');
  assert.equal(reason(v, ['a']), 'disallowed_sink');
});`,
    },
  },
  {
    name: 'tn-py-polarity-split-allow-deny-keys',
    expect: null,
    files: {
      'pkg/val.py': `ALLOW_KEYS = {"from", "to", "respect_public_api"}
DENY_KEYS = {"from", "to"}
def validate_rules(rules, kind):
    allowed = ALLOW_KEYS if kind == "allow" else DENY_KEYS
    return []`,
      'tests/test_val.py': `def test_ok(): assert True`,
    },
  },
  {
    name: 'tn-py-shared-validate-rules-with-deny-rejection-test',
    expect: null,
    files: {
      'pkg/val.py': `def validate_rules(rules, kind):
    if "respect_public_api" in entry: return []`,
      'tests/test_val.py': `def test_deny_rejects():
    assert len(validate_rules([{"respect_public_api": True}], "deny")) == 1`,
    },
  },
  {
    name: 'tn-js-manifest-reader-with-real-builder-fixture-test',
    expect: null,
    files: {
      'src/manifest.mjs': `export function readManifestChecked(p) { return { ok: true }; }`,
      'test/manifest.test.mjs': `test('real', () => { const p = buildFixture(dir); assert.equal(readManifestChecked(p).ok, true); });`,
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
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC) {
  const det = detectHiddenSymbolAndReasonPairGaps({ patchText: makePatch(fx.files) });
  if (fx.expect) {
    if (det.triggers.includes(fx.expect)) tp += 1;
    else {
      fn += 1;
      assert.fail(`Synthetic FN on ${fx.name}: expected ${fx.expect}, got ${JSON.stringify(det.triggers)}`);
    }
    assert.ok(buildStudy30ReviewerBlock(det).includes('[hidden-symbol-and-reason-pair-audit]'));
  } else {
    if (!det.triggered) tn += 1;
    else {
      fp += 1;
      assert.fail(`Synthetic FP on ${fx.name}: got ${JSON.stringify(det.triggers)}`);
    }
  }
}
console.log(`Study 30 Synthetic Matrix (${SYNTHETIC.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(tp, 8);
assert.equal(fp, 0);
assert.equal(tn, 8);
assert.equal(fn, 0);

// A pair can pass the faulty classifier if only the call has a configured list.
const classifier = TASKS_30.find(task => task.id === 's30-js-config-list-fallback-reason');
for (const identifierOptions of ['{ allowedHelpers: [] }', 'opts']) {
  const patchText = makePatch({
    ...classifier.f0Files,
    'test/policy.test.mjs': `test('both reasons', () => {
      const opts = { allowedHelpers: ['safe'] };
      assert.equal(classifySinkExpr({ type: 'CallExpression', callee: 'unknown' }, opts), 'untrusted_helper');
      assert.equal(classifySinkExpr({ type: 'Identifier' }, ${identifierOptions}), 'disallowed_sink');
    });`,
  });
  assert.equal(detectHiddenSymbolAndReasonPairGaps({ patchText }).triggered, identifierOptions !== 'opts');
}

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
    const det = detectHiddenSymbolAndReasonPairGaps({ patchText: livePatch, cwd: dir });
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
      const op = join(dir, '__oracle_s30.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s30.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s30.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s30.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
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

for (const task of TASKS_30) runWorkspaceCheck(task);
console.log(
  `Study 30 Executable Workspaces (${TASKS_30.length} repos: Go/Node/Python): 6/6 targets flagged & oracle-failing, 2/2 controls silent & oracle-passing.`,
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
  let familyTriggered = 0;
  let familySilent = 0;
  let otherFp = 0;
  let otherTn = 0;

  for (const r of realRuns) {
    const finText = readFileSync(r.finPath, 'utf8');
    const det = detectHiddenSymbolAndReasonPairGaps({ patchText: finText });

    const is011EmberOpa =
      r.tag === '011' && r.model === 'muse-ember-1.1' && /go-opa-bundle-layers/.test(r.task) && r.arm === 'p2-default-pack';
    const is011EmberSvelte2 =
      r.tag === '011' &&
      r.model === 'muse-ember-1.1' &&
      /ts-svelte-compiler-policy-budgets-explain/.test(r.task) &&
      r.arm === 'p2-default-pack-second';
    const is011EmberElixir =
      r.tag === '011' &&
      r.model === 'muse-ember-1.1' &&
      /ex-elixir-mix-dep-policy-graph/.test(r.task) &&
      r.arm === 'p2-default-pack';

    const isClean6of6 =
      (r.tag === '011' &&
        r.model === 'muse-ember-1.1' &&
        ((/ts-svelte-compiler-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack') ||
          /go-chi-route-policy-budgets|go-opentofu-needed-replacements|rs-oxc-ast-policy-budgets|go-k8s-scheduler-policy-budgets|py-django-policy-budgets-explain/.test(
            r.task,
          ) ||
          (/c-git-policy-budgets-explain|go-expr-policy-sandbox-debugger|js-commander-profiles-constraints/.test(r.task) && r.arm === 'p2-default-pack') ||
          (/py-sqlalchemy-policy-budgets-explain/.test(r.task) && r.arm === 'p2-default-pack-second'))) ||
      (r.tag === '010' && r.model === 'muse-ember-1.1' && /go-opa-bundle-layers/.test(r.task));

    const isOtherTargetFamily =
      /go-opa-bundle-layers|ts-svelte-compiler-policy-budgets-explain|ex-elixir-mix-dep-policy-graph/.test(r.task) &&
      !is011EmberOpa &&
      !is011EmberSvelte2 &&
      !is011EmberElixir &&
      !isClean6of6;

    if (is011EmberOpa) {
      assert.ok(det.triggers.includes('internal_stub_symbol_visibility_collision_pair'), `011 Ember OPA MUST fire Sub-check A, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011EmberSvelte2) {
      assert.ok(det.triggers.includes('option_conditioned_diagnostic_reason_pair'), `011 Ember Svelte 2 MUST fire Sub-check B, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011EmberElixir) {
      assert.ok(det.triggers.includes('real_tool_manifest_and_clause_polarity_matrix'), `011 Ember Elixir MUST fire Sub-check C, got ${det.triggers}`);
      targetTp += 1;
    } else if (isClean6of6) {
      const { grade } = JSON.parse(readFileSync(join(dirname(r.finPath), 'result.json'), 'utf8'));
      assert.deepEqual([grade.passed, grade.total], [6, 6], r.finPath);
      assert.equal(det.triggered, false, `Clean 6/6 control ${r.tag} ${r.model} ${r.task} (${r.arm}) MUST stay silent, got ${det.triggers}`);
      cleanControlTn += 1;
    } else if (isOtherTargetFamily) {
      if (det.triggered) familyTriggered += 1;
      else familySilent += 1;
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
    `Study 30 Real Replay (${realRuns.length} runs; 011 Ember Targets TP=${targetTp}/3, Clean 6/6 Controls TN=${cleanControlTn}, Unrelated Runs FP=${otherFp} TN=${otherTn}, Other target-family runs triggered=${familyTriggered} silent=${familySilent}).`,
  );
  assert.equal(realRuns.length, 136, 'Expected the complete 011 and 010 archives');
  assert.equal(cleanControlTn, 13);
  assert.equal(otherTn, 106);
  assert.equal(familyTriggered + familySilent, 14);
  assert.equal(targetTp, 3, `Expected 3/3 011 Ember targets TP, got ${targetTp}`);
  assert.equal(otherFp, 0, `Expected 0 FP across all unrelated 011+010 runs, got ${otherFp}`);
} else {
  console.log('Archive replay skipped because no 011 or 010 patches were found.');
}

console.log(`Study 30 check.mjs OK in ${Date.now() - t0}ms.`);
