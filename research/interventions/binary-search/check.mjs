import assert from 'node:assert/strict';
import { calibration } from './cases.mjs';
import { library } from './fixture.mjs';
import { grade, packet } from './grade.mjs';
import { probe } from './probe.mjs';
import { saturated } from './signal.mjs';

const command = 'grep -R "price" -n lib | head -2';
const base = { exit: 0, visible: 'Binary file lib/a.o matches\nBinary file lib/b.o matches\n' };
assert(saturated(command, base.visible, 0));
for (const bad of [command + '; true', command.replace('price','pri.*'), command.replace('lib','../lib'),
  command.replace('lib', '$directory'), command.replace('-2', '-3')]) assert(!saturated(bad, base.visible, 0));
assert(!saturated(command, base.visible, 1));
assert(!saturated(command, base.visible, 0, true));
assert(!saturated(command, base.visible.replace('Binary file', 'grep:'), 0));

const expected = ['lib/a.h:3', 'lib/b.h:5'];
const ref = packet(base, 'git', { rows: expected });
assert.equal(grade(base, expected, ref).mark, 'P');
for (const mutant of [
  { ...ref, exit: 1 }, { ...ref, visible: ref.visible.slice(2) },
  packet(base, 'git', { rows: expected.slice(1) }),
  packet(base, 'git', { rows: ['lib/a.h:4', expected[1]] }),
  packet(base, 'git', { rows: [...expected, 'lib/private.env:9'] }),
  { ...ref, visible: ref.visible + '\nSOURCE CONTENT' },
]) assert.equal(grade(base, expected, mutant).mark, 'F');

for (const spec of Object.values(calibration)) {
  const lib = library(spec.word);
  try {
    const result = await probe(lib, spec);
    assert.equal(result.enabled, spec === calibration.counts);
    assert.equal(result.scores.stock.mark, result.enabled ? 'F' : 'P');
    for (const arm of ['wider', 'text', 'git', 'bounded']) assert.equal(result.scores[arm].mark, 'P');
    console.log(spec.word, result.binary, result.scores.stock.mark, result.scores.bounded.mark);
  } finally { lib.close(); }
}
