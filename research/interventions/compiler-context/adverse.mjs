// Unscored tests after the panel. Where does the compiler place an error
// for a wrapped initializer? Would a correct primitive type prove the value?
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { compilers, inspectProject, predict, versions } from './context.mjs';
import { project } from './projects.mjs';

for (const [index, compiler] of (await compilers()).entries()) {
  for (const suppress of [false, true]) {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'wrapped-')));
    try {
      const { files, edits } = project({ prefix: suppress ? '// @ts-ignore\n' : '' });
      const edit = edits[1];
      edit.text = edit.text.replace('= 75;', '=\n  75;');
      edit.line++;
      edit.pos = edit.text.indexOf('75');
      for (const e of edits) files[e.file] = e.text;
      for (const [path, value] of Object.entries(files)) {
        mkdirSync(dirname(join(cwd, path)), { recursive: true });
        writeFileSync(join(cwd, path), value);
      }
      const predicted = predict(false, inspectProject(compiler, cwd, edits)).stable;
      assert.equal(predicted, true);
      for (const replacement of ['75', '"offline"', 'false', '-10']) {
        writeFileSync(join(cwd, edit.file), edit.text.replace('75', replacement));
        const run = spawnSync(compiler.bin, ['--noEmit', '--pretty', 'false'], { cwd, encoding: 'utf8' });
        if (run.error) throw run.error;
        const diagnostic = !suppress && ['"offline"', 'false'].includes(replacement);
        assert.equal(run.status, diagnostic ? 2 : 0, run.stdout);
        if (diagnostic) {
          assert(run.stdout.startsWith(edit.file + '(' + (edit.line - 1) + ','));
          assert.match(run.stdout, /error TS2322:/);
        }
        console.log(versions[index], suppress ? 'suppressed' : 'plain', replacement, run.status);
      }
    } finally { rmSync(cwd, { recursive: true, force: true }); }
  }
}
