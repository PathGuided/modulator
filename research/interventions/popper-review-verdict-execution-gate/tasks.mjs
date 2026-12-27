import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ARMS = [
  'stock-ungated-v2-review',
  'upfront-probe-and-severity-review-prompt',
  'popper-verdict-execution-and-demotion-gate',
];

export const TASKS = [...TASKS_A, ...TASKS_B];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
