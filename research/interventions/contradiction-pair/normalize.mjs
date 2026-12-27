import assert from 'node:assert/strict';

// For equality checks only. Send the actual measurements to both builders.
export function normalize(payload, notice, arm) {
  const base = structuredClone(payload);
  const failed = base.messages.find(m => m.tool_call_id === notice.id);
  assert.equal(failed.content.endsWith(notice.text), arm === 'record');
  if (arm === 'record') failed.content = failed.content.slice(0, -notice.text.length - 1);
  for (const item of base.messages) if (item.role === 'tool') {
    item.content = item.content.replace(/(duration_ms:? +)[0-9.]+/g, '$1<time>')
      .replace(/([0-9.]+)ms\b/g, '<time>ms');
  }
  return base;
}
