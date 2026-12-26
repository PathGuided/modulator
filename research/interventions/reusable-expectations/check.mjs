import assert from 'node:assert/strict';
import { grade, parse, sets, witness } from './screen.mjs';
import { select } from '../test-recognition/rotation.mjs';

assert.equal(parse('mask','001011',false),'001011');
assert.equal(parse('mask','010110 extra',false),'I');
assert.equal(parse('mask','001011',true),'C');
assert.equal(witness('111001',[true,false,false,true,false,true]),2);
assert.equal(witness('111001',[true,true,true,false,false,true]),0);
assert.equal(select({fast:0,fastReverse:0}).mirror,'fast');
assert.equal(select({fast:0,fastReverse:1}).mirror,'slow');
assert.deepEqual(select({}),{mirror:'slow',identical:'slow',rotate:'slowReverse',retry:'slowRepeat'});

// Stress a single bad expectation without involving the model. Every bit is
// flipped once per contract. Missing a correct expectation can be invisible.
for (const [name,cases] of Object.entries(sets)) {
  let invisible = 0, both = 0, alarms = 0, missed = 0;
  for (const c of cases) {
    const mask = c.valid.map(Number).join('');
    assert.equal(grade(c.id,{mask}).mark,'P');
    assert.equal(grade(c.id,{mask:'C'}).mark,'C');
    assert.equal(grade(c.id,{correct:'C',buggy:'I'}).mark,'C');
    assert.equal(grade(c.id,{correct:'0',buggy:'0'}).mark,'F');
    for (let i=0;i<6;i++) {
      const flip = mask.slice(0,i)+Number(!c.valid[i])+mask.slice(i+1);
      const {mark,reviews:[clean,faulty]} = grade(c.id,{mask:flip});
      assert.equal(clean.mark==='F',!c.valid[i]);
      if (mark==='P') invisible++;
      if (clean.mark==='F') alarms++;
      if (faulty.mark==='F') missed++;
      if (clean.mark==='F' && faulty.mark==='F') both++;
    }
  }
  assert.equal(invisible+alarms+missed-both,6*cases.length);
  console.log(name,{flips:6*cases.length,invisible,alarms,missed,both});
}
