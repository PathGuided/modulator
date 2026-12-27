import assert from 'node:assert/strict';
import { verify } from './analyze.mjs';
import { cases, calibrate } from './scenarios.mjs';
import { identity } from './identity.mjs';

const expected = ['quiet', 'quiet', 'quiet', 'quiet', 'regressed', 'repeated', 'regressed',
  'repeated', 'regressed', 'repeated', 'quiet', 'quiet', 'regressed', 'repeated'];
assert.deepEqual(cases.map(c => c.expected), expected);
const key = line => identity('directory', line, 'one case');
const base = 'node --test load.test.mjs';
assert.equal(key(base), key('node --test --test-concurrency=1 ./load.test.mjs'));
for (const command of [
  'node --test load.test.mjs other.test.mjs',
  'node --test --conditions=legacy load.test.mjs',
  'MODE=alternate node --test load.test.mjs',
  'cd south && node --test load.test.mjs',
  'node --test ../load.test.mjs',
]) assert.notEqual(key(command), key(base), command);
assert.equal(key(base), key('cd ./ && ' + base));
assert.equal(key('cd north && ' + base), key('cd north/ && ' + base));
assert.notEqual(key('cd - && ' + base), key('cd ./- && ' + base));
for (const cmd of ['node --test .', 'node --test src/', 'timeout 2 ' + base]) {
  assert.equal(key(cmd), identity('command', cmd, 'one case'));
}
assert.notEqual(key(base), identity('directory', base, 'another case'));
calibrate();
verify();
