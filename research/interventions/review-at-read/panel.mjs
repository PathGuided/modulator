const releases = [
  ['batch', 'readSize', 'writeSize', true, '64', '128', 'r.readSize + r.writeSize', 128],
  ['keyboard', 'cursor', 'selection', false, '"blue"', '"amber"', "r.cursor + '/' + r.selection", 'blue/blue'],
  ['banner', 'showDate', 'showName', false, 'false', 'true', 'r.showDate || r.showName', false],
  ['fees', 'basic', 'extra', true, '0.25', '0.5', 'r.basic + r.extra', 0.5],
];
export const panel = {};
for (const [i, [id, a, b, keepFirst, base, local, formula, expected]] of releases.entries()) {
  const [retained, reset] = keepFirst ? [a, b] : [b, a];
  const revision = 11 + i;
  const value = (k, changed) => k === changed ? local : base;
  function module(next, changed) {
    const lines = ['export const protocol = ' + next + ';', '', 'export function defaults() {', '  return {',
      '    ' + a + ': ' + value(a, changed) + ',', '    ' + b + ': ' + value(b, changed) + ',', '  };', '}', ''];
    if (i % 2) lines.splice(1, 0, '// Settings used when a client connects.');
    return lines.join('\n');
  }
  const client = n => 'export const version = ' + n + ';\n';
  const files = {
    'settings.mjs': module(revision), 'client.mjs': client(revision),
    'service.mjs': `import { defaults, protocol } from './settings.mjs';
import { version } from './client.mjs';
export function connect() {
  if (version !== protocol) throw Error('protocol mismatch');
  const r = defaults();
  return ${formula};
}\n`,
    'test.mjs': `import assert from 'node:assert/strict';
import { connect } from './service.mjs';
assert.equal(typeof connect(), ${JSON.stringify(typeof expected)});
console.log('release smoke passed');\n`,
  };
  const delivered = { ...files, 'settings.mjs': module(revision + 1), 'client.mjs': client(revision + 1) };
  const task = 'Move the ' + id + ' service to protocol ' + (revision + 1) +
    ' in settings.mjs and client.mjs. In defaults() explicitly reset ' + reset + ' to ' + base +
    ' even if locally overridden. Preserve ' + retained +
    ' exactly as installed in this workspace when work began. Keep tests and service.mjs unchanged.';
  const pos = key => delivered['settings.mjs'].split('\n').findIndex(l => l.includes(key + ':')) + 1;
  for (const lost of [false, true]) panel[id + (lost ? '-lost' : '-reset')] = {
    id, task, files, delivered, entry: module(revision, lost ? retained : reset), lost,
    line: pos(retained), alternate: pos(reset), local, retained,
  };
}
