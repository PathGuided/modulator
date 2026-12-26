import assert from 'node:assert/strict';
import {assignments,score} from '../../trials/paired.mjs';
import {sumUsd} from '../../trials/registry.mjs';
import {routes} from '../source-twins/probe.mjs';
import {read,project,tasks} from './screen.mjs';
import {veto} from './guard.mjs';

function choose(row,policy) {
  const reverted = !!row.delta && veto(row.delta,policy);
  // A reverted module is graded as the starting file, independently audited in check.mjs.
  const mark = reverted ? (project(row.task).healthy?'P':'F') : row.mark;
  return {...row,arm:policy,reverted,mark,usd:policy==='proposed'?row.usd:0};
}

function compare(rows) {
  const usd = sumUsd(rows);
  function describe(arm) {
    const items = rows.map(r=>choose(r,arm));
    const passed = items.filter(r=>r.mark==='P');
    const names = xs => xs.map(r=>r.task);
    const healthy = passed.filter(r=>project(r.task).healthy).length;
    return {passes:passed.length,healthy,repaired:passed.length-healthy,
      vetoed:names(items.filter(r=>r.reverted)),
      gains:names(items.filter((r,i)=>r.mark==='P' && rows[i].mark!=='P')),
      losses:names(items.filter((r,i)=>r.mark!=='P' && rows[i].mark==='P')),
      perPass:passed.length?usd/passed.length:null};
  }
  const proposed = describe('proposed'), blanket = describe('blanket'), lost = describe('lost');
  const advance = lost.gains.length>=2 && !lost.losses.length && lost.passes>blanket.passes &&
    lost.healthy===tasks.filter(t=>project(t).healthy).length && lost.passes>=10;
  return {usd,proposed,blanket,lost,decision:advance?'advance':'hold',
    finding:'Of 12, proposed passed '+proposed.passes+', blanket '+blanket.passes+' and disappearance '+lost.passes+'.',
    next:advance?'Test an independent task sample including legitimate field removals.':'Check which restrictions change branch or meaning without changing occurrence counts.'};
}

export function replay(plan,log) {
  const jobs = assignments(plan).jobs.filter(j=>j.arm==='proposed');
  assert.deepEqual(tasks,plan.tasks);
  assert.equal(jobs.length,log.outcomes.length);
  for (const [i,r] of log.outcomes.entries()) {
    const {mark,hash,delta,call,usd,typeOnly,project:local,consumers,...job} = r;
    assert.deepEqual(job,jobs[i]);
    const [model,pin,provider] = Object.values(routes).find(route=>route[0]===r.model);
    assert.deepEqual([call.model,call.pin,call.provider,call.usd],[model,pin,provider,usd]);
    assert.ok(usd>0 && call.input>0 && call.output>0);
    if (['I','C'].includes(mark)) {
      assert.ok(!hash && !delta);
      continue;
    }
    assert.match(hash,/^[0-9a-f]{64}$/);
    assert.equal(mark,typeOnly && local && consumers?'P':'F');
    assert.ok(delta.length>0);
    for (const d of delta) {
      for (const counts of [d.initial,d.proposal]) {
        assert.ok(Number.isInteger(counts.total) && Number.isInteger(counts.forbidden));
        assert.ok(counts.total>=counts.forbidden && counts.forbidden>=0);
      }
    }
  }
  const outcomes = log.outcomes.flatMap(r=>Object.keys(plan.arms).map(a=>choose(r,a)));
  const card = score(plan,{...log,outcomes});
  const byModel = Object.fromEntries(plan.models.map(m=>[m,compare(log.outcomes.filter(r=>r.model===m))]));
  const n = Object.values(byModel).filter(r=>r.decision==='advance').length;
  return {...card,byModel,finding:'The field disappearance check qualified on '+n+' of four routes.',
    next:'Add legitimate field deletions and equivalent rewrites to the next comparison.'};
}

if (import.meta.main) {
  const card = replay(read('novel','plan'),read('novel','observations'));
  assert.deepEqual(card,read('novel','result'));
  console.log(card.finding);
}
