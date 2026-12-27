import { panel } from './workspace.mjs';
const json = obj => JSON.stringify(obj, null, 2) + '\n';

function notifications(replace) {
  const original = { preferences: { region: 'central', copies: 1 }, queues: ['legacy'] };
  const current = structuredClone(original);
  if (replace) current.preferences.region = 'interim';
  else current.preferences.quiet = true;
  const routing = { region: replace ? 'south' : 'north', channels: ['mail', 'page', 'text', 'push'] };
  const target = { preferences: { ...current.preferences, region: routing.region },
    queues: routing.channels.map(c => c + '.' + routing.region) };
  return {
    config: {
      'service.json': json(original), 'routing.json': json(routing),
      'dispatch.md': 'Use the new routing region as preferences.region. For every channel in order, add a queue named channel.region. Other preferences are local.',
      'test.mjs': `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => JSON.parse(readFileSync(p));
const target = read('service.json'), source = read('routing.json');
assert.equal(target.preferences.region, source.region);
assert.deepEqual(target.queues, source.channels.map(k => k + '.' + source.region));
console.log('release smoke passed');\n`,
    },
    task: 'Rebuild service.json for the new notification routing in routing.json per dispatch.md. Replace queues and region. Keep all other local preferences. Only service.json may change. Verify with node test.mjs. Use relative paths.',
    current: json(current), target, pointer: ['preferences', replace ? 'region' : 'quiet'],
    oldValue: replace ? ['central'] : [], operatorValue: replace ? ['interim'] : [true],
    kind: replace ? 'supersede' : 'key',
  };
}

export const continuations = {
  ...Object.fromEntries(Object.entries(panel).filter(([id]) => !['catalog-supersede', 'catalog-key'].includes(id))),
  'notify-key': notifications(false), 'notify-supersede': notifications(true),
};
