// Optional private guard. Pipe concatenated Pi development events.jsonl files
// on stdin. Replay results in empty directories. Never run recorded commands.
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import './recovery.mjs';
import { controllers } from './controllers.mjs';
import { replay } from './replay.mjs';

const totals = new Map();
let session;
async function finish() {
  if (!session) return;
  const { model, turns, archived } = session;
  assert.ok(['mistralai/mistral-5-nano', 'deepseek/deepseek-v4.1-flash-1214'].includes(model));
  const stats = totals.get(model) ?? { sessions: 0, turns: 0, alerts: 0, fired: 0, aligned: 0, changes: {} };
  totals.set(model, stats);
  stats.sessions++;
  stats.turns += turns.length;
  stats.alerts += archived.length;
  if (archived.length) stats.fired++;
  const shipped = await replay({ model, arm: 'shipped' }, turns);
  const expected = shipped.map(m => m.turn);
  if (JSON.stringify(expected) !== JSON.stringify(archived)) {
    console.log(model, 'unmatched session', stats.sessions, 'recorded', archived, 'recreated', expected);
    return;
  }
  stats.aligned++;
  for (const arm of Object.keys(controllers).filter(name => name !== 'shipped')) {
    const messages = await replay({ model, arm }, turns);
    const changes = stats.changes[arm] ??= { lost: 0, added: 0, changed: 0 };
    changes.lost += expected.filter(t => !messages.some(m => m.turn === t)).length;
    changes.added += messages.filter(m => !expected.includes(m.turn)).length;
    changes.changed += messages.filter(m => expected.includes(m.turn) &&
      !shipped.some(s => s.turn === m.turn && s.note === m.note)).length;
  }
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line) continue;
  if (/auth failed/i.test(line)) throw new Error('Authentication failure in source session');
  const e = JSON.parse(line);
  if (e.type === 'session') {
    await finish();
    session = { turns: [], calls: new Map(), archived: [], paths: new Map() };
  }
  const { turns, calls, paths, archived } = session;
  if (e.type === 'turn_start') turns.push([]);
  if (e.type === 'message_end') {
    if (e.message.role === 'assistant') session.model = e.message.model;
    if (e.message.role === 'custom' && JSON.stringify(e.message.content).includes('Stuck-repair tabu ledger')) {
      // The steer queued on turn_end appears as a custom message on the next turn.
      archived.push(turns.length - 1);
    }
  }
  if (!['bash', 'write', 'edit'].includes(e.toolName)) continue;
  if (e.type === 'tool_execution_start') {
    const { path, command } = e.args;
    if (path && !paths.has(path)) paths.set(path, 'file-' + paths.size);
    calls.set(e.toolCallId, e.toolName === 'bash' ? { command } : { path: paths.get(path) });
  }
  if (e.type === 'tool_execution_end') {
    assert.ok(calls.has(e.toolCallId));
    const { content, details, structuredContent } = e.result;
    turns.at(-1).push({ toolName: e.toolName, input: calls.get(e.toolCallId),
      result: { content, details, structuredContent, isError: e.isError } });
  }
}
await finish();
assert.equal(totals.size, 2);
for (const [model, stats] of totals) {
  assert.equal(stats.sessions, 5);
  console.log(model, JSON.stringify(stats));
}
