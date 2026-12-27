// Use the development study's pinned guest runner. Its grader hides
// failing output. The Go test driver needs those bytes to emit JSON.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspace, read } from '../go-diagnostic-repair/workspace.mjs';

export async function isolated(run) {
  const root = mkdtempSync(join(tmpdir(), 'rerun-'));
  try {
    const src = fileURLToPath(new URL('../go-diagnostic-repair/offline/', import.meta.url));
    const env = { PATH: process.env.PATH, GOPROXY: 'off', GOSUMDB: 'off', GOENV: 'off', GOWORK: 'off',
      GOTOOLCHAIN: 'local', CGO_ENABLED: '0', GOMAXPROCS: '2', TMPDIR: mkdtempSync(join(root, 'tmp-')) };
    const [GOCACHE, GOMODCACHE] = execFileSync('go', ['env', 'GOCACHE', 'GOMODCACHE'], {
      cwd: root, env: { ...env, HOME: process.env.HOME }, encoding: 'utf8',
    }).trim().split('\n');
    Object.assign(env, { HOME: root, GOCACHE, GOMODCACHE });
    for (const path of ['go.mod', 'go.sum']) copyFileSync(join(src, path), join(root, path));
    const before = 'case err != nil:\n\t\treturn 1';
    const code = read(src, 'main.go');
    assert.equal(code.split(before).length, 2);
    writeFileSync(join(root, 'main.go'), code.replace(before,
      'case err != nil:\n\t\tos.Stdout.Write(out.Bytes())\n\t\treturn 1'));
    const runner = join(root, 'runner');
    execFileSync('go', ['build', '-mod=readonly', '-trimpath', '-o', runner, '.'], { cwd: root, env });
    Object.assign(env, { GOOS: 'wasip1', GOARCH: 'wasm' });
    const cached = new Map();
    function test(cwd, filter) {
      assert(/^[()|^$\w]+$/.test(filter));
      const command = "go test -json -count=1 -run '" + filter + "' .";
      const key = ['args.go', 'command.go', 'args_test.go', 'command_test.go'].map(p => read(cwd, p)).concat(filter);
      const id = JSON.stringify(key);
      if (!cached.has(id)) {
        const args = ['test', '-json', '-count=1', '-run', filter, '-timeout=0', '-exec', runner,
          '-mod=readonly', '-buildvcs=false', '-trimpath', '-vet=off', '.'];
        const { status, stdout, stderr } = spawnSync('go', args, { cwd, env, encoding: 'utf8', maxBuffer: 4 << 20 });
        assert.equal(stderr, '');
        assert([0, 1].includes(status), stdout.slice(-400));
        const events = stdout.trimEnd().split('\n').map(JSON.parse);
        assert.equal(events.at(-1).Action, status ? 'fail' : 'pass');
        const names = action => events.filter(e => e.Test && !e.Test.includes('/') && e.Action === action)
          .map(e => e.Test).sort();
        const passed = names('pass'), failed = names('fail'), skipped = names('skip');
        assert.deepEqual(names('run'), [...passed, ...failed, ...skipped].sort());
        assert.equal(Boolean(failed.length), Boolean(status), stdout.slice(-400));
        cached.set(id, { command, text: stdout, exitCode: status, passed, failed, skipped });
      }
      return cached.get(id);
    }
    const archive = changes => workspace(root, changes);
    const clean = archive();
    const all = ['args_test.go', 'command_test.go'].flatMap(file =>
      Array.from(read(clean, file).matchAll(/^func (Test\w+)\(t \*testing\.T\)/gm), m => m[1]));
    assert.equal(new Set(all).size, 183);
    const full = cwd => {
      const result = test(cwd, '^(' + all.join('|') + ')$');
      assert.deepEqual([...result.passed, ...result.failed, ...result.skipped].sort(), [...all].sort());
      return result;
    };
    assert.equal(full(clean).passed.length, 183);
    return await run({ archive, full, test, root });
  } finally { rmSync(root, { force: true, recursive: true }); }
}
