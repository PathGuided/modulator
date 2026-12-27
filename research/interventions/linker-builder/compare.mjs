// No model calls. This comparison was added after the paid experiment.
import assert from 'node:assert/strict';
import { updated } from '../linker-evidence/resolvers.mjs';
import { scenarios, observe, grade, rawLocation } from '../linker-evidence/scenarios.mjs';
import { replay } from '../linker-evidence/replay.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';
import { fixture } from './workspace.mjs';
import { tasks } from './tasks.mjs';
import { panel } from './panel.mjs';

let same = 0;
for (const spec of Object.values({ ...tasks, ...panel })) {
  fixture(spec, (cwd, stderr, guarded) => {
    const hit = updated.buildEsmLinkerFactsNote(cwd, stderr);
    assert.equal(hit ? formatModulatorNotes(hit.text) : '', guarded);
    same++;
  });
}
assert.equal(same, 8);
console.log('Updated resolver matches the guarded notes byte for byte in all eight services.');
let notes = '', visible = '', bytes = 0, extras = 0, misses = 0;
for (const edges of scenarios) {
  await observe(edges, async (cwd, event, broken) => {
    const messages = await replay(cwd, event, 'posthoc');
    const outcome = grade(messages, broken);
    notes += outcome.mark;
    visible += grade(messages, broken, rawLocation(event.text)).mark;
    bytes += Buffer.byteLength(messages.join(''));
    extras += outcome.extras;
    misses += outcome.misses;
  });
}
console.log({ notes, visible, bytes, extras, misses });
assert.deepEqual({ notes, visible, bytes, extras, misses }, {
  notes: 'PPPPPPPPFFFPPPPPPPFP', visible: 'PPPPPPPPPFFPPPPPPPPP',
  bytes: 3353, extras: 0, misses: 4
});
