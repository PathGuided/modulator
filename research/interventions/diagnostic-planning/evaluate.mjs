import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { fixtures } from './fixtures.mjs';
import { planner } from './planner.mjs';

const plan = JSON.parse(readFileSync(new URL('trials/known-causes/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
const tasks = new Map();
for (const [family, fixture] of Object.entries(fixtures)) {
  fixture.names.forEach((name, index) => tasks.set(family + '-' + name, { family, index }));
}
assert.deepEqual([...tasks.keys()], plan.tasks);

// Compare every prediction to an independently executed single-fault or clean
// program. A bad table invalidates the experiment before any comparisons.
for (const { family, index } of tasks.values()) {
  const fixture = fixtures[family];
  for (const probe of fixture.probes) {
    const prediction = probe.fails.includes(String(index));
    assert.equal(fixture.failed(probe, index ? [index] : []), prediction, family + ' ' + probe.name);
  }
}

function diagnose(fixture, defects, policy, overhead) {
  const choose = planner(fixture.probes, policy, overhead);
  let candidates = fixture.names.map((_, i) => i);
  let cost = 0;
  const path = [];
  while (candidates.length > 1) {
    const step = choose(candidates);
    cost += step.cost;
    path.push(step.probe.name);
    candidates = fixture.failed(step.probe, defects) ? step.yes : step.no;
  }
  // Additional verification is evaluated separately from the search budget.
  const [prediction] = candidates;
  const contradicted = fixture.probes.some(probe => !path.includes(probe.name) &&
    fixture.failed(probe, defects) !== probe.fails.includes(String(prediction)));
  return { prediction, cost, path, contradicted };
}

function run(overhead) {
  const rows = jobs.map(job => {
    const { family, index } = tasks.get(job.task);
    const result = diagnose(fixtures[family], index ? [index] : [], job.arm, overhead);
    const mark = result.prediction === index && !result.contradicted ? 'P' : 'F';
    return { ...job, ...result, family, usd: 0, mark };
  });
  const summaries = [];
  for (const family of [...Object.keys(fixtures), 'all']) {
    const totals = {};
    const group = rows.filter(row => family === 'all' || row.family === family);
    for (const arm of Object.keys(plan.arms)) {
      const subset = group.filter(row => row.arm === arm);
      const costs = subset.map(row => row.cost);
      const total = costs.reduce((a, b) => a + b, 0);
      totals[arm] = total;
      summaries.push({
        overhead, family, arm, total, worst: Math.max(...costs),
        probes: subset.reduce((n, row) => n + row.path.length, 0),
        first: family === 'all' ? undefined : subset[0].path[0],
        cheaper: subset.filter(row => row.cost < group.find(other =>
          other.task === row.task && other.arm === 'cheap').cost).length,
      });
    }
    assert.equal(totals.optimal, Math.min(...Object.values(totals)), 'Exact tree cost check failed in ' + family);
  }
  return { rows, summaries };
}

function omittedCauses() {
  const stress = [];
  for (const [family, fixture] of Object.entries(fixtures)) {
    let pairs = 0, contradicted = 0;
    for (let i = 1; i < fixture.names.length; i++) {
      for (let j = i + 1; j < fixture.names.length; j++) {
        const result = diagnose(fixture, [i, j], 'ratio', 1);
        pairs++;
        if (result.contradicted) contradicted++;
      }
    }
    stress.push({ family, pairs, contradicted, indistinguishable: pairs - contradicted });
  }
  return stress;
}

const primary = run(1);
const card = score(plan, { planHash, outcomes: primary.rows, date: new Date().toISOString().slice(0, 10) });
const report = {
  card, primary: primary.summaries, sensitivity: [0, 32].flatMap(n => run(n).summaries),
  stress: omittedCauses(),
};
if (process.argv.includes('--paths')) report.paths = primary.rows;
console.log(JSON.stringify(report, null, 2));
