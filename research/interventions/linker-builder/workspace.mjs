import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { note } from './note.mjs';

function binding(statement) {
  const parts = statement.match(/^\s*import\s*\{\s*([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?\s*,?\s*\}\s*from\s*(['"])([.][\w./-]+)\3\s*;?\s*$/);
  return parts && [parts[1], parts[2] || parts[1], parts[4]].join(':');
}

function put(files, file, line, statement) {
  const lines = files[file].split('\n');
  lines[line - 1] = statement;
  files[file] = lines.join('\n');
}

// Accept only the original one-named-binding contract. Model text stays
// in memory, never written to disk, imported or executed.
export function grade({ files, reference }, edits) {
  const patched = { ...files };
  const changed = new Set();
  if (!Array.isArray(edits) || !edits.length || edits.length > 12) return 'invalid edits';
  for (const edit of edits) {
    const { file, line, text } = edit ?? {};
    if (typeof file !== 'string' || !Object.hasOwn(files, file) || !file.startsWith('src/') ||
        !Number.isSafeInteger(line) || typeof text !== 'string' || text.length > 512 ||
        /[\r\n]/.test(text.trim()) || !binding(text)) return 'invalid edits';
    const key = file + ':' + line;
    if (changed.has(key) || !binding((files[file].split('\n')[line - 1] || ''))) return 'invalid location';
    changed.add(key);
    put(patched, file, line, text.trim());
  }
  let missing = false;
  for (const [file, source] of Object.entries(reference)) {
    const want = source.split('\n'), got = patched[file].split('\n');
    for (const [i, line] of want.entries()) {
      if (!binding(line) || binding(line) === binding(got[i])) continue;
      if (files[file].split('\n')[i] === line) return 'changed working binding';
      missing = true;
    }
  }
  return missing ? 'unrepaired binding' : 'pass';
}

export function fixture({ reference, faults }, compare) {
  const files = { ...reference };
  const fixes = faults.map(([file, line, statement]) => {
    const text = files[file].split('\n')[line - 1];
    assert(binding(text) && binding(statement));
    put(files, file, line, statement);
    return { file, line, text };
  });
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'node-repair-')));
  try {
    mkdirSync(join(cwd, 'src'));
    const execute = contents => {
      for (const [path, value] of Object.entries(contents)) writeFileSync(join(cwd, path), value + '\n');
      const result = spawnSync(process.execPath, ['test.mjs'], { cwd, env: { HOME: cwd }, encoding: 'utf8' });
      if (result.error) throw result.error;
      return result;
    };
    assert.equal(execute(reference).status, 0);
    const shell = execute(files);
    assert.equal(shell.status, 1);
    assert.match(shell.stderr, /ERR_MODULE_NOT_FOUND|SyntaxError: The requested module/);
    const stock = note(cwd, shell.stderr, 'stock'), guarded = note(cwd, shell.stderr, 'guarded');
    assert.notEqual(stock, guarded);
    compare?.(cwd, shell.stderr, guarded);
    return { files, reference, fixes, stock, guarded, stderr: shell.stderr.replaceAll(cwd, '/work') };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
