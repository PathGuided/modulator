// Twenty-four prospective relational/set-semantics review cases
// (8 task families x 1 clean + 2 single-mutation implementations).
// Each case gives the specification, a complete `solve(input)` implementation, and one concrete
// input. Hidden truth is computed deterministically by executing the reference oracle and the
// case implementation on that same input and locating the first output snapshot mismatch.
import { TASKS, TASK_BY_ID, TASK_IDS } from './tasks.mjs';

const MUTATIONS = {
  'semijoin-active-orders': [
    'if (c.active === true) included = true;',
    'included = true;',
    'if (o.customerId !== null) {',
    'if (true) {',
  ],
  'grouped-aggregate-ordering': [
    'rank: rankByGroup.get(r.group),',
    'rank: rows.indexOf(r) + 1,',
    'totalByGroup.set(r.group, totalByGroup.get(r.group) + r.value);',
    'totalByGroup.set(r.group, r.value);',
  ],
  'null-safe-filtering': [
    "const selected = r.status === 'active' && r.code !== null && !excluded.includes(r.code);",
    "const selected = r.status === 'active' && !excluded.includes(r.code);",
    "r.status === 'active' && r.code !== null",
    "r.status !== 'inactive' && r.code !== null",
  ],
  'window-running-balance': [
    'const balance = prevBalance + ev.delta;',
    'const balance = prevBalance;',
    'const accountEvents = prevCount + 1;',
    'const accountEvents = prevCount;',
  ],
  'left-join-coalesce': [
    'if (ownerCount === 0) ownerName = ow.name;',
    'ownerName = ow.name;',
    'if (o.ownerId !== null) {',
    'if (true) {',
  ],
  'self-join-pair-count': [
    'tags.add(rb.tag);',
    'tags.add(rb.id);',
    'if (ra.id !== null) {',
    'if (true) {',
  ],
  'set-ops-dedup': [
    'const firstSeen = !seen.has(x);',
    'const firstSeen = true;',
    'unionSize: unionSet.size',
    'unionSize: a.length + b.length',
  ],
  'having-threshold-timing': [
    'const qualifies = total >= threshold && count >= minCount;',
    'const qualifies = total > threshold && count >= minCount;',
    'const total = totalByRep.get(r.rep);',
    'const total = r.amount;',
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

    const bugs = [];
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
      bugs.push({
        id: `${task.id}-bug${mi + 1}`,
        taskId: task.id,
        kind: 'bug',
        spec: task.spec,
        code: mutant,
        input: bugVector,
        truth: { verdict: 'BUG', firstMismatchIndex: bugDiff },
      });
    }

    const cleanVector = vectors.find((v) => !bugs.some((b) => JSON.stringify(b.input) === JSON.stringify(v))) ?? vectors[1];
    cases.push({
      id: `${task.id}-clean`,
      taskId: task.id,
      kind: 'clean',
      spec: task.spec,
      code: reference,
      input: cleanVector,
      truth: { verdict: 'PASS', firstMismatchIndex: null },
    });
    cases.push(...bugs);
  }
  return cases;
}

export const CASES = buildCases();
export const CASE_IDS = CASES.map((c) => c.id);
export const CASE_BY_ID = new Map(CASES.map((c) => [c.id, c]));
export { TASK_BY_ID, TASK_IDS };
