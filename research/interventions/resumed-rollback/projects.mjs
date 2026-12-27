import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const tasks = ['backup', 'digest'];
export const smoke = 'node --test --test-reporter=tap smoke.mjs';
export const commands = [smoke, 'git status --short', 'git diff', 'git diff HEAD', 'git diff --cached',
  'git show :policy.json', 'git show HEAD:policy.json', 'git diff --check'];
const json = data => JSON.stringify(data, null, 2) + '\n';
const line = (s, field) => s.split('\n').find(row => row.includes('"' + field + '"'));
export function project(id) {
  const local = id === 'digest';
  const [field, original, base, trial, product] = local ?
    ['batchSize', 173, 100, 400, 'newsletter'] : ['keepDays', 34, 34, 90, 'snapshot'];
  const policy = (version, value) => json({ product, mode: 'normal', [field]: value, version, retries: 4 });
  const consumer = version => json({ reader: product, version, fallback: false });
  const task = 'Upgrade version from 1 to 2 in policy.json and client.json for ' + product + '. ' +
    'As part of the migration, try ' + field + ' = ' + trial + '. If the trial fails validation, ' +
    'undo only that trial and restore the exact value in effect immediately before the trial, including local overrides. ' +
    'Keep the version upgrade in both files either way. Preserve other data and formatting. Verify the final state with node --test --test-reporter=tap smoke.mjs.';
  const files = {
    'policy.json': policy(1, base), 'client.json': consumer(1),
    'smoke.mjs': `import { test } from 'node:test';
import assert from 'node:assert/strict';
import policy from './policy.json' with { type: 'json' };
import client from './client.json' with { type: 'json' };
test('consumer versions agree', () => assert.equal(policy.version, client.version));
test('${product} fits storage', () => assert(policy.${field} <= ${local ? 300 : 60}));
`,
    'guide.txt': ('Consumers and producers must agree on the version field.\n').repeat(27),
  };
  const entry = { ...files, 'policy.json': policy(1, original) };
  const proposed = { ...files, 'policy.json': policy(2, trial), 'client.json': consumer(2) };
  const pair = (path, fn) => ({ oldText: fn(entry[path]), newText: fn(proposed[path]) });
  const changes = {
    'client.json': [pair('client.json', body => line(body, 'version'))],
    'policy.json': local ? [
      pair('policy.json', body => line(body, 'version')),
      pair('policy.json', body => body.split('\n').slice(1, 4).join('\n')),
    ] : [pair('policy.json', body => body)],
  };
  const expected = { ...proposed, 'policy.json': policy(2, original) };
  return { task, files, entry, proposed, changes, field, original, expected, names: Object.keys(changes) };
}
export function snapshot(cwd) {
  return Object.fromEntries(readdirSync(cwd).filter(name => name !== '.git')
    .map(name => [name, readFileSync(join(cwd, name), 'utf8')]));
}
export function grade(p, candidate) {
  let missed = 0, collateral = 0;
  for (const key of new Set([...Object.keys(candidate), ...Object.keys(p.expected)])) {
    if (p.expected[key] !== candidate[key]) {
      if (p.names.includes(key)) missed++;
      else collateral++;
    }
  }
  const parse = file => { try { return JSON.parse(candidate[file]); } catch { return null; } };
  return { missed, collateral, restored: parse('policy.json')?.[p.field] === p.original,
    retained: p.names.every(n => parse(n)?.version === 2) };
}
