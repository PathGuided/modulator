// Verify both ticket sets independently of the frozen truth tables, and
// exercise the two places where an ID-only check can give false reassurance.
import assert from 'node:assert/strict';
import * as first from './screen.mjs';
import * as second from './replication.mjs';
import { readFileSync } from 'node:fs';
import { analyze } from './analyze.mjs';

const criteria = {
  reports: (a,b,c) => (a || b) && !c,
  devices: (a,b) => a !== b,
  queues: (a,b,c) => a || (b && c),
  tiles: (a,b,c) => (a && b) || c,
  alerts: (a,b,c) => a && (b || c),
  parcels: (a,b,c) => a || (b && !c),
  backups: (a,b,c) => Number(a) + Number(b) + Number(c) === 2,
  documents: (a,b,c) => a ? !(b && c) : !(b || c),
};

for (const study of [first, second]) {
  const suffix = study === first ? '' : '-replication';
  const read = path => JSON.parse(readFileSync(new URL('./trials/surprise' + suffix + '/' + path, import.meta.url)));
  assert.deepEqual(study.tasks, read('plan.json').tasks);
  for (const task of study.tasks) {
    const { before, after, expected } = study.fixture(task);
    const match = criteria[task.split('-')[0]];
    const wanted = r => match(!!(r.bits & 4), !!(r.bits & 2), !!(r.bits & 1));
    assert.equal(new Set(before.map(r => r.id)).size, before.length);
    assert.deepEqual(expected, after.map(r => wanted(r) ? { ...r, mode: 'fast' } : r));
    const ids = rows => rows.flatMap((r, i) => wanted(r) ? [i + 1] : []);
    const replies = [ids(before), ids(after)];
    const result = await first.run({task}, async () => ({ text: JSON.stringify(replies.shift()) }));
    assert.equal(result.mark, 'P');
    assert.equal(result.revised, result.initial === 'F');
    if (task.endsWith('-qualify') || task.endsWith('-paired')) {
      assert.ok(result.revised && !result.surprise && result.drift);
    }
  }

  // The ranking may see test signals. Changing test grades and the amount
  // actually paid for review must leave the chosen reviews unchanged.
  const log = read('traces.json');
  const selected = () => analyze(log, suffix).comparisons.map(c => c.selected);
  const choices = selected();
  for (const row of log.outcomes) {
    if (study.tasks.indexOf(row.task) < 12 || row.calls.length !== 2) continue;
    row.mark = row.mark === 'P' ? 'F' : 'P';
    row.usd += row.calls[1].usd;
    row.calls[1].usd *= 2;
  }
  assert.deepEqual(selected(), choices);
  console.log('Checked', study.tasks.length, 'tickets and held-out ranking for surprise' + suffix);
}
