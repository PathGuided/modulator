// The grader receives neither the run map nor the caller's environment.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const cwd = resolve(process.argv[2], 'grading');
mkdirSync(cwd);
try {
  const args = [process.execPath, join(import.meta.dirname, 'grade.mjs')];
  if (process.platform === 'darwin') args.unshift('/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny network*)');
  const result = execFileSync(args[0], args.slice(1), {
    cwd, env: { PATH: process.env.PATH, GIT_CEILING_DIRECTORIES: cwd },
    input: process.argv[3] ? readFileSync(process.argv[3]) : '"qualify"', timeout: 125000,
  });
  process.stdout.write(result);
} finally {
  rmSync(cwd, {recursive:true, force:true});
}
