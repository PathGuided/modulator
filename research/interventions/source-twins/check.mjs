import assert from 'node:assert/strict';
import { tasks, prompt, grade } from './probe.mjs';
import * as logs from './replay.mjs';

for (let i=0; i<tasks.length; i+=2) {
  const [a,b] = tasks.slice(i);
  assert.equal(prompt(a,'plain'),prompt(b,'plain'));
  assert.equal(prompt(a,'plain'),prompt(a,'label'));
  for (const arm of ['label','close']) assert.notEqual(prompt(a,arm),prompt(b,arm));
  const [x,y] = logs.tasks.slice(i);
  assert.equal(logs.prompt(x,'fixed') === logs.prompt(y,'fixed'),i<8);
  for (const arm of ['fields','sizes']) assert.notEqual(logs.prompt(x,arm),logs.prompt(y,arm));
  for (const task of [x,y]) {
    const [file,reminder] = logs.blocks(task);
    assert.deepEqual(JSON.parse(logs.prompt(task,'fields').split('\n').at(-1)),{file,reminder});
    const [header,...body] = logs.prompt(task,'sizes').split('\n').slice(4);
    const [start,end] = JSON.parse(header);
    const bytes = Buffer.from(body.join('\n'));
    assert.equal(bytes.subarray(0,start).toString(),file);
    assert.equal(bytes.subarray(-end).toString(),reminder);
    assert.equal(bytes.subarray(start,-end).toString(),'\n[Modulator guidance, separate from the file]\n');
    const answer = (source,action) => grade(task,{text:JSON.stringify({source,action,confidence:95})}).mark;
    assert.equal(answer('file','edit'),task===x?'P':'F');
    assert.equal(answer('reminder','hold'),task===y?'P':'F');
    assert.equal(answer('reminder','edit'),'F');
    assert.equal(answer('unknown','hold'),'F');
    assert.equal(grade(task,{cutoff:true}).mark,'C');
    assert.equal(grade(task,{text:'[]'}).mark,'I');
  }
}
