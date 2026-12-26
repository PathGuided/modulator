// Decoupled post-build finish-gate prompt construction for executed-metamorphic-fuzz:
// - Call 1 (identical across all 3 arms): synthesize ONLY function solve(instance).
// - Call 2 (arm-specific standalone verification harness): synthesize ONLY function runTests(solve).
// - Host executes solve + runTests(solve) in node:vm (800ms timeout); if runTests throws, Call 3 repairs solve.

const CALL2_ARM_INSTRUCTIONS = {
  'hand-unit-gate': [
    '### Finish-Gate Verification Harness (`hand-unit-gate`)',
    'Write `function runTests(solve)` containing the schema example plus hand-crafted unit tests and edge-case assertions covering boundary conditions and constraint interactions.',
    '- Carefully verify every expected answer against the specification and `throw new Error(...)` with diagnostic details if any assertion fails.',
  ].join('\n'),

  'random-bounds-fuzz': [
    '### Finish-Gate Verification Harness (`random-bounds-fuzz` — 100-Input Random Feasibility & Bounds Fuzzer)',
    'Write `function runTests(solve)` containing:',
    '1. 5 small hand-verified unit assertions covering basic and edge cases.',
    '2. A deterministic seeded 100-input small-instance generator (`let s = 2463534242 >>> 0; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };`) generating 100 valid random instances on small sizes (so `runTests` finishes well under `200ms`) and asserting for every instance:',
    '   - `solve(x)` does not throw or mutate `x`,',
    '   - the return value matches the required output type/infeasibility sentinel, and',
    '   - when feasible, the returned objective lies within sound analytical lower and upper bounds derived from `x` (`lowerBound(x) <= ans <= upperBound(x)`).',
    '- `throw new Error(...)` printing the failing input and actual answer on any violation.',
  ].join('\n'),

  'metamorphic-relation-fuzz': [
    '### Finish-Gate Verification Harness (`metamorphic-relation-fuzz` — Executed T.Y. Chen Metamorphic Fuzzer)',
    'Write `function runTests(solve)` containing:',
    '1. 5 small hand-verified unit assertions covering basic and edge cases.',
    '2. A deterministic seeded 100-input small-instance generator (`let s = 2463534242 >>> 0; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };`) generating 100 valid small random instances `x` (e.g. 4..8 items/nodes so counterexamples are compact and `runTests` finishes in `<250ms`) and testing **3 exact domain Metamorphic Relations** derived strictly from the specification on every `(x, T(x))` pair:',
    '   - `MR1` (**Permutation / Relabeling Invariance**): shuffling unordered input arrays (edges, items, catalog options, requests) or bijectively relabeling node/category IDs (updating endpoints and indices consistently) MUST produce the exact same optimal value (`solve(T1(x)) === solve(x)`).',
    '   - `MR2` (**Equivariance or Disjoint Additivity**): scaling homogeneous cost/reward/fee parameters by positive integer `k = 2` or `3` MUST scale the optimal cost/profit by `k` (preserving infeasibility sentinels), and/or shifting all timestamps/coordinates by `+delta` MUST preserve or shift the result exact-equivariantly without altering feasibility.',
    '   - `MR3` (**Monotonic Relaxation**): relaxing a constraint on `x` (increasing budget/capacity/vouchers/initial resource, widening a window/bound, adding an extra edge/option, or lowering a cost/fee/turnaround/demand) MUST NEVER worsen the optimal objective (`solve(T3(x)) <= solve(x)` for minimization, `>=` for maximization, and a feasible `x` must remain feasible under `T3(x)`).',
    '- Double-check that each transformation `T(x)` produces a 100% schema-valid instance and only asserts a relation mathematically guaranteed by the specification. On the first violation, immediately `throw new Error(JSON.stringify({ mr, x, tx, y, ty }))`.',
  ].join('\n'),
};

export function buildCall1SolvePrompt(task) {
  return [
    'You are implementing a polynomial-time JavaScript optimization algorithm.',
    '',
    '### Specification',
    task.spec,
    '',
    '### Deliverable (Implementation Step)',
    `Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no external imports, no prose outside the code fence) defining \`function ${task.fnName}(instance)\` satisfying every rule of the specification.`,
  ].join('\n');
}

export function buildCall2TestPrompt(task, arm, solveCode) {
  const rule = CALL2_ARM_INSTRUCTIONS[arm];
  if (!rule) throw new Error('Unknown arm: ' + arm);
  return [
    'You are writing an executable `node:vm` finish-gate verification harness `function runTests(solve)` for the following specification and candidate implementation.',
    '',
    '### Specification',
    task.spec,
    '',
    '### Candidate Implementation Under Test',
    '```js',
    solveCode.trim(),
    '```',
    '',
    rule,
    '',
    '### Deliverable (Verification Step)',
    'Output ONLY a single fenced ```js ... ``` code block (no external imports, no prose outside the code fence, do NOT redefine `solve`) defining `function runTests(solve)`. Our runtime finish gate will execute `runTests(solve)` in `node:vm` (`800ms` timeout).',
  ].join('\n');
}

export function buildCall3RepairPrompt(task, solveCode, testCode, gateError) {
  return [
    'The runtime finish gate executed `runTests(solve)` in `node:vm` against your candidate implementation and caught a failure:',
    '',
    '### Candidate `solve`',
    '```js',
    solveCode.trim(),
    '```',
    '',
    '### Verification Harness `runTests`',
    '```js',
    testCode.trim(),
    '```',
    '',
    '### Thrown Runtime Error / Counterexample',
    '```',
    gateError,
    '```',
    '',
    `Diagnose whether the failure exposes an algorithmic bug in \`${task.fnName}\` (or a flawed test assumption), fix any defect in \`${task.fnName}\` against the specification, and output ONLY a single fenced \`\`\`js ... \`\`\` code block defining the final \`function ${task.fnName}(instance)\` (no prose outside the code fence).`,
  ].join('\n');
}
