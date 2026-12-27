// Post hoc scope check only. Read objects in existing bare clones as text.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { explicit } from './note.mjs';
import { baseline, updated } from '../linker-evidence/resolvers.mjs';

for (const [name, rev, entry] of [
  ['fastify', '683453c4734ec0e15e11de66d1ce659a232a9776', 'fastify.js'],
  ['undici', '1c13124331979e1f251e0cf05026863b556a8784', 'index.js']
]) {
  const git = (...args) => execFileSync('git', args, { cwd: join(process.argv[2], name), encoding: 'utf8' });
  assert.equal(git('rev-parse', '--is-bare-repository').trim(), 'true');
  const files = git('ls-tree', '-r', '--name-only', rev, '--', 'lib', entry).split('\n').filter(p => p.endsWith('.js'));
  let patterns = 0, eligible = 0, before = 0, after = 0;
  for (const path of files) {
    const src = git('cat-file', 'blob', rev + ':' + path);
    const assignment = /^module\.exports\s*=\s*[\w$]+[ \t]*;?$/m.exec(src);
    if (!assignment) continue;
    const names = [...src.slice(assignment.index).matchAll(/^module\.exports\.([\w$]+)\s*=(?!=)/gm)].map(m => m[1]);
    if (!names.length) continue;
    patterns++;
    if (names.some(n => explicit(src, [n]))) eligible++;
    if (names.every(n => baseline.inspectCjsExports(src).staticNamed.has(n))) before++;
    if (names.every(n => updated.inspectCjsExports(src).staticNamed.has(n))) after++;
  }
  console.log(name, { files: files.length, patterns, eligible, before, after });
}
