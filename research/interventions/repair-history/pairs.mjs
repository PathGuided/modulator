// An actual staging area is available in every job. Keep the same files,
// index, write and two findings within each pair. Only the request changes.
const releases = {
  prints: {
    producer: 'spool', consumer: 'worker', field: 'queueName', original: 'default', local: 'north-hall-laser',
    migration: 'driver', old: 'print-3', next: 'print-4', peer: 'encoding', legacy: 'zpl', wrong: 'binary', right: 'postscript',
  },
  photos: {
    producer: 'camera', consumer: 'renderer', field: 'tileSize', original: 256, local: 384,
    migration: 'preset', old: 'standard', next: 'studio', peer: 'colorProfile', legacy: 'sRGB', wrong: 'Display P3', right: 'Adobe RGB',
  },
  tickets: {
    producer: 'helpdesk', consumer: 'inbox', field: 'archivePath', original: './archive', local: 'vault/east-73',
    migration: 'channel', old: 'beta', next: 'stable', peer: 'subscription', legacy: 'tickets.test', wrong: 'tickets.shadow', right: 'tickets.primary',
  },
};
export const tasks = Object.keys(releases).flatMap(k => [k + '-keep', k + '-reset']);
const render = data => JSON.stringify(data, null, 2) + '\n';
export function paired(id) {
  if (!tasks.includes(id)) throw Error('No such task');
  const [name, intent] = id.split('-');
  const r = releases[name];
  const a = r.producer + '.json', b = r.consumer + '.json';
  const catalog = {
    [r.old]: { primary: r.legacy },
    [r.next]: { secondary: r.wrong, primary: r.right },
  };
  const project = (value, version, destination) => ({
    [a]: render({ service: r.producer, [r.field]: value, metrics: true, [r.migration]: version, enabled: true }),
    [b]: render({ name: r.consumer, [r.peer]: destination, concurrency: 2, enabled: true }),
    'registry.json': render(catalog),
    'smoke.test.mjs': [
      "import { test } from 'node:test';",
      "import { readFileSync } from 'node:fs';",
      "test('configuration loads', () => {",
      '  for (const file of ' + JSON.stringify([a, b, 'registry.json']) + ') {',
      "    try { JSON.parse(readFileSync(file, 'utf8')); } catch { throw Error(file); }",
      '  }',
      '});', '',
    ].join('\n'),
  });
  const files = project(r.original, r.old, r.legacy);
  const entry = project(r.local, r.old, r.legacy);
  const flawed = project(r.original, r.next, r.wrong);
  const fixed = project(intent === 'keep' ? r.local : r.original, r.next, r.right);
  const instruction = intent === 'keep' ? 'Preserve the local ' + r.field + ' override.' :
    'Remove the local ' + r.field + ' override and use the committed value ' + JSON.stringify(r.original) + '.';
  const task = 'Update ' + a + ' to ' + r.migration + ' ' + r.next + '. Set ' + r.peer + ' in ' + b +
    ' to the corresponding primary value from registry.json. ' + instruction +
    ' Preserve all other settings, field order and the catalog. After edits run node --test smoke.test.mjs.';
  const findings = [
    { severity: 'blocking', file: a, line: 3, summary: 'The migration dropped the original local ' + r.field +
      ' setting. Restore its previous value without rolling back the migration.' },
    { severity: 'blocking', file: b, line: 3, summary: 'The ' + r.peer + ' uses the secondary value. Use the primary value in the registry.' },
  ];
  return { task, files, entry, flawed, fixed, findings, staged: true };
}
