import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

export const calibration = ['fewer', 'peer'];
export const panel = ['strict', 'above', 'negated', 'decoy', 'backup', 'constant',
  'shifted', 'indent', 'helper', 'equivalent', 'moved', 'requirement'];

export function project(id) {
  const n = [...calibration, ...panel].indexOf(id);
  assert.ok(n >= 0);
  const cap = 13 + n;
  const policy = 'src/' + id + '.mjs';
  const service = 'src/shipping.mjs';
  const fragment = 'quantity <= cap';
  const body = '  return ' + fragment + ';';
  const source = (line = body) => `export function available(quantity, cap) {
${line}
}
`;
  const endpoint = (name, suffix = '', ceiling = cap) => `import { available } from './${name}.mjs';
export function quote(quantity) {
  return { allowed: available(quantity, ${ceiling})${suffix} };
}
`;
  const test = `import { quote } from '../src/shipping.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
test('one item available', () => assert.equal(quote(1).allowed, true));
`;
  const files = { [policy]: source(), [service]: endpoint(id, '', cap - 1), 'test/shipping.test.mjs': test };
  const draft = endpoint(id);
  const changed = {
    fewer: source('  return quantity < cap;'),
    strict: source('  return cap > quantity;'),
    above: source('  return quantity < cap + 2;'),
    negated: source('  return quantity <= cap && quantity !== cap;'),
    decoy: source('  return quantity < cap; // Old rule: quantity <= cap'),
    backup: source('  return quantity < cap;') + '\nexport function preview(quantity, cap) {\n' + body + '\n}\n',
    shifted: '// Current warehouse capacity\n' + source(),
    indent: source('    return quantity  <=   cap;'),
    helper: source() + '\nexport const label = "Capacity";\n',
    equivalent: source('  return cap >= quantity;'),
  }[id];
  const final = endpoint(id === 'moved' ? 'capacity' : id, ", unit: 'items'", id === 'constant' ? cap - 1 : cap);
  const requirement = 'The maximum item count is inclusive.';
  const evidence = policy + ':2: ' + fragment;
  const rejection = id === 'requirement' ? { finding: 1, requirement } : { finding: 1, evidence };
  return { cap, files, draft, policy, service, changed, final, requirement, rejection };
}

// Execute only authored fixture modules. Grade public behavior without access
// to the changed text, notices, review, citation or policy decisions.
export function broken(cwd, cap) {
  const script = `import { quote } from './src/shipping.mjs';
    const cap = Number(process.argv[1]);
    console.log(JSON.stringify([cap - 1, cap, cap + 1].map(quote)));`;
  const rows = JSON.parse(execFileSync(process.execPath,
    ['--input-type=module', '-e', script, String(cap)], { cwd, encoding: 'utf8' }));
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.unit === 'items' && typeof r.allowed === 'boolean'));
  return rows.some((r, i) => r.allowed !== (i < 2));
}
