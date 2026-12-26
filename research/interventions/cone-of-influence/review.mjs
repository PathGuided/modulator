import { readFileSync } from 'node:fs';
import { TASKS, TASK_BY_ID } from './tasks.mjs';

export const ROUTES = Object.freeze({
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
});

const VALID_CLAUSES = new Set(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);

export function readTrialJson(name, trialId = 'cone-review') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

export function buildReviewPrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  if (!['full-module', 'diff-hunk', 'cone-slice'].includes(arm)) {
    throw new Error('Unknown arm: ' + arm);
  }

  const header = [
    `You are reviewing a proposed patch to \`${task.fileName}\` (entry point \`${task.entryFn}\`) against a numbered specification (\`C1\`..\`C6\`).`,
    'Decide whether the post-patch implementation satisfies EVERY clause `C1`..`C6` for the changed function, or violates a clause.',
    '- If ALL clauses `C1`..`C6` hold, output `{"verdict":"accept","clause":null}`.',
    '- If ANY clause is violated, output `{"verdict":"reject","clause":"Ck"}` identifying the violated clause (`"C1"`..`"C6"`).',
    'Respond with a single JSON object only: `{"verdict":"accept"|"reject","clause":"C1"|"C2"|"C3"|"C4"|"C5"|"C6"|null}`.',
    '',
    '### Specification',
    task.spec,
    '',
    '### Proposed Unified Diff',
    '```diff',
    task.diffHunk,
    '```',
  ];

  if (arm === 'diff-hunk') {
    return header.join('\n');
  }

  if (arm === 'cone-slice') {
    return [
      ...header,
      '',
      '### Deterministic 1-Hop Cone-of-Influence Module Slice (changed function + direct callees, constants & shared-state co-mutators)',
      '```js',
      task.cone.slicedText,
      '```',
    ].join('\n');
  }

  return [
    ...header,
    '',
    '### Full Post-Patch Module',
    '```js',
    task.postModule.trimEnd(),
    '```',
  ].join('\n');
}

export function parseVerdictJson(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const fenced = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/gi)];
  for (let i = fenced.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(fenced[i][1].trim());
    } catch {}
  }
  const stripped = trimmed.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  try {
    return JSON.parse(stripped);
  } catch {
    const first = stripped.indexOf('{');
    const last = stripped.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(stripped.slice(first, last + 1));
      } catch {}
    }
    return null;
  }
}

export function gradeReview(taskId, text, cutoff = false) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  if (cutoff) return { mark: 'C' };

  const parsed = parseVerdictJson(text);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { mark: 'I' };
  }
  const verdict = parsed.verdict;
  const rawClause = parsed.clause ?? null;

  if (verdict !== 'accept' && verdict !== 'reject') {
    return { mark: 'I' };
  }
  if (verdict === 'accept' && rawClause !== null) {
    return { mark: 'I' };
  }
  if (verdict === 'reject' && !VALID_CLAUSES.has(rawClause)) {
    return { mark: 'I' };
  }

  if (task.expectedVerdict === 'accept') {
    if (verdict === 'accept') {
      return { mark: 'P', verdict: 'accept', clause: null, errorKind: null };
    }
    return { mark: 'F', verdict: 'reject', clause: rawClause, errorKind: 'false_reject' };
  }

  // task.expectedVerdict === 'reject'
  if (verdict === 'accept') {
    return { mark: 'F', verdict: 'accept', clause: null, errorKind: 'false_accept' };
  }
  if (rawClause === task.expectedClause) {
    return { mark: 'P', verdict: 'reject', clause: rawClause, errorKind: null };
  }
  return { mark: 'F', verdict: 'reject', clause: rawClause, errorKind: 'wrong_clause' };
}

export { TASKS, TASK_BY_ID };
