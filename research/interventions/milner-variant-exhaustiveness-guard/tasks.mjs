// Study BZ-2 Combined Task Suite (10 x 14-file Node.js ESM workspaces)
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B];
