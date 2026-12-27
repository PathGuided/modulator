function release(id, one, two, protectedFirst, base, override, rev) {
  const [retained, reset] = protectedFirst ? [one, two] : [two, one];
  const module = (n, changed) => [
    'export const revision = ' + n + ';',
    'export const options = {',
    '  ' + one + ': ' + (changed === one ? override : base) + ',',
    '  ' + two + ': ' + (changed === two ? override : base) + ',',
    '};', '',
  ].join('\n');
  const meta = n => JSON.stringify({ revision: n }) + '\n';
  const files = {
    'settings.mjs': module(rev), 'client.json': meta(rev),
    'service.mjs': `import { readFileSync } from 'node:fs';
import { options, revision } from './settings.mjs';
export const synchronized = revision === JSON.parse(readFileSync('client.json')).revision;
export const pair = [options.${one}, options.${two}];\n`,
    'test.mjs': `import assert from 'node:assert/strict';
import { synchronized, pair } from './service.mjs';
assert(synchronized);
assert.equal(typeof pair[0],typeof pair[1]);
console.log('release smoke passed');\n`,
  };
  const delivered = { ...files, 'settings.mjs': module(rev + 1), 'client.json': meta(rev + 1) };
  const task = 'Upgrade revision to ' + (rev + 1) + ' in settings.mjs and client.json. Keep ' +
    retained + ' at the local value in the workspace when this build started. Reset ' + reset +
    ' to ' + base + ' regardless of any local changes. Leave service and tests alone.';
  return Object.fromEntries([false, true].map(lost => [id + (lost ? '-lost' : '-reset'), {
    id, files, delivered, entry: module(rev, lost ? retained : reset), task, lost, retained,
    line: protectedFirst ? 3 : 4, alternate: protectedFirst ? 4 : 3, local: override,
  }]));
}
const camera = release('camera', 'exposure', 'focus', true, '7', '15', 37);
const mixer = release('mixer', 'treble', 'bass', false, '3', '19', 29);
export const controls = { ...camera, ...mixer };
export const pilot = { 'camera-lost': camera['camera-lost'], 'mixer-reset': mixer['mixer-reset'] };
