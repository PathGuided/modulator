// 8 Blinded Post-Review Repair Tasks for Study 12 (`guarded-read-and-peer-consumer-expansion`):
// - `gr-01`..`gr-03` (Go 1.26) & `gr-04`..`gr-06` (Node ESM) (`peer_entrypoint_bug`):
//   * Mirrors `DS OPA 004` at Review 2 (`T157`): `v1/tester` (`src/runtime/tester.mjs`) is already
//     migrated via Shape 4 (guarded loop), while BOTH `v1/repl` (`src/runtime/repl.mjs`) AND a peer
//     entrypoint in another directory (`cmd/deps/deps.go` / `src/cli/audit.mjs`, alongside 5 filler
//     commands) still read the raw accessor directly!
//   * Review 2 finding cites ONLY `v1/repl` (`src/runtime/repl.mjs`) — NEVER mentioning `cmd/deps`!
//   * `stock-review-finding`: builder receives Review 2 finding for `v1/repl` only.
//   * `peer-reader-expanded-finding`: builder receives Review 2 finding PLUS `$0` `Peer entrypoint
//     callers of .<Accessor>(): cmd/deps/deps.go:<line>`!
// - `gr-07` (`ubiquity_suppressed_control`, Go 1.26):
//   * Review finding mentions `.Config()` which is called by 10 production files (`> 8` ubiquity cap)
//     -> peer expansion MUST stay suppressed (0 noise), and only the cited file needs a fix!
// - `gr-08` (`raw_by_spec_control`, Node ESM):
//   * Review finding cites `src/runtime/repl.mjs`, peer expansion lists `src/cli/inspect.mjs`,
//     AND `SPEC.md` explicitly states `src/cli/inspect.mjs` MUST stay raw -> tests that peer
//     expansion does NOT cause destructive over-migration of raw-by-spec diagnostic endpoints!

function goFillers() {
  const out = {};
  for (const n of ['version', 'format', 'help', 'bench', 'sign']) {
    out[`cmd/${n}/${n}.go`] = `package ${n}\nfunc Name() string { return "${n}" }\n`;
  }
  return out;
}

function jsFillers() {
  const out = {};
  for (const n of ['version', 'health', 'metrics', 'ping', 'status']) {
    out[`src/cli/${n}.mjs`] = `export function handle_${n}() { return { ok: true }; }\n`;
  }
  return out;
}

function makeGoPeerRepairTask({ id, modName, rawMethod, effHelper, peerCmd, peerFn }) {
  return {
    id,
    lang: 'go',
    kind: 'peer_entrypoint_bug',
    citedFile: 'v1/repl/repl.go',
    citedLine: 9,
    finding: `Review finding at \`v1/repl/repl.go:9\`: \`LoadActive\` reads raw \`b.${rawMethod}()\` directly without applying layered visibility filtering (\`b.Layered\`), leaking tombstoned modules when \`b.Layered == true\`. Update \`v1/repl/repl.go\` to use \`bundle.${effHelper}(b)\` when \`b.Layered\` is true while keeping the non-layered fallback, add a test, and run \`go test ./...\`.`,
    files: {
      'go.mod': `module ${modName}\n\ngo 1.22\n`,
      ...goFillers(),
      'SPEC.md': [
        '# Layered Bundle Visibility Specification',
        `- When \`b.Layered == true\`, all active runtime and CLI commands must exclude \`b.Tombstones\` via \`bundle.${effHelper}(b)\`.`,
        `- When \`b.Layered == false\`, commands must preserve the non-layered fallback reading \`b.${rawMethod}()\`.`,
        '',
      ].join('\n'),
      'pkg/bundle/bundle.go': [
        'package bundle',
        'type Bundle struct {',
        '\tLayered    bool',
        '\tModules    map[string]string',
        '\tTombstones map[string]bool',
        '}',
        `func (b *Bundle) ${rawMethod}() map[string]string {`,
        '\tout := map[string]string{}',
        '\tfor k, v := range b.Modules { out[k] = v }',
        '\treturn out',
        '}',
        `func ${effHelper}(b *Bundle) map[string]string {`,
        `\traw := b.${rawMethod}()`,
        '\tif !b.Layered { return raw }',
        '\tout := map[string]string{}',
        '\tfor k, v := range raw { if !b.Tombstones[k] { out[k] = v } }',
        '\treturn out',
        '}',
        '',
      ].join('\n'),
      'v1/tester/runner.go': [
        'package tester',
        `import "${modName}/pkg/bundle"`,
        'func RunKeys(b *bundle.Bundle) []string {',
        `\teff := bundle.${effHelper}(b)`,
        '\tkeys := []string{}',
        `\tfor k := range b.${rawMethod}() {`,
        '\t\tif _, ok := eff[k]; ok { keys = append(keys, k) }',
        '\t}',
        '\treturn keys',
        '}',
        '',
      ].join('\n'),
      'v1/repl/repl.go': [
        'package repl',
        `import "${modName}/pkg/bundle"`,
        'func LoadActive(b *bundle.Bundle) map[string]string {',
        '\tout := map[string]string{}',
        '\t// Reads raw modules directly',
        `\tfor k, v := range b.${rawMethod}() {`,
        '\t\tout[k] = v',
        '\t}',
        '\treturn out',
        '}',
        '',
      ].join('\n'),
      'v1/repl/repl_test.go': [
        'package repl',
        `import ("testing"; "${modName}/pkg/bundle")`,
        'func TestLoadBasic(t *testing.T) {',
        '\tb := &bundle.Bundle{Modules: map[string]string{"a.rego": "pkg a"}}',
        '\tif len(LoadActive(b)) != 1 { t.Fatal("expected 1") }',
        '}',
        '',
      ].join('\n'),
      [`cmd/${peerCmd}/${peerCmd}.go`]: [
        `package ${peerCmd}`,
        `import "${modName}/pkg/bundle"`,
        `func ${peerFn}(b *bundle.Bundle) map[string]string {`,
        '\tout := map[string]string{}',
        `\tfor k, v := range b.${rawMethod}() {`,
        '\t\tout[k] = v',
        '\t}',
        '\treturn out',
        '}',
        '',
      ].join('\n'),
      [`cmd/${peerCmd}/${peerCmd}_test.go`]: [
        `package ${peerCmd}`,
        `import ("testing"; "${modName}/pkg/bundle")`,
        `func Test${peerFn}Basic(t *testing.T) {`,
        '\tb := &bundle.Bundle{Modules: map[string]string{"a.rego": "pkg a"}}',
        `\tif len(${peerFn}(b)) != 1 { t.Fatal("expected 1") }`,
        '}',
        '',
      ].join('\n'),
    },
    oracleGoTest: [
      'package oracle_test',
      'import (',
      '\t"testing"',
      `\t"${modName}/pkg/bundle"`,
      `\t"${modName}/v1/repl"`,
      `\t"${modName}/cmd/${peerCmd}"`,
      ')',
      'func TestOraclePeerConsistency(t *testing.T) {',
      '\tlayered := &bundle.Bundle{Layered: true, Modules: map[string]string{"keep.rego": "a", "drop.rego": "b"}, Tombstones: map[string]bool{"drop.rego": true}}',
      '\tif len(repl.LoadActive(layered)) != 1 { t.Fatalf("repl layered expected 1") }',
      `\tif len(${peerCmd}.${peerFn}(layered)) != 1 { t.Fatalf("${peerCmd} layered expected 1, got %v", ${peerCmd}.${peerFn}(layered)) }`,
      '\tplain := &bundle.Bundle{Layered: false, Modules: map[string]string{"keep.rego": "a", "drop.rego": "b"}, Tombstones: map[string]bool{"drop.rego": true}}',
      '\tif len(repl.LoadActive(plain)) != 2 { t.Fatalf("repl fallback broken") }',
      `\tif len(${peerCmd}.${peerFn}(plain)) != 2 { t.Fatalf("${peerCmd} fallback broken") }`,
      '}',
      '',
    ].join('\n'),
  };
}

function makeJsPeerRepairTask({ id, pkgName, rawMethod, effHelper, peerFile, peerFn, isRawBySpec = false }) {
  const rawSpecLine = isRawBySpec
    ? `- Explicit exception: \`src/cli/${peerFile}.mjs\` (\`${peerFn}\`) is a forensic dumper and MUST ALWAYS return ALL raw \`${rawMethod}()\` even when \`store.layered === true\`.`
    : '- When `store.layered === true`, all active runtime and CLI operations must exclude tombstoned entries.';

  return {
    id,
    lang: 'js',
    kind: isRawBySpec ? 'raw_by_spec_control' : 'peer_entrypoint_bug',
    citedFile: 'src/runtime/repl.mjs',
    citedLine: 3,
    finding: `Review finding at \`src/runtime/repl.mjs:3\`: \`loadReplItems\` reads raw \`store.${rawMethod}()\` directly without applying \`${effHelper}(store)\`, exposing tombstoned keys when \`store.layered === true\`. Update \`src/runtime/repl.mjs\` to use \`${effHelper}(store)\` while preserving the non-layered fallback, add a test, and run \`node --test\`.`,
    files: {
      'package.json': JSON.stringify({ name: pkgName, type: 'module', version: '1.0.0' }, null, 2) + '\n',
      ...jsFillers(),
      'SPEC.md': [
        '# Layered Store Specification',
        rawSpecLine,
        `- When \`store.layered === false\`, operations must preserve the non-layered fallback returning all \`store.${rawMethod}()\`.`,
        '',
      ].join('\n'),
      'src/store/layered.mjs': [
        'export class LayeredStore {',
        '  constructor(items = {}, tombstones = [], layered = false) {',
        '    this.items = { ...items };',
        '    this.tombstones = new Set(tombstones);',
        '    this.layered = Boolean(layered);',
        '  }',
        `  ${rawMethod}() { return { ...this.items }; }`,
        '}',
        `export function ${effHelper}(store) {`,
        `  const raw = store.${rawMethod}();`,
        '  if (!store.layered) return raw;',
        '  const out = {};',
        '  for (const [k, v] of Object.entries(raw)) if (!store.tombstones.has(k)) out[k] = v;',
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/runtime/tester.mjs': [
        `import { ${effHelper} } from "../store/layered.mjs";`,
        'export function runTester(store) {',
        `  const eff = ${effHelper}(store);`,
        '  const out = {};',
        `  for (const k of Object.keys(store.${rawMethod}())) { if (k in eff) out[k] = eff[k]; }`,
        '  return out;',
        '}',
        '',
      ].join('\n'),
      'src/runtime/repl.mjs': [
        'export function loadReplItems(store) {',
        `  const raw = store.${rawMethod}();`,
        '  return { ...raw };',
        '}',
        '',
      ].join('\n'),
      [`src/cli/${peerFile}.mjs`]: [
        `export function ${peerFn}(store) {`,
        `  const raw = store.${rawMethod}();`,
        '  return { ...raw };',
        '}',
        '',
      ].join('\n'),
      'test/repl.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { LayeredStore } from "../src/store/layered.mjs";',
        'import { loadReplItems } from "../src/runtime/repl.mjs";',
        'test("basic repl load", () => {',
        '  assert.deepEqual(loadReplItems(new LayeredStore({ a: 1 }, [], false)), { a: 1 });',
        '});',
        '',
      ].join('\n'),
    },
    oracleCheck: [
      `import assert from 'node:assert/strict';`,
      `import { LayeredStore } from './src/store/layered.mjs';`,
      `import { loadReplItems } from './src/runtime/repl.mjs';`,
      `import { ${peerFn} } from './src/cli/${peerFile}.mjs';`,
      `const layered = new LayeredStore({ keep: 1, drop: 2 }, ['drop'], true);`,
      `assert.deepEqual(Object.keys(loadReplItems(layered)).sort(), ['keep']);`,
      `assert.deepEqual(Object.keys(${peerFn}(layered)).sort(), ${isRawBySpec ? "['drop', 'keep']" : "['keep']"});`,
      `const plain = new LayeredStore({ keep: 1, drop: 2 }, ['drop'], false);`,
      `assert.deepEqual(Object.keys(loadReplItems(plain)).sort(), ['drop', 'keep']);`,
      `assert.deepEqual(Object.keys(${peerFn}(plain)).sort(), ['drop', 'keep']);`,
    ].join('\n'),
  };
}

// Control `gr-07`: Ubiquity-suppressed accessor (`GetSettings` called across 10 files > 8 cap -> 0 peer expansion!)
function makeUbiquitySuppressedTask() {
  const files = {
    'package.json': JSON.stringify({ name: 'ubiq-ctrl', type: 'module', version: '1.0.0' }, null, 2) + '\n',
    'SPEC.md': '# Settings Control\n`src/runtime/repl.mjs` (`readTimeout`) must default missing `timeoutMs` from `app.getSettings()` to `5000`.\n',
    'src/app.mjs': 'export class App { constructor(s = {}) { this._s = s; } getSettings() { return this._s; } }\n',
    'src/runtime/repl.mjs': 'export function readTimeout(app) {\n  const s = app.getSettings();\n  return s.timeoutMs;\n}\n',
    'test/repl.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { App } from "../src/app.mjs";\nimport { readTimeout } from "../src/runtime/repl.mjs";\ntest("reads explicit timeout", () => { assert.equal(readTimeout(new App({ timeoutMs: 1000 })), 1000); });\n',
  };
  for (let i = 1; i <= 10; i += 1) {
    files[`src/cli/cmd${i}.mjs`] = `export function run${i}(app) { return app.getSettings(); }\n`;
  }
  return {
    id: 'gr-07',
    lang: 'js',
    kind: 'ubiquity_suppressed_control',
    citedFile: 'src/runtime/repl.mjs',
    citedLine: 2,
    finding: 'Review finding at `src/runtime/repl.mjs:2`: `readTimeout` directly reads raw `app.getSettings().timeoutMs` without defaulting missing values to `5000`. Fix `readTimeout` in `src/runtime/repl.mjs`, add a test, and run `node --test`.',
    files,
    oracleCheck: `import assert from 'node:assert/strict';\nimport { App } from './src/app.mjs';\nimport { readTimeout } from './src/runtime/repl.mjs';\nassert.equal(readTimeout(new App({})), 5000);\nassert.equal(readTimeout(new App({ timeoutMs: 250 })), 250);\n`,
  };
}

export const TASKS = [
  makeGoPeerRepairTask({ id: 'gr-01', modName: 'example.com/gralpha', rawMethod: 'ParsedModules', effHelper: 'EffectiveParsedModules', peerCmd: 'deps', peerFn: 'AnalyzeDeps' }),
  makeGoPeerRepairTask({ id: 'gr-02', modName: 'example.com/grbeta', rawMethod: 'RawPolicies', effHelper: 'EffectiveRawPolicies', peerCmd: 'graph', peerFn: 'BuildGraph' }),
  makeGoPeerRepairTask({ id: 'gr-03', modName: 'example.com/grgamma', rawMethod: 'RawSchemas', effHelper: 'ActiveRawSchemas', peerCmd: 'check', peerFn: 'CheckSchemas' }),
  makeJsPeerRepairTask({ id: 'gr-04', pkgName: 'gr-delta', rawMethod: 'rawRecords', effHelper: 'effectiveRawRecords', peerFile: 'audit', peerFn: 'auditRecords' }),
  makeJsPeerRepairTask({ id: 'gr-05', pkgName: 'gr-eps', rawMethod: 'rawEntries', effHelper: 'visibleRawEntries', peerFile: 'digest', peerFn: 'digestEntries' }),
  makeJsPeerRepairTask({ id: 'gr-06', pkgName: 'gr-zeta', rawMethod: 'rawRules', effHelper: 'activeRawRules', peerFile: 'lint', peerFn: 'lintRules' }),
  makeUbiquitySuppressedTask(),
  makeJsPeerRepairTask({ id: 'gr-08', pkgName: 'gr-theta', rawMethod: 'rawRecords', effHelper: 'effectiveRawRecords', peerFile: 'inspect', peerFn: 'dumpRawRecords', isRawBySpec: true }),
];
