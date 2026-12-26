import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {read,fixture,routes} from '../decision-sensitivity/review.mjs';
import {analyze} from '../decision-sensitivity/analyze.mjs';
import {sumUsd} from '../../trials/registry.mjs';

const saved=name=>JSON.parse(readFileSync(new URL('./trials/'+name+'/evidence.json',import.meta.url)));
const valid=r=>r.mark==='P'||r.mark==='F';
const wrong=r=>r.mark==='F';
const falseAccept=r=>wrong(r)&&r.verdict==='accept';
const count=(rows,test)=>rows.filter(test).length;
const rankings={
  random:()=>0,
  confidence:r=>r.confidence,
  disagreement:r=>Number(!r.changed),
  combined:r=>r.changed?r.confidence:101+r.confidence,
};

function pair(rows) {
  return rows.filter(valid).map(r=>{
    const id=r.task.slice(0,-1)+(r.task.endsWith('1')?'0':'1');
    const twin=rows.find(t=>t.task===id);
    const a=fixture(r.task),b=fixture(id);
    assert.equal(a.file,b.file);
    assert.deepEqual(a.add,b.add);
    assert.notEqual(a.reminder,b.reminder);
    return {...r,missing:!valid(twin),changed:valid(twin)&&r.verdict!==twin.verdict};
  });
}

export function yieldAt(rows,slots,rank,error) {
  if(!slots) return {min:0,mean:0,max:0};
  const limit=rows.map(rank).sort((a,b)=>a-b)[slots-1];
  const first=rows.filter(r=>rank(r)<limit);
  const tied=rows.filter(r=>rank(r)===limit);
  const open=slots-first.length;
  const certain=count(first,error), candidates=count(tied,error);
  assert.ok(open>0 && open<=tied.length);
  return {
    min:certain+Math.max(0,open-(tied.length-candidates)),
    mean:certain+open*candidates/tied.length,
    max:certain+Math.min(open,candidates)
  };
}

function summarize(groups) {
  const rows=groups.flat();
  const capacity=g=>Math.floor(g.length/4);
  const total=f=>groups.reduce((s,g)=>s+f(g),0);
  const report={eligible:rows.length,slots:total(capacity),errors:count(rows,wrong),
    falseAccepts:count(rows,falseAccept),flagged:count(rows,r=>r.changed),
    agreeWrong:count(rows,r=>wrong(r)&&!r.changed&&!r.missing),
    unpairedWrong:count(rows,r=>wrong(r)&&r.missing)};
  for(const [policy,rank] of Object.entries(rankings)) {
    report[policy]={};
    for(const [name,error] of Object.entries({errors:wrong,falseAccepts:falseAccept})) {
      const parts=groups.map(g=>yieldAt(g,capacity(g),rank,error));
      report[policy][name]=Object.fromEntries(['min','mean','max'].map(key=>
        [key,parts.reduce((sum,p)=>sum+p[key],0)]));
    }
  }
  return report;
}

if(import.meta.main) {
  const source=read('observations');
  assert.deepEqual(analyze(source),read('result'));
  const byRoute={},groups=[];
  const previous=saved('quarter');
  for(const [name,[model]] of Object.entries(routes)) {
    const queues=['fixed','fields'].map(arm=>pair(source.outcomes.filter(r=>r.model===model&&r.arm===arm)));
    groups.push(...queues);
    const row=byRoute[name]=summarize(queues);
    for(const [metric,prior] of [['errors',previous.report.verdict],['falseAccepts',previous.falseAccepts]]) {
      const ref=prior.byRoute[name];
      assert.equal(row.slots,ref.slots);
      assert.equal(row[metric],ref.errors);
      assert.equal(row.confidence[metric].mean,ref.ranked);
      assert.equal(row.random[metric].mean,ref.random);
    }
  }
  const total=summarize(groups);
  const qualifies=total.errors>0 &&
    total.combined.errors.mean-total.confidence.errors.mean>=0.1*total.errors &&
    Object.values(byRoute).every(r=>['errors','falseAccepts'].every(k=>r.combined[k].mean>=r.confidence[k].mean));
  // Exploratory. Only the original verdict is eligible. Its partner supplies a signal.
  const oneSided=['0','1'].map(bit=>({
    originalReminder:bit==='0'?'note':'asset',
    partnerUsd:sumUsd(source.outcomes.filter(r=>!r.task.endsWith(bit))),
    ...summarize(groups.map(g=>g.filter(r=>r.task.endsWith(bit))))
  }));
  const result={oneSided,decision:qualifies?'advance':'hold',sourceUsd:sumUsd(source.outcomes),newUsd:0,total,byRoute};
  if(process.argv.includes('--check')) assert.deepEqual(result,saved('reminder'));
  else console.log(JSON.stringify(result,null,2));
}
