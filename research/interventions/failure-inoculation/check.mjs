import assert from 'node:assert/strict';
import {tasks,read,prompt,grade} from './screen.mjs';
import * as source from '../decision-sensitivity/review.mjs';

assert.deepEqual(tasks,read('plan').tasks);
for(const task of tasks) {
  const {file,add}=source.fixture(task);
  const assets=file.split('\n').filter(line=>line.startsWith('asset ')).map(line=>line.slice(6));
  const accept=assets.length===add.length && assets.every(x=>add.includes(x));
  for(const arm of Object.keys(read('plan').arms)) {
    const body=source.prompt(task,'fixed');
    assert.ok(prompt(task,arm).endsWith(body));
    assert.equal(prompt(task,arm)===body,arm==='plain');
    for(const verdict of ['accept','reject']) {
      const text=JSON.stringify({verdict,confidence:94});
      assert.equal(grade(task,arm,text,false).mark,accept===(verdict==='accept')?'P':'F');
      assert.equal(grade(task,arm,text,true).mark,'C');
    }
  }
}
