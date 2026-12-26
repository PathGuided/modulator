import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { fixtures } from './fixtures.mjs';
import { planner } from './planner.mjs';

const plan = JSON.parse(readFileSync(new URL('trials/repair-check/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
const cost = probes => probes.reduce((sum, probe) => sum + 1 + probe.size, 0);

// Small suites only. Find the cheapest subset that rejects each known
// single fault at least once. Include the suspected cause in case a fix fails.
function cover({ probes, names }) {
  let best;
  for (let mask = 1; mask < 2 ** probes.length; mask++) {
    const subset = probes.filter((_, i) => mask & (1 << i));
    if (best && cost(subset) >= cost(best)) continue;
    const covers = names.slice(1).every((_, i) => subset.some(p => p.fails.includes(String(i + 1))));
    if (covers) best = subset;
  }
  assert.ok(best, 'At least one cause has no test');
  return best;
}

function repair(fixture, defects) {
  const choose = planner(fixture.probes, 'ratio', 1);
  let candidates = fixture.names.map((_, i) => i);
  const replay = [];
  while (candidates.length > 1) {
    const { probe, yes, no } = choose(candidates);
    replay.push(probe);
    candidates = fixture.failed(probe, defects) ? yes : no;
  }
  // Simulate correcting only the nominated cause. A mistaken diagnosis
  // leaves the implementation unchanged. No other defect is introduced.
  return { replay, remaining: defects.filter(index => index !== candidates[0]) };
}

const cases = new Map();
const coverage = [];
for (const [family, fixture] of Object.entries(fixtures)) {
  const full = fixture.probes;
  const selected = cover(fixture);
  coverage.push({ family, probes: selected.map(p => p.name), covered: selected.length, total: full.length });
  const add = defects => {
    const { replay, remaining } = repair(fixture, defects);
    const arms = { replay, cover: selected, full, combined: [...new Set([...replay, ...selected])] };
    cases.set(family + '-' + defects.join('-'), { arms, fixture, remaining, family });
  };
  for (let i = 1; i < fixture.names.length; i++) {
    add([i]);
    for (let j = i + 1; j < fixture.names.length; j++) add([i, j]);
  }
}
assert.deepEqual([...cases.keys()], plan.tasks);

const outcomes = jobs.map(job => {
  const { arms, fixture, remaining, family } = cases.get(job.task);
  const probes = arms[job.arm];
  const red = probes.map(probe => fixture.failed(probe, remaining)).some(Boolean);
  const broken = remaining.length > 0;
  return { ...job, family, broken, red, omitted: fixture.probes.length - probes.length, work: cost(probes), mark: red === broken ? 'P' : 'F', usd: 0 };
});

const sections = [];
for (const family of [...Object.keys(fixtures), 'all']) {
  for (const arm of Object.keys(plan.arms)) {
    const rows = outcomes.filter(row => row.arm === arm && (family === 'all' || family === row.family));
    sections.push({
      family, arm, total: rows.length, work: rows.reduce((n, row) => n + row.work, 0),
      omitted: rows.reduce((n, row) => n + row.omitted, 0),
      broken: rows.filter(row => row.broken).length,
      falseGreen: rows.filter(row => row.broken && !row.red).length,
      falseAlarm: rows.filter(row => !row.broken && row.red).length,
    });
  }
}
const card = score(plan, { planHash, outcomes, date: new Date().toISOString().slice(0, 10) });
console.log(JSON.stringify({ card, sections, coverage }, null, 2));
