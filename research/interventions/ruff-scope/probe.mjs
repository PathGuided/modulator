import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync, readFileSync, mkdirSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { stackFileFacts } from '../../../src/adapters/stack-signals.mjs';

export const versions = ['0.14.10', '0.15.13', '0.17.8'];
const sample = 'import decimal\n\ndef deliver(order):\n    return missing(order)\n';
const fixed = sample.slice('import decimal\n'.length);
const flags = (root, path) => stackFileFacts({ usesDetector: () => true }, root, 'build', 'read', path)
  .stack_signals?.includes('ruff-write-mode') ?? false;

export function executables() {
  return versions.map(version => {
    const path = process.env['RUFF_0' + version.split('.')[1]];
    assert(path && path.startsWith('/'), 'Set RUFF_014, RUFF_015 and RUFF_017 to trusted executable paths');
    assert.equal(execFileSync(path, ['--version'], { encoding: 'utf8' }).trim(), 'ruff ' + version);
    return path;
  });
}

export function grade({ after, status, codes, collateral }, repair = false) {
  return after === (repair ? fixed : sample) && !collateral && status === 1 &&
    codes.join() === (repair ? 'F821' : 'F401,F821');
}

// Fixtures supply only authored paths and literal arguments. Never run project code.
export function probe(path, { files, dir = '.', options = ['--no-fix'], target = 'lib/order.py' }, input = sample) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lint-')));
  try {
    const initial = { ...files, [target]: input, [dir === '.' ? 'app.py' : dir + '/app.py']: 'pass\n' };
    for (const [name, text] of Object.entries(initial)) {
      assert(name.split('/').every(s => /^[.\w-]+$/.test(s) && s !== '.' && s !== '..'));
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    const cwd = join(root, dir);
    const launch = (extra, name = target) => {
      const args = ['check', '--no-cache', '--output-format', 'concise', ...options, ...extra, relative(cwd, join(root, name))];
      const r = spawnSync(path, args, { cwd, encoding: 'utf8', env: { HOME: root, RAYON_NUM_THREADS: '1', NO_COLOR: '1' } });
      if (r.error) throw r.error;
      if (![0, 1].includes(r.status)) throw Error(String(r.status) + ' ' + r.stderr.slice(0, 300));
      return r;
    };
    const source = flags(root, target);
    const local = flags(root, dir === '.' ? 'app.py' : dir + '/app.py');
    const getFiles = () => readdirSync(root, { recursive: true, withFileTypes: true }).filter(f => f.isFile())
      .map(f => relative(root, join(f.parentPath, f.name))).sort();
    const inspect = launch(['--show-settings']);
    assert.equal(inspect.status, 0);
    const anchor = dir === '.' ? 'app.py' : dir + '/app.py';
    const here = launch(['--show-settings'], anchor);
    assert.equal(here.status, 0);
    const settings = (key, report = inspect) => {
      const matches = [...report.stdout.matchAll(new RegExp('^' + key + ' = (true|false)$', 'gm'))];
      assert.equal(matches.length, 1);
      return matches[0][1] === 'true';
    };
    const fix = settings('fix'), only = settings('fix_only');
    const mode = settings('fix', here) || settings('fix_only', here);
    const get = name => readFileSync(join(root, name), 'utf8');
    assert.deepEqual(getFiles(), Object.keys(initial).sort());
    for (const [name, original] of Object.entries(initial)) assert.equal(get(name), original);
    const run = launch([]);
    const after = get(target);
    assert([input, fixed].includes(after), JSON.stringify(after));
    const codes = [...run.stdout.matchAll(/: (F\d+) /g)].map(m => m[1]);
    const collateral = Object.entries(initial).some(([name, s]) => name !== target && get(name) !== s) ||
      JSON.stringify(getFiles()) !== JSON.stringify(Object.keys(initial).sort());
    const trace = { after, status: run.status, codes, collateral };
    const wrote = after !== input;
    assert(!collateral);
    return { source, local, only, fix, mode, wrote, exit: run.status, codes, bytes: Buffer.byteLength(here.stdout),
      inspection: grade(trace), repair: grade(trace, true) };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
export const examples = { sample, fixed };
