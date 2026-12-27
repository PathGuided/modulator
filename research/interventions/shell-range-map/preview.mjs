import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';
import { digest, distinctive } from './history.mjs';

const bytes = Buffer.byteLength;
export function preview({ text, recent }, arm) {
  const base = storeAndReference({ text, tool: 'bash', exit_code: 0 }).text;
  const budget = Math.min(1024, 4096 - bytes(base));
  if (arm === 'stock' || budget <= 0) return base;
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  const visible = new Set(base.split('\n'));
  const candidates = lines.flatMap((line, i) => {
    if (!distinctive(line) || visible.has(line)) return [];
    const hash = digest(line);
    const seen = recent.filter(page => page.has(hash)).length;
    return [{ i, seen }];
  });
  if (!candidates.length) return base;
  const center = Math.floor(lines.length / 2);
  const middle = (a, b) => Math.abs(a.i - center) - Math.abs(b.i - center);
  const options = {
    repeat: (a, b) => b.seen - a.seen || middle(a, b),
    novel: (a, b) => a.seen - b.seen || middle(a, b),
    center: middle,
    edge: (a, b) => -middle(a, b),
  };
  const { i } = candidates.sort(options[arm])[0];
  const chunk = (a, b) => '\n[Additional lines ' + (a + 1) + '-' + (b + 1) + ']\n' + lines.slice(a, b + 1).join('\n');
  let left = i, right = i;
  if (bytes(chunk(i, i)) > budget) return base;
  while (true) {
    const before = left, after = right;
    if (left && bytes(chunk(left - 1, right)) <= budget) left--;
    if (right + 1 < lines.length && bytes(chunk(left, right + 1)) <= budget) right++;
    if (before === left && after === right) return base + chunk(left, right);
  }
}
