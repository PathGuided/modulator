import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const revision = '7e347144575b042e329f09a3d14110197f6d293a';
export const editable = ['args.go', 'command.go'];
export const sourceFiles = [...editable, 'args_test.go', 'command_test.go', 'cobra.go', 'flag_groups.go'];
export const read = (cwd, name) => readFileSync(join(cwd, name), 'utf8');

export function workspace(root, changes = []) {
  const cwd = mkdtempSync(join(root, 'module-'));
  assert(process.env.DEV_GO);
  const input = execFileSync('git', ['archive', revision], { cwd: process.env.DEV_GO, maxBuffer: 16 << 20 });
  execFileSync('tar', ['-xf', '-'], { cwd, input });
  for (const [file, from, to] of changes) {
    assert(editable.includes(file));
    const base = read(cwd, file);
    assert.equal(base.split(from).length, 2);
    writeFileSync(join(cwd, file), base.replace(from, () => to));
  }
  return cwd;
}

// Only for a trusted fixture before the model submits any changes.
export function testReport(cwd, selected) {
  const tests = ['args_test.go', 'command_test.go'].flatMap(file =>
    Array.from(read(cwd, file).matchAll(/^func (Test\w+)\(t \*testing\.T\)/gm), m => m[1]));
  assert.equal(tests.length, 183);
  const names = selected ?? tests;
  assert(names.length && names.every(n => tests.includes(n)));
  const { status, stdout, stderr } = spawnSync('go', ['test', '-mod=readonly', '-json', '-count=1',
    '-timeout=0', '-run', '^(' + names.join('|') + ')$', '.'], { cwd, encoding: 'utf8', maxBuffer: 4 << 20,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
      GOWORK: 'off', GOMAXPROCS: '2', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' } });
  assert.equal(stderr, '');
  assert.equal(status, 1);
  assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(stdout));
  const records = stdout.trimEnd().split('\n').map(JSON.parse);
  const ran = new Set(records.filter(r => r.Action === 'run').map(r => r.Test));
  assert(names.every(n => ran.has(n)));
  const failures = records.filter(r => r.Test && r.Action === 'fail');
  assert(failures.length);
  return { stdout, records, failures };
}

// Validate every hunk before writing. The caller always uses a fresh, disposable
// copy. Candidate files never enter a directory used by testReport.
export function submit(cwd, edits) {
  if (!Array.isArray(edits) || !edits.length || edits.length > 8 ||
      edits.some(e => !editable.includes(e?.file) || typeof e.text !== 'string' ||
        !Number.isSafeInteger(e.start) || !Number.isSafeInteger(e.end) ||
        e.start < 1 || e.end < e.start || e.end - e.start > 39 ||
        e.text.length > 2048 || /[\0\r]|\/\/\s*(?:go:|line\b|\+build)|\/\*line\b|\b(?:import|package)\b|\bfunc\s+init\s*\(|\bos\s*\.\s*Exit|test2json|=== RUN|--- PASS/.test(e.text))) return false;
  const patches = new Map();
  for (const file of editable) {
    const before = read(cwd, file);
    const lines = before.split('\n');
    const prefix = before.slice(0, before.indexOf('\n)\n') + 3);
    assert(prefix.includes('import ('));
    let next = lines.length;
    for (const { start, end, text } of edits.filter(e => e.file === file).sort((a, b) => b.start - a.start)) {
      if (end >= next || start < prefix.split('\n').length) return false;
      lines.splice(start - 1, end - start + 1, ...(text ? [text.replace(/\n$/, '')] : []));
      next = start;
    }
    const after = lines.join('\n');
    if (!after.startsWith(prefix)) return false;
    if (after !== before) patches.set(file, after);
  }
  for (const [name, body] of patches) writeFileSync(join(cwd, name), body);
  return patches.size > 0;
}
