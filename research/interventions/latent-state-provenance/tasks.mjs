import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import {
  observeProvenance,
  formatTerminalError,
  formatStepTstarResidual,
  formatCompactCausalProvenance,
} from './provenance-tracker.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  ember: ['meta/muse-ember-1.1', 'meta', 'Meta'],
  hy: ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  deepseek: ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  nano: ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARMS = ['terminal-error', 'step-tstar-residual', 'compact-causal-provenance'];

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

const diagCache = new Map();

export function getTaskDiagnostics(taskId) {
  if (diagCache.has(taskId)) return diagCache.get(taskId);
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);

  const oracleRun = observeProvenance({
    code: task.oracleCode,
    fnName: task.fnName,
    initArgs: task.initArgs,
    operations: task.integrationScenario.operations,
    invariants: task.invariants,
  });

  const buggyRun = observeProvenance({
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
      'terminal-error': formatTerminalError(payload),
      'step-tstar-residual': formatStepTstarResidual(payload),
      'compact-causal-provenance': formatCompactCausalProvenance(payload),
    },
  };
  diagCache.set(taskId, entry);
  return entry;
}

export function buildProvenancePrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);
  if (!ARMS.includes(arm)) throw new Error(`Unknown arm ${arm}`);

  const diag = getTaskDiagnostics(taskId);
  const testOutput = diag.outputs[arm];

  return [
    `Find and fix the latent state-transition bug in \`${task.fnName}\` below so that all public invariants, smoke tests, and multi-step integration workloads pass.`,
    'Diagnose the faulty internal helper concisely without enumerating full execution traces, and emit the complete repaired factory function (do not apply symptomatic clamps that fail general workloads).',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Domain Overview & Public Invariants',
    task.overview,
    '',
    '### Passing Smoke Tests',
    '```js',
    task.smokeTests,
    '```',
    '',
    `### Failing ${task.integrationScenario.operations.length}-Step Integration Workload Output`,
    '```text',
    testOutput,
    '```',
    '',
    '### Legacy Module Implementation',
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

export function runSmokeTestSnippet(code, smokeTests) {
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
  vm.runInContext(`${clean}\n${smokeTests}`, ctx, { timeout: 2000 });
}

export function gradeProvenanceSubmission(taskId, rawText, cutoff = false) {
  if (cutoff) return { mark: 'C', failureKind: 'cutoff' };
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);

  const code = extractSubmittedJs(rawText);
  if (!code) return { mark: 'I', failureKind: 'invalid_no_code' };

  try {
    runSmokeTestSnippet(code, task.smokeTests);
  } catch {
    return { mark: 'F', failureKind: 'smoke_or_syntax_error', failedScenario: -1 };
  }

  const origStep = getTaskDiagnostics(taskId).buggyRun.firstResidual?.step ?? Infinity;

  for (let i = 0; i < task.hiddenScenarios.length; i++) {
    const ops = task.hiddenScenarios[i];
    const oracleObs = observeProvenance({
      code: task.oracleCode,
      fnName: task.fnName,
      initArgs: task.initArgs,
      operations: ops,
      invariants: task.invariants,
    });
    let candObs;
    try {
      candObs = observeProvenance({
        code,
        fnName: task.fnName,
        initArgs: task.initArgs,
        operations: ops,
        invariants: task.invariants,
      });
    } catch {
      return { mark: 'F', failureKind: 'runtime_error', failedScenario: i };
    }

    const invOk = candObs.firstResidual === null;
    const stateOk = isDeepStrictEqual(candObs.finalState, oracleObs.finalState);
    if (!invOk || !stateOk) {
      const maskedStep = i === 0 && candObs.firstResidual !== null && candObs.firstResidual.step > origStep;
      const bandaid = (i > 0) || (i === 0 && invOk && !stateOk) || maskedStep;
      return {
        mark: 'F',
        failureKind: bandaid ? 'step_tstar_bandaid' : 'unresolved_fault',
        failedScenario: i,
      };
    }
  }

  return { mark: 'P', failureKind: null };
}

export function readTrialJson(name, trialId = 'provenance-slice') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}
