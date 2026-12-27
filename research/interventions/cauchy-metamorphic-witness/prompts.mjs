// Prompt construction for cauchy-metamorphic-witness on frozen shared C0 candidate builds.

const WITNESS_ARM_INSTRUCTIONS = {
  'multistep-hand-witness': [
    '### Post-Build Witness Protocol (`multistep-hand-witness`)',
    'Write `function runWitness(solve)` containing **3 multi-element / multi-node hand-computed counterexample probes** (`N >= 3` items/nodes each) targeting subtle multi-step transitions, dominance pruning, and boundary interactions.',
    '- Carefully hand-compute the exact expected output for each of the 3 probes from the specification and `throw new Error(...)` naming the probe input, `expected`, and `actual` if `solve(x)` disagrees.',
  ].join('\n'),

  'pure-homogeneous-mr-witness': [
    '### Post-Build Witness Protocol (`pure-homogeneous-mr-witness` — Pure Relational Metamorphic Fuzzer)',
    'Write `function runWitness(solve)` containing **ONLY** a deterministic seeded 100-input small-instance generator (`let s = 2463534242 >>> 0; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };`) checking **homogeneous relational Metamorphic Equations** across `(x, T(x))` pairs (`N = 3..9`):',
    '- Include **ZERO concrete hardcoded expected-output literals** (no hand-computed unit tests; test purely relational equations between `solve(x)` and `solve(T(x))`):',
    '  1. `MR1` (**Permutation / Relabeling Invariance**): shuffling unordered arrays or bijectively relabeling node/group IDs preserves `solve(T1(x)) === solve(x)`.',
    '  2. `MR2` (**Positive Scaling / Shift Equivariance**): multiplying homogeneous cost/reward parameters by positive integer `k = 2` or `3` scales the finite objective by `k` (preserving infeasibility sentinels), and/or shifting coordinates/timestamps by `+delta` preserves or shifts the objective exact-equivariantly.',
    '  3. `MR3` (**Monotonic Relaxation**): relaxing a constraint (adding an edge/option, increasing budget/capacity, or lowering a cost/fee) never worsens the optimal objective (`solve(T3(x)) <= solve(x)` for minimization, `>=` for maximization, and cannot turn feasible into infeasible).',
    '- Ensure every transformed `T(x)` is 100% schema-valid and mathematically sound under the specification. Immediately `throw new Error(JSON.stringify({ mr, x, tx, y, ty }))` on the first violation.',
  ].join('\n'),

  'cauchy-anchored-mr-witness': [
    '### Post-Build Witness Protocol (`cauchy-anchored-mr-witness` — Cauchy Degenerate Boundary Anchors + Metamorphic Induction)',
    'In functional and differential equations (Cauchy 1821), relational equations `D(f) = 0` uniquely determine `f` only when anchored on degenerate boundary conditions `f(dOmega) = g0`. Write `function runWitness(solve)` combining:',
    '1. **Part A — 4 Strictly Degenerate `N in {0, 1}` Base-Case Boundary Anchors (`N <= 1` ONLY!)**:',
    '   - Test 4 minimal degenerate boundary inputs with **`0` or `1` item/node** (`N <= 1`: e.g. empty input `N = 0`, `src === dst` single-node `N = 1` with `0` edges vs `1` self-loop, singleton station/sensor/item `N = 1` covering active vs inactive flags) where the expected value follows directly from a single clause with **zero multi-step arithmetic**.',
    '   - **STRICT RULE:** Do NOT write any hand-computed expected literal for `N >= 2` (avoiding multi-step mental-arithmetic false alarms completely).',
    '2. **Part B — 100-Input Seeded Metamorphic Induction Fuzzer (`N = 2..9`)**:',
    '   - Using a deterministic seeded PRNG (`let s = 2463534242 >>> 0; const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };`), generate 100 valid small random instances `x` and check **3 exact domain Metamorphic Relations** (`MR1` permutation/relabeling invariance, `MR2` scaling/shift equivariance, `MR3` monotonic relaxation) on `(x, T(x))` pairs.',
    '- Ensure every boundary input and transformed `T(x)` is 100% schema-valid under the specification, and immediately `throw new Error(JSON.stringify({ kind, detail }))` on the first boundary or metamorphic violation.',
  ].join('\n'),
};

export function buildCall1WitnessPrompt(task, arm) {
  const rule = WITNESS_ARM_INSTRUCTIONS[arm];
  if (!rule) throw new Error('Unknown arm: ' + arm);
  return [
    'You are auditing a candidate JavaScript optimization implementation (`C0`) at a post-build verification gate.',
    '',
    '### Specification',
    task.spec,
    '',
    '### Frozen Candidate Implementation (`C0`)',
    '```js',
    task.c0Code.trim(),
    '```',
    '',
    rule,
    '',
    '### Deliverable',
    'Output ONLY a single fenced ```js ... ``` code block (no external imports, no prose outside the code fence, do NOT redefine `solve`) defining `function runWitness(solve)`. Our runtime will execute `runWitness(solve)` against `C0` in `node:vm` (`800ms` timeout).',
  ].join('\n');
}

export function buildCall2RepairPrompt(task, witnessCode, gateError) {
  return [
    'The runtime executed your `runWitness(solve)` harness against `C0` in `node:vm` and caught a failure:',
    '',
    '### Specification',
    task.spec,
    '',
    '### Frozen Candidate Implementation (`C0`)',
    '```js',
    task.c0Code.trim(),
    '```',
    '',
    '### Witness Harness (`runWitness`)',
    '```js',
    witnessCode.trim(),
    '```',
    '',
    '### Thrown Runtime Error / Witness Counterexample',
    '```',
    gateError,
    '```',
    '',
    `Diagnose whether the failure exposes a genuine specification bug in \`C0\` (or a flawed test assumption in \`runWitness\`), fix any defect in \`${task.fnName}\` so it satisfies every rule and boundary clause of the specification, and output ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`function ${task.fnName}(instance)\` (no prose outside the code fence).`,
  ].join('\n');
}
