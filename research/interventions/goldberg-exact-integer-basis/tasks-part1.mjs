// Part 1 (Tasks 1-5) of goldberg-exact-integer-basis:
// Strictly disjoint from all scratch calibration tasks (AdRevenue, BondCoupon, FractionalEtf,
// CloudMultiCurrency, VatInclusiveMarketplace, MarginInterestWaterfall).
// Every task defines `spec`, exact BigInt rational `oracle`, IEEE-754 `naiveFloatStub` (verified in check.mjs
// to diverge from `oracle` on the adversarial vector suite), and `buildVectors()` (120 vectors each).
import {
  centsToRat,
  fmtCents,
  hamiltonSplitCents,
  HUNDRED,
  makeRat,
  mulberry32,
  ONE,
  parseToRat,
  ratAdd,
  ratDiv,
  ratMax,
  ratMul,
  ratSub,
  roundRatToCents,
  ZERO,
} from './math-basis.mjs';

function floatHamilton(poolCents, items) {
  const neg = poolCents < 0;
  const mag = Math.abs(poolCents);
  const sumW = items.reduce((s, x) => s + x.weight, 0);
  if (sumW === 0) return items.map((x) => ({ id: x.id, cents: 0 }));
  const rows = items.map((x) => {
    const exact = (mag * x.weight) / sumW;
    const base = Math.floor(exact);
    return { id: x.id, base, frac: exact - base, bonus: 0 };
  });
  const left = mag - rows.reduce((s, r) => s + r.base, 0);
  rows
    .slice()
    .sort((a, b) => b.frac - a.frac || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, Math.max(0, left))
    .forEach((r) => {
      r.bonus = 1;
    });
  return rows.map((r) => ({ id: r.id, cents: neg ? -(r.base + r.bonus) : r.base + r.bonus }));
}

const fmtFloatCents = (c) => {
  const neg = c < 0;
  const mag = Math.abs(Math.trunc(c));
  return `${neg && mag > 0 ? '-' : ''}${Math.floor(mag / 100)}.${String(mag % 100).padStart(2, '0')}`;
};

// ============================================================================
// 1. music-streaming-pro-rata-pool
// ============================================================================
const TASK_1 = {
  id: 'music-streaming-pro-rata-pool',
  spec: `Implement \`function solve(input)\` for a pro-rata music streaming royalty pool and rightsholder settlement engine.

Input:
\`{ tiers: Array<{ subscriptionPoolUsd: number, trackStreams: number, totalTierStreams: number, activeMs: number, cycleMs: number, mechanicalPct: number }>, distributorFeePct: number, rightsholders: Array<{ holderId: string, points: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values.

Rules:
1. For each subscription tier (\`totalTierStreams > 0\`, \`cycleMs > 0\`):
   - Unrounded tier master royalty = \`subscriptionPoolUsd * (trackStreams / totalTierStreams) * (activeMs / cycleMs) * (1 - mechanicalPct / 100)\`.
2. Sum unrounded tier master royalties across all \`tiers\` to obtain unrounded total \`M\`, then settle:
   - \`grossMasterUsd\`: round \`M\` to 2 decimal places (**round-half-to-even**).
   - \`distributorFeeUsd\`: multiply settled 2-decimal \`grossMasterUsd\` (not unrounded \`M\`) by \`distributorFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`netPayableUsd = grossMasterUsd - distributorFeeUsd\`.
3. Apportion \`netPayableUsd\` across \`rightsholders\` proportionally to \`points\` conserving exact cents (each rightsholder gets floor cents, with leftover cents awarded \`+1\` cent each to strictly largest exact fractional cent remainders, breaking ties by lexicographically smallest \`holderId\`). Preserve \`rightsholders\` input order.

Return \`{ grossMasterUsd: "D.CC", distributorFeeUsd: "D.CC", netPayableUsd: "D.CC", splits: Array<{ holderId: string, payoutUsd: "D.CC" }> }\`.`,
  oracle(input) {
    let M = ZERO;
    for (const t of input.tiers) {
      const pool = parseToRat(t.subscriptionPoolUsd);
      const streamRat = makeRat(BigInt(t.trackStreams), BigInt(t.totalTierStreams));
      const timeRat = makeRat(BigInt(t.activeMs), BigInt(t.cycleMs));
      const mech = ratSub(ONE, ratDiv(parseToRat(t.mechanicalPct), HUNDRED));
      M = ratAdd(M, ratMul(ratMul(ratMul(pool, streamRat), timeRat), mech));
    }
    const grossCents = roundRatToCents(M, 'half-even');
    const feeCents = roundRatToCents(
      ratMul(centsToRat(grossCents), ratDiv(parseToRat(input.distributorFeePct), HUNDRED)),
      'half-up',
    );
    const netCents = grossCents - feeCents;
    const split = hamiltonSplitCents(
      netCents,
      input.rightsholders.map((r) => ({ id: r.holderId, weight: parseToRat(r.points) })),
    );
    return {
      grossMasterUsd: fmtCents(grossCents),
      distributorFeeUsd: fmtCents(feeCents),
      netPayableUsd: fmtCents(netCents),
      splits: split.map((s) => ({ holderId: s.id, payoutUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let m = 0;
    for (const t of input.tiers) {
      m += t.subscriptionPoolUsd * (t.trackStreams / t.totalTierStreams) * (t.activeMs / t.cycleMs) * (1 - t.mechanicalPct / 100);
    }
    const grossCents = Math.round(m * 100);
    const feeCents = Math.round((grossCents / 100) * (input.distributorFeePct / 100) * 100);
    const netCents = grossCents - feeCents;
    const split = floatHamilton(netCents, input.rightsholders.map((r) => ({ id: r.holderId, weight: r.points })));
    return {
      grossMasterUsd: fmtFloatCents(grossCents),
      distributorFeeUsd: fmtFloatCents(feeCents),
      netPayableUsd: fmtFloatCents(netCents),
      splits: split.map((s) => ({ holderId: s.id, payoutUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910001);
    const vecs = [
      {
        tiers: Array.from({ length: 49 }, () => ({
          subscriptionPoolUsd: 0.035,
          trackStreams: 1,
          totalTierStreams: 49,
          activeMs: 7,
          cycleMs: 7,
          mechanicalPct: 0,
        })),
        distributorFeePct: 12.5,
        rightsholders: [
          { holderId: 'z-writer', points: 0.01 },
          { holderId: 'a-label', points: 19.99 },
          { holderId: 'm-pub', points: 9.97 },
        ],
      },
      {
        tiers: [
          { subscriptionPoolUsd: 2.675, trackStreams: 3, totalTierStreams: 3, activeMs: 86400001, cycleMs: 86400001, mechanicalPct: 0 },
          { subscriptionPoolUsd: 57.32, trackStreams: 1, totalTierStreams: 1, activeMs: 1, cycleMs: 1, mechanicalPct: 0 },
        ],
        distributorFeePct: 0,
        rightsholders: [
          { holderId: 'z-writer', points: 0.01 },
          { holderId: 'a-label', points: 19.99 },
          { holderId: 'm-pub', points: 9.97 },
        ],
      },
    ];
    const pools = [19.99, 2.675, 35.855, 14500000.75, 999.95, 1.005];
    const pcts = [0, 7.35, 8.875, 12.5, 15.25, 2.675];
    for (let t = 0; t < 118; t++) {
      const tiers = [];
      for (let i = 0; i < 2 + (t % 5); i++) {
        const tot = [3, 7, 11, 49, 365, 1000003][Math.floor(rng() * 6)];
        tiers.push({
          subscriptionPoolUsd: pools[Math.floor(rng() * pools.length)],
          trackStreams: 1 + Math.floor(rng() * tot),
          totalTierStreams: tot,
          activeMs: 1 + Math.floor(rng() * 86400000),
          cycleMs: 86400000,
          mechanicalPct: pcts[Math.floor(rng() * pcts.length)],
        });
      }
      vecs.push({
        tiers,
        distributorFeePct: pcts[t % pcts.length],
        rightsholders: [
          { holderId: 'rh-c', points: [0.1, 0.01, 3.5][t % 3] },
          { holderId: 'rh-a', points: [0.2, 19.99, 7.25][t % 3] },
          { holderId: 'rh-b', points: [0.3, 9.97, 1.75][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 2. saas-partial-refund-credit-ledger
// ============================================================================
const TASK_2 = {
  id: 'saas-partial-refund-credit-ledger',
  spec: `Implement \`function solve(input)\` for a cumulative-conserving multi-installment SaaS partial-return and multi-tender refund engine.

Input:
\`{ unitPriceUsd: number, totalUnits: number, discountPct: number, salesTaxPct: number, returns: Array<{ returnedUnits: number, restockingFeePct: number }>, tenders: Array<{ tenderId: string, paidWeight: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values (\`totalUnits >= 1\`, \`sum(returnedUnits) <= totalUnits\`).

Rules:
1. Checkout settlement:
   - Unrounded discounted subtotal = \`unitPriceUsd * totalUnits * (1 - discountPct / 100)\`.
   - \`netInvoiceUsd\`: round unrounded subtotal to 2 decimal places (**round-half-to-even**).
   - \`taxInvoiceUsd\`: multiply settled 2-decimal \`netInvoiceUsd\` by \`salesTaxPct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`totalPaidUsd = netInvoiceUsd + taxInvoiceUsd\`.
2. Sequential partial returns (guaranteeing cumulative penny conservation so returning all \`totalUnits\` across multiple partial returns refunds exact \`totalPaidUsd\` before restocking fees):
   - Track \`cumReturnedUnits\` (starting at \`0\`) and \`cumGrossRefundedUsd\` (in settled cents, starting at \`0.00\`).
   - On each return event \`{ returnedUnits, restockingFeePct }\`:
     - Update \`cumReturnedUnits += returnedUnits\`.
     - Target cumulative gross refund \`targetCumGrossUsd\` = settled \`totalPaidUsd * (cumReturnedUnits / totalUnits)\` rounded to 2 decimal places (**round-half-to-even**).
     - Event \`grossRefundUsd = targetCumGrossUsd - cumGrossRefundedUsd\`, then set \`cumGrossRefundedUsd = targetCumGrossUsd\`.
     - Event \`restockingFeeUsd\` = settled \`grossRefundUsd * (restockingFeePct / 100)\` rounded to 2 decimal places (**round-half-away-from-zero**).
     - Event \`netRefundUsd = grossRefundUsd - restockingFeeUsd\`.
     - Apportion \`netRefundUsd\` across \`tenders\` proportionally to \`paidWeight\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`tenderId\`), preserving \`tenders\` input order.
     - Append \`{ grossRefundUsd: "D.CC", restockingFeeUsd: "D.CC", netRefundUsd: "D.CC", tenderRefunds: Array<{ tenderId: string, amountUsd: "D.CC" }> }\` to \`creditMemos\`.

Return \`{ totalPaidUsd: "D.CC", remainingUnrefundedGrossUsd: "D.CC", creditMemos }\` where \`remainingUnrefundedGrossUsd = totalPaidUsd - cumGrossRefundedUsd\`.`,
  oracle(input) {
    const up = parseToRat(input.unitPriceUsd);
    const totU = parseToRat(input.totalUnits);
    const disc = ratSub(ONE, ratDiv(parseToRat(input.discountPct), HUNDRED));
    const netCents = roundRatToCents(ratMul(ratMul(up, totU), disc), 'half-even');
    const taxCents = roundRatToCents(
      ratMul(centsToRat(netCents), ratDiv(parseToRat(input.salesTaxPct), HUNDRED)),
      'half-up',
    );
    const totalPaidCents = netCents + taxCents;
    let cumUnits = ZERO;
    let cumGrossCents = 0n;
    const tenderWeights = input.tenders.map((t) => ({ id: t.tenderId, weight: parseToRat(t.paidWeight) }));
    const creditMemos = [];

    for (const ret of input.returns) {
      cumUnits = ratAdd(cumUnits, parseToRat(ret.returnedUnits));
      const targetCum = roundRatToCents(
        ratMul(centsToRat(totalPaidCents), ratDiv(cumUnits, totU)),
        'half-even',
      );
      const grossRef = targetCum - cumGrossCents;
      cumGrossCents = targetCum;
      const fee = roundRatToCents(
        ratMul(centsToRat(grossRef), ratDiv(parseToRat(ret.restockingFeePct), HUNDRED)),
        'half-up',
      );
      const netRef = grossRef - fee;
      const split = hamiltonSplitCents(netRef, tenderWeights);
      creditMemos.push({
        grossRefundUsd: fmtCents(grossRef),
        restockingFeeUsd: fmtCents(fee),
        netRefundUsd: fmtCents(netRef),
        tenderRefunds: split.map((s) => ({ tenderId: s.id, amountUsd: fmtCents(s.cents) })),
      });
    }
    return {
      totalPaidUsd: fmtCents(totalPaidCents),
      remainingUnrefundedGrossUsd: fmtCents(totalPaidCents - cumGrossCents),
      creditMemos,
    };
  },
  naiveFloatStub(input) {
    const netCents = Math.round(input.unitPriceUsd * input.totalUnits * (1 - input.discountPct / 100) * 100);
    const taxCents = Math.round((netCents / 100) * (input.salesTaxPct / 100) * 100);
    const totalPaidCents = netCents + taxCents;
    let cumU = 0;
    let cumGross = 0;
    const creditMemos = [];
    for (const ret of input.returns) {
      cumU += ret.returnedUnits;
      const target = Math.round((totalPaidCents / 100) * (cumU / input.totalUnits) * 100);
      const gross = target - cumGross;
      cumGross = target;
      const fee = Math.round((gross / 100) * (ret.restockingFeePct / 100) * 100);
      const net = gross - fee;
      const split = floatHamilton(net, input.tenders.map((t) => ({ id: t.tenderId, weight: t.paidWeight })));
      creditMemos.push({
        grossRefundUsd: fmtFloatCents(gross),
        restockingFeeUsd: fmtFloatCents(fee),
        netRefundUsd: fmtFloatCents(net),
        tenderRefunds: split.map((s) => ({ tenderId: s.id, amountUsd: fmtFloatCents(s.cents) })),
      });
    }
    return {
      totalPaidUsd: fmtFloatCents(totalPaidCents),
      remainingUnrefundedGrossUsd: fmtFloatCents(totalPaidCents - cumGross),
      creditMemos,
    };
  },
  buildVectors() {
    const rng = mulberry32(910002);
    const vecs = [
      {
        unitPriceUsd: 2.675,
        totalUnits: 7,
        discountPct: 0,
        salesTaxPct: 8.875,
        returns: [
          { returnedUnits: 1, restockingFeePct: 2.675 },
          { returnedUnits: 2, restockingFeePct: 0 },
          { returnedUnits: 4, restockingFeePct: 7.35 },
        ],
        tenders: [
          { tenderId: 'z-gift', paidWeight: 0.01 },
          { tenderId: 'a-card', paidWeight: 19.99 },
          { tenderId: 'm-credit', paidWeight: 9.97 },
        ],
      },
    ];
    const prices = [19.99, 2.675, 35.855, 1.005, 149.95, 25000.35];
    const pcts = [0, 7.35, 8.875, 12.5, 2.675, 15];
    for (let t = 0; t < 119; t++) {
      const totalUnits = [3, 7, 11, 13, 21, 49][t % 6];
      let rem = totalUnits;
      const returns = [];
      for (let i = 0; i < 4 && rem > 0; i++) {
        const take = i === 3 ? rem : Math.max(1, Math.floor(rng() * rem));
        rem -= take;
        returns.push({ returnedUnits: take, restockingFeePct: pcts[Math.floor(rng() * pcts.length)] });
      }
      vecs.push({
        unitPriceUsd: prices[t % prices.length],
        totalUnits,
        discountPct: pcts[(t + 1) % pcts.length],
        salesTaxPct: pcts[(t + 2) % pcts.length],
        returns,
        tenders: [
          { tenderId: 't-z', paidWeight: [0.1, 0.01, 1][t % 3] },
          { tenderId: 't-a', paidWeight: [0.2, 19.99, 3][t % 3] },
          { tenderId: 't-b', paidWeight: [0.3, 9.97, 3][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 3. defi-liquidity-epoch-reward-index
// ============================================================================
const TASK_3 = {
  id: 'defi-liquidity-epoch-reward-index',
  spec: `Implement \`function solve(input)\` for a time-weighted DeFi liquidity-staking epoch reward accumulator.

Input: \`{ events: Array<Event> }\` (timestamps \`atMs\` are non-decreasing integers >= 0; monetary and rate values are JSON \`Number\`s interpreted at their exact written decimal values). \`HOUR_MS = 3,600,000\`.

Rules:
1. Maintain active \`hourlyRewardUsd\` (starting at \`0\`), \`lastMs\` (starting at \`0\`), each provider's active \`stakedUsd\` (starting at \`0\`), current epoch unrounded \`accruedRewardUsd\` (starting at \`0\`), and each provider's current epoch time-weighted liquidity integral \`stakeMs = integral(stakedUsd * dtMs)\` (starting at \`0\`).
2. Before processing any event at \`ev.atMs\`:
   - Let \`dtMs = ev.atMs - lastMs\`. If \`dtMs > 0\` and \`sum(stakedUsd) > 0\`:
     - Add \`hourlyRewardUsd * (dtMs / HOUR_MS)\` (unrounded) to \`accruedRewardUsd\`.
     - For every provider with \`stakedUsd > 0\`, add \`stakedUsd * dtMs\` (unrounded) to that provider's \`stakeMs\`.
   - Update \`lastMs = ev.atMs\`.
3. Events:
   - \`{ type: "SET_RATE", atMs: number, hourlyRewardUsd: number }\`: sets \`hourlyRewardUsd = ev.hourlyRewardUsd\`.
   - \`{ type: "STAKE", atMs: number, providerId: string, amountUsd: number }\`: increases \`provider.stakedUsd += ev.amountUsd\`.
   - \`{ type: "UNSTAKE", atMs: number, providerId: string, amountUsd: number }\`: decreases \`provider.stakedUsd = max(0, provider.stakedUsd - ev.amountUsd)\`.
   - \`{ type: "SETTLE_EPOCH", atMs: number, protocolFeePct: number }\`:
     - Settle \`grossEpochUsd\` by rounding \`accruedRewardUsd\` to 2 decimal places (**round-half-to-even**).
     - Compute \`protocolFeeUsd\` by multiplying settled 2-decimal \`grossEpochUsd\` by \`protocolFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**), and \`netRewardUsd = grossEpochUsd - protocolFeeUsd\`.
     - Apportion \`netRewardUsd\` across all providers who have \`stakeMs > 0\` in this epoch proportionally to their exact \`stakeMs\` integral conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`providerId\`), sorted by ascending \`providerId\`. (If no provider has \`stakeMs > 0\`, \`payouts\` is \`[]\`).
     - Reset \`accruedRewardUsd = 0\` and reset every provider's \`stakeMs = 0\` (keeping active \`stakedUsd\` and \`hourlyRewardUsd\` intact for the next epoch), and append \`{ atMs: ev.atMs, grossEpochUsd: "D.CC", protocolFeeUsd: "D.CC", netRewardUsd: "D.CC", payouts: Array<{ providerId: string, rewardUsd: "D.CC" }> }\` to \`epochs\`.

Return \`{ epochs }\`.`,
  oracle(input) {
    const HOUR = makeRat(3600000n, 1n);
    let rate = ZERO;
    let lastMs = 0n;
    let accrued = ZERO;
    const providers = new Map();
    const getP = (id) => {
      if (!providers.has(id)) providers.set(id, { staked: ZERO, stakeMs: ZERO });
      return providers.get(id);
    };
    const epochs = [];

    for (const ev of input.events) {
      const at = BigInt(ev.atMs);
      const dt = at - lastMs;
      if (dt > 0n) {
        let totalStaked = ZERO;
        for (const p of providers.values()) totalStaked = ratAdd(totalStaked, p.staked);
        if (totalStaked.n > 0n) {
          const dtRat = makeRat(dt, 1n);
          accrued = ratAdd(accrued, ratMul(rate, ratDiv(dtRat, HOUR)));
          for (const p of providers.values()) {
            if (p.staked.n > 0n) p.stakeMs = ratAdd(p.stakeMs, ratMul(p.staked, dtRat));
          }
        }
      }
      lastMs = at;

      if (ev.type === 'SET_RATE') {
        rate = parseToRat(ev.hourlyRewardUsd);
      } else if (ev.type === 'STAKE') {
        const p = getP(ev.providerId);
        p.staked = ratAdd(p.staked, parseToRat(ev.amountUsd));
      } else if (ev.type === 'UNSTAKE') {
        const p = getP(ev.providerId);
        p.staked = ratMax(ZERO, ratSub(p.staked, parseToRat(ev.amountUsd)));
      } else if (ev.type === 'SETTLE_EPOCH') {
        const grossCents = roundRatToCents(accrued, 'half-even');
        const feeCents = roundRatToCents(
          ratMul(centsToRat(grossCents), ratDiv(parseToRat(ev.protocolFeePct), HUNDRED)),
          'half-up',
        );
        const netCents = grossCents - feeCents;
        const elig = [...providers.entries()]
          .filter(([, p]) => p.stakeMs.n > 0n)
          .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
          .map(([id, p]) => ({ id, weight: p.stakeMs }));
        const payouts =
          elig.length > 0
            ? hamiltonSplitCents(netCents, elig).map((s) => ({ providerId: s.id, rewardUsd: fmtCents(s.cents) }))
            : [];
        epochs.push({
          atMs: ev.atMs,
          grossEpochUsd: fmtCents(grossCents),
          protocolFeeUsd: fmtCents(feeCents),
          netRewardUsd: fmtCents(netCents),
          payouts,
        });
        accrued = ZERO;
        for (const p of providers.values()) p.stakeMs = ZERO;
      }
    }
    return { epochs };
  },
  naiveFloatStub(input) {
    let rate = 0;
    let lastMs = 0;
    let accrued = 0;
    const providers = new Map();
    const getP = (id) => {
      if (!providers.has(id)) providers.set(id, { staked: 0, stakeMs: 0 });
      return providers.get(id);
    };
    const epochs = [];
    for (const ev of input.events) {
      const dt = ev.atMs - lastMs;
      if (dt > 0) {
        let tot = 0;
        for (const p of providers.values()) tot += p.staked;
        if (tot > 0) {
          accrued += rate * (dt / 3600000);
          for (const p of providers.values()) if (p.staked > 0) p.stakeMs += p.staked * dt;
        }
      }
      lastMs = ev.atMs;
      if (ev.type === 'SET_RATE') rate = ev.hourlyRewardUsd;
      else if (ev.type === 'STAKE') getP(ev.providerId).staked += ev.amountUsd;
      else if (ev.type === 'UNSTAKE') getP(ev.providerId).staked = Math.max(0, getP(ev.providerId).staked - ev.amountUsd);
      else if (ev.type === 'SETTLE_EPOCH') {
        const g = Math.round(accrued * 100);
        const f = Math.round((g / 100) * (ev.protocolFeePct / 100) * 100);
        const n = g - f;
        const elig = [...providers.entries()].filter(([, p]) => p.stakeMs > 0).sort((a, b) => a[0].localeCompare(b[0]));
        const payouts = elig.length ? floatHamilton(n, elig.map(([id, p]) => ({ id, weight: p.stakeMs }))).map((s) => ({ providerId: s.id, rewardUsd: fmtFloatCents(s.cents) })) : [];
        epochs.push({ atMs: ev.atMs, grossEpochUsd: fmtFloatCents(g), protocolFeeUsd: fmtFloatCents(f), netRewardUsd: fmtFloatCents(n), payouts });
        accrued = 0;
        for (const p of providers.values()) p.stakeMs = 0;
      }
    }
    return { epochs };
  },
  buildVectors() {
    const rng = mulberry32(910003);
    const vecs = [
      {
        events: [
          { type: 'SET_RATE', atMs: 0, hourlyRewardUsd: 60 },
          { type: 'STAKE', atMs: 0, providerId: 'z-lp', amountUsd: 0.01 },
          { type: 'STAKE', atMs: 0, providerId: 'a-lp', amountUsd: 19.99 },
          { type: 'STAKE', atMs: 0, providerId: 'm-lp', amountUsd: 9.97 },
          { type: 'SETTLE_EPOCH', atMs: 3600000, protocolFeePct: 0 },
          { type: 'SET_RATE', atMs: 3600000, hourlyRewardUsd: 2.675 },
          { type: 'SETTLE_EPOCH', atMs: 7200000, protocolFeePct: 12.5 },
        ],
      },
    ];
    const pids = ['lp-alpha', 'lp-beta', 'lp-gamma', 'lp-zeta'];
    for (let t = 0; t < 119; t++) {
      let now = 0;
      const events = [
        { type: 'SET_RATE', atMs: 0, hourlyRewardUsd: [2.675, 19.99, 35.855, 1250.75][t % 4] },
        { type: 'STAKE', atMs: 0, providerId: 'lp-alpha', amountUsd: [100000000.25, 0.1, 19.99][t % 3] },
        { type: 'STAKE', atMs: 0, providerId: 'lp-beta', amountUsd: [200000000.5, 0.2, 9.97][t % 3] },
      ];
      for (let s = 0; s < 10; s++) {
        now += 1 + Math.floor(rng() * 1800000);
        const r = rng();
        const pid = pids[Math.floor(rng() * pids.length)];
        if (r < 0.35) events.push({ type: 'STAKE', atMs: now, providerId: pid, amountUsd: [19.99, 2.675, 0.3, 5000000.1][s % 4] });
        else if (r < 0.55) events.push({ type: 'UNSTAKE', atMs: now, providerId: pid, amountUsd: [10.05, 0.1, 9.99][s % 3] });
        else if (r < 0.78) events.push({ type: 'SET_RATE', atMs: now, hourlyRewardUsd: [7.35, 19.99, 2.675, 100.005][s % 4] });
        else events.push({ type: 'SETTLE_EPOCH', atMs: now, protocolFeePct: [0, 2.675, 7.35, 12.5][s % 4] });
      }
      now += 777777;
      events.push({ type: 'SETTLE_EPOCH', atMs: now, protocolFeePct: [2.5, 8.875, 12.5][t % 3] });
      vecs.push({ events });
    }
    return vecs;
  },
};

// ============================================================================
// 4. freight-fuel-surcharge-customs-tariff
// ============================================================================
const TASK_4 = {
  id: 'freight-fuel-surcharge-customs-tariff',
  spec: `Implement \`function solve(input)\` for an international multimodal freight landed-cost and consignee customs allocation engine.

Input:
\`{ fxToUsd: Record<string, number>, legs: Array<{ currency: string, cargoKg: number, ratePerMetricTon: number, fuelSurchargePct: number, actualKm: number, referenceKm: number }>, customsDutyPct: number, harborFeePct: number, consignees: Array<{ consigneeId: string, declaredValueUsd: number }> }\`
All numeric fields are JSON \`Number\`s interpreted at their exact written decimal values (\`1 metric ton = 1000 kg\`, \`referenceKm > 0\`).

Rules:
1. Each transport leg accrues exact unrounded USD freight cost:
   \`(cargoKg / 1000) * ratePerMetricTon * (1 + fuelSurchargePct / 100) * (actualKm / referenceKm) * fxToUsd[currency]\`.
2. Sum unrounded leg freight costs across all \`legs\` to obtain \`F\`, then settle:
   - \`freightSubtotalUsd\`: round \`F\` to 2 decimal places (**round-half-to-even**).
   - \`customsDutyUsd\`: multiply settled 2-decimal \`freightSubtotalUsd\` by \`customsDutyPct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`harborFeeUsd\`: multiply settled 2-decimal \`freightSubtotalUsd\` by \`harborFeePct / 100\`, rounded to 2 decimal places (**round-half-to-even**).
   - \`totalLandedUsd = freightSubtotalUsd + customsDutyUsd + harborFeeUsd\`.
3. Apportion \`totalLandedUsd\` across \`consignees\` proportionally to \`declaredValueUsd\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`consigneeId\`), preserving \`consignees\` input order.

Return \`{ freightSubtotalUsd: "D.CC", customsDutyUsd: "D.CC", harborFeeUsd: "D.CC", totalLandedUsd: "D.CC", allocations: Array<{ consigneeId: string, landedShareUsd: "D.CC" }> }\`.`,
  oracle(input) {
    const THOUSAND = makeRat(1000n, 1n);
    let F = ZERO;
    for (const l of input.legs) {
      const tons = ratDiv(parseToRat(l.cargoKg), THOUSAND);
      const rate = parseToRat(l.ratePerMetricTon);
      const fuel = ratAdd(ONE, ratDiv(parseToRat(l.fuelSurchargePct), HUNDRED));
      const dist = ratDiv(parseToRat(l.actualKm), parseToRat(l.referenceKm));
      const fx = parseToRat(input.fxToUsd[l.currency]);
      F = ratAdd(F, ratMul(ratMul(ratMul(ratMul(tons, rate), fuel), dist), fx));
    }
    const freightCents = roundRatToCents(F, 'half-even');
    const dutyCents = roundRatToCents(
      ratMul(centsToRat(freightCents), ratDiv(parseToRat(input.customsDutyPct), HUNDRED)),
      'half-up',
    );
    const hmfCents = roundRatToCents(
      ratMul(centsToRat(freightCents), ratDiv(parseToRat(input.harborFeePct), HUNDRED)),
      'half-even',
    );
    const totalCents = freightCents + dutyCents + hmfCents;
    const split = hamiltonSplitCents(
      totalCents,
      input.consignees.map((c) => ({ id: c.consigneeId, weight: parseToRat(c.declaredValueUsd) })),
    );
    return {
      freightSubtotalUsd: fmtCents(freightCents),
      customsDutyUsd: fmtCents(dutyCents),
      harborFeeUsd: fmtCents(hmfCents),
      totalLandedUsd: fmtCents(totalCents),
      allocations: split.map((s) => ({ consigneeId: s.id, landedShareUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let f = 0;
    for (const l of input.legs) {
      f += (l.cargoKg / 1000) * l.ratePerMetricTon * (1 + l.fuelSurchargePct / 100) * (l.actualKm / l.referenceKm) * input.fxToUsd[l.currency];
    }
    const fc = Math.round(f * 100);
    const dc = Math.round((fc / 100) * (input.customsDutyPct / 100) * 100);
    const hc = Math.round((fc / 100) * (input.harborFeePct / 100) * 100);
    const tc = fc + dc + hc;
    const split = floatHamilton(tc, input.consignees.map((c) => ({ id: c.consigneeId, weight: c.declaredValueUsd })));
    return {
      freightSubtotalUsd: fmtFloatCents(fc),
      customsDutyUsd: fmtFloatCents(dc),
      harborFeeUsd: fmtFloatCents(hc),
      totalLandedUsd: fmtFloatCents(tc),
      allocations: split.map((s) => ({ consigneeId: s.id, landedShareUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910004);
    const vecs = [
      {
        fxToUsd: { EUR: 1.08375, USD: 1, JPY: 0.00675 },
        legs: [
          { currency: 'USD', cargoKg: 1000, ratePerMetricTon: 2.675, fuelSurchargePct: 0, actualKm: 7, referenceKm: 7 },
          { currency: 'USD', cargoKg: 1000, ratePerMetricTon: 57.32, fuelSurchargePct: 0, actualKm: 13, referenceKm: 13 },
        ],
        customsDutyPct: 0,
        harborFeePct: 0,
        consignees: [
          { consigneeId: 'z-imp', declaredValueUsd: 0.01 },
          { consigneeId: 'a-imp', declaredValueUsd: 19.99 },
          { consigneeId: 'm-imp', declaredValueUsd: 9.97 },
        ],
      },
    ];
    const rates = [19.99, 2.675, 35.855, 125.005, 8450.75];
    const pcts = [0, 7.35, 8.875, 12.5, 2.675, 0.125];
    for (let t = 0; t < 119; t++) {
      const legs = [];
      for (let i = 0; i < 2 + (t % 5); i++) {
        const refKm = [7, 11, 13, 49, 365][Math.floor(rng() * 5)];
        legs.push({
          currency: ['USD', 'EUR', 'JPY'][Math.floor(rng() * 3)],
          cargoKg: [125.5, 1000, 2675, 35855, 2500000][Math.floor(rng() * 5)],
          ratePerMetricTon: rates[Math.floor(rng() * rates.length)],
          fuelSurchargePct: pcts[Math.floor(rng() * pcts.length)],
          actualKm: 1 + Math.floor(rng() * (refKm * 2)),
          referenceKm: refKm,
        });
      }
      vecs.push({
        fxToUsd: { USD: 1, EUR: 1.08375, JPY: 0.00675 },
        legs,
        customsDutyPct: pcts[t % pcts.length],
        harborFeePct: pcts[(t + 3) % pcts.length],
        consignees: [
          { consigneeId: 'c-z', declaredValueUsd: [0.1, 0.01, 19.99][t % 3] },
          { consigneeId: 'c-a', declaredValueUsd: [0.2, 19.99, 35.855][t % 3] },
          { consigneeId: 'c-b', declaredValueUsd: [0.3, 9.97, 2.675][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 5. solar-grid-net-metering-tou-bill
// ============================================================================
const TASK_5 = {
  id: 'solar-grid-net-metering-tou-bill',
  spec: `Implement \`function solve(input)\` for a bidirectional solar smart-meter Time-of-Use (TOU) utility billing and HOA sub-unit cost/credit allocator.

Input:
\`{ intervals: Array<{ durationMs: number, importWatts: number, exportWatts: number, touRateUsdPerKwh: number, exportCreditRatioPct: number }>, gridSurchargePct: number, fixedMeterFeeUsd: number, units: Array<{ unitId: string, sqFtWeight: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values. \`1 kWh = 1000 watts * 3,600,000 ms = 3,600,000,000 watt-milliseconds\`.

Rules:
1. For each interval (\`KWH_WMS = 3,600,000,000\`):
   - Unrounded import cost = \`((importWatts * durationMs) / KWH_WMS) * touRateUsdPerKwh\`.
   - Unrounded export credit = \`((exportWatts * durationMs) / KWH_WMS) * touRateUsdPerKwh * (exportCreditRatioPct / 100)\`.
2. Sum unrounded \`(importCost - exportCredit)\` across all \`intervals\` to obtain signed net energy value \`E\`, then settle:
   - \`netEnergyUsd\`: round \`E\` to 2 decimal places (**round-half-to-even**; may be negative when solar export exceeds import!).
   - \`surchargeUsd\`: if settled \`netEnergyUsd > 0\`, multiply settled 2-decimal \`netEnergyUsd\` by \`gridSurchargePct / 100\` rounded to 2 decimal places (**round-half-away-from-zero**); if \`netEnergyUsd <= 0\`, \`surchargeUsd = 0.00\`.
   - \`fixedFeeUsd\`: round \`fixedMeterFeeUsd\` to 2 decimal places (**round-half-to-even**).
   - \`totalBillUsd = netEnergyUsd + surchargeUsd + fixedFeeUsd\` (signed 2-decimal total: positive charge or negative net solar credit).
3. Apportion signed \`totalBillUsd\` across \`units\` proportionally to \`sqFtWeight\` conserving exact signed cents: compute floor cents and largest exact fractional cent remainders on \`|totalBillUsd|\` (breaking ties by lexicographically smallest \`unitId\`), then restore the sign of \`totalBillUsd\` to each unit's allocated share so \`sum(unitBills) === totalBillUsd\`. Preserve \`units\` input order.

Return \`{ netEnergyUsd: "D.CC", surchargeUsd: "D.CC", totalBillUsd: "D.CC", unitBills: Array<{ unitId: string, billUsd: "D.CC" }> }\`.`,
  oracle(input) {
    const KWH_WMS = makeRat(3600000000n, 1n);
    let E = ZERO;
    for (const iv of input.intervals) {
      const dur = parseToRat(iv.durationMs);
      const rate = parseToRat(iv.touRateUsdPerKwh);
      const imp = ratMul(ratDiv(ratMul(parseToRat(iv.importWatts), dur), KWH_WMS), rate);
      const ratio = ratDiv(parseToRat(iv.exportCreditRatioPct), HUNDRED);
      const exp = ratMul(ratMul(ratDiv(ratMul(parseToRat(iv.exportWatts), dur), KWH_WMS), rate), ratio);
      E = ratAdd(E, ratSub(imp, exp));
    }
    const energyCents = roundRatToCents(E, 'half-even');
    const surCents =
      energyCents > 0n
        ? roundRatToCents(
            ratMul(centsToRat(energyCents), ratDiv(parseToRat(input.gridSurchargePct), HUNDRED)),
            'half-up',
          )
        : 0n;
    const fixedCents = roundRatToCents(parseToRat(input.fixedMeterFeeUsd), 'half-even');
    const totalCents = energyCents + surCents + fixedCents;
    const split = hamiltonSplitCents(
      totalCents,
      input.units.map((u) => ({ id: u.unitId, weight: parseToRat(u.sqFtWeight) })),
    );
    return {
      netEnergyUsd: fmtCents(energyCents),
      surchargeUsd: fmtCents(surCents),
      totalBillUsd: fmtCents(totalCents),
      unitBills: split.map((s) => ({ unitId: s.id, billUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let e = 0;
    for (const iv of input.intervals) {
      const imp = ((iv.importWatts * iv.durationMs) / 3600000000) * iv.touRateUsdPerKwh;
      const exp = ((iv.exportWatts * iv.durationMs) / 3600000000) * iv.touRateUsdPerKwh * (iv.exportCreditRatioPct / 100);
      e += imp - exp;
    }
    const ec = Math.round(e * 100);
    const sc = ec > 0 ? Math.round((ec / 100) * (input.gridSurchargePct / 100) * 100) : 0;
    const fc = Math.round(input.fixedMeterFeeUsd * 100);
    const tc = ec + sc + fc;
    const split = floatHamilton(tc, input.units.map((u) => ({ id: u.unitId, weight: u.sqFtWeight })));
    return {
      netEnergyUsd: fmtFloatCents(ec),
      surchargeUsd: fmtFloatCents(sc),
      totalBillUsd: fmtFloatCents(tc),
      unitBills: split.map((s) => ({ unitId: s.id, billUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910005);
    const vecs = [
      {
        intervals: [
          { durationMs: 3600000, importWatts: 0, exportWatts: 1000, touRateUsdPerKwh: 60, exportCreditRatioPct: 100 },
        ],
        gridSurchargePct: 7.35,
        fixedMeterFeeUsd: 0,
        units: [
          { unitId: 'z-ph', sqFtWeight: 0.01 },
          { unitId: 'a-loft', sqFtWeight: 19.99 },
          { unitId: 'm-apt', sqFtWeight: 9.97 },
        ],
      },
      {
        intervals: [
          { durationMs: 3600000, importWatts: 1000, exportWatts: 0, touRateUsdPerKwh: 2.675, exportCreditRatioPct: 0 },
        ],
        gridSurchargePct: 12.5,
        fixedMeterFeeUsd: 19.99,
        units: [
          { unitId: 'u-b', sqFtWeight: 0.1 },
          { unitId: 'u-a', sqFtWeight: 0.2 },
          { unitId: 'u-c', sqFtWeight: 0.3 },
        ],
      },
    ];
    for (let t = 0; t < 118; t++) {
      const intervals = [];
      for (let i = 0; i < 3 + (t % 6); i++) {
        intervals.push({
          durationMs: [900000, 1800000, 3600000, 86400001][Math.floor(rng() * 4)],
          importWatts: [0, 750.5, 2675, 19990, 2500000][Math.floor(rng() * 5)],
          exportWatts: [0, 1200.25, 3585.5, 50000][Math.floor(rng() * 4)],
          touRateUsdPerKwh: [0.1999, 0.2675, 0.35855, 0.425][Math.floor(rng() * 4)],
          exportCreditRatioPct: [50, 73.5, 88.75, 100][Math.floor(rng() * 4)],
        });
      }
      vecs.push({
        intervals,
        gridSurchargePct: [0, 2.675, 7.35, 12.5][t % 4],
        fixedMeterFeeUsd: [0, 9.95, 19.99][t % 3],
        units: [
          { unitId: 'unit-z', sqFtWeight: [0.1, 0.01, 850][t % 3] },
          { unitId: 'unit-a', sqFtWeight: [0.2, 19.99, 1250][t % 3] },
          { unitId: 'unit-b', sqFtWeight: [0.3, 9.97, 900][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
