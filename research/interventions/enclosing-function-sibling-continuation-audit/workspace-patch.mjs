import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

// F0 adds entire test directories and walkers. Keep the session's index untouched.
function newSources(cwd) {
  return git(cwd, 'ls-files', '--others', '--exclude-standard', '-z')
    .split('\0')
    .filter((path) => /\.(?:go|[cm]?js|py)$/.test(path) && lstatSync(join(cwd, path)).isFile());
}

export function changedTests(cwd) {
  const tracked = git(cwd, 'diff', '--name-only', '--diff-filter=ACMR', '-z', 'HEAD').split('\0');
  return [...tracked, ...newSources(cwd)].filter((path) =>
    /(?:^|\/)tests?\/.*\.(?:go|[cm]?js|py)$|(?:_test|\.test)\.(?:go|[cm]?js|py)$/i.test(path),
  );
}

export function workspacePatch(cwd) {
  let patch = git(cwd, 'diff', 'HEAD');
  for (const path of newSources(cwd)) {
    const source = readFileSync(join(cwd, path), 'utf8');
    if (!source) continue;
    const lines = source.replace(/\n$/, '').split('\n');
    patch += `diff --git a/${path} b/${path}\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n`;
    patch += lines.map((line) => '+' + line + '\n').join('');
  }
  return patch;
}
