// Count the combined public log once. The separate repair log duplicates
// the last session. Do not execute or retain the recorded calls.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const file = process.argv[2];
assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'),
  '35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587');
const proc = spawn('unzip', ['-p', file, 'profiled-1/events.jsonl'], { stdio: ['ignore', 'pipe', 'inherit'] });
const finished = once(proc, 'close');
const edits = new Map();
let total = 0, accepted = 0, multiline = 0, nonAscii = 0;
for await (const line of createInterface({ input: proc.stdout })) {
  const e = JSON.parse(line);
  if (e.toolName !== 'edit') continue;
  if (e.type === 'tool_execution_start') edits.set(e.toolCallId, e.args.edits);
  if (e.type !== 'tool_execution_end') continue;
  total++;
  const batch = edits.get(e.toolCallId);
  edits.delete(e.toolCallId);
  if (e.isError) continue;
  accepted++;
  if (batch.some(h => (h.oldText + h.newText).includes('\n'))) multiline++;
  if (batch.some(h => /[^\x00-\x7f]/.test(h.oldText))) nonAscii++;
}
assert.equal((await finished)[0], 0);
assert.deepEqual([total, accepted, multiline, nonAscii], [95, 90, 85, 0]);
console.log({ total, accepted, multiline, nonAscii });
