import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import {
  observeCausalTransitions,
  formatTerminalFailure,
  formatNaiveFirstResidual,
  formatCausalWriteResidual,
} from './causal-observer.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  ember: ['meta/muse-ember-1.1', 'meta', 'Meta'],
  hy: ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  deepseek: ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  nano: ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARMS = ['terminal-error', 'naive-first-residual', 'causal-write-residual'];

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

const precomputedCache = new Map();

export function getTaskDiagnostics(taskId) {
  if (precomputedCache.has(taskId)) return precomputedCache.get(taskId);
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);

  const oracleRun = observeCausalTransitions({
    code: task.oracleCode,
    fnName: task.fnName,
    initArgs: task.initArgs,
    operations: task.integrationScenario.operations,
    invariants: task.invariants,
  });

  const buggyRun = observeCausalTransitions({
    code: task.buggyCode,
    fnName: task.fnName,
    initArgs: task.initArgs,
    operations: task.integrationScenario.operations,
    invariants: task.invariants,
  });

  const payload = {
    scenarioName: task.integrationScenario.name,
    totalSteps: task.integrationScenario.operations.length,
    expectedFinalState: oracleRun.finalState,
    finalState: buggyRun.finalState,
    firstResidual: buggyRun.firstResidual,
  };

  const entry = {
    oracleRun,
    buggyRun,
    outputs: {
      'terminal-error': formatTerminalFailure(payload),
      'naive-first-residual': formatNaiveFirstResidual(payload),
      'causal-write-residual': formatCausalWriteResidual(payload),
    },
  };
  precomputedCache.set(taskId, entry);
  return entry;
}

export function buildCausalPrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);
  if (!ARMS.includes(arm)) throw new Error(`Unknown arm ${arm}`);

  const diag = getTaskDiagnostics(taskId);
  const testOutput = diag.outputs[arm];

  return [
    `Find and fix the state-transition bug in \`${task.fnName}\` below so that all public invariants, unit tests, and multi-step integration sequences pass.`,
    'Focus directly on the root-cause transition that corrupts internal or public state (do not apply symptomatic clamps that break general sequences).',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`${task.fnName}\` function (no prose before or after).`,
    '',
    '### Contract & Public Invariants',
    task.contract,
    '',
    '### Passing Unit Test',
    '```js',
    task.unitTests,
    '```',
    '',
    `### Failing ${task.integrationScenario.operations.length}-Step Integration Test Output`,
    '```text',
    testOutput,
    '```',
    '',
    '### Buggy Implementation',
    '```js',
    task.buggyCode.trim(),
    '```',
  ].join('\n');
}

export function extractSubmittedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length > 0) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function runUnitTestSnippet(code, fnName, unitTests) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    assert,
    Math,
    Map,
    Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    RangeError,
  });
  vm.runInContext(`${clean}\n${unitTests}`, ctx, { timeout: 2000 });
}

export function gradeCausalSubmission(taskId, rawText, cutoff = false) {
  if (cutoff) {
    return { mark: 'C', failureKind: 'cutoff' };
  }
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);

  const code = extractSubmittedJs(rawText);
  if (!code) {
    return { mark: 'I', failureKind: 'invalid_no_code' };
  }

  try {
    runUnitTestSnippet(code, task.fnName, task.unitTests);
  } catch {
    return { mark: 'F', failureKind: 'unit_or_syntax_error', failedScenario: -1 };
  }

  for (let i = 0; i < task.hiddenScenarios.length; i++) {
    const ops = task.hiddenScenarios[i];
    const oracleObs = observeCausalTransitions({
      code: task.oracleCode,
      fnName: task.fnName,
      initArgs: task.initArgs,
      operations: ops,
      invariants: task.invariants,
    });
    let candObs;
    try {
      candObs = observeCausalTransitions({
        code,
        fnName: task.fnName,
        initArgs: task.initArgs,
        operations: ops,
        invariants: task.invariants,
      });
    } catch {
      return { mark: 'F', failureKind: 'runtime_error', failedScenario: i };
    }

    const invariantsClean = candObs.firstResidual === null;
    const exactMatch = isDeepStrictEqual(candObs.finalState, oracleObs.finalState);

    if (!invariantsClean || !exactMatch) {
      // Distinguish symptomatic step-t* patches: cleared step t* (moving divergence past t*, clearing public invariants with wrong state, or passing scenario 0 and failing hidden scenarios 1+)
      const origStep = getTaskDiagnostics(taskId).buggyRun.firstResidual?.step ?? Infinity;
      const maskedDivergenceStep = i === 0 && candObs.firstResidual !== null && candObs.firstResidual.step > origStep;
      const symptomatic = (i > 0) || (i === 0 && invariantsClean && !exactMatch) || maskedDivergenceStep;
      return {
        mark: 'F',
        failureKind: symptomatic ? 'symptomatic_or_partial_fix' : 'integration_failure',
        failedScenario: i,
      };
    }
  }

  return {
    mark: 'P',
    failureKind: null,
  };
}

export function readTrialJson(name, trialId = 'causal-slice') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}
