import assert from 'node:assert/strict';
import { arms } from './page.mjs';
import { grade, replay } from './replay.mjs';
const current = await replay({ id: 'sample', same: true });
const resumed = await replay({ id: 'purchase', offset: 111 });
const marks = arms.map((_, i) => current.decisions[i].mark + resumed.decisions[i].mark);
assert.equal(marks[0], 'PF');
assert.equal(marks.at(-1), 'PP');
const result = text => ({ content: [{ text }] });
const expected = ['city', 'cost'];
assert.equal(grade({}, result('city\ncost'), expected, true), 'P');
assert.equal(grade(null, null, expected, false), 'P');
for (const [request, reply, available] of [
  [{}, result('city\nfee'), true], [{}, result('city'), true], [null, null, true],
  [{}, result('city\ncost'), false], [{}, { ...result('city\ncost'), isError: true }, true],
]) assert.equal(grade(request, reply, expected, available), 'F');
console.log('Two calibrated builds and five rejected mutants', marks);
