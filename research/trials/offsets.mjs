// Measure a second intervention's savings with the first one already active.
// Primary arms are the original and the complete combination, respectively.
import {score} from './paired.mjs';

export function measureOffsets(plan, log, first, second) {
  const [base, both] = plan.primary;
  const arms = [base, first, second, both];
  if (new Set(arms).size !== 4 || !arms.every(a => Object.hasOwn(plan.arms, a))) {
    throw new Error('Expected distinct baseline, two single changes and combination');
  }
  const card = score(plan, log);
  const offsets = {};
  for (const model of plan.models) {
    const totals = {};
    for (const arm of arms) {
      const {marks, usd, elapsedMs} = card.scores.find(s => s.model === model && s.arm === arm);
      const rows = log.outcomes.filter(r => r.model === model && r.arm === arm);
      let input = 0, output = 0;
      for (const {call} of rows) {
        if (![call?.input, call?.output].every(n => Number.isSafeInteger(n) && n >= 0)) {
          throw new Error('Missing or invalid token counts');
        }
        input += call.input;
        output += call.output;
      }
      // Output already includes any reasoning tokens.
      totals[arm] = {input, output, tokens: input + output, usd,
        ...(elapsedMs === undefined ? {} : {elapsedMs}), passes: marks.split('P').length - 1};
    }
    const delta = (to, from) => Object.fromEntries(Object.keys(totals[base]).map(k => [k, totals[to][k] - totals[from][k]]));
    offsets[model] = {
      totals, firstChange: delta(first, base), secondChange: delta(second, base),
      secondGivenFirst: delta(both, first), net: delta(both, base),
    };
  }
  return {...card, offsets};
}
