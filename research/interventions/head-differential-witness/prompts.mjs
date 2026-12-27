// Prompt builders for head-differential-witness:
// Equal-visibility brownfield v1_HEAD -> v2 decoupled finish-gate prompts.

export function buildCall1V2BuildPrompt(task) {
  return [
    `You are implementing a backward-compatible brownfield v2 feature extension on an existing JavaScript module.`,
    ``,
    `### Pre-Edit Baseline Module (\`v1_HEAD\` from \`git show HEAD\`)`,
    '```js',
    task.v1HeadCode.trim(),
    '```',
    ``,
    `### v2 Feature Ticket`,
    task.v2Ticket.trim(),
    ``,
    `### Implementation Requirements`,
    `- Return the complete updated standalone JavaScript module defining \`function ${task.fnName}(input)\` (plus any helper functions you need).`,
    `- Preserve 100% backward compatibility with \`v1_HEAD\` across all legacy \`v1\` inputs, edge conventions, tie-breakers, rounding, pass-through fields, and error/status records whenever \`v2\`-specific behavior does not override them.`,
    `- Do NOT use \`import\`, \`require\`, or external packages.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ].join('\n');
}

export function buildCall2HeadGatePrompt(task, v2CandidateCode, arm) {
  const commonFooter = [
    `- Do NOT redefine \`${task.fnName}\`; test only the function arguments passed into your harness.`,
    `- A global helper \`deepEqual(a, b)\` (exact recursive structural equality) is pre-loaded in the VM sandbox.`,
    `- Do NOT use \`import\`, \`require\`, \`process\`, or external packages. Keep runtime well under 300ms.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ].join('\n');

  if (arm === 'v2-unit-gate') {
    return [
      `You are writing an executable post-build unit verification gate \`function verifyV2(v2Impl)\` for a brownfield v2 module update.`,
      ``,
      `### v2 Feature Ticket`,
      task.v2Ticket.trim(),
      ``,
      `### Candidate v2 Implementation Under Test`,
      '```js',
      v2CandidateCode.trim(),
      '```',
      ``,
      `### Verification Gate Instructions`,
      `Write \`function verifyV2(v2Impl)\` that runs thorough unit test assertions covering the v2 feature ticket and backward-compatible legacy scenarios.`,
      `- Use \`deepEqual(actual, expected)\` and \`throw new Error(...)\` including the failing input, expected value, and actual value if any check fails.`,
      commonFooter,
    ].join('\n');
  }

  if (arm === 'static-diff-preservation-gate') {
    return [
      `You are writing an executable static-diff regression + v2 feature verification gate \`function verifyStatic(v2Impl)\` by comparing \`v1_HEAD\` against the candidate \`v2\` build.`,
      ``,
      `### Pre-Edit Baseline Module (\`v1_HEAD\` from \`git show HEAD\`)`,
      '```js',
      task.v1HeadCode.trim(),
      '```',
      ``,
      `### v2 Feature Ticket`,
      task.v2Ticket.trim(),
      ``,
      `### Candidate v2 Implementation Under Test`,
      '```js',
      v2CandidateCode.trim(),
      '```',
      ``,
      `### Static-Diff Regression Gate Instructions`,
      `Carefully diff \`v1_HEAD\` line-by-line against the candidate \`v2\` implementation to spot any subtle legacy behaviors that may have been altered during refactoring (edge values, rounding, tie-breaks, metadata passthrough, special sentinels, or validation rules), as well as any \`v2\` feature bugs.`,
      `Write \`function verifyStatic(v2Impl)\` containing **12 concrete assertions**:`,
      `1. **7 legacy \`v1_HEAD\` preservation assertions** with exact expected outputs derived from \`v1_HEAD\`,`,
      `2. **5 \`v2\` feature assertions** testing the new \`v2\` ticket requirements and legacy+v2 interactions.`,
      `- Note: \`verifyStatic\` receives ONLY \`v2Impl\` (1 argument). Use \`deepEqual(actual, expected)\` and \`throw new Error(...)\` reporting the input, expected output, and actual output on mismatch.`,
      commonFooter,
    ].join('\n');
  }

  if (arm === 'chianti-head-differential-gate') {
    return [
      `You are writing a scope-partitioned live \`git HEAD\` differential regression fuzzer \`function verifyDifferential(v1Head, v2Impl)\`.`,
      `The host sandbox compiles BOTH the original pre-edit \`v1_HEAD\` function (\`v1Head\`) AND the candidate build (\`v2Impl\`) and passes both live functions to \`verifyDifferential(v1Head, v2Impl)\`!`,
      ``,
      `### Pre-Edit Baseline Module (\`v1_HEAD\` from \`git show HEAD\`)`,
      '```js',
      task.v1HeadCode.trim(),
      '```',
      ``,
      `### v2 Feature Ticket`,
      task.v2Ticket.trim(),
      ``,
      `### Candidate v2 Implementation Under Test`,
      '```js',
      v2CandidateCode.trim(),
      '```',
      ``,
      `### Chianti Scope-Partitioned Differential Witness Instructions`,
      `Write \`function verifyDifferential(v1Head, v2Impl)\` with TWO strictly separated parts:`,
      `1. **Part A — 120-Input Seeded Legacy-Domain Live Differential Fuzzer (ZERO hand-computed legacy expectations!):**`,
      `   - Use a deterministic seeded PRNG (e.g. \`let s = 123456789; const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);\`) to generate **120 diverse legacy \`v1\`-compatible inputs \`x\`** where new \`v2\`-only triggers/fields are omitted or inactive so \`v2Impl(x)\` MUST match \`v1Head(x)\` 100% identically.`,
      `   - Deliberately sample \`v1_HEAD\`'s tricky boundary values inside your generator: \`0\` vs missing/null, ties, duplicate IDs, special characters/quotes/casing, extra unknown metadata properties on input objects, boundary thresholds, and invalid/error records.`,
      `   - For every generated legacy input \`x\`, compute \`const exp = v1Head(x); const act = v2Impl(x);\` and if \`!deepEqual(act, exp)\`, immediately \`throw new Error('LEGACY_HEAD_DIFF input=' + JSON.stringify(x) + ' v1Head=' + JSON.stringify(exp) + ' v2Actual=' + JSON.stringify(act))\`.`,
      `2. **Part B — Targeted \`v2\`-Delta Feature Assertions (5 concrete checks):**`,
      `   - Test 5 inputs where the new \`v2\` feature IS active (including mixed legacy + \`v2\` interaction cases), checking \`v2Impl(x)\` against the \`v2\` ticket rules with \`deepEqual\` and throwing \`new Error('V2_FEATURE_FAIL ...')\` on mismatch.`,
      commonFooter,
    ].join('\n');
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export function buildCall3HeadRepairPrompt(task, v2CandidateCode, harnessCode, gateError) {
  return [
    `Your candidate \`v2\` module failed the post-build verification gate in \`node:vm\`.`,
    ``,
    `### Pre-Edit Baseline Module (\`v1_HEAD\` from \`git show HEAD\`)`,
    '```js',
    task.v1HeadCode.trim(),
    '```',
    ``,
    `### v2 Feature Ticket`,
    task.v2Ticket.trim(),
    ``,
    `### Previous Candidate \`v2\` Module`,
    '```js',
    v2CandidateCode.trim(),
    '```',
    ``,
    `### Verification Harness That Threw`,
    '```js',
    harnessCode.trim(),
    '```',
    ``,
    `### Failure Thrown in \`node:vm\``,
    '```',
    gateError,
    '```',
    ``,
    `### Repair Instructions`,
    `- Inspect the failure against BOTH \`v1_HEAD\` (for legacy backward-compatibility semantics) and the \`v2\` feature ticket (for new \`v2\` semantics).`,
    `- Fix every genuine legacy regression (any unintended deviation from \`v1_HEAD\` on \`v1\`-compatible inputs) and every genuine \`v2\` feature bug.`,
    `- Caution: if a hand-computed expected value in the verification harness itself contradicts \`v1_HEAD\` or the \`v2\` ticket, obey \`v1_HEAD\` + the \`v2\` ticket rather than corrupting the module.`,
    `- Return the complete repaired standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ].join('\n');
}
