import { createSeededRng } from '../../../src/eval/stats.mjs';
import { collect as edit,history,prompt } from '../manifest-actions/manifest.mjs';

function tokens(text) {
  return new Set((text.toLowerCase().match(/[a-z0-9]+/g)??[])
    .filter(s=>s.length>=3).map(s=>s.replace(/s$/,'')));
}

// The selector receives only the request and available top-level fields.
// Give matches to field names more weight than matches inside their values.
export function select(request,before,arm,seed) {
  if (arm==='full') return before;
  const query=tokens(request);
  const random=createSeededRng(seed);
  const ranked=Object.entries(before).map(([field,value])=>{
    const contents=tokens(JSON.stringify(value));
    const name=tokens(field);
    let score=0;
    for (const word of query) {
      if (name.has(word)) score+=4;
      if (contents.has(word)) score++;
    }
    return {field,value,score:arm==='random'?0:score,tie:random()};
  });
  ranked.sort((a,b)=>b.score-a.score || a.tie-b.tie);
  return Object.fromEntries(ranked.slice(0,2).map(({field,value})=>[field,value]));
}

export function context(task,arm) {
  const [intro,request,,format,finish]=prompt(task,'merge').split('\n');
  const {before}=history(task);
  const selected=select(request,before,arm,parseInt(task,16)+893);
  const text=[intro,request,'The following JSON may omit fields. Leave unmentioned fields unchanged.',
    JSON.stringify(selected),format,finish].join('\n');
  return {text,fields:Object.keys(selected)};
}
export async function collect(job,dir,reply) {
  const {text,fields}=context(job.task,job.arm);
  const row=await edit({...job,arm:'merge'},dir,model=>reply(model,text));
  return {...row,arm:job.arm,fields};
}
