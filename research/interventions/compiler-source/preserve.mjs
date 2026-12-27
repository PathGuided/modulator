export const arms = ['stock','spare','next','gutter'];
const command = /^(?:cc|gcc|clang) [\w .,/+=:-]+?(?= (?:-c|-fsyntax-only) )/;
const marker = /^\[(?:flags \d+|same flags \d+|source L\d+)\]/m;
const fits = rows => rows.length <= 120 && Buffer.byteLength(rows.join('\n')) <= 8192;

// Fold only byte-identical options before the compilation mode. Keep the
// full suffix including filenames, distinct flags and output arguments.
function fold(lines) {
  const seen = new Map();
  const out = [...lines];
  let key = 0;
  for (const [i,line] of lines.entries()) {
    const prefix = command.exec(line)?.[0];
    if (!prefix || prefix.length < 96 || line.endsWith('…')) continue;
    if (!seen.has(prefix)) {
      seen.set(prefix,{ first:i });
      continue;
    }
    const entry = seen.get(prefix);
    if (!entry.id) {
      entry.id = ++key;
      out[entry.first] = '[flags '+key+'] '+lines[entry.first];
    }
    out[i] = '[same flags '+entry.id+']'+line.slice(prefix.length);
  }
  return out;
}

export function preserve(raw,{ route,visible },arm) {
  if (arm === 'stock' || route !== 'compact' || marker.test(raw)) return visible;
  const lines = visible.split('\n');
  const source = raw.split(/\r?\n/);
  const additions = new Map();
  for (const [i,line] of lines.entries()) {
    const match = /^\[L(\d+)\] (\S+:(\d+):\d+: (?:fatal )?error: .+)$/.exec(line);
    if (!match) continue;
    const at = Number(match[1]);
    const next = source[at];
    if (source[at-1] !== match[2] || !next || next.length > 256 || lines.includes(next)) continue;
    if (arm !== 'next') {
      const number = /^\s*(\d+)\s+\|\s+\S/.exec(next)?.[1];
      if (number !== match[3] || !/^\s*\|\s*[~ ]*\^/.test(source[at+1] ?? '')) continue;
    }
    additions.set(i,'[source L'+(at+1)+'] '+next);
  }
  if (!additions.size) return visible;
  const insert = rows => rows.flatMap((s,i) => additions.has(i) ? [s,additions.get(i)] : [s]);
  const spare = insert(lines);
  if (fits(spare)) return spare.join('\n');
  if (arm === 'spare') return visible;
  const folded = insert(fold(lines));
  return fits(folded) ? folded.join('\n') : visible;
}
