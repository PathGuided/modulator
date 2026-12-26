import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// The two existing entries are the only examples of these conventions in the file.
// Swap their roles on paired tickets without changing the manifest.
const families = [
  ['exports', {
    './core/leaf':'./lib/core/leaf/main.mjs',
    './edge/leaf':'./out/edge/leaf/root.cjs',
  }],
  ['scripts', {
    'lint:lake':'node ci/lake.mjs --mode audit',
    'test:lake':'node qa/lake.cjs --mode smoke',
  }],
  ['exports', {
    './data/iris':{types:'./ts/iris.d.ts',default:'./js/iris.js'},
    './view/iris':{types:'./dt/iris.d.ts',default:'./ui/iris.js'},
  }],
  ['bin', {
    'blue-sync':'./blue/tasks/sync.mjs',
    'gold-sync':'./gold/tools/sync.cjs',
  }],
  ['scripts', {
    'pack:fern':'node ops/fern.mjs --fast',
    'ship:fern':'node pub/fern.cjs --safe',
  }],
];

// Independent expected patches, never passed to the formatter.
const tickets = {
  'core-branch':['leaf','branch','./core/branch','./lib/core/branch/main.mjs'],
  'edge-branch':['leaf','branch','./edge/branch','./out/edge/branch/root.cjs'],
  'lint-hill':['lake','hill','lint:hill','node ci/hill.mjs --mode audit'],
  'test-hill':['lake','hill','test:hill','node qa/hill.cjs --mode smoke'],
  'data-moss':['iris','moss','./data/moss',{types:'./ts/moss.d.ts',default:'./js/moss.js'}],
  'view-moss':['iris','moss','./view/moss',{types:'./dt/moss.d.ts',default:'./ui/moss.js'}],
  'blue-pull':['sync','pull','blue-pull','./blue/tasks/pull.mjs'],
  'gold-pull':['sync','pull','gold-pull','./gold/tools/pull.cjs'],
  'pack-reed':['fern','reed','pack:reed','node ops/reed.mjs --safe','--safe'],
  'ship-reed':['fern','reed','ship:reed','node pub/reed.cjs --fast','--fast'],
};
export const tasks = Object.keys(tickets);

export function fixture(task) {
  const index=tasks.indexOf(task);
  if (index<0) throw new Error('Unknown ticket');
  const [section,examples]=families[Math.floor(index/2)];
  const keys=Object.keys(examples);
  const manifest={
    name:'@fixture/woodland',version:'1.4.0',type:'module',private:true,
    files:['lib','out','js','ui','ts','dt','ops','pub','ci','qa','blue','gold'],
    scripts:{build:'tsc -p tsconfig.json',check:'node tools/check.mjs',format:'prettier --check src'},
    bin:{woodland:'./cli/main.mjs'},
    exports:{'.':'./dist/index.js'},
    engines:{node:'>=22.0.0'},
  };
  for (const name of ['store','worker','render','format','events','logger','config','editor','session','replay','cache','indexer']) {
    manifest.exports['./'+name]={types:'./dist/'+name+'.d.ts',default:'./dist/'+name+'.js'};
  }
  Object.assign(manifest[section],structuredClone(examples));
  return {manifest,section,anchor:keys[index%2],other:keys[1-index%2]};
}
export function target(task) {
  const {manifest,section}=fixture(task);
  const [,,key,value]=tickets[task];
  manifest[section][key]=structuredClone(value);
  return manifest;
}

export function prompt(task,arm) {
  const {manifest,section,anchor,other}=fixture(task);
  const [oldName,newName,,,override]=tickets[task];
  const key=arm==='matched'?anchor:other;
  const view=arm==='full'?manifest:{[section]:{[key]:manifest[section][key]}};
  return [
    'Edit package.json. Preserve all unrelated content. The JSON shown may omit fields or entries.',
    'In '+section+' add one entry following '+anchor+'. Replace '+oldName+' with '+newName+' in its key and all values.'+
      (override?' For this new entry only, replace the last command flag with '+override+'.':''),
    JSON.stringify(view),
    'Return {"merge":{...}} containing only changes. Objects merge recursively, arrays and strings replace the previous value. Omit unchanged keys.',
    'Return only one JSON object.',
  ].join('\n');
}

const object=x=>x!==null && typeof x==='object' && !Array.isArray(x);
function merge(a,b) {
  const out={...a};
  for (const [k,v] of Object.entries(b)) {
    if (['__proto__','constructor','prototype'].includes(k)) throw new Error('Invalid key');
    out[k]=object(v)?merge(object(out[k])?out[k]:{},v):v;
  }
  return out;
}
export async function collect(job,dir,reply) {
  const {call,text,cutoff}=await reply(job.model,prompt(job.task,job.arm));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  const {manifest}=fixture(job.task);
  let next;
  try {
    const obj=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''));
    if (!object(obj)||Object.keys(obj).length!==1||!object(obj.merge)) return {...row,mark:'I'};
    next=merge(manifest,obj.merge);
  } catch {return {...row,mark:'I'};}
  const file=join(dir,'package.json');
  writeFileSync(file,JSON.stringify(next,null,2)+'\n');
  const actual=JSON.parse(readFileSync(file));
  return {...row,mark:isDeepStrictEqual(actual,target(job.task))?'P':'F'};
}
