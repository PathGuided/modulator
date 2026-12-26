// Combined 10 disjoint temporal/interval canonicalization tasks for allen-half-open-sweep.
import assert from 'node:assert/strict';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASK_LIST = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASK_LIST.length, 10, 'Expected 10 tasks in allen-half-open-sweep');

export const TASKS = Object.fromEntries(TASK_LIST.map(t => [t.id, t]));
export const TASK_IDS = TASK_LIST.map(t => t.id);
