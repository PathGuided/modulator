// Offline assignment and scoring. Only the study-specific runner sees model replies.
import { readFileSync } from 'node:fs';
import { createSeededRng } from '../../src/eval/stats.mjs';
import { checkPlan, digest } from './registry.mjs';

export function assignments(plan) {
  checkPlan(plan);
  const random = createSeededRng(plan.seed);
  const jobs = [];
  for (const model of plan.models) {
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      const block = plan.tasks.flatMap(task =>
        Object.keys(plan.arms).map(arm => ({ model, repeat, task, arm })));
      for (let i = block.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [block[i], block[j]] = [block[j], block[i]];
      }
      for (const job of block) jobs.push(job);
    }
  }
  return { planHash: digest(plan), jobs };
}

const key = ({ model, repeat, task, arm }) => JSON.stringify([model, repeat, task, arm]);

export function score(plan, run) {
  checkPlan(plan);
  if (run.planHash !== digest(plan)) throw new Error('Plan changed');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(run.date)) throw new Error('Expected UTC start date');
  const rows = new Map();
  let total = 0;
  for (const row of run.outcomes) {
    if (rows.has(key(row))) throw new Error('Duplicate assignment');
    if (!['P', 'F', 'I', 'C'].includes(row.mark) || !Number.isFinite(row.usd) || row.usd < 0) {
      throw new Error('Missing outcome or cost');
    }
    rows.set(key(row), row);
    total += row.usd;
  }
  if (total > plan.budgetUsd + 1e-10) throw new Error('Budget exceeded');
  const scores = [];
  for (const model of plan.models) {
    for (const arm of Object.keys(plan.arms)) {
      let marks = '', usd = 0;
      for (let repeat = 1; repeat <= plan.repeats; repeat++) {
        for (const task of plan.tasks) {
          const id = key({ model, repeat, task, arm });
          const row = rows.get(id);
          if (!row) throw new Error('Missing assignment ' + id);
          rows.delete(id);
          marks += row.mark;
          usd += row.usd;
        }
      }
      scores.push({ model, arm, marks, usd: Number(usd.toFixed(12)) });
    }
  }
  if (rows.size) throw new Error('Unexpected assignment');
  return { planHash: run.planHash, date: run.date, scores };
}

if (import.meta.main) {
  const [command, path, input] = process.argv.slice(2);
  const read = file => JSON.parse(readFileSync(file, 'utf8'));
  if (command === 'schedule') console.log(JSON.stringify(assignments(read(path)), null, 2));
  else if (command === 'score') console.log(JSON.stringify(score(read(path), read(input)), null, 2));
  else throw new Error('Expected schedule PLAN or score PLAN OUTCOMES');
}
