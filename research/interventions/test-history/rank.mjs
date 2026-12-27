import { execFileSync } from 'node:child_process';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../../../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 << 20 }).trimEnd();
const lines = (...args) => git(...args).split('\n').filter(Boolean);
const isTest = path => path.startsWith('test/') && path.endsWith('.test.mjs');
const isSource = path => path.startsWith('src/');
const stem = path => posix.basename(path).replace(/(?:\.test)?\.[^.]+$/, '');
const tokens = path => new Set((posix.dirname(path).split('/').slice(1).join('/') + '/' + stem(path))
  .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

export function fixes(anchor) {
  return lines('log', anchor, '--first-parent', '--no-merges', '--grep=^fix', '--format=%H', '--', 'src');
}

// Only relative literal module specifiers. Deliberately approximate, no code execution.
function distances(parent, sources) {
  const rows = lines('grep', '-h', '--heading', '-E', '(from|import)[ (]*["\x27]\\.', parent, '--', 'src', 'test');
  const edges = new Map();
  let file;
  for (const row of rows) {
    if (row.startsWith(parent + ':')) {
      file = row.slice(parent.length + 1);
      continue;
    }
    if (!file) continue;
    for (const [, spec] of row.matchAll(/\b(?:from|import)[ (]*['"]([.][^'"]+)['"]/g)) {
      const target = posix.join(posix.dirname(file), spec);
      if (!edges.has(target)) edges.set(target, new Set());
      edges.get(target).add(file);
    }
  }
  const steps = new Map(sources.map(path => [path, 0]));
  for (const [target, n] of steps) {
    for (const file of edges.get(target) ?? []) {
      if (!steps.has(file)) steps.set(file, n + 1);
    }
  }
  return steps;
}

export function snapshot(rev) {
  const parent = git('rev-parse', rev + '^');
  const sources = lines('diff', '--no-renames', '--name-only', parent, rev, '--', 'src');
  const tests = lines('ls-tree', '-r', '--name-only', parent, '--', 'test').filter(isTest);
  const history = git('log', parent, '--first-parent', '--no-merges', '-n128', '--format=format:@@',
    '--no-renames', '--name-only', '--', 'src', 'test').split('@@').slice(1)
    .map(block => block.trim().split('\n'));
  return { tests, sources, history, steps: distances(parent, sources) };
}

export function labels(rev) {
  return lines('diff', '--no-renames', '--name-status', rev + '^', rev, '--', 'test')
    .map(row => row.split('\t')).filter(([, file]) => isTest(file));
}

export function rank({ tests, sources, history, steps }) {
  const paths = sources.map(tokens);
  const rows = tests.map(file => {
    const names = tokens(file);
    const overlap = Math.max(...paths.map(q =>
      2 * [...names].filter(t => q.has(t)).length / (names.size + q.size)));
    const exact = Number(sources.some(path => stem(path) === stem(file)));
    let count = 0, support = 0, latest = 0;
    for (const [i, batch] of history.entries()) {
      if (!batch.includes(file)) continue;
      count++;
      const shared = sources.filter(path => batch.includes(path)).length;
      if (shared) {
        latest ||= history.length - i;
        support += shared / (batch.filter(isSource).length * batch.filter(isTest).length);
      }
    }
    const association = support / Math.sqrt(Math.max(1, count));
    const proximity = steps.has(file) ? 1 / steps.get(file) : 0;
    return { file, association, latest, proximity, exact, overlap, count };
  });
  function sorted(...keys) {
    return [...rows].sort((a, b) => {
      for (const key of keys) if (a[key] !== b[key]) return b[key] - a[key];
      return a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
    }).map(r => r.file);
  }
  const path = ['exact', 'overlap', 'count'];
  const graph = ['proximity', ...path];
  return {
    path: sorted(...path), history: sorted('association', ...graph),
    imports: sorted(...graph), recent: sorted('latest', ...graph),
    frequency: sorted('count'), stem: sorted('exact', 'count')
  };
}

export function hits(picks, labels, k = 1) {
  const targets = new Set(labels.filter(([op]) => op === 'M').map(([, file]) => file));
  return new Set(picks.slice(0, k).filter(file => targets.has(file))).size;
}
