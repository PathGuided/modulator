import { storeAndReference } from '../../../src/transforms/store-and-reference.mjs';

const slot = 192;
const identity = e => JSON.stringify([e.Package, e.Test]);

// Same two slots as the Cobra study. The whole Go report fits in the
// collector here, so neither a supplementary buffer nor its repeats apply.
export function select(text, arm) {
  const events = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore malformed lines */ }
  }
  const failed = new Set(events.filter(e => e?.Action === 'fail' && e.Test).map(identity));
  const rows = [];
  for (const e of events) {
    if (e?.Action !== 'output' || !failed.has(identity(e)) || typeof e.Output !== 'string') continue;
    const m = /^\s*(\w+_test\.go):(\d+):\s*(\S.*)/.exec(e.Output);
    if (!m) continue;
    const file = e.Package + '/' + m[1];
    let text = '\nFailed ' + e.Test + ' | ' + file + ':' + m[2] + ' | ';
    if (Buffer.byteLength(text) >= slot) continue;
    for (const char of m[3]) {
      if (Buffer.byteLength(text + char) > slot) break;
      text += char;
    }
    rows.push({ id: identity(e), file, line: m[2], text });
  }
  const [lead] = rows;
  if (!lead) return [];
  const rest = rows.filter(r => r.id !== lead.id);
  if (!rest.length) return [lead];
  if (arm === 'unique') return [lead, rest[0]];
  if (arm === 'ends') {
    const last = [...new Set(rest.map(r => r.id))].at(-1);
    return [lead, rest.find(r => r.id === last)];
  }
  if (arm !== 'diverse') throw new Error('Unknown selection rule');
  return [lead, rest.find(r => r.file !== lead.file) ?? rest.find(r => r.line !== lead.line) ?? rest[0]];
}

export function preview(stdout, arm) {
  const text = stdout + '\nExit code 1';
  const reserved = arm === 'stock' ? 0 : 2 * slot;
  const body = storeAndReference({ text, is_error: true, exit_code: 1 }, { max_preview_bytes: 4096 - reserved }).text;
  const note = reserved ? select(text, arm).map(r => r.text).join('') : '';
  return { body, shown: body + note + ' '.repeat(reserved - Buffer.byteLength(note)) };
}
