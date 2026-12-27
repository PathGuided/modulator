import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const tip = '68ef288fc13843e7b615260672bb75bf0db007e4';
const git = (...args) => execFileSync('git', args, {
  cwd: new URL('../../../', import.meta.url), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
});
const typo = text => text.replace(/[–—]/g, '-').replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
const hazard = line => /[–—’‘“”]/.test(line);

// No native tool observations enter source selection. Each hunk is the entire
// file change, including all intervening lines, plus up to eight neighbors.
export function make(before, after, path) {
  if (!before || !after || before === after || /[\r\0]/.test(before + after)) return;
  if (!before.endsWith('\n') || !after.endsWith('\n')) return;
  const a = before.split('\n'), b = after.split('\n');
  let l = 0, r = 0;
  while (l < Math.min(a.length, b.length) && a[l] === b[l]) l++;
  while (r < Math.min(a.length, b.length) - l && a.at(-1 - r) === b.at(-1 - r)) r++;
  const prefix = a.slice(Math.max(0, l - 8), l), suffix = a.slice(a.length - r, a.length - Math.max(1, r - 8));
  const context = [...prefix, ...suffix];
  const from = a.slice(l, a.length - r), to = b.slice(l, b.length - r);
  const surround = (changed, alter) => [
    ...prefix.map(alter), ...changed, ...suffix.map(alter),
  ].join('\n');
  const raw = str => str;
  const oldText = surround(from, raw), newText = surround(to, raw);
  if (!oldText.includes('\n') || !newText.includes('\n') || oldText.length + newText.length > 8000) return;
  if (before.split(oldText).length !== 2 || before.replace(oldText, () => newText) !== after) return;
  return { before, after, path, hazard: context.some(hazard),
    literal: { oldText, newText }, copied: { oldText: surround(from, typo), newText: surround(to, typo) } };
}

function select() {
  const roots = ['src', 'test', 'docs', 'README.md', 'packs'];
  const commits = git('log', '--first-parent', '-240', '--format=%H', tip, '--', ...roots).trim().split('\n');
  const groups = [];
  const used = new Set();
  for (const commit of commits) {
    const names = git('diff', '--no-renames', '--diff-filter=M', '--name-only', commit + '^', commit, '--', ...roots)
      .trim().split('\n').filter(p => /\.(mjs|md|json)$/.test(p));
    if (names.length < 2) continue;
    const files = [];
    for (const name of names) {
      const before = git('show', commit + '^:' + name), after = git('show', commit + ':' + name);
      if (Math.max(before.length, after.length) > 256 * 1024) continue;
      const file = make(before, after, name);
      if (file) files.push(file);
    }
    const target = files.find(f => f.hazard && !used.has(f.path));
    const other = files.find(f => f !== target);
    if (target && other) {
      groups.push({ commit, target, other });
      used.add(target.path);
    }
  }
  return groups;
}

export function histories() {
  const rows = JSON.parse(readFileSync(new URL('./pairs.json', import.meta.url)));
  return rows.map(([commit, target, other]) => {
    const load = path => make(git('show', commit + '^:' + path), git('show', commit + ':' + path), path);
    const pair = { commit, target: load(target), other: load(other) };
    assert(pair.target.hazard && pair.other);
    return pair;
  });
}
if (import.meta.main) console.log(JSON.stringify(select().map(g => [g.commit, g.target.path, g.other.path]), null, 2));
