import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'offline-toc-'));
try {
  const child = spawnSync(process.execPath, ['worker.mjs', ...process.argv.slice(2)], {
    cwd: import.meta.dirname, stdio: 'inherit',
    env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, npm_config_offline: 'true', GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
} finally {
  rmSync(home, { recursive: true, force: true });
}
