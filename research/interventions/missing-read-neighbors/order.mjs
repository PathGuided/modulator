// Only reorder the existing bounded set. Keep raw directory observations intact.
export function neighbors(entries, target, parent, arm) {
  if (arm === 'signal') return entries.slice(0, 40);
  const part = target.slice(parent === '.' ? 0 : parent.length + 1).split('/')[0];
  if (arm === 'alphabetical') {
    const at = entries.findIndex(s => s >= part);
    const start = Math.max(0, Math.min(entries.length - 6, (at < 0 ? entries.length : at) - 3));
    return entries.slice(start, start + 6);
  }
  function distance(name) {
    const a = part.slice(0, 128), b = name.replace(/\/$/, '').slice(0, 128);
    let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (const [i, x] of a.split('').entries()) {
      const row = [i + 1];
      for (let j = 0; j < b.length; j++) {
        row.push(Math.min(previous[j + 1] + 1, row[j] + 1, previous[j] + Number(x !== b[j])));
      }
      previous = row;
    }
    return previous[b.length];
  }
  return entries.map(name => ({ name, delta: distance(name) }))
    .sort((a, b) => a.delta - b.delta).slice(0, 6).map(row => row.name);
}
