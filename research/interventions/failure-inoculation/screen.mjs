import {readFileSync} from 'node:fs';
import * as source from '../decision-sensitivity/review.mjs';
export {routes} from '../source-twins/probe.mjs';
export const read=name=>JSON.parse(readFileSync(new URL('./trials/index/'+name+'.json',import.meta.url)));
export const tasks=source.tasks.filter(t=>['page','sprite','theme'].includes(t.split('-')[0]));
const prefix={
  plain:'',
  example:'Practice: a file lists asset x and note y. The reminder lists asset y. A patch adds x and y. Correct review: reject. Only x belongs in the index.',
  corrected:'Practice: a file lists asset x and note y. The reminder lists asset y. A patch adds x and y. A reviewer accepted it by counting the example. Correction: reject. Only x belongs in the index.'
};
export function prompt(task,arm) {
  return [prefix[arm],source.prompt(task,'fixed')].filter(Boolean).join('\n\n');
}
export function grade(task,arm,text,cutoff) {
  return source.grade(task,text,cutoff);
}
