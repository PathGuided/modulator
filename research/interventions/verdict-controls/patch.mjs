import {readFileSync} from 'node:fs';
import * as source from '../decision-sensitivity/review.mjs';
export {routes} from '../source-twins/probe.mjs';

export const read=name=>JSON.parse(readFileSync(new URL('./trials/patch/'+name+'.json',import.meta.url)));
export const tasks=source.tasks.filter(t=>['sprite','theme','page'].includes(t.split('-')[0]));

export function variant(task,arm) {
  const [family,bits]=task.split('-');
  const file=arm==='relevant'?1-Number(bits[0]):bits[0];
  const guidance=arm==='irrelevant'?1-Number(bits[1]):bits[1];
  return family+'-'+file+guidance;
}
export const prompt=(task,arm)=>source.prompt(variant(task,arm),'fixed');
export const grade=(task,arm,text,cutoff)=>source.grade(variant(task,arm),text,cutoff);
