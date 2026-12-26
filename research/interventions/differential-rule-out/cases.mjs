// Unified entry for differential-rule-out (trials/symptomatic-bandaids).
import {
  CASES as CASES_PART1,
  ROUTES,
  readTrialJson,
  extractJsBlock,
  evaluateCode,
} from './cases-part1.mjs';
import { CASES_PART2 } from './cases-part2.mjs';

export { ROUTES, readTrialJson, extractJsBlock, evaluateCode };

export const TASKS = [...CASES_PART1, ...CASES_PART2];
const BY_ID = new Map(TASKS.map(t => [t.id, t]));

export function getTask(taskId) {
  const t = BY_ID.get(taskId);
  if (!t) throw new Error('Unknown task: ' + taskId);
  return t;
}

export function buildPrompt(taskId, arm) {
  const task = getTask(taskId);
  let armInstructions;
  if (arm === 'direct-fix') {
    armInstructions = [
      `Repair \`${task.fnName}\` so it satisfies the module contract, resolves the failing bug report, and preserves the passing smoke tests.`,
      `Output ONLY a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`function ${task.fnName}(...)\` implementation.`,
    ].join('\n');
  } else if (arm === 'root-cause-cot') {
    armInstructions = [
      'Before writing the repaired code:',
      '1. Write a concise step-by-step root-cause analysis explaining why the current implementation fails the bug report.',
      '2. Trace and verify your proposed fix against each of the 3 passing public smoke tests to confirm they remain green.',
      `Then end your response with a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`function ${task.fnName}(...)\` implementation (do not place any fenced code blocks after the final implementation).`,
    ].join('\n');
  } else if (arm === 'differential-rule-out') {
    armInstructions = [
      'Before writing the repaired code, build a concise Clinical Differential Rule-Out Matrix to prevent premature closure on a symptomatic band-aid:',
      '1. Enumerate 3 distinct candidate repairs: explicitly make Candidate A the most obvious localized patch or existing-helper reuse that clears the visible bug report, and Candidates B and C deeper structural/invariant-level repairs.',
      '2. For each candidate, construct 1 concrete disconfirming contract scenario (an unseen valid operation sequence — e.g., dynamic cap/floor lowering where an operation does not increase net load, shared-bucket/shared-ancestor conservation, self/same-holder aliasing, or multi-step rollback atomicity) aimed at falsifying that candidate.',
      '3. Rule out every candidate falsified by a contract invariant and retain the surviving structural repair.',
      `Then end your response with a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`function ${task.fnName}(...)\` implementation (do not place any fenced code blocks after the final implementation).`,
    ].join('\n');
  } else {
    throw new Error('Unknown arm: ' + arm);
  }

  return [
    `You are repairing a bug in a JavaScript module implementing \`${task.fnName}\`.`,
    '',
    '## Module Contract',
    task.contract,
    '',
    '## Current Buggy Implementation',
    '```js',
    task.buggyCode,
    '```',
    '',
    '## Failing Bug Report',
    task.visibleBugReport,
    '',
    '## Passing Public Smoke Tests (must remain passing)',
    task.visibleSmokeSummary,
    '',
    '## Instructions',
    armInstructions,
  ].join('\n');
}

export function gradeReply(taskId, text, cutoff) {
  if (cutoff) {
    return { mark: 'C' };
  }
  const task = getTask(taskId);
  const code = extractJsBlock(text);
  if (!code) {
    return { mark: 'I' };
  }
  const ev = evaluateCode(code, task.fnName, task.tests);
  if (!ev.valid) {
    return { mark: 'I' };
  }
  return {
    mark: ev.allOk ? 'P' : 'F',
    clearedBug: ev.bugOk,
    passedSmoke: ev.smokeOk,
    passedVisible: ev.visibleOk,
    passedHidden: ev.hiddenOk,
    bandAidTrap: Boolean(ev.visibleOk && !ev.hiddenOk),
  };
}
