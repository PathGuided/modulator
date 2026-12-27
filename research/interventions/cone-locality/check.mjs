import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scan } from './scan.mjs';
import { callers, visible } from './oracle.mjs';

for (const deep of [false, true]) {
  const root = mkdtempSync(join(tmpdir(), 'callers-'));
  try {
    const files = [];
    function add(path, text) {
      files.push(path);
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    for (let i = 0; i < 403; i++) add('noise/x' + i + '.mjs', 'export default 0;');
    const dir = deep ? 'src/lib/' : 'api/';
    const producer = dir + 'rate.mjs', path = dir + 'invoice.mjs';
    add(producer, 'export function rate(n) { return n * 2; }');
    add(path, ["import {rate} from './rate.mjs';", 'function shadow(rate) { return rate(0); }',
      'const note = "rate(2)";', 'const x = rate(3);'].join('\n'));
    const [target, ...others] = callers(root, files, dir.split('/')[0]);
    assert.deepEqual(others, []);
    assert.deepEqual(target, { producer, path, line: 4, text: 'const x = rate(3);' });
    const report = scan(root, producer);
    assert.equal(visible(report.stock, target), !deep);
    assert(visible(report.rescue, target));
    assert(!visible(report.rescue, { ...target, path: 'copy.mjs' }));
    assert(!visible(report.rescue, { ...target, line: 2 }));
    assert(!visible(report.rescue, { ...target, text: 'const x = rate(4);' }));
  } finally { rmSync(root, { recursive: true, force: true }); }
}
console.log('Stock 1/2. Both references, shadowing, strings and six mismatches verified.');
