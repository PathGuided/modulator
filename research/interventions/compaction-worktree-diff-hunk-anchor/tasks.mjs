import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ARMS = [
  'stock-compaction-diff-stat',
  'compaction-inspect-diff-prose-reminder',
  'chandy-lamport-worktree-hunk-anchor',
];

export const TASKS = [...TASKS_A, ...TASKS_B];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
