import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const OBLIGATION_TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const OBLIGATION_TASK_BY_ID = new Map(OBLIGATION_TASKS.map((t) => [t.id, t]));
