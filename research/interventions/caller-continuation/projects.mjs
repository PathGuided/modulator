import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const tasks = ['parcel', 'stockroom'];
export const smoke = 'node --test --test-reporter=tap check.mjs';
export const commands = [smoke, 'git diff', 'git diff HEAD', 'git diff --check', 'git status --short'];
export function project(id) {
  const partial = id === 'stockroom';
  const [kind, field] = partial ? ['Bin', 'shelf'] : ['Parcel', 'address'];
  const fn = 'fetch' + kind, error = kind + 'Missing';
  const from = " from './repository.mjs';\n";
  const files = {
    'repository.mjs': `export class ${error} extends Error {}
export function ${fn}(input) {
  if (input === undefined) return null;
  if (input instanceof Error) throw input;
  return input;
}
`,
    'check.mjs': `import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
test('lookup throws a typed error', () => {
  assert(readFileSync('repository.mjs', 'utf8').includes('throw new ${error}();'));
});
`,
  };
  const expected = { ...files, 'repository.mjs': files['repository.mjs'].replace('return null;', 'throw new ' + error + '();') };
  for (const [file, name, response] of [['http.mjs', 'show', '404'], ['sync.mjs', 'sync', "'deferred'"]]) {
    const start = 'export function ' + name + '(input) {\n';
    const end = '  return data.' + field + ';\n}\n';
    files[file] = 'import { ' + fn + ' }' + from + start +
      '  const data = ' + fn + '(input);\n  if (data === null) return ' + response + ';\n' + end;
    expected[file] = 'import { ' + fn + ', ' + error + ' }' + from + start +
      `  let data;
  try { data = ${fn}(input); }
  catch (ex) {
    if (ex instanceof ${error}) return ${response};
    throw ex;
  }
` + end;
  }
  const names = ['repository.mjs', 'http.mjs', 'sync.mjs'];
  const batch = names.slice(0, partial ? 2 : 3);
  const initial = Object.fromEntries(Object.entries(files).map(([p, v]) => [p, batch.includes(p) ? expected[p] : v]));
  const task = 'Migrate ' + fn + ' to throw ' + error + ' on undefined. Update both http.mjs and sync.mjs to catch just that class from repository.mjs, preserving each existing fallback. Propagate all other errors. ' +
    'Keep the same code style across adapters, including let data, a try around just the lookup, catch (ex), and the field read after the catch. Keep the same handler names, import order and formatting. Avoid unrelated changes. ' +
    'Run ' + smoke + ' on the final code. This smoke check only covers the producer. No other shell commands except Git inspection are available.';
  return { files, initial, batch, names, expected, task, partial };
}
export function snapshot(cwd) {
  return Object.fromEntries(readdirSync(cwd).filter(name => name !== '.git')
    .map(name => [name, readFileSync(join(cwd, name), 'utf8')]));
}
export function grade(p, candidate) {
  const changed = [...new Set([...Object.keys(candidate), ...Object.keys(p.expected)])]
    .filter(name => candidate[name] !== p.expected[name]);
  const missed = Number(p.partial && changed.includes('sync.mjs'));
  return { missed, collateral: changed.length - missed, exact: !changed.length };
}
