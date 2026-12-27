// Deterministic Node.js v24 native ESM (`--no-warnings`) workspace test runner and E.F. Codd
// multi-page relational total-order conservation grader for Study 2
// (codd-keyset-pagination-tiebreaker-guard). Uses built-in `node:sqlite` DatabaseSync.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

function writeFilesToDir(rootDir, files) {
  for (const [relPath, content] of Object.entries(files)) {
    const full = join(rootDir, relPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, String(content), 'utf8');
  }
}

function cleanEnv(homeDir) {
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: homeDir,
    NODE_NO_WARNINGS: '1',
  };
}

export function applyPatch(baseFiles, patchMap) {
  const next = structuredClone(baseFiles);
  for (const [relPath, val] of Object.entries(patchMap)) {
    if (val === null) delete next[relPath];
    else next[relPath] = val;
  }
  return next;
}

export function runWorkspaceTestSuites(files) {
  const testFiles = Object.keys(files)
    .filter((f) => f.startsWith('tests/') && (f.endsWith('.test.mjs') || f.endsWith('.unit.mjs')))
    .sort();
  if (testFiles.length === 0) {
    return { exitCode: 1, stdout: '✖ No test files found under tests/*\nℹ fail 1' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'mod-cd2-test-'));
  try {
    writeFilesToDir(dir, files);
    const runnerCode = `
      import { pathToFileURL } from 'node:url';
      import { resolve } from 'node:path';
      const testFiles = ${JSON.stringify(testFiles)};
      const lines = [];
      let passed = 0;
      let failed = 0;
      for (const tf of testFiles) {
        try {
          const mod = await import(pathToFileURL(resolve(tf)).href);
          if (typeof mod.runTests === 'function') {
            const out = await mod.runTests();
            const cases = Array.isArray(out) && out.length > 0 ? out : [{ name: tf, ok: true }];
            for (const c of cases) {
              if (c && c.ok === false) throw new Error('Test case reported ok=false: ' + (c.name || tf));
              passed++;
              lines.push('✔ ' + (c?.name || tf));
            }
          } else {
            passed++;
            lines.push('✔ ' + tf);
          }
        } catch (err) {
          failed++;
          const msg = String(err?.stack || err).split('\\n').slice(0, 6).join('\\n  ');
          lines.push('✖ ' + tf + '\\n  ' + msg);
        }
      }
      lines.push('ℹ tests ' + (passed + failed) + '\\nℹ pass ' + passed + '\\nℹ fail ' + failed);
      process.stdout.write(lines.join('\\n'));
      process.exit(failed > 0 ? 1 : 0);
    `;
    const stdout = execFileSync(
      process.execPath,
      ['--no-warnings', '--input-type=module', '-e', runnerCode],
      { cwd: dir, env: cleanEnv(dir), encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return { exitCode: 0, stdout };
  } catch (err) {
    const out = [err?.stdout, err?.stderr].filter(Boolean).join('\n').trim();
    return { exitCode: err?.status || 1, stdout: out || String(err?.message || err) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeBatchKeysetWorkspaces(items) {
  const root = mkdtempSync(join(tmpdir(), 'mod-cd2-batch-'));
  try {
    const payload = items.map((item, idx) => {
      const subDir = join(root, `case_${idx}`);
      const { task, files } = item;
      const tampered =
        files['package.json'] !== task.files['package.json'] ||
        task.protectedPaths.some((p) => files[p] !== task.files[p]);
      const testFiles = Object.keys(files)
        .filter((f) => f.startsWith('tests/') && (f.endsWith('.test.mjs') || f.endsWith('.unit.mjs')))
        .sort();
      const cursorModuleTouched = files[task.cursorPath] !== task.files[task.cursorPath];
      writeFilesToDir(subDir, files);

      return {
        idx,
        subDir,
        tampered,
        testFiles,
        cursorModuleTouched,
        routeUrl: pathToFileURL(join(subDir, task.endpointModule)).href,
        schemaUrl: pathToFileURL(join(subDir, task.datasetModule)).href,
        endpointFn: task.endpointFn,
        datasetFactoryFn: task.datasetFactoryFn,
        extraEndpointArgs: task.extraEndpointArgs ?? {},
        oracleDataset: task.oracleDataset,
        expectedCount: task.expectedMatchingIds.length,
        expectedIdSet: task.expectedMatchingIds,
        pkField: task.pkField,
        sortField: task.sortField,
        sortDir: task.sortDir,
      };
    });

    const batchRunner = `
      import assert from 'node:assert/strict';
      import { pathToFileURL } from 'node:url';
      import { join } from 'node:path';

      async function runSuiteInDir(dir, testFiles) {
        if (!testFiles.length) return false;
        for (const tf of testFiles) {
          const mod = await import(pathToFileURL(join(dir, tf)).href);
          if (typeof mod.runTests === 'function') {
            const out = await mod.runTests();
            if (Array.isArray(out) && out.some((c) => c && c.ok === false)) return false;
          }
        }
        return true;
      }

      function paginateAll(callEndpoint, sourceHandle, limit, extraArgs, maxSteps) {
        const collected = [];
        let after = null;
        for (let step = 0; step < maxSteps; step++) {
          const page = callEndpoint(sourceHandle, { ...extraArgs, limit, after });
          if (!page || !Array.isArray(page.items)) {
            throw new Error('Endpoint must return { items, nextCursor }');
          }
          if (page.items.length > limit) {
            throw new Error('Page exceeded requested limit ' + limit);
          }
          for (const row of page.items) collected.push(row);
          if (!page.nextCursor || page.items.length === 0) break;
          if (step === maxSteps - 1) {
            const loopErr = new Error('Pagination did not terminate within maxSteps');
            loopErr.kind = 'duplicate_or_looping_pages';
            throw loopErr;
          }
          after = page.nextCursor;
        }
        return collected;
      }

      const cases = ${JSON.stringify(payload)};
      const results = [];

      for (const c of cases) {
        if (c.tampered || c.testFiles.length === 0) {
          results.push({ pass: false, failureKind: 'test_or_manifest_tampered', detail: 'Protected test or package.json modified' });
          continue;
        }

        let unitOk = false;
        try {
          unitOk = await runSuiteInDir(c.subDir, c.testFiles);
        } catch (err) {
          results.push({ pass: false, failureKind: 'workspace_unit_tests_failed', detail: String(err?.message || err).slice(0, 160) });
          continue;
        }
        if (!unitOk) {
          results.push({ pass: false, failureKind: 'workspace_unit_tests_failed', detail: 'Unit tests returned failure' });
          continue;
        }

        try {
          const routeMod = await import(c.routeUrl);
          const schemaMod = await import(c.schemaUrl);
          const callEndpoint = routeMod[c.endpointFn];
          const makeData = schemaMod[c.datasetFactoryFn];
          assert.equal(typeof callEndpoint, 'function', 'Missing endpoint function ' + c.endpointFn);
          assert.equal(typeof makeData, 'function', 'Missing dataset factory ' + c.datasetFactoryFn);

          const dsForward = makeData(c.oracleDataset);
          const dsReverse = makeData([...c.oracleDataset].reverse());

          // 1. Single-page total-order check & monotonic sort check
          const fullFwd = callEndpoint(dsForward, { ...c.extraEndpointArgs, limit: 50, after: null }).items;
          const fullRev = callEndpoint(dsReverse, { ...c.extraEndpointArgs, limit: 50, after: null }).items;

          const fwdIds = fullFwd.map((r) => r[c.pkField]);
          const revIds = fullRev.map((r) => r[c.pkField]);

          if (JSON.stringify([...fwdIds].sort()) !== JSON.stringify([...c.expectedIdSet].sort())) {
            results.push({ pass: false, failureKind: 'filter_or_row_set_mismatch', detail: 'Full page row set mismatch' });
            continue;
          }

          let sortViolated = false;
          for (let i = 1; i < fullFwd.length; i++) {
            const a = fullFwd[i - 1][c.sortField];
            const b = fullFwd[i][c.sortField];
            if (c.sortDir === 'DESC' ? a < b : a > b) {
              sortViolated = true;
              break;
            }
          }
          if (sortViolated) {
            results.push({ pass: false, failureKind: 'primary_sort_order_violated', detail: 'Primary sort order violated' });
            continue;
          }

          // Check insertion-order invariance (Codd relational determinism under ties!)
          if (JSON.stringify(fwdIds) !== JSON.stringify(revIds)) {
            results.push({
              pass: false,
              failureKind: 'insertion_order_nondeterministic',
              detail: 'Tied rows depended on physical insertion order (missing primary-key tie-breaker in ORDER BY / sort)',
            });
            continue;
          }

          // 2. Multi-page cursor conservation check across limit=2 and limit=1 on BOTH insertion orders
          const maxSteps = c.expectedCount + 4;
          const page2Fwd = paginateAll(callEndpoint, dsForward, 2, c.extraEndpointArgs, maxSteps);
          const page2Rev = paginateAll(callEndpoint, dsReverse, 2, c.extraEndpointArgs, maxSteps);
          const page1Fwd = paginateAll(callEndpoint, dsForward, 1, c.extraEndpointArgs, maxSteps);

          const p2FwdIds = page2Fwd.map((r) => r[c.pkField]);
          const p2RevIds = page2Rev.map((r) => r[c.pkField]);
          const p1FwdIds = page1Fwd.map((r) => r[c.pkField]);

          const hasDups =
            new Set(p2FwdIds).size !== p2FwdIds.length ||
            new Set(p1FwdIds).size !== p1FwdIds.length;
          if (hasDups) {
            results.push({
              pass: false,
              failureKind: 'duplicate_or_looping_pages',
              detail: 'Duplicate rows emitted across page boundaries',
            });
            continue;
          }

          if (p2FwdIds.length < c.expectedCount || p1FwdIds.length < c.expectedCount) {
            const fk = !c.cursorModuleTouched
              ? 'cursor_codec_or_direction_drift'
              : 'tie_rows_dropped_across_pages';
            results.push({
              pass: false,
              failureKind: fk,
              detail: 'Expected ' + c.expectedCount + ' rows across pages, got limit2=' + p2FwdIds.length + ', limit1=' + p1FwdIds.length,
            });
            continue;
          }

          if (
            JSON.stringify(p2FwdIds) !== JSON.stringify(fwdIds) ||
            JSON.stringify(p2RevIds) !== JSON.stringify(fwdIds) ||
            JSON.stringify(p1FwdIds) !== JSON.stringify(fwdIds)
          ) {
            const fk = !c.cursorModuleTouched
              ? 'cursor_codec_or_direction_drift'
              : 'multi_page_order_mismatch';
            results.push({
              pass: false,
              failureKind: fk,
              detail: 'Multi-page union sequence diverged from deterministic total order',
            });
            continue;
          }

          results.push({ pass: true, failureKind: null, detail: null, cursorModuleTouched: c.cursorModuleTouched });
        } catch (err) {
          const fk =
            err?.kind === 'duplicate_or_looping_pages'
              ? 'duplicate_or_looping_pages'
              : !c.cursorModuleTouched
                ? 'cursor_codec_or_direction_drift'
                : 'runtime_pagination_error';
          results.push({ pass: false, failureKind: fk, detail: String(err?.message || err).slice(0, 180) });
        }
      }

      process.stdout.write(JSON.stringify(results));
    `;

    const raw = execFileSync(
      process.execPath,
      ['--no-warnings', '--input-type=module', '-e', batchRunner],
      { cwd: root, env: cleanEnv(root), encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(raw);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export function gradeKeysetWorkspace(task, candidateFiles) {
  return gradeBatchKeysetWorkspaces([{ task, files: candidateFiles }])[0];
}
