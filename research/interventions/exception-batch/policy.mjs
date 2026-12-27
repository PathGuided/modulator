import { readBoundedCheckoutText } from '../../../src/adapters/pi/unread-coherence.mjs';
import { buildExceptionContractNote } from '../../../src/adapters/pi/exception-contract-guard.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

// Mirror the shipped edit-only detector and budget in a second Pi extension.
// For stock, predict the queue independently and leave the real hook enabled.
// For other schedules only that one stock guard is disabled.
export function policy(arm, batches) {
  return pi => {
    const seen = new Set();
    const pending = new Map();
    const edits = [];
    let slots = 4;
    pi.on('tool_call', (e, ctx) => {
      if (e.toolName !== 'edit') return;
      const path = e.input.path;
      pending.set(e.toolCallId, { path, prev: readBoundedCheckoutText(ctx.cwd, path) });
    });
    function take(hit) {
      if (!hit || !slots || seen.has(hit.key)) return false;
      slots--;
      seen.add(hit.key);
      return true;
    }
    pi.on('tool_result', (e, ctx) => {
      if (!pending.has(e.toolCallId)) return;
      const change = pending.get(e.toolCallId);
      pending.delete(e.toolCallId);
      if (e.isError) return;
      const { path, prev } = change;
      const next = readBoundedCheckoutText(ctx.cwd, path);
      if (prev == null || next == null) return;
      const hit = arm === 'defer' ? null : buildExceptionContractNote(ctx.cwd, path, prev, next);
      edits.push({ ...change, id: e.toolCallId, hit: take(hit) ? hit : null });
    });
    pi.on('turn_end', (e, ctx) => {
      if (!edits.length && e.message?.stopReason !== 'toolUse') return;
      const notes = [];
      const ids = [];
      const visited = new Set();
      for (const change of edits) {
        const { path, prev, id } = change;
        let { hit } = change;
        if (arm === 'defer') {
          if (visited.has(path)) continue;
          visited.add(path);
          hit = buildExceptionContractNote(ctx.cwd, path, prev, readBoundedCheckoutText(ctx.cwd, path));
          if (!take(hit)) continue;
        } else {
          if (!hit) continue;
          if (arm === 'drop' && change !== edits.at(-1)) continue;
          if (arm === 'refresh') {
            hit = buildExceptionContractNote(ctx.cwd, path, prev, readBoundedCheckoutText(ctx.cwd, path));
            if (!hit) continue;
          }
        }
        notes.push(hit.text);
        ids.push(id);
      }
      edits.length = 0;
      const content = formatModulatorNotes(notes);
      batches.push({ charged: 4 - slots, notes: notes.map(note => formatModulatorNotes(note)) });
      if (arm !== 'stock' && notes.length) {
        pi.sendMessage({ customType: 'modulator-reminder', display: false, content,
          details: { call_ids: ids } }, { deliverAs: 'steer' });
      }
    });
  };
}
