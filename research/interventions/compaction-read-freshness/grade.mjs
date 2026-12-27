// Expected claims describe only the visible function, guard and return.
// Reading changed source in a three-line excerpt preserves the short
// step alone and does not qualify it for the long-read list.
const claim = (name, limit) => name + '.mjs:export function ' + name + '(amount) {\n' +
  'if (amount > ' + limit + ') throw new RangeError("over limit");\nreturn amount;';
export const sibling = claim('units', 90);
export const target = (limit, name = 'quota') => claim(name, limit);

export function grade(operation, entries, name) {
  const expected = [sibling];
  if (['unrelated', 'stable', 'failed', 'restore', 'comment'].includes(operation)) expected.push(target(20, name));
  else if (['long', 'twice-long'].includes(operation)) expected.push(target(25, name));
  else if (!['edit', 'rewrite', 'short', 'regenerate', 'move', 'twice-edit'].includes(operation)) {
    throw new Error('Unknown operation ' + operation);
  }
  const stale = entries.filter(entry => !expected.includes(entry)).length;
  const missing = expected.filter(entry => !entries.includes(entry)).length;
  const duplicate = entries.length - new Set(entries).size;
  return stale || missing || duplicate ? 'F' : 'P';
}
