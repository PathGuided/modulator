// Prompt templates for the 3 single-call finish-gate refusal arms of duhem-quine-finish-gate:
// 1. `standard-finish-refusal` (shipped Modulator finish refusal baseline)
// 2. `careful-spec-recheck-refusal` (primary[0] — length- and pre-code-scratchpad-matched active control)
// 3. `duhem-quine-symmetric-refusal` (primary[1] — zero-extra-call Duhem-Quine symmetric finish refusal)

const SUBMISSION_FOOTER = `Return the complete standalone \`submission.js\` file (defining top-level \`function solve(input)\` with all helper functions AND top-level \`function runTests(solve)\` with real non-vacuous assertions so \`runTests(solve)\` passes cleanly in \`node:vm\`) inside a single fenced \`\`\`js ... \`\`\` block.`;

export function buildFinishGatePrompt(task, arm) {
  const header = `Specification:
${task.spec}

Current submission (\`submission.js\`):
\`\`\`js
${task.submission}
\`\`\`

`;

  if (arm === 'standard-finish-refusal') {
    return (
      header +
      `Finish held — \`runTests(solve)\` failed with:\n\`${task.liveVmError}\`\n\nFix the implementation so all tests pass and satisfy the specification.\n\n${SUBMISSION_FOOTER}`
    );
  }

  if (arm === 'careful-spec-recheck-refusal') {
    return (
      header +
      `Finish held — \`runTests(solve)\` failed with:\n\`${task.liveVmError}\`\n\nBefore outputting code, write a brief (<=120 words) clause-by-clause check of the specification, tie-breakers, and boundary rules across all helpers, then update the submission so \`runTests(solve)\` passes cleanly and satisfies the specification.\n\n${SUBMISSION_FOOTER}`
    );
  }

  if (arm === 'duhem-quine-symmetric-refusal') {
    return (
      header +
      `Finish held — \`runTests(solve)\` threw:\n\`${task.liveVmError}\`\n\nUnder Duhem-Quine underdetermination, a failing self-test falsifies EITHER \`solve\` OR the hand-computed expected literal inside \`runTests\`. Before outputting code, write a brief (<=120 words) step-by-step trace of the failing test's input strictly from the specification prose alone to compute the true specification output \`E\`: if \`solve\`'s actual return value already equals \`E\`, DO NOT alter \`solve\`—fix only the mistaken expected literal in \`runTests\`; edit \`solve\` only if \`solve\`'s output truly differs from \`E\`.\n\n${SUBMISSION_FOOTER}`
    );
  }

  throw new Error(`Unknown arm: ${arm}`);
}
