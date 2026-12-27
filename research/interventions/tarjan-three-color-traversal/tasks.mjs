// Combined 10 disjoint recursive hierarchy/graph resolution tasks for tarjan-three-color-traversal.
import assert from 'node:assert/strict';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASK_LIST = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASK_LIST.length, 10, 'Expected 10 tasks in tarjan-three-color-traversal');

export const TASKS = Object.fromEntries(TASK_LIST.map(t => [t.id, t]));
export const TASK_IDS = TASK_LIST.map(t => t.id);
