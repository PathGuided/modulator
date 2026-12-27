import { isDeepStrictEqual } from 'node:util';

// Parse candidate spans from actual delivered lines. A clipped object,
// another record with a similar name, or a partial match cannot earn credit.
export function complete(reply, key, expected, dictionary) {
  const lines = reply.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (dictionary ? !lines[i].trim().startsWith(JSON.stringify(key) + ':') : lines[i].trim() !== '{') continue;
    if (!dictionary && !lines[i + 1]?.includes(JSON.stringify(key))) continue;
    for (let j = i; j < lines.length; j++) {
      if (!/\},?\s*$/.test(lines[j])) continue;
      const candidate = lines.slice(i, j + 1).join('\n').trim().replace(/,$/, '');
      try {
        const value = dictionary ? JSON.parse('{' + candidate + '}')[key] : JSON.parse(candidate);
        if (isDeepStrictEqual(value, expected)) return true;
      } catch {
        // A nested object may have closed before the record.
      }
    }
  }
  return false;
}
