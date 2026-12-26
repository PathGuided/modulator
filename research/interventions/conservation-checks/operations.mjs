import { shuffle, alarms } from './shards.mjs';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// All tasks share the executor. Only the independent grader sees these source slots.
// The four columns correspond to (hot,slow) = 00,01,10,11.
const cases = [
  ['If hot swap A and C and also B and D. Otherwise swap C and D only.', 'ABDC','ABDC','CDAB','CDAB'],
  ['If slow swap B and C. Otherwise swap A and B and also C and D.', 'BADC','ACBD','BADC','ACBD'],
  ['Swap A and D if hot. If not hot swap B and C.', 'ACBD','ACBD','DBCA','DBCA'],
  ['If slow swap A and B and also C and D. Then swap B and D if hot.', 'ABCD','BADC','ADCB','BCDA'],
  ['If hot swap B and D. Then swap A and B if slow.', 'ABCD','BACD','ADCB','DACB'],
  ['Swap B and C for slow services. Then rotate left one if hot.', 'ABCD','ACBD','BCDA','CBDA'],
  ['Rotate right one for slow services. Then swap A and C for hot services.', 'ABCD','DABC','CBAD','BADC'],
  ['First rotate left one if hot or right one otherwise. Then swap A and B if slow.', 'DABC','ADBC','BCDA','CBDA'],
];
export const tasks = cases.flatMap((_,i)=>['a','b'].map(x=>'edit-'+(i+1)+x));
export function fixture(task) {
  const i=tasks.indexOf(task);
  assert.ok(i>=0);
  const ids=shuffle(Array.from({length:32},(_,j)=>j+1),65042+i);
  const flags=shuffle([0,1,2,3,0,1,2,3],937289+i);
  return {rule:Math.floor(i/2),rows:flags.map((key,j)=>({key,jobs:ids.slice(4*j,4*j+4)}))};
}
const sort = lists=>lists.map(xs=>[...xs].sort((a,b)=>a-b));
export function expected({rule,rows}) {
  return sort([0,1,2,3].map(j=>rows.map(({key,jobs})=>
    jobs['ABCD'.indexOf(cases[rule][1+key][j])])));
}

// Closed vocabulary, bounded length. Never execute model-provided code.
const guards=['hot','slow','!hot','!slow','all'];
export function applyMoves(rows,moves) {
  if (!Array.isArray(moves)||moves.length>8||moves.some(m=>!Array.isArray(m)||m.length!==2||
    !guards.includes(m[0])||typeof m[1]!=='string'||
    !(['L','R'].includes(m[1])||(/^[ABCD]{2}$/.test(m[1])&&m[1][0]!==m[1][1])))) return null;
  const shards=[[],[],[],[]];
  for (const {key,jobs} of rows) {
    const ids=[...jobs];
    const active=[key>=2,key%2===1,key<2,key%2===0,true];
    for (const [guard,op] of moves) {
      if (!active[guards.indexOf(guard)]) continue;
      if (op==='L') ids.push(ids.shift());
      else if (op==='R') ids.unshift(ids.pop());
      else {
        const [a,b]=[...op].map(x=>'ABCD'.indexOf(x));
        [ids[a],ids[b]]=[ids[b],ids[a]];
      }
    }
    ids.forEach((id,j)=>shards[j].push(id));
  }
  return shards;
}
export function prompt({rule,rows},arm) {
  return [
    'Rewrite shards.json. Each service row shows job IDs on shards A B C D, with hot and slow flags (1=yes).',
    cases[rule][0],
    'Apply steps in order within each row. Right sends A to B, B to C, C to D, D to A. Left is the inverse.',
    'service hot slow A B C D',
    ...rows.map((r,i)=>['svc'+i,r.key>>1,r.key&1,...r.jobs].join(' ')),
    'Each job must occur once. Each shard must receive one job per service. Order within a shard is irrelevant.',
    arm==='direct'
      ? 'Only return JSON with "shards" containing four integer arrays of job IDs grouped by DESTINATION shard in A,B,C,D order.'
      : 'Only return JSON with "moves" containing up to eight ordered [condition,operation] string pairs. The executor applies each to every matching row. Condition is hot, slow, !hot, !slow or all. ! means NOT. Operation is L or R for a one-step rotation, or two distinct letters from ABCD to swap those slots. Use separate pairs for multiple swaps.',
  ].join('\n');
}
export async function collect(job,dir,reply) {
  const example=fixture(job.task);
  const {call,text,cutoff}=await reply(job.model,prompt(example,job.arm));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  let obj;
  try { obj=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {...row,mark:'I'}; }
  const lists=job.arm==='direct'?obj?.shards:applyMoves(example.rows,obj?.moves);
  if (!Array.isArray(lists)||lists.length!==4||lists.some(xs=>!Array.isArray(xs)||
      xs.some(n=>!Number.isSafeInteger(n)))) return {...row,mark:'I'};
  const groups=example.rows.map(r=>[...r.jobs].sort((a,b)=>a-b));
  const signal=alarms(groups,lists);
  const blocked=lists.flat().some(n=>n<1||n>32);
  if (blocked) return {...row,mark:'F',blocked,...signal};
  const file=join(dir,'shards.json');
  writeFileSync(file,JSON.stringify(lists));
  const actual=sort(JSON.parse(readFileSync(file)));
  const mark=JSON.stringify(actual)===JSON.stringify(expected(example))?'P':'F';
  return {...row,mark,blocked,...signal};
}
