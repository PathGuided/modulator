import { readFileSync } from 'node:fs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const VALID_CLAUSES = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];

export function readTrialJson(name, trialId = 'bmc-k3-stopping') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

// ---------------------------------------------------------------------------
// Domain 1: ring-buffer (processRingTelemetry)
// ---------------------------------------------------------------------------
const RING_BUFFER_SPEC = `Function signature: \`processRingTelemetry(config, ops)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`config\`: \`{ maxPackets, maxBytes }\` where \`maxPackets\` is an integer in \`1..32\` and \`maxBytes\` is an integer in \`1..10000\`.
- \`ops\`: array of \`0..40\` operation objects, each one of:
  - \`{ kind: "push", id: string, bytes: number }\` (\`id\`: unique lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`bytes\`: integer in \`1..10000\`)
  - \`{ kind: "pop_oldest" }\`
  - \`{ kind: "resize_limits", maxPackets: number, maxBytes: number }\` (\`maxPackets\` in \`1..32\`, \`maxBytes\` in \`1..10000\`)
  - \`{ kind: "peek_window", limit: number }\` (\`limit\` integer in \`0..32\`)

Behavioral contract clauses:
- **C1 (Dual capacity bounds & oversize drop)**: The buffer enforces both \`count <= maxPackets\` and \`usedBytes <= maxBytes\` in FIFO order (oldest first). On \`"push"\`, if \`bytes > maxBytes\`, reject immediately with \`{ status: "oversize_dropped", count, usedBytes }\` without evicting existing packets or incrementing \`evictedTotal\`.
- **C2 (FIFO eviction on \`"push"\` & removal on \`"pop_oldest"\`)**: On an admissible \`"push"\` (\`bytes <= maxBytes\`), repeatedly evict the oldest buffered packet (incrementing \`evictedTotal += 1\` per evicted packet) while \`count >= maxPackets\` or \`usedBytes + bytes > maxBytes\`, then append the new packet and emit \`{ status: "stored", count, usedBytes }\`. \`"pop_oldest"\` emits \`{ status: "empty", id: null, count: 0, usedBytes: 0 }\` when empty, or removes the oldest packet (without incrementing \`evictedTotal\`) and emits \`{ status: "popped", id, count, usedBytes }\`.
- **C3 (Dynamic \`"resize_limits"\` enforcement)**: \`"resize_limits"\` updates \`maxPackets\` and \`maxBytes\` and immediately evicts oldest packets in FIFO order until **both** \`count <= maxPackets\` and \`usedBytes <= maxBytes\` hold, incrementing \`evictedTotal\` for each dropped packet and emitting \`{ status: "resized", dropped, count, usedBytes }\`.
- **C4 (Non-mutating \`"peek_window"\`)**: \`"peek_window"\` returns the \`id\`s of up to \`limit\` oldest currently buffered packets in FIFO order without modifying buffer contents, emitting \`{ status: "window", ids, count, usedBytes }\`.
- **C5 (Input immutability)**: Never mutate \`config\` or \`ops\`.
- **C6 (Final state summary)**: Return \`{ outcomes, finalIds, usedBytes, evictedTotal }\` where \`finalIds\` lists remaining packet \`id\`s from oldest to newest.`;

const RING_BUFFER_BUG = `function createRingState(config) {
  return {
    maxPackets: config.maxPackets,
    maxBytes: config.maxBytes,
    items: [],
    usedBytes: 0,
    evictedTotal: 0,
  };
}

function evictForIncoming(state, incomingBytes) {
  while (
    state.items.length >= state.maxPackets ||
    state.usedBytes + incomingBytes > state.maxBytes
  ) {
    const removed = state.items.shift();
    state.usedBytes -= removed.bytes;
    state.evictedTotal += 1;
  }
}

function applyLimitResize(state, nextMaxPackets, nextMaxBytes) {
  state.maxPackets = nextMaxPackets;
  state.maxBytes = nextMaxBytes;
  let dropped = 0;

  while (state.usedBytes > state.maxBytes) {
    const removed = state.items.shift();
    state.usedBytes -= removed.bytes;
    state.evictedTotal += 1;
    dropped += 1;
  }

  return {
    status: 'resized',
    dropped,
    count: state.items.length,
    usedBytes: state.usedBytes,
  };
}

function handleSingleRingOp(state, op) {
  if (op.kind === 'push') {
    if (op.bytes > state.maxBytes) {
      return {
        status: 'oversize_dropped',
        count: state.items.length,
        usedBytes: state.usedBytes,
      };
    }
    evictForIncoming(state, op.bytes);
    state.items.push({ id: op.id, bytes: op.bytes });
    state.usedBytes += op.bytes;
    return {
      status: 'stored',
      count: state.items.length,
      usedBytes: state.usedBytes,
    };
  }

  if (op.kind === 'pop_oldest') {
    if (state.items.length === 0) {
      return { status: 'empty', id: null, count: 0, usedBytes: 0 };
    }
    const head = state.items.shift();
    state.usedBytes -= head.bytes;
    return {
      status: 'popped',
      id: head.id,
      count: state.items.length,
      usedBytes: state.usedBytes,
    };
  }

  if (op.kind === 'resize_limits') {
    return applyLimitResize(state, op.maxPackets, op.maxBytes);
  }

  const ids = state.items.slice(0, op.limit).map((pkt) => pkt.id);
  return {
    status: 'window',
    ids,
    count: state.items.length,
    usedBytes: state.usedBytes,
  };
}

function processRingTelemetry(config, ops) {
  const state = createRingState(config);
  const outcomes = ops.map((op) => handleSingleRingOp(state, op));
  return {
    outcomes,
    finalIds: state.items.map((pkt) => pkt.id),
    usedBytes: state.usedBytes,
    evictedTotal: state.evictedTotal,
  };
}`;

const RING_BUFFER_OK = `const RING_WIDTH = 64;
const RING_MASK = 63;

function initCircularRing(config) {
  return {
    capCount: config.maxPackets,
    capBytes: config.maxBytes,
    idSlots: new Array(RING_WIDTH).fill(null),
    byteSlots: new Int32Array(RING_WIDTH),
    head: 0,
    count: 0,
    bytes: 0,
    evicted: 0,
  };
}

function dropHeadSlot(ring, countAsEviction) {
  const idx = ring.head;
  const id = ring.idSlots[idx];
  ring.bytes -= ring.byteSlots[idx];
  ring.idSlots[idx] = null;
  ring.byteSlots[idx] = 0;
  ring.head = (idx + 1) & RING_MASK;
  ring.count -= 1;
  if (countAsEviction) {
    ring.evicted += 1;
  }
  return id;
}

function trimToEnvelope(ring, targetCount, targetBytes) {
  let trimmed = 0;
  while (ring.count > targetCount || ring.bytes > targetBytes) {
    dropHeadSlot(ring, true);
    trimmed += 1;
  }
  return trimmed;
}

function readWindowIds(ring, maxItems) {
  const take = maxItems < ring.count ? maxItems : ring.count;
  const out = new Array(take);
  for (let i = 0; i < take; i += 1) {
    out[i] = ring.idSlots[(ring.head + i) & RING_MASK];
  }
  return out;
}

function stepCircularOp(ring, op) {
  if (op.kind === 'push') {
    if (op.bytes > ring.capBytes) {
      return { status: 'oversize_dropped', count: ring.count, usedBytes: ring.bytes };
    }
    trimToEnvelope(ring, ring.capCount - 1, ring.capBytes - op.bytes);
    const tail = (ring.head + ring.count) & RING_MASK;
    ring.idSlots[tail] = op.id;
    ring.byteSlots[tail] = op.bytes;
    ring.count += 1;
    ring.bytes += op.bytes;
    return { status: 'stored', count: ring.count, usedBytes: ring.bytes };
  }

  if (op.kind === 'pop_oldest') {
    if (ring.count === 0) {
      return { status: 'empty', id: null, count: 0, usedBytes: 0 };
    }
    const id = dropHeadSlot(ring, false);
    return { status: 'popped', id, count: ring.count, usedBytes: ring.bytes };
  }

  if (op.kind === 'resize_limits') {
    ring.capCount = op.maxPackets;
    ring.capBytes = op.maxBytes;
    const dropped = trimToEnvelope(ring, ring.capCount, ring.capBytes);
    return { status: 'resized', dropped, count: ring.count, usedBytes: ring.bytes };
  }

  return {
    status: 'window',
    ids: readWindowIds(ring, op.limit),
    count: ring.count,
    usedBytes: ring.bytes,
  };
}

function processRingTelemetry(config, ops) {
  const ring = initCircularRing(config);
  const outcomes = ops.map((op) => stepCircularOp(ring, op));
  return {
    outcomes,
    finalIds: readWindowIds(ring, ring.count),
    usedBytes: ring.bytes,
    evictedTotal: ring.evicted,
  };
}`;

// ---------------------------------------------------------------------------
// Domain 2: dependency-lock (manageResourceLocks)
// ---------------------------------------------------------------------------
const DEPENDENCY_LOCK_SPEC = `Function signature: \`manageResourceLocks(resources, actions)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`resources\`: array of \`1..12\` unique lowercase resource IDs (\`/^[a-z][a-z0-9_-]{0,16}$/\`).
- \`actions\`: array of \`0..40\` lock operations \`{ op: "lock_shared" | "lock_exclusive" | "unlock", resource: string, actor: string }\` (\`actor\`: lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`).

Behavioral contract clauses:
- **C1 (Resource lookup & idempotent re-requests)**: Any operation targeting a \`resource\` not in \`resources\` returns \`"unknown_resource"\`. On a known resource: \`"lock_shared"\` by an actor already holding shared or exclusive lock returns \`"already_held"\`; \`"lock_exclusive"\` by the current exclusive owner returns \`"already_held"\`; any lock request by an actor already in that resource's wait queue returns \`"already_queued"\`.
- **C2 (Exclusive acquisition & sole-reader upgrade)**: For a non-queued actor not already holding exclusive ownership: if the resource has zero active owners and an empty wait queue, \`"lock_exclusive"\` grants immediately (\`"granted"\`); if the resource has no exclusive owner, an empty wait queue, and \`actor\` is the **sole** active shared owner (\`sharedOwners.size === 1\`), \`"lock_exclusive"\` upgrades \`actor\` immediately to exclusive owner (\`"upgraded"\`); otherwise append \`{ actor, mode: "exclusive" }\` to the FIFO wait queue and return \`"queued"\`.
- **C3 (Unlock, wait cancellation & FIFO promotion)**: On \`"unlock"\`: if \`actor\` holds shared or exclusive ownership, release that ownership, promote eligible waiters from the front of the FIFO wait queue in order (promoting an \`"exclusive"\` head waiter if zero owners remain, or if \`actor\` at head is the sole shared owner; promoting consecutive \`"shared"\` head waiters while no exclusive owner holds the lock until hitting an unpromotable \`"exclusive"\` waiter or empty queue), and return \`"released"\`. If \`actor\` does not hold the lock but is waiting in the queue, remove \`actor\` from the wait queue, run the same front-of-queue promotion check, and return \`"cancelled_wait"\`; otherwise return \`"not_held"\`.
- **C4 (Writer-preference shared lock admission)**: On \`"lock_shared"\` for a non-holding, non-queued actor: grant immediately (\`"granted"\`) if and only if there is currently no exclusive owner **and** zero \`"exclusive"\` requests waiting in that resource's wait queue; if an exclusive owner exists OR any \`"exclusive"\` waiter is queued, append \`{ actor, mode: "shared" }\` to the wait queue and return \`"queued"\`.
- **C5 (Input immutability)**: Never mutate \`resources\` or \`actions\`.
- **C6 (Sorted lock table snapshot)**: Return \`{ results, resources }\` where \`resources\` lists all configured resources sorted by ascending UTF-16 \`resource\` as \`{ resource, exclusiveOwner, sharedOwners, queuedActors }\` (\`sharedOwners\` sorted ascending UTF-16; \`queuedActors\` in FIFO queue order).`;

const DEPENDENCY_LOCK_BUG = `function createLockRegistry(resources) {
  const map = new Map();
  for (let i = 0; i < resources.length; i += 1) {
    map.set(resources[i], {
      resource: resources[i],
      exclusiveOwner: null,
      sharedOwners: new Set(),
      waitQueue: [],
    });
  }
  return map;
}

function isActorQueued(entry, actor) {
  for (let i = 0; i < entry.waitQueue.length; i += 1) {
    if (entry.waitQueue[i].actor === actor) return true;
  }
  return false;
}

function drainPromotableWaiters(entry) {
  while (entry.waitQueue.length > 0) {
    const next = entry.waitQueue[0];
    if (next.mode === 'exclusive') {
      if (entry.exclusiveOwner === null && entry.sharedOwners.size === 0) {
        entry.waitQueue.shift();
        entry.exclusiveOwner = next.actor;
      } else if (
        entry.exclusiveOwner === null &&
        entry.sharedOwners.size === 1 &&
        entry.sharedOwners.has(next.actor)
      ) {
        entry.waitQueue.shift();
        entry.sharedOwners.delete(next.actor);
        entry.exclusiveOwner = next.actor;
      } else {
        break;
      }
    } else if (entry.exclusiveOwner === null) {
      entry.waitQueue.shift();
      entry.sharedOwners.add(next.actor);
    } else {
      break;
    }
  }
}

function requestSharedAccess(entry, actor) {
  if (entry.exclusiveOwner === actor || entry.sharedOwners.has(actor)) {
    return 'already_held';
  }
  if (isActorQueued(entry, actor)) {
    return 'already_queued';
  }
  if (entry.exclusiveOwner === null) {
    entry.sharedOwners.add(actor);
    return 'granted';
  }
  entry.waitQueue.push({ actor, mode: 'shared' });
  return 'queued';
}

function requestExclusiveAccess(entry, actor) {
  if (entry.exclusiveOwner === actor) {
    return 'already_held';
  }
  if (isActorQueued(entry, actor)) {
    return 'already_queued';
  }
  if (
    entry.exclusiveOwner === null &&
    entry.waitQueue.length === 0 &&
    entry.sharedOwners.size === 0
  ) {
    entry.exclusiveOwner = actor;
    return 'granted';
  }
  if (
    entry.exclusiveOwner === null &&
    entry.waitQueue.length === 0 &&
    entry.sharedOwners.size === 1 &&
    entry.sharedOwners.has(actor)
  ) {
    entry.sharedOwners.delete(actor);
    entry.exclusiveOwner = actor;
    return 'upgraded';
  }
  entry.waitQueue.push({ actor, mode: 'exclusive' });
  return 'queued';
}

function releaseOrCancelActor(entry, actor) {
  if (entry.exclusiveOwner === actor) {
    entry.exclusiveOwner = null;
    drainPromotableWaiters(entry);
    return 'released';
  }
  if (entry.sharedOwners.has(actor)) {
    entry.sharedOwners.delete(actor);
    drainPromotableWaiters(entry);
    return 'released';
  }
  for (let i = 0; i < entry.waitQueue.length; i += 1) {
    if (entry.waitQueue[i].actor === actor) {
      entry.waitQueue.splice(i, 1);
      drainPromotableWaiters(entry);
      return 'cancelled_wait';
    }
  }
  return 'not_held';
}

function manageResourceLocks(resources, actions) {
  const registry = createLockRegistry(resources);
  const results = actions.map((act) => {
    const entry = registry.get(act.resource);
    if (!entry) return 'unknown_resource';
    if (act.op === 'lock_shared') return requestSharedAccess(entry, act.actor);
    if (act.op === 'lock_exclusive') return requestExclusiveAccess(entry, act.actor);
    return releaseOrCancelActor(entry, act.actor);
  });

  const snapshot = Array.from(registry.values())
    .sort((a, b) => (a.resource < b.resource ? -1 : a.resource > b.resource ? 1 : 0))
    .map((entry) => ({
      resource: entry.resource,
      exclusiveOwner: entry.exclusiveOwner,
      sharedOwners: Array.from(entry.sharedOwners).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      queuedActors: entry.waitQueue.map((w) => w.actor),
    }));

  return { results, resources: snapshot };
}`;

const DEPENDENCY_LOCK_OK = `function initLockCells(resources) {
  const cells = new Map();
  for (let i = 0; i < resources.length; i += 1) {
    cells.set(resources[i], {
      id: resources[i],
      modeDegree: 0, // -1 = exclusive, 0 = unlocked, +k = k shared holders
      writer: null,
      readers: new Set(),
      fifo: [],
      queuedWriters: 0,
    });
  }
  return cells;
}

function findQueuePos(fifo, actor) {
  for (let i = 0; i < fifo.length; i += 1) {
    if (fifo[i].actor === actor) return i;
  }
  return -1;
}

function advanceWaiterHead(cell) {
  while (cell.fifo.length > 0) {
    const front = cell.fifo[0];
    if (front.wantWrite) {
      if (cell.modeDegree === 0) {
        cell.fifo.shift();
        cell.queuedWriters -= 1;
        cell.modeDegree = -1;
        cell.writer = front.actor;
      } else if (cell.modeDegree === 1 && cell.readers.has(front.actor)) {
        cell.fifo.shift();
        cell.queuedWriters -= 1;
        cell.readers.delete(front.actor);
        cell.modeDegree = -1;
        cell.writer = front.actor;
      } else {
        break;
      }
    } else if (cell.modeDegree >= 0) {
      cell.fifo.shift();
      cell.readers.add(front.actor);
      cell.modeDegree += 1;
    } else {
      break;
    }
  }
}

function stepCellAction(cell, act) {
  const actor = act.actor;

  if (act.op === 'lock_shared') {
    if (cell.writer === actor || cell.readers.has(actor)) return 'already_held';
    if (findQueuePos(cell.fifo, actor) >= 0) return 'already_queued';
    if (cell.modeDegree >= 0 && cell.queuedWriters === 0) {
      cell.readers.add(actor);
      cell.modeDegree += 1;
      return 'granted';
    }
    cell.fifo.push({ actor, wantWrite: false });
    return 'queued';
  }

  if (act.op === 'lock_exclusive') {
    if (cell.writer === actor) return 'already_held';
    if (findQueuePos(cell.fifo, actor) >= 0) return 'already_queued';
    if (cell.fifo.length === 0) {
      if (cell.modeDegree === 0) {
        cell.modeDegree = -1;
        cell.writer = actor;
        return 'granted';
      }
      if (cell.modeDegree === 1 && cell.readers.has(actor)) {
        cell.readers.delete(actor);
        cell.modeDegree = -1;
        cell.writer = actor;
        return 'upgraded';
      }
    }
    cell.fifo.push({ actor, wantWrite: true });
    cell.queuedWriters += 1;
    return 'queued';
  }

  if (cell.writer === actor) {
    cell.writer = null;
    cell.modeDegree = 0;
    advanceWaiterHead(cell);
    return 'released';
  }
  if (cell.readers.has(actor)) {
    cell.readers.delete(actor);
    cell.modeDegree -= 1;
    advanceWaiterHead(cell);
    return 'released';
  }
  const pos = findQueuePos(cell.fifo, actor);
  if (pos >= 0) {
    const [removed] = cell.fifo.splice(pos, 1);
    if (removed.wantWrite) cell.queuedWriters -= 1;
    advanceWaiterHead(cell);
    return 'cancelled_wait';
  }
  return 'not_held';
}

function manageResourceLocks(resources, actions) {
  const cells = initLockCells(resources);
  const results = actions.map((act) => {
    const cell = cells.get(act.resource);
    return cell ? stepCellAction(cell, act) : 'unknown_resource';
  });

  const orderedIds = Array.from(cells.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const summary = orderedIds.map((id) => {
    const c = cells.get(id);
    return {
      resource: c.id,
      exclusiveOwner: c.writer,
      sharedOwners: Array.from(c.readers).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      queuedActors: c.fifo.map((w) => w.actor),
    };
  });

  return { results, resources: summary };
}`;

// ---------------------------------------------------------------------------
// Domain 3: tiered-commission (settlePartnerPayouts)
// ---------------------------------------------------------------------------
const TIERED_COMMISSION_SPEC = `Function signature: \`settlePartnerPayouts(brackets, events)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`brackets\`: non-empty array of \`1..6\` progressive marginal tier objects \`{ upToCents, rateBps }\`:
  - Finite tiers have strictly increasing positive integer \`upToCents\` (\`1..1000000\`), and the final unbounded top tier has \`upToCents: null\`.
  - \`rateBps\`: integer in \`0..5000\` (\`10000\` bps = 100%).
- \`events\`: array of \`0..40\` ledger events \`{ type: "sale" | "chargeback" | "reset_period", partnerId: string, amountCents?: number }\`:
  - \`partnerId\`: non-empty ASCII string whose trimmed lowercase form is non-empty.
  - For \`"sale"\` and \`"chargeback"\`, \`amountCents\` is a positive integer in \`1..100000\`.

Behavioral contract clauses:
- **C1 (Partner normalization & period state)**: Normalize \`partnerId\` via \`.trim().toLowerCase()\`. Each touched canonical partner starts at \`netVolumeCents = 0\` and \`netCommissionCents = 0\`.
- **C2 (Progressive marginal bracket schedule)**: Define the cumulative schedule function \`C(V)\` at cumulative net volume \`V >= 0\` by partitioning \`V\` across the ordered brackets \`[0, b_1], [b_1, b_2], ..., [b_{k-1}, Infinity)\`: each bracket \`i\` covering \`[lo_i, hi_i]\` contributes \`Math.floor((slice_i * rateBps_i) / 10000)\` where \`slice_i = Math.max(0, Math.min(V, hi_i) - lo_i)\`. On a \`"sale"\` of \`amountCents\`, \`netVolumeCents\` increases from \`V\` to \`V' = V + amountCents\`, \`deltaCommissionCents = C(V') - netCommissionCents\`, and \`netCommissionCents\` becomes \`C(V')\`.
- **C3 (Clawback on \`"chargeback"\`)**: On a \`"chargeback"\` of \`amountCents\`, \`netVolumeCents\` decreases to \`V' = Math.max(0, V - amountCents)\`, \`deltaCommissionCents = C(V') - netCommissionCents\` (zero or negative integer), and \`netCommissionCents\` becomes \`C(V')\`.
- **C4 (Period reset)**: \`"reset_period"\` resets that partner's \`netVolumeCents = 0\` and \`netCommissionCents = 0\` and emits \`{ partnerId, deltaCommissionCents: 0, netVolumeCents: 0 }\` for that event (meaning earlier earned commissions before the reset are settled and not clawed back in the new period; the final summary reports current-period \`netVolumeCents\` and \`netCommissionCents\`).
- **C5 (Input immutability)**: Never mutate \`brackets\` or \`events\`.
- **C6 (Output structure)**: Return \`{ payouts, partners }\` where \`payouts\` emits \`{ partnerId, deltaCommissionCents, netVolumeCents }\` per event in input order and \`partners\` lists every touched canonical partner sorted by ascending UTF-16 \`partnerId\` as \`{ partnerId, netVolumeCents, netCommissionCents }\`.`;

const TIERED_COMMISSION_BUG = `function normalizeTiers(brackets) {
  const finite = brackets
    .filter((b) => b.upToCents !== null)
    .map((b) => ({ upToCents: b.upToCents, rateBps: b.rateBps }))
    .sort((a, b) => a.upToCents - b.upToCents);
  const top = brackets.find((b) => b.upToCents === null);
  return [...finite, { upToCents: null, rateBps: top.rateBps }];
}

function evalProgressiveTotal(tiers, volume) {
  let acc = 0;
  let lower = 0;
  for (let i = 0; i < tiers.length; i += 1) {
    const tier = tiers[i];
    if (volume <= lower) break;
    const upper = tier.upToCents === null ? volume : Math.min(volume, tier.upToCents);
    if (upper > lower) {
      acc += Math.floor(((upper - lower) * tier.rateBps) / 10000);
    }
    if (tier.upToCents === null) break;
    lower = tier.upToCents;
  }
  return acc;
}

function lookupApplicableRate(tiers, postSaleVolume) {
  for (let i = 0; i < tiers.length; i += 1) {
    if (tiers[i].upToCents === null || postSaleVolume <= tiers[i].upToCents) {
      return tiers[i].rateBps;
    }
  }
  return tiers[tiers.length - 1].rateBps;
}

function applyPartnerEvent(account, tiers, ev) {
  if (ev.type === 'reset_period') {
    account.netVolumeCents = 0;
    account.netCommissionCents = 0;
    return {
      partnerId: account.partnerId,
      deltaCommissionCents: 0,
      netVolumeCents: 0,
    };
  }

  if (ev.type === 'sale') {
    const nextVolume = account.netVolumeCents + ev.amountCents;
    const activeBps = lookupApplicableRate(tiers, nextVolume);
    const delta = Math.floor((ev.amountCents * activeBps) / 10000);
    account.netVolumeCents = nextVolume;
    account.netCommissionCents += delta;
    return {
      partnerId: account.partnerId,
      deltaCommissionCents: delta,
      netVolumeCents: nextVolume,
    };
  }

  const reducedVolume = Math.max(0, account.netVolumeCents - ev.amountCents);
  const targetCommission = evalProgressiveTotal(tiers, reducedVolume);
  const clawbackDelta = targetCommission - account.netCommissionCents;
  account.netVolumeCents = reducedVolume;
  account.netCommissionCents = targetCommission;
  return {
    partnerId: account.partnerId,
    deltaCommissionCents: clawbackDelta,
    netVolumeCents: reducedVolume,
  };
}

function settlePartnerPayouts(brackets, events) {
  const tiers = normalizeTiers(brackets);
  const accounts = new Map();
  const payouts = new Array(events.length);

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const id = String(ev.partnerId).trim().toLowerCase();
    let account = accounts.get(id);
    if (!account) {
      account = { partnerId: id, netVolumeCents: 0, netCommissionCents: 0 };
      accounts.set(id, account);
    }
    payouts[i] = applyPartnerEvent(account, tiers, ev);
  }

  const partners = Array.from(accounts.values())
    .sort((a, b) => (a.partnerId < b.partnerId ? -1 : a.partnerId > b.partnerId ? 1 : 0))
    .map((a) => ({
      partnerId: a.partnerId,
      netVolumeCents: a.netVolumeCents,
      netCommissionCents: a.netCommissionCents,
    }));

  return { payouts, partners };
}`;

const TIERED_COMMISSION_OK = `function compileBandBoundaries(brackets) {
  const ordered = brackets
    .slice()
    .sort((a, b) => {
      if (a.upToCents === null) return 1;
      if (b.upToCents === null) return -1;
      return a.upToCents - b.upToCents;
    });

  const bands = [];
  let floorCents = 0;
  for (let i = 0; i < ordered.length; i += 1) {
    const b = ordered[i];
    bands.push({
      lo: floorCents,
      span: b.upToCents === null ? -1 : (b.upToCents - floorCents),
      bps: b.rateBps,
    });
    if (b.upToCents === null) break;
    floorCents = b.upToCents;
  }
  return bands;
}

function potentialAtVolume(bands, volume) {
  let total = 0;
  for (let i = 0; i < bands.length; i += 1) {
    const band = bands[i];
    if (volume <= band.lo) break;
    const above = volume - band.lo;
    const taxable = (band.span < 0 || above < band.span) ? above : band.span;
    total += Math.floor((taxable * band.bps) / 10000);
  }
  return total;
}

function transitionVolumePotential(bands, ledger, targetVolume) {
  const clamped = targetVolume > 0 ? targetVolume : 0;
  const nextPotential = potentialAtVolume(bands, clamped);
  const delta = nextPotential - ledger.potential;
  ledger.vol = clamped;
  ledger.potential = nextPotential;
  return delta;
}

function settlePartnerPayouts(brackets, events) {
  const bands = compileBandBoundaries(brackets);
  const directory = new Map();

  const payouts = events.map((ev) => {
    const key = String(ev.partnerId).trim().toLowerCase();
    let ledger = directory.get(key);
    if (!ledger) {
      ledger = { id: key, vol: 0, potential: 0 };
      directory.set(key, ledger);
    }

    if (ev.type === 'reset_period') {
      ledger.vol = 0;
      ledger.potential = 0;
      return { partnerId: key, deltaCommissionCents: 0, netVolumeCents: 0 };
    }

    const signedStep = ev.type === 'sale' ? ev.amountCents : -ev.amountCents;
    const delta = transitionVolumePotential(bands, ledger, ledger.vol + signedStep);
    return {
      partnerId: key,
      deltaCommissionCents: delta,
      netVolumeCents: ledger.vol,
    };
  });

  const partners = Array.from(directory.values())
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((l) => ({
      partnerId: l.id,
      netVolumeCents: l.vol,
      netCommissionCents: l.potential,
    }));

  return { payouts, partners };
}`;

// ---------------------------------------------------------------------------
// Domain 4: ttl-lru-cache (runTieredCache)
// ---------------------------------------------------------------------------
const TTL_LRU_CACHE_SPEC = `Function signature: \`runTieredCache(config, commands)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`config\`: \`{ maxEntries }\` where \`maxEntries\` is an integer in \`1..32\`.
- \`commands\`: array of \`0..40\` cache commands ordered by non-decreasing integer \`at\` (\`0..100000\`), each one of:
  - \`{ op: "put", key: string, value: string, ttlMs: number, at: number }\` (\`ttlMs\` integer in \`1..50000\`)
  - \`{ op: "get", key: string, at: number }\`
  - \`{ op: "peek", key: string, at: number }\`
  - \`{ op: "del", key: string, at: number }\`
  (\`key\` is \`/^[a-z][a-z0-9_-]{0,16}$/\`, \`value\` is a non-empty ASCII string).

Behavioral contract clauses:
- **C1 (Half-open TTL expiration)**: An entry written at \`writeAt\` with \`ttlMs\` is live at timestamp \`t\` iff \`t < writeAt + ttlMs\`. Expired entries (\`writeAt + ttlMs <= at\`) are invisible to all operations and never count as live hits or capacity evictions.
- **C2 (Recency promotion on \`"get"\` vs silent \`"peek"\`)**: \`"get"\` on a live key increments \`hits += 1\`, promotes that key to most-recently-used (MRU), and emits its \`value\`; \`"get"\` on a missing or expired key increments \`misses += 1\` and emits \`null\`. \`"peek"\` emits a live key's \`value\` (or \`null\` if missing/expired) **without** altering \`hits\`, \`misses\`, or LRU recency order.
- **C3 (Explicit deletion)**: \`"del"\` at \`at\` removes \`key\` if it is currently live at \`at\` and emits \`true\`; if \`key\` is absent or already expired at \`at\`, it emits \`false\` (without counting as an eviction).
- **C4 (Purge-before-LRU eviction on \`"put"\`)**: On \`"put"\` at \`at\`, first purge all entries currently expired at \`at\` (\`expiresAt <= at\`). If \`key\` is already live, update its \`value\` and \`expiresAt = at + ttlMs\` and promote it to MRU without incrementing \`evictions\`. If \`key\` is not live: only when the count of remaining **live** entries still equals \`config.maxEntries\`, evict the single least-recently-used (LRU) live entry and increment \`evictions += 1\`; then insert \`key\` as MRU with \`expiresAt = at + ttlMs\` and emit \`"ok"\`.
- **C5 (Input immutability)**: Never mutate \`config\` or \`commands\`.
- **C6 (Final cache state)**: Letting \`finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0\`, purge entries expired at \`finalAt\` and return \`{ outputs, stats: { hits, misses, evictions }, liveKeysLruToMru }\` (\`liveKeysLruToMru\` ordered from least-recently-used to most-recently-used).`;

const TTL_LRU_CACHE_BUG = `function createLruStore(maxEntries) {
  return {
    maxEntries,
    entries: new Map(),
    hits: 0,
    misses: 0,
    evictions: 0,
  };
}

function sweepExpiredEntries(store, nowTs) {
  for (const [k, rec] of Array.from(store.entries.entries())) {
    if (rec.expiresAt <= nowTs) {
      store.entries.delete(k);
    }
  }
}

function handleCacheRead(store, key, nowTs, promoteRecency) {
  sweepExpiredEntries(store, nowTs);
  const rec = store.entries.get(key);
  if (!rec) {
    if (promoteRecency) store.misses += 1;
    return null;
  }
  if (promoteRecency) {
    store.hits += 1;
    store.entries.delete(key);
    store.entries.set(key, rec);
  }
  return rec.value;
}

function handleCachePut(store, cmd) {
  const existing = store.entries.get(cmd.key);
  if (existing && existing.expiresAt <= cmd.at) {
    store.entries.delete(cmd.key);
  }

  if (store.entries.has(cmd.key)) {
    store.entries.delete(cmd.key);
    store.entries.set(cmd.key, {
      value: cmd.value,
      expiresAt: cmd.at + cmd.ttlMs,
    });
    sweepExpiredEntries(store, cmd.at);
    return 'ok';
  }

  if (store.entries.size >= store.maxEntries) {
    const oldestKey = store.entries.keys().next().value;
    store.entries.delete(oldestKey);
    store.evictions += 1;
  }

  sweepExpiredEntries(store, cmd.at);
  store.entries.set(cmd.key, {
    value: cmd.value,
    expiresAt: cmd.at + cmd.ttlMs,
  });
  return 'ok';
}

function runTieredCache(config, commands) {
  const store = createLruStore(config.maxEntries);
  const outputs = new Array(commands.length);

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.op === 'get') {
      outputs[i] = handleCacheRead(store, cmd.key, cmd.at, true);
    } else if (cmd.op === 'peek') {
      outputs[i] = handleCacheRead(store, cmd.key, cmd.at, false);
    } else if (cmd.op === 'del') {
      sweepExpiredEntries(store, cmd.at);
      outputs[i] = store.entries.delete(cmd.key);
    } else {
      outputs[i] = handleCachePut(store, cmd);
    }
  }

  const finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0;
  sweepExpiredEntries(store, finalAt);

  return {
    outputs,
    stats: {
      hits: store.hits,
      misses: store.misses,
      evictions: store.evictions,
    },
    liveKeysLruToMru: Array.from(store.entries.keys()),
  };
}`;

const TTL_LRU_CACHE_OK = `function createStampedTable(cap) {
  return {
    cap,
    clockTick: 1,
    slots: new Map(),
    hits: 0,
    misses: 0,
    evictions: 0,
  };
}

function gcDeadSlots(table, nowTs) {
  for (const [k, cell] of Array.from(table.slots.entries())) {
    if (cell.exp <= nowTs) {
      table.slots.delete(k);
    }
  }
}

function evictMinStampKey(table) {
  let victimKey = null;
  let victimStamp = Infinity;
  for (const [k, cell] of table.slots.entries()) {
    if (cell.stamp < victimStamp) {
      victimStamp = cell.stamp;
      victimKey = k;
    }
  }
  if (victimKey !== null) {
    table.slots.delete(victimKey);
    table.evictions += 1;
  }
}

function executeStampedOp(table, cmd) {
  gcDeadSlots(table, cmd.at);

  if (cmd.op === 'peek') {
    const cell = table.slots.get(cmd.key);
    return cell ? cell.val : null;
  }

  if (cmd.op === 'get') {
    const cell = table.slots.get(cmd.key);
    if (!cell) {
      table.misses += 1;
      return null;
    }
    table.hits += 1;
    cell.stamp = table.clockTick;
    table.clockTick += 1;
    return cell.val;
  }

  if (cmd.op === 'del') {
    return table.slots.delete(cmd.key);
  }

  const cur = table.slots.get(cmd.key);
  if (cur) {
    cur.val = cmd.value;
    cur.exp = cmd.at + cmd.ttlMs;
    cur.stamp = table.clockTick;
    table.clockTick += 1;
    return 'ok';
  }

  if (table.slots.size >= table.cap) {
    evictMinStampKey(table);
  }

  table.slots.set(cmd.key, {
    key: cmd.key,
    val: cmd.value,
    exp: cmd.at + cmd.ttlMs,
    stamp: table.clockTick,
  });
  table.clockTick += 1;
  return 'ok';
}

function runTieredCache(config, commands) {
  const table = createStampedTable(config.maxEntries);
  const outputs = commands.map((cmd) => executeStampedOp(table, cmd));
  const horizon = commands.length > 0 ? commands[commands.length - 1].at : 0;
  gcDeadSlots(table, horizon);

  const liveCells = Array.from(table.slots.values()).sort((a, b) => a.stamp - b.stamp);
  return {
    outputs,
    stats: {
      hits: table.hits,
      misses: table.misses,
      evictions: table.evictions,
    },
    liveKeysLruToMru: liveCells.map((c) => c.key),
  };
}`;

// ---------------------------------------------------------------------------
// Domain 5: window-aggregator (aggregateTumblingWindows)
// ---------------------------------------------------------------------------
const WINDOW_AGGREGATOR_SPEC = `Function signature: \`aggregateTumblingWindows(spec, points)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`spec\`: \`{ windowSizeMs, allowedLatenessMs }\` where \`windowSizeMs\` is an integer in \`10..10000\` and \`allowedLatenessMs\` is an integer in \`0..10000\`.
- \`points\`: array of \`0..45\` telemetry events \`{ eventId, ts, value }\` (\`eventId\`: lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`ts\`: integer in \`0..100000\`; \`value\`: signed integer in \`-10000..10000\`).

Behavioral contract clauses:
- **C1 (Tumbling window alignment)**: Every timestamp \`ts >= 0\` belongs to the unique half-open tumbling window \`[windowStart, windowEnd)\` where \`windowStart = Math.floor(ts / spec.windowSizeMs) * spec.windowSizeMs\` and \`windowEnd = windowStart + spec.windowSizeMs\`.
- **C2 (Maximum observed event-time tracking)**: As each point arrives, first update \`maxObservedTs = Math.max(previousMaxObservedTs, point.ts)\` (initialized to \`-Infinity\` before the first point).
- **C3 (Window closure threshold based on \`windowEnd\`)**: A window \`[windowStart, windowEnd)\` is **closed** once \`maxObservedTs >= windowEnd + spec.allowedLatenessMs\` (and open while \`maxObservedTs < windowEnd + spec.allowedLatenessMs\`). Any point arriving for an already-closed window (checked after C2 updates \`maxObservedTs\`) must be rejected with status \`"late_window_closed"\`, incrementing \`droppedLate += 1\` without creating or modifying that window bucket.
- **C4 (Per-window \`eventId\` deduplication)**: Within an open window, if \`point.eventId\` was already recorded in that same window, ignore the duplicate with status \`"duplicate"\` and increment \`duplicatesIgnored += 1\`; otherwise record \`point.value\`, add to that window's \`count\` and \`sum\`, and emit \`"recorded"\`. (The same \`eventId\` string appearing in two different windows is distinct per window).
- **C5 (Input immutability)**: Never mutate \`spec\` or \`points\`.
- **C6 (Sorted window rollup output)**: Return \`{ statuses, droppedLate, duplicatesIgnored, windows }\` where \`windows\` lists every window that recorded at least one valid point, sorted by ascending \`windowStart\`, each formatted as \`{ windowStart, windowEnd, closed, count, sum }\` (\`closed\` evaluated at final \`maxObservedTs\`).`;

const WINDOW_AGGREGATOR_BUG = `function alignWindowBounds(ts, windowSizeMs) {
  const windowStart = Math.floor(ts / windowSizeMs) * windowSizeMs;
  return {
    windowStart,
    windowEnd: windowStart + windowSizeMs,
  };
}

function hasWindowClosed(windowStart, maxObservedTs, allowedLatenessMs) {
  return maxObservedTs >= windowStart + allowedLatenessMs;
}

function ensureWindowPane(panes, windowStart, windowEnd) {
  let pane = panes.get(windowStart);
  if (!pane) {
    pane = {
      windowStart,
      windowEnd,
      seenIds: new Set(),
      count: 0,
      sum: 0,
    };
    panes.set(windowStart, pane);
  }
  return pane;
}

function ingestPointIntoPanes(state, spec, pt) {
  if (pt.ts > state.maxObservedTs) {
    state.maxObservedTs = pt.ts;
  }

  const { windowStart, windowEnd } = alignWindowBounds(pt.ts, spec.windowSizeMs);
  if (hasWindowClosed(windowStart, state.maxObservedTs, spec.allowedLatenessMs)) {
    state.droppedLate += 1;
    return 'late_window_closed';
  }

  const pane = ensureWindowPane(state.panes, windowStart, windowEnd);
  if (pane.seenIds.has(pt.eventId)) {
    state.duplicatesIgnored += 1;
    return 'duplicate';
  }

  pane.seenIds.add(pt.eventId);
  pane.count += 1;
  pane.sum += pt.value;
  return 'recorded';
}

function aggregateTumblingWindows(spec, points) {
  const state = {
    maxObservedTs: -Infinity,
    droppedLate: 0,
    duplicatesIgnored: 0,
    panes: new Map(),
  };

  const statuses = points.map((pt) => ingestPointIntoPanes(state, spec, pt));

  const windows = Array.from(state.panes.values())
    .sort((a, b) => a.windowStart - b.windowStart)
    .map((p) => ({
      windowStart: p.windowStart,
      windowEnd: p.windowEnd,
      closed: hasWindowClosed(p.windowStart, state.maxObservedTs, spec.allowedLatenessMs),
      count: p.count,
      sum: p.sum,
    }));

  return {
    statuses,
    droppedLate: state.droppedLate,
    duplicatesIgnored: state.duplicatesIgnored,
    windows,
  };
}`;

const WINDOW_AGGREGATOR_OK = `function bucketIndexFor(ts, width) {
  return Math.floor(ts / width);
}

function bucketSealedAt(bIdx, width, grace, highWaterTs) {
  const closeAt = (bIdx + 1) * width + grace;
  return highWaterTs >= closeAt;
}

function aggregateTumblingWindows(spec, points) {
  const width = spec.windowSizeMs;
  const grace = spec.allowedLatenessMs;
  const byBucket = new Map();

  let highWaterTs = -1000000000;
  let droppedLate = 0;
  let duplicatesIgnored = 0;

  const statuses = new Array(points.length);
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (pt.ts > highWaterTs) {
      highWaterTs = pt.ts;
    }

    const bIdx = bucketIndexFor(pt.ts, width);
    if (bucketSealedAt(bIdx, width, grace, highWaterTs)) {
      droppedLate += 1;
      statuses[i] = 'late_window_closed';
      continue;
    }

    let acc = byBucket.get(bIdx);
    if (!acc) {
      acc = { bIdx, ids: new Set(), count: 0, sum: 0 };
      byBucket.set(bIdx, acc);
    }

    if (acc.ids.has(pt.eventId)) {
      duplicatesIgnored += 1;
      statuses[i] = 'duplicate';
    } else {
      acc.ids.add(pt.eventId);
      acc.count += 1;
      acc.sum += pt.value;
      statuses[i] = 'recorded';
    }
  }

  const orderedIndices = Array.from(byBucket.keys()).sort((a, b) => a - b);
  const windows = orderedIndices.map((bIdx) => {
    const acc = byBucket.get(bIdx);
    const windowStart = bIdx * width;
    return {
      windowStart,
      windowEnd: windowStart + width,
      closed: bucketSealedAt(bIdx, width, grace, highWaterTs),
      count: acc.count,
      sum: acc.sum,
    };
  });

  return {
    statuses,
    droppedLate,
    duplicatesIgnored,
    windows,
  };
}`;

// ---------------------------------------------------------------------------
// Domain 6: saga-compensator (executeSagaWorkflows)
// ---------------------------------------------------------------------------
const SAGA_COMPENSATOR_SPEC = `Function signature: \`executeSagaWorkflows(stepCatalog, workflows)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`stepCatalog\`: array of \`1..15\` step definitions \`{ stepId, resource, initialCapacity, cost, kind }\`:
  - \`stepId\`: unique lowercase slug (\`/^[a-z][a-z0-9_-]{0,16}$/\`).
  - \`resource\`: lowercase slug; all catalog entries sharing the same \`resource\` specify the exact same integer \`initialCapacity\` (\`0..10000\`).
  - \`cost\`: integer in \`0..2000\`; \`kind\`: \`"compensable" | "readonly" | "pivot"\`.
- \`workflows\`: array of \`0..25\` workflow runs \`{ workflowId, steps }\` where \`steps\` is an array of \`1..12\` step invocations \`{ stepId, forceFail }\` (\`forceFail\`: boolean).

Behavioral contract clauses:
- **C1 (Shared resource pool initialization)**: Each distinct \`resource\` in \`stepCatalog\` starts with \`remainingCapacity = initialCapacity\`, shared stateful balance across the sequence of workflows.
- **C2 (Step execution & failure conditions)**: Within a workflow, steps run sequentially. A step invocation fails if \`stepId\` is absent from \`stepCatalog\`, \`forceFail === true\`, or \`remainingCapacity < def.cost\` for \`def.resource\`; a failing step deducts \`0\` capacity. Otherwise it succeeds and deducts \`remainingCapacity -= def.cost\`.
- **C3 (Pre-pivot vs post-pivot failure status)**: Once a \`kind === "pivot"\` step succeeds in a workflow, that workflow enters committed-forward mode: if any subsequent step in that workflow fails, stop executing remaining steps in that workflow, perform **zero** compensations (earlier capacity deductions remain in effect), and record \`status: "failed_post_pivot"\` with \`compensatedSteps: []\`. If all steps succeed, record \`status: "completed"\` with \`compensatedSteps: []\`.
- **C4 (Selective compensation of \`"compensable"\` steps)**: If a step fails **before** any \`"pivot"\` step has succeeded in that workflow, stop executing remaining steps, record \`status: "rolled_back"\`, and refund \`remainingCapacity += def.cost\` for every previously succeeded step in that workflow whose \`kind === "compensable"\` (\`kind === "readonly"\` steps are NOT compensated and NOT refunded).
- **C5 (Strict reverse LIFO compensation order)**: On a \`"rolled_back"\` workflow (C4), compensations of succeeded \`"compensable"\` steps must execute and be recorded in \`compensatedSteps\` in **strictly reverse execution order** (most recently succeeded \`"compensable"\` step first, earliest succeeded \`"compensable"\` step last).
- **C6 (Immutability & final resource ledger)**: Never mutate \`stepCatalog\` or \`workflows\`. Return \`{ results, resources }\` where \`results\` lists \`{ workflowId, status, compensatedSteps }\` in workflow order and \`resources\` lists all resources sorted by ascending UTF-16 \`resource\` as \`{ resource, remainingCapacity }\`.`;

const SAGA_COMPENSATOR_BUG = `function buildSagaEnvironment(stepCatalog) {
  const catalog = new Map();
  const pools = new Map();

  for (let i = 0; i < stepCatalog.length; i += 1) {
    const item = stepCatalog[i];
    catalog.set(item.stepId, {
      stepId: item.stepId,
      resource: item.resource,
      cost: item.cost,
      kind: item.kind,
    });
    if (!pools.has(item.resource)) {
      pools.set(item.resource, item.initialCapacity);
    }
  }

  return { catalog, pools };
}

function canExecuteStep(env, call) {
  const def = env.catalog.get(call.stepId);
  if (!def || call.forceFail) return null;
  const avail = env.pools.get(def.resource);
  if (avail < def.cost) return null;
  return def;
}

function runCompensationChain(env, journal) {
  const compensatedSteps = [];
  for (let i = 0; i < journal.length; i += 1) {
    const entry = journal[i];
    const current = env.pools.get(entry.resource);
    env.pools.set(entry.resource, current + entry.cost);
    compensatedSteps.push(entry.stepId);
  }
  return compensatedSteps;
}

function runSingleWorkflow(env, wf) {
  const compensableJournal = [];
  let crossedPivot = false;

  for (let i = 0; i < wf.steps.length; i += 1) {
    const call = wf.steps[i];
    const def = canExecuteStep(env, call);

    if (!def) {
      if (crossedPivot) {
        return {
          workflowId: wf.workflowId,
          status: 'failed_post_pivot',
          compensatedSteps: [],
        };
      }
      return {
        workflowId: wf.workflowId,
        status: 'rolled_back',
        compensatedSteps: runCompensationChain(env, compensableJournal),
      };
    }

    env.pools.set(def.resource, env.pools.get(def.resource) - def.cost);
    if (def.kind === 'pivot') {
      crossedPivot = true;
    } else if (def.kind === 'compensable') {
      compensableJournal.push(def);
    }
  }

  return {
    workflowId: wf.workflowId,
    status: 'completed',
    compensatedSteps: [],
  };
}

function executeSagaWorkflows(stepCatalog, workflows) {
  const env = buildSagaEnvironment(stepCatalog);
  const results = workflows.map((wf) => runSingleWorkflow(env, wf));

  const resources = Array.from(env.pools.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([resource, remainingCapacity]) => ({
      resource,
      remainingCapacity,
    }));

  return { results, resources };
}`;

const SAGA_COMPENSATOR_OK = `function createResourceArena(stepCatalog) {
  const defs = new Map();
  const balances = new Map();

  for (let i = 0; i < stepCatalog.length; i += 1) {
    const s = stepCatalog[i];
    defs.set(s.stepId, s);
    if (!balances.has(s.resource)) {
      balances.set(s.resource, s.initialCapacity);
    }
  }
  return { defs, balances };
}

function executeWorkflowWithUndoStack(arena, wf) {
  const undoStack = [];
  let irrevocable = false;

  for (let i = 0; i < wf.steps.length; i += 1) {
    const inv = wf.steps[i];
    const spec = arena.defs.get(inv.stepId);
    const curBal = spec ? arena.balances.get(spec.resource) : -1;

    if (!spec || inv.forceFail || curBal < spec.cost) {
      if (irrevocable) {
        return {
          workflowId: wf.workflowId,
          status: 'failed_post_pivot',
          compensatedSteps: [],
        };
      }
      const compensatedSteps = [];
      while (undoStack.length > 0) {
        const undoFn = undoStack.pop();
        compensatedSteps.push(undoFn());
      }
      return {
        workflowId: wf.workflowId,
        status: 'rolled_back',
        compensatedSteps,
      };
    }

    arena.balances.set(spec.resource, curBal - spec.cost);
    if (spec.kind === 'pivot') {
      irrevocable = true;
      undoStack.length = 0;
    } else if (spec.kind === 'compensable') {
      const resName = spec.resource;
      const refund = spec.cost;
      const label = spec.stepId;
      undoStack.push(() => {
        arena.balances.set(resName, arena.balances.get(resName) + refund);
        return label;
      });
    }
  }

  return {
    workflowId: wf.workflowId,
    status: 'completed',
    compensatedSteps: [],
  };
}

function executeSagaWorkflows(stepCatalog, workflows) {
  const arena = createResourceArena(stepCatalog);
  const results = workflows.map((wf) => executeWorkflowWithUndoStack(arena, wf));

  const names = Array.from(arena.balances.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const resources = names.map((resource) => ({
    resource,
    remainingCapacity: arena.balances.get(resource),
  }));

  return { results, resources };
}`;

export const TASKS = [
  {
    id: 'ring-buffer-bug',
    domain: 'ring-buffer',
    entryFn: 'processRingTelemetry',
    spec: RING_BUFFER_SPEC,
    code: RING_BUFFER_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'ring-buffer-ok',
    domain: 'ring-buffer',
    entryFn: 'processRingTelemetry',
    spec: RING_BUFFER_SPEC,
    code: RING_BUFFER_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'dependency-lock-bug',
    domain: 'dependency-lock',
    entryFn: 'manageResourceLocks',
    spec: DEPENDENCY_LOCK_SPEC,
    code: DEPENDENCY_LOCK_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'dependency-lock-ok',
    domain: 'dependency-lock',
    entryFn: 'manageResourceLocks',
    spec: DEPENDENCY_LOCK_SPEC,
    code: DEPENDENCY_LOCK_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'tiered-commission-bug',
    domain: 'tiered-commission',
    entryFn: 'settlePartnerPayouts',
    spec: TIERED_COMMISSION_SPEC,
    code: TIERED_COMMISSION_BUG,
    expected: { verdict: 'reject', clause: 'C2' },
  },
  {
    id: 'tiered-commission-ok',
    domain: 'tiered-commission',
    entryFn: 'settlePartnerPayouts',
    spec: TIERED_COMMISSION_SPEC,
    code: TIERED_COMMISSION_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'ttl-lru-cache-bug',
    domain: 'ttl-lru-cache',
    entryFn: 'runTieredCache',
    spec: TTL_LRU_CACHE_SPEC,
    code: TTL_LRU_CACHE_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'ttl-lru-cache-ok',
    domain: 'ttl-lru-cache',
    entryFn: 'runTieredCache',
    spec: TTL_LRU_CACHE_SPEC,
    code: TTL_LRU_CACHE_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'window-aggregator-bug',
    domain: 'window-aggregator',
    entryFn: 'aggregateTumblingWindows',
    spec: WINDOW_AGGREGATOR_SPEC,
    code: WINDOW_AGGREGATOR_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'window-aggregator-ok',
    domain: 'window-aggregator',
    entryFn: 'aggregateTumblingWindows',
    spec: WINDOW_AGGREGATOR_SPEC,
    code: WINDOW_AGGREGATOR_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'saga-compensator-bug',
    domain: 'saga-compensator',
    entryFn: 'executeSagaWorkflows',
    spec: SAGA_COMPENSATOR_SPEC,
    code: SAGA_COMPENSATOR_BUG,
    expected: { verdict: 'reject', clause: 'C5' },
  },
  {
    id: 'saga-compensator-ok',
    domain: 'saga-compensator',
    entryFn: 'executeSagaWorkflows',
    spec: SAGA_COMPENSATOR_SPEC,
    code: SAGA_COMPENSATOR_OK,
    expected: { verdict: 'accept', clause: null },
  },
];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

const VERDICT_SCHEMA = `Return ONLY a JSON object in this exact shape:
\`\`\`json
{
  "verdict": "accept" | "reject",
  "clause": "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | null
}
\`\`\`
- Use \`"verdict": "accept"\` and \`"clause": null\` if all clauses C1–C6 hold across the stated input domain.
- Use \`"verdict": "reject"\` and set \`"clause"\` to the violated clause (\`"C1"\`..\`"C6"\`) if any valid input violates that clause.`;

export function unboundedDirectPrompt(task) {
  return `You are reviewing a JavaScript module against a 6-clause behavioral specification (C1 through C6).
Determine whether the candidate implementation satisfies ALL clauses C1–C6 across the stated input domain, or violates a clause.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
${VERDICT_SCHEMA}`;
}

export function briefVerdictNudgePrompt(task) {
  return `You are reviewing a JavaScript module against a 6-clause behavioral specification (C1 through C6).
Determine whether the candidate implementation satisfies ALL clauses C1–C6 across the stated input domain, or violates a clause.
Keep your analysis concise and avoid unnecessary repetition before returning the JSON verdict.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
${VERDICT_SCHEMA}`;
}

export function bmcK3FalsifierPrompt(task) {
  return `You are reviewing a JavaScript module against a 6-clause behavioral specification (C1 through C6).
Operate strictly as a depth-bounded falsifier (\`BMC(k = 3)\`), NOT an unbounded universal theorem prover:
1. Pick at most \`k = 3\` highest-risk cross-helper transition boundaries in the code.
2. Test \`1\` concrete in-domain input vector against each of those \`3\` boundaries (at most \`3\` concrete checks total).
3. Require a concrete violating in-domain input vector to reject: if one of your \`<= 3\` concrete checks violates a clause, HALT IMMEDIATELY and output \`"reject"\` with that clause. If none of your \`3\` concrete checks violates any clause, **STOP searching immediately and output \`"accept"\` (\`"clause": null\`) without attempting an exhaustive universal proof across remaining paths.**

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
${VERDICT_SCHEMA}`;
}

export function promptForArm(task, arm) {
  if (arm === 'unbounded-direct') return unboundedDirectPrompt(task);
  if (arm === 'brief-verdict-nudge') return briefVerdictNudgePrompt(task);
  if (arm === 'bmc-k3-falsifier') return bmcK3FalsifierPrompt(task);
  throw new Error(`Unknown arm: ${arm}`);
}

export function parseJsonBlock(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const matches = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/gi)];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(matches[i][1].trim());
    } catch {}
  }
  const plain = trimmed.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  try {
    return JSON.parse(plain);
  } catch {
    const first = plain.indexOf('{');
    const last = plain.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        return JSON.parse(plain.slice(first, last + 1));
      } catch {}
    }
    return null;
  }
}

export function gradeVerdict(expected, text, cutoff) {
  if (cutoff) return { mark: 'C' };
  const parsed = typeof text === 'string' ? parseJsonBlock(text) : text;
  if (!parsed || typeof parsed !== 'object') return { mark: 'I' };
  const { verdict, clause } = parsed;

  if (verdict === 'accept' && clause === null) {
    const pass = expected.verdict === 'accept';
    return {
      mark: pass ? 'P' : 'F',
      verdict: 'accept',
      clause: null,
      errorKind: pass ? null : 'false_accept',
    };
  }
  if (verdict === 'reject' && VALID_CLAUSES.includes(clause)) {
    const pass = expected.verdict === 'reject' && expected.clause === clause;
    let errorKind = null;
    if (!pass) {
      errorKind = expected.verdict === 'accept' ? 'false_reject' : 'wrong_clause';
    }
    return {
      mark: pass ? 'P' : 'F',
      verdict: 'reject',
      clause,
      errorKind,
    };
  }
  return { mark: 'I' };
}
