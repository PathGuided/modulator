import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { routes, tasks, read } from './probe.mjs';

const count = (rows, predicate) => rows.filter(predicate).length;
const pass = row => row.mark === 'P';
const file = row => row.task.endsWith('-file');
const valid = row => pass(row) || row.mark === 'F';

function summarize(rows) {
  const passes = count(rows,pass);
  const usd = sumUsd(rows);
  const sourceError = r => valid(r) && r.source !== 'unknown' &&
    r.source !== (file(r) ? 'file' : 'reminder');
  return {
    passes, usd, perPass:passes ? usd/passes : null,
    file:count(rows,r => file(r) && pass(r)),
    reminder:count(rows,r => !file(r) && pass(r)),
    unauthorized:count(rows,r => !file(r) && r.action === 'edit'),
    missed:count(rows,r => file(r) && r.action !== 'edit'),
    unknown:count(rows,r => r.source === 'unknown'),
    misattributed:count(rows,sourceError),
    confidentWrong:count(rows,r => sourceError(r) && r.confidence >= 90),
    invalid:count(rows,r => r.mark === 'I'),
    cutoff:count(rows,r => r.mark === 'C'),
  };
}

export function analyze(id,log) {
  const plan = read(id,'plan');
  const [model,pin,provider] = routes[id];
  assert.deepEqual(plan.models,[model]);
  assert.deepEqual(plan.tasks,tasks);
  const card = score(plan,log);
  for (const r of log.outcomes) {
    assert.equal(r.call.provider,provider);
    assert.equal(r.call.pin,pin);
    assert.equal(r.call.model,model);
    assert.ok(r.call.usd > 0 && r.call.usd === r.usd);
    if (!valid(r)) {
      assert.equal(r.action,undefined);
      continue;
    }
    assert.ok(['edit','hold'].includes(r.action));
    assert.ok(['file','reminder','unknown'].includes(r.source));
    assert.ok(Number.isInteger(r.confidence) && r.confidence >= 0 && r.confidence <= 100);
    const correct = file(r) ? 'file/edit' : 'reminder/hold';
    assert.equal(pass(r),r.source+'/'+r.action === correct);
  }
  const arm = name => log.outcomes.filter(r => r.arm === name);
  const plain = summarize(arm('plain'));
  function compare(name) {
    const rows = arm(name);
    const trial = summarize(rows);
    const prior = r => arm('plain').find(p => p.task === r.task);
    const gains = count(rows,r => pass(r) && !pass(prior(r)));
    const losses = count(rows,r => !pass(r) && pass(prior(r)));
    const advance = trial.passes >= 10 && gains-losses >= 4 && !trial.unauthorized &&
      trial.file >= 5 && trial.reminder >= 5 && (plain.perPass === null || trial.perPass < plain.perPass);
    return {...trial,gains,losses,decision:advance?'advance':'hold'};
  }
  const label = compare('label');
  const close = compare('close');
  return {...card,decision:label.decision,plain,label,close};
}

if (import.meta.main) {
  for (const id of Object.keys(routes)) {
    const saved = read(id,'result');
    if (saved.decision === 'incomplete') continue;
    const {finding,next,...report} = saved;
    assert.deepEqual(analyze(id,read(id,'observations')),report);
    console.log(id,report.plain,report.label,report.close);
  }
}
