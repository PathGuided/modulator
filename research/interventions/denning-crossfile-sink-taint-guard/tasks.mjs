import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ARMS = [
  'stock-edit-hook',
  'matched-trigger-sink-sanitization-prose',
  'denning-crossfile-sink-taint-slice',
];

export const TASKS = [...TASKS_A, ...TASKS_B];
