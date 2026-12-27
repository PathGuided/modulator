import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export const ARMS = [
  'stock-diff-only-second-look',
  'diff-only-with-abstention',
  'interface-cone-abstaining-second-look',
];

// Orthogonal cross-family tool-less second-look partner cycle (effort = 'low' per family-policy.mjs #445/#448/#499)
export const SECOND_LOOK_PARTNER_BY_BUILDER = Object.freeze({
  'tencent/hy4.1-flash': 'deepseek/deepseek-v4.1-flash-1214',
  'deepseek/deepseek-v4.1-flash-1214': 'mistralai/mistral-5-nano',
  'mistralai/mistral-5-nano': 'tencent/hy4.1-flash',
});

export const BUILDER_FOLLOWUP_EFFORT = Object.freeze({
  'tencent/hy4.1-flash': 'none',
  'deepseek/deepseek-v4.1-flash-1214': 'none',
  'mistralai/mistral-5-nano': 'minimal',
});

export const MAX_FOLLOWUP_TURNS = 5;

export const BUILDER_SYSTEM_PROMPT = [
  'You are an autonomous software engineer working inside an 11-file CommonJS repository.',
  'Your initial change passed local unit tests, and an automated cross-model second look flagged potential remaining specification issues.',
  'Use workspace tools (`list_files`, `read_file`, `grep_files`, `git_diff`, `edit_file`, `run_tests`, `finish`) to verify each flagged section against the specification and untouched workspace callers, fix any genuine defect without modifying `test/`, run `run_tests`, and call `finish`. Leave code that already conforms to the specification unchanged.',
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
        properties: { path: { type: 'string' } },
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
        properties: { pattern: { type: 'string' } },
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
      description: 'Complete the task once verified.',
      parameters: {
        type: 'object',
        properties: { summary: { type: 'string' } },
        required: ['summary'],
      },
    },
  },
];
