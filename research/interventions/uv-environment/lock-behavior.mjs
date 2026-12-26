// Demonstrate the effect of one runner choice on fixed public projects.
// Each invocation receives a fresh checkout. No submitted command is used.
import { tasks } from './projects.mjs';
import { execute, grade } from './run.mjs';

const operations = [
  ['--locked', '--no-sync'],
  ['--locked'],
  ['--no-sync'],
  [],
  ['--frozen'],
];

const policy = task => task.reverse ? task.policy : task.stop ? 'stale' : 'current';

export function compareLocks() {
  const rows = [];
  for (const [group, projects] of Object.entries(Object.groupBy(tasks, policy))) {
    for (const flags of operations) {
      let ran = 0, stopped = 0, changed = 0, passed = 0;
      for (const task of projects) {
        const outcome = execute(task, 'uv run', flags);
        const { lock, check } = grade(task, outcome);
        if (outcome.check !== null) ran++;
        if (outcome.diagnostic === 'stale') stopped++;
        if (outcome.lock !== task.files['uv.lock']) changed++;
        if (lock && check) passed++;
      }
      rows.push({ group, flags: flags.join(' ') || '(default)', projects: projects.length, ran, stopped, changed, passed });
    }
  }
  return rows;
}

if (import.meta.main) {
  const rows = compareLocks();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else console.table(rows);
}
