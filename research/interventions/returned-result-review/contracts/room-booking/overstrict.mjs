// reference.mjs with two seeded defects in validity rules: it takes the upper limit of rule 1.3 as exclusive, and it counts Friday as part of the weekend in rule 1.9.
import evaluate from './reference.mjs';

const refuse = (code) => ({"valid":false,"errors":[code]});

export default function overstrict(input) {
  if ([...String(input?.title ?? '')].length >= 40) return refuse('E_TITLE');
  if (typeof input?.start === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(input.start) && new Date(input.start.slice(0, 10) + 'T00:00:00Z').getUTCDay() === 5) return refuse('E_WEEKEND');
  return evaluate(input);
}
