import assert from 'node:assert/strict';

// Give the unlabelled shipped cue the most favorable association, the first
// failed call. Every line must match its final position in the actual file.
export function grade(text, first, { final, pending }) {
  const hits = new Set(), files = new Set();
  let path = first, stale = false, resolved = false, lines = 0;
  for (const row of text.split('\n> ').slice(1)) {
    if (row.startsWith('File ')) {
      path = JSON.parse(row.slice(5));
      assert(Object.hasOwn(final, path));
      continue;
    }
    if (/^(Lines \d+-\d+,|The whole file )/.test(row)) continue;
    const match = row.match(/^(\d+): (.*)$/u);
    assert(match, row);
    const number = Number(match[1]);
    lines++;
    files.add(path);
    if (!pending.has(path)) resolved = true;
    if (final[path].split('\n')[number - 1] !== match[2]) stale = true;
    else if (pending.get(path) === number) hits.add(path);
  }
  const mark = !stale && !resolved && hits.size === pending.size ? 'P' : 'F';
  return { mark, stale, resolved, hits: hits.size, need: pending.size, files: files.size, lines,
    bytes: Buffer.byteLength(text) };
}
