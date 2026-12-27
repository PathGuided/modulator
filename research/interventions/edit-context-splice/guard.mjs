// A single multi-line replacement. Map one code unit to one code unit and
// only accept an ASCII transcription of a known typographic punctuation mark.
function plain(s) {
  return s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-');
}
export function reconcile(source, { oldText, newText }, arm) {
  if (!oldText || !source.isWellFormed() || !oldText.isWellFormed() || !newText.isWellFormed()) return null;
  if (/[\r\0]/.test(source + oldText + newText) || Buffer.byteLength(source) > 1024 * 1024) return null;
  const exact = source.includes(oldText);
  if (arm === 'strict' && !exact) return null;
  const haystack = exact ? source : plain(source);
  const needle = exact ? oldText : plain(oldText);
  const at = haystack.indexOf(needle);
  if (at < 0 || at !== haystack.lastIndexOf(needle)) return null;
  const original = source.slice(at, at + needle.length);
  if (!exact && arm !== 'search') {
    const from = oldText.split('\n'), to = newText.split('\n'), lines = original.split('\n');
    const n = Math.min(from.length, to.length);
    let left = 0, right = 0;
    while (left < n && from[left] === to[left]) left++;
    while (right < n - left && from.at(-1 - right) === to.at(-1 - right)) right++;
    for (let i = 0; i < from.length; i++) {
      if (from[i] === lines[i]) continue;
      if (plain(lines[i]) !== from[i]) return null;
      if (i < left) to[i] = lines[i];
      else if (i >= from.length - right) to[to.length - (from.length - i)] = lines[i];
      else return null;
    }
    newText = to.join('\n');
  }
  if (original === newText) return null;
  return { input: { oldText: original, newText },
    expected: source.slice(0, at) + newText + source.slice(at + needle.length) };
}
