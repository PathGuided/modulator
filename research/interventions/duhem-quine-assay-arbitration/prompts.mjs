// Prompt templates for the 3 arms of duhem-quine-assay-arbitration:
// 1. `standard-test-failure-repair` (1 call — standard agent tool_result repair loop)
// 2. `symmetric-duhem-warning` (1 call — primary[0] active warning control)
// 3. `blinded-pointwise-duhem-arbitrator` (up to 2 calls — primary[1] code- & assertion-blinded pointwise oracle + zero-token halt gate)

const STANDALONE_MODULE_RULE = `Return the complete standalone JavaScript file (defining top-level \`function solve(input)\` and all helper functions it calls, with no external imports) inside a single fenced \`\`\`js ... \`\`\` block.`;

function formatFailingTestBlock(task) {
  return `Failing unit test (\`${task.testTitle}\`):
\`\`\`js
const input = ${JSON.stringify(task.xStar, null, 2)};
assert.deepStrictEqual(solve(input), ${JSON.stringify(task.assertedT)});
// AssertionError: solve(input) returned ${JSON.stringify(task.actualA)}
\`\`\``;
}

export function buildSingleCallPrompt(task, arm) {
  const testBlock = formatFailingTestBlock(task);
  if (arm === 'standard-test-failure-repair') {
    return `Specification:
${task.spec}

Current implementation (\`solve.js\`):
\`\`\`js
${task.currentSolve}
\`\`\`

${testBlock}

Fix \`solve.js\` so that it satisfies the specification and resolves the failing unit test. ${STANDALONE_MODULE_RULE}`;
  }

  if (arm === 'symmetric-duhem-warning') {
    return `Specification:
${task.spec}

Current implementation (\`solve.js\`):
\`\`\`js
${task.currentSolve}
\`\`\`

${testBlock}

Duhem-Quine Verification Warning: An assertion failure \`solve(input) !== expected\` falsifies only the conjunction (implementation correct AND test expectation correct)—either \`solve.js\` OR the unit test's asserted expectation may be wrong. Carefully re-check \`input\` and every helper of \`solve.js\` against the specification: if \`solve.js\` violates the specification, fix it; if \`solve.js\` already conforms to the specification and the unit test expectation is mistaken, return \`solve.js\` with its behavior unchanged. ${STANDALONE_MODULE_RULE}`;
  }

  throw new Error(`Not a single-call arm: ${arm}`);
}

export function buildBlindedPointwiseOraclePrompt(task) {
  return `You are an independent specification trace oracle. You have NOT seen the candidate implementation or any unit test assertions.

Specification:
${task.spec}

Concrete input (\`input\`):
\`\`\`json
${JSON.stringify(task.xStar, null, 2)}
\`\`\`

Trace \`input\` step-by-step strictly according to every clause of the Specification above (computing exact intermediate state values at each step), and then output the exact required return value of \`solve(input)\` inside a fenced \`\`\`json\`\`\` block at the end of your response using schema:
\`\`\`json
{
  "expected": <exact return value of solve(input)>
}
\`\`\``;
}

export function buildVerifiedDiscrepancyRepairPrompt(task, verifiedExpected) {
  return `Specification:
${task.spec}

Current implementation (\`solve.js\`):
\`\`\`js
${task.currentSolve}
\`\`\`

Verified counterexample input (\`input\`):
\`\`\`json
${JSON.stringify(task.xStar, null, 2)}
\`\`\`

An independent blinded trace of the Specification confirmed a defect in \`solve.js\`:
- Specification-verified expected output: \`${JSON.stringify(verifiedExpected)}\`
- Actual output returned by \`solve(input)\`: \`${JSON.stringify(task.actualA)}\`

Locate and repair the defect in \`solve.js\` so it conforms to the entire Specification across all valid inputs without breaking existing working invariants. ${STANDALONE_MODULE_RULE}`;
}
