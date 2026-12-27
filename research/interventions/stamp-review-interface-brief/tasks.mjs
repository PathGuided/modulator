import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  buildReviewBriefForArm,
  buildStockNumstatBrief,
  findConsumersOfExport,
} from './stamp-brief-builder.mjs';

export {
  DEFAULT_TRIAL_ID,
  MAX_TOOL_TURNS,
  REVIEW_SYSTEM_PROMPT,
  ROUTES,
  SETTLE_VERDICT_PROMPT,
  STUDY_DIR,
  TRIAL_DIR,
  gradeReviewSubmission,
  readTrialJson,
  renderUnifiedDiff,
  runWorkspaceAsyncEntry,
  transformEsmToCjs,
} from './evaluator.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
