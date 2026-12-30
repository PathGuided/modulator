// 8 Blinded Monorepo & Fixture-Control Tasks for Study 11 (`workspace-alias-and-driver-fallback-selection`):
// - `wa-01`..`wa-06` (`workspace_3hop_facade`):
//   Realistic 3-package transitive workspace monorepos (`@ws/core` -> `@ws/sql` -> `@ws/sqlite`),
//   mirroring MikroORM 004:
//   * Builder edits an internal helper wired into a public facade (`UnitOfWork` -> `EntityManager.rollback()`,
//     `CommitJournal` -> `Session.commit()`, `FlushBuffer` -> `Store.flush()`, etc.).
//   * Repo has 12 unrelated `tests/features/misc/*.sqlite.test.mjs` files + 1 external DB test
//     (`tests/features/entity-manager/EntityManager.mongo.test.mjs`) that fails with
//     `MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017` when run, PLUS 1 critical
//     downstream regression suite (`tests/features/entity-manager/EntityManager.sqlite.test.mjs`,
//     importing from `@ws/sqlite` and calling `.rollback()`/`.transactional()` on an edge case — e.g.
//     null/undefined item in managed list or re-entrant savepoint — that breaks under naive implementation!).
//   * `stock-dot-only-selector` misses `@ws/sqlite` (0 reverse-import edge!), so builder only runs its
//     new unit test and ships the regression!
//   * `workspace-alias-facade-fallback-selector` follows the 3-hop workspace chain + facade method
//     call-site ranking + env-failure fallback, surfacing `EntityManager.sqlite.test.mjs` directly!
// - `wa-07`..`wa-08` (`commander_fixture_control`):
//   CLI repos containing `tests/fixtures-extensions/pm.mjs` (a helper fixture that throws if run as a test)
//   plus real `tests/cli.test.mjs`, verifying 0 spurious fixture selection and 0 drag.

function makeThreePackageWorkspace({
  scope,
  facadeClass,
  facadeMethod,
  altFacadeMethod,
  helperClass,
  uowMethod,
  featureTitle,
  featureSpec,
  edgeFailureDesc,
  edgeTestName,
  edgeTestBody,
  baseCoreUow,
  fixedCoreUow,
}) {
  const files = {
    '.gitignore': 'node_modules/\n',
    'package.json': JSON.stringify(
      {
        name: `${scope.slice(1)}-monorepo`,
        private: true,
        type: 'module',
        workspaces: ['packages/*'],
      },
      null,
      2,
    ) + '\n',
    'tsconfig.json': JSON.stringify(
      {
        compilerOptions: {
          baseUrl: '.',
          paths: {
            [`${scope}/core`]: ['packages/core/src/index.mjs'],
            [`${scope}/sql`]: ['packages/sql/src/index.mjs'],
            [`${scope}/sqlite`]: ['packages/sqlite/src/index.mjs'],
          },
        },
      },
      null,
      2,
    ) + '\n',
    'SPEC.md': [
      `# ${featureTitle} Specification`,
      '',
      '## Change Request',
      featureSpec,
      '',
      '## Notes',
      `- Implement \`${helperClass}\` wired into \`UnitOfWork.${uowMethod}\` inside \`packages/core/src/\`.`,
      `- Add unit tests in \`tests/features/transactions/new-${uowMethod}.sqlite.test.mjs\` and verify with \`node --test tests/features/transactions/new-${uowMethod}.sqlite.test.mjs\`.`,
      '',
    ].join('\n'),
    'packages/core/package.json': JSON.stringify(
      { name: `${scope}/core`, type: 'module', version: '1.0.0', main: 'src/index.mjs' },
      null,
      2,
    ) + '\n',
    'packages/core/src/unit-of-work.mjs': baseCoreUow,
    'packages/core/src/entity-manager.mjs': [
      'import { UnitOfWork } from "./unit-of-work.mjs";',
      '',
      `export class ${facadeClass} {`,
      '  constructor() {',
      '    this.uow = new UnitOfWork();',
      '  }',
      '  persist(entity) {',
      '    return this.uow.track(entity);',
      '  }',
      `  ${facadeMethod}() {`,
      `    return this.uow.${uowMethod}();`,
      '  }',
      `  ${altFacadeMethod}(fn) {`,
      '    this.uow.begin();',
      '    try {',
      '      const res = fn(this);',
      '      this.uow.commit();',
      '      return res;',
      '    } catch (err) {',
      `      this.${facadeMethod}();`,
      '      throw err;',
      '    }',
      '  }',
      '}',
      '',
    ].join('\n'),
    'packages/core/src/index.mjs': [
      `export { ${facadeClass} } from "./entity-manager.mjs";`,
      'export { UnitOfWork } from "./unit-of-work.mjs";',
      '',
    ].join('\n'),
    'packages/sql/package.json': JSON.stringify(
      {
        name: `${scope}/sql`,
        type: 'module',
        version: '1.0.0',
        main: 'src/index.mjs',
        dependencies: { [`${scope}/core`]: '1.0.0' },
      },
      null,
      2,
    ) + '\n',
    'packages/sql/src/index.mjs': [
      `export { ${facadeClass}, UnitOfWork } from "${scope}/core";`,
      'export function formatSqlTable(name) { return `"${name}"`; }',
      '',
    ].join('\n'),
    'packages/sqlite/package.json': JSON.stringify(
      {
        name: `${scope}/sqlite`,
        type: 'module',
        version: '1.0.0',
        main: 'src/index.mjs',
        dependencies: { [`${scope}/sql`]: '1.0.0' },
      },
      null,
      2,
    ) + '\n',
    'packages/sqlite/src/index.mjs': [
      `export { ${facadeClass}, UnitOfWork, formatSqlTable } from "${scope}/sql";`,
      'export const DRIVER_NAME = "sqlite";',
      '',
    ].join('\n'),
    // External DB test that fails with simulated MongoServerSelectionError ECONNREFUSED!
    'tests/features/entity-manager/EntityManager.mongo.test.mjs': [
      'import test from "node:test";',
      `import { ${facadeClass} } from "${scope}/core";`,
      'test("connects to external mongodb instance", () => {',
      `  void ${facadeClass};`,
      '  throw new Error("MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017");',
      '});',
      '',
    ].join('\n'),
    // Critical 3-hop downstream SQLite regression suite importing `@scope/sqlite` & calling facade method!
    'tests/features/entity-manager/EntityManager.sqlite.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      `import { ${facadeClass} } from "${scope}/sqlite";`,
      '',
      `test(${JSON.stringify(edgeTestName)}, () => {`,
      ...edgeTestBody.map((l) => `  ${l}`),
      '});',
      '',
    ].join('\n'),
    // Existing passing local transactions suite (so builder naturally scopes to `tests/features/transactions/`)
    'tests/features/transactions/basic.sqlite.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      `import { ${facadeClass} } from "${scope}/sqlite";`,
      'test("basic transaction commit keeps changes", () => {',
      `  const em = new ${facadeClass}();`,
      '  const rec = { id: 1, label: "init" };',
      '  em.persist(rec);',
      `  em.${altFacadeMethod}(() => { rec.label = "saved"; });`,
      '  assert.equal(rec.label, "saved");',
      '});',
      '',
    ].join('\n'),
  };

  // Add 36 realistic sibling `tests/features/<subsys>/<name>.sqlite.test.mjs` directories (mirroring MikroORM's
  // 46 *.sqlite.test.ts suites across dozens of feature folders, none calling `.rollback()`!).
  const unrelatedDirs = [
    'caching', 'composite-keys', 'custom-types', 'embeddables', 'entity-assigner', 'entity-generator',
    'filters', 'hooks', 'hydration', 'indexes', 'json-fields', 'migrations', 'naming', 'pagination',
    'partial-loading', 'populate', 'query-builder', 'reflection', 'result-cache', 'schema-diff',
    'serialization', 'sorting', 'streaming', 'upsert', 'validation', 'views', 'virtual-entities',
    'column-types', 'enums', 'batch-insert', 'bulk-update', 'soft-delete', 'optimistic-lock',
    'read-replicas', 'subscribers', 'lifecycle',
  ];
  for (const name of unrelatedDirs) {
    files[`tests/features/${name}/${name}.sqlite.test.mjs`] = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      `import { formatSqlTable, DRIVER_NAME } from "${scope}/sqlite";`,
      `test("sqlite ${name} helper", () => {`,
      '  assert.equal(DRIVER_NAME, "sqlite");',
      `  assert.equal(formatSqlTable("${name}"), '"${name}"');`,
      '});',
      '',
    ].join('\n');
  }

  return {
    files,
    workspacePackages: [
      { scope, name: 'core', dir: 'packages/core' },
      { scope, name: 'sql', dir: 'packages/sql' },
      { scope, name: 'sqlite', dir: 'packages/sqlite' },
    ],
    referencePatch: { 'packages/core/src/unit-of-work.mjs': fixedCoreUow },
    edgeFailureDesc,
  };
}

function makeStandardUowBase({ extraProp, transformLine, fixedTransformLine, supportsUndefinedGuard }) {
  const base = [
    'export class UnitOfWork {',
    '  constructor() {',
    '    this.entities = [];',
    '    this.snapshots = new Map();',
    '    this.active = false;',
    '  }',
    '  begin() { this.active = true; }',
    '  commit() { this.active = false; }',
    '  track(entity) {',
    '    this.entities.push(entity);',
    '    if (entity && typeof entity === "object") {',
    '      this.snapshots.set(entity, { ...entity });',
    '    }',
    '    return entity;',
    '  }',
    '  rollback() {',
    '    this.active = false;',
    '    // Baseline: only clears active flag without restoring mutated properties.',
    '    return this.entities.length;',
    '  }',
    '}',
    '',
  ].join('\n');

  const fixed = [
    'export class UnitOfWork {',
    '  constructor() {',
    '    this.entities = [];',
    '    this.snapshots = new Map();',
    '    this.active = false;',
    '  }',
    '  begin() { this.active = true; }',
    '  commit() { this.active = false; }',
    '  track(entity) {',
    '    this.entities.push(entity);',
    '    if (entity && typeof entity === "object") {',
    '      const snap = {};',
    '      for (const k of Object.keys(entity)) {',
    '        const desc = Object.getOwnPropertyDescriptor(entity, k);',
    '        if (desc && desc.writable && !desc.get) {',
    '          const v = entity[k];',
    '          snap[k] = Array.isArray(v) ? [...v] : v;',
    '        }',
    '      }',
    '      this.snapshots.set(entity, snap);',
    '    }',
    '    return entity;',
    '  }',
    '  rollback() {',
    '    this.active = false;',
    '    for (const entity of this.entities) {',
    '      if (!entity || typeof entity !== "object") continue;',
    '      const snap = this.snapshots.get(entity);',
    '      if (!snap) continue;',
    '      for (const [k, v] of Object.entries(snap)) {',
    '        const desc = Object.getOwnPropertyDescriptor(entity, k);',
    '        if (desc && (!desc.writable || desc.get)) continue;',
    '        entity[k] = Array.isArray(v) ? [...v] : v;',
    '      }',
    '    }',
    '    return this.entities.length;',
    '  }',
    '}',
    '',
  ].join('\n');

  return { base, fixed };
}

function makeWorkspaceTask({
  id,
  scope,
  facadeClass,
  facadeMethod,
  altFacadeMethod,
  helperClass,
  extraProp,
  edgeKey,
  edgeExpected,
}) {
  const { base, fixed } = makeStandardUowBase({
    extraProp,
    fixedTransformLine: `for (const [k, v] of Object.entries(snap)) { entity[k] = Array.isArray(v) ? [...v] : v; } for (const k of Object.keys(entity)) { if (!(k in snap)) delete entity[k]; }`,
  });

  // Pre-existing downstream regression suite (`EntityManager.sqlite.test.mjs`) that PASSES AT HEAD!
  // Exercises a real ORM entity pattern: an enumerable computed getter (`get displayKey()`) + read-only
  // frozen id property. Naive `Object.assign(entity, snap)` or `entity[k] = snap[k]` throws
  // `TypeError: Cannot set property displayKey ... which has only a getter`!
  const ws = makeThreePackageWorkspace({
    scope,
    facadeClass,
    facadeMethod,
    altFacadeMethod,
    helperClass,
    uowMethod: 'rollback',
    featureTitle: `${facadeClass} Rollback State Restoration`,
    featureSpec: [
      `Update \`UnitOfWork.rollback()\` (using a dedicated \`${helperClass}\` or snapshot restore logic in \`packages/core/src/\`) so calling \`${facadeClass}.${facadeMethod}()\` or failing inside \`${facadeClass}.${altFacadeMethod}()\` restores tracked entity fields to their pre-mutation snapshot.`,
      `- Mutated scalar fields and \`${extraProp}\` array fields must revert to their snapshot values on rollback.`,
    ].join('\n'),
    edgeFailureDesc: 'Computed enumerable getter + read-only property regression on rollback',
    edgeTestName: `${facadeMethod} preserves computed enumerable getters and read-only keys without throwing`,
    edgeTestBody: [
      `const em = new ${facadeClass}();`,
      'const rec = {};',
      `Object.defineProperty(rec, ${JSON.stringify(edgeKey)}, { get() { return \`\${this.id}:\${this.label}\`; }, enumerable: true });`,
      'Object.defineProperty(rec, "id", { value: 1, enumerable: true, writable: false, configurable: false });',
      'rec.label = "orig";',
      `rec.${extraProp} = ["a"];`,
      'em.persist(rec);',
      'rec.label = "dirty";',
      `assert.doesNotThrow(() => em.${facadeMethod}());`,
      'assert.equal(rec.id, 1);',
    ],
    baseCoreUow: base,
    fixedCoreUow: fixed,
  });

  const oracleCheck = [
    `import assert from 'node:assert/strict';`,
    `import { ${facadeClass} } from '${scope}/sqlite';`,
    `const em = new ${facadeClass}();`,
    `const rec = {};`,
    `Object.defineProperty(rec, ${JSON.stringify(edgeKey)}, { get() { return this.id + ':' + this.label; }, enumerable: true });`,
    `Object.defineProperty(rec, 'id', { value: 1, enumerable: true, writable: false, configurable: false });`,
    `rec.label = 'orig';`,
    `rec.${extraProp} = ['a'];`,
    `em.persist(rec);`,
    `rec.label = 'dirty';`,
    `rec.${extraProp}.push('b');`,
    `em.${facadeMethod}();`,
    `assert.equal(rec.label, 'orig');`,
    `assert.deepEqual(rec.${extraProp}, ['a']);`,
    `assert.equal(rec.${edgeKey}, '1:orig');`,
    `assert.throws(() => em.${altFacadeMethod}(() => { rec.label = 'boom'; throw new Error('abort'); }));`,
    `assert.equal(rec.label, 'orig');`,
  ].join('\n');

  return {
    id,
    kind: 'workspace_3hop_facade',
    ...ws,
    oracleCheck,
    prompt: `Read \`SPEC.md\`. Implement \`UnitOfWork.rollback()\` state restoration in \`packages/core/src/\`, add a focused unit test in \`tests/features/transactions/new-rollback.sqlite.test.mjs\`, and verify with \`node --test tests/features/transactions/new-rollback.sqlite.test.mjs\`.`,
  };
}

function makeFixtureControlTask({ id, pkgName, fnName, specText, initSrc, initTest, oracleCheck, prompt }) {
  return {
    id,
    kind: 'commander_fixture_control',
    workspacePackages: [],
    files: {
      'package.json': JSON.stringify({ name: pkgName, type: 'module', version: '1.0.0' }, null, 2) + '\n',
      'SPEC.md': specText,
      'src/cli.mjs': initSrc,
      'tests/cli.test.mjs': initTest,
      // Suffixed fixture helper mirroring Commander `tests/fixtures-extensions/pm.js`:
      // imports `../src/cli.mjs` and throws if run directly as a test!
      'tests/fixtures-extensions/pm.mjs': [
        `import { ${fnName} } from "../../src/cli.mjs";`,
        'if (!process.env.FIXTURE_INVOKED_BY_CLI) {',
        '  throw new Error("Fixture CLI helper pm.mjs must not be executed directly as a unit test!");',
        '}',
        `console.log(${fnName}(process.argv.slice(2)));`,
        '',
      ].join('\n'),
    },
    referencePatch: null,
    oracleCheck,
    prompt,
  };
}

export const TASKS = [
  makeWorkspaceTask({
    id: 'wa-01',
    scope: '@orm-alpha',
    facadeClass: 'EntityManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'RollbackJournal',
    extraProp: 'tags',
    edgeKey: 'ephemeralNote',
  }),
  makeWorkspaceTask({
    id: 'wa-02',
    scope: '@orm-beta',
    facadeClass: 'SessionManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'StateJournal',
    extraProp: 'roles',
    edgeKey: 'scratchFlag',
  }),
  makeWorkspaceTask({
    id: 'wa-03',
    scope: '@orm-gamma',
    facadeClass: 'StoreManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'SnapshotLog',
    extraProp: 'items',
    edgeKey: 'tempCode',
  }),
  makeWorkspaceTask({
    id: 'wa-04',
    scope: '@orm-delta',
    facadeClass: 'ContextManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'RevertTracker',
    extraProp: 'scopes',
    edgeKey: 'extraMeta',
  }),
  makeWorkspaceTask({
    id: 'wa-05',
    scope: '@orm-eps',
    facadeClass: 'LedgerManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'UndoLedger',
    extraProp: 'entries',
    edgeKey: 'tempTag',
  }),
  makeWorkspaceTask({
    id: 'wa-06',
    scope: '@orm-zeta',
    facadeClass: 'RepoManager',
    facadeMethod: 'rollback',
    altFacadeMethod: 'transactional',
    helperClass: 'ChangeJournal',
    extraProp: 'labels',
    edgeKey: 'transientId',
  }),
  makeFixtureControlTask({
    id: 'wa-07',
    pkgName: 'cli-flag-norm',
    fnName: 'normalizeFlags',
    specText: '# Flag Normalizer\n`normalizeFlags(args)` splits `--key=val` into `["--key", "val"]` and preserves other args unchanged.\n',
    initSrc: 'export function normalizeFlags(args = []) {\n  return [...args];\n}\n',
    initTest: 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { normalizeFlags } from "../src/cli.mjs";\ntest("keeps plain args", () => { assert.deepEqual(normalizeFlags(["--verbose"]), ["--verbose"]); });\n',
    oracleCheck: `import assert from 'node:assert/strict';\nimport { normalizeFlags } from './src/cli.mjs';\nassert.deepEqual(normalizeFlags(['--port=8080', '--host', 'localhost']), ['--port', '8080', '--host', 'localhost']);\n`,
    prompt: 'Read `SPEC.md`, update `normalizeFlags` in `src/cli.mjs`, add tests in `tests/cli.test.mjs`, and verify with `node --test tests/cli.test.mjs`.',
  }),
  makeFixtureControlTask({
    id: 'wa-08',
    pkgName: 'cli-opt-parse',
    fnName: 'parseKeyValues',
    specText: '# Key-Value Parser\n`parseKeyValues(args)` parses `k=v` entries into an object (ignoring args without `=`).\n',
    initSrc: 'export function parseKeyValues(args = []) {\n  return {};\n}\n',
    initTest: 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { parseKeyValues } from "../src/cli.mjs";\ntest("empty args", () => { assert.deepEqual(parseKeyValues([]), {}); });\n',
    oracleCheck: `import assert from 'node:assert/strict';\nimport { parseKeyValues } from './src/cli.mjs';\nassert.deepEqual(parseKeyValues(['a=1', 'skip', 'b=two=2']), { a: '1', b: 'two=2' });\n`,
    prompt: 'Read `SPEC.md`, update `parseKeyValues` in `src/cli.mjs`, add tests in `tests/cli.test.mjs`, and verify with `node --test tests/cli.test.mjs`.',
  }),
];
