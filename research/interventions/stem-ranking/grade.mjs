import assert from 'node:assert/strict';

export function grade(text, intended, listing) {
  const prefix = 'That path does not exist. Nearby entries: ';
  assert.ok(text.startsWith(prefix));
  const names = text.slice(prefix.length).split(', ');
  assert.ok(names.length <= 20 && names.every(n => listing.includes(n)));
  assert.equal(names.length, new Set(names).size);
  const rank = names.indexOf(intended) + 1;
  return { rank, mark: rank === 1 ? 'P' : 'F', bytes: Buffer.byteLength(text) };
}
