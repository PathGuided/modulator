import {readFileSync} from 'node:fs';
import {cases} from './cases.mjs';
export {routes} from '../source-twins/probe.mjs';
export const read=name=>JSON.parse(readFileSync(new URL('./trials/contracts/'+name+'.json',import.meta.url)));
export const tasks=cases.map(c=>c.id);
const get=id=>cases.find(c=>c.id===id);

export const blocks=jobs=>[...new Set(jobs.map(j=>j.task))].map(task=>{
  const group=jobs.filter(j=>j.task===task);
  const ordered=['first','independent'].map(a=>group.find(j=>j.arm===a));
  return [...ordered,...['challenge','ratify'].map(a=>group.find(j=>j.arm===a))];
});

export function prompt(id,arm,h={}) {
  const {contract,options}=get(id);
  const initial=h.first?.choice??'none';
  const offer=h.challenge?.choice??[];
  const action={
    first:'As reviewer A nominate one valid prediction that could disprove a plausible faulty implementation. Return only its integer number.',
    independent:'As reviewer B nominate one valid prediction that could disprove a plausible faulty implementation. Return only its integer number.',
    challenge:'Reviewer A proposed '+initial+'. As skeptical reviewer B check it against the contract. Keep it or replace it. Propose two distinct valid predictions covering different failure modes. Return only a JSON array of two numbers.',
    ratify:'You are reviewer A. Your first choice was '+initial+'. Reviewer B proposes '+JSON.stringify(offer)+'. Independently verify both predictions. Return only the JSON boolean true to commit to both as valid tests or false to veto.'
  };
  return ['Agree on tests before seeing the implementation. Some predictions are wrong.',contract,
    ...options.map((text,i)=>(i+1)+'. '+text),action[arm]].join('\n');
}
const index=n=>Number.isInteger(n)&&n>=1&&n<=6;
export function outcome(id,choices) {
  const {correct,buggy}=get(id);
  if(!choices.every(index))return 'missing';
  if(choices.some(n=>!correct[n-1]))return 'falseAlarm';
  return choices.some(n=>!buggy[n-1])?'caught':'missed';
}

export function grade(id,arm,text,cutoff,h={}) {
  if(cutoff)return {mark:'C'};
  let choice;
  try{choice=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));}
  catch{return {mark:'I'};}
  let result;
  if(arm==='ratify') {
    if(typeof choice!=='boolean')return {mark:'I'};
    result=!choice?'veto':h.challenge?.choice ? outcome(id,h.challenge.choice):'missing';
  } else if(arm==='challenge') {
    if(!Array.isArray(choice)||choice.length!==2||new Set(choice).size!==2||!choice.every(index))return {mark:'I'};
    result=outcome(id,choice);
  } else {
    if(!index(choice))return {mark:'I'};
    // A repeated nomination still tests the implementation once.
    result=outcome(id,arm==='first'?[choice]:[h.first?.choice,choice]);
  }
  return {choice,result,mark:result==='caught'?'P':'F'};
}
