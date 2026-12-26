// Part 2 (Tasks 6-10) of goldberg-exact-integer-basis:
// Strictly disjoint from Part 1 and all scratch calibration tasks.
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
  ratCmp,
  ratDiv,
  ratMax,
  ratMin,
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
// 6. reinsurance-treaty-layer-cession
// ============================================================================
const TASK_6 = {
  id: 'reinsurance-treaty-layer-cession',
  spec: `Implement \`function solve(input)\` for an excess-of-loss catastrophe reinsurance layer recovery and syndicate cession allocator.

Input:
\`{ fxToUsd: Record<string, number>, attachmentUsd: number, layerLimitUsd: number, brokeragePct: number, frontingFeePct: number, claims: Array<{ currency: string, groundUpLoss: number, inflationFactor: number }>, syndicate: Array<{ reinsurerId: string, signedLinePct: number }> }\`
All numeric fields are JSON \`Number\`s interpreted at their exact written decimal values (\`attachmentUsd >= 0\`, \`layerLimitUsd > 0\`).

Rules:
1. For each claim occurrence:
   - Unrounded indexed USD loss = \`groundUpLoss * inflationFactor * fxToUsd[currency]\`.
   - Unrounded ceded loss to the treaty layer = \`min(layerLimitUsd, max(0, indexedLossUsd - attachmentUsd))\`.
2. Sum unrounded ceded losses across all \`claims\` to obtain \`C\`, apply unrounded treaty brokerage deduction \`netTreaty = C * (1 - brokeragePct / 100)\`, then settle:
   - \`grossRecoveryUsd\`: round \`netTreaty\` to 2 decimal places (**round-half-to-even**).
   - \`frontingFeeUsd\`: multiply settled 2-decimal \`grossRecoveryUsd\` by \`frontingFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`netSyndicateUsd = grossRecoveryUsd - frontingFeeUsd\`.
3. Apportion \`netSyndicateUsd\` across \`syndicate\` proportionally to \`signedLinePct\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`reinsurerId\`), preserving \`syndicate\` input order.

Return \`{ grossRecoveryUsd: "D.CC", frontingFeeUsd: "D.CC", netSyndicateUsd: "D.CC", cessions: Array<{ reinsurerId: string, shareUsd: "D.CC" }> }\`.`,
  oracle(input) {
    const att = parseToRat(input.attachmentUsd);
    const lim = parseToRat(input.layerLimitUsd);
    let C = ZERO;
    for (const cl of input.claims) {
      const idxLoss = ratMul(
        ratMul(parseToRat(cl.groundUpLoss), parseToRat(cl.inflationFactor)),
        parseToRat(input.fxToUsd[cl.currency]),
      );
      const ceded = ratMin(lim, ratMax(ZERO, ratSub(idxLoss, att)));
      C = ratAdd(C, ceded);
    }
    const brok = ratSub(ONE, ratDiv(parseToRat(input.brokeragePct), HUNDRED));
    const grossCents = roundRatToCents(ratMul(C, brok), 'half-even');
    const frontCents = roundRatToCents(
      ratMul(centsToRat(grossCents), ratDiv(parseToRat(input.frontingFeePct), HUNDRED)),
      'half-up',
    );
    const netCents = grossCents - frontCents;
    const split = hamiltonSplitCents(
      netCents,
      input.syndicate.map((s) => ({ id: s.reinsurerId, weight: parseToRat(s.signedLinePct) })),
    );
    return {
      grossRecoveryUsd: fmtCents(grossCents),
      frontingFeeUsd: fmtCents(frontCents),
      netSyndicateUsd: fmtCents(netCents),
      cessions: split.map((s) => ({ reinsurerId: s.id, shareUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let c = 0;
    for (const cl of input.claims) {
      const idx = cl.groundUpLoss * cl.inflationFactor * input.fxToUsd[cl.currency];
      c += Math.min(input.layerLimitUsd, Math.max(0, idx - input.attachmentUsd));
    }
    const gc = Math.round(c * (1 - input.brokeragePct / 100) * 100);
    const fc = Math.round((gc / 100) * (input.frontingFeePct / 100) * 100);
    const nc = gc - fc;
    const split = floatHamilton(nc, input.syndicate.map((s) => ({ id: s.reinsurerId, weight: s.signedLinePct })));
    return {
      grossRecoveryUsd: fmtFloatCents(gc),
      frontingFeeUsd: fmtFloatCents(fc),
      netSyndicateUsd: fmtFloatCents(nc),
      cessions: split.map((s) => ({ reinsurerId: s.id, shareUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910006);
    const vecs = [
      {
        fxToUsd: { USD: 1, EUR: 1.08375 },
        attachmentUsd: 10,
        layerLimitUsd: 100,
        brokeragePct: 0,
        frontingFeePct: 0,
        claims: [
          { currency: 'USD', groundUpLoss: 12.675, inflationFactor: 1 },
          { currency: 'USD', groundUpLoss: 67.32, inflationFactor: 1 },
        ],
        syndicate: [
          { reinsurerId: 'z-re', signedLinePct: 0.01 },
          { reinsurerId: 'a-re', signedLinePct: 19.99 },
          { reinsurerId: 'm-re', signedLinePct: 9.97 },
        ],
      },
    ];
    for (let t = 0; t < 119; t++) {
      const claims = [];
      for (let i = 0; i < 2 + (t % 6); i++) {
        claims.push({
          currency: ['USD', 'EUR', 'GBP'][Math.floor(rng() * 3)],
          groundUpLoss: [19.99, 250.675, 35855.25, 12500000.75][Math.floor(rng() * 4)],
          inflationFactor: [1, 1.0735, 1.125, 1.0335][Math.floor(rng() * 4)],
        });
      }
      vecs.push({
        fxToUsd: { USD: 1, EUR: 1.08375, GBP: 1.2735 },
        attachmentUsd: [10, 100.5, 10000][t % 3],
        layerLimitUsd: [500, 50000, 25000000][t % 3],
        brokeragePct: [0, 2.675, 7.35, 12.5][t % 4],
        frontingFeePct: [0, 1.25, 2.675, 5.5][(t + 1) % 4],
        claims,
        syndicate: [
          { reinsurerId: 're-z', signedLinePct: [0.1, 0.01, 15][t % 3] },
          { reinsurerId: 're-a', signedLinePct: [0.2, 19.99, 35][t % 3] },
          { reinsurerId: 're-b', signedLinePct: [0.3, 9.97, 50][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 7. fx-triangular-basket-nav-rebalance
// ============================================================================
const TASK_7 = {
  id: 'fx-triangular-basket-nav-rebalance',
  spec: `Implement \`function solve(input)\` for a multi-currency treasury basket swap and proportional share-redemption engine.

Input:
\`{ fxToUsd: Record<string, number>, initialShares: number, ops: Array<Op>, subAccounts: Array<{ subAccountId: string, weight: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values (\`initialShares > 0\`).

Rules:
1. Maintain exact unrounded currency balances \`bal[ccy]\` (initially \`0\` for all currencies) and active \`totalShares = initialShares\`.
2. Operations:
   - \`{ type: "DEPOSIT", currency: string, amount: number }\`: adds \`amount\` to \`bal[currency]\`.
   - \`{ type: "SWAP_FRACTION", fromCcy: string, toCcy: string, num: number, den: number, spreadBps: number }\` (\`0 < num <= den\`):
     - Removes exact fraction \`sold = bal[fromCcy] * (num / den)\` from \`bal[fromCcy]\`.
     - Converts \`sold\` into \`toCcy\` at exact cross-rate \`(fxToUsd[fromCcy] / fxToUsd[toCcy]) * (1 - spreadBps / 10000)\` without intermediate rounding, adding the result to \`bal[toCcy]\`.
   - \`{ type: "REDEEM", redeemShares: number, exitFeePct: number }\` (\`0 < redeemShares <= totalShares\`):
     - Let redemption fraction \`f = redeemShares / totalShares\`.
     - Unrounded basket mark-to-market USD = \`sum_{ccy}(bal[ccy] * fxToUsd[ccy])\`, and unrounded redeemed value = \`basketUsd * f\`.
     - Multiply every currency balance \`bal[ccy]\` by \`(1 - f)\` and reduce \`totalShares -= redeemShares\`.
     - Settle \`grossRedemptionUsd\` by rounding unrounded redeemed value to 2 decimal places (**round-half-to-even**).
     - Compute \`exitFeeUsd\` by multiplying settled 2-decimal \`grossRedemptionUsd\` by \`exitFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**), and \`netRedemptionUsd = grossRedemptionUsd - exitFeeUsd\`.
     - Apportion \`netRedemptionUsd\` across \`subAccounts\` proportionally to \`weight\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`subAccountId\`), preserving \`subAccounts\` input order.
     - Append \`{ grossRedemptionUsd: "D.CC", exitFeeUsd: "D.CC", netRedemptionUsd: "D.CC", distributions: Array<{ subAccountId: string, amountUsd: "D.CC" }> }\` to \`redemptions\`.

Return \`{ remainingNavUsd: "D.CC", redemptions }\` where \`remainingNavUsd\` is the ending \`sum_{ccy}(bal[ccy] * fxToUsd[ccy])\` rounded half-to-even to 2 decimal places.`,
  oracle(input) {
    const TEN_K = makeRat(10000n, 1n);
    const bal = new Map();
    const getB = (c) => bal.get(c) ?? ZERO;
    let totalShares = parseToRat(input.initialShares);
    const subs = input.subAccounts.map((s) => ({ id: s.subAccountId, weight: parseToRat(s.weight) }));
    const redemptions = [];

    const calcNav = () => {
      let nav = ZERO;
      for (const [ccy, amt] of bal.entries()) {
        if (amt.n !== 0n) nav = ratAdd(nav, ratMul(amt, parseToRat(input.fxToUsd[ccy])));
      }
      return nav;
    };

    for (const op of input.ops) {
      if (op.type === 'DEPOSIT') {
        bal.set(op.currency, ratAdd(getB(op.currency), parseToRat(op.amount)));
      } else if (op.type === 'SWAP_FRACTION') {
        const f = makeRat(BigInt(op.num), BigInt(op.den));
        const cur = getB(op.fromCcy);
        const sold = ratMul(cur, f);
        bal.set(op.fromCcy, ratMul(cur, ratSub(ONE, f)));
        const cross = ratDiv(parseToRat(input.fxToUsd[op.fromCcy]), parseToRat(input.fxToUsd[op.toCcy]));
        const spread = ratSub(ONE, ratDiv(parseToRat(op.spreadBps), TEN_K));
        const bought = ratMul(ratMul(sold, cross), spread);
        bal.set(op.toCcy, ratAdd(getB(op.toCcy), bought));
      } else if (op.type === 'REDEEM') {
        const rShares = parseToRat(op.redeemShares);
        const f = ratDiv(rShares, totalShares);
        const remF = ratSub(ONE, f);
        const grossVal = ratMul(calcNav(), f);
        for (const [ccy, amt] of bal.entries()) bal.set(ccy, ratMul(amt, remF));
        totalShares = ratSub(totalShares, rShares);
        const grossCents = roundRatToCents(grossVal, 'half-even');
        const feeCents = roundRatToCents(
          ratMul(centsToRat(grossCents), ratDiv(parseToRat(op.exitFeePct), HUNDRED)),
          'half-up',
        );
        const netCents = grossCents - feeCents;
        const split = hamiltonSplitCents(netCents, subs);
        redemptions.push({
          grossRedemptionUsd: fmtCents(grossCents),
          exitFeeUsd: fmtCents(feeCents),
          netRedemptionUsd: fmtCents(netCents),
          distributions: split.map((s) => ({ subAccountId: s.id, amountUsd: fmtCents(s.cents) })),
        });
      }
    }
    return {
      remainingNavUsd: fmtCents(roundRatToCents(calcNav(), 'half-even')),
      redemptions,
    };
  },
  naiveFloatStub(input) {
    const bal = new Map();
    const getB = (c) => bal.get(c) ?? 0;
    let totalShares = input.initialShares;
    const redemptions = [];
    const calcNav = () => {
      let n = 0;
      for (const [c, a] of bal.entries()) n += a * input.fxToUsd[c];
      return n;
    };
    for (const op of input.ops) {
      if (op.type === 'DEPOSIT') bal.set(op.currency, getB(op.currency) + op.amount);
      else if (op.type === 'SWAP_FRACTION') {
        const f = op.num / op.den;
        const cur = getB(op.fromCcy);
        const sold = cur * f;
        bal.set(op.fromCcy, cur * (1 - f));
        const bought = sold * (input.fxToUsd[op.fromCcy] / input.fxToUsd[op.toCcy]) * (1 - op.spreadBps / 10000);
        bal.set(op.toCcy, getB(op.toCcy) + bought);
      } else if (op.type === 'REDEEM') {
        const f = op.redeemShares / totalShares;
        const gv = calcNav() * f;
        for (const [c, a] of bal.entries()) bal.set(c, a * (1 - f));
        totalShares -= op.redeemShares;
        const gc = Math.round(gv * 100);
        const fc = Math.round((gc / 100) * (op.exitFeePct / 100) * 100);
        const nc = gc - fc;
        const split = floatHamilton(nc, input.subAccounts.map((s) => ({ id: s.subAccountId, weight: s.weight })));
        redemptions.push({
          grossRedemptionUsd: fmtFloatCents(gc),
          exitFeeUsd: fmtFloatCents(fc),
          netRedemptionUsd: fmtFloatCents(nc),
          distributions: split.map((s) => ({ subAccountId: s.id, amountUsd: fmtFloatCents(s.cents) })),
        });
      }
    }
    return { remainingNavUsd: fmtFloatCents(Math.round(calcNav() * 100)), redemptions };
  },
  buildVectors() {
    const rng = mulberry32(910007);
    const vecs = [
      // Swap USD -> EUR (fx=0.7) -> GBP (fx=0.3) -> USD with 0 spread preserves exact $60.00!
      {
        fxToUsd: { USD: 1, EUR: 0.7, GBP: 0.3 },
        initialShares: 100,
        ops: [
          { type: 'DEPOSIT', currency: 'USD', amount: 2.675 },
          { type: 'DEPOSIT', currency: 'USD', amount: 57.32 },
          { type: 'SWAP_FRACTION', fromCcy: 'USD', toCcy: 'EUR', num: 3, den: 7, spreadBps: 0 },
          { type: 'SWAP_FRACTION', fromCcy: 'EUR', toCcy: 'GBP', num: 1, den: 1, spreadBps: 0 },
          { type: 'REDEEM', redeemShares: 100, exitFeePct: 0 },
        ],
        subAccounts: [
          { subAccountId: 'z-sub', weight: 0.01 },
          { subAccountId: 'a-sub', weight: 19.99 },
          { subAccountId: 'm-sub', weight: 9.97 },
        ],
      },
    ];
    const ccys = ['USD', 'EUR', 'GBP', 'CHF'];
    for (let t = 0; t < 119; t++) {
      let remShares = 120;
      const ops = [
        { type: 'DEPOSIT', currency: 'USD', amount: [19.99, 2.675, 3585.5, 1000000.25][t % 4] },
        { type: 'DEPOSIT', currency: 'EUR', amount: [100.05, 49.99, 2500.75][t % 3] },
      ];
      for (let s = 0; s < 7; s++) {
        const r = rng();
        if (r < 0.3) {
          ops.push({ type: 'DEPOSIT', currency: ccys[Math.floor(rng() * 4)], amount: [19.99, 2.675, 50.35][s % 3] });
        } else if (r < 0.72) {
          const c1 = ccys[Math.floor(rng() * 4)];
          const c2 = ccys[(ccys.indexOf(c1) + 1 + Math.floor(rng() * 3)) % 4];
          const den = [3, 7, 11, 13][s % 4];
          ops.push({ type: 'SWAP_FRACTION', fromCcy: c1, toCcy: c2, num: 1 + (s % den), den, spreadBps: [0, 15, 33, 125][s % 4] });
        } else if (remShares > 20) {
          const take = 10 + (s % 15);
          remShares -= take;
          ops.push({ type: 'REDEEM', redeemShares: take, exitFeePct: [0, 2.675, 7.35][s % 3] });
        }
      }
      ops.push({ type: 'REDEEM', redeemShares: Math.max(1, Math.floor(remShares / 2)), exitFeePct: [1.25, 2.675, 12.5][t % 3] });
      vecs.push({
        fxToUsd: { USD: 1, EUR: 1.08375, GBP: 1.2735, CHF: 1.1375 },
        initialShares: 120,
        ops,
        subAccounts: [
          { subAccountId: 'sub-z', weight: [0.1, 0.01, 1][t % 3] },
          { subAccountId: 'sub-a', weight: [0.2, 19.99, 3][t % 3] },
          { subAccountId: 'sub-b', weight: [0.3, 9.97, 3][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 8. payroll-retroactive-midcycle-proration
// ============================================================================
const TASK_8 = {
  id: 'payroll-retroactive-midcycle-proration',
  spec: `Implement \`function solve(input)\` for a mid-cycle retroactive salary proration, overtime, and project-code employer-cost allocator.

Input:
\`{ segments: Array<{ spanMs: number, annualSalaryUsd: number, fteRatio: number, overtimeHours: number, overtimeMultiplier: number }>, withholdingTaxPct: number, employerMatchPct: number, projects: Array<{ projectCode: string, effortWeight: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values. \`YEAR_MS = 365 * 86,400,000 = 31,536,000,000\`; standard annual hours = \`2080\`.

Rules:
1. For each segment:
   - Unrounded prorated base pay = \`annualSalaryUsd * fteRatio * (spanMs / YEAR_MS)\`.
   - Unrounded overtime pay = \`(annualSalaryUsd / 2080) * overtimeHours * overtimeMultiplier\`.
2. Sum unrounded \`(basePay + overtimePay)\` across all \`segments\` to obtain total unrounded earnings \`G\`, then settle:
   - \`grossPayUsd\`: round \`G\` to 2 decimal places (**round-half-to-even**).
   - \`withholdingTaxUsd\`: multiply settled 2-decimal \`grossPayUsd\` by \`withholdingTaxPct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`netTakeHomeUsd = grossPayUsd - withholdingTaxUsd\`.
   - \`employerMatchUsd\`: multiply settled 2-decimal \`grossPayUsd\` by \`employerMatchPct / 100\`, rounded to 2 decimal places (**round-half-to-even**).
   - \`totalEmployerCostUsd = grossPayUsd + employerMatchUsd\`.
3. Apportion \`totalEmployerCostUsd\` across \`projects\` proportionally to \`effortWeight\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`projectCode\`), preserving \`projects\` input order.

Return \`{ grossPayUsd: "D.CC", withholdingTaxUsd: "D.CC", netTakeHomeUsd: "D.CC", employerMatchUsd: "D.CC", totalEmployerCostUsd: "D.CC", projectCosts: Array<{ projectCode: string, costUsd: "D.CC" }> }\`.`,
  oracle(input) {
    const YEAR_MS = makeRat(31536000000n, 1n);
    const HOURS_YR = makeRat(2080n, 1n);
    let G = ZERO;
    for (const seg of input.segments) {
      const sal = parseToRat(seg.annualSalaryUsd);
      const base = ratMul(ratMul(sal, parseToRat(seg.fteRatio)), ratDiv(parseToRat(seg.spanMs), YEAR_MS));
      const ot = ratMul(ratMul(ratDiv(sal, HOURS_YR), parseToRat(seg.overtimeHours)), parseToRat(seg.overtimeMultiplier));
      G = ratAdd(G, ratAdd(base, ot));
    }
    const grossCents = roundRatToCents(G, 'half-even');
    const taxCents = roundRatToCents(
      ratMul(centsToRat(grossCents), ratDiv(parseToRat(input.withholdingTaxPct), HUNDRED)),
      'half-up',
    );
    const netCents = grossCents - taxCents;
    const matchCents = roundRatToCents(
      ratMul(centsToRat(grossCents), ratDiv(parseToRat(input.employerMatchPct), HUNDRED)),
      'half-even',
    );
    const empCostCents = grossCents + matchCents;
    const split = hamiltonSplitCents(
      empCostCents,
      input.projects.map((p) => ({ id: p.projectCode, weight: parseToRat(p.effortWeight) })),
    );
    return {
      grossPayUsd: fmtCents(grossCents),
      withholdingTaxUsd: fmtCents(taxCents),
      netTakeHomeUsd: fmtCents(netCents),
      employerMatchUsd: fmtCents(matchCents),
      totalEmployerCostUsd: fmtCents(empCostCents),
      projectCosts: split.map((s) => ({ projectCode: s.id, costUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let g = 0;
    for (const seg of input.segments) {
      g += seg.annualSalaryUsd * seg.fteRatio * (seg.spanMs / 31536000000) + (seg.annualSalaryUsd / 2080) * seg.overtimeHours * seg.overtimeMultiplier;
    }
    const gc = Math.round(g * 100);
    const tc = Math.round((gc / 100) * (input.withholdingTaxPct / 100) * 100);
    const mc = Math.round((gc / 100) * (input.employerMatchPct / 100) * 100);
    const ec = gc + mc;
    const split = floatHamilton(ec, input.projects.map((p) => ({ id: p.projectCode, weight: p.effortWeight })));
    return {
      grossPayUsd: fmtFloatCents(gc),
      withholdingTaxUsd: fmtFloatCents(tc),
      netTakeHomeUsd: fmtFloatCents(gc - tc),
      employerMatchUsd: fmtFloatCents(mc),
      totalEmployerCostUsd: fmtFloatCents(ec),
      projectCosts: split.map((s) => ({ projectCode: s.id, costUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910008);
    const vecs = [
      {
        segments: [
          { spanMs: 31536000000, annualSalaryUsd: 2.675, fteRatio: 1, overtimeHours: 0, overtimeMultiplier: 1.5 },
          { spanMs: 31536000000, annualSalaryUsd: 57.32, fteRatio: 1, overtimeHours: 0, overtimeMultiplier: 1.5 },
        ],
        withholdingTaxPct: 12.5,
        employerMatchPct: 0,
        projects: [
          { projectCode: 'z-rnd', effortWeight: 0.01 },
          { projectCode: 'a-core', effortWeight: 19.99 },
          { projectCode: 'm-ops', effortWeight: 9.97 },
        ],
      },
    ];
    for (let t = 0; t < 119; t++) {
      const segments = [];
      for (let i = 0; i < 2 + (t % 4); i++) {
        segments.push({
          spanMs: 1 + Math.floor(rng() * 1209600000),
          annualSalaryUsd: [95000.5, 135855.25, 267500.75, 199900][Math.floor(rng() * 4)],
          fteRatio: [1, 0.8, 0.625, 0.75][Math.floor(rng() * 4)],
          overtimeHours: [0, 1.5, 2.675, 7.35][Math.floor(rng() * 4)],
          overtimeMultiplier: [1.5, 1.75, 2][Math.floor(rng() * 3)],
        });
      }
      vecs.push({
        segments,
        withholdingTaxPct: [18.5, 22.675, 27.35, 31.125][t % 4],
        employerMatchPct: [3.5, 4.25, 6.125][t % 3],
        projects: [
          { projectCode: 'prj-z', effortWeight: [0.1, 0.01, 15][t % 3] },
          { projectCode: 'prj-a', effortWeight: [0.2, 19.99, 55][t % 3] },
          { projectCode: 'prj-b', effortWeight: [0.3, 9.97, 30][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 9. carbon-credit-vintage-retirement-pool
// ============================================================================
const TASK_9 = {
  id: 'carbon-credit-vintage-retirement-pool',
  spec: `Implement \`function solve(input)\` for a ton-kilometer Scope-3 emissions carbon-offset retirement and business-unit billing allocator.

Input:
\`{ shipments: Array<{ massKg: number, distanceKm: number, gramsCo2PerTonKm: number, forcingFactor: number }>, permanenceBufferPct: number, creditPricePerTonUsd: number, registryFeePct: number, businessUnits: Array<{ unitId: string, activityWeight: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values (\`1 metric ton = 1,000 kg = 1,000,000 grams\`).

Rules:
1. For each shipment:
   - Unrounded metric tons of CO2e = \`(massKg / 1000) * distanceKm * (gramsCo2PerTonKm / 1000000) * forcingFactor\`.
2. Sum unrounded metric tons of CO2e across all \`shipments\` to obtain \`T\`, apply unrounded permanence buffer and price:
   \`unroundedOffsetCost = T * (1 + permanenceBufferPct / 100) * creditPricePerTonUsd\`, then settle:
   - \`offsetPrincipalUsd\`: round \`unroundedOffsetCost\` to 2 decimal places (**round-half-to-even**).
   - \`registryFeeUsd\`: multiply settled 2-decimal \`offsetPrincipalUsd\` by \`registryFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`totalRetirementUsd = offsetPrincipalUsd + registryFeeUsd\`.
3. Apportion \`totalRetirementUsd\` across \`businessUnits\` proportionally to \`activityWeight\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`unitId\`), preserving \`businessUnits\` input order.

Return \`{ offsetPrincipalUsd: "D.CC", registryFeeUsd: "D.CC", totalRetirementUsd: "D.CC", charges: Array<{ unitId: string, chargeUsd: "D.CC" }> }\`.`,
  oracle(input) {
    const THOUSAND = makeRat(1000n, 1n);
    const MILLION = makeRat(1000000n, 1n);
    let T = ZERO;
    for (const sh of input.shipments) {
      const tonsCargo = ratDiv(parseToRat(sh.massKg), THOUSAND);
      const dist = parseToRat(sh.distanceKm);
      const ef = ratDiv(parseToRat(sh.gramsCo2PerTonKm), MILLION);
      const ff = parseToRat(sh.forcingFactor);
      T = ratAdd(T, ratMul(ratMul(ratMul(tonsCargo, dist), ef), ff));
    }
    const buf = ratAdd(ONE, ratDiv(parseToRat(input.permanenceBufferPct), HUNDRED));
    const cost = ratMul(ratMul(T, buf), parseToRat(input.creditPricePerTonUsd));
    const offCents = roundRatToCents(cost, 'half-even');
    const feeCents = roundRatToCents(
      ratMul(centsToRat(offCents), ratDiv(parseToRat(input.registryFeePct), HUNDRED)),
      'half-up',
    );
    const totalCents = offCents + feeCents;
    const split = hamiltonSplitCents(
      totalCents,
      input.businessUnits.map((b) => ({ id: b.unitId, weight: parseToRat(b.activityWeight) })),
    );
    return {
      offsetPrincipalUsd: fmtCents(offCents),
      registryFeeUsd: fmtCents(feeCents),
      totalRetirementUsd: fmtCents(totalCents),
      charges: split.map((s) => ({ unitId: s.id, chargeUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    let t = 0;
    for (const sh of input.shipments) {
      t += (sh.massKg / 1000) * sh.distanceKm * (sh.gramsCo2PerTonKm / 1000000) * sh.forcingFactor;
    }
    const oc = Math.round(t * (1 + input.permanenceBufferPct / 100) * input.creditPricePerTonUsd * 100);
    const fc = Math.round((oc / 100) * (input.registryFeePct / 100) * 100);
    const tc = oc + fc;
    const split = floatHamilton(tc, input.businessUnits.map((b) => ({ id: b.unitId, weight: b.activityWeight })));
    return {
      offsetPrincipalUsd: fmtFloatCents(oc),
      registryFeeUsd: fmtFloatCents(fc),
      totalRetirementUsd: fmtFloatCents(tc),
      charges: split.map((s) => ({ unitId: s.id, chargeUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910009);
    const vecs = [
      {
        shipments: [
          { massKg: 1000, distanceKm: 1000, gramsCo2PerTonKm: 1000, forcingFactor: 1 },
        ],
        permanenceBufferPct: 0,
        creditPricePerTonUsd: 2.675,
        registryFeePct: 0,
        businessUnits: [
          { unitId: 'bu-z', activityWeight: 0.1 },
          { unitId: 'bu-a', activityWeight: 0.2 },
          { unitId: 'bu-b', activityWeight: 0.3 },
        ],
      },
      {
        shipments: [
          { massKg: 1000, distanceKm: 1000, gramsCo2PerTonKm: 1000, forcingFactor: 1 },
        ],
        permanenceBufferPct: 0,
        creditPricePerTonUsd: 60,
        registryFeePct: 0,
        businessUnits: [
          { unitId: 'z-bu', activityWeight: 0.01 },
          { unitId: 'a-bu', activityWeight: 19.99 },
          { unitId: 'm-bu', activityWeight: 9.97 },
        ],
      },
    ];
    for (let t = 0; t < 118; t++) {
      const shipments = [];
      for (let i = 0; i < 3 + (t % 5); i++) {
        shipments.push({
          massKg: [450.5, 2675, 19990, 850000][Math.floor(rng() * 4)],
          distanceKm: [125.75, 840.5, 6235.25, 11400][Math.floor(rng() * 4)],
          gramsCo2PerTonKm: [62.5, 115.35, 585.5, 920][Math.floor(rng() * 4)],
          forcingFactor: [1, 1.9, 1.275, 1.05][Math.floor(rng() * 4)],
        });
      }
      vecs.push({
        shipments,
        permanenceBufferPct: [0, 7.35, 12.5, 15.5][t % 4],
        creditPricePerTonUsd: [19.99, 2.675, 35.855, 48.95][t % 4],
        registryFeePct: [0, 1.25, 2.675, 5.5][(t + 2) % 4],
        businessUnits: [
          { unitId: 'bu-c', activityWeight: [0.1, 0.01, 12.5][t % 3] },
          { unitId: 'bu-a', activityWeight: [0.2, 19.99, 55.5][t % 3] },
          { unitId: 'bu-b', activityWeight: [0.3, 9.97, 32][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

// ============================================================================
// 10. venture-waterfall-carried-interest-clawback
// ============================================================================
const TASK_10 = {
  id: 'venture-waterfall-carried-interest-clawback',
  spec: `Implement \`function solve(input)\` for a private-equity European whole-fund distribution waterfall with ACT/365 preferred-return hurdle and GP carried interest.

Input:
\`{ grossExitUsd: number, advisoryFeePct: number, hurdleAprPct: number, holdingDays: number, gpCarryPct: number, lps: Array<{ lpId: string, contributedUsd: number }> }\`
All numeric inputs are JSON \`Number\`s interpreted at their exact written decimal values (\`holdingDays >= 0\`).

Rules:
1. Total contributed LP capital \`C = sum(lps[i].contributedUsd)\` (unrounded exact sum).
2. Exit proceeds after advisory fee:
   - \`settledExitUsd\`: round \`grossExitUsd\` to 2 decimal places (**round-half-to-even**).
   - \`advisoryFeeUsd\`: multiply settled 2-decimal \`settledExitUsd\` by \`advisoryFeePct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`netDistributableUsd = settledExitUsd - advisoryFeeUsd\`.
3. Tier 1 — LP Capital + Preferred Return Hurdle:
   - Unrounded target LP capital plus simple ACT/365 hurdle = \`C * (1 + (hurdleAprPct / 100) * (holdingDays / 365))\`.
   - Settle \`hurdleTargetUsd\` by rounding that unrounded target to 2 decimal places (**round-half-to-even**).
   - \`tier1LpUsd = min(netDistributableUsd, hurdleTargetUsd)\`.
4. Tier 2 — Residual Profit Carry Split:
   - \`residualUsd = netDistributableUsd - tier1LpUsd\`.
   - \`gpCarryUsd\`: multiply settled 2-decimal \`residualUsd\` by \`gpCarryPct / 100\`, rounded to 2 decimal places (**round-half-away-from-zero**).
   - \`tier2LpUsd = residualUsd - gpCarryUsd\`.
   - \`totalLpPoolUsd = tier1LpUsd + tier2LpUsd\` (so \`totalLpPoolUsd + gpCarryUsd === netDistributableUsd\`).
5. Apportion \`totalLpPoolUsd\` across \`lps\` proportionally to \`contributedUsd\` conserving exact cents (floor cents first, then \`+1\` cent to largest exact fractional cent remainders, breaking ties by lexicographically smallest \`lpId\`), preserving \`lps\` input order.

Return \`{ netDistributableUsd: "D.CC", hurdleTargetUsd: "D.CC", gpCarryUsd: "D.CC", totalLpPoolUsd: "D.CC", lpDistributions: Array<{ lpId: string, payoutUsd: "D.CC" }> }\`.`,
  oracle(input) {
    let C = ZERO;
    const lpWeights = input.lps.map((lp) => {
      const w = parseToRat(lp.contributedUsd);
      C = ratAdd(C, w);
      return { id: lp.lpId, weight: w };
    });
    const exitCents = roundRatToCents(parseToRat(input.grossExitUsd), 'half-even');
    const feeCents = roundRatToCents(
      ratMul(centsToRat(exitCents), ratDiv(parseToRat(input.advisoryFeePct), HUNDRED)),
      'half-up',
    );
    const netDistCents = exitCents - feeCents;

    const hurdleMult = ratAdd(
      ONE,
      ratMul(ratDiv(parseToRat(input.hurdleAprPct), HUNDRED), makeRat(BigInt(input.holdingDays), 365n)),
    );
    const hurdleCents = roundRatToCents(ratMul(C, hurdleMult), 'half-even');
    const tier1Cents = netDistCents < hurdleCents ? netDistCents : hurdleCents;
    const residualCents = netDistCents - tier1Cents;
    const gpCents = roundRatToCents(
      ratMul(centsToRat(residualCents), ratDiv(parseToRat(input.gpCarryPct), HUNDRED)),
      'half-up',
    );
    const totalLpCents = tier1Cents + (residualCents - gpCents);
    const split = hamiltonSplitCents(totalLpCents, lpWeights);
    return {
      netDistributableUsd: fmtCents(netDistCents),
      hurdleTargetUsd: fmtCents(hurdleCents),
      gpCarryUsd: fmtCents(gpCents),
      totalLpPoolUsd: fmtCents(totalLpCents),
      lpDistributions: split.map((s) => ({ lpId: s.id, payoutUsd: fmtCents(s.cents) })),
    };
  },
  naiveFloatStub(input) {
    const C = input.lps.reduce((s, l) => s + l.contributedUsd, 0);
    const ec = Math.round(input.grossExitUsd * 100);
    const fc = Math.round((ec / 100) * (input.advisoryFeePct / 100) * 100);
    const nd = ec - fc;
    const hc = Math.round(C * (1 + (input.hurdleAprPct / 100) * (input.holdingDays / 365)) * 100);
    const t1 = Math.min(nd, hc);
    const res = nd - t1;
    const gp = Math.round((res / 100) * (input.gpCarryPct / 100) * 100);
    const lp = t1 + (res - gp);
    const split = floatHamilton(lp, input.lps.map((l) => ({ id: l.lpId, weight: l.contributedUsd })));
    return {
      netDistributableUsd: fmtFloatCents(nd),
      hurdleTargetUsd: fmtFloatCents(hc),
      gpCarryUsd: fmtFloatCents(gp),
      totalLpPoolUsd: fmtFloatCents(lp),
      lpDistributions: split.map((s) => ({ lpId: s.id, payoutUsd: fmtFloatCents(s.cents) })),
    };
  },
  buildVectors() {
    const rng = mulberry32(910010);
    const vecs = [
      {
        grossExitUsd: 60,
        advisoryFeePct: 0,
        hurdleAprPct: 8,
        holdingDays: 365,
        gpCarryPct: 20,
        lps: [
          { lpId: 'z-lp', contributedUsd: 0.01 },
          { lpId: 'a-lp', contributedUsd: 19.99 },
          { lpId: 'm-lp', contributedUsd: 9.97 },
        ],
      },
      {
        grossExitUsd: 2.675,
        advisoryFeePct: 0,
        hurdleAprPct: 0,
        holdingDays: 0,
        gpCarryPct: 0,
        lps: [
          { lpId: 'lp-2', contributedUsd: 0.1 },
          { lpId: 'lp-1', contributedUsd: 0.2 },
          { lpId: 'lp-3', contributedUsd: 0.3 },
        ],
      },
    ];
    for (let t = 0; t < 118; t++) {
      vecs.push({
        grossExitUsd: [19999.99, 358550.55, 250000000.75, 2675.5][t % 4],
        advisoryFeePct: [0, 1.25, 2.675][t % 3],
        hurdleAprPct: [6.5, 7.35, 8, 8.875][t % 4],
        holdingDays: 30 + Math.floor(rng() * 1825),
        gpCarryPct: [15, 20, 22.5][t % 3],
        lps: [
          { lpId: 'lp-z', contributedUsd: [1000.05, 0.01, 25000000.25][t % 3] },
          { lpId: 'lp-a', contributedUsd: [35855.25, 19.99, 75000000.5][t % 3] },
          { lpId: 'lp-b', contributedUsd: [19990.99, 9.97, 50000000.75][t % 3] },
        ],
      });
    }
    return vecs;
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
