import {readFileSync} from 'node:fs';
export {routes} from '../source-twins/probe.mjs';

const load=path=>JSON.parse(readFileSync(new URL(path,import.meta.url)));
export const read=name=>load('./trials/scope/'+name+'.json');
export const tickets=load('./tickets.json').map(([id,names,request,key])=>
  ({id,catalog:names.split(' '),request,key}));
const ticket=id=>tickets.find(t=>t.id===id);

// Independent acceptance conditions in catalog order. Omitted fields are optional.
const criteria={
  maps: ([,offline,location,maps,,contacts,consent])=>offline && maps && !contacts && (!location || consent),
  desktop: ([installer,portable,checksum,,,logs,source])=>checksum && installer!==portable && !logs && !source,
  docs: ([html,pdf,epub,index,,drafts,analytics])=>index && (html||pdf||epub) && !drafts && !analytics,
  streaming: ([captions,autoplay,,transcript,audio,,translation])=>captions && audio && !autoplay && (!translation || transcript),
  driver: ([binary,signature,debug,optimized,license,tests,traces])=>binary && signature && license && !(debug && optimized) && !tests && !traces,
  reference: ([,,changelog,api,,migration,drafts])=>changelog && api && migration && !drafts,
  editor: ([manifest,,telemetry,prompts,,previews,sandbox])=>manifest && sandbox && !telemetry && (!previews || prompts),
  localization: ([english,french,german,glossary,,,drafts])=>english && glossary && french===german && !drafts,
  dataset: ([notebook,samples,records,dictionary,figures,,identifiers])=>samples && figures && !records && !identifiers && (!notebook || dictionary),
  sdk: ([library,headers,samples,compiler,reference,diagrams,secrets])=>library && !compiler && !secrets && (!samples || headers) && (!diagrams || reference),
  mobile: ([app,signature,...rest])=>app && signature && !rest[4] && rest.slice(0,4).filter(Boolean).length===2,
  game: ([saves,,ads,tutorial,,chat,scores])=>saves && tutorial && scores && !ads && !chat,
};
export const accepts=(id,items)=>criteria[id](ticket(id).catalog.map(name=>items.includes(name)));
export function allows(key,items,catalog) {
  const present=i=>items.includes(catalog[i]);
  if(key.includes('A') && present(key.indexOf('A')) && !present(key.indexOf('B'))) return false;
  return [...key].every((v,i)=>v==='R'?present(i):v==='F'?!present(i):true);
}

// Seven selections per request, in zero-based catalog positions.
const proposals={
  maps:'13 123 0134 135 1236 136 036',
  desktop:'02 012 12 2 024 125 14',
  docs:'3 013 034 236 23 04 1234',
  streaming:'046 034 014 04 0346 245 0245',
  driver:'014 01234 0124 01 0134 0145 024',
  reference:'235 0235 23 2356 12345 135 2345',
  editor:'06 056 036 016 0356 026 3456',
  localization:'013 03 0123 023 034 036 01235',
  dataset:'014 14 134 0134 124 145 146',
  sdk:'0 02 012 05 045 01245 013',
  mobile:'0123 01234 0145 012 0135 01236 023',
  game:'036 0136 0236 03 0346 0356 136',
};
export const selections=id=>proposals[id].split(' ').map(code=>[...code].map(i=>ticket(id).catalog[i]));

export function prompt(id,arm,request=ticket(id).request,options=selections(id)) {
  const {catalog}=ticket(id);
  return [
    'Review a release against this request.',
    request,
    'Catalog: '+JSON.stringify(catalog),
    ...(arm==='direct'?[
      'Proposed selections: '+JSON.stringify(options),
      'Return only a JSON array of seven strings in proposal order. Use "Y" if all requirements are met, "N" otherwise.'
    ]:[
      'Encode every requirement as a JSON array of seven strings in catalog order. Use "R" for required, "F" for forbidden, "O" for optional. You may also use one pair "A" and "B" for two optional items where A requires B but B is allowed alone.',
      'If these labels cannot express the request exactly for every possible selection, return the JSON string "DEFER". Never approximate. Return only JSON.'
    ]),
  ].join('\n');
}

export function grade(id,arm,text,cutoff,rule=accepts,options=selections(id)) {
  if(cutoff) return {mark:'C'};
  let answer;
  try { answer=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch {return {mark:'I'};}
  const direct=arm==='direct';
  if(!direct && answer==='DEFER') return {mark:'F',deferred:true};
  if(!Array.isArray(answer) || answer.length!==7 ||
    !answer.every(x=>typeof x==='string' && (direct?/^[YN]$/:/^[ROFAB]$/).test(x))) return {mark:'I'};
  const key=answer.join('');
  if(!direct) {
    const n=x=>answer.filter(c=>c===x).length;
    if(n('A')!==n('B') || n('A')>1) return {mark:'I'};
  }
  const {catalog}=ticket(id);
  const error=(items,approved)=>approved===rule(id,items)?'.':approved?'A':'R';
  const errors=options.map((s,i)=>error(s,direct?answer[i]==='Y':allows(key,s,catalog))).join('');
  const mark=errors==='.......'?'P':'F';
  if(direct) return {mark,errors};
  const counts={A:0,R:0,'.':0};
  for(let mask=0;mask<128;mask++) {
    const items=catalog.filter((_,i)=>mask & (1<<i));
    counts[error(items,allows(key,items,catalog))]++;
  }
  return {mark,errors,unsafe:counts.A,overblocked:counts.R};
}
