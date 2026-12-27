import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deliver } from '../compiler-source/adapter.mjs';
import { rootsOf, wordOf } from './cases.mjs';
import { fixture, git } from './fixture.mjs';
import { compare, locations } from './grade.mjs';
import { saturated } from './signal.mjs';

// Closed grammar from the authored fixtures. No shell command comes from a transcript or a tool result.
function shell(cwd, word, roots, limit, textOnly = false) {
  const command = 'grep ' + (textOnly ? '-IR' : '-R') + ' "' + word + '" -n ' + roots.join(' ') + ' | head -' + limit;
  const result = spawnSync('/bin/bash', ['-c', command + '; echo "${PIPESTATUS[@]}" >&2'], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stderr, /^(0|1|141) 0\n$/);
  const [grep, head] = result.stderr.trim().split(' ').map(Number);
  return { command, raw: result.stdout, grep, head, rows: locations(result.stdout) };
}

function tracked(cwd, word, roots) {
  const result = spawnSync('git', ['grep', '--threads=1', '--no-color', '--no-textconv', '-n', '-I', '-F', '-e', word, '--', ...roots],
    { cwd, encoding: 'utf8', maxBuffer: 65536 });
  assert([0, 1].includes(result.status), result.stderr);
  return { rows: locations(result.stdout), status: result.status };
}

// Only for these private, static Git fixtures. A live implementation would also
// need a host-authorized file inventory and race-safe opens in a changing checkout.
function bounded(cwd, word, roots) {
  const paths = git(cwd, 'ls-files', '-z', '--', ...roots).split('\0').filter(Boolean);
  const rows = [];
  let bytes = 0, reads = 0;
  if (paths.length > 64) return { limited: true, rows, bytes, reads };
  for (const path of paths) {
    const file = join(cwd, path);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) continue;
    if (stat.size + bytes > 32768) return { limited: true, rows, bytes, reads };
    const contents = readFileSync(file);
    reads++;
    bytes += contents.length;
    if (contents.includes(0)) continue;
    for (const [i, line] of contents.toString('utf8').split('\n').entries()) {
      if (line.includes(word)) rows.push(path + ':' + (i + 1));
      if (rows.length === 6) return { limited: true, rows, bytes, reads };
    }
  }
  return { limited: false, rows, bytes, reads };
}

export async function probe(lib, spec) {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'binary-search-')));
  try {
    const expected = fixture(cwd, lib, spec);
    const roots = rootsOf(spec), word = wordOf(spec);
    const first = shell(cwd, word, roots, 6);
    assert.equal(first.grep, 0);
    const { visible, route } = await deliver(first.raw, false, first.command);
    assert.equal(route, 'raw');
    const enabled = saturated(first.command, first.raw, first.head);
    const extra = enabled ? {
      wider: shell(cwd, word, roots, 24), text: shell(cwd, word, roots, 6, true),
      git: tracked(cwd, word, roots), bounded: bounded(cwd, word, roots),
    } : {};
    const binary = first.raw.split('\n').filter(row => row.startsWith('Binary file ')).length;
    const scores = compare(first.raw, visible, expected, enabled, extra);
    return { enabled, binary, initial: first.rows, expected,
      ...(enabled && {
        exits: { wider: extra.wider.grep, text: extra.text.grep, git: extra.git.status },
        scan: { limited: extra.bounded.limited, bytes: extra.bounded.bytes, reads: extra.bounded.reads },
      }), scores };
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}
