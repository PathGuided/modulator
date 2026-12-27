export const arms = ['stock', 'fill', 'windows', 'hits', 'layered'];
const heading = '\n[Additional rows by output line]';

// Breadth-first bisection to spread a short budget over a long list.
function spread(list) {
  const order = [], ranges = [[0, list.length]];
  for (const [lo, hi] of ranges) {
    if (lo >= hi) continue;
    const mid = Math.floor((lo + hi) / 2);
    order.push(list[mid]);
    ranges.push([lo, mid], [mid + 1, hi]);
  }
  return order;
}

export function present({ command, raw, failed }, { route, visible }, arm) {
  if (arm === 'stock' || route !== 'compact' || failed ||
      !/^(?:git )?grep\s/.test(command) || !/\s-\w*n\w*\b/.test(command) ||
      !/\s-[ABC]\s*\d/.test(command) || /[\r\u2028\u2029\x00-\x08\x0b-\x1f]/.test(raw)) return visible;
  const rows = raw.replace(/\n$/, '').split('\n');
  const match = /^(?:[\w./-]+\.\w+:)?\d+:/;
  const context = /^(?:[\w./-]+\.\w+-)?\d+-/;
  if (!rows.some(s => context.test(s)) ||
      !rows.every(s => s === '--' || match.test(s) || context.test(s))) return visible;
  const shown = new Set(visible.split('\n').map(s => s.replace(/^\[L\d+\] /, '')));
  const missing = rows.flatMap((s, i) => s !== '--' && !shown.has(s) ? [i] : []);
  const hits = spread(missing.filter(i => match.test(rows[i])));
  if (!hits.length) return visible;
  const neighbors = i => [i - 1, i + 1].filter(j => missing.includes(j) && context.test(rows[j]));
  const order = {
    fill: spread(missing),
    windows: hits.flatMap(i => [i, ...neighbors(i)]),
    hits,
    layered: [...hits, ...hits.flatMap(neighbors)],
  }[arm];

  const room = Math.min(16, 3 * hits.length, 119 - visible.split('\n').length);
  let bytes = Math.min(1536, 8192 - Buffer.byteLength(visible)) - Buffer.byteLength(heading);
  const extra = [];
  for (const i of new Set(order)) {
    if (extra.length >= room) break;
    const text = '\n[L' + (i + 1) + '] ' + rows[i];
    if (Buffer.byteLength(text) > bytes) continue;
    bytes -= Buffer.byteLength(text);
    extra.push({ i, text });
  }
  return !extra.length ? visible :
    visible + heading + extra.sort((a, b) => a.i - b.i).map(x => x.text).join('');
}
