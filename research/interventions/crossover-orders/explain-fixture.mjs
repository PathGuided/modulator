import { buildExplainReport } from '../../../src/packs/explain.mjs';
import { isDeepStrictEqual } from 'node:util';

// One rule resolved across three layers, a disabled sibling, a separate
// active rule and an invalid rule. Adapters must preserve all six records.
const entries = [
  ['test-command','team','repo','active'],
  ['build-tool','stack','gradle','active'],
  ['test-command','universal','core','overridden'],
  ['test-command','stack','gradle','overridden'],
  ['lint-command','team','repo','disabled'],
  ['format-file','stack','formatter','rejected'],
].map(([rule_id,pack_layer,pack_id,status])=>({rule_id,pack_layer,pack_id,status}));

// Independent expected precedence, then rule ID within a layer.
const ordered=[4,0,1,5,3,2].map(i=>entries[i]);
const group=status=>ordered.filter(e=>e.status===status);
const expected={
  ok:false, entries:ordered, model:null, packs:[], errors:[], warnings:[],
  summary:{total:6,active:2,overridden:2,disabled:1,rejected:1},
  grouped:{active:group('active'),overridden:group('overridden'),
    disabled:group('disabled'),rejected:group('rejected')},
};

const pair=(match,change)=>rows=>rows.flatMap((e,i)=>{
  const previous=rows[i-1];
  return previous && match(previous,e,i) ? change(previous,e) : e;
});
const drop=()=>[];
const sameRule=(a,b)=>a.rule_id===b.rule_id;
const samePack=(a,b)=>a.pack_id===b.pack_id;
const rejected=e=>e.status==='rejected';

// Each mutant wraps a separate invocation of the production report builder.
const adapters={
  original:rows=>rows,
  roundtrip:rows=>JSON.parse(JSON.stringify(rows)),
  'collapse-rule':pair(sameRule,drop),
  'collapse-pack':pair(samePack,drop),
  'inherit-origin':pair(sameRule,(a,b)=>({...b,pack_id:a.pack_id})),
  'inherit-status':pair((a,b)=>samePack(a,b)&&a.status!==b.status,(a,b)=>({...b,status:a.status})),
  'sticky-team':pair((a,b)=>a.pack_layer==='team'&&b.pack_layer==='stack',(a,b)=>({...b,pack_layer:a.pack_layer})),
  'skip-on-error':pair(rejected,drop),
  'swallow-after-disable':pair(a=>a.status==='disabled',drop),
  'batch-key':pair((a,b,i)=>i%2===1&&sameRule(a,b),drop),
  'batch-origin':pair((a,b,i)=>i%2===1&&samePack(a,b),drop),
  'first-active':rows=>rows.filter((e,i)=>e.status!=='active'||!rows.slice(0,i).some(a=>sameRule(a,e))),
  'terminal-error':rows=>rejected(rows.at(-1))?rows.slice(0,-1):rows,
  'empty-head':rows=>rows[0].status==='overridden'?rows.slice(1):rows,
  'universal-reset':rows=>rows.flatMap((e,i)=>e.pack_layer==='universal'&&i>0&&rows[i-1].pack_layer==='team'?[]:e),
  'cross-page-key':pair((a,b,i)=>i===3&&sameRule(a,b),drop),
};

export const candidates=Object.keys(adapters);
export const clean=['original','roundtrip'];
export function detects(name,order) {
  const raw=order.map(i=>({...entries[i]}));
  return !isDeepStrictEqual(buildExplainReport(adapters[name](raw)),expected);
}
