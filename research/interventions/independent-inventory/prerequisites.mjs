import { readFileSync } from 'node:fs';
export { routes } from './screen.mjs';
const load = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
export const read = name => load('./trials/prerequisites/'+name+'.json');
export const tickets = load('./prerequisites.json').map(([id,catalog,request,key])=>
  ({id,catalog:catalog.split(' '),request,key}));

// Seven candidate configurations and independent acceptance marks in the same order.
const cases = {
  package:['035 05 0156 025 0345 045 1456','0110110'],
  gateway:['024 245 24 1246 01245 234 045','1010110'],
  backup:['125 145 15 0156 12456 1236 1356','1010101'],
  ci:['013 1236 135 13 01235 134 035','0111100'],
  logging:['0134 13 134 1236 013 1365 0234','1101100'],
  database:['0136 36 236 01236 346 1356 0235','0111010'],
};
export const truth=id=>[...cases[id][1]].map(x=>x==='1');
export const requiredKey=id=>[...tickets.find(t=>t.id===id).key];
export function candidates(id) {
  const {catalog}=tickets.find(t=>t.id===id);
  return cases[id][0].split(' ').map(code=>[...code].map(i=>catalog[i]));
}
export function applyInventory(id,roles) {
  const {catalog}=tickets.find(t=>t.id===id);
  return candidates(id).map(items=>{
    const selected=i=>items.includes(catalog[i]);
    if(selected(roles.indexOf('A'))&&!selected(roles.indexOf('B'))) return false;
    return roles.every((v,i)=>v==='R'?selected(i):v==='F'?!selected(i):true);
  });
}
export function prompt(task,arm) {
  const {request,catalog}=tickets.find(t=>t.id===task);
  return [
    'Review the selections. Each request has one optional item A that requires optional item B. B can be present without A. Other items are required, optional or forbidden.',
    request,
    'Catalog: '+JSON.stringify(catalog),
    ...(arm==='blind'?[]:['Proposed selections: '+JSON.stringify(candidates(task))]),
    arm==='direct' ?
      'Return only a JSON array of seven strings in proposal order. Use "Y" if all requirements are met, "N" otherwise.' :
      'Return only a JSON array of seven strings in catalog order. Use "R" for required, "O" for ordinary optional, "F" for forbidden, "A" for the dependent item and "B" for its prerequisite.',
  ].join('\n');
}
export function grade(task,arm,text,cutoff) {
  if(cutoff) return {mark:'C'};
  let xs;
  try { xs=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch {return {mark:'I'};}
  const direct=arm==='direct';
  if(!Array.isArray(xs)||xs.length!==7||
    !xs.every(x=>(direct?['Y','N']:['R','O','F','A','B']).includes(x))) return {mark:'I'};
  if(!direct&&['A','B'].some(role=>xs.filter(x=>x===role).length!==1)) return {mark:'I'};
  const answer=direct?xs.map(x=>x==='Y'):applyInventory(task,xs);
  const target=truth(task);
  const errors=answer.map((v,i)=>v===target[i]?'.':v?'A':'R').join('');
  return {mark:errors==='.......'?'P':'F',errors,
    ...(direct?{}:{classificationErrors:xs.filter((v,i)=>v!==requiredKey(task)[i]).length})};
}
