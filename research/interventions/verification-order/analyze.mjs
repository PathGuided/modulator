// Count eligible turns without reading command text into a report or executing anything.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw Error('Supply the saved public development pilot directory.');
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));
const { tier, arms, tasks, repeats } = read('design.json');
assert.equal(tier, 'public development pilot');
assert.equal(repeats, 1);
const { assignments } = read('evaluation/report.json');
assert.equal(assignments.length, arms.length * tasks.length);

for (const arm of arms) {
  const counts = { toolTurns: 0, multiCall: 0, bash: 0, twoBash: 0 };
  for (const { name } of tasks) {
    const file = join(root, 'runs', name, arm + '-1', 'events.jsonl');
    const raw = readFileSync(file, 'utf8');
    if (/auth failed/i.test(raw)) throw Error('Authentication failure in pilot. Stop before scoring.');
    const turns = raw.trim().split('\n').map(line => JSON.parse(line)).filter(e => e.type === 'turn_end');
    const run = assignments.find(r => r.arm === arm && r.task === name);
    assert.equal(turns.length, run.turns);
    for (const { toolResults } of turns) {
      if (!toolResults.length) continue;
      counts.toolTurns++;
      if (toolResults.length > 1) counts.multiCall++;
      const shells = toolResults.filter(t => t.toolName === 'bash').length;
      if (shells) counts.bash++;
      if (shells > 1) counts.twoBash++;
    }
  }
  console.log(arm, counts);
}
