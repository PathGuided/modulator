import assert from 'node:assert/strict';
import { arms, credits } from './options.mjs';
import { grade, replay } from './replay.mjs';

const clients = ['batch', 'email'];
const a = 'checks/batch.test.mjs', b = 'checks/email.test.mjs';
const ok = await replay({ command: 'node --test --test-reporter=spec ' + a + ' ' + b, clients });
const no = await replay({ command: 'node --test --test-name-pattern=metadata ' + a + ' ' + b, clients, broken: true });
assert.deepEqual(ok.missing, []);
assert.deepEqual(no.missing, [a, b]);
assert.deepEqual(no.failed, [b]);
const marks = arms.map((_, i) => grade(ok.requests[i], ok.missing) + grade(no.requests[i], no.missing));
assert.equal(marks[0], 'PF');
assert.equal(marks.at(-1), 'PP');
assert.equal(grade([b], [b]), 'P');
assert.equal(grade([], []), 'P');
for (const [request, missing] of [[[], [b]], [[a], [b]], [[a], []], [[a, b], [b]], [[a, a], [a, b]]]) {
  assert.equal(grade(request, missing), 'F');
}
for (const option of ['--test-reporter=./formatter.js', '--test-reporter tap --test-only',
  '--test-reporter=spec --test-reporter-destination ' + b, '--test-skip-pattern ' + b]) {
  assert.equal(credits('node --test ' + option + ' ' + a, 'typed').size, 0);
}
console.log('Disjoint builds', marks, 'five rejected mutants and four parser hazards.');
