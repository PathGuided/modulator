// Instrument the trusted, checked-in collector. No sampled source is loaded
// as code and the production renderer remains unchanged.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { extractInterfaceCone } from '../../../src/harness/second-look.mjs';

const target = new URL('../../../src/harness/second-look.mjs', import.meta.url);
const url = target.href + '?locality';
const original = readFileSync(target, 'utf8');
const patch = (s, from, to) => {
  assert.equal(s.split(from).length, 2);
  return s.replace(from, () => to);
};
let variant = patch(original, 'function collectConeFiles(cwd) {',
  'export function collectConeFiles(cwd, rank, stats) {');
variant = patch(variant, 'const dir = queue.shift();', `
    if (rank) {
      if (stats.visits >= 800) break;
      queue.sort((a, b) => rank(relative(root, b).split(sep)) - rank(relative(root, a).split(sep)));
    }
    stats.visits++;
    const dir = queue.shift();`);
variant = patch(variant, 'const allFiles = collectConeFiles(cwd);', 'const allFiles = cwd;');
const hook = registerHooks({
  load(id, context, next) {
    if (id !== url) return next(id, context);
    return { format: 'module', shortCircuit: true, source: variant };
  },
});
const instrument = await import(url);
hook.deregister();

export function scan(root, producer) {
  const dirs = producer.split('/').slice(0, -1);
  function rank(parts) {
    let n = 0;
    while (n < dirs.length && parts[n] === dirs[n]) n++;
    return n;
  }
  const base = { visits: 0 }, local = { visits: 0 };
  const stock = instrument.collectConeFiles(root, null, base);
  const nearby = instrument.collectConeFiles(root, rank, local);
  const included = stock.some(row => row.rel === producer);
  const anchor = nearby.find(row => row.rel === producer);
  const fallback = !included && stock.length === 400 && anchor;
  const pin = fallback ? [...stock.slice(0, 399), anchor] : stock;
  const rescue = fallback ? nearby : stock;
  const diff = 'diff --git a/' + producer + ' b/' + producer + '\n';
  const result = { base: base.visits, extra: included || stock.length < 400 ? 0 : local.visits, included };
  for (const [key, files] of Object.entries({ stock, pin, nearby, rescue })) {
    assert(files.length <= 400);
    const text = instrument.extractInterfaceCone(files, diff);
    assert(text.split('\n').length <= 55);
    result[key] = text;
  }
  assert.equal(result.stock, extractInterfaceCone(root, diff));
  return result;
}
