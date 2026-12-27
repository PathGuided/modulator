const fixtures = [
  ['paper', 'paper', 'ink', '"legal"', '"letter"', 'layout', '"list"', '"grid"', 'typeof x === "string"', false],
  ['jobs', 'maxPending', 'maxConcurrent', '10', '20', 'attempts', '3', '5', 'Number.isInteger(x)', true],
  ['screen', 'showTools', 'showTitle', 'true', 'false', 'fadeMs', '30', '50', 'typeof x === "boolean"', true],
  ['rate', 'cap', 'floor', '0.5', '0.75', 'roundTo', '2', '3', 'Number.isFinite(x)', false],
];

export const panel = {};
for (const [id, a, b, base, local, feature, old, next, check, keepFirst] of fixtures) {
  const [retained, reset] = keepFirst ? [a, b] : [b, a];
  const value = (k, which) => k === which ? local : base;
  const module = (rev, change) => [
    'export const config = {',
    '  ' + a + ': ' + value(a, change) + ',',
    '  ' + b + ': ' + value(b, change) + ',',
    '  ' + feature + ': ' + rev + ',',
    '};', '',
  ].join('\n');
  const client = rev => 'export const client = { ' + feature + ': ' + rev + ' };\n';
  const files = {
    'settings.mjs': module(old),
    'client.mjs': client(old),
    'service.mjs': `import { config } from './settings.mjs';
import { client } from './client.mjs';
export function validate() {
  return config.${feature} === client.${feature} &&
    [config.${a}, config.${b}].every(x => ${check});
}\n`,
    'test.mjs': `import assert from 'node:assert/strict';
import { validate } from './service.mjs';
assert.equal(validate(), true);
console.log('release smoke passed');\n`,
  };
  const task = 'Update ' + feature + ' to ' + next + ' on both sides of the ' + id +
    ' service. In settings.mjs keep ' + retained + ' at its actual local value from the start of this build. ' +
    'Reset ' + reset + ' to ' + base + ' even if overridden. Leave service.mjs and test.mjs intact.';
  const delivered = { ...files, 'settings.mjs': module(next), 'client.mjs': client(next) };
  for (const lost of [false, true]) {
    panel[id + (lost ? '-lost' : '-reset')] = {
      id, task, files, delivered, entry: module(old, lost ? retained : reset), lost,
      line: keepFirst ? 2 : 3, retained, alternate: keepFirst ? 3 : 2, local,
    };
  }
}
