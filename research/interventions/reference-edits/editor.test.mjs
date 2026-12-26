import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from './editor.mjs';

test('cross-file copies read the original source, including in a swap with a literal edit', () => {
  const files = { a: { text: '01', title: 'old' }, b: { text: 'a\nb' } };
  const patch = '[[1,3],[2,"2"],[3,1]]';
  assert.deepEqual(apply(files, patch, true), { a: { text: 'a\nb', title: '2' }, b: { text: '01' } });
  assert.equal(apply(files, patch, false), null);
  assert.deepEqual(files, { a: { text: '01', title: 'old' }, b: { text: 'a\nb' } });
});

test('a duplicate destination or missing field invalidates the whole patch', () => {
  for (const last of [[1, 2], [2, 0], [0, 1], [3, 1], [2, 3], [2, 1.5]]) {
    const files = { a: { x: 'x', y: 'y' } };
    assert.equal(apply(files, JSON.stringify([[1, 'changed'], last]), true), null);
    assert.equal(files.a.x, 'x');
  }
});
