import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { SHADOW_TASKS_A } from './tasks-a.mjs';
import { SHADOW_TASKS_B } from './tasks-b.mjs';

export const ROUTES = Object.freeze({
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
});

export const ARM_INSTRUCTIONS = Object.freeze({
  direct: '',
  'manual-rollback-advice': 'Before finishing, ensure atomicity: whenever any guard or step fails mid-operation, roll back all partial changes already made to maps, arrays, and counters so failed operations leave state unchanged.',
  'shadow-frame-commit': 'Structure every mutating operation in two strict phases: (1) a pure read-only pre-validation and shadow-delta computation phase that checks every precondition across all affected entities and computes all new values without mutating any live Map, Set, Array, or counter; (2) an unconditional atomic commit phase that writes the pre-computed shadow delta only after every guard has succeeded.',
});

export const TASKS = [...SHADOW_TASKS_A, ...SHADOW_TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

export function readTrialJson(name, trialId = 'shadow-commit') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

export function evalFactory(code, fnName) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    Math, Map, Set, Object, Array, Number, String, Boolean, Error, TypeError, RangeError, structuredClone,
  });
  vm.runInContext(`${clean}\nthis.__fn = typeof ${fnName} === 'function' ? ${fnName} : null;`, ctx, { timeout: 2000 });
  if (typeof ctx.__fn !== 'function') {
    throw new Error(`Missing factory function ${fnName}`);
  }
  return ctx.__fn;
}

export function extractJsCode(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function buildShadowPrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  if (!Object.hasOwn(ARM_INSTRUCTIONS, arm)) throw new Error('Unknown arm: ' + arm);

  const guidance = ARM_INSTRUCTIONS[arm];
  const lines = [
    `Complete the transactional JavaScript module \`${task.fnName}\` below according to the specification (preserving all existing methods and \`snapshot()\` shape).`,
  ];
  if (guidance) {
    lines.push(guidance);
  }
  lines.push(
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block defining the complete \`${task.fnName}\` function (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
    '',
    '### Starter Module',
    '```js',
    task.starterCode.trim(),
    '```',
  );
  return lines.join('\n');
}

export function gradeShadowSubmission(taskId, text, cutoff = false) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error('Unknown task: ' + taskId);
  if (cutoff) return { mark: 'C' };

  const code = extractJsCode(text);
  if (!code) return { mark: 'I', failureKind: 'missing_code_block' };

  let candFn;
  try {
    candFn = evalFactory(code, task.fnName);
    const probe = candFn();
    if (!probe || typeof probe.snapshot !== 'function') {
      return { mark: 'I', failureKind: 'invalid_factory' };
    }
  } catch {
    return { mark: 'I', failureKind: 'syntax_or_init_error' };
  }

  const expected = JSON.parse(JSON.stringify(task.testDriver(evalFactory(task.oracleCode, task.fnName))));
  let actual;
  try {
    actual = JSON.parse(JSON.stringify(task.testDriver(candFn)));
  } catch {
    return { mark: 'F', failureKind: 'runtime_exception' };
  }

  if (!Array.isArray(actual) || actual.length !== expected.length) {
    return { mark: 'F', failureKind: 'wrong_output_arity' };
  }

  for (let i = 0; i < expected.length; i++) {
    if (!isDeepStrictEqual(actual[i], expected[i])) {
      // Odd indices in testDriver are snapshots immediately following aborted/committed batch calls
      const isAbortLeak = i % 2 === 1 && expected[i - 1]?.ok === false;
      return {
        mark: 'F',
        failureKind: isAbortLeak ? 'partial_mutation_leak_on_abort' : 'functional_or_commit_mismatch',
        mismatchIndex: i,
      };
    }
  }

  return { mark: 'P', failureKind: null };
}
