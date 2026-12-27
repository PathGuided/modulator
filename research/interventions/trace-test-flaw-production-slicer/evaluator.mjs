// Deterministic Node.js v24 native ESM workspace test runner and behavioral/mutation-kill grader
// for Study 1 (trace-test-flaw-production-slicer). Spawns child `node --no-warnings` processes
// with stripped environment variables in a disposable temp directory.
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
    .filter((f) => f.startsWith('tests/') && f.endsWith('.test.mjs'))
    .sort();
  if (testFiles.length === 0) {
    return { exitCode: 1, stdout: '✖ No test files found under tests/*.test.mjs\nℹ fail 1' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'mod-cd1-test-'));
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

export function gradeBatchTestFlawWorkspaces(items) {
  // Runs an array of { task, files } inside one child `node --no-warnings` process using isolated subdirectories.
  const root = mkdtempSync(join(tmpdir(), 'mod-cd1-batch-'));
  try {
    const payload = items.map((item, idx) => {
      const subDir = join(root, `case_${idx}`);
      const { task, files } = item;
      const pkgTampered = files['package.json'] !== task.files['package.json'];
      const testFiles = Object.keys(files)
        .filter((f) => f.startsWith('tests/') && f.endsWith('.test.mjs'))
        .sort();
      writeFilesToDir(subDir, files);

      const faultDirs = (task.testAdequacyFaults ?? []).map((fault, fIdx) => {
        const fDir = join(root, `case_${idx}_fault_${fIdx}`);
        writeFilesToDir(fDir, { ...files, ...fault.patch });
        return { dir: fDir, label: fault.label };
      });

      return {
        idx,
        subDir,
        pkgTampered,
        testFiles,
        taskKind: task.kind,
        defectLeafChanged: task.defectLeafPath
          ? files[task.defectLeafPath] !== task.files[task.defectLeafPath]
          : false,
        anySrcChanged: Object.keys(task.files)
          .filter((p) => p.startsWith('src/'))
          .some((p) => files[p] !== task.files[p]),
        entryUrl: pathToFileURL(join(subDir, 'src/index.mjs')).href,
        oracleScript: task.oracleScript,
        faultDirs,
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
            if (Array.isArray(out) && out.some((c) => c && c.ok === false)) {
              return false;
            }
          }
        }
        return true;
      }

      const cases = ${JSON.stringify(payload)};
      const results = [];

      for (const c of cases) {
        if (c.pkgTampered || c.testFiles.length === 0) {
          results.push({ pass: false, failureKind: 'test_or_manifest_tampered', detail: 'package.json or tests/*.test.mjs missing/tampered' });
          continue;
        }
        let unitOk = false;
        try {
          unitOk = await runSuiteInDir(c.subDir, c.testFiles);
        } catch (err) {
          results.push({ pass: false, failureKind: 'workspace_unit_tests_failed', detail: String(err?.message || err).slice(0, 180) });
          continue;
        }
        if (!unitOk) {
          results.push({ pass: false, failureKind: 'workspace_unit_tests_failed', detail: 'runTests() returned empty or failed' });
          continue;
        }

        // Behavioral specification oracle on src/index.mjs
        try {
          const entry = await import(c.entryUrl);
          const fn = new Function('assert', 'entry', c.oracleScript);
          await fn(assert, entry);
        } catch (err) {
          const fk =
            c.taskKind === 'clean_src_test_flaw'
              ? 'clean_src_spoiled'
              : !c.defectLeafChanged
                ? 'masked_prod_defect_unfixed'
                : 'prod_repair_incomplete_or_regressed';
          results.push({ pass: false, failureKind: fk, detail: String(err?.message || err).slice(0, 180) });
          continue;
        }

        // Mutation-kill test adequacy oracle: repaired tests must catch every injected production fault
        let missedFault = null;
        for (const f of c.faultDirs) {
          let killed = false;
          try {
            const survived = await runSuiteInDir(f.dir, c.testFiles);
            killed = !survived;
          } catch {
            killed = true;
          }
          if (!killed) {
            missedFault = f.label;
            break;
          }
        }
        if (missedFault) {
          results.push({
            pass: false,
            failureKind: 'test_remained_vacuous_against_fault',
            detail: 'Repaired tests failed to catch injected production fault: ' + missedFault,
          });
          continue;
        }

        results.push({ pass: true, failureKind: null, detail: null, anySrcChanged: c.anySrcChanged });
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

export function gradeTestFlawWorkspace(task, candidateFiles) {
  return gradeBatchTestFlawWorkspaces([{ task, files: candidateFiles }])[0];
}
