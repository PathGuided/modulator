import { readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { sumUsd, digest } from '../../trials/registry.mjs';
import assert from 'node:assert/strict';

const read = file => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const plan = id => read('./trials/' + id + '/plan.json');
const correct = mark => Number(mark === 'P');
const net = r => correct(r.mark) - correct(r.initial);
const state = r => r.surprise ? 'identity' : r.drift ? 'flags' : 'quiet';

// Estimate incremental passes per dollar using ONLY the first two families.
// Add two neutral observations to shrink estimates supported by few examples.
function rank(train, test) {
  const value = row => {
    const peers = train.filter(r => state(r) === state(row) && r.calls.length === 2);
    if (!peers.length || row.calls.length < 2) return -Infinity;
    const effect = peers.reduce((s, r) => s + net(r), 0) / (peers.length + 2);
    return effect / (sumUsd(peers.map(r => r.calls[1])) / peers.length);
  };
  return [...test].sort((a, b) => value(b) - value(a)).slice(0, 6).map(r => r.task);
}

// Exploratory only. Compare with a simple fixed priority rule, and count
// every equally sized random allocation, including tied results.
function sensitivity(test, selected) {
  const priority = { identity: 2, flags: 1, quiet: 0 };
  const fixed = [...test].sort((a, b) => priority[state(b)] - priority[state(a)])
    .slice(0, 6).map(r => r.task);
  const passes = chosen => test.reduce((s, r) =>
    s + correct(chosen.includes(r.task) ? r.mark : r.initial), 0);
  const target = passes(selected);
  let total = 0, atLeastAsGood = 0;
  for (let mask = 0; mask < 2 ** test.length; mask++) {
    const choice = test.filter((r, i) => mask & (1 << i));
    if (choice.length !== 6) continue;
    total++;
    if (passes(choice.map(r => r.task)) >= target) atLeastAsGood++;
  }
  return { selected, staticPasses: passes(fixed), sameReviews: fixed.every(id => selected.includes(id)),
    atLeastAsGood, total };
}

export function analyze(log, suffix = '') {
  const a = plan('surprise' + suffix), b = plan('value' + suffix);
  const { tasks } = a;
  assert.deepEqual(b.tasks, tasks.slice(12));
  assert.deepEqual(a.models, b.models);
  assert.equal(tasks.length, 24);
  if (log.planHash !== digest(a) || log.outcomes.length !== a.models.length * tasks.length) throw new Error('Unmatched study');
  const policy = { [a.id]: [], [b.id]: [] };
  const summary = [], comparisons = [];
  for (const model of a.models) {
    const rows = tasks.map(task => log.outcomes.find(r => r.model === model && r.task === task));
    for (const r of rows) {
      const provider = model === 'meta/muse-ember-1.1' ? 'Meta' : 'Tencent';
      if (!r || r.arm !== 'always' || r.repeat !== 1 || r.calls.length !== (['P','F'].includes(r.initial) ? 2 : 1) ||
          r.calls.some(c => c.model !== model || c.provider !== provider || !Number.isFinite(c.usd) || c.usd <= 0) ||
          Math.abs(sumUsd(r.calls) - r.usd) > 1e-10) throw new Error('Incomplete call trace');
    }
    const train = rows.slice(0,12), test = rows.slice(12);
    const selected = rank(train, test);
    comparisons.push({ model, ...sensitivity(test, selected) });
    const tracks = [
      [a, rows, { always: () => true, surprise: r => r.surprise, combined: r => r.surprise || r.drift, never: () => false }],
      [b, test, { alternating: (_, i) => i % 2 === 0, value: r => selected.includes(r.task), always: () => true, never: () => false }],
    ];
    for (const [p, block, methods] of tracks) {
      const base = block.reduce((s, r) => s + correct(r.initial), 0);
      const expected = base + block.reduce((s,r) => s + net(r), 0) / 2;
      for (const [arm, review] of Object.entries(methods)) {
        const decisions = block.map((r, i) => {
          const called = review(r, i) && r.calls.length > 1;
          const mark = called ? r.mark : r.initial;
          const usd = called ? r.usd : r.calls[0].usd;
          return { task: r.task, model, arm, repeat: 1, mark, usd, called,
            lost: r.mark === 'P' && mark !== 'P', missed: !called && mark === 'F' };
        });
        policy[p.id].push(...decisions);
        const passes = decisions.filter(r => r.mark === 'P').length;
        summary.push({ study:p.id, model, arm, passes, reviews:decisions.filter(r=>r.called).length,
          skippedWrong:decisions.filter(r=>r.missed).length, lossesVsAlways:decisions.filter(r=>r.lost).length,
          usd:sumUsd(decisions), perPass:sumUsd(decisions)/passes,
          ...(p===b ? { expectedRandom:expected } : {}) });
      }
    }
  }
  const cards = [a,b].map(p => score(p,{ date:log.date, planHash:digest(p), outcomes:policy[p.id] }));
  return { cards, summary, comparisons, calls:log.outcomes.flatMap(r=>r.calls).length, billed:sumUsd(log.outcomes) };
}

if (import.meta.main) {
  const suffix = process.argv.includes('--replication') ? '-replication' : '';
  const data = analyze(read('./trials/surprise' + suffix + '/traces.json'), suffix);
  if (process.argv.includes('--check')) {
    for (const [i, name] of ['surprise','value'].entries()) {
      const saved = read('./trials/' + name + suffix + '/result.json');
      const { planHash, date, scores } = saved;
      assert.deepEqual(data.cards[i], { planHash, date, scores });
    }
  }
  console.log(JSON.stringify(data,null,2));
}
