const pad = '// Usage examples for the published rate policy.\n'.repeat(15);
export const helper = pad + 'export function units(x) {\n  return x * 100;\n}\n';
const rule = (condition, setup = '', name = 'charge') => [
  'export function ' + name + '(x) {', '  ' + setup,
  '  if (' + condition + ') throw new Error("limit");', '  return x;', '}',
].join('\n') + '\n';
const method = (first, second) => [
  'export class Charges {', '  static ' + first + '(x) {',
  '    if (x > 20) throw new Error("limit");', '    return x;', '  }',
  '  static ' + second + '(x) {', '    return x;', '  }', '}',
].join('\n') + '\n';
const clipped = limit => rule('x > /* ' + 'stable comparison at the boundary '.repeat(4) + '*/ ' + limit);
const old = rule('x > 20'), next = rule('x > 25');
const local = rule('x > cap');
const binding = (name, value) => 'let ' + name + ' = ' + value + ';\n';

function history(id, before, after, opts = {}) {
  return { id, before: pad + before, after: after === null ? null : pad + after, ...opts };
}

export const calibration = [
  history('seats', rule('x > 10', '', 'seats'), rule('x > 10', '', 'seats'), { name: 'seats' }),
  history('hours', rule('x > 30', '', 'hours'), rule('x > 12', '', 'hours'), { name: 'hours' }),
];

export const histories = [
  history('notes', old, '// Metered customers.\n' + old),
  history('independent', binding('retry', 1) + old, binding('retry', 2) + old, { twice: true }),
  history('shift', binding('currency', '"USD"') + old, old + binding('currency', '"USD"')),
  history('class-note', method('charge', 'preview'), method('charge', 'preview') + '// End.'),
  history('method-swap', method('charge', 'preview'), method('preview', 'charge')),
  history('duplicate-method', method('charge', 'preview'), method('charge', 'charge')),
  history('normalize', old, rule('x > 20', 'x *= 2;'), { twice: true }),
  history('clipped', clipped(20), clipped(25)),
  history('direct', binding('cap', 20) + local, binding('cap', 25) + local),
  history('transitive', 'let raw = 20;\nlet cap = raw;\n' + local, 'let raw = 25;\nlet cap = raw;\n' + local),
  history('initializer', 'let cap = 20;\nlet adjustment = cap += 0;\n' + local,
    'let cap = 20;\nlet adjustment = cap += 5;\n' + local),
  history('shadowed', binding('x', 10) + old, binding('x', 20) + old),
  history('inside-comment', old, rule('x > 20', '// Rate check.')),
  history('partial', old, rule('x > 20', 'x *= 2;'), { partial: true }),
  history('moved', old, null),
  history('restore', old, old, { intermediate: next }),
  history('changed', old, next),
  history('reread', old, next, { twice: true, reread: true }),
];
