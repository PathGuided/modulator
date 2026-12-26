import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { shuffle, tasks } from './shards.mjs';

function read(name) {
  return JSON.parse(readFileSync(new URL('./trials/shards/'+name+'.json',import.meta.url)));
}
const plan = read('plan');
assert.deepEqual(plan.tasks,tasks);
const sample = new Set(shuffle(tasks,1191).slice(0,6));

// Only public signals enter the policy. Each draw consumes a slot even on a cutoff.
export function needsReview(arm, task, {missing,unbalanced}) {
  if (missing === undefined) return false;
  switch (arm) {
    case 'full': return true;
    case 'inventory': return missing;
    case 'conserve': return missing || unbalanced;
    case 'random': return sample.has(task);
    case 'hybrid': return sample.has(task) || missing || unbalanced;
    case 'none': return false;
    default: throw new Error('Unknown policy');
  }
}

const pass = x => x.mark === 'P';
const wrong = x => x.mark === 'F' && !x.blocked;
const count = (xs,fn) => xs.filter(fn).length;

function validate(row, index) {
  const {calls,initial,review,confidence} = row;
  const valid = ['P','F'].includes(initial.mark);
  assert.equal(Boolean(review),valid);
  assert.equal(calls.length,valid ? 2 : 1);
  if (valid) assert.ok(Number.isInteger(confidence) && confidence>=0 && confidence<=100);
  else assert.equal(confidence,undefined);
  for (const x of [initial,review].filter(Boolean)) {
    assert.ok(['P','F','I','C'].includes(x.mark));
    if (x.mark==='P'||x.mark==='F') {
      for (const key of ['blocked','missing','unbalanced']) assert.equal(typeof x[key],'boolean');
      if (pass(x)) assert.ok(!x.blocked && !x.missing && !x.unbalanced);
      if (x.blocked) assert.equal(x.missing,true);
    } else assert.equal(x.missing,undefined);
  }
  for (const c of calls) {
    assert.equal(c.model,plan.models[index]);
    assert.equal(c.provider,['Meta','Tencent'][index]);
    assert.ok(Number.isFinite(c.usd) && c.usd>0 && c.usd<0.01);
  }
}

function replay(arm,rows,outcomes) {
  const decisions = rows.map(({model,task,initial,review,calls})=>{
    const use = needsReview(arm,task,initial);
    const final = use ? review : initial;
    const usd = sumUsd(use ? calls : [calls[0]]);
    outcomes.push({model,task,repeat:1,arm,mark:final.mark,usd});
    return {initial,final,full:review ?? initial,use,usd,reviewUsd:use ? calls[1].usd : 0};
  });
  const passes = count(decisions,d=>pass(d.final));
  return {
    arm, passes, reviews:count(decisions,d=>d.use),
    losses:count(decisions,d=>pass(d.full) && !pass(d.final)),
    gains:count(decisions,d=>!pass(d.full) && pass(d.final)),
    rescued:count(decisions,d=>!pass(d.initial) && pass(d.final)),
    spoiled:count(decisions,d=>pass(d.initial) && !pass(d.final)),
    wrong:count(decisions,d=>wrong(d.final)), blocked:count(decisions,d=>d.final.blocked),
    cutoffs:count(decisions,d=>d.final.mark==='C'), invalid:count(decisions,d=>d.final.mark==='I'),
    usd:sumUsd(decisions), perPass:passes ? sumUsd(decisions)/passes : null,
    reviewUsd:sumUsd(decisions.map(d=>({usd:d.reviewUsd}))),
  };
}

export function analyze(log) {
  assert.equal(log.planHash,digest(plan));
  assert.equal(log.rows.length,plan.models.length*tasks.length);
  const calls = log.rows.flatMap(r=>r.calls);
  assert.ok(sumUsd(calls)<=plan.budgetUsd);
  const outcomes = [], reports = [];
  for (const [index,model] of plan.models.entries()) {
    const rows = tasks.map(task=>log.rows.find(r=>r.model===model && r.task===task));
    for (const r of rows) validate(r,index);
    const arms = Object.keys(plan.arms).map(arm=>replay(arm,rows,outcomes));
    const [full,conserve] = arms;
    for (const arm of arms) {
      arm.savings = arm.perPass && full.perPass ? 1-arm.perPass/full.perPass : null;
      arm.reviewSavings = full.reviewUsd ? 1-arm.reviewUsd/full.reviewUsd : null;
    }
    const valid = rows.filter(r=>r.review);
    const alarms = valid.filter(r=>needsReview('conserve',r.task,r.initial));
    const errors = valid.filter(r=>wrong(r.initial));
    const confident = errors.filter(r=>r.confidence>=90);
    const highRescues = count(confident,r=>pass(r.review));
    const expected = valid.length ? full.rescued * conserve.reviews/valid.length : 0;
    const advance = conserve.savings>=0.25 && conserve.losses===0 && conserve.wrong<=full.wrong
      && highRescues>=2 && conserve.rescued>expected;
    reports.push({
      model,advance,valid:valid.length,alarms:alarms.length,falseAlarms:count(alarms,r=>pass(r.initial)),
      silent:errors.length,detected:count(errors,r=>alarms.includes(r)),
      confident:confident.length,highRescues,highRetained:count(confident,r=>pass(r.review)&&alarms.includes(r)),
      missed:errors.filter(r=>!alarms.includes(r)).map(r=>r.task),
      equalBudgetExpectedRescues:expected,arms,
    });
  }
  const card = score(plan,{date:log.date,planHash:log.planHash,outcomes});
  return {calls:calls.length,usd:sumUsd(calls),reports,card};
}

if (import.meta.main) {
  const {calls,usd,reports,card} = analyze(read('observations'));
  const saved = read('result');
  for (const k of Object.keys(card)) assert.deepEqual(card[k],saved[k]);
  for (const r of reports) assert.equal(saved.byModel[r.model].decision,r.advance?'advance':'hold');
  console.log(JSON.stringify({calls,usd,reports},null,2));
}
