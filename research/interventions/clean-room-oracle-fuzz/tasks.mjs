import { TASKS_PART1, makeRng } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export { makeRng };
export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));
