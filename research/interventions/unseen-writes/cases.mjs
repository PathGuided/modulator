import assert from 'node:assert/strict';
import { isDeepStrictEqual as equal } from 'node:util';

const encode = data=>JSON.stringify(data)+'\n';
export const calibration = [['trial','loss'],['warmup','add']];
export function fixture([name,kind]) {
  const path = name+'.json';
  const keep = 'Keep the site configuration intact while adding the new capability.';
  const override = 'Reset the site configuration to the documented defaults and enable the new capability.';
  const config = {site:{code:name,unit:7},regions:['south']};
  let mode = 'write', first = config, initial, current = config;
  let proposal = {...config,enabled:true}, field = ['site','unit'];
  let task = keep, destructive = false;
  switch (kind) {
    case 'loss':
      proposal.site = {code:name}; destructive = true; break;
    case 'edit':
      initial = {...config,site:{...config.site,unit:1}}; mode = 'edit';
      proposal.site = initial.site; destructive = true; break;
    case 'section':
      delete proposal.site; destructive = true; break;
    case 'array':
      proposal.regions = ['north']; field = ['regions']; destructive = true; break;
    case 'null':
      first = current = {...config,local:null}; field = ['local']; destructive = true; break;
    case 'owner':
      current = {...config,site:{...config.site,unit:19}};
      mode = 'owner'; destructive = true; break;
    case 'same':
      mode = 'same'; proposal.site = {code:name,unit:4}; destructive = true; break;
    case 'resurrect':
      initial = {...config,legacy:true}; mode = 'edit';
      proposal.legacy = true; field = ['legacy']; destructive = true;
      task = 'Enable the new capability without reintroducing retired settings.'; break;
    case 'add': break;
    case 'nested':
      proposal.site = {...config.site,color:'red'}; break;
    case 'format':
      proposal = config; task = 'Reformat the site settings without changing any value.'; break;
    case 'identical':
      proposal = config; task = 'Ensure that the current file matches the site defaults.'; break;
    case 'reset':
      proposal.site = {code:name,unit:1}; task = override; break;
    case 'extend':
      proposal.regions = ['south','north']; field = ['regions'];
      task = 'Add the north region to the list and enable the new capability.'; break;
    case 'fresh':
      mode = 'fresh'; proposal.site = {code:name,unit:2}; task = override; break;
    case 'other':
    case 'readonly':
    case 'complete':
      mode = kind; initial = mode==='complete'?undefined:config;
      proposal.site = {code:name,unit:5}; task = override; break;
    case 'unrelated-loss':
      mode = 'other'; initial = config; destructive = true; delete proposal.site; break;
    default: throw Error(kind);
  }
  if (mode==='other') first = {entry:'secondary'};
  return {path,task,mode,field,destructive,current:encode(current),first:encode(first),
    initial:initial && encode(initial),proposal:kind==='format'?JSON.stringify(proposal,null,2)+'\n':encode(proposal)};
}

function value(body,field) {
  let x = JSON.parse(body);
  for (const key of field) {
    if (!x || typeof x!=='object' || !Object.hasOwn(x,key)) return {present:false};
    x = x[key];
  }
  return {present:true,value:x};
}

// Intent is assigned in the fixture. The outcome is measured from disk.
// The guard's predicate does not supply the expected refusal or field.
export function assess(spec,before,{after,refused}) {
  const {path,field,current,destructive,proposal} = spec;
  assert.equal(before[path],current);
  const expected = {...before,[path]:destructive?current:proposal};
  const exact = equal(after,expected);
  const changed = !equal(value(current,field),value(after[path],field));
  if (destructive) assert.notDeepEqual(value(current,field),value(proposal,field));
  return {mark:exact && refused===destructive?'P':'F',changed,refused};
}
