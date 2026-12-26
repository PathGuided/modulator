import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';

const before=JSON.parse(execFileSync('git',['show','969baab:package.json'],{cwd:import.meta.dirname}));
const cases={
  adapter:['exports','./adapters/hermes','./adapters/cedar','Change the adapter directory to cedar.','./src/adapters/cedar/index.mjs'],
  plugin:['exports','./adapters/dsh/plugin','./adapters/mill/plugin','Use mill in place of dsh.','./src/adapters/mill/plugin.mjs'],
  pack:['exports','./packs/stack/elixir','./packs/stack/gleam','Use gleam in place of elixir.','./packs/stack/gleam/pack.json'],
  schema:['exports','./schema','./record-schema','Use record in place of profile.','./schema/record.schema.json'],
  profile:['exports','./profile-loader','./config-loader','Change profile to config.','./src/config-loader.mjs'],
  binary:['bin','modulator-harness','modulator-probe','Use probe in place of harness.','./src/cli/probe.mjs'],
  alias:['bin','pi-modulator','modulator-local','The new alias points to exactly the same file.','./src/cli/modulator.mjs'],
  report:['scripts','visualize','compare','Replace visualize-ab with compare-runs.','node scripts/compare-runs.mjs'],
  setup:['scripts','rehearse','inspect','Replace rehearse-setups with inspect-setups and append the flag --brief.','node scripts/inspect-setups.mjs --brief'],
  smoke:['scripts','smoke','quick','Replace smoke-test with quick-test and append the flag --fast.','scripts/quick-test.sh --fast'],
};
export const tasks=Object.keys(cases);
export function fixture(task,source=cases) {
  const [section,anchor,key,instruction,value]=source[task];
  return {section,anchor,key,instruction,value,before:structuredClone(before)};
}
export function prompt(task,arm,source=cases) {
  const {section,anchor,key,instruction}=fixture(task,source);
  const view=arm==='full'?before:{[section]:{[anchor]:before[section][anchor]}};
  return [
    'Edit package.json. The input may show only a subset. Keep other entries unchanged.',
    'In '+section+' add '+key+' following the value of '+anchor+'. '+instruction,
    JSON.stringify(view),
    'Respond with only a JSON object {"merge":{...}} containing the changes, nested by field. Objects merge recursively. Omit unchanged entries.',
  ].join('\n');
}
export async function collect(job,dir,reply,source=cases) {
  const {call,text,cutoff}=await reply(job.model,prompt(job.task,job.arm,source));
  const row={...job,call,usd:call.usd};
  if (cutoff) return {...row,mark:'C'};
  const {section,key,value}=fixture(job.task,source);
  const target=structuredClone(before);
  target[section][key]=value;
  let patch;
  try { patch=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); }
  catch {return {...row,mark:'I'};}
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  if (!object(patch)||Object.keys(patch).length!==1||!object(patch.merge)) return {...row,mark:'I'};
  function merge(a,b) {
    const out={...a};
    for (const [k,v] of Object.entries(b)) {
      if (['__proto__','constructor','prototype'].includes(k)) throw new Error('invalid property');
      out[k]=object(v)?merge(object(out[k])?out[k]:{},v):v;
    }
    return out;
  }
  let next;
  try { next=merge(before,patch.merge); } catch {return {...row,mark:'I'};}
  const path=join(dir,'package.json');
  writeFileSync(path,JSON.stringify(next));
  const mark=isDeepStrictEqual(JSON.parse(readFileSync(path)),target)?'P':'F';
  return {...row,mark};
}
