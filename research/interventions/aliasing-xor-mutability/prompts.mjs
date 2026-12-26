// Prompt builders for the 3 single-call arms of aliasing-xor-mutability:
// 1. `direct` (unguided baseline)
// 2. `no-input-mutation-advice` (primary[0] — standard functional input-hygiene advice control)
// 3. `rust-three-boundary-ownership` (primary[1] — Matsakis & Klock 2014 Aliasing-XOR-Mutability boundary firewall)

const COMMON_FOOTER = `Requirements:
- Use only standard JavaScript built-ins (no external packages, no TypeScript type annotations).
- Preserve exact runtime types requested in the specification (\`Map\`, \`Set\`, \`Uint8Array\`, \`Int32Array\`, \`Float64Array\`, arrays, and plain objects).
- Define the exact requested \`class\` and public methods, and return ONLY a single fenced \`\`\`js ... \`\`\` block.`;

export function buildOwnershipPrompt(task, arm) {
  if (arm === 'direct') {
    return `${task.spec}\n\n${COMMON_FOOTER}`;
  }

  if (arm === 'no-input-mutation-advice') {
    return `${task.spec}

State Hygiene Guidance:
- Do not mutate caller input arguments and avoid unintended side effects when updating state.

${COMMON_FOOTER}`;
  }

  if (arm === 'rust-three-boundary-ownership') {
    return `${task.spec}

Rust Aliasing-XOR-Mutability Three-Boundary Ownership Rule:
- Enforce Rust's Aliasing-XOR-Mutability invariant (a mutable value owned inside the class must never share a reference across any external, cached, template, or historical boundary) using \`structuredClone\` across all three boundaries:
  1. Ingress boundary: \`structuredClone\` every caller-supplied object, \`Map\`, \`Set\`, or TypedArray container on entry before storing, indexing, or merging it.
  2. Egress boundary: \`structuredClone\` every stored record, memoized query-cache hit, derived/spawned record, or exported array right before returning it so caller post-read mutations cannot touch internal state or cached views.
  3. Checkpoint / History / Template / Fork boundary: \`structuredClone\` whenever deriving an instance from a template, saving a snapshot/undo/transaction frame, AND restoring/undoing/redoing/aborting/forking a frame so live in-place mutations never retroactively corrupt templates, sibling forks, or saved frames across repeated restores.

${COMMON_FOOTER}`;
  }

  throw new Error(`Unknown arm: ${arm}`);
}
