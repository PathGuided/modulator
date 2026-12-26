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

// 1. Domain: ring-buffer (processRingTelemetry)
export function oracleRingBuffer(config, ops, { bugC3ResizeSkipsPacketCountTrim = false } = {}) {
  let maxPackets = config.maxPackets;
  let maxBytes = config.maxBytes;
  const queue = [];
  let usedBytes = 0;
  let evictedTotal = 0;

  const outcomes = [];
  for (const op of ops) {
    if (op.kind === 'push') {
      if (op.bytes > maxBytes) {
        outcomes.push({ status: 'oversize_dropped', count: queue.length, usedBytes });
        continue;
      }
      while (queue.length >= maxPackets || usedBytes + op.bytes > maxBytes) {
        const old = queue.shift();
        usedBytes -= old.bytes;
        evictedTotal += 1;
      }
      queue.push({ id: op.id, bytes: op.bytes });
      usedBytes += op.bytes;
      outcomes.push({ status: 'stored', count: queue.length, usedBytes });
    } else if (op.kind === 'pop_oldest') {
      if (queue.length === 0) {
        outcomes.push({ status: 'empty', id: null, count: 0, usedBytes: 0 });
      } else {
        const item = queue.shift();
        usedBytes -= item.bytes;
        outcomes.push({ status: 'popped', id: item.id, count: queue.length, usedBytes });
      }
    } else if (op.kind === 'resize_limits') {
      maxPackets = op.maxPackets;
      maxBytes = op.maxBytes;
      let dropped = 0;
      while (
        usedBytes > maxBytes ||
        (!bugC3ResizeSkipsPacketCountTrim && queue.length > maxPackets)
      ) {
        const old = queue.shift();
        usedBytes -= old.bytes;
        evictedTotal += 1;
        dropped += 1;
      }
      outcomes.push({ status: 'resized', dropped, count: queue.length, usedBytes });
    } else if (op.kind === 'peek_window') {
      const slice = queue.slice(0, op.limit).map((x) => x.id);
      outcomes.push({ status: 'window', ids: slice, count: queue.length, usedBytes });
    }
  }

  return {
    outcomes,
    finalIds: queue.map((x) => x.id),
    usedBytes,
    evictedTotal,
  };
}

// 2. Domain: dependency-lock (manageResourceLocks)
export function oracleDependencyLock(resources, actions, { bugC4ReaderBargesQueuedWriter = false } = {}) {
  const table = new Map();
  for (const r of resources) {
    table.set(r, {
      shared: new Set(),
      exclusive: null,
      waiters: [], // Array<{ actor, mode: 'shared' | 'exclusive' }>
    });
  }

  const hasExclusiveWaiter = (st) => st.waiters.some((w) => w.mode === 'exclusive');

  const promoteWaiters = (st) => {
    while (st.waiters.length > 0) {
      const head = st.waiters[0];
      if (head.mode === 'exclusive') {
        if (st.exclusive === null && st.shared.size === 0) {
          st.waiters.shift();
          st.exclusive = head.actor;
        } else if (st.exclusive === null && st.shared.size === 1 && st.shared.has(head.actor)) {
          st.waiters.shift();
          st.shared.delete(head.actor);
          st.exclusive = head.actor;
        } else {
          break;
        }
      } else {
        if (st.exclusive === null) {
          st.waiters.shift();
          st.shared.add(head.actor);
        } else {
          break;
        }
      }
    }
  };

  const results = [];
  for (const act of actions) {
    const st = table.get(act.resource);
    if (!st) {
      results.push('unknown_resource');
      continue;
    }

    if (act.op === 'lock_shared') {
      if (st.shared.has(act.actor) || st.exclusive === act.actor) {
        results.push('already_held');
      } else if (st.waiters.some((w) => w.actor === act.actor)) {
        results.push('already_queued');
      } else if (
        st.exclusive === null &&
        (bugC4ReaderBargesQueuedWriter || !hasExclusiveWaiter(st))
      ) {
        st.shared.add(act.actor);
        results.push('granted');
      } else {
        st.waiters.push({ actor: act.actor, mode: 'shared' });
        results.push('queued');
      }
    } else if (act.op === 'lock_exclusive') {
      if (st.exclusive === act.actor) {
        results.push('already_held');
      } else if (st.waiters.some((w) => w.actor === act.actor)) {
        results.push('already_queued');
      } else if (st.exclusive === null && st.shared.size === 0 && st.waiters.length === 0) {
        st.exclusive = act.actor;
        results.push('granted');
      } else if (st.exclusive === null && st.shared.size === 1 && st.shared.has(act.actor) && st.waiters.length === 0) {
        st.shared.delete(act.actor);
        st.exclusive = act.actor;
        results.push('upgraded');
      } else {
        st.waiters.push({ actor: act.actor, mode: 'exclusive' });
        results.push('queued');
      }
    } else if (act.op === 'unlock') {
      let changed = false;
      if (st.exclusive === act.actor) {
        st.exclusive = null;
        changed = true;
      } else if (st.shared.has(act.actor)) {
        st.shared.delete(act.actor);
        changed = true;
      }
      const qIdx = st.waiters.findIndex((w) => w.actor === act.actor);
      if (!changed && qIdx !== -1) {
        st.waiters.splice(qIdx, 1);
        results.push('cancelled_wait');
        promoteWaiters(st);
        continue;
      }
      if (!changed) {
        results.push('not_held');
        continue;
      }
      promoteWaiters(st);
      results.push('released');
    }
  }

  const snapshot = [...table.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([resource, st]) => ({
      resource,
      exclusiveOwner: st.exclusive,
      sharedOwners: [...st.shared].sort(),
      queuedActors: st.waiters.map((w) => w.actor),
    }));

  return { results, resources: snapshot };
}

// 3. Domain: tiered-commission (settlePartnerPayouts)
export function oracleTieredCommission(brackets, events, { bugC2FlatTopBracketOnSale = false } = {}) {
  const sorted = [...brackets].sort(
    (a, b) => (a.upToCents ?? Infinity) - (b.upToCents ?? Infinity),
  );

  const cumulativeCommission = (vol) => {
    let total = 0;
    let prev = 0;
    for (const br of sorted) {
      if (vol <= prev) break;
      const hi = br.upToCents === null ? vol : Math.min(vol, br.upToCents);
      if (hi > prev) {
        total += Math.floor(((hi - prev) * br.rateBps) / 10000);
      }
      if (br.upToCents === null) break;
      prev = br.upToCents;
    }
    return total;
  };

  const topBracketRate = (vol) => {
    let prev = 0;
    for (const br of sorted) {
      if (br.upToCents === null || vol <= br.upToCents) return br.rateBps;
      prev = br.upToCents;
    }
    return sorted[sorted.length - 1].rateBps;
  };

  const partners = new Map();
  const getPartner = (id) => {
    if (!partners.has(id)) {
      partners.set(id, { volume: 0, earned: 0 });
    }
    return partners.get(id);
  };

  const payouts = [];
  for (const ev of events) {
    const id = ev.partnerId.trim().toLowerCase();
    const p = getPartner(id);

    if (ev.type === 'reset_period') {
      p.volume = 0;
      p.earned = 0;
      payouts.push({ partnerId: id, deltaCommissionCents: 0, netVolumeCents: 0 });
    } else if (ev.type === 'sale') {
      const nextVol = p.volume + ev.amountCents;
      let delta;
      if (bugC2FlatTopBracketOnSale) {
        const rate = topBracketRate(nextVol);
        delta = Math.floor((ev.amountCents * rate) / 10000);
        p.volume = nextVol;
        p.earned += delta;
      } else {
        const nextTotal = cumulativeCommission(nextVol);
        delta = nextTotal - p.earned;
        p.volume = nextVol;
        p.earned = nextTotal;
      }
      payouts.push({ partnerId: id, deltaCommissionCents: delta, netVolumeCents: p.volume });
    } else if (ev.type === 'chargeback') {
      const nextVol = Math.max(0, p.volume - ev.amountCents);
      const nextTotal = cumulativeCommission(nextVol);
      const delta = nextTotal - p.earned;
      p.volume = nextVol;
      p.earned = nextTotal;
      payouts.push({ partnerId: id, deltaCommissionCents: delta, netVolumeCents: p.volume });
    }
  }

  const summary = [...partners.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([partnerId, p]) => ({
      partnerId,
      netVolumeCents: p.volume,
      netCommissionCents: p.earned,
    }));

  return { payouts, partners: summary };
}

// 4. Domain: ttl-lru-cache (runTieredCache)
export function oracleTtlLruCache(config, commands, { bugC4EvictLruBeforePurgingExpired = false } = {}) {
  const maxEntries = config.maxEntries;
  // map preserves LRU -> MRU insertion order
  const map = new Map();
  let hits = 0;
  let misses = 0;
  let evictions = 0;

  const purgeExpired = (at) => {
    for (const [k, rec] of [...map.entries()]) {
      if (rec.expiresAt <= at) map.delete(k);
    }
  };

  const outputs = [];
  for (const cmd of commands) {
    if (cmd.op === 'get') {
      purgeExpired(cmd.at);
      const rec = map.get(cmd.key);
      if (!rec) {
        misses += 1;
        outputs.push(null);
      } else {
        hits += 1;
        map.delete(cmd.key);
        map.set(cmd.key, rec);
        outputs.push(rec.value);
      }
    } else if (cmd.op === 'peek') {
      purgeExpired(cmd.at);
      const rec = map.get(cmd.key);
      outputs.push(rec ? rec.value : null);
    } else if (cmd.op === 'del') {
      purgeExpired(cmd.at);
      outputs.push(map.delete(cmd.key));
    } else if (cmd.op === 'put') {
      if (!bugC4EvictLruBeforePurgingExpired) {
        purgeExpired(cmd.at);
      } else {
        // Bug: if key exists but expired, delete that single key; if new key and map.size >= maxEntries, evicts oldest entry BEFORE purging other expired entries!
        const cur = map.get(cmd.key);
        if (cur && cur.expiresAt <= cmd.at) {
          map.delete(cmd.key);
        }
      }

      if (map.has(cmd.key)) {
        map.delete(cmd.key);
        map.set(cmd.key, { value: cmd.value, expiresAt: cmd.at + cmd.ttlMs });
        if (bugC4EvictLruBeforePurgingExpired) {
          purgeExpired(cmd.at);
        }
      } else {
        if (map.size >= maxEntries) {
          const oldestKey = map.keys().next().value;
          map.delete(oldestKey);
          evictions += 1;
        }
        if (bugC4EvictLruBeforePurgingExpired) {
          purgeExpired(cmd.at);
        }
        map.set(cmd.key, { value: cmd.value, expiresAt: cmd.at + cmd.ttlMs });
      }
      outputs.push('ok');
    }
  }

  const finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0;
  purgeExpired(finalAt);
  const liveKeysLruToMru = [...map.keys()];

  return {
    outputs,
    stats: { hits, misses, evictions },
    liveKeysLruToMru,
  };
}

// 5. Domain: window-aggregator (aggregateTumblingWindows)
export function oracleWindowAggregator(spec, points, { bugC3CloseRelativeToWinStart = false } = {}) {
  const { windowSizeMs, allowedLatenessMs } = spec;
  let maxObservedTs = -Infinity;
  const buckets = new Map(); // winStart -> { samples: Map<eventId, number> }
  let droppedLate = 0;
  let duplicatesIgnored = 0;

  const isClosed = (winStart) => {
    const winEnd = winStart + windowSizeMs;
    const threshold = bugC3CloseRelativeToWinStart
      ? winStart + allowedLatenessMs
      : winEnd + allowedLatenessMs;
    return maxObservedTs >= threshold;
  };

  const statuses = [];
  for (const pt of points) {
    if (pt.ts > maxObservedTs) {
      maxObservedTs = pt.ts;
    }
    const winStart = Math.floor(pt.ts / windowSizeMs) * windowSizeMs;
    if (isClosed(winStart)) {
      droppedLate += 1;
      statuses.push('late_window_closed');
      continue;
    }
    if (!buckets.has(winStart)) {
      buckets.set(winStart, new Map());
    }
    const b = buckets.get(winStart);
    if (b.has(pt.eventId)) {
      duplicatesIgnored += 1;
      statuses.push('duplicate');
      continue;
    }
    b.set(pt.eventId, pt.value);
    statuses.push('recorded');
  }

  const windows = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([winStart, b]) => {
      let sum = 0;
      for (const v of b.values()) sum += v;
      return {
        windowStart: winStart,
        windowEnd: winStart + windowSizeMs,
        closed: isClosed(winStart),
        count: b.size,
        sum,
      };
    });

  return {
    statuses,
    droppedLate,
    duplicatesIgnored,
    windows,
  };
}

// 6. Domain: saga-compensator (executeSagaWorkflows)
export function oracleSagaCompensator(stepCatalog, workflows, { bugC5ForwardCompensationOrder = false } = {}) {
  const stepMap = new Map(stepCatalog.map((s) => [s.stepId, s]));
  const poolBalances = new Map();
  for (const s of stepCatalog) {
    if (!poolBalances.has(s.resource)) {
      poolBalances.set(s.resource, s.initialCapacity);
    }
  }

  const results = [];
  for (const wf of workflows) {
    const executedCompensable = [];
    let passedPivot = false;
    let status = 'completed';
    const compensatedSteps = [];

    for (const call of wf.steps) {
      const def = stepMap.get(call.stepId);
      if (!def || call.forceFail || poolBalances.get(def.resource) < def.cost) {
        if (passedPivot) {
          status = 'failed_post_pivot';
        } else {
          status = 'rolled_back';
          const order = bugC5ForwardCompensationOrder
            ? executedCompensable
            : [...executedCompensable].reverse();
          for (const done of order) {
            poolBalances.set(done.resource, poolBalances.get(done.resource) + done.cost);
            compensatedSteps.push(done.stepId);
          }
        }
        break;
      }

      poolBalances.set(def.resource, poolBalances.get(def.resource) - def.cost);
      if (def.kind === 'pivot') {
        passedPivot = true;
      } else if (def.kind === 'compensable') {
        executedCompensable.push(def);
      }
    }

    results.push({
      workflowId: wf.workflowId,
      status,
      compensatedSteps,
    });
  }

  const resources = [...poolBalances.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([resource, remainingCapacity]) => ({ resource, remainingCapacity }));

  return { results, resources };
}
