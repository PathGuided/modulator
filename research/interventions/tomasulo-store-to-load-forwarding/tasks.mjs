import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  ROUTES,
  buildTomasuloPrompt,
  getTaskTraces,
  gradeTomasuloSubmission,
  makeVmContext,
  mulberry32,
  normalizeJs,
} from './evaluator.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];

const HERE = dirname(fileURLToPath(import.meta.url));
export const TRIAL_DIR = join(HERE, 'trials', 'write-buffer-hazard-forwarding');

export function readTrialJson(kind, trialId = 'write-buffer-hazard-forwarding') {
  const file = join(HERE, 'trials', trialId, `${kind}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}
