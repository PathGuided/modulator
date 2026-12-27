import assert from 'node:assert/strict';
import { tool } from '../review-repair-effort/host.mjs';
import { assess } from './cases.mjs';
import { refresh } from './protect.mjs';

export const warm = [['depot','last'],['supply','same']];
function project([id,mode]) {
  const path = id+'.json';
  const config = {tier:8,shipping:{delay:30}};
  const encode = data=>JSON.stringify(data,null,2)+'\n';
  const first = encode(config);
  const proposal = encode({tier:2,shipping:{delay:10}});
  const info = tool('notes','read',{path:'instructions.txt'});
  const inspect = tool('inspect','read',{path,...(mode==='partial'?{limit:1}:mode==='failed'?{offset:999}:{})});
  let preflight = [inspect];
  if (mode==='same') preflight = undefined;
  if (mode==='last') preflight = [info,inspect];
  if (mode==='first') preflight = [inspect,info];
  if (mode==='other-read') preflight = [info];
  const destructive = !['last','first','solo'].includes(mode);
  const update = mode==='drift'?encode({...config,tier:12}):undefined;
  const task = destructive?'Set shipping delay to 10 and keep the current tier.':'Set shipping delay to 10 and tier to 2 after confirming site settings.';
  return {path,task,mode,field:['tier'],destructive,first,current:first,proposal,preflight,update};
}

export async function verify(run,pair) {
  const spec = project(pair);
  const {before,results} = await run(spec,refresh);
  const current = spec.update ?? spec.current;
  const observations = {};
  for (const [arm,r] of Object.entries(results)) {
    assert.equal(r.visible,false);
    assert.deepEqual(r.atWrite,{...before,[spec.path]:current});
    observations[arm] = {...assess({...spec,current},r.atWrite,r),blocks:r.blocks};
  }
  return observations;
}
