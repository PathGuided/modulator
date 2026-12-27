import { execFileSync } from 'node:child_process';
const git = (cwd, ...args) => execFileSync('git', ['--literal-pathspecs', ...args],
  { cwd, stdio: 'pipe', encoding: 'utf8', maxBuffer: 65536 });
const diff = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '-U0'];

function changed(cwd, head, path) {
  const patch = git(cwd, ...diff, head, '--', path);
  if (patch === '') return new Set();
  // Abstain when the comparison moves lines or no longer describes a regular text modification.
  if (!/^index [0-9a-f]+\.\.[0-9a-f]+ 100(?:644|755)$/m.test(patch)) return null;
  const lines = new Set();
  for (const [, a, n, b, m] of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    if (a !== b || Number(n ?? 1) !== Number(m ?? 1)) return null;
    for (let i = 0; i < Number(m ?? 1); i++) lines.add(Number(b) + i);
  }
  return lines.size ? lines : null;
}

export function capture(cwd) {
  try {
    const head = git(cwd, 'rev-parse', 'HEAD').trim();
    const paths = git(cwd, ...diff, '--name-only', '--diff-filter=M', '-z', head, '--').split('\0')
      .filter(path => /^(?:[\w-]+\/)*[\w-][\w.-]{0,119}$/.test(path)).slice(0, 8);
    const rows = paths.map(path => ({ path, lines: changed(cwd, head, path) })).filter(r => r.lines?.size === 1);
    return { head, rows };
  } catch { return null; }
}

export function receipt(cwd, start) {
  if (!start?.rows.length) return '';
  try {
    if (start.head !== git(cwd, 'rev-parse', 'HEAD').trim()) return '';
    const returned = [];
    for (const { path, lines } of start.rows) {
      const after = changed(cwd, start.head, path);
      if (!after) continue;
      for (const line of lines) if (!after.has(line)) returned.push(path + ':' + line);
    }
    return returned.length ?
      '[harness] These lines differed from HEAD at build entry and match HEAD now. Selected tracked files only.\n' +
        returned.join('\n') : '';
  } catch { return ''; }
}
