import { readFileSync } from 'node:fs';
import { HARD_TASKS } from './hard-tasks.mjs';
import { POLYGLOT_TASKS } from './polyglot-tasks.mjs';
import { TASKS_PART_1 } from './tasks-part1.mjs';
import { TASKS_PART_2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART_1, ...TASKS_PART_2];
export const ALL_TASKS = [...TASKS, ...HARD_TASKS, ...POLYGLOT_TASKS];
export const TASK_BY_ID = new Map(ALL_TASKS.map((t) => [t.id, t]));
export const TASK_IDS = TASKS.map((t) => t.id);
export const HARD_TASK_IDS = HARD_TASKS.map((t) => t.id);
export const POLYGLOT_TASK_IDS = POLYGLOT_TASKS.map((t) => t.id);

export function readTrialJson(kind, trialId) {
  const url = new URL(`./trials/${trialId}/${kind}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}
