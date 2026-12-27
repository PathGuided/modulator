// Replay the published CLI defect in the two public revisions around #89.
// Use no existing state, project records, credential stores or host settings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const [rev, before] of [
  ['ebcc7bcd4325aaafb3d877c59adc237ee9543dfa', true],
  ['ca5f5f2bd3749e80052aa4cdfa62b708f75e86a4', false],
]) {
  const root = mkdtempSync(join(tmpdir(), 'precedence-'));
  try {
    const cwd = join(root, 'source'); mkdirSync(cwd);
    const input = execFileSync('git', ['archive', rev, 'src', 'package.json', 'packs', 'schema'],
      { cwd: new URL('../../../', import.meta.url), maxBuffer: 16 << 20 });
    execFileSync('tar', ['-xf', '-'], { cwd, input });
    const shared = { MODULATOR_STATE_DIR: join(root, 'shared') };
    const host = { PI_MODULATOR_STATE_DIR: join(root, 'host') };
    const blank = { PI_MODULATOR_STATE_DIR: '' };
    const invoke = settings => {
      const result = execFileSync(process.execPath,
        ['src/cli/modulator.mjs', 'records', 'data-flow', '--repo', cwd, '--json'], {
          cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, XDG_STATE_HOME: join(root, 'xdg'), ...settings },
        });
      return JSON.parse(result).local_storage.state_dir;
    };
    assert.equal(invoke(shared), shared.MODULATOR_STATE_DIR);
    assert.equal(invoke(host), host.PI_MODULATOR_STATE_DIR);
    const explicit = invoke({ ...shared, ...host }) === invoke(host);
    const empty = invoke({ ...shared, ...blank }) === invoke(blank);
    assert.equal(explicit, !before);
    assert.equal(empty, !before);
    console.log(rev.slice(0, 8), 'singles passed, explicit override', explicit, 'empty override', empty);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
