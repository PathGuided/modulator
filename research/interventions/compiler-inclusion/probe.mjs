import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { captureObservationsForEvent, computeTsInputDigest } from '../../../src/adapters/pi/observations.mjs';
import { checking, listedPaths, predict } from './predict.mjs';

const env = {
  PATH: process.env.PATH, GOMAXPROCS: '1', NO_COLOR: '1', TMPDIR: tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
};
export const versions = ['5.9.3', '7.1.2'];
export function binaries() {
  return [process.env.TS_FIVE, process.env.TS_SEVEN].map((bin, i) => {
    assert(bin && isAbsolute(bin), 'Set TS_FIVE and TS_SEVEN to trusted absolute compiler paths');
    assert.equal(execFileSync(bin, ['--version'], { env, encoding: 'utf8' }).trim(), 'Version ' + versions[i]);
    return bin;
  });
}

function materialize(cwd, files) {
  for (const [path, value] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  }
}

export function diagnosed({ status, output }, path, line, code) {
  return status !== 0 && output.split(/\r?\n/).some(s => s.startsWith(path + '(' + line + ',') &&
    s.includes('): error TS' + code + ': '));
}

export function probe(binary, spec, listedFirst) {
  const { files, changes, cli } = spec;
  const paths = Object.keys(changes);
  const current = { ...files, ...changes };
  const args = ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.json', ...cli];
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compiler-files-')));
  const cwd = join(root, 'app');
  const git = (...argv) => execFileSync('git', argv, { env, cwd, encoding: 'utf8' });
  function compile(at, flags = []) {
    const start = performance.now();
    const result = spawnSync(binary, [...args, ...flags], { env, cwd: at, encoding: 'utf8' });
    const ms = Math.round(performance.now() - start);
    if (result.error) throw result.error;
    assert([0, 1, 2].includes(result.status));
    return { ms, status: result.status, output: result.stdout + result.stderr };
  }
  try {
    materialize(cwd, files);
    git('init', '-qb', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Project');
    materialize(cwd, changes);
    assert.deepEqual(git('diff', '--name-only', 'HEAD').trim().split('\n').sort(), [...paths].sort());
    const startDigest = computeTsInputDigest(cwd).digest;
    assert(startDigest);
    const timed = listedFirst ? [['--listFiles'], []] : [[], ['--listFiles']];
    const runs = timed.map(flags => compile(cwd, flags));
    const [plain, list] = listedFirst ? runs.reverse() : runs;
    const show = compile(cwd, ['--showConfig']);
    for (const r of [plain, list, show]) assert.equal(r.status, 0, r.output);
    assert.equal(computeTsInputDigest(cwd).digest, startDigest);
    const inspect = flags => captureObservationsForEvent({
      cwd, tool: 'bash', eventType: 'tool_result', role: 'build', command: ['tsc', ...args, ...flags].join(' '),
      tsContext: { startDigest }, exitCode: 0,
    }).facts.ts_typecheck_verified === true;
    const stock = inspect([]);
    assert.equal(inspect(['--listFiles']), stock);
    const config = JSON.parse(show.output);
    const agrees = (config.compilerOptions.noCheck !== true) === checking(files, cli);
    const listed = listedPaths(cwd, list.output);
    const predictions = predict(spec, listed, config);
    const shadow = join(root, 'challenge');
    const modified = Object.fromEntries(paths.map(path => [path, current[path] + '\nMath.max("probe");\n']));
    materialize(shadow, { ...current, ...modified });
    const extra = compile(shadow);
    const reached = paths.map(path => diagnosed(extra, path, current[path].split('\n').length + 1, 2345));
    assert.equal(extra.status === 0, !reached.some(Boolean), extra.output);

    // One independent error per workspace. The augmented command must preserve
    // the same failures as the original even when listing is combined with errors.
    const reference = paths.map((path, i) => {
      const wrong = current[path].replace(': 25 }', ': "invalid" }');
      assert.notEqual(wrong, current[path]);
      const line = wrong.split('\n').findIndex(s => s.includes(': "invalid" }')) + 1;
      const other = join(root, 'reference' + i);
      materialize(other, { ...current, [path]: wrong });
      const test = compile(other);
      const testWithList = compile(other, ['--listFiles']);
      const detected = diagnosed(test, path, line, 2322);
      assert.equal(test.status === 0, !detected, test.output);
      assert.equal(testWithList.status, test.status);
      assert.equal(diagnosed(testWithList, path, line, 2322), detected);
      return detected;
    });
    assert.equal(computeTsInputDigest(cwd).digest, startDigest);
    assert.deepEqual(git('ls-files', '--others').trim(), '');
    return {
      stock, ...predictions, challenge: reached.every(Boolean),
      agrees, reached, reference, bytes: Buffer.byteLength(list.output), ms: [plain.ms, list.ms, show.ms, extra.ms],
    };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
