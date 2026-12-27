import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { captureObservationsForEvent, computeTsInputDigest } from '../../../src/adapters/pi/observations.mjs';
import { inspectProject } from './context.mjs';

const env = {
  PATH: process.env.PATH, GOMAXPROCS: '1', NO_COLOR: '1', TMPDIR: tmpdir(),
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
};
const args = ['--noEmit', '--pretty', 'false', '-p', 'tsconfig.json'];
function run(compiler, cwd) {
  const result = spawnSync(compiler.bin, args, { env, cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  assert([0,1,2].includes(result.status));
  return { status: result.status, output: result.stdout + result.stderr };
}
function write(cwd, files) {
  for (const [file, text] of Object.entries(files)) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

export function detected({ status, output }, { file, line }) {
  return status !== 0 && output.split(/\r?\n/).some(s => s.startsWith(file + '(' + line + ',') &&
    /\): error TS(?:2322|2345|2769): /.test(s));
}

export function probe(compiler, { files, edits }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'context-')));
  const cwd = join(root, 'original');
  const git = (...argv) => execFileSync('git', argv, { env, cwd, encoding: 'utf8' });
  try {
    write(cwd, files);
    git('init', '-qb', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    const current = { ...files, ...Object.fromEntries(edits.map(e => [e.file, e.text])) };
    write(cwd, current);
    assert.deepEqual(git('diff', '--name-only', 'HEAD').trim().split('\n').sort(), edits.map(e => e.file).sort());
    const startDigest = computeTsInputDigest(cwd).digest;
    assert(startDigest);
    const started = performance.now();
    const original = run(compiler, cwd);
    const elapsed = () => Math.round(performance.now() - started);
    const plain = elapsed();
    assert.equal(original.status, 0, original.output);
    const stock = captureObservationsForEvent({
      cwd, tool: 'bash', eventType: 'tool_result', role: 'build', command: ['tsc', ...args].join(' '),
      tsContext: { startDigest }, exitCode: original.status,
    }).facts.ts_typecheck_verified === true;
    const before = elapsed();
    const rows = inspectProject(compiler, cwd, edits);
    const api = elapsed() - before;
    assert.equal(computeTsInputDigest(cwd).digest, startDigest);
    assert.equal(git('ls-files', '--others'), '');

    // The grader receives no API responses. Challenge one location and one
    // replacement at a time to avoid masking one failure behind another.
    const begin = elapsed();
    const oracle = edits.map((edit, i) => ['"offline"', 'false'].map((value, j) => {
      const dir = join(root, 'copy-' + i + '-' + j);
      const wrong = edit.text.replace('75', value);
      assert.notEqual(wrong, edit.text);
      assert.equal(wrong.indexOf(value), edit.pos);
      write(dir, { ...current, [edit.file]: wrong });
      const result = run(compiler, dir);
      const found = detected(result, edit);
      assert.equal(result.status !== 0, found, result.output);
      return found;
    }));
    return { stock, rows, oracle, ms: [plain, api, elapsed() - begin] };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
