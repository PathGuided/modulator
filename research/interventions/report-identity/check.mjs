import assert from 'node:assert/strict';
import { rmSync, symlinkSync } from 'node:fs';
import { remember, replay } from './identity.mjs';
import { calibration, trial } from './trial.mjs';

const valid = await trial(calibration[0], ({ input, options, data, handles, evaluate }) => {
  const verified = () => replay(input, options, 'verified', handles);
  const good = verified();
  assert.equal(evaluate(good).mark, 'P');
  const { stored } = data.original;
  for (const change of [() => '', () => data.recent.stored, () => stored + '.bak', () => stored + 'a'.repeat(500)]) {
    const record = structuredClone(good.messages[1]);
    record.content[1].text = record.content[1].text.replace(stored, change);
    assert.equal(evaluate({ ...good, messages: [input[0], record, ...data.recent.step] }).mark, 'F');
  }
  const absent = { ...good, messages: good.messages.slice(0,-1) };
  assert.equal(evaluate(absent).mark, 'F');

  // A copied or edited message cannot mint an adapter receipt.
  const clone = structuredClone(input);
  clone[2].details.storedArtifactPath = stored;
  const copied = replay(clone, options, 'verified', handles);
  assert.ok(!JSON.stringify(copied.messages[1]).includes(stored));
  const old = input[2].content[0].text;
  input[2].content[0].text += 'changed';
  assert.equal(evaluate(verified()).retained, false);
  input[2].content[0].text = old;
  const outside = remember(input[2], stored, data.first.raw, data.scratchDir + '-other');
  assert.equal(evaluate(replay(input, options, 'verified', outside)).retained, false);

  // The compactor must not remove an earlier step just to fit the handle.
  const tight = [input[0], { role: 'user', content: '[operator] ' + 'x'.repeat(4260) }, ...input.slice(1)];
  const stock = replay(tight, options, 'stock', handles);
  assert.equal(stock.leftOut, 0);
  const guarded = replay(tight, options, 'verified', handles);
  assert.deepEqual(guarded.messages[1].content, stock.messages[1].content);

  rmSync(stored);
  symlinkSync(data.recent.stored, stored);
  assert.equal(evaluate(verified()).retained, false);
});

const deleted = await trial(calibration[1]);
assert.deepEqual(Object.values(valid.outcomes).map(o => o.mark), ['F','P','P','P']);
assert.deepEqual(Object.values(deleted.outcomes).map(o => o.mark), ['P','F','F','P']);
console.log('Calibration 1/2 stock, header and bound. Verified 2/2. Mutations, provenance and budget checks passed.');
