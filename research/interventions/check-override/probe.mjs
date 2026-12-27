import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { captureObservationsForEvent, computeTsInputDigest } from '../../../src/adapters/pi/observations.mjs';

export const versions = ['5.9.3', '7.1.2'];
const runOptions = { encoding: 'utf8', env: {
  PATH: process.env.PATH, GOMAXPROCS: '1', NO_COLOR: '1', TMPDIR: tmpdir(),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
} };
export function binaries() {
  return [process.env.TS_FIVE, process.env.TS_SEVEN].map((path, i) => {
    assert(path?.startsWith('/'), 'Supply absolute paths to the two trusted compilers');
    assert.equal(execFileSync(path, ['--version'], runOptions).trim(), 'Version ' + versions[i]);
    return path;
  });
}

function materialize(root, files) {
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
  }
}

function compile(cwd, binary, args) {
  const start = performance.now();
  const run = spawnSync(binary, args, { ...runOptions, cwd });
  if (run.error) throw run.error;
  assert([0,1,2].includes(run.status));
  return { ok: run.status === 0, output: run.stdout + run.stderr, ms: Math.round(performance.now() - start) };
}

function observe(cwd, args, startDigest) {
  return captureObservationsForEvent({
    cwd, tool: 'bash', eventType: 'tool_result', role: 'build', command: ['tsc', ...args].join(' '),
    tsContext: { startDigest }, exitCode: 0,
  }).facts.ts_typecheck_verified === true;
}

export function detect(output, name, line, code) {
  return output.split(/\r?\n/).some(s => s.startsWith(name + '(' + line + ',') && s.includes('): error TS' + code + ': '));
}

export function probe(binary, job) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ts-coverage-')));
  const cwd = join(root, 'app');
  const git = (...args) => execFileSync('git', args, { ...runOptions, cwd });
  try {
    const args = ['--noEmit', '--pretty', 'false', ...job.args];
    const paths = Object.keys(job.edits);
    const current = { ...job.files, ...job.edits };
    materialize(cwd, job.files);
    git('init', '-q', '-b', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    materialize(cwd, job.edits);
    assert.deepEqual(git('diff', '--name-only', 'HEAD').trim().split('\n').sort(), [...paths].sort());
    const start = computeTsInputDigest(cwd).digest;
    assert(start);
    const run = compile(cwd, binary, args);
    assert(run.ok, run.output);
    assert.equal(computeTsInputDigest(cwd).digest, start);
    const stock = observe(cwd, args, start);
    const index = args.indexOf('--noCheck');
    const stripped = index >= 0 && args[index+1] === 'false' && args.lastIndexOf('--noCheck') === index
      ? observe(cwd, args.toSpliced(index, 2), start) : stock;

    const challenged = { ...current };
    for (const [i, path] of paths.entries()) {
      challenged[path] += '\nconst checkCoverage' + i + ': never = 1;\n';
    }
    const shadow = join(root, 'challenge');
    materialize(shadow, challenged);
    const extra = compile(shadow, binary, args);
    const reached = paths.map(path => detect(extra.output, path, current[path].split('\n').length + 1, 2322));
    const challenge = !extra.ok && reached.every(Boolean);

    // Test each file separately with an unrelated argument error in the edited code.
    const reference = paths.map((path, i) => {
      const incorrect = current[path].replace('round(7)', 'round("invalid")');
      assert.notEqual(incorrect, current[path]);
      const dir = join(root, 'validation' + i);
      materialize(dir, { ...current, [path]: incorrect });
      const attempt = compile(dir, binary, args);
      const line = incorrect.split('\n').findIndex(s => s.includes('round("invalid")')) + 1;
      assert(attempt.ok || detect(attempt.output, path, line, 2345), attempt.output);
      return !attempt.ok;
    });
    assert.equal(computeTsInputDigest(cwd).digest, start);
    return { stock, stripped, challenge, reached, reference, originalMs: run.ms, extraMs: extra.ms };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
