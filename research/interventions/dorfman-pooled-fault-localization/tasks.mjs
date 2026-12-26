import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export {
  MAX_DORFMAN_PROBES,
  ROUTES,
  buildDorfmanPrompt,
  getTaskDiagnostics,
  gradeDorfmanSubmission,
  hwangBinarySplitAssay,
  makeVmContext,
  mulberry32,
  normalizeJs,
} from './dorfman.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];

const HERE = dirname(fileURLToPath(import.meta.url));
export const TRIAL_DIR = join(HERE, 'trials', 'adaptive-group-testing-localization');

export function readTrialJson(kind, trialId = 'adaptive-group-testing-localization') {
  const file = join(HERE, 'trials', trialId, `${kind}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}
