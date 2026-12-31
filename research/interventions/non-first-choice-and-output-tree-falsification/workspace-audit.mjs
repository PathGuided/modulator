import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectChoiceAndOutputFalsification, parseUnifiedPatch, TEST_PATH_RE } from './prototype/choice-and-output-falsification.mjs';

// The starting tests and tests added during a session can both be untracked.
// Read the current suite without changing the participant's Git index.
export function auditWorkspace(cwd) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  const prodFiles = parseUnifiedPatch(git('diff', 'HEAD')).filter(file => !file.isTest);
  const testFiles = [];
  for (const path of git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0')) {
    if (!TEST_PATH_RE.test(path) || !/\.(?:py|m?js|cjs|go)$/i.test(path)) continue;
    const full = join(cwd, path);
    if (!lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
    testFiles.push({ path, added: readFileSync(full, 'utf8') });
  }
  return detectChoiceAndOutputFalsification({ cwd, prodFiles, testFiles });
}
