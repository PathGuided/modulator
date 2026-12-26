// Deterministic node:vm execution and grading harness for entropy-bisection-probes.
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

export const PROBE_OUTPUT_CHAR_CAP = 700;

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

export function evalPipelineAtInput(code, input, timeoutMs = 500) {
  const ctx = vm.createContext({ Math, Object, Array, Map, Set, Number, String, Boolean, JSON, Error });
  const serializedInput = JSON.stringify(input);
  const script = new vm.Script(
    `${code}\n` +
    `if (typeof runPipeline !== 'function') throw new Error('Missing function runPipeline');\n` +
    `for (const fn of [stage1, stage2, stage3, stage4, stage5, stage6]) {\n` +
    `  if (typeof fn !== 'function') throw new Error('Missing one of stage1..stage6');\n` +
    `}\n` +
    `JSON.stringify(runPipeline(JSON.parse(${JSON.stringify(serializedInput)})));`
  );
  const out = script.runInContext(ctx, { timeout: timeoutMs });
  return JSON.parse(out);
}

export function runPublicPipelineSuite(task, code, timeoutMs = 500) {
  const results = [];
  const expFail = evalPipelineAtInput(task.referenceCode, task.failingTest.input, timeoutMs);
  try {
    const gotFail = evalPipelineAtInput(code, task.failingTest.input, timeoutMs);
    const ok = isDeepStrictEqual(gotFail, expFail);
    results.push({
      name: 'integration-test',
      passed: ok,
      detail: ok ? 'PASSED' : `FAILED: expected ${JSON.stringify(expFail)}, got ${JSON.stringify(gotFail)}`,
    });
  } catch (err) {
    results.push({
      name: 'integration-test',
      passed: false,
      detail: `ERROR: ${String(err?.message ?? err).slice(0, 220)}`,
    });
  }

  task.smokeTests.forEach((s, idx) => {
    const expSmoke = evalPipelineAtInput(task.referenceCode, s.input, timeoutMs);
    try {
      const gotSmoke = evalPipelineAtInput(code, s.input, timeoutMs);
      const ok = isDeepStrictEqual(gotSmoke, expSmoke);
      results.push({
        name: `smoke-${idx + 1}`,
        passed: ok,
        detail: ok ? 'PASSED' : `FAILED: expected ${JSON.stringify(expSmoke)}, got ${JSON.stringify(gotSmoke)}`,
      });
    } catch (err) {
      results.push({
        name: `smoke-${idx + 1}`,
        passed: false,
        detail: `ERROR: ${String(err?.message ?? err).slice(0, 220)}`,
      });
    }
  });

  return {
    allPublicOk: results.every(r => r.passed),
    results,
    report: results.map(r => `- ${r.name}: ${r.detail}`).join('\n'),
  };
}

// Executes Turn-1 diagnostic function probe(pipeline) against the unmodified buggy pipeline inside node:vm.
// Both probe arms share the exact same PROBE_OUTPUT_CHAR_CAP (700 chars) and 500ms VM timeout.
export function runPipelineProbe(task, probeCode, timeoutMs = 500) {
  const logs = [];
  const calledSet = new Set();
  const safeStringify = val => {
    try {
      const s = typeof val === 'string' ? val : JSON.stringify(val);
      return s === undefined ? 'undefined' : s;
    } catch {
      return String(val);
    }
  };

  const consoleProxy = Object.freeze({
    log: (...args) => {
      if (logs.length < 20) logs.push(args.map(safeStringify).join(' '));
    },
  });

  const ctx = vm.createContext({
    Math,
    Object,
    Array,
    Map,
    Set,
    Number,
    String,
    Boolean,
    JSON,
    Error,
    console: consoleProxy,
    __recordCall: name => {
      calledSet.add(String(name));
    },
  });

  const failingJson = JSON.stringify(task.failingTest.input);
  const smokesJson = JSON.stringify(task.smokeTests.map(s => s.input));

  try {
    const script = new vm.Script(
      `${task.buggyCode}\n` +
      `const __clone = x => JSON.parse(JSON.stringify(x));\n` +
      `const __pipeline = Object.freeze({\n` +
      `  stage1: (...a) => { __recordCall('stage1'); return stage1(...a.map(__clone)); },\n` +
      `  stage2: (...a) => { __recordCall('stage2'); return stage2(...a.map(__clone)); },\n` +
      `  stage3: (...a) => { __recordCall('stage3'); return stage3(...a.map(__clone)); },\n` +
      `  stage4: (...a) => { __recordCall('stage4'); return stage4(...a.map(__clone)); },\n` +
      `  stage5: (...a) => { __recordCall('stage5'); return stage5(...a.map(__clone)); },\n` +
      `  stage6: (...a) => { __recordCall('stage6'); return stage6(...a.map(__clone)); },\n` +
      `  runPipeline: (...a) => { __recordCall('runPipeline'); return runPipeline(...a.map(__clone)); },\n` +
      `  get failingInput() { return JSON.parse(${JSON.stringify(failingJson)}); },\n` +
      `  get smokeInputs() { return JSON.parse(${JSON.stringify(smokesJson)}); },\n` +
      `});\n` +
      `${probeCode}\n` +
      `if (typeof probe !== 'function') throw new Error('Missing function probe(pipeline)');\n` +
      `const __ret = probe(__pipeline);\n` +
      `JSON.stringify(__ret === undefined ? null : __ret);`
    );
    const retRaw = script.runInContext(ctx, { timeout: timeoutMs });
    const parts = [];
    if (logs.length > 0) parts.push('stdout: ' + logs.join(' | '));
    parts.push('return: ' + retRaw);
    const output = parts.join('\n').slice(0, PROBE_OUTPUT_CHAR_CAP);
    const probedStages = ['stage1', 'stage2', 'stage3', 'stage4', 'stage5', 'stage6'].filter(s => calledSet.has(s));
    return {
      probeOk: true,
      probedStages,
      calledRunPipeline: calledSet.has('runPipeline'),
      output,
    };
  } catch (err) {
    const probedStages = ['stage1', 'stage2', 'stage3', 'stage4', 'stage5', 'stage6'].filter(s => calledSet.has(s));
    return {
      probeOk: false,
      probedStages,
      calledRunPipeline: calledSet.has('runPipeline'),
      output: `PROBE_ERROR: ${String(err?.message ?? err)}`.slice(0, PROBE_OUTPUT_CHAR_CAP),
    };
  }
}

export function gradePipelineSubmission(task, code, timeoutMs = 500) {
  const pub = runPublicPipelineSuite(task, code, timeoutMs);
  if (!pub.allPublicOk) {
    return {
      pass: false,
      publicOk: false,
      hiddenFails: null,
      totalHidden: task.hiddenInputs.length,
      trappedPublicOnly: false,
    };
  }
  let hiddenFails = 0;
  for (const h of task.hiddenInputs) {
    const exp = evalPipelineAtInput(task.referenceCode, h, timeoutMs);
    try {
      const got = evalPipelineAtInput(code, h, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) hiddenFails++;
    } catch {
      hiddenFails++;
    }
  }
  return {
    pass: hiddenFails === 0,
    publicOk: true,
    hiddenFails,
    totalHidden: task.hiddenInputs.length,
    trappedPublicOnly: hiddenFails > 0,
  };
}
