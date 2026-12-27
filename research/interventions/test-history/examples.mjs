// Post hoc illustrations only. Executes just these named tests from two pinned commits.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const examples = [
  ['0a311623ee549eb62365afecb09a6bcadc0f3742', 'test/pi-adapter.test.mjs',
    'Review copies keep untracked links', /Failed to create isolated review workspace.*dangling/],
  ['706d3e9e38a2e50693a22863fc4fb22f63a0e2b1', 'test/test-runs.test.mjs',
    'a named regression clears', /another test passes[\s\S]*actual: 'within_window'/]
];

for (const [fix, suite, title, error] of examples) {
  for (const revision of [fix + '^', fix]) {
    const cwd = mkdtempSync(join(tmpdir(), 'test-history-'));
    try {
      const extract = (ref, ...files) => {
        const input = execFileSync('git', ['archive', ref, '--', ...files], { cwd: root, maxBuffer: 16 << 20 });
        execFileSync('tar', ['-xf', '-'], { cwd, input });
      };
      extract(revision, 'package.json', 'src', 'schema', 'packs');
      extract(fix, suite);
      const env = { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd, GIT_CONFIG_NOSYSTEM: '1' };
      const { status, stdout, stderr } = spawnSync(process.execPath,
        ['--test', '--test-reporter=tap', '--test-name-pattern=^' + title, suite],
        { cwd, env, encoding: 'utf8' });
      const before = revision !== fix;
      console.log(revision, title, status);
      assert.equal(status, before ? 1 : 0, stderr || stdout);
      assert(stdout.includes((before ? 'not ok 1 - ' : 'ok 1 - ') + title));
      assert.match(stdout, /^# tests 1$/m);
      if (before) {
        assert.match(stdout, /ERR_ASSERTION/);
        assert.match(stdout, error);
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
}
