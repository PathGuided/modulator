// Snapshot-scoped handles. The model can only reference values it has already seen.
export function fields(files) {
  return Object.entries(files).flatMap(([file, obj]) =>
    Object.entries(obj).map(([key, value]) => ({ file, key, value })));
}

export function prompt({ request, files }, tool) {
  const table = fields(files).map(({ file, key, value }, i) =>
    JSON.stringify([i + 1, file, key, value])).join('\n');
  return [{ role: 'user', content: [
    request,
    'These JSON documents are shown as rows [field number, file, key, string value]. Field numbers start at 1 and are unique in this snapshot.',
    table,
    'Submit all edits as a JSON array of pairs [destination field number, new value]. ' + tool,
    'Edit each destination at most once. Preserve everything else. Return just the array without Markdown.',
  ].join('\n\n') }];
}

// All reads use the original snapshot, even when the source is also a destination.
// Reject the whole patch on a malformed action, duplicate or unknown handle.
export function apply(files, raw, allowReference) {
  let edits;
  try { edits = JSON.parse(raw); } catch { return null; }
  const rows = fields(files);
  const valid = n => Number.isInteger(n) && n >= 1 && n <= rows.length;
  if (!Array.isArray(edits) || edits.length > rows.length) return null;
  const used = new Set();
  const result = structuredClone(files);
  for (const edit of edits) {
    if (!Array.isArray(edit) || edit.length !== 2) return null;
    const [id, source] = edit;
    if (!valid(id) || used.has(id)) return null;
    used.add(id);
    const { file, key } = rows[id - 1];
    if (typeof source === 'string') result[file][key] = source;
    else if (allowReference && valid(source)) result[file][key] = rows[source - 1].value;
    else return null;
  }
  return result;
}
