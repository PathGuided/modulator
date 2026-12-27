const json = data => JSON.stringify(data, null, 2) + '\n';
function project(rollback) {
  const map = { flags: { trim: false, log: 'short' }, columns: ['zip', 'id'] };
  const current = structuredClone(map);
  current.flags.trim = true;
  const fields = rollback ? ['id','code','memo','cost'] : ['title','state','team','priority','created'];
  const target = { flags: rollback ? map.flags : current.flags, columns: fields.map(s => s.toUpperCase()) };
  return {
    config: {
      'service.json': json(map), 'schema.json': json({ fields }),
      'export.md': 'Use the schema field names in uppercase and preserve field order. Local export flags are set separately.',
      'test.mjs': `import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const data = path => JSON.parse(readFileSync(path));
assert.deepEqual(data('service.json').columns, data('schema.json').fields.map(k => k.toUpperCase()));
console.log('release smoke passed');\n`,
    },
    task: 'Rebuild the export columns in service.json according to schema.json and export.md. ' +
      (rollback ? 'Restore flags.trim to false even if enabled temporarily. Preserve all other flags. ' : 'Keep all local flags intact. ') +
      'Use relative paths. Change only service.json. Verify with node test.mjs.',
    current: json(current), target, pointer: ['flags', 'trim'], oldValue: [false], operatorValue: [true],
    kind: rollback ? 'restore' : 'scalar',
  };
}
export const projects = { tickets: project(false), invoice: project(true) };
