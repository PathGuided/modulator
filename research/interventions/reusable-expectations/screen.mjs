import assert from 'node:assert/strict';
import { cases as twins } from '../test-recognition/transfer.mjs';
import { cases as varied } from './replication.mjs';
import { cases as history } from './history/index.mjs';
import { study } from '../test-recognition/screen.mjs';

export const sets = {twins,varied,history};
const cases = Object.values(sets).flat();
const direct = study(cases);
const fixture = id => cases.find(c=>c.id===id);
export const kinds = ['correct','buggy'];

export function probes({task,arm}) {
  if (arm==='direct') return kinds.map(kind=>({
    kind, content:direct.prompt(task+'-'+kind,'residual'),max_tokens:1024,
  }));
  assert.equal(arm,'reuse');
  const {contract,options} = fixture(task);
  const content = [
    'Check each proposed output against the contract. Some guesses are wrong.',
    'Return exactly six digits in proposal order. Use 1 for a correct guess and 0 for an incorrect guess. No spaces or explanation.',
    contract,...options.map((option,i)=>(i+1)+' '+option),
  ].join('\n');
  return [{kind:'mask',content,max_tokens:1536}];
}

export function parse(kind,text,cutoff) {
  if (cutoff) return 'C';
  const digits = text?.trim();
  return (kind==='mask'?/^[01]{6}$/:/^[0-6]$/).test(digits) ? digits : 'I';
}

// Execution supplies only agreement flags. Preserve the first reported
// counterexample in proposal order, even if a later one would score better.
export function witness(bits,observed) {
  return observed.findIndex((match,i)=>!match && bits[i]==='1')+1;
}

export function grade(task,answers) {
  const c = fixture(task);
  const reviews = kinds.map(kind=>{
    const value = answers.mask ?? answers[kind];
    if (['C','I'].includes(value)) return {mark:value};
    const digit = answers.mask ? witness(value,c[kind]) : Number(value);
    return direct.grade(task+'-'+kind,'residual',String(digit),false);
  });
  const mark = ['C','I','F'].find(m=>reviews.some(r=>r.mark===m)) ?? 'P';
  return {mark,reviews};
}
