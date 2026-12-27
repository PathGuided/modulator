// Twenty-four prospective interval-algebra review cases
// (8 task families x 1 clean + 2 single-mutation implementations).
// Each case gives the specification, a complete `solve(input)` implementation, and one concrete
// input. Hidden truth is computed deterministically by executing the reference oracle and the
// case implementation on that same input and locating the first output snapshot mismatch.
import { TASKS, TASK_BY_ID, TASK_IDS } from './tasks.mjs';

const MUTATIONS = {
  'sliding-window-limiter': [
    'history = history.filter((h) => h >= low && h < ev.tsMs);',
    'history = history.filter((h) => h > low && h < ev.tsMs);',
    'const accepted = inWindow < limit;',
    'const accepted = inWindow <= limit;',
  ],
  'interval-merge-progress': [
    '} else if (start <= groupEnd) {',
    '} else if (start < groupEnd) {',
    'groupEnd = Math.max(groupEnd, end);',
    'groupEnd = end;',
  ],
  'shift-coverage-sweep': [
    'if (sh.startMs <= tsMs && tsMs < sh.endMs) active += 1;',
    'if (sh.startMs <= tsMs && tsMs <= sh.endMs) active += 1;',
    'if (sh.startMs <= tsMs && tsMs < sh.endMs) active += 1;',
    'if (sh.startMs < tsMs && tsMs < sh.endMs) active += 1;',
  ],
  'sla-gap-intervals': [
    'if (cursor < horizonEnd) gaps.push({ start: cursor, end: horizonEnd });',
    'if (cursor <= horizonEnd) gaps.push({ start: cursor, end: horizonEnd });',
    'if (s <= cursor) {',
    'if (s < cursor) {',
  ],
  'billing-window-proration': [
    'total += days * rate;',
    'total += days * newRate;',
    'const clampedDay = Math.min(periodEndDay, Math.max(periodStartDay, day));',
    'const clampedDay = Math.min(periodEndDay - 1, Math.max(periodStartDay, day));',
  ],
  'reservation-hold-expiry': [
    'if (h.startMs <= ts && ts < h.endMs) activeCount += 1;',
    'if (h.startMs <= ts && ts <= h.endMs) activeCount += 1;',
    'if (hold && hold.startMs <= ts && ts < hold.endMs && !cancelled.has(hold.id)) {',
    'if (hold && hold.startMs <= ts && ts <= hold.endMs && !cancelled.has(hold.id)) {',
  ],
  'coverage-diff-days': [
    'if (e > s) covered += e - s;',
    'if (e > s) covered += e - s + 1;',
    'const total = a.endDay - a.startDay;',
    'const total = a.endDay - a.startDay + 1;',
  ],
  'sweep-line-endpoint-order': [
    'if (!ended.has(i) && iv.endMs <= ts) {',
    'if (!ended.has(i) && iv.endMs < ts) {',
    'if (!started.has(i) && iv.startMs <= ts) {',
    'if (!started.has(i) && iv.startMs < ts) {',
  ],
};

export function oracleSource(task) {
  return String(task.oracle).replace(/^oracle/, 'function solve');
}

export function compileSolve(source) {
  return new Function(`${source}; return solve;`)();
}

function firstDiff(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (JSON.stringify(a[i]) !== JSON.stringify(b[i])) return i;
  }
  return -1;
}

function buildCases() {
  const cases = [];
  for (const task of TASKS) {
    const reference = oracleSource(task);
    const pairs = MUTATIONS[task.id];
    const refFn = compileSolve(reference);
    const vectors = task.buildHiddenVectors();

    let cleanVector = vectors[1];
    cases.push({
      id: `${task.id}-clean`,
      taskId: task.id,
      kind: 'clean',
      spec: task.spec,
      code: reference,
      input: cleanVector,
      truth: { verdict: 'PASS', firstMismatchIndex: null },
    });

    for (let mi = 0; mi < 2; mi++) {
      const from = pairs[mi * 2];
      const to = pairs[mi * 2 + 1];
      if (!reference.includes(from)) {
        throw new Error(`Mutation ${mi} anchor not found for ${task.id}`);
      }
      const mutant = reference.replace(from, to);
      const mutFn = compileSolve(mutant);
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
        throw new Error(`Mutation ${mi} did not diverge on any hidden vector for ${task.id}`);
      }
      cases.push({
        id: `${task.id}-bug${mi + 1}`,
        taskId: task.id,
        kind: 'bug',
        spec: task.spec,
        code: mutant,
        input: bugVector,
        truth: { verdict: 'BUG', firstMismatchIndex: bugDiff },
      });
    }
  }
  return cases;
}

export const CASES = buildCases();
export const CASE_IDS = CASES.map((c) => c.id);
export const CASE_BY_ID = new Map(CASES.map((c) => [c.id, c]));
export { TASK_BY_ID, TASK_IDS };
