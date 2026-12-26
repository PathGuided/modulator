// Arm-specific Call-1 witness prompts and shared Call-2 repair prompt for clean-room-oracle-fuzz.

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
3. Each probe must instantiate \`new Impl(...)\`, call a concrete sequence of valid public methods, and \`throw new Error(...)\` (reporting the exact operation sequence, expected value, and actual value) **ONLY** if \`Impl\` violates an explicit requirement of the specification.
4. If the candidate satisfies every clause of the specification, \`runWitness(Impl)\` MUST complete normally without throwing so valid builds are not falsely rejected.
5. Do not define \`class ${task.className}\` or use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`function runWitness(Impl)\`.`,
      },
    ];
  }

  if (arm === 'blind-3probe-witness') {
    return [
      { role: 'system', content: WITNESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `You are operating as a Clean-Room Blind Witness (blinded to the builder's implementation body to prevent anchoring on its control flow). Write \`function runWitness(Impl)\` containing up to 3 deterministic executable probes derived strictly from the specification and public signature.

## Specification
${task.spec}

## Public API Surface (Implementation Blinded)
\`\`\`js
${task.publicSignature}
\`\`\`

## Instructions
1. From the specification and public API signature alone, design **up to 3 deterministic multi-step edge-case probes** (\`probe1(Impl)\`, \`probe2(Impl)\`, \`probe3(Impl)\`) called inside \`function runWitness(Impl)\`.
2. Each probe must instantiate \`new Impl(...)\` with valid arguments, run a concrete sequence of valid public method calls, carefully compute exact expected outputs from the specification, and \`throw new Error(...)\` (reporting the operation sequence, expected value, and actual value) **ONLY** if \`Impl\` violates the specification.
3. If \`Impl\` satisfies the specification, \`runWitness(Impl)\` MUST return normally without throwing.
4. Do not use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`function runWitness(Impl)\`.`,
      },
    ];
  }

  if (arm === 'clean-room-oracle-fuzz') {
    return [
      { role: 'system', content: WITNESS_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `You are operating as a Clean-Room Reference-Oracle Differential Witness (blinded to the builder's implementation body so you cannot mirror its structural assumptions). Write a tiny brute-force specification oracle and a 200-trace seeded differential fuzzer inside \`function runWitness(Impl)\`.

## Specification
${task.spec}

## Public API Surface (Implementation Blinded)
\`\`\`js
${task.publicSignature}
\`\`\`

## Instructions
1. Do **NOT** write hand-computed static example assertions. Instead, write:
   - **\`class NaiveOracle\`**: a tiny, dead-simple **15–35 line unoptimized brute-force reference oracle** implementing the exact public methods directly from the specification's mathematical rules using plain JS arrays/Maps/loops. Prioritize 100% semantic simplicity and spec fidelity over asymptotic speed (\`NaiveOracle\` only runs on tiny states!).
   - **\`function runWitness(Impl)\`**: a deterministic seeded PRNG fuzzer (\`let s = 0x9e3779b9; const rnd = (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % n);\`) executing **200 short random operation traces** (15–25 interleaved valid method calls per trace over small domain bounds such as sizes/capacities \`4..12\` and small keys/ranges/timestamps so collisions, drains, splits, rollbacks, and boundary ties occur frequently, finishing in <250ms total).
2. On every step of every trace, generate valid arguments obeying all specification preconditions, invoke the exact same method call on both \`const real = new Impl(...initArgs)\` and \`const ref = new NaiveOracle(...initArgs)\`, append the call to \`history\`, and compare outputs with \`!Object.is(got, exp)\`.
3. On the **first divergence**, immediately \`throw new Error(...)\` printing \`initArgs\`, the step-by-step \`history\` leading up to the failure, \`expected\` (\`NaiveOracle\`), and \`actual\` (\`Impl\`). If all 200 traces match, return normally without throwing.
4. Do not use \`import\`/\`require\`. Output ONLY one fenced \`\`\`js ... \`\`\` block defining \`class NaiveOracle\` and \`function runWitness(Impl)\`.`,
      },
    ];
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export function buildRepairMessages(task, witnessCode, witnessError) {
  return [
    { role: 'system', content: REPAIR_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `A verification witness executed against the candidate implementation of \`${task.className}\` and threw a counterexample failure. Repair \`class ${task.className}\`.

## Specification
${task.spec}

## Current Candidate Implementation
\`\`\`js
${task.candidateCode}
\`\`\`

## Witness Code That Triggered
\`\`\`js
${String(witnessCode ?? '').slice(0, 4500)}
\`\`\`

## Thrown Counterexample / Error
\`\`\`
${String(witnessError ?? '').slice(0, 1500)}
\`\`\`

## Repair Instructions
1. Check the thrown trace against the specification. Fix the bug in \`class ${task.className}\` so it satisfies every clause of the specification (if the witness itself had a false expectation on a valid behavior, keep \`class ${task.className}\` strictly faithful to the specification).
2. **Preserve the required asymptotic time complexity and optimized data structure** — do NOT replace \`class ${task.className}\` with a brute-force O(N) scan, as your class is graded on both exhaustive functional traces and a large-N performance gate.
3. Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`class ${task.className}\` (and any helper classes/functions it uses), with no \`import\`/\`require\` and no prose outside the fence.`,
    },
  ];
}
