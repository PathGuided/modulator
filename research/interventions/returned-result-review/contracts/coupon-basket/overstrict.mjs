// reference.mjs with two seeded defects in validity rules: it takes the upper limit of rule 1.4 as exclusive, and it treats Saturday as Sunday in rule 1.3.
import evaluate from './reference.mjs';

const refuse = (code) => ({"ok":false,"errors":[code]});

export default function overstrict(input) {
  if (typeof input?.note === 'string' && [...input.note].length >= 40) return refuse('E_NOTE');
  if (typeof input?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) && new Date(input.date + 'T00:00:00Z').getUTCDay() === 6) return refuse('E_SUNDAY');
  return evaluate(input);
}
