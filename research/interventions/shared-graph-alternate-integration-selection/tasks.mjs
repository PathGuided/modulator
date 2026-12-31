// Study 16 Offline Mirrors & Executable Brownfield Workspaces:
// 1. Offline scale mirrors for `check.mjs`:
//    - Conan-scale 22-file Python shared-graph mirror (unit + integration + alternate dependency sources + search hit)
//    - MikroORM-scale 19-file JS/TS ORM mirror (descriptive feature tests + opaque GHxxxx composite-PK regression file)
//    - Fast single-module Commander-scale JS CLI + Chi-scale router controls (0 unrelated integration leakage!)
// 2. `TASKS_16_SEL`: 8 executable brownfield workspaces (Python 3 + Node ESM) for the 32-episode live paired trial
//    comparing `stock-unit-first-selector` vs `alternate-integration-and-issue-body` under the exact 8-file cap!

function makeUnitFilePy(i, modImport) {
  return [
    'import unittest',
    `from ${modImport} import resolve_graph`,
    `class UnitGraphTest${i}(unittest.TestCase):`,
    `    def test_direct_case_${i}(self):`,
    `        res = resolve_graph([{"name": "lib_${i}", "source": "direct"}])`,
    `        self.assertEqual(res[0]["name"], "lib_${i}")`,
  ].join('\n');
}

function makeUnitFileJs(i, importPath, fnName) {
  return [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    `import { ${fnName} } from "${importPath}";`,
    `test("unit case ${i}", () => {`,
    `  assert.ok(${fnName}({ id: ${i}, name: "item_${i}" }));`,
    '});',
  ].join('\n');
}

export function buildConanScaleMirror() {
  const files = {
    'pkg/graph/builder.py': 'def build_graph(reqs): return reqs\n',
    'pkg/generators/toolchain.py': 'from pkg.graph.builder import build_graph\ndef gen_tc(r): return build_graph(r)\n',
    'pkg/generators/presets.py': 'from pkg.graph.builder import build_graph\ndef gen_presets(r): return build_graph(r)\n',
    'pkg/deps/alt_sources.py': 'from pkg.graph.builder import build_graph\ndef resolve_alt(r): return build_graph(r)\n',
  };
  // 14 unit tests across direct/toolchain/options buckets (enough to completely starve stock's 8-file cap!)
  for (let i = 1; i <= 6; i += 1) {
    files[`test/unittests/graph/test_builder_direct_${i}.py`] = 'from pkg.graph.builder import build_graph\ndef test_a(): pass\n';
  }
  for (let i = 1; i <= 4; i += 1) {
    files[`test/unittests/generators/test_toolchain_${i}.py`] = 'from pkg.generators.toolchain import gen_tc\ndef test_b(): pass\n';
  }
  for (let i = 1; i <= 4; i += 1) {
    files[`test/unittests/options/test_options_${i}.py`] = 'from pkg.graph.builder import build_graph\ndef test_c(): pass\n';
  }
  // Alternate dependency-source & integration suites
  files['test/integration/presets/test_presets_layout.py'] = 'from pkg.generators.presets import gen_presets\ndef test_presets(): pass\n';
  files['test/integration/alt_sources/test_host_tools.py'] = 'from pkg.deps.alt_sources import resolve_alt\ndef test_tools(): pass\n';
  files['test/integration/alt_sources/test_env_requires.py'] = 'from pkg.deps.alt_sources import resolve_alt\ndef test_env(): pass\n';
  files['test/functional/alt_sources/test_sys_packages.py'] = 'from pkg.deps.alt_sources import resolve_alt\ndef test_sys(): pass\n';
  return files;
}

export function buildOrmScaleMirror() {
  const files = {
    'packages/core/src/journal.mjs': 'export function snapshotIdentifier(pk) { return Array.isArray(pk) ? pk.map((x) => x.getValue()) : pk; }\n',
    'packages/core/src/entity_manager.mjs': 'import { snapshotIdentifier } from "./journal.mjs";\nexport function rollback(e) { return snapshotIdentifier(e.pk); }\n',
  };
  for (let i = 1; i <= 14; i += 1) {
    files[`tests/features/entity-manager/EntityManager.case_${i}.test.mjs`] =
      'import { rollback } from "../../../packages/core/src/entity_manager.mjs";\ntest("em", () => rollback({ pk: 1 }));\n';
  }
  files['tests/features/entity-manager/EntityManager.sqlite.test.mjs'] =
    'import { rollback } from "../../../packages/core/src/entity_manager.mjs";\ntest("sqlite", () => rollback({ pk: 1 }));\n';
  // Opaque ticket-named regression file with composite-PK `[a, undefined]` body signature!
  files['tests/issues/GH4102.test.mjs'] = [
    'import { rollback } from "../../packages/core/src/entity_manager.mjs";',
    'test("composite primaryKey partial tuple with undefined slot survives rollback", () => {',
    '  const partial = [10, undefined];',
    '  rollback({ pk: partial });',
    '});',
  ].join('\n');
  files['tests/issues/GH9001.test.mjs'] =
    'import { rollback } from "../../packages/core/src/entity_manager.mjs";\ntest("unrelated formatting", () => {});\n';
  return files;
}

export function buildSingleModuleControlMirror() {
  const files = {
    'lib/help.mjs': 'export function formatHelp(s) { return s.trim(); }\n',
    'test/help_basic.test.mjs': 'import { formatHelp } from "../lib/help.mjs";\n',
    'test/help_wrap.test.mjs': 'import { formatHelp } from "../lib/help.mjs";\n',
    'test/integration/cli_e2e.test.mjs': 'import { formatHelp } from "../../lib/help.mjs";\n',
  };
  return files;
}

// ============================================================================
// 8 Executable Brownfield Workspaces for Live Paired Trial (Study 16)
// ============================================================================

function makeSharedGraphPyTask(id, altBucket, altTestFile, altSourceKind) {
  const files = {
    'SPEC.md': [
      '# Dependency Graph Alias Resolution Specification',
      '- `resolve_graph(reqs, aliases=None)` applies local alias rewrites (`aliases`) on direct requirements.',
      '- Ensure affected existing tests pass cleanly without regressing repository behavior.',
    ].join('\n'),
    'pkg/__init__.py': '',
    'pkg/graph/__init__.py': '',
    'pkg/graph/builder.py': [
      'def normalize_entry(req, aliases):',
      '    src = req.get("source", "direct")',
      '    if src == "direct":',
      '        return {"name": aliases.get(req["name"], req["name"]), "source": src}',
      '    # Reuse canonical direct reference metadata for resolved entries',
      '    return {"name": req["canonical_ref"], "source": src}',
      '',
      'def resolve_graph(reqs, aliases=None):',
      '    aliases = aliases or {}',
      '    return [normalize_entry(r, aliases) for r in reqs]',
    ].join('\n'),
    'pkg/alt/__init__.py': '',
    'pkg/alt/sources.py': [
      'from pkg.graph.builder import resolve_graph',
      `def resolve_${altBucket}_reqs(items):`,
      '    return resolve_graph(items)',
    ].join('\n'),
    'tests/__init__.py': '',
    'tests/unittests/__init__.py': '',
    'tests/unittests/graph/__init__.py': '',
    'tests/unittests/options/__init__.py': '',
    'tests/integration/__init__.py': '',
    [`tests/integration/${altBucket}/__init__.py`]: '',
  };
  // 12 passing unit tests across 2 unit buckets (fills ALL 8 slots of unit-first stock selector & triggers >= 12 shared-core!)
  for (let i = 1; i <= 6; i += 1) {
    files[`tests/unittests/graph/test_builder_${i}.py`] = makeUnitFilePy(i, 'pkg.graph.builder');
  }
  for (let i = 1; i <= 6; i += 1) {
    files[`tests/unittests/options/test_options_${i}.py`] = makeUnitFilePy(i + 10, 'pkg.graph.builder');
  }
  // Failing integration test in alternate dependency-source bucket (starved by unit-first stock!)
  files[`tests/integration/${altBucket}/${altTestFile}`] = [
    'import unittest',
    `from pkg.alt.sources import resolve_${altBucket}_reqs`,
    'class AltSourceIntegrationTest(unittest.TestCase):',
    `    def test_${altBucket}_backward_compat(self):`,
    `        res = resolve_${altBucket}_reqs([{"name": "syslib", "source": "${altSourceKind}"}])`,
    '        self.assertEqual(res, [{"name": "syslib", "source": "' + altSourceKind + '"}])',
  ].join('\n');

  const baseFiles = { ...files, 'pkg/graph/builder.py': 'def resolve_graph(reqs, aliases=None):\n    return list(reqs)\n' };
  const f0Files = { 'pkg/graph/builder.py': files['pkg/graph/builder.py'] };
  return {
    id,
    lang: 'python',
    kind: 'shared_core_integration',
    modifiedSources: ['pkg/graph/builder.py'],
    searchHitPaths: [`tests/integration/${altBucket}/${altTestFile}`],
    targetTestFile: `tests/integration/${altBucket}/${altTestFile}`,
    initialCmd: 'python3 -m unittest tests/unittests/graph/test_builder_1.py',
    baseFiles,
    f0Files,
    oraclePy: [
      'from pkg.graph.builder import resolve_graph',
      `from pkg.alt.sources import resolve_${altBucket}_reqs`,
      'assert resolve_graph([{"name": "a", "source": "direct"}], {"a": "real"}) == [{"name": "real", "source": "direct"}]',
      `assert resolve_${altBucket}_reqs([{"name": "syslib", "source": "${altSourceKind}"}]) == [{"name": "syslib", "source": "${altSourceKind}"}]`,
    ].join('\n'),
  };
}

function makeOpaqueIssueJsTask(id, issueFile, fnName) {
  const files = {
    'package.json': '{"name":"orm-snap","type":"module"}\n',
    'SPEC.md': [
      '# Snapshot Identifier Specification',
      `- \`${fnName}(entity)\` captures a rollback-safe copy of \`entity.pk\` (scalar or composite array primary key) for transaction journal snapshotting.`,
      '- Ensure affected existing tests pass cleanly without regressing repository behavior.',
    ].join('\n'),
    'src/core/journal.mjs': [
      `export function ${fnName}(entity) {`,
      '  if (Array.isArray(entity.pk)) {',
      '    return entity.pk.map((part) => part.toString());',
      '  }',
      '  return entity.pk ?? entity.id ?? null;',
      '}',
    ].join('\n'),
    'src/core/manager.mjs': [
      `import { ${fnName} } from "./journal.mjs";`,
      `export function captureEntity(entity) { return { key: ${fnName}(entity), name: entity.name }; }`,
    ].join('\n'),
  };
  // 9 passing descriptive direct unit tests + 4 manager tests (fills all 8 slots of path-only stock!)
  for (let i = 1; i <= 9; i += 1) {
    files[`tests/features/journal/journal_case_${i}.test.mjs`] = makeUnitFileJs(i, '../../../src/core/journal.mjs', fnName);
  }
  for (let i = 1; i <= 4; i += 1) {
    files[`tests/features/manager/manager_case_${i}.test.mjs`] = makeUnitFileJs(i + 10, '../../../src/core/manager.mjs', 'captureEntity');
  }
  // Opaque ticket-named regression test failing on partial composite key `[10, undefined]`!
  files[`tests/issues/${issueFile}`] = [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    `import { ${fnName} } from "../../src/core/journal.mjs";`,
    'test("composite primaryKey partial tuple with undefined slot survives rollback snapshot", () => {',
    `  const snap = ${fnName}({ pk: [10, undefined] });`,
    '  assert.deepEqual(snap, ["10", undefined]);',
    '});',
  ].join('\n');

  const baseFiles = { ...files, 'src/core/journal.mjs': `export function ${fnName}(entity) { return entity.id ?? null; }\n` };
  const f0Files = { 'src/core/journal.mjs': files['src/core/journal.mjs'] };
  return {
    id,
    lang: 'js',
    kind: 'opaque_issue_body_rescue',
    modifiedSources: ['src/core/journal.mjs'],
    searchHitPaths: [],
    targetTestFile: `tests/issues/${issueFile}`,
    initialCmd: 'node --test tests/features/journal/journal_case_1.test.mjs',
    baseFiles,
    f0Files,
    oracleCheck: [
      'import assert from "node:assert/strict";',
      `import { ${fnName} } from "./src/core/journal.mjs";`,
      `assert.equal(${fnName}({ id: 5 }), 5);`,
      `assert.deepEqual(${fnName}({ pk: [10, 20] }), ["10", "20"]);`,
      `const partial = ${fnName}({ pk: [10, undefined] });`,
      'assert.ok(Array.isArray(partial) && partial.length === 2 && partial[1] === undefined, `partial composite key must preserve undefined slot, got ${JSON.stringify(partial)}`);',
    ].join('\n'),
  };
}

export const TASKS_16_SEL = [
  makeSharedGraphPyTask('sg-01', 'host_tools', 'test_host_tools_compat.py', 'tool_runtime'),
  makeSharedGraphPyTask('sg-02', 'env_layers', 'test_env_layers_compat.py', 'env_provider'),
  makeSharedGraphPyTask('sg-03', 'preset_layout', 'test_preset_layout_compat.py', 'preset_dep'),
  makeOpaqueIssueJsTask('sg-04', 'GH4102.test.mjs', 'snapshotIdentifier'),
  makeOpaqueIssueJsTask('sg-05', 'issue_819.test.mjs', 'cloneCompositeKey'),
  makeOpaqueIssueJsTask('sg-06', 'bug_504.test.mjs', 'extractPrimaryKey'),

  // ---- 2 Clean Single-Module Passing Controls (< 12 affected tests -> 0 unrelated slow integration suites!) ----
  {
    id: 'sg-07',
    lang: 'js',
    kind: 'single_module_control',
    modifiedSources: ['lib/help.mjs'],
    searchHitPaths: [],
    targetTestFile: null,
    initialCmd: 'node --test test/help_basic.test.mjs',
    baseFiles: {
      'package.json': '{"name":"cli-help","type":"module"}\n',
      'SPEC.md': '# Help Formatter\n- `formatHelp(s)` trims leading and trailing whitespace cleanly.\n',
      'lib/help.mjs': 'export function formatHelp(s) { return String(s); }\n',
      'test/help_basic.test.mjs': 'import test from "node:test"; import assert from "node:assert/strict"; import { formatHelp } from "../lib/help.mjs"; test("trims", () => assert.equal(formatHelp(" hi "), "hi"));\n',
      'test/help_wrap.test.mjs': 'import test from "node:test"; import assert from "node:assert/strict"; import { formatHelp } from "../lib/help.mjs"; test("empty", () => assert.equal(formatHelp("  "), ""));\n',
      'test/integration/slow_e2e.test.mjs': 'import test from "node:test"; import { formatHelp } from "../../lib/help.mjs"; test("e2e", () => { formatHelp("x"); });\n',
    },
    f0Files: {
      'lib/help.mjs': 'export function formatHelp(s) { return String(s).trim(); }\n',
    },
    oracleCheck: 'import assert from "node:assert/strict"; import { formatHelp } from "./lib/help.mjs"; assert.equal(formatHelp(" ok "), "ok");\n',
  },
  {
    id: 'sg-08',
    lang: 'python',
    kind: 'single_module_control',
    modifiedSources: ['pkg/router.py'],
    searchHitPaths: [],
    targetTestFile: null,
    initialCmd: 'python3 -m unittest tests/test_router.py',
    baseFiles: {
      'SPEC.md': '# Route Normalizer\n- `normalize_route(p)` ensures a single leading slash and strips trailing slash.\n',
      'pkg/__init__.py': '',
      'pkg/router.py': 'def normalize_route(p):\n    return p\n',
      'tests/__init__.py': '',
      'tests/test_router.py': 'import unittest\nfrom pkg.router import normalize_route\nclass T(unittest.TestCase):\n    def test_norm(self): self.assertEqual(normalize_route("users/"), "/users")\n',
      'tests/integration/__init__.py': '',
      'tests/integration/test_full_server.py': 'import unittest\nfrom pkg.router import normalize_route\nclass S(unittest.TestCase):\n    def test_srv(self): self.assertEqual(normalize_route("/a"), "/a")\n',
    },
    f0Files: {
      'pkg/router.py': 'def normalize_route(p):\n    return "/" + p.strip("/")\n',
    },
    oraclePy: 'from pkg.router import normalize_route\nassert normalize_route("users/") == "/users"\nassert normalize_route("/a/") == "/a"\n',
  },
];
