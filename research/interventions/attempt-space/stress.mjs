import assert from 'node:assert/strict';
import { trace, observe, grade } from './traces.mjs';
import { arms } from './formats.mjs';

// Post-registration sensitivity to available room. Reuse each input across
// windows. Count distinct failures of monotonicity instead of pooling histories.
for (const [i, shape] of ['short', 'wrapped', 'two', 'long'].entries()) {
  const t = await trace({ shape, count: 3, reads: 1, seed: 40 + i });
  const previous = {};
  let loss, briefLoss, dip;
  for (let window = 1250; window <= 3600; window += 10) {
    const grades = {};
    let slices;
    for (const arm of arms) {
      const r = observe(t, arm, window);
      slices ??= r.slices;
      assert.deepEqual(slices, r.slices);
      grades[arm] = grade(t.expected, r.attempts);
    }
    const current = grades.progressive;
    if (grades.brief.latest && !current.latest) loss ??= window;
    if (grades.stock.latest && !grades.brief.latest) briefLoss ??= window;
    if (current.complete < previous.complete) dip ??= window;
    previous.complete = current.complete;
  }
  console.log({ shape, loss, briefLoss, dip });
}
