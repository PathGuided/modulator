import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectPartialLoadWriteSetAudit, parseUnifiedPatch, TEST_PATH_RE } from './prototype/partial-load-write-set-audit.mjs';

// New tests are untracked at first green. Include them without changing the
// index, and use complete test bodies when a tracked diff has only a few lines.
export function auditWorkspace(cwd) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const files = parseUnifiedPatch(git('diff', 'HEAD'));
  const paths = new Set(files.filter(f => f.isTest).map(f => f.path));
  for (const path of git('ls-files', '--others', '--exclude-standard', '-z').split('\0')) {
    if (TEST_PATH_RE.test(path)) paths.add(path);
  }
  const testFiles = [];
  for (const path of paths) {
    if (!/\.(?:go|py|m?js|cjs|tsx?|java|rs|test)$/i.test(path)) continue;
    const file = join(cwd, path);
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
      testFiles.push({ path, added: readFileSync(file, 'utf8') });
    }
  }
  return detectPartialLoadWriteSetAudit({ cwd, prodFiles: files.filter(f => !f.isTest), testFiles });
}
