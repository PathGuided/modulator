// Twenty prospective control-law review cases (10 controller families x clean / single-mutation).
// Each case gives the specification, a complete `solve(input)` implementation, and one concrete
// input trace. The hidden truth is computed deterministically by executing the reference oracle
// and the case implementation on that same input and locating the first snapshot mismatch.
import { TASKS, TASK_BY_ID, TASK_IDS } from './tasks.mjs';

const MUTATIONS = {
  'autoscaler-conditional-integration': [
    'if (!saturated) integral += ki * error;',
    'integral += ki * error;',
  ],
  'furnace-pid-back-calculation': [
    'integral = integral + ki * error + kb * (sat - unsat);',
    'integral = integral + ki * error;',
  ],
  'thermostat-schmitt-stages': [
    'else if (stage === 1 && temp <= lowStage2) next = 2;',
    'else if (stage === 1 && temp <= lowStage1) next = 2;',
  ],
  'queue-littles-law-watermarks': [
    'if (paused && queue <= low) paused = false;',
    'if (paused && queue < low) paused = false;',
  ],
  'token-bucket-debt-clamp': [
    'balance = Math.max(-maxDebt, balance - ev.cost);',
    'balance = balance - ev.cost;',
  ],
  'retry-storm-token-budget': [
    'backoffMs = backoffMs === 0 ? baseDelayMs : Math.min(maxDelayMs, backoffMs * 2);',
    'backoffMs = backoffMs === 0 ? baseDelayMs : Math.min(maxDelayMs, backoffMs + baseDelayMs);',
  ],
  'congestion-aimd-cooldown': [
    'cwnd = Math.max(minCwnd, Math.floor(cwnd / 2));',
    'cwnd = Math.max(minCwnd, Math.ceil(cwnd / 2));',
  ],
  'admission-slew-integrator': [
    'if (sat > rate) next = Math.min(sat, rate + maxStep);',
    'if (sat > rate) next = sat;',
  ],
  'circuit-breaker-window-hysteresis': [
    'if (window.length > windowSize) window.shift();',
    'if (window.length > windowSize + 1) window.shift();',
  ],
  'gcra-virtual-scheduling': [
    'const base = Math.max(tat, ev.tsMs);',
    'const base = tat;',
  ],
};

export function oracleSource(task) {
  return String(task.oracle).replace(/^oracle/, 'function solve');
}

export function compileSolve(source) {
  return new Function(`${source}; return solve;`)();
}

function firstDiff(a, b) {
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  }
  return -1;
}

function buildCases() {
  const cases = [];
  for (const task of TASKS) {
    const reference = oracleSource(task);
    const [from, to] = MUTATIONS[task.id];
    if (!reference.includes(from)) {
      throw new Error(`Mutation anchor not found for ${task.id}`);
    }
    const mutant = reference.replace(from, to);
    const refFn = compileSolve(reference);
    const mutFn = compileSolve(mutant);
    const vectors = task.buildHiddenVectors();

    let bugVector = null;
    let bugDiff = -1;
    for (const v of vectors) {
      const d = firstDiff(refFn(structuredClone(v)), mutFn(structuredClone(v)));
      if (d > bugDiff) {
        bugDiff = d;
        bugVector = v;
      }
    }
    if (!bugVector || bugDiff < 0) {
      throw new Error(`Mutation did not diverge on any hidden vector for ${task.id}`);
    }
    const cleanVector = vectors[1] === bugVector ? vectors[2] : vectors[1];

    cases.push({
      id: `${task.id}-clean`,
      taskId: task.id,
      kind: 'clean',
      spec: task.spec,
      code: reference,
      input: cleanVector,
      truth: { verdict: 'PASS', firstMismatchIndex: null },
    });
    cases.push({
      id: `${task.id}-bug`,
      taskId: task.id,
      kind: 'bug',
      spec: task.spec,
      code: mutant,
      input: bugVector,
      truth: { verdict: 'BUG', firstMismatchIndex: bugDiff },
    });
  }
  return cases;
}

export const CASES = buildCases();
export const CASE_IDS = CASES.map((c) => c.id);
export const CASE_BY_ID = new Map(CASES.map((c) => [c.id, c]));
export { TASK_BY_ID, TASK_IDS };
