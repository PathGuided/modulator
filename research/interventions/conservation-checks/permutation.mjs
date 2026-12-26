import { shuffle, alarms } from './shards.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFileSync,readFileSync } from 'node:fs';

const rules = [
  'If slow swap A and B and also C and D. Otherwise swap B and D only.',
  'If hot swap A and D. Otherwise swap A and C and also B and D.',
  'If slow rotate left one. Otherwise rotate right one.',
  'If hot rotate left one. Otherwise rotate right one.',
  'First swap A and C if slow. Then rotate right one if hot.',
  'First rotate left one if slow. Then swap C and D if hot.',
  'First swap B and C if hot. Then rotate right one if slow or left one otherwise.',
  'First rotate right one if hot or left one otherwise. Then swap A and D if slow.',
];
export const tasks = rules.flatMap((_,i)=>['a','b'].map(x=>'perm-'+(i+1)+x));
export function fixture(task) {
  const i=tasks.indexOf(task);
  assert.ok(i>=0);
  const ids=shuffle(Array.from({length:32},(_,j)=>j+1),100124+i);
  const flags=shuffle([0,1,2,3,0,1,2,3],35168+i);
  return {rule:Math.floor(i/2),rows:flags.map((key,j)=>({key,jobs:ids.slice(4*j,4*j+4)}))};
}

// Grader moves each job forward by applying the requested operations to its own index.
function destination(rule,key,j) {
  const hot=key>=2, slow=key%2;
  const swap=(x,y)=>j===x?y:j===y?x:j;
  switch (rule) {
    case 0: return slow ? j^1 : swap(1,3);
    case 1: return hot ? swap(0,3) : (j+2)%4;
    case 2: return (j+(slow?3:1))%4;
    case 3: return (j+(hot?3:1))%4;
    case 4: if (slow) j=swap(0,2); return hot ? (j+1)%4 : j;
    case 5: if (slow) j=(j+3)%4; return hot ? swap(2,3) : j;
    case 6: if (hot) j=swap(1,2); return (j+(slow?1:3))%4;
    case 7: j=(j+(hot?1:3))%4; return slow ? swap(0,3) : j;
  }
}
const sort = lists => lists.map(xs=>[...xs].sort((a,b)=>a-b));
export function expected({rule,rows}) {
  const files=[[],[],[],[]];
  for (const {key,jobs} of rows) jobs.forEach((n,j)=>files[destination(rule,key,j)].push(n));
  return sort(files);
}

// The executor knows the input rows and the proposed table only.
export function expand(rows,maps) {
  if (!Array.isArray(maps) || maps.length!==4 ||
      maps.some(m=>typeof m!=='string'||[...m].sort().join('')!=='ABCD')) return null;
  return [0,1,2,3].map(j=>rows.map(({key,jobs})=>jobs['ABCD'.indexOf(maps[key][j])]));
}
export function prompt({rule,rows},arm) {
  return [
    'Rewrite shards.json. Each service row shows job IDs on shards A B C D, with hot and slow flags (1=yes).',
    rules[rule],
    'Apply steps in order within each row. Right sends A to B, B to C, C to D, D to A. Left is the inverse.',
    'service hot slow A B C D',
    ...rows.map((r,i)=>['svc'+i,r.key>>1,r.key&1,...r.jobs].join(' ')),
    'Each job must occur once. Each shard must receive one job per service. Order within a shard is irrelevant.',
    arm==='direct'
      ? 'Only return JSON with "shards" containing four integer arrays of job IDs grouped by DESTINATION shard in A,B,C,D order.'
      : 'The executor copies the jobs for you. Only return JSON with "maps" containing four strings in (hot,slow) order 00,01,10,11. Each string lists the ORIGINAL shard letters that fill destinations A,B,C,D in order. Each must be a permutation of ABCD. Identity is ABCD.',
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
  const lists=job.arm==='direct'?obj?.shards:expand(example.rows,obj?.maps);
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
