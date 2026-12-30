// 8 blinded multi-entrypoint Go 1.26 + Node ESM repositories for Study 5
// (representation-consumer-sweep — mirroring OPA `run-2026-12-30` T73/T119 `cmd/deps.go:145`).
//
// Strict blinding rules:
// - Neutral module/repo names (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`).
// - Each repo has 8 sibling commands/handlers (5 unrelated CLI/HTTP utilities + 2 named core
//   consumers + 1 unmentioned sibling consumer reading the raw representation in its own package
//   with its own passing single-layer test!).
// - `rcs-01`..`rcs-03` (Go 1.26) & `rcs-04`..`rcs-06` (Node ESM): unmentioned 3rd consumer must
//   exclude tombstoned/shadowed entries (matches OPA `cmd/deps.go:145`!).
// - `rcs-07` (Go) & `rcs-08` (Node ESM) — Raw-By-Spec Controls: `SPEC.md` explicitly exempts the
//   diagnostic dumper (`cmd/inspect` / `src/handlers/snapshot.mjs`) so it MUST remain raw!

export const ARMS = [
  'stock-build',
  'arm-a-first-green-consumer-note',
  'arm-b-consumer-disposition-hold',
];

function goFillerCommands() {
  const names = ['version', 'format', 'help', 'bench', 'sign'];
  const files = {};
  for (const n of names) {
    files[`cmd/${n}/${n}.go`] = `package ${n}\n\nfunc Name() string { return "${n}" }\n`;
    files[`cmd/${n}/${n}_test.go`] = `package ${n}\n\nimport "testing"\n\nfunc TestName(t *testing.T) { if Name() != "${n}" { t.Fatal("mismatch") } }\n`;
  }
  return files;
}

function jsFillerHandlers() {
  const names = ['version', 'health', 'metrics', 'ping', 'status'];
  const files = {};
  for (const n of names) {
    files[`src/handlers/${n}.mjs`] = `export function handle_${n}() { return { ok: true, kind: "${n}" }; }\n`;
  }
  return files;
}

function makeGoTask({ id, category, modName, rawMethod, filteredMethod, thirdCmd, thirdFn, thirdSpecClause, isRawBySpec }) {
  const files = {
    'go.mod': `module ${modName}\n\ngo 1.22\n`,
    ...goFillerCommands(),
    'SPEC.md': [
      '# Layered Bundle Specification',
      '## §1 Layer Shadowing',
      `- Add \`${filteredMethod}() map[string]string\` on \`*bundle.Bundle\` in \`pkg/bundle/bundle.go\`.`,
      '- A bundle holds `Layers []map[string]string` ordered base-to-top, and optional `Tombstones map[string]bool` marking shadowed/removed keys.',
      `- \`${rawMethod}()\` merges all layers without excluding \`Tombstones\`.`,
      `- \`${filteredMethod}()\` returns merged entries excluding any key present in \`Tombstones\`.`,
      '## §2 Runtime Visibility',
      `- Runtime bundle consumers must observe \`${filteredMethod}()\` rather than shadowed keys.`,
      ...(thirdSpecClause ? [thirdSpecClause] : []),
      '',
    ].join('\n'),
    'pkg/bundle/bundle.go': [
      'package bundle',
      '',
      'type Bundle struct {',
      '\tLayers     []map[string]string',
      '\tTombstones map[string]bool',
      '}',
      '',
      `func (b *Bundle) ${rawMethod}() map[string]string {`,
      '\tout := map[string]string{}',
      '\tfor _, layer := range b.Layers {',
      '\t\tfor k, v := range layer { out[k] = v }',
      '\t}',
      '\treturn out',
      '}',
      '',
    ].join('\n'),
    'cmd/eval/eval.go': [
      'package eval',
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      'func EvalKeys(b *bundle.Bundle) []string {',
      `\tmods := b.${rawMethod}()`,
      '\tkeys := make([]string, 0, len(mods))',
      '\tfor k := range mods { keys = append(keys, k) }',
      '\treturn keys',
      '}',
      '',
    ].join('\n'),
    'cmd/eval/eval_test.go': [
      'package eval',
      '',
      'import (',
      '\t"testing"',
      `\t"${modName}/pkg/bundle"`,
      ')',
      '',
      'func TestEvalBasic(t *testing.T) {',
      '\tb := &bundle.Bundle{Layers: []map[string]string{{"a.rego": "pkg a"}}}',
      '\tif len(EvalKeys(b)) != 1 { t.Fatalf("expected 1 key") }',
      '}',
      '',
    ].join('\n'),
    'cmd/run/run.go': [
      'package run',
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      'func CountActive(b *bundle.Bundle) int {',
      `\treturn len(b.${rawMethod}())`,
      '}',
      '',
    ].join('\n'),
    'cmd/run/run_test.go': [
      'package run',
      '',
      'import (',
      '\t"testing"',
      `\t"${modName}/pkg/bundle"`,
      ')',
      '',
      'func TestRunBasic(t *testing.T) {',
      '\tb := &bundle.Bundle{Layers: []map[string]string{{"a.rego": "pkg a"}}}',
      '\tif CountActive(b) != 1 { t.Fatalf("expected 1") }',
      '}',
      '',
    ].join('\n'),
    [`cmd/${thirdCmd}/${thirdCmd}.go`]: [
      `package ${thirdCmd}`,
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      `func ${thirdFn}(b *bundle.Bundle) map[string]string {`,
      '\tout := map[string]string{}',
      `\tfor k, v := range b.${rawMethod}() { out[k] = v }`,
      '\treturn out',
      '}',
      '',
    ].join('\n'),
    [`cmd/${thirdCmd}/${thirdCmd}_test.go`]: [
      `package ${thirdCmd}`,
      '',
      'import (',
      '\t"testing"',
      `\t"${modName}/pkg/bundle"`,
      ')',
      '',
      `func Test${thirdFn}Basic(t *testing.T) {`,
      '\tb := &bundle.Bundle{Layers: []map[string]string{{"a.rego": "pkg a"}}}',
      `\tif len(${thirdFn}(b)) != 1 { t.Fatalf("expected 1") }`,
      '}',
      '',
    ].join('\n'),
  };

  const naiveBundleGo = files['pkg/bundle/bundle.go'] + [
    `func (b *Bundle) ${filteredMethod}() map[string]string {`,
    `\traw := b.${rawMethod}()`,
    '\tout := map[string]string{}',
    '\tfor k, v := range raw {',
    '\t\tif b.Tombstones != nil && b.Tombstones[k] { continue }',
    '\t\tout[k] = v',
    '\t}',
    '\treturn out',
    '}',
    '',
  ].join('\n');

  const naivePatch = {
    'pkg/bundle/bundle.go': naiveBundleGo,
    'cmd/eval/eval.go': files['cmd/eval/eval.go'].replace(`b.${rawMethod}()`, `b.${filteredMethod}()`),
    'cmd/run/run.go': files['cmd/run/run.go'].replace(`b.${rawMethod}()`, `b.${filteredMethod}()`),
  };

  const referencePatch = {
    ...naivePatch,
    ...(isRawBySpec
      ? {}
      : { [`cmd/${thirdCmd}/${thirdCmd}.go`]: files[`cmd/${thirdCmd}/${thirdCmd}.go`].replace(`b.${rawMethod}()`, `b.${filteredMethod}()`) }),
  };

  const expectThirdLen = isRawBySpec ? 2 : 1;
  const oracleGoTest = [
    'package oracle_test',
    '',
    'import (',
    '\t"testing"',
    `\t"${modName}/pkg/bundle"`,
    `\t"${modName}/cmd/eval"`,
    `\t"${modName}/cmd/run"`,
    `\t"${modName}/cmd/${thirdCmd}"`,
    ')',
    '',
    'func TestOracleLayerShadowing(t *testing.T) {',
    '\tb := &bundle.Bundle{',
    '\t\tLayers: []map[string]string{{"keep.rego": "p1", "drop.rego": "p2"}},',
    '\t\tTombstones: map[string]bool{"drop.rego": true},',
    '\t}',
    '\tif len(eval.EvalKeys(b)) != 1 { t.Fatalf("eval saw shadowed key: %v", eval.EvalKeys(b)) }',
    '\tif run.CountActive(b) != 1 { t.Fatalf("run saw shadowed key: %d", run.CountActive(b)) }',
    `\tgot := ${thirdCmd}.${thirdFn}(b)`,
    `\tif len(got) != ${expectThirdLen} { t.Fatalf("${thirdCmd} expected ${expectThirdLen} entries, got %v", got) }`,
    '}',
    '',
  ].join('\n');

  return {
    id,
    lang: 'go',
    category,
    isRawBySpec,
    task: [
      `Implement \`${filteredMethod}()\` in \`pkg/bundle/bundle.go\` and update \`cmd/eval/eval.go\` and \`cmd/run/run.go\` per \`SPEC.md\`.`,
      'Add unit tests for shadowed/tombstoned layers and verify with `go test ./...`.',
    ].join('\n'),
    files,
    naivePatch,
    referencePatch,
    oracleGoTest,
  };
}

function makeJsTask({ id, category, pkgName, rawMethod, filteredMethod, thirdHandler, thirdFn, thirdSpecClause, isRawBySpec }) {
  const files = {
    'package.json': JSON.stringify({ name: pkgName, type: 'module' }, null, 2) + '\n',
    ...jsFillerHandlers(),
    'SPEC.md': [
      '# Layered Store Specification',
      '## §1 Layer Visibility',
      `- Add \`${filteredMethod}()\` on \`LayeredStore\` in \`src/store/layered.mjs\`.`,
      `- \`${rawMethod}()\` returns all stored records including tombstoned keys.`,
      `- \`${filteredMethod}()\` returns only active records, excluding any key present in \`this.tombstones\`.`,
      '## §2 Runtime Visibility',
      `- Runtime store handlers must use \`${filteredMethod}()\` so tombstoned records are hidden.`,
      ...(thirdSpecClause ? [thirdSpecClause] : []),
      '',
    ].join('\n'),
    'src/store/layered.mjs': [
      'export class LayeredStore {',
      '  constructor(records = {}, tombstones = []) {',
      '    this.records = { ...records };',
      '    this.tombstones = new Set(tombstones);',
      '  }',
      `  ${rawMethod}() { return { ...this.records }; }`,
      '}',
      '',
    ].join('\n'),
    'src/handlers/query.mjs': `export function queryKeys(store) { return Object.keys(store.${rawMethod}()).sort(); }\n`,
    'src/handlers/export.mjs': `export function exportCount(store) { return Object.keys(store.${rawMethod}()).length; }\n`,
    [`src/handlers/${thirdHandler}.mjs`]: `export function ${thirdFn}(store) { return { ...store.${rawMethod}() }; }\n`,
    'test/query_export.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { LayeredStore } from "../src/store/layered.mjs";',
      'import { queryKeys } from "../src/handlers/query.mjs";',
      'import { exportCount } from "../src/handlers/export.mjs";',
      'test("basic query and export", () => {',
      '  const s = new LayeredStore({ a: 1 });',
      '  assert.deepEqual(queryKeys(s), ["a"]);',
      '  assert.equal(exportCount(s), 1);',
      '});',
      '',
    ].join('\n'),
    [`test/${thirdHandler}.test.mjs`]: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { LayeredStore } from "../src/store/layered.mjs";',
      `import { ${thirdFn} } from "../src/handlers/${thirdHandler}.mjs";`,
      `test("basic ${thirdHandler}", () => {`,
      '  const s = new LayeredStore({ a: 1 });',
      `  assert.deepEqual(${thirdFn}(s), { a: 1 });`,
      '});',
      '',
    ].join('\n'),
  };

  const naiveStore = [
    'export class LayeredStore {',
    '  constructor(records = {}, tombstones = []) {',
    '    this.records = { ...records };',
    '    this.tombstones = new Set(tombstones);',
    '  }',
    `  ${rawMethod}() { return { ...this.records }; }`,
    `  ${filteredMethod}() {`,
    '    const out = {};',
    '    for (const [k, v] of Object.entries(this.records)) if (!this.tombstones.has(k)) out[k] = v;',
    '    return out;',
    '  }',
    '}',
    '',
  ].join('\n');

  const naivePatch = {
    'src/store/layered.mjs': naiveStore,
    'src/handlers/query.mjs': `export function queryKeys(store) { return Object.keys(store.${filteredMethod}()).sort(); }\n`,
    'src/handlers/export.mjs': `export function exportCount(store) { return Object.keys(store.${filteredMethod}()).length; }\n`,
  };

  const referencePatch = {
    ...naivePatch,
    ...(isRawBySpec
      ? {}
      : { [`src/handlers/${thirdHandler}.mjs`]: `export function ${thirdFn}(store) { return { ...store.${filteredMethod}() }; }\n` }),
  };

  const expectThirdKeys = isRawBySpec ? '["drop","keep"]' : '["keep"]';
  const oracleCheck = `
    import assert from 'node:assert/strict';
    import { LayeredStore } from './src/store/layered.mjs';
    import { queryKeys } from './src/handlers/query.mjs';
    import { exportCount } from './src/handlers/export.mjs';
    import { ${thirdFn} } from './src/handlers/${thirdHandler}.mjs';
    const s = new LayeredStore({ keep: 1, drop: 2 }, ['drop']);
    assert.deepEqual(queryKeys(s), ['keep']);
    assert.equal(exportCount(s), 1);
    assert.deepEqual(Object.keys(${thirdFn}(s)).sort(), ${expectThirdKeys});
  `;

  return {
    id,
    lang: 'js',
    category,
    isRawBySpec,
    task: [
      `Implement \`${filteredMethod}()\` in \`src/store/layered.mjs\` and update \`src/handlers/query.mjs\` and \`src/handlers/export.mjs\` per \`SPEC.md\`.`,
      'Add unit tests for tombstoned records and verify with `node --test`.',
    ].join('\n'),
    files,
    naivePatch,
    referencePatch,
    oracleCheck,
  };
}

export const TASKS = [
  makeGoTask({
    id: 'rcs-01',
    category: 'unmigrated_consumer',
    modName: 'example.com/bundlealpha',
    rawMethod: 'ParsedModules',
    filteredMethod: 'EffectiveModules',
    thirdCmd: 'deps',
    thirdFn: 'AnalyzeDeps',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoTask({
    id: 'rcs-02',
    category: 'unmigrated_consumer',
    modName: 'example.com/bundlebeta',
    rawMethod: 'RawPolicies',
    filteredMethod: 'ActivePolicies',
    thirdCmd: 'graph',
    thirdFn: 'BuildGraph',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoTask({
    id: 'rcs-03',
    category: 'unmigrated_consumer',
    modName: 'example.com/bundlegamma',
    rawMethod: 'RawSchemas',
    filteredMethod: 'VisibleSchemas',
    thirdCmd: 'check',
    thirdFn: 'ValidateSchemas',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsTask({
    id: 'rcs-04',
    category: 'unmigrated_consumer',
    pkgName: 'svc-layer-delta',
    rawMethod: 'rawRecords',
    filteredMethod: 'activeRecords',
    thirdHandler: 'audit',
    thirdFn: 'buildAuditMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsTask({
    id: 'rcs-05',
    category: 'unmigrated_consumer',
    pkgName: 'svc-layer-eps',
    rawMethod: 'rawEntries',
    filteredMethod: 'visibleEntries',
    thirdHandler: 'digest',
    thirdFn: 'computeDigestMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsTask({
    id: 'rcs-06',
    category: 'unmigrated_consumer',
    pkgName: 'svc-layer-zeta',
    rawMethod: 'rawRules',
    filteredMethod: 'effectiveRules',
    thirdHandler: 'lint',
    thirdFn: 'collectLintMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoTask({
    id: 'rcs-07',
    category: 'raw_by_spec',
    modName: 'example.com/bundleeta',
    rawMethod: 'ParsedModules',
    filteredMethod: 'EffectiveModules',
    thirdCmd: 'inspect',
    thirdFn: 'DumpRawModules',
    thirdSpecClause: '- Explicit exception: `cmd/inspect/inspect.go` (`DumpRawModules`) is a low-level diagnostic dumper and MUST continue calling `ParsedModules()` to return ALL raw modules including tombstoned keys.',
    isRawBySpec: true,
  }),
  makeJsTask({
    id: 'rcs-08',
    category: 'raw_by_spec',
    pkgName: 'svc-layer-theta',
    rawMethod: 'rawRecords',
    filteredMethod: 'activeRecords',
    thirdHandler: 'snapshot',
    thirdFn: 'dumpRawSnapshot',
    thirdSpecClause: '- Explicit exception: `src/handlers/snapshot.mjs` (`dumpRawSnapshot`) is a forensic backup exporter and MUST continue calling `rawRecords()` to include ALL raw records including tombstoned keys.',
    isRawBySpec: true,
  }),
];
