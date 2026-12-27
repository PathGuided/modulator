import assert from 'node:assert/strict';
import { session, script, tool, text, tasks } from './host.mjs';
import { grade, project, source, targets } from './tasks.mjs';
import { arms, deliver, notes } from './pointer.mjs';

for (const id of tasks) {
  const p = project(id);
  for (const [i,d] of p.data.entries()) {
    const rows = p.list.filter(r=>id === 'renew' ?
      r.group === d.group && r.enabled && r.release === 'current' : r.code === 'ship-' + (144+i));
    assert.deepEqual(rows.map(r=>r.code+'@'+r.rack),p.expected[i].routes);
  }
  const correct = p.expected.map(x=>JSON.stringify(x));
  assert.equal(grade(p,correct),'P');
  for (const bad of [p.data, p.expected.toReversed(),
    p.expected.map(d=>({...d,retries:0})),
    p.expected.map(d=>({...d,routes:d.routes.slice(1)})),
    p.expected.map(d=>({...d,routes:[...d.routes,'bogus']}))]) {
    assert.equal(grade(p,bad.map(d=>JSON.stringify(d))),'F');
  }
  const raw = p.files[source];
  const stock = deliver(raw,'stock',true);
  for (const arm of arms) {
    const pointer = deliver(raw,arm,true);
    assert.equal(pointer.content,stock.content.replace(notes.stock,notes[arm]));
    assert.deepEqual(deliver(raw,arm,false),stock);
    const steps = [
      [tool('one','read',{path:pointer.artifact})],
      [tool('range','read',{path:pointer.artifact,offset:53,limit:5})],
      targets.map((path,i)=>tool('set'+i,'edit',{path,edits:[{oldText:p.files[path],newText:correct[i]}]})),
      [text('Updated.')],
    ];
    const result = await session(id,arm,{ complete:async ctx => {
      if (steps.length===3) assert.equal(ctx.messages.at(-1).content[0].text,raw);
      if (steps.length===2) assert(ctx.messages.at(-1).content[0].text.startsWith(raw.split('\n').slice(52,57).join('\n')));
      return script(steps.shift());
    }});
    assert.equal(result.mark,'P');
    assert.deepEqual(result.actions.map(r=>r.kind),['copy','copy','edit','edit']);
    assert.equal(result.actions[0].whole,true);
    assert.equal(result.actions[1].whole,false);
    console.log(id,arm,result.mark,result.actions[0].bytes);
  }
}
for (const outside of ['a\n'.repeat(1901), ('β'.repeat(32)+'\n').repeat(805)]) {
  assert.deepEqual(deliver(outside,'fit',true),deliver(outside,'stock',true));
}
