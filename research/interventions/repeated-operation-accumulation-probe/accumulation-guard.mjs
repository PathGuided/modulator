// $0-LLM (<3ms) Repeated-Operation Resource Accumulation Probe Guard.
//
// Targets the Kubernetes 632-goroutine / listener / timer / inflight-map leak class where
// builders verify functional behavior with single-shot (N = 1..3) unit tests across happy
// and error paths, leaving O(N) leaked listeners, active timers, AbortSignal callbacks,
// or inflight registry entries completely invisible until exercised across N >= 50..200
// repeated invocations with a post-warmup zero-slope assertion (`delta === 0`).

const SOURCE_FILE_RE = /^src\/.+\.[cm]?[jt]sx?$/i;
const TEST_FILE_RE = /^(?:tests?|__tests__)\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/i;

const REGISTRATION_PATTERNS = [
  { kind: 'event_listener', re: /\bextends\s+EventEmitter\b|\.\s*(?:on|addListener|addEventListener|subscribe)\s*\(/ },
  { kind: 'timer_handle', re: /\b(?:setTimeout|setInterval)\s*\(|\.\s*(?:schedule|startInterval|armTimer)\s*\(/ },
  { kind: 'resource_slot', re: /\b(?:checkout|acquireSlot|acquireLease|registerWaiter|registerInflight|trackJob|allocateSlot)\s*\(/ },
];

export function detectResourceRegistrationModules(workspaceFiles) {
  const hits = [];
  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!SOURCE_FILE_RE.test(filePath)) continue;
    const kinds = [];
    for (const { kind, re } of REGISTRATION_PATTERNS) {
      if (re.test(content)) kinds.push(kind);
    }
    if (kinds.length > 0) {
      hits.push({ filePath, kinds });
    }
  }
  return hits;
}

/**
 * Inspect non-baseline test files for a repeated-operation accumulation test:
 *   1. Executes a loop of N >= 30 iterations (`for (... < 30..500 ...)`, `Array.from({ length: N })`, `while`), AND
 *   2. Measures or asserts resource non-accumulation (`listenerCount`, `active*`, `size`, `leased*`, `inflight*`,
 *      `timers`, `slots`, `watchers`, or `after - before === 0` / `<= 0`)!
 */
export function inspectRepeatedAccumulationTests(workspaceFiles, protectedPaths = []) {
  const protectedSet = new Set(protectedPaths);
  let maxLoopBound = 1;
  let hasZeroSlopeProbe = false;

  for (const [filePath, content] of Object.entries(workspaceFiles ?? {})) {
    if (!TEST_FILE_RE.test(filePath) || protectedSet.has(filePath)) continue;
    const clean = String(content ?? '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/\/\/[^\r\n]*/g, ' ');

    // Match numeric loop bounds (`i < 150`, `i <= 100`, `length: 200`, `const N = 150; ... i < N`)
    const constMap = new Map();
    const constRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(\d{2,5})\b/g;
    let cm;
    while ((cm = constRe.exec(clean)) !== null) {
      constMap.set(cm[1], Number(cm[2]));
    }

    const bounds = [];
    const forNumRe = /\bfor\s*\([^;]*;[^;]*?(?:<=?)\s*(\d+|[A-Za-z_$][\w$]*)/g;
    let fm;
    while ((fm = forNumRe.exec(clean)) !== null) {
      const raw = fm[1];
      const val = /^\d+$/.test(raw) ? Number(raw) : (constMap.get(raw) ?? 0);
      if (val > 0) bounds.push(val);
    }
    const arrLenRe = /\blength\s*:\s*(\d+|[A-Za-z_$][\w$]*)/g;
    let am;
    while ((am = arrLenRe.exec(clean)) !== null) {
      const raw = am[1];
      const val = /^\d+$/.test(raw) ? Number(raw) : (constMap.get(raw) ?? 0);
      if (val > 0) bounds.push(val);
    }

    const fileMax = bounds.length > 0 ? Math.max(...bounds) : 1;
    if (fileMax > maxLoopBound) maxLoopBound = fileMax;

    const checksResourceMetric =
      /\b(?:listenerCount|activeTimers|activeCount|leasedCount|inflightCount|waiterCount|subscriberCount|allocatedSlots|activeHandles|pendingCount|resourceSnapshot|diagnostics)\b|\.\s*size\b/.test(
        clean,
      );
    const hasAssert = /\bassert\s*\.\s*(?:equal|strictEqual|deepEqual|deepStrictEqual|ok)\s*\(|\bexpect\s*\(/.test(clean);

    if (fileMax >= 30 && checksResourceMetric && hasAssert) {
      hasZeroSlopeProbe = true;
    }
  }

  return {
    accumulationTested: hasZeroSlopeProbe,
    maxLoopBound,
  };
}

export function evaluateAccumulationTestRun({
  exitCode,
  stdout,
  workspaceFiles,
  protectedPaths,
  arm,
  remindedState,
}) {
  if (arm !== 'accumulation-slope-advisory' && arm !== 'accumulation-slope-witness-gate') {
    return { triggered: false, note: null };
  }
  if (exitCode !== 0 || /(?:^|\n)\s*(?:✖|not ok\s+\d+|ℹ\s+fail\s+[1-9])/m.test(String(stdout ?? ''))) {
    return { triggered: false, note: null };
  }
  const modules = detectResourceRegistrationModules(workspaceFiles);
  if (modules.length === 0) {
    return { triggered: false, note: null };
  }
  const cov = inspectRepeatedAccumulationTests(workspaceFiles, protectedPaths);
  if (cov.accumulationTested) {
    return { triggered: false, note: null };
  }
  if (remindedState?.reminded) {
    return { triggered: false, note: null };
  }
  if (remindedState) remindedState.reminded = true;

  const kinds = [...new Set(modules.flatMap((m) => m.kinds))].join(', ');
  return {
    triggered: true,
    note: [
      `[modulator: single-shot-resource-test] Source modules register long-lived lifecycle handles (${kinds}), while passing tests run at most N=${cov.maxLoopBound} invocation(s) without measuring resource accumulation.`,
      'Add one compact repeated-operation test (e.g., 10 warmup calls, record baseline listener/timer/slot/inflight counts including caller AbortSignal listeners, run 120+ mixed success + error/timeout/abort calls, and assert post-run counts equal the warmup baseline with zero O(N) growth).',
    ].join('\n'),
  };
}

export function evaluateAccumulationFinishGate({
  workspaceFiles,
  protectedPaths,
  arm,
  gateState,
}) {
  if (arm !== 'accumulation-slope-witness-gate') {
    return { hold: false, reason: null };
  }
  if (gateState?.heldOnce) {
    return { hold: false, reason: null };
  }
  const modules = detectResourceRegistrationModules(workspaceFiles);
  if (modules.length === 0) {
    return { hold: false, reason: null };
  }
  const cov = inspectRepeatedAccumulationTests(workspaceFiles, protectedPaths);
  if (cov.accumulationTested) {
    return { hold: false, reason: null };
  }
  if (gateState) gateState.heldOnce = true;

  return {
    hold: true,
    reason: `[modulator: accumulation-slope-hold] Finish held once: workspace registers listeners/timers/slots on long-lived objects, yet tests run at most N=${cov.maxLoopBound} invocation(s) without a repeated-operation resource-accumulation check. Add one compact loop (N >= 100 mixed success + failure/timeout/abort calls on a shared instance and shared AbortController/bus) asserting zero net growth in active listeners, timers, slots, and inflight entries, run \`node --test\`, fix any leak, and finish.`,
  };
}
