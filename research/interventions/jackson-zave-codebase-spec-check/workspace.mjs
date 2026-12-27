import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  extractBalancedJsonValues,
  parseActionCalls,
  grepWorkspaceFiles,
  applyFilePatch,
} from '../abi-export-and-syntax-write-guard/workspace.mjs';

export { extractBalancedJsonValues, parseActionCalls, grepWorkspaceFiles, applyFilePatch };

export function runEsmWorkspaceScript(files, entryRelPath, { timeoutMs = 2000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-bh2-ws-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = spawnSync(process.execPath, [entryRelPath], {
      cwd: dir,
      env: {},
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    return {
      exitCode: res.status ?? 1,
      timedOut: Boolean(res.error && res.error.code === 'ETIMEDOUT'),
      output: `${res.stdout ?? ''}${res.stderr ?? ''}`.trim().slice(0, 2600),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function gradeSpecWorkspaceTask(task, candidateFiles) {
  const unitRes = runEsmWorkspaceScript(candidateFiles, 'test/unit.test.mjs');
  if (unitRes.exitCode !== 0) {
    return {
      ok: false,
      stage: 'unit',
      unitOk: false,
      error: unitRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  const withHidden = {
    ...candidateFiles,
    '__hidden_spec_audit__.mjs': task.hiddenIntegrationTest,
  };
  const hiddenRes = runEsmWorkspaceScript(withHidden, '__hidden_spec_audit__.mjs');
  if (hiddenRes.exitCode !== 0) {
    return {
      ok: false,
      stage: 'integration',
      unitOk: true,
      error: hiddenRes.output.split('\n').slice(0, 4).join(' | '),
    };
  }
  return {
    ok: true,
    stage: 'pass',
    unitOk: true,
    error: null,
  };
}
