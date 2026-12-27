import { TASKS } from './tasks.mjs';

export const TASKS_TRIAL2 = TASKS.map((t) => ({
  ...t,
  maxTurns: 7,
  prompt: t.prompt.replace(', keeping workspace HTTP consumers consistent', ''),
}));
