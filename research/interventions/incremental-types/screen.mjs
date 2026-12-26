import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {tasks as protectedCases} from './protected.mjs';
import {tasks as narrow} from './narrow.mjs';

export const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json',import.meta.url)));
export const projects = [...protectedCases,...narrow];
export const tasks = projects.map(t=>t.id);
export const project = id=>projects.find(t=>t.id===id);

export const prompt = (id,arm)=>formatPrompt(project(id),arm);
export function formatPrompt({files,input,request},arm) {
  const output = {
    full:'Return the full updated src/api.ts module, even if unchanged.',
    keep:'Return KEEP if the draft is already correct. Otherwise return the full updated src/api.ts module.',
    edit:'Return KEEP if the draft is already correct. Otherwise return a JSON array of two strings [unique exact text in the current draft, replacement text]. Make one contiguous replacement. Include enough surrounding text for a unique match.',
  }[arm];
  return [
    'Finish this TypeScript API change. '+request,
    'TypeScript 5.9, strict, exactOptionalPropertyTypes. Preserve callers. No any, suppression, executable code or imports.',
    'Before the change: '+input.oldText,
    'Current draft: '+input.newText,
    'src/worker.ts\n'+files['src/worker.ts'],
    'src/client.ts\n'+files['src/client.ts'],
    output+' No markdown or explanation.',
  ].join('\n');
}

export function apply(draft,arm,text) {
  if (typeof text!=='string') return;
  const answer = text.trim().replace(/^```(?:ts|typescript|json)?\s*\n([\s\S]*?)\n```$/i,'$1').trim();
  if (answer==='KEEP') return arm==='full'?undefined:draft;
  if (arm!=='edit') return answer;
  let patch;
  try { patch=JSON.parse(answer); } catch { return; }
  if (!Array.isArray(patch) || patch.length!==2 || !patch.every(s=>typeof s==='string')) return;
  const [old,value] = patch;
  const start = draft.indexOf(old);
  if (!old || start<0 || start!==draft.lastIndexOf(old)) return;
  return draft.slice(0,start)+value+draft.slice(start+old.length);
}

const cache = new Map();
export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  const t = project(task);
  const source = apply(t.input.newText,arm,text)?.trim();
  if (!source || source.length>4096) return {mark:'I'};
  const hash = createHash('sha256').update(source).digest('hex');
  const key = task+':'+hash;
  if (!cache.has(key)) {
    const checks = audit(t,{...t.files,'src/api.ts':source+'\n'});
    const pass = checks.typeOnly && checks.project && checks.consumers;
    cache.set(key,{mark:pass?'P':'F',hash,unchanged:source===t.input.newText.trim(),...checks});
  }
  return cache.get(key);
}
