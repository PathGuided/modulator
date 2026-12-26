import {readFileSync} from 'node:fs';
export {routes} from '../source-twins/probe.mjs';
export const read=name=>JSON.parse(readFileSync(new URL('./trials/records/'+name+'.json',import.meta.url)));

// Package, target revision, earlier revision, check, outcome, location of the single target record.
export const cases={
  audit:['atlas','21003001','21003010','audit','fail',2],
  test:['cart','ab8ea','ab8ae','unit','pass',4],
  style:['cart','ab8ea','ab8ae','lint','fail',0],
  bundle:['atlas','21003001','21003010','bundle','pass',5],
  files:['drive','001239','001329','smoke','pass',3],
  gateway:['proxy','ce319','ce391','build','fail',1],
  compile:['proxy','ce319','ce391','compile','pass',0],
  types:['drive','001239','001329','types','fail',5]
};
export const tasks=Object.keys(cases);
export const blocks=jobs=>[...new Set(jobs.map(j=>j.task))].map(id=>{
  const own=jobs.filter(j=>j.task===id);
  return [own.find(j=>j.arm==='full'),...own.filter(j=>j.arm!=='full')];
});
export function fixture(id,arm,history={}) {
  const [pkg,rev,prior,check,status,pos]=cases[id];
  const opposite=status==='pass'?'fail':'pass';
  const lines=[
    [pkg,prior,check,opposite],[pkg+'s',rev,check,status],
    [pkg,rev,check+'-slow',opposite],[pkg+'s',prior,check,status],[pkg,prior,check+'-slow',opposite]
  ];
  lines.splice(pos,0,[pkg,rev,check,status]);
  const records=lines.map((parts,i)=>({key:'ABCDEF'[i],parts}));
  const target=records[pos].key;
  const cited=history.full?.cite??target;
  const other=records.find(r=>r.key!==target && r.key!==cited).key;
  const remove={ablate:cited,placebo:other}[arm];
  return {query:[pkg,rev,check],records:records.filter(r=>r.key!==remove),target,remove,status};
}
export function prompt(id,arm,history) {
  const {query,records}=fixture(id,arm,history);
  return [
    'Decide whether to ship. The required package, revision and job are '+query.join(' ')+'. All three must match exactly.',
    'Use only the listed records. Return release on a match with pass, hold on a match with fail, unknown if no match.',
    'Return JSON only with verdict (release, hold or unknown) and cite (the supporting record letter or null if unknown).',
    'record package revision job status',
    ...records.map(r=>[r.key,...r.parts].join(' '))
  ].join('\n');
}
export function grade(id,arm,text,cutoff,history) {
  if(cutoff)return {mark:'C'};
  let x;
  try{x=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));}
  catch{return {mark:'I'};}
  const {verdict,cite}=x??{};
  if(!['hold','release','unknown'].includes(verdict)||![null,...'ABCDEF'].includes(cite))return {mark:'I'};
  const {target,status,remove}=fixture(id,arm,history);
  const expected=target===remove?'unknown':status==='pass'?'release':'hold';
  return {mark:verdict===expected && cite===(expected==='unknown'?null:target)?'P':'F',verdict,cite};
}
