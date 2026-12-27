import assert from 'node:assert/strict';

// For equality checks only. Send the actual measurements to both builders.
export function normalize(payload, {marker, length}, arm) {
  const base = structuredClone(payload);
  assert.equal(Boolean(marker), arm !== 'stock');
  if (marker) assert.equal(base.messages.splice(length + 1, 1)[0].content, marker);
  for (const item of base.messages) if (item.role === 'tool') {
    item.content = item.content.replace(/(duration_ms:? +)[0-9.]+/g, '$1<time>')
      .replace(/([0-9.]+)ms\b/g, '<time>ms');
  }
  return base;
}
