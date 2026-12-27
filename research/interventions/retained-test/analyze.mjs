import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { assignments, score } from '../../trials/paired.mjs';
import { check } from './check.mjs';
import { rank, count } from './rank.mjs';

const load = name => JSON.parse(readFileSync(new URL('./trials/public-fixes/' + name + '.json', import.meta.url)));
const plan = load('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '86cd98d2e73c6e9fed3f39ea5d8bcf5f979b4715e10a1436a4a5f3eaf874511c');
const projects = check(process.argv[2]);
const arms = Object.keys(plan.arms);
const rows = new Map();
for (const [name, p] of Object.entries(projects)) {
  for (const [i, sample] of p.select(1, 12).entries()) {
    const task = name + '-' + String(i + 1).padStart(2, '0');
    const data = p.snapshot(sample);
    const picks = rank(data);
    for (const arm of arms) {
      assert.equal(new Set(picks[arm]).size, 2);
      assert(picks[arm].every(f => data.candidates.includes(f)));
    }
    assert.equal(picks.imports[0], picks.retained[0]);
    assert.equal(picks.imports[0], picks.mixed[0]);
    const targets = p.targets(sample);
    assert(targets.every(f => data.candidates.includes(f)));
    if (process.argv.includes('--trace')) console.log(task, sample.rev, data.sources.length, picks, targets);
    rows.set(task, {
      name, multi: data.sources.length > 1, targets: targets.length,
      changed: picks.retained[1] !== picks.imports[1],
      second: arm => targets.includes(picks[arm][1]),
      files: arm => count(picks[arm], targets)
    });
  }
}
assert.deepEqual([...rows.keys()], plan.tasks);
const outcomes = jobs.map(job => ({
  ...job, usd: 0, mark: rows.get(job.task).second(job.arm) ? 'P' : 'F'
}));
const result = score(plan, { date: '2026-12-27', planHash, outcomes });
function summarize(group) {
  const sum = f => group.reduce((n, r) => n + Number(f(r)), 0);
  const targets = sum(r => r.targets);
  const rates = {};
  for (const arm of arms) {
    rates[arm] = {
      second: sum(r => r.second(arm)), any: sum(r => r.files(arm) > 0),
      full: sum(r => r.targets > 0 && r.targets === r.files(arm)),
      missed: targets - sum(r => r.files(arm))
    };
  }
  return {
    n: group.length, targets, noTargets: sum(r => !r.targets), changed: sum(r => r.changed),
    gains: sum(r => !r.second('imports') && r.second('retained')),
    losses: sum(r => r.second('imports') && !r.second('retained')),
    recovered: sum(r => !r.files('imports') && r.files('retained') > 0),
    displaced: sum(r => !r.files('retained') && r.files('imports') > 0),
    rates
  };
}
const all = [...rows.values()];
const byRepo = Object.fromEntries(Object.keys(projects).map(name =>
  [name, summarize(all.filter(r => r.name === name))]));
const single = summarize(all.filter(r => !r.multi));
const multi = summarize(all.filter(r => r.multi));
const total = summarize(all);
const { imports, retained, ...other } = total.rates;
const advance = total.gains - total.losses >= 5 && total.losses <= 3 &&
  Object.values(byRepo).filter(r => r.gains > r.losses).length >= 2 && multi.gains >= multi.losses &&
  [imports, ...Object.values(other)].every(x => x.any < retained.any) && retained.missed < imports.missed;
const hold = total.gains > total.losses && retained.any >= imports.any;
const decision = advance ? 'advance' : hold ? 'hold' : 'retire';
const actual = { ...result, decision, total, byRepo, single, multi };
if (process.argv.includes('--show')) console.log(JSON.stringify(actual, null, 2));
else {
  const { finding, next, ...expected } = load('result');
  assert.deepEqual(actual, expected);
  console.log(decision, finding, next);
}
