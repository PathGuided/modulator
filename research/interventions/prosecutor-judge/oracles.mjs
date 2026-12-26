import assert from 'node:assert/strict';
import vm from 'node:vm';

export function compileModuleFn(code, fnName) {
  const context = vm.createContext({});
  vm.runInContext(`${code}\nthis.__exported = ${fnName};`, context, { timeout: 2000 });
  assert.equal(typeof context.__exported, 'function', `Expected function ${fnName}`);
  return context.__exported;
}

export function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

// 1. Domain: cron-blackout (scheduleMaintenanceJobs)
export function oracleCronBlackout(calendar, jobs, { bugC3NoRecheckLaneAfterBlackoutJump = false } = {}) {
  const { lanes, blackouts } = calendar;
  const sortedBlackouts = [...blackouts]
    .map(b => ({ start: b.start, end: b.end }))
    .sort((a, b) => (a.start - b.start) || (a.end - b.end));

  // Merged contiguous/overlapping blackouts for bug model simulation
  const mergedBlackouts = [];
  for (const b of sortedBlackouts) {
    const tail = mergedBlackouts[mergedBlackouts.length - 1];
    if (tail && b.start <= tail.end) {
      tail.end = Math.max(tail.end, b.end);
    } else {
      mergedBlackouts.push({ start: b.start, end: b.end });
    }
  }

  const laneBusy = Array.from({ length: lanes }, () => []);
  const orderedJobs = [...jobs].sort((a, b) => (b.priority - a.priority) || (a.jobId < b.jobId ? -1 : 1));
  const placements = [];

  const overlaps = (s1, e1, s2, e2) => s1 < e2 && s2 < e1;

  const findCleanEarliestOnLane = (busyList, earliest, deadline, dur) => {
    let s = earliest;
    while (s + dur <= deadline) {
      let bumped = false;
      for (const b of mergedBlackouts) {
        if (overlaps(s, s + dur, b.start, b.end)) {
          s = b.end;
          bumped = true;
          break;
        }
      }
      if (bumped) continue;
      for (const occ of busyList) {
        if (overlaps(s, s + dur, occ.start, occ.end)) {
          s = occ.end;
          bumped = true;
          break;
        }
      }
      if (!bumped) return s;
    }
    return null;
  };

  // Bug model: resolves lane conflicts first, then advances past blackouts WITHOUT looping back to re-check lane conflicts!
  const findBuggyEarliestOnLane = (busyList, earliest, deadline, dur) => {
    let s = earliest;
    const sortedBusy = [...busyList].sort((a, b) => a.start - b.start);
    for (const occ of sortedBusy) {
      if (overlaps(s, s + dur, occ.start, occ.end)) {
        s = occ.end;
      }
    }
    for (const b of mergedBlackouts) {
      if (overlaps(s, s + dur, b.start, b.end)) {
        s = b.end;
      }
    }
    return s + dur <= deadline ? s : null;
  };

  for (const job of orderedJobs) {
    let bestStart = null;
    let bestLane = null;

    for (let l = 0; l < lanes; l++) {
      const s = bugC3NoRecheckLaneAfterBlackoutJump
        ? findBuggyEarliestOnLane(laneBusy[l], job.earliest, job.deadline, job.duration)
        : findCleanEarliestOnLane(laneBusy[l], job.earliest, job.deadline, job.duration);
      if (s !== null) {
        if (bestStart === null || s < bestStart || (s === bestStart && l < bestLane)) {
          bestStart = s;
          bestLane = l;
        }
      }
    }

    if (bestStart === null) {
      placements.push({ jobId: job.jobId, scheduled: false, lane: null, start: null, end: null });
    } else {
      const end = bestStart + job.duration;
      laneBusy[bestLane].push({ start: bestStart, end });
      placements.push({ jobId: job.jobId, scheduled: true, lane: bestLane, start: bestStart, end });
    }
  }

  placements.sort((a, b) => (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  const laneUtilization = laneBusy.map((list, lane) => ({
    lane,
    busyTicks: list.reduce((acc, iv) => acc + (iv.end - iv.start), 0),
  }));

  return { placements, laneUtilization };
}

// 2. Domain: shard-rebalance (planShardMigration)
export function oracleShardRebalance(cluster, events, { bugC3EmptyGroupPoisonOnMove = false } = {}) {
  const shards = new Map();
  for (const s of cluster.shards) {
    shards.set(s.shardId, {
      shardId: s.shardId,
      capacity: s.capacity,
      draining: s.draining,
      usedWeight: 0,
      tenants: new Set(),
      poisonedEmptyGroup: false,
    });
  }

  const tenants = new Map();
  for (const t of cluster.tenants) {
    tenants.set(t.tenantId, { ...t });
    const sh = shards.get(t.currentShard);
    sh.usedWeight += t.weight;
    sh.tenants.add(t.tenantId);
  }

  const shardCanHost = (sh, weight, group) => {
    if (sh.draining) return false;
    if (sh.usedWeight + weight > sh.capacity) return false;
    if (group === '') {
      if (bugC3EmptyGroupPoisonOnMove && sh.poisonedEmptyGroup) return false;
      return true;
    }
    for (const tid of sh.tenants) {
      if (tenants.get(tid).group === group) return false;
    }
    return true;
  };

  const pickBestShard = (weight, group) => {
    const valid = [...shards.values()].filter(sh => shardCanHost(sh, weight, group));
    if (valid.length === 0) return null;
    valid.sort((a, b) => {
      const freeA = a.capacity - a.usedWeight;
      const freeB = b.capacity - b.usedWeight;
      if (freeB !== freeA) return freeB - freeA;
      return a.shardId < b.shardId ? -1 : 1;
    });
    return valid[0];
  };

  const eventOutcomes = [];
  for (const ev of events) {
    if (ev.type === 'drain_shard') {
      const sh = shards.get(ev.shardId);
      if (sh) {
        sh.draining = true;
        eventOutcomes.push({ type: 'drain_shard', status: 'draining', moved: 0 });
      } else {
        eventOutcomes.push({ type: 'drain_shard', status: 'unknown_shard', moved: 0 });
      }
    } else if (ev.type === 'add_tenant') {
      const dst = pickBestShard(ev.weight, ev.group);
      if (!dst) {
        eventOutcomes.push({ type: 'add_tenant', status: 'unplaced', moved: 0 });
      } else {
        tenants.set(ev.tenantId, {
          tenantId: ev.tenantId,
          weight: ev.weight,
          group: ev.group,
          currentShard: dst.shardId,
          pinned: Boolean(ev.pinned),
        });
        dst.usedWeight += ev.weight;
        dst.tenants.add(ev.tenantId);
        eventOutcomes.push({ type: 'add_tenant', status: dst.shardId, moved: 0 });
      }
    } else if (ev.type === 'rebalance') {
      const candidates = [...tenants.values()]
        .filter(t => !t.pinned && shards.get(t.currentShard).draining)
        .sort((a, b) => (b.weight - a.weight) || (a.tenantId < b.tenantId ? -1 : 1));

      let moved = 0;
      for (const t of candidates) {
        if (moved >= ev.maxMoves) break;
        const dst = pickBestShard(t.weight, t.group);
        if (!dst) continue;
        const src = shards.get(t.currentShard);
        src.usedWeight -= t.weight;
        src.tenants.delete(t.tenantId);
        if (bugC3EmptyGroupPoisonOnMove && t.group === '') {
          src.poisonedEmptyGroup = false;
          dst.poisonedEmptyGroup = true;
        }
        t.currentShard = dst.shardId;
        dst.usedWeight += t.weight;
        dst.tenants.add(t.tenantId);
        moved += 1;
      }
      eventOutcomes.push({ type: 'rebalance', status: 'completed', moved });
    }
  }

  const shardSummary = [...shards.values()]
    .sort((a, b) => (a.shardId < b.shardId ? -1 : a.shardId > b.shardId ? 1 : 0))
    .map(sh => ({
      shardId: sh.shardId,
      usedWeight: sh.usedWeight,
      tenants: [...sh.tenants].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    }));

  return { eventOutcomes, shards: shardSummary };
}

// 3. Domain: promo-stack (calculateCartSettlement)
export function oraclePromoStack(catalog, cart, coupons, { bugC4FixedProRataByGross = false } = {}) {
  const catMap = new Map(catalog.map(c => [c.sku, c]));
  const qtyBySku = new Map();
  for (const item of cart.items) {
    if (!catMap.has(item.sku)) continue;
    qtyBySku.set(item.sku, (qtyBySku.get(item.sku) ?? 0) + item.qty);
  }

  const lines = [...qtyBySku.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([sku, qty]) => {
      const info = catMap.get(sku);
      const gross = info.unitCents * qty;
      return {
        sku,
        category: info.category,
        taxBps: info.taxBps,
        grossCents: gross,
        remCents: gross,
      };
    });

  const seenCodes = new Set();
  const dedupCoupons = [];
  for (const c of coupons) {
    if (seenCodes.has(c.code)) continue;
    seenCodes.add(c.code);
    dedupCoupons.push(c);
  }
  dedupCoupons.sort((a, b) => (b.priority - a.priority) || (a.code < b.code ? -1 : 1));

  const appliedCoupons = [];
  let lockedExclusive = false;

  for (const cp of dedupCoupons) {
    if (lockedExclusive) break;
    if (cp.exclusive && appliedCoupons.length > 0) continue;

    if (cp.kind === 'category_pct') {
      const matching = lines.filter(l => l.category === cp.category && l.remCents > 0);
      const scopeSub = matching.reduce((s, l) => s + l.remCents, 0);
      if (scopeSub === 0 || scopeSub < cp.minSubtotalCents) continue;

      const cuts = matching.map(l => Math.floor((l.remCents * cp.value) / 100));
      const totalCut = cuts.reduce((s, x) => s + x, 0);
      if (totalCut <= 0) continue;

      for (let i = 0; i < matching.length; i++) {
        matching[i].remCents -= cuts[i];
      }
      appliedCoupons.push(cp.code);
      if (cp.exclusive) lockedExclusive = true;
    } else if (cp.kind === 'cart_fixed') {
      const active = lines.filter(l => l.remCents > 0);
      const cartRem = active.reduce((s, l) => s + l.remCents, 0);
      if (cartRem === 0 || cartRem < cp.minSubtotalCents) continue;

      const D = Math.min(cp.value, cartRem);
      if (D <= 0) continue;

      if (bugC4FixedProRataByGross) {
        // Bug: uses initial grossCents weights across active lines (clamping at remCents) instead of current remCents!
        const basisTotal = active.reduce((s, l) => s + l.grossCents, 0);
        let used = 0;
        const ranked = active.map(l => {
          const prod = l.grossCents * D;
          const base = Math.floor(prod / basisTotal);
          const rem = prod % basisTotal;
          used += base;
          return { l, share: base, rem };
        });
        ranked.sort((a, b) => (b.rem - a.rem) || (a.l.sku < b.l.sku ? -1 : 1));
        const extra = D - used;
        for (let i = 0; i < extra; i++) ranked[i].share += 1;
        for (const item of ranked) {
          item.l.remCents -= Math.min(item.l.remCents, item.share);
        }
      } else {
        let used = 0;
        const ranked = active.map(l => {
          const prod = l.remCents * D;
          const base = Math.floor(prod / cartRem);
          const rem = prod % cartRem;
          used += base;
          return { l, share: base, rem };
        });
        ranked.sort((a, b) => (b.rem - a.rem) || (a.l.sku < b.l.sku ? -1 : 1));
        const extra = D - used;
        for (let i = 0; i < extra; i++) ranked[i].share += 1;
        for (const item of ranked) {
          item.l.remCents -= item.share;
        }
      }

      appliedCoupons.push(cp.code);
      if (cp.exclusive) lockedExclusive = true;
    }
  }

  let totalPayableCents = 0;
  const outLines = lines.map(l => {
    const taxCents = Math.floor((l.remCents * l.taxBps + 5000) / 10000);
    totalPayableCents += l.remCents + taxCents;
    return { sku: l.sku, netCents: l.remCents, taxCents };
  });

  return { appliedCoupons, lines: outLines, totalPayableCents };
}

// 4. Domain: stream-join (correlateEventStreams)
export function oracleStreamJoin(config, records, { bugC3InclusiveEvictionBoundary = false } = {}) {
  const { maxOutOfOrderMs, joinWindowMs } = config;
  let watermark = -Infinity;
  const seenLeft = new Set();
  const seenRight = new Set();
  let stateLeft = [];
  let stateRight = [];

  const recordStatuses = [];
  const matches = [];

  for (const rec of records) {
    watermark = Math.max(watermark, rec.eventTs - maxOutOfOrderMs);

    // State eviction
    const cutoff = watermark - joinWindowMs;
    if (bugC3InclusiveEvictionBoundary) {
      stateLeft = stateLeft.filter(x => x.eventTs > cutoff);
      stateRight = stateRight.filter(x => x.eventTs > cutoff);
    } else {
      stateLeft = stateLeft.filter(x => x.eventTs >= cutoff);
      stateRight = stateRight.filter(x => x.eventTs >= cutoff);
    }

    if (rec.eventTs < watermark) {
      recordStatuses.push('late_dropped');
      continue;
    }

    const seen = rec.stream === 'left' ? seenLeft : seenRight;
    if (seen.has(rec.id)) {
      recordStatuses.push('duplicate_id');
      continue;
    }
    seen.add(rec.id);
    recordStatuses.push('accepted');

    const key = rec.joinKey.trim().toLowerCase();
    const opp = rec.stream === 'left' ? stateRight : stateLeft;
    const own = rec.stream === 'left' ? stateLeft : stateRight;

    const hits = opp
      .filter(o => o.key === key && Math.abs(rec.eventTs - o.eventTs) <= joinWindowMs)
      .sort((a, b) => (a.eventTs - b.eventTs) || (a.id < b.id ? -1 : 1));

    for (const o of hits) {
      matches.push({
        leftId: rec.stream === 'left' ? rec.id : o.id,
        rightId: rec.stream === 'right' ? rec.id : o.id,
        joinKey: key,
        deltaMs: Math.abs(rec.eventTs - o.eventTs),
      });
    }

    own.push({ id: rec.id, key, eventTs: rec.eventTs });
  }

  return { recordStatuses, matches };
}

// 5. Domain: quota-lease (processQuotaOperations)
export function oracleQuotaLease(limits, ops, { bugC2CheckBeforeSubtractExistingHold = false } = {}) {
  const tenants = new Map();
  for (const lim of limits) {
    const key = lim.tenantId.trim().toLowerCase();
    tenants.set(key, {
      tenantId: key,
      baseQuota: lim.baseQuota,
      maxRollover: lim.maxRollover,
      remainingBase: lim.baseQuota,
      remainingBonus: 0,
      holds: new Map(), // holdId -> units
    });
  }

  const holdsSumOf = (t) => [...t.holds.values()].reduce((s, u) => s + u, 0);

  const results = [];
  for (const op of ops) {
    if (op.op === 'advance_epoch') {
      for (const t of tenants.values()) {
        const unusedBase = t.remainingBase;
        t.remainingBonus = Math.min(t.maxRollover, t.remainingBonus + unusedBase);
        t.remainingBase = t.baseQuota;
      }
      results.push('epoch_advanced');
      continue;
    }

    const key = op.tenantId.trim().toLowerCase();
    const t = tenants.get(key);
    if (!t) {
      results.push('unknown_tenant');
      continue;
    }

    if (op.op === 'hold') {
      const budget = t.remainingBase + t.remainingBonus;
      const curHolds = holdsSumOf(t);
      const oldUnits = t.holds.get(op.holdId) ?? 0;
      const prospective = bugC2CheckBeforeSubtractExistingHold
        ? curHolds + op.units
        : (curHolds - oldUnits) + op.units;

      if (prospective > budget) {
        results.push('over_quota');
      } else {
        t.holds.set(op.holdId, op.units);
        results.push(t.holds.size && oldUnits > 0 ? 'hold_updated' : 'hold_created');
      }
    } else if (op.op === 'release') {
      if (!t.holds.has(op.holdId)) {
        results.push('no_hold');
      } else {
        t.holds.delete(op.holdId);
        results.push('released');
      }
    } else if (op.op === 'consume') {
      if (!t.holds.has(op.holdId)) {
        results.push('no_hold');
      } else {
        const u = t.holds.get(op.holdId);
        t.holds.delete(op.holdId);
        const fromBase = Math.min(t.remainingBase, u);
        t.remainingBase -= fromBase;
        t.remainingBonus -= (u - fromBase);
        results.push('consumed');
      }
    }
  }

  const summary = [...tenants.values()]
    .sort((a, b) => (a.tenantId < b.tenantId ? -1 : a.tenantId > b.tenantId ? 1 : 0))
    .map(t => ({
      tenantId: t.tenantId,
      activeHoldsUnits: holdsSumOf(t),
      remainingBase: t.remainingBase,
      remainingBonus: t.remainingBonus,
    }));

  return { results, tenants: summary };
}

// 6. Domain: mvcc-store (executeMvccTransactions)
const TOMBSTONE = Symbol('TOMBSTONE');

export function oracleMvccStore(commands, { bugC4PruneSameValueBeforeConflictCheck = false } = {}) {
  let headRev = 0;
  // history: Array<{ rev, writes: Map<key, string | TOMBSTONE> }>
  const history = [];
  const activeTxs = new Map();

  const readAtRev = (rev, key) => {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].rev > rev) continue;
      if (history[i].writes.has(key)) {
        const v = history[i].writes.get(key);
        return v === TOMBSTONE ? null : v;
      }
    }
    return null;
  };

  const keysKnownAtRev = (rev) => {
    const set = new Set();
    for (const h of history) {
      if (h.rev <= rev) {
        for (const k of h.writes.keys()) set.add(k);
      }
    }
    return set;
  };

  const outcomes = [];
  for (const cmd of commands) {
    if (cmd.op === 'begin') {
      activeTxs.set(cmd.txId, {
        readRev: headRev,
        staged: new Map(),
        writeSet: new Set(),
      });
      outcomes.push({ status: 'begun', value: null });
      continue;
    }

    const tx = activeTxs.get(cmd.txId);
    if (!tx) {
      outcomes.push({ status: 'invalid_tx', value: null });
      continue;
    }

    if (cmd.op === 'abort') {
      activeTxs.delete(cmd.txId);
      outcomes.push({ status: 'aborted', value: null });
    } else if (cmd.op === 'put') {
      tx.staged.set(cmd.key, cmd.value);
      tx.writeSet.add(cmd.key);
      outcomes.push({ status: 'staged', value: null });
    } else if (cmd.op === 'del') {
      tx.staged.set(cmd.key, TOMBSTONE);
      tx.writeSet.add(cmd.key);
      outcomes.push({ status: 'staged', value: null });
    } else if (cmd.op === 'get') {
      let val;
      if (tx.staged.has(cmd.key)) {
        const sv = tx.staged.get(cmd.key);
        val = sv === TOMBSTONE ? null : sv;
      } else {
        val = readAtRev(tx.readRev, cmd.key);
      }
      outcomes.push({ status: 'ok', value: val });
    } else if (cmd.op === 'scan') {
      const universe = keysKnownAtRev(tx.readRev);
      for (const k of tx.staged.keys()) universe.add(k);
      const rows = [];
      for (const k of [...universe].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
        if (!k.startsWith(cmd.prefix)) continue;
        const val = tx.staged.has(k)
          ? (tx.staged.get(k) === TOMBSTONE ? null : tx.staged.get(k))
          : readAtRev(tx.readRev, k);
        if (val !== null) rows.push(`${k}=${val}`);
      }
      outcomes.push({ status: 'ok', value: rows.join(',') });
    } else if (cmd.op === 'commit') {
      activeTxs.delete(cmd.txId);

      const checkSet = new Set(tx.writeSet);
      if (bugC4PruneSameValueBeforeConflictCheck) {
        for (const k of [...checkSet]) {
          const baseVal = readAtRev(tx.readRev, k);
          const stagedRaw = tx.staged.get(k);
          const stagedVal = stagedRaw === TOMBSTONE ? null : stagedRaw;
          if (stagedVal === baseVal) {
            checkSet.delete(k);
          }
        }
      }

      let conflict = false;
      for (const h of history) {
        if (h.rev <= tx.readRev) continue;
        for (const k of checkSet) {
          if (h.writes.has(k)) {
            conflict = true;
            break;
          }
        }
        if (conflict) break;
      }

      if (conflict) {
        outcomes.push({ status: 'conflict_aborted', value: null });
      } else if (checkSet.size === 0) {
        outcomes.push({ status: 'committed_readonly', value: null });
      } else {
        headRev += 1;
        const committedMap = new Map();
        for (const k of checkSet) {
          committedMap.set(k, tx.staged.get(k));
        }
        history.push({ rev: headRev, writes: committedMap });
        outcomes.push({ status: 'committed', value: headRev });
      }
    }
  }

  const allKeys = [...keysKnownAtRev(headRev)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const liveEntries = [];
  for (const k of allKeys) {
    const v = readAtRev(headRev, k);
    if (v !== null) liveEntries.push({ key: k, value: v });
  }

  return { outcomes, headRev, liveEntries };
}
