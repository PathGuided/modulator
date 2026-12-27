// Called on a fresh git archive of the pinned Go fixture. The coordinator
// supplies a private temporary root and cleans it after grading all rows.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const launcherDir = fileURLToPath(new URL('./offline/', import.meta.url));
const mutable = new Set(['args.go', 'command.go']);

// Pin module-root files, including original tests, compiler inputs and
// package/import headers. No extra source, vendor tree or symlink is valid.
function checkArchive(cwd) {
  const hash = createHash('sha256');
  const files = readdirSync(cwd, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1);
  for (const f of files) {
    if (f.isDirectory() && ['.github', 'assets', 'doc', 'site'].includes(f.name)) continue;
    if (!f.isFile()) return false;
    let bytes = readFileSync(join(cwd, f.name));
    if (mutable.has(f.name)) {
      if (bytes.length > 128 * 1024) return false;
      const end = bytes.indexOf('\n)\n') + 3;
      const body = bytes.subarray(end).toString('utf8');
      if (/\bimport\b|\/\/(?:go:|line\b|[ \t]*\+build)|\/\*line\b/.test(body)) return false;
      bytes = bytes.subarray(0, end);
    }
    hash.update(f.name + '\0' + bytes.length + '\0').update(bytes);
  }
  return hash.digest('hex') === 'e8692464cdbe02953631ae39e77ed4e8e82da8d5408bcb8e45f215cbe4dbd825';
}

const fail = reason => ({ pass: false, reason });

export function prepareRunner(tmpRoot) {
  const dir = mkdtempSync(join(tmpRoot, 'wasi-'));
  const runner = join(dir, 'runner');
  const env = {
    PATH: process.env.PATH, GOENV: 'off', GOWORK: 'off', GOTOOLCHAIN: 'local',
    GOPROXY: 'off', GOSUMDB: 'off', CGO_ENABLED: '0', GOMAXPROCS: '2',
  };
  const [GOCACHE, GOMODCACHE] = execFileSync('go', ['env', 'GOCACHE', 'GOMODCACHE'], {
    cwd: dir, env: { ...env, HOME: process.env.HOME }, encoding: 'utf8',
  }).trim().split('\n');
  Object.assign(env, { HOME: dir, TMPDIR: dir, GOCACHE, GOMODCACHE });
  const flags = ['-mod=readonly', '-buildvcs=false', '-trimpath'];
  execFileSync('go', ['build', ...flags, '-o', runner, '.'], { env, cwd: launcherDir });
  return (cwd, args, program = false) => {
    const binary = join(dir, 'suite.wasm');
    const build = program ? ['build', ...flags, '-o', binary, 'probe.go']
      : ['test', '-c', '-vet=off', ...flags, '-o', binary, '.'];
    try {
      const compiled = spawnSync('go', build, { cwd, env: { ...env, GOOS: 'wasip1', GOARCH: 'wasm' } });
      if (compiled.error || compiled.signal) throw Error('Guest compilation interrupted');
      if (compiled.status !== 0) return fail('compile');
      const result = spawnSync(runner, [binary, ...args], { cwd: dir, env: {}, encoding: 'utf8' });
      if (result.error || result.signal || result.status === 2) throw Error('WASI runner failed');
      if (result.status === 3) return fail('output limit');
      if (result.status === 4) return fail('guest timeout');
      if (result.status !== 0) return fail('guest failure');
      return { pass: true, output: result.stdout };
    } finally {
      rmSync(binary, { force: true });
    }
  };
}

export function prepareGrader(tmpRoot) {
  const run = prepareRunner(tmpRoot);
  return cwd => {
    if (!checkArchive(cwd)) return fail('unexpected compiler input');
    const tests = ['args_test.go', 'command_test.go'].flatMap(file =>
      Array.from(readFileSync(join(cwd, file), 'utf8').matchAll(/^func (Test\w+)\(t \*testing\.T\)/gm), m => m[1]));
    if (new Set(tests).size !== 183) throw Error('Original test selection changed');
    const row = run(cwd, ['-test.v=test2json', '-test.paniconexit0', '-test.run=^(' + tests.join('|') + ')$']);
    if (!row.pass) return row;
    const names = re => Array.from(row.output.matchAll(re), m => m[1]).sort();
    const expected = JSON.stringify(tests.sort());
    if (JSON.stringify(names(/^\x16=== RUN   (\w+)$/gm)) !== expected ||
        JSON.stringify(names(/^\x16--- PASS: (\w+) \(/gm)) !== expected ||
        !row.output.endsWith('\x16PASS\n')) return fail('incomplete test run');
    return { pass: true, reason: '183 tests passed' };
  };
}
