import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  MIN_UNREAD_RATIO,
  adjustReadWindowsAfterEdit,
  buildCoherenceEditResponse,
  computeUnreadCoverage,
  detectModifiedStateProps,
  recordReadWindow,
  scanUnreadPeerStateMethods,
} from './mesi-coherence-radar.mjs';

export {
  DEFAULT_READ_LIMIT,
  DEFAULT_TRIAL_ID,
  MAX_READ_LIMIT,
  MAX_TURNS,
  ROUTES,
  STUDY_DIR,
  TOOL_SYSTEM_PROMPT,
  TRIAL_DIR,
  applyPatchMap,
  gradeCoherenceWorkspace,
  readTrialJson,
  runLocalUnitSuite,
  runWorkspaceEntry,
  transformEsmToCjs,
} from './evaluator.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
