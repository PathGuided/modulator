import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  ADVICE_ADDENDUM,
  DEFAULT_TRIAL_ID,
  PRATT_TDOP_ADDENDUM,
  ROUTES,
  STUDY_DIR,
  SYSTEM_PROMPT,
  TRIAL_DIR,
  buildPrattPrompt,
  gradePrattSubmission,
  normalizeSubmissionJs,
  readTrialJson,
} from './evaluator.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
