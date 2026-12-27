// Prompt builders for petri-place-invariants:
// - direct: unguided domain specification
// - workflow-consistency-advice: matched-attention prose consistency reminder (primary[0])
// - petri-incidence-firing: Petri Net Pre-Set/Post-Set Atomic Firing & Linear P-Invariant Architecture (primary[1])

export function buildWorkflowPrompt(task, arm) {
  const header = [
    `Implement \`function ${task.fnName}(input)\` in standalone JavaScript satisfying every rule of the workflow specification below.`,
    ``,
    `### Workflow Specification`,
    task.spec.trim(),
  ];

  const footer = [
    `### Output Contract`,
    `- Return the complete standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
    `- Do NOT use external packages or \`import\`/\`require\`.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ];

  if (arm === 'direct') {
    return [...header, '', ...footer].join('\n');
  }

  if (arm === 'workflow-consistency-advice') {
    const advice = [
      `### Engineering Consistency Reminder`,
      `- Maintain strict resource, token, and item count consistency across every state transition, multi-line or multi-resource request, partial split or cancellation, failed operation, retry, and expired lease.`,
      `- Ensure counts never go negative, never leak when a multi-part request fails midway, and never double-release when tardy or duplicate operations arrive after expiration or cancellation.`,
    ];
    return [...header, '', ...advice, '', ...footer].join('\n');
  }

  if (arm === 'petri-incidence-firing') {
    const petriRule = [
      `### Petri Net Atomic Incidence Firing & P-Invariant Architecture`,
      `Structure your engine strictly as a Coloured Petri Net (Petri 1962; Murata 1989):`,
      `1. **Non-Negative Place Marking Vector (\`M\`)**: Store every conserved discrete pool in a single mutable integer marking object \`const M = { ... }\` (every place integer \`>= 0\`), track external supply additions in \`let supply = ...\`, and store active lease/order/group lineage records (\`{ token, active, held: { ... } }\`) in \`Map\`s. Project the final \`state\` report directly from \`M\`.`,
      `2. **Single Atomic Pre-Set / Post-Set Firing Kernel (\`fire(consume, produce)\`)**:`,
      `   - Before checking enabling guards on any multi-item or multi-stage request, **aggregate total demand per place** into a plain map \`consume = { [place]: totalNeeded }\` (so duplicate keys/lines in the same request sum together before comparing against \`M[place]\`).`,
      `   - Verify **ALL** Pre-Set enabling inequalities (\`M[place] >= needed\` for every place in \`consume\`) plus all ID/epoch/conflict preconditions **BEFORE mutating any place in \`M\` or any lineage record** (zero partial-grab siphon leaks on rejected transitions!).`,
      `   - Apply \`M[p] -= consume[p]\` and \`M[p] += produce[p]\` atomically together with flipping/updating the lineage record (\`active = false\` or incrementing \`token\`) so tardy or duplicate callbacks cannot re-fire an already-reaped or closed transition.`,
      `3. **Closed Linear P-Invariant Verification**: Identify each conserved resource family's linear/weighted place invariant (\`sum_p w_p * M[p] === expectedSupply\`, where bulk containers carry weight \`w_bulk = unitsPerContainer\` and individual units carry weight \`1\`) and keep it invariant across every transition.`,
    ];
    return [...header, '', ...petriRule, '', ...footer].join('\n');
  }

  throw new Error(`Unknown arm: ${arm}`);
}
