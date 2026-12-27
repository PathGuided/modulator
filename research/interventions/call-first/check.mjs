import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { extractInterfaceCone } from './renderer.mjs';
import { previews } from './preview.mjs';
import { callers, visible } from './labels.mjs';

for (const prefix of ['a', 'z']) {
  const root = mkdtempSync(join(tmpdir(), 'calls-'));
  try {
    mkdirSync(join(root, 'src'));
    const files = [];
    const add = (file, text) => {
      const path = 'src/' + file + '.mjs';
      writeFileSync(join(root, path), text);
      files.push(path);
    };
    add('pricing', 'export function sumPrices(a) { return a.total; }');
    add('rates', 'export function overnight(a) { return a.rate; }');
    add(prefix, [
      "import { sumPrices } from './pricing.mjs';",
      "import { overnight } from './rates.mjs';",
      'const cost = sumPrices(order) + 3;',
      'const price = overnight(item);',
      'function shadow(sumPrices) { return sumPrices(1); }',
      'const example = "overnight(item)";',
    ].join('\n'));
    for (let i = 0; i < 10; i++) add('middle' + i, Array(16).fill('// Legacy name: sumPrices').join('\n'));
    const diff = files.slice(0, 2).map(p => 'diff --git a/' + p + ' b/' + p).join('\n');
    const stock = extractInterfaceCone(root, diff);
    assert.equal(stock.split('\n').length, 55);
    const { rotate } = previews(root, diff, stock);
    const labels = callers(root, files, 'src');
    assert.deepEqual(labels.map(t => t.line), [3, 4]);
    assert.equal(labels.every(t => visible(stock, t)), prefix === 'a');
    for (const t of labels) {
      assert(visible(rotate, t));
      assert(!visible(rotate, { ...t, path: 'src/other.mjs' }));
      assert(!visible(rotate, { ...t, line: 5 }));
      assert(!visible(rotate, { ...t, text: t.text + ' // moved' }));
    }
    const narrow = diff.split('\n')[0];
    const baseline = extractInterfaceCone(root, narrow);
    assert.equal(previews(root, narrow, baseline).rotate, baseline);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log('Stock 1/2. Both references, 12 mismatches, shadowing, strings and narrow guard verified.');
