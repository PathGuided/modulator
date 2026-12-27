import assert from 'node:assert/strict';
import { audit, exercise } from './fixture.mjs';
import { recovered, replay, requirements } from './replay.mjs';
import { Recorder } from './recorder.mjs';

await exercise(audit, async (id, events, outer) => {
  const expected = requirements(events);
  assert(recovered(events.stdout, expected));
  assert(!recovered(events.stdout.split('\n').filter(l => !l.includes('_test.go:')).join('\n'), expected));
  if (id === 'alias') return;
  const row = await replay(events, outer, ['stock', 'double', 'global', 'keyed', 'first']);
  console.log(id, row);
  assert.equal(row.stock.pass, id === 'minimum');
  assert.equal(row.first.pass, true);
});

const event = (Action, Test, Output, Package = 'one') => JSON.stringify({ Action, Test, Output, Package }) + '\n';
const stream = event('output', 't', 'a_test.go:1: obsolete') + event('run', 't') + event('output', 't', 'a_test.go:2: needed') +
  event('output', 't', 'foreign', 'two') + event('output', 's', 'x'.repeat(1800)).repeat(2) +
  event('fail', 't') + event('fail', 's', undefined, 'two');
for (const mode of ['keyed', 'first']) for (const width of [1, 29, stream.length]) {
  const history = new Recorder(mode);
  for (let i = 0; i < stream.length; i += width) history.push(stream.slice(i, i + width));
  assert(history.extra().includes('needed'));
  assert(!/foreign|obsolete/.test(history.extra()));
  history.push(event('output', 't', 'z'.repeat(5000)) + event('fail', 't'));
  assert(!history.extra().includes('zzz'));
}
