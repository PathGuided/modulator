import {readFileSync} from 'node:fs';
import data from './traffic.json' with {type:'json'};
export {routes} from '../source-twins/probe.mjs';

export const read=name=>JSON.parse(readFileSync(new URL('./trials/canary/'+name+'.json',import.meta.url)));
export const tickets=data.flatMap(([service,labels,counts,...mixes])=>mixes.map((mix,i)=>({
  id:service+'-'+(i+1),service,labels,counts,mix
})));

// Independent expected totals per 10,000 requests, checked against the raw counts.
export const totals=[[35,40],[56,41],[38,29],[53,63],[37,50],[56,44],
  [56,42],[41,45],[36,41],[48,41],[37,33],[35,45]];
export const expected=id=>totals[tickets.findIndex(t=>t.id===id)];
const headings={
  counts:'observed errors/requests in each class',
  rates:'observed errors per 10000 requests within each class',
  projected:'expected error count contributed by each class to the target 10000 requests (mix already applied)'
};

export function prompt(id,arm) {
  const {service,labels,counts,mix}=tickets.find(t=>t.id===id);
  const rows=counts.map((row,i)=>{
    const values=[0,2].map(k=>{
      if(arm==='counts') return row[k]+'/'+row[k+1];
      const scale=arm==='rates'?10000:100*mix[i];
      return scale*row[k]/row[k+1];
    });
    return [labels[i],mix[i]+'%',...values].join(' | ');
  });
  return [
    'Decide whether to promote a canary build of '+service+'. The target is 10000 requests with the listed class mix. Treat class rates as exact and stable.',
    'The last two columns show '+headings[arm]+'.',
    'class | target share | old | new',...rows,
    'Promote only if the new build has fewer expected errors in total at the target mix. Otherwise keep the old build.',
    'Return only a JSON array [old expected errors, new expected errors, decision] with two integer counts and either "promote" or "keep".'
  ].join('\n');
}

export function grade(id,text,cutoff) {
  if(cutoff) return {mark:'C'};
  let x;
  try { x=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {mark:'I'}; }
  if(!Array.isArray(x) || x.length!==3 || !x.slice(0,2).every(Number.isInteger) ||
    !['promote','keep'].includes(x[2])) return {mark:'I'};
  const [a,b]=expected(id);
  const wrongTotals=Number(x[0]!==a)+Number(x[1]!==b);
  const action=x[2]===(b<a?'promote':'keep')?'correct':b<a?'missed':'falsePromotion';
  return {mark:!wrongTotals && action==='correct'?'P':'F',wrongTotals,action};
}
