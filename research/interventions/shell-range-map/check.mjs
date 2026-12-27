import assert from 'node:assert/strict';
import { complete, digest } from './history.mjs';
import { preview } from './preview.mjs';

const rows = Array.from({ length: 450 }, (_, i) => '  const item' + i + ' = catalog.lookup(' + i + ');');
const anchor = rows.slice(141, 144).join('\n');
const page = { text: rows.join('\n') + '\n', recent: [new Set([digest(rows[142])])] };
const stock = preview(page, 'stock');
const candidate = preview(page, 'repeat');
const other = { text: page.text.replaceAll('catalog.lookup', 'inventory.lookup'), recent: [] };
assert(complete(preview(other, 'stock'), other.text.split('\n').slice(0, 2).join('\n')));
assert(!complete(stock, anchor));
assert(complete(candidate, anchor));
for (const mutant of [
  anchor.replace('item142', 'item124'), anchor.replace(rows[142], ''), anchor.slice(0, -1), anchor.slice(1),
]) assert(!complete(candidate, mutant));
for (const arm of ['repeat', 'center', 'edge', 'novel']) {
  const result = preview(page, arm);
  assert(result.startsWith(stock));
  assert(Buffer.byteLength(result) <= Math.min(4096, Buffer.byteLength(stock) + 1024));
}
console.log('Anchor controls passed');
