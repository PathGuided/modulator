// Work backward only through the current uninterrupted span of measured checks.
// An unknown shell command may have changed files ignored by Git.
export function history(events) {
  const results = new Map();
  let revision;
  for (const e of [...events].reverse()) {
    if (e.type !== 'tool_result' || e.role !== 'build') continue;
    if (e.tool === 'read') continue;
    if (e.tool !== 'bash' || e.observations?.test_runs?.length !== 1) break;
    const [run] = e.observations.test_runs;
    const key = run.command;
    if (!key || key !== e.command || key.length > 150 || /[\r\n]/.test(key) ||
        !run.revision_sha256 || typeof run.passed !== 'boolean' || run.passed === Boolean(e.is_error)) break;
    revision ??= run.revision_sha256;
    if (revision !== run.revision_sha256) break;
    if (!results.has(key)) {
      if (results.size >= 6) break;
      results.set(key, []);
    }
    const row = results.get(key);
    if (row.length < 8) row.unshift(run.passed);
  }
  return results;
}

export function note(events, arm) {
  const seen = history(events);
  if (arm === 'stock' || seen.size < 2 || ![...seen.values()].some(v => v.length > 1)) return '';
  const lines = ['[harness] Recent checks at the same observed revision (latest at right, up to eight each).'];
  for (const [command, series] of seen) {
    const visible = arm === 'last' ? series.slice(-1) : series;
    const streak = series.length - 1 - series.lastIndexOf(false);
    lines.push(JSON.stringify(command) + '  ' + visible.map(ok => ok ? 'pass' : 'fail').join(' ') +
      (arm === 'last' ? '' : '  (consecutive passes shown: ' + streak + ')'));
  }
  return lines.join('\n');
}
