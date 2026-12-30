import { FSRF_ESM_TASKS } from './tasks-esm.mjs';
import { FSRF_PY_TASKS } from './tasks-py.mjs';

export const FSRF_TASKS = [
  FSRF_PY_TASKS[0],
  FSRF_PY_TASKS[1],
  FSRF_ESM_TASKS[0],
  FSRF_ESM_TASKS[1],
  FSRF_PY_TASKS[2],
  FSRF_ESM_TASKS[2],
  FSRF_PY_TASKS[3],
  FSRF_ESM_TASKS[3],
];

export const FSRF_TASK_BY_ID = new Map(FSRF_TASKS.map((t) => [t.id, t]));
