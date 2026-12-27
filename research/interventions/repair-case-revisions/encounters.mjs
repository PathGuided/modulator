// Optional count of archived calls within the new arm's explicit target grammar.
// Count completed bash calls, even if the run parsed no named cases.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import { identity } from '../test-file-identity/identity.mjs';

let calls, seen, model;
const totals = new Map();
for await (const line of createInterface({ input: process.stdin })) {
  if (!line) continue;
  if (/auth failed/i.test(line)) throw new Error('Authentication failure in source session');
  const e = JSON.parse(line);
  if (e.type === 'session') {
    calls = new Map();
    seen = new Set();
    model = null;
  }
  if (e.type === 'message_end' && e.message.role === 'assistant') model = e.message.model;
  if (e.toolName !== 'bash') continue;
  if (e.type === 'tool_execution_start') {
    calls.set(e.toolCallId, identity('directory', e.args.command, ''));
  }
  if (e.type !== 'tool_execution_end') continue;
  assert.ok(model && calls.has(e.toolCallId));
  const stats = totals.get(model) ?? { bash: 0, explicit: 0, sessions: 0, repeated: 0, errors: 0 };
  totals.set(model, stats);
  stats.bash++;
  const key = calls.get(e.toolCallId);
  if (JSON.parse(key)[0] !== 'file') continue;
  stats.explicit++;
  if (!seen.size) stats.sessions++;
  if (seen.has(key)) stats.repeated++;
  if (e.isError) stats.errors++;
  seen.add(key);
}
for (const [id, stats] of totals) console.log(id, JSON.stringify(stats));
