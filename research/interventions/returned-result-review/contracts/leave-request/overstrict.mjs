// reference.mjs with two seeded defects in validity rules: it takes the upper limit of rule 2.3 as exclusive, and it takes the upper limit of the annual balance in rule 2.9 as exclusive.
import evaluate from './reference.mjs';

const refuse = (code) => ({"status":"invalid","errors":[code]});

export default function overstrict(input) {
  if (typeof input?.reason === 'string' && [...input.reason].length >= 60) return refuse('E_REASON');
  if (input?.annual_balance >= 40) return refuse('E_BALANCE');
  return evaluate(input);
}
