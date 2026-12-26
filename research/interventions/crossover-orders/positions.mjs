// Exhaust all position-balanced schedules, up to row order and relabeling.
import assert from 'node:assert/strict';

function permutations(labels) {
  if (!labels.length) return [''];
  return [...labels].flatMap(c => permutations(labels.replace(c, '')).map(tail => c + tail));
}

const rows = permutations('012345');
function* squares(prefix) {
  const index = prefix.length;
  if (index === 6) {
    yield prefix;
    return;
  }
  for (const row of rows) {
    if (row[0] !== String(index)) continue;
    if (prefix.some(previous => [...row].some((v, i) => previous[i] === v))) continue;
    yield* squares([...prefix, row]);
  }
}

const designs = [];
for (const square of squares(['012345'])) {
  const directed = new Set();
  const batches = new Set();
  const middle = new Set();
  for (const row of square) {
    for (let i = 0; i < 5; i++) {
      const pair = row.slice(i, i + 2);
      directed.add(pair);
      const unordered = [...pair].sort().join('');
      if (i % 2 === 0) batches.add(unordered);
      if (i === 2) middle.add(unordered);
    }
  }
  designs.push({ square, directed: directed.size, batches: batches.size, middle: middle.size });
}
assert.equal(designs.length, 9408);
const complete = designs.filter(d => d.directed === 30);
assert.equal(complete.length, 2);
assert.ok(complete.every(d => d.batches === 9 && d.middle === 3));

const maximum = (xs, key) => Math.max(...xs.map(d => d[key]));
for (const [key, limit] of [['batches', 15], ['middle', 6]]) {
  const candidates = designs.filter(d => d[key] === limit);
  const best = maximum(candidates, 'directed');
  assert.equal(best, key === 'middle' ? 27 : 24);
  assert.equal(maximum(candidates, key === 'middle' ? 'batches' : 'middle'), key === 'middle' ? 13 : 5);
  console.log(key, candidates.length, candidates.find(d => d.directed === best));
}
console.log('All directed neighbors', complete);
