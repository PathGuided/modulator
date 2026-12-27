// Exploratory cost of loading the compiler and comparing changed sources.
// Exclude I/O, behavioral probes, projection rendering and compaction.
import { histories } from './histories.mjs';

const start = performance.now();
const { eligibility } = await import('./policy.mjs');
console.log('Policy and compiler import (ms)', Math.round(performance.now() - start));
const work = histories.filter(h => ['notes', 'class-note', 'transitive', 'independent'].includes(h.id));
function sample(h) {
  const start = performance.now();
  eligibility({ complete: true, source: h.before, block: 'same' }, h.after, () => 'same');
  return performance.now() - start;
}
work.forEach(sample);
const values = Array.from({ length: 100 }, (_, i) => sample(work[i % work.length])).sort((a, b) => a - b);
console.log('Warm pair p50 and p95 (ms)', values[49].toFixed(2), values[94].toFixed(2));
