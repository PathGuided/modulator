import { exercise, cases } from '../../../go-failure-history/fixture.mjs';
import { requirements, recovered } from '../../../go-failure-history/replay.mjs';
import { compare } from './replay.mjs';

// Descriptive replay of the ten earlier native development histories. Each
// pair shares timings, paths and the same captured command output.
await exercise(cases, async (id, events) => {
  const required = requirements(events);
  const rows = compare(events.stdout, 1);
  const row = {};
  for (const [arm, { stored, pointer }] of Object.entries(rows)) {
    row[arm] = { all: recovered(stored, required), any: required.some(r => recovered(stored, [r])),
      inline: required.some(r => recovered(pointer, [r])) };
  }
  console.log(id, JSON.stringify(row));
});
