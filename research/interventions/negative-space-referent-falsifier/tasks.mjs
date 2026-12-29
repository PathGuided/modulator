import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';
import { TASKS_TRIAL2 } from './tasks-trial2.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const TRIAL_ID = 'ember-negative-space-referents';
export const TRIAL2_ID = 'ember-unprimed-negative-space-referents';
export const DEEPSEEK_TRIAL_ID = 'deepseek-negative-space-verification';
export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const ALL_TASKS = [...TASKS, ...TASKS_TRIAL2];
export { TASKS_TRIAL2 };

export function readTrialJson(kind, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(join(__dirname, 'trials', trialId, `${kind}.json`), 'utf8'));
}
