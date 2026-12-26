import { readFileSync } from 'node:fs';
export { routes } from '../source-twins/probe.mjs';
const load = path => JSON.parse(readFileSync(new URL(path,import.meta.url)));
export const read = name => load('./trials/manifest/'+name+'.json');
export const tickets = load('./tickets.json');

// Each pair gets identical candidate sets, expressed as zero-based catalog positions.
// The only change is the release condition in the request.
const batches = {
  desktop: ['013','012','01','0134','0123','023'],
  sdk: ['0123','01','0134','012','013','123'],
  plugin: ['013','0124','01','023','012','0123'],
  server: ['0123','0134','014','012','013','0124'],
};
export function candidates(id) {
  const {catalog} = tickets.find(t=>t.id===id);
  const key = Object.keys(batches).find(k=>id.startsWith(k));
  return batches[key].map(code=>[...code].map(i=>catalog[i]));
}

export function prompt(task,arm) {
  const {request,catalog} = tickets.find(t=>t.id===task);
  return [
    'Check release contents against this request. Each name in the catalog is required, optional or forbidden.',
    request,
    'Catalog: '+JSON.stringify(catalog),
    ...(arm==='blind'?[]:['Proposed packages: '+JSON.stringify(candidates(task))]),
    arm==='direct' ?
      'Return only a JSON array of six booleans in proposal order. True means the package includes every required item and no forbidden ones.' :
      'Return only a JSON array of six strings in catalog order. Use "R" for required, "O" for optional and "F" for forbidden.',
  ].join('\n');
}

export function requiredKey(task) {
  const {catalog,required,optional} = tickets.find(t=>t.id===task);
  return catalog.map(x=>required.includes(x)?'R':optional.includes(x)?'O':'F');
}

export function applyInventory(task,classes) {
  const {catalog} = tickets.find(t=>t.id===task);
  return candidates(task).map(items=>catalog.every((name,i)=>{
    if (classes[i]==='O') return true;
    return items.includes(name)===(classes[i]==='R');
  }));
}

export function truth(task) {
  const {required,optional} = tickets.find(t=>t.id===task);
  return candidates(task).map(items=>required.every(x=>items.includes(x)) &&
    items.every(x=>required.includes(x)||optional.includes(x)));
}

export function grade(task,arm,text,cutoff) {
  if (cutoff) return {mark:'C'};
  let values;
  try { values=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch { return {mark:'I'}; }
  const direct = arm==='direct';
  if (!Array.isArray(values)||values.length!==6||
      !values.every(x=>direct?typeof x==='boolean':['R','O','F'].includes(x))) return {mark:'I'};
  const decisions = direct ? values : applyInventory(task,values);
  const target = truth(task);
  const errors = decisions.map((v,i)=>v===target[i]?'.':v?'A':'R').join('');
  return {mark:errors==='......'?'P':'F',errors,
    ...(direct?{}:{classificationErrors:values.filter((v,i)=>v!==requiredKey(task)[i]).length})};
}
