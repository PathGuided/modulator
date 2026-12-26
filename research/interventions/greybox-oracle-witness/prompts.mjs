// Arm-specific Call-1 witness prompts and shared arm-blind Call-2 repair prompt
// for greybox-oracle-witness.

export const WITNESS_SYSTEM_PROMPT =
  'You are an independent JavaScript verification witness running inside Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export const REPAIR_SYSTEM_PROMPT =
  'You are repairing an optimized JavaScript data-structure class inside Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block defining the class with no prose outside the fence and no import/require statements.';

export function buildWitnessMessages(task, arm) {
  if (arm === 'code-visible-3probe-witness') {
    return [
      { role: 'system', content: WITNESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Audit the candidate implementation of \`${task.className}\` against its specification and write \`function runWitness(Impl)\` containing up to 3 executable counterexample probes.

## Specification
${task.spec}

## Candidate Implementation Under Review
\`\`\`js
${task.candidateCode}
\`\`\`

## Instructions
1. Inspect the candidate implementation carefully against every edge case and state transition in the specification.
2. Write \`function runWitness(Impl)\` that runs **at most 3 deterministic executable probes** (\`probe1(Impl)\`, \`probe2(Impl)\`, \`probe3(Impl)\`).
3. Each probe must instantiate \`new Impl(...)\`, call a concrete sequence of valid public methods, and \`throw new Error(...)\` (reporting \`initArgs\`, the exact step-by-step operation sequence, \`expected\` value, and \`actual\` value) **ONLY** if \`Impl\` violates an explicit requirement of the specification.
4. If the candidate satisfies every clause of the specification, \`runWitness(Impl)\` MUST complete normally without throwing so valid builds are not falsely rejected.
5. Do not define \`class ${task.className}\` or use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`function runWitness(Impl)\`.`,
      },
    ];
  }

  if (arm === 'blind-random-oracle-witness') {
    return [
      { role: 'system', content: WITNESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `You are operating as a Black-Box Reference-Oracle Differential Witness (blinded to the candidate implementation). Write a brute-force specification oracle and a 150-trace seeded random differential fuzzer inside \`function runWitness(Impl)\`.

## Specification
${task.spec}

## Public API Surface (Implementation Blinded)
\`\`\`js
${task.publicSignature}
\`\`\`

## Instructions
1. Do **NOT** write hand-computed expected output literals. Instead, write:
   - **\`class NaiveOracle\`**: a tiny, dead-simple **15–35 line unoptimized brute-force reference oracle** implementing every public method directly from the specification using plain JS arrays/Maps/loops (prioritizing 100% spec fidelity over asymptotic speed).
   - **\`function runWitness(Impl)\`**: use an \`xorshift32\` PRNG (\`let x = 0x9e3779b9; const rnd = (n) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % n; };\`) to run **150 random multi-step operation sequences** (18–30 valid interleaved method calls per sequence over compact domain bounds so collisions, expirations, splits, and rollbacks occur frequently within <350ms total).
2. Execute every sequence identically on \`const real = new Impl(...initArgs)\` and \`const ref = new NaiveOracle(...initArgs)\`, comparing step return values via \`JSON.stringify(got) !== JSON.stringify(exp)\`.
3. On the **first divergence**, immediately \`throw new Error(...)\` reporting \`initArgs\`, the exact operation sequence \`history\` up to the failing step, \`expected\` (from \`NaiveOracle\`), and \`actual\` (from \`Impl\`). If all 150 sequences match, return normally without throwing.
4. Do not use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`class NaiveOracle\` and \`function runWitness(Impl)\`.`,
      },
    ];
  }

  if (arm === 'greybox-targeted-oracle-witness') {
    return [
      { role: 'system', content: WITNESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `You are operating as a Grey-Box Branch-Targeted Reference-Oracle Differential Witness. Inspect the candidate implementation to find high-risk internal branches/thresholds, but verify EVERY test sequence exclusively against a clean specification-derived \`class NaiveOracle\` (**ZERO hand-computed expected output literals allowed anywhere!**).

## Specification
${task.spec}

## Candidate Implementation Under Review
\`\`\`js
${task.candidateCode}
\`\`\`

## Instructions
1. **\`class NaiveOracle\` (Strictly From Specification)**:
   - Write a tiny, dead-simple **15–35 line unoptimized brute-force reference oracle** derived **strictly from the Specification** using plain JS arrays/Maps/loops (do NOT copy optimized lazy tags, Fenwick trees, heaps, circular buffers, or caches from \`CandidateImpl\`).
   - **FORBIDDEN**: Never hard-code or hand-calculate any expected output value anywhere in your file! Every single check MUST compare \`Impl\` against \`NaiveOracle\`.
2. **Helper \`checkSequence(Impl, label, initArgs, ops)\`**:
   - Instantiates \`const real = new Impl(...initArgs)\` and \`const ref = new NaiveOracle(...initArgs)\`, runs each \`[method, args]\` in \`ops\` on both, and compares outputs with \`JSON.stringify(got) !== JSON.stringify(exp)\`.
   - On the **first divergence**, immediately \`throw new Error(...)\` reporting \`label\`, \`initArgs\`, the exact prefix of \`ops\` executed up to the failing step, \`expected\` (from \`NaiveOracle\`), and \`actual\` (from \`Impl\`).
3. **\`function runWitness(Impl)\` (Two-Phase Grey-Box Execution)**:
   - **Phase A — 5 White-Box Branch-Targeted Sequences**: Inspect \`CandidateImpl\`'s internal branches, lazy-deletion heaps/generations, buffer wrap or compaction thresholds, partial-fill/revoke/flush interactions, cache invalidations, and tie-break paths. Construct **5 concrete multi-step \`ops\` arrays** specifically targeting those internal branches and verify each via \`checkSequence(Impl, "targeted-" + i, initArgs, ops)\`.
   - **Phase B — 120 Seeded PRNG Sequences**: Using \`xorshift32\` (\`let x = 0x9e3779b9; const rnd = (n) => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) % n; };\`), generate **120 randomized valid \`ops\` sequences** (18–30 steps over compact domain bounds) and verify each via \`checkSequence(Impl, "fuzz-" + t, initArgs, ops)\`.
   - If all 5 targeted and 120 random sequences agree with \`NaiveOracle\`, return normally without throwing.
4. Do not define \`class ${task.className}\` or use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`class NaiveOracle\` and \`function runWitness(Impl)\`.`,
      },
    ];
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export function buildRepairMessages(task, witnessError) {
  return [
    { role: 'system', content: REPAIR_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `A verification witness executed against the candidate implementation of \`${task.className}\` and threw the divergence failure below. Repair \`class ${task.className}\`.

## Specification
${task.spec}

## Current Candidate Implementation
\`\`\`js
${task.candidateCode}
\`\`\`

## Concrete Failing Trace & Observed Divergence
\`\`\`
${String(witnessError ?? '').slice(0, 1800)}
\`\`\`

## Repair Instructions
1. Trace the reported operation sequence carefully against the Specification. Fix the defect in \`class ${task.className}\` so it satisfies every clause of the Specification (if the witness itself asserted an erroneous expected value on an already-valid behavior, keep \`class ${task.className}\` strictly faithful to the Specification).
2. **Preserve the required asymptotic time complexity and optimized data structure** — do NOT replace \`class ${task.className}\` with a brute-force linear scan, because your submission is graded on both 200 functional traces and a \`<= 160ms\` large-N performance benchmark.
3. Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`class ${task.className}\` (and any private helpers it needs), with no \`import\`/\`require\` and no prose outside the fence.`,
    },
  ];
}
