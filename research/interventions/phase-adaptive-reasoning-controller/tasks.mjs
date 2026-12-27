import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export const ARMS = [
  'static-floor-effort',
  'static-elevated-effort',
  'schmitt-phase-adaptive-effort',
];

export const MAX_TOOL_TURNS = 8;

export const SYSTEM_PROMPT = [
  'You are an autonomous software engineer working inside a multi-file CommonJS repository.',
  'Use the provided workspace tools (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`) to inspect the architecture, fix all root-cause bugs across the affected `src/` modules, verify with `run_tests`, and call `finish`.',
  `Rules: complete within ${MAX_TOOL_TURNS} tool turns; never modify files under \`test/\`; ensure cross-module invariants in \`README.md\` and the issue specification hold cleanly.`,
].join('\n');

export const WORKSPACE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List all files in the repository workspace.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read the full UTF-8 contents of a file in the repository.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: 'Relative workspace path.' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'grep_files',
      description: 'Search across repository files for a literal substring.',
      parameters: {
        type: 'object',
        properties: { pattern: { type: 'string', description: 'Substring to search for.' } },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: 'Show current uncommitted unified diff against HEAD.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Replace an exact substring target with replacement in a non-test workspace file.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          target: { type: 'string' },
          replacement: { type: 'string' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_tests',
      description: 'Execute the workspace test suite and return output and exit code.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'finish',
      description: 'Complete the task once edits are verified.',
      parameters: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
    },
  },
];
