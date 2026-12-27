import { execFileSync } from 'node:child_process';

export function intervals(patch) {
  return [...patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)].slice(0, 8).map(([, line, size]) => {
    const count = Number(size ?? 1);
    return count === 0 ? 'deletion after ' + line : count === 1 ? line : line + '-' + (Number(line) + count - 1);
  });
}

export function snapshot(cwd, messages) {
  const good = new Set(messages.filter(m => m.role === 'toolResult' && !m.isError).map(m => m.toolCallId));
  const paths = new Set();
  for (const m of messages) {
    if (m.role !== 'assistant') continue;
    for (const call of m.content) {
      if (call.type !== 'toolCall' || call.name !== 'read' || !good.has(call.id)) continue;
      const path = call.arguments?.path;
      if (typeof path === 'string' && /^(?:[\w-]+\/)*[\w.-]+$/.test(path) &&
          !['.', '..'].includes(path) && path.length <= 140) paths.add(path);
    }
  }
  const changed = [];
  for (const path of [...paths].slice(-8)) {
    try {
      const patch = execFileSync('git', ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv',
        '--no-color', '-U0', 'HEAD', '--', path], { cwd, encoding: 'utf8', maxBuffer: 65536, stdio: 'pipe' });
      const spans = intervals(patch);
      if (spans.length) changed.push({ path, spans });
    } catch { /* A partial or unreadable patch supplies no context. */ }
  }
  return changed;
}

export function notice(rows, arm) {
  if (!rows.length || arm === 'stock') return '';
  return '[harness] Changes already present before this continuation (relative to HEAD, selected paths only):\n' +
    rows.map(({ path, spans }) => path + (arm === 'lines' ? ' (lines at resume: ' + spans.join(', ') + ')' : '')).join('\n');
}
