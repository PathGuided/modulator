// Offline assignment and scoring. Only the study-specific runner sees model replies.
import { readFileSync } from 'node:fs';
import { createSeededRng } from '../../src/eval/stats.mjs';
import { checkBudget, checkDate, checkPlan, digest, sumUsd } from './registry.mjs';

export function assignments(plan) {
  checkPlan(plan);
  const random = createSeededRng(plan.seed);
  const jobs = [];
  // For an interrupted build, omit the same complete repeat for every
  // condition and model. Still consume its shuffle to preserve the original
  // order of every later assignment, including those of subsequent models.
  const omit = plan.interruption?.omit;
  const blocks = plan.repeats + (omit ? 1 : 0);
  for (const model of plan.models) {
    for (let original = 1; original <= blocks; original++) {
      const repeat = omit && original > omit ? original - 1 : original;
      const block = plan.tasks.flatMap(task =>
        Object.keys(plan.arms).map(arm => ({ model, repeat, task, arm })));
      for (let i = block.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [block[i], block[j]] = [block[j], block[i]];
      }
      if (original !== omit) for (const job of block) jobs.push(job);
    }
  }
  return { planHash: digest(plan), jobs };
}

const key = ({ model, repeat, task, arm }) => JSON.stringify([model, repeat, task, arm]);

export function score(plan, run) {
  checkPlan(plan);
  if (run.planHash !== digest(plan)) throw new Error('Plan changed');
  checkDate(run.date);
  const rows = new Map();
  const timed = run.outcomes.some(row => Object.hasOwn(row, 'elapsedMs'));
  for (const row of run.outcomes) {
    if (timed && (!Number.isFinite(row.elapsedMs) || row.elapsedMs < 0)) throw new Error('Missing elapsed time');
    if (rows.has(key(row))) throw new Error('Duplicate assignment');
    if (!['P', 'F', 'I', 'C'].includes(row.mark) || !Number.isFinite(row.usd) || row.usd < 0) {
      throw new Error('Missing outcome or cost');
    }
    rows.set(key(row), row);
  }
  const scores = [];
  for (const model of plan.models) {
    for (const arm of Object.keys(plan.arms)) {
      let marks = '';
      const charges = [];
      for (let repeat = 1; repeat <= plan.repeats; repeat++) {
        for (const task of plan.tasks) {
          const id = key({ model, repeat, task, arm });
          const row = rows.get(id);
          if (!row) throw new Error('Missing assignment ' + id);
          rows.delete(id);
          marks += row.mark;
          charges.push(row);
        }
      }
      scores.push({ model, arm, marks, usd: sumUsd(charges),
        ...(timed ? { elapsedMs: charges.reduce((sum, row) => sum + row.elapsedMs, 0) } : {}) });
    }
  }
  if (rows.size) throw new Error('Unexpected assignment');
  checkBudget(plan, scores);
  return { planHash: run.planHash, date: run.date, scores };
}

if (import.meta.main) {
  const [command, path, input] = process.argv.slice(2);
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  if (command === 'schedule') console.log(JSON.stringify(assignments(read(path)), null, 2));
  else if (command === 'score') console.log(JSON.stringify(score(read(path), read(input)), null, 2));
  else throw new Error('Expected schedule PLAN or score PLAN OUTCOMES');
}
