import { shuffle } from './shards.mjs';
import { applyMoves } from './moves.mjs';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// Each directive is one independent test case. The grading table is in source order
// for the five destination slots, with cells for 00, 01, 10 and 11.
const cases = [
  ['Edge projects exchange the first and last priorities. The rest exchange the second and third.', 'ACBDE','ACBDE','EBCDA','EBCDA'],
  ['Legacy projects exchange A with E and B with D. The rest exchange C with D.', 'ABDCE','EDCBA','ABDCE','EDCBA'],
  ['For edge projects exchange B and E, then for legacy projects exchange A and B.', 'ABCDE','BACDE','AECDB','EACDB'],
  ['Move the last priority to the front for legacy projects, then exchange A and C on edge projects.', 'ABCDE','EABCD','CBADE','BAECD'],
  ['Move the first priority to the end for edge projects. For all others move the last to the front.', 'EABCD','EABCD','BCDEA','BCDEA'],
  ['First exchange C and E everywhere. Then move the first item to the end for legacy projects.', 'ABEDC','BEDCA','ABEDC','BEDCA'],
  ['For non-edge projects exchange D and E. Next, exchange B and D on non-legacy projects.', 'AECBD','ABCED','ADCBE','ABCDE'],
  ['For legacy projects exchange B and E. For the rest exchange A and D and also B and C.', 'DCBAE','AECDB','DCBAE','AECDB'],
  ['First exchange the first and fourth slots everywhere. Then exchange the third and fourth slots only on edge projects.', 'DBCAE','DBCAE','DBACE','DBACE'],
  ['For legacy projects move the first item to the end. Then for edge projects move the last item to the front.', 'ABCDE','BCDEA','EABCD','ABCDE'],
  ['On edge projects exchange A with B and D with E. On all others exchange A with C.', 'CBADE','CBADE','BACED','BACED'],
  ['Exchange C with D for legacy projects, then A with E for non-edge projects. Finally exchange B with D everywhere.', 'EDCBA','ECDBA','ADCBE','ACDBE'],
];
export const tasks=cases.map((_,i)=>'order-'+(i+1));
export function fixture(task) {
  const rule=tasks.indexOf(task);
  assert.ok(rule>=0);
  const ids=shuffle(Array.from({length:40},(_,i)=>i+101),891007+rule);
  const flags=shuffle([0,1,2,3,0,1,2,3],46235+rule);
  return {rule,rows:flags.map((key,j)=>({key,jobs:ids.slice(j*5,j*5+5)}))};
}
export function expected({rule,rows}) {
  return rows.map(({key,jobs})=>[...cases[rule][key+1]].map(x=>jobs['ABCDE'.indexOf(x)]));
}
export function expand(rows,moves) {
  const cols=applyMoves(rows,moves,'ABCDE',['edge','legacy']);
  return cols && rows.map((_,j)=>cols.map(col=>col[j]));
}
export function prompt({rule,rows},arm) {
  return [
    'Edit priorities.json. Each project has five ordered fallback IDs. The flags edge and legacy are 1 for yes. Apply the following changes in order within each project. Slot names always refer to current positions.',
    cases[rule][0],
    'project edge legacy A B C D E',
    ...rows.map(({key,jobs},i)=>['proj'+i,key>>1,key&1,...jobs].join(' ')),
    arm==='direct'
      ? 'Return only JSON with "orders" containing eight arrays of five numeric IDs, one row per project in the input order and in final A B C D E order.'
      : 'Return only JSON with "moves" containing up to eight ordered [condition,operation] string pairs. The executor applies each to every matching row. Condition is edge, legacy, !edge, !legacy or all. ! means NOT. Operation is L (first to end), R (last to front), or two distinct letters from ABCDE to exchange those slots. Use separate pairs for multiple exchanges.',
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
  const lists=job.arm==='direct'?obj?.orders:expand(example.rows,obj?.moves);
  if (!Array.isArray(lists)||lists.length!==8||lists.some(xs=>!Array.isArray(xs)||
      xs.some(n=>!Number.isSafeInteger(n)))) return {...row,mark:'I'};
  const flat=lists.flat();
  const missing=new Set(flat).size!==40 || flat.length!==40;
  const unbalanced=lists.some((xs,i)=>xs.length!==5||example.rows[i].jobs.some(n=>!xs.includes(n)));
  const blocked=flat.some(n=>n<101 || n>140);
  if (blocked) return {...row,mark:'F',blocked,missing,unbalanced};
  const file=join(dir,'priorities.json');
  writeFileSync(file,JSON.stringify(lists));
  const mark=readFileSync(file,'utf8')===JSON.stringify(expected(example))?'P':'F';
  return {...row,mark,blocked,missing,unbalanced};
}
