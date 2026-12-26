// Report each registered comparison separately, even on identical routes.
// The registry has already checked the plan hash, score lengths and budget.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {score} from './paired.mjs';
import {parseArgs} from 'node:util';
import {digest, studies} from './registry.mjs';

const historical = {
  'reasoning-exit/types': {
    observationsHash: '782109ebd5e4f1822f5b3a60326cf85502418037a19661f0abdaf0ae113194cb',
    hash: '410e5125493ef32f08b81b96d168c3554d525f0d41fc2c8811f8a35ab52e1e25',
    comparisons: [['typescript-api-full', 'low', 'off']],
  },
  'reasoning-exit/retention': {
    observationsHash: '4bbbe9024d53ad5b5df9d4eafba46ec15363522d5220ab772e7e34f4a95db789',
    hash: 'db69325a991416bef9ec167e75db8fff3d3c89e18231f6e57747c5e58aa51ae6',
    // The primary contrast changes both effort and output format.
    comparisons: [['typescript-union-full', 'low', 'off'], ['typescript-union-keep', 'lowKeep', 'offKeep']],
  },
};
const originalRoutes = {
  'tencent/hy4.1-flash': {pin: 'tencent/fp8', provider: 'Tencent'},
  'deepseek/deepseek-v4.1-flash-1214': {pin: 'pareto-inference/fp8', provider: 'Pareto Inference'},
};

export function pairedEffort(plan, scores, model, arms = plan.primary) {
  const [a, b] = arms.map(arm => scores.find(s => s.model === model && s.arm === arm));
  const pairs = Array.from(a.marks, (control, i) => ({
    task: plan.tasks[i % plan.tasks.length], repeat: 1 + Math.floor(i / plan.tasks.length),
    control, reduced: b.marks[i],
  }));
  const count = predicate => pairs.filter(predicate).length;
  const armStats = ({marks, usd, elapsedMs}) => {
    const n = mark => marks.split(mark).length - 1;
    const passes = n('P');
    return {...(elapsedMs === undefined ? {} : {meanMs: elapsedMs / marks.length}), passes, cutoffs: n('C'), invalid: n('I'), usd, usdPerPass: passes ? usd / passes : null};
  };
  const recovered = mark => count(p => p.control === mark && p.reduced === 'P');
  return {
    control: armStats(a), reduced: armStats(b),
    corrections: recovered('F'), cutoffRecoveries: recovered('C'), invalidRecoveries: recovered('I'),
    losses: count(p => p.control === 'P' && p.reduced !== 'P'), pairs,
  };
}

function comparisons({key, plan, result}) {
  if (plan.effort?.contrasts) return plan.effort.contrasts.map(c => ({...plan.effort, ...c}));
  if (plan.effort) return [{...plan.effort, arms: plan.primary}];
  const legacy = historical[key];
  if (!legacy) return [];
  assert.equal(result.planHash, legacy.hash, 'Recheck historical effort mapping for ' + key);
  return legacy.comparisons.map(([workload, a, b]) => ({
    observationsHash: legacy.observationsHash, workload, maxTokens: 1536, temperature: 0.3, arms: [a, b],
    routes: Object.fromEntries(plan.models.map(model => [model, {
      ...originalRoutes[model], levels: {[a]: 'low', [b]: 'none'},
    }])),
  }));
}

// Match by assignment, never by the shuffled order of calls.
const assignment = (model, task, repeat, arm) => JSON.stringify([model, task, repeat, arm]);

export function receipts(plan, result, log, designs) {
  const card = score(plan, log);
  assert.equal(card.date, result.date);
  assert.deepEqual(card.scores, result.scores);
  // Arm totals cannot detect a swap of charges between two passing tasks.
  assert.equal(digest(log), plan.effort ? result.observationsHash : designs[0].observationsHash, 'Effort observations changed');
  const usage = new Map();
  for (const {model, arm, task, repeat, call, usd, elapsedMs} of log.outcomes) {
    const {routes} = designs.find(d => d.arms.includes(arm));
    const {provider, pin, levels} = routes[model];
    assert.deepEqual([call.model, call.pin, call.provider, call.usd], [model, pin, provider, usd]);
    if (plan.effort) assert.equal(call.effort, levels[arm]);
    const {input, output, reasoningTokens} = call;
    assert.ok([input, output].every(n => Number.isSafeInteger(n) && n > 0));
    if (reasoningTokens != null) assert.ok(Number.isSafeInteger(reasoningTokens) && reasoningTokens >= 0 && reasoningTokens <= output);
    usage.set(assignment(model, task, repeat, arm), {usd, input, output, elapsedMs, reasoningTokens: reasoningTokens ?? null});
  }
  return usage;
}

export function effortReport(entries = studies()) {
  const rows = [];
  for (const entry of entries) {
    const {key, plan, result} = entry;
    if (!result?.scores) continue;
    const designs = comparisons(entry);
    if (!designs.length) continue;
    const [idea, trial] = key.split('/');
    const file = new URL('../interventions/' + idea + '/trials/' + trial + '/observations.json', import.meta.url);
    const usage = receipts(plan, result, JSON.parse(readFileSync(file)), designs);
    for (const {workload, maxTokens, temperature, routes, arms} of designs) {
      for (const model of plan.models) {
        const {provider, pin, levels} = routes[model];
        const primary = arms.every((arm, i) => arm === plan.primary[i]);
        const verdict = result.byModel?.[model];
        const stats = pairedEffort(plan, result.scores, model, arms);
        for (const pair of stats.pairs) {
          pair.usage = arms.map(arm => usage.get(assignment(model, pair.task, pair.repeat, arm)));
        }
        rows.push({
          key, planHash: result.planHash, date: result.date, stage: plan.stage, design: plan.design,
          model, provider, pin, workload, maxTokens, temperature, arms,
          efforts: arms.map(arm => levels[arm]), tasks: plan.tasks.length, repeats: plan.repeats,
          // A decision about a compound intervention does not apply to its components.
          decision: primary ? verdict?.decision ?? result.decision : null,
          finding: primary ? verdict?.finding ?? result.finding : null,
          ...stats,
        });
      }
    }
  }
  return rows;
}

export function lookup(rows, {task, ...filters} = {}) {
  for (const key of Object.keys(filters)) {
    assert.ok(['model','pin','workload','maxTokens','temperature'].includes(key), 'Unknown effort filter ' + key);
  }
  return rows.flatMap(row => {
    if (Object.entries(filters).some(([k, v]) => v !== undefined && row[k] !== v)) return [];
    if (task === undefined) return [row];
    const pairs = row.pairs.filter(p => p.task === task);
    if (!pairs.length) return [];
    const {key, planHash, date, model, provider, pin, workload, maxTokens, temperature, efforts} = row;
    return [{key, planHash, date, model, provider, pin, workload, maxTokens, temperature, efforts, pairs}];
  });
}

if (import.meta.main) {
  const options = Object.fromEntries(['model','pin','workload','max-tokens','temperature','task'].map(k => [k, {type:'string'}]));
  const {values: v} = parseArgs({options: {...options, json: {type:'boolean'}}});
  const rows = lookup(effortReport(), {
    model: v.model, pin: v.pin, task: v.task, workload: v.workload,
    maxTokens: v['max-tokens'] === undefined ? undefined : Number(v['max-tokens']),
    temperature: v.temperature === undefined ? undefined : Number(v.temperature),
  });
  if (v.json) console.log(JSON.stringify(rows, null, 2));
  else if (!rows.length) console.log('No matching effort comparisons.');
  else for (const row of rows) {
    const {key, model, pin, workload, maxTokens, efforts, control: a, reduced: b} = row;
    console.log(key, model, pin, workload, maxTokens, 'tokens, temperature', row.temperature, efforts.join(' → '));
    if (v.task !== undefined) {
      for (const p of row.pairs) console.log(' ', p.task, p.repeat, p.control, '→', p.reduced);
      continue;
    }
    if (a.meanMs !== undefined) console.log('  Mean ms', a.meanMs.toFixed(0), '→', b.meanMs.toFixed(0));
    const cost = s => s.usdPerPass?.toFixed(8) ?? 'undefined';
    console.log(' ', a.passes, '→', b.passes, 'of', row.pairs.length, 'passes,',
      row.corrections, 'corrections,', row.cutoffRecoveries, 'cutoffs recovered,',
      row.invalidRecoveries, 'invalids recovered,', row.losses, 'losses, USD/pass',
      cost(a), '→', cost(b), row.decision ?? 'secondary contrast');
  }
}
