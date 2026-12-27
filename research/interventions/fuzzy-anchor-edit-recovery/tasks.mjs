// Task registry & multi-file behavioral integration grader for Study BA-1 (fuzzy-anchor-edit-recovery).
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export function gradeRecoveredWorkspace(task, { filesMap, finished, anyCutoff }) {
  if (anyCutoff) {
    return { mark: 'C', failureKind: 'cutoff' };
  }
  if (!finished) {
    return { mark: 'F', failureKind: 'turn_budget_exhausted_without_finish' };
  }
  try {
    const ok = Boolean(task.grade(filesMap));
    return ok
      ? { mark: 'P', failureKind: null }
      : { mark: 'F', failureKind: 'integration_assertion_failed' };
  } catch (err) {
    const msg = String(err?.message || err);
    if (/is not a function|summarize|project/i.test(msg)) {
      return { mark: 'F', failureKind: 'clobbered_sibling_exports' };
    }
    return { mark: 'F', failureKind: 'integration_assertion_failed' };
  }
}
