import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import * as patch from '../verdict-controls/patch.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/neighbors/'+file+'.json',import.meta.url)));
const plan = read('plan');
const tolerance = 1e-10;

// The policy sees only proposal identity, reported confidence and the previous
// audit. Indices are used to remove a selection, never to resolve a tie.
export function choices(arm, pool, previous) {
  const follow = arm==='blind' || (previous?.error && ['adaptive','expand'].includes(arm));
  const neighbors = previous ? pool.filter(p=>p.group===previous.group) : [];
  const eligible = follow && neighbors.length ? neighbors : pool;
  if (arm==='uniform' || arm==='expand') return eligible;
  const low = Math.min(...eligible.map(p=>p.confidence));
  return eligible.filter(p=>p.confidence===low);
}

// Visit each branch of the finite design, observing a grade only after selection.
export function sample(arm, pool, slots, audit) {
  const counts = {found:0, falseApprovals:0, correct:0, opportunities:0};
  function visit(remaining, left, probability, previous) {
    if (!left) return;
    if (previous?.error && remaining.some(p=>p.group===previous.group)) {
      counts.opportunities += probability;
    }
    const next = choices(arm, remaining, previous);
    assert.ok(next.length>0);
    const weight = probability/next.length;
    for (const chosen of next) {
      const {error, falseApproval} = audit(chosen.id);
      if (error) counts.found += weight;
      else counts.correct += weight;
      if (falseApproval) counts.falseApprovals += weight;
      visit(remaining.filter(p=>p!==chosen),left-1,weight,{group:chosen.group,error});
    }
  }
  visit(pool, slots, 1);
  assert.ok(Math.abs(counts.found+counts.correct-slots)<tolerance);
  return counts;
}

function batch(rows) {
  const pool = [], grades = [];
  const prompts = new Set();
  for (const row of rows) {
    const {task,arm,mark,verdict,confidence} = row;
    const prompt = patch.prompt(task,arm);
    assert.ok(!prompts.has(prompt));
    prompts.add(prompt);
    if (mark==='C' || mark==='I') {
      assert.equal(verdict,undefined);
      continue;
    }
    assert.deepEqual(patch.grade(task,arm,JSON.stringify({verdict,confidence}),false),
      {mark,verdict,confidence});
    const prefix = 'Review this proposed patch to an empty index: ';
    assert.ok(prompt.startsWith(prefix));
    const group = JSON.stringify(JSON.parse(prompt.split('\n')[0].slice(prefix.length)).add);
    assert.ok(group);
    pool.push({id:grades.length,group,confidence});
    grades.push({error:mark==='F',falseApproval:mark==='F' && verdict==='accept'});
  }
  assert.equal(prompts.size,12);
  const slots = Math.floor(pool.length/4);
  const policies = Object.fromEntries(Object.keys(plan.arms).map(arm=>
    [arm,sample(arm,pool,slots,id=>grades[id])]));
  const errors = grades.filter(g=>g.error).length;
  const falseApprovals = grades.filter(g=>g.falseApproval).length;
  const {uniform} = policies;
  assert.ok(Math.abs(uniform.found-slots*errors/pool.length)<tolerance);
  assert.ok(Math.abs(uniform.falseApprovals-slots*falseApprovals/pool.length)<tolerance);
  return {valid:pool.length,cutoffs:rows.filter(r=>r.mark==='C').length,
    invalid:rows.filter(r=>r.mark==='I').length, slots, errors, falseApprovals, policies};
}

export function advance(batches) {
  const total = (arm,field) => Object.values(batches).reduce((s,b)=>s+b.policies[arm][field],0);
  return total('adaptive','opportunities')>=1-tolerance &&
    ['uniform','confidence','blind'].every(arm=>
      total('adaptive','found')>=total(arm,'found')+1-tolerance &&
      total('adaptive','falseApprovals')>=total(arm,'falseApprovals')-tolerance);
}

if (import.meta.main) {
  const source = patch.read('plan'), log = patch.read('observations');
  score(source,log);
  assert.deepEqual(plan.tasks,Object.keys(source.arms));
  assert.deepEqual(plan.models,source.models);
  const {jobs,planHash} = assignments(plan);
  const data = {};
  for (const model of plan.models) {
    const rows = log.outcomes.filter(r=>r.model===model);
    const batches = Object.fromEntries(plan.tasks.map(task=>
      [task,batch(rows.filter(r=>r.arm===task))]));
    data[model] = {sourceUsd:sumUsd(rows),advance:advance(batches),batches};
  }
  const outcomes = jobs.map(job=>{
    const p = data[job.model].batches[job.task].policies;
    const row = p[job.arm];
    const pass = row.found>p.uniform.found+tolerance &&
      row.falseApprovals>=p.uniform.falseApprovals-tolerance;
    return {...job,mark:pass?'P':'F',usd:0};
  });
  const saved = process.argv.includes('--check') ? read('result') : null;
  const date = saved?.date ?? new Date().toISOString().slice(0,10);
  const result = {...score(plan,{planHash,date,outcomes}),data};
  const rounded = JSON.stringify(result,(_,v)=>typeof v==='number'?+v.toFixed(10):v,2);
  if (saved) {
    const {finding,next,byModel,...rest} = saved;
    assert.deepEqual(JSON.parse(rounded),rest);
    for (const model of plan.models) {
      assert.equal(byModel[model].decision,data[model].advance?'advance':'hold');
      const batches = Object.values(data[model].batches);
      const sum = f => batches.reduce((s,b)=>s+f(b),0);
      console.log(model,byModel[model].decision,'slots',sum(b=>b.slots),'errors',sum(b=>b.errors));
      console.table(Object.fromEntries(Object.keys(plan.arms).map(arm=>[arm,
        Object.fromEntries(Object.keys(batches[0].policies[arm]).map(key=>
          [key,+sum(b=>b.policies[arm][key]).toFixed(3)]))])));
    }
  } else console.log(rounded);
}
