// Outside the frozen panel. Test where a line scanner loses source context.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBash } from '../../../src/harness/bash.mjs';
import { binaries, probe, versions } from './probe.mjs';
import { project } from './projects.mjs';
import { listedPaths } from './predict.mjs';

for (const [i, bin] of binaries().entries()) {
  for (const [kind, change] of Object.entries({
    license: { header: '/*\n * Internal pricing rules\n */\n// @ts-nocheck\n' },
    wrapped: { before: '/* Temporary exemption\n @ts-ignore */\n' },
    quoted: { before: '// See @ts-ignore in guidelines.\n' },
  })) {
    const r = probe(bin, project(change), false);
    console.log(versions[i], kind, r.reference, r.lines, r.challenge);
    assert.deepEqual(r.reference, [kind === 'quoted', true]);
    assert.equal(r.lines, true);
    assert.equal(r.challenge, kind !== 'license');
  }
}

// Harness transport stress test, independent of classification and timing.
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'ts-output-')));
try {
  const files = Array.from({ length: 1600 }, (_, n) => 'generated-workspace-configuration-record-' + n + '.ts');
  for (const file of files) writeFileSync(join(cwd, file), 'export const value = 1;\n');
  const compilerOptions = { target: 'es2022', types: [], lib: ['es5'], skipLibCheck: true };
  writeFileSync(join(cwd, 'tsconfig.json'), JSON.stringify({ compilerOptions, files }));
  for (const [i, bin] of binaries().entries()) {
    const args = ['--noEmit', '--listFiles', '--pretty', 'false'];
    const raw = execFileSync(bin, args, { cwd, encoding: 'utf8' });
    assert(!bin.includes("'"));
    const run = await runBash({ command: "'" + bin + "' " + args.join(' '), cwd, timeoutS: 120 });
    assert.equal(run.exitCode, 0);
    assert(run.truncated);
    const original = listedPaths(cwd, raw);
    const captured = listedPaths(cwd, run.text);
    assert(files.every(file => original.has(file)));
    assert(!captured.has(files[800]));
    console.log(versions[i], 'file count', files.length, 'retained', files.filter(p => captured.has(p)).length);
  }
} finally { rmSync(cwd, { recursive: true, force: true }); }
