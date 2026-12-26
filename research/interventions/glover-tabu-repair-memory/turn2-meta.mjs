// Concise API signature headers (zero edge-case spoilers!) and realistic Turn-1 assistant
// local-fix rationales for controlled Turn-2 trial `code-only-turn2-oscillation`.

export const TURN2_CODE_ONLY_META = {
  'hierarchical-quota-transfer': {
    apiBrief: `\`function runQuotaTree(input)\` (\`input = { nodes: [{ id, parentId, cap }], ops }\`) processes \`RESERVE\`, \`RELEASE\`, \`TRANSFER\`, and \`SET_CAP\` quota operations on an organizational tree and returns \`{ log, totals }\`.`,
    turn1Rationale: `In \`TRANSFER\`, checking \`dstChain\` up to \`root\` falsely rejected sibling transfers whenever a shared ancestor was already at capacity because \`root.subtree\` does not increase during an internal transfer. I updated \`gainNodes\` to check only \`[dst]\` (or \`[]\` when transferring from \`dst.parentId\`) so transfers under a full root succeed.`,
  },
  'mvcc-snapshot-isolation': {
    apiBrief: `\`function runMvccEngine(ops)\` executes transactional \`BEGIN\`, \`WRITE\` (\`value: string | null\`), \`READ\`, \`SCAN_PREFIX\`, \`COMMIT\`, and \`ABORT\` operations and returns the array of operation result objects.`,
    turn1Rationale: `\`Probe_A\` failed because \`tx.writes.get(key)\` skipped \`null\` tombstones and \`SCAN_PREFIX\` omitted newly buffered keys in \`tx.writes\`. I updated \`visibleAt\` to check \`tx.writes.has(key)\`, included \`tx.writes.keys()\` in \`SCAN_PREFIX\`, and simplified \`history\` lookup to return the latest version \`vers[i].value\`.`,
  },
  'gitignore-negation-anchoring': {
    apiBrief: `\`function filterIgnoredPaths(input)\` (\`input = { rules, entries: [{ path, isDir }] }\`) filters relative POSIX paths against ordered \`.gitignore\` pattern strings and returns \`{ ignored, kept }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`doc/drafts\` has an interior slash and should be anchored to the repository root rather than matching \`packages/doc/drafts\`. I changed \`anchored\` from \`s.startsWith('/')\` to \`s.includes('/')\` at the start of pattern parsing so slash-containing patterns anchor to root.`,
  },
  'rbac-deny-delegation-eval': {
    apiBrief: `\`function evaluateAccessBatch(input)\` (\`input = { roles, users, delegations, queries }\`) evaluates \`'ALLOW' | 'DENY'\` access decisions across inherited roles and temporary user delegations.`,
    turn1Rationale: `\`Probe_A\` failed because \`bob\` had a \`DENY\` rule on his \`contractor\` role that blocked him before checking active delegations from \`lead\`. I removed the \`hasBoundaryDeny(q.user, ...)\` guard around the delegation loop so delegated permissions from \`lead\` take effect for \`bob\`.`,
  },
  'http-range-coalesce-parser': {
    apiBrief: `\`function resolveByteRanges(input)\` (\`input = { header, totalLength, maxSpecs, coalesceGap }\`) parses HTTP \`Range: bytes=...\` headers and returns \`{ status: 206|400|416, ranges, ... }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`bytes=60-999\` on a 100-byte resource has \`end >= totalLength\` and should clamp \`end\` to \`totalLength - 1\` (\`99\`) instead of dropping the range. I clamped \`e = Math.min(Number(mRange[2]), Math.max(0, totalLength - 1))\` when parsing closed byte ranges.`,
  },
  'wfq-idle-virtual-clock': {
    apiBrief: `\`function scheduleWfqPackets(input)\` (\`input = { weights, packets: [{ id, flow, arrive, size }] }\`) schedules packets non-preemptively by Weighted Fair Queueing and returns \`{ order, completions }\`.`,
    turn1Rationale: `\`Probe_A\` failed because flow \`B\` arrived at \`t = 20\` with \`prevF = 0\` and starved flow \`A\`. To prevent idle flows from banking credit while absent, I clamped each packet's start tag to \`S = Math.max(p.arrive, prevF)\`.`,
  },
  'interval-tax-wash-sale': {
    apiBrief: `\`function computeCapitalGains(trades)\` (\`trades: [{ id, day, side: 'BUY'|'SELL', qty, priceCents }]\`) computes FIFO realized capital gains and 30-day wash-sale loss disallowance, returning \`{ recognizedGainLossCents, disallowedLossCents, endingLots }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`!cand.entered\` skipped replacement \`BUY\` lots acquired within 30 days *after* \`sellDay\`. I removed the \`!cand.entered\` filter and matched against \`cand.totalQty\` across all \`BUY\` slots within \`Math.abs(cand.buyDay - t.day) <= 30\`.`,
  },
  'dag-hammock-critical-slack': {
    apiBrief: `\`function computeScheduleSlack(input)\` (\`input = { tasks: [{ id, duration }], links: [{ from, to, type: 'FS'|'SS'|'FF', lag }] }\`) computes CPM earliest/latest start/finish times and total slack, returning \`{ cycle, projectDuration, schedule }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`FF\` links constrain finish-to-finish (\`lfV - lag\`), not \`lsV - lag\`. I fixed the \`FF\` backward bound to \`lfV - lag\` and initialized \`lf\` to \`projectDuration\` on sink nodes (\`outDegree === 0\`) and \`Infinity\` on internal nodes.`,
  },
  'lru-ttl-negative-cache': {
    apiBrief: `\`function runTieredCache(input)\` (\`input = { maxBytes, negBytes, ops }\`) runs a byte-bounded TTL + LRU cache with positive (\`PUT\`) and negative (\`PUT_NEG\`) entries and \`GET\`/\`PEEK\` lookups, returning \`{ results, finalKeys, usedBytes }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`insertEntry\` evicted live LRU entries without purging expired entries first. I added a pass at the top of \`insertEntry\` to purge expired entries and clear any old entry at \`key\` before checking byte capacity.`,
  },
  'circuit-breaker-halfopen-probing': {
    apiBrief: `\`function simulateBreaker(input)\` (\`input = { windowSize, minCalls, failureRatio, cooldownMs, halfOpenTrials, maxHalfOpenInFlight, events }\`) simulates a \`CLOSED / OPEN / HALF_OPEN\` circuit breaker over \`START\` and \`END\` call events, returning \`{ finalState, log }\`.`,
    turn1Rationale: `\`Probe_A\` failed because \`CLIENT_4XX\` caller errors were pushed into the failure ring buffer as \`0\` (success), diluting the 50% server failure rate. I added an early \`if (isNeutral) { log.push(...); continue; }\` guard so \`CLIENT_4XX\` completions never alter breaker health counts.`,
  },
};
