import { HARD_TASKS_PART_1 } from './hard-tasks-part1.mjs';
import { HARD_TASKS_PART_2 } from './hard-tasks-part2.mjs';

export const HARD_TASKS = [...HARD_TASKS_PART_1, ...HARD_TASKS_PART_2];
export const HARD_TASK_BY_ID = new Map(HARD_TASKS.map((t) => [t.id, t]));
export const HARD_TASK_IDS = HARD_TASKS.map((t) => t.id);
