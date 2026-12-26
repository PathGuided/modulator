import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import * as config from './config.mjs';
import { enumerate } from './sampling.mjs';
import * as graph from './graph.mjs';

const read = (id,name) => JSON.parse(readFileSync(new URL('./trials/'+id+'/'+name+'.json', import.meta.url)));
export function design(id) {
  assert.ok(['config','graph'].includes(id));
  const plan = read(id,'plan');
  const {tasks,fixture,changed} = id === 'graph' ? graph : config;
  assert.deepEqual(plan.tasks,tasks);
  const stable = tasks.filter(task=>!changed(fixture(task)));
  const sample = new Set(config.shuffled(stable,id === 'graph' ? 5837 : 71429).slice(0,stable.length/4));
  const injected = id === 'graph' ? [] : tasks.filter((_,i)=>i%12 < 2);
  return {plan,stable,sample,injected};
}
const pass = grade => grade.mark === 'P';
const rescue = row => !pass(row.initial) && row.review && pass(row.review);
const spoil = row => pass(row.initial) && !pass(row.review);
const silent = grade => grade.mark === 'F' && !grade.blocked;
const count = (rows, test) => rows.filter(test).length;

// Selection uses neither grades nor realized costs. A malformed proposal has no review.
export function request({stable,sample}, arm, task, confidence, mismatch) {
  if (confidence === undefined || arm === 'none') return false;
  if (arm === 'full' || !stable.includes(task)) return true;
  if (arm === 'gate') return false;
  if (arm === 'local') return mismatch;
  if (arm === 'combined') return mismatch || sample.has(task);
  return sample.has(task) || (arm === 'confidence' && confidence < 90);
}

// Conditional on the observed proposals and reviews. Choose k distinct tickets
// uniformly without replacement. All r rescues must land in the sample.
export function inclusion(n, k, r) {
  if (k < r) return 0;
  let p = 1;
  for (let i=0; i<r; i++) p *= (k-i)/(n-i);
  return p;
}
function validate(row, model, provider) {
  const { probe, initial, review, calls, confidence } = row;
  const valid = ['P','F'].includes(initial.mark);
  assert.equal(Boolean(review),valid);
  assert.equal(calls.length,Number(!probe)+Number(valid));
  if (valid && !probe) assert.ok(Number.isInteger(confidence) && confidence >= 0 && confidence <= 100);
  else assert.equal(confidence,undefined);
  if (probe) assert.ok(silent(initial));
  for (const result of [initial, review].filter(Boolean)) {
    assert.ok(['P','F','C','I'].includes(result.mark));
    if (['P','F'].includes(result.mark)) assert.equal(typeof result.blocked,'boolean');
    if (result.blocked) assert.equal(result.mark,'F');
  }
  for (const c of calls) {
    assert.equal(c.model,model);
    assert.equal(c.provider,provider);
    assert.ok(Number.isFinite(c.usd) && c.usd > 0 && c.usd < 0.01);
  }
}
function replay(study, model, rows, arm, outcomes) {
  const decisions = rows.map(row => {
    const use = request(study,arm,row.task,row.confidence,row.mismatch);
    const grade = use ? row.review : row.initial;
    const usd = sumUsd(row.calls.slice(0,use ? 2 : 1));
    outcomes.push({model,task:row.task,arm,repeat:1,usd,mark:grade.mark});
    return {grade,usd,use,reviewUsd:use ? row.calls[1].usd : 0,full:row.review ?? row.initial};
  });
  const passes = count(decisions,d=>pass(d.grade));
  return {
    arm, passes, reviews:count(decisions,d=>d.use),
    losses:count(decisions,d=>pass(d.full) && !pass(d.grade)),
    gains:count(decisions,d=>!pass(d.full) && pass(d.grade)),
    wrong:count(decisions,d=>silent(d.grade)), blocks:count(decisions,d=>d.grade.blocked),
    invalid:count(decisions,d=>['I','C'].includes(d.grade.mark)),
    usd:sumUsd(decisions), reviewUsd:sumUsd(decisions.map(d=>({usd:d.reviewUsd}))),
    perPass:sumUsd(decisions)/passes,
  };
}
export function analyze(id,log) {
  const study = design(id);
  const {plan,sample,stable,injected} = study;
  const {tasks} = plan;
  assert.equal(log.planHash,digest(plan));
  const outcomes = [], reports = [];
  const calls = log.observations.flatMap(r=>r.calls);
  assert.equal(log.observations.length,(tasks.length+injected.length)*plan.models.length);
  assert.ok(sumUsd(calls) <= plan.budgetUsd);
  for (const [i,model] of plan.models.entries()) {
    const group = log.observations.filter(r=>r.model===model);
    const select = (list,probe) => list.map(t=>{
      const row = group.find(r=>r.task===t && r.probe===probe);
      validate(row,model,['Meta','Tencent'][i]);
      if (id === 'graph' && row.review) assert.equal(typeof row.mismatch,'boolean');
      return row;
    });
    const rows = select(tasks,false), probes = select(injected,true);
    const quiet = rows.filter(r=>stable.includes(r.task));
    const confident = quiet.filter(r=>r.confidence>=90);
    const arms = Object.keys(plan.arms).map(arm=>replay(study,model,rows,arm,outcomes));
    const full = arms.find(a=>a.arm==='full');
    const audit = arms.find(a=>a.arm==='audit');
    const highRescues = count(confident,rescue);
    for (const a of arms) {
      a.savings = 1-a.perPass/full.perPass;
      a.reviewSavings = 1-a.reviewUsd/full.reviewUsd;
      if (['audit','local','combined'].includes(a.arm)) {
        a.meetsRule = a.savings>=0.25 && !a.losses && a.wrong<=full.wrong && highRescues>0;
      }
    }
    const rescues = count(quiet,rescue), spoils = count(quiet,spoil);
    const extra = quiet.filter(r=>r.review).map(r=>r.calls[1]);
    const sensitivity = Array.from({length:quiet.length+1},(_,k)=>{
      const p = k/quiet.length;
      return {k,retain:inclusion(quiet.length,k,rescues),
        expectedLosses:(1-p)*rescues, expectedPasses:full.passes+(1-p)*(spoils-rescues),
        expectedUsd:full.usd-(1-p)*sumUsd(extra)};
    });
    const draws = enumerate(quiet,sample.size,arms.find(a=>a.arm==='gate'),full);
    assert.ok(Math.abs(draws.noLostPass/draws.draws-sensitivity[sample.size].retain)<1e-12);
    reports.push({model,arms,draws, stable:{
      valid:count(quiet,r=>r.review), wrong:count(quiet,r=>silent(r.initial)),
      confident:confident.length, confidentWrong:count(confident,r=>silent(r.initial)),
      highRescues, auditedHighRescues:count(confident,r=>rescue(r)&&sample.has(r.task)),
      rescues, spoils, auditedRescues:count(quiet,r=>sample.has(r.task)&&rescue(r)),
      auditedSpoils:count(quiet,r=>sample.has(r.task)&&spoil(r)),
      missed:quiet.filter(r=>rescue(r)&&!sample.has(r.task)).map(r=>[r.task,r.confidence]),
    },local:id==='graph' ? {
      alarms:count(quiet,r=>r.mismatch), falseAlarms:count(quiet,r=>r.mismatch&&pass(r.initial)),
      caught:count(quiet,r=>r.mismatch&&silent(r.initial)),
      missedRescues:count(quiet,r=>!r.mismatch&&rescue(r)),
    } : undefined,probes:{fixed:count(probes,rescue),sampled:count(probes,r=>sample.has(r.task)),
      caught:count(probes,r=>sample.has(r.task)&&rescue(r)),usd:sumUsd(probes.flatMap(r=>r.calls))},
    advance:audit.meetsRule,
    sensitivity});
  }
  return {calls:calls.length,usd:sumUsd(calls),reports,card:score(plan,{...log,outcomes})};
}

if (import.meta.main) {
  const id = process.argv.includes('--graph') ? 'graph' : 'config';
  const {card,reports,calls,usd} = analyze(id,read(id,'observations'));
  const result = read(id,'result');
  for (const k of Object.keys(card)) assert.deepEqual(card[k],result[k]);
  for (const r of reports) {
    assert.equal(result.byModel[r.model].decision,r.advance?'advance':'hold');
    if (!process.argv.includes('--all')) r.sensitivity = r.sensitivity.filter(x=>x.k%((r.sensitivity.length-1)/4)===0);
  }
  console.log(JSON.stringify({calls,usd,reports},null,2));
}
