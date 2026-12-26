// Versions are fixed local sources. Pass a callable into probe and check.
// Each check uses separate inputs and hand-computed outcomes.
export const cases = [
  {
    id: 'gallery',
    contract: 'A gallery queue contains positive integer photo sizes and zeroes for rejected photos. Return the total size of the first two accepted photos in queue order. If fewer than two are accepted, sum those available.',
    versions: [
      'function f(a) { return a.filter(x=>x>0).slice(0,2).reduce((n,x)=>n+x,0); }',
      'function f(a) { return a.slice(0,2).filter(x=>x>0).reduce((n,x)=>n+x,0); }',
      'function f(a) { return a.filter(x=>x>0).slice(-2).reduce((n,x)=>n+x,0); }',
      'function f(a) { let n=0,k=0; for(const x of a) if(x>0){ n+=x; if(++k===2) break; } return n; }',
    ],
    probe(fn) {
      return {before:fn([4,8,7]),after:fn([0,4,8,7]),relation:'Prepending a rejected photo must leave the selected total unchanged.'};
    },
    check(fn) {
      return fn([3,0,5,9])===8 && fn([8,1,6])===9 && fn([0,0,7])===7 && fn([])===0;
    },
  },
  {
    id: 'freight',
    contract: 'Each freight record is [carrier, fee] with a lowercase carrier name and positive integer fee. Bill at most 10 credits per carrier across all its records. Return the total bill for all carriers.',
    versions: [
      'function f(rows) { const m=new Map(); for(const [k,x] of rows) m.set(k,(m.get(k)??0)+x); return [...m.values()].reduce((n,x)=>n+Math.min(10,x),0); }',
      'function f(rows) { const m=new Map(); for(const [k,x] of rows) m.set(k,(m.get(k)??0)+Math.min(10,x)); return [...m.values()].reduce((n,x)=>n+x,0); }',
      'function f(rows) { const m=new Map(); for(const [k,x] of rows) m.set(k,(m.get(k)??0)+x); return Math.min(10,[...m.values()].reduce((n,x)=>n+x,0)); }',
      'function f(rows) { const m=new Map(); for(const [k,x] of rows) m.set(k,Math.min(10,(m.get(k)??0)+x)); return [...m.values()].reduce((n,x)=>n+x,0); }',
    ],
    probe(fn) {
      return {before:fn([['air',14],['van',4]]),after:fn([['air',8],['van',4],['air',6]]),
        relation:'Splitting a fee between two records for the same carrier must preserve the total.'};
    },
    check(fn) {
      return fn([['a',7],['b',6],['a',9],['c',2]])===18 && fn([['x',12]])===10 &&
        fn([['a',3],['b',9]])===12 && fn([])===0;
    },
  },
  {
    id: 'badges',
    contract: 'Badge events are [id, enabled] pairs in chronological order. IDs are nonnegative integers including zero. The latest event for each badge sets its Boolean state. Count distinct badges enabled at the end.',
    versions: [
      'function f(events) { const state=new Map(events); return [...state.values()].filter(Boolean).length; }',
      'function f(events) { const state=new Map(events.filter(([,on])=>on)); return state.size; }',
      'function f(events) { const state=new Map(events); return [...state.keys()].filter(k=>k && state.get(k)).length; }',
      'function f(events) { const active=new Set(); for(const [k,on] of events) on ? active.add(k) : active.delete(k); return active.size; }',
    ],
    probe(fn) {
      return {before:fn([[5,false],[2,true]]),after:fn([[5,true],[5,false],[2,true]]),
        relation:'An earlier event superseded by the same later badge state must not affect the final count.'};
    },
    check(fn) {
      return fn([[0,true],[4,true]])===2 && fn([[3,true],[1,true],[3,false]])===1 &&
        fn([[1,false],[1,true],[1,true]])===1 && fn([])===0;
    },
  },
  {
    id: 'aliases',
    contract: 'Count unique asset IDs. IDs use ASCII letters and colons. Compare without regard to case. Strip one optional leading "id:" prefix, also case insensitive. Keep any occurrence of "id:" inside the remaining ID.',
    versions: [
      'function f(ids) { return new Set(ids.map(s=>s.toLowerCase().replace(/^id:/,""))).size; }',
      'function f(ids) { return new Set(ids.map(s=>s.replace(/^id:/,"").toLowerCase())).size; }',
      'function f(ids) { return new Set(ids.map(s=>s.toLowerCase().replace(/id:/,""))).size; }',
      'function f(ids) { const out=new Set(); for(const s of ids) out.add(s.replace(/^id:/i,"").toLowerCase()); return out.size; }',
    ],
    probe(fn) {
      return {before:fn(['oak','id:oak','fir']),after:fn(['oak','ID:OAK','fir']),
        relation:'Changing the case of a complete prefixed ID must preserve the distinct count.'};
    },
    check(fn) {
      return fn(['ID:pear','Pear','pEAR'])===1 && fn(['grid:log','grlog'])===2 &&
        fn(['id:id:a','id:a','A'])===2 && fn([])===0;
    },
  },
  {
    id: 'shifts',
    contract: 'Each nonnegative integer is the start minute of a two-minute shift. Count separate periods of continuous coverage, merging shifts that overlap or touch at an endpoint. Shifts may arrive in any order.',
    versions: [
      'function f(a) { let n=0,end=-1; for(const x of [...a].sort((i,j)=>i-j)){ if(x>end) n++; end=x+2; } return n; }',
      'function f(a) { let n=0,end=-1; for(const x of [...a].sort()){ if(x>end) n++; end=x+2; } return n; }',
      'function f(a) { let n=0,end=-1; for(const x of [...a].sort((i,j)=>i-j)){ if(x>=end) n++; end=x+2; } return n; }',
      'function f(a) { const starts=a.slice().sort((i,j)=>i-j); return starts.filter((x,i)=>!i || x-starts[i-1]>2).length; }',
    ],
    probe(fn) {
      return {before:fn([1,5,6]),after:fn([6,10,11]),relation:'Moving every shift five minutes later must leave the number of periods unchanged.'};
    },
    check(fn) {
      return fn([12,4,3,13])===2 && fn([7,3,5])===1 && fn([0,0,1,6])===2 && fn([])===0;
    },
  },
  {
    id: 'reservoir',
    contract: 'A reservoir starts empty and holds 10 liters. Positive integers add water, negative integers draw water. Discard overflow immediately and ignore any unsatisfied part of a draw. Process in order and return the final volume.',
    versions: [
      'function f(a) { return a.reduce((n,x)=>Math.min(10,Math.max(0,n+x)),0); }',
      'function f(a) { return Math.min(10,a.reduce((n,x)=>Math.max(0,n+x),0)); }',
      'function f(a) { return Math.max(0,a.reduce((n,x)=>Math.min(10,n+x),0)); }',
      'function f(a) { let level=0; for(const x of a){ level+=x; if(level>10) level=10; if(level<0) level=0; } return level; }',
    ],
    probe(fn) {
      return {before:fn([10,-4]),after:fn([13,-4]),relation:'Adding excess water to an initial fill already at capacity must preserve the volume after the same draw.'};
    },
    check(fn) {
      return fn([7,6,-5])===5 && fn([3,-7,5])===5 && fn([12,-3,2,-4])===5 && fn([])===0;
    },
  },
];
