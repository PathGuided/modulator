// Fit on pilot observations only. The oracle separately examines the held-out
// pair, choosing a passing model if possible and then the cheaper observation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { digest, summarize, sumUsd } from '../../trials/registry.mjs';

const phases = { decisions: ['pilot', 'replication'], exports: ['build-copy', 'build-transfer'] };
const models = { ember: 'meta/muse-ember-1.1', flash: 'tencent/hy4.1-flash' };
const read = path => JSON.parse(readFileSync(new URL(path + '.json', import.meta.url)));
const passes = rows => rows.filter(r => r.mark === 'P').length;

function load(family, trial) {
  const dir = '../' + family + '/trials/' + trial + '/';
  const plan = read(dir + 'plan');
  const card = read(dir + 'result');
  const charges = read(dir + 'charges');
  summarize(plan, card);
  assert.equal(plan.id, trial);
  assert.equal(plan.repeats, 1);
  assert.deepEqual(plan.models, Object.values(models));
  assert.deepEqual(plan.primary, ['control', 'tool']);
  assert.deepEqual(Object.keys(plan.arms), plan.primary);
  assert.equal(charges.planHash, card.planHash);
  if (plan.stage === 'build') {
    assert.deepEqual(score(plan, charges).scores, card.scores);
  } else {
    assert.equal(plan.stage, 'decision');
    assert.equal(charges.rows.length, card.scores.length);
  }

  const data = {};
  for (const arm of plan.primary) {
    data[arm] = {};
    for (const [route, model] of Object.entries(models)) {
      const match = r => r.model === model && r.arm === arm;
      const { marks, usd } = card.scores.find(match);
      const costs = plan.stage === 'build'
        ? plan.tasks.map(task => charges.outcomes.find(r => match(r) && r.task === task).usd)
        : charges.rows.find(match).usd;
      assert.equal(costs.length, plan.tasks.length);
      assert(costs.every(c => Number.isFinite(c) && c > 0));
      const rows = costs.map((usd, i) => ({ route, mark: marks[i], usd }));
      assert.equal(sumUsd(rows), usd);
      data[arm][route] = rows;
    }
  }
  return { plan, data };
}

function winner({ ember, flash }) {
  const lead = passes(ember) - passes(flash);
  if (lead) return lead > 0 ? 'ember' : 'flash';
  return sumUsd(ember) <= sumUsd(flash) ? 'ember' : 'flash';
}

function fit(family, training) {
  const { data, plan } = load(family, training);
  const pooled = winner({
    ember: [...data.control.ember, ...data.tool.ember],
    flash: [...data.control.flash, ...data.tool.flash],
  });
  const routes = {};
  for (const arm of plan.primary) {
    const rows = data[arm];
    // Leave out both models' observations for one pilot ticket at a time.
    // Measures stability only. The replay always uses the full pilot.
    const route = winner(rows);
    const flips = plan.tasks.filter((_, i) => winner({
      ember: rows.ember.filter((_, j) => j !== i),
      flash: rows.flash.filter((_, j) => j !== i),
    }) !== route).length;
    routes[arm] = { route, flips, pilotPasses: [passes(rows.ember), passes(rows.flash)] };
  }
  return { family, plan, pooled, routes };
}

function replay(study) {
  const plan = read('trials/' + study + '/plan');
  const [training, testing] = phases[study];
  const families = new Set(plan.tasks.map(name => name.split('/')[0]));
  // Finish the route table before opening any test scorecard.
  const policies = Array.from(families, family => fit(family, training));
  const table = [];
  const outcomes = [];
  for (const policy of policies) {
    const { family, pooled } = policy;
    const { data, plan: test } = load(family, testing);
    assert.deepEqual(test.arms, policy.plan.arms);
    assert(test.tasks.every(task => !policy.plan.tasks.includes(task)));
    for (const arm of test.primary) {
      const { route: niche, flips, pilotPasses } = policy.routes[arm];
      for (const [i, task] of test.tasks.entries()) {
        const ember = data[arm].ember[i];
        const flash = data[arm].flash[i];
        const oracle = winner({ ember: [ember], flash: [flash] });
        const selected = {
          ember, flash, niche: data[arm][niche][i],
          family: data[arm][pooled][i], oracle: data[arm][oracle][i],
        };
        for (const [key, item] of Object.entries(selected)) {
          outcomes.push({ model: 'offline/router', task: [family, arm, task].join('/'), arm: key, repeat: 1,
            mark: item.mark, usd: 0, observed: item });
        }
      }
      const { ember, flash } = data[arm];
      table.push({ family, arm, niche, pooled, pilotPasses, flips,
        testPasses: [passes(ember), passes(flash)], testUsd: [sumUsd(ember), sumUsd(flash)] });
    }
  }

  assert.deepEqual(outcomes.filter(r => r.arm === 'niche').map(r => r.task), plan.tasks);
  const card = score(plan, { planHash: digest(plan), date: new Date().toISOString().slice(0, 10), outcomes });
  const replayed = key => outcomes.filter(r => r.arm === key).map(r => r.observed);
  const totals = Object.keys(plan.arms).map(arm => {
    const rows = replayed(arm);
    const count = passes(rows);
    assert(count > 0, 'Cannot compare cost per pass with no passes');
    const usd = sumUsd(rows);
    return { arm, ember: rows.filter(r => r.route === 'ember').length, passes: count, usd, perPass: usd / count };
  });
  const routed = replayed('niche');
  const changed = (a, b) => a.flatMap((r, i) => r.mark === 'P' && b[i].mark !== 'P' ? [plan.tasks[i]] : []);
  const changes = ['ember', 'flash', 'oracle'].map(base => {
    const other = replayed(base);
    return { base, gained: changed(routed, other), lost: changed(other, routed) };
  });
  const fixed = totals.filter(t => ['ember', 'flash'].includes(t.arm));
  const niche = totals.find(t => t.arm === 'niche');
  const noLoss = changes.filter(c => c.base !== 'oracle').every(c => c.lost.length === 0);
  const eligible = noLoss && fixed.every(t => niche.perPass <= t.perPass) &&
    (fixed.every(t => niche.passes >= t.passes + 2) || fixed.every(t => niche.perPass <= 0.85 * t.perPass));
  return { card, table, totals, changes, eligible };
}

if (import.meta.main) {
  for (const id of Object.keys(phases)) {
    const result = replay(id);
    if (process.argv.includes('--check')) {
      const saved = read('trials/' + id + '/result');
      assert.equal(saved.planHash, result.card.planHash);
      assert.deepEqual(saved.scores, result.card.scores);
      assert.deepEqual(saved.replayed, result.totals);
      assert.equal(saved.decision, result.eligible ? 'advance' : 'hold');
    }
    console.log(JSON.stringify({ id, ...result }));
  }
}
