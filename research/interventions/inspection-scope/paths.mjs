import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { renameSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const layouts = {
  flat: ['writer.txt', 'plain', true],
  source: ['src/writer.txt', 'plain', true],
  packages: ['lib/alpha/pkg/writer.txt', 'plain', true],
  spaced: ['service data/test value.txt', 'plain', true],
  neighbor: ['lib/main/worker.txt', 'adjacent', true],
  embedded: ['service/entry.txt', 'repo', false],
  descendant: ['plugin/src/local/file.txt', 'repo', false],
  separate: ['third/files/source.txt', 'pointer', false],
  linked: ['tree/root.txt', 'linked', false],
  placeholder: ['cache/data.txt', 'empty', true],
};

export function allowed(root, path, markers, cost) {
  const parts = path.split('/');
  if (parts.some(p => !p || p === '.' || p === '..' || p === '.git' || /[\\\x00-\x1f]/.test(p))) return false;
  const stat = name => {
    cost.probes++;
    return lstatSync(name, { throwIfNoEntry: false });
  };
  try {
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      dir = join(dir, part);
      if (!stat(dir)?.isDirectory()) return false;
      if (markers && stat(join(dir, '.git'))) return false;
    }
    const file = stat(join(dir, parts.at(-1)));
    return !!file?.isFile() && file.size <= 65536;
  } catch { return false; }
}

export function sandbox(prefix) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  const cwd = join(outer, 'project');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  const write = (name, data) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), data);
  };
  return { outer, cwd, git, write,
    start() {
      git('init', '-qb', 'main');
      git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Service');
      assert.equal(git('status', '--porcelain'), '');
    },
    close() { rmSync(outer, { recursive: true, force: true }); } };
}

export function inspect([path, kind, expected]) {
  const { cwd, outer, git, write, start, close } = sandbox('layout-');
  try {
    write('reader.txt', 'stable\n');
    write(path, 'stable\n');
    start();
    write(path, 'proposal\n');
    git('add', '--', path);
    write(path, 'next\n');
    write('reader.txt', 'next\n');
    const parent = path.split('/')[0];
    if (kind === 'repo') git('init', '-q', parent);
    if (kind === 'pointer') git('init', '-q', '--separate-git-dir=' + join(outer, 'objects'), parent);
    if (kind === 'empty') mkdirSync(join(cwd, parent, '.git'));
    if (kind === 'adjacent') git('init', '-q', 'lib/other');
    if (kind === 'linked') {
      renameSync(join(cwd, parent), join(outer, 'previous'));
      git('worktree', 'add', '-q', '--detach', parent);
      write(path, 'next\n');
    }
    // A query to the fixture's Git root grades ownership. The proposed filter
    // never starts Git inside a child or opens the child's file content.
    const owner = git('-C', dirname(path), 'rev-parse', '--show-toplevel').trim() === cwd;
    assert.equal(owner, expected);
    const t = performance.now();
    const rows = git('status', '--porcelain=v2', '-z', '-uall').split('\0');
    const field = rows.find(row => row.startsWith('1 MM ') && row.split(' ').slice(8).join(' ') === path);
    assert(field, 'Expected a mixed tracked row');
    const literal = field.split(' ').slice(8).join(' ');
    const cost = { probes: 0 };
    const marked = allowed(cwd, literal, true, cost);
    const ms = Math.round(performance.now() - t);
    return { owner, queries: 1, bytes: 0, ms, flat: /^[\w-]+\.[a-z]+$/.test(literal), marked,
      relative: allowed(cwd, literal, false, { probes: 0 }),
      ...cost };
  } finally { close(); }
}
