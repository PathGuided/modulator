// Prompt builders for mvcc-snapshot-visibility-vacuum (Study AV-2).
// Arm 1: direct (primary[0]) — task specification only.
// Arm 2: mvcc-snapshot-isolation-advice — matched-attention salience prose reminder.
// Arm 3: pg-tuple-visibility-horizon (primary[1]) — PostgreSQL HeapTupleSatisfiesMVCC
//        ({ xmin, cmin, xmax, cmax } + activeSet snapshot + symmetric conflictsWithSnap + OldestXmin VACUUM).

const ADVICE_BLOCK = `### MVCC Isolation & Garbage Collection Guidance
Evaluate tuple creation and deletion transaction statuses against the reader's active-transaction snapshot, reject concurrent uncommitted or post-snapshot committed write conflicts while ignoring aborted writers, isolate single-statement bulk updates from re-reading their own writes, and retain versions needed by any running transaction or open read snapshot during garbage collection.`;

const PG_MVCC_BLOCK = `### PostgreSQL MVCC Tuple Visibility & OldestXmin Horizon Invariant (System R / PostgreSQL \`tqual.c\`)
Store each key's version chain as tuples \`{ xmin, cmin, xmax: 0, cmax: 0, value }\` (never append separate delete-tombstone tuples; deleting simply sets \`xmax = txId, cmax = cid\` on the visible tuple!) and track \`txStatus\` (\`RUNNING\` | \`COMMITTED\` | \`ABORTED\`):
1. **Snapshot Capture**: on \`begin()\` (or \`openSnapshot\` with \`selfXid = 0\`), capture \`{ selfXid, xmaxCeiling: nextXid, activeSet, xminHorizon }\` where \`activeSet\` holds all currently \`RUNNING\` xids except \`selfXid\`, and \`xminHorizon = min(all RUNNING xids including selfXid, nextXid)\`. Define \`xidInSnap(xid, snap)\` as \`status(xid) === COMMITTED && xid < snap.xmaxCeiling && !snap.activeSet.has(xid)\`.
2. **Tuple Visibility \`isVisible(v, snap, stmtCid)\`**: if \`v.xmin === snap.selfXid && snap.selfXid !== 0\`, require \`status(v.xmin) !== ABORTED && v.cmin < stmtCid && (v.xmax === 0 || v.xmax !== snap.selfXid || v.cmax >= stmtCid)\`. Else require \`xidInSnap(v.xmin, snap)\` AND \`(v.xmax === 0 || status(v.xmax) === ABORTED || (v.xmax === snap.selfXid && snap.selfXid !== 0 ? v.cmax >= stmtCid : !xidInSnap(v.xmax, snap)))\`. Increment \`tx.cid\` once per write, delete, or bulk-update statement so \`v.cmin < stmtCid\` blocks Halloween self-reads!
3. **Symmetric Eager First-Committer-Wins**: clear \`v.xmax = 0, v.cmax = 0\` on any tuple whose \`status(v.xmax) === ABORTED\`. Define \`conflicts(xid, tx)\` as \`xid !== 0 && xid !== tx.xid && (status(xid) === RUNNING || (status(xid) === COMMITTED && !xidInSnap(xid, tx.snap)))\`. Reject write/delete (\`false\`) if any non-aborted tuple on the key has \`conflicts(v.xmin, tx) || conflicts(v.xmax, tx)\`.
4. **Global \`OldestXmin\` \`VACUUM\`**: compute \`horizon = min(all RUNNING tx.xid, all RUNNING tx.snap.xminHorizon, all OPEN readSnap.xminHorizon, nextXid)\` and reclaim \`v\` iff \`status(v.xmin) === ABORTED\` or \`(v.xmax !== 0 && status(v.xmax) === COMMITTED && v.xmax < horizon)\` (deleting empty chains).`;

export function buildMvccPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'mvcc-snapshot-isolation-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'pg-tuple-visibility-horizon') {
    return `${task.spec}\n\n${PG_MVCC_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
