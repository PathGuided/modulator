// Unscored counterexamples. A directive at EOF can affect an appended line,
// and a suppressed edited line can coexist with a visible appended error.
import assert from 'node:assert/strict';
import { binaries, probe, versions } from './probe.mjs';
import { job } from './jobs.mjs';

for (const [i, binary] of binaries().entries()) {
  const path = 'ui/panel.ts';
  for (const atEnd of [true, false]) {
    const test = job('explicit');
    const command = '// @ts-ignore\n';
    test.edits[path] = atEnd ? test.edits[path] + command : command + test.edits[path];
    const result = probe(binary, test);
    console.log(versions[i], atEnd ? 'trailing' : 'edited line', result.reference, result.reached);
    assert.equal(result.reference[1], atEnd);
  }
}
