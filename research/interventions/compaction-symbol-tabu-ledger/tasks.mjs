import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { WORKSPACE_TOOLS } from '../phase-adaptive-reasoning-controller/tasks.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export const ARMS = [
  'stock-steps-compaction',
  'billed-prose-note-compaction',
  'zero-llm-symbol-tabu-compaction',
];

export const MAX_POST_COMPACTION_TURNS = 5;
export const COMPACTION_WINDOW_TOKENS = 3000;

export const FIXED_EFFORT_BY_MODEL = Object.freeze({
  'tencent/hy4.1-flash': 'none',
  'deepseek/deepseek-v4.1-flash-1214': 'none',
  'mistralai/mistral-5-nano': 'minimal',
});

export const POST_COMPACTION_SYSTEM_PROMPT = [
  'You are an autonomous software engineer resuming a multi-file CommonJS repository build immediately after context compaction.',
  'Use the provided workspace tools (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`) to inspect any unread or dirty modules, complete all root-cause fixes across `src/`, verify with `run_tests`, and call `finish`.',
  `Rules: complete within ${MAX_POST_COMPACTION_TURNS} post-compaction tool turns; never modify files under \`test/\`; ensure every requirement in \`README.md\` and the issue specification holds.`,
].join('\n');

export { WORKSPACE_TOOLS };
