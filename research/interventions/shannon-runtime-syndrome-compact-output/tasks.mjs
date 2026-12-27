import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ARMS = [
  'stock-outer-edge-compact-output',
  'wider-170line-unclustered-compact',
  'shannon-distinct-syndrome-compact-output',
];

export const TASKS = [...TASKS_A, ...TASKS_B];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
