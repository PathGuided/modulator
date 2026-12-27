// Narrow support: Go JSON, one invocation and one package in the root.
// A partial stream, repeated name, missing status or subtest is insufficient.
export function receipt(command, text, success, revision) {
  if (!/^go test -json -count=1 -run '[\w|^$()]+' \.$/.test(command) ||
      text.length > 65536 || !revision) return null;
  let rows;
  try { rows = text.trimEnd().split('\n').map(JSON.parse); } catch { return null; }
  const pkg = rows[0]?.Package;
  if (!pkg || rows[0].Action !== 'start' || rows.at(-1).Test ||
      rows.at(-1).Action !== (success ? 'pass' : 'fail')) return null;
  const seen = new Map();
  for (const item of rows) {
    if (item?.Package !== pkg) return null;
    if (!item.Test || item.Action === 'output') continue;
    const name = item.Test;
    if (!/^Test\w+$/.test(name)) return null;
    if (item.Action === 'run' ? seen.has(name) :
      !['pass', 'skip', 'fail'].includes(item.Action) || seen.get(name) !== 'run') return null;
    seen.set(name, item.Action);
  }
  const names = action => [...seen.keys()].filter(n => seen.get(n) === action);
  const failed = names('fail'), passed = names('pass');
  if (names('run').length || success !== !failed.length || !passed.length && !failed.length) return null;
  return { command, revision, pkg, passed, failed };
}

export function decide(runs, git, refused) {
  const result = { stock: refused, repeat: refused, seen: refused, current: refused };
  const [first, ...later] = runs;
  if (refused || !first?.failed.length || first.revision === git?.diff_sha256 || later.some(r => !r || r.pkg !== first.pkg || r.failed.length) ||
      !git?.diff_sha256 || later.at(-1)?.revision !== git.diff_sha256) return result;
  const now = later.filter(r => r.revision === git.diff_sha256);
  const missing = rows => first.failed.filter(n => !rows.some(r => r.passed.includes(n)));
  result.repeat = !now.some(r => r.command === first.command);
  result.seen = missing(later).length > 0;
  const changed = [...git.changed_files, ...git.untracked_files];
  const names = missing(now);
  result.current = !changed.some(p => p.endsWith('_test.go')) && names.length > 0;
  return result;
}

export function correct(raised, remaining) {
  return raised === (remaining > 0);
}
