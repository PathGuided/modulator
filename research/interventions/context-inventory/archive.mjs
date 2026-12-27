import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';

const digest = {
  vanilla: 'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1',
  profiled: '35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587',
};

export async function histories(dir) {
  const tasks = {};
  for (const [arm, hash] of Object.entries(digest)) {
    const file = join(dir, 'pg17-sysver-' + arm + '-transcript.zip');
    assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), hash);
    const proc = spawn('unzip', ['-p', file, arm + '-1/events.jsonl']);
    const ended = once(proc, 'close');
    const names = [arm, 'review', 'repair'];
    let group = null;
    for await (const line of createInterface({ input: proc.stdout })) {
      if (!/"type"\s*:\s*"(session|compaction_end|message_end|turn_end)"/.test(line.slice(0, 150))) continue;
      const event = JSON.parse(line);
      if (event.type === 'session') {
        const key = names.shift();
        assert(key && !tasks[key]);
        tasks[key] = group = { role: key === 'review' ? 'review' : 'build', turns: [] };
      }
      if (event.type === 'compaction_end') group = null;
      if (!group) continue;
      if (event.type === 'message_end' && event.message.role === 'user') {
        assert(!group.task);
        group.task = event.message;
      }
      if (event.type === 'turn_end') {
        assert(group.task);
        group.turns.push({ reply: event.message, results: event.toolResults });
      }
    }
    assert.equal((await ended)[0], 0);
  }
  for (const [task, n] of Object.entries({ profiled: 255, vanilla: 189, review: 56, repair: 106 }))
    assert.equal(tasks[task].turns.length, n);
  return tasks;
}
