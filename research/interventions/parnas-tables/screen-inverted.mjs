import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { invertedCaseMap, invertedTaskIds } from './cases-inverted.mjs';
import { extractJsCode, normalizeModuleSyntax } from './screen.mjs';

export function buildInvertedPrompt(taskId, armText) {
  const item = invertedCaseMap.get(taskId);
  if (!item) throw new Error('Unknown inverted task: ' + taskId);
  return `${item.spec}\n\n${armText}`;
}

export function gradeInvertedCode(taskId, rawCode) {
  const item = invertedCaseMap.get(taskId);
  if (!item) throw new Error('Unknown inverted task: ' + taskId);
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

export function gradeInvertedReply(taskId, text, cutoff = false) {
  const item = invertedCaseMap.get(taskId);
  if (!item) throw new Error('Unknown inverted task: ' + taskId);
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
  return gradeInvertedCode(taskId, code);
}

export { invertedTaskIds };
