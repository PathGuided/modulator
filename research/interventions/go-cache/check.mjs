import assert from 'node:assert/strict';
import { decisions, key, observe, correct } from './policy.mjs';
import { replay } from './replay.mjs';

const plain = "go test -run '^TestItem$' .";
const forced = "go test -count=1 -run '^TestItem$' .";
assert.equal(key(plain).args, key(forced).args);
assert.deepEqual(key(forced), key(plain + ' -count 1'));
assert.notEqual(key(plain).args, key(plain.replace('Item', 'Other')).args);
for (const bad of [plain + ' -args -count=1', plain + ' -count=2', plain + ' | tail',
  forced + ' -count=1', 'cd other && ' + plain, 'env MODE=x ' + forced,
  plain.replace('Item', '-count=1'), plain + ' ./...', plain + ' -exec helper'])
  assert.equal(key(bad), null);

const event = { exit_code: 0, observations: { git: { diff_sha256: 'r' },
  test_runs: [{ command: plain, passed: true }] } };
const text = 'ok  local/a (cached)\n';
const pass = observe(plain, { text }, event, { digest: 'r' });
assert(pass.cached);
for (const output of [{ text: text + text }, { text, truncated: true }, { text: 'misleading (cached)' }])
  assert.equal(observe(plain, output, event, { digest: 'r' }), null);
assert.equal(observe(plain, { text }, event, { digest: 'old' }), null);

const failure = { ...pass, command: forced, cached: false, force: true, pass: false };
const receipt = { revision: 'r' };
const once = decisions();
assert(once([failure, pass], plain, receipt).matched);
assert(!once([failure, pass], plain, receipt).matched);
assert(!decisions()([{ ...failure, identity: 'other' }, pass], plain, receipt).matched);
assert(!decisions()([failure, pass], plain, { problem: 'missing receipt' }).matched);
assert(correct(1, true) && correct(0, false));
assert(!correct(1, false) && !correct(0, true) && !correct(2, true));

for (const [id, steps, failed] of [
  ['policy', ['deny', 'force', 'cached'], true],
  ['healthy', ['note', 'cached'], false],
]) {
  const row = await replay(steps, id);
  assert(row.accepted && !row.flags.stock);
  assert.equal(row.failure, failed);
  assert.equal(row.flags.matched, failed);
}
const clean = await replay(['clean'], 'unchanged');
assert(!clean.accepted && !Object.values(clean.flags).some(Boolean));
console.log('Verified disjoint calibration, clean tree, malformed evidence, command scope and one delivery.');
