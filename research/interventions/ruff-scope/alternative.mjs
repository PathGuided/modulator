// Exploratory. A caller that owns an inspection can select the complete
// non-writing flag pair from the start, without predicting write mode.
import assert from 'node:assert/strict';
import { cases } from './cases.mjs';
import { executables, probe, versions } from './probe.mjs';

for (const [i, path] of executables().entries()) {
  const clean = probe(path, cases.ancestor, 'def deliver(order):\n    return order\n');
  assert(clean.mode && !clean.wrote && clean.exit === 0 && !clean.codes.length);
  const misses = [];
  let count = 0;
  for (const [name, spec] of Object.entries(cases)) {
    const opts = spec.options ?? ['--no-fix'];
    if (!opts.includes('--no-fix')) continue;
    count++;
    const options = [...new Set([...opts, '--no-fix-only'])];
    const r = probe(path, { ...spec, options });
    if (!r.inspection) misses.push(name);
  }
  console.log(versions[i], 'clean unchanged, inspection flags', count - misses.length, '/', count, misses);
}
