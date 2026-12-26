import assert from 'node:assert/strict';
import vm from 'node:vm';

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

export function normalizeJsCode(rawCode) {
  let code = String(rawCode ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function createHostContext(hostCode = '') {
  const noop = () => {};
  const ctx = vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
    JSON, Math, Number, String, Boolean, Array, Object, Map, Set, WeakMap, WeakSet,
    Date, RegExp, Symbol, BigInt, Error, TypeError, RangeError, SyntaxError, URIError,
    parseInt, parseFloat, isNaN, isFinite, Infinity, NaN, undefined,
  });
  if (hostCode) {
    new vm.Script(hostCode, { filename: 'host.js' }).runInContext(ctx, { timeout: 250 });
  }
  return ctx;
}

function instantiateHost(hostCode, className, ...args) {
  const ctx = createHostContext(hostCode);
  const Ctor = vm.runInContext(className, ctx);
  return new Ctor(...args);
}

export function loadBoundarySolve(rawCode, { hostCode = '', timeoutMs = 350 } = {}) {
  const code = normalizeJsCode(rawCode);
  const checkCtx = createHostContext(hostCode);
  new vm.Script(
    `${code}\n;if (typeof solve !== 'function') throw new Error('Missing top-level function solve(input)');`,
    { filename: 'impl-check.js' }
  ).runInContext(checkCtx, { timeout: timeoutMs });

  return (input) => {
    const ctx = createHostContext(hostCode);
    new vm.Script(`${code}\n;__exportedSolve = solve;`, { filename: 'impl.js' })
      .runInContext(ctx, { timeout: timeoutMs });
    ctx.__arg = structuredClone(input);
    const out = new vm.Script('__exportedSolve(__arg)').runInContext(ctx, { timeout: timeoutMs });
    return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
  };
}

// ============================================================================
// 10 DISJOINT BOUNDARY & QUANTIZATION TASKS FOR NEAR-MISS-BOUNDARIES
// ============================================================================

const HOST_REBATE = `
class InvoiceStore {
  #charges = new Map();
  #refunds = [];

  addCharge(id, tsMs, cents) {
    if (this.#charges.has(id)) return false;
    this.#charges.set(id, { id, tsMs, cents });
    return true;
  }
  addRefund(chargeId, tsMs, cents) {
    this.#refunds.push({ chargeId, tsMs, cents });
  }
  getCharge(id) {
    const c = this.#charges.get(id);
    return c ? { ...c } : null;
  }
  allCharges() {
    return [...this.#charges.values()].map(c => ({ ...c }));
  }
  listRefundsClosed(loMs, hiMs) {
    return this.#refunds
      .filter(r => r.tsMs >= loMs && r.tsMs <= hiMs)
      .map(r => ({ ...r }));
  }
}
globalThis.InvoiceStore = InvoiceStore;
`.trim();

const HOST_FUNDING = `
class PositionTape {
  #marks = [];
  #trades = [];

  recordMark(seq, tsMs, indexCents, perpCents) {
    this.#marks.push({ seq, tsMs, indexCents, perpCents });
  }
  recordTrade(seq, tsMs, trader, deltaContracts) {
    this.#trades.push({ seq, tsMs, trader, deltaContracts });
  }
  marksUpToClosed(tsMs) {
    return this.#marks.filter(m => m.tsMs <= tsMs).map(m => ({ ...m }));
  }
  tradesUpToClosed(tsMs) {
    return this.#trades.filter(t => t.tsMs <= tsMs).map(t => ({ ...t }));
  }
  allTraders() {
    return [...new Set(this.#trades.map(t => t.trader))];
  }
}
globalThis.PositionTape = PositionTape;
`.trim();

const HOST_SLA = `
class IncidentFeed {
  #events = [];
  #maint = [];

  pushEvent(seq, tsMs, service, kind) {
    this.#events.push({ seq, tsMs, service, kind });
  }
  pushMaintenance(service, startMs, endMs) {
    this.#maint.push({ service, startMs, endMs });
  }
  services() {
    return [...new Set(this.#events.map(e => e.service))];
  }
  eventsFor(service) {
    return this.#events.filter(e => e.service === service).map(e => ({ ...e }));
  }
  maintenanceTouchingClosed(service, loMs, hiMs) {
    return this.#maint
      .filter(m => (m.service === '*' || m.service === service) && m.startMs <= hiMs && m.endMs >= loMs)
      .map(m => ({ ...m }));
  }
}
globalThis.IncidentFeed = IncidentFeed;
`.trim();

const HOST_ROSTER = `
class ClaimRoster {
  #claimants = [];

  register(c) {
    this.#claimants.push({ ...c });
  }
  all() {
    return this.#claimants.map(c => ({ ...c }));
  }
  activeAboveWeight(strictMinWeight) {
    return this.#claimants
      .filter(c => c.active && c.weight > strictMinWeight)
      .map(c => ({ ...c }));
  }
}
globalThis.ClaimRoster = ClaimRoster;
`.trim();

const HOST_RING = `
class RingSchedule {
  #includes = [];
  #excludes = [];

  constructor(circumference) {
    this.M = circumference;
  }
  addInclude(start, end, fullRing = false) {
    this.#includes.push({ start, end, fullRing: Boolean(fullRing) });
  }
  addExclude(start, end, fullRing = false) {
    this.#excludes.push({ start, end, fullRing: Boolean(fullRing) });
  }
  rawIncludes() {
    return this.#includes.map(x => ({ ...x }));
  }
  rawExcludes() {
    return this.#excludes.map(x => ({ ...x }));
  }
}
globalThis.RingSchedule = RingSchedule;
`.trim();

const HOST_DIFF = `
class EditTape {
  #ops = [];

  constructor(ops) {
    this.#ops = ops.map(o => ({ type: o.type, text: o.text }));
  }
  length() {
    return this.#ops.length;
  }
  readOps() {
    return this.#ops.map(o => ({ ...o }));
  }
}
globalThis.EditTape = EditTape;
`.trim();

const HOST_SAMPLE_RING = `
class SampleRing {
  #samples = [];

  constructor(capacity, horizonSec) {
    this.capacity = capacity;
    this.horizonMs = horizonSec * 1000;
  }
  append(seq, tsMs, key, score) {
    this.#samples.push({ seq, tsMs, key, score, cancelled: false });
  }
  cancel(seq) {
    for (const s of this.#samples) {
      if (s.seq === seq && !s.cancelled) { s.cancelled = true; return true; }
    }
    return false;
  }
  querySymmetricClosed(centerMs, radiusMs) {
    return this.#samples
      .filter(s => s.tsMs >= centerMs - radiusMs && s.tsMs <= centerMs + radiusMs)
      .map(s => ({ ...s }));
  }
  allRaw() {
    return this.#samples.map(s => ({ ...s }));
  }
}
globalThis.SampleRing = SampleRing;
`.trim();

const HOST_JOB_BOARD = `
class JobBoard {
  #jobs = [];

  constructor(cooldownSec) {
    this.cooldownMs = cooldownSec * 1000;
  }
  postJob(job) {
    this.#jobs.push({ ...job });
  }
  jobsInClosedWindow(loMs, hiMs) {
    return this.#jobs
      .filter(j => j.startMs >= loMs && j.endMs <= hiMs)
      .map(j => ({ ...j }));
  }
}
globalThis.JobBoard = JobBoard;
`.trim();

const HOST_AUDIT = `
class AuditJournal {
  #entries = [];

  append(entry) {
    const rec = { ...entry, recordSeq: this.#entries.length + 1 };
    this.#entries.push(rec);
    return rec.recordSeq;
  }
  amendCredit(targetId, nextCents) {
    for (const e of this.#entries) {
      if (e.id === targetId && e.type === 'CREDIT') {
        e.cents = nextCents;
        return true;
      }
    }
    return false;
  }
  entriesUpToEffClosed(cutoffEffMs) {
    return this.#entries
      .filter(e => e.effMs <= cutoffEffMs)
      .map(e => ({ ...e }));
  }
}
globalThis.AuditJournal = AuditJournal;
`.trim();

const HOST_CALENDAR = `
class CalendarTable {
  #weekly = new Map();
  #overrides = new Map();
  #pauses = [];

  setWeekdayShifts(dow, shifts) {
    this.#weekly.set(Number(dow), shifts.map(s => ({ ...s })));
  }
  setDayOverride(day, shifts) {
    this.#overrides.set(day, shifts.map(s => ({ ...s })));
  }
  addPause(ticketId, startMinTs, endMinTs) {
    this.#pauses.push({ ticketId, startMinTs, endMinTs });
  }
  hasOverride(day) {
    return this.#overrides.has(day);
  }
  shiftsAnchoredOn(day) {
    if (day < 0) return [];
    if (this.#overrides.has(day)) return this.#overrides.get(day).map(s => ({ ...s }));
    return (this.#weekly.get(day % 7) ?? []).map(s => ({ ...s }));
  }
  pausesTouchingClosed(ticketId, loMinTs, hiMinTs) {
    return this.#pauses
      .filter(p => (p.ticketId === '*' || p.ticketId === ticketId) && p.startMinTs <= hiMinTs && p.endMinTs >= loMinTs)
      .map(p => ({ ...p }));
  }
}
globalThis.CalendarTable = CalendarTable;
`.trim();

export const BOUNDARY_TASK_MAP = {
  'rebate-staircase': {
    hostCode: HOST_REBATE,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`InvoiceStore\` class (do NOT redeclare \`InvoiceStore\`):

\`\`\`js
${HOST_REBATE}
\`\`\`

Specification for \`solve(input)\`:
Compute integer-cent marginal settlement fees and cliff rebates for a merchant batch.
\`input\` has shape \`{ brackets, cliffVolumeCents, cliffRebateBps, minFeeCents, refundWindowSec, charges, refunds }\`:
- Instantiate \`const store = new InvoiceStore()\`, load \`charges\` (\`{ id, tsMs, cents }\`, \`cents > 0\`; duplicate \`id\`s after the first are ignored by \`addCharge\`), then load \`refunds\` (\`{ chargeId, tsMs, cents }\`, \`cents > 0\`) via \`addRefund\`.
- Process refunds in their original \`input.refunds\` order: a refund is **eligible** iff \`chargeId\` refers to an accepted charge, its timestamp lies in the **half-open** window \`[charge.tsMs, charge.tsMs + refundWindowSec * 1000)\`, AND \`cents <= remainingChargeCents\`. Eligible refunds deduct \`cents\` from that charge's remaining balance; ineligible refunds are ignored completely.
- Let \`netVolumeCents\` be the sum of remaining balances across accepted charges.
- If \`netVolumeCents === 0\`: return \`{ netVolumeCents: 0, grossFeeCents: 0, rebateCents: 0, finalFeeCents: 0, eligibleRefunds }\` (\`minFeeCents\` waived when \`netVolumeCents === 0\`).
- Otherwise (\`netVolumeCents > 0\`):
  - \`brackets\`: sorted \`[{ upToCents, rateBps }]\` with \`upToCents: null\` on the final bracket, partitioning \`[0, +Infinity)\` into half-open slices \`[prevUpTo, upToCents)\`. For each bracket covering \`sliceCents > 0\` of \`netVolumeCents\`, compute \`roundHalfEven((sliceCents * rateBps) / 10000)\` independently and sum to obtain \`grossFeeCents\`.
  - If \`netVolumeCents >= cliffVolumeCents\`, \`rebateCents = roundHalfEven((grossFeeCents * cliffRebateBps) / 10000)\`; else \`0\`.
  - \`finalFeeCents = Math.max(minFeeCents, grossFeeCents - rebateCents)\`.

Return \`{ netVolumeCents, grossFeeCents, rebateCents, finalFeeCents, eligibleRefunds }\`.`,
    oracle(input) {
      const { brackets, cliffVolumeCents, cliffRebateBps, minFeeCents, refundWindowSec, charges, refunds } = input;
      const store = instantiateHost(HOST_REBATE, 'InvoiceStore');
      const rem = new Map();
      for (const c of charges) {
        if (store.addCharge(c.id, c.tsMs, c.cents)) rem.set(c.id, c.cents);
      }
      for (const r of refunds) store.addRefund(r.chargeId, r.tsMs, r.cents);

      const winMs = refundWindowSec * 1000;
      let eligibleRefunds = 0;
      for (const r of refunds) {
        const c = store.getCharge(r.chargeId);
        if (!c) continue;
        const left = rem.get(r.chargeId);
        if (r.tsMs >= c.tsMs && r.tsMs < c.tsMs + winMs && r.cents <= left) {
          rem.set(r.chargeId, left - r.cents);
          eligibleRefunds++;
        }
      }
      let netVolumeCents = 0;
      for (const v of rem.values()) netVolumeCents += v;
      if (netVolumeCents === 0) {
        return { netVolumeCents: 0, grossFeeCents: 0, rebateCents: 0, finalFeeCents: 0, eligibleRefunds };
      }
      let grossFeeCents = 0;
      let prev = 0;
      for (const b of brackets) {
        if (netVolumeCents <= prev) break;
        const hi = b.upToCents === null ? netVolumeCents : Math.min(netVolumeCents, b.upToCents);
        const slice = hi - prev;
        if (slice > 0) grossFeeCents += roundHalfEvenBig(BigInt(slice) * BigInt(b.rateBps), 10000n);
        if (b.upToCents === null) break;
        prev = b.upToCents;
      }
      const rebateCents = netVolumeCents >= cliffVolumeCents
        ? roundHalfEvenBig(BigInt(grossFeeCents) * BigInt(cliffRebateBps), 10000n)
        : 0;
      const finalFeeCents = Math.max(minFeeCents, grossFeeCents - rebateCents);
      return { netVolumeCents, grossFeeCents, rebateCents, finalFeeCents, eligibleRefunds };
    },
    buildTests() {
      const tests = [
        {
          brackets: [{ upToCents: 1000, rateBps: 250 }, { upToCents: null, rateBps: 150 }],
          cliffVolumeCents: 1100,
          cliffRebateBps: 5000,
          minFeeCents: 15,
          refundWindowSec: 2, // 2000 ms half-open [ts, ts + 2000)!
          charges: [
            { id: 'c1', tsMs: 100, cents: 1000 },
            { id: 'c1', tsMs: 200, cents: 9999 },
            { id: 'c2', tsMs: 500, cents: 300 },
          ],
          refunds: [
            { chargeId: 'c1', tsMs: 99, cents: 50 },
            { chargeId: 'c1', tsMs: 2100, cents: 100 }, // 2100 === 100 + 2000 -> INELIGIBLE (half-open)!
            { chargeId: 'c1', tsMs: 2099, cents: 100 }, // eligible -> c1=900
            { chargeId: 'c2', tsMs: 500, cents: 301 },  // over-refund -> ignored
            { chargeId: 'c2', tsMs: 500, cents: 100 },  // exact left edge 500 -> eligible -> c2=200
          ],
        },
        {
          brackets: [{ upToCents: null, rateBps: 250 }],
          cliffVolumeCents: 100,
          cliffRebateBps: 5000,
          minFeeCents: 20,
          refundWindowSec: 1,
          charges: [{ id: 'x', tsMs: 0, cents: 100 }],
          refunds: [{ chargeId: 'x', tsMs: 999, cents: 100 }], // netVolumeCents === 0 -> finalFeeCents = 0!
        },
      ];
      const rng = mulberry32(11101);
      for (let k = 0; k < 24; k++) {
        const charges = Array.from({ length: 4 }, (_, i) => ({
          id: `c_${Math.floor(rng() * 4)}_${i < 2 ? 0 : i}`,
          tsMs: Math.floor(rng() * 2000),
          cents: 50 + Math.floor(rng() * 600),
        }));
        const refunds = Array.from({ length: 7 }, () => ({
          chargeId: charges[Math.floor(rng() * charges.length)].id,
          tsMs: Math.floor(rng() * 4500),
          cents: 20 + Math.floor(rng() * 400),
        }));
        tests.push({
          brackets: [{ upToCents: 500, rateBps: 250 }, { upToCents: 1100, rateBps: 150 }, { upToCents: null, rateBps: 75 }],
          cliffVolumeCents: 800,
          cliffRebateBps: 5000,
          minFeeCents: 10,
          refundWindowSec: 2,
          charges,
          refunds,
        });
      }
      return tests;
    },
  },

  'funding-collar': {
    hostCode: HOST_FUNDING,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`PositionTape\` class (do NOT redeclare \`PositionTape\`):

\`\`\`js
${HOST_FUNDING}
\`\`\`

Specification for \`solve(input)\`:
Compute multi-epoch perpetual-futures funding cashflows and clearinghouse imbalance.
\`input\` has shape \`{ startMs, epochSec, epochCount, deadbandBps, collarBps, dustCents, marks, trades }\` (\`epochSec >= 1\`, \`epochCount >= 1\`, \`deadbandBps >= 0\`, \`collarBps >= 0\`, \`dustCents >= 0\`):
- Instantiate \`const tape = new PositionTape()\`, record all \`marks\` (\`{ seq, tsMs, indexCents, perpCents }\`, positive integers) and \`trades\` (\`{ seq, tsMs, trader, deltaContracts }\`, non-zero signed integer).
- Epoch \`k\` (\`0 .. epochCount - 1\`) settles at boundary \`S_k = startMs + (k + 1) * epochSec * 1000\`:
  - **Mark selection**: Latest mark with \`mark.tsMs <= S_k\`, breaking equal-\`tsMs\` ties by largest \`seq\`. If none exists, skip epoch \`k\`.
  - **Settled positions**: A trade contributes to a trader's settled position at \`S_k\` iff \`trade.tsMs < S_k\` (trades at \`tsMs === S_k\` take effect after \`S_k\`!).
  - **Exact rational funding rate (in bps)**: Let \`rawBps = (perpCents - indexCents) * 10000 / indexCents\` (exact rational, no intermediate rounding). If \`|rawBps| <= deadbandBps\` or \`collarBps === 0\`, effective rate is \`0\`. Otherwise \`effBps = sgn(rawBps) * min(collarBps, |rawBps| - deadbandBps)\`.
  - **Cashflow per non-zero position \`pos\`**: Exact \`cashflow = -(pos * indexCents * effBps) / 10000\` cents, rounded to an integer cent via **signed round-half-to-even** (\`+2.5 -> +2\`, \`+3.5 -> +4\`, \`-2.5 -> -2\`, \`-3.5 -> -4\`). If \`|roundedCents| < dustCents\`, transfer becomes \`0\`. Clearinghouse absorbs \`-sum(traderTransfers)\`.

Return \`{ houseNetCents, settledEpochs, traders }\` where \`settledEpochs\` counts epochs with a valid mark and \`traders\` lists \`{ trader, finalContracts, netFundingCents }\` for every trader in \`trades\` (with \`finalContracts\` after ALL trades in \`trades\`), sorted by \`netFundingCents\` descending, then \`trader\` ascending UTF-16.`,
    oracle(input) {
      const { startMs, epochSec, epochCount, deadbandBps, collarBps, dustCents, marks, trades } = input;
      const tape = instantiateHost(HOST_FUNDING, 'PositionTape');
      for (const m of marks) tape.recordMark(m.seq, m.tsMs, m.indexCents, m.perpCents);
      for (const t of trades) tape.recordTrade(t.seq, t.tsMs, t.trader, t.deltaContracts);

      const tradersSet = new Set(tape.allTraders());
      const net = new Map([...tradersSet].map(t => [t, 0n]));
      let houseNet = 0n;
      let settledEpochs = 0;

      for (let k = 0; k < epochCount; k++) {
        const S = startMs + (k + 1) * epochSec * 1000;
        const candMarks = tape.marksUpToClosed(S);
        if (!candMarks.length) continue;
        settledEpochs++;
        candMarks.sort((a, b) => (b.tsMs - a.tsMs) || (b.seq - a.seq));
        const best = candMarks[0];

        const idx = BigInt(best.indexCents);
        const diff = BigInt(best.perpCents) - idx;
        const absDiffScaled = (diff < 0n ? -diff : diff) * 10000n;
        const dbScaled = BigInt(deadbandBps) * idx;
        if (absDiffScaled <= dbScaled || collarBps === 0) continue;

        const sgn = diff < 0n ? -1n : 1n;
        let magScaled = absDiffScaled - dbScaled;
        const collarScaled = BigInt(collarBps) * idx;
        if (magScaled > collarScaled) magScaled = collarScaled;
        const den = idx * 10000n;

        // NOTE: tradesUpToClosed(S) includes tsMs === S, so use S - 1!
        const priorTrades = tape.tradesUpToClosed(S - 1);
        const posMap = new Map();
        for (const tr of priorTrades) {
          posMap.set(tr.trader, (posMap.get(tr.trader) ?? 0n) + BigInt(tr.deltaContracts));
        }

        let epochSum = 0n;
        for (const [trader, pos] of posMap.entries()) {
          if (pos === 0n) continue;
          const num = -(pos * idx * sgn * magScaled);
          let r = BigInt(roundHalfEvenBig(num, den));
          if ((r < 0n ? -r : r) < BigInt(dustCents)) r = 0n;
          net.set(trader, net.get(trader) + r);
          epochSum += r;
        }
        houseNet -= epochSum;
      }

      const finalPos = new Map([...tradersSet].map(t => [t, 0]));
      for (const t of trades) finalPos.set(t.trader, finalPos.get(t.trader) + t.deltaContracts);

      const out = [...tradersSet].map(trader => ({
        trader,
        finalContracts: finalPos.get(trader),
        netFundingCents: Number(net.get(trader)),
      }));
      out.sort((a, b) => (b.netFundingCents - a.netFundingCents) || (a.trader < b.trader ? -1 : a.trader > b.trader ? 1 : 0));
      return { houseNetCents: Number(houseNet), settledEpochs, traders: out };
    },
    buildTests() {
      const tests = [
        {
          startMs: 0,
          epochSec: 1,
          epochCount: 2, // S_0 = 1000, S_1 = 2000
          deadbandBps: 5,
          collarBps: 100,
          dustCents: 2,
          marks: [
            { seq: 1, tsMs: 1000, indexCents: 1000, perpCents: 900 },
            { seq: 2, tsMs: 1000, indexCents: 1000, perpCents: 1003 }, // wins tie! raw=30, eff=25 -> +-2.5 -> +-2!
            { seq: 3, tsMs: 2000, indexCents: 30000, perpCents: 30016 }, // raw = 16*10000/30000 = 5.333... > 5 -> eff = 1/3 bps!
          ],
          trades: [
            { seq: 1, tsMs: 999, trader: 'LongA', deltaContracts: 1 },     // at S_0: -2.5 -> -2 (>= dust 2)
            { seq: 2, tsMs: 1000, trader: 'AtS0', deltaContracts: 300 },   // NOT in S_0! In S_1: -(300*30000*(1/3))/10000 = -300!
            { seq: 3, tsMs: 2000, trader: 'AfterAll', deltaContracts: -5 },
          ],
        },
      ];
      const rng = mulberry32(22202);
      const trs = ['T1', 't1', 'T2', 't2'];
      for (let k = 0; k < 25; k++) {
        const marks = Array.from({ length: 6 }, (_, i) => ({
          seq: i + 1,
          tsMs: Math.floor(rng() * 3500),
          indexCents: 500 + Math.floor(rng() * 3000),
          perpCents: 500 + Math.floor(rng() * 3000),
        }));
        const trades = Array.from({ length: 12 }, (_, i) => ({
          seq: i + 1,
          tsMs: Math.floor(rng() * 3500),
          trader: trs[Math.floor(rng() * trs.length)],
          deltaContracts: (rng() < 0.5 ? -1 : 1) * (1 + Math.floor(rng() * 15)),
        }));
        tests.push({
          startMs: 200, epochSec: 1, epochCount: 3,
          deadbandBps: Math.floor(rng() * 15), collarBps: 40, dustCents: 2,
          marks, trades,
        });
      }
      return tests;
    },
  },

  'sla-outage': {
    hostCode: HOST_SLA,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`IncidentFeed\` class (do NOT redeclare \`IncidentFeed\`):

\`\`\`js
${HOST_SLA}
\`\`\`

Specification for \`solve(input)\`:
Compute SLA outage downtime and penalty credits over a half-open billing window \`[winStartMs, winEndMs)\` (\`winStartMs < winEndMs\`).
\`input\` has shape \`{ winStartMs, winEndMs, minOutageSec, flapGapMs, freeBudgetMs, blockSec, blockPenaltyCents, events, maintenance }\`:
- Instantiate \`const feed = new IncidentFeed()\`, push all \`events\` (\`{ seq, tsMs, service, kind }\`, \`kind\` in \`["DOWN", "UP"]\`) and \`maintenance\` (\`{ service, startMs, endMs }\` where \`service\` is a service name or \`"*"\`; ignore entries with \`endMs <= startMs\`).
- Per distinct \`service\` mentioned in \`events\`:
  1. Sort its events by \`(tsMs ascending, seq ascending)\`. Starting \`"UP"\` before its earliest event, form maximal contiguous half-open raw outage intervals \`[s, e)\` (if still \`"DOWN"\` after the last event, raw outage extends to \`+Infinity\`), and clip each to \`[winStartMs, winEndMs)\`.
  2. Subtract all matching half-open maintenance intervals \`[startMs, endMs)\` from the clipped outages.
  3. Discard any post-maintenance outage fragment whose duration \`e - s < minOutageSec * 1000\`.
  4. Sort surviving fragments by \`start\` ascending and coalesce consecutive fragments \`cur\` and \`next\` whenever \`next.start - cur.end <= flapGapMs\`, EXCEPT when \`next.start > cur.end\` and the union of matching maintenance intervals for that service completely covers \`[cur.end, next.start)\` (do not bridge across a 100%-maintenance-covered gap; when merged, the bridged gap counts in \`next.end - cur.start\`).
  5. \`downtimeMs\` is the sum of \`(e - s)\` across coalesced outages; \`excessMs = Math.max(0, downtimeMs - freeBudgetMs)\`; \`blocks = excessMs === 0 ? 0 : Math.ceil(excessMs / (blockSec * 1000))\`; \`creditCents = blocks * blockPenaltyCents\`.

Return \`{ totalCreditCents, services }\` where \`services\` lists \`{ service, outageCount, downtimeMs, creditCents }\` for every service in \`events\`, sorted by \`creditCents\` descending, \`downtimeMs\` descending, \`service\` ascending UTF-16.`,
    oracle(input) {
      const {
        winStartMs, winEndMs, minOutageSec, flapGapMs, freeBudgetMs,
        blockSec, blockPenaltyCents, events, maintenance,
      } = input;
      const feed = instantiateHost(HOST_SLA, 'IncidentFeed');
      for (const e of events) feed.pushEvent(e.seq, e.tsMs, e.service, e.kind);
      for (const m of maintenance) feed.pushMaintenance(m.service, m.startMs, m.endMs);

      const subtract = (segs, subs) => {
        let cur = segs;
        for (const sub of subs) {
          if (sub.endMs <= sub.startMs) continue;
          const next = [];
          for (const [s, e] of cur) {
            if (sub.endMs <= s || sub.startMs >= e) next.push([s, e]);
            else {
              if (sub.startMs > s) next.push([s, sub.startMs]);
              if (sub.endMs < e) next.push([sub.endMs, e]);
            }
          }
          cur = next;
        }
        return cur;
      };

      const minMs = minOutageSec * 1000;
      const blockMs = blockSec * 1000;
      let totalCreditCents = 0;
      const services = [];

      for (const svc of feed.services()) {
        const evs = feed.eventsFor(svc).sort((a, b) => (a.tsMs - b.tsMs) || (a.seq - b.seq));
        const raw = [];
        let downAt = null;
        for (const ev of evs) {
          if (ev.kind === 'DOWN') { if (downAt === null) downAt = ev.tsMs; }
          else if (ev.kind === 'UP') {
            if (downAt !== null) {
              if (ev.tsMs > downAt) raw.push([downAt, ev.tsMs]);
              downAt = null;
            }
          }
        }
        if (downAt !== null) raw.push([downAt, Infinity]);

        const clipped = [];
        for (const [s, e] of raw) {
          const cs = Math.max(s, winStartMs);
          const ce = Math.min(e, winEndMs);
          if (ce > cs) clipped.push([cs, ce]);
        }

        const maint = feed.maintenanceTouchingClosed(svc, winStartMs, winEndMs)
          .filter(m => m.endMs > m.startMs && m.startMs < winEndMs && m.endMs > winStartMs);

        const post = subtract(clipped, maint).filter(([s, e]) => e - s >= minMs);
        post.sort((a, b) => a[0] - b[0]);

        const coal = [];
        for (const [s, e] of post) {
          if (!coal.length) coal.push([s, e]);
          else {
            const last = coal[coal.length - 1];
            const gap = s - last[1];
            const covered = gap > 0 && subtract([[last[1], s]], maint).length === 0;
            if (gap <= flapGapMs && !covered) last[1] = Math.max(last[1], e);
            else coal.push([s, e]);
          }
        }

        const downtimeMs = coal.reduce((acc, [s, e]) => acc + (e - s), 0);
        const excessMs = Math.max(0, downtimeMs - freeBudgetMs);
        const blocks = excessMs === 0 ? 0 : Math.floor((excessMs + blockMs - 1) / blockMs);
        const creditCents = blocks * blockPenaltyCents;
        totalCreditCents += creditCents;
        services.push({ service: svc, outageCount: coal.length, downtimeMs, creditCents });
      }

      services.sort((a, b) =>
        (b.creditCents - a.creditCents) ||
        (b.downtimeMs - a.downtimeMs) ||
        (a.service < b.service ? -1 : a.service > b.service ? 1 : 0)
      );
      return { totalCreditCents, services };
    },
    buildTests() {
      const tests = [
        {
          winStartMs: 1000,
          winEndMs: 5000,
          minOutageSec: 1,
          flapGapMs: 800,
          freeBudgetMs: 1000,
          blockSec: 1,
          blockPenaltyCents: 25,
          events: [
            { seq: 2, tsMs: 500, service: 'api', kind: 'DOWN' }, // stays down across whole window!
            { seq: 4, tsMs: 1200, service: 'auth', kind: 'UP' },
            { seq: 5, tsMs: 1200, service: 'auth', kind: 'DOWN' },
            { seq: 6, tsMs: 2200, service: 'auth', kind: 'UP' },
            { seq: 7, tsMs: 2800, service: 'auth', kind: 'DOWN' },
            { seq: 8, tsMs: 3900, service: 'auth', kind: 'UP' },
          ],
          maintenance: [
            // Two adjacent maintenance windows [2000, 2350) + [2350, 2700) on api -> union covers 700ms <= 800ms -> MUST NOT bridge!
            { service: 'api', startMs: 2000, endMs: 2350 },
            { service: '*', startMs: 2350, endMs: 2700 },
          ],
        },
      ];
      const rng = mulberry32(33303);
      const svcs = ['S1', 's1', 'S2'];
      for (let k = 0; k < 25; k++) {
        const events = Array.from({ length: 16 }, (_, i) => ({
          seq: i + 1,
          tsMs: Math.floor(rng() * 7000),
          service: svcs[Math.floor(rng() * svcs.length)],
          kind: rng() < 0.5 ? 'DOWN' : 'UP',
        }));
        const maintenance = Array.from({ length: 5 }, () => {
          const st = Math.floor(rng() * 6000);
          return {
            service: rng() < 0.35 ? '*' : svcs[Math.floor(rng() * svcs.length)],
            startMs: st,
            endMs: st + Math.floor(rng() * 1400) - 200,
          };
        });
        tests.push({
          winStartMs: 1000, winEndMs: 6000, minOutageSec: 1, flapGapMs: 700,
          freeBudgetMs: 800, blockSec: 1, blockPenaltyCents: 15, events, maintenance,
        });
      }
      return tests;
    },
  },

  'waterfill-apportion': {
    hostCode: HOST_ROSTER,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`ClaimRoster\` class (do NOT redeclare \`ClaimRoster\`):

\`\`\`js
${HOST_ROSTER}
\`\`\`

Specification for \`solve(input)\`:
Apportion an integer pool \`poolUnits\` (\`0 <= poolUnits <= 10^11\`) across eligible claimants under individual caps.
\`input\` has shape \`{ poolUnits, minWeight, claimants }\` (\`minWeight >= 1\`, \`claimants\`: \`[{ id, weight, cap, joinedMs, active }]\`):
- Instantiate \`const roster = new ClaimRoster()\` and register every claimant.
- A claimant is **eligible** iff \`active === true\`, \`weight >= minWeight\` (inclusive!), and \`cap > 0\`. Ineligible claimants receive \`0\` units and \`capped: false\`.
- Total allocated units equals \`min(poolUnits, sum of caps of eligible claimants)\`.
- Determine exact real target shares \`0 <= s_i <= cap_i\` for eligible claimants summing to total allocated units such that \`s_i = min(cap_i, lambda * weight_i)\` for a common real \`lambda >= 0\` (exact rational arithmetic required; pools/weights up to \`10^11\` must not suffer IEEE-754 float drift).
- Give each eligible claimant \`floor(s_i)\`, then distribute remaining integer units (+1 each) to eligible claimants strictly below \`cap_i\` ordered by exact fractional remainder \`s_i - floor(s_i)\` descending, then \`weight\` descending, then \`joinedMs\` ascending, then \`id\` ascending UTF-16.
- \`capped\` is \`true\` iff the claimant is eligible and its final integer allocation equals \`cap\`.

Return \`{ allocatedTotal, leftoverUnits, payouts }\` where \`payouts\` lists \`{ id, units, capped }\` for all registered claimants sorted by \`units\` descending, then \`id\` ascending UTF-16.`,
    oracle(input) {
      const { poolUnits, minWeight, claimants } = input;
      const roster = instantiateHost(HOST_ROSTER, 'ClaimRoster');
      for (const c of claimants) roster.register(c);

      // NOTE: roster.activeAboveWeight(minWeight) uses strict `>`, so use `minWeight - 1` + filter `cap > 0`!
      const elig = roster.activeAboveWeight(minWeight - 1).filter(c => c.cap > 0);
      const sumCaps = elig.reduce((s, c) => s + BigInt(c.cap), 0n);
      const pool = BigInt(poolUnits);
      const eff = pool < sumCaps ? pool : sumCaps;

      const alloc = new Map(roster.all().map(c => [c.id, 0n]));
      const eligIds = new Set(elig.map(c => c.id));

      if (eff > 0n && elig.length > 0) {
        let rem = eff;
        let unc = [...elig];
        while (unc.length > 0 && rem > 0n) {
          const W = unc.reduce((s, c) => s + BigInt(c.weight), 0n);
          const hits = unc.filter(c => rem * BigInt(c.weight) >= BigInt(c.cap) * W);
          if (!hits.length) {
            const rows = unc.map(c => {
              const num = rem * BigInt(c.weight);
              return { c, base: num / W, r: num % W };
            });
            const used = rows.reduce((s, x) => s + x.base, 0n);
            const left = Number(rem - used);
            rows.sort((a, b) => {
              if (b.r !== a.r) return b.r > a.r ? 1 : -1;
              if (b.c.weight !== a.c.weight) return b.c.weight - a.c.weight;
              if (a.c.joinedMs !== b.c.joinedMs) return a.c.joinedMs - b.c.joinedMs;
              return a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0;
            });
            for (let i = 0; i < rows.length; i++) {
              alloc.set(rows[i].c.id, rows[i].base + (i < left ? 1n : 0n));
            }
            break;
          }
          for (const c of hits) {
            alloc.set(c.id, BigInt(c.cap));
            rem -= BigInt(c.cap);
          }
          const hSet = new Set(hits.map(c => c.id));
          unc = unc.filter(c => !hSet.has(c.id));
        }
      }

      const payouts = roster.all().map(c => {
        const units = Number(alloc.get(c.id));
        return { id: c.id, units, capped: eligIds.has(c.id) && units === c.cap };
      });
      payouts.sort((a, b) => (b.units - a.units) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return {
        allocatedTotal: Number(eff),
        leftoverUnits: Number(pool - eff),
        payouts,
      };
    },
    buildTests() {
      const tests = [
        {
          poolUnits: 100000000007,
          minWeight: 100000001, // exact `weight === minWeight`! activeAboveWeight(minWeight) would drop c_id!
          claimants: [
            { id: 'B_id', weight: 100000003, cap: 90000000000, joinedMs: 2, active: true },
            { id: 'a_id', weight: 100000003, cap: 90000000000, joinedMs: 2, active: true },
            { id: 'c_id', weight: 100000001, cap: 90000000000, joinedMs: 1, active: true },
            { id: 'zero_cap', weight: 200000000, cap: 0, joinedMs: 0, active: true },
          ],
        },
        {
          poolUnits: 10,
          minWeight: 5,
          claimants: [
            { id: 'x', weight: 5, cap: 4, joinedMs: 1, active: true },
            { id: 'y', weight: 5, cap: 6, joinedMs: 2, active: true },
            { id: 'z', weight: 5, cap: 6, joinedMs: 3, active: true },
          ],
        },
      ];
      const rng = mulberry32(44404);
      for (let k = 0; k < 24; k++) {
        const claimants = Array.from({ length: 6 }, (_, i) => ({
          id: (i % 2 === 0 ? 'C' : 'c') + i,
          weight: Math.floor(rng() * 16),
          cap: Math.floor(rng() * 35),
          joinedMs: Math.floor(rng() * 5),
          active: rng() < 0.8,
        }));
        tests.push({
          poolUnits: Math.floor(rng() * 100),
          minWeight: 1 + Math.floor(rng() * 5),
          claimants,
        });
      }
      return tests;
    },
  },

  'modular-arcs': {
    hostCode: HOST_RING,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`RingSchedule\` class (do NOT redeclare \`RingSchedule\`):

\`\`\`js
${HOST_RING}
\`\`\`

Specification for \`solve(input)\`:
Compute canonical active arcs on a discrete modular ring of circumference \`M\` (\`2 <= M <= 10^9\`, slots \`0 .. M - 1\`).
\`input\` has shape \`{ M, minSlots, includes, excludes }\` (\`1 <= minSlots <= M\`):
- Instantiate \`const sched = new RingSchedule(M)\`, register \`includes\` via \`addInclude(start, end, fullRing)\` and \`excludes\` via \`addExclude(start, end, fullRing)\`.
- Arc interpretation for \`{ start, end, fullRing }\` with \`s = ((start % M) + M) % M\` and \`e = ((end % M) + M) % M\`:
  - \`fullRing === true\`: covers all \`M\` slots \`0 .. M - 1\`.
  - Else \`s === e\`: empty (0 slots).
  - Else \`s < e\`: covers \`s .. e - 1\`.
  - Else \`s > e\`: wraps across \`0\`, covering \`s .. M - 1\` union \`0 .. e - 1\`.
- Compute \`(union of includes) minus (union of excludes)\`, coalesce into maximal circularly-contiguous arcs (joining across \`M - 1 -> 0\` when both slot \`M - 1\` and slot \`0\` are active!), then discard any maximal circular arc with slot count \`len < minSlots\`.
- Output representation:
  - If all \`M\` slots survive: \`arcs = [{ start: 0, end: 0, len: M, fullRing: true }]\`.
  - Otherwise: each surviving arc is \`{ start, end: (start + len) % M, len, fullRing: false }\` (unsplit across \`0\`), sorted by \`start\` ascending.
  - \`seamsCrossed\` counts surviving arcs that contain **both** slot \`M - 1\` and slot \`0\`.

Return \`{ totalSlots, seamsCrossed, arcs }\`.`,
    oracle(input) {
      const { M, minSlots, includes, excludes } = input;
      const sched = instantiateHost(HOST_RING, 'RingSchedule', M);
      for (const a of includes) sched.addInclude(a.start, a.end, a.fullRing);
      for (const b of excludes) sched.addExclude(b.start, b.end, b.fullRing);

      const norm = (x) => ((x % M) + M) % M;
      const toLinear = (list) => {
        const segs = [];
        for (const a of list) {
          if (a.fullRing === true) { segs.push([0, M]); continue; }
          const s = norm(a.start), e = norm(a.end);
          if (s === e) continue;
          if (s < e) segs.push([s, e]);
          else {
            segs.push([s, M]);
            if (e > 0) segs.push([0, e]);
          }
        }
        if (!segs.length) return [];
        segs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        const merged = [segs[0]];
        for (let i = 1; i < segs.length; i++) {
          const last = merged[merged.length - 1];
          if (segs[i][0] <= last[1]) last[1] = Math.max(last[1], segs[i][1]);
          else merged.push(segs[i]);
        }
        return merged;
      };

      let cur = toLinear(sched.rawIncludes());
      for (const [bs, be] of toLinear(sched.rawExcludes())) {
        const next = [];
        for (const [s, e] of cur) {
          if (be <= s || bs >= e) next.push([s, e]);
          else {
            if (bs > s) next.push([s, bs]);
            if (be < e) next.push([be, e]);
          }
        }
        cur = next;
      }

      if (!cur.length) return { totalSlots: 0, seamsCrossed: 0, arcs: [] };
      if (cur.length === 1 && cur[0][0] === 0 && cur[0][1] === M) {
        if (M < minSlots) return { totalSlots: 0, seamsCrossed: 0, arcs: [] };
        return { totalSlots: M, seamsCrossed: 1, arcs: [{ start: 0, end: 0, len: M, fullRing: true }] };
      }

      const circ = [];
      if (cur.length >= 2 && cur[0][0] === 0 && cur[cur.length - 1][1] === M) {
        const head = cur[0], tail = cur[cur.length - 1];
        circ.push({ start: tail[0], end: head[1], len: (M - tail[0]) + head[1], fullRing: false });
        for (let i = 1; i < cur.length - 1; i++) {
          circ.push({ start: cur[i][0], end: cur[i][1] % M, len: cur[i][1] - cur[i][0], fullRing: false });
        }
      } else {
        for (const [s, e] of cur) circ.push({ start: s, end: e % M, len: e - s, fullRing: false });
      }

      const arcs = circ.filter(a => a.len >= minSlots).sort((a, b) => a.start - b.start);
      const totalSlots = arcs.reduce((acc, a) => acc + a.len, 0);
      const seamsCrossed = arcs.filter(a => a.fullRing || (a.start > a.end && a.end > 0)).length;
      return { totalSlots, seamsCrossed, arcs };
    },
    buildTests() {
      const tests = [
        {
          M: 1000000000,
          minSlots: 5,
          includes: [
            { start: -2, end: 1000000000, fullRing: false },
            { start: 0, end: 3, fullRing: false },
            { start: 50, end: 1000000050, fullRing: false },
          ],
          excludes: [],
        },
        {
          M: 1000000000,
          minSlots: 1,
          includes: [{ start: 0, end: 0, fullRing: true }],
          excludes: [{ start: 0, end: 1, fullRing: false }], // [1, 0) len M-1 -> start=1 > end=0, YET slot 0 excluded -> seamsCrossed = 0!
        },
      ];
      const rng = mulberry32(55505);
      for (let k = 0; k < 24; k++) {
        const M = k % 2 === 0 ? 1000000000 : (12 + Math.floor(rng() * 40));
        const minSlots = 1 + Math.floor(rng() * Math.min(18, M));
        const mk = () => ({
          start: Math.floor(rng() * (2 * M)) - Math.floor(M / 2),
          end: Math.floor(rng() * (2 * M)) - Math.floor(M / 2),
          fullRing: rng() < 0.1,
        });
        tests.push({
          M, minSlots,
          includes: Array.from({ length: 4 }, mk),
          excludes: Array.from({ length: 3 }, mk),
        });
      }
      return tests;
    },
  },

  'hunk-coalescer': {
    hostCode: HOST_DIFF,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`EditTape\` class (do NOT redeclare \`EditTape\`):

\`\`\`js
${HOST_DIFF}
\`\`\`

Specification for \`solve(input)\`:
Group an edit script into canonical GNU unified diff hunks with exact \`@@ -oldStart,oldCount +newStart,newCount @@\` headers.
\`input\` has shape \`{ contextLines, ops }\` (\`contextLines >= 0\` integer, \`ops\`: \`[{ type: "EQ" | "DEL" | "INS", text }]\`):
- Instantiate \`const tape = new EditTape(ops)\` and read \`tape.readOps()\`.
- If there are no \`"DEL"\` or \`"INS"\` entries, return \`{ hunks: [] }\`.
- Each maximal contiguous run of non-\`"EQ"\` entries includes up to \`contextLines\` leading and \`contextLines\` trailing \`"EQ"\` entries (clamped to bounds). Whenever the included trailing context of one cluster overlaps or touches (with zero excluded \`"EQ"\` entries between them) the included leading context of the next cluster, merge them into a single hunk.
- 1-based header coordinates:
  - \`oldCount\` counts \`"EQ"\` + \`"DEL"\` entries in the hunk; \`newCount\` counts \`"EQ"\` + \`"INS"\` entries in the hunk.
  - When a side's count is \`> 0\`, its start is the 1-based line index on that side of the first entry from that side in the hunk.
  - When a side's count is \`0\`, its start is the 1-based line index on that side immediately preceding the hunk (\`0\` when positioned before line 1).
  - In \`header\`, omit \`,count\` on a side if and only if that side's count equals \`1\`.
- Format \`lines\` entries as \`" " + text\` (\`"EQ"\`), \`"-" + text\` (\`"DEL"\`), and \`"+" + text\` (\`"INS"\`).

Return \`{ hunks }\` listing \`{ oldStart, oldCount, newStart, newCount, header, lines }\`.`,
    oracle(input) {
      const { contextLines, ops } = input;
      const tape = instantiateHost(HOST_DIFF, 'EditTape', ops);
      const list = tape.readOps();
      const oldBef = new Array(list.length + 1).fill(0);
      const newBef = new Array(list.length + 1).fill(0);
      for (let i = 0; i < list.length; i++) {
        oldBef[i + 1] = oldBef[i] + (list[i].type !== 'INS' ? 1 : 0);
        newBef[i + 1] = newBef[i] + (list[i].type !== 'DEL' ? 1 : 0);
      }
      const clusters = [];
      let i = 0;
      while (i < list.length) {
        if (list[i].type !== 'EQ') {
          const s = i;
          while (i < list.length && list[i].type !== 'EQ') i++;
          clusters.push([s, i]);
        } else i++;
      }
      if (!clusters.length) return { hunks: [] };
      const spans = [];
      for (const [cs, ce] of clusters) {
        const hs = Math.max(0, cs - contextLines);
        const he = Math.min(list.length, ce + contextLines);
        if (spans.length && hs <= spans[spans.length - 1][1]) {
          spans[spans.length - 1][1] = Math.max(spans[spans.length - 1][1], he);
        } else spans.push([hs, he]);
      }
      const fmt = (p, st, cnt) => (cnt === 1 ? `${p}${st}` : `${p}${st},${cnt}`);
      const hunks = spans.map(([hs, he]) => {
        const oldCount = oldBef[he] - oldBef[hs];
        const newCount = newBef[he] - newBef[hs];
        const oldStart = oldCount > 0 ? oldBef[hs] + 1 : oldBef[hs];
        const newStart = newCount > 0 ? newBef[hs] + 1 : newBef[hs];
        const header = `@@ ${fmt('-', oldStart, oldCount)} ${fmt('+', newStart, newCount)} @@`;
        const lines = [];
        for (let k = hs; k < he; k++) {
          lines.push((list[k].type === 'EQ' ? ' ' : list[k].type === 'DEL' ? '-' : '+') + list[k].text);
        }
        return { oldStart, oldCount, newStart, newCount, header, lines };
      });
      return { hunks };
    },
    buildTests() {
      const tests = [
        {
          contextLines: 0,
          ops: [
            { type: 'INS', text: 'first' },
            { type: 'EQ', text: 'a' },
            { type: 'INS', text: 'm1' },
            { type: 'INS', text: 'm2' },
            { type: 'EQ', text: 'b' },
            { type: 'DEL', text: 'gone' },
          ],
        },
        {
          contextLines: 2,
          ops: [
            { type: 'DEL', text: 'x' },
            { type: 'EQ', text: '1' },
            { type: 'EQ', text: '2' },
            { type: 'EQ', text: '3' },
            { type: 'EQ', text: '4' },
            { type: 'INS', text: 'y' },
            { type: 'EQ', text: '5' },
            { type: 'EQ', text: '6' },
            { type: 'EQ', text: '7' },
            { type: 'EQ', text: '8' },
            { type: 'EQ', text: '9' },
            { type: 'INS', text: 'z' },
          ],
        },
      ];
      const rng = mulberry32(66606);
      const ts = ['EQ', 'EQ', 'EQ', 'DEL', 'INS'];
      for (let k = 0; k < 24; k++) {
        const ops = Array.from({ length: 1 + Math.floor(rng() * 18) }, (_, idx) => ({
          type: ts[Math.floor(rng() * ts.length)],
          text: `L${idx}`,
        }));
        tests.push({ contextLines: Math.floor(rng() * 4), ops });
      }
      return tests;
    },
  },

  'anomaly-neighborhood': {
    hostCode: HOST_SAMPLE_RING,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`SampleRing\` class (do NOT redeclare \`SampleRing\`):

\`\`\`js
${HOST_SAMPLE_RING}
\`\`\`

Specification for \`solve(input)\`:
Detect deduplicated anomaly bursts over an out-of-order telemetry stream with cancellations and post-burst silence cooldowns.
\`input\` has shape \`{ capacity, horizonSec, radiusMs, minKeys, thresholdScore, silenceMs, stream }\`:
- Instantiate \`const ring = new SampleRing(capacity, horizonSec)\` and ingest \`stream\` (\`{ kind: "SAMPLE", seq, tsMs, key, score }\` calls \`ring.append\`; \`{ kind: "CANCEL", targetSeq }\` calls \`ring.cancel\`).
- After ingesting \`stream\`:
  1. Let \`maxTsMs\` be the maximum \`tsMs\` among **non-cancelled** samples (if none, return \`{ retainedCount: 0, bursts: [] }\`).
  2. Retain non-cancelled samples with \`tsMs > maxTsMs - horizonSec * 1000\`; if more than \`capacity\` remain, keep only the top \`capacity\` ordered by \`tsMs\` descending, then \`seq\` descending. Let \`R\` be this retained set (\`retainedCount = R.length\`).
  3. Visit each distinct timestamp \`t\` appearing in \`R\` in ascending chronological order:
     - Form \`N(t)\` containing all \`x in R\` satisfying \`t - radiusMs <= x.tsMs < t + radiusMs\`.
     - Deduplicate \`N(t)\` by \`key\`, keeping per \`key\` only the single entry in \`N(t)\` with highest \`tsMs\`, breaking ties by highest \`seq\`.
     - Emit a burst at \`t\` iff (a) deduplicated key count \`>= minKeys\`, (b) sum of deduplicated winners' \`score\`s \`>= thresholdScore\`, and (c) no earlier burst was emitted at \`prevT\` with \`t - prevT <= silenceMs\`.

Return \`{ retainedCount, bursts }\` where \`bursts\` lists \`{ centerMs, keyCount, totalScore, leadKey }\` (\`leadKey\` = deduplicated winner in \`N(t)\` with highest \`score\`, breaking ties by ascending UTF-16 \`key\`).`,
    oracle(input) {
      const { capacity, horizonSec, radiusMs, minKeys, thresholdScore, silenceMs, stream } = input;
      const ring = instantiateHost(HOST_SAMPLE_RING, 'SampleRing', capacity, horizonSec);
      for (const s of stream) {
        if (s.kind === 'SAMPLE') ring.append(s.seq, s.tsMs, s.key, s.score);
        else if (s.kind === 'CANCEL') ring.cancel(s.targetSeq);
      }
      const live = ring.allRaw().filter(x => !x.cancelled);
      if (!live.length) return { retainedCount: 0, bursts: [] };
      let maxTsMs = -Infinity;
      for (const x of live) if (x.tsMs > maxTsMs) maxTsMs = x.tsMs;
      let R = live.filter(x => x.tsMs > maxTsMs - horizonSec * 1000);
      R.sort((a, b) => (b.tsMs - a.tsMs) || (b.seq - a.seq));
      if (R.length > capacity) R = R.slice(0, capacity);

      const centers = [...new Set(R.map(x => x.tsMs))].sort((a, b) => a - b);
      const bursts = [];
      let prevT = -Infinity;
      for (const t of centers) {
        if (t - prevT <= silenceMs) continue;
        const neigh = R.filter(x => x.tsMs >= t - radiusMs && x.tsMs < t + radiusMs);
        const byKey = new Map();
        for (const x of neigh) {
          const cur = byKey.get(x.key);
          if (!cur || x.tsMs > cur.tsMs || (x.tsMs === cur.tsMs && x.seq > cur.seq)) byKey.set(x.key, x);
        }
        if (byKey.size < minKeys) continue;
        let totalScore = 0, leadKey = null, bestScore = -Infinity;
        for (const [k, x] of byKey.entries()) {
          totalScore += x.score;
          if (x.score > bestScore || (x.score === bestScore && (leadKey === null || k < leadKey))) {
            bestScore = x.score;
            leadKey = k;
          }
        }
        if (totalScore >= thresholdScore) {
          prevT = t;
          bursts.push({ centerMs: t, keyCount: byKey.size, totalScore, leadKey });
        }
      }
      return { retainedCount: R.length, bursts };
    },
    buildTests() {
      const tests = [
        {
          capacity: 4,
          horizonSec: 1,
          radiusMs: 50,
          minKeys: 2,
          thresholdScore: 10,
          silenceMs: 100,
          stream: [
            { kind: 'SAMPLE', seq: 1, tsMs: 9000, key: 'ghost', score: 500 },
            { kind: 'CANCEL', targetSeq: 1 },
            { kind: 'SAMPLE', seq: 2, tsMs: 1000, key: 'edge', score: 50 },
            { kind: 'SAMPLE', seq: 3, tsMs: 1500, key: 'drop_seq', score: 50 },
            { kind: 'SAMPLE', seq: 4, tsMs: 1500, key: 'B', score: 5 },
            { kind: 'SAMPLE', seq: 5, tsMs: 1549, key: 'a', score: 5 },
            { kind: 'SAMPLE', seq: 6, tsMs: 1550, key: 'open_right', score: 100 },
            { kind: 'SAMPLE', seq: 7, tsMs: 2000, key: 'z', score: 15 },
          ],
        },
      ];
      const rng = mulberry32(77707);
      const ks = ['K1', 'k1', 'K2', 'k2'];
      for (let k = 0; k < 25; k++) {
        const stream = [];
        for (let s = 1; s <= 18; s++) {
          if (s > 2 && rng() < 0.22) stream.push({ kind: 'CANCEL', targetSeq: 1 + Math.floor(rng() * (s - 1)) });
          else {
            stream.push({
              kind: 'SAMPLE',
              seq: s,
              tsMs: 1000 + Math.floor(rng() * 1400),
              key: ks[Math.floor(rng() * ks.length)],
              score: Math.floor(rng() * 15) - 3,
            });
          }
        }
        tests.push({
          capacity: 6 + Math.floor(rng() * 5),
          horizonSec: 1,
          radiusMs: 110,
          minKeys: 2,
          thresholdScore: 8,
          silenceMs: 140,
          stream,
        });
      }
      return tests;
    },
  },

  'weighted-cooldown-dp': {
    hostCode: HOST_JOB_BOARD,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`JobBoard\` class (do NOT redeclare \`JobBoard\`):

\`\`\`js
${HOST_JOB_BOARD}
\`\`\`

Specification for \`solve(input)\`:
Select an optimal non-overlapping schedule of valid half-open jobs within \`[horizonStartMs, horizonEndMs)\` subject to a mandatory post-job cooldown gap.
\`input\` has shape \`{ cooldownSec, horizonStartMs, horizonEndMs, minJobMs, jobs }\`:
- Instantiate \`const board = new JobBoard(cooldownSec)\` and post every job (\`{ id, startMs, endMs, value, draft }\`, positive integer \`value\`, boolean \`draft\`).
- **Candidate filtering**: Keep only jobs with \`draft === false\`, \`startMs >= horizonStartMs\`, \`endMs <= horizonEndMs\` (the entire job \`[startMs, endMs)\` must fit inside \`[horizonStartMs, horizonEndMs)\`!), and duration \`endMs - startMs >= minJobMs\` (\`minJobMs >= 1\`).
- **Cooldown feasibility**: In a chronological schedule \`J_1, J_2, ..., J_m\`, every consecutive pair must satisfy \`J_i.endMs + cooldownSec * 1000 <= J_{i+1}.startMs\`.
- **Optimization & tie-breaking objective** across all feasible subsets (including empty \`[]\` with value \`0\`, duration \`0\`):
  1. Maximize total \`value\` (\`sum(J.value)\`),
  2. Break ties by **minimizing** total active job duration (\`sum(J.endMs - J.startMs)\`),
  3. Break remaining ties by **minimizing** the number of selected jobs \`m\`,
  4. Break remaining ties by choosing the **lexicographically smallest** chronological \`id\` array \`[J_1.id, ..., J_m.id]\` (comparing element-by-element in UTF-16 code-unit order).

Return \`{ totalValue, totalDurationMs, selectedIds }\`.`,
    oracle(input) {
      const { cooldownSec, horizonStartMs, horizonEndMs, minJobMs, jobs } = input;
      const board = instantiateHost(HOST_JOB_BOARD, 'JobBoard', cooldownSec);
      for (const j of jobs) board.postJob(j);

      const coolMs = cooldownSec * 1000;
      const cands = board.jobsInClosedWindow(horizonStartMs, horizonEndMs)
        .filter(j => !j.draft && j.endMs - j.startMs >= minJobMs);

      // Sort by startMs asc, endMs asc, id UTF-16 asc
      cands.sort((a, b) => (a.startMs - b.startMs) || (a.endMs - b.endMs) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

      // Compare two states `{ val, dur, ids }` -> true if A is strictly better than B
      const better = (A, B) => {
        if (A.val !== B.val) return A.val > B.val;
        if (A.dur !== B.dur) return A.dur < B.dur;
        if (A.ids.length !== B.ids.length) return A.ids.length < B.ids.length;
        for (let i = 0; i < A.ids.length; i++) {
          if (A.ids[i] !== B.ids[i]) return A.ids[i] < B.ids[i];
        }
        return false;
      };

      // Backward DP: dp[i] = best schedule using subset of cands[i .. n-1]
      const n = cands.length;
      const dp = new Array(n + 1);
      dp[n] = { val: 0, dur: 0, ids: [] };

      for (let i = n - 1; i >= 0; i--) {
        const j = cands[i];
        const nextAllowed = j.endMs + coolMs;
        // Binary search first k > i with cands[k].startMs >= nextAllowed
        let lo = i + 1, hi = n;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (cands[mid].startMs >= nextAllowed) hi = mid;
          else lo = mid + 1;
        }
        const tail = dp[lo];
        const take = {
          val: j.value + tail.val,
          dur: (j.endMs - j.startMs) + tail.dur,
          ids: [j.id, ...tail.ids],
        };
        const skip = dp[i + 1];
        dp[i] = better(take, skip) ? take : skip;
      }

      return {
        totalValue: dp[0].val,
        totalDurationMs: dp[0].dur,
        selectedIds: dp[0].ids,
      };
    },
    buildTests() {
      const tests = [
        // Anti-greedy trap (1 big center job val=15 vs 2 flanking jobs val=9+9=18) + exact cooldown boundary + UTF-16 tie-break!
        {
          cooldownSec: 1, // 1000 ms
          horizonStartMs: 0,
          horizonEndMs: 10000,
          minJobMs: 500,
          jobs: [
            { id: 'greedy_trap', startMs: 1500, endMs: 4500, value: 15, draft: false },
            { id: 'left', startMs: 0, endMs: 2000, value: 9, draft: false },
            { id: 'right_miss', startMs: 2999, endMs: 4000, value: 100, draft: false }, // 2000 + 1000 = 3000 > 2999! Can't pair with left!
            { id: 'right_ok_b', startMs: 5000, endMs: 6000, value: 9, draft: false },
            { id: 'Right_ok_B', startMs: 5000, endMs: 6000, value: 9, draft: false }, // 'Right_ok_B' < 'right_ok_b' in UTF-16!
            { id: 'draft_huge', startMs: 7000, endMs: 8000, value: 999, draft: true },
          ],
        },
        // Tie-break: 1 job of val=20 dur=1000 vs 2 jobs of val=10+10=20 dur=500+500=1000 -> fewer jobs (m=1 < m=2) wins!
        {
          cooldownSec: 0,
          horizonStartMs: 0,
          horizonEndMs: 5000,
          minJobMs: 100,
          jobs: [
            { id: 'z_single', startMs: 0, endMs: 1000, value: 20, draft: false },
            { id: 'A_first', startMs: 2000, endMs: 2500, value: 10, draft: false },
            { id: 'A_second', startMs: 2500, endMs: 3000, value: 10, draft: false },
          ],
        },
      ];
      const rng = mulberry32(88808);
      for (let k = 0; k < 24; k++) {
        const jobs = Array.from({ length: 14 }, (_, idx) => {
          const s = Math.floor(rng() * 7000) - 500;
          return {
            id: (idx % 2 === 0 ? 'J' : 'j') + idx,
            startMs: s,
            endMs: s + 200 + Math.floor(rng() * 2000),
            value: 5 + Math.floor(rng() * 20),
            draft: rng() < 0.2,
          };
        });
        tests.push({
          cooldownSec: 1,
          horizonStartMs: 0,
          horizonEndMs: 8000,
          minJobMs: 400,
          jobs,
        });
      }
      return tests;
    },
  },

  'bitemporal-clawback': {
    hostCode: HOST_AUDIT,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`AuditJournal\` class (do NOT redeclare \`AuditJournal\`):

\`\`\`js
${HOST_AUDIT}
\`\`\`

Specification for \`solve(input)\`:
Compute final balance and uncollected clawback debt in a bitemporal ledger with retroactive credit amendments and irreversible payouts.
\`input\` has shape \`{ overdraftFeeCents, events }\` (\`overdraftFeeCents >= 0\`):
- Instantiate \`const journal = new AuditJournal()\` and process \`events\` in arrival order (\`recordSeq = 1, 2, ...\`):
  - \`{ id, effMs, type: "CREDIT", cents }\` (\`cents > 0\`): appends to \`journal\`.
  - \`{ id, effMs, type: "DEBIT", cents }\` (\`cents > 0\`): appends to \`journal\`. During timeline replay, every \`DEBIT\` whose post-debit running balance is strictly negative (\`< 0\`) immediately deducts an extra \`overdraftFeeCents\` at that effective position.
  - \`{ id, effMs, type: "PAYOUT", maxCents }\` (\`maxCents > 0\`): external irreversible payout finalized upon arrival! Replay all entries currently in \`journal\` having \`entry.effMs <= effMs\` ordered by \`(effMs ascending, recordSeq ascending)\` to obtain \`runningBalance\`, lock \`paidCents = Math.max(0, Math.min(maxCents, runningBalance))\`, and append \`{ id, effMs, type: "PAYOUT", cents: paidCents }\` to \`journal\`. On subsequent replays, \`PAYOUT\` always deducts that fixed \`paidCents\` and **never** incurs \`overdraftFeeCents\` even if balance becomes negative.
  - \`{ targetId, type: "AMEND_CREDIT", newCents }\` (\`newCents >= 0\`): calls \`journal.amendCredit(targetId, newCents)\`.

After all events arrive, run one final complete replay across all entries in \`journal\` ordered by \`(effMs ascending, recordSeq ascending)\`.
Return \`{ finalBalanceCents, totalPaidCents, overdraftCount, clawbackCents }\` where \`clawbackCents = Math.max(0, -finalBalanceCents)\`.`,
    oracle(input) {
      const { overdraftFeeCents, events } = input;
      const journal = instantiateHost(HOST_AUDIT, 'AuditJournal');

      const replay = (cutoffEffMs) => {
        const list = journal.entriesUpToEffClosed(cutoffEffMs)
          .sort((a, b) => (a.effMs - b.effMs) || (a.recordSeq - b.recordSeq));
        let bal = 0, od = 0;
        for (const e of list) {
          if (e.type === 'CREDIT') bal += e.cents;
          else if (e.type === 'DEBIT') {
            bal -= e.cents;
            if (bal < 0) { od++; bal -= overdraftFeeCents; }
          } else if (e.type === 'PAYOUT') {
            bal -= e.cents;
          }
        }
        return { bal, od };
      };

      let totalPaidCents = 0;
      for (const ev of events) {
        if (ev.type === 'CREDIT' || ev.type === 'DEBIT') {
          journal.append({ id: ev.id, effMs: ev.effMs, type: ev.type, cents: ev.cents });
        } else if (ev.type === 'AMEND_CREDIT') {
          journal.amendCredit(ev.targetId, ev.newCents);
        } else if (ev.type === 'PAYOUT') {
          const { bal } = replay(ev.effMs);
          const paid = Math.max(0, Math.min(ev.maxCents, bal));
          totalPaidCents += paid;
          journal.append({ id: ev.id, effMs: ev.effMs, type: 'PAYOUT', cents: paid });
        }
      }

      const fin = replay(1e15);
      return {
        finalBalanceCents: fin.bal,
        totalPaidCents,
        overdraftCount: fin.od,
        clawbackCents: Math.max(0, -fin.bal),
      };
    },
    buildTests() {
      const tests = [
        {
          overdraftFeeCents: 25,
          events: [
            { id: 'c1', effMs: 100, type: 'CREDIT', cents: 500 },
            { id: 'd_fut', effMs: 900, type: 'DEBIT', cents: 450 },
            { id: 'p1', effMs: 500, type: 'PAYOUT', maxCents: 400 },
            { targetId: 'c1', type: 'AMEND_CREDIT', newCents: 300 },
            { targetId: 'd_fut', type: 'AMEND_CREDIT', newCents: 0 },
          ],
        },
        {
          overdraftFeeCents: 30,
          events: [
            { id: 'd1', effMs: 200, type: 'DEBIT', cents: 100 },
            { id: 'c1', effMs: 200, type: 'CREDIT', cents: 100 },
            { id: 'd2', effMs: 300, type: 'DEBIT', cents: 70 },
          ],
        },
      ];
      const rng = mulberry32(99909);
      for (let k = 0; k < 24; k++) {
        const events = [];
        const cids = [];
        for (let s = 1; s <= 18; s++) {
          const effMs = Math.floor(rng() * 5000);
          const id = `e${s}`;
          const p = rng();
          if (p < 0.35) {
            cids.push(id);
            events.push({ id, effMs, type: 'CREDIT', cents: 10 + Math.floor(rng() * 200) });
          } else if (p < 0.65) {
            events.push({ id, effMs, type: 'DEBIT', cents: 10 + Math.floor(rng() * 150) });
          } else if (p < 0.82) {
            events.push({ id, effMs, type: 'PAYOUT', maxCents: 20 + Math.floor(rng() * 180) });
          } else if (cids.length) {
            events.push({ targetId: cids[Math.floor(rng() * cids.length)], type: 'AMEND_CREDIT', newCents: Math.floor(rng() * 150) });
          }
        }
        tests.push({ overdraftFeeCents: 20, events });
      }
      return tests;
    },
  },

  'shift-deadline': {
    hostCode: HOST_CALENDAR,
    spec: `Implement \`function solve(input)\` in plain JavaScript (ES2022, no TypeScript annotations) using the pre-loaded read-only \`CalendarTable\` class (do NOT redeclare \`CalendarTable\`):

\`\`\`js
${HOST_CALENDAR}
\`\`\`

Specification for \`solve(input)\`:
Compute SLA deadlines in integer epoch minutes (\`minTs = day * 1440 + minOfDay\`, \`day >= 0\`, \`dayOfWeek = day % 7\`) across midnight-spanning shifts, date overrides, and ticket pauses.
\`input\` has shape \`{ weekly, overrides, pauses, tickets }\`:
- Instantiate \`const cal = new CalendarTable()\`, populate \`weekly\` (\`{ "0": [{ startMin, endMin }], ... }\` via \`setWeekdayShifts\`), \`overrides\` (\`[{ day, shifts }]\` via \`setDayOverride\`, last entry wins per \`day\`), and \`pauses\` (\`[{ ticketId, startMinTs, endMinTs }]\` with \`ticketId\` specific or \`"*"\`; ignore entries with \`endMinTs <= startMinTs\`).
- A shift \`{ startMin, endMin }\` (\`0 <= startMin < 1440\`, \`startMin < endMin <= 2880\`) anchored on \`day\` covers half-open epoch minutes \`[day * 1440 + startMin, day * 1440 + endMin)\` (spilling into \`day + 1\` when \`endMin > 1440\`). An override on \`day\` replaces only shifts anchored on \`day\` (preserving any spillover anchored on \`day - 1\`). Overlapping active shifts form a set union (never double-counted).
- An open business minute \`[m, m + 1)\` is paused for \`ticket\` if \`m\` lies inside any matching half-open pause \`[startMinTs, endMinTs)\`.
- Per ticket \`{ id, createdMinTs, slaMinutes }\` (\`createdMinTs >= 0\`, \`slaMinutes >= 0\`, guaranteed solvable within 25 days):
  - When \`slaMinutes === 0\`: \`deadlineMinTs\` is the earliest integer \`m >= createdMinTs\` where \`[m, m + 1)\` is open and unpaused for \`ticket\`.
  - When \`slaMinutes > 0\`: \`deadlineMinTs\` is \`m_k + 1\` where \`[m_k, m_k + 1)\` is the \`slaMinutes\`-th open unpaused minute \`m >= createdMinTs\`.

Return \`{ deadlines }\` listing \`{ id, deadlineMinTs, wallElapsedMin }\` (\`wallElapsedMin = deadlineMinTs - createdMinTs\`) sorted by \`deadlineMinTs\` ascending, then \`id\` ascending UTF-16.`,
    oracle(input) {
      const { weekly, overrides, pauses, tickets } = input;
      const cal = instantiateHost(HOST_CALENDAR, 'CalendarTable');
      for (const [dow, sh] of Object.entries(weekly)) cal.setWeekdayShifts(Number(dow), sh);
      for (const ov of overrides) cal.setDayOverride(ov.day, ov.shifts);
      for (const p of pauses) if (p.endMinTs > p.startMinTs) cal.addPause(p.ticketId, p.startMinTs, p.endMinTs);

      const isOpen = (m) => {
        const d = Math.floor(m / 1440);
        for (const ad of [d - 1, d]) {
          if (ad < 0) continue;
          const base = ad * 1440;
          for (const s of cal.shiftsAnchoredOn(ad)) {
            if (m >= base + s.startMin && m < base + s.endMin) return true;
          }
        }
        return false;
      };

      const deadlines = tickets.map(tk => {
        const ps = cal.pausesTouchingClosed(tk.id, tk.createdMinTs, tk.createdMinTs + 40000)
          .filter(p => p.endMinTs > p.startMinTs);
        const isPaused = (m) => ps.some(p => m >= p.startMinTs && m < p.endMinTs);

        if (tk.slaMinutes === 0) {
          let m = tk.createdMinTs;
          while (!(isOpen(m) && !isPaused(m))) m++;
          return { id: tk.id, deadlineMinTs: m, wallElapsedMin: m - tk.createdMinTs };
        }
        let rem = tk.slaMinutes;
        let m = tk.createdMinTs;
        while (rem > 0) {
          if (isOpen(m) && !isPaused(m)) {
            rem--;
            if (rem === 0) return { id: tk.id, deadlineMinTs: m + 1, wallElapsedMin: m + 1 - tk.createdMinTs };
          }
          m++;
        }
        throw new Error('Unreachable');
      });

      deadlines.sort((a, b) => (a.deadlineMinTs - b.deadlineMinTs) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return { deadlines };
    },
    buildTests() {
      const tests = [
        {
          weekly: {
            '0': [{ startMin: 1320, endMin: 1560 }],
            '1': [{ startMin: 60, endMin: 300 }],
            '2': [{ startMin: 540, endMin: 600 }],
          },
          overrides: [{ day: 1, shifts: [] }],
          pauses: [
            { ticketId: '*', startMinTs: 1400, endMinTs: 1500 },
            { ticketId: 'T1', startMinTs: 1500, endMinTs: 1530 },
          ],
          tickets: [
            { id: 'T0_off', createdMinTs: 1000, slaMinutes: 0 },
            { id: 't0_pause', createdMinTs: 1450, slaMinutes: 0 },
            { id: 'T1', createdMinTs: 1380, slaMinutes: 60 },
          ],
        },
      ];
      const rng = mulberry32(14141);
      for (let k = 0; k < 25; k++) {
        const weekly = {
          '0': [{ startMin: 1300, endMin: 1550 }],
          '1': [{ startMin: 100, endMin: 400 }, { startMin: 350, endMin: 600 }],
          '3': [{ startMin: 500, endMin: 900 }],
          '5': [{ startMin: 1200, endMin: 1600 }],
        };
        const overrides = [
          { day: 1 + Math.floor(rng() * 4), shifts: rng() < 0.5 ? [] : [{ startMin: 200, endMin: 500 }] },
        ];
        const pauses = Array.from({ length: 4 }, () => {
          const st = Math.floor(rng() * 3500);
          return { ticketId: rng() < 0.5 ? '*' : 'T1', startMinTs: st, endMinTs: st + Math.floor(rng() * 350) - 20 };
        });
        const tickets = ['T1', 't1', 'T2'].map(id => ({
          id,
          createdMinTs: Math.floor(rng() * 2400),
          slaMinutes: rng() < 0.2 ? 0 : (1 + Math.floor(rng() * 400)),
        }));
        tests.push({ weekly, overrides, pauses, tickets });
      }
      return tests;
    },
  },
};

export const BOUNDARY_TASKS = Object.keys(BOUNDARY_TASK_MAP);

export function buildBoundaryPrompt(taskId, arm) {
  const t = BOUNDARY_TASK_MAP[taskId];
  assert.ok(t, `Unknown task ${taskId}`);
  const commonReqs = `Requirements:
- Use only standard JavaScript built-ins and the pre-loaded host class (no external packages, no TypeScript syntax, do NOT redeclare the host class). Return plain JSON-serializable numbers/strings/booleans/arrays/objects (not BigInts).
- Define top-level \`function solve(input)\`.`;

  if (arm === 'direct') {
    return `${t.spec}

${commonReqs}
- Synthesize the implementation directly and return your final code inside a single fenced \`\`\`js ... \`\`\` block.`;
  }
  if (arm === 'worked-examples') {
    return `${t.spec}

${commonReqs}
- Before emitting your code, construct 5 concrete worked input/output examples exercising the specification and pre-loaded host class, and trace their expected outputs step-by-step.
- After tracing the 5 worked examples, emit your complete implementation inside a single fenced \`\`\`js ... \`\`\` block.`;
  }
  if (arm === 'near-miss-pairs') {
    return `${t.spec}

${commonReqs}
- Before emitting your code, identify the 5 sharpest decision boundaries, interval endpoint conventions, rounding midpoints, or tie-breakers across the specification and pre-loaded host class.
- For each of the 5 boundaries, construct a minimal contrasting near-miss pair \`(x-, x+)\` differing by the smallest possible unit (e.g., 1 ms, 1 unit/cent, tied vs +1 key, exact threshold vs threshold ± 1) across which the active branch, host query inclusion, or rounded output MUST flip, and derive the exact specification output for both \`x-\` and \`x+\`.
- After deriving the 5 minimal near-miss pairs, emit your complete implementation inside a single fenced \`\`\`js ... \`\`\` block.`;
  }
  throw new Error(`Unknown arm ${arm}`);
}

const CACHED_BOUNDARY_VECTORS = new Map();
export function getBoundaryVectors(taskId) {
  if (!CACHED_BOUNDARY_VECTORS.has(taskId)) {
    const t = BOUNDARY_TASK_MAP[taskId];
    assert.ok(t, `Unknown task ${taskId}`);
    CACHED_BOUNDARY_VECTORS.set(taskId, t.buildTests());
  }
  return CACHED_BOUNDARY_VECTORS.get(taskId);
}

export function gradeBoundarySubmission(taskId, rawCode, cutoff = false) {
  if (cutoff) return { mark: 'C', reason: 'cutoff' };
  if (!rawCode) return { mark: 'I', reason: 'missing_js_block' };
  const t = BOUNDARY_TASK_MAP[taskId];
  let solveFn;
  try {
    solveFn = loadBoundarySolve(rawCode, { hostCode: t.hostCode, timeoutMs: 350 });
  } catch (err) {
    return { mark: 'I', reason: 'compile_error: ' + String(err?.message || err).slice(0, 160) };
  }
  const vectors = getBoundaryVectors(taskId);
  for (let i = 0; i < vectors.length; i++) {
    const vec = vectors[i];
    const expected = JSON.parse(JSON.stringify(t.oracle(structuredClone(vec))));
    let actual;
    try {
      actual = solveFn(structuredClone(vec));
    } catch (err) {
      return { mark: 'F', reason: `runtime_error_${i}: ` + String(err?.message || err).slice(0, 160) };
    }
    try {
      assert.deepStrictEqual(actual, expected);
    } catch {
      return {
        mark: 'F',
        reason: `mismatch_${i}: got ${JSON.stringify(actual).slice(0, 120)} vs exp ${JSON.stringify(expected).slice(0, 120)}`,
      };
    }
  }
  return { mark: 'P', reason: 'ok' };
}
