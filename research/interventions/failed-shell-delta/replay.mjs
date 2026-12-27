import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { names, observe, report } from './detect.mjs';

const git = (...args) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' });
const fixedTime = 1650000000;
export const calibration = [['cde82ee1','prefix'],['d6cbb86d','early']];

export function grade(answer, expected) {
  if (new Set(answer).size !== answer.length) return 'F';
  return answer.length === expected.length && answer.every(path => expected.includes(path)) ? 'P' : 'F';
}

// The oracle compares the full fixture inventory against independent before
// copies. The detector sees only the command and the checkout at each moment.
export function replay(files, command, before, mutate, failed = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'delta-'));
  try {
    git('init', '-q', cwd);
    for (const [file, body] of Object.entries(files)) {
      assert.match(file, /^(src|test)\/[a-zA-Z0-9_./-]+$/);
      assert.ok(!file.includes('..'));
      mkdirSync(join(cwd, dirname(file)), { recursive: true });
      writeFileSync(join(cwd, file), body);
    }
    git('-C', cwd, 'add', '.');
    const path = name => {
      assert.ok(Object.hasOwn(files, name));
      return join(cwd, name);
    };
    before(path);
    const raw = Object.keys(files).map(file => [file, readFileSync(path(file))]);
    const candidates = names(command);
    const a = observe(cwd, candidates);
    mutate(path);
    const b = observe(cwd, candidates);
    const reports = report(command, a, b, failed);
    const changed = raw.filter(([file, prior]) => !prior.equals(readFileSync(path(file)))).map(([file]) => file);
    return { reports, expected: failed ? changed : [] };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function history([ref, kind]) {
  assert.match(ref, /^[a-f0-9]{8}$/);
  const paths = git('diff','--name-only','--diff-filter=M',ref + '^',ref,'--',':(top)src',':(top)test')
    .trim().split('\n').filter(path => path.endsWith('.mjs')).slice(0,3);
  assert.ok(paths.length >= 2);
  const initial = Object.fromEntries(paths.map(path => [path, git('show',ref + '^:' + path)]));
  const [first, second] = paths;
  // These inert excerpts model only the path operands. Never
  // evaluate them. Replay byte transitions using only trusted filesystem calls.
  const command = ['python3 - <<\'PY\'', 'from pathlib import Path',
    ...paths.map((file,i) => i === 0 && kind === 'alias'
      ? 'p = Path(target); p.write_text(updated)'
      : 'p = Path(' + JSON.stringify(file) + '); p.write_text(updated)'), 'PY'].join('\n');
  if (kind === 'same-size') assert.equal(Buffer.byteLength(initial[first]), Buffer.byteLength(git('show',ref + ':' + first)));
  const dirty = ['dirty','dirty-all','noop','restore','dirty-early'].includes(kind);
  return replay(initial, command, path => {
    if (dirty) appendFileSync(path(first),'\n');
    if (['dirty-all','dirty-early'].includes(kind)) appendFileSync(path(second),'\n');
    for (const file of paths) utimesSync(path(file),fixedTime,fixedTime);
  }, path => {
    const write = file => writeFileSync(path(file), git('show',ref + ':' + file));
    if (kind === 'early' || kind === 'dirty-early') return;
    if (kind === 'noop') {
      writeFileSync(path(first), readFileSync(path(first)));
      return;
    }
    if (kind === 'restore') {
      writeFileSync(path(first), initial[first]);
      return;
    }
    write(first);
    if (kind === 'two') {
      assert.ok(paths.length >= 3);
      write(second);
    }
    if (kind === 'rewrite') writeFileSync(path(second), initial[second]);
    if (kind === 'success') write(second);
  }, kind !== 'success');
}
