import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {apply,formatPrompt} from '../incremental-types/screen.mjs';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {compare} from './guard.mjs';
import {tasks as channel} from './channel.mjs';
import {tasks as records} from './records.mjs';
import {tasks as media} from './media.mjs';

export const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
export const projects = [...channel,...records,...media];
export const tasks = projects.map(t=>t.id);
export const project = id=>projects.find(t=>t.id===id);
export const prompt = id=>formatPrompt(project(id),'full');

export function grade(id,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  const t = project(id);
  const source = apply(t.input.newText,'full',text)?.trim();
  if (!source || source.length>4096) return {mark:'I'};
  const hash = createHash('sha256').update(source).digest('hex');
  const delta = compare(t.input.newText,source);
  const checks = audit(t,{...t.files,'src/api.ts':source+'\n'});
  return {mark:checks.typeOnly && checks.project && checks.consumers?'P':'F',hash,delta,...checks};
}
