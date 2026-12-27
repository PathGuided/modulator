import assert from 'node:assert/strict';
import { trace, observe, grade } from './traces.mjs';
import { arms } from './formats.mjs';
for (const shape of ['short', 'wrapped']) {
  const h = await trace({ shape, count: 1, seed: shape === 'short' ? 71 : 72, reads: 0 });
  const [x] = h.expected;
  const [entry] = observe(h, 'progressive', 2800).attempts;
  assert.equal(grade(h.expected, [entry]).mark, 'P');
  for (const broken of [[], [entry, entry], [entry.replace(x.path, 'neighbor.json')],
    [entry.replace(x.next, x.old)], [entry.replace(x.old, x.next)],
    [entry.replace(x.label, 'different')], [entry.replaceAll(x.field, 'other')]]) {
    assert.equal(grade(h.expected, broken).mark, 'F');
  }
  for (const a of arms) {
    const row = observe(h, a, 2800);
    const verdict = grade(h.expected, row.attempts);
    if (a === 'stock') assert.equal(verdict.mark, shape === 'short' ? 'P' : 'F');
    console.log(a, shape, verdict.mark, row.chars);
  }
}
