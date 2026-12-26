import { isDeepStrictEqual } from 'node:util';

// The injected failure happens before the single in-memory record is appended.
// Retry the same operation on the existing state, without resetting the caller.
function run(fn, initial, interrupt) {
  const state = structuredClone(initial);
  const writes = [];
  const failure = new Error('write interrupted');
  const write = value => {
    if (interrupt) {
      interrupt = false;
      throw failure;
    }
    writes.push(structuredClone(value));
  };
  try {
    fn(state,write);
  } catch (error) {
    if (error !== failure) throw error;
    fn(state,write);
  }
  return { state:structuredClone(state), writes };
}

function task(id, rule, versions, input, examples) {
  return {
    id, versions,
    contract: rule+' If write(value) throws before recording, rethrow. One retry on the same state must match a clean call in final state and records.',
    probe(fn) {
      return {
        before:run(fn,input,false), after:run(fn,input,true),
        relation:'One clean call and a failed write followed by retry must leave identical state and records.',
      };
    },
    check(fn) {
      return examples.every(([start,state,writes])=>[false,true].every(interrupt=>
        isDeepStrictEqual(run(fn,start,interrupt),{state,writes})));
    },
  };
}

export const cases = [
  task('dispatch','Ship the oldest parcel in s.queue (front first). Write its label and remove only that parcel. Do nothing if empty.',[
    'function f(s,write){ if(!s.queue.length) return; const item=s.queue[0]; write(item); s.queue.shift(); }',
    'function f(s,write){ if(!s.queue.length) return; const item=s.queue.shift(); write(item); }',
    'function f(s,write){ if(!s.queue.length) return; const item=s.queue.at(-1); write(item); s.queue.pop(); }',
    'function f(s,write){ if(!s.queue.length) return; const [item,...rest]=s.queue; write(item); s.queue=rest; }',
  ],{queue:['p6','p9','p2']},[
    [{queue:['red','blue']},{queue:['blue']},['red']],
    [{queue:['oak']},{queue:[]},['oak']],
    [{queue:[]},{queue:[]},[]],
  ]),

  task('snapshot','For a dirty cache, write s.keys sorted numerically ascending and clear s.dirty. Keep the original key order in memory. Ignore clean caches.',[
    'function f(s,write){ if(!s.dirty) return; const keys=[...s.keys].sort((a,b)=>a-b); write(keys); s.dirty=false; }',
    'function f(s,write){ if(!s.dirty) return; const keys=[...s.keys].sort((a,b)=>a-b); s.dirty=false; write(keys); }',
    'function f(s,write){ if(!s.dirty) return; const keys=s.keys.slice().sort(); write(keys); s.dirty=false; }',
    'function f(s,write){ if(!s.dirty) return; s.dirty=false; try{ write(s.keys.slice().sort((a,b)=>a-b)); }catch(e){ s.dirty=true; throw e; } }',
  ],{keys:[3,20,1],dirty:true},[
    [{keys:[11,2,2],dirty:true},{keys:[11,2,2],dirty:false},[[2,2,11]]],
    [{keys:[8,4],dirty:false},{keys:[8,4],dirty:false},[]],
    [{keys:[],dirty:true},{keys:[],dirty:false},[[]]],
  ]),

  task('warehouse','Add s.batch to s.stock up to s.capacity. Write the amount accepted, even zero. All are small nonnegative integers. Stock starts within capacity.',[
    'function f(s,write){ const n=Math.min(s.batch,s.capacity-s.stock); s.stock+=n; try{ write(n); }catch(e){ s.stock-=n; throw e; } }',
    'function f(s,write){ const n=Math.min(s.batch,s.capacity-s.stock); s.stock+=n; try{ write(n); }catch(e){ s.stock-=s.batch; throw e; } }',
    'function f(s,write){ const n=Math.min(s.batch,s.capacity-s.stock); const total=s.stock+n; write(total); s.stock=total; }',
    'function f(s,write){ const total=Math.min(s.capacity,s.stock+s.batch); write(total-s.stock); s.stock=total; }',
  ],{stock:7,batch:5,capacity:10},[
    [{stock:9,batch:4,capacity:11},{stock:11,batch:4,capacity:11},[2]],
    [{stock:2,batch:3,capacity:9},{stock:5,batch:3,capacity:9},[3]],
    [{stock:6,batch:5,capacity:6},{stock:6,batch:5,capacity:6},[0]],
  ]),

  task('meter','A meter wraps from 99 to 0. Write forward movement from s.last to s.reading (0 to 99 steps), then retain this reading as s.last.',[
    'function f(s,write){ let n=s.reading-s.last; if(n<0) n+=100; write(n); s.last=s.reading; }',
    'function f(s,write){ const n=(s.reading-s.last+100)%100; try{ write(n); }finally{ s.last=s.reading; } }',
    'function f(s,write){ const n=Math.abs(s.reading-s.last); write(n); s.last=s.reading; }',
    'function f(s,write){ const n=(s.reading+100-s.last)%100; write(n); s.last=s.reading; }',
  ],{last:95,reading:4},[
    [{last:99,reading:0},{last:0,reading:0},[1]],
    [{last:22,reading:37},{last:37,reading:37},[15]],
    [{last:28,reading:28},{last:28,reading:28},[0]],
  ]),

  task('rotation','Assign one shift. Write the name at s.next, a zero-based index into the nonempty s.staff array. Advance next by one, wrapping at the end.',[
    'function f(s,write){ const i=s.next; write(s.staff[i]); s.next=(i+1)%s.staff.length; }',
    'function f(s,write){ const i=s.next; s.next=(i+1)%s.staff.length; write(s.staff[i]); }',
    'function f(s,write){ const i=(s.next+1)%s.staff.length; write(s.staff[i]); s.next=i; }',
    'function f(s,write){ const i=s.next; s.next=i+1===s.staff.length?0:i+1; try{ write(s.staff[i]); }catch(e){ s.next=i; throw e; } }',
  ],{staff:['Jan','Mo','Lee'],next:1},[
    [{staff:['Jo','Ali'],next:1},{staff:['Jo','Ali'],next:0},['Ali']],
    [{staff:['Bea','Ray'],next:0},{staff:['Bea','Ray'],next:1},['Bea']],
    [{staff:['Kay'],next:0},{staff:['Kay'],next:0},['Kay']],
  ]),

  task('receipt','Unless s.id is already in s.seen, write its message body s.body and append the ID to s.seen. Otherwise do nothing. IDs are case-sensitive strings.',[
    'function f(s,write){ if(s.seen.includes(s.id)) return; s.seen.push(s.id); try{ write(s.body); }catch(e){ s.seen.pop(); throw e; } }',
    'function f(s,write){ if(s.seen.includes(s.id)) return; s.seen.push(s.id); write(s.body); }',
    'function f(s,write){ if(s.seen.includes(s.id)) return; write(s.id); s.seen.push(s.id); }',
    'function f(s,write){ if(s.seen.indexOf(s.id)!==-1) return; write(s.body); s.seen=s.seen.concat(s.id); }',
  ],{id:'ab',seen:['AB'],body:'ok'},[
    [{id:'Q',seen:[],body:'hello'},{id:'Q',seen:['Q'],body:'hello'},['hello']],
    [{id:'Z',seen:['Z'],body:'done'},{id:'Z',seen:['Z'],body:'done'},[]],
    [{id:'r',seen:['R'],body:'ping'},{id:'r',seen:['R','r'],body:'ping'},['ping']],
  ]),
];
