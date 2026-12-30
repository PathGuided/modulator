import { PRSI_TASKS_PART1 } from './tasks-part1.mjs';
import { PRSI_TASKS_PART2 } from './tasks-part2.mjs';

export const PRSI_TASKS = [...PRSI_TASKS_PART1, ...PRSI_TASKS_PART2];
export const PRSI_TASK_BY_ID = new Map(PRSI_TASKS.map((t) => [t.id, t]));
