// Prompt builders for the 3 single-call synthesis arms of helland-fencing-envelope:
// 1. `direct`: unguided baseline
// 2. `distributed-retry-advice` (primary[0]): standard distributed-systems reliability advice control
// 3. `helland-envelope-middleware` (primary[1]): Pat Helland (CIDR 2007) + Kleppmann (2016) 4-stage outer RPC envelope middleware

export function buildHellandPrompt(task, arm) {
  const footer = `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining \`class ${task.className}\` and all helper functions it calls.`;

  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }

  if (arm === 'distributed-retry-advice') {
    return `${task.spec}\n\nDistributed reliability reminder: Carefully handle duplicate idempotency keys across retries, payload conflicts, stale fencing epochs, all-or-nothing batch validation, outbox deduplication, detached snapshots, and retriable vs terminal errors consistently across all RPC methods.\n\n${footer}`;
  }

  if (arm === 'helland-envelope-middleware') {
    return `${task.spec}\n\nEnforce Pat Helland's Universal Outer-Envelope & Copy-on-Write RPC Middleware Architecture:
Do NOT duplicate delivery, replay, conflict, fencing, rollback, or sealing logic inside the 6 individual RPC methods—route EVERY mutation RPC \`methodName(env, req)\` through ONE shared private middleware \`this._executeRpc(methodName, env, touchedIds, req, handlerFn)\` executing in strict 4-stage order:
1. **Stage 1 — Transport-Independent Method+Payload Fingerprint & Idempotency Lookup FIRST (before ANY entity existence, suspension/freeze/lock, validation, or fencing-epoch check)**: Immediately serialize \`{ method: methodName, req }\` (EXCLUDING transport headers \`env.traceId\`, \`env.sentAtMs\`, and \`env.epoch\`, while INCLUDING \`methodName\`) into a recursive key-sorted canonical JSON string \`fp\`. Save \`const traceId = String(env.traceId)\` immediately so post-call caller mutations on \`env\`/\`req\` cannot affect anything. If \`this.sealed.has(env.idempotencyKey)\`, return \`{ status: "CONFLICT", code: "CONFLICT", seq: null, originalTraceId: traceId, replayed: false, views: null }\` when \`stored.fp !== fp\`, or return \`{ ...structuredClone(stored.receipt), replayed: true }\` immediately on match with zero state, \`fencingEpoch\`, \`seq\`, or outbox changes.
2. **Stage 2 — Multi-Entity Monotonic Fencing Gate SECOND**: Deduplicate \`touchedIds\`. Verify \`env.epoch >= (this.entities.get(id)?.fencingEpoch ?? 0)\` across **EVERY** touched entity before running \`handlerFn\`; if **any** touched entity has \`env.epoch < currentFencingEpoch\`, return \`{ status: "STALE_EPOCH", code: "STALE_EPOCH", seq: null, originalTraceId: traceId, replayed: false, views: null }\` without mutating any entity, \`fencingEpoch\`, \`seq\`, outbox, or \`this.sealed\`.
3. **Stage 3 — Copy-on-Write Transactional Handler THIRD (using built-in global \`structuredClone\`, NEVER \`JSON.parse(JSON.stringify(...))\` which destroys \`Map\` and \`Set\` instances!)**: Clone \`const working = structuredClone(this.entities)\` and run \`handlerFn(working, req)\` in the exact check order specified. Commit \`this.entities = working\`, set \`entity.fencingEpoch = env.epoch\` on all existing touched entities, and push the outbox event (with \`traceId\`) ONLY when \`status === "APPLIED"\` (discarding \`working\` completely on \`"TERMINAL_REJECT"\` or \`"TRANSIENT_RETRY"\`). Increment \`this.seq\` ONLY on \`"APPLIED"\` or \`"TERMINAL_REJECT"\`.
4. **Stage 4 — Selective Receipt Sealing & \`structuredClone\` Egress FOURTH**: Build \`views\` for every distinct touched entity ID from \`this.entities\`, construct \`receipt = { status, code, seq, originalTraceId: traceId, replayed: false, views }\`, store \`{ fp, receipt: structuredClone(receipt) }\` in \`this.sealed\` ONLY when \`status === "APPLIED" || status === "TERMINAL_REJECT"\`, and return \`structuredClone(receipt)\` (and \`structuredClone\` views and \`drainOutbox()\` arrays).\n\n${footer}`;
  }

  throw new Error(`Unknown arm: ${arm}`);
}
