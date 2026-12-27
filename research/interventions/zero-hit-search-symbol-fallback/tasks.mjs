import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  buildIdfSymbolIndex,
  decomposeMorphologicalTerms,
  executeGrepForArm,
} from './idf-symbol-fallback.mjs';

export {
  DEFAULT_TRIAL_ID,
  MAX_TURNS,
  ROUTES,
  STUDY_DIR,
  TOOL_SYSTEM_PROMPT,
  TRIAL_DIR,
  applyPatchMap,
  gradeSearchFallbackWorkspace,
  readTrialJson,
  runBlackBoxIntegrationCheck,
  runWorkspaceEntry,
  transformEsmToCjs,
} from './evaluator.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
