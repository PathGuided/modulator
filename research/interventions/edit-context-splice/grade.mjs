export function grade(expected, outputs) {
  if (outputs.length !== expected.length || !expected.length) throw new Error('Incomplete history');
  if (outputs.some((text, i) => text !== null && text !== expected[i])) return 'wrong';
  return outputs.includes(null) ? 'refused' : 'pass';
}
