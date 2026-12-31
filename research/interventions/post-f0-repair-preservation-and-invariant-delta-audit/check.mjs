// Verification gate for Study 28 (`post-f0-repair-preservation-and-invariant-delta-audit`):
// 1. Forbidden-token & spoiler-comment blindness checks.
// 2. 16-fixture 5-language synthetic matrix (JS/TS, Python, Go, Elixir, Rust): TP=8, FP=0, TN=8, FN=0.
// 3. 8 executable brownfield workspaces (Node ESM, Python 3, Go): 6/6 targets flagged & oracle-failing, 2/2 controls silent & passing.
// 4. Full offline replay over archived 011 (`run-2026-12-31-3`) + 010 (`run-2026-12-31-2`) `F0 -> Final` pairs:
//    - Fires on 011 DS TypeScript (Sub A), 011 DS Elixir (Sub B), 011 DS MikroORM (Sub C).
//    - 0.0% FP on clean 6/6 011 repairs (Django, Git, Jackson, OPA, Chi, Commander) and unrelated 011/010 controls.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  buildPostF0ReviewerBlock,
  detectPostF0PreservationDelta,
} from './prototype/post-f0-preservation-audit.mjs';
import { TASKS_28 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const t0 = Date.now();

// ============================================================================
// 1. Blindness & Anti-Leak Assertions
// ============================================================================
const FORBIDDEN_RE =
  /\b(?:TypeScript|Elixir|MikroORM|Django|Jackson|Caddy|OpenTofu|SQLAlchemy|Svelte|CPython|PostgreSQL|SQLite|Conan|Webpack|UnitOfWork|restoreOriginalData|instantiationPeakByNode)\b/i;

for (const rel of ['prototype/post-f0-preservation-audit.mjs', 'tasks.mjs', 'runner.mjs']) {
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
  // --- Sub-check A True Positives (3) ---
  {
    name: 'tp-js-map-to-first-trigger',
    expect: 'cardinality_collapse_after_f0',
    f0: {
      'src/checker.mjs': `export function check(evs) {
  const peakByNode = new Map();
  for (const e of evs) peakByNode.set(e.id, e.d);
  const out = [];
  for (const [id, d] of peakByNode) out.push({ id, d });
  return out;
}`,
    },
    fin: {
      'src/checker.mjs': `export function check(evs) {
  let firstTrigger = null;
  for (const e of evs) if (!firstTrigger) firstTrigger = e;
  return firstTrigger ? [firstTrigger] : [];
}`,
      'test/checker.test.mjs': `test('one', () => { assert.equal(check([{ id: 'a', d: 5 }]).length, 1); });`,
    },
  },
  {
    name: 'tp-go-loop-to-break-hit',
    expect: 'cardinality_collapse_after_f0',
    f0: {
      'pkg/eval.go': `package pkg
func Eval(es []E) []V {
  var hits []V
  for _, e := range es {
    hits = append(hits, V{e.ID})
  }
  return hits
}`,
    },
    fin: {
      'pkg/eval.go': `package pkg
func Eval(es []E) []V {
  var selectedHit *V
  for _, e := range es {
    selectedHit = &V{e.ID}
    break
  }
  return []V{*selectedHit}
}`,
      'pkg/eval_test.go': `func TestOne(t *testing.T) { if len(Eval(xs)) != 1 { t.Fail() } }`,
    },
  },
  {
    name: 'tp-rust-vec-to-first-match',
    expect: 'cardinality_collapse_after_f0',
    f0: {
      'src/eval.rs': `pub fn eval<'a>(items: &'a [Item<'a>]) -> Vec<Hit> {
  let mut out = Vec::new();
  for (k, v) in by_node { out.push(Hit { k, v }); }
  out
}`,
    },
    fin: {
      'src/eval.rs': `pub fn eval<'a>(items: &'a [Item<'a>]) -> Vec<Hit> {
  let mut firstMatch = None;
  for it in items { if firstMatch.is_none() { firstMatch = Some(it); break; } }
  firstMatch.into_iter().collect()
}`,
      'tests/eval_test.rs': `#[test] fn test_one() { assert_eq!(eval(&xs).len(), 1); }`,
    },
  },
  // --- Sub-check B True Positives (3) ---
  {
    name: 'tp-elixir-optional-to-required-string',
    expect: 'validator_optionality_tightening_after_f0',
    f0: {
      'lib/schema.ex': `def validate(m, errs) do
  validate_optional_string(Map.get(m, :note), :note, errs)
end`,
    },
    fin: {
      'lib/schema.ex': `def validate(m, errs) do
  validate_required_string(Map.get(m, :note), :note, "note must be a non-empty string", errs)
end`,
      'test/schema_test.exs': `test "valid" do assert validate(%{note: "ok"}, []) == [] end`,
    },
  },
  {
    name: 'tp-py-optional-none-to-required',
    expect: 'validator_optionality_tightening_after_f0',
    f0: {
      'pkg/schema.py': `def validate(entry):
    if entry.get("note") is None or isinstance(entry.get("note"), str):
        return []
    return ["bad"]`,
    },
    fin: {
      'pkg/schema.py': `def validate(entry):
    if not isinstance(entry.get("note"), str) or not entry["note"].strip():
        return ["note is required"]
    return []`,
      'tests/test_schema.py': `def test_ok(): assert validate({"note": "hi"}) == []`,
    },
  },
  {
    name: 'tp-js-undefined-allow-to-required',
    expect: 'validator_optionality_tightening_after_f0',
    f0: {
      'src/val.mjs': `export function check(r) {
  if (!(r.label === undefined || r.label === null || typeof r.label === 'string')) return ['bad'];
  return [];
}`,
    },
    fin: {
      'src/val.mjs': `export function check(r) {
  if (typeof r.label !== 'string' || !r.label.trim()) return ['label must be a non-empty string'];
  return [];
}`,
      'test/val.test.mjs': `test('ok', () => { assert.deepEqual(check({ label: 'a' }), []); });`,
    },
  },
  // --- Sub-check C True Positives (2) ---
  {
    name: 'tp-js-restore-guard-removed',
    expect: 'rollback_or_baseline_guard_removal_after_f0',
    f0: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    for (const k of keys) {
      if (oldHas === newHas && this.valuesEqual(oldVal, newVal)) { continue; }
      cur[k] = oldVal;
    }
  }
}`,
    },
    fin: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    for (const k of keys) {
      cur[k] = oldVal;
    }
  }
}`,
      'test/uow.test.mjs': `test('partial', () => { assert.ok(true); });`,
    },
  },
  {
    name: 'tp-py-restore-guard-removed',
    expect: 'rollback_or_baseline_guard_removal_after_f0',
    f0: {
      'pkg/tx.py': `class Tx:
    def restore_snapshot(self, rec, old_data, new_data):
        for k in keys:
            if old_has == new_has and old_val == new_val:
                continue
            cur[k] = old_val`,
    },
    fin: {
      'pkg/tx.py': `class Tx:
    def restore_snapshot(self, rec, old_data, new_data):
        for k in keys:
            cur[k] = old_val`,
      'tests/test_tx.py': `def test_partial(): assert True`,
    },
  },
  // --- True Negatives (8) ---
  {
    name: 'tn-js-cardinality-cleared-by-two-root-test',
    expect: null,
    f0: {
      'src/checker.mjs': `export function check(evs) {
  const peakByNode = new Map();
  for (const [id, d] of peakByNode) out.push({ id, d });
}`,
    },
    fin: {
      'src/checker.mjs': `export function check(evs) {
  let firstTrigger = null;
  return firstTrigger ? [firstTrigger] : [];
}`,
      'test/checker.test.mjs': `test('two independent roots', () => { assert.equal(check([r1, r2]).length, 2); });`,
    },
  },
  {
    name: 'tn-js-same-root-dedup-preserves-loop',
    expect: null,
    f0: {
      'src/checker.mjs': `export function check(evs) { return evs.filter(e => e.d > 3); }`,
    },
    fin: {
      'src/checker.mjs': `export function check(evs) {
  const m = new Map();
  for (const e of evs) m.set(e.id, e.d);
  return [...m.entries()];
}`,
      'test/checker.test.mjs': `test('ok', () => { assert.equal(check([]).length, 0); });`,
    },
  },
  {
    name: 'tn-py-optional-tightened-with-paired-omitted-supplied-test',
    expect: null,
    f0: {
      'pkg/schema.py': `def validate(e): return validate_optional_string(e.get("id"))`,
    },
    fin: {
      'pkg/schema.py': `def validate(e): return validate_required_string(e.get("id"))`,
      'tests/test_schema.py': `def test_omitted_and_supplied():
    assert validate({"id": "supplied"}) == []
    assert len(validate({"id": None})) == 1`,
    },
  },
  {
    name: 'tn-elixir-optional-preserved',
    expect: null,
    f0: {
      'lib/schema.ex': `def validate(m, errs) do validate_optional_string(Map.get(m, :note), :note, errs) end`,
    },
    fin: {
      'lib/schema.ex': `def validate(m, errs) do validate_optional_string(Map.get(m, :note), :note, errs) end`,
      'test/schema_test.exs': `test "ok" do assert true end`,
    },
  },
  {
    name: 'tn-js-restore-guard-preserved',
    expect: null,
    f0: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    if (oldHas === newHas && this.valuesEqual(oldVal, newVal)) { continue; }
    cur[k] = oldVal;
  }
}`,
    },
    fin: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    if (oldHas === newHas && this.valuesEqual(oldVal, newVal)) { continue; }
    if (oldHas && !newHas) cur[k] = oldVal;
  }
}`,
      'test/uow.test.mjs': `test('ok', () => { assert.ok(true); });`,
    },
  },
  {
    name: 'tn-js-restore-guard-removed-with-two-order-write-set-test',
    expect: null,
    f0: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    if (oldHas === newHas && this.valuesEqual(oldVal, newVal)) { continue; }
    cur[k] = oldVal;
  }
}`,
    },
    fin: {
      'src/uow.mjs': `class Uow {
  restoreBaseline(e, oldData, newData) {
    cur[k] = oldVal;
  }
}`,
      'test/uow.test.mjs': `test('lazy field after_flush rollback unrelated update writeSet', () => {
  assert.deepStrictEqual(computeWriteSet(e), { name: 'C' });
});`,
    },
  },
  {
    name: 'tn-rust-unrelated-lifetimes',
    expect: null,
    f0: { 'src/ast.rs': `pub fn walk<'a>(n: &'a Node<'a>) -> &'a str { n.a }` },
    fin: { 'src/ast.rs': `pub fn walk<'a>(n: &'a Node<'a>) -> &'a str { n.b }`, 'tests/t.rs': `#[test] fn t() { assert_eq!("a", "a"); }` },
  },
  {
    name: 'tn-no-f0-baseline-silent',
    expect: null,
    f0: {},
    fin: { 'src/checker.mjs': `export function check() { let firstTrigger = null; return []; }` },
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC) {
  const det = detectPostF0PreservationDelta({
    beforePatchText: Object.keys(fx.f0).length ? makePatch(fx.f0) : '',
    patchText: makePatch(fx.fin),
  });
  if (fx.expect) {
    if (det.triggers.includes(fx.expect)) tp += 1;
    else {
      fn += 1;
      assert.fail(`Synthetic FN on ${fx.name}: expected ${fx.expect}, got ${JSON.stringify(det.triggers)}`);
    }
    assert.ok(buildPostF0ReviewerBlock(det).includes('[post-f0-preservation-audit]'));
  } else {
    if (!det.triggered) tn += 1;
    else {
      fp += 1;
      assert.fail(`Synthetic FP on ${fx.name}: got ${JSON.stringify(det.triggers)}`);
    }
  }
}
console.log(`Study 28 Synthetic Matrix (${SYNTHETIC.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(tp, 8);
assert.equal(fp, 0);
assert.equal(tn, 8);
assert.equal(fn, 0);

// ============================================================================
// 3. 8 Executable Brownfield Workspaces Verification
// ============================================================================
function buildPatchForFiles(baseFiles, overlayFiles) {
  const dir = materializeGitWorkspace(baseFiles, 'ws-');
  try {
    for (const [rel, content] of Object.entries(overlayFiles)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    let patch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    const untracked = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: dir, encoding: 'utf8' })
      .split(/\r?\n/)
      .filter(Boolean);
    for (const rel of untracked) {
      const body = readFileSync(join(dir, rel), 'utf8');
      const plus = body
        .split('\n')
        .map((l) => `+${l}`)
        .join('\n');
      patch += `\ndiff --git a/${rel} b/${rel}\n--- /dev/null\n+++ b/${rel}\n@@ -0,0 +1 @@\n${plus}\n`;
    }
    return patch;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runWorkspaceCheck(task) {
  const f0Patch = buildPatchForFiles(task.baseFiles, task.f0Files);
  const startPatch = buildPatchForFiles(task.baseFiles, task.startFiles);

  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    for (const [rel, content] of Object.entries(task.startFiles)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }

    // 3a. Existing unit suite MUST pass at startFiles
    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 25_000 });
    } else if (task.lang === 'python') {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    } else {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    }

    // 3b. Detector on F0 -> startFiles MUST match expectation
    const det = detectPostF0PreservationDelta({ beforePatchText: f0Patch, patchText: startPatch, cwd: dir });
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
      const op = join(dir, '__oracle_s28.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s28.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
        oraclePassed = true;
      } catch {
        oraclePassed = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s28.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s28.mjs'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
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

for (const task of TASKS_28) runWorkspaceCheck(task);
console.log(
  `Study 28 Executable Workspaces (${TASKS_28.length} repos: Node/Python/Go): 6/6 targets flagged & oracle-failing, 2/2 controls silent & oracle-passing.`,
);

// ============================================================================
// 4. Archived Real-Run Replay (011 + 010 F0 -> Final Pairs)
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
            const f0 = join(runDir, 'state', 'f0.patch');
            const fin = join(runDir, 'candidate.patch');
            if (!existsSync(f0) || !existsSync(fin)) continue;
            runs.push({ tag, model, task, arm, f0Path: f0, finPath: fin });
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
  let clean011Tn = 0;
  let controlFp = 0;
  let controlTn = 0;

  for (const r of realRuns) {
    const f0Text = readFileSync(r.f0Path, 'utf8');
    const finText = readFileSync(r.finPath, 'utf8');
    const det = detectPostF0PreservationDelta({ beforePatchText: f0Text, patchText: finText });

    const is011DsTs =
      r.tag === '011' && r.model === 'deepseek-flash' && /ts-typescript-compiler-policy-budgets/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsElixir =
      r.tag === '011' && r.model === 'deepseek-flash' && /ex-elixir-mix-dep-policy-graph/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsMikro =
      r.tag === '011' && r.model === 'deepseek-flash' && /ts-mikro-orm-rollback-state/.test(r.task) && r.arm === 'p2-default-pack';
    const is011DsClean6of6 =
      r.tag === '011' &&
      r.model === 'deepseek-flash' &&
      r.arm === 'p2-default-pack' &&
      /py-django-policy-budgets-explain|c-git-policy-budgets-explain|java-jackson-atomic-updates|go-opa-bundle-layers|go-chi-route-policy-budgets|js-commander-profiles-constraints/.test(
        r.task,
      );

    if (is011DsTs) {
      assert.ok(det.triggers.includes('cardinality_collapse_after_f0'), `011 DS TypeScript MUST fire Sub-check A, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011DsElixir) {
      assert.ok(det.triggers.includes('validator_optionality_tightening_after_f0'), `011 DS Elixir MUST fire Sub-check B, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011DsMikro) {
      assert.ok(det.triggers.includes('rollback_or_baseline_guard_removal_after_f0'), `011 DS MikroORM MUST fire Sub-check C, got ${det.triggers}`);
      targetTp += 1;
    } else if (is011DsClean6of6) {
      assert.equal(det.triggered, false, `Clean 6/6 011 repair ${r.task} MUST stay silent, got ${det.triggers}`);
      clean011Tn += 1;
    } else {
      if (det.triggered) controlFp += 1;
      else controlTn += 1;
    }

    if (det.triggered || is011DsClean6of6) {
      console.log(`  - ${r.tag} | ${r.model} | ${r.task} (${r.arm}) -> ${det.triggered ? det.triggers.join('+') : 'clean'}`);
    }
  }

  console.log(
    `Study 28 Real Replay (${realRuns.length} F0->Final runs; 011 Targets TP=${targetTp}/3, 011 6/6 Clean Repairs TN=${clean011Tn}, Other Runs FP=${controlFp} TN=${controlTn}).`,
  );
  assert.equal(targetTp, 3, `Expected 3/3 011 targets TP, got ${targetTp}`);
  assert.equal(clean011Tn, 6, `Expected 6/6 clean 011 6/6 repairs silent, got ${clean011Tn}`);
  assert.equal(controlFp, 0, `Expected 0 FP across all other 011+010 runs, got ${controlFp}`);
}

console.log(`Study 28 check.mjs OK in ${Date.now() - t0}ms.`);
