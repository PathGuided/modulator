import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assessModels } from '../../trials/decisions.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize, sumUsd } from '../../trials/registry.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';

const read = (trial, name) => JSON.parse(readFileSync(new URL('./trials/' + trial + '/' + name + '.json', import.meta.url)));
const count = (s, mark) => s.split(mark).length - 1;
const sum = xs => xs.reduce((s, n) => s + n, 0);

function aggregate(plan, path) {
  const [start, ...events] = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const { planHash, jobs } = assignments(plan);
  assert.equal(start.planHash, planHash);
  assert(events.every(e => Number.isInteger(e.i) && jobs[e.i]));
  const outcomes = jobs.map((job, i) => {
    const all = events.filter(e => e.i === i);
    const sent = all.filter(e => e.stage === 'sent'), charged = all.filter(e => e.stage === 'billed');
    const [model, pin, provider] = ROUTES[job.model];
    assert.equal(all.filter(e => e.outcome).length, 1);
    const row = all.at(-1).outcome;
    assert.equal(row.turns, charged.length);
    assert.equal(row.turns, sent.length);
    assert.equal(row.turns, row.actions.length);
    for (const [key, value] of Object.entries(job)) assert.equal(row[key], value);
    for (const [j, bill] of charged.entries()) {
      assert.deepEqual([bill.turn, bill.provider, bill.model, sent[j].only], [j + 1, provider, model, pin]);
      assert(bill.cost >= 0 && bill.cost <= sent[j].reserve);
    }
    assert(Math.abs(sum(charged.map(b => b.cost)) - row.usd) < 1e-10);
    assert.equal(sum(charged.map(b => b.ms)), row.elapsedMs);
    assert.equal(sum(charged.map(b => b.input)), row.usageIn);
    assert.equal(sum(charged.map(b => b.tokens)), row.usageOut);
    return row;
  });
  const report = score(plan, { planHash, date: start.start.slice(0, 10), outcomes });
  for (const row of report.scores) {
    const set = plan.tasks.map(task => outcomes.find(o => o.task === task && o.model === row.model && o.arm === row.arm));
    row.eventual = set.map(r => r.correct ? 'P' : 'F').join('');
    row.rerun = set.map(r => r.rerun === null ? '?' : Number(r.rerun)).join('');
    row.turns = set.map(r => r.turns);
    row.tokens = [sum(set.map(r => r.usageIn)), sum(set.map(r => r.usageOut))];
    if (plan.id === 'triage') {
      row.seen = set.map(r => Number(Boolean(r.observed))).join('');
      const actions = set.flatMap(r => r.actions);
      row.actions = Object.fromEntries(['read', 'search', 'rerun', 'answer', 'invalid']
        .map(name => [name, actions.filter(action => action === name).length]));
    }
  }
  report.totalUsd = sumUsd(report.scores);
  return report;
}

function check(plan, report) {
  const rows = report.scores;
  assert.equal(report.totalUsd, sumUsd(rows));
  for (const row of rows) {
    assert([row.eventual, row.rerun, row.turns].every(xs => xs.length === plan.tasks.length));
    assert(row.turns.every(n => Number.isSafeInteger(n) && n > 0));
    if (plan.id === 'triage') {
      assert.equal(sum(Object.values(row.actions)), sum(row.turns));
      assert.equal(row.seen.length, row.marks.length);
      assert(/^[01]+$/.test(row.rerun));
    }
    for (const [i, mark] of [...row.marks].entries()) {
      if (mark === 'P') {
        assert.equal(row.eventual[i], 'P');
        assert.equal(row.rerun[i], '0');
        if (plan.id === 'triage') assert.equal(row.seen[i], '1');
      }
    }
  }
  // Private telemetry is scored before the written interpretation is added.
  const draft = report.byModel ? report : { ...report, finding: 'pending', next: 'pending',
    byModel: Object.fromEntries(plan.models.map(m => [m, { decision: 'hold', finding: 'pending', next: 'pending' }])) };
  const criteria = assessModels(plan, draft, summarize(plan, draft));
  for (const model of plan.models) {
    const get = arm => rows.find(r => r.model === model && r.arm === arm);
    const base = get('stock'), lead = get('inline'), stored = get('stored');
    const passes = r => count(r.marks, 'P');
    const losses = field => [...base[field]].filter((v, i) => v === 'P' && lead[field][i] !== 'P').length;
    const eligible = criteria.find(c => c.model === model).status === 'promising' &&
      !losses('eventual') && !lead.marks.includes('C') &&
      passes(lead) >= passes(stored) && sum(lead.turns) < sum(stored.turns);
    const decision = plan.id === 'calibration' ? 'hold' :
      count(lead.eventual, 'P') < count(base.eventual, 'P') ? 'retire' : eligible ? 'advance' : 'hold';
    if (report.byModel) assert.equal(report.byModel[model].decision, decision);
    console.log(model, decision);
    for (const r of [base, stored, lead]) {
      console.log(r.arm, r.marks, r.eventual, r.rerun, sum(r.turns), r.elapsedMs, r.usd);
    }
  }
}

const [, , trial, path] = process.argv;
for (const id of trial ? [trial] : ['calibration', 'triage']) {
  const plan = read(id, 'plan');
  const result = path ? aggregate(plan, path) : read(id, 'result');
  if (path) console.log(JSON.stringify(result));
  else assert(result.byModel);
  check(plan, result);
}
