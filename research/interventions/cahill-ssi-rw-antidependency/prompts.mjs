export const ARMS = [
  'direct',
  'serializable-isolation-advice',
  'kung-cahill-rw-ssi-validator',
];

const ADVICE_BLOCK = `### Engineering Reminder
Ensure concurrent transactions operating on snapshots preserve all domain invariants without write-skew, phantom double-bookings, or lost updates, while allowing independent non-conflicting transactions to commit concurrently.`;

const CAHILL_BLOCK = `### Kung-Robinson (1981) & Cahill (2008) Read-Set / Predicate-Scan rw-Antidependency Protocol
Implement strict Serializable Snapshot Isolation using fine-grained \`rw\` + \`ww\` optimistic validation (never use a global version lock or coarse per-tenant/per-table lock):
1. **Committed MVCC Base State:** Maintain \`globalCommitSeq = 0\`, \`committedRecords = new Map()\` (deep-cloning stored objects), and \`committedKeyVersion = new Map()\` mapping each mutated/deleted canonical key to the \`commitSeq\` that last wrote it.
2. **Per-Transaction State at \`begin()\`:** Capture \`startCommitSeq = globalCommitSeq\` and an immutable \`startSnapshot\` Map cloned from \`committedRecords\`, plus:
   - \`writeOverlay = new Map()\` (\`key -> clonedRecord\` or a \`TOMBSTONE\` sentinel for deletes). Helper \`effectiveMap(tx)\` overlays \`tx.writeOverlay\` onto \`tx.startSnapshot\` so all reads and queries inside \`tx\` see \`tx\`'s own uncommitted writes.
   - \`readSet = new Set()\`: on EVERY point lookup (\`get*(tx, ...)\`), add the canonical key \`k\` to \`tx.readSet\` (**even when the key is currently absent / returns \`null\`**).
   - \`predicateScans = []\`: on EVERY range, filter, list, or graph-traversal query executed by \`tx\`, define a pure base evaluator \`evalOnMap = (baseMap) => JSON.stringify(runQuery(baseMap))\`, record \`tx.predicateScans.push({ evalOnMap, snapshotDigest: evalOnMap(tx.startSnapshot) })\` (computing \`snapshotDigest\` on \`tx.startSnapshot\` so \`tx\`'s own \`writeOverlay\` never self-conflicts!), and return \`runQuery(effectiveMap(tx))\` to the caller.
3. **Commit Validation (\`commit(tx)\`):**
   - Check \`rw\` and \`ww\` key dependencies: if ANY key \`k\` in \`tx.readSet\` or \`tx.writeOverlay.keys()\` has \`(committedKeyVersion.get(k) ?? 0) > tx.startCommitSeq\`, mark \`tx\` ended and return \`{ committed: false, conflict: true }\` with zero mutation to \`committedRecords\`.
   - Check phantom \`rw\` predicate dependencies: if ANY \`{ evalOnMap, snapshotDigest }\` in \`tx.predicateScans\` has \`evalOnMap(committedRecords) !== snapshotDigest\`, mark \`tx\` ended and return \`{ committed: false, conflict: true }\`.
   - Otherwise increment \`globalCommitSeq\`, apply \`tx.writeOverlay\` atomically to \`committedRecords\`, and set \`committedKeyVersion.set(k, globalCommitSeq)\` **ONLY** for keys in \`tx.writeOverlay.keys()\` so concurrent transactions with disjoint read/predicate/write footprints both commit.`;

export function buildSsiPrompt(task, arm) {
  let guidance = '';
  if (arm === 'serializable-isolation-advice') {
    guidance = `\n\n${ADVICE_BLOCK}`;
  } else if (arm === 'kung-cahill-rw-ssi-validator') {
    guidance = `\n\n${CAHILL_BLOCK}`;
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `Implement the JavaScript transactional MVCC store specified below.

### Specification
${task.spec}${guidance}

### Output Contract
Return ONLY one fenced \`\`\`js ... \`\`\` code block defining \`${task.entryFn}\` (and any private helper functions). Do not import external packages and do not include prose outside the code fence.`;
}
