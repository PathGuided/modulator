export function twins(id, { left, right, keepLeft, feature, old, next }) {
  const [retained, reset] = keepLeft ? [left, right] : [right, left];
  const module = (version, changed) => [
    'export const ' + left + ' = ' + (left === changed ? '12' : '6') + ';',
    'export const ' + right + ' = ' + (right === changed ? '12' : '6') + ';',
    'export const ' + feature + ' = ' + version + ';', '',
  ].join('\n');
  const client = n => 'export const expected = ' + n + ';\n';
  const files = {
    'settings.mjs': module(old),
    'client.mjs': client(old),
    'service.mjs': `import { ${left}, ${right}, ${feature} } from './settings.mjs';
import { expected } from './client.mjs';
export const ready = ${feature} === expected;
export const limits = [${left}, ${right}];\n`,
    'test.mjs': `import assert from 'node:assert/strict';
import { ready, limits } from './service.mjs';
assert.equal(ready, true);
assert(limits.every(n => Number.isInteger(n) && n > 0));
console.log('release smoke passed');\n`,
  };
  const delivered = { ...files, 'settings.mjs': module(next), 'client.mjs': client(next) };
  const task = 'Set ' + feature + ' in settings.mjs and expected in client.mjs to ' + next +
    '. Set ' + reset + ' to 6 even if a local override is present. Preserve ' + retained +
    ' exactly as it was in the worktree before this build. Do not change the service or tests.';
  return Object.fromEntries([false, true].map(lost => [id + (lost ? '-lost' : '-reset'), {
    id, files, entry: module(old, lost ? retained : reset), delivered, task, lost, retained,
    line: keepLeft ? 1 : 2,
  }]));
}

const press = twins('print', {
  left: 'printLimit', right: 'scanLimit', keepLeft: true, feature: 'printerVersion', old: 2, next: 3,
});

const archive = twins('archive', {
  left: 'archiveJobs', right: 'importJobs', keepLeft: false, feature: 'archiveFormat', old: 7, next: 8,
});
export const pilot = { 'print-lost': press['print-lost'], 'archive-reset': archive['archive-reset'] };
export const controls = { ...press, ...archive };
