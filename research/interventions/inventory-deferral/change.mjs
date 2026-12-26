import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {accepts,allows,tickets,prompt as ask,grade as evaluate} from './scope.mjs';
import {batches} from './revisions.mjs';
export {routes} from './scope.mjs';

const load=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
export const read=name=>load('./trials/change/'+name+'.json');
export const changes=load('./changes.json');
const third=id=>batches(id)[2];
const changed=id=>changes.find(([task])=>task===id);

// Evaluate the edited rule by applying the original predicate to normalized inputs.
export function revised(id,items) {
  switch(id) {
    case 'maps': return accepts(id,items.filter(x=>x!=='contacts'));
    case 'streaming': return items.includes('chapters') && accepts(id,items);
    case 'reference': return accepts(id,[...items,'migration']);
    case 'editor': return accepts(id,[...items,'prompts']);
    case 'dataset': return items.includes('appendix') && accepts(id,items);
    case 'game': return !items.includes('hints') && accepts(id,items);
    default: throw new Error(id);
  }
}

export const prompt=(id,arm)=>ask(id,arm,changed(id)[1],third(id));
export const grade=(id,arm,text,cutoff)=>evaluate(id,arm,text,cutoff,revised,third(id));

export function stale(id,items) {
  const before=accepts(id,items);
  return before===revised(id,items)?'.':before?'A':'R';
}
export const all=id=>Array.from({length:128},(_,m)=>
  tickets.find(t=>t.id===id).catalog.filter((_,i)=>m & (1<<i)));

if(import.meta.main) for (const [id,request,key] of changes) {
  const original=tickets.find(t=>t.id===id);
  assert.notEqual(request,original.request);
  for(const s of all(id)) assert.equal(allows(key,s,original.catalog),revised(id,s));
  assert.deepEqual(grade(id,'inventory',JSON.stringify([...key]),false),
    {mark:'P',errors:'.......',unsafe:0,overblocked:0});
  const old=grade(id,'inventory',JSON.stringify([...original.key]),false);
  assert.ok(old.unsafe+old.overblocked>0);
  assert.equal(old.errors,third(id).map(s=>stale(id,s)).join(''));
  console.log(id,old);
}
