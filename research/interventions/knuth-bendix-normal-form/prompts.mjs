// Three single-call prompt arms for knuth-bendix-normal-form.
// Tests Donald E. Knuth & Peter B. Bendix (1970) Confluent & Terminating Bottom-Up
// Normal-Form Term Rewriting (a ==_E b <=> nf(a) = nf(b)) against unguided direct
// synthesis and matched-attention equivalence edge-case advice.

export function buildKnuthBendixPrompt(task, arm) {
  const footer = [
    `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining \`class ${task.className}\` and any helper functions it calls.`,
    'Do not include usage examples or prose outside the fenced JavaScript block.',
  ].join('\n');

  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }

  if (arm === 'equivalence-edge-case-advice') {
    return [
      task.spec,
      'Equivalence & canonicalization reminder: Handle nested associativity, operand ordering, duplicate/redundant terms, identity/empty elements, and operator inversions carefully so semantically equivalent inputs always produce identical canonical keys.',
      footer,
    ].join('\n\n');
  }

  if (arm === 'knuth-bendix-bottom-up-nf') {
    return [
      task.spec,
      [
        'Implement the canonicalizer concisely using the Knuth–Bendix (1970) Confluent Bottom-Up Fixed-Point Normal-Form Architecture:',
        '1. **Never Compare Raw Inputs Pairwise — Build ONE `toNormalForm(node)` Reducer**: Parse/convert the input into an internal algebraic representation and normalize **strictly bottom-up (post-order: normalize all children to normal form first)** so child simplifications immediately unlock parent identity, annihilator, cancellation, and absorption rules.',
        '2. **Orientation & Algebraic Elimination Rules**: Push involutions/negations inward to leaves (e.g., De Morgan / double-negation / sign distribution), orient directional comparisons to a single canonical direction (`b > a` -> `a < b`), flatten nested associative variadic operators (`AND`/`OR`/`+`/`*`/concatenation), and eliminate zero/empty/identity/annihilator/duplicate/absorbed terms.',
        '3. **Total Lexicographic Canonical Sorting + Local Fixed-Point Collapse**: Sort all commutative children/entries deterministically by their serialized normal-form string (`a < b ? -1 : a > b ? 1 : 0`), then re-apply adjacent duplicate/complement/interval/monomial merging until the node reaches a fixed point.',
        '4. **Canonical Key Delegation**: Define `canonicalKey(x) = serializeNormalForm(toNormalForm(x))`, `areEquivalent(a, b) = this.canonicalKey(a) === this.canonicalKey(b)`, and `deduplicate(list)` by keeping the first item seen for each `this.canonicalKey(item)` in a `Set`.',
      ].join('\n'),
      footer,
    ].join('\n\n');
  }

  throw new Error(`Unknown knuth-bendix-normal-form arm: ${arm}`);
}
