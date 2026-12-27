import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { WORKSPACE_TOOLS } from '../second-look-interface-cone/tasks.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export const ARMS = [
  'shipped-static-build-effort',
  'static-elevated-all-turns',
  'wald-surprise-effort-escalator',
];

export const MAX_TOOL_TURNS = 8;

export const BLACKBOX_SYSTEM_PROMPT = [
  'You are an autonomous software engineer triaging and resolving a black-box customer production escalation inside a 13-file CommonJS repository.',
  'Use workspace tools (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`) to trace the cross-module dataflow, fix all root-cause defects across `src/` without modifying `test/`, verify with `run_tests`, and call `finish`.',
  `Complete the resolution within ${MAX_TOOL_TURNS} tool turns.`,
].join('\n');

export { WORKSPACE_TOOLS };
