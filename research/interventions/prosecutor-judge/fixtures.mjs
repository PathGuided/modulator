import { readFileSync } from 'node:fs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const VALID_CLAUSES = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];

export function readTrialJson(name, trialId = 'dialectical-dry-trace') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

// ---------------------------------------------------------------------------
// Domain 1: cron-blackout (scheduleMaintenanceJobs)
// ---------------------------------------------------------------------------
const CRON_BLACKOUT_SPEC = `Function signature: \`scheduleMaintenanceJobs(calendar, jobs)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`calendar\`: \`{ lanes, blackouts }\` where \`lanes\` is an integer in \`1..8\`, and \`blackouts\` is an array of \`0..20\` window objects \`{ start, end }\` with integers \`0 <= start < end <= 50000\`.
- \`jobs\`: array of \`0..25\` job objects \`{ jobId, earliest, deadline, duration, priority }\`:
  - \`jobId\`: unique lowercase slug (\`/^[a-z][a-z0-9_-]{0,16}$/\`).
  - \`earliest\`, \`deadline\`: integers satisfying \`0 <= earliest <= deadline <= 50000\`.
  - \`duration\`: integer in \`1..5000\`.
  - \`priority\`: integer in \`1..1000\`.

Behavioral contract clauses:
- **C1 (Half-open interval geometry)**: Every blackout \`[start, end)\` and every placed job \`[s, s + duration)\` is half-open: two intervals \`[a, b)\` and \`[c, d)\` overlap iff \`a < d && c < b\` (touching endpoints \`b === c\` do not overlap; contiguous blackouts \`[10, 20)\` and \`[20, 30)\` forbid ticks \`10..29\` without gap).
- **C2 (Dispatch priority & earliest-slot selection)**: Evaluate jobs in descending \`priority\`, breaking ties by ascending UTF-16 \`jobId\`. For each job, select the feasible placement \`(lane, s)\` (satisfying C3) with the smallest start tick \`s\`; if multiple lanes achieve that same smallest \`s\`, select the smallest integer \`lane\` (\`0 .. lanes - 1\`).
- **C3 (Joint blackout, lane & window feasibility)**: A placement \`(lane, s)\` for a job of length \`duration\` is feasible iff \`s >= earliest\`, \`s + duration <= deadline\`, \`[s, s + duration)\` overlaps zero blackout intervals in \`calendar.blackouts\`, and \`[s, s + duration)\` overlaps zero previously scheduled jobs on that \`lane\`.
- **C4 (Unplaceable jobs)**: If no \`(lane, s)\` satisfies C3 for a job, record \`{ jobId, scheduled: false, lane: null, start: null, end: null }\` without consuming capacity on any lane.
- **C5 (Per-lane busy tick totals)**: For each lane \`0 .. lanes - 1\`, \`busyTicks\` equals the sum of \`duration\` across all jobs scheduled onto that lane.
- **C6 (Immutability & sorted output)**: Never mutate \`calendar\` or \`jobs\`. Return \`{ placements, laneUtilization }\` where \`placements\` lists all jobs sorted by ascending UTF-16 \`jobId\` as \`{ jobId, scheduled, lane, start, end }\` (\`end = start + duration\` when scheduled) and \`laneUtilization\` lists \`{ lane, busyTicks }\` for \`lane = 0 .. lanes - 1\` in ascending lane order.`;

const CRON_BLACKOUT_BUG = `function normalizeBlackouts(blackouts) {
  if (blackouts.length === 0) return [];
  const sorted = blackouts
    .map((b) => ({ start: b.start, end: b.end }))
    .sort((a, b) => (a.start - b.start) || (a.end - b.end));

  const merged = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) prev.end = curr.end;
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

function intervalsCollide(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function shiftPastLaneBookings(laneBookings, initialStart, duration) {
  let candidate = initialStart;
  for (let i = 0; i < laneBookings.length; i += 1) {
    const booked = laneBookings[i];
    if (intervalsCollide(candidate, candidate + duration, booked.start, booked.end)) {
      candidate = booked.end;
    }
  }
  return candidate;
}

function shiftPastBlackoutWindows(mergedBlackouts, initialStart, duration) {
  let candidate = initialStart;
  for (let i = 0; i < mergedBlackouts.length; i += 1) {
    const win = mergedBlackouts[i];
    if (intervalsCollide(candidate, candidate + duration, win.start, win.end)) {
      candidate = win.end;
    }
  }
  return candidate;
}

function insertLaneBookingSorted(laneBookings, start, end) {
  let idx = 0;
  while (idx < laneBookings.length && laneBookings[idx].start < start) {
    idx += 1;
  }
  laneBookings.splice(idx, 0, { start, end });
}

function findBestPlacementForJob(laneSchedules, mergedBlackouts, job) {
  let winningLane = null;
  let winningStart = null;

  for (let lane = 0; lane < laneSchedules.length; lane += 1) {
    const afterLane = shiftPastLaneBookings(
      laneSchedules[lane],
      job.earliest,
      job.duration
    );
    const candidateStart = shiftPastBlackoutWindows(
      mergedBlackouts,
      afterLane,
      job.duration
    );

    if (candidateStart + job.duration <= job.deadline) {
      if (
        winningStart === null ||
        candidateStart < winningStart ||
        (candidateStart === winningStart && lane < winningLane)
      ) {
        winningStart = candidateStart;
        winningLane = lane;
      }
    }
  }

  return winningStart === null ? null : { lane: winningLane, start: winningStart };
}

function scheduleMaintenanceJobs(calendar, jobs) {
  const mergedBlackouts = normalizeBlackouts(calendar.blackouts);
  const laneSchedules = Array.from({ length: calendar.lanes }, () => []);
  const queue = jobs
    .map((j) => ({ ...j }))
    .sort((a, b) => (b.priority - a.priority) || (a.jobId < b.jobId ? -1 : 1));

  const placements = new Array(queue.length);
  for (let i = 0; i < queue.length; i += 1) {
    const job = queue[i];
    const choice = findBestPlacementForJob(laneSchedules, mergedBlackouts, job);
    if (!choice) {
      placements[i] = {
        jobId: job.jobId,
        scheduled: false,
        lane: null,
        start: null,
        end: null,
      };
    } else {
      const end = choice.start + job.duration;
      insertLaneBookingSorted(laneSchedules[choice.lane], choice.start, end);
      placements[i] = {
        jobId: job.jobId,
        scheduled: true,
        lane: choice.lane,
        start: choice.start,
        end,
      };
    }
  }

  placements.sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  const laneUtilization = laneSchedules.map((bookings, lane) => {
    let busyTicks = 0;
    for (let i = 0; i < bookings.length; i += 1) {
      busyTicks += bookings[i].end - bookings[i].start;
    }
    return { lane, busyTicks };
  });

  return { placements, laneUtilization };
}`;

const CRON_BLACKOUT_OK = `const HORIZON_MAX = 50000;

function subtractCutFromFreeList(freeList, cutStart, cutEnd) {
  const next = [];
  for (let i = 0; i < freeList.length; i += 1) {
    const seg = freeList[i];
    if (seg.hi <= cutStart || seg.lo >= cutEnd) {
      next.push(seg);
    } else {
      if (seg.lo < cutStart) {
        next.push({ lo: seg.lo, hi: cutStart });
      }
      if (cutEnd < seg.hi) {
        next.push({ lo: cutEnd, hi: seg.hi });
      }
    }
  }
  return next;
}

function buildInitialFreeWindows(blackouts) {
  let base = [{ lo: 0, hi: HORIZON_MAX }];
  for (let i = 0; i < blackouts.length; i += 1) {
    base = subtractCutFromFreeList(base, blackouts[i].start, blackouts[i].end);
  }
  return base;
}

function queryLaneFreeList(freeList, earliest, deadline, duration) {
  for (let i = 0; i < freeList.length; i += 1) {
    const seg = freeList[i];
    const lo = seg.lo > earliest ? seg.lo : earliest;
    const hi = seg.hi < deadline ? seg.hi : deadline;
    if (hi - lo >= duration) {
      return lo;
    }
  }
  return null;
}

function scheduleMaintenanceJobs(calendar, jobs) {
  const templateFree = buildInitialFreeWindows(calendar.blackouts);
  const laneFree = Array.from({ length: calendar.lanes }, () =>
    templateFree.map((s) => ({ lo: s.lo, hi: s.hi }))
  );
  const laneBusyTicks = new Int32Array(calendar.lanes);

  const ordered = jobs
    .slice()
    .sort((a, b) => (b.priority - a.priority) || (a.jobId < b.jobId ? -1 : 1));

  const placements = ordered.map((job) => {
    let bestTick = null;
    let bestLane = -1;

    for (let l = 0; l < calendar.lanes; l += 1) {
      const tick = queryLaneFreeList(
        laneFree[l],
        job.earliest,
        job.deadline,
        job.duration
      );
      if (tick !== null && (bestTick === null || tick < bestTick)) {
        bestTick = tick;
        bestLane = l;
      }
    }

    if (bestTick === null) {
      return {
        jobId: job.jobId,
        scheduled: false,
        lane: null,
        start: null,
        end: null,
      };
    }

    const finish = bestTick + job.duration;
    laneFree[bestLane] = subtractCutFromFreeList(laneFree[bestLane], bestTick, finish);
    laneBusyTicks[bestLane] += job.duration;

    return {
      jobId: job.jobId,
      scheduled: true,
      lane: bestLane,
      start: bestTick,
      end: finish,
    };
  });

  placements.sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  const laneUtilization = Array.from({ length: calendar.lanes }, (_, lane) => ({
    lane,
    busyTicks: laneBusyTicks[lane],
  }));

  return { placements, laneUtilization };
}`;

// ---------------------------------------------------------------------------
// Domain 2: shard-rebalance (planShardMigration)
// ---------------------------------------------------------------------------
const SHARD_REBALANCE_SPEC = `Function signature: \`planShardMigration(cluster, events)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`cluster\`: \`{ shards, tenants }\` where:
  - \`shards\`: array of \`1..12\` shard objects \`{ shardId, capacity, draining }\` (\`shardId\`: unique lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`capacity\`: integer in \`1..10000\`; \`draining\`: boolean).
  - \`tenants\`: array of \`0..25\` tenant objects \`{ tenantId, weight, group, currentShard, pinned }\` (\`tenantId\`: unique lowercase slug; \`weight\`: integer in \`1..5000\`; \`group\`: \`""\` or lowercase slug; \`currentShard\`: existing \`shardId\`; \`pinned\`: boolean). Initial placements respect all capacity and non-empty group anti-affinity rules.
- \`events\`: array of \`0..25\` event objects, each one of:
  - \`{ type: "drain_shard", shardId: string }\`
  - \`{ type: "add_tenant", tenantId: string, weight: number, group: string, pinned: boolean }\` (\`tenantId\` fresh unique lowercase slug; \`weight\` in \`1..5000\`; \`group\` \`""\` or lowercase slug)
  - \`{ type: "rebalance", maxMoves: number }\` (\`maxMoves\` integer in \`0..25\`)

Behavioral contract clauses:
- **C1 (Shard drain transition)**: \`"drain_shard"\` marks \`shardId\` with \`draining = true\` and records \`{ type: "drain_shard", status: "draining", moved: 0 }\`, or \`{ type: "drain_shard", status: "unknown_shard", moved: 0 }\` if \`shardId\` does not exist.
- **C2 (Best-fit free capacity selection)**: Whenever selecting a destination shard for \`"add_tenant"\` or a single migration step in \`"rebalance"\`, choose among all shards satisfying C3 the shard with the largest current free capacity (\`capacity - usedWeight\`), breaking ties by ascending UTF-16 \`shardId\`.
- **C3 (Destination shard feasibility & group anti-affinity)**: A shard \`S\` can accept a tenant of \`(weight, group)\` iff \`S.draining === false\`, \`S.usedWeight + weight <= S.capacity\`, and either \`group === ""\` (empty-string group carries no anti-affinity restriction and allows any number of ungrouped tenants on the same shard) or \`S\` currently hosts zero tenants with that same non-empty \`group\`.
- **C4 (\`"add_tenant"\` & sequential \`"rebalance"\` execution)**:
  - \`"add_tenant"\` places the tenant on the winning shard \`S\` per C2–C3 and records \`{ type: "add_tenant", status: S.shardId, moved: 0 }\`, or rejects without adding the tenant and records \`{ type: "add_tenant", status: "unplaced", moved: 0 }\` if no shard satisfies C3.
  - \`"rebalance"\` identifies all currently placed tenants with \`pinned === false\` whose current shard has \`draining === true\`, ordered by descending \`weight\` then ascending UTF-16 \`tenantId\`. Iterating through that ordered list while \`moved < maxMoves\`, if at least one shard satisfies C3 (evaluated against live shard weights and live hosted groups updated immediately after each move), relocate the tenant to the winning shard per C2, increment \`moved += 1\`, and continue; if no shard satisfies C3 for a tenant, leave it in place and continue inspecting remaining eligible tenants. Record \`{ type: "rebalance", status: "completed", moved }\`.
- **C5 (Pinned tenant stability)**: Tenants with \`pinned === true\` never relocate during \`"rebalance"\`, even when hosted on a draining shard.
- **C6 (Immutability & sorted cluster summary)**: Never mutate \`cluster\` or \`events\`. Return \`{ eventOutcomes, shards }\` where \`shards\` lists all shards sorted by ascending UTF-16 \`shardId\` as \`{ shardId, usedWeight, tenants }\` (\`tenants\` sorted by ascending UTF-16 \`tenantId\`).`;

const SHARD_REBALANCE_BUG = `function initializeClusterState(cluster) {
  const shardMap = new Map();
  for (let i = 0; i < cluster.shards.length; i += 1) {
    const s = cluster.shards[i];
    shardMap.set(s.shardId, {
      shardId: s.shardId,
      capacity: s.capacity,
      draining: Boolean(s.draining),
      usedWeight: 0,
      tenantIds: new Set(),
      activeGroups: new Set(),
    });
  }

  const tenantMap = new Map();
  for (let i = 0; i < cluster.tenants.length; i += 1) {
    const t = cluster.tenants[i];
    const shard = shardMap.get(t.currentShard);
    shard.usedWeight += t.weight;
    shard.tenantIds.add(t.tenantId);
    if (t.group !== '') {
      shard.activeGroups.add(t.group);
    }
    tenantMap.set(t.tenantId, {
      tenantId: t.tenantId,
      weight: t.weight,
      group: t.group,
      currentShard: t.currentShard,
      pinned: Boolean(t.pinned),
    });
  }

  return { shardMap, tenantMap };
}

function canShardAcceptTenant(shard, weight, group) {
  if (shard.draining) return false;
  if (shard.usedWeight + weight > shard.capacity) return false;
  if (shard.activeGroups.has(group)) return false;
  return true;
}

function chooseDestinationShard(shardMap, weight, group) {
  let winner = null;
  let winnerFree = -1;

  for (const shard of shardMap.values()) {
    if (!canShardAcceptTenant(shard, weight, group)) {
      continue;
    }
    const free = shard.capacity - shard.usedWeight;
    if (
      winner === null ||
      free > winnerFree ||
      (free === winnerFree && shard.shardId < winner.shardId)
    ) {
      winner = shard;
      winnerFree = free;
    }
  }
  return winner;
}

function attachNewTenant(state, ev) {
  const target = chooseDestinationShard(state.shardMap, ev.weight, ev.group);
  if (!target) {
    return { type: 'add_tenant', status: 'unplaced', moved: 0 };
  }

  target.usedWeight += ev.weight;
  target.tenantIds.add(ev.tenantId);
  if (ev.group !== '') {
    target.activeGroups.add(ev.group);
  }

  state.tenantMap.set(ev.tenantId, {
    tenantId: ev.tenantId,
    weight: ev.weight,
    group: ev.group,
    currentShard: target.shardId,
    pinned: Boolean(ev.pinned),
  });

  return { type: 'add_tenant', status: target.shardId, moved: 0 };
}

function relocateDrainingTenants(state, maxMoves) {
  const candidates = [];
  for (const t of state.tenantMap.values()) {
    const host = state.shardMap.get(t.currentShard);
    if (!t.pinned && host.draining) {
      candidates.push(t);
    }
  }

  candidates.sort((a, b) => (b.weight - a.weight) || (a.tenantId < b.tenantId ? -1 : 1));

  let moved = 0;
  for (let i = 0; i < candidates.length && moved < maxMoves; i += 1) {
    const tenant = candidates[i];
    const dest = chooseDestinationShard(state.shardMap, tenant.weight, tenant.group);
    if (!dest) continue;

    const src = state.shardMap.get(tenant.currentShard);
    src.usedWeight -= tenant.weight;
    src.tenantIds.delete(tenant.tenantId);
    src.activeGroups.delete(tenant.group);

    dest.usedWeight += tenant.weight;
    dest.tenantIds.add(tenant.tenantId);
    dest.activeGroups.add(tenant.group);
    tenant.currentShard = dest.shardId;
    moved += 1;
  }

  return { type: 'rebalance', status: 'completed', moved };
}

function planShardMigration(cluster, events) {
  const state = initializeClusterState(cluster);
  const eventOutcomes = new Array(events.length);

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    if (ev.type === 'drain_shard') {
      const sh = state.shardMap.get(ev.shardId);
      if (!sh) {
        eventOutcomes[i] = { type: 'drain_shard', status: 'unknown_shard', moved: 0 };
      } else {
        sh.draining = true;
        eventOutcomes[i] = { type: 'drain_shard', status: 'draining', moved: 0 };
      }
    } else if (ev.type === 'add_tenant') {
      eventOutcomes[i] = attachNewTenant(state, ev);
    } else {
      eventOutcomes[i] = relocateDrainingTenants(state, ev.maxMoves);
    }
  }

  const shards = Array.from(state.shardMap.values())
    .sort((a, b) => (a.shardId < b.shardId ? -1 : a.shardId > b.shardId ? 1 : 0))
    .map((sh) => ({
      shardId: sh.shardId,
      usedWeight: sh.usedWeight,
      tenants: Array.from(sh.tenantIds).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    }));

  return { eventOutcomes, shards };
}`;

const SHARD_REBALANCE_OK = `function compileAssignmentMatrix(cluster) {
  const sortedShards = cluster.shards
    .map((s) => ({
      shardId: s.shardId,
      cap: s.capacity,
      draining: Boolean(s.draining),
    }))
    .sort((a, b) => (a.shardId < b.shardId ? -1 : a.shardId > b.shardId ? 1 : 0));

  const shardIdxById = new Map();
  for (let i = 0; i < sortedShards.length; i += 1) {
    shardIdxById.set(sortedShards[i].shardId, i);
  }

  const records = cluster.tenants.map((t) => ({
    id: t.tenantId,
    w: t.weight,
    grp: t.group,
    pinned: Boolean(t.pinned),
    hostIdx: shardIdxById.get(t.currentShard),
  }));

  return { sortedShards, shardIdxById, records };
}

function measureShardAtMoment(matrix, sIdx, probeGroup) {
  let used = 0;
  let conflict = false;
  const checkGroup = probeGroup.length > 0;

  for (let i = 0; i < matrix.records.length; i += 1) {
    const rec = matrix.records[i];
    if (rec.hostIdx === sIdx) {
      used += rec.w;
      if (checkGroup && rec.grp === probeGroup) {
        conflict = true;
      }
    }
  }
  return { used, conflict };
}

function scanBestTargetIdx(matrix, weight, group) {
  let bestIdx = -1;
  let bestNegSlack = 1;

  for (let sIdx = 0; sIdx < matrix.sortedShards.length; sIdx += 1) {
    const sh = matrix.sortedShards[sIdx];
    if (sh.draining) continue;
    const { used, conflict } = measureShardAtMoment(matrix, sIdx, group);
    if (conflict || used + weight > sh.cap) continue;

    const negSlack = used - sh.cap;
    if (bestIdx === -1 || negSlack < bestNegSlack) {
      bestIdx = sIdx;
      bestNegSlack = negSlack;
    }
  }
  return bestIdx;
}

function planShardMigration(cluster, events) {
  const matrix = compileAssignmentMatrix(cluster);
  const eventOutcomes = events.map((ev) => {
    if (ev.type === 'drain_shard') {
      const idx = matrix.shardIdxById.get(ev.shardId);
      if (idx === undefined) {
        return { type: 'drain_shard', status: 'unknown_shard', moved: 0 };
      }
      matrix.sortedShards[idx].draining = true;
      return { type: 'drain_shard', status: 'draining', moved: 0 };
    }

    if (ev.type === 'add_tenant') {
      const dstIdx = scanBestTargetIdx(matrix, ev.weight, ev.group);
      if (dstIdx < 0) {
        return { type: 'add_tenant', status: 'unplaced', moved: 0 };
      }
      matrix.records.push({
        id: ev.tenantId,
        w: ev.weight,
        grp: ev.group,
        pinned: Boolean(ev.pinned),
        hostIdx: dstIdx,
      });
      return {
        type: 'add_tenant',
        status: matrix.sortedShards[dstIdx].shardId,
        moved: 0,
      };
    }

    const movable = [];
    for (let i = 0; i < matrix.records.length; i += 1) {
      const r = matrix.records[i];
      if (!r.pinned && matrix.sortedShards[r.hostIdx].draining) {
        movable.push(r);
      }
    }
    movable.sort((a, b) => (b.w - a.w) || (a.id < b.id ? -1 : 1));

    let moved = 0;
    for (let i = 0; i < movable.length && moved < ev.maxMoves; i += 1) {
      const r = movable[i];
      const dstIdx = scanBestTargetIdx(matrix, r.w, r.grp);
      if (dstIdx >= 0) {
        r.hostIdx = dstIdx;
        moved += 1;
      }
    }
    return { type: 'rebalance', status: 'completed', moved };
  });

  const shards = matrix.sortedShards.map((sh, sIdx) => {
    let usedWeight = 0;
    const tenants = [];
    for (let i = 0; i < matrix.records.length; i += 1) {
      const r = matrix.records[i];
      if (r.hostIdx === sIdx) {
        usedWeight += r.w;
        tenants.push(r.id);
      }
    }
    tenants.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return { shardId: sh.shardId, usedWeight, tenants };
  });

  return { eventOutcomes, shards };
}`;

// ---------------------------------------------------------------------------
// Domain 3: promo-stack (calculateCartSettlement)
// ---------------------------------------------------------------------------
const PROMO_STACK_SPEC = `Function signature: \`calculateCartSettlement(catalog, cart, coupons)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`catalog\`: array of \`1..20\` product descriptors \`{ sku, category, unitCents, taxBps }\` (\`sku\`: unique lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`category\`: lowercase slug; \`unitCents\`: integer in \`1..10000\`; \`taxBps\`: integer in \`0..2500\`).
- \`cart\`: \`{ items }\` where \`items\` is an array of \`0..30\` entries \`{ sku, qty }\` (\`qty\`: integer in \`1..100\`; \`sku\` may or may not exist in \`catalog\`).
- \`coupons\`: array of \`0..15\` coupon objects \`{ code, priority, kind, category, value, minSubtotalCents, exclusive }\`:
  - \`code\`: uppercase/lowercase ASCII slug (\`/^[A-Za-z0-9_-]{1,16}$/\`); \`priority\`: integer in \`1..1000\`; \`exclusive\`: boolean; \`minSubtotalCents\`: integer in \`0..100000\`.
  - \`kind\`: \`"category_pct"\` (\`category\` is a lowercase slug, \`value\` is integer percent \`1..100\`) or \`"cart_fixed"\` (\`value\` is integer cents \`1..10000\`).

Behavioral contract clauses:
- **C1 (SKU consolidation & unknown SKU filtering)**: Ignore cart entries whose \`sku\` is absent from \`catalog\`. Merge multiple entries for the same \`sku\` into a single line by summing \`qty\`, with initial remaining balance \`remCents = unitCents * totalQty\`.
- **C2 (Coupon deduplication & evaluation order)**: Deduplicate \`coupons\` by exact \`code\` keeping only the first occurrence in \`coupons\`, then evaluate candidate coupons in descending \`priority\`, breaking ties by ascending UTF-16 \`code\`.
- **C3 (Exclusivity & remaining-subtotal threshold)**: If an \`exclusive === true\` coupon has already applied, no further coupons can apply; an \`exclusive === true\` coupon cannot apply if any prior coupon has already applied. Check \`minSubtotalCents\` against the current remaining post-discount subtotal of the coupon's scope (matching-category lines for \`"category_pct"\`, all cart lines for \`"cart_fixed"\`): if current scope subtotal \`=== 0\` or \`< minSubtotalCents\`, or if the coupon yields \`0\` total discount cents across all lines, skip it (a skipped coupon is not added to \`appliedCoupons\` and does not trigger exclusivity).
- **C4 (Line discount calculation & Hamilton allocation)**:
  - For \`"category_pct"\`: each line in \`coupon.category\` with \`remCents > 0\` receives discount \`Math.floor((remCents * value) / 100)\`.
  - For \`"cart_fixed"\`: let \`D = Math.min(value, cartRemainingCents)\`. Distribute \`D\` across all lines currently having \`remCents > 0\` proportional to each line's current \`remCents\`: each active line gets \`Math.floor((remCents * D) / cartRemainingCents)\`, and the leftover cents are distributed \`+1\` cent each by descending \`(remCents * D) % cartRemainingCents\`, breaking ties by ascending UTF-16 \`sku\`.
- **C5 (Half-up basis-point tax on net line amounts)**: After all coupons complete, each consolidated line's tax is \`taxCents = Math.floor((netCents * taxBps + 5000) / 10000)\` where \`netCents\` is the line's final \`remCents\`, and \`totalPayableCents\` is the sum of \`netCents + taxCents\` across all consolidated lines.
- **C6 (Immutability & output format)**: Never mutate \`catalog\`, \`cart\`, or \`coupons\`. Return \`{ appliedCoupons, lines, totalPayableCents }\` where \`appliedCoupons\` lists applied coupon codes in application order and \`lines\` lists consolidated lines sorted by ascending UTF-16 \`sku\` as \`{ sku, netCents, taxCents }\`.`;

const PROMO_STACK_BUG = `function buildConsolidatedLines(catalog, cart) {
  const productBySku = new Map();
  for (let i = 0; i < catalog.length; i += 1) {
    productBySku.set(catalog[i].sku, catalog[i]);
  }

  const totalsBySku = new Map();
  for (let i = 0; i < cart.items.length; i += 1) {
    const entry = cart.items[i];
    if (!productBySku.has(entry.sku)) continue;
    totalsBySku.set(entry.sku, (totalsBySku.get(entry.sku) || 0) + entry.qty);
  }

  const skus = Array.from(totalsBySku.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return skus.map((sku) => {
    const prod = productBySku.get(sku);
    const gross = prod.unitCents * totalsBySku.get(sku);
    return {
      sku,
      category: prod.category,
      taxBps: prod.taxBps,
      grossCents: gross,
      remainingCents: gross,
    };
  });
}

function prepareOrderedCoupons(coupons) {
  const seen = new Set();
  const unique = [];
  for (let i = 0; i < coupons.length; i += 1) {
    const c = coupons[i];
    if (seen.has(c.code)) continue;
    seen.add(c.code);
    unique.push(c);
  }
  unique.sort((a, b) => (b.priority - a.priority) || (a.code < b.code ? -1 : 1));
  return unique;
}

function applyCategoryPercentage(lines, coupon) {
  const targets = [];
  let categorySubtotal = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.category === coupon.category && line.remainingCents > 0) {
      targets.push(line);
      categorySubtotal += line.remainingCents;
    }
  }

  if (categorySubtotal === 0 || categorySubtotal < coupon.minSubtotalCents) {
    return 0;
  }

  const reductions = targets.map((line) =>
    Math.floor((line.remainingCents * coupon.value) / 100)
  );
  let totalDiscount = 0;
  for (let i = 0; i < reductions.length; i += 1) {
    totalDiscount += reductions[i];
  }
  if (totalDiscount <= 0) return 0;

  for (let i = 0; i < targets.length; i += 1) {
    targets[i].remainingCents -= reductions[i];
  }
  return totalDiscount;
}

function applyCartFixedPool(lines, coupon) {
  const active = [];
  let cartRemaining = 0;
  let activeGrossBasis = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].remainingCents > 0) {
      active.push(lines[i]);
      cartRemaining += lines[i].remainingCents;
      activeGrossBasis += lines[i].grossCents;
    }
  }

  if (cartRemaining === 0 || cartRemaining < coupon.minSubtotalCents) {
    return 0;
  }

  const pool = Math.min(coupon.value, cartRemaining);
  if (pool <= 0) return 0;

  let distributed = 0;
  const buckets = active.map((line) => {
    const num = line.grossCents * pool;
    const share = Math.floor(num / activeGrossBasis);
    const rem = num % activeGrossBasis;
    distributed += share;
    return { line, share, rem };
  });

  buckets.sort((a, b) => (b.rem - a.rem) || (a.line.sku < b.line.sku ? -1 : 1));
  const leftover = pool - distributed;
  for (let i = 0; i < leftover; i += 1) {
    buckets[i].share += 1;
  }

  let actualCut = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    const line = buckets[i].line;
    const cut = Math.min(line.remainingCents, buckets[i].share);
    line.remainingCents -= cut;
    actualCut += cut;
  }
  return actualCut;
}

function calculateCartSettlement(catalog, cart, coupons) {
  const lines = buildConsolidatedLines(catalog, cart);
  const orderedCoupons = prepareOrderedCoupons(coupons);
  const appliedCoupons = [];
  let exclusiveLocked = false;

  for (let i = 0; i < orderedCoupons.length; i += 1) {
    if (exclusiveLocked) break;
    const cp = orderedCoupons[i];
    if (cp.exclusive && appliedCoupons.length > 0) continue;

    const granted = cp.kind === 'category_pct'
      ? applyCategoryPercentage(lines, cp)
      : applyCartFixedPool(lines, cp);

    if (granted > 0) {
      appliedCoupons.push(cp.code);
      if (cp.exclusive) {
        exclusiveLocked = true;
      }
    }
  }

  let totalPayableCents = 0;
  const summaryLines = lines.map((line) => {
    const netCents = line.remainingCents;
    const taxCents = Math.floor((netCents * line.taxBps + 5000) / 10000);
    totalPayableCents += netCents + taxCents;
    return { sku: line.sku, netCents, taxCents };
  });

  return { appliedCoupons, lines: summaryLines, totalPayableCents };
}`;

const PROMO_STACK_OK = `function ingestImmutableBasket(catalog, cart) {
  const meta = new Map(catalog.map((p) => [p.sku, p]));
  const counts = new Map();

  for (let i = 0; i < cart.items.length; i += 1) {
    const row = cart.items[i];
    if (meta.has(row.sku)) {
      counts.set(row.sku, (counts.get(row.sku) || 0) + row.qty);
    }
  }

  const skus = Array.from(counts.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const items = skus.map((sku, idx) => {
    const p = meta.get(sku);
    return {
      idx,
      sku,
      cat: p.category,
      bps: p.taxBps,
    };
  });
  const balances = Int32Array.from(skus.map((sku) => meta.get(sku).unitCents * counts.get(sku)));
  return { items, balances };
}

function rankUniqueCoupons(coupons) {
  const firstByCode = new Map();
  for (let i = 0; i < coupons.length; i += 1) {
    if (!firstByCode.has(coupons[i].code)) {
      firstByCode.set(coupons[i].code, coupons[i]);
    }
  }
  return Array.from(firstByCode.values()).sort(
    (a, b) => (b.priority - a.priority) || (a.code < b.code ? -1 : 1)
  );
}

function stepCouponFold(items, balances, cp) {
  const nextBalances = Int32Array.from(balances);

  if (cp.kind === 'category_pct') {
    let sub = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].cat === cp.category && balances[i] > 0) {
        sub += balances[i];
      }
    }
    if (sub === 0 || sub < cp.minSubtotalCents) return null;

    let saved = 0;
    for (let i = 0; i < items.length; i += 1) {
      if (items[i].cat === cp.category && balances[i] > 0) {
        const cut = Math.floor((balances[i] * cp.value) / 100);
        nextBalances[i] -= cut;
        saved += cut;
      }
    }
    return saved > 0 ? nextBalances : null;
  }

  let totalRem = 0;
  const liveIndices = [];
  for (let i = 0; i < items.length; i += 1) {
    if (balances[i] > 0) {
      totalRem += balances[i];
      liveIndices.push(i);
    }
  }
  if (totalRem === 0 || totalRem < cp.minSubtotalCents) return null;

  const pool = cp.value < totalRem ? cp.value : totalRem;
  if (pool <= 0) return null;

  let baseSum = 0;
  const remainders = liveIndices.map((idx) => {
    const prod = balances[idx] * pool;
    const base = Math.floor(prod / totalRem);
    const mod = prod - base * totalRem;
    nextBalances[idx] -= base;
    baseSum += base;
    return { idx, mod };
  });

  remainders.sort((a, b) => (b.mod - a.mod) || (a.idx - b.idx));
  const remCents = pool - baseSum;
  for (let k = 0; k < remCents; k += 1) {
    nextBalances[remainders[k].idx] -= 1;
  }
  return nextBalances;
}

function calculateCartSettlement(catalog, cart, coupons) {
  const { items, balances: initBalances } = ingestImmutableBasket(catalog, cart);
  const schedule = rankUniqueCoupons(coupons);

  let currentBalances = initBalances;
  const appliedCoupons = [];
  let sealed = false;

  for (let i = 0; i < schedule.length && !sealed; i += 1) {
    const cp = schedule[i];
    if (cp.exclusive && appliedCoupons.length > 0) continue;
    const maybeNext = stepCouponFold(items, currentBalances, cp);
    if (maybeNext !== null) {
      currentBalances = maybeNext;
      appliedCoupons.push(cp.code);
      if (cp.exclusive) sealed = true;
    }
  }

  let totalPayableCents = 0;
  const lines = items.map((it, idx) => {
    const netCents = currentBalances[idx];
    const taxCents = Math.floor((netCents * it.bps + 5000) / 10000);
    totalPayableCents += netCents + taxCents;
    return { sku: it.sku, netCents, taxCents };
  });

  return { appliedCoupons, lines, totalPayableCents };
}`;

// ---------------------------------------------------------------------------
// Domain 4: stream-join (correlateEventStreams)
// ---------------------------------------------------------------------------
const STREAM_JOIN_SPEC = `Function signature: \`correlateEventStreams(config, records)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`config\`: \`{ maxOutOfOrderMs, joinWindowMs }\` where both fields are integers in \`1..50000\`.
- \`records\`: array of \`0..40\` arrival records \`{ stream, id, joinKey, eventTs }\`:
  - \`stream\`: \`"left" | "right"\`.
  - \`id\`: lowercase slug (\`/^[a-z][a-z0-9_-]{0,16}$/\`).
  - \`joinKey\`: non-empty ASCII string whose trimmed lowercase form is non-empty.
  - \`eventTs\`: integer in \`0..100000\`.

Behavioral contract clauses:
- **C1 (Key canonicalization & per-stream ID scope)**: Normalize \`joinKey\` via standard JS \`.trim().toLowerCase()\`. Duplicate \`id\` detection is scoped independently within \`"left"\` and within \`"right"\` (the same \`id\` string appearing once on \`"left"\` and once on \`"right"\` is allowed).
- **C2 (Watermark update & late-arrival drop)**: Upon receiving each record, first update the global watermark \`watermark = Math.max(previousWatermark, record.eventTs - config.maxOutOfOrderMs)\` (starting from \`-Infinity\` before the first record). If \`record.eventTs < watermark\`, classify the record as \`"late_dropped"\` and ignore it without storing it, recording its \`id\`, or emitting matches.
- **C3 (Duplicate suppression & inclusive symmetric temporal join)**: For a non-late record, if \`record.id\` was already accepted earlier on the same \`stream\`, classify as \`"duplicate_id"\` and ignore it. Otherwise classify as \`"accepted"\`, retain it for future opposite-stream joins, and pair it with every previously accepted record from the opposite \`stream\` that shares the same canonical \`joinKey\` and satisfies \`Math.abs(record.eventTs - opposite.eventTs) <= config.joinWindowMs\` (inclusive of \`deltaMs === config.joinWindowMs\`, including opposite-stream records with \`opposite.eventTs < watermark\` whenever \`Math.abs(record.eventTs - opposite.eventTs) <= config.joinWindowMs\`).
- **C4 (Per-arrival match ordering)**: When a newly accepted record matches multiple opposite-stream records, append those matches ordered by ascending \`opposite.eventTs\`, breaking ties by ascending UTF-16 \`opposite.id\`.
- **C5 (Match record shape)**: Each emitted match object has exact fields \`{ leftId, rightId, joinKey, deltaMs }\` where \`leftId\` is the \`"left"\` record's \`id\`, \`rightId\` is the \`"right"\` record's \`id\`, \`joinKey\` is canonicalized, and \`deltaMs = Math.abs(leftTs - rightTs)\`.
- **C6 (Immutability & return payload)**: Never mutate \`config\` or \`records\`. Return \`{ recordStatuses, matches }\` where \`recordStatuses\` lists \`"late_dropped"\`, \`"duplicate_id"\`, or \`"accepted"\` per input record in arrival order.`;

const STREAM_JOIN_BUG = `function canonJoinKey(raw) {
  return String(raw).trim().toLowerCase();
}

function ensureKeyBucket(partitions, key) {
  let bucket = partitions.get(key);
  if (!bucket) {
    bucket = {
      left: [],
      right: [],
    };
    partitions.set(key, bucket);
  }
  return bucket;
}

function evictExpiredFromPartitions(partitions, watermark, joinWindowMs) {
  const retentionFloor = watermark - joinWindowMs;
  for (const bucket of partitions.values()) {
    bucket.left = bucket.left.filter((rec) => rec.eventTs > retentionFloor);
    bucket.right = bucket.right.filter((rec) => rec.eventTs > retentionFloor);
  }
}

function collectOrderedMatches(arrival, oppositeList, canonicalKey, joinWindowMs) {
  const candidates = [];
  for (let i = 0; i < oppositeList.length; i += 1) {
    const other = oppositeList[i];
    const diff = Math.abs(arrival.eventTs - other.eventTs);
    if (diff <= joinWindowMs) {
      candidates.push(other);
    }
  }

  candidates.sort((a, b) => (a.eventTs - b.eventTs) || (a.id < b.id ? -1 : 1));

  return candidates.map((other) => ({
    leftId: arrival.stream === 'left' ? arrival.id : other.id,
    rightId: arrival.stream === 'right' ? arrival.id : other.id,
    joinKey: canonicalKey,
    deltaMs: Math.abs(arrival.eventTs - other.eventTs),
  }));
}

function correlateEventStreams(config, records) {
  let watermark = -Infinity;
  const acceptedIds = {
    left: new Set(),
    right: new Set(),
  };
  const partitions = new Map();
  const recordStatuses = new Array(records.length);
  const matches = [];

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    const candidateWm = rec.eventTs - config.maxOutOfOrderMs;
    if (candidateWm > watermark) {
      watermark = candidateWm;
      evictExpiredFromPartitions(partitions, watermark, config.joinWindowMs);
    }

    if (rec.eventTs < watermark) {
      recordStatuses[i] = 'late_dropped';
      continue;
    }

    const streamSet = acceptedIds[rec.stream];
    if (streamSet.has(rec.id)) {
      recordStatuses[i] = 'duplicate_id';
      continue;
    }
    streamSet.add(rec.id);
    recordStatuses[i] = 'accepted';

    const key = canonJoinKey(rec.joinKey);
    const bucket = ensureKeyBucket(partitions, key);
    const oppositeList = rec.stream === 'left' ? bucket.right : bucket.left;
    const ownList = rec.stream === 'left' ? bucket.left : bucket.right;

    const emitted = collectOrderedMatches(rec, oppositeList, key, config.joinWindowMs);
    for (let j = 0; j < emitted.length; j += 1) {
      matches.push(emitted[j]);
    }

    ownList.push({
      id: rec.id,
      eventTs: rec.eventTs,
    });
  }

  return { recordStatuses, matches };
}`;

const STREAM_JOIN_OK = `function normalizeKey(k) {
  return String(k).trim().toLowerCase();
}

function compareStored(a, b) {
  if (a.ts !== b.ts) return a.ts - b.ts;
  return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
}

function insertSortedEntry(arr, entry) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareStored(arr[mid], entry) <= 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  arr.splice(lo, 0, entry);
}

function lowerBoundTs(arr, minTs) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid].ts < minTs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function correlateEventStreams(config, records) {
  let wm = -1000000000;
  const seenBySide = [new Set(), new Set()];
  const indexByKey = new Map();
  const recordStatuses = new Array(records.length);
  const matches = [];

  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    const stepWm = r.eventTs - config.maxOutOfOrderMs;
    if (stepWm > wm) wm = stepWm;

    if (r.eventTs < wm) {
      recordStatuses[i] = 'late_dropped';
      continue;
    }

    const sideBit = r.stream === 'left' ? 0 : 1;
    if (seenBySide[sideBit].has(r.id)) {
      recordStatuses[i] = 'duplicate_id';
      continue;
    }
    seenBySide[sideBit].add(r.id);
    recordStatuses[i] = 'accepted';

    const key = normalizeKey(r.joinKey);
    let pair = indexByKey.get(key);
    if (!pair) {
      pair = [[], []];
      indexByKey.set(key, pair);
    }

    const oppArr = pair[1 ^ sideBit];
    const minTs = r.eventTs - config.joinWindowMs;
    const maxTs = r.eventTs + config.joinWindowMs;
    let cursor = lowerBoundTs(oppArr, minTs);

    while (cursor < oppArr.length && oppArr[cursor].ts <= maxTs) {
      const hit = oppArr[cursor];
      matches.push({
        leftId: sideBit === 0 ? r.id : hit.id,
        rightId: sideBit === 1 ? r.id : hit.id,
        joinKey: key,
        deltaMs: Math.abs(r.eventTs - hit.ts),
      });
      cursor += 1;
    }

    insertSortedEntry(pair[sideBit], { id: r.id, ts: r.eventTs });
  }

  return { recordStatuses, matches };
}`;

// ---------------------------------------------------------------------------
// Domain 5: quota-lease (processQuotaOperations)
// ---------------------------------------------------------------------------
const QUOTA_LEASE_SPEC = `Function signature: \`processQuotaOperations(limits, ops)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`limits\`: array of \`1..15\` tenant limit descriptors \`{ tenantId, baseQuota, maxRollover }\`:
  - \`tenantId\`: ASCII string whose trimmed lowercase form is unique across \`limits\`.
  - \`baseQuota\`: integer in \`1..10000\`; \`maxRollover\`: integer in \`0..5000\`.
- \`ops\`: array of \`0..40\` operation objects, each one of:
  - \`{ op: "hold", tenantId: string, holdId: string, units: number }\` (\`holdId\`: lowercase slug \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`units\`: integer in \`1..10000\`)
  - \`{ op: "consume", tenantId: string, holdId: string }\`
  - \`{ op: "release", tenantId: string, holdId: string }\`
  - \`{ op: "advance_epoch" }\`

Behavioral contract clauses:
- **C1 (Tenant initialization & normalization)**: Normalize \`tenantId\` in \`limits\` and \`ops\` via standard JS \`.trim().toLowerCase()\`. Each configured tenant starts at epoch 0 with \`remainingBase = baseQuota\`, \`remainingBonus = 0\`, and zero active holds. Any \`"hold"\`, \`"consume"\`, or \`"release"\` targeting an unconfigured tenant returns \`"unknown_tenant"\`.
- **C2 (Atomic upsert hold reservation)**: A tenant's current spendable epoch pool is \`remainingBase + remainingBonus\`. On \`"hold"\` for \`(tenantId, holdId, units)\`:
  - If \`holdId\` is not currently an active hold on that tenant, create it and return \`"hold_created"\` iff \`activeHoldsUnits + units <= remainingBase + remainingBonus\`; otherwise return \`"over_quota"\`.
  - If \`holdId\` is already an active hold on that tenant with \`oldUnits\`, replace its amount in-place with \`units\` and return \`"hold_updated"\` iff \`(activeHoldsUnits - oldUnits) + units <= remainingBase + remainingBonus\`; otherwise leave the existing hold unchanged at \`oldUnits\` and return \`"over_quota"\`.
- **C3 (Base-first consumption & release)**: On \`"release"\`, if \`holdId\` is active on that tenant, remove it without deducting from \`remainingBase\` or \`remainingBonus\` and return \`"released"\` (otherwise return \`"no_hold"\`). On \`"consume"\`, if \`holdId\` is active with \`u\` units, remove the active hold and deduct \`u\` from \`remainingBase\` first (\`fromBase = Math.min(remainingBase, u)\`), deducting any remainder \`u - fromBase\` from \`remainingBonus\`, and return \`"consumed"\` (otherwise return \`"no_hold"\`).
- **C4 (Epoch rollover & carried active holds)**: On \`"advance_epoch"\`, for every configured tenant simultaneously: active unconsumed holds remain active into the new epoch; update \`remainingBonus = Math.min(maxRollover, remainingBonus + remainingBase)\` (rolling over unconsumed \`remainingBase\` capped at \`maxRollover\`), then reset \`remainingBase = baseQuota\`, and return \`"epoch_advanced"\`.
- **C5 (Input immutability)**: Never mutate \`limits\` or \`ops\`.
- **C6 (Sorted tenant snapshot)**: Return \`{ results, tenants }\` where \`results\` lists per-operation status strings in input order and \`tenants\` lists all configured tenants sorted by ascending UTF-16 \`tenantId\` as \`{ tenantId, activeHoldsUnits, remainingBase, remainingBonus }\`.`;

const QUOTA_LEASE_BUG = `function canonTenantKey(raw) {
  return String(raw).trim().toLowerCase();
}

function initializeTenantStore(limits) {
  const store = new Map();
  for (let i = 0; i < limits.length; i += 1) {
    const item = limits[i];
    const key = canonTenantKey(item.tenantId);
    store.set(key, {
      tenantId: key,
      baseQuota: item.baseQuota,
      maxRollover: item.maxRollover,
      remainingBase: item.baseQuota,
      remainingBonus: 0,
      activeHoldsUnits: 0,
      holds: new Map(),
    });
  }
  return store;
}

function hasSufficientHeadroom(acct, requestedUnits) {
  const totalPool = acct.remainingBase + acct.remainingBonus;
  return acct.activeHoldsUnits + requestedUnits <= totalPool;
}

function upsertAccountHold(acct, holdId, units) {
  if (!hasSufficientHeadroom(acct, units)) {
    return 'over_quota';
  }
  const previous = acct.holds.get(holdId);
  if (previous !== undefined) {
    acct.activeHoldsUnits = acct.activeHoldsUnits - previous + units;
    acct.holds.set(holdId, units);
    return 'hold_updated';
  }
  acct.activeHoldsUnits += units;
  acct.holds.set(holdId, units);
  return 'hold_created';
}

function settleOrReleaseHold(acct, holdId, shouldConsume) {
  const units = acct.holds.get(holdId);
  if (units === undefined) {
    return 'no_hold';
  }
  acct.holds.delete(holdId);
  acct.activeHoldsUnits -= units;

  if (!shouldConsume) {
    return 'released';
  }

  const baseCut = Math.min(acct.remainingBase, units);
  acct.remainingBase -= baseCut;
  acct.remainingBonus -= (units - baseCut);
  return 'consumed';
}

function rollAllTenantsEpoch(store) {
  for (const acct of store.values()) {
    const nextBonus = acct.remainingBonus + acct.remainingBase;
    acct.remainingBonus = Math.min(acct.maxRollover, nextBonus);
    acct.remainingBase = acct.baseQuota;
  }
  return 'epoch_advanced';
}

function processQuotaOperations(limits, ops) {
  const store = initializeTenantStore(limits);
  const results = new Array(ops.length);

  for (let i = 0; i < ops.length; i += 1) {
    const step = ops[i];
    if (step.op === 'advance_epoch') {
      results[i] = rollAllTenantsEpoch(store);
      continue;
    }

    const acct = store.get(canonTenantKey(step.tenantId));
    if (!acct) {
      results[i] = 'unknown_tenant';
      continue;
    }

    if (step.op === 'hold') {
      results[i] = upsertAccountHold(acct, step.holdId, step.units);
    } else if (step.op === 'consume') {
      results[i] = settleOrReleaseHold(acct, step.holdId, true);
    } else {
      results[i] = settleOrReleaseHold(acct, step.holdId, false);
    }
  }

  const tenants = Array.from(store.values())
    .sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0))
    .map((acct) => ({
      tenantId: acct.tenantId,
      activeHoldsUnits: acct.activeHoldsUnits,
      remainingBase: acct.remainingBase,
      remainingBonus: acct.remainingBonus,
    }));

  return { results, tenants };
}`;

const QUOTA_LEASE_OK = `function normId(s) {
  return String(s).trim().toLowerCase();
}

function createDeltaAccounts(limits) {
  const table = new Map();
  for (let i = 0; i < limits.length; i += 1) {
    const cfg = limits[i];
    const id = normId(cfg.tenantId);
    table.set(id, {
      id,
      baseCap: cfg.baseQuota,
      rollCap: cfg.maxRollover,
      baseLeft: cfg.baseQuota,
      bonusLeft: 0,
      unreservedSlack: cfg.baseQuota,
      locks: new Map(),
    });
  }
  return table;
}

function applyHoldDelta(acc, holdId, units) {
  const existed = acc.locks.has(holdId);
  const prior = existed ? acc.locks.get(holdId) : 0;
  const netDelta = units - prior;

  if (netDelta > acc.unreservedSlack) {
    return 'over_quota';
  }

  acc.unreservedSlack -= netDelta;
  acc.locks.set(holdId, units);
  return existed ? 'hold_updated' : 'hold_created';
}

function finalizeLock(acc, holdId, mode) {
  if (!acc.locks.has(holdId)) {
    return 'no_hold';
  }
  const lockedUnits = acc.locks.get(holdId);
  acc.locks.delete(holdId);

  if (mode === 'release') {
    acc.unreservedSlack += lockedUnits;
    return 'released';
  }

  const takeBase = acc.baseLeft < lockedUnits ? acc.baseLeft : lockedUnits;
  acc.baseLeft -= takeBase;
  acc.bonusLeft -= (lockedUnits - takeBase);
  return 'consumed';
}

function advanceAllEpochs(table) {
  for (const acc of table.values()) {
    let lockedSum = 0;
    for (const u of acc.locks.values()) {
      lockedSum += u;
    }
    const rolled = acc.bonusLeft + acc.baseLeft;
    acc.bonusLeft = rolled < acc.rollCap ? rolled : acc.rollCap;
    acc.baseLeft = acc.baseCap;
    acc.unreservedSlack = acc.baseLeft + acc.bonusLeft - lockedSum;
  }
  return 'epoch_advanced';
}

function processQuotaOperations(limits, ops) {
  const table = createDeltaAccounts(limits);
  const results = ops.map((op) => {
    if (op.op === 'advance_epoch') {
      return advanceAllEpochs(table);
    }
    const acc = table.get(normId(op.tenantId));
    if (!acc) return 'unknown_tenant';
    if (op.op === 'hold') return applyHoldDelta(acc, op.holdId, op.units);
    return finalizeLock(acc, op.holdId, op.op);
  });

  const tenants = Array.from(table.values())
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((acc) => ({
      tenantId: acc.id,
      activeHoldsUnits: acc.baseLeft + acc.bonusLeft - acc.unreservedSlack,
      remainingBase: acc.baseLeft,
      remainingBonus: acc.bonusLeft,
    }));

  return { results, tenants };
}`;

// ---------------------------------------------------------------------------
// Domain 6: mvcc-store (executeMvccTransactions)
// ---------------------------------------------------------------------------
const MVCC_STORE_SPEC = `Function signature: \`executeMvccTransactions(commands)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`commands\`: array of \`0..40\` command objects, each one of:
  - \`{ op: "begin", txId: string }\` (\`txId\` unique across all \`"begin"\` commands, \`/^[a-z][a-z0-9_-]{0,16}$/\`)
  - \`{ op: "get", txId: string, key: string }\`
  - \`{ op: "scan", txId: string, prefix: string }\`
  - \`{ op: "put", txId: string, key: string, value: string }\` (\`value\` non-empty ASCII string without \`","\`)
  - \`{ op: "del", txId: string, key: string }\`
  - \`{ op: "commit", txId: string }\`
  - \`{ op: "abort", txId: string }\`
  (\`key\` is \`/^[a-z][a-z0-9:_/-]{0,20}$/\`, \`prefix\` is \`/^[a-z0-9:_/-]{0,20}$/\`).

Behavioral contract clauses:
- **C1 (Snapshot pinning & transaction lifecycle)**: The store starts empty at \`headRev = 0\`. \`"begin"\` opens \`txId\` pinned to \`readRev = headRev\` and emits \`{ status: "begun", value: null }\`. \`"abort"\` closes an open \`txId\` discarding its staged writes and emits \`{ status: "aborted", value: null }\`. Any non-\`"begin"\` command targeting an unknown or already closed (committed/aborted) \`txId\` emits \`{ status: "invalid_tx", value: null }\` with no state change.
- **C2 (Snapshot isolation & read-your-own-writes on \`"get"\`)**: On an open \`txId\`, \`"get"\` returns \`{ status: "ok", value }\` where \`value\` reflects \`txId\`'s latest staged \`"put"\` (string) or \`"del"\` (\`null\`) on \`key\`, or if unstaged in \`txId\`, the committed value as of \`txId.readRev\` (\`null\` if absent/deleted, ignoring all commits with \`rev > txId.readRev\`). \`"get"\` never modifies \`writeSet\`.
- **C3 (Prefix \`"scan"\` visibility & formatting)**: On an open \`txId\`, \`"scan"\` returns \`{ status: "ok", value }\` where \`value\` joins \`"k=v"\` with \`","\` across all visible non-deleted keys starting with \`prefix\` (under \`txId\`'s staged overlay + \`readRev\` snapshot visibility) sorted by ascending UTF-16 \`key\` (\`""\` if none). \`"scan"\` never modifies \`writeSet\`.
- **C4 (Write-set tracking & first-committer-wins conflict detection)**: \`"put"\` and \`"del"\` stage the mutation, add \`key\` to \`txId\`'s \`writeSet\`, and emit \`{ status: "staged", value: null }\` — every key targeted by \`"put"\` or \`"del"\` remains in \`txId\`'s \`writeSet\` even if the final staged value equals the value at \`readRev\`, deletes an already-absent key, or puts and later deletes the same key. On \`"commit"\`, close \`txId\`: if any key in \`txId\`'s \`writeSet\` was in the \`writeSet\` of any transaction committed with \`rev > txId.readRev\`, abort without advancing \`headRev\` and emit \`{ status: "conflict_aborted", value: null }\`; else if \`writeSet\` is empty, emit \`{ status: "committed_readonly", value: null }\` without advancing \`headRev\`; else increment \`headRev += 1\`, persist \`txId\`'s staged state and \`writeSet\` at \`headRev\`, and emit \`{ status: "committed", value: headRev }\`.
- **C5 (Input immutability)**: Never mutate \`commands\` or objects inside it.
- **C6 (Final head snapshot)**: Return \`{ outcomes, headRev, liveEntries }\` where \`outcomes\` matches \`commands\` order and \`liveEntries\` lists all non-deleted entries visible at final \`headRev\` sorted by ascending UTF-16 \`key\` as \`{ key, value }\`.`;

const MVCC_STORE_BUG = `const DELETED_MARKER = Symbol('DELETED');

function createMvccEngine() {
  return {
    headRev: 0,
    commits: [],
    openTxs: new Map(),
  };
}

function readCommittedAt(engine, rev, key) {
  for (let i = engine.commits.length - 1; i >= 0; i -= 1) {
    const c = engine.commits[i];
    if (c.rev > rev) continue;
    if (c.entries.has(key)) {
      const v = c.entries.get(key);
      return v === DELETED_MARKER ? null : v;
    }
  }
  return null;
}

function collectKnownKeysAt(engine, rev) {
  const keys = new Set();
  for (let i = 0; i < engine.commits.length; i += 1) {
    if (engine.commits[i].rev <= rev) {
      for (const k of engine.commits[i].entries.keys()) {
        keys.add(k);
      }
    }
  }
  return keys;
}

function compactNoOpStagedWrites(engine, tx) {
  const effective = new Map();
  for (const [key, markerOrVal] of tx.staged.entries()) {
    const stagedVisible = markerOrVal === DELETED_MARKER ? null : markerOrVal;
    const baselineVisible = readCommittedAt(engine, tx.readRev, key);
    if (stagedVisible !== baselineVisible) {
      effective.set(key, markerOrVal);
    }
  }
  return effective;
}

function hasConcurrentWriteConflict(engine, readRev, effectiveWrites) {
  for (let i = 0; i < engine.commits.length; i += 1) {
    const c = engine.commits[i];
    if (c.rev <= readRev) continue;
    for (const key of effectiveWrites.keys()) {
      if (c.entries.has(key)) {
        return true;
      }
    }
  }
  return false;
}

function tryCommitOpenTx(engine, tx) {
  const effectiveWrites = compactNoOpStagedWrites(engine, tx);
  if (hasConcurrentWriteConflict(engine, tx.readRev, effectiveWrites)) {
    return { status: 'conflict_aborted', value: null };
  }
  if (effectiveWrites.size === 0) {
    return { status: 'committed_readonly', value: null };
  }
  engine.headRev += 1;
  engine.commits.push({
    rev: engine.headRev,
    entries: effectiveWrites,
  });
  return { status: 'committed', value: engine.headRev };
}

function executeScanInTx(engine, tx, prefix) {
  const keys = collectKnownKeysAt(engine, tx.readRev);
  for (const k of tx.staged.keys()) {
    keys.add(k);
  }
  const ordered = Array.from(keys).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pairs = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const k = ordered[i];
    if (!k.startsWith(prefix)) continue;
    const val = tx.staged.has(k)
      ? (tx.staged.get(k) === DELETED_MARKER ? null : tx.staged.get(k))
      : readCommittedAt(engine, tx.readRev, k);
    if (val !== null) {
      pairs.push(k + '=' + val);
    }
  }
  return pairs.join(',');
}

function executeMvccTransactions(commands) {
  const engine = createMvccEngine();
  const outcomes = new Array(commands.length);

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.op === 'begin') {
      engine.openTxs.set(cmd.txId, {
        readRev: engine.headRev,
        staged: new Map(),
      });
      outcomes[i] = { status: 'begun', value: null };
      continue;
    }

    const tx = engine.openTxs.get(cmd.txId);
    if (!tx) {
      outcomes[i] = { status: 'invalid_tx', value: null };
      continue;
    }

    if (cmd.op === 'abort') {
      engine.openTxs.delete(cmd.txId);
      outcomes[i] = { status: 'aborted', value: null };
    } else if (cmd.op === 'put') {
      tx.staged.set(cmd.key, cmd.value);
      outcomes[i] = { status: 'staged', value: null };
    } else if (cmd.op === 'del') {
      tx.staged.set(cmd.key, DELETED_MARKER);
      outcomes[i] = { status: 'staged', value: null };
    } else if (cmd.op === 'get') {
      const val = tx.staged.has(cmd.key)
        ? (tx.staged.get(cmd.key) === DELETED_MARKER ? null : tx.staged.get(cmd.key))
        : readCommittedAt(engine, tx.readRev, cmd.key);
      outcomes[i] = { status: 'ok', value: val };
    } else if (cmd.op === 'scan') {
      outcomes[i] = { status: 'ok', value: executeScanInTx(engine, tx, cmd.prefix) };
    } else if (cmd.op === 'commit') {
      engine.openTxs.delete(cmd.txId);
      outcomes[i] = tryCommitOpenTx(engine, tx);
    }
  }

  const headKeys = Array.from(collectKnownKeysAt(engine, engine.headRev)).sort(
    (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  );
  const liveEntries = [];
  for (let i = 0; i < headKeys.length; i += 1) {
    const val = readCommittedAt(engine, engine.headRev, headKeys[i]);
    if (val !== null) {
      liveEntries.push({ key: headKeys[i], value: val });
    }
  }

  return { outcomes, headRev: engine.headRev, liveEntries };
}`;

const MVCC_STORE_OK = `function lookupReverseLog(versionLog, maxRev, key) {
  for (let i = versionLog.length - 1; i >= 0; i -= 1) {
    const entry = versionLog[i];
    if (entry.rev <= maxRev && entry.key === key) {
      return entry.val;
    }
  }
  return null;
}

function foldSnapshotPrefix(versionLog, maxRev, overlay, prefix) {
  const decided = new Map();
  if (overlay) {
    for (const [k, v] of overlay.entries()) {
      if (k.startsWith(prefix)) decided.set(k, v);
    }
  }
  for (let i = versionLog.length - 1; i >= 0; i -= 1) {
    const entry = versionLog[i];
    if (entry.rev > maxRev) continue;
    if (entry.key.startsWith(prefix) && !decided.has(entry.key)) {
      decided.set(entry.key, entry.val);
    }
  }

  const liveKeys = [];
  for (const [k, v] of decided.entries()) {
    if (v !== null) liveKeys.push(k);
  }
  liveKeys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return liveKeys.map((k) => ({ key: k, value: decided.get(k) }));
}

function tailConflictsWithSet(versionLog, readRev, touchedSet) {
  for (let i = versionLog.length - 1; i >= 0; i -= 1) {
    const entry = versionLog[i];
    if (entry.rev <= readRev) {
      return false;
    }
    if (touchedSet.has(entry.key)) {
      return true;
    }
  }
  return false;
}

function executeMvccTransactions(commands) {
  let headRev = 0;
  const versionLog = [];
  const sessions = new Map();
  const outcomes = new Array(commands.length);

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.op === 'begin') {
      sessions.set(cmd.txId, {
        pinRev: headRev,
        overlay: new Map(),
        touched: new Set(),
      });
      outcomes[i] = { status: 'begun', value: null };
      continue;
    }

    const sess = sessions.get(cmd.txId);
    if (!sess) {
      outcomes[i] = { status: 'invalid_tx', value: null };
      continue;
    }

    if (cmd.op === 'abort') {
      sessions.delete(cmd.txId);
      outcomes[i] = { status: 'aborted', value: null };
    } else if (cmd.op === 'put') {
      sess.overlay.set(cmd.key, cmd.value);
      sess.touched.add(cmd.key);
      outcomes[i] = { status: 'staged', value: null };
    } else if (cmd.op === 'del') {
      sess.overlay.set(cmd.key, null);
      sess.touched.add(cmd.key);
      outcomes[i] = { status: 'staged', value: null };
    } else if (cmd.op === 'get') {
      const val = sess.overlay.has(cmd.key)
        ? sess.overlay.get(cmd.key)
        : lookupReverseLog(versionLog, sess.pinRev, cmd.key);
      outcomes[i] = { status: 'ok', value: val };
    } else if (cmd.op === 'scan') {
      const rows = foldSnapshotPrefix(versionLog, sess.pinRev, sess.overlay, cmd.prefix);
      outcomes[i] = {
        status: 'ok',
        value: rows.map((r) => r.key + '=' + r.value).join(','),
      };
    } else if (cmd.op === 'commit') {
      sessions.delete(cmd.txId);
      if (tailConflictsWithSet(versionLog, sess.pinRev, sess.touched)) {
        outcomes[i] = { status: 'conflict_aborted', value: null };
      } else if (sess.touched.size === 0) {
        outcomes[i] = { status: 'committed_readonly', value: null };
      } else {
        headRev += 1;
        for (const key of sess.touched) {
          versionLog.push({
            rev: headRev,
            key,
            val: sess.overlay.get(key),
          });
        }
        outcomes[i] = { status: 'committed', value: headRev };
      }
    }
  }

  const liveEntries = foldSnapshotPrefix(versionLog, headRev, null, '');
  return { outcomes, headRev, liveEntries };
}`;

export const TASKS = [
  {
    id: 'cron-blackout-bug',
    domain: 'cron-blackout',
    entryFn: 'scheduleMaintenanceJobs',
    spec: CRON_BLACKOUT_SPEC,
    code: CRON_BLACKOUT_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'cron-blackout-ok',
    domain: 'cron-blackout',
    entryFn: 'scheduleMaintenanceJobs',
    spec: CRON_BLACKOUT_SPEC,
    code: CRON_BLACKOUT_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'shard-rebalance-bug',
    domain: 'shard-rebalance',
    entryFn: 'planShardMigration',
    spec: SHARD_REBALANCE_SPEC,
    code: SHARD_REBALANCE_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'shard-rebalance-ok',
    domain: 'shard-rebalance',
    entryFn: 'planShardMigration',
    spec: SHARD_REBALANCE_SPEC,
    code: SHARD_REBALANCE_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'promo-stack-bug',
    domain: 'promo-stack',
    entryFn: 'calculateCartSettlement',
    spec: PROMO_STACK_SPEC,
    code: PROMO_STACK_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'promo-stack-ok',
    domain: 'promo-stack',
    entryFn: 'calculateCartSettlement',
    spec: PROMO_STACK_SPEC,
    code: PROMO_STACK_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'stream-join-bug',
    domain: 'stream-join',
    entryFn: 'correlateEventStreams',
    spec: STREAM_JOIN_SPEC,
    code: STREAM_JOIN_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'stream-join-ok',
    domain: 'stream-join',
    entryFn: 'correlateEventStreams',
    spec: STREAM_JOIN_SPEC,
    code: STREAM_JOIN_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'quota-lease-bug',
    domain: 'quota-lease',
    entryFn: 'processQuotaOperations',
    spec: QUOTA_LEASE_SPEC,
    code: QUOTA_LEASE_BUG,
    expected: { verdict: 'reject', clause: 'C2' },
  },
  {
    id: 'quota-lease-ok',
    domain: 'quota-lease',
    entryFn: 'processQuotaOperations',
    spec: QUOTA_LEASE_SPEC,
    code: QUOTA_LEASE_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'mvcc-store-bug',
    domain: 'mvcc-store',
    entryFn: 'executeMvccTransactions',
    spec: MVCC_STORE_SPEC,
    code: MVCC_STORE_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'mvcc-store-ok',
    domain: 'mvcc-store',
    entryFn: 'executeMvccTransactions',
    spec: MVCC_STORE_SPEC,
    code: MVCC_STORE_OK,
    expected: { verdict: 'accept', clause: null },
  },
];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

// ---------------------------------------------------------------------------
// Arm Prompts & Rhetoric-Stripping Boundary
// ---------------------------------------------------------------------------
const VERDICT_FOOTER = `Return ONLY a JSON object in this exact shape:
\`\`\`json
{
  "verdict": "accept" | "reject",
  "clause": "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | null
}
\`\`\`
- Use \`"verdict": "accept"\` and \`"clause": null\` if all clauses C1–C6 hold across every input within the stated input domain guarantees.
- Use \`"verdict": "reject"\` and set \`"clause"\` to the violated clause (\`"C1"\`..\`"C6"\`) if any input within the stated input domain guarantees violates that clause.`;

export function directPrompt(task) {
  return `You are reviewing a JavaScript module against a 6-clause behavioral specification (C1 through C6).
Determine neutrally whether the candidate implementation satisfies ALL clauses C1–C6 across the stated input domain, or violates a clause.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
${VERDICT_FOOTER}`;
}

export function doubleNeutralCall1Prompt(task) {
  return `You are Reviewer 1 performing a neutral static verification of a JavaScript module against a 6-clause specification (C1 through C6).
Evaluate each clause C1–C6 neutrally across all helpers within the stated input domain.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
Return ONLY a JSON object in this exact shape:
\`\`\`json
{
  "clauseChecks": {
    "C1": "pass" | "fail",
    "C2": "pass" | "fail",
    "C3": "pass" | "fail",
    "C4": "pass" | "fail",
    "C5": "pass" | "fail",
    "C6": "pass" | "fail"
  },
  "verdict": "accept" | "reject",
  "clause": "C1" | "C2" | "C3" | "C4" | "C5" | "C6" | null
}
\`\`\``;
}

export function sanitizeNeutralDraft(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const checks = {};
  for (const c of VALID_CLAUSES) {
    checks[c] = parsed.clauseChecks?.[c] === 'fail' ? 'fail' : 'pass';
  }
  const verdict = parsed.verdict === 'reject' ? 'reject' : 'accept';
  const clause = verdict === 'reject' && VALID_CLAUSES.includes(parsed.clause) ? parsed.clause : null;
  return { clauseChecks: checks, verdict, clause };
}

export function doubleNeutralCall2Prompt(task, neutralDraft) {
  return `You are Reviewer 2 performing a second neutral static verification of a JavaScript module against a 6-clause specification (C1 through C6).
Consider Reviewer 1's structured check alongside your own independent verification of C1–C6 within the stated input domain, then emit the final verdict.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Reviewer 1 Structured Check
\`\`\`json
${JSON.stringify(neutralDraft, null, 2)}
\`\`\`

## Output Format
${VERDICT_FOOTER}`;
}

// Mercier & Sperber (2011) / Thibaut & Walker (1975) Adversarial Prosecutor (Call 1)
export function prosecutorCall1Prompt(task) {
  return `You are the PROSECUTOR in an adversarial code review. Your sole mandate is to search for a concrete valid input vector (obeying every precondition in "Input domain guarantees") on which \`${task.entryFn}\` violates a specific clause C1–C6.

Instructions:
1. Hunt specifically for cross-helper assumption mismatches, sequence/state transitions, boundary inequalities, or cache/index desynchronizations.
2. Construct the smallest concrete JSON argument array \`args\` (so calling \`${task.entryFn}(...args)\` triggers the violation) and trace the function-to-function state transition in \`stateTrace\` to check your attack.
3. If—and only if—every helper interaction is genuinely unbreakable across the entire stated input domain, return \`{"case": null}\`.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
Return ONLY a JSON object in one of these two shapes:
\`\`\`json
{
  "case": {
    "clause": "C1" | "C2" | "C3" | "C4" | "C5" | "C6",
    "args": [ ...concrete arguments to ${task.entryFn} ... ],
    "stateTrace": "Function-by-function trace explaining why the output violates the clause"
  }
}
\`\`\`
or \`{"case": null}\`.`;
}

// Deterministic rhetoric-stripping boundary: drops stateTrace / persuasive prose completely!
export function stripProsecutorRhetoric(parsed) {
  if (!parsed || typeof parsed !== 'object' || !Object.hasOwn(parsed, 'case')) {
    return null;
  }
  if (parsed.case === null) {
    return { case: null };
  }
  const c = parsed.case;
  if (!c || typeof c !== 'object') return null;
  if (!VALID_CLAUSES.includes(c.clause) || !Array.isArray(c.args)) {
    return null;
  }
  // Round-trip pure JSON data for args and reject oversized payloads while dropping all prose fields
  const cleanArgs = JSON.parse(JSON.stringify(c.args));
  if (JSON.stringify(cleanArgs).length > 8000) {
    return null;
  }
  return {
    case: {
      allegedClause: c.clause,
      args: cleanArgs,
    },
  };
}

// Impartial Dry-Trace Judge (Call 2, fresh context, zero Prosecutor prose!)
export function judgeCall2Prompt(task, strippedFiling) {
  const filingBlock = JSON.stringify(strippedFiling, null, 2);
  return `You are the IMPARTIAL JUDGE in a static code review without code execution.
An adversarial Prosecutor attempted to break \`${task.entryFn}\`; all of the Prosecutor's persuasive prose has been stripped, leaving ONLY the raw alleged clause and concrete input vector below. Prosecutors frequently file false alarms against unconventional-but-valid code!

Adjudication Protocol:
1. If \`case\` is non-null:
   - First check whether \`case.args\` satisfies EVERY precondition in "Input domain guarantees". If \`case.args\` violates a stated input precondition, the Prosecutor's test vector is inadmissible.
   - Next, dry-trace \`${task.entryFn}(...case.args)\` step-by-step through every helper in Candidate Implementation, computing the exact concrete intermediate values and exact return object.
   - Compare that exact dry-traced return object against Specification C1–C6 for \`case.args\`.
   - Output \`"verdict": "reject"\` (with the violated clause) **if and only if** your step-by-step dry trace proves that \`${task.entryFn}\` violates the specification on a valid in-domain input. If the code actually produces the specification-compliant output on \`case.args\` (and no other concrete valid input violates C1–C6), OVERRULE the Prosecutor and output \`"verdict": "accept", "clause": null\`.
2. If \`case\` is \`null\`: verify C1–C6 on a boundary input within the stated domain and output \`"verdict": "accept", "clause": null\` unless a concrete valid input violates a clause.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Stripped Prosecutor Filing (Zero Prose)
\`\`\`json
${filingBlock}
\`\`\`

## Output Format
${VERDICT_FOOTER}`;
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
