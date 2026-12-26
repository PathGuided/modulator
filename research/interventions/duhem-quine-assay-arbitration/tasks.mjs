// Combined 12-task balanced discrepancy suite (6 Assay-Fault + 6 Impl-Fault = 1,920 hidden vectors).
import assert from 'node:assert/strict';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 12, 'Expected 12 discrepancy episodes (6 assay-fault + 6 impl-fault)');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
