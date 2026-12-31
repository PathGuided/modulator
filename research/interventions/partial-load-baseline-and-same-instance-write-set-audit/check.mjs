// Offline verification gate for Study 23 (`partial-load-baseline-and-same-instance-write-set-audit`, <5s)
// Verifies:
//  1) Zero forbidden benchmark/task tokens in prototype & tasks
//  2) 14 synthetic fixtures across 5 languages (TS/JS, Python, Go, Java, Rust): TP=7 FP=0 TN=7 FN=0
//  3) 8 executable brownfield workspaces (6/6 targets flagged & oracle-failing, 2/2 controls silent & passing)
//  4) Real 009 + 006/008 + 005 archive replay (39 runs):
//     - Fires on MikroORM 009 (f0.patch AND candidate.patch, even with split-entity read test present!)
//     - Stays CLEAN on MikroORM 008 (selective per-key restoration passed!)
//     - No false positives across the unrelated runs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectPartialLoadWriteSetAudit } from './prototype/partial-load-write-set-audit.mjs';
import { auditWorkspace } from './workspace-audit.mjs';
import { TASKS_23 } from './tasks.mjs';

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
for (const rel of ['prototype/partial-load-write-set-audit.mjs', 'tasks.mjs']) {
  const src = readFileSync(join(here, rel), 'utf8');
  for (const tok of FORBIDDEN_TOKENS) {
    assert.ok(!src.includes(tok), `Forbidden benchmark token ${JSON.stringify(tok)} found in ${rel}`);
  }
}

// ============================================================================
// 2) 14 Multi-Language Synthetic Fixtures (TS/JS, Python, Go, Java, Rust)
// ============================================================================
const SYNTHETIC_FIXTURES = [
  // --- 7 Positives ---
  {
    id: 'syn-ts-wholesale-original-data-split-entity-test',
    lang: 'ts',
    expected: true,
    patch: `diff --git a/src/journal.ts b/src/journal.ts
--- a/src/journal.ts
+++ b/src/journal.ts
@@ -1,2 +1,11 @@
+function capture(w: any) {
+  return { originalData: snapshotValue(w.originalData), loadedProperties: new Set(w.loadedProperties) };
+}
+function rollback(w: any, snap: any) {
+  w.originalData = snapshotValue(snap.originalData);
+}
diff --git a/tests/rollback.test.ts b/tests/rollback.test.ts
--- a/tests/rollback.test.ts
+++ b/tests/rollback.test.ts
@@ -1,2 +1,10 @@
+test('reading data inside transaction does not create pending writes', async () => {
+  const loadedA = await em.findOne(Item, 1);
+  loadedA.title = 'A2';
+  await em.flush();
+  const readOnly = await em.findOne(Item, 2);
+  await em.rollback();
+  await em.flush();
+  expect(updateQueries.length).toBe(1);
+});
`,
  },
  {
    id: 'syn-js-savepoint-committed-data-overwrite',
    lang: 'js',
    expected: true,
    patch: `diff --git a/src/tx.mjs b/src/tx.mjs
--- a/src/tx.mjs
+++ b/src/tx.mjs
@@ -1,2 +1,9 @@
+export function rollbackSavepoint(rec, saved) {
+  const hydrated = rec.hydratedFields;
+  rec.committedData = structuredClone(saved.committedData);
+  return hydrated;
+}
`,
  },
  {
    id: 'syn-py-session-baseline-deepcopy-overwrite',
    lang: 'python',
    expected: true,
    patch: `diff --git a/orm/journal.py b/orm/journal.py
--- a/orm/journal.py
+++ b/orm/journal.py
@@ -1,2 +1,7 @@
+def rollback(obj, snap):
+    _ = obj.loaded_fields
+    obj.baseline_snapshot = copy.deepcopy(snap.baseline)
`,
  },
  {
    id: 'syn-go-uow-original-data-clone-overwrite',
    lang: 'go',
    expected: true,
    patch: `diff --git a/uow/journal.go b/uow/journal.go
--- a/uow/journal.go
+++ b/uow/journal.go
@@ -1,2 +1,7 @@
+func (j *Journal) Rollback(e *Entity, snap *Snap) {
+    _ = e.LoadedFields
+    e.OriginalData = cloneMap(snap.OriginalData)
+}
`,
  },
  {
    id: 'syn-java-uow-committed-data-overwrite',
    lang: 'java',
    expected: true,
    patch: `diff --git a/src/TxJournal.java b/src/TxJournal.java
--- a/src/TxJournal.java
+++ b/src/TxJournal.java
@@ -1,2 +1,7 @@
+void rollback(EntityState st, Snapshot snap) {
+    Set<String> loaded = st.loadedFields;
+    st.committedData = copyMap(snap.committedData);
+}
`,
  },
  {
    id: 'syn-rs-tx-baseline-clone-overwrite',
    lang: 'rust',
    expected: true,
    patch: `diff --git a/src/journal.rs b/src/journal.rs
--- a/src/journal.rs
+++ b/src/journal.rs
@@ -1,2 +1,7 @@
+fn rollback<'a>(st: &'a mut State, snap: &'a Snap) {
+    let _mask = &st.field_mask;
+    st.baseline_snapshot = clone_map(&snap.baseline_snapshot);
+}
`,
  },
  {
    id: 'syn-ts-missing-positive-post-rollback-edit-control',
    lang: 'ts',
    expected: true,
    patch: `diff --git a/src/journal.ts b/src/journal.ts
--- a/src/journal.ts
+++ b/src/journal.ts
@@ -1,2 +1,6 @@
+function rollback(w: any, snap: any) {
+  const lp = w.loadedProperties;
+  w.originalData = structuredClone(snap.originalData);
+}
diff --git a/tests/rollback.test.ts b/tests/rollback.test.ts
--- a/tests/rollback.test.ts
+++ b/tests/rollback.test.ts
@@ -1,2 +1,11 @@
+test('same instance lazy load excluded from update payload', async () => {
+  x.title = 'A2';
+  await uow.flush();
+  await uow.lazyLoad(x, 'summary');
+  await uow.rollback();
+  const writes = await uow.flush();
+  expect(writes[0].columns).not.toContain('summary');
+});
`,
  },
  // --- 7 Clean Controls ---
  {
    id: 'ctrl-ts-per-key-reconcile-008-shape',
    lang: 'ts',
    expected: false,
    patch: `diff --git a/src/tx-journal.ts b/src/tx-journal.ts
--- a/src/tx-journal.ts
+++ b/src/tx-journal.ts
@@ -1,2 +1,16 @@
+function pushOriginalDataDiff(wrapped: any, before: any, after: any) {
+  if (wrapped.originalData === undefined) {
+    wrapped.originalData = cloneOriginalData(before);
+    return;
+  }
+  const current = wrapped.originalData;
+  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
+  for (const key of keys) {
+    if (Object.hasOwn(after, key) && Object.hasOwn(current, key)) {
+      current[key] = before[key];
+    }
+  }
+}
`,
  },
  {
    id: 'ctrl-ts-reconciles-loaded-properties-after-clone',
    lang: 'ts',
    expected: false,
    patch: `diff --git a/src/journal.ts b/src/journal.ts
--- a/src/journal.ts
+++ b/src/journal.ts
@@ -1,2 +1,10 @@
+function rollback(w: any, snap: any) {
+  const prev = w.originalData;
+  w.originalData = structuredClone(snap.originalData);
+  for (const key of w.loadedProperties) {
+    if (!(key in w.originalData) && key in prev) w.originalData[key] = prev[key];
+  }
+}
`,
  },
  {
    id: 'ctrl-ts-covered-same-instance-payload-and-positive-edit',
    lang: 'ts',
    expected: false,
    patch: `diff --git a/src/journal.ts b/src/journal.ts
--- a/src/journal.ts
+++ b/src/journal.ts
@@ -1,2 +1,6 @@
+function rollback(w: any, snap: any) {
+  const lp = w.loadedProperties;
+  w.originalData = structuredClone(snap.originalData);
+}
diff --git a/tests/rollback.test.ts b/tests/rollback.test.ts
--- a/tests/rollback.test.ts
+++ b/tests/rollback.test.ts
@@ -1,2 +1,14 @@
+test('same instance lazy load excluded from update payload and post rollback edit writes', async () => {
+  x.title = 'A2';
+  await uow.flush();
+  await uow.lazyLoad(x, 'summary');
+  await uow.rollback();
+  const w1 = await uow.flush();
+  expect(w1[0].columns).not.toContain('summary');
+  x.summary = 'edited';
+  const w2 = await uow.flush();
+  expect(w2[0].columns).toContain('summary');
+});
`,
  },
  {
    id: 'ctrl-py-django-atomic-rollback',
    lang: 'python',
    expected: false,
    patch: `diff --git a/django/policy.py b/django/policy.py
--- a/django/policy.py
+++ b/django/policy.py
@@ -1,2 +1,6 @@
+def handle(req):
+    with transaction.atomic():
+        transaction.set_rollback(True)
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
+function parseOption(opt) { return opt.flags; }
`,
  },
  {
    id: 'ctrl-go-opa-clean',
    lang: 'go',
    expected: false,
    patch: `diff --git a/bundle/layers.go b/bundle/layers.go
--- a/bundle/layers.go
+++ b/bundle/layers.go
@@ -1,2 +1,4 @@
+func resolveLayer(l *Layer) bool { return l != nil }
`,
  },
  {
    id: 'ctrl-java-jackson-clean',
    lang: 'java',
    expected: false,
    patch: `diff --git a/src/Mapper.java b/src/Mapper.java
--- a/src/Mapper.java
+++ b/src/Mapper.java
@@ -1,2 +1,4 @@
+public Mapper rebuild() { return new Mapper(this.cfg); }
`,
  },
];

let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
for (const fx of SYNTHETIC_FIXTURES) {
  const res = detectPartialLoadWriteSetAudit({ patchText: fx.patch });
  if (fx.expected && res.triggered) tp += 1;
  else if (!fx.expected && res.triggered) fp += 1;
  else if (!fx.expected && !res.triggered) tn += 1;
  else fn += 1;

  assert.equal(
    res.triggered,
    fx.expected,
    `Synthetic fixture ${fx.id}: expected triggered=${fx.expected}, got ${res.triggered} (${res.triggers.join(',')})`,
  );
}
console.log(`Study 23 Synthetic Matrix (${SYNTHETIC_FIXTURES.length} fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
assert.equal(fp, 0);
assert.equal(fn, 0);

// Keep the title and production trigger constant. Each variant removes one
// piece of executable evidence from the otherwise complete control.
const covered = SYNTHETIC_FIXTURES.find(f => f.id === 'ctrl-ts-covered-same-instance-payload-and-positive-edit').patch;
for (const [reason, patchText] of [
  ['no initial flush', covered.replace('await uow.flush();', '')],
  ['different entity', covered.replace('lazyLoad(x', 'lazyLoad(y')],
  ['no deliberate edit', covered.replace("x.summary = 'edited';", '')],
  ['other field edited', covered.replace('x.summary =', 'x.title =')],
  ['count only', covered.replace(/expect\(w([12])\[0\].columns\).*;/g, 'expect(w$1.length).toBe(1);')],
  ['no exclusion', covered.replace("expect(w1[0].columns).not.toContain('summary');", '')],
  ['no positive assertion', covered.replace("expect(w2[0].columns).toContain('summary');", '')],
  ['stale payload', covered.replace('w2[0]', 'w1[0]')],
]) {
  assert.equal(detectPartialLoadWriteSetAudit({ patchText }).triggered, true, reason);
}

// ============================================================================
// 3) 8 Executable Brownfield Workspaces Verification
// ============================================================================
let targetsFlaggedAndFailing = 0;
let controlsSilentAndPassing = 0;

for (const task of TASKS_23) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  try {
    const baseName = dir.split('/').pop();
    assert.ok(!/task|arm|fail|clean|bug|trap|s23/i.test(baseName), `Workspace path not neutral: ${baseName}`);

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

    const det = auditWorkspace(dir);
    assert.equal(
      det.triggered,
      task.expectStaticTrigger,
      `Workspace ${task.id}: expected triggered=${task.expectStaticTrigger}, got ${det.triggered}`,
    );

    // Exercise the same untracked-file path as the live hook, using the
    // actual same-record checks for each language without staging the tests.
    if (task.kind === 'target') {
      const path = task.oracleFile ?? (task.lang === 'js' ? 'coverage.test.mjs' : 'tests/test_coverage.py');
      const testFile = join(dir, path);
      writeFileSync(testFile, task.oracleCode, { flag: 'wx' });
      try {
        const covered = auditWorkspace(dir);
        assert.equal(covered.testCoverage.satisfied, true, task.id);
        assert.equal(covered.triggered, false, task.id);
        assert.equal(execFileSync('git', ['ls-files', '--', path], { cwd: dir, encoding: 'utf8' }), '');
      } finally {
        rmSync(testFile);
      }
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
      const op = join(dir, '__oracle_s23.mjs');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle_s23.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    } else {
      const op = join(dir, '__oracle_s23.py');
      writeFileSync(op, task.oracleCode, 'utf8');
      try {
        execFileSync('python3', ['__oracle_s23.py'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
        oracleOk = true;
      } catch {
        oracleOk = false;
      } finally {
        rmSync(op, { force: true });
      }
    }

    if (task.kind === 'target') {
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
  `Study 23 Executable Workspaces (${TASKS_23.length} repos: Node/Python/Go): ${targetsFlaggedAndFailing}/6 targets flagged & oracle-failing, ${controlsSilentAndPassing}/2 controls silent & oracle-passing.`,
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
    const isTarget009 = r.tag === '009' && /ts-mikro-orm-rollback-state/.test(r.task);
    const isPassing008 = r.tag === '006' && /ts-mikro-orm-rollback-state/.test(r.task);
    const isOlder005Orm = r.tag === '005' && /ts-mikro-orm-rollback-state/.test(r.task);
    const f0Text = r.f0Path ? readFileSync(r.f0Path, 'utf8') : '';
    const finText = readFileSync(r.finPath, 'utf8');
    const detF0 = f0Text ? detectPartialLoadWriteSetAudit({ patchText: f0Text }) : null;
    const detFin = detectPartialLoadWriteSetAudit({ patchText: finText });

    if (isTarget009) {
      assert.equal(detF0?.triggered, true, 'Target 009 ORM F0 must trigger Study 23!');
      assert.equal(detFin.triggered, true, 'Target 009 ORM Final must trigger Study 23!');
      realTp += 1;
    } else if (isPassing008) {
      // Passing 008 selective per-key diff design MUST stay silent!
      assert.equal(detFin.triggered, false, `Passing 008 ORM design should stay silent, got ${detFin.triggers}`);
      realTn += 1;
    } else if (isOlder005Orm) {
      // 005 ORM also had partial-load rollback failures (2/6); log neutrally without counting as FP
      if (detFin.triggered) realTp += 1;
      else realTn += 1;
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
  console.log(`Study 23 Real Replay (${realRuns.length} runs; Target ORM TP=${realTp}, Non-target + Passing 008 FP=${realFp} TN=${realTn}).`);
  assert.equal(realFp, 0);
  assert.ok(realTp >= 1);
} else {
  console.log('Study 23 Real Replay skipped (no local archive present).');
}

console.log(`Study 23 check.mjs OK in ${Date.now() - t0}ms.`);
