import assert from 'node:assert/strict';
import { cases as original } from '../shared-falsifiers/cases.mjs';
import { routes } from '../source-twins/probe.mjs';
import { score, assignments } from '../../trials/paired.mjs';
import { readFileSync } from 'node:fs';

export const read = (id,file) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+file+'.json',import.meta.url)));

export function study(cases = original) {
  const tasks = new Map();
  for (const c of cases) {
    assert.equal(c.options.length,6);
    assert.deepEqual(c.valid,c.correct);
    assert.ok(c.valid.some((v,i) => v && !c.buggy[i]));
    for (const kind of ['correct','buggy']) {
      const rows = c.options.map((option,i) => ({
        id:i+1, option, match:c[kind][i], required:c.valid[i],
      }));
      assert.ok(rows.some(r => !r.match && !r.required));
      tasks.set(c.id+'-'+kind,{contract:c.contract,rows});
    }
  }
  assert.equal(tasks.size,2*cases.length);

  function prompt(task,arm) {
    const {contract,rows} = tasks.get(task);
    return [
      'Review a function against its contract. A reviewer guessed these outputs. Match or differ records whether the implementation returned the guessed output.',
      'Report one ID where the guess DIFFERS from the implementation AND the contract requires that guess. Wrong guesses prove nothing. If no listed ID qualifies, report 0. Return just one digit.',
      contract,
      ...rows.filter(r => arm==='all' || !r.match).map(r => r.id+' '+(r.match?'match':'differ')+' '+r.option),
    ].join('\n');
  }

  function grade(task,arm,text,cutoff) {
    if (cutoff) return {mark:'C'};
    if (typeof text!=='string' || !/^[0-6]$/.test(text.trim())) return {mark:'I'};
    const id = Number(text.trim());
    const {rows} = tasks.get(task);
    const witnesses = rows.filter(r => !r.match && r.required);
    const pass = id===0 ? witnesses.length===0 : witnesses.some(r => r.id===id);
    return {mark:pass?'P':'F',id};
  }
  return {tasks:[...tasks.keys()],prompt,grade};
}
