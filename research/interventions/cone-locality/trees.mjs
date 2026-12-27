import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { callers } from './oracle.mjs';
import { isTestFilePath } from '../../../src/habit-guards.mjs';

export const trees = {
  modulator: ['75f4e6993913d646b95b7c9f59b4268ddbfafc63', 'src'],
  vitest: ['6dcac14e55bd7143081a03f0d3fedf1c67d515e3', 'packages'],
  prettier: ['021c034ef15a1e82e58c300de127ba00a1f60565', 'src'],
};
const hash = s => createHash('sha256').update(s).digest('hex');
const order = (a, b) => hash(JSON.stringify(a)).localeCompare(hash(JSON.stringify(b)));

export function sample(project, run) {
  const [revision, scope] = trees[project];
  const cwd = project === 'modulator' ? import.meta.dirname : join(process.env.REPOS, project);
  return snapshot(cwd, revision, (root, files) => {
    const all = callers(root, files.map(f => f.path), scope);
    const chosen = new Map();
    for (const row of all.sort(order)) if (!chosen.has(row.producer)) chosen.set(row.producer, row);
    const targets = [...chosen.keys()].filter(p => p !== 'src/adapters/pi/observations.mjs').sort(order).slice(0, 60).map(p => chosen.get(p));
    const meta = { files: files.length, calls: all.length, producers: chosen.size,
      sample: targets.length, digest: hash(JSON.stringify(targets)) };
    return run(root, targets, meta);
  });
}

export function snapshot(cwd, revision, run) {
  const git = (args, input) => execFileSync('git', args, { cwd, input, maxBuffer: 128 * 1024 * 1024 });
  const files = [];
  for (const item of git(['ls-tree', '-rlz', '--full-tree', revision]).toString().split('\0')) {
    const m = /^100(?:644|755) blob ([0-9a-f]+) +([0-9]+)\t([^\n\r\t\\]+)$/.exec(item);
    if (!m) continue;
    const [, id, length, path] = m;
    if (Number(length) > 262144 || !/\.(?:[cm]?[jt]sx?|exs?|py|go|rs)$/i.test(path) || isTestFilePath(path)) continue;
    if (path.split('/').some(s => !s || s.startsWith('.') || /^(node_modules|_build|deps|dist|build|target|coverage|vendor|venv)$/.test(s))) continue;
    files.push({ id, path, length: Number(length) });
  }
  const root = mkdtempSync(join(tmpdir(), 'review-'));
  try {
    const data = git(['cat-file', '--batch'], files.map(f => f.id).join('\n') + '\n');
    let at = 0;
    for (const { id, path, length } of files) {
      const end = data.indexOf(10, at);
      assert.equal(data.toString('utf8', at, end), id + ' blob ' + length);
      const to = join(root, path);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, data.subarray(end + 1, end + 1 + length), { flag: 'wx' });
      at = end + 2 + length;
    }
    assert.equal(data.length, at);
    return run(root, files);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

if (import.meta.main) {
  for (const name of Object.keys(trees)) sample(name, (_, targets, meta) => console.log(name, meta));
}
