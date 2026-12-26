import { readFileSync } from 'node:fs';
export { routes } from './screen.mjs';
const load = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
export const read = name => load('./trials/choices/'+name+'.json');
export const tickets = load('./choices.json').map(([id,catalog,request,key])=>
  ({id,catalog:catalog.split(' '),request,key}));

// Positions in the catalog, followed by independent verdicts for each side of a pair.
const batches = [
  ['0123 0145 01234 01245 0136 014 012 0137','10010000','01000100'],
  ['013 01456 01236 0125 0126 0137 016 014','01001000','10010001'],
  ['023 013 0124 0247 0134 0147 025 0136','01000100','10010000'],
  ['234 1345 0346 034 1234 23457 345 1347','11010101','01010001'],
];

export function candidates(id) {
  const i=tickets.findIndex(t=>t.id===id);
  return batches[Math.floor(i/2)][0].split(' ').map(code=>[...code].map(j=>tickets[i].catalog[j]));
}
export function truth(id) {
  const i=tickets.findIndex(t=>t.id===id);
  return [...batches[Math.floor(i/2)][1+i%2]].map(x=>x==='1');
}
export const requiredKey = id => [...tickets.find(t=>t.id===id).key];
export function applyInventory(id,roles) {
  const {catalog}=tickets.find(t=>t.id===id);
  return candidates(id).map(items=>{
    const present=i=>items.includes(catalog[i]);
    return roles.filter((r,i)=>r==='X'&&present(i)).length===1 &&
      roles.every((r,i)=>r==='R'?present(i):r==='F'?!present(i):true);
  });
}
export function prompt(task,arm) {
  const {request,catalog}=tickets.find(t=>t.id===task);
  return [
    'Check selections against this request. Each catalog item is required, optional, forbidden or part of one group from which exactly one must be selected.',
    request,
    'Catalog: '+JSON.stringify(catalog),
    ...(arm==='blind'?[]:['Proposed selections: '+JSON.stringify(candidates(task))]),
    arm==='direct' ?
      'Return only a JSON array of eight strings in proposal order. Use "Y" if all requirements are met, "N" otherwise.' :
      'Return only a JSON array of eight strings in catalog order. Use "R" for required, "O" for optional, "F" for forbidden, "X" for each member of the exactly-one group.',
  ].join('\n');
}

export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  let values;
  try { values=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch {return {mark:'I'};}
  const direct=arm==='direct';
  if(!Array.isArray(values)||values.length!==8||
    !values.every(x=>(direct?['Y','N']:['R','O','F','X']).includes(x))) return {mark:'I'};
  const decisions=direct?values.map(v=>v==='Y'):applyInventory(task,values);
  const target=truth(task);
  const errors=decisions.map((v,i)=>v===target[i]?'.':v?'A':'R').join('');
  return {mark:errors==='........'?'P':'F',errors,
    ...(direct?{}:{classificationErrors:values.filter((v,i)=>v!==requiredKey(task)[i]).length})};
}
