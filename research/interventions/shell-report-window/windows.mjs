import assert from 'node:assert/strict';

const original = '[Landmark TOC — jump directly with read(path, offset, limit)]';

export function section(pointer) {
  assert(pointer.includes(original));
  const match = pointer.match(/^  L(\d+)\.\.L(\d+) \| .*?\[flags=\d+, first=L(\d+)\]$/m);
  assert.ok(match, 'Expected a displayed flag');
  const [start, end, flag] = match.slice(1).map(Number);
  assert(1 <= start && start <= flag && flag <= end);
  return { start, end, flag };
}

// Extend both sides around the first advertised flag. Use the current
// shell transform thresholds, counting a trailing newline on each row.
export function suggest(pointer, stored) {
  const { start, end, flag } = section(pointer);
  const lines = stored.split('\n');
  const size = n => Buffer.byteLength(lines[n - 1]) + 1;
  let left = flag, right = flag, bytes = size(flag);
  for (;;) {
    const previous = right - left;
    if (left > start && right - left < 119 && bytes + size(left - 1) <= 8192) bytes += size(--left);
    if (right < end && right - left < 119 && bytes + size(right + 1) <= 8192) bytes += size(++right);
    if (right - left === previous) break;
  }
  // Leave just the flagged line when it alone exceeds the byte target.
  const hint = "[Landmark TOC — sed -n '" + left + ',' + right + "p' on the quoted path]";
  const pad = Buffer.byteLength(original) - Buffer.byteLength(hint);
  assert(pad >= 0);
  const preview = pointer.replace(original, hint + ' '.repeat(pad));
  assert.equal(Buffer.byteLength(preview), Buffer.byteLength(pointer));
  assert.equal(preview.replace(hint + ' '.repeat(pad), original), pointer);
  return preview;
}
