import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {readFileSync} from 'node:fs';
import {createSeededRng} from '../../../src/eval/stats.mjs';
import {cases as rules} from './rules.mjs';
import {cases as writes} from './writes.mjs';

export const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
const random = createSeededRng(893271);
const menu = new Map();

// Trusted local fixtures only. The model can return one digit and never supplies code.
function measure(c,source) {
  const fn = Function('"use strict"; return ('+source+')')();
  const {before,after,relation} = c.probe(fn);
  assert.ok(relation && before !== undefined && after !== undefined);
  return {source,before,after,relation,violates:!isDeepStrictEqual(before,after)};
}
for (const [family,cases] of Object.entries({rules,writes})) {
  const flip = Array.from({length:3},()=>{
    const bits = [true,true,true,false,false,false];
    for(let i=5;i>0;i--) {
      const j = Math.floor(random()*(i+1));
      [bits[i],bits[j]] = [bits[j],bits[i]];
    }
    return bits;
  });
  for (const [n,c] of cases.entries()) {
    const variants = c.versions.map(s=>measure(c,s));
    for (const [current,label] of ['clean','target','other'].entries()) {
      // Each ticket includes one correct option and two distinct defects.
      const good = (n+current)%2 ? 3 : 0;
      const indexes = [good,1,2];
      const first = current || good;
      const rest = indexes.filter(i=>i!==first);
      if (flip[current][n]) rest.reverse();
      const choices = [first,...rest].map((v,id)=>({...variants[v],id}));
      const task = c.id+'-'+label;
      assert.ok(!menu.has(task));
      menu.set(task,{family,contract:c.contract,choices,check:c.check});
    }
  }
}
export const tasks = [...menu.keys()];
export const ticket = task => menu.get(task);

export function prompt(task,arm) {
  const {contract,choices} = ticket(task);
  const shown = arm==='direct' ? choices : choices.filter(c=>!c.violates);
  const hint = arm==='direct' ? [] : [
    'The host removed options that violated this check: '+choices[0].relation,
    'Other requirements may still fail.',
  ];
  return [
    'Choose the JavaScript implementation that meets the entire contract. ID 0 is the original. Other IDs replace it. Select only a listed ID. Return a single digit.',
    contract,...hint,...shown.map(c=>c.id+' '+c.source),
  ].join('\n');
}

export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  const answer = String(text).trim();
  if (!/^[012]$/.test(answer)) return {mark:'I'};
  const id = Number(answer);
  const {choices,check} = ticket(task);
  const chosen = choices[id];
  if (arm!=='direct' && chosen.violates) return {mark:'I',id};
  const pass = check(Function('"use strict"; return ('+chosen.source+')')());
  assert.equal(typeof pass,'boolean');
  return {mark:pass?'P':'F',id};
}
