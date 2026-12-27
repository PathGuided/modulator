import { compactOutput } from '../../../src/transforms/compact-output.mjs';

export const limits = { max_lines: 120, max_bytes: 8192 };
const diagnostic = /^(.+?\.tsx?)\(\d+,\d+\): error TS2339: Property '([\w$]+)' does not exist on type '([\w$]+)'\.$/;
export function preview(text, arm, params = limits) {
  const stock = compactOutput({ text, is_error: true, exit_code: 2 }, params).text;
  if (arm === 'stock' || !stock.includes('downstream TS2339 diagnostics')) return stock;
  const omitted = new Set(Array.from(stock.matchAll(/\[cascade-collapsed: \+\d+ downstream TS2339 diagnostics for '([\w$]+)'/g), m => m[1]));
  const seen = new Map();
  for (const line of stock.split('\n')) {
    const m = diagnostic.exec(line.replace(/^\[L\d+\] /, ''));
    if (m && omitted.has(m[2])) seen.set(m[2], new Set([...(seen.get(m[2]) || []), m[3]]));
  }
  const more = [], spread = [], files = new Set();
  for (const [index, line] of text.split('\n').entries()) {
    const m = diagnostic.exec(line);
    if (!m || !seen.has(m[2])) continue;
    const rendered = '[L' + (index + 1) + '] ' + line;
    if (stock.includes(rendered)) continue;
    if (!files.has(m[1])) spread.push(rendered);
    files.add(m[1]);
    if (!seen.get(m[2]).has(m[3])) more.push(rendered);
    seen.get(m[2]).add(m[3]);
    if (arm !== 'even' && more.length >= 3 && spread.length >= 3) break;
  }
  const label = '\n[Examples from the collapsed group]\n';
  for (let n = Math.min(more.length, 3); n > 0; n--) {
    const extra = arm === 'even'
      ? Array.from({ length: n }, (_, i) => spread[Math.round((spread.length - 1) * (i + 1) / n)])
      : arm === 'spread' ? spread : more;
    if (extra.length < n) continue;
    const result = stock + label + extra.slice(0, n).join('\n');
    if (result.split('\n').length <= params.max_lines && Buffer.byteLength(result) <= params.max_bytes) return result;
  }
  return stock;
}
