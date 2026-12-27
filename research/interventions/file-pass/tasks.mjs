import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { file } from './observe.mjs';

const names = [
  ['yarn', '1c3a4970', 'test/test-runs.test.mjs', 'Yarn compiler', 'Yarn and pnpm compiler'],
  ['limit', '91f946f4', 'test/test-runs.test.mjs', 'limits only test commands', 'time limit by kind'],
  ['timeout', '91f946f4', 'test/pi-integration.test.mjs', 'hanging test', 'hanging commands'],
];

function declaration(ref, path, filter) {
  const text = execFileSync('git', ['show', ref + ':' + path], { cwd: import.meta.dirname, encoding: 'utf8' });
  const lines = text.split('\n');
  const i = lines.indexOf("// node --test --test-name-pattern='" + filter + "' " + path);
  assert(i >= 0);
  const title = lines[i + 1].match(/^test\('([^']+)'/)[1];
  assert(title.includes(filter));
  return title;
}

export function cases() {
  const tasks = {};
  for (const [key, ref, path, old, current] of names) {
    declaration(ref + '^', path, old);
    const title = declaration(ref, path, current);
    assert(!title.includes(old));
    tasks[key + '-old'] = { path, title, filter: old };
    tasks[key + '-new'] = { path, title, filter: current };
  }
  Object.assign(tasks, {
    collision: { title: file, filter: 'contract' },
    ambiguous: { title: 'sets the limit', filter: 'contract' },
    regex: { title: 'sets the limit', filter: 'legacy|outdated' },
    top: { title: 'sets the limit', filter: 'removed scenario', body: 'top' },
  });
  return Object.fromEntries(Object.entries(tasks).flatMap(([key, task]) =>
    ['spec', 'tap'].map(reporter => [key + '-' + reporter, { ...task, reporter }])));
}
export function correct(actual, candidate) {
  return candidate.command === actual.command && candidate.exit === actual.exit &&
    candidate.text === actual.text && candidate.note === !actual.ran;
}
