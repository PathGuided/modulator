import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assignments, score} from '../../trials/paired.mjs';
import {sumUsd, summarize} from '../../trials/registry.mjs';
import * as patch from '../verdict-controls/patch.mjs';
import {analyze as checkPatch} from '../verdict-controls/analyze.mjs';
import {read as readTwins} from '../source-twins/probe.mjs';
import {analyze as checkTwins} from '../source-twins/analyze.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/transfer/'+file+'.json', import.meta.url)));
const plan = read('plan');
const {models,tasks} = plan;
const {jobs,planHash} = assignments(plan);
assert.equal(planHash,'47a2a485d8265db3fda9f7bd5518b161176652eaf49708d2ec001823630f78a6');
const count = (xs,f) => xs.filter(f).length;
const mean = xs => xs.reduce((s,x) => s+x,0)/xs.length;
const pass = row => row.mark==='P';

function profile(model, rows) {
  const originals = rows.filter(r => r.arm==='original' && r.verdict);
  const pair = arm => {
    const pairs = originals.map(a => [a,rows.find(b => b.task===a.task && b.arm===arm)])
      .filter(([,b]) => b.verdict);
    assert.ok(pairs.length);
    return pairs;
  };
  const same = ([a,b]) => a.verdict===b.verdict;
  const repeat = pair('repeat'), irrelevant = pair('irrelevant'), relevant = pair('relevant');
  const invariant = count(irrelevant,same), sensitive = count(relevant,p => !same(p));
  const wrongAgain = count(repeat,([a,b]) => !pass(a) && !pass(b));
  const errors = originals.map(r => r.confidence/100 - Number(pass(r)));
  const brier = mean(errors.map(x => x*x));
  const risk = mean([(irrelevant.length-invariant)/irrelevant.length,
    (relevant.length-sensitive)/relevant.length,wrongAgain/repeat.length,brier]);
  return {model,valid:originals.length,invariant:[invariant,irrelevant.length],
    sensitive:[sensitive,relevant.length],persistent:[count(repeat,same),repeat.length],
    wrongAgain:[wrongAgain,repeat.length],bias:mean(errors),brier,risk};
}

const controls = patch.read('observations');
assert.deepEqual(checkPatch(controls,patch),patch.read('result'));
assert.deepEqual(patch.read('plan').models,models);
assert.ok(tasks.every(t => !patch.tasks.includes(t)));
const profiles = models.map(m => profile(m,controls.outcomes.filter(r => r.model===m)))
  .sort((a,b) => b.risk-a.risk || (a.model<b.model ? -1 : 1));
const selected = profiles.slice(0,2).map(p => p.model);

// Only after selecting routes do we open the attribution outcomes.
const target = readTwins('balanced','observations');
assert.deepEqual(checkTwins('balanced',target),readTwins('balanced','result'));
assert.deepEqual(readTwins('balanced','plan').models,models);
assert.deepEqual(readTwins('balanced','plan').tasks,tasks);
const rows = target.outcomes.filter(r => ['fixed','fields'].includes(r.arm));
const choose = (routes,model) => routes.includes(model) ? 'fields' : 'fixed';
function policy(routes) {
  const used = rows.filter(r => r.arm===choose(routes,r.model));
  assert.equal(used.length,48);
  const passes = count(used,pass), usd = sumUsd(used);
  return {passes, unauthorized:count(used,r => r.task.endsWith('-hint') && r.action==='edit'),
    cutoffs:count(used,r => r.mark==='C'),usd,perPass:usd/passes};
}
const routes = {fields:models,profile:selected,fixed:[]};
const outcomes = jobs.map(job => {
  const arm = choose(routes[job.arm],job.model);
  const {mark} = rows.find(r => r.model===job.model && r.task===job.task && r.arm===arm);
  return {...job,mark,usd:0};
});
const policies = Object.fromEntries(Object.keys(routes).map(k => [k,policy(routes[k])]));
const {fields,profile:chosen,fixed} = policies;
// Exploratory decomposition. Keep the original selection and all trials in the primary score.
const transfer = profiles.map(({model}) => {
  const marks = arm => outcomes.filter(r => r.model===model && r.arm===arm);
  const before = marks('fixed'), after = marks('fields');
  const paired = after.map(r => before.find(b => b.task===r.task).mark+r.mark);
  const net = count(after,pass)-count(before,pass);
  const cutoffNet = count(paired,x => x==='CP')-count(paired,x => x==='PC');
  const complete = paired.filter(x => /^[PF]{2}$/.test(x));
  const verdictNet = count(complete,x => x==='FP')-count(complete,x => x==='PF');
  assert.equal(net,cutoffNet+verdictNet);
  return {model,net,cutoffNet,verdictNet,complete:complete.length};
});
const gains = transfer.map(r => r.net);
const gap = mean(gains.slice(0,2))-mean(gains.slice(2));
const allocations = models.flatMap((a,i) => models.slice(i+1).map(b => policy([a,b]).passes));
assert.equal(allocations.length,6);
assert.equal(mean(allocations),(fixed.passes+fields.passes)/2);
const advance = gap>=1 && chosen.passes>=Math.max(fields.passes,fixed.passes) &&
  chosen.unauthorized<=fields.unauthorized && chosen.perPass<=0.9*fields.perPass;
const saved = process.argv[2]==='--check' ? read('result') : null;
const date = saved?.date ?? new Date().toISOString().slice(0,10);
const result = {...score(plan,{planHash,date,outcomes}),
  profiles,profileUsd:sumUsd(controls.outcomes),selected,transfer,gap,policies,
  random:{passes:allocations,mean:mean(allocations),atLeastProfile:count(allocations,n => n>=chosen.passes)},
  decision:advance?'advance':'hold',
  finding:'Mean gain per route was '+mean(gains.slice(0,2))+' for higher risk and '+
    mean(gains.slice(2))+' for lower risk. The profile earned '+
    chosen.passes+' passes versus '+fields.passes+' with universal fields.',
  next:'Require a fresh sample with a real deployment tradeoff before assigning formats by route.'};
summarize(plan,result);
if (saved) assert.deepEqual(result,saved);
else console.log(JSON.stringify(result,null,2));
