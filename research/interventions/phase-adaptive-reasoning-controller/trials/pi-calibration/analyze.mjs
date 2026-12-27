import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../../../trials/paired.mjs';

const trials = {
  'pi-calibration': 'e73b266426b920492b83ccdc6417e2d19ac4d5efca6da519d00dad436d7c41f8',
  'pi-cost': '03a2b4033870001b70f9fee215f8b8dfdfc63c1a2171562febcfeeeb8e08c122',
};

export function analyze(id) {
  const read = name => JSON.parse(readFileSync(new URL('../' + id + '/' + name + '.json', import.meta.url)));
  const plan = read('plan');
  const run = read('observations');
  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, trials[id]);
  for (const [i, row] of run.outcomes.entries()) {
    for (const [field, value] of Object.entries(jobs[i])) assert.equal(row[field], value);
    assert.equal(row.flags.length, 2);
    assert.equal(row.mark, row.flags.every(Boolean) ? 'P' : 'F');
    assert.equal(row.floorCalls > 0, row.arm === 'adaptive');
    assert(row.calls >= row.floorCalls);
  }

  const result = score(plan, run);
  for (const row of result.scores) {
    const episodes = run.outcomes.filter(r => r.model === row.model && r.arm === row.arm);
    for (const field of ['calls','floorCalls','reasoning']) {
      row[field] = episodes.reduce((total,r) => total + r[field],0);
    }
  }
  return result;
}

if (import.meta.main) {
  for (const id of Object.keys(trials)) {
    const {scores} = analyze(id);
    const saved = JSON.parse(readFileSync(new URL('../' + id + '/result.json', import.meta.url)));
    assert.deepEqual(scores, saved.scores);
    if (id === 'pi-cost') assert.equal(compareCost().decision, saved.byModel[scores[0].model].decision);
    console.table(scores);
  }
}

// Compare each incident to itself. Never combine the calibration and cost panels.
export function compareCost() {
  const result = analyze('pi-cost');
  const [base, adaptive] = result.scores;
  const {outcomes} = JSON.parse(readFileSync(new URL('../pi-cost/observations.json', import.meta.url)));
  const cheaper = outcomes.filter(r => r.arm === 'adaptive' &&
    r.usd < outcomes.find(other => other.task === r.task && other.arm === 'static').usd).length;
  const passes = row => [...row.marks].filter(m => m === 'P').length;
  const lost = [...base.marks].filter((m,i) => m === 'P' && adaptive.marks[i] !== 'P').length;
  const savings = 1 - (adaptive.usd / passes(adaptive)) / (base.usd / passes(base));
  const decision = lost || savings < 0.15 ? 'retire' :
    cheaper >= 4 && adaptive.elapsedMs <= base.elapsedMs ? 'advance' : 'hold';
  return {result, cheaper, lost, savings, decision};
}
