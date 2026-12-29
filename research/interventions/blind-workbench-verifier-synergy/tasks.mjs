import { DEHINTED_TASKS } from './tasks-dehinted.mjs';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const SYNERGY_TASKS = [...TASKS_PART1, ...TASKS_PART2];
export { DEHINTED_TASKS };
export const ALL_TASKS = [...SYNERGY_TASKS, ...DEHINTED_TASKS];
export const TASK_BY_ID = new Map(ALL_TASKS.map((t) => [t.id, t]));
