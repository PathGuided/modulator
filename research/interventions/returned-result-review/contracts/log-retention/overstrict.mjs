// reference.mjs with two seeded defects in validity rules: it takes the limit of rule 1.7 as exclusive, and it counts Friday as part of the weekend in rule 1.3.
import evaluate from './reference.mjs';

const refuse = (code) => ({"ok":false,"errors":[code]});

export default function overstrict(input) {
  if (Array.isArray(input?.files) && input.files.some((f) => typeof f?.name === 'string' && [...f.name].length >= 24)) return refuse('E_NAME_LENGTH');
  if (typeof input?.runDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.runDate) && new Date(input.runDate + 'T00:00:00Z').getUTCDay() === 5) return refuse('E_WEEKEND');
  return evaluate(input);
}
