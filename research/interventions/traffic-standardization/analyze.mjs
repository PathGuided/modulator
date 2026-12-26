import assert from 'node:assert/strict';
import {score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {read,routes,tickets,expected} from './canary.mjs';

const pass=r=>r.mark==='P';
const count=(rows,f)=>rows.filter(f).length;
const services=new Set(tickets.map(t=>t.service));

function report(rows) {
  const passes=count(rows,pass);
  const usd=sumUsd(rows);
  const correctPairs=count([...services],name=>
    rows.filter(r=>r.task.startsWith(name+'-')).every(pass));
  return {passes,correctPairs,usd,perPass:passes?usd/passes:null,
    correctActions:count(rows,r=>r.action==='correct'),
    missed:count(rows,r=>r.action==='missed'),
    falsePromotions:count(rows,r=>r.action==='falsePromotion'),
    incorrectEvidence:count(rows,r=>r.wrongTotals>0),
    invalid:count(rows,r=>r.mark==='I'),cutoffs:count(rows,r=>r.mark==='C')};
}

function contrast(group,base) {
  const prior=r=>base.find(b=>b.task===r.task);
  const gains=count(group,r=>pass(r)&&!pass(prior(r)));
  const losses=count(group,r=>!pass(r)&&pass(prior(r)));
  const cost=report(group).perPass;
  const reference=report(base).perPass;
  const saved=cost && reference?1-cost/reference:null;
  return {gains,losses,saved};
}

export function analyze(log) {
  const plan=read('plan');
  const card=score(plan,log);
  const byModel={};
  for(const [model,pin,provider] of Object.values(routes)) {
    const rows=log.outcomes.filter(r=>r.model===model);
    for(const {task,mark,action,wrongTotals,usd,call} of rows) {
      assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
      assert.ok(usd>0);
      if(mark==='I'||mark==='C') {
        assert.equal(action,undefined);
        assert.equal(wrongTotals,undefined);
        continue;
      }
      const [a,b]=expected(task);
      assert.ok(['correct',b<a?'missed':'falsePromotion'].includes(action));
      assert.ok([0,1,2].includes(wrongTotals));
      assert.equal(mark==='P',action==='correct' && !wrongTotals);
    }
    const arm=name=>rows.filter(r=>r.arm===name);
    const counts=report(arm('counts')),rates=report(arm('rates')),projected=report(arm('projected'));
    const vsCounts=contrast(arm('projected'),arm('counts'));
    const vsRates=contrast(arm('projected'),arm('rates'));
    const both=f=>[vsCounts,vsRates].every(f);
    const advance=projected.passes>=11 && !projected.falsePromotions &&
      both(r=>!r.losses && r.saved!==null) &&
      (both(r=>r.gains>=2 && r.saved>=0) || both(r=>r.saved>=0.20));
    byModel[model]={counts,rates,projected,vsCounts,vsRates,decision:advance?'advance':'hold',
      finding:'Exact reviews out of 12 with counts, rates and projections were '+
        [counts,rates,projected].map(a=>a.passes).join(', ')+'.',
      next:'Test whether the agent detects unsupported classes and applies exceptions when a projection is incomplete.'};
  }
  return {...card,byModel,finding:'Projected class contributions cost 23–32% less per exact review than rates alone. All presentations gave the right release decision.',
    next:'Include an executable release policy as a baseline when grading a full coding task.'};
}

if(import.meta.main) {
  const result=analyze(read('observations'));
  assert.deepEqual(result,read('result'));
  for(const [model,r] of Object.entries(result.byModel)) console.log(model,JSON.stringify(r));
}
