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

// 1. Domain: lease-pool (manageLeasePool)
export function oracleLeasePool(config, commands, { bugC3CapacityBeforeOwnerCheck = false } = {}) {
  const maxSlots = config.maxSlots;
  const groups = new Map();
  const getGroup = (g) => {
    if (!groups.has(g)) groups.set(g, { draining: false, leases: new Map() });
    return groups.get(g);
  };

  const results = [];
  for (const cmd of commands) {
    const gKey = cmd.group.trim().toLowerCase();
    const grp = getGroup(gKey);
    // Purge expired at cmd.at
    for (const [owner, exp] of [...grp.leases.entries()]) {
      if (exp <= cmd.at) grp.leases.delete(owner);
    }

    if (cmd.op === 'drain_group') {
      grp.draining = true;
      results.push('draining_on');
    } else if (cmd.op === 'reopen_group') {
      grp.draining = false;
      results.push('draining_off');
    } else if (cmd.op === 'release') {
      const owner = cmd.owner.trim().toLowerCase();
      if (grp.leases.has(owner)) {
        grp.leases.delete(owner);
        results.push('released');
      } else {
        results.push('noop');
      }
    } else if (cmd.op === 'acquire') {
      const owner = cmd.owner.trim().toLowerCase();
      const hasExisting = grp.leases.has(owner);
      if (grp.draining && !hasExisting) {
        results.push('draining');
      } else if (bugC3CapacityBeforeOwnerCheck && grp.leases.size >= maxSlots) {
        results.push('full');
      } else if (!hasExisting && grp.leases.size >= maxSlots) {
        results.push('full');
      } else {
        const nextExp = cmd.at + cmd.ttlMs;
        const prevExp = grp.leases.get(owner) ?? -Infinity;
        grp.leases.set(owner, Math.max(prevExp, nextExp));
        results.push(hasExisting ? 'renewed' : 'granted');
      }
    }
  }

  const finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0;
  const summary = [...groups.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([group, grp]) => {
      const activeOwners = [...grp.leases.entries()]
        .filter(([, exp]) => finalAt < exp)
        .map(([owner]) => owner)
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return { group, draining: grp.draining, activeOwners };
    });

  return { results, groups: summary };
}

// 2. Domain: rate-window (evaluateRateBatch)
export function oracleRateWindow(policy, events, { bugC4DeleteAgedTxFromIndex = false } = {}) {
  const { windowMs, maxWeight, burstLimit } = policy;
  const tenants = new Map();
  const txOwner = new Map();

  const getTenant = (t) => {
    if (!tenants.has(t)) {
      tenants.set(t, {
        charges: [],
        totalAllowedWeight: 0,
        totalCreditedWeight: 0,
      });
    }
    return tenants.get(t);
  };

  const outcomes = [];
  for (const ev of events) {
    const tKey = ev.tenant.trim().toLowerCase();
    const ten = getTenant(tKey);

    if (bugC4DeleteAgedTxFromIndex) {
      for (const ch of ten.charges) {
        if (!ch.evicted && ev.at - ch.at >= windowMs) {
          ch.evicted = true;
          txOwner.delete(ch.txId);
        }
      }
    }

    const activeWeight = ten.charges
      .filter(ch => ev.at - ch.at < windowMs)
      .reduce((s, ch) => s + ch.liveWeight, 0);

    if (ev.op === 'peek') {
      outcomes.push({ status: 'peek', windowWeight: activeWeight, creditedWeight: 0 });
    } else if (ev.op === 'charge') {
      if (ev.weight > burstLimit || activeWeight + ev.weight > maxWeight) {
        outcomes.push({ status: 'denied', windowWeight: activeWeight, creditedWeight: 0 });
      } else {
        const rec = { txId: ev.txId, tenant: tKey, at: ev.at, liveWeight: ev.weight, evicted: false };
        ten.charges.push(rec);
        txOwner.set(ev.txId, rec);
        ten.totalAllowedWeight += ev.weight;
        outcomes.push({ status: 'allowed', windowWeight: activeWeight + ev.weight, creditedWeight: 0 });
      }
    } else if (ev.op === 'refund') {
      const rec = txOwner.get(ev.txId);
      if (!rec || rec.tenant !== tKey) {
        outcomes.push({ status: 'invalid_tx', windowWeight: activeWeight, creditedWeight: 0 });
      } else {
        const credit = Math.min(ev.weight, rec.liveWeight);
        rec.liveWeight -= credit;
        ten.totalCreditedWeight += credit;
        const nextActive = ten.charges
          .filter(ch => ev.at - ch.at < windowMs)
          .reduce((s, ch) => s + ch.liveWeight, 0);
        outcomes.push({ status: 'refunded', windowWeight: nextActive, creditedWeight: credit });
      }
    }
  }

  const summary = [...tenants.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([tenant, ten]) => ({
      tenant,
      totalAllowedWeight: ten.totalAllowedWeight,
      totalCreditedWeight: ten.totalCreditedWeight,
    }));

  return { outcomes, tenants: summary };
}

// 3. Domain: config-cascade (resolveScopedConfigs)
const TIER_RANK = { base: 0, region: 1, service: 2, instance: 3 };

export function oracleConfigCascade(layers, queries, { bugC3TombstoneBypassesLock = false } = {}) {
  return queries.map((q) => {
    const matching = [];
    for (let i = 0; i < layers.length; i++) {
      const lay = layers[i];
      const matches =
        lay.tier === 'base' ||
        (lay.tier === 'region' && lay.target === q.region) ||
        (lay.tier === 'service' && lay.target === q.service) ||
        (lay.tier === 'instance' && lay.target === q.instance);
      if (matches) matching.push({ lay, idx: i, rank: TIER_RANK[lay.tier] });
    }
    matching.sort((a, b) => (a.rank - b.rank) || (a.idx - b.idx));

    const values = new Map();
    const locked = new Set();

    for (const { lay } of matching) {
      for (const k of Object.keys(lay.entries)) {
        const val = lay.entries[k];
        if (val === null) {
          if (bugC3TombstoneBypassesLock || !locked.has(k)) {
            values.delete(k);
          }
        } else if (!locked.has(k)) {
          values.set(k, val);
        }
      }
      for (const lk of lay.lockedKeys) {
        if (values.has(lk)) locked.add(lk);
      }
    }

    const snapshot = new Map(values);
    const keys = [...snapshot.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const settings = keys.map((key) => {
      let value = snapshot.get(key);
      if (typeof value === 'string' && value.startsWith('ref:')) {
        const targetKey = value.slice(4);
        value = snapshot.has(targetKey) ? snapshot.get(targetKey) : '<unresolved>';
      }
      return { key, value, locked: locked.has(key) };
    });

    return { queryId: q.queryId, settings };
  });
}

// 4. Domain: order-book (matchOrderStream)
export function oracleOrderBook(commands, { bugC4TotalQtyReset = false } = {}) {
  let seq = 1;
  const bids = [];
  const asks = [];
  const byId = new Map();
  const trades = [];

  const sortBids = () => bids.sort((a, b) => (b.price - a.price) || (a.seq - b.seq));
  const sortAsks = () => asks.sort((a, b) => (a.price - b.price) || (a.seq - b.seq));

  for (const cmd of commands) {
    if (cmd.op === 'cancel') {
      const ord = byId.get(cmd.orderId);
      if (!ord) continue;
      byId.delete(cmd.orderId);
      const list = ord.side === 'buy' ? bids : asks;
      const idx = list.indexOf(ord);
      if (idx !== -1) list.splice(idx, 1);
    } else if (cmd.op === 'amend') {
      const ord = byId.get(cmd.orderId);
      if (!ord) continue;
      const oldTotal = ord.visibleQty + ord.hiddenQty;
      const newTotal = cmd.newVisibleQty + cmd.newHiddenQty;
      const losesPriority = bugC4TotalQtyReset
        ? newTotal > oldTotal
        : cmd.newVisibleQty > ord.visibleQty;
      ord.visibleQty = cmd.newVisibleQty;
      ord.hiddenQty = cmd.newHiddenQty;
      ord.displayPeak = cmd.newVisibleQty;
      if (losesPriority) ord.seq = seq++;
    } else if (cmd.op === 'submit') {
      let rem = cmd.totalQty;
      const opp = cmd.side === 'buy' ? asks : bids;
      const sortOpp = cmd.side === 'buy' ? sortAsks : sortBids;

      while (rem > 0) {
        sortOpp();
        if (opp.length === 0) break;
        const top = opp[0];
        const crosses = cmd.side === 'buy' ? cmd.price >= top.price : cmd.price <= top.price;
        if (!crosses) break;

        const fill = Math.min(rem, top.visibleQty);
        rem -= fill;
        top.visibleQty -= fill;
        trades.push({
          takerId: cmd.orderId,
          makerId: top.orderId,
          price: top.price,
          qty: fill,
        });

        if (top.visibleQty === 0) {
          if (top.hiddenQty > 0) {
            const take = Math.min(top.displayPeak, top.hiddenQty);
            top.visibleQty = take;
            top.hiddenQty -= take;
            top.seq = seq++;
          } else {
            opp.shift();
            byId.delete(top.orderId);
          }
        }
      }

      if (rem > 0) {
        const vis = Math.min(rem, cmd.displayQty);
        const hid = rem - vis;
        const entry = {
          orderId: cmd.orderId,
          side: cmd.side,
          price: cmd.price,
          visibleQty: vis,
          hiddenQty: hid,
          displayPeak: cmd.displayQty,
          seq: seq++,
        };
        byId.set(entry.orderId, entry);
        if (entry.side === 'buy') bids.push(entry);
        else asks.push(entry);
      }
    }
  }

  sortBids();
  sortAsks();
  return {
    trades,
    restingBids: bids.map(o => ({ orderId: o.orderId, price: o.price, visibleQty: o.visibleQty, hiddenQty: o.hiddenQty })),
    restingAsks: asks.map(o => ({ orderId: o.orderId, price: o.price, visibleQty: o.visibleQty, hiddenQty: o.hiddenQty })),
  };
}

// 5. Domain: event-dedup (ingestWebhookStream)
function canonicalJsonValue(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJsonValue).join(',') + ']';
  const keys = Object.keys(val).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalJsonValue(val[k])).join(',') + '}';
}

export function oracleEventDedup(config, deliveries, { bugC5RegisterRejectedInDedup = false } = {}) {
  const { dedupWindowMs } = config;
  const sources = new Map();

  const getSource = (s) => {
    if (!sources.has(s)) {
      sources.set(s, {
        nextSeq: 1,
        deliveredIds: [],
        buffer: new Map(), // seq -> eventId
        dedup: new Map(),  // eventId -> { fp, receivedAt }
      });
    }
    return sources.get(s);
  };

  const statuses = [];
  for (const d of deliveries) {
    const sKey = d.source.trim().toLowerCase();
    const st = getSource(sKey);
    const minTs = d.receivedAt - dedupWindowMs;

    for (const [eid, rec] of [...st.dedup.entries()]) {
      if (rec.receivedAt < minTs) st.dedup.delete(eid);
    }

    const fp = canonicalJsonValue(d.payload);
    const prev = st.dedup.get(d.eventId);
    if (prev) {
      statuses.push(prev.fp === fp ? 'duplicate' : 'conflict');
      continue;
    }

    if (bugC5RegisterRejectedInDedup) {
      st.dedup.set(d.eventId, { fp, receivedAt: d.receivedAt });
    }

    if (d.seq < st.nextSeq) {
      statuses.push('stale_seq');
      continue;
    }
    if (d.seq > st.nextSeq && st.buffer.has(d.seq)) {
      statuses.push('seq_collision');
      continue;
    }

    if (!bugC5RegisterRejectedInDedup) {
      st.dedup.set(d.eventId, { fp, receivedAt: d.receivedAt });
    }

    if (d.seq === st.nextSeq) {
      st.deliveredIds.push(d.eventId);
      st.nextSeq += 1;
      while (st.buffer.has(st.nextSeq)) {
        st.deliveredIds.push(st.buffer.get(st.nextSeq));
        st.buffer.delete(st.nextSeq);
        st.nextSeq += 1;
      }
      statuses.push('delivered');
    } else {
      st.buffer.set(d.seq, d.eventId);
      statuses.push('buffered');
    }
  }

  const summary = [...sources.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([source, st]) => ({
      source,
      nextSeq: st.nextSeq,
      deliveredIds: st.deliveredIds,
      bufferedCount: st.buffer.size,
    }));

  return { statuses, sources: summary };
}

// 6. Domain: rollup-tree (reconcileBudgetTree)
export function oracleRollupTree(nodes, patches, { bugC3DoubleCountCommonAncestors = false } = {}) {
  const byId = new Map();
  for (const n of nodes) {
    byId.set(n.id, {
      id: n.id,
      parentId: n.parentId,
      cap: n.cap,
      directSpend: n.directSpend,
    });
  }

  const computeSubtrees = () => {
    const sub = new Map();
    const calc = (id) => {
      if (sub.has(id)) return sub.get(id);
      let total = byId.get(id).directSpend;
      for (const other of byId.values()) {
        if (other.parentId === id) total += calc(other.id);
      }
      sub.set(id, total);
      return total;
    };
    for (const id of byId.keys()) calc(id);
    return sub;
  };

  const isDescendant = (candId, rootId) => {
    let cur = candId;
    while (cur !== null) {
      if (cur === rootId) return true;
      cur = byId.get(cur)?.parentId ?? null;
    }
    return false;
  };

  const outcomes = [];
  for (const p of patches) {
    const node = byId.get(p.id);
    if (!node) {
      outcomes.push('rejected');
      continue;
    }

    if (p.op === 'spend') {
      const nextDirect = node.directSpend + p.delta;
      if (nextDirect < 0) {
        outcomes.push('rejected');
        continue;
      }
      node.directSpend = nextDirect;
      const sub = computeSubtrees();
      const ok = [...byId.values()].every(n => sub.get(n.id) <= n.cap);
      if (!ok) {
        node.directSpend -= p.delta;
        outcomes.push('rejected');
      } else {
        outcomes.push('applied');
      }
    } else if (p.op === 'set_cap') {
      const sub = computeSubtrees();
      if (p.newCap < sub.get(node.id)) {
        outcomes.push('rejected');
      } else {
        node.cap = p.newCap;
        outcomes.push('applied');
      }
    } else if (p.op === 'reparent') {
      if (p.newParentId !== null && !byId.has(p.newParentId)) {
        outcomes.push('rejected');
        continue;
      }
      if (p.newParentId !== null && isDescendant(p.newParentId, node.id)) {
        outcomes.push('rejected');
        continue;
      }

      if (bugC3DoubleCountCommonAncestors) {
        const preSub = computeSubtrees();
        const moving = preSub.get(node.id);
        let cur = p.newParentId;
        let preCheckOk = true;
        while (cur !== null) {
          const anc = byId.get(cur);
          if (preSub.get(cur) + moving > anc.cap) {
            preCheckOk = false;
            break;
          }
          cur = anc.parentId;
        }
        if (!preCheckOk) {
          outcomes.push('rejected');
          continue;
        }
      }

      const oldParent = node.parentId;
      node.parentId = p.newParentId;
      const sub = computeSubtrees();
      const ok = [...byId.values()].every(n => sub.get(n.id) <= n.cap);
      if (!ok) {
        node.parentId = oldParent;
        outcomes.push('rejected');
      } else {
        outcomes.push('applied');
      }
    }
  }

  const finalSub = computeSubtrees();
  const rollups = [...byId.values()]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(n => ({
      id: n.id,
      parentId: n.parentId,
      directSpend: n.directSpend,
      subtreeSpend: finalSub.get(n.id),
      headroom: n.cap - finalSub.get(n.id),
    }));

  return { outcomes, rollups };
}
