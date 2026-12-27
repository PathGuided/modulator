// Only caller-authorized tracked files enter this short-lived map. These
// fixtures have plain UTF-8 lines and stable relative paths.
const bounded = s => typeof s === 'string' && Buffer.byteLength(s) <= 8192 && !/[\0\r]/.test(s);
export function capture(head, entry) {
  const records = new Map();
  for (const [path, prior] of Object.entries(entry)) {
    if (records.size >= 8) break;
    if (!Object.hasOwn(head, path) || !bounded(prior) || !bounded(head[path])) continue;
    const lines = prior.split('\n');
    const base = head[path].split('\n');
    if (base.length !== lines.length) continue;
    const changed = lines.flatMap((s, i) => s !== base[i] ? [i] : []);
    if (changed.length !== 1) continue;
    const i = changed[0];
    if (!lines[i].trim() || !base[i].trim() || lines[i].length > 160 || base[i].length > 160) continue;
    if (base.indexOf(base[i]) !== base.lastIndexOf(base[i])) continue;
    records.set(path, { path, line: i + 1, before: lines[i], committed: base[i], count: base.length });
  }
  return (findings, current) => {
    const matches = [];
    for (const { severity, file, line } of findings) {
      const r = records.get(file);
      if (!r || r.line !== line || severity !== 'blocking' || !bounded(current[file])) continue;
      const now = current[file].split('\n');
      if (now.length !== r.count || now[line - 1] !== r.committed) continue;
      if (now.includes(r.before) || now.indexOf(r.committed) !== now.lastIndexOf(r.committed)) continue;
      matches.push({ path: r.path, line, before: r.before });
    }
    return matches.length === 1 ? matches[0] : null;
  };
}

export const describe = record => '[harness] Local line at build start ' + JSON.stringify(record);

export function historyTool(lookup) {
  return {
    declaration: {
      name: 'read_entry',
      description: 'Read a local line at build start. Only available for a blocking finding on a line restored to HEAD. Use its file path and line number.',
      parameters: { type: 'object', additionalProperties: false, required: ['path', 'line'],
        properties: { path: { type: 'string' }, line: { type: 'integer', minimum: 1 } } },
    },
    parse({ arguments: input }) {
      const record = lookup();
      if (!record || input?.path !== record.path || input.line !== record.line)
        throw Error('No matching entry at this path and line.');
      return { path: input.path, line: input.line };
    },
    async execute(id, input) {
      const record = lookup();
      if (!record || record.path !== input.path || record.line !== input.line)
        throw Error('Entry no longer applies.');
      return { content: [{ type: 'text', text: describe(record) }] };
    },
  };
}
