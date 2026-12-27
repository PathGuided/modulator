import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function collect(mode, script = 'worker.mjs') {
  const home = mkdtempSync(join(tmpdir(), 'batch-worker-'));
  try {
    return JSON.parse(execFileSync(process.execPath, [script, mode], {
      cwd: new URL('./', import.meta.url), encoding: 'utf8',
      env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, npm_config_offline: 'true', GIT_CONFIG_NOSYSTEM: '1' },
    }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const rows = collect('check');
  for (const arm of Object.keys(rows.alone)) {
    const marks = Object.values(rows).map(row => row[arm].mark).join('');
    console.log(arm, marks);
    assert.equal(marks, arm === 'stock' ? 'PF' : 'PP');
  }
}
