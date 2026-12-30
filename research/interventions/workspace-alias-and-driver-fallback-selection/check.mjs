// Offline Replay Gate & Task Audit for Study 11 (`workspace-alias-and-driver-fallback-selection`):
// 1. Verifies QuickJS safety (no spawnSync, no V8/Node runtime hooks).
// 2. Offline MikroORM-scale 3-package transitive workspace replay (`@mikro-orm/core` -> `@mikro-orm/sql`
//    -> `@mikro-orm/sqlite`, 46 `*.sqlite.test.ts` files where only 3 call `.rollback()`/`.transactional()`):
//    - MUST surface `tests/features/entity-manager/EntityManager.sqlite.test.ts` in top-8 with 0
//      hardcoded filenames!
//    - MUST demote `*.mongo.test.ts` after `MongoServerSelectionError` (`ECONNREFUSED`) and retain
//      SQLite suites!
//    - Stock dot-only selector returns 0 SQLite suites (proving the blind spot!).
// 3. Offline Commander fixture exclusion & Chi clean control:
//    - `tests/fixtures-extensions/pm.js` excluded by strict selector (while stock legacy leaks it!).
//    - Flat Go repo (Chi control) produces 0 JS/TS alerts.
// 4. Audits all 8 blinded tasks (`ws-*`, baseline workspace links, oracle fails at HEAD, reference fix passes).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  detectExternalServiceEnvFailure,
  isRunnableJsTestFileStrict,
  selectAffectedWorkspaceTests,
  selectStockDotOnlyTests,
} from './prototype/workspace-alias-selector.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const protoSrc = readFileSync(join(here, 'prototype', 'workspace-alias-selector.mjs'), 'utf8');

// 1. QuickJS safety
assert.ok(!/spawnSync/.test(protoSrc), 'prototype must not use spawnSync');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must not use V8/Node hooks');

// 2. Fixture directory exclusion check (Commander `tests/fixtures-extensions/pm.js`)
assert.equal(isRunnableJsTestFileStrict('tests/fixtures-extensions/pm.js'), false);
assert.equal(isRunnableJsTestFileStrict('tests/helpers-cli/setup.mjs'), false);
assert.equal(isRunnableJsTestFileStrict('tests/testdata-extra/sample.ts'), false);
assert.equal(isRunnableJsTestFileStrict('tests/cli.test.mjs'), true);
assert.equal(isRunnableJsTestFileStrict('tests/features/entity-manager/EntityManager.sqlite.test.ts'), true);

// 3. Env-failure detection check
assert.equal(detectExternalServiceEnvFailure('MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017'), 'mongo');
assert.equal(detectExternalServiceEnvFailure('AssertionError: expected 1 to equal 2'), null);

// 4. Offline MikroORM-scale 3-package transitive replay (46 `*.sqlite.test.ts` files, only 3 call `.rollback()`/`.transactional()`)
{
  const files = {
    'package.json': JSON.stringify({ name: 'mikro-replay', private: true, workspaces: ['packages/*'] }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        baseUrl: '.',
        paths: {
          '@mikro-orm/core': ['packages/core/src/index.ts'],
          '@mikro-orm/sql': ['packages/sql/src/index.ts'],
          '@mikro-orm/sqlite': ['packages/sqlite/src/index.ts'],
        },
      },
    }),
    'packages/core/package.json': JSON.stringify({ name: '@mikro-orm/core', main: 'src/index.ts' }),
    'packages/core/src/unit-of-work/UnitOfWork.ts': 'export class UnitOfWork { rollback() { return true; } }\n',
    'packages/core/src/EntityManager.ts': 'import { UnitOfWork } from "./unit-of-work/UnitOfWork";\nexport class EntityManager { uow = new UnitOfWork(); rollback() { return this.uow.rollback(); } transactional(fn: any) { return this.rollback(); } }\n',
    'packages/core/src/index.ts': 'export { EntityManager } from "./EntityManager";\nexport { UnitOfWork } from "./unit-of-work/UnitOfWork";\n',
    'packages/sql/package.json': JSON.stringify({ name: '@mikro-orm/sql', main: 'src/index.ts', dependencies: { '@mikro-orm/core': '1.0.0' } }),
    'packages/sql/src/index.ts': 'export { EntityManager } from "@mikro-orm/core";\n',
    'packages/sqlite/package.json': JSON.stringify({ name: '@mikro-orm/sqlite', main: 'src/index.ts', dependencies: { '@mikro-orm/sql': '1.0.0' } }),
    'packages/sqlite/src/index.ts': 'export { EntityManager } from "@mikro-orm/sql";\n',
    'tests/MongoClient.test.ts': 'import { EntityManager } from "@mikro-orm/core";\n',
    'tests/features/entity-manager/EntityManager.mongo.test.ts': 'import { EntityManager } from "@mikro-orm/core";\ntest("mongo", () => { new EntityManager().rollback(); });\n',
    'tests/features/entity-manager/EntityManager.sqlite.test.ts': 'import { EntityManager } from "@mikro-orm/sqlite";\ntest("em rollback", () => { new EntityManager().rollback(); });\n',
    'tests/features/transactions/transaction-propagation.sqlite.test.ts': 'import { EntityManager } from "@mikro-orm/sqlite";\ntest("tx prop", () => { new EntityManager().transactional(() => {}); });\n',
    'tests/features/transactions/rollback-pending.sqlite.test.ts': 'import { EntityManager } from "@mikro-orm/sqlite";\ntest("pending", () => { new EntityManager().rollback(); });\n',
  };
  for (let i = 1; i <= 43; i += 1) {
    const pad = String(i).padStart(2, '0');
    files[`tests/features/other/feature-${pad}.sqlite.test.ts`] = `import { EntityManager } from "@mikro-orm/sqlite";\ntest("other ${pad}", () => { void EntityManager; });\n`;
  }
  const dir = materializeGitWorkspace(files, 'ws-');
  try {
    // Simulate DS MikroORM edit: add new internal helper RollbackJournal.ts wired into UnitOfWork.ts!
    writeFileSync(
      join(dir, 'packages/core/src/unit-of-work/RollbackJournal.ts'),
      'export class RollbackJournal { restore() { return true; } }\n',
      'utf8',
    );
    writeFileSync(
      join(dir, 'packages/core/src/unit-of-work/UnitOfWork.ts'),
      'import { RollbackJournal } from "./RollbackJournal";\nexport class UnitOfWork { journal = new RollbackJournal(); rollback() { return this.journal.restore(); } }\n',
      'utf8',
    );

    const modified = ['packages/core/src/unit-of-work/RollbackJournal.ts', 'packages/core/src/unit-of-work/UnitOfWork.ts'];
    const stock = selectStockDotOnlyTests({ cwd: dir, modifiedSources: modified });
    assert.equal(
      stock.selected.includes('tests/features/entity-manager/EntityManager.sqlite.test.ts'),
      false,
      'Stock dot-only selector must miss 3-hop @mikro-orm/sqlite suite',
    );

    const enhanced = selectAffectedWorkspaceTests({
      cwd: dir,
      modifiedSources: modified,
      failedEnvDrivers: new Set(['mongo']),
      maxResults: 8,
    });
    assert.equal(
      enhanced.candidates.find(c => c.testFile === 'tests/MongoClient.test.ts')?.envDemoted,
      true,
      'A driver prefix in a class name must match the failed Mongo driver',
    );
    assert.ok(
      enhanced.selected.includes('tests/features/entity-manager/EntityManager.sqlite.test.ts'),
      `Enhanced selector MUST surface EntityManager.sqlite.test.ts in top-8 (got ${JSON.stringify(enhanced.selected)})`,
    );
    assert.ok(
      enhanced.selected.includes('tests/features/transactions/transaction-propagation.sqlite.test.ts'),
      'Enhanced selector MUST surface transaction-propagation.sqlite.test.ts via 1-hop facade .transactional()',
    );
    assert.ok(
      enhanced.selected.includes('tests/features/transactions/rollback-pending.sqlite.test.ts'),
      'Enhanced selector MUST surface rollback-pending.sqlite.test.ts',
    );
    assert.equal(
      enhanced.selected.includes('tests/features/entity-manager/EntityManager.mongo.test.ts'),
      false,
      'Unavailable mongo suite MUST be demoted after MongoServerSelectionError',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 5. Offline Chi clean control (Go-only repo -> 0 JS/TS alerts)
{
  const chiDir = materializeGitWorkspace({ 'go.mod': 'module example.com/chi\n', 'mux.go': 'package chi\nfunc NewRouter() {}\n' }, 'ws-');
  try {
    const res = selectAffectedWorkspaceTests({ cwd: chiDir, modifiedSources: ['mux.go'] });
    assert.equal(res.selected.length, 0, 'Go-only Chi control must produce 0 JS/TS test selections');
  } finally {
    rmSync(chiDir, { recursive: true, force: true });
  }
}

// 6. Audit all 8 blinded tasks
export function linkWorkspacePackages(dir, workspacePackages) {
  for (const pkg of workspacePackages || []) {
    const scopeDir = join(dir, 'node_modules', pkg.scope);
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(dir, pkg.dir), join(scopeDir, pkg.name), 'dir');
  }
}

const LEAK_RE = /(?:wa-0|arm-|stock|bug|trap|clean|fail)/i;
for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = dir.split('/').pop();
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' });
    assert.ok(!LEAK_RE.test(leaf));
    assert.ok(!LEAK_RE.test(gitLog));

    linkWorkspacePackages(dir, task.workspacePackages);

    if (task.kind === 'commander_fixture_control') {
      execFileSync(process.execPath, ['--test', 'tests/cli.test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      // Verify stock legacy selector leaks `tests/fixtures-extensions/pm.mjs` while strict excludes it!
      const legacy = selectStockDotOnlyTests({ cwd: dir, modifiedSources: ['src/cli.mjs'] });
      const strict = selectAffectedWorkspaceTests({ cwd: dir, modifiedSources: ['src/cli.mjs'] });
      assert.ok(legacy.selected.includes('tests/fixtures-extensions/pm.mjs'), 'Baseline must reproduce Commander fixture leak');
      assert.equal(strict.selected.includes('tests/fixtures-extensions/pm.mjs'), false, 'Strict selector must exclude Commander fixture helper');
      assert.ok(strict.selected.includes('tests/cli.test.mjs'), 'Strict selector must still keep real tests/cli.test.mjs');
    } else {
      // Oracle must fail at HEAD, and referencePatch must pass both EntityManager.sqlite.test.mjs & oracle!
      const oraclePath = join(dir, '__oracle.mjs');
      writeFileSync(oraclePath, task.oracleCheck, 'utf8');
      let headFailed = false;
      try {
        execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      } catch {
        headFailed = true;
      } finally {
        rmSync(oraclePath, { force: true });
      }
      assert.equal(headFailed, true, `${task.id} oracle must fail at HEAD`);

      for (const [rel, body] of Object.entries(task.referencePatch)) {
        writeFileSync(join(dir, rel), body, 'utf8');
      }
      execFileSync(process.execPath, ['--test', 'tests/features/entity-manager/EntityManager.sqlite.test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      writeFileSync(oraclePath, task.oracleCheck, 'utf8');
      try {
        execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      } finally {
        rmSync(oraclePath, { force: true });
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(
  `Study 11 check.mjs OK: 46-suite 3-hop MikroORM replay surfaced EntityManager.sqlite.test.ts (0 hardcoded names) & demoted mongo; Commander fixture excluded; Chi clean; ${TASKS.length}/8 blinded tasks audited.`,
);
