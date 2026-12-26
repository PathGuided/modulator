import assert from 'node:assert/strict';
import { compilePrepopulatedHostRunner } from './selective-spiker.mjs';
import { SPIKE_TASKS_PART1 } from './tasks-part1.mjs';
import { SPIKE_TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...SPIKE_TASKS_PART1, ...SPIKE_TASKS_PART2];
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export const SYSTEM_PROMPT =
  'You are an expert JavaScript engineer running inside Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block defining solve and runTests with no prose outside the fence and no import/require statements.';

export function buildTurn1Prompt(task) {
  return `${task.spec}

Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (\`assert\` is pre-bound globally; no external packages, no TypeScript syntax, do NOT redeclare the host class). Return plain JSON-serializable values (never BigInts).
- Define top-level \`function solve(...)\` and top-level \`function runTests(solve)\` exercising normal operations, rejection guards, host cache/query boundaries, and post-call host state (do NOT invoke \`runTests\` at top level).
- Return your complete code inside a single fenced \`\`\`js ... \`\`\` block.`;
}

export function buildSelfTestErrorPrompt(errorMessage) {
  return [
    'Finish gate refused: `runTests(solve)` threw an error:',
    '```',
    String(errorMessage ?? '').slice(0, 400),
    '```',
    'Fix `solve` and/or `runTests(solve)` so every requirement of the specification and pre-populated host contract holds, and return the complete single fenced ```js ... ``` block.',
  ].join('\n');
}

const CACHED_VECTORS = new Map();
export function getTaskVectors(taskId) {
  if (!CACHED_VECTORS.has(taskId)) {
    const task = TASK_BY_ID.get(taskId);
    assert.ok(task, `Unknown task ${taskId}`);
    CACHED_VECTORS.set(taskId, task.buildVectors());
  }
  return CACHED_VECTORS.get(taskId);
}

export function gradeSubmission(taskId, rawCode, cutoff = false) {
  if (cutoff) return { mark: 'C', reason: 'cutoff' };
  if (!rawCode) return { mark: 'I', reason: 'missing_js_block' };
  const task = TASK_BY_ID.get(taskId);
  let runner;
  try {
    runner = compilePrepopulatedHostRunner(rawCode, {
      hostCode: task.hostCode,
      setupAndRunExpr: task.setupAndRunExpr,
      timeoutMs: 400,
    });
  } catch (err) {
    return { mark: 'I', reason: 'compile_error: ' + String(err?.message || err).slice(0, 160) };
  }

  const vectors = getTaskVectors(taskId);
  for (let i = 0; i < vectors.length; i++) {
    const vec = vectors[i];
    const expected = JSON.parse(JSON.stringify(task.oracle(structuredClone(vec))));
    let actual;
    try {
      actual = runner(vec);
    } catch (err) {
      return { mark: 'F', reason: `runtime_error_${i}: ` + String(err?.message || err).slice(0, 160) };
    }
    try {
      assert.deepStrictEqual(actual, expected);
    } catch {
      return {
        mark: 'F',
        reason: `mismatch_${i}: got ${JSON.stringify(actual).slice(0, 120)} vs exp ${JSON.stringify(expected).slice(0, 120)}`,
      };
    }
  }
  return { mark: 'P', reason: 'ok' };
}
