import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export async function temporary(fn) {
  const cwd = mkdtempSync(join(tmpdir(), 'stream-check-'));
  try { return await fn(cwd); } finally { rmSync(cwd, { recursive: true, force: true }); }
}

// Each zone has 10 parcel weights. One edit can change rates for several zones.
// The fixture oracle is separate from the workspace and the stream collector.
export function report(cwd, count, faults) {
  const write = (path, text) => writeFileSync(join(cwd, path), text);
  write('rates.mjs', 'export const rates = ' + JSON.stringify(Array.from({ length: count }, (_, z) =>
    100 + z + (faults.includes(z) ? 17 : 0))));
  write('quote.mjs', "import { rates } from './rates.mjs'; export const quote = (z, w) => rates[z] * w;");
  write('matrix.test.mjs', `
    import { test } from 'node:test';
    import assert from 'node:assert/strict';
    import { quote } from './quote.mjs';
    for (let zone = 0; zone < ${count}; zone++) for (let weight = 1; weight <= 10; weight++) {
      test('parcel zone ' + zone + ' weight ' + weight + ' cents', () => {
        assert.equal(quote(zone, weight), (100 + zone) * weight);
      });
    }
  `);
  let text, status = 0;
  try {
    text = execFileSync(process.execPath, ['--test', '--test-reporter=tap', 'matrix.test.mjs'],
      { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  } catch (err) {
    assert.equal(err.status, 1);
    status = err.status;
    text = err.stdout;
  }
  assert.equal(status, faults.length ? 1 : 0);
  assert(text.includes('# tests ' + count * 10 + '\n'));
  assert(text.includes('# fail ' + faults.length * 10 + '\n'));
  // Native timings and path lengths move stream boundaries. The separate
  // sensitivity replay fixes both nuisance variables after native execution.
  if (!process.argv.includes('--native')) {
    // TAP can resolve a symlinked temp directory (e.g. /var to /private/var).
    const label = '/tmp/matrix-project';
    text = text.replaceAll(realpathSync(cwd), label).replaceAll(cwd, label)
      .replace(/(duration_ms:? )[\d.]+/g, (_, prefix) => prefix + '0.100000');
  }
  const evidence = faults.map(z => Array.from({ length: 10 }, (_, i) => [
    'parcel zone ' + z + ' weight ' + (i + 1) + ' cents',
    'expected: ' + (100 + z) * (i + 1),
    'actual: ' + (117 + z) * (i + 1),
  ]));
  assert(recovered(text, evidence.flat().map(item => [item])), 'Expected all ten failures per faulty zone');
  write('report.txt', text);
  return { text, evidence };
}

// At least one complete failing case per faulty zone, not a name alone.
// Match both values within that same TAP block.
export function recovered(text, evidence) {
  const cases = new Map();
  for (const block of text.split(/^not ok \d+ - /m).slice(1)) {
    const name = block.slice(0, block.indexOf('\n'));
    cases.set(name, block.split(/\n(?:# Subtest:|\[\d+ characters omitted)/, 1)[0]);
  }
  return evidence.every(zone => zone.some(([name, expected, actual]) => {
    const block = cases.get(name);
    return block?.includes('\n  ' + expected + '\n') && block.includes('\n  ' + actual + '\n');
  }));
}
