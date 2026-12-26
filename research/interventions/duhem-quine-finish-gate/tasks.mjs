// Combined 12-task finish-gate co-repair benchmark for duhem-quine-finish-gate:
// 8 Assay-Fault (`code-ok-test-wrong`, `isAssayFault === true`) snapshots +
// 4 Impl-Fault (`code-bug-test-right`, `isAssayFault === false`) snapshots,
// matching the empirical ~67%-76% Assay-Fault vs ~24%-33% Impl-Fault self-test failure split.
import assert from 'node:assert/strict';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 12, 'Expected 12 prospective finish-gate snapshots');
assert.equal(TASKS.filter((t) => t.isAssayFault).length, 8, 'Expected 8 Assay-Fault snapshots');
assert.equal(TASKS.filter((t) => !t.isAssayFault).length, 4, 'Expected 4 Impl-Fault snapshots');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
