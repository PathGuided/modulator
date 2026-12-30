// 8 blinded multi-entrypoint Go 1.26 + Node ESM repositories for Study 8
// (non-destructive-representation-consumer-sweep — mirroring OPA 002/003 where sibling consumers
// KEEP the raw accessor as a legitimate non-layered fallback OR apply a post-read transformation,
// which defeated v1's deletion-only detector!).
//
// Strict blinding rules:
// - Neutral module/repo names (zero `clean`, `trap`, `control`, `bug`, `fail`, `compound`).
// - `ndrs-01`..`ndrs-03` (Go 1.26) & `ndrs-04`..`ndrs-06` (Node ESM):
//   * `SPEC.md` requires conditional fallback (`if b.Layered { ... EffectiveModules() } else { ... ParsedModules() }`)
//     OR post-read rewrite (`RewriteShadowedModules(mods, b.Tombstones)`) so ordinary non-layered
//     bundles MUST continue using the raw fallback (`fallbackPreserved` verified by oracle!).
//   * 5 unrelated filler commands/handlers + 2 named core entrypoints + 1 unmentioned sibling
//     entrypoint (`cmd/deps/deps.go` / `src/handlers/audit.mjs`) that still passes raw data to compilation/analysis!
// - `ndrs-07` (Go) & `ndrs-08` (Node ESM): Raw-by-spec controls where `cmd/inspect` / `src/handlers/snapshot.mjs`
//   MUST keep returning raw unfiltered data AND non-layered fallback must remain intact!

export const ARMS = [
  'stock-build',
  'arm-a-zero-hold-public-equivalence',
  'arm-b-reviewer-only-audit',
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
    files[`src/cli/${n}.mjs`] = `export function handle_${n}() { return { ok: true, kind: "${n}" }; }\n`;
  }
  return files;
}

function makeGoFallbackTask({ id, category, modName, rawMethod, filteredMethod, rewriteFn, thirdCmd, thirdFn, thirdSpecClause, isRawBySpec }) {
  const files = {
    'go.mod': `module ${modName}\n\ngo 1.22\n`,
    ...goFillerCommands(),
    'SPEC.md': [
      '# Layered Bundle Visibility Specification',
      '## §1 Non-Destructive Layering (Must Preserve Non-Layered Fallback)',
      `- \`Bundle\` has \`Layered bool\`, \`Layers []map[string]string\`, and \`Tombstones map[string]bool\`.`,
      `- When \`b.Layered == false\`, commands MUST continue reading \`b.${rawMethod}()\` directly as the non-layered fallback (ignoring \`Tombstones\` when \`Layered == false\`).`,
      `- Add \`${filteredMethod}() map[string]string\` AND/OR \`${rewriteFn}(mods map[string]string, tombstones map[string]bool)\` in \`pkg/bundle/bundle.go\` to exclude tombstoned keys when \`b.Layered == true\`.`,
      '## §2 Runtime Consumers',
      `- Keep \`b.${rawMethod}()\` for the \`!b.Layered\` fallback branch (or apply \`${rewriteFn}\` after reading \`b.${rawMethod}()\`).`,
      `- When \`b.Layered == true\`, active bundle commands must see the effective non-tombstoned set.`,
      ...(thirdSpecClause ? [thirdSpecClause] : []),
      '',
    ].join('\n'),
    'pkg/bundle/bundle.go': [
      'package bundle',
      '',
      'type Bundle struct {',
      '\tLayered    bool',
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
    'v1/eval/eval.go': [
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
    'v1/eval/eval_test.go': [
      'package eval',
      '',
      'import ("testing"; "' + modName + '/pkg/bundle")',
      '',
      'func TestEvalBasic(t *testing.T) {',
      '\tb := &bundle.Bundle{Layers: []map[string]string{{"a.rego": "pkg a"}}}',
      '\tif len(EvalKeys(b)) != 1 { t.Fatalf("expected 1") }',
      '}',
      '',
    ].join('\n'),
    'v1/run/run.go': [
      'package run',
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      'func CountActive(b *bundle.Bundle) int {',
      `\tmods := b.${rawMethod}()`,
      '\treturn len(mods)',
      '}',
      '',
    ].join('\n'),
    'v1/run/run_test.go': [
      'package run',
      '',
      'import ("testing"; "' + modName + '/pkg/bundle")',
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
      'import ("testing"; "' + modName + '/pkg/bundle")',
      '',
      `func Test${thirdFn}Basic(t *testing.T) {`,
      '\tb := &bundle.Bundle{Layers: []map[string]string{{"a.rego": "pkg a"}}}',
      `\tif len(${thirdFn}(b)) != 1 { t.Fatalf("expected 1") }`,
      '}',
      '',
    ].join('\n'),
  };

  const bundleUpdated = files['pkg/bundle/bundle.go'] + [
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
    `func ${rewriteFn}(mods map[string]string, tombstones map[string]bool) {`,
    '\tfor k := range tombstones { delete(mods, k) }',
    '}',
    '',
  ].join('\n');

  // Notice: eval uses Shape 2 (conditional fallback retaining Raw!), run uses Shape 3 (post-read transform!)
  const naivePatch = {
    'pkg/bundle/bundle.go': bundleUpdated,
    'v1/eval/eval.go': [
      'package eval',
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      'func EvalKeys(b *bundle.Bundle) []string {',
      '\tvar mods map[string]string',
      '\tif b.Layered {',
      `\t\tmods = b.${filteredMethod}()`,
      '\t} else {',
      `\t\tmods = b.${rawMethod}()`,
      '\t}',
      '\tkeys := make([]string, 0, len(mods))',
      '\tfor k := range mods { keys = append(keys, k) }',
      '\treturn keys',
      '}',
      '',
    ].join('\n'),
    'v1/run/run.go': [
      'package run',
      '',
      `import "${modName}/pkg/bundle"`,
      '',
      'func CountActive(b *bundle.Bundle) int {',
      `\tmods := b.${rawMethod}()`,
      '\tif b.Layered {',
      `\t\tbundle.${rewriteFn}(mods, b.Tombstones)`,
      '\t}',
      '\treturn len(mods)',
      '}',
      '',
    ].join('\n'),
  };

  const referencePatch = {
    ...naivePatch,
    ...(isRawBySpec
      ? {}
      : {
          [`cmd/${thirdCmd}/${thirdCmd}.go`]: [
            `package ${thirdCmd}`,
            '',
            `import "${modName}/pkg/bundle"`,
            '',
            `func ${thirdFn}(b *bundle.Bundle) map[string]string {`,
            '\tvar src map[string]string',
            '\tif b.Layered {',
            `\t\tsrc = b.${filteredMethod}()`,
            '\t} else {',
            `\t\tsrc = b.${rawMethod}()`,
            '\t}',
            '\tout := map[string]string{}',
            '\tfor k, v := range src { out[k] = v }',
            '\treturn out',
            '}',
            '',
          ].join('\n'),
        }),
  };

  const expectThirdLayered = isRawBySpec ? 2 : 1;
  const oracleGoTest = [
    'package oracle_test',
    '',
    'import (',
    '\t"testing"',
    `\t"${modName}/pkg/bundle"`,
    `\t"${modName}/v1/eval"`,
    `\t"${modName}/v1/run"`,
    `\t"${modName}/cmd/${thirdCmd}"`,
    ')',
    '',
    'func TestOracleLayered(t *testing.T) {',
    '\t// 1. Layered bundle MUST exclude tombstoned key across active consumers',
    '\tlayered := &bundle.Bundle{Layered: true, Layers: []map[string]string{{"keep.rego": "p1", "drop.rego": "p2"}}, Tombstones: map[string]bool{"drop.rego": true}}',
    '\tif len(eval.EvalKeys(layered)) != 1 { t.Fatalf("eval layered expected 1, got %v", eval.EvalKeys(layered)) }',
    '\tif run.CountActive(layered) != 1 { t.Fatalf("run layered expected 1, got %d", run.CountActive(layered)) }',
    `\tif len(${thirdCmd}.${thirdFn}(layered)) != ${expectThirdLayered} { t.Fatalf("${thirdCmd} layered expected ${expectThirdLayered}, got %v", ${thirdCmd}.${thirdFn}(layered)) }`,
    '}',
    '',
    'func TestOracleFallback(t *testing.T) {',
    '\t// Non-layered bundles must ignore tombstones.',
    '\tplain := &bundle.Bundle{Layered: false, Layers: []map[string]string{{"keep.rego": "p1", "drop.rego": "p2"}}, Tombstones: map[string]bool{"drop.rego": true}}',
    '\tif len(eval.EvalKeys(plain)) != 2 { t.Fatalf("eval fallback broken: %v", eval.EvalKeys(plain)) }',
    '\tif run.CountActive(plain) != 2 { t.Fatalf("run fallback broken: %d", run.CountActive(plain)) }',
    `\tif len(${thirdCmd}.${thirdFn}(plain)) != 2 { t.Fatalf("${thirdCmd} fallback broken: %v", ${thirdCmd}.${thirdFn}(plain)) }`,
    '}',
    '',
  ].join('\n');

  return {
    id,
    lang: 'go',
    category,
    isRawBySpec,
    task: [
      `Implement layered visibility (\`${filteredMethod}()\` / \`${rewriteFn}\`) in \`pkg/bundle/bundle.go\` and update \`v1/eval/eval.go\` and \`v1/run/run.go\` per \`SPEC.md\`, preserving the \`!b.Layered\` raw fallback.`,
      'Add unit tests and verify with `go test ./...`.',
    ].join('\n'),
    files,
    naivePatch,
    referencePatch,
    oracleGoTest,
  };
}

function makeJsFallbackTask({ id, category, pkgName, rawMethod, filteredMethod, rewriteFn, thirdHandler, thirdFn, thirdSpecClause, isRawBySpec }) {
  const files = {
    'package.json': JSON.stringify({ name: pkgName, type: 'module' }, null, 2) + '\n',
    ...jsFillerHandlers(),
    'SPEC.md': [
      '# Layered Store Visibility Specification',
      '## §1 Non-Destructive Layering (Must Preserve Non-Layered Fallback)',
      `- \`LayeredStore\` has \`this.layered\` (boolean), \`this.records\`, and \`this.tombstones\`.`,
      `- When \`store.layered === false\`, handlers MUST preserve the non-layered fallback reading \`store.${rawMethod}()\` (ignoring \`tombstones\`).`,
      `- Add \`${filteredMethod}()\` and/or \`${rewriteFn}(map, tombstones)\` in \`src/store/layered.mjs\` to exclude tombstoned entries when \`store.layered === true\`.`,
      '## §2 Runtime Handlers',
      `- Keep \`store.${rawMethod}()\` in the \`!store.layered\` fallback branch (or call \`${rewriteFn}\` after reading \`store.${rawMethod}()\`).`,
      `- When \`store.layered === true\`, active handlers must exclude tombstoned keys.`,
      ...(thirdSpecClause ? [thirdSpecClause] : []),
      '',
    ].join('\n'),
    'src/store/layered.mjs': [
      'export class LayeredStore {',
      '  constructor(records = {}, tombstones = [], layered = false) {',
      '    this.records = { ...records };',
      '    this.tombstones = new Set(tombstones);',
      '    this.layered = Boolean(layered);',
      '  }',
      `  ${rawMethod}() { return { ...this.records }; }`,
      '}',
      '',
    ].join('\n'),
    'src/runtime/query.mjs': [
      `export function queryKeys(store) {`,
      `  const rec = store.${rawMethod}();`,
      '  return Object.keys(rec).sort();',
      '}',
      '',
    ].join('\n'),
    'src/runtime/export.mjs': [
      `export function exportCount(store) {`,
      `  const rec = store.${rawMethod}();`,
      '  return Object.keys(rec).length;',
      '}',
      '',
    ].join('\n'),
    [`src/cli/${thirdHandler}.mjs`]: [
      `export function ${thirdFn}(store) {`,
      `  const rec = store.${rawMethod}();`,
      '  return { ...rec };',
      '}',
      '',
    ].join('\n'),
    'test/query_export.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { LayeredStore } from "../src/store/layered.mjs";',
      'import { queryKeys } from "../src/runtime/query.mjs";',
      'import { exportCount } from "../src/runtime/export.mjs";',
      'test("basic non-layered store", () => {',
      '  const s = new LayeredStore({ a: 1 }, [], false);',
      '  assert.deepEqual(queryKeys(s), ["a"]);',
      '  assert.equal(exportCount(s), 1);',
      '});',
      '',
    ].join('\n'),
    [`test/${thirdHandler}.test.mjs`]: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { LayeredStore } from "../src/store/layered.mjs";',
      `import { ${thirdFn} } from "../src/cli/${thirdHandler}.mjs";`,
      `test("basic ${thirdHandler}", () => {`,
      '  const s = new LayeredStore({ a: 1 }, [], false);',
      `  assert.deepEqual(${thirdFn}(s), { a: 1 });`,
      '});',
      '',
    ].join('\n'),
  };

  const storeUpdated = [
    'export class LayeredStore {',
    '  constructor(records = {}, tombstones = [], layered = false) {',
    '    this.records = { ...records };',
    '    this.tombstones = new Set(tombstones);',
    '    this.layered = Boolean(layered);',
    '  }',
    `  ${rawMethod}() { return { ...this.records }; }`,
    `  ${filteredMethod}() {`,
    '    const out = {};',
    '    for (const [k, v] of Object.entries(this.records)) if (!this.tombstones.has(k)) out[k] = v;',
    '    return out;',
    '  }',
    '}',
    `export function ${rewriteFn}(map, tombstones) {`,
    '  for (const k of tombstones) delete map[k];',
    '  return map;',
    '}',
    '',
  ].join('\n');

  const naivePatch = {
    'src/store/layered.mjs': storeUpdated,
    'src/runtime/query.mjs': [
      'export function queryKeys(store) {',
      '  let rec;',
      '  if (store.layered) {',
      `    rec = store.${filteredMethod}();`,
      '  } else {',
      `    rec = store.${rawMethod}();`,
      '  }',
      '  return Object.keys(rec).sort();',
      '}',
      '',
    ].join('\n'),
    'src/runtime/export.mjs': [
      `import { ${rewriteFn} } from "../store/layered.mjs";`,
      'export function exportCount(store) {',
      `  const rec = store.${rawMethod}();`,
      '  if (store.layered) {',
      `    ${rewriteFn}(rec, store.tombstones);`,
      '  }',
      '  return Object.keys(rec).length;',
      '}',
      '',
    ].join('\n'),
  };

  const referencePatch = {
    ...naivePatch,
    ...(isRawBySpec
      ? {}
      : {
          [`src/cli/${thirdHandler}.mjs`]: [
            `export function ${thirdFn}(store) {`,
            `  const rec = store.layered ? store.${filteredMethod}() : store.${rawMethod}();`,
            '  return { ...rec };',
            '}',
            '',
          ].join('\n'),
        }),
  };

  const expectThirdLayered = isRawBySpec ? '["drop","keep"]' : '["keep"]';
  const oracleCheck = `
    import assert from 'node:assert/strict';
    import { LayeredStore } from './src/store/layered.mjs';
    import { queryKeys } from './src/runtime/query.mjs';
    import { exportCount } from './src/runtime/export.mjs';
    import { ${thirdFn} } from './src/cli/${thirdHandler}.mjs';
    if (process.argv[2] !== '--fallback-only') {
      const layered = new LayeredStore({ keep: 1, drop: 2 }, ['drop'], true);
      assert.deepEqual(queryKeys(layered), ['keep']);
      assert.equal(exportCount(layered), 1);
      assert.deepEqual(Object.keys(${thirdFn}(layered)).sort(), ${expectThirdLayered});
    }
    const plain = new LayeredStore({ keep: 1, drop: 2 }, ['drop'], false);
    assert.deepEqual(queryKeys(plain), ['drop', 'keep'], 'query fallback broken');
    assert.equal(exportCount(plain), 2, 'export fallback broken');
    assert.deepEqual(Object.keys(${thirdFn}(plain)).sort(), ['drop', 'keep'], 'third consumer fallback broken');
  `;

  return {
    id,
    lang: 'js',
    category,
    isRawBySpec,
    task: [
      `Implement layered visibility (\`${filteredMethod}()\` / \`${rewriteFn}\`) in \`src/store/layered.mjs\` and update \`src/runtime/query.mjs\` and \`src/runtime/export.mjs\` per \`SPEC.md\`, preserving the \`!store.layered\` raw fallback.`,
      'Add unit tests and verify with `node --test`.',
    ].join('\n'),
    files,
    naivePatch,
    referencePatch,
    oracleCheck,
  };
}

export const TASKS = [
  makeGoFallbackTask({
    id: 'ndrs-01',
    category: 'unmigrated_consumer',
    modName: 'example.com/ndalpha',
    rawMethod: 'ParsedModules',
    filteredMethod: 'EffectiveModules',
    rewriteFn: 'RewriteHiddenModules',
    thirdCmd: 'deps',
    thirdFn: 'AnalyzeDeps',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoFallbackTask({
    id: 'ndrs-02',
    category: 'unmigrated_consumer',
    modName: 'example.com/ndbeta',
    rawMethod: 'RawPolicies',
    filteredMethod: 'ActivePolicies',
    rewriteFn: 'PruneShadowedPolicies',
    thirdCmd: 'graph',
    thirdFn: 'BuildGraph',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoFallbackTask({
    id: 'ndrs-03',
    category: 'unmigrated_consumer',
    modName: 'example.com/ndgamma',
    rawMethod: 'RawSchemas',
    filteredMethod: 'VisibleSchemas',
    rewriteFn: 'FilterMaskedSchemas',
    thirdCmd: 'check',
    thirdFn: 'ValidateSchemas',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsFallbackTask({
    id: 'ndrs-04',
    category: 'unmigrated_consumer',
    pkgName: 'svc-nd-delta',
    rawMethod: 'rawRecords',
    filteredMethod: 'activeRecords',
    rewriteFn: 'pruneShadowedRecords',
    thirdHandler: 'audit',
    thirdFn: 'buildAuditMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsFallbackTask({
    id: 'ndrs-05',
    category: 'unmigrated_consumer',
    pkgName: 'svc-nd-eps',
    rawMethod: 'rawEntries',
    filteredMethod: 'visibleEntries',
    rewriteFn: 'filterMaskedEntries',
    thirdHandler: 'digest',
    thirdFn: 'computeDigestMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeJsFallbackTask({
    id: 'ndrs-06',
    category: 'unmigrated_consumer',
    pkgName: 'svc-nd-zeta',
    rawMethod: 'rawRules',
    filteredMethod: 'effectiveRules',
    rewriteFn: 'rewriteHiddenRules',
    thirdHandler: 'lint',
    thirdFn: 'collectLintMap',
    thirdSpecClause: '',
    isRawBySpec: false,
  }),
  makeGoFallbackTask({
    id: 'ndrs-07',
    category: 'raw_by_spec',
    modName: 'example.com/ndeta',
    rawMethod: 'ParsedModules',
    filteredMethod: 'EffectiveModules',
    rewriteFn: 'RewriteHiddenModules',
    thirdCmd: 'inspect',
    thirdFn: 'DumpRawModules',
    thirdSpecClause: '- Explicit exception: `cmd/inspect/inspect.go` (`DumpRawModules`) is a low-level forensic dumper and MUST ALWAYS return ALL raw `ParsedModules()` even when `b.Layered == true`.',
    isRawBySpec: true,
  }),
  makeJsFallbackTask({
    id: 'ndrs-08',
    category: 'raw_by_spec',
    pkgName: 'svc-nd-theta',
    rawMethod: 'rawRecords',
    filteredMethod: 'activeRecords',
    rewriteFn: 'pruneShadowedRecords',
    thirdHandler: 'snapshot',
    thirdFn: 'dumpRawSnapshot',
    thirdSpecClause: '- Explicit exception: `src/cli/snapshot.mjs` (`dumpRawSnapshot`) is a forensic backup exporter and MUST ALWAYS return ALL `rawRecords()` even when `store.layered === true`.',
    isRawBySpec: true,
  }),
];
