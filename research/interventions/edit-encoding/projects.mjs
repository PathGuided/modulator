import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
export const smoke = 'node smoke.mjs';
export const tasks = ['backoff', 'retention'];
const encode = data => JSON.stringify(data, null, 2) + '\n';

export function project(id) {
  assert(tasks.includes(id));
  const short = id === 'backoff';
  const names = short ? ['fast.json', 'overnight.json'] : ['standard.json', 'premium.json'];
  const keys = short ? ['sync', 'refresh', 'export'] :
    ['events', 'reports', 'snapshots', 'sessions', 'metrics', 'traces', 'profiles', 'audits'];
  const targets = short ? [['refresh'], ['export']] :
    [['events', 'snapshots', 'profiles'], ['reports', 'sessions', 'audits']];
  const files = {}, expected = {}, changes = {};
  const task = (short ? 'Raise retry delayMs from 100 to 250' : 'Add "retainDays": 30 immediately after "purge" in the lifecycle object') +
    ' for only these streams in the checked-in configuration files. ' +
    names.map((n, j) => n + ' (' + targets[j].join(', ') + ')').join(' and ') +
    '. Preserve all other fields and formatting byte for byte, including field order and the final newline. ' +
    'Match the existing JSON indentation. Run node smoke.mjs after editing.';
  for (const [j, name] of names.entries()) {
    const rows = keys.map(stream => short ? { stream, retries: 3, delayMs: 100 } :
      { stream, compression: 'gzip', schedule: { cadence: 'daily', timezone: 'UTC' },
        lifecycle: { archive: true, verify: true, purge: false }, schemaVersion: 2 });
    files[name] = encode(rows);
    const next = rows.map(o => {
      if (!targets[j].includes(o.stream)) return o;
      if (short) return { ...o, delayMs: 250 };
      return { ...o, lifecycle: { ...o.lifecycle, retainDays: 30 } };
    });
    expected[name] = encode(next);
    const inner = o => encode([o]).slice(2, -3);
    changes[name] = rows.flatMap((o, i) => o === next[i] ? [] :
      [{ oldText: inner(o), newText: inner(next[i]) }]);
  }
  files['smoke.mjs'] = `import { readFileSync } from 'node:fs';
for (const name of ${JSON.stringify(names)}) {
  const rows = JSON.parse(readFileSync(name, 'utf8'));
  if (!Array.isArray(rows) || rows.some(x => typeof x.stream !== 'string')) throw Error('Invalid stream list');
}
console.log('Stream lists parse.');
`;
  return { task, files, names, expected: { ...files, ...expected }, changes };
}

export function snapshot(cwd) {
  return Object.fromEntries(readdirSync(cwd).filter(name => name !== '.git')
    .map(name => [name, readFileSync(join(cwd, name), 'utf8')]));
}
export function grade(service, files) {
  const missed = service.names.filter(n => files[n] !== service.expected[n]).length;
  let collateral = 0;
  for (const name of new Set([...Object.keys(service.files), ...Object.keys(files)])) {
    if (files[name] !== service.files[name] && files[name] !== service.expected[name]) collateral++;
  }
  return { missed, collateral };
}
