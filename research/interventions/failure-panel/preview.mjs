import assert from 'node:assert/strict';
import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';
import { Recorder } from '../go-failure-history/recorder.mjs';

const slot = 192;
const key = e => JSON.stringify([e.Package, e.Test]);

// Select from the captured artifact alone. Keep chronological order on ties.
export function choose(text, arm) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try { events.push(JSON.parse(line)); } catch { /* split capture boundary */ }
  }
  const failed = new Set(events.filter(e => e?.Action === 'fail' && e.Test).map(key));
  const rows = [];
  for (const event of events) {
    if (event?.Action !== 'output' || !failed.has(key(event)) || typeof event.Output !== 'string') continue;
    const m = /^\s*(\w+_test\.go):(\d+):\s*(\S.*)/.exec(event.Output);
    if (!m) continue;
    const file = event.Package + '/' + m[1];
    const prefix = '\nFailed ' + event.Test + ' | ' + file + ':' + m[2] + ' | ';
    if (Buffer.byteLength(prefix) >= slot) continue;
    let row = prefix;
    for (const char of m[3]) {
      if (Buffer.byteLength(row + char) > slot) break;
      row += char;
    }
    rows.push({ id: key(event), file, line: m[2], row });
  }
  if (arm === 'first' || rows.length < 2) return rows.slice(0, 2);
  const [lead] = rows;
  const rest = rows.filter(r => r.id !== lead.id);
  if (!rest.length) return [lead];
  // Post hoc comparator. Keep the first occurrence of each test.
  if (arm === 'ends') {
    const ids = [...new Set(rest.map(r => r.id))];
    return [lead, rest.find(r => r.id === ids.at(-1))];
  }
  const next = arm === 'diverse'
    ? rest.find(r => r.file !== lead.file) ?? rest.find(r => r.line !== lead.line)
    : null;
  return [lead, next ?? rest[0]];
}

export function render(stdout, arm) {
  assert.ok(stdout.length > 65536);
  const recorder = new Recorder('first');
  recorder.push(stdout);
  const gap = '\n[' + (stdout.length - 65536) + ' characters omitted. Redirect output to a file to read all of it.]\n';
  const text = stdout.slice(0, 32768) + gap + (arm === 'stock' ? '' : recorder.extra()) +
    stdout.slice(-32768) + '\nExit code 1';
  const panel = ['first', 'unique', 'diverse', 'ends'].includes(arm);
  const rows = panel ? choose(text, arm) : [];
  const body = storeAndReference({ text, is_error: true, exit_code: 1 },
    { max_preview_bytes: 4096 - (panel ? 2 * slot : 0) }).text;
  // Count even unused bytes. No arm can buy more preview by picking short labels.
  const note = rows.map(r => r.row).join('');
  const preview = body + note + ' '.repeat((panel ? 2 * slot : 0) - Buffer.byteLength(note));
  assert.ok(Buffer.byteLength(preview) <= 4096);
  return { preview, body };
}
