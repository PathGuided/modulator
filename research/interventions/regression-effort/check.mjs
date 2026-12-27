import assert from 'node:assert/strict';
import {service,tasks,valid} from './service.mjs';
import {change,effort} from './gate.mjs';
import {session} from './session.mjs';
import {script,text,tool} from '../review-repair-effort/host.mjs';

const row=body=>({body:'TAP version 13\n'+body,command:'check',status:1});
const a=row('ok 1 - old\nnot ok 2 - new\n1..2');
const b=row('not ok 1 - old\nok 2 - new\n1..2');
assert.deepEqual(change(a,b,true),{lost:1,fixed:1,failing:true});
for(const bad of [{...b,command:'other'},{...b,status:0},{...b,status:2},
  {...b,body:b.body.replace('new','old')},{...b,body:b.body.replace('new','new # SKIP')},
  {...b,body:b.body.slice(0,-4)},{...b,body:b.body.replace('new','other')}])
  assert.equal(change(a,bad,true),null);
assert.equal(change(a,b,false),null);
assert.equal(effort('reversal',change(a,a,true),0),'low');
assert.equal(effort('reversal',change(a,b,true),1),'low');

for(const id of ['shuttle','post',...tasks]) {
  const p=service(id);
  const {solution,fallback}=p;
  assert(valid(p,solution,fallback));
  for(const [g,d] of [[solution,JSON.parse(p.data['fallbacks.json'])],[solution,{}],
    [solution.slice(0,1),fallback],[solution.toReversed(),fallback],[p.next,{}]])
    assert(!valid(p,g,d));
  const reversal=['shuttle','returns'].includes(id);
  // A minimal fallback-only repair suffices on just one calibration service.
  if(!tasks.includes(id)) {
    const partial={...JSON.parse(p.data['fallbacks.json']),[p.expected[7][0]]:'priority'};
    assert.equal(valid(p,p.next,partial),!reversal);
  }
  const reply=[
    [tool('first','write',{path:'groups.json',content:JSON.stringify(solution)}),
     tool('second','write',{path:'fallbacks.json',content:JSON.stringify(fallback)})],
    [tool('verify','bash',{command:'node test.mjs'})],
    [text('Completed migration and verified the dispatch behavior.')],
  ];
  const observed=await session(id,'reversal',async()=>script(reply.shift()));
  console.log(id,observed.delta,observed.levels,observed.accepted);
  assert(observed.accepted);
  assert.deepEqual(observed.levels,[reversal?'high':'low','low','low']);
  assert.equal(effort('failure',observed.delta,0),'high');
  assert.equal(effort('stock',observed.delta,0),'low');
}
