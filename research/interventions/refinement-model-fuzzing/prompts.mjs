// Prompt construction for refinement-model-fuzzing (only the runTests self-test protocol varies by arm).

const ARM_TEST_INSTRUCTIONS = {
  'unit-test-gate': `2. \`function runTests(Impl)\` that instantiates \`Impl\` and runs unit tests covering the public methods and standard edge cases, throwing an \`Error\` with diagnostic details if any assertion fails.`,

  'adversarial-hand-tests': `2. \`function runTests(Impl)\` containing **at least 12 hand-crafted adversarial multi-step edge-case tests** (each executing 6–10 sequential operations) specifically targeting boundary overlaps, tie-breakers, empty/singleton transitions, rejected/no-op calls that must leave state unchanged, repeated insert-update-delete cycles, and cross-method invariant interactions. Carefully hand-verify every expected return value against the specification, and throw an \`Error\` naming the test case, step, \`expected\`, and \`actual\` if any assertion fails.`,

  'naive-refinement-fuzz': `2. \`function runTests(Impl)\` using **Hoare/Lamport Brute-Force Refinement Differential Fuzzing**:
   - Inside \`runTests(Impl)\`, first write a concise 15–30 line unoptimized brute-force specification oracle \`class NaiveModel\` directly from the mathematical contract (using trivial flat arrays/maps and \`O(N)\` loops on small inputs—no complex trees or heaps so \`NaiveModel\` has zero indexing bugs).
   - Next, using a deterministic seeded PRNG (\`let s = 123456789 >>> 0; const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0);\`), run **150 random multi-step traces** (18–25 interleaved operations per trace on small domains/capacities so \`runTests\` finishes in \`<150ms\`) simultaneously against \`new Impl(...)\` and \`new NaiveModel(...)\`.
   - Compare every step's return value with \`Object.is(got, exp)\` and immediately \`throw new Error(...)\` reporting the trace number, the exact operation sequence up to failure, \`expected\` (\`NaiveModel\`), and \`actual\` (\`Impl\`) on the first divergence.`,
};

export function buildTurn1Prompt(task, arm) {
  const testRule = ARM_TEST_INSTRUCTIONS[arm];
  if (!testRule) throw new Error('Unknown arm: ' + arm);
  return `You are implementing a high-performance stateful JavaScript data structure.

### Specification
${task.spec}

### Deliverable & Finish-Gate Self-Test
Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no external imports, no prose outside the code fence) that defines:
1. \`class ${task.className}\` satisfying every functional rule and the asymptotic complexity requirement.
${testRule}

Our runtime finish gate will execute \`runTests(${task.className})\` in an isolated VM (\`500ms\` timeout) before accepting your submission.`;
}

export function buildTurn2RepairPrompt(task, arm, errorMessage) {
  return `The runtime finish gate executed \`runTests(${task.className})\` and caught an error:

\`\`\`
${errorMessage}
\`\`\`

Diagnose whether the defect is in \`class ${task.className}\` (or in an incorrect test assumption), fix it while preserving the asymptotic complexity requirement, and output ONLY the complete updated fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\` and \`function runTests(Impl)\` (no prose outside the code fence).`;
}
