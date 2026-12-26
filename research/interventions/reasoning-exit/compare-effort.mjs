import assert from 'node:assert/strict';
import {assignments, score} from '../../trials/paired.mjs';
import {digest} from '../../trials/registry.mjs';
import {pairedEffort} from '../../trials/effort.mjs';
import {routes} from '../source-twins/probe.mjs';
import {workloads, request, fingerprint} from './workloads.mjs';

function checkCalls(plan, outcomes, workload) {
  const {jobs} = assignments(plan);
  assert.deepEqual(plan.tasks, workload.tasks);
  assert.equal(plan.repeats, 1);
  assert.equal(plan.tasks.length, 12);
  const modules = new Map();
  for (const [i, row] of outcomes.entries()) {
    const {call, usd, mark, id, hash, typeOnly, project, consumers, ...job} = row;
    assert.deepEqual(job, jobs[i]);
    const [model, pin, provider, floor] = Object.values(routes).find(r => r[0] === job.model);
    const effort = job.arm === 'low' ? 'low' : floor === 'minimal' ? 'minimal' : 'none';
    const body = request(plan, job);
    assert.deepEqual(body.provider, {only: [pin], allow_fallbacks: false});
    assert.equal(plan.effort.routes[model].provider, provider);
    assert.equal(body.reasoning.effort, effort);
    assert.equal(fingerprint(body), call.requestHash);
    assert.deepEqual([call.model, call.pin, call.provider, call.effort, call.usd], [model, pin, provider, effort, usd]);
    assert.ok(usd > 0 && [call.input, call.output].every(n => Number.isInteger(n) && n > 0));
    assert.ok(Number.isInteger(call.reasoningTokens) && call.reasoningTokens >= 0 && call.reasoningTokens <= call.output);
    if (effort === 'none') assert.equal(call.reasoningTokens, 0);
    assert.ok(['stop','length'].includes(call.finish));
    assert.equal(call.finish === 'length', mark === 'C');
    if (plan.id === 'contracts') {
      const grade = workload.grade(job.task, String(id), mark === 'C');
      assert.equal(mark, grade.mark);
      assert.equal(id, grade.id);
    } else if (mark === 'P' || mark === 'F') {
      assert.match(hash, /^[a-f0-9]{64}$/);
      const flags = [typeOnly, project, consumers];
      assert.ok(flags.every(x => typeof x === 'boolean'));
      assert.equal(mark, flags.every(Boolean) ? 'P' : 'F');
      const key = job.task + ':' + hash;
      if (modules.has(key)) assert.deepEqual(modules.get(key), flags);
      modules.set(key, flags);
    } else assert.deepEqual([hash, typeOnly, project, consumers], Array(4).fill(undefined));
  }
}

export function compareEffort(plan, log) {
  const card = score(plan, log);
  const workload = workloads[plan.id];
  checkCalls(plan, log.outcomes, workload);
  const byModel = {};
  for (const model of plan.models) {
    const {control, reduced, losses, corrections, cutoffRecoveries, invalidRecoveries} = pairedEffort(plan, card.scores, model);
    const usage = plan.primary.map(arm => {
      const rows = log.outcomes.filter(r => r.model === model && r.arm === arm);
      const clean = rows.filter(r => workload.clean(r.task));
      return {
        arm, clean: clean.length, cleanPassed: clean.filter(r => r.mark === 'P').length,
        reasoningTokens: rows.reduce((sum, r) => sum + r.call.reasoningTokens, 0),
        overCap: rows.filter(r => r.call.output > plan.effort.maxTokens).map(r => r.task),
      };
    });
    const ratio = control.usdPerPass && reduced.usdPerPass ? reduced.usdPerPass / control.usdPerPass : null;
    const advance = reduced.passes >= 10 && usage[1].cleanPassed === usage[1].clean && !losses &&
      ratio !== null && ((reduced.passes >= control.passes + 2 && ratio <= 1) || ratio <= 0.75);
    byModel[model] = {
      usage, corrections, cutoffRecoveries, invalidRecoveries, losses, ratio, decision: advance ? 'advance' : 'hold',
      finding: 'Lower effort changed passes from ' + control.passes + ' to ' + reduced.passes +
        ' of 12, with ' + cutoffRecoveries + ' cutoff recoveries and ' + losses + ' losses.',
      next: advance ? 'Repeat on unseen tasks with independent grading.' :
        'Keep the current setting and examine failures on clean and changed inputs separately.',
    };
  }
  const n = Object.values(byModel).filter(r => r.decision === 'advance').length;
  return {...card, observationsHash: digest(log), byModel, finding: 'Reduced effort qualified for replication on ' + n + ' of ' + plan.models.length + ' routes.',
    next: 'Retain the workload, effort pair and token cap when selecting follow-ups.'};
}
