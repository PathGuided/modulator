import assert from 'node:assert/strict';
import { trial, grade, preview } from './histories.mjs';
import { arms, policies } from './previews.mjs';

for (const [i, kind] of ['exact', 'wrapped'].entries()) {
  const h = await trial(kind, -2 + i);
  const reference = preview(h, 'window');
  assert.equal(grade(h, reference), 'P');
  assert.equal(grade(h, preview(h, 'stock')), i ? 'F' : 'P');
  const [value] = reference;
  for (const bad of [[], [value, value], [value.replace(h.old, h.next)],
    [value.replace(h.next, h.old)], [value.replace('rates.json', 'other.json')],
    [value.replace('overnight', 'morning')]]) assert.equal(grade(h, bad), 'F');
  assert.equal(grade({ ...h, passing: true }, reference), 'F');
  console.log(kind, 'reference and mutants OK');
}
for (const arm of arms) {
  for (const c of ['😀', ' ', '\r\n', 'x']) {
    const oldText = c.repeat(80) + 'old';
    const edits = Array(3).fill({ oldText, newText: oldText + ' end' });
    const formatted = policies[arm].show({ edits });
    assert(formatted.isWellFormed() && !formatted.includes('\n'));
    assert(formatted.length <= 120 + ' (- `` -> + ``)'.length);
  }
}
