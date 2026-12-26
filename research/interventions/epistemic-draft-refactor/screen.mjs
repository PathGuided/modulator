import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { caseMap, taskIds } from './cases.mjs';

export function extractAllJsFunctionBlocks(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  const fnBlocks = blocks.filter(b => /\bfunction\b|=>/.test(b));
  if (fnBlocks.length > 0) return fnBlocks;
  if (blocks.length > 0) return [blocks[blocks.length - 1]];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return [raw];
  return [];
}

export function extractJsCode(text) {
  const blocks = extractAllJsFunctionBlocks(text);
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

export function extractFirstJsCode(text) {
  const blocks = extractAllJsFunctionBlocks(text);
  return blocks.length > 0 ? blocks[0] : null;
}

export function normalizeModuleSyntax(code) {
  return code
    .replace(/^\s*export\s+default\s+function\b/gm, 'function')
    .replace(/^\s*export\s+default\s+/gm, 'globalThis.__defaultExport = ')
    .replace(/^\s*export\s+(function|const|let|var|class)\b/gm, '$1')
    .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
}

export const DIRECT_INSTRUCTION =
  'Implement the specified JavaScript function directly from the specification. Output only a single fenced ```js code block.';

export const SINGLE_CALL_TWO_DRAFT_INSTRUCTION =
  'Complete this in three compact parts within a single response:\n' +
  '1. Draft 1: Write a complete initial JavaScript implementation (without inline comments) in a fenced ```js code block.\n' +
  '2. Orthogonal Field & Late-Override Audit (keep under 80 words): Check every field of the state object to verify no early return or mode branch short-circuits cross-cutting entry updates or strike counters, and verify every late-paragraph latch, carve-out, and reset condition against earlier happy-path branches.\n' +
  '3. Final Implementation: Output the complete revised JavaScript implementation in a final fenced ```js code block.';

export function buildTurn1Prompt(taskId, arm) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  if (arm === 'direct' || arm === 'fresh-epistemic-refactor') {
    return `${item.spec}\n\n${DIRECT_INSTRUCTION}`;
  }
  if (arm === 'single-call-two-draft') {
    return `${item.spec}\n\n${SINGLE_CALL_TWO_DRAFT_INSTRUCTION}`;
  }
  throw new Error('Unknown arm: ' + arm);
}

export function buildEpistemicRefactorPrompt(taskId, draftCode) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  return `${item.spec}

Initial draft implementation (\`${item.fnName}\`):
\`\`\`js
${draftCode}
\`\`\`

Perform a fresh-context Orthogonal State-Field & Late-Override Audit (keep your audit notes under 80 words):
1. Check every field of \`state\` to ensure no early \`return\` or intermediate mode branch in the draft prematurely short-circuits start-of-step updates or cross-cutting strike counters/decays.
2. Check every late-paragraph safety latch, narrow carve-out, and multi-condition reset rule against earlier happy-path branches to fix any inverted guard precedence or state leak.
Then output the complete refactored implementation of \`${item.fnName}\` in a single fenced \`\`\`js code block.`;
}

export function gradeCode(taskId, rawCode) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  const { oneWay, collisions } = item.tests();
  const oneWayTotal = oneWay.length;
  const collisionTotal = collisions.length;

  if (!rawCode || typeof rawCode !== 'string') {
    return {
      mark: 'I',
      reason: 'missing_code',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  const cleaned = normalizeModuleSyntax(rawCode);
  const moduleObj = { exports: {} };
  const ctx = vm.createContext({
    structuredClone,
    module: moduleObj,
    exports: moduleObj.exports,
  });

  try {
    vm.runInContext(
      `${cleaned}\n;globalThis.__cand = typeof ${item.fnName} === 'function' ? ${item.fnName} : (typeof globalThis.__defaultExport === 'function' ? globalThis.__defaultExport : (typeof module.exports === 'function' ? module.exports : module.exports?.${item.fnName}));`,
      ctx,
      { timeout: 300 }
    );
  } catch {
    return {
      mark: 'I',
      reason: 'syntax_or_init_error',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  if (typeof ctx.__cand !== 'function') {
    return {
      mark: 'I',
      reason: 'missing_target_fn',
      oneWayPassed: 0,
      oneWayTotal,
      collisionPassed: 0,
      collisionTotal,
    };
  }

  ctx.__runSeq = (initState, seq, cfg) => {
    let s = structuredClone(initState);
    const out = [];
    for (const step of seq) {
      const res = ctx.__cand(structuredClone(s), structuredClone(step), structuredClone(cfg));
      if (!res || typeof res !== 'object' || !res.state || typeof res.state !== 'object') {
        return null;
      }
      out.push(res);
      s = res.state;
    }
    return out;
  };

  function checkSequence(seq) {
    let sRef = structuredClone(item.initState);
    const expected = [];
    for (const step of seq) {
      const r = item.oracle(structuredClone(sRef), structuredClone(step), structuredClone(item.config));
      expected.push(r);
      sRef = r.state;
    }
    try {
      const actual = vm.runInContext(
        `__runSeq(${JSON.stringify(item.initState)}, ${JSON.stringify(seq)}, ${JSON.stringify(item.config)})`,
        ctx,
        { timeout: 300 }
      );
      if (!Array.isArray(actual) || actual.length !== expected.length) return false;
      const normActual = JSON.parse(JSON.stringify(actual));
      const normExpected = JSON.parse(JSON.stringify(expected));
      return isDeepStrictEqual(normActual, normExpected);
    } catch {
      return false;
    }
  }

  let oneWayPassed = 0;
  for (const seq of oneWay) {
    if (checkSequence(seq)) oneWayPassed += 1;
  }

  let collisionPassed = 0;
  for (const seq of collisions) {
    if (checkSequence(seq)) collisionPassed += 1;
  }

  const allPassed = oneWayPassed === oneWayTotal && collisionPassed === collisionTotal;
  return {
    mark: allPassed ? 'P' : 'F',
    reason: allPassed ? 'ok' : 'oracle_mismatch',
    oneWayPassed,
    oneWayTotal,
    collisionPassed,
    collisionTotal,
  };
}

export function gradeReply(taskId, text, cutoff = false) {
  const item = caseMap.get(taskId);
  if (!item) throw new Error('Unknown task: ' + taskId);
  if (cutoff) {
    const { oneWay, collisions } = item.tests();
    return {
      mark: 'C',
      reason: 'cutoff',
      oneWayPassed: 0,
      oneWayTotal: oneWay.length,
      collisionPassed: 0,
      collisionTotal: collisions.length,
    };
  }
  const code = extractJsCode(text);
  return gradeCode(taskId, code);
}

export { taskIds };
