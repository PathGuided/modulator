// Pass a private M44 evidence directory and its matching task catalog.
// Read only the supplied spec and initial delivery. Never run archived code.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { evaluateSupervaluationWitnessGate as gate } from '../../entailment-gate.mjs';

const [archive, tasks] = process.argv.slice(2);
const read = path => readFileSync(path, 'utf8');
const byGroup = {};
for (const dir of readdirSync(archive).sort()) {
  const meta = JSON.parse(read(join(archive, dir, 'meta.json')));
  const group = byGroup[meta.arm + '/' + meta.tag] ??= {
    builds:0, timeouts:0, deliveries:0, quotes:0, clipped:0, gates:{},
  };
  group.builds++;
  group.timeouts += Number(meta.timeout);
  const root = join(tasks, meta.task);
  const catalog = JSON.parse(read(join(root, 'tasks.json')));
  const [task] = catalog.tasks ?? (Array.isArray(catalog) ? catalog : [catalog]);
  const taskSpec = read(join(root, task.spec));
  const events = read(join(archive, dir, 'events.jsonl'));
  assert.doesNotMatch(events, /auth failed/i);
  for (const line of events.split('\n')) {
    if (!line.includes('[modulator witness]')) continue;
    const {type, message} = JSON.parse(line);
    if (type !== 'message_end' || message?.role !== 'toolResult') continue;
    for (const {text} of message.content) {
      if (!text?.startsWith('[modulator witness]')) continue;
      group.deliveries++;
      const quotes = [...text.matchAll(/^Specification: "(.*)"$/gm)];
      assert.equal(quotes.length, [...text.matchAll(/^Command, from the root of the repository:/gm)].length);
      for (const [, quote] of quotes) {
        group.quotes++;
        if (quote.length >= 500) group.clipped++;
        // Isolate the quote stage. No inference about later code checks.
        const {gate: reason} = gate({taskSpec, witness:{quote}});
        group.gates[reason] = (group.gates[reason] ?? 0) + 1;
      }
    }
  }
}
console.log(JSON.stringify(byGroup, null, 2));
