const json = data => JSON.stringify(data, null, 2) + '\n';
function project(restore) {
  const station = restore ? 'binder' : 'press';
  const presets = ['proof', 'label', 'book', 'box', 'draft'].map((job, i) => ({ job, bin: i + (restore ? 3 : 7) }));
  const initial = { printer: { name: 'old', copies: 1, duplex: false }, trays: { '1': 'proof', '3': 'draft' } };
  const current = structuredClone(initial);
  current.printer.copies = 3;
  const target = { printer: { ...(restore ? initial : current).printer, name: station },
    trays: Object.fromEntries(presets.map(p => [p.bin, p.job])) };
  return {
    config: {
      'service.json': json(initial), 'presets.json': json({ station, presets }),
      'print.md': 'Set printer.name to station. Replace trays with an object mapping each decimal bin number to its job. Printer preferences vary by site.',
      'test.mjs': `import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const read = p => JSON.parse(readFileSync(p));
const config = read('service.json'), feed = read('presets.json');
assert.equal(config.printer.name, feed.station);
assert.deepEqual(config.trays, Object.fromEntries(feed.presets.map(p => [p.bin, p.job])));
console.log('release smoke passed');\n`,
    },
    task: 'Regenerate service.json for the ' + station + ' station from presets.json according to print.md. ' +
      (restore ? 'Restore printer.copies to one even if overridden. ' : '') +
      'Preserve all other site preferences. Change only service.json. Use relative paths. Verify with node test.mjs.',
    current: json(current), target, pointer: ['printer', 'copies'], oldValue: [1], operatorValue: [3],
    kind: restore ? 'restore' : 'scalar',
  };
}
export const projects = { press: project(false), binder: project(true) };
