// Unified entry for negative-control-probes (trials/collateral-regressions).
import {
  CASES_PART1,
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
  } else if (arm === 'positive-repro-trace') {
    armInstructions = [
      'Before writing the repaired code:',
      '1. Construct 2 additional concrete positive reproduction inputs (distinct inputs that also trigger the same reported bug under the contract).',
      '2. Trace your proposed edit across the failing bug report, both positive reproduction inputs, and the 3 passing smoke tests to confirm desired outputs.',
      `Then end your response with a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`function ${task.fnName}(...)\` implementation (do not place any fenced code blocks after the final implementation).`,
    ].join('\n');
  } else if (arm === 'negative-control-pair') {
    armInstructions = [
      'Before writing the repaired code, apply Causal Epidemiological Negative-Control Falsification to prevent over-broad confounded repairs:',
      '1. Construct 2 paired negative-control inputs that match EVERY surface attribute of the failing bug report EXCEPT flip a single causal contract condition (or precedence guard) so that the opposite/pre-patch rejection or isolation branch MUST remain strictly preserved.',
      '2. Trace your proposed edit across the failing bug report AND both paired negative controls (plus the 3 smoke tests) to ensure zero over-broad collateral shift on nearby confounded inputs.',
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
    passedPosGen: ev.posgenOk,
    passedNegCtrl: ev.negctrlOk,
    collateralShift: Boolean(ev.visibleOk && !ev.negctrlOk),
  };
}
