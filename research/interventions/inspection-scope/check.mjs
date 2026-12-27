import assert from 'node:assert/strict';
import { inspect } from './paths.mjs';
import { classify, note } from './notes.mjs';

const pathTruth = [true, true, false, false];
const samples = [
  ['pilot.txt', 'plain'], ['pilot/lib/route.txt', 'plain'],
  ['fork/api/route.txt', 'repo'], ['private/token.txt', 'pointer'],
];
const labels = samples.map(([path, kind], i) => inspect([path, kind, pathTruth[i]]));
assert.deepEqual(labels.map(r => r.marked), pathTruth);
assert.equal(labels.slice(0, 2).filter(r => r.flat).length, 1);
const reads = [await note([true, 'read'], true), await note([false, 'read change'], true)];
assert.deepEqual(reads.map(r => r.stock), [true, true]);
assert.deepEqual(reads.map(r => r.full), [true, false]);

// Follow Git ownership, even when treating every regular path as safe or
// treating every subdirectory as foreign would be convenient.
assert.equal(labels.filter(r => r.relative === r.owner).length, 2);
for (const mutations of [
  labels.map(r => r.flat), labels.map(r => r.relative), labels.map((r, i) => r.marked || i === 3),
]) assert.notDeepEqual(mutations, pathTruth);

const path = 'pilot.txt', body = 'release\npilot';
const correct = { name: 'read', input: { path }, body };
const match = view => classify([view], path, Buffer.from(body)).either;
assert(match(correct));
for (const mutant of [
  { ...correct, body: 'release' }, { ...correct, body: 'release\nold' },
  { ...correct, input: { path: 'other/pilot.txt' } },
  { name: 'bash', input: { command: 'cat other/pilot.txt' }, body },
]) assert(!match(mutant));
console.log('Calibration passed. Relative paths alone classified 2/4. Stock credited both note histories.');
