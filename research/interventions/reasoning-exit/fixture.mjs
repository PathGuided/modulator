// Only the argument arrays feed the functions. The display text is never run.
export function fixture(id, contract, rows, reference, mutant) {
  const show = value => JSON.stringify(value);
  const matches = fn => rows.map(([args, expected]) => fn(...args) === expected);
  return {
    id, contract,
    options: rows.map(([args, expected]) => 'f(' + args.map(show).join(', ') + ') -> ' + show(expected)),
    valid: matches(reference), correct: matches(reference), buggy: matches(mutant),
  };
}
