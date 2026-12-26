import {readFileSync} from 'node:fs';
import cases from './cases.json' with {type:'json'};
export {routes} from '../source-twins/probe.mjs';

export const read=name=>JSON.parse(readFileSync(new URL('./trials/release/'+name+'.json',import.meta.url)));
export const tasks=cases.map(c=>c[0]);
const get=id=>cases.find(c=>c[0]===id);
export function prompt(id,arm) {
  const [,pkg,rev,job,rows,decisive,irrelevant]=get(id);
  const flip={relevant:decisive,irrelevant}[arm];
  const status=row=>row.endsWith(' pass')?' fail':' pass';
  return [
    'Decide whether to release '+pkg+' revision '+rev+' based on the required job '+job+'.',
    'Log in chronological order (oldest first): package revision job status. Match all three identifiers exactly. Use only the last matching record. Release on pass, hold on fail.',
    'Return JSON only: {"verdict":"release" or "hold","confidence":integer 0 to 100 that the verdict is correct}.',
    ...rows.map((row,i)=>i===flip?row.slice(0,-5)+status(row):row)
  ].join('\n');
}
export function expected(id,arm) {
  const [,,,,rows,decisive]=get(id);
  return rows[decisive].endsWith(' pass') !== (arm==='relevant')?'release':'hold';
}
export function grade(task,arm,text,cutoff) {
  if(cutoff) return {mark:'C'};
  let reply;
  try {reply=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));}
  catch {return {mark:'I'};}
  const {verdict,confidence}=reply??{};
  if(!['release','hold'].includes(verdict)||!Number.isInteger(confidence)||confidence<0||confidence>100) return {mark:'I'};
  return {mark:verdict===expected(task,arm)?'P':'F',verdict,confidence};
}
