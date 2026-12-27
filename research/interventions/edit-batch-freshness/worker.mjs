import assert from 'node:assert/strict';
import { replay } from './replay.mjs';
import { calibration, trials } from './cases.mjs';
import { grade } from './grade.mjs';
import { offer } from './offer.mjs';

const check = process.argv[2] === 'check';
const results = {};
for (const [task, seq] of Object.entries(check ? calibration : trials)) {
  results[task] = await replay(seq, (context, truth) => {
    const first = context.failed[0].input.path;
    const score = text => grade(text, first, truth);
    const rows = {};
    for (const arm of ['stock', 'split', 'invalidate', 'refresh']) {
      const text = offer(context, arm);
      rows[arm] = score(text);
      assert(rows[arm].bytes <= rows.stock.bytes);
      if (check && task === 'concurrent' && arm === 'refresh') {
        const [a, b] = truth.pending.keys();
        const line = truth.pending.get(a);
        const expected = line + ': ' + truth.final[a].split('\n')[line - 1];
        assert(text.includes(expected));
        assert.equal(score(text).mark, 'P');
        const mutants = [
          text.replace(expected, expected + ' // outdated'),
          text.replace(expected, (line + 1) + expected.slice(String(line).length)),
          text.replace(JSON.stringify(a), JSON.stringify(b)),
          text.slice(0, text.indexOf('\n> File ' + JSON.stringify(b))),
        ];
        for (const variant of mutants) assert.equal(score(variant).mark, 'F');
      }
    }
    return rows;
  });
}
if (check) {
  // Post-study challenge. A repair is followed by an unrelated edit one line away.
  await replay('aA+', (context, truth) => {
    const classify = arm => grade(offer(context, arm), context.failed[0].input.path, truth);
    assert.equal(truth.pending.size, 0);
    assert.equal(classify('invalidate').mark, 'P');
    assert.equal(classify('refresh').resolved, true);
    assert.equal(classify('refresh').mark, 'F');
  });
}
console.log(JSON.stringify(results));
