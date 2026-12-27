import { ARMS } from './gray-toctou-guard.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export { ARMS };
export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
