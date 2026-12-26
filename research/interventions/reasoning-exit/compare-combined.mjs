import assert from 'node:assert/strict';
import {assessModels} from '../../trials/decisions.mjs';
import {measureOffsets} from '../../trials/offsets.mjs';
import {assignments} from '../../trials/paired.mjs';
import {digest, summarize} from '../../trials/registry.mjs';
import {routes} from '../source-twins/probe.mjs';
import {tasks, grade, request} from './combined.mjs';

export function compareCombined(plan, log) {
  const {jobs} = assignments(plan);
  assert.deepEqual(plan.tasks, tasks);
  assert.deepEqual(plan.primary, ['allFloor', 'shortLow']);
  assert.equal(plan.repeats, 1);
  const card = measureOffsets(plan, log, 'allLow', 'shortFloor');
  for (const [i, row] of log.outcomes.entries()) {
    const {mark, id, call, usd, elapsedMs, ...job} = row;
    assert.deepEqual(job, jobs[i]);
    const body = request(plan, job);
    const [model, pin, provider, minimum] = Object.values(routes).find(r => r[0] === job.model);
    const level = job.arm.endsWith('Low') ? 'low' : minimum === 'minimal' ? 'minimal' : 'none';
    assert.equal(digest(body), call.requestHash);
    assert.deepEqual(body.provider, {only: [pin], allow_fallbacks: false});
    assert.equal(body.reasoning.effort, level);
    assert.equal(plan.effort.routes[model].provider, provider);
    assert.ok(call.input > 0 && call.output > 0);
    assert.ok(Number.isSafeInteger(call.reasoningTokens) && call.reasoningTokens >= 0 && call.reasoningTokens <= call.output);
    if (level === 'none') assert.equal(call.reasoningTokens, 0);
    assert.deepEqual([call.model, call.pin, call.provider, call.effort, call.usd], [model, pin, provider, level, usd]);
    assert.ok(usd > 0 && elapsedMs > 0 && ['stop','length'].includes(call.finish));
    const expected = grade(job.task, job.arm, String(id), call.finish === 'length');
    assert.equal(mark, expected.mark);
    assert.equal(id, expected.id);
  }

  const result = {...card, observationsHash: digest(log), finding: 'Pending', next: 'Pending',
    byModel: Object.fromEntries(plan.models.map(m => [m, {decision:'hold', finding:'Pending', next:'Pending'}]))};
  const assessments = assessModels(plan, result, summarize(plan, result));
  for (const {model, status, reasons, passes, controlPasses} of assessments) {
    const {secondGivenFirst, net} = card.offsets[model];
    const marks = Object.fromEntries(card.scores.filter(r => r.model === model).map(r => [r.arm, r.marks]));
    const failed = tasks.filter((_, i) => marks.shortLow[i] !== 'P');
    const lost = arm => tasks.filter((_, i) => marks[arm][i] === 'P' && marks.shortLow[i] !== 'P');
    const lostVsReasoning = lost('allLow'), lostVsFiltering = lost('shortFloor');
    const missedClean = failed.filter(task => task.endsWith('-correct'));
    if (passes < 16) reasons.push('fewer than 16 passes');
    if (missedClean.length) reasons.push('clean cases');
    if (lostVsReasoning.length || lostVsFiltering.length) reasons.push('lost passes against a single change');
    if (secondGivenFirst.tokens >= 0) reasons.push('no token offset');
    const advance = status === 'promising' && !reasons.length;
    result.byModel[model] = {
      decision: advance ? 'advance' : 'hold', reasons, missedClean, lostVsReasoning, lostVsFiltering,
      finding: 'Combined changed passes from ' + controlPasses + ' to ' + passes + ' of 18. Net token change was ' + net.tokens + '.',
      next: advance ? 'Replicate on independently graded reviews with natural proposals.' :
        'Inspect the two single changes before spending more on this combination.',
    };
  }
  const n = Object.values(result.byModel).filter(r => r.decision === 'advance').length;
  result.finding = 'The combined review qualified for replication on ' + n + ' of four routes.';
  result.next = 'Check whether savings persist with natural candidate lists and end-to-end timing.';
  summarize(plan, result);
  return result;
}
