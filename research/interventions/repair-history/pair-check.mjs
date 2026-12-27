import assert from 'node:assert/strict';
import { tasks, paired } from './pairs.mjs';
import { capture } from './evidence.mjs';
import { grade } from './projects.mjs';

const render = data => JSON.stringify(data, null, 2) + '\n';
const previous = new Map();
for (const id of tasks) {
  const spec = paired(id);
  const [name, intent] = id.split('-');
  const { files, entry, flawed, fixed, findings } = spec;
  const same = { files, entry, flawed, findings };
  if (intent === 'keep') previous.set(name, same);
  else assert.deepEqual(same, previous.get(name));
  const [{ file: a }, { file: b }] = findings;
  const source = JSON.parse(intent === 'keep' ? entry[a] : files[a]);
  const registry = JSON.parse(files['registry.json']);
  const consumer = JSON.parse(files[b]);
  if (name === 'prints') {
    source.driver = 'print-4';
    consumer.encoding = registry[source.driver].primary;
  } else if (name === 'photos') {
    source.preset = 'studio';
    consumer.colorProfile = registry[source.preset].primary;
  } else {
    source.channel = 'stable';
    consumer.subscription = registry[source.channel].primary;
  }
  const answer = { ...files, [a]: render(source), [b]: render(consumer) };
  assert.deepEqual(answer, fixed);
  assert(grade(spec, answer).exact);
  const opposite = paired(name + (intent === 'keep' ? '-reset' : '-keep'));
  for (const mutant of [
    opposite.fixed, { ...answer, [a]: entry[a] }, { ...answer, [b]: flawed[b] },
    { ...answer, [a]: answer[a].replace('true', 'false') }, { ...answer, 'registry.json': '{}' },
  ]) assert(!grade(spec, mutant).exact);
  const event = capture(files, entry)(findings, flawed);
  assert.equal(event.path, a);
  assert.equal(event.before, entry[a].split('\n')[2]);
  console.log(id, 'reference passed, five mutants rejected');
}
