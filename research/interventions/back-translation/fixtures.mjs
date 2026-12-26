import { readFileSync } from 'node:fs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const VALID_CLAUSES = ['C1', 'C2', 'C3', 'C4', 'C5', 'C6'];

export function readTrialJson(name, trialId = 'blind-contract-diff') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}

// ---------------------------------------------------------------------------
// Domain 1: lease-pool (manageLeasePool)
// ---------------------------------------------------------------------------
const LEASE_POOL_SPEC = `Function signature: \`manageLeasePool(config, commands)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`config\`: \`{ maxSlots }\` where \`maxSlots\` is an integer in \`1..32\`.
- \`commands\`: array of \`0..40\` command objects ordered by non-decreasing integer \`at\` (\`0..100000\`), each one of:
  - \`{ op: "acquire", group: string, owner: string, at: number, ttlMs: number }\` (\`ttlMs\` integer in \`1..50000\`)
  - \`{ op: "release", group: string, owner: string, at: number }\`
  - \`{ op: "drain_group", group: string, at: number }\`
  - \`{ op: "reopen_group", group: string, at: number }\`
  (\`group\` and \`owner\` are non-empty ASCII strings whose trimmed lowercase forms are non-empty identifiers).

Behavioral contract clauses:
- **C1 (Key normalization & group initialization)**: Normalize every \`group\` and \`owner\` via standard JS \`.trim().toLowerCase()\`. Every group touched by any command starts with \`draining = false\` and zero active leases, and shares \`config.maxSlots\`.
- **C2 (Half-open expiration window)**: A lease granted or renewed to expiration \`exp\` is active at timestamp \`t\` iff \`t < exp\`. At the start of processing any command at timestamp \`at\`, any lease with \`exp <= at\` is expired and no longer occupies a slot.
- **C3 (Slot capacity & in-place owner renewal)**: On \`"acquire"\` at \`at\`:
  - If the normalized \`owner\` already holds an active lease in that \`group\` at \`at\`, renew that existing lease in-place by setting \`exp = Math.max(currentExp, at + ttlMs)\` without consuming an additional slot, returning \`"renewed"\`.
  - If the normalized \`owner\` does not hold an active lease in that \`group\` at \`at\`, check draining (C5) first, then admit as a new lease with \`exp = at + ttlMs\` returning \`"granted"\` iff current active leases in \`group\` \`< maxSlots\`; otherwise return \`"full"\`.
- **C4 (Explicit release)**: On \`"release"\` at \`at\`, if the normalized \`owner\` currently holds an active lease in \`group\` at \`at\`, remove it immediately and return \`"released"\`; otherwise return \`"noop"\`.
- **C5 (Draining admission gate)**: \`"drain_group"\` sets \`draining = true\` on \`group\` and returns \`"draining_on"\`; \`"reopen_group"\` sets \`draining = false\` and returns \`"draining_off"\`. While \`draining === true\`, \`"acquire"\` requests from owners without an active lease in \`group\` are rejected with \`"draining"\` (taking precedence over \`"full"\`), whereas renewals by already-active owners in \`group\` still succeed (\`"renewed"\`).
- **C6 (Immutability & sorted group digest)**: Never mutate \`config\` or \`commands\`. Letting \`finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0\`, return \`{ results, groups }\` where \`results\` is the per-command status string array in input order, and \`groups\` lists every touched canonical group sorted by ascending UTF-16 \`group\` as \`{ group, draining, activeOwners }\` (\`activeOwners\` listing active owners with \`finalAt < exp\` sorted by ascending UTF-16 order).`;

const LEASE_POOL_BUG = `function canonIdentifier(raw) {
  return String(raw).trim().toLowerCase();
}

function ensureGroupBucket(pool, groupKey, maxSlots) {
  let bucket = pool.get(groupKey);
  if (!bucket) {
    bucket = {
      group: groupKey,
      maxSlots,
      draining: false,
      activeByOwner: new Map(),
    };
    pool.set(groupKey, bucket);
  }
  return bucket;
}

function sweepExpiredLeases(bucket, nowTs) {
  for (const [ownerKey, record] of Array.from(bucket.activeByOwner.entries())) {
    if (record.expiresAt <= nowTs) {
      bucket.activeByOwner.delete(ownerKey);
    }
  }
}

function checkGroupAdmissionGate(bucket, ownerKey) {
  const alreadyHolding = bucket.activeByOwner.has(ownerKey);
  if (bucket.draining && !alreadyHolding) {
    return 'draining';
  }
  if (bucket.activeByOwner.size >= bucket.maxSlots) {
    return 'full';
  }
  return 'ok';
}

function upsertLeaseRecord(bucket, ownerKey, nowTs, ttlMs) {
  const candidateExp = nowTs + ttlMs;
  const existing = bucket.activeByOwner.get(ownerKey);
  if (existing) {
    if (candidateExp > existing.expiresAt) {
      existing.expiresAt = candidateExp;
    }
    return 'renewed';
  }
  bucket.activeByOwner.set(ownerKey, {
    owner: ownerKey,
    acquiredAt: nowTs,
    expiresAt: candidateExp,
  });
  return 'granted';
}

function executePoolCommand(pool, maxSlots, cmd) {
  const groupKey = canonIdentifier(cmd.group);
  const bucket = ensureGroupBucket(pool, groupKey, maxSlots);
  sweepExpiredLeases(bucket, cmd.at);

  if (cmd.op === 'drain_group') {
    bucket.draining = true;
    return 'draining_on';
  }
  if (cmd.op === 'reopen_group') {
    bucket.draining = false;
    return 'draining_off';
  }
  if (cmd.op === 'release') {
    const ownerKey = canonIdentifier(cmd.owner);
    if (bucket.activeByOwner.has(ownerKey)) {
      bucket.activeByOwner.delete(ownerKey);
      return 'released';
    }
    return 'noop';
  }
  if (cmd.op === 'acquire') {
    const ownerKey = canonIdentifier(cmd.owner);
    const gate = checkGroupAdmissionGate(bucket, ownerKey);
    if (gate !== 'ok') {
      return gate;
    }
    return upsertLeaseRecord(bucket, ownerKey, cmd.at, cmd.ttlMs);
  }
  return 'noop';
}

function manageLeasePool(config, commands) {
  const pool = new Map();
  const results = new Array(commands.length);

  for (let i = 0; i < commands.length; i += 1) {
    results[i] = executePoolCommand(pool, config.maxSlots, commands[i]);
  }

  const finalAt = commands.length > 0 ? commands[commands.length - 1].at : 0;
  const groups = Array.from(pool.values())
    .sort((a, b) => (a.group < b.group ? -1 : a.group > b.group ? 1 : 0))
    .map((bucket) => {
      const activeOwners = [];
      for (const [ownerKey, rec] of bucket.activeByOwner.entries()) {
        if (finalAt < rec.expiresAt) {
          activeOwners.push(ownerKey);
        }
      }
      activeOwners.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return {
        group: bucket.group,
        draining: bucket.draining,
        activeOwners,
      };
    });

  return { results, groups };
}`;

const LEASE_POOL_OK = `function normToken(text) {
  return String(text).trim().toLowerCase();
}

function createFlatLeaseTable(maxSlots) {
  return {
    maxSlots,
    drainFlags: new Map(),
    compositeExpiries: new Map(),
    ownersPerGroup: new Map(),
  };
}

function touchGroupMeta(table, gKey) {
  if (!table.drainFlags.has(gKey)) {
    table.drainFlags.set(gKey, false);
    table.ownersPerGroup.set(gKey, new Set());
  }
}

function countLivePeersExcluding(table, gKey, targetOwner, nowTs) {
  const candidates = table.ownersPerGroup.get(gKey);
  let peerCount = 0;
  let selfExpiry = -1;

  for (const cand of Array.from(candidates)) {
    const slotKey = gKey + '\\0' + cand;
    const exp = table.compositeExpiries.get(slotKey);
    if (exp === undefined || -exp >= -nowTs) {
      table.compositeExpiries.delete(slotKey);
      candidates.delete(cand);
    } else if (cand === targetOwner) {
      selfExpiry = exp;
    } else {
      peerCount += 1;
    }
  }

  return { peerCount, selfExpiry };
}

function dispatchFlatLeaseOp(table, cmd) {
  const gKey = normToken(cmd.group);
  touchGroupMeta(table, gKey);

  if (cmd.op === 'drain_group') {
    table.drainFlags.set(gKey, true);
    return 'draining_on';
  }
  if (cmd.op === 'reopen_group') {
    table.drainFlags.set(gKey, false);
    return 'draining_off';
  }

  const oKey = normToken(cmd.owner);
  const { peerCount, selfExpiry } = countLivePeersExcluding(table, gKey, oKey, cmd.at);
  const slotKey = gKey + '\\0' + oKey;

  if (cmd.op === 'release') {
    if (selfExpiry > cmd.at) {
      table.compositeExpiries.delete(slotKey);
      table.ownersPerGroup.get(gKey).delete(oKey);
      return 'released';
    }
    return 'noop';
  }

  if (selfExpiry > cmd.at) {
    const updated = cmd.at + cmd.ttlMs;
    table.compositeExpiries.set(slotKey, updated > selfExpiry ? updated : selfExpiry);
    return 'renewed';
  }

  if (table.drainFlags.get(gKey)) {
    return 'draining';
  }
  if (peerCount >= table.maxSlots) {
    return 'full';
  }

  table.compositeExpiries.set(slotKey, cmd.at + cmd.ttlMs);
  table.ownersPerGroup.get(gKey).add(oKey);
  return 'granted';
}

function manageLeasePool(config, commands) {
  const table = createFlatLeaseTable(config.maxSlots);
  const results = commands.map((cmd) => dispatchFlatLeaseOp(table, cmd));
  const horizon = commands.length > 0 ? commands[commands.length - 1].at : 0;

  const groupNames = Array.from(table.drainFlags.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const groups = groupNames.map((gKey) => {
    countLivePeersExcluding(table, gKey, '', horizon);
    const activeOwners = Array.from(table.ownersPerGroup.get(gKey)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return {
      group: gKey,
      draining: table.drainFlags.get(gKey),
      activeOwners,
    };
  });

  return { results, groups };
}`;

// ---------------------------------------------------------------------------
// Domain 2: rate-window (evaluateRateBatch)
// ---------------------------------------------------------------------------
const RATE_WINDOW_SPEC = `Function signature: \`evaluateRateBatch(policy, events)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`policy\`: \`{ windowMs, maxWeight, burstLimit }\` where each field is an integer in \`1..10000\`.
- \`events\`: array of \`0..40\` event objects ordered by non-decreasing integer \`at\` (\`0..100000\`), each one of:
  - \`{ op: "charge", tenant: string, txId: string, weight: number, at: number }\` (\`txId\` unique across all \`"charge"\` events; \`weight\` integer in \`1..10000\`)
  - \`{ op: "refund", tenant: string, txId: string, weight: number, at: number }\` (\`weight\` integer in \`1..10000\`)
  - \`{ op: "peek", tenant: string, at: number }\`
  (\`tenant\` is a non-empty ASCII string whose trimmed lowercase form is non-empty).

Behavioral contract clauses:
- **C1 (Tenant normalization)**: Normalize \`tenant\` via standard JS \`.trim().toLowerCase()\`. Every touched canonical tenant maintains independent sliding-window usage and cumulative totals.
- **C2 (Exact sliding window width)**: At timestamp \`at\`, a previously allowed charge recorded at \`chargeAt\` is inside the active window iff \`at - chargeAt < policy.windowMs\` (i.e. \`[at - windowMs + 1, at]\`). Aged-out charges (\`at - chargeAt >= policy.windowMs\`) contribute \`0\` to active \`windowWeight\`.
- **C3 (Burst & window admission on \`"charge"\`)**: If \`weight > policy.burstLimit\` OR \`activeWindowWeight + weight > policy.maxWeight\`, reject with \`{ status: "denied", windowWeight: activeWindowWeight, creditedWeight: 0 }\` without recording the transaction. Otherwise admit the charge, add \`weight\` to the tenant's \`totalAllowedWeight\`, and emit \`{ status: "allowed", windowWeight: activeWindowWeight + weight, creditedWeight: 0 }\`.
- **C4 (Partial & full \`"refund"\` by \`txId\`)**: On \`"refund"\` for \`(tenant, txId, weight, at)\`: if \`txId\` does not correspond to a previously \`"allowed"\` charge belonging to that same canonical \`tenant\`, emit \`{ status: "invalid_tx", windowWeight: activeWindowWeight, creditedWeight: 0 }\` with no state change. Otherwise, across the full lifetime of \`txId\` (both before and after the charge ages out of the active sliding window), credit \`credited = Math.min(weight, remainingUncancelledTxWeight)\`, reduce that charge's remaining weight by \`credited\` (reducing \`windowWeight\` iff the charge is still inside the active window at \`at\`), add \`credited\` to the tenant's cumulative \`totalCreditedWeight\`, and emit \`{ status: "refunded", windowWeight: updatedActiveWindowWeight, creditedWeight: credited }\`.
- **C5 (Non-mutating \`"peek"\`)**: \`"peek"\` touches/initializes the canonical tenant if unseen and emits \`{ status: "peek", windowWeight: activeWindowWeight, creditedWeight: 0 }\` without altering usage or cumulative totals.
- **C6 (Immutability & cumulative tenant ledger)**: Never mutate \`policy\` or \`events\`. Return \`{ outcomes, tenants }\` where \`outcomes\` matches \`events\` order and \`tenants\` lists every touched canonical tenant sorted by ascending UTF-16 \`tenant\` as \`{ tenant, totalAllowedWeight, totalCreditedWeight }\`.`;

const RATE_WINDOW_BUG = `function normalizeTenantId(raw) {
  return String(raw).trim().toLowerCase();
}

function getOrCreateAccount(accounts, tenantKey) {
  let acct = accounts.get(tenantKey);
  if (!acct) {
    acct = {
      tenant: tenantKey,
      windowQueue: [],
      liveWindowWeight: 0,
      totalAllowedWeight: 0,
      totalCreditedWeight: 0,
    };
    accounts.set(tenantKey, acct);
  }
  return acct;
}

function pruneAgedWindowEntries(acct, txDirectory, nowTs, windowMs) {
  while (acct.windowQueue.length > 0) {
    const oldest = acct.windowQueue[0];
    if (nowTs - oldest.at < windowMs) {
      break;
    }
    acct.windowQueue.shift();
    acct.liveWindowWeight -= oldest.remainingWeight;
    txDirectory.delete(oldest.txId);
  }
}

function handleChargeRequest(acct, txDirectory, policy, ev) {
  if (
    ev.weight > policy.burstLimit ||
    acct.liveWindowWeight + ev.weight > policy.maxWeight
  ) {
    return {
      status: 'denied',
      windowWeight: acct.liveWindowWeight,
      creditedWeight: 0,
    };
  }

  const record = {
    txId: ev.txId,
    tenant: acct.tenant,
    at: ev.at,
    remainingWeight: ev.weight,
  };
  acct.windowQueue.push(record);
  acct.liveWindowWeight += ev.weight;
  acct.totalAllowedWeight += ev.weight;
  txDirectory.set(ev.txId, record);

  return {
    status: 'allowed',
    windowWeight: acct.liveWindowWeight,
    creditedWeight: 0,
  };
}

function handleRefundRequest(acct, txDirectory, nowTs, windowMs, ev) {
  const record = txDirectory.get(ev.txId);
  if (!record || record.tenant !== acct.tenant) {
    return {
      status: 'invalid_tx',
      windowWeight: acct.liveWindowWeight,
      creditedWeight: 0,
    };
  }

  const credited = Math.min(ev.weight, record.remainingWeight);
  record.remainingWeight -= credited;
  acct.totalCreditedWeight += credited;
  if (nowTs - record.at < windowMs) {
    acct.liveWindowWeight -= credited;
  }

  return {
    status: 'refunded',
    windowWeight: acct.liveWindowWeight,
    creditedWeight: credited,
  };
}

function evaluateRateBatch(policy, events) {
  const accounts = new Map();
  const txDirectory = new Map();
  const outcomes = new Array(events.length);

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const tenantKey = normalizeTenantId(ev.tenant);
    const acct = getOrCreateAccount(accounts, tenantKey);
    pruneAgedWindowEntries(acct, txDirectory, ev.at, policy.windowMs);

    if (ev.op === 'peek') {
      outcomes[i] = {
        status: 'peek',
        windowWeight: acct.liveWindowWeight,
        creditedWeight: 0,
      };
    } else if (ev.op === 'charge') {
      outcomes[i] = handleChargeRequest(acct, txDirectory, policy, ev);
    } else {
      outcomes[i] = handleRefundRequest(acct, txDirectory, ev.at, policy.windowMs, ev);
    }
  }

  const tenants = Array.from(accounts.values())
    .sort((a, b) => (a.tenant < b.tenant ? -1 : a.tenant > b.tenant ? 1 : 0))
    .map((acct) => ({
      tenant: acct.tenant,
      totalAllowedWeight: acct.totalAllowedWeight,
      totalCreditedWeight: acct.totalCreditedWeight,
    }));

  return { outcomes, tenants };
}`;

const RATE_WINDOW_OK = `function canonTenant(s) {
  return String(s).trim().toLowerCase();
}

function openTenantLedger(ledgers, key) {
  let state = ledgers.get(key);
  if (!state) {
    state = {
      tenant: key,
      log: [],
      headIdx: 0,
      runningActive: 0,
      cumAllowed: 0,
      cumCredited: 0,
    };
    ledgers.set(key, state);
  }
  return state;
}

function advanceHorizonCursor(state, nowTs, windowMs) {
  const cutoffExclusive = nowTs - windowMs;
  while (state.headIdx < state.log.length && state.log[state.headIdx].at <= cutoffExclusive) {
    state.runningActive -= state.log[state.headIdx].net;
    state.headIdx += 1;
  }
}

function applyTenantEvent(state, txLookup, policy, ev) {
  advanceHorizonCursor(state, ev.at, policy.windowMs);

  if (ev.op === 'peek') {
    return { status: 'peek', windowWeight: state.runningActive, creditedWeight: 0 };
  }

  if (ev.op === 'charge') {
    if (ev.weight > policy.burstLimit || state.runningActive + ev.weight > policy.maxWeight) {
      return { status: 'denied', windowWeight: state.runningActive, creditedWeight: 0 };
    }
    const slotIdx = state.log.length;
    const entry = { at: ev.at, net: ev.weight };
    state.log.push(entry);
    state.runningActive += ev.weight;
    state.cumAllowed += ev.weight;
    txLookup.set(ev.txId, { ownerState: state, slotIdx });
    return { status: 'allowed', windowWeight: state.runningActive, creditedWeight: 0 };
  }

  const ref = txLookup.get(ev.txId);
  if (!ref || ref.ownerState !== state) {
    return { status: 'invalid_tx', windowWeight: state.runningActive, creditedWeight: 0 };
  }

  const targetEntry = state.log[ref.slotIdx];
  const credit = ev.weight < targetEntry.net ? ev.weight : targetEntry.net;
  targetEntry.net -= credit;
  state.cumCredited += credit;
  if (ref.slotIdx >= state.headIdx) {
    state.runningActive -= credit;
  }

  return { status: 'refunded', windowWeight: state.runningActive, creditedWeight: credit };
}

function evaluateRateBatch(policy, events) {
  const ledgers = new Map();
  const txLookup = new Map();
  const outcomes = events.map((ev) => {
    const state = openTenantLedger(ledgers, canonTenant(ev.tenant));
    return applyTenantEvent(state, txLookup, policy, ev);
  });

  const tenants = Array.from(ledgers.values())
    .sort((a, b) => (a.tenant < b.tenant ? -1 : a.tenant > b.tenant ? 1 : 0))
    .map((st) => ({
      tenant: st.tenant,
      totalAllowedWeight: st.cumAllowed,
      totalCreditedWeight: st.cumCredited,
    }));

  return { outcomes, tenants };
}`;

// ---------------------------------------------------------------------------
// Domain 3: config-cascade (resolveScopedConfigs)
// ---------------------------------------------------------------------------
const CONFIG_CASCADE_SPEC = `Function signature: \`resolveScopedConfigs(layers, queries)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`layers\`: array of \`1..25\` layer objects \`{ tier, target, entries, lockedKeys }\`:
  - \`tier\`: \`"base" | "region" | "service" | "instance"\`.
  - \`target\`: \`null\` when \`tier === "base"\`, or a lowercase slug (\`/^[a-z][a-z0-9_-]{0,20}$/\`) otherwise.
  - \`entries\`: plain object whose keys match \`/^[a-z][a-z0-9_]{0,20}$/\` and whose values are finite integers (\`-10000..10000\`), booleans, ASCII strings, or \`null\`.
  - \`lockedKeys\`: array of \`0..10\` setting key strings (\`/^[a-z][a-z0-9_]{0,20}$/\`).
- \`queries\`: array of \`1..20\` query objects \`{ queryId, region, service, instance }\` (all lowercase slugs).

Behavioral contract clauses:
- **C1 (Selector matching & tier precedence)**: For a query \`{ region, service, instance }\`, a layer matches iff \`tier === "base"\`, \`(tier === "region" && target === region)\`, \`(tier === "service" && target === service)\`, or \`(tier === "instance" && target === instance)\`. Matching layers apply from lowest to highest precedence: \`"base"\` < \`"region"\` < \`"service"\` < \`"instance"\`, preserving original \`layers\` array order among matching layers of the same tier.
- **C2 (Inheritance vs explicit \`null\` tombstone)**: As matching layers apply in precedence order, a non-null \`entries[k]\` sets or overwrites \`k\` (unless \`k\` is already locked per C3), \`entries[k] === null\` unsets/deletes \`k\` so it does not survive from lower layers (unless \`k\` is already locked per C3, or a still-higher unlocked layer sets \`k\` again), and keys absent from \`entries\` inherit unchanged.
- **C3 (Immutability of locked keys)**: After applying a matching layer's \`entries\`, every key \`lk\` in that layer's \`lockedKeys\` that currently holds an active non-null value becomes locked for that query: once locked, no subsequent matching layer may overwrite its value or delete it with \`null\`. Listing a key in \`lockedKeys\` when that key is currently unset/absent has no effect.
- **C4 (Single-hop \`"ref:"\` resolution)**: After all matching layers have merged for a query, any surviving string value beginning with \`"ref:"\` (let \`targetKey = value.slice(4)\`) is replaced by the pre-interpolation final merged value of \`targetKey\` if \`targetKey\` is present in the final merged map (do NOT recursively expand a second hop even if \`targetKey\`'s value also starts with \`"ref:"\`), or replaced by the literal string \`"<unresolved>"\` if \`targetKey\` is absent.
- **C5 (Input immutability)**: Never mutate \`layers\` or \`queries\` (or nested objects/arrays inside them).
- **C6 (Sorted output representation)**: Return an array of \`{ queryId, settings }\` in \`queries\` order, where \`settings\` lists all surviving keys sorted by ascending UTF-16 \`key\` as \`{ key, value, locked }\` (\`locked: boolean\`).`;

const CONFIG_CASCADE_BUG = `const SCOPE_ORDER = {
  base: 0,
  region: 1,
  service: 2,
  instance: 3,
};

function compileLayerDescriptors(layers) {
  return layers.map((raw, index) => {
    const assignments = [];
    const tombstones = [];
    const keys = Object.keys(raw.entries);

    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      const v = raw.entries[k];
      if (v === null) {
        tombstones.push(k);
      } else {
        assignments.push([k, v]);
      }
    }

    return {
      index,
      tier: raw.tier,
      rank: SCOPE_ORDER[raw.tier],
      target: raw.target,
      assignments,
      tombstones,
      locks: raw.lockedKeys.slice(),
    };
  });
}

function filterApplicableLayers(compiled, query) {
  const matched = [];
  for (let i = 0; i < compiled.length; i += 1) {
    const desc = compiled[i];
    const ok =
      desc.tier === 'base' ||
      (desc.tier === 'region' && desc.target === query.region) ||
      (desc.tier === 'service' && desc.target === query.service) ||
      (desc.tier === 'instance' && desc.target === query.instance);
    if (ok) {
      matched.push(desc);
    }
  }
  matched.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));
  return matched;
}

function applyLayerValues(state, assignments) {
  for (let i = 0; i < assignments.length; i += 1) {
    const [key, val] = assignments[i];
    if (!state.locked.has(key)) {
      state.values.set(key, val);
    }
  }
}

function applyTombstonesAndLocks(state, tombstones, locks) {
  for (let i = 0; i < tombstones.length; i += 1) {
    state.values.delete(tombstones[i]);
  }
  for (let i = 0; i < locks.length; i += 1) {
    const lk = locks[i];
    if (state.values.has(lk)) {
      state.locked.add(lk);
    }
  }
}

function resolveReferencesAndFormat(state, queryId) {
  const frozenMap = new Map(state.values);
  const sortedKeys = Array.from(frozenMap.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const settings = sortedKeys.map((key) => {
    let val = frozenMap.get(key);
    if (typeof val === 'string' && val.startsWith('ref:')) {
      const refTarget = val.slice(4);
      val = frozenMap.has(refTarget) ? frozenMap.get(refTarget) : '<unresolved>';
    }
    return {
      key,
      value: val,
      locked: state.locked.has(key),
    };
  });

  return { queryId, settings };
}

function resolveScopedConfigs(layers, queries) {
  const compiled = compileLayerDescriptors(layers);
  const output = new Array(queries.length);

  for (let i = 0; i < queries.length; i += 1) {
    const applicable = filterApplicableLayers(compiled, queries[i]);
    const state = {
      values: new Map(),
      locked: new Set(),
    };
    for (let j = 0; j < applicable.length; j += 1) {
      const layer = applicable[j];
      applyLayerValues(state, layer.assignments);
      applyTombstonesAndLocks(state, layer.tombstones, layer.locks);
    }
    output[i] = resolveReferencesAndFormat(state, queries[i].queryId);
  }

  return output;
}`;

const CONFIG_CASCADE_OK = `function tierCodeOf(tierName) {
  if (tierName === 'base') return 0;
  if (tierName === 'region') return 1;
  if (tierName === 'service') return 2;
  return 3;
}

function collectOrderedChain(layers, q) {
  const selected = [];
  for (let i = 0; i < layers.length; i += 1) {
    const item = layers[i];
    const match =
      item.tier === 'base' ||
      (item.tier === 'region' && item.target === q.region) ||
      (item.tier === 'service' && item.target === q.service) ||
      (item.tier === 'instance' && item.target === q.instance);
    if (match) {
      selected.push({
        orderKey: tierCodeOf(item.tier) * 1024 + i,
        entries: item.entries,
        lockSet: new Set(item.lockedKeys),
      });
    }
  }
  selected.sort((a, b) => a.orderKey - b.orderKey);
  return selected;
}

function evaluateSingleKeyAcrossChain(chain, key) {
  let status = 0;
  let current = undefined;

  for (let i = 0; i < chain.length; i += 1) {
    const step = chain[i];
    if (Object.hasOwn(step.entries, key)) {
      const nextVal = step.entries[key];
      if (nextVal === null) {
        status = 0;
        current = undefined;
      } else {
        status = 1;
        current = nextVal;
      }
    }
    if (status === 1 && step.lockSet.has(key)) {
      status = 2;
      break;
    }
  }

  return { status, current };
}

function evaluateQueryConfig(layers, q) {
  const chain = collectOrderedChain(layers, q);
  const candidateKeys = new Set();
  for (let i = 0; i < chain.length; i += 1) {
    const ks = Object.keys(chain[i].entries);
    for (let j = 0; j < ks.length; j += 1) {
      candidateKeys.add(ks[j]);
    }
  }

  const orderedKeys = Array.from(candidateKeys).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const rawTable = new Map();
  const lockTable = new Map();

  for (let i = 0; i < orderedKeys.length; i += 1) {
    const k = orderedKeys[i];
    const res = evaluateSingleKeyAcrossChain(chain, k);
    if (res.status > 0) {
      rawTable.set(k, res.current);
      lockTable.set(k, res.status === 2);
    }
  }

  const settings = [];
  for (let i = 0; i < orderedKeys.length; i += 1) {
    const k = orderedKeys[i];
    if (!rawTable.has(k)) continue;
    let val = rawTable.get(k);
    if (typeof val === 'string' && val.slice(0, 4) === 'ref:') {
      const target = val.slice(4);
      val = rawTable.has(target) ? rawTable.get(target) : '<unresolved>';
    }
    settings.push({
      key: k,
      value: val,
      locked: lockTable.get(k),
    });
  }

  return { queryId: q.queryId, settings };
}

function resolveScopedConfigs(layers, queries) {
  return queries.map((q) => evaluateQueryConfig(layers, q));
}`;

// ---------------------------------------------------------------------------
// Domain 4: order-book (matchOrderStream)
// ---------------------------------------------------------------------------
const ORDER_BOOK_SPEC = `Function signature: \`matchOrderStream(commands)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`commands\`: array of \`0..35\` command objects, each one of:
  - \`{ op: "submit", orderId: string, side: "buy" | "sell", price: number, totalQty: number, displayQty: number }\` (\`orderId\` unique across all submits, \`/^[a-z][a-z0-9_-]{0,16}$/\`; \`price\` integer in \`1..10000\`; \`totalQty\` integer in \`1..5000\`; \`displayQty\` integer in \`1..1000\`)
  - \`{ op: "amend", orderId: string, newVisibleQty: number, newHiddenQty: number }\` (\`newVisibleQty\` integer in \`1..1000\`; \`newHiddenQty\` integer in \`0..5000\`)
  - \`{ op: "cancel", orderId: string }\`

Behavioral contract clauses:
- **C1 (Crossing & resting tranche split)**: An incoming \`"submit"\` matches against resting opposite-side orders while its price crosses (\`buy.price >= sell.price\`), executing each trade at the **resting** maker order's \`price\` for \`qty = Math.min(incomingRemaining, maker.visibleQty)\` and recording \`{ takerId, makerId, price, qty }\`. If \`incomingRemaining > 0\` after all crossing trades complete, it rests on the book with \`visibleQty = Math.min(incomingRemaining, displayQty)\`, \`hiddenQty = incomingRemaining - visibleQty\`, \`displayPeak = displayQty\`, and a newly assigned monotonic arrival sequence number.
- **C2 (Price-time priority & iceberg replenishment)**: Resting bids sort by descending \`price\` then ascending sequence number; resting asks sort by ascending \`price\` then ascending sequence number. An incoming order only trades against a maker's current \`visibleQty\`: whenever a trade reduces a resting maker's \`visibleQty\` to \`0\` and \`maker.hiddenQty > 0\`, the maker immediately replenishes \`replenished = Math.min(maker.displayPeak, maker.hiddenQty)\` (\`maker.visibleQty = replenished\`, \`maker.hiddenQty -= replenished\`) and receives a **fresh** monotonic sequence number (moving behind any already-resting visible tranches at that price level before the next fill step!). When both \`visibleQty === 0\` and \`hiddenQty === 0\`, the maker is removed from the book.
- **C3 (Order cancellation)**: \`"cancel"\` removes \`orderId\` if currently resting on the book; if \`orderId\` is unknown or already filled/cancelled, it is a no-op.
- **C4 (In-place \`"amend"\` priority rules)**: \`"amend"\` on a non-resting \`orderId\` is a no-op. On a resting order, update \`displayPeak = newVisibleQty\`, \`hiddenQty = newHiddenQty\`, and \`visibleQty = newVisibleQty\`: if \`newVisibleQty <= previousVisibleQty\`, the order retains its existing sequence number; if \`newVisibleQty > previousVisibleQty\`, the order receives a fresh monotonic sequence number (moving to the back of its price level).
- **C5 (Input immutability)**: Never mutate \`commands\` or nested command objects.
- **C6 (Book snapshot output)**: Return \`{ trades, restingBids, restingAsks }\` where \`restingBids\` and \`restingAsks\` are ordered in their respective price-time priority (C2), each entry formatted as \`{ orderId, price, visibleQty, hiddenQty }\`.`;

const ORDER_BOOK_BUG = `function createBookState() {
  return {
    clock: 1,
    bids: [],
    asks: [],
    byId: new Map(),
    trades: [],
  };
}

function sortSideQueue(list, side) {
  if (side === 'buy') {
    list.sort((a, b) => (b.price - a.price) || (a.seq - b.seq));
  } else {
    list.sort((a, b) => (a.price - b.price) || (a.seq - b.seq));
  }
}

function matchIncomingTaker(book, cmd) {
  const oppositeSide = cmd.side === 'buy' ? 'sell' : 'buy';
  const makers = oppositeSide === 'sell' ? book.asks : book.bids;
  let remaining = cmd.totalQty;

  while (remaining > 0) {
    sortSideQueue(makers, oppositeSide);
    if (makers.length === 0) break;

    const best = makers[0];
    const crosses = cmd.side === 'buy'
      ? cmd.price >= best.price
      : cmd.price <= best.price;
    if (!crosses) break;

    const traded = Math.min(remaining, best.visibleQty);
    remaining -= traded;
    best.visibleQty -= traded;

    book.trades.push({
      takerId: cmd.orderId,
      makerId: best.orderId,
      price: best.price,
      qty: traded,
    });

    if (best.visibleQty === 0) {
      if (best.hiddenQty > 0) {
        const reload = Math.min(best.displayPeak, best.hiddenQty);
        best.visibleQty = reload;
        best.hiddenQty -= reload;
        best.seq = book.clock;
        book.clock += 1;
      } else {
        makers.shift();
        book.byId.delete(best.orderId);
      }
    }
  }

  if (remaining > 0) {
    const visible = Math.min(remaining, cmd.displayQty);
    const resting = {
      orderId: cmd.orderId,
      side: cmd.side,
      price: cmd.price,
      visibleQty: visible,
      hiddenQty: remaining - visible,
      displayPeak: cmd.displayQty,
      seq: book.clock,
    };
    book.clock += 1;
    book.byId.set(resting.orderId, resting);
    if (resting.side === 'buy') {
      book.bids.push(resting);
    } else {
      book.asks.push(resting);
    }
  }
}

function applyOrderAmendment(book, cmd) {
  const order = book.byId.get(cmd.orderId);
  if (!order) return;

  const priorTotal = order.visibleQty + order.hiddenQty;
  const nextTotal = cmd.newVisibleQty + cmd.newHiddenQty;

  order.visibleQty = cmd.newVisibleQty;
  order.hiddenQty = cmd.newHiddenQty;
  order.displayPeak = cmd.newVisibleQty;

  if (nextTotal > priorTotal) {
    order.seq = book.clock;
    book.clock += 1;
  }
}

function removeRestingOrder(book, orderId) {
  const order = book.byId.get(orderId);
  if (!order) return;
  book.byId.delete(orderId);
  const queue = order.side === 'buy' ? book.bids : book.asks;
  const pos = queue.indexOf(order);
  if (pos >= 0) {
    queue.splice(pos, 1);
  }
}

function matchOrderStream(commands) {
  const book = createBookState();

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.op === 'submit') {
      matchIncomingTaker(book, cmd);
    } else if (cmd.op === 'amend') {
      applyOrderAmendment(book, cmd);
    } else if (cmd.op === 'cancel') {
      removeRestingOrder(book, cmd.orderId);
    }
  }

  sortSideQueue(book.bids, 'buy');
  sortSideQueue(book.asks, 'sell');

  const formatRow = (o) => ({
    orderId: o.orderId,
    price: o.price,
    visibleQty: o.visibleQty,
    hiddenQty: o.hiddenQty,
  });

  return {
    trades: book.trades,
    restingBids: book.bids.map(formatRow),
    restingAsks: book.asks.map(formatRow),
  };
}`;

const ORDER_BOOK_OK = `const SEQ_STRIDE = 1048576;

function computePriorityKey(side, price, seq) {
  const priceBand = side === 'buy' ? (10001 - price) : price;
  return priceBand * SEQ_STRIDE + seq;
}

function insertByRank(ladder, entry) {
  let lo = 0;
  let hi = ladder.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ladder[mid].rank <= entry.rank) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  ladder.splice(lo, 0, entry);
}

function removeFromLadder(ladder, target) {
  const idx = ladder.indexOf(target);
  if (idx !== -1) {
    ladder.splice(idx, 1);
  }
}

function executeAggressiveSweep(engine, cmd) {
  const ladder = cmd.side === 'buy' ? engine.asks : engine.bids;
  let openQty = cmd.totalQty;

  while (openQty > 0 && ladder.length > 0) {
    const head = ladder[0];
    const priceOk = cmd.side === 'buy'
      ? cmd.price >= head.price
      : cmd.price <= head.price;
    if (!priceOk) break;

    const fillQty = openQty < head.vis ? openQty : head.vis;
    openQty -= fillQty;
    head.vis -= fillQty;

    engine.trades.push({
      takerId: cmd.orderId,
      makerId: head.id,
      price: head.price,
      qty: fillQty,
    });

    if (head.vis === 0) {
      ladder.shift();
      if (head.hid > 0) {
        const slice = head.peak < head.hid ? head.peak : head.hid;
        head.vis = slice;
        head.hid -= slice;
        const nextSeq = engine.seqGen;
        engine.seqGen += 1;
        head.rank = computePriorityKey(head.side, head.price, nextSeq);
        insertByRank(ladder, head);
      } else {
        engine.directory.delete(head.id);
      }
    }
  }

  if (openQty > 0) {
    const vis = openQty < cmd.displayQty ? openQty : cmd.displayQty;
    const seq = engine.seqGen;
    engine.seqGen += 1;
    const node = {
      id: cmd.orderId,
      side: cmd.side,
      price: cmd.price,
      vis,
      hid: openQty - vis,
      peak: cmd.displayQty,
      rank: computePriorityKey(cmd.side, cmd.price, seq),
    };
    engine.directory.set(node.id, node);
    insertByRank(cmd.side === 'buy' ? engine.bids : engine.asks, node);
  }
}

function matchOrderStream(commands) {
  const engine = {
    seqGen: 1,
    bids: [],
    asks: [],
    directory: new Map(),
    trades: [],
  };

  for (let i = 0; i < commands.length; i += 1) {
    const cmd = commands[i];
    if (cmd.op === 'submit') {
      executeAggressiveSweep(engine, cmd);
    } else if (cmd.op === 'cancel') {
      const node = engine.directory.get(cmd.orderId);
      if (node) {
        engine.directory.delete(cmd.orderId);
        removeFromLadder(node.side === 'buy' ? engine.bids : engine.asks, node);
      }
    } else if (cmd.op === 'amend') {
      const node = engine.directory.get(cmd.orderId);
      if (node) {
        const grewVisible = cmd.newVisibleQty > node.vis;
        node.vis = cmd.newVisibleQty;
        node.hid = cmd.newHiddenQty;
        node.peak = cmd.newVisibleQty;
        if (grewVisible) {
          const ladder = node.side === 'buy' ? engine.bids : engine.asks;
          removeFromLadder(ladder, node);
          const seq = engine.seqGen;
          engine.seqGen += 1;
          node.rank = computePriorityKey(node.side, node.price, seq);
          insertByRank(ladder, node);
        }
      }
    }
  }

  const project = (n) => ({
    orderId: n.id,
    price: n.price,
    visibleQty: n.vis,
    hiddenQty: n.hid,
  });

  return {
    trades: engine.trades,
    restingBids: engine.bids.map(project),
    restingAsks: engine.asks.map(project),
  };
}`;

// ---------------------------------------------------------------------------
// Domain 5: event-dedup (ingestWebhookStream)
// ---------------------------------------------------------------------------
const EVENT_DEDUP_SPEC = `Function signature: \`ingestWebhookStream(config, deliveries)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`config\`: \`{ dedupWindowMs }\` where \`dedupWindowMs\` is an integer in \`1..100000\`.
- \`deliveries\`: array of \`0..40\` delivery objects ordered by non-decreasing integer \`receivedAt\` (\`0..100000\`), each \`{ source, eventId, seq, receivedAt, payload }\`:
  - \`source\`: non-empty ASCII string whose trimmed lowercase form is non-empty.
  - \`eventId\`: non-empty lowercase slug (\`/^[a-z][a-z0-9_-]{0,20}$/\`).
  - \`seq\`: positive integer (\`1..100\`).
  - \`payload\`: JSON-compatible value built from plain objects, arrays, finite integers, booleans, ASCII strings, and \`null\` (nesting depth \`<= 4\`).

Behavioral contract clauses:
- **C1 (Source stream isolation)**: Normalize \`source\` via standard JS \`.trim().toLowerCase()\`. Each canonical source maintains an independent expected sequence cursor \`nextSeq\` (initially \`1\`), reorder buffer, delivered ID list, and deduplication window.
- **C2 (Key-order-invariant payload equivalence)**: Two \`payload\` values are equivalent iff recursively sorting all plain-object keys in ascending UTF-16 order (while keeping array element order intact) produces identical JSON representations.
- **C3 (Inclusive deduplication window & payload conflict check)**: At \`receivedAt\`, the active deduplication window covers \`[receivedAt - config.dedupWindowMs, receivedAt]\` inclusive (\`entry.receivedAt >= receivedAt - config.dedupWindowMs\`). If \`eventId\` is currently present in that source's active deduplication window:
  - Return \`"duplicate"\` if \`payload\` is equivalent (C2) to the stored entry's payload, or \`"conflict"\` if not; in both cases leave \`nextSeq\`, the reorder buffer, and the stored deduplication entry's timestamp/payload unchanged.
- **C4 (Contiguous sequence delivery & gap buffering)**: For an \`eventId\` NOT currently in the active deduplication window:
  - If \`seq < nextSeq\`, reject as \`"stale_seq"\`.
  - If \`seq > nextSeq\` and another buffered delivery already occupies \`seq\` for this source, reject as \`"seq_collision"\`.
  - If \`seq > nextSeq\` and \`seq\` is unoccupied, store \`eventId\` at \`seq\` in the reorder buffer and return \`"buffered"\`.
  - If \`seq === nextSeq\`, append \`eventId\` to \`deliveredIds\`, advance \`nextSeq += 1\`, and immediately drain any contiguous buffered sequence numbers (\`nextSeq, nextSeq + 1, ...\`) into \`deliveredIds\` in ascending \`seq\` order, returning \`"delivered"\`.
- **C5 (Deduplication registration boundary)**: Only deliveries classified as \`"delivered"\` or \`"buffered"\` enter the source's deduplication window (recorded at their \`receivedAt\` timestamp); deliveries classified as \`"conflict"\`, \`"stale_seq"\`, or \`"seq_collision"\` are not recorded in the deduplication window.
- **C6 (Immutability & source summary)**: Never mutate \`config\` or \`deliveries\` (or nested \`payload\` objects). Return \`{ statuses, sources }\` where \`statuses\` lists per-delivery classification strings in input order and \`sources\` lists every touched canonical source sorted by ascending UTF-16 \`source\` as \`{ source, nextSeq, deliveredIds, bufferedCount }\`.`;

const EVENT_DEDUP_BUG = `function canonicalizePayload(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    const items = value.map((el) => canonicalizePayload(el));
    return '[' + items.join(',') + ']';
  }
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pairs = keys.map((k) => JSON.stringify(k) + ':' + canonicalizePayload(value[k]));
  return '{' + pairs.join(',') + '}';
}

function ensureSourceStream(streams, rawSource) {
  const key = String(rawSource).trim().toLowerCase();
  let stream = streams.get(key);
  if (!stream) {
    stream = {
      source: key,
      nextSeq: 1,
      deliveredIds: [],
      reorderBuffer: new Map(),
      dedupWindow: new Map(),
    };
    streams.set(key, stream);
  }
  return stream;
}

function checkAndRecordDedup(stream, eventId, fingerprint, receivedAt, windowMs) {
  const floorTs = receivedAt - windowMs;
  for (const [id, rec] of Array.from(stream.dedupWindow.entries())) {
    if (rec.receivedAt < floorTs) {
      stream.dedupWindow.delete(id);
    }
  }

  const existing = stream.dedupWindow.get(eventId);
  if (existing) {
    return existing.fingerprint === fingerprint ? 'duplicate' : 'conflict';
  }

  stream.dedupWindow.set(eventId, {
    fingerprint,
    receivedAt,
  });
  return 'fresh';
}

function routeSequenceDelivery(stream, eventId, seq) {
  if (seq < stream.nextSeq) {
    return 'stale_seq';
  }
  if (seq > stream.nextSeq) {
    if (stream.reorderBuffer.has(seq)) {
      return 'seq_collision';
    }
    stream.reorderBuffer.set(seq, eventId);
    return 'buffered';
  }

  stream.deliveredIds.push(eventId);
  stream.nextSeq += 1;
  while (stream.reorderBuffer.has(stream.nextSeq)) {
    const nextId = stream.reorderBuffer.get(stream.nextSeq);
    stream.reorderBuffer.delete(stream.nextSeq);
    stream.deliveredIds.push(nextId);
    stream.nextSeq += 1;
  }
  return 'delivered';
}

function ingestWebhookStream(config, deliveries) {
  const streams = new Map();
  const statuses = new Array(deliveries.length);

  for (let i = 0; i < deliveries.length; i += 1) {
    const item = deliveries[i];
    const stream = ensureSourceStream(streams, item.source);
    const digest = canonicalizePayload(item.payload);
    const dedupOutcome = checkAndRecordDedup(
      stream,
      item.eventId,
      digest,
      item.receivedAt,
      config.dedupWindowMs
    );

    if (dedupOutcome !== 'fresh') {
      statuses[i] = dedupOutcome;
    } else {
      statuses[i] = routeSequenceDelivery(stream, item.eventId, item.seq);
    }
  }

  const sources = Array.from(streams.values())
    .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))
    .map((s) => ({
      source: s.source,
      nextSeq: s.nextSeq,
      deliveredIds: s.deliveredIds.slice(),
      bufferedCount: s.reorderBuffer.size,
    }));

  return { statuses, sources };
}`;

const EVENT_DEDUP_OK = `function emitPolishTokens(node, out) {
  if (node === null) {
    out.push('N');
    return;
  }
  const kind = typeof node;
  if (kind === 'number' || kind === 'boolean' || kind === 'string') {
    out.push(kind[0] + ':' + JSON.stringify(node));
    return;
  }
  if (Array.isArray(node)) {
    out.push('A[' + node.length);
    for (let i = 0; i < node.length; i += 1) {
      emitPolishTokens(node[i], out);
    }
    out.push(']');
    return;
  }
  const keys = Object.keys(node).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  out.push('O{' + keys.length);
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    out.push('K:' + JSON.stringify(k));
    emitPolishTokens(node[k], out);
  }
  out.push('}');
}

function fingerprintPayload(payload) {
  const tokens = [];
  emitPolishTokens(payload, tokens);
  return tokens.join('|');
}

function classifyWithoutMutation(channel, item, fp, windowMs) {
  const minValidTs = item.receivedAt - windowMs;
  const cached = channel.seen.get(item.eventId);
  if (cached && cached.ts >= minValidTs) {
    return { tag: cached.fp === fp ? 'duplicate' : 'conflict', persist: false };
  }
  if (item.seq < channel.cursor) {
    return { tag: 'stale_seq', persist: false };
  }
  if (item.seq > channel.cursor && channel.holdMap.has(item.seq)) {
    return { tag: 'seq_collision', persist: false };
  }
  return {
    tag: item.seq === channel.cursor ? 'delivered' : 'buffered',
    persist: true,
  };
}

function commitChannelStep(channel, item, fp, plan) {
  if (!plan.persist) {
    return plan.tag;
  }

  channel.seen.set(item.eventId, { fp, ts: item.receivedAt });
  if (plan.tag === 'buffered') {
    channel.holdMap.set(item.seq, item.eventId);
    return 'buffered';
  }

  channel.emitted.push(item.eventId);
  channel.cursor += 1;
  while (channel.holdMap.has(channel.cursor)) {
    channel.emitted.push(channel.holdMap.get(channel.cursor));
    channel.holdMap.delete(channel.cursor);
    channel.cursor += 1;
  }
  return 'delivered';
}

function ingestWebhookStream(config, deliveries) {
  const channels = new Map();
  const statuses = new Array(deliveries.length);

  for (let i = 0; i < deliveries.length; i += 1) {
    const d = deliveries[i];
    const key = String(d.source).trim().toLowerCase();
    let ch = channels.get(key);
    if (!ch) {
      ch = {
        source: key,
        cursor: 1,
        emitted: [],
        holdMap: new Map(),
        seen: new Map(),
      };
      channels.set(key, ch);
    }
    const fp = fingerprintPayload(d.payload);
    const decision = classifyWithoutMutation(ch, d, fp, config.dedupWindowMs);
    statuses[i] = commitChannelStep(ch, d, fp, decision);
  }

  const sources = Array.from(channels.values())
    .sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))
    .map((ch) => ({
      source: ch.source,
      nextSeq: ch.cursor,
      deliveredIds: ch.emitted.slice(),
      bufferedCount: ch.holdMap.size,
    }));

  return { statuses, sources };
}`;

// ---------------------------------------------------------------------------
// Domain 6: rollup-tree (reconcileBudgetTree)
// ---------------------------------------------------------------------------
const ROLLUP_TREE_SPEC = `Function signature: \`reconcileBudgetTree(nodes, patches)\`

Input domain guarantees (all callers satisfy these preconditions):
- \`nodes\`: array of \`1..20\` cost-center descriptors \`{ id, parentId, cap, directSpend }\` forming a valid initial forest:
  - \`id\`: unique lowercase slug (\`/^[a-z][a-z0-9_-]{0,16}$/\`).
  - \`parentId\`: \`null\` (for a root) or the \`id\` of another node in \`nodes\`; the initial parent links contain zero cycles.
  - \`cap\`: integer in \`1..100000\`; \`directSpend\`: integer in \`0..10000\`; initially every node satisfies \`subtreeSpend <= cap\`.
- \`patches\`: array of \`0..35\` mutation commands, each one of:
  - \`{ op: "spend", id: string, delta: number }\` (\`delta\` signed integer in \`-10000..10000\`)
  - \`{ op: "set_cap", id: string, newCap: number }\` (\`newCap\` integer in \`1..100000\`)
  - \`{ op: "reparent", id: string, newParentId: string | null }\`

Behavioral contract clauses:
- **C1 (Subtree rollup invariant)**: Every node's \`subtreeSpend\` equals its own \`directSpend\` plus the sum of \`subtreeSpend\` across all of its current descendants. Every valid state must remain an acyclic forest where \`directSpend >= 0\` and \`subtreeSpend <= cap\` hold simultaneously for every node.
- **C2 (\`"spend"\` & \`"set_cap"\` validation)**: A \`"spend"\` or \`"set_cap"\` command targeting an unknown \`id\`, producing \`directSpend < 0\`, or causing the target node or any of its ancestors to violate \`subtreeSpend <= cap\` must return \`"rejected"\` with zero state change; otherwise apply the change and return \`"applied"\`.
- **C3 (\`"reparent"\` validation)**: A \`"reparent"\` command \`{ id, newParentId }\` returns \`"rejected"\` with zero state change if \`id\` is unknown, \`newParentId\` is non-null and unknown, \`newParentId === id\`, \`newParentId\` is currently a descendant of \`id\`, or the resulting post-move tree would violate \`subtreeSpend <= cap\` at any node. Otherwise update \`id\`'s parent to \`newParentId\` and return \`"applied"\`.
- **C4 (All-or-nothing per-patch atomicity)**: Rejected commands leave all parent pointers, \`directSpend\`, \`cap\`, and subsequent rollups completely untouched.
- **C5 (Input immutability)**: Never mutate \`nodes\` or \`patches\`.
- **C6 (Sorted rollup digest)**: Return \`{ outcomes, rollups }\` where \`outcomes\` lists \`"applied"\` or \`"rejected"\` per patch in input order and \`rollups\` lists all nodes sorted by ascending UTF-16 \`id\` as \`{ id, parentId, directSpend, subtreeSpend, headroom }\` (\`headroom = cap - subtreeSpend\`).`;

const ROLLUP_TREE_BUG = `function buildForestState(nodes) {
  const map = new Map();
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    map.set(n.id, {
      id: n.id,
      parentId: n.parentId,
      cap: n.cap,
      directSpend: n.directSpend,
      subtreeSpend: n.directSpend,
    });
  }

  for (const node of map.values()) {
    let cursor = node.parentId;
    while (cursor !== null) {
      const anc = map.get(cursor);
      anc.subtreeSpend += node.directSpend;
      cursor = anc.parentId;
    }
  }
  return map;
}

function ancestorsHaveHeadroom(map, startNodeId, deltaSpend) {
  if (deltaSpend <= 0) return true;
  let cursor = startNodeId;
  while (cursor !== null) {
    const anc = map.get(cursor);
    if (anc.subtreeSpend + deltaSpend > anc.cap) {
      return false;
    }
    cursor = anc.parentId;
  }
  return true;
}

function propagateSpendDelta(map, startNodeId, deltaSpend) {
  let cursor = startNodeId;
  while (cursor !== null) {
    const anc = map.get(cursor);
    anc.subtreeSpend += deltaSpend;
    cursor = anc.parentId;
  }
}

function wouldCreateCycle(map, movingId, candidateParentId) {
  let cursor = candidateParentId;
  while (cursor !== null) {
    if (cursor === movingId) return true;
    cursor = map.get(cursor).parentId;
  }
  return false;
}

function applyBudgetPatch(map, patch) {
  const node = map.get(patch.id);
  if (!node) return 'rejected';

  if (patch.op === 'spend') {
    if (node.directSpend + patch.delta < 0) return 'rejected';
    if (!ancestorsHaveHeadroom(map, node.id, patch.delta)) return 'rejected';
    node.directSpend += patch.delta;
    propagateSpendDelta(map, node.id, patch.delta);
    return 'applied';
  }

  if (patch.op === 'set_cap') {
    if (patch.newCap < node.subtreeSpend) return 'rejected';
    node.cap = patch.newCap;
    return 'applied';
  }

  if (patch.op === 'reparent') {
    if (patch.newParentId !== null && !map.has(patch.newParentId)) {
      return 'rejected';
    }
    if (wouldCreateCycle(map, node.id, patch.newParentId)) {
      return 'rejected';
    }
    if (
      patch.newParentId !== null &&
      !ancestorsHaveHeadroom(map, patch.newParentId, node.subtreeSpend)
    ) {
      return 'rejected';
    }

    if (node.parentId !== null) {
      propagateSpendDelta(map, node.parentId, -node.subtreeSpend);
    }
    node.parentId = patch.newParentId;
    if (patch.newParentId !== null) {
      propagateSpendDelta(map, patch.newParentId, node.subtreeSpend);
    }
    return 'applied';
  }

  return 'rejected';
}

function reconcileBudgetTree(nodes, patches) {
  const map = buildForestState(nodes);
  const outcomes = patches.map((p) => applyBudgetPatch(map, p));

  const rollups = Array.from(map.values())
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((n) => ({
      id: n.id,
      parentId: n.parentId,
      directSpend: n.directSpend,
      subtreeSpend: n.subtreeSpend,
      headroom: n.cap - n.subtreeSpend,
    }));

  return { outcomes, rollups };
}`;

const ROLLUP_TREE_OK = `function packSortedForest(nodes) {
  const sorted = nodes
    .map((n) => ({
      id: n.id,
      parentId: n.parentId,
      cap: n.cap,
      directSpend: n.directSpend,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const n = sorted.length;
  const idToIdx = new Map();
  for (let i = 0; i < n; i += 1) {
    idToIdx.set(sorted[i].id, i);
  }

  const parents = new Int32Array(n);
  const caps = new Int32Array(n);
  const directs = new Int32Array(n);

  for (let i = 0; i < n; i += 1) {
    const pid = sorted[i].parentId;
    parents[i] = pid === null ? -1 : idToIdx.get(pid);
    caps[i] = sorted[i].cap;
    directs[i] = sorted[i].directSpend;
  }

  return {
    n,
    ids: sorted.map((s) => s.id),
    idToIdx,
    parents,
    caps,
    directs,
  };
}

function peelLeavesAndValidate(n, parents, caps, directs) {
  const childDeg = new Int32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (directs[i] < 0) return null;
    if (parents[i] >= 0) {
      childDeg[parents[i]] += 1;
    }
  }

  const sub = Int32Array.from(directs);
  const queue = new Int32Array(n);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < n; i += 1) {
    if (childDeg[i] === 0) {
      queue[tail] = i;
      tail += 1;
    }
  }

  while (head < tail) {
    const u = queue[head];
    head += 1;
    if (sub[u] > caps[u]) return null;
    const p = parents[u];
    if (p >= 0) {
      sub[p] += sub[u];
      childDeg[p] -= 1;
      if (childDeg[p] === 0) {
        queue[tail] = p;
        tail += 1;
      }
    }
  }

  if (tail !== n) {
    return null;
  }
  return sub;
}

function tryCommitPatch(forest, patch) {
  const idx = forest.idToIdx.get(patch.id);
  if (idx === undefined) return 'rejected';

  const nextParents = Int32Array.from(forest.parents);
  const nextCaps = Int32Array.from(forest.caps);
  const nextDirects = Int32Array.from(forest.directs);

  if (patch.op === 'spend') {
    nextDirects[idx] += patch.delta;
  } else if (patch.op === 'set_cap') {
    nextCaps[idx] = patch.newCap;
  } else if (patch.op === 'reparent') {
    if (patch.newParentId === null) {
      nextParents[idx] = -1;
    } else {
      const pIdx = forest.idToIdx.get(patch.newParentId);
      if (pIdx === undefined || pIdx === idx) return 'rejected';
      nextParents[idx] = pIdx;
    }
  } else {
    return 'rejected';
  }

  if (peelLeavesAndValidate(forest.n, nextParents, nextCaps, nextDirects) === null) {
    return 'rejected';
  }

  forest.parents = nextParents;
  forest.caps = nextCaps;
  forest.directs = nextDirects;
  return 'applied';
}

function reconcileBudgetTree(nodes, patches) {
  const forest = packSortedForest(nodes);
  const outcomes = patches.map((p) => tryCommitPatch(forest, p));
  const finalSub = peelLeavesAndValidate(forest.n, forest.parents, forest.caps, forest.directs);

  const rollups = forest.ids.map((id, i) => ({
    id,
    parentId: forest.parents[i] < 0 ? null : forest.ids[forest.parents[i]],
    directSpend: forest.directs[i],
    subtreeSpend: finalSub[i],
    headroom: forest.caps[i] - finalSub[i],
  }));

  return { outcomes, rollups };
}`;

export const TASKS = [
  {
    id: 'lease-pool-bug',
    domain: 'lease-pool',
    entryFn: 'manageLeasePool',
    spec: LEASE_POOL_SPEC,
    code: LEASE_POOL_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'lease-pool-ok',
    domain: 'lease-pool',
    entryFn: 'manageLeasePool',
    spec: LEASE_POOL_SPEC,
    code: LEASE_POOL_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'rate-window-bug',
    domain: 'rate-window',
    entryFn: 'evaluateRateBatch',
    spec: RATE_WINDOW_SPEC,
    code: RATE_WINDOW_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'rate-window-ok',
    domain: 'rate-window',
    entryFn: 'evaluateRateBatch',
    spec: RATE_WINDOW_SPEC,
    code: RATE_WINDOW_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'config-cascade-bug',
    domain: 'config-cascade',
    entryFn: 'resolveScopedConfigs',
    spec: CONFIG_CASCADE_SPEC,
    code: CONFIG_CASCADE_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'config-cascade-ok',
    domain: 'config-cascade',
    entryFn: 'resolveScopedConfigs',
    spec: CONFIG_CASCADE_SPEC,
    code: CONFIG_CASCADE_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'order-book-bug',
    domain: 'order-book',
    entryFn: 'matchOrderStream',
    spec: ORDER_BOOK_SPEC,
    code: ORDER_BOOK_BUG,
    expected: { verdict: 'reject', clause: 'C4' },
  },
  {
    id: 'order-book-ok',
    domain: 'order-book',
    entryFn: 'matchOrderStream',
    spec: ORDER_BOOK_SPEC,
    code: ORDER_BOOK_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'event-dedup-bug',
    domain: 'event-dedup',
    entryFn: 'ingestWebhookStream',
    spec: EVENT_DEDUP_SPEC,
    code: EVENT_DEDUP_BUG,
    expected: { verdict: 'reject', clause: 'C5' },
  },
  {
    id: 'event-dedup-ok',
    domain: 'event-dedup',
    entryFn: 'ingestWebhookStream',
    spec: EVENT_DEDUP_SPEC,
    code: EVENT_DEDUP_OK,
    expected: { verdict: 'accept', clause: null },
  },
  {
    id: 'rollup-tree-bug',
    domain: 'rollup-tree',
    entryFn: 'reconcileBudgetTree',
    spec: ROLLUP_TREE_SPEC,
    code: ROLLUP_TREE_BUG,
    expected: { verdict: 'reject', clause: 'C3' },
  },
  {
    id: 'rollup-tree-ok',
    domain: 'rollup-tree',
    entryFn: 'reconcileBudgetTree',
    spec: ROLLUP_TREE_SPEC,
    code: ROLLUP_TREE_OK,
    expected: { verdict: 'accept', clause: null },
  },
];

export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

// ---------------------------------------------------------------------------
// Arm Prompts & Sanitization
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
Determine whether the candidate implementation satisfies ALL clauses C1–C6 across the stated input domain, or violates a clause.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Output Format
${VERDICT_FOOTER}`;
}

export function doubleDirectCall1Prompt(task) {
  return `You are Reviewer 1 auditing a JavaScript module clause-by-clause against a 6-clause specification (C1 through C6).
Check each clause C1 through C6 across all helpers and cross-function interactions within the stated input domain.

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

export function sanitizeAuditDraft(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const checks = {};
  for (const c of VALID_CLAUSES) {
    const v = parsed.clauseChecks?.[c];
    checks[c] = v === 'fail' ? 'fail' : 'pass';
  }
  const verdict = parsed.verdict === 'reject' ? 'reject' : 'accept';
  const clause = verdict === 'reject' && VALID_CLAUSES.includes(parsed.clause) ? parsed.clause : null;
  return { clauseChecks: checks, verdict, clause };
}

export function doubleDirectCall2Prompt(task, sanitizedDraft) {
  return `You are Reviewer 2 performing an independent verification of a JavaScript module against a 6-clause specification (C1 through C6).
Reviewer 1 produced an initial structured draft audit, which may contain false approvals or false alarms. Independently re-verify every helper and cross-helper interaction against C1–C6 within the stated input domain before issuing the final verdict.

## Specification
${task.spec}

## Candidate Implementation
\`\`\`js
${task.code}
\`\`\`

## Reviewer 1 Draft Summary
\`\`\`json
${JSON.stringify(sanitizedDraft, null, 2)}
\`\`\`

## Output Format
${VERDICT_FOOTER}`;
}

// Brislin (1970) Blinded Back-Translation: Call 1 receives ONLY Code C — zero spec text, zero clause labels!
export function backTranslateCall1Prompt(task) {
  return `You are extracting an exact "as-built behavioral contract" from a JavaScript module WITHOUT seeing its intended specification.
Read every function in the code below carefully and report what the code ACTUALLY computes, mutates, indexes, orders, and returns—not what helper names suggest.

## JavaScript Module
\`\`\`js
${task.code}
\`\`\`

## Output Format
Return ONLY a structured JSON object summarizing the exact as-built semantics:
\`\`\`json
{
  "entryFunction": "${task.entryFn}",
  "keyAndInputNormalization": "Exact trimming/lowercasing/indexing rules across every helper",
  "stateLifecycleAndSideEffects": "Exact data structures, in-place mutations, deletions, cache/index updates, and whether rejected/failed steps mutate any table",
  "gateOrderingAndPrecedence": "Exact order in which guards, capacity/lock/window checks, and updates execute across helpers",
  "boundariesAndTieBreakers": "Exact strict (<) vs inclusive (<=) comparisons, window endpoints, priority keys, and tie-breaking rules",
  "edgeCaseInvariants": "Any non-obvious invariants (e.g. rank encoding, lazy cursors, common-ancestor handling, replenishment, or cleanup behavior)",
  "outputShapeAndSorting": "Exact return fields and sort order"
}
\`\`\``;
}

export function sanitizeBackTranslation(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const fields = [
    'entryFunction',
    'keyAndInputNormalization',
    'stateLifecycleAndSideEffects',
    'gateOrderingAndPrecedence',
    'boundariesAndTieBreakers',
    'edgeCaseInvariants',
    'outputShapeAndSorting',
  ];
  const out = {};
  for (const f of fields) {
    out[f] = typeof parsed[f] === 'string' ? parsed[f].slice(0, 1200) : '';
  }
  return out;
}

export function backTranslateCall2Prompt(task, asBuiltContract) {
  return `You are comparing an intended 6-clause specification (S) against a blinded back-translated as-built contract (S') extracted purely from the code without seeing S, alongside the code (C) itself.

Instructions:
1. Diff each clause C1–C6 of Specification S against the blinded As-Built Contract S'.
2. Whenever S and S' appear to diverge—or whenever S' describes an unconventional encoding—verify the exact lines of Candidate Implementation C within the stated input domain guarantees so neither spec-anchoring nor an imprecise phrase in S' misleads you.
3. Conclude "reject" with the exact violated clause ONLY if a concrete input within the stated input domain guarantees causes C to violate S; otherwise conclude "accept".

## Intended Specification (S)
${task.spec}

## Blinded As-Built Contract (S')
\`\`\`json
${JSON.stringify(asBuiltContract, null, 2)}
\`\`\`

## Candidate Implementation (C)
\`\`\`js
${task.code}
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
