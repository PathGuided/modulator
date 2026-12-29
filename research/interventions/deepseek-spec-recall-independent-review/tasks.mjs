import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const BENCHMARK_TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(BENCHMARK_TASKS.map((t) => [t.id, t]));
