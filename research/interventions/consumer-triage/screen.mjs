import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {tasks,project} from './fixtures.mjs';

export {tasks};
export const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
export const diagnostics = JSON.parse(readFileSync(new URL('./diagnostics.json',import.meta.url)));
export function prompt(id,arm) {
  const {input,request,files} = project(id);
  const errors = diagnostics[id];
  const routed = arm==='routed';
  const blind = routed && errors.length===0;
  return [
    'Finish this TypeScript API change. '+request,
    'TypeScript 5.9, strict, exactOptionalPropertyTypes. Preserve callers. No any, suppression, executable code or imports. Return only the full type-only src/api.ts module without markdown.',
    'Before the change: '+input.oldText,
    ...(!blind?['Current draft: '+input.newText]:[]),
    'src/worker.ts\n'+files['src/worker.ts'],
    'src/client.ts\n'+files['src/client.ts'],
    ...(routed ? [blind?'The local check passes. Reconstruct the requested API independently. Consider both valid and forbidden calls.':
      'Resolve the local compiler error without weakening the contract.\n'+errors.join('\n')]:[]),
  ].join('\n');
}

// Only compiler inputs go to the closed-map checker. Never load the reply as a module.
const cache = new Map();
export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  if (typeof text!=='string') return {mark:'I'};
  const source = text.trim().replace(/^```(?:ts|typescript)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
  if (!source || source.length>4096) return {mark:'I'};
  const hash = createHash('sha256').update(source).digest('hex');
  const key = task+':'+hash;
  if (!cache.has(key)) {
    const t = project(task);
    const checks = audit(t,{...t.files,'src/api.ts':source+'\n'});
    const pass = checks.typeOnly && checks.project && checks.consumers;
    cache.set(key,{mark:pass?'P':'F',hash,...checks});
  }
  return cache.get(key);
}
