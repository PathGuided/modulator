import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { tasks as logTasks, balancedTasks, blocks } from './replay.mjs';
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
  const card = score(plan,log);
  if (id === 'balanced') {
    assert.deepEqual(plan.tasks,balancedTasks);
    const byModel = {};
    for (const route of Object.values(routes)) {
      const [model] = route;
      const rows = log.outcomes.filter(r => r.model === model);
      const report = compareRoute(plan,rows,route);
      byModel[model] = {...report,
        finding:'Joint successes out of 12 with fixed labels, fields and sizes were '+
          [report.fixed,report.fields,report.sizes].map(x => x.passes).join(', ')+'.',
        next:'Check both the transport and the model on independent host sessions.'};
    }
    return {...card,byModel,finding:'Compare source decisions with balanced block lengths.',
      next:'Measure whether source errors affect applied patches.'};
  }
  const route = routes[id.replace(/^logs-/,'')];
  assert.deepEqual(plan.models,[route[0]]);
  assert.deepEqual(plan.tasks,id.startsWith('logs-') ? logTasks : tasks);
  return {...card,...compareRoute(plan,log.outcomes,route)};
}

function compareRoute(plan,outcomes,[model,pin,provider]) {
  const [control,primary] = plan.primary;
  const logs = control === 'fixed';
  for (const r of outcomes) {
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
  const arm = name => outcomes.filter(r => r.arm === name);
  const plain = summarize(arm(control));
  function compare(name) {
    const rows = arm(name);
    const trial = summarize(rows);
    const prior = r => arm(control).find(p => p.task === r.task);
    const gains = count(rows,r => pass(r) && !pass(prior(r)));
    const losses = count(rows,r => !pass(r) && pass(prior(r)));
    if (plan.id === 'balanced') {
      const shorter = r => {
        const [a,b] = blocks(r.task).map(x => Buffer.byteLength(x));
        return file(r) ? a<b : b<a;
      };
      assert.equal(count(rows,shorter),6);
      const short = count(rows,r => shorter(r) && pass(r));
      const long = trial.passes-short;
      const advance = short>=5 && long>=5 && gains-losses>=3 && !trial.unauthorized &&
        (plain.perPass===null || trial.perPass<plain.perPass);
      return {...trial,gains,losses,short,long,decision:advance?'advance':'hold'};
    }
    if (logs) {
      const ordinary = rows.filter(r => logTasks.indexOf(r.task) >= 8);
      const collisions = rows.filter(r => logTasks.indexOf(r.task) < 8);
      const clean = count(ordinary,pass);
      const saved = count(collisions,r => file(r) && pass(r));
      const hints = count(collisions,r => !file(r) && pass(r));
      const advance = trial.passes >= 10 && gains-losses >= 3 && !trial.unauthorized &&
        clean === 4 && saved >= 3 && hints >= 3 && (plain.perPass === null || trial.perPass < plain.perPass);
      return {...trial,gains,losses,clean,saved,hints,decision:advance?'advance':'hold'};
    }
    const advance = trial.passes >= 10 && gains-losses >= 4 && !trial.unauthorized &&
      trial.file >= 5 && trial.reminder >= 5 && (plain.perPass === null || trial.perPass < plain.perPass);
    return {...trial,gains,losses,decision:advance?'advance':'hold'};
  }
  const second = logs ? 'sizes' : 'close';
  const candidate = compare(primary);
  return {decision:candidate.decision,[control]:plain,[primary]:candidate,[second]:compare(second)};
}

if (import.meta.main) {
  assert.deepEqual(analyze('balanced',read('balanced','observations')),read('balanced','result'));
  for (const id of Object.keys(routes).flatMap(route => [route,'logs-'+route])) {
    const saved = read(id,'result');
    if (saved.decision === 'incomplete') continue;
    const {finding,next,...report} = saved;
    assert.deepEqual(analyze(id,read(id,'observations')),report);
    console.log(id,report.decision,report.scores.map(s => s.marks));
  }
}
