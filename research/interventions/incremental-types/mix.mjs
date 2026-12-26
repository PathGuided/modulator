import {apply,formatPrompt} from './screen.mjs';
import {project} from '../consumer-triage/fixtures.mjs';
import {strengthen} from '../consumer-triage/sensitivity.mjs';
import {createHash} from 'node:crypto';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
export {tasks} from '../consumer-triage/fixtures.mjs';
export {read} from './screen.mjs';

export const prompt = (id,arm)=>formatPrompt(project(id),arm);
export function grade(id,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  const t = strengthen(project(id));
  const source = apply(t.input.newText,arm,text)?.trim();
  if (!source || source.length>4096) return {mark:'I'};
  const hash = createHash('sha256').update(source).digest('hex');
  const checks = audit(t,{...t.files,'src/api.ts':source+'\n'});
  return {mark:checks.typeOnly && checks.project && checks.consumers?'P':'F',hash,...checks};
}
