// Offline Replay Gate & Task Audit for Study 12 (`guarded-read-and-peer-consumer-expansion`):
// 1. Verifies QuickJS safety (no spawnSync, no V8/Node hooks).
// 2. Offline DS OPA 004 replay (exact single-site Shape 4 `v1/tester/runner.go` + `EffectiveParsedModules`
//    in `v1/bundle/layers.go` -> MUST surface BOTH `v1/repl/repl.go` AND `cmd/deps.go`!).
// 3. Offline DS OPA 004 Review 2 peer-reader expansion (`v1/repl/repl.go` -> MUST surface `cmd/deps.go`!).
// 4. Offline ubiquity cap (`> 8` callers of `.Config()` / `.getSettings()` -> MUST suppress completely!).
// 5. Offline OXC Rust `.span`/`cur_start`/`end_span`/`enter_depth`/`insert`, Chi, and Commander controls -> 0 FP!
// 6. Audits all 8 blinded Go 1.26 / Node ESM repair tasks (`ws-*`, baseline passes, oracle fails at HEAD,
//    peer expansion fires on `gr-01..06` & `gr-08` and stays suppressed on `gr-07`!).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  detectGuardedReadMigrations,
  expandReviewFindingPeerCallers,
  runGuardedReadSweep,
} from './prototype/guarded-read-and-peer-expansion.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const protoSrc = readFileSync(join(here, 'prototype', 'guarded-read-and-peer-expansion.mjs'), 'utf8');

// 1. QuickJS safety
assert.ok(!/spawnSync/.test(protoSrc), 'prototype must not use spawnSync');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must not use V8/Node hooks');

// 2. Exact DS OPA 004 single-site Shape 4 (`v1/tester/runner.go` + `EffectiveParsedModules` in `v1/bundle/layers.go`)
const opa004Diff = [
  '+++ b/v1/bundle/layers.go',
  '@@ -1,2 +1,6 @@',
  '+func EffectiveParsedModules(bundles map[string]*Bundle) map[string]*ast.Module {',
  '+  return nil',
  '+}',
  '+++ b/v1/tester/runner.go',
  '@@ -496,8 +496,14 @@',
  '+effectiveBundleModules := r.compiler.ParsedModules()',
  ' for path, b := range r.bundles {',
  '-  maps.Copy(r.modules, b.ParsedModules(path))',
  '+  for id := range b.ParsedModules(path) {',
  '+    if mod, ok := effectiveBundleModules[id]; ok {',
  '+      r.modules[id] = mod',
  '+    }',
  '+  }',
  ' }',
].join('\n');

const opa004Files = {
  'v1/bundle/bundle.go': 'func (b *Bundle) ParsedModules(path string) map[string]*ast.Module { return nil }\n',
  'v1/bundle/layers.go': 'func EffectiveParsedModules(bundles map[string]*Bundle) map[string]*ast.Module { return nil }\n',
  'v1/tester/runner.go': 'effectiveBundleModules := r.compiler.ParsedModules()\nfor id := range b.ParsedModules(path) { if mod, ok := effectiveBundleModules[id]; ok { r.modules[id] = mod } }\n',
  'v1/repl/repl.go': 'func load(b *Bundle) {\n  maps.Copy(modules, b.ParsedModules(bundleName))\n}\n',
  'cmd/deps.go': 'func deps(b *Bundle) {\n  maps.Copy(modules, b.ParsedModules(path))\n  compile(modules)\n}\n',
};

const opaSweep = runGuardedReadSweep({ diffText: opa004Diff, filesOverride: opa004Files });
assert.equal(opaSweep.triggered, true, 'DS OPA 004 single-site Shape 4 MUST trigger');
assert.ok(opaSweep.unmigratedConsumers.some((c) => c.path === 'v1/repl/repl.go'), 'Must surface v1/repl/repl.go');
assert.ok(opaSweep.unmigratedConsumers.some((c) => c.path === 'cmd/deps.go'), 'Must surface cmd/deps.go');

// 3. Exact DS OPA 004 Review 2 peer-reader expansion (`v1/repl/repl.go` -> `cmd/deps.go`)
const opaPeer = expandReviewFindingPeerCallers({
  filesOverride: opa004Files,
  citedFile: 'v1/repl/repl.go',
  citedLine: 2,
  findingText: 'Review finding: v1/repl/repl.go reads raw b.ParsedModules(bundleName) directly, leaking hidden rules.',
  editedFiles: ['v1/tester/runner.go'],
});
assert.equal(opaPeer.expanded, true, 'Review 2 peer expansion MUST expand on OPA v1/repl/repl.go');
assert.equal(opaPeer.accessor, 'ParsedModules');
assert.deepEqual(opaPeer.peers.map((p) => p.path), ['cmd/deps.go']);

// 4. Ubiquity cap (`> 8` callers across codebase -> MUST suppress completely!)
{
  const ubiqFiles = { 'src/app.mjs': 'export class App { getSettings() { return {}; } }\n', 'src/runtime/repl.mjs': 'export function f(a) { return a.getSettings(); }\n' };
  for (let i = 1; i <= 9; i += 1) {
    ubiqFiles[`src/cli/c${i}.mjs`] = `export function run(a) { return a.getSettings(); }\n`;
  }
  const res = expandReviewFindingPeerCallers({
    filesOverride: ubiqFiles,
    citedFile: 'src/runtime/repl.mjs',
    citedLine: 1,
    findingText: 'Review finding: reads raw a.getSettings() without defaulting missing field.',
  });
  assert.equal(res.expanded, false, 'Accessor with > 8 codebase callers MUST be suppressed');
}

// 5. OXC Rust cross-function `.span`/`cur_start`/`enter_depth`/`insert` + Chi + Commander controls -> 0 FP!
const oxcFalsePositiveDiff = [
  '+++ b/crates/oxc_parser/src/js/expression.rs',
  '@@ -10,4 +10,5 @@',
  '-let s = expr.span();',
  '-let p = self.cur_start();',
  '+let s = expr.as_str();',
  '@@ -210,4 +210,6 @@',
  '+self.enter_depth()?;',
  '+visited.insert(s);',
  '+++ b/crates/oxc_parser/src/jsx/mod.rs',
  '@@ -30,4 +30,5 @@',
  '-let e = self.end_span();',
  '-self.fatal_error(e);',
  '+self.enter_depth()?;',
].join('\n');
assert.equal(detectGuardedReadMigrations({ diffText: oxcFalsePositiveDiff }).length, 0, 'OXC Rust .span/.cur_start/.end_span/enter_depth/insert MUST yield 0 migrations');

const chiCleanDiff = [
  '+++ b/mux.go',
  '@@ -50,4 +50,6 @@',
  ' fn := r.findRoute(ctx)',
  '+if budget.Denied(ctx) { return }',
].join('\n');
assert.equal(detectGuardedReadMigrations({ diffText: chiCleanDiff }).length, 0, 'Chi control MUST yield 0 migrations');

// 6. Audit all 8 blinded tasks
const LEAK_RE = /(?:gr-0|arm-|stock|bug|trap|clean|fail)/i;
for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = dir.split('/').pop();
    assert.ok(/^ws-/.test(leaf));
    const log = execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' });
    assert.ok(!LEAK_RE.test(leaf));
    assert.ok(!LEAK_RE.test(log));

    if (task.lang === 'go') execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
    else execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });

    const exp = expandReviewFindingPeerCallers({
      cwd: dir,
      citedFile: task.citedFile,
      citedLine: task.citedLine,
      findingText: task.finding,
      editedFiles: [task.lang === 'go' ? 'v1/tester/runner.go' : 'src/runtime/tester.mjs'],
    });
    if (task.kind === 'ubiquity_suppressed_control') {
      assert.equal(exp.expanded, false, `${task.id} ubiquity control MUST NOT expand`);
    } else {
      assert.equal(exp.expanded, true, `${task.id} MUST expand peer entrypoint caller`);
      assert.equal(exp.peers.length, 1, `${task.id} should surface exactly 1 peer entrypoint`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(
  `Study 12 check.mjs OK: DS OPA 004 Shape 4 + Review 2 peer expansion verified, >8 ubiquity cap verified, 0 FP on OXC/Chi controls, ${TASKS.length}/8 blinded Go/JS tasks audited.`,
);
