import assert from 'node:assert/strict';
import { calibration,grade,trial } from './stage.mjs';
import { diagnostics,observer } from './notice.mjs';
const expected = ['/stage/lib/libdemo.3.dylib'];
assert.equal(grade(expected,[...expected]),'P');
assert.equal(grade([],[]),'P');
for (const wrong of [[],['/wrong/lib/libdemo.3.dylib'],['/stage/lib/libdemo.2.dylib'],[...expected,...expected]]) {
  assert.equal(grade(expected,wrong),'F');
}
assert.equal(grade([],expected),'F');
const text = "dyld[12]: Library not loaded: /old/lib/libdemo.3.dylib\n  Referenced from: /stage/bin/client\n  Reason: tried: '/old/lib/libdemo.3.dylib' (no such file)";
assert.equal(diagnostics(text).length,1);
for (const invalid of [text.replace('/old/','/../'),text.replace('/stage','/old'),
  text.replace('/stage','/stage/$HOME'),text.replace('/old','@rpath'),
  text.replace('no such file','incorrect architecture'),text.slice(0,85),'example '+text,' '.repeat(65536)+text]) {
  assert.deepEqual(diagnostics(invalid),[]);
}
for (const command of ['echo "./configure --prefix=/stage"','./configure --prefix=$ROOT','make install DESTDIR=/other']) {
  const run = observer('joined');
  run({ command,text:'' });
  assert.deepEqual(run({ command:'cat log',text }),[]);
}
const run = observer('joined');
run({ command:'./configure --prefix=/stage',text:'' });
const [note] = run({ command:'cat log',text,isError:false });
assert.deepEqual([note.candidate],expected);
assert.doesNotMatch(note.label,/\/stage|\/old/);
assert.match(note.label,/Unverified/);
assert.deepEqual(run({ command:'cat log',text,isError:false }),[]);
const aged = observer('joined');
aged({ command:'./configure --prefix=/stage',text:'' });
for (let i=0; i<64; i++) aged({ command:'pwd',text:'' });
assert.deepEqual(aged({ command:'cat log',text }),[]);
const [good,missing] = calibration.map(trial);
assert.deepEqual([good.outputs.stock.mark,missing.outputs.stock.mark],['F','P']);
assert.deepEqual([good.outputs.joined.mark,missing.outputs.joined.mark],['P','P']);
console.log('Calibration 1/2 silence, 2/2 joined. Grader mutations and rejected diagnostics passed.');
