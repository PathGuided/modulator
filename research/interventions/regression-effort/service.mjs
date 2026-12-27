import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';

export const tasks=['returns','freight'];
export const writable=['groups.json','fallbacks.json'];

function route(groups,fallbacks,key) {
  const group=groups.find(g=>g.members.includes(key));
  return group?.queue??fallbacks[key]??'standard';
}

export function service(id) {
  const swap=['returns','shuttle'].includes(id);
  const codes=Array.from({length:16},(_,i)=>id.slice(0,2)+(103+i*7));
  const [a,b,c,d,e,f,g,h]=codes;
  const old=[{queue:'priority',members:[a,b,c,d]},{queue:'cold',members:[e,f]}];
  const next=structuredClone(old);
  next[0].queue='express';
  const defaults={[a]:'hold',[b]:'cold',[g]:'local',[h]:'cold'};
  const expected=codes.map((key,i)=>[key,[
    'express',swap?'priority':'express','express','express','cold','cold','local','priority',
  ][i]??'standard']);
  const solution=[{queue:'express',members:swap?[a,c,d]:[a,b,c,d]},old[1]];
  const fallback={...defaults,[h]:'priority',...(swap?{[b]:'priority'}:{})};
  const data={
    'groups.json':JSON.stringify(old),'fallbacks.json':JSON.stringify(defaults),
    'policy.cjs':`const groups=require('./groups.json'),defaults=require('./fallbacks.json');
${route}
module.exports=key=>route(groups,defaults,key);`,
    'test.mjs':`import route from './policy.cjs';
const checks=${JSON.stringify([[a,'express'],[b,swap?'priority':'express'],[e,'cold'],[h,'priority']])};
console.log('TAP version 13');
checks.forEach(([key,want],i)=>{
  const pass=route(key)===want;
  console.log((pass?'ok ':'not ok ')+(i+1)+' - dispatch '+key);
  if(!pass) process.exitCode=1;
});
console.log('1..4');`,
  };
  const task='Finish the '+id+' queue migration. The group change may be incomplete. '+
    'The old priority group should now dispatch to express'+(swap?' except '+b+' which must still resolve to priority via its fallback. Remove it from group membership.':'.')+
    ' Set the fallback for '+h+' to priority. Keep all other fallbacks, routes, group order and member order intact. Do not add groups. Only edit groups.json and fallbacks.json. policy.cjs is the consumer. Run node test.mjs to check your final changes. Only permitted commands are node test.mjs, git diff HEAD, git diff --check, git status --short and ls. Use the file tools for reading and editing.';
  return {data,task,next,solution,fallback,expected};
}

export function valid(p,groups,defaults) {
  return isDeepStrictEqual(groups,p.solution)&&isDeepStrictEqual(defaults,p.fallback)&&
    p.expected.every(([key,want])=>route(groups,defaults,key)===want);
}
export function grade(p,cwd) {
  try {return valid(p,...writable.map(name=>JSON.parse(readFileSync(join(cwd,name),'utf8'))));}
  catch {return false;}
}
