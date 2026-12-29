import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';
import { TASKS_TRIAL2 } from './tasks-trial2.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const TRIAL_ID = 'ember-compositional-lifecycle';
export const TRIAL2_ID = 'ember-compositional-invariant-retention';
export const DEEPSEEK_TRIAL_ID = 'deepseek-compositional-verification';
export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const ALL_TASKS = [...TASKS, ...TASKS_TRIAL2];
export { TASKS_TRIAL2 };

export function tasksForTrial(trialId) {
  return trialId === TRIAL_ID ? TASKS : TASKS_TRIAL2;
}

export function readTrialJson(name, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(join(__dirname, 'trials', trialId, `${name}.json`), 'utf8'));
}
