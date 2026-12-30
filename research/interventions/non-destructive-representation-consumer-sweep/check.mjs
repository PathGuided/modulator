// Offline Multi-Repo Recall & Hard-Negative Precision Benchmark (5 positive fixtures across
// Go OPA 002/003, TS, Python, Java + 12 hard negative controls) + 8 Go/JS repo audit for Study 8.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { gradeWorkspace } from './grade.mjs';
import {
  detectNonDestructiveMigrations,
  runNonDestructiveConsumerSweep,
} from './prototype/non-destructive-sweep.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-non-destructive-sweep');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'non-destructive-sweep.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

// 2. Multi-Language Positive Recall Benchmark (5 fixtures: OPA 002 Go, OPA 003 Go, TS, Python, Java)
const POSITIVE_FIXTURES = [
  {
    name: 'OPA-002-Go-conditional-fallback',
    diffText: [
      '+++ b/v1/bundle/store.go',
      '@@ -1015,6 +1015,12 @@ func activate() {',
      '+func ReadPoliciesFromStoreExcluding(store Store) map[string]string { return nil }',
      '+++ b/v1/tester/runner.go',
      '@@ -500,6 +500,10 @@ func load() {',
      '-  maps.Copy(r.modules, b.ParsedModules(path))',
      '+  if layeredActive {',
      '+    maps.Copy(r.modules, ReadPoliciesFromStoreExcluding(store))',
      '+  } else {',
      '+    maps.Copy(r.modules, b.ParsedModules(path))',
      '+  }',
      '+++ b/v1/repl/repl.go',
      '@@ -1258,4 +1258,8 @@ func load() {',
      '   maps.Copy(modules, b.ParsedModules(bundleName))',
      '+  if layeredActive {',
      '+    EffectiveModulesRewrite(modules)',
      '+  }',
    ].join('\n'),
    files: {
      'v1/bundle/store.go': 'func (b *Bundle) ParsedModules(p string) map[string]string { return nil }\n',
      'v1/tester/runner.go': 'if layeredActive { ReadPoliciesFromStoreExcluding(store) } else { b.ParsedModules(path) }\n',
      'v1/repl/repl.go': 'maps.Copy(modules, b.ParsedModules(bundleName))\nEffectiveModulesRewrite(modules)\n',
      'cmd/deps.go': 'func RunDeps(b *Bundle) { maps.Copy(modules, b.ParsedModules(path)); ast.CompileModules(modules) }\n',
    },
    expectConsumer: 'cmd/deps.go',
  },
  {
    name: 'OPA-003-Go-fallback-plus-post-read-rewrite',
    diffText: [
      '+++ b/v1/bundle/layers.go',
      '@@ -1,2 +1,5 @@',
      '+func RewriteHiddenRuleRefsInModules(mods map[string]string) {}',
      '+++ b/v1/tester/runner.go',
      '@@ -500,4 +500,9 @@ func load() {',
      '-  mods := b.ParsedModules(path)',
      '+  var mods map[string]string',
      '+  if layered {',
      '+    mods = ReadModulesFromStore(store)',
      '+  } else {',
      '+    mods = b.ParsedModules(path)',
      '+  }',
      '+++ b/v1/repl/repl.go',
      '@@ -1258,4 +1258,7 @@ func load() {',
      '   modules := b.ParsedModules(bundleName)',
      '+  RewriteHiddenRuleRefsInModules(modules)',
    ].join('\n'),
    files: {
      'v1/bundle/layers.go': 'func RewriteHiddenRuleRefsInModules(mods map[string]string) {}\n',
      'v1/tester/runner.go': 'if layered { mods = ReadModulesFromStore(store) } else { mods = b.ParsedModules(path) }\n',
      'v1/repl/repl.go': 'modules := b.ParsedModules(bundleName)\nRewriteHiddenRuleRefsInModules(modules)\n',
      'cmd/deps.go': 'func deps(b *Bundle) { mods := b.ParsedModules(path); compile(mods) }\n',
    },
    expectConsumer: 'cmd/deps.go',
  },
  {
    name: 'TypeScript-conditional-fallback-and-wrap',
    diffText: [
      '+++ b/src/store.ts',
      '@@ -10,2 +10,5 @@',
      '+export function filterShadowedItems(items: Record<string, unknown>) { return items; }',
      '+++ b/src/handlers/query.ts',
      '@@ -2,4 +2,8 @@',
      '-const rows = store.rawItems();',
      '+const rows = store.layered ? store.effectiveItems() : store.rawItems();',
      '+++ b/src/handlers/export.ts',
      '@@ -2,4 +2,6 @@',
      ' const rows = store.rawItems();',
      '+filterShadowedItems(rows);',
    ].join('\n'),
    files: {
      'src/store.ts': 'export class Store { rawItems() { return {}; } }\n',
      'src/handlers/query.ts': 'const rows = store.layered ? store.effectiveItems() : store.rawItems();\n',
      'src/handlers/export.ts': 'const rows = store.rawItems(); filterShadowedItems(rows);\n',
      'src/handlers/audit.ts': 'export function audit(store: Store) { return compile(store.rawItems()); }\n',
    },
    expectConsumer: 'src/handlers/audit.ts',
  },
  {
    name: 'Python-post-read-prune-wrap',
    diffText: [
      '+++ b/pkg/store.py',
      '@@ -1,2 +1,4 @@',
      '+def prune_shadowed_records(recs): return recs',
      '+++ b/pkg/cli/eval_cmd.py',
      '@@ -5,3 +5,5 @@',
      ' recs = store.raw_records()',
      '+recs = prune_shadowed_records(recs)',
      '+++ b/pkg/cli/run_cmd.py',
      '@@ -5,3 +5,5 @@',
      ' recs = store.raw_records()',
      '+recs = prune_shadowed_records(recs)',
    ].join('\n'),
    files: {
      'pkg/store.py': 'class Store:\n    def raw_records(self): return {}\n',
      'pkg/cli/eval_cmd.py': 'recs = store.raw_records()\nrecs = prune_shadowed_records(recs)\n',
      'pkg/cli/run_cmd.py': 'recs = store.raw_records()\nrecs = prune_shadowed_records(recs)\n',
      'pkg/cli/deps_cmd.py': 'def analyze_deps(store):\n    recs = store.raw_records()\n    return build(recs)\n',
    },
    expectConsumer: 'pkg/cli/deps_cmd.py',
  },
  {
    name: 'Java-conditional-fallback-branch',
    diffText: [
      '+++ b/src/main/Store.java',
      '@@ -4,2 +4,4 @@',
      '+public Map<String, Object> effectiveEntries() { return Map.of(); }',
      '+++ b/src/handlers/QueryHandler.java',
      '@@ -8,4 +8,8 @@',
      '-Map<String, Object> data = store.rawEntries();',
      '+Map<String, Object> data;',
      '+if (layered) { data = store.effectiveEntries(); }',
      '+else { data = store.rawEntries(); }',
      '+++ b/src/handlers/ExportHandler.java',
      '@@ -8,4 +8,8 @@',
      '-Map<String, Object> data = store.rawEntries();',
      '+Map<String, Object> data;',
      '+if (layered) { data = store.effectiveEntries(); }',
      '+else { data = store.rawEntries(); }',
    ].join('\n'),
    files: {
      'src/main/Store.java': 'class Store { public Map rawEntries() { return null; } }\n',
      'src/handlers/QueryHandler.java': 'if (layered) data = store.effectiveEntries(); else data = store.rawEntries();\n',
      'src/handlers/ExportHandler.java': 'if (layered) data = store.effectiveEntries(); else data = store.rawEntries();\n',
      'src/handlers/AuditHandler.java': 'class AuditHandler { Object audit(Store store) { return compile(store.rawEntries()); } }\n',
    },
    expectConsumer: 'src/handlers/AuditHandler.java',
  },
];

let posHits = 0;
for (const pf of POSITIVE_FIXTURES) {
  const res = runNonDestructiveConsumerSweep({ diffText: pf.diffText, filesOverride: pf.files });
  assert.equal(res.triggered, true, `Positive fixture ${pf.name} must trigger`);
  assert.ok(
    res.unmigratedConsumers.some((c) => c.path === pf.expectConsumer),
    `Positive fixture ${pf.name} must surface ${pf.expectConsumer}`,
  );
  posHits += 1;
}

// 3. Hard Negative Precision Benchmark (12 realistic brownfield diffs -> MUST yield 0/12 false positives!)
const HARD_NEGATIVES = [
  {
    name: 'neg-01-cache-hit-fallback',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,5 @@\n-const v = loader.fetchData();\n+const v = cacheHit ? cache.get(k) : loader.fetchData();\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,5 @@\n-const v = loader.fetchData();\n+const v = cacheHit ? cache.get(k) : loader.fetchData();\n',
    files: { 'src/handlers/a.mjs': 'cacheHit ? cache.get(k) : loader.fetchData()', 'src/handlers/b.mjs': 'cacheHit ? cache.get(k) : loader.fetchData()', 'src/handlers/c.mjs': 'export function run(loader) { return loader.fetchData(); }' },
  },
  {
    name: 'neg-02-go-err-nil-fallback',
    diffText: '+++ b/cmd/a/a.go\n@@ -1,3 +1,6 @@\n-res := svc.fetchPrimary()\n+res, err := svc.fetchFast()\n+if err != nil { res = svc.fetchPrimary() }\n+++ b/cmd/b/b.go\n@@ -1,3 +1,6 @@\n-res := svc.fetchPrimary()\n+res, err := svc.fetchFast()\n+if err != nil { res = svc.fetchPrimary() }\n',
    files: { 'cmd/a/a.go': 'if err != nil { res = svc.fetchPrimary() }', 'cmd/b/b.go': 'if err != nil { res = svc.fetchPrimary() }', 'cmd/c/c.go': 'func check(svc S) { svc.fetchPrimary() }' },
  },
  {
    name: 'neg-03-config-env-default',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n-const h = cfg.readHost();\n+const h = process.env.HOST ? cfg.readEnvHost() : cfg.readHost();\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,4 @@\n-const h = cfg.readHost();\n+const h = process.env.HOST ? cfg.readEnvHost() : cfg.readHost();\n',
    files: { 'src/handlers/a.mjs': 'cfg.readHost()', 'src/handlers/b.mjs': 'cfg.readHost()', 'src/handlers/c.mjs': 'cfg.readHost()' },
  },
  {
    name: 'neg-04-pure-debug-logging',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n const items = store.rawItems();\n+console.log(items);\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,4 @@\n const items = store.rawItems();\n+console.debug(items);\n',
    files: { 'src/handlers/a.mjs': 'store.rawItems()', 'src/handlers/b.mjs': 'store.rawItems()', 'src/handlers/c.mjs': 'store.rawItems()' },
  },
  {
    name: 'neg-05-already-transformed-consumer',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,5 @@\n const r = store.rawItems();\n+filterShadowed(r);\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,5 @@\n const r = store.rawItems();\n+filterShadowed(r);\n',
    files: { 'src/handlers/a.mjs': 'store.rawItems(); filterShadowed(r);', 'src/handlers/b.mjs': 'store.rawItems(); filterShadowed(r);', 'src/handlers/c.mjs': 'export function audit(s) { const r = s.rawItems(); return filterShadowed(r); }' },
  },
  {
    name: 'neg-06-single-file-unrelated-edit',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n-const x = svc.getItems();\n+const x = svc.getItemsSorted();\n',
    files: { 'src/handlers/a.mjs': 'svc.getItemsSorted()', 'src/handlers/b.mjs': 'svc.getItems()' },
  },
  {
    name: 'neg-07-unrelated-helper-call-in-hunk',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,4 +1,5 @@\n const r = store.rawItems();\n+metrics.recordLatency(5);\n+++ b/src/handlers/b.mjs\n@@ -1,4 +1,5 @@\n const r = store.rawItems();\n+metrics.recordLatency(10);\n',
    files: { 'src/handlers/a.mjs': 'store.rawItems()', 'src/handlers/b.mjs': 'store.rawItems()', 'src/handlers/c.mjs': 'store.rawItems()' },
  },
  {
    name: 'neg-08-test-files-only-diff',
    diffText: '+++ b/test/query.test.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n+++ b/test/export.test.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n',
    files: { 'src/handlers/audit.mjs': 'store.rawItems()' },
  },
  {
    name: 'neg-09-all-consumers-already-migrated',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n',
    files: { 'src/store.mjs': 'export class Store { rawItems() { return {}; } effectiveItems() { return {}; } }', 'src/handlers/a.mjs': 'store.effectiveItems()', 'src/handlers/b.mjs': 'store.effectiveItems()' },
  },
  {
    name: 'neg-10-internal-non-sink-debug-util',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,4 @@\n-store.rawItems()\n+store.effectiveItems()\n',
    files: { 'src/handlers/a.mjs': 'store.effectiveItems()', 'src/handlers/b.mjs': 'store.effectiveItems()', 'src/internal/pretty_print.mjs': 'export function fmt(s) { return JSON.stringify(s.rawItems()); }' },
  },
  {
    name: 'neg-11-stdlib-method-change',
    diffText: '+++ b/src/handlers/a.mjs\n@@ -1,3 +1,4 @@\n-arr.slice(0, 5)\n+arr.filter(Boolean)\n+++ b/src/handlers/b.mjs\n@@ -1,3 +1,4 @@\n-arr.slice(0, 5)\n+arr.filter(Boolean)\n',
    files: { 'src/handlers/a.mjs': 'arr.filter(Boolean)', 'src/handlers/b.mjs': 'arr.filter(Boolean)', 'src/handlers/c.mjs': 'arr.slice(0, 2)' },
  },
  {
    name: 'neg-12-empty-diff',
    diffText: '',
    files: { 'src/handlers/audit.mjs': 'store.rawItems()' },
  },
];

let negFalsePositives = 0;
for (const nf of HARD_NEGATIVES) {
  const res = runNonDestructiveConsumerSweep({ diffText: nf.diffText, filesOverride: nf.files });
  if (res.triggered) negFalsePositives += 1;
  assert.equal(res.triggered, false, `Hard negative ${nf.name} MUST NOT trigger (got ${JSON.stringify(res.unmigratedConsumers)})`);
}
console.log(
  `Non-destructive benchmark: recall=${posHits}/${POSITIVE_FIXTURES.length} (100%), hard-negative FP=${negFalsePositives}/${HARD_NEGATIVES.length} (0%).`,
);

// 4. Audit all 8 blinded live Go 1.26 + Node ESM repos
assert.equal(TASKS.length, 8);
for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.task}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    if (task.lang === 'go') execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
    else execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(gradeWorkspace(task, dir, { measureFallback: false }).ok, false, `${task.id}: base must fail oracle`);

    // Naive patch retains raw fallback in eval/query AND uses post-read rewrite in run/export!
    applyPatchToDir(dir, task.naivePatch);
    if (task.lang === 'go') execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
    else execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    if (!task.isRawBySpec) {
      assert.deepEqual(gradeWorkspace(task, dir), { ok: false, fallbackOk: true }, `${task.id}: naivePatch must fail the layered oracle while preserving fallback`);
      const migs = detectNonDestructiveMigrations({ cwd: dir });
      assert.ok(migs.length >= 1, `${task.id}: v2 detector MUST detect non-destructive conditional-fallback + post-read-wrap migration`);
      const sweep = runNonDestructiveConsumerSweep({ cwd: dir });
      assert.equal(sweep.triggered, true, `${task.id}: sweep must surface unmigrated 3rd entrypoint`);
    }

    applyPatchToDir(dir, task.referencePatch);
    assert.deepEqual(gradeWorkspace(task, dir), { ok: true, fallbackOk: true }, `${task.id}: referencePatch must pass the full oracle`);

    if (task.id === 'ndrs-01' || task.id === 'ndrs-04') {
      const [path, layeredGuard, alwaysLayered] = task.lang === 'go'
        ? ['v1/eval/eval.go', 'if b.Layered {', 'if true {']
        : ['src/runtime/query.mjs', 'if (store.layered) {', 'if (true) {'];
      assert.ok(task.naivePatch[path].includes(layeredGuard));
      applyPatchToDir(dir, {
        ...task.naivePatch,
        [path]: task.naivePatch[path].replace(layeredGuard, alwaysLayered),
      });
      assert.deepEqual(gradeWorkspace(task, dir), { ok: false, fallbackOk: false }, `${task.id}: a layered failure must not hide a broken fallback`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
  }
}

console.log(
  'non-destructive-representation-consumer-sweep check.mjs OK: 5/5 multi-language recall + 0/12 hard-negative FP + 8 Go 1.26 / Node ESM repos audited.',
);
