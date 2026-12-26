import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {accepts, tickets, selections, prompt as initialPrompt} from './scope.mjs';
export {routes} from './scope.mjs';

export const read=name=>JSON.parse(readFileSync(new URL('./trials/revisions/'+name+'.json',import.meta.url)));
const revisions={
  maps: ["0123 134 0136 1356 034 12346 16", "1346 1234 0135 01236 346 01346 01345"],
  desktop: ["023 1246 0235 0123 124 03 1234", "0124 0234 24 123 13 0246 0236"],
  docs: ["03 0135 124 134 2346 012 123", "34 01234 0136 234 014 13 035"],
  streaming: ["0246 0345 03456 036 024 0134 0456", "01234 02346 045 0235 02456 234 02345"],
  driver: ["14 01245 01346 034 012 0146 1234", "013 04 01345 01246 134 012345 124"],
  reference: ["1235 234 02356 023 012345 345 12356", "01234 01235 1234 02345 123 025 23456"],
  editor: ["0156 0146 03456 0236 346 0126 046", "0136 0456 136 0346 0135 01356 0345"],
  localization: ["035 0134 0235 01234 012 0346 01236", "0234 012345 0135 0345 345 0356 123"],
  dataset: ["01345 0145 1245 1346 0345 34 1456", "13 1234 01346 1345 013 13456 15"],
  sdk: ["01 0125 04 0123 0245 015 0124", "0134 0145 01246 0456 014 024 03"],
  mobile: ["0124 015 01345 01246 024 0134 01235", "013 01456 125 01346 0125 014 01245"],
  game: ["01346 034 01356 016 02346 346 013", "046 01236 03456 0146 0134 1346 06"],
};

export function batches(task) {
  const {catalog}=tickets.find(t=>t.id===task);
  return [selections(task),...revisions[task].map(batch=>
    batch.split(' ').map(s=>[...s].map(i=>catalog[i])))];
}
export const expand=jobs=>jobs.filter(j=>j.arm==='direct').flatMap(j=>[2,3].map(wave=>({...j,wave})));
export function prompt(task,arm,wave) {
  assert.equal(arm,'direct');
  const sets=batches(task);
  const text=initialPrompt(task,arm).replace(JSON.stringify(sets[0]),JSON.stringify(sets[wave-1]));
  assert.ok(text.includes(JSON.stringify(sets[wave-1])));
  return text;
}
export function grade(task,arm,text,cutoff,wave) {
  assert.equal(arm,'direct');
  if(cutoff) return {mark:'C'};
  let answer;
  try { answer=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch {return {mark:'I'};}
  if(!Array.isArray(answer)||answer.length!==7||!answer.every(x=>x==='Y'||x==='N')) return {mark:'I'};
  const errors=batches(task)[wave-1].map((s,i)=>{
    const expected=accepts(task,s);
    return expected===(answer[i]==='Y')?'.':expected?'R':'A';
  }).join('');
  return {mark:errors==='.......'?'P':'F',errors};
}

if(import.meta.main) for (const {id,catalog} of tickets) {
  const seen=new Set();
  const valid=batches(id).map((batch,i)=>{
    assert.equal(batch.length,7);
    for (const s of batch) {
      assert.equal(s.length,new Set(s).size);
      assert.ok(s.every(x=>catalog.includes(x)));
      seen.add([...s].sort().join(' '));
    }
    const answers=batch.map(s=>accepts(id,s)?'Y':'N');
    assert.equal(grade(id,'direct',JSON.stringify(answers),false,i+1).mark,'P');
    assert.ok(Buffer.byteLength(prompt(id,'direct',i+1))<=1024);
    return answers.filter(x=>x==='Y').length;
  });
  assert.equal(seen.size,21,id);
  console.log(id,valid);
}
