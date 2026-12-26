// reference.mjs with two seeded defects in validity rules: it takes the upper limit of rule 1.3 as exclusive, and it takes the upper limit of rule 1.8 as exclusive.
import evaluate from './reference.mjs';

const refuse = (code) => ({"ok":false,"errors":[code]});

export default function overstrict(input) {
  if ([...String(input?.recipient ?? '')].length >= 30) return refuse('BAD_RECIPIENT');
  if (Array.isArray(input?.parcels) && input.parcels.some((p) => p?.weightGrams >= 30000)) return refuse('BAD_WEIGHT');
  return evaluate(input);
}
