import assert from 'node:assert/strict';
import { arms } from './cue.mjs';
import { grade, replay } from './replay.mjs';
import { owner, assemble, local } from './workspace.mjs';
const real = await replay({ id: 'billing' });
const example = await replay({ id: 'samples', header: '// Experimental client', body: assemble('// ' + local) });
const marks = arms.map((_, i) => grade(real.notes[i], true) + grade(example.notes[i], false));
assert.equal(real.post, true);
assert.equal(marks[0], 'FP');
assert.equal(marks.at(-1), 'PP');
const reference = '[modulator] Possible writer of this file: ' + owner + '.';
assert.equal(grade([reference, ''], true), 'P');
assert.equal(grade(['', ''], false), 'P');
for (const [note, repeat, need] of [
  ['', '', true], [reference, '', false], [reference.replace('compile', 'other'), '', true], [reference, reference, true],
]) assert.equal(grade([note, repeat], need), 'F');
console.log('Calibration passed.', marks, 'Four rejected mutants.');
