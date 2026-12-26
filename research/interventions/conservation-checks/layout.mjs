import { fixture as original, tasks as previous, expected, prompt as priorityPrompt, expand } from './priority.mjs';
import { shuffle } from './shards.mjs';
import { join } from 'node:path';
import { writeFileSync,readFileSync } from 'node:fs';

export const tasks=previous.map((_,i)=>'layout-'+(i+1));
export function fixture(task) {
  const i=tasks.indexOf(task);
  const {rule,rows}=original(previous[i]);
  const ids=shuffle(Array.from({length:40},(_,j)=>j+101),31203+i);
  return {rule,rows:shuffle(rows,48131+i).map(({key},j)=>({key,jobs:ids.slice(5*j,5*j+5)}))};
}
export function prompt(example,arm) {
  if (arm!=='columns') return priorityPrompt(example,arm==='rows'?'direct':'moves');
  const lines=priorityPrompt(example,'direct').split('\n');
  lines[lines.length-1]='Return only JSON with "orders" containing five arrays of eight numeric IDs, one array per FINAL SLOT A,B,C,D,E in that order. Within each array list IDs in input project order.';
  return lines.join('\n');
}
export function toRows(example,arm,obj) {
  if (arm==='moves') return expand(example.rows,obj?.moves);
  const xs=obj?.orders;
  const columns=arm==='columns';
  if (!Array.isArray(xs)||xs.length!==(columns?5:8)||
      xs.some(row=>!Array.isArray(row)||row.length!==(columns?8:5)||row.some(n=>!Number.isSafeInteger(n)))) return null;
  return columns?example.rows.map((_,i)=>xs.map(col=>col[i])):xs;
}
export async function collect(job,dir,reply) {
  const example=fixture(job.task);
  const {call,text,cutoff}=await reply(job.model,prompt(example,job.arm));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  let obj;
  try { obj=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {...row,mark:'I'}; }
  const lists=toRows(example,job.arm,obj);
  if (!lists) return {...row,mark:'I'};
  const flat=lists.flat();
  const missing=new Set(flat).size!==40;
  const unbalanced=lists.some((xs,i)=>example.rows[i].jobs.some(n=>!xs.includes(n)));
  const blocked=flat.some(n=>n<101 || n>140);
  if (blocked) return {...row,mark:'F',blocked,missing,unbalanced};
  const file=join(dir,'priorities.json');
  writeFileSync(file,JSON.stringify(lists));
  const mark=readFileSync(file,'utf8')===JSON.stringify(expected(example))?'P':'F';
  return {...row,mark,blocked,missing,unbalanced};
}
