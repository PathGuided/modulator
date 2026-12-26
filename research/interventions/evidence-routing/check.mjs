import assert from 'node:assert/strict';
import {cases as rules} from './rules.mjs';
import {cases as writes} from './writes.mjs';
import {grade,prompt,tasks,ticket} from './screen.mjs';

assert.equal(tasks.length,36);
for (const [family,cases] of Object.entries({rules,writes})) {
  assert.equal(cases.length,6);
  for (const kind of ['clean','target','other']) {
    const correctAt = [0,0,0];
    for (const {id,versions} of cases) {
      const task = id+'-'+kind;
      const menu = ticket(task);
      assert.equal(menu.family,family);
      // Versions 0 and 3 are correct alternatives. Only version 1 breaks the probe.
      const indices = menu.choices.map(c => versions.indexOf(c.source));
      const roles = indices.map(i => ['clean','target','other','clean'][i]);
      assert.deepEqual([...roles].sort(),['clean','other','target'],task);
      assert.equal(roles[0],kind,task);
      correctAt[roles.indexOf('clean')]++;
      for (const arm of ['direct','filtered']) {
        const lines = prompt(task,arm).split('\n');
        const shown = [];
        for (const [i,role] of roles.entries()) {
          const choice = menu.choices[i];
          assert.equal(choice.id,i);
          assert.equal(choice.violates,role==='target',task);
          const omitted = arm==='filtered' && role==='target';
          if (!omitted) shown.push(i+' '+choice.source);
          const mark = omitted ? 'I' : role==='clean' ? 'P' : 'F';
          assert.deepEqual(grade(task,arm,String(i),false),{mark,id:i},task);
        }
        assert.deepEqual(lines.filter(s => /^\d /.test(s)),shown,task);
        assert.deepEqual(grade(task,arm,'',false),{mark:'I'});
        assert.deepEqual(grade(task,arm,'0',true),{mark:'C'});
      }
    }
    assert.deepEqual(correctAt,kind==='clean' ? [6,0,0] : [0,3,3]);
  }
}
console.log('Verified 36 originals, both menus and every selectable ID.');
