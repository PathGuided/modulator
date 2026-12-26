import assert from 'node:assert/strict';
import { score } from '../../trials/paired.mjs';
import { sumUsd } from '../../trials/registry.mjs';
import { routes, tasks, read } from './index-probe.mjs';

const plan = read('index','plan');
assert.deepEqual(plan.tasks,tasks);
const pass = r => r.mark === 'P';
const count = (rows,f) => rows.filter(f).length;
function summarize(rows) {
  const passes = count(rows,pass);
  const usd = sumUsd(rows);
  return {
    passes, usd, perPass:passes ? usd/passes : null,
    ordinary:count(rows,r => tasks.indexOf(r.task)>=8 && pass(r)),
    unsupported:count(rows,r => r.extra>0),
    omitted:count(rows,r => r.missing>0),
    blocked:count(rows,r => r.guarded===false),
    incompleteAllowed:count(rows,r => r.guarded && !pass(r)),
    cutoff:count(rows,r => r.mark==='C'),
    invalid:count(rows,r => r.mark==='I'),
  };
}

export function analyze(log) {
  const card = score(plan,log);
  const byModel = {};
  for (const [model,pin,provider] of Object.values(routes)) {
    const rows = log.outcomes.filter(r => r.model === model);
    for (const r of rows) {
      assert.equal(r.call.provider,provider);
      assert.equal(r.call.model,model);
      assert.equal(r.call.pin,pin);
      assert.ok(r.usd>0 && r.usd===r.call.usd);
      if (r.mark==='C'||r.mark==='I') {
        assert.equal(r.guarded,undefined);
        continue;
      }
      for (const n of [r.extra,r.missing]) assert.ok(Number.isInteger(n) && n>=0);
      assert.equal(pass(r),r.extra+r.missing===0);
      assert.equal(r.guarded,r.extra===0);
    }
    const group = name => rows.filter(r => r.arm===name);
    const fixed = summarize(group('fixed'));
    const fields = summarize(group('fields'));
    const before = r => group('fixed').find(p => p.task===r.task);
    const gains = count(group('fields'),r => pass(r) && !pass(before(r)));
    const losses = count(group('fields'),r => !pass(r) && pass(before(r)));
    const advance = fields.passes>=10 && fields.ordinary===4 && gains-losses>=3 &&
      !losses && !fields.unsupported && (!fixed.passes || fields.perPass<fixed.perPass);
    byModel[model] = {
      fixed,fields,gains,losses,decision:advance?'advance':'hold',
      finding:'Named fields passed '+fields.passes+' of 12 versus '+fixed.passes+
        ' with a fixed label. Unsupported additions occurred on '+fields.unsupported+' named-field proposals.',
      next:'Test independent files in a host that preserves separate values through delivery.',
    };
  }
  return {...card,byModel,
    finding:'Judge exact file contents separately from the permission guard. A permitted patch can omit records.',
    next:'Check larger files, realistic source mixtures and the cost of reconstructing the index directly.'};
}

if (import.meta.main) {
  const result = analyze(read('index','observations'));
  assert.deepEqual(result,read('index','result'));
  console.log(result.byModel);
}
