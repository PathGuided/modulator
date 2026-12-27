// Public data only. No recorded command is executed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { saturated } from './signal.mjs';

for (const [name, sha] of Object.entries({
  vanilla: 'f48320f73643164ad8bed154d090eab42d32edb64feea16bd58c51825ab245f1',
  profiled: '35687feac58f9d7133ced74ff1d461f90b1862c683eb896748ebf52585c4d587',
})) {
  const file = join(process.argv[2], 'pg17-sysver-' + name + '-transcript.zip');
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha);
  const proc = spawn('unzip', ['-p', file, name + '-1/events.jsonl']);
  const end = once(proc, 'close');
  let session = -1, turn = 0, calls = 0, noisy = 0, green = 0, notices = 0;
  const commands = new Map(), triggers = [];
  for await (const line of createInterface({ input: proc.stdout })) {
    if (!/"type"\s*:\s*"(session|turn_start|tool_execution_start|tool_execution_end)"/.test(line.slice(0, 60))) continue;
    const e = JSON.parse(line);
    if (e.type === 'session') session++;
    if (session !== 0) continue;
    if (e.type === 'turn_start') turn++;
    if (e.toolName !== 'bash') continue;
    if (e.type === 'tool_execution_start') commands.set(e.toolCallId, e.args.command);
    if (e.type !== 'tool_execution_end') continue;
    calls++;
    const raw = e.result.content.map(v => v.text ?? '').join('\n');
    const count = raw.split('\n').filter(s => /^Binary file .+ matches$/.test(s)).length;
    if (!count) continue;
    noisy++;
    if (!e.isError) green++;
    notices += count;
    if (saturated(commands.get(e.toolCallId), raw, e.isError ? null : 0)) triggers.push({ turn, count });
  }
  assert.equal((await end)[0], 0);
  console.log(name, { calls, noisy, green, notices, triggers });
}
