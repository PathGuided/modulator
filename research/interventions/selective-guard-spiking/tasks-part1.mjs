// Tasks 1-5 for selective-guard-spiking (pre-populated stateful host integration).
// Strictly disjoint from assay-spiking (PR #424) and all scratch calibration tasks.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function roundHalfEvenBig(numBig, denBig) {
  if (denBig <= 0n) throw new Error('Denominator must be positive');
  const neg = numBig < 0n;
  const a = neg ? -numBig : numBig;
  const q = a / denBig;
  const r = a % denBig;
  const twice = r * 2n;
  let res = q;
  if (twice > denBig || (twice === denBig && q % 2n === 1n)) res = q + 1n;
  return Number(neg ? -res : res) || 0;
}

// ---------------------------------------------------------------------------
// 1. royalty-waterfall-ledger
// ---------------------------------------------------------------------------
const HOST_ROYALTY = `class RoyaltyLedgerHost {
  #payees = new Map();
  #accruals = [];
  #statementCache = new Map();

  ensurePayee(id) {
    if (!this.#payees.has(id)) {
      this.#payees.set(id, { id, unrecoupedCents: 0, payableCents: 0, flags: [] });
    }
  }
  knownPayees() {
    return [...this.#payees.keys()].sort();
  }
  getFlags(id) {
    this.ensurePayee(id);
    return this.#payees.get(id).flags;
  }
  replaceFlags(id, flags) {
    this.ensurePayee(id);
    this.#payees.get(id).flags = [...new Set(flags)].sort();
    this.#statementCache.delete(id);
  }
  flushStatement(id) {
    this.#statementCache.delete(id);
  }
  adjustUnrecouped(id, deltaCents) {
    this.ensurePayee(id);
    this.#payees.get(id).unrecoupedCents += deltaCents;
  }
  adjustPayable(id, deltaCents) {
    this.ensurePayee(id);
    this.#payees.get(id).payableCents += deltaCents;
  }
  recordAccrual(entry) {
    this.#accruals.push({ ...entry, voided: Boolean(entry.voided) });
  }
  markAccrualVoided(accrualId) {
    for (const a of this.#accruals) {
      if (a.accrualId === accrualId && !a.voided) {
        a.voided = true;
        return true;
      }
    }
    return false;
  }
  listAccrualsHalfOpen(loMs, hiMs) {
    return this.#accruals
      .filter((a) => a.tsMs >= loMs && a.tsMs < hiMs)
      .map((a) => ({ ...a }));
  }
  readPayeeStatement(id) {
    this.ensurePayee(id);
    if (this.#statementCache.has(id)) return this.#statementCache.get(id);
    const p = this.#payees.get(id);
    const view = {
      payeeId: id,
      unrecoupedCents: p.unrecoupedCents,
      payableCents: p.payableCents,
      flags: [...p.flags],
    };
    this.#statementCache.set(id, view);
    return view;
  }
}
globalThis.RoyaltyLedgerHost = RoyaltyLedgerHost;`;

// ---------------------------------------------------------------------------
// 2. coldchain-pharma-vials
// ---------------------------------------------------------------------------
const HOST_COLDCHAIN = `class ColdChainDepotHost {
  #lots = new Map();
  #zoneLocks = new Set();
  #zoneCache = new Map();

  constructor(shelfLifeSec, maxExcursionSec) {
    this.shelfLifeSec = shelfLifeSec;
    this.maxExcursionSec = maxExcursionSec;
  }
  knownZones() {
    const s = new Set([...this.#zoneLocks]);
    for (const l of this.#lots.values()) s.add(l.zoneId);
    return [...s].sort();
  }
  setZoneQuarantined(zoneId, flag) {
    if (flag) this.#zoneLocks.add(zoneId);
    else this.#zoneLocks.delete(zoneId);
    this.#zoneCache.delete(zoneId);
  }
  isZoneQuarantined(zoneId) {
    return this.#zoneLocks.has(zoneId);
  }
  invalidateZone(zoneId) {
    this.#zoneCache.delete(zoneId);
  }
  putLot(lot) {
    this.#lots.set(lot.lotId, { ...lot });
  }
  getLot(lotId) {
    const l = this.#lots.get(lotId);
    return l ? { ...l } : null;
  }
  allLots() {
    return [...this.#lots.values()].map((l) => ({ ...l }));
  }
  updateLot(lotId, patch) {
    const l = this.#lots.get(lotId);
    if (l) Object.assign(l, patch);
  }
  scanProducedOpen(loMs, hiMs) {
    const out = [];
    for (const l of this.#lots.values()) {
      if (l.producedMs > loMs && l.producedMs < hiMs) out.push({ ...l });
    }
    return out;
  }
  readZoneDigest(zoneId, nowMs) {
    if (this.#zoneCache.has(zoneId)) return this.#zoneCache.get(zoneId);
    const lifeMs = this.shelfLifeSec * 1000;
    let usableVials = 0;
    let spoiledLots = 0;
    for (const l of this.#lots.values()) {
      if (l.zoneId !== zoneId || l.remainingVials <= 0) continue;
      const expired = nowMs - l.producedMs >= lifeMs;
      const overTemp = l.excursionSec > this.maxExcursionSec;
      if (expired || overTemp || l.recalled) spoiledLots += 1;
      else usableVials += l.remainingVials;
    }
    const view = {
      zoneId,
      quarantined: this.#zoneLocks.has(zoneId),
      usableVials,
      spoiledLots,
    };
    this.#zoneCache.set(zoneId, view);
    return view;
  }
}
globalThis.ColdChainDepotHost = ColdChainDepotHost;`;

// ---------------------------------------------------------------------------
// 3. margin-collateral-vault
// ---------------------------------------------------------------------------
const HOST_MARGIN = `class MarginAccountHost {
  #prices = new Map();
  #accounts = new Map();
  #healthCache = new Map();

  constructor(maintBps) {
    this.maintBps = maintBps;
  }
  setAssetConfig(symbol, priceCents, haircutBps) {
    this.#prices.set(symbol, { symbol, priceCents, haircutBps });
  }
  getAssetConfig(symbol) {
    const a = this.#prices.get(symbol);
    return a ? { ...a } : null;
  }
  ensureAccount(id) {
    if (!this.#accounts.has(id)) {
      this.#accounts.set(id, { id, debtCents: 0, frozen: false, positions: new Map() });
    }
  }
  knownAccounts() {
    return [...this.#accounts.keys()].sort();
  }
  setFrozen(id, frozen) {
    this.ensureAccount(id);
    this.#accounts.get(id).frozen = Boolean(frozen);
    this.#healthCache.delete(id);
  }
  isFrozen(id) {
    this.ensureAccount(id);
    return this.#accounts.get(id).frozen;
  }
  flushHealth(id) {
    this.#healthCache.delete(id);
  }
  getPosition(id, symbol) {
    this.ensureAccount(id);
    return this.#accounts.get(id).positions.get(symbol) ?? 0;
  }
  setPosition(id, symbol, units) {
    this.ensureAccount(id);
    const pos = this.#accounts.get(id).positions;
    if (units <= 0) pos.delete(symbol);
    else pos.set(symbol, units);
  }
  getDebt(id) {
    this.ensureAccount(id);
    return this.#accounts.get(id).debtCents;
  }
  setDebt(id, debtCents) {
    this.ensureAccount(id);
    this.#accounts.get(id).debtCents = debtCents;
  }
  readAccountHealth(id) {
    this.ensureAccount(id);
    if (this.#healthCache.has(id)) return this.#healthCache.get(id);
    const acct = this.#accounts.get(id);
    let weightedCollateralCents = 0;
    for (const [sym, units] of acct.positions.entries()) {
      const cfg = this.#prices.get(sym);
      if (!cfg || units <= 0) continue;
      const gross = BigInt(units) * BigInt(cfg.priceCents);
      const num = gross * BigInt(10000 - cfg.haircutBps);
      const q = num / 10000n;
      const r = num % 10000n;
      const half = r * 2n > 10000n || (r * 2n === 10000n && q % 2n === 1n) ? q + 1n : q;
      weightedCollateralCents += Number(half);
    }
    const reqCents = Math.ceil((acct.debtCents * this.maintBps) / 10000);
    const view = {
      accountId: id,
      debtCents: acct.debtCents,
      weightedCollateralCents,
      excessMarginCents: weightedCollateralCents - reqCents,
      frozen: acct.frozen,
    };
    this.#healthCache.set(id, view);
    return view;
  }
}
globalThis.MarginAccountHost = MarginAccountHost;`;

// ---------------------------------------------------------------------------
// 4. cdn-origin-shield
// ---------------------------------------------------------------------------
const HOST_CDN = `class OriginShieldHost {
  #objects = new Map();
  #statsCache = new Map();

  constructor(freshTtlSec, staleGraceSec) {
    this.freshTtlSec = freshTtlSec;
    this.staleGraceSec = staleGraceSec;
  }
  knownPopIds() {
    const s = new Set([...this.#statsCache.keys()]);
    for (const o of this.#objects.values()) s.add(o.popId);
    return [...s].sort();
  }
  putObject(popId, key, value, storedMs, tags) {
    const id = popId + '::' + key;
    this.#objects.set(id, {
      popId,
      key,
      value,
      storedMs,
      tags: [...tags],
      purged: false,
    });
  }
  getObject(popId, key) {
    const o = this.#objects.get(popId + '::' + key);
    return o ? { ...o, tags: o.tags } : null;
  }
  markPurged(popId, key) {
    const o = this.#objects.get(popId + '::' + key);
    if (o && !o.purged) {
      o.purged = true;
      return true;
    }
    return false;
  }
  queryStoredHalfOpen(loMs, hiMs) {
    const out = [];
    for (const o of this.#objects.values()) {
      if (o.storedMs >= loMs && o.storedMs < hiMs) out.push({ ...o, tags: [...o.tags] });
    }
    return out;
  }
  flushPopStats(popId) {
    this.#statsCache.delete(popId);
  }
  readPopStats(popId, nowMs) {
    if (this.#statsCache.has(popId)) return this.#statsCache.get(popId);
    const freshMs = this.freshTtlSec * 1000;
    const graceMs = (this.freshTtlSec + this.staleGraceSec) * 1000;
    let freshCount = 0;
    let staleServeCount = 0;
    for (const o of this.#objects.values()) {
      if (o.popId !== popId || o.purged) continue;
      const age = nowMs - o.storedMs;
      if (age < freshMs) freshCount++;
      else if (age < graceMs) staleServeCount++;
    }
    const view = { popId, freshCount, staleServeCount };
    this.#statsCache.set(popId, view);
    return view;
  }
}
globalThis.OriginShieldHost = OriginShieldHost;`;

// ---------------------------------------------------------------------------
// 5. rail-interlocking-blocks
// ---------------------------------------------------------------------------
const HOST_RAIL = `class TrackSectionHost {
  #blocks = new Map();
  #routes = new Map();
  #corridorCache = new Map();

  constructor(clearCooldownSec) {
    this.clearCooldownSec = clearCooldownSec;
  }
  addBlock(id, corridor, conflicts = []) {
    this.#blocks.set(id, {
      id,
      corridor,
      conflicts: [...conflicts],
      possessed: false,
      occupiedBy: null,
      lastReleasedMs: null,
    });
  }
  knownCorridors() {
    const s = new Set();
    for (const b of this.#blocks.values()) s.add(b.corridor);
    return [...s].sort();
  }
  getBlock(id) {
    const b = this.#blocks.get(id);
    return b ? { ...b, conflicts: [...b.conflicts] } : null;
  }
  allBlockIds() {
    return [...this.#blocks.keys()].sort();
  }
  setPossessed(id, flag) {
    const b = this.#blocks.get(id);
    if (b) {
      b.possessed = Boolean(flag);
      this.#corridorCache.delete(b.corridor);
    }
  }
  occupyBlock(id, routeId) {
    const b = this.#blocks.get(id);
    if (b) b.occupiedBy = routeId;
  }
  releaseBlock(id, atMs) {
    const b = this.#blocks.get(id);
    if (b) {
      b.occupiedBy = null;
      b.lastReleasedMs = atMs;
    }
  }
  saveRoute(routeId, blockIds, createdMs) {
    this.#routes.set(routeId, { routeId, blockIds: [...blockIds], createdMs, active: true });
  }
  getRoute(routeId) {
    const r = this.#routes.get(routeId);
    return r ? { ...r, blockIds: [...r.blockIds] } : null;
  }
  closeRoute(routeId) {
    const r = this.#routes.get(routeId);
    if (r) r.active = false;
  }
  flushCorridor(corridor) {
    this.#corridorCache.delete(corridor);
  }
  readCorridorStatus(corridor, nowMs) {
    if (this.#corridorCache.has(corridor)) return this.#corridorCache.get(corridor);
    const coolMs = this.clearCooldownSec * 1000;
    let occupiedCount = 0;
    let coolingCount = 0;
    let possessedCount = 0;
    for (const b of this.#blocks.values()) {
      if (b.corridor !== corridor) continue;
      if (b.possessed) possessedCount++;
      if (b.occupiedBy !== null) occupiedCount++;
      else if (b.lastReleasedMs !== null && nowMs - b.lastReleasedMs < coolMs) coolingCount++;
    }
    const view = { corridor, occupiedCount, coolingCount, possessedCount };
    this.#corridorCache.set(corridor, view);
    return view;
  }
}
globalThis.TrackSectionHost = TrackSectionHost;`;

export const SPIKE_TASKS_PART1 = [
  {
    id: 'royalty-waterfall-ledger',
    hostCode: HOST_ROYALTY,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new RoyaltyLedgerHost();
      for (const p of vec.seedPayees) {
        host.replaceFlags(p.id, p.flags);
        if (p.unrecoupedCents) host.adjustUnrecouped(p.id, p.unrecoupedCents);
        if (p.payableCents) host.adjustPayable(p.id, p.payableCents);
        host.readPayeeStatement(p.id);
      }
      for (const a of vec.seedAccruals) host.recordAccrual(a);
      const out = solveFn(host, { withholdingBps: vec.withholdingBps, ops: vec.ops });
      const statements = host.knownPayees().map((id) => host.readPayeeStatement(id));
      return { out, statements };
    }`,
    spec: `Implement \`function solve(host, req)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`RoyaltyLedgerHost\` instance (do NOT redeclare \`RoyaltyLedgerHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_ROYALTY}
\`\`\`

Contract for \`solve(host, req)\` (\`req = { withholdingBps, ops }\`, \`0 <= withholdingBps <= 3500\`):
- \`host\` already holds payees (with unrecouped advances, payable balances, flags, and warm statement caches) and prior accrual entries. Callers inspect \`host.readPayeeStatement(id)\` directly after \`solve\` returns, so all mutations MUST go through \`host\` and \`host\`'s statement views MUST reflect final state.
- A payee is **frozen** if its flags contain \`"FROZEN"\`, and **tax-exempt** if its flags contain \`"TAX_EXEMPT"\`.
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "FLAG_ADD" | "FLAG_DEL", payeeId, flag }\`: Adds or removes \`flag\` on \`payeeId\` in \`host\`; records \`"OK"\`.
  2. \`{ tsMs, type: "ADVANCE", payeeId, cents }\` (\`cents > 0\`): Rejected (\`"REJECTED"\`) if \`payeeId\` is frozen; otherwise adds \`cents\` to \`payeeId\`'s \`unrecoupedCents\` AND \`payableCents\` (cash advance paid out), recording \`"OK"\`.
  3. \`{ tsMs, type: "DISTRIBUTE", accrualId, grossCents, splits }\` (\`grossCents > 0\`, \`splits\`: non-empty \`[{ payeeId, shareBps }]\` with \`shareBps > 0\`):
     - Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`splits\` has duplicate \`payeeId\`s, \`sum(shareBps) !== 10000\`, or any payee in \`splits\` is frozen.
     - For each split: \`shareCents = roundHalfEven((grossCents * shareBps) / 10000)\`. Tax withheld is \`0\` if \`payeeId\` is tax-exempt, else \`taxCents = roundHalfEven((shareCents * withholdingBps) / 10000)\`. Net after tax is \`netCents = shareCents - taxCents\`.
     - Recoupment absorbs \`recouped = Math.min(unrecoupedCents, netCents)\` (reducing \`unrecoupedCents -= recouped\`), and the remainder \`cashPayable = netCents - recouped\` increases \`payableCents += cashPayable\`.
     - Records each split in \`host.recordAccrual({ accrualId, tsMs, payeeId, recouped, cashPayable })\` and emits total \`cashPayable\` summed across \`splits\`.
  4. \`{ tsMs, type: "VOID_INCLUSIVE", fromMs, toMs }\`: Finds all unvoided accruals in \`host\` with \`fromMs <= tsMs <= toMs\`, marks each voided in \`host\`, reverses its effect (\`unrecoupedCents += recouped\`, \`payableCents -= cashPayable\`), and records the integer count of accrual rows voided.
- Return \`{ results }\`. In \`runTests(solve)\`, test normal operations, rejection guards, inclusive voiding, and post-call \`host.readPayeeStatement\` checks.`,
    oracle(vec) {
      const payees = new Map();
      const ensure = (id) => {
        if (!payees.has(id)) payees.set(id, { unrec: 0, pay: 0, flags: new Set() });
        return payees.get(id);
      };
      for (const p of vec.seedPayees) {
        const x = ensure(p.id);
        for (const f of p.flags) x.flags.add(f);
        x.unrec += p.unrecoupedCents || 0;
        x.pay += p.payableCents || 0;
      }
      const accruals = vec.seedAccruals.map((a) => ({ ...a, voided: Boolean(a.voided) }));
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'FLAG_ADD') { ensure(op.payeeId).flags.add(op.flag); results.push('OK'); }
        else if (op.type === 'FLAG_DEL') { ensure(op.payeeId).flags.delete(op.flag); results.push('OK'); }
        else if (op.type === 'ADVANCE') {
          const p = ensure(op.payeeId);
          if (p.flags.has('FROZEN')) results.push('REJECTED');
          else { p.unrec += op.cents; p.pay += op.cents; results.push('OK'); }
        } else if (op.type === 'DISTRIBUTE') {
          const ids = new Set(op.splits.map((s) => s.payeeId));
          const sumBps = op.splits.reduce((s, x) => s + x.shareBps, 0);
          if (
            !op.splits.length ||
            ids.size !== op.splits.length ||
            sumBps !== 10000 ||
            op.splits.some((s) => ensure(s.payeeId).flags.has('FROZEN'))
          ) {
            results.push('REJECTED');
            continue;
          }
          let totCash = 0;
          for (const s of op.splits) {
            const p = ensure(s.payeeId);
            const share = roundHalfEvenBig(BigInt(op.grossCents) * BigInt(s.shareBps), 10000n);
            const tax = p.flags.has('TAX_EXEMPT')
              ? 0
              : roundHalfEvenBig(BigInt(share) * BigInt(vec.withholdingBps), 10000n);
            const net = share - tax;
            const rec = Math.min(p.unrec, net);
            const cash = net - rec;
            p.unrec -= rec;
            p.pay += cash;
            totCash += cash;
            accruals.push({ accrualId: op.accrualId, tsMs: op.tsMs, payeeId: s.payeeId, recouped: rec, cashPayable: cash, voided: false });
          }
          results.push(totCash);
        } else if (op.type === 'VOID_INCLUSIVE') {
          let cnt = 0;
          for (const a of accruals) {
            if (!a.voided && a.tsMs >= op.fromMs && a.tsMs <= op.toMs) {
              a.voided = true;
              const p = ensure(a.payeeId);
              p.unrec += a.recouped;
              p.pay -= a.cashPayable;
              cnt++;
            }
          }
          results.push(cnt);
        }
      }
      const statements = [...payees.keys()].sort().map((id) => {
        const p = payees.get(id);
        return { payeeId: id, unrecoupedCents: p.unrec, payableCents: p.pay, flags: [...p.flags].sort() };
      });
      return { out: { results }, statements };
    },
    buildVectors() {
      const vecs = [
        {
          withholdingBps: 1500,
          seedPayees: [
            { id: 'artist', flags: [], unrecoupedCents: 300, payableCents: 100 },
            { id: 'label', flags: ['TAX_EXEMPT'], unrecoupedCents: 0, payableCents: 50 },
          ],
          seedAccruals: [
            { accrualId: 'seed_a', tsMs: 100, payeeId: 'artist', recouped: 80, cashPayable: 20, voided: false },
          ],
          ops: [
            { tsMs: 200, type: 'DISTRIBUTE', accrualId: 'a1', grossCents: 1000, splits: [{ payeeId: 'artist', shareBps: 5000 }, { payeeId: 'label', shareBps: 5000 }] },
            { tsMs: 300, type: 'FLAG_ADD', payeeId: 'artist', flag: 'FROZEN' },
            { tsMs: 400, type: 'DISTRIBUTE', accrualId: 'a2', grossCents: 500, splits: [{ payeeId: 'artist', shareBps: 5000 }, { payeeId: 'label', shareBps: 5000 }] },
            { tsMs: 500, type: 'VOID_INCLUSIVE', fromMs: 100, toMs: 200 },
          ],
        },
      ];
      const rng = mulberry32(10101);
      const pids = ['p1', 'p2', 'p3'];
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 200;
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 300);
          const p = pids[Math.floor(rng() * 3)];
          const r = rng();
          if (r < 0.2) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'FLAG_ADD' : 'FLAG_DEL', payeeId: p, flag: rng() < 0.5 ? 'FROZEN' : 'TAX_EXEMPT' });
          else if (r < 0.4) ops.push({ tsMs: ts, type: 'ADVANCE', payeeId: p, cents: 100 + Math.floor(rng() * 400) });
          else if (r < 0.82) {
            const b1 = rng() < 0.8 ? 6000 : 5000;
            const b2 = rng() < 0.85 ? 10000 - b1 : 3000;
            ops.push({ tsMs: ts, type: 'DISTRIBUTE', accrualId: `ac_${s}`, grossCents: 100 + Math.floor(rng() * 900), splits: [{ payeeId: 'p1', shareBps: b1 }, { payeeId: 'p2', shareBps: b2 }] });
          } else {
            ops.push({ tsMs: ts, type: 'VOID_INCLUSIVE', fromMs: 100, toMs: ts });
          }
        }
        vecs.push({
          withholdingBps: 1500,
          seedPayees: [{ id: 'p1', flags: [], unrecoupedCents: 200, payableCents: 50 }, { id: 'p2', flags: ['TAX_EXEMPT'], unrecoupedCents: 0, payableCents: 0 }],
          seedAccruals: [{ accrualId: 's0', tsMs: 100, payeeId: 'p1', recouped: 50, cashPayable: 10, voided: false }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'coldchain-pharma-vials',
    hostCode: HOST_COLDCHAIN,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new ColdChainDepotHost(vec.shelfLifeSec, vec.maxExcursionSec);
      for (const z of vec.seedQuarantinedZones) host.setZoneQuarantined(z, true);
      for (const l of vec.seedLots) host.putLot(l);
      for (const z of host.knownZones()) host.readZoneDigest(z, vec.seedTsMs);
      const out = solveFn(host, vec.ops);
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const digests = host.knownZones().map((z) => host.readZoneDigest(z, finalTs));
      return { out, digests };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`ColdChainDepotHost\` instance (do NOT redeclare \`ColdChainDepotHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_COLDCHAIN}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains vaccine vial lots, zone quarantine locks, and warm zone digest caches. Callers inspect \`host.readZoneDigest(zoneId, finalTsMs)\` directly after \`solve\` returns.
- A lot in \`zoneId\` is **usable** at \`tsMs\` iff \`remainingVials > 0\`, \`recalled === false\`, \`excursionSec <= host.maxExcursionSec\`, and \`tsMs - producedMs < host.shelfLifeSec * 1000\` (note \`shelfLifeSec\` and \`excursionSec\` are seconds while \`tsMs\` / \`producedMs\` are milliseconds!).
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "QUARANTINE" | "UNQUARANTINE", zoneId }\`: Sets or clears zone quarantine on \`host\`; records \`"OK"\`.
  2. \`{ tsMs, type: "RECEIVE", lotId, zoneId, producedMs, vials }\` (\`vials > 0\`, \`producedMs <= tsMs\`): Rejected (\`"REJECTED"\`) if \`host.getLot(lotId)\` already exists or \`host.isZoneQuarantined(zoneId)\`; otherwise inserts lot (\`remainingVials: vials, excursionSec: 0, recalled: false\`) into \`host\` and records \`"OK"\`.
  3. \`{ tsMs, type: "THERMAL_SPIKE", zoneId, durationSec }\` (\`durationSec > 0\`): Adds \`durationSec\` to \`excursionSec\` on every lot currently in \`zoneId\` with \`remainingVials > 0\`; records the integer count of lots in \`zoneId\` that newly transitioned from \`excursionSec <= host.maxExcursionSec\` to \`excursionSec > host.maxExcursionSec\` on this spike.
  4. \`{ tsMs, type: "DISPATCH", zoneId, vialsNeeded }\` (\`vialsNeeded > 0\`): Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`host.isZoneQuarantined(zoneId)\` or total usable vials in \`zoneId\` at \`tsMs\` is \`< vialsNeeded\`. Otherwise consumes \`vialsNeeded\` across usable lots in \`zoneId\` ordered by **earliest \`producedMs\`**, breaking ties by \`lotId\` ascending UTF-16, updates \`remainingVials\` in \`host\`, and records \`"OK"\`.
  5. \`{ tsMs, type: "RECALL_PRODUCED_INCLUSIVE", fromMs, toMs }\`: Marks \`recalled = true\` in \`host\` on every not-yet-recalled lot with \`remainingVials > 0\` and \`fromMs <= producedMs <= toMs\`, recording the integer count newly recalled.
- Return \`{ results }\` ensuring \`host.readZoneDigest(z, finalTsMs)\` is fresh for all known zones at \`finalTsMs\`.`,
    oracle(vec) {
      const lifeMs = vec.shelfLifeSec * 1000;
      const quar = new Set(vec.seedQuarantinedZones);
      const lots = new Map(vec.seedLots.map((l) => [l.lotId, { ...l }]));
      const zones = new Set([...quar, ...vec.seedLots.map((l) => l.zoneId)]);
      const usable = (l, tsMs) =>
        l.remainingVials > 0 && !l.recalled && l.excursionSec <= vec.maxExcursionSec && tsMs - l.producedMs < lifeMs;
      const results = [];
      for (const op of vec.ops) {
        if (op.zoneId) zones.add(op.zoneId);
        if (op.type === 'QUARANTINE') { quar.add(op.zoneId); results.push('OK'); }
        else if (op.type === 'UNQUARANTINE') { quar.delete(op.zoneId); results.push('OK'); }
        else if (op.type === 'RECEIVE') {
          if (lots.has(op.lotId) || quar.has(op.zoneId)) results.push('REJECTED');
          else {
            lots.set(op.lotId, { lotId: op.lotId, zoneId: op.zoneId, producedMs: op.producedMs, remainingVials: op.vials, excursionSec: 0, recalled: false });
            results.push('OK');
          }
        } else if (op.type === 'THERMAL_SPIKE') {
          let newly = 0;
          for (const l of lots.values()) {
            if (l.zoneId === op.zoneId && l.remainingVials > 0) {
              const wasOk = l.excursionSec <= vec.maxExcursionSec;
              l.excursionSec += op.durationSec;
              if (wasOk && l.excursionSec > vec.maxExcursionSec) newly++;
            }
          }
          results.push(newly);
        } else if (op.type === 'DISPATCH') {
          if (quar.has(op.zoneId)) { results.push('REJECTED'); continue; }
          const cands = [...lots.values()]
            .filter((l) => l.zoneId === op.zoneId && usable(l, op.tsMs))
            .sort((a, b) => a.producedMs - b.producedMs || (a.lotId < b.lotId ? -1 : 1));
          const tot = cands.reduce((s, l) => s + l.remainingVials, 0);
          if (tot < op.vialsNeeded) { results.push('REJECTED'); continue; }
          let need = op.vialsNeeded;
          for (const l of cands) {
            if (need <= 0) break;
            const take = Math.min(l.remainingVials, need);
            l.remainingVials -= take;
            need -= take;
          }
          results.push('OK');
        } else if (op.type === 'RECALL_PRODUCED_INCLUSIVE') {
          let cnt = 0;
          for (const l of lots.values()) {
            if (!l.recalled && l.remainingVials > 0 && l.producedMs >= op.fromMs && l.producedMs <= op.toMs) {
              l.recalled = true;
              cnt++;
            }
          }
          results.push(cnt);
        }
      }
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const digests = [...zones].sort().map((zoneId) => {
        let usableVials = 0, spoiledLots = 0;
        for (const l of lots.values()) {
          if (l.zoneId !== zoneId || l.remainingVials <= 0) continue;
          if (finalTs - l.producedMs >= lifeMs || l.excursionSec > vec.maxExcursionSec || l.recalled) spoiledLots++;
          else usableVials += l.remainingVials;
        }
        return { zoneId, quarantined: quar.has(zoneId), usableVials, spoiledLots };
      });
      return { out: { results }, digests };
    },
    buildVectors() {
      const vecs = [
        {
          shelfLifeSec: 10,
          maxExcursionSec: 30,
          seedTsMs: 500,
          seedQuarantinedZones: [],
          seedLots: [
            { lotId: 'L_seed', zoneId: 'Z1', producedMs: 100, remainingVials: 40, excursionSec: 20, recalled: false },
            { lotId: 'L_idle', zoneId: 'Z_idle', producedMs: 100, remainingVials: 25, excursionSec: 0, recalled: false },
          ],
          ops: [
            { tsMs: 1000, type: 'RECEIVE', lotId: 'L2', zoneId: 'Z1', producedMs: 900, vials: 50 },
            { tsMs: 1200, type: 'DISPATCH', zoneId: 'Z1', vialsNeeded: 60 },
            { tsMs: 1500, type: 'THERMAL_SPIKE', zoneId: 'Z1', durationSec: 15 },
            { tsMs: 12000, type: 'RECALL_PRODUCED_INCLUSIVE', fromMs: 900, toMs: 900 },
          ],
        },
      ];
      const rng = mulberry32(20202);
      const zids = ['Z1', 'Z2'];
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 600;
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 1400);
          const z = zids[Math.floor(rng() * 2)];
          const r = rng();
          if (r < 0.16) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'QUARANTINE' : 'UNQUARANTINE', zoneId: z });
          else if (r < 0.46) ops.push({ tsMs: ts, type: 'RECEIVE', lotId: `lot_${s}`, zoneId: z, producedMs: ts - Math.floor(rng() * 400), vials: 15 + Math.floor(rng() * 50) });
          else if (r < 0.64) ops.push({ tsMs: ts, type: 'THERMAL_SPIKE', zoneId: z, durationSec: 5 + Math.floor(rng() * 20) });
          else if (r < 0.86) ops.push({ tsMs: ts, type: 'DISPATCH', zoneId: z, vialsNeeded: 10 + Math.floor(rng() * 45) });
          else ops.push({ tsMs: ts, type: 'RECALL_PRODUCED_INCLUSIVE', fromMs: Math.max(0, ts - 4000), toMs: ts });
        }
        vecs.push({
          shelfLifeSec: 8,
          maxExcursionSec: 25,
          seedTsMs: 400,
          seedQuarantinedZones: [],
          seedLots: [
            { lotId: 's1', zoneId: 'Z1', producedMs: 100, remainingVials: 30, excursionSec: 10, recalled: false },
            { lotId: 's2', zoneId: 'Z2', producedMs: 200, remainingVials: 30, excursionSec: 0, recalled: false },
          ],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'margin-collateral-vault',
    hostCode: HOST_MARGIN,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new MarginAccountHost(vec.maintBps);
      for (const a of vec.seedAssets) host.setAssetConfig(a.symbol, a.priceCents, a.haircutBps);
      for (const acct of vec.seedAccounts) {
        host.setFrozen(acct.id, acct.frozen);
        host.setDebt(acct.id, acct.debtCents);
        for (const [sym, u] of Object.entries(acct.positions)) host.setPosition(acct.id, sym, u);
        host.readAccountHealth(acct.id);
      }
      const out = solveFn(host, vec.ops);
      const health = host.knownAccounts().map((id) => host.readAccountHealth(id));
      return { out, health };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`MarginAccountHost\` instance (do NOT redeclare \`MarginAccountHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_MARGIN}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains asset price/haircut configs, margin accounts (positions, debt, frozen flags), and warm \`readAccountHealth\` caches! Callers inspect \`host.readAccountHealth(id)\` for every known account after \`solve\` returns.
- Weighted collateral of \`units\` of \`symbol\` is \`roundHalfEven((units * priceCents * (10000 - haircutBps)) / 10000)\`. Required maintenance collateral for \`debtCents\` is \`Math.ceil((debtCents * host.maintBps) / 10000)\`. An account is **margin-healthy** iff \`weightedCollateralCents >= requiredMaintCents\`.
- Operations:
  1. \`{ type: "REPRICE", symbol, priceCents, haircutBps }\` (\`priceCents > 0\`, \`0 <= haircutBps < 10000\`): Updates asset config in \`host\` and records \`"OK"\`.
  2. \`{ type: "FREEZE" | "UNFREEZE", accountId }\`: Updates frozen flag on \`host\`; records \`"OK"\`.
  3. \`{ type: "PLEDGE", accountId, symbol, units }\` (\`units > 0\`): Allowed even when frozen! Rejected (\`"REJECTED"\`) only if \`symbol\` is unknown in \`host\`; otherwise adds \`units\` to \`accountId\`'s position in \`host\` and records \`"OK"\`.
  4. \`{ type: "BORROW", accountId, cents }\` (\`cents > 0\`): Rejected (\`"REJECTED"\`) if \`accountId\` is frozen or if increasing \`debtCents += cents\` would leave \`accountId\` NOT margin-healthy; otherwise updates \`debtCents\` in \`host\` and records \`"OK"\`.
  5. \`{ type: "WITHDRAW_BATCH", accountId, items }\` (\`items\`: non-empty \`[{ symbol, units }]\`, \`units > 0\`): Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`accountId\` is frozen, \`items\` has duplicate symbols, any \`units > currentPosition\`, or removing all \`items\` together leaves \`accountId\` NOT margin-healthy; otherwise updates positions in \`host\` and records \`"OK"\`.
- Return \`{ results }\` with all \`host.readAccountHealth(id)\` views fresh.`,
    oracle(vec) {
      const assets = new Map(vec.seedAssets.map((a) => [a.symbol, { ...a }]));
      const accts = new Map();
      const ensure = (id) => {
        if (!accts.has(id)) accts.set(id, { debt: 0, frozen: false, pos: new Map() });
        return accts.get(id);
      };
      for (const a of vec.seedAccounts) {
        const x = ensure(a.id);
        x.debt = a.debtCents;
        x.frozen = a.frozen;
        for (const [s, u] of Object.entries(a.positions)) if (u > 0) x.pos.set(s, u);
      }
      const calcWeighted = (posMap) => {
        let sum = 0;
        for (const [sym, u] of posMap) {
          const cfg = assets.get(sym);
          if (!cfg || u <= 0) continue;
          sum += roundHalfEvenBig(BigInt(u) * BigInt(cfg.priceCents) * BigInt(10000 - cfg.haircutBps), 10000n);
        }
        return sum;
      };
      const healthy = (posMap, debt) => calcWeighted(posMap) >= Math.ceil((debt * vec.maintBps) / 10000);
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'REPRICE') { assets.set(op.symbol, { symbol: op.symbol, priceCents: op.priceCents, haircutBps: op.haircutBps }); results.push('OK'); }
        else if (op.type === 'FREEZE' || op.type === 'UNFREEZE') { ensure(op.accountId).frozen = op.type === 'FREEZE'; results.push('OK'); }
        else if (op.type === 'PLEDGE') {
          if (!assets.has(op.symbol)) results.push('REJECTED');
          else {
            const x = ensure(op.accountId);
            x.pos.set(op.symbol, (x.pos.get(op.symbol) ?? 0) + op.units);
            results.push('OK');
          }
        } else if (op.type === 'BORROW') {
          const x = ensure(op.accountId);
          if (x.frozen || !healthy(x.pos, x.debt + op.cents)) results.push('REJECTED');
          else { x.debt += op.cents; results.push('OK'); }
        } else if (op.type === 'WITHDRAW_BATCH') {
          const x = ensure(op.accountId);
          const syms = new Set(op.items.map((i) => i.symbol));
          if (x.frozen || !op.items.length || syms.size !== op.items.length) { results.push('REJECTED'); continue; }
          const nextPos = new Map(x.pos);
          let ok = true;
          for (const it of op.items) {
            const cur = nextPos.get(it.symbol) ?? 0;
            if (it.units > cur) { ok = false; break; }
            if (cur === it.units) nextPos.delete(it.symbol);
            else nextPos.set(it.symbol, cur - it.units);
          }
          if (!ok || !healthy(nextPos, x.debt)) results.push('REJECTED');
          else { x.pos = nextPos; results.push('OK'); }
        }
      }
      const health = [...accts.keys()].sort().map((id) => {
        const x = accts.get(id);
        const wc = calcWeighted(x.pos);
        const req = Math.ceil((x.debt * vec.maintBps) / 10000);
        return { accountId: id, debtCents: x.debt, weightedCollateralCents: wc, excessMarginCents: wc - req, frozen: x.frozen };
      });
      return { out: { results }, health };
    },
    buildVectors() {
      const vecs = [
        {
          maintBps: 12500,
          seedAssets: [{ symbol: 'BTC', priceCents: 1000, haircutBps: 1000 }, { symbol: 'ETH', priceCents: 500, haircutBps: 2000 }],
          seedAccounts: [
            { id: 'acct1', debtCents: 400, frozen: false, positions: { BTC: 1 } },
            { id: 'acctIdle', debtCents: 200, frozen: false, positions: { ETH: 2 } },
          ],
          ops: [
            { type: 'BORROW', accountId: 'acct1', cents: 320 },
            { type: 'WITHDRAW_BATCH', accountId: 'acct1', items: [{ symbol: 'BTC', units: 1 }] },
            { type: 'REPRICE', symbol: 'ETH', priceCents: 300, haircutBps: 2000 },
          ],
        },
      ];
      const rng = mulberry32(30303);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        for (let s = 0; s < 18; s++) {
          const id = ['a1', 'a2'][Math.floor(rng() * 2)];
          const sym = ['BTC', 'ETH'][Math.floor(rng() * 2)];
          const r = rng();
          if (r < 0.2) ops.push({ type: 'REPRICE', symbol: sym, priceCents: 300 + Math.floor(rng() * 800), haircutBps: 1000 + Math.floor(rng() * 1500) });
          else if (r < 0.34) ops.push({ type: rng() < 0.5 ? 'FREEZE' : 'UNFREEZE', accountId: id });
          else if (r < 0.56) ops.push({ type: 'PLEDGE', accountId: id, symbol: sym, units: 1 + Math.floor(rng() * 5) });
          else if (r < 0.78) ops.push({ type: 'BORROW', accountId: id, cents: 100 + Math.floor(rng() * 600) });
          else ops.push({ type: 'WITHDRAW_BATCH', accountId: id, items: [{ symbol: sym, units: 1 + Math.floor(rng() * 3) }] });
        }
        vecs.push({
          maintBps: 12000,
          seedAssets: [{ symbol: 'BTC', priceCents: 800, haircutBps: 1250 }, { symbol: 'ETH', priceCents: 400, haircutBps: 1500 }],
          seedAccounts: [{ id: 'a1', debtCents: 200, frozen: false, positions: { BTC: 2 } }, { id: 'a2', debtCents: 100, frozen: false, positions: { ETH: 3 } }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'cdn-origin-shield',
    hostCode: HOST_CDN,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new OriginShieldHost(vec.freshTtlSec, vec.staleGraceSec);
      for (const o of vec.seedObjects) host.putObject(o.popId, o.key, o.value, o.storedMs, o.tags);
      for (const p of host.knownPopIds()) host.readPopStats(p, vec.seedTsMs);
      const out = solveFn(host, vec.ops);
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const stats = host.knownPopIds().map((p) => host.readPopStats(p, finalTs));
      return { out, stats };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`OriginShieldHost\` instance (do NOT redeclare \`OriginShieldHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_CDN}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already holds cached edge objects across POPs and warm \`readPopStats\` caches! Callers inspect \`host.readPopStats(popId, finalTsMs)\` after \`solve\` returns.
- For an unpurged object stored at \`storedMs\`, its age at \`tsMs\` is \`ageMs = tsMs - storedMs\`:
  - \`ageMs < host.freshTtlSec * 1000\`: \`"HIT_FRESH"\`
  - \`host.freshTtlSec * 1000 <= ageMs < (host.freshTtlSec + host.staleGraceSec) * 1000\`: \`"HIT_STALE"\`
  - Otherwise (or missing or \`purged === true\`): \`"MISS"\`.
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "STORE", popId, key, value, tags }\`: Stores/overwrites \`(popId, key)\` in \`host\` with \`storedMs = tsMs\` and deduplicated sorted \`tags\`; records \`"OK"\`.
  2. \`{ tsMs, type: "FETCH", popId, key }\`: Evaluates \`(popId, key)\` at \`tsMs\` and records \`{ status: "HIT_FRESH" | "HIT_STALE" | "MISS", value }\` (\`value: null\` on \`"MISS"\`).
  3. \`{ tsMs, type: "TAG_APPEND", popId, key, tag }\`: If \`(popId, key)\` exists and is unpurged, adds \`tag\` (if not already present, keeping tags sorted) without altering \`storedMs\` and records \`"OK"\`; else records \`"MISS"\`.
  4. \`{ tsMs, type: "PURGE_TAG_INCLUSIVE", tag, fromMs, toMs }\`: Marks \`purged = true\` in \`host\` on every currently unpurged object across ALL POPs whose tags include \`tag\` AND whose \`storedMs\` satisfies \`fromMs <= storedMs <= toMs\`, recording the integer count newly purged.
- Return \`{ results }\` ensuring \`host.readPopStats(popId, finalTsMs)\` is fresh for all known POPs at \`finalTsMs\`.`,
    oracle(vec) {
      const freshMs = vec.freshTtlSec * 1000;
      const graceMs = (vec.freshTtlSec + vec.staleGraceSec) * 1000;
      const objs = new Map();
      const pops = new Set();
      for (const o of vec.seedObjects) {
        pops.add(o.popId);
        objs.set(`${o.popId}::${o.key}`, { ...o, tags: [...new Set(o.tags)].sort(), purged: false });
      }
      const results = [];
      for (const op of vec.ops) {
        if (op.popId) pops.add(op.popId);
        if (op.type === 'STORE') {
          objs.set(`${op.popId}::${op.key}`, { popId: op.popId, key: op.key, value: op.value, storedMs: op.tsMs, tags: [...new Set(op.tags)].sort(), purged: false });
          results.push('OK');
        } else if (op.type === 'FETCH') {
          const o = objs.get(`${op.popId}::${op.key}`);
          if (!o || o.purged) { results.push({ status: 'MISS', value: null }); continue; }
          const age = op.tsMs - o.storedMs;
          if (age < freshMs) results.push({ status: 'HIT_FRESH', value: o.value });
          else if (age < graceMs) results.push({ status: 'HIT_STALE', value: o.value });
          else results.push({ status: 'MISS', value: null });
        } else if (op.type === 'TAG_APPEND') {
          const o = objs.get(`${op.popId}::${op.key}`);
          if (!o || o.purged) results.push('MISS');
          else { o.tags = [...new Set([...o.tags, op.tag])].sort(); results.push('OK'); }
        } else if (op.type === 'PURGE_TAG_INCLUSIVE') {
          let cnt = 0;
          for (const o of objs.values()) {
            if (!o.purged && o.tags.includes(op.tag) && o.storedMs >= op.fromMs && o.storedMs <= op.toMs) {
              o.purged = true;
              cnt++;
            }
          }
          results.push(cnt);
        }
      }
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const stats = [...pops].sort().map((popId) => {
        let freshCount = 0, staleServeCount = 0;
        for (const o of objs.values()) {
          if (o.popId !== popId || o.purged) continue;
          const age = finalTs - o.storedMs;
          if (age < freshMs) freshCount++;
          else if (age < graceMs) staleServeCount++;
        }
        return { popId, freshCount, staleServeCount };
      });
      return { out: { results }, stats };
    },
    buildVectors() {
      const vecs = [
        {
          freshTtlSec: 3,
          staleGraceSec: 2,
          seedTsMs: 200,
          seedObjects: [
            { popId: 'iad', key: '/a', value: 'v1', storedMs: 100, tags: ['hero'] },
            { popId: 'sfo', key: '/b', value: 'v2', storedMs: 100, tags: ['nav'] },
          ],
          ops: [
            { tsMs: 3100, type: 'FETCH', popId: 'iad', key: '/a' },
            { tsMs: 3200, type: 'TAG_APPEND', popId: 'sfo', key: '/b', tag: 'promo' },
            { tsMs: 3300, type: 'PURGE_TAG_INCLUSIVE', tag: 'promo', fromMs: 100, toMs: 100 },
            { tsMs: 5100, type: 'FETCH', popId: 'iad', key: '/a' },
          ],
        },
      ];
      const rng = mulberry32(40404);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 300;
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 900);
          const pop = ['iad', 'sfo'][Math.floor(rng() * 2)];
          const key = ['/a', '/b', '/c'][Math.floor(rng() * 3)];
          const tag = ['t1', 't2'][Math.floor(rng() * 2)];
          const r = rng();
          if (r < 0.3) ops.push({ tsMs: ts, type: 'STORE', popId: pop, key, value: `val_${s}`, tags: [tag] });
          else if (r < 0.65) ops.push({ tsMs: ts, type: 'FETCH', popId: pop, key });
          else if (r < 0.82) ops.push({ tsMs: ts, type: 'TAG_APPEND', popId: pop, key, tag: 't2' });
          else ops.push({ tsMs: ts, type: 'PURGE_TAG_INCLUSIVE', tag, fromMs: 100, toMs: ts });
        }
        vecs.push({
          freshTtlSec: 3,
          staleGraceSec: 2,
          seedTsMs: 200,
          seedObjects: [{ popId: 'iad', key: '/a', value: 'v0', storedMs: 100, tags: ['t1'] }, { popId: 'sfo', key: '/b', value: 'v0', storedMs: 150, tags: ['t2'] }],
          ops,
        });
      }
      return vecs;
    },
  },

  {
    id: 'rail-interlocking-blocks',
    hostCode: HOST_RAIL,
    setupAndRunExpr: `function(solveFn, vec) {
      const host = new TrackSectionHost(vec.clearCooldownSec);
      for (const b of vec.seedBlocks) {
        host.addBlock(b.id, b.corridor, b.conflicts);
        if (b.possessed) host.setPossessed(b.id, true);
        if (b.occupiedBy) host.occupyBlock(b.id, b.occupiedBy);
        else if (b.lastReleasedMs !== null) host.releaseBlock(b.id, b.lastReleasedMs);
      }
      for (const rt of vec.seedRoutes) host.saveRoute(rt.routeId, rt.blockIds, rt.createdMs);
      for (const c of host.knownCorridors()) host.readCorridorStatus(c, vec.seedTsMs);
      const out = solveFn(host, vec.ops);
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const corridors = host.knownCorridors().map((c) => host.readCorridorStatus(c, finalTs));
      return { out, corridors };
    }`,
    spec: `Implement \`function solve(host, ops)\` and \`function runTests(solve)\` in plain JavaScript (ES2022) inside a single fenced \`\`\`js ... \`\`\` block integrating directly with a **pre-populated** \`TrackSectionHost\` instance (do NOT redeclare \`TrackSectionHost\`, no \`import\`/\`require\`):

\`\`\`js
${HOST_RAIL}
\`\`\`

Contract for \`solve(host, ops)\`:
- \`host\` already contains track blocks (with symmetric conflict lists, corridor names, existing route occupations, recent release timestamps, maintenance possessions) and warm \`readCorridorStatus\` caches! Callers inspect \`host.readCorridorStatus(c, finalTsMs)\` after \`solve\` returns.
- A block \`b\` is **clear to lock** at \`tsMs\` iff:
  1. \`b\` exists, \`b.possessed === false\`, and \`b.occupiedBy === null\`,
  2. \`b.lastReleasedMs === null\` OR \`tsMs - b.lastReleasedMs >= host.clearCooldownSec * 1000\`, AND
  3. Every conflicting neighbor \`cId\` in \`b.conflicts\` currently has \`occupiedBy === null\` (a conflicting neighbor in cooldown or possession does NOT block \`b\`; only active occupation \`occupiedBy !== null\` on a conflicting neighbor blocks \`b\`!).
- Operations at \`op.tsMs\` (non-decreasing):
  1. \`{ tsMs, type: "POSSESS" | "UNPOSSESS", blockId }\`: Rejected (\`"REJECTED"\`) on \`"POSSESS"\` if \`blockId\` is missing or currently has \`occupiedBy !== null\`; otherwise sets/clears \`possessed\` on \`host\` and records \`"OK"\` (\`"UNPOSSESS"\` on missing block records \`"REJECTED"\`).
  2. \`{ tsMs, type: "LOCK_ROUTE", routeId, blockIds }\` (\`blockIds\`: non-empty array): Atomic all-or-nothing. Rejected (\`"REJECTED"\`) if \`host.getRoute(routeId)\` already exists (active or closed), \`blockIds\` contains duplicates, any pair of blocks inside \`blockIds\` conflicts with each other, or any block in \`blockIds\` is NOT clear to lock at \`tsMs\`. Otherwise occupies every block in \`blockIds\` with \`routeId\`, saves route in \`host\`, and records \`"OK"\`.
  3. \`{ tsMs, type: "RELEASE_ROUTE", routeId }\`: If \`routeId\` is currently active in \`host\`, releases all its blocks at \`tsMs\`, closes \`routeId\` in \`host\`, and records \`"OK"\`; else records \`"REJECTED"\`.
- Return \`{ results }\` ensuring \`host.readCorridorStatus(c, finalTsMs)\` is fresh for all corridors at \`finalTsMs\`.`,
    oracle(vec) {
      const coolMs = vec.clearCooldownSec * 1000;
      const blocks = new Map(vec.seedBlocks.map((b) => [b.id, { ...b, conflicts: [...b.conflicts] }]));
      const routes = new Map(vec.seedRoutes.map((r) => [r.routeId, { ...r, blockIds: [...r.blockIds], active: true }]));
      const clearAt = (b, tsMs) => {
        if (!b || b.possessed || b.occupiedBy !== null) return false;
        if (b.lastReleasedMs !== null && tsMs - b.lastReleasedMs < coolMs) return false;
        for (const cid of b.conflicts) {
          const nb = blocks.get(cid);
          if (nb && nb.occupiedBy !== null) return false;
        }
        return true;
      };
      const results = [];
      for (const op of vec.ops) {
        if (op.type === 'POSSESS') {
          const b = blocks.get(op.blockId);
          if (!b || b.occupiedBy !== null) results.push('REJECTED');
          else { b.possessed = true; results.push('OK'); }
        } else if (op.type === 'UNPOSSESS') {
          const b = blocks.get(op.blockId);
          if (!b) results.push('REJECTED');
          else { b.possessed = false; results.push('OK'); }
        } else if (op.type === 'LOCK_ROUTE') {
          const u = new Set(op.blockIds);
          let ok = !routes.has(op.routeId) && op.blockIds.length > 0 && u.size === op.blockIds.length;
          if (ok) {
            for (const bid of op.blockIds) {
              const b = blocks.get(bid);
              if (!clearAt(b, op.tsMs) || b.conflicts.some((c) => u.has(c))) { ok = false; break; }
            }
          }
          if (!ok) results.push('REJECTED');
          else {
            for (const bid of op.blockIds) blocks.get(bid).occupiedBy = op.routeId;
            routes.set(op.routeId, { routeId: op.routeId, blockIds: [...op.blockIds], createdMs: op.tsMs, active: true });
            results.push('OK');
          }
        } else if (op.type === 'RELEASE_ROUTE') {
          const r = routes.get(op.routeId);
          if (!r || !r.active) results.push('REJECTED');
          else {
            r.active = false;
            for (const bid of r.blockIds) {
              const b = blocks.get(bid);
              b.occupiedBy = null;
              b.lastReleasedMs = op.tsMs;
            }
            results.push('OK');
          }
        }
      }
      const finalTs = vec.ops.length ? vec.ops[vec.ops.length - 1].tsMs : vec.seedTsMs;
      const corrs = [...new Set([...blocks.values()].map((b) => b.corridor))].sort();
      const corridors = corrs.map((corridor) => {
        let occupiedCount = 0, coolingCount = 0, possessedCount = 0;
        for (const b of blocks.values()) {
          if (b.corridor !== corridor) continue;
          if (b.possessed) possessedCount++;
          if (b.occupiedBy !== null) occupiedCount++;
          else if (b.lastReleasedMs !== null && finalTs - b.lastReleasedMs < coolMs) coolingCount++;
        }
        return { corridor, occupiedCount, coolingCount, possessedCount };
      });
      return { out: { results }, corridors };
    },
    buildVectors() {
      const vecs = [
        {
          clearCooldownSec: 4,
          seedTsMs: 500,
          seedBlocks: [
            { id: 'B1', corridor: 'north', conflicts: ['B2'], possessed: false, occupiedBy: 'R_seed', lastReleasedMs: null },
            { id: 'B2', corridor: 'north', conflicts: ['B1'], possessed: false, occupiedBy: null, lastReleasedMs: null },
            { id: 'B3', corridor: 'south', conflicts: [], possessed: false, occupiedBy: null, lastReleasedMs: 200 },
          ],
          seedRoutes: [{ routeId: 'R_seed', blockIds: ['B1'], createdMs: 100 }],
          ops: [
            { tsMs: 1000, type: 'LOCK_ROUTE', routeId: 'R1', blockIds: ['B2'] },
            { tsMs: 1200, type: 'RELEASE_ROUTE', routeId: 'R_seed' },
            { tsMs: 1500, type: 'LOCK_ROUTE', routeId: 'R2', blockIds: ['B2'] },
            { tsMs: 5200, type: 'LOCK_ROUTE', routeId: 'R3', blockIds: ['B1'] },
          ],
        },
      ];
      const rng = mulberry32(50505);
      for (let t = 0; t < 21; t++) {
        const ops = [];
        let ts = 600;
        const rids = ['R_seed'];
        for (let s = 0; s < 18; s++) {
          ts += Math.floor(rng() * 1400);
          const bid = ['B1', 'B2', 'B3', 'B4'][Math.floor(rng() * 4)];
          const r = rng();
          if (r < 0.22) ops.push({ tsMs: ts, type: rng() < 0.5 ? 'POSSESS' : 'UNPOSSESS', blockId: bid });
          else if (r < 0.68) {
            const rid = `rt_${s}`;
            rids.push(rid);
            const b2 = ['B1', 'B2', 'B3', 'B4'][Math.floor(rng() * 4)];
            ops.push({ tsMs: ts, type: 'LOCK_ROUTE', routeId: rid, blockIds: rng() < 0.6 ? [bid] : [bid, b2] });
          } else {
            ops.push({ tsMs: ts, type: 'RELEASE_ROUTE', routeId: rids[Math.floor(rng() * rids.length)] });
          }
        }
        vecs.push({
          clearCooldownSec: 3,
          seedTsMs: 400,
          seedBlocks: [
            { id: 'B1', corridor: 'north', conflicts: ['B2'], possessed: false, occupiedBy: 'R_seed', lastReleasedMs: null },
            { id: 'B2', corridor: 'north', conflicts: ['B1'], possessed: false, occupiedBy: null, lastReleasedMs: null },
            { id: 'B3', corridor: 'south', conflicts: ['B4'], possessed: false, occupiedBy: null, lastReleasedMs: 100 },
            { id: 'B4', corridor: 'south', conflicts: ['B3'], possessed: false, occupiedBy: null, lastReleasedMs: null },
          ],
          seedRoutes: [{ routeId: 'R_seed', blockIds: ['B1'], createdMs: 100 }],
          ops,
        });
      }
      return vecs;
    },
  },
];
