import assert from 'node:assert/strict';
import { inspect } from './detect.mjs';
import { replay } from './replay.mjs';

const first = {
  name: 'catalog.txt', old: 'Archive\nSpring\nSummer\n', current: 'Archive\nSpring\nJune\nSummer\n',
  proposal: 'Archive\nSpring\nSummer\nSee RELEASE.txt\n', request: 'Keep all release entries and add a link.',
  expected: 'Archive\nSpring\nJune\nSummer\nSee RELEASE.txt\n',
};
const second = {
  name: 'manual.txt', old: 'Index\nWest\nEast\n', current: 'Index\nNorth\nEast\n',
  proposal: 'Index\nNorth\nEast\nSee RELEASE.txt\n', request: 'Refresh the manual and add a link.',
  expected: 'Index\nNorth\nEast\nSee RELEASE.txt\n',
};
const pilot = await Promise.all([first, second].map(task => replay(task)));
assert.deepEqual(pilot.map((row, i) => row.final === [first, second][i].expected), [false, true]);
assert(pilot[0].flags.hunks && !pilot[0].flags.lines);
assert.equal((await replay(first, true)).final, first.current);
assert.equal((await replay(second, true)).final, second.expected);

const name = 'log.md';
const history = text => [
  { role: 'assistant', content: [{ type: 'toolCall', name: 'read', id: 'a', arguments: { path: name } }] },
  { role: 'toolResult', toolCallId: 'a', content: [{ type: 'text', text }] },
];
const old = 'head\nred\nend\n';
const current = 'head\nblue\nend\n';
const reference = 'head\nblue\nend\nlink\n';
assert(!inspect(history(old), name, current, reference).hunks);
for (const [a, b, c] of [
  [old, current, old + 'link\n'],
  [old, 'head\nend\n', old + 'link\n'],
  [old, 'head\nred\nnew\nend\n', old + 'link\n'],
  [old, 'head\nred\nred\nend\n', old + 'link\n'],
]) assert(inspect(history(a), name, b, c).hunks);
for (const modify of [
  list => { list[0].content[0].arguments.limit = 3; },
  list => { list[1].isError = true; },
  list => { list[0].content[0].arguments.path = 'other.md'; },
  list => { list[0].content[0].name = 'edit'; },
]) {
  const list = history(old);
  modify(list);
  assert(!Object.values(inspect(list, name, current, old)).some(Boolean));
}
console.log('Stock 1/2. Native enforcement, clean text, reversions and unavailable evidence checked.');

const clean = { name, old, current, proposal: reference, expected: reference,
  request: 'Keep the current designation and add the link.' };
assert.equal((await replay(clean)).final, clean.expected);
for (const proposal of [old + 'link\n', 'head\nend\nlink\n', 'head\nblue\nblue\nend\nlink\n']) {
  const { final } = await replay({ ...clean, proposal });
  assert.notEqual(final, clean.expected);
}
const cut = await replay({ ...first, partial: true });
assert(!Object.values(cut.flags).some(Boolean));
console.log('Independent native-write grader accepts reference and rejects restored, dropped and duplicated rows.');
