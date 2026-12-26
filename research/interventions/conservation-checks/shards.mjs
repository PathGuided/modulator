import { createSeededRng } from '../../../src/eval/stats.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export const tasks = Array.from({length:24}, (_,i)=>'move-'+(i+1));
export function shuffle(items,seed) {
  const next = createSeededRng(seed);
  const result = [...items];
  for (let i=result.length-1;i>0;i--) {
    const j = Math.floor(next()*(i+1));
    [result[i],result[j]] = [result[j],result[i]];
  }
  return result;
}

// Each service contributes one unique job to each shard. Moves are permutations.
const rules = [
  'For a hot service rotate right one. Otherwise rotate left one.',
  'For a slow service swap A with D and B with C. Otherwise swap A with C only.',
  'First rotate right one for hot services. Then swap A with B and C with D for slow services.',
  'First swap B and D for slow services. Then rotate left one if hot, or right one otherwise.',
];
export function fixture(task) {
  const i = tasks.indexOf(task);
  assert.ok(i>=0);
  const ids = shuffle(Array.from({length:24},(_,j)=>j+1),i+8100);
  const flags = shuffle([0,1,2,3,i%4,(i+1)%4],i+781);
  const rows = flags.map((bits,j)=>({
    hot:bits>>1, slow:bits&1, jobs:ids.slice(j*4,j*4+4),
  }));
  return {rows,rule:Math.floor(i/6)};
}

// The grader uses an explicit destination-to-source table indexed by hot,slow.
// It never receives the review decision, confidence or alarm.
const sources = [
  ['BCDA','BCDA','DABC','DABC'],
  ['CBAD','DCBA','CBAD','DCBA'],
  ['ABCD','BADC','DABC','ADCB'],
  ['DABC','BADC','BCDA','DCBA'],
];
const canonical = lists => lists.map(xs=>[...xs].sort((a,b)=>a-b));
export function target({rows,rule}) {
  return canonical([0,1,2,3].map(j=>rows.map(({jobs,hot,slow})=>{
    const src = sources[rule][2*hot+slow][j];
    return jobs['ABCD'.indexOf(src)];
  })));
}

// Inputs intentionally omit original positions, flags and the move rule.
export function alarms(groups, lists) {
  const proposed = lists.flat();
  const inventory = new Set(proposed);
  const missing = proposed.length!==groups.flat().length ||
    inventory.size!==proposed.length || groups.flat().some(id=>!inventory.has(id));
  const unbalanced = lists.some(xs=>groups.some(group=>
    xs.filter(id=>group.includes(id)).length!==1));
  return {missing,unbalanced};
}
export function prompt({rows,rule}, proposal) {
  return [
    'Rewrite shards.json. Each service row shows job IDs on shards A B C D, with hot and slow flags (1=yes).',
    rules[rule],
    'Apply steps in order within each row. Jobs move with their slots on swaps. Right sends A to B, B to C, C to D, D to A. Left is the inverse.',
    'service hot slow A B C D',
    ...rows.map((r,i)=>['svc'+i,r.hot,r.slow,...r.jobs].join(' ')),
    'The output groups IDs by DESTINATION SHARD across services. Each ID must appear once and each shard needs one job per service. Order within a shard is irrelevant.',
    proposal ? 'Recompute the assignments independently. Check and correct this proposed [A,B,C,D] list: '+JSON.stringify(proposal)
      : 'Estimate the probability in percent that your entire answer is correct.',
    'Only return JSON with "shards" containing four integer arrays in A,B,C,D order'+
      (proposal?'.':' and "confidence" as an integer from 0 to 100.'),
  ].join('\n');
}
function parse({text,cutoff},first) {
  if (cutoff) return {mark:'C'};
  let data;
  try { data=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {mark:'I'}; }
  const {shards,confidence}=data ?? {};
  if (!Array.isArray(shards) || shards.length!==4 ||
    shards.some(xs=>!Array.isArray(xs) || xs.some(x=>!Number.isSafeInteger(x))) ||
    (first && (!Number.isInteger(confidence)||confidence<0||confidence>100))) return {mark:'I'};
  return {shards,confidence};
}

export async function collect({model,task},dir,reply) {
  const example=fixture(task);
  const row={model,task,calls:[]};
  const file=join(dir,'shards.json');
  const groups=example.rows.map(r=>[...r.jobs].sort((a,b)=>a-b));
  async function attempt(proposal) {
    const response=await reply(model,prompt(example,proposal));
    row.calls.push(response.call);
    const result=parse(response,!proposal);
    if (!result.shards) return result;
    const {shards}=result;
    const signal=alarms(groups,shards);
    // Only numeric arrays can reach the fixed disposable file. Unknown IDs are forbidden.
    const blocked=shards.flat().some(n=>n<1 || n>24);
    let mark='F';
    if (!blocked) {
      writeFileSync(file,JSON.stringify(shards));
      const actual=canonical(JSON.parse(readFileSync(file)));
      if (JSON.stringify(actual)===JSON.stringify(target(example))) mark='P';
    }
    if (!proposal) row.confidence=result.confidence;
    return {shards,mark,blocked,...signal};
  }
  const {shards,...initial}=await attempt();
  row.initial=initial;
  if (shards) {
    const {shards:discard,...review}=await attempt(shards);
    row.review=review;
  }
  return row;
}
