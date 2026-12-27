import assert from 'node:assert/strict';
import { replay } from './replay.mjs';
import { appendIndex, lookup } from './ranges.mjs';
import { complete } from './grade.mjs';
import { calibration, tasks } from './cases.mjs';

await replay(calibration, async ({ text, body, follow }) => {
  const defs = JSON.parse(text).$defs;
  for (const key of ['directoryListing', 'gitObservation']) {
    const pass = reply => complete(reply, key, defs[key], true);
    assert.ok(pass(await follow({})));
    for (const arm of ['fixed', 'next', 'span']) {
      const pointer = appendIndex(text, body, arm);
      assert.ok(pointer.startsWith(body));
      const range = lookup(pointer, key);
      assert.ok(range.offset && range.limit);
      const reply = await follow(range);
      assert.equal(pass(reply), arm !== 'fixed' || key === 'directoryListing');
      if (arm !== 'span') continue;
      const { offset, limit } = range;
      assert.ok(!pass(await follow({ offset, limit: limit - 1 })));
      assert.ok(!pass(await follow({ offset: offset + 1, limit })));
      assert.ok(!pass(reply.replace('"object"', '"string"')));
      assert.ok(!pass(await follow(lookup(pointer, 'fileExcerpt'))));
    }
    assert.deepEqual(lookup(appendIndex(text, body, 'span'), 'notAKey'), {});
  }
  assert.equal(appendIndex(text.slice(0, -5), body, 'span'), body);
  const full = 'x'.repeat(4096);
  assert.equal(appendIndex(text, full, 'span'), full);
});

// Duplicate and punctuated labels never become advertised read arguments.
const values = [{ id: 'same' }, { id: 'same' }, { id: 'bad\nkey' }, { id: 'unique', data: 'a }' }];
const json = JSON.stringify({ array: values }, null, 2);
const pointer = appendIndex(json, 'preview', 'span');
assert.deepEqual(lookup(pointer, 'same'), {});
assert.ok(!pointer.includes('bad'));
const { offset, limit } = lookup(pointer, 'unique');
const lines = json.split('\n').slice(offset - 1, offset - 1 + limit);
const pass = s => complete(s, 'unique', values.at(-1), false);
assert.ok(pass(lines.join('\n')));
assert.ok(!pass(lines.slice(0, -1).join('\n')));
assert.ok(!pass(lines.join('\n').replace('unique', 'same')));
assert.ok(!pass(lines.join('\n').replace('a }', 'b }')));
console.log('Fixed 1/2. Whole, next and span 2/2. Mutations, ambiguity and fallback checks passed.');
console.log('Scored requests', Object.keys(tasks()).length);
