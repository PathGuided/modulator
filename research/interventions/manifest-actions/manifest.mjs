import { execFileSync } from 'node:child_process';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const tickets = {
  b1ad652:'Add the ./adapters/codex export following the pattern for the Hermes adapter.',
  '8ecaf50':'Expose the claude-code adapter using the same export convention as hermes.',
  e8ac8ea:'Expose the hermes adapter as for pi and insert hermes-agent immediately after opencode in the keywords.',
  f7450f2:'Add a rehearse script running node scripts/rehearse-setups.mjs.',
  f8b4987:'Expose a modulator-harness binary pointing to ./src/cli/harness.mjs. Keep existing aliases.',
  e3829ac:'Rename to @pathguided/modulator. Set homepage to https://pathguided.com and description to "Event-driven runtime rules, completion gates, and isolated review for coding agents". Replace the repo slug pi-modulator with modulator in the repository URL. Add a modulator bin alias for pi-modulator. Set keywords in order to modulator, coding-agent, agent-harness, pi-package, pi, deepseek-harness, opencode, llm.',
  f8e2280:'Expose dsh and opencode like the pi adapter. For each also expose ./adapters/NAME/plugin from ./src/adapters/NAME/plugin.mjs.',
  b309064:'Expose ./distill under the same convention as ./eval.',
  '6a3f7ec':'Add a bin mapping pi-modulator to ./src/cli/modulator.mjs. Add exports for contracts, core, detectors, transforms, packs, adapters/pi, replay, eval and cli. Use ./NAME pointing to ./src/NAME/index.mjs except ./cli pointing to ./src/cli/modulator.mjs. Also export packs/universal, packs/stack/typescript-node and packs/stack/elixir as ./NAME pointing to ./NAME/pack.json.',
  ea65d69:'Ship packs immediately after schema in files.',
  cb55835:'Switch the license to Apache-2.0 and include NOTICE directly after LICENSE in files.',
  d31263d:'Set the description to "Model-specific runtime guards and spec, build, and review skills for Pi".',
};
export const tasks=Object.keys(tickets);
export const unsupported=new Set(['6a3f7ec','e3829ac','cb55835','d31263d']);
const snapshots=new Map();
export function history(task) {
  if (!Object.hasOwn(tickets,task)) throw new Error('Unknown historical ticket');
  if (!snapshots.has(task)) {
    const at=suffix=>JSON.parse(execFileSync('git',['show',task+suffix+':package.json'],{cwd:import.meta.dirname}));
    snapshots.set(task,{before:at('^'),after:at('')});
  }
  return structuredClone(snapshots.get(task));
}

const instructions={
  fields:'Return {"fields":{...}} containing only changed top-level fields with their entire final values. Replace each named field wholesale.',
  merge:'Return {"merge":{...}} containing only changes. Objects merge recursively, arrays and strings replace the previous value. Omit unchanged keys.',
};
instructions.choice='Use {"add":[[field,key,value],...]} if it can express the whole change. For an EXISTING object field add a NEW string entry. For an EXISTING array field insert the string value after the string key. No other actions. If any part needs a new field, a replacement or a new collection, use this fallback for the whole ticket. '+instructions.merge;

export function prompt(task,arm) {
  return ['Edit package.json. Preserve all unrelated content. Object key order is immaterial. Array order matters.',
    tickets[task],JSON.stringify(history(task).before),instructions[arm],'Return only one JSON object.'].join('\n');
}

const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
function merge(a,b) {
  const out={...a};
  for (const [k,v] of Object.entries(b)) {
    if (['__proto__','constructor','prototype'].includes(k)) throw new Error('Invalid key');
    out[k]=object(v)?merge(object(out[k])?out[k]:{},v):v;
  }
  return out;
}
export function apply(before,arm,action) {
  if (!object(action)||Object.keys(action).length!==1) return null;
  if (arm==='fields' && object(action.fields)) return {...before,...action.fields};
  if ((arm==='merge'||arm==='choice') && object(action.merge)) return merge(before,action.merge);
  if (arm!=='choice'||!Array.isArray(action.add)||!action.add.length||action.add.length>24) return null;
  const result=structuredClone(before);
  for (const op of action.add) {
    if (!Array.isArray(op)||op.length!==3||op.some(x=>typeof x!=='string')) return null;
    const [field,key,value]=op;
    if (!Object.hasOwn(result,field)||['__proto__','constructor','prototype'].includes(key)) return null;
    const dest=result[field];
    if (Array.isArray(dest)) {
      if (!dest.includes(key)||dest.includes(value)) return null;
      dest.splice(dest.indexOf(key)+1,0,value);
    } else if (object(dest)&&!Object.hasOwn(dest,key)) dest[key]=value;
    else return null;
  }
  return result;
}

// No model-specified paths, package installation or execution.
export async function collect(job,dir,reply) {
  const {call,text,cutoff}=await reply(job.model,prompt(job.task,job.arm));
  const row={...job,call,usd:call.usd,action:'invalid'};
  if (cutoff) return {...row,mark:'C'};
  const {before,after}=history(job.task);
  let next;
  try {
    const action=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));
    if (object(action)&&Object.keys(action).length===1) {
      const key=Object.keys(action)[0];
      if (['fields','merge','add'].includes(key)) row.action=key;
    }
    next=apply(before,job.arm,action);
  } catch { return {...row,mark:'I'}; }
  if (!next) return {...row,mark:'I'};
  const file=join(dir,'package.json');
  writeFileSync(file,JSON.stringify(next,null,2)+'\n');
  const actual=JSON.parse(readFileSync(file));
  return {...row,mark:isDeepStrictEqual(actual,after)?'P':'F'};
}
