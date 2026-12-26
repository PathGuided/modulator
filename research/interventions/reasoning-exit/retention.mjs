import {createHash} from 'node:crypto';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {apply,prompt as original,project} from '../incremental-types/screen.mjs';
import {strengthen} from '../incremental-types/sensitivity.mjs';
export {tasks} from '../incremental-types/screen.mjs';
export {read} from './screen.mjs';

const format = arm => arm.endsWith('Keep')?'keep':'full';
export const prompt = (id,arm) => original(id,format(arm));
export const effort = arm => arm.startsWith('off')?'none':'low';
const cache = new Map();
export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  const t = strengthen(project(task));
  const source = apply(t.input.newText,format(arm),text)?.trim();
  if (!source || source.length>4096) return {mark:'I'};
  const hash = createHash('sha256').update(source).digest('hex');
  const key = task+':'+hash;
  if (!cache.has(key)) {
    const flags = audit(t,{...t.files,'src/api.ts':source+'\n'});
    cache.set(key,{mark:flags.typeOnly && flags.project && flags.consumers?'P':'F',hash,...flags});
  }
  return cache.get(key);
}
