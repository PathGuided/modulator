import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  findNearestExistingAncestor,
  rankMissingPathCandidates,
} from '../src/adapters/missing-path-resolver.mjs';
import { isTestFilePath, selectNearbyCheckoutFiles } from '../src/habit-guards.mjs';
import { UNIVERSAL_BUILD_DETECTORS } from '../src/detectors/universal-build.mjs';
import { captureObservationsForEvent } from '../src/adapters/pi/observations.mjs';

function makeMonorepo() {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-missing-path-'));
  mkdirSync(join(dir, 'packages/billing/src'), { recursive: true });
  mkdirSync(join(dir, 'packages/ledger/src'), { recursive: true });
  mkdirSync(join(dir, 'src/utils'), { recursive: true });

  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'monorepo-root',
      imports: {
        '#billing/*': './packages/billing/src/*.mjs',
      },
    }),
  );
  writeFileSync(
    join(dir, 'tsconfig.json'),
    `{
      // JSONC comment should be tolerated
      "compilerOptions": {
        "baseUrl": ".",
        "paths": {
          "@ledger/*": ["packages/ledger/src/*"],
        }
      }
    }`,
  );
  writeFileSync(
    join(dir, 'packages/billing/package.json'),
    JSON.stringify({ name: '@acme/billing' }),
  );
  writeFileSync(
    join(dir, 'packages/billing/src/seat-prorate.mjs'),
    'export function computeSeatProration(days) { return days * 10; }\n',
  );
  writeFileSync(
    join(dir, 'packages/ledger/package.json'),
    JSON.stringify({ name: '@acme/ledger' }),
  );
  writeFileSync(
    join(dir, 'packages/ledger/src/balance_calc.mjs'),
    'export function calculateBalance(entries) { return entries.length; }\n',
  );
  writeFileSync(join(dir, 'src/utils/unrelated.mjs'), 'export const VERSION = 1;\n');
  return dir;
}

describe('missing-path alias & morphological stem resolver', () => {
  it('resolves package.json#imports, tsconfig#paths, workspace pkg names, dist->src, and decompounded stems', () => {
    const dir = makeMonorepo();
    try {
      const allFiles = [
        'package.json',
        'tsconfig.json',
        'packages/billing/package.json',
        'packages/billing/src/seat-prorate.mjs',
        'packages/ledger/package.json',
        'packages/ledger/src/balance_calc.mjs',
        'src/utils/unrelated.mjs',
      ];

      // 1. package.json#imports
      const impHits = rankMissingPathCandidates(allFiles, '#billing/seatProrater', { cwd: dir });
      assert.equal(impHits[0]?.file, 'packages/billing/src/seat-prorate.mjs');

      // 2. tsconfig.json#paths (JSONC)
      const tsHits = rankMissingPathCandidates(allFiles, '@ledger/balance_calc', { cwd: dir });
      assert.equal(tsHits[0]?.file, 'packages/ledger/src/balance_calc.mjs');

      // 3. Monorepo @scope/pkg/subpath
      const pkgHits = rankMissingPathCandidates(allFiles, '@acme/billing/seat-prorate', { cwd: dir });
      assert.equal(pkgHits[0]?.file, 'packages/billing/src/seat-prorate.mjs');

      // 4. Compiled dist/ -> package/src
      const distHits = rankMissingPathCandidates(allFiles, 'dist/seat-prorate.js', { cwd: dir });
      assert.equal(distHits[0]?.file, 'packages/billing/src/seat-prorate.mjs');

      // 5. camelCase guess in src/ with kebab-case real file under packages/
      const nearby = selectNearbyCheckoutFiles(allFiles, 'src/billing/seatProrater.mjs', 6, dir);
      assert.equal(nearby[0], 'packages/billing/src/seat-prorate.mjs');

      // Nearest ancestor never escapes cwd
      assert.equal(findNearestExistingAncestor(dir, 'packages/billing/nonexistent/deep/file.mjs'), 'packages/billing');
      assert.equal(findNearestExistingAncestor(dir, '#billing/seatProrater'), '.');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('populates facts.nearby and avoids directory_listing_failed when ENOENT parent dir is absent', () => {
    const dir = makeMonorepo();
    try {
      const obs = captureObservationsForEvent({
        cwd: dir,
        eventType: 'tool_result',
        tool: 'read',
        path: 'dist/seat-prorate.js',
        isError: true,
        outputExcerpt: 'ENOENT: no such file or directory, open dist/seat-prorate.js',
      });
      assert.ok(Array.isArray(obs.facts?.nearby), 'facts.nearby should be populated');
      assert.equal(obs.facts.nearby[0], 'packages/billing/src/seat-prorate.mjs');
      assert.ok(
        !(obs.missing_observations ?? []).includes('directory_listing_failed'),
        'should not emit directory_listing_failed when nearest ancestor exists',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // node --test --test-name-pattern='optional shell hint' test/missing-path-resolver.test.mjs
  it('keeps observations complete when an optional shell hint points outside the checkout', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-missing-path-'));
    try {
      const obs = captureObservationsForEvent({
        cwd: dir, eventType: 'tool_result', tool: 'bash', command: 'ls ../report', isError: true,
        outputExcerpt: "ls: cannot access '../report': No such file or directory",
      });
      assert.equal(obs.facts?.nearby, undefined);
      assert.deepEqual(obs.missing_observations ?? [], []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // node --test --test-name-pattern='shell command names a missing path' test/missing-path-resolver.test.mjs
  it('lists nearby files when a shell command names a missing path', () => {
    const dir = makeMonorepo();
    try {
      const nearby = (outputExcerpt) => captureObservationsForEvent({
        cwd: dir, eventType: 'tool_result', tool: 'bash', command: 'grep -n seat x', isError: true, outputExcerpt,
      }).facts?.nearby;
      for (const output of [
        'grep: dist/seat-prorate.js: No such file or directory\n\nCommand exited with code 2',
        "src/a.go:1: ok\nls: cannot access 'dist/seat-prorate.js': No such file or directory",
      ]) assert.equal(nearby(output)?.[0], 'packages/billing/src/seat-prorate.mjs', output);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // node --test --test-name-pattern='test failures without a path' test/missing-path-resolver.test.mjs
  it('skips the missing-path hint for test failures without a path to look up', () => {
    const dir = makeMonorepo();
    try {
      const detector = UNIVERSAL_BUILD_DETECTORS.find(({ name }) => name === 'path_not_found');
      for (const output_excerpt of [
        "FileNotFoundError: [Errno 2] No such file or directory: 'clang'\n26 failed, 6475 passed",
        'AssertionError: File not found\n1 failed',
      ]) {
        const observations = captureObservationsForEvent({
          cwd: dir, eventType: 'tool_result', tool: 'bash', command: 'pytest', isError: true, outputExcerpt: output_excerpt,
        });
        const event = { type: 'tool_result', tool: 'bash', is_error: true, output_excerpt, observations };
        assert.equal(detector.run(event).matched, false, output_excerpt);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('isTestFilePath', () => {
  it('recognizes test files by the naming conventions of each language', () => {
    for (const path of [
      'a/StoreTest.java', 'app/src/ext-test/java/a/Store.java', 'a/StoreSpec.kt', 'src/commonTest/kotlin/A.kt',
      'App.Tests/Store.cs', 'src/UnitTests/Store.cs', 'a/StoreTests.cs', 'tst/Store.Tests.ps1',
      'unit_tests/store.hpp', 'a/store_test.cc', 'src/lexer/tests.rs', 'a/store_spec.lua', 'a/store.bats',
      'unittests/machinefiletests.py', 'test/unittests/tools/cmake/test_cmaketoolchain.py',
    ]) assert.equal(isTestFilePath(path), true, path);
  });

  it('does not take similar production names for tests', () => {
    for (const path of [
      'src/Latest.java', 'api/src/main/kotlin/api/ConfigSpec.kt', 'src/Contest.cs', 'src/attest.kt', 'src/StyleSpec.java', 'src/Testing/UnitTest.php',
      'src/TestRunner/Run.php', 'src/latest/a.ts', 'src/contests/a.rs', 'src/spec.lua',
    ]) assert.equal(isTestFilePath(path), false, path);
  });
});
