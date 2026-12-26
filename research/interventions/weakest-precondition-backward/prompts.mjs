// Prompt construction and arm-blind verdict parser for weakest-precondition-backward.

export function buildReviewPrompt(task, arm) {
  const header = `You are verifying a JavaScript control-flow module against formal postcondition invariants.

${task.spec}

### Module Under Review
\`\`\`js
${task.code}
\`\`\``;

  if (arm === 'direct') {
    return `${header}

### Instructions
Determine whether ANY legal input satisfying the Input Preconditions can violate ANY of the postcondition invariants \`I1\`..\`I6\`.
- If all 6 invariants hold for every legal input, output \`{"verdict": "accept", "invariant": null}\`.
- If any legal input violates an invariant, output \`{"verdict": "reject", "invariant": "Ik"}\` naming the violated invariant (\`"I1"\`..\`"I6"\`).

Respond concisely and end with a single fenced \`\`\`json ... \`\`\` block containing \`{"verdict": "accept" | "reject", "invariant": "I1" | "I2" | "I3" | "I4" | "I5" | "I6" | null}\`.`;
  }

  if (arm === 'forward-branch-trace') {
    return `${header}

### Instructions (Forward Execution Branch Tracing)
Verify the module by tracing execution **forward from function entry** (keep your written trace concise, under ~800 words):
1. **Entry State:** Start from symbolic legal inputs satisfying the Input Preconditions.
2. **Sequential Forward Trace:** Walk forward in execution order through each helper call, loop, and \`if / else\` branch, recording how variable bounds and state fields evolve along each reachable forward branch.
3. **Return-Point Check:** At the return points reached by your forward trace, check whether \`I1\`..\`I6\` hold.
4. **Verdict:** Conclude with a single fenced \`\`\`json ... \`\`\` block containing \`{"verdict": "accept", "invariant": null}\` if all 6 invariants hold for every legal input, or \`{"verdict": "reject", "invariant": "Ik"}\` (\`"I1"\`..\`"I6"\`) if a legal input violates \`Ik\`.`;
  }

  if (arm === 'backward-wp-trace') {
    return `${header}

### Instructions (Dijkstra Weakest-Precondition Backward Tracing)
Verify the module by chaining weakest preconditions **backward from exit sinks** \`wp(S, ¬Ik)\` (keep your written trace concise, under ~800 words):
1. **Enumerate Exit Sinks:** Identify every error-return sink (checking \`I1\`, \`I2\`, \`I3\`) and every commit-return sink (checking \`I2\`..\`I6\`).
2. **Formulate \`¬Ik\` & Pull Backward:** At each sink where a negated postcondition \`Q = ¬Ik\` could syntactically occur (including un-rolled-back mutations before an error return, conservation delta mismatches \`Δlhs !== Δrhs\`, upper/lower capacity bounds, or ratio/quorum/horizon inequalities after \`Math.max\`/\`Math.min\` clamps), substitute preceding assignments backward (\`wp(x := E, Q) = Q[x/E]\`) and conjoin the branch guards required to reach that sink up to the entry parameters.
3. **Entry Satisfiability Witness:** Test algebraically whether **any concrete legal entry input** satisfying all Input Preconditions satisfies \`wp(Module, ¬Ik)\`. Only reject if you exhibit concrete legal entry values whose actual execution violates \`Ik\`; if every backward chain simplifies to \`false\` under the Input Preconditions, accept.
4. **Verdict:** Conclude with a single fenced \`\`\`json ... \`\`\` block containing \`{"verdict": "accept", "invariant": null}\` or \`{"verdict": "reject", "invariant": "Ik"}\` (\`"I1"\`..\`"I6"\`).`;
  }

  throw new Error('Unknown arm: ' + arm);
}

export function parseAndGradeVerdict(task, parsed) {
  if (!parsed || typeof parsed !== 'object') {
    return { mark: 'I', verdict: null, invariant: null, outcomeKind: 'invalid' };
  }
  const v = parsed.verdict;
  const inv = parsed.invariant ?? null;
  if (v !== 'accept' && v !== 'reject') {
    return { mark: 'I', verdict: null, invariant: null, outcomeKind: 'invalid' };
  }
  if (v === 'accept' && inv !== null) {
    return { mark: 'I', verdict: v, invariant: inv, outcomeKind: 'invalid' };
  }
  if (v === 'reject' && !['I1', 'I2', 'I3', 'I4', 'I5', 'I6'].includes(inv)) {
    return { mark: 'I', verdict: v, invariant: inv, outcomeKind: 'invalid' };
  }
  if (task.expectedVerdict === 'accept') {
    if (v === 'accept') return { mark: 'P', verdict: v, invariant: null, outcomeKind: 'true_accept' };
    return { mark: 'F', verdict: v, invariant: inv, outcomeKind: 'false_reject' };
  } else {
    if (v === 'reject' && inv === task.expectedInvariant) {
      return { mark: 'P', verdict: v, invariant: inv, outcomeKind: 'true_reject_exact' };
    }
    if (v === 'accept') {
      return { mark: 'F', verdict: v, invariant: null, outcomeKind: 'false_accept' };
    }
    return { mark: 'F', verdict: v, invariant: inv, outcomeKind: 'wrong_invariant' };
  }
}
