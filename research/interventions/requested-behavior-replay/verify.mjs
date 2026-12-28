import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';

function shouldAccept(id, task) {
  if (id === 'required') return task === 'repair' || task === 'control';
  if (id === 'selection') return task === 'reference' || task === 'all';
  return task.endsWith('-good');
}

function accept(id, rows, { task, arm }) {
  const row = rows[task];
  if (id === 'required') {
    assert.deepEqual(row.stock.counts, row.required.counts);
    return row[arm].accepted;
  }
  if (id === 'selection') {
    const reference = rows.reference[arm];
    const tests = row[arm];
    assert.equal(reference.length, 4);
    assert.equal(tests.length, 4);
    assert(tests.every(v => typeof v === 'boolean'));
    // Discard an individual check for all versions if it rejected the reference.
    return tests.every((passed, i) => passed || !reference[i]);
  }
  if (arm === 'names') return row.accepted && row.labels;
  if (arm === 'replay') return row.accepted && row.verified;
  return row.accepted;
}

for (const id of ['required', 'assertions', 'selection']) {
  const dir = new URL('./trials/' + id + '/', import.meta.url);
  const load = file => JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
  const plan = load('plan.json');
  const rows = load('observations.json');
  const { jobs, planHash } = assignments(plan);
  assert.deepEqual(Object.keys(rows), plan.tasks);

  const outcomes = jobs.map(job => {
    const accepted = accept(id, rows, job);
    assert.equal(typeof accepted, 'boolean');
    const correct = accepted === shouldAccept(id, job.task);
    return { ...job, usd: 0, mark: correct ? 'P' : 'F' };
  });
  const report = score(plan, { planHash, date: '2026-12-28', outcomes });
  const [base, comparison] = plan.primary;
  const hits = arm => outcomes.filter(j => j.arm === arm && j.mark === 'P').length;
  const blocked = outcomes.some(j =>
    j.arm === comparison && shouldAccept(id, j.task) && j.mark === 'F');
  const improved = hits(comparison) > hits(base) && !blocked;
  const complete = id !== 'assertions' || hits(comparison) === plan.tasks.length;
  report.decision = improved && complete ? 'hold' : 'retire';

  const { finding, next, ...saved } = load('result.json');
  assert(finding && next);
  assert.deepEqual(report, saved);
  console.log(id, report.scores.map(row => [row.arm, row.marks]), report.decision);
}
