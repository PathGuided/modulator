// Read-only Git plumbing against local bare copies. Never import or run repository code.
import { execFileSync } from 'node:child_process';
import { join, posix } from 'node:path';
import assert from 'node:assert/strict';

export const repos = {
  fastify: { root: 'fastify.js', tests: 'test', pattern: /^test\/.+\.test\.[cm]?js$/ },
  axios: { root: 'index.js', tests: 'tests', pattern: /^tests\/.+\.test\.[cm]?js$/ },
  eslint: { tests: 'tests/lib', pattern: /^tests\/lib\/.+\.js$/ }
};

export function project(dir, name, pin) {
  const cwd = join(dir, name);
  const git = (...args) => execFileSync('git', ['--no-pager', ...args], {
    cwd, maxBuffer: 32 << 20, encoding: 'utf8'
  }).trimEnd();
  assert.equal(git('rev-parse', '--is-bare-repository'), 'true');
  const { root, tests, pattern } = repos[name];
  const scope = root ? ['lib', root] : ['lib'];
  const source = file => (file.startsWith('lib/') || file === root) && /\.[cm]?js$/.test(file);
  const test = file => pattern.test(file);
  const log = (rev, flags, paths) => git('log', rev, '--no-merges', '--first-parent',
    '--no-renames', '--name-only', '--format=@@%H', ...flags, '--', ...paths)
    .split('@@').slice(1).map(chunk => chunk.trim().split(/\n+/));
  const fixes = log(pin, ['-i', '--grep=^fix'], scope)
    .map(([rev, ...files]) => ({ rev, sources: files.filter(source) })).filter(row => row.sources.length);
  const cohorts = [
    fixes.filter(r => r.sources.length === 1), fixes.filter(r => r.sources.length > 1)
  ];
  // Reserve the newest fixes in each stratum for calibration only.
  const select = (offset, n) => {
    const sample = cohorts.flatMap(group => group.slice(offset, offset + n));
    assert.equal(sample.length, 2 * n);
    return fixes.filter(fix => sample.includes(fix)).reverse();
  };
  function snapshot({ rev, sources }) {
    const parent = git('rev-parse', rev + '^');
    const paths = [...scope, tests];
    const files = git('ls-tree', '-r', '--name-only', parent, '--', ...paths).split('\n');
    const candidates = files.filter(test);
    const history = log(parent, ['-n128'], paths).map(([id, ...changes]) => {
      assert.notEqual(id, rev);
      return { src: changes.filter(source), suites: changes.filter(test) };
    });
    assert.equal(history.length, 128);
    assert(candidates.length > 1);
    const rows = git('grep', '--no-color', '--heading', '-h', '-I', '-E',
      '(require|from|import)[ (]*["\x27]\\.', parent, '--', ...paths).split('\n');
    const main = JSON.parse(git('show', parent + ':package.json')).main?.replace(/^\.\//, '');
    const steps = distances(new Set(files), sources, rows, parent, main);
    return { sources, candidates, history, steps };
  }
  function targets({ rev }) {
    const rows = git('diff', '--no-renames', '--name-status', rev + '^', rev, '--', tests)
      .split('\n').map(row => row.split('\t')).filter(([, file]) => file && test(file));
    return rows.filter(([status]) => status === 'M').map(([, file]) => file);
  }
  return { select, snapshot, targets };
}

export function distances(files, sources, rows, parent, main) {
  const graph = new Map();
  let importer;
  for (const row of rows) {
    if (row.startsWith(parent + ':')) {
      importer = row.slice(parent.length + 1);
      continue;
    }
    if (!files.has(importer)) continue;
    for (const [, spec] of row.matchAll(/\b(?:require|from|import)[ (]*['"]([.][^'"]*)['"]/g)) {
      const p = posix.join(posix.dirname(importer), spec);
      const key = [p, p + '.js', p === '.' ? main : null, posix.join(p, 'index.js')].find(f => files.has(f));
      if (!key) continue;
      if (!graph.has(key)) graph.set(key, new Set());
      graph.get(key).add(importer);
    }
  }
  const steps = new Map(sources.map(file => [file, 0]));
  for (const [target, n] of steps) {
    for (const file of graph.get(target) ?? []) {
      if (!steps.has(file)) steps.set(file, n + 1);
    }
  }
  return steps;
}
