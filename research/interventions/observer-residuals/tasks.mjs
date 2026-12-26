import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  observeTransitions,
  formatTerminalFailure,
  formatFullTraceDump,
  formatFirstResidual,
} from './observer.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = Object.freeze({
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
});

export function readTrialJson(name, trialId = 'first-innovation') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

export function evalFactory(code, fnName, ...initArgs) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    Math, Map, Set, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, structuredClone,
  });
  vm.runInContext(`${clean}\nthis.__factory = typeof ${fnName} === 'function' ? ${fnName} : null;`, ctx, { timeout: 2000 });
  if (typeof ctx.__factory !== 'function') {
    throw new Error(`Missing factory function ${fnName}`);
  }
  return () => ctx.__factory(...initArgs);
}

export function runUnitTestsInVm(code, unitTestsCode) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    Math, Map, Set, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, structuredClone,
  });
  return vm.runInContext(`${clean}\n${unitTestsCode}`, ctx, { timeout: 2000 });
}

// Compare both final snapshots without adding oracle data to the prompts.
export function verifyUnitTests(task, code) {
  const snapshots = task.unitTestInstances.map(name => `${name}.snapshot()`);
  const script = `${task.unitTestsCode}\n;[${snapshots.join(', ')}]`;
  const run = source => structuredClone(runUnitTestsInVm(source, script));
  if (!isDeepStrictEqual(run(code), run(task.oracleCode))) {
    throw new Error(`${task.id}: unit scenario snapshot mismatch`);
  }
}

export function extractJsCode(text) {
  const match = String(text ?? '').trim().match(/^```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)\r?\n```$/i);
  if (!match || /^```/m.test(match[1])) return null;
  return match[1].trim() || null;
}

export const TASKS = [...TASKS_A, ...TASKS_B].map(raw => {
  const oracleRun = observeTransitions({
    createSystem: evalFactory(raw.oracleCode, raw.fnName, ...raw.initArgs),
    operations: raw.ops24,
    snapshot: s => s.snapshot(),
    invariants: raw.invariants,
  });
  const buggyRun = observeTransitions({
    createSystem: evalFactory(raw.buggyCode, raw.fnName, ...raw.initArgs),
    operations: raw.ops24,
    snapshot: s => s.snapshot(),
    invariants: raw.invariants,
  });

  const scenarioName = `test/${raw.id}.integration.test.mjs`;
  const toolOutputs = {
    'terminal-error': formatTerminalFailure({
      scenarioName,
      totalSteps: raw.ops24.length,
      expectedFinalState: oracleRun.finalState,
      finalState: buggyRun.finalState,
    }),
    'full-trace-dump': formatFullTraceDump({
      scenarioName,
      totalSteps: raw.ops24.length,
      expectedFinalState: oracleRun.finalState,
      finalState: buggyRun.finalState,
      initialState: buggyRun.initialState,
      trace: buggyRun.trace,
    }),
    'first-residual': formatFirstResidual({
      scenarioName,
      totalSteps: raw.ops24.length,
      expectedFinalState: oracleRun.finalState,
      finalState: buggyRun.finalState,
      firstResidual: buggyRun.firstResidual,
    }),
  };

  return {
    ...raw,
    buggyLineCount: raw.buggyCode.trim().split('\n').length,
    expectedFinalState: oracleRun.finalState,
    buggyRun,
    toolOutputs,
  };
});

export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

export function buildRepairPrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  const toolResult = task.toolOutputs[arm];
  if (!toolResult) throw new Error('Unknown arm: ' + arm);

  return [
    `Find and fix the state-transition invariant bug in \`${task.fnName}\` below so that all public contract invariants, passing unit tests, and the 24-step integration test pass.`,
    'Focus directly on which transition breaks the invariants (do not brute-force-search traces in prose).',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`${task.fnName}\` function (no prose before or after).`,
    '',
    '### Module Contract & Public Invariants',
    task.contract,
    '',
    '### Passing Unit Tests',
    '```js',
    task.unitTestsCode,
    '```',
    '',
    '### Failing 24-Step Integration Test Output (`tool_result`)',
    '```text',
    toolResult,
    '```',
    '',
    '### Current Buggy Implementation',
    '```js',
    task.buggyCode.trim(),
    '```',
  ].join('\n');
}

export function gradeRepair(taskId, text, cutoff = false) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  if (cutoff) return { mark: 'C' };

  const code = extractJsCode(text);
  if (!code) return { mark: 'I', failureKind: 'missing_code_block' };

  try {
    const probe = evalFactory(code, task.fnName, ...task.initArgs)();
    if (!probe || typeof probe.snapshot !== 'function') {
      return { mark: 'I', failureKind: 'invalid_factory' };
    }
  } catch {
    return { mark: 'I', failureKind: 'syntax_or_init_error' };
  }

  try {
    verifyUnitTests(task, code);
  } catch {
    return { mark: 'F', failureKind: 'broke_unit_tests' };
  }

  const allSequences = [task.ops24, ...task.hiddenSequences];
  for (let sIdx = 0; sIdx < allSequences.length; sIdx++) {
    const seq = allSequences[sIdx];
    const oracleObs = observeTransitions({
      createSystem: evalFactory(task.oracleCode, task.fnName, ...task.initArgs),
      operations: seq,
      snapshot: s => s.snapshot(),
      invariants: task.invariants,
    });
    let candObs;
    try {
      candObs = observeTransitions({
        createSystem: evalFactory(code, task.fnName, ...task.initArgs),
        operations: seq,
        snapshot: s => s.snapshot(),
        invariants: task.invariants,
      });
    } catch {
      return { mark: 'F', failureKind: 'runtime_exception' };
    }

    if (candObs.firstResidual !== null) {
      return {
        mark: 'F',
        failureKind: sIdx === 0 ? 'integration_residual_persists' : 'hidden_sequence_residual',
        firstResidualStep: candObs.firstResidual.step,
      };
    }

    const normCand = JSON.parse(JSON.stringify(candObs.finalState));
    const normOracle = JSON.parse(JSON.stringify(oracleObs.finalState));
    if (!isDeepStrictEqual(normCand, normOracle)) {
      return {
        mark: 'F',
        failureKind: sIdx === 0 ? 'integration_final_mismatch' : 'hidden_sequence_mismatch',
      };
    }
  }

  return { mark: 'P', failureKind: null };
}
