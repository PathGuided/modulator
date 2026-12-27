// Map only punctuation and spacing aliases. The ellipsis expands into three
// dots. Neither end of a replacement may split that source character.
const fold = s => s.replace(/[‐‑‒–—―−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\u00a0/g, ' ').replaceAll('…', '...');

function originalOffset(source, position) {
  let i = 0;
  while (position > 0 && i < source.length) position -= source[i++] === '…' ? 3 : 1;
  return position === 0 ? i : -1;
}

export function certify(before, edits, strict) {
  if (before.length > 1024 * 1024 || edits.length > 16) return null;
  const source = before.toString();
  if (!Buffer.from(source).equals(before)) return null;
  const spans = [];
  const exact = [];
  for (const { oldText, newText } of edits) {
    if (!oldText || /[\r\n]/.test(oldText + newText) || !oldText.isWellFormed() || !newText.isWellFormed()) return null;
    const literal = source.includes(oldText);
    if (!literal && strict) return null;
    const base = literal ? source : fold(source);
    const target = literal ? oldText : fold(oldText);
    const found = base.indexOf(target);
    if (found < 0 || found !== base.lastIndexOf(target)) return null;
    const at = literal ? found : originalOffset(source, found);
    const end = literal ? found + target.length : originalOffset(source, found + target.length);
    if (at < 0 || end < 0) return null;
    exact.push({ oldText: source.slice(at, end), newText });
    spans.push({ at, end, newText });
  }
  let next = source, boundary = source.length;
  for (const { at, end, newText } of spans.sort((a, b) => b.at - a.at)) {
    if (end > boundary) return null;
    next = next.slice(0, at) + newText + next.slice(end);
    boundary = at;
  }
  return { exact, expected: Buffer.from(next) };
}
