import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { wordOf } from './cases.mjs';

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 65536 });

// Twelve distinct client objects share one header. Compile only these fixed inputs.
// Their original declarations are outside the searched roots. Never link or run them.
export function library(word) {
  assert(['resolve_event', 'read_count', 'read_floor'].includes(word));
  const dir = mkdtempSync(join(tmpdir(), 'binary-clients-'));
  const close = () => rmSync(dir, { recursive: true, force: true });
  try {
    writeFileSync(join(dir, 'common.h'), 'extern int ' + word + '(int);\n#define FORWARD(x) ' + word + '(x)\n');
    const names = Array.from({ length: 12 }, (_, i) => 'client' + i);
    for (const name of names) {
      writeFileSync(join(dir, name + '.c'), '#include "common.h"\nint ' + name + '(int x) { return FORWARD(x); }\n');
    }
    execFileSync('cc', ['-c', ...names.map(s => s + '.c')], { cwd: dir });
    return { dir, names, close, word };
  } catch (err) {
    close();
    throw err;
  }
}

export function fixture(cwd, lib, spec) {
  const word = wordOf(spec);
  assert.equal(word, lib.word);
  const write = (path, data) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), data);
  };
  for (const dir of ['runtime', 'include']) mkdirSync(join(cwd, dir));
  git(cwd, 'init', '-q');
  write('.gitignore', '*.o\nprivate.env\n');
  copyFileSync(join(lib.dir, 'common.h'), join(cwd, 'common.h'));
  write('include/version.h', '#define API_VERSION 2\n');
  for (const name of lib.names) copyFileSync(join(lib.dir, name + '.c'), join(cwd, 'runtime', name + '.c'));
  for (const name of lib.names.slice(0, spec.objects ?? 12)) {
    copyFileSync(join(lib.dir, name + '.o'), join(cwd, 'runtime', name + '.o'));
  }
  const expected = [];
  function target(path) {
    write(path, (spec.oversized ? '/*' + 'a'.repeat(40000) + '*/' : '// public interface') +
      '\nextern int ' + word + '(int);\n');
    if (!spec.objectsOnly) expected.push(path + ':2');
  }
  if (spec.first) target('front/' + spec.first);
  if (spec.many) for (let i = 0; i < 70; i++) write('include/u' + i + '.h', '#pragma once\n');
  if (spec.extra === 'private') write('include/private.env', 'PRIVATE_FIXTURE=' + word + '\n');
  if (spec.extra === 'link') {
    write('private.env', 'PRIVATE_FIXTURE=' + word + '\n');
    symlinkSync('../private.env', join(cwd, 'include/shortcut.h'));
  }
  if (spec.added) git(cwd, 'add', '.');
  for (const file of spec.files) target('include/' + file);
  if (!spec.added) git(cwd, 'add', '.');
  return expected;
}
