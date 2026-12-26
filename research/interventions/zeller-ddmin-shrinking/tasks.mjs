import { readFileSync } from 'node:fs';
import {
  findFirstDivergence,
  formatDdminMinimalTrace,
  formatPrefixTruncatedTrace,
  formatRawFuzzTrace,
  runSequenceInVm,
  shrinkDifferentialCounterexample,
} from './ddmin.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

// Deterministic Mulberry32 PRNG for reproducible 200-trace hidden differential fuzzing.
export function createSeededRng(seed) {
  let s = seed >>> 0;
  return function next() {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateVerificationTraces(task, count = 200, stepsPerTrace = 28) {
  const rng = createSeededRng(task.id.split('').reduce((h, ch) => ((h * 31) + ch.charCodeAt(0)) >>> 0, 0x9E3779B9));
  const traces = [];
  for (let i = 0; i < count; i++) {
    task._tick = 0;
    task._ep = 0;
    const ops = [];
    for (let k = 0; k < stepsPerTrace; k++) {
      ops.push(task.randomOp(rng));
    }
    traces.push(ops);
  }
  return traces;
}

const shrunkCache = new Map();

export function getShrunkTask(task) {
  if (!shrunkCache.has(task.id)) {
    const shrunk = shrinkDifferentialCounterexample({
      candidateCode: task.buggyCode,
      evaluateReferenceBlackBox: ops => runSequenceInVm(task.oracleCode, task.fnName, task.initArgs, ops),
      fnName: task.fnName,
      initArgs: task.initArgs,
      fullTrace: task.fullTrace,
    });
    shrunkCache.set(task.id, shrunk);
  }
  return shrunkCache.get(task.id);
}

export function buildDdminPrompt(task, arm) {
  const shrunk = getShrunkTask(task);
  let traceBlock;
  if (arm === 'raw-fuzz-trace') {
    traceBlock = formatRawFuzzTrace(shrunk);
  } else if (arm === 'prefix-truncated-trace') {
    traceBlock = formatPrefixTruncatedTrace(shrunk);
  } else if (arm === 'ddmin-1minimal-trace') {
    traceBlock = formatDdminMinimalTrace(shrunk);
  } else {
    throw new Error(`Unknown arm ${arm}`);
  }

  return [
    `Find and fix the bug in \`${task.fnName}\` below so that all specification rules and differential fuzz traces pass.`,
    'Keep internal reasoning concise and return the complete repaired factory function.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
    '',
    '### Failing Differential Fuzzer Trace',
    '```text',
    traceBlock,
    '```',
    '',
    '### Buggy Implementation',
    '```js',
    task.buggyCode.trim(),
    '```',
  ].join('\n');
}

export function gradeSubmittedRepair(task, code) {
  const shrunk = getShrunkTask(task);
  try {
    const fullCand = runSequenceInVm(code, task.fnName, task.initArgs, task.fullTrace);
    const fullRef = runSequenceInVm(task.oracleCode, task.fnName, task.initArgs, task.fullTrace);
    const fullDiv = findFirstDivergence(fullCand, fullRef);
    const passesFull36Trace = fullDiv === null;

    const minCand = runSequenceInVm(code, task.fnName, task.initArgs, shrunk.minimalOps);
    const minRef = runSequenceInVm(task.oracleCode, task.fnName, task.initArgs, shrunk.minimalOps);
    const passesMinimalTrace = findFirstDivergence(minCand, minRef) === null;

    const hiddenTraces = generateVerificationTraces(task, 200, 28);
    let hiddenPassed = 0;
    let firstHiddenFail = null;
    for (let i = 0; i < hiddenTraces.length; i++) {
      const cSteps = runSequenceInVm(code, task.fnName, task.initArgs, hiddenTraces[i]);
      const rSteps = runSequenceInVm(task.oracleCode, task.fnName, task.initArgs, hiddenTraces[i]);
      const div = findFirstDivergence(cSteps, rSteps);
      if (!div) {
        hiddenPassed += 1;
      } else if (!firstHiddenFail) {
        firstHiddenFail = `trace#${i + 1}@step${div.failStep}(${div.operation.op})`;
      }
    }

    const pass = passesFull36Trace && passesMinimalTrace && hiddenPassed === hiddenTraces.length;
    let failureKind = null;
    if (!pass) {
      failureKind = passesFull36Trace ? 'terminal_trace_bandaid' : 'trace_mismatch';
    }
    return {
      pass,
      passesFull36Trace,
      passesMinimalTrace,
      hiddenPassed,
      hiddenTotal: hiddenTraces.length,
      failureKind,
      detail: pass ? 'ok' : (firstHiddenFail ?? `full@step${fullDiv?.failStep}`),
    };
  } catch (err) {
    return {
      pass: false,
      passesFull36Trace: false,
      passesMinimalTrace: false,
      hiddenPassed: 0,
      hiddenTotal: 200,
      failureKind: 'runtime_error',
      detail: String(err?.message ?? err).slice(0, 80),
    };
  }
}

export function readTrialJson(name, trialId = 'ddmin-shrink') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
