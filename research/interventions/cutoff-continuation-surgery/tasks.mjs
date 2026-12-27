import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const TRIAL_ID = 'multifile-bifurcated-cutoff-monologue-eviction';

export const ROUTES = Object.freeze({
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
});

export const TASKS = Object.freeze([...TASKS_PART1, ...TASKS_PART2]);

export function readTrialJson(stem, trialId = TRIAL_ID) {
  return JSON.parse(readFileSync(join(__dirname, 'trials', trialId, `${stem}.json`), 'utf8'));
}
