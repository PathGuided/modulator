import { createHash } from 'node:crypto';
export const arms = ['stock', 'warn', 'literal', 'offset', 'heading', 'whole', 'page'];
const hash = value => createHash('sha256').update(value).digest('hex');
const lines = value => value.split(/\r?\n/);
const extract = (raw, start, end) => lines(raw).slice(start - 1, end).join('\n');
export function index(pointer) {
  const header = /^\[output stored outside checkout at (.+) \(lines=\d+, bytes=(\d+), sha256=(\w{12})/.exec(pointer);
  if (!header || !pointer.includes('[Landmark TOC')) return;
  const pages = [];
  for (const [, start, end] of pointer.matchAll(/^  L(\d+)\.\.L(\d+) \| /gm)) {
    if (+start > 0 && +end >= +start) pages.push([+start, +end]);
  }
  return { path: header[1], bytes: +header[2], short: header[3], pages };
}

// Prospective host metadata. Never authorize a filesystem operation from it.
export function receipt(input, pointer, raw) {
  const parsed = index(pointer);
  if (!parsed || hash(raw).slice(0, 12) !== parsed.short || parsed.pages.length > 14) return;
  const pages = [];
  for (const [start, end] of parsed.pages) {
    if (end > (input.limit ?? 2000) || end > 2000 || end - start > 199) continue;
    const page = extract(raw, start, end);
    if (Buffer.byteLength(page) > 8192 || /\[\d+ more lines in file\./.test(page)) continue;
    pages.push([start, end, hash(page)]);
  }
  return { key: hash(JSON.stringify([input, pointer])), pages };
}

export function advise(arm, { input, pointer, resumed, current, saved, range }) {
  const parsed = index(pointer);
  const [start, end] = range;
  if (!parsed?.pages.some(([a, b]) => a === start && b === end)) return null;
  const limit = end - start + 1;
  if (!resumed || arm === 'stock') return { path: parsed.path, offset: start, limit };
  if (arm === 'warn') return null;
  const path = input.path;
  const offset = (arm === 'literal' ? 1 : input.offset ?? 1) + start - 1;
  if (arm === 'literal' || arm === 'offset') return { path, offset, limit };
  if (!current) return null;
  if (arm === 'whole' && (Buffer.byteLength(current) !== parsed.bytes ||
      hash(current).slice(0, 12) !== parsed.short)) return null;
  if (arm === 'heading') {
    const pattern = new RegExp('^  L0*' + start + '\\.\\.L0*' + end + ' \\| (.+)$', 'm');
    const label = pattern.exec(pointer)?.[1];
    if (!label || label !== lines(current)[start - 1]) return null;
  }
  if (arm === 'page') {
    if (!saved || saved.key !== hash(JSON.stringify([input, pointer]))) return null;
    const row = saved.pages.find(([a, b]) => a === start && b === end);
    if (!row || hash(extract(current, start, end)) !== row[2]) return null;
  }
  return { path, offset, limit };
}
