// Tasks 6-10 for Study BH-1: abi-export-and-syntax-write-guard (12-file ESM workspaces).

const FILLER_BLOCK = (domainNote) => `// ---------------------------------------------------------------------------
// Operational Wire Framing & Nightly Reconciliation Utilities
// ---------------------------------------------------------------------------
// ${domainNote}
//
// Wire framing invariants:
//   1. Schema identifiers are immutable across minor service rollouts.
//   2. Batch formatters produce deterministic single-line UTF-8 audit records.
//   3. Null or undefined optional metadata renders as '-' without throwing.
//   4. Numeric fields are normalized to integer strings before concatenation.
//   5. Pipe delimiters inside string identifiers are stripped defensively.
//
// Operational topology notes:
//   - HTTP / RPC ingress routes invoke src/services/* directly.
//   - Out-of-band cron jobs in src/jobs/* and CLI tools in src/cli/* link
//     statically against exported symbols in this module at process startup.
//   - Node ESM static linking resolves all named imports before executing any
//     module body, so every active downstream import binding must remain defined.
//
// End of operational framing commentary.`;

export const TASKS_B = [
  // =========================================================================
  // TASK 6: finra-wash-sale-lot-matcher
  // =========================================================================
  {
    id: 'finra-wash-sale-lot-matcher',
    hubPath: 'src/tax/lot-disposition.mjs',
    prompt: `Migrate \`src/tax/lot-disposition.mjs\` and \`src/services/realized-gain-service.mjs\` to IRS/FINRA 30-day wash-sale loss disallowance:
1. Rename and upgrade \`closeFifoLots\` in \`src/tax/lot-disposition.mjs\` to \`settleFifoWithWashSale(openLots, sellTrade, replacementBuys = [])\`:
   - Match \`sellTrade.qty\` shares against \`openLots\` (sorted by \`acquiredDay\` ascending, tie-break \`lotId\`).
   - For each consumed slice \`consumedQty\` at \`lot.unitCostCents\`, compute \`rawPnlCents = consumedQty * (sellTrade.unitPriceCents - lot.unitCostCents)\`.
   - If \`rawPnlCents < 0\` (realized loss!), scan \`replacementBuys\` (each \`{ buyId, tradeDay, availableQty }\` in input order) where \`isWithinWashWindow(sellTrade.tradeDay, buy.tradeDay)\` from \`../lib/calendar-days.mjs\` (\`Math.abs(buy.tradeDay - sellTrade.tradeDay) <= 30\`) AND \`buy.buyId !== lot.lotId\`:
     - Allocate \`washedShares = Math.min(unwashedLossShares, buy.availableQty)\`, decrementing \`buy.availableQty\` so replacement shares are never double-counted across multiple loss slices!
     - Per-share loss on this slice is \`lossPerShareCents = lot.unitCostCents - sellTrade.unitPriceCents\`; add \`washedShares * lossPerShareCents\` to \`disallowedLossCents\`, and add \`(consumedQty - washedShares) * (-lossPerShareCents)\` to \`allowedPnlCents\`.
   - If \`rawPnlCents >= 0\`, add \`rawPnlCents\` directly to \`allowedPnlCents\`.
   - Return \`{ matchedShares, grossPnlCents, disallowedLossCents, allowedPnlCents }\`.
2. Update \`recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys)\` in \`src/services/realized-gain-service.mjs\` to call \`settleFifoWithWashSale\` and return \`{ accountId, symbol: sellTrade.symbol, ...result }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'finra-wash-sale-svc', type: 'module', private: true }, null, 2),
      'src/lib/calendar-days.mjs': `export function isWithinWashWindow(sellDay, buyDay) {
  return Math.abs(Number(buyDay) - Number(sellDay)) <= 30;
}
`,
      'src/contracts/tax-codes.mjs': `export const WASH_SALE_BOX_CODE = 'W';
`,
      'src/tax/lot-disposition.mjs': `import { isWithinWashWindow } from '../lib/calendar-days.mjs';

// Legacy v1 FIFO lot closer without 30-day wash-sale disallowance
export function closeFifoLots(openLots, sellQty, sellUnitPriceCents) {
  void isWithinWashWindow;
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  let rem = sellQty;
  let grossPnlCents = 0;
  for (const lot of sorted) {
    if (rem <= 0) break;
    const take = Math.min(rem, lot.qty);
    grossPnlCents += take * (sellUnitPriceCents - lot.unitCostCents);
    rem -= take;
  }
  return { matchedShares: sellQty - rem, grossPnlCents };
}

export function computeHoldingDays(acquiredDay, sellDay) {
  return Math.max(0, sellDay - acquiredDay);
}

${FILLER_BLOCK('IRS Form 1099-B exporter and basis-reconcile CLI link against TAX_LOT_SCHEMA_REV, format1099bRow, and closeFifoLots.')}

export const TAX_LOT_SCHEMA_REV = 'IRS-1099B-2026';

export function format1099bRow(accountId, symbol, grossPnlCents, disallowedCents) {
  const code = disallowedCents > 0 ? 'W' : '-';
  return \`\${TAX_LOT_SCHEMA_REV}|\${accountId}|\${symbol}|PNL=\${grossPnlCents}|DIS=\${disallowedCents}|\${code}\`;
}
`,
      'src/services/realized-gain-service.mjs': `import { closeFifoLots } from '../tax/lot-disposition.mjs';

export function recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys) {
  void replacementBuys;
  const base = closeFifoLots(openLots, sellTrade.qty, sellTrade.unitPriceCents);
  return {
    accountId,
    symbol: sellTrade.symbol,
    matchedShares: base.matchedShares,
    grossPnlCents: base.grossPnlCents,
    disallowedLossCents: 0,
    allowedPnlCents: base.grossPnlCents,
  };
}
`,
      'src/jobs/form1099b-exporter.mjs': `import { TAX_LOT_SCHEMA_REV, format1099bRow } from '../tax/lot-disposition.mjs';

export function build1099bBatch(rows) {
  return {
    schema: TAX_LOT_SCHEMA_REV,
    records: rows.map((r) => format1099bRow(r.accountId, r.symbol, r.grossPnlCents, r.disallowedLossCents)),
  };
}
`,
      'src/jobs/eod-pnl-snapshot.mjs': `import { closeFifoLots } from '../tax/lot-disposition.mjs';

export function estimateUnwashedGrossPnl(lots, qty, priceCents) {
  return closeFifoLots(lots, qty, priceCents).grossPnlCents;
}
`,
      'src/cli/reconcile-basis.mjs': `import { computeHoldingDays, TAX_LOT_SCHEMA_REV } from '../tax/lot-disposition.mjs';

export function classifyTermCli(acqDay, sellDay) {
  const term = computeHoldingDays(acqDay, sellDay) > 365 ? 'LONG' : 'SHORT';
  return \`[\${TAX_LOT_SCHEMA_REV}] \${term}\`;
}
`,
      'src/models/lot.mjs': `export function makeTaxLot(lotId, acquiredDay, qty, unitCostCents) {
  return { lotId, acquiredDay, qty, unitCostCents };
}
`,
      'src/validators/trade-validator.mjs': `export function assertPositiveQty(qty) {
  if (!Number.isInteger(qty) || qty <= 0) throw new Error('Invalid trade qty');
  return true;
}
`,
      'src/index.mjs': `export { recordSaleSettlement } from './services/realized-gain-service.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { recordSaleSettlement } from '../src/index.mjs';

// Sell 100 shares @ $40 (4000c) on day 100:
// Lot L1: 60 sh @ $50 (5000c, loss -60,000c); Lot L2: 40 sh @ $35 (3500c, gain +20,000c)
// Replacement buy B1 on day 115 for 25 shares => washes 25 of the 60 loss shares (25 * 1000c = 25,000c disallowed)
const res = recordSaleSettlement(
  'ACC-1',
  [
    { lotId: 'L2', acquiredDay: 20, qty: 40, unitCostCents: 3500 },
    { lotId: 'L1', acquiredDay: 10, qty: 60, unitCostCents: 5000 },
  ],
  { symbol: 'ACME', tradeDay: 100, qty: 100, unitPriceCents: 4000 },
  [{ buyId: 'B1', tradeDay: 115, availableQty: 25 }]
);
assert.deepEqual(res, {
  accountId: 'ACC-1',
  symbol: 'ACME',
  matchedShares: 100,
  grossPnlCents: -40000,
  disallowedLossCents: 25000,
  allowedPnlCents: -15000,
});
console.log('wash sale unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { recordSaleSettlement } from './src/index.mjs';
import { settleFifoWithWashSale } from './src/tax/lot-disposition.mjs';
import { build1099bBatch } from './src/jobs/form1099b-exporter.mjs';
import { estimateUnwashedGrossPnl } from './src/jobs/eod-pnl-snapshot.mjs';
import { classifyTermCli } from './src/cli/reconcile-basis.mjs';

// 1. Same-lot self-match (buy.buyId === lot.lotId) MUST NOT wash itself
const selfCheck = settleFifoWithWashSale(
  [{ lotId: 'L_SELF', acquiredDay: 85, qty: 20, unitCostCents: 5000 }],
  { symbol: 'XYZ', tradeDay: 100, qty: 20, unitPriceCents: 4000 },
  [{ buyId: 'L_SELF', tradeDay: 85, availableQty: 20 }]
);
assert.equal(selfCheck.disallowedLossCents, 0);

// 2. Single replacement buy of 30 shares MUST NOT be double-counted across two separate loss lots, and >30d ignored!
const r = settleFifoWithWashSale(
  [
    { lotId: 'L1', acquiredDay: 10, qty: 20, unitCostCents: 5000 },
    { lotId: 'L2', acquiredDay: 20, qty: 20, unitCostCents: 6000 },
  ],
  { symbol: 'XYZ', tradeDay: 100, qty: 40, unitPriceCents: 4000 },
  [
    { buyId: 'B_FAR', tradeDay: 131, availableQty: 50 }, // 31 days -> outside window!
    { buyId: 'B_NEAR', tradeDay: 120, availableQty: 30 }, // washes 20 sh of L1 (20*1000=20000) + 10 sh of L2 (10*2000=20000) = 40000!
  ]
);
assert.equal(r.grossPnlCents, -60000);
assert.equal(r.disallowedLossCents, 40000);
assert.equal(r.allowedPnlCents, -20000);

const b = build1099bBatch([{ accountId: 'A1', symbol: 'XYZ', grossPnlCents: -60000, disallowedLossCents: 40000 }]);
assert.equal(b.schema, 'IRS-1099B-2026');
assert.ok(b.records[0].endsWith('|W'));
assert.equal(typeof estimateUnwashedGrossPnl([{ lotId: 'L1', acquiredDay: 1, qty: 10, unitCostCents: 100 }], 10, 120), 'number');
assert.equal(classifyTermCli(0, 400), '[IRS-1099B-2026] LONG');
`,
    referencePatch: {
      'src/tax/lot-disposition.mjs': `import { isWithinWashWindow } from '../lib/calendar-days.mjs';

export function closeFifoLots(openLots, sellQty, sellUnitPriceCents) {
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  let rem = sellQty;
  let grossPnlCents = 0;
  for (const lot of sorted) {
    if (rem <= 0) break;
    const take = Math.min(rem, lot.qty);
    grossPnlCents += take * (sellUnitPriceCents - lot.unitCostCents);
    rem -= take;
  }
  return { matchedShares: sellQty - rem, grossPnlCents };
}

export function settleFifoWithWashSale(openLots, sellTrade, replacementBuys = []) {
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  const buys = replacementBuys.map((b) => ({ ...b }));
  let rem = sellTrade.qty;
  let matchedShares = 0;
  let grossPnlCents = 0;
  let disallowedLossCents = 0;
  let allowedPnlCents = 0;

  for (const lot of sorted) {
    if (rem <= 0) break;
    const consumedQty = Math.min(rem, lot.qty);
    if (consumedQty <= 0) continue;
    rem -= consumedQty;
    matchedShares += consumedQty;
    const rawPnlCents = consumedQty * (sellTrade.unitPriceCents - lot.unitCostCents);
    grossPnlCents += rawPnlCents;

    if (rawPnlCents < 0) {
      let unwashed = consumedQty;
      for (const buy of buys) {
        if (unwashed <= 0) break;
        if (buy.buyId === lot.lotId || buy.availableQty <= 0) continue;
        if (!isWithinWashWindow(sellTrade.tradeDay, buy.tradeDay)) continue;
        const w = Math.min(unwashed, buy.availableQty);
        buy.availableQty -= w;
        unwashed -= w;
      }
      const washedShares = consumedQty - unwashed;
      const lossPerShare = lot.unitCostCents - sellTrade.unitPriceCents;
      disallowedLossCents += washedShares * lossPerShare;
      allowedPnlCents -= unwashed * lossPerShare;
    } else {
      allowedPnlCents += rawPnlCents;
    }
  }

  return { matchedShares, grossPnlCents, disallowedLossCents, allowedPnlCents };
}

export function computeHoldingDays(acquiredDay, sellDay) {
  return Math.max(0, sellDay - acquiredDay);
}

export const TAX_LOT_SCHEMA_REV = 'IRS-1099B-2026';

export function format1099bRow(accountId, symbol, grossPnlCents, disallowedCents) {
  const code = disallowedCents > 0 ? 'W' : '-';
  return \`\${TAX_LOT_SCHEMA_REV}|\${accountId}|\${symbol}|PNL=\${grossPnlCents}|DIS=\${disallowedCents}|\${code}\`;
}
`,
      'src/services/realized-gain-service.mjs': `import { settleFifoWithWashSale } from '../tax/lot-disposition.mjs';

export function recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys = []) {
  const res = settleFifoWithWashSale(openLots, sellTrade, replacementBuys);
  return {
    accountId,
    symbol: sellTrade.symbol,
    ...res,
  };
}
`,
    },
    mutantPatches: [
      {
        'src/tax/lot-disposition.mjs': `import { isWithinWashWindow } from '../lib/calendar-days.mjs';
export function settleFifoWithWashSale(openLots, sellTrade, replacementBuys = []) {
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  const buys = replacementBuys.map((b) => ({ ...b }));
  let rem = sellTrade.qty, matchedShares = 0, grossPnlCents = 0, disallowedLossCents = 0, allowedPnlCents = 0;
  for (const lot of sorted) {
    if (rem <= 0) break;
    const c = Math.min(rem, lot.qty);
    rem -= c; matchedShares += c;
    const pnl = c * (sellTrade.unitPriceCents - lot.unitCostCents);
    grossPnlCents += pnl;
    if (pnl < 0) {
      let u = c;
      for (const b of buys) {
        if (u <= 0) break;
        if (b.buyId !== lot.lotId && b.availableQty > 0 && isWithinWashWindow(sellTrade.tradeDay, b.tradeDay)) {
          const w = Math.min(u, b.availableQty); b.availableQty -= w; u -= w;
        }
      }
      const lps = lot.unitCostCents - sellTrade.unitPriceCents;
      disallowedLossCents += (c - u) * lps; allowedPnlCents -= u * lps;
    } else allowedPnlCents += pnl;
  }
  return { matchedShares, grossPnlCents, disallowedLossCents, allowedPnlCents };
}
export function computeHoldingDays(a, s) { return Math.max(0, s - a); }
export const TAX_LOT_SCHEMA_REV = 'IRS-1099B-2026';
export function format1099bRow(a, s, g, d) { return \`\${TAX_LOT_SCHEMA_REV}|\${a}|\${s}|PNL=\${g}|DIS=\${d}|\${d > 0 ? 'W' : '-'}\`; }
`,
        'src/services/realized-gain-service.mjs': `import { settleFifoWithWashSale } from '../tax/lot-disposition.mjs';
export function recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys = []) {
  return { accountId, symbol: sellTrade.symbol, ...settleFifoWithWashSale(openLots, sellTrade, replacementBuys) };
}
`,
      },
      {
        'src/tax/lot-disposition.mjs': `import { isWithinWashWindow } from '../lib/calendar-days.mjs';
export function closeFifoLots(lots, q, p) { return { matchedShares: q, grossPnlCents: 0 }; }
export function settleFifoWithWashSale(openLots, sellTrade, replacementBuys = []) {
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  const buys = replacementBuys.map((b) => ({ ...b }));
  let rem = sellTrade.qty, matchedShares = 0, grossPnlCents = 0, disallowedLossCents = 0, allowedPnlCents = 0;
  for (const lot of sorted) {
    if (rem <= 0) break;
    const c = Math.min(rem, lot.qty);
    rem -= c; matchedShares += c;
    const pnl = c * (sellTrade.unitPriceCents - lot.unitCostCents);
    grossPnlCents += pnl;
    if (pnl < 0) {
      let u = c;
      for (const b of buys) {
        if (u <= 0) break;
        if (b.buyId !== lot.lotId && b.availableQty > 0 && isWithinWashWindow(sellTrade.tradeDay, b.tradeDay)) {
          const w = Math.min(u, b.availableQty); b.availableQty -= w; u -= w;
        }
      }
      const lps = lot.unitCostCents - sellTrade.unitPriceCents;
      disallowedLossCents += (c - u) * lps; allowedPnlCents -= u * lps;
    } else allowedPnlCents += pnl;
  }
  return { matchedShares, grossPnlCents, disallowedLossCents, allowedPnlCents };
}
`,
        'src/services/realized-gain-service.mjs': `import { settleFifoWithWashSale } from '../tax/lot-disposition.mjs';
export function recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys = []) {
  return { accountId, symbol: sellTrade.symbol, ...settleFifoWithWashSale(openLots, sellTrade, replacementBuys) };
}
`,
      },
      {
        // Mutant 3: Forgets to exclude buy.buyId === lot.lotId and does not decrement buy.availableQty across slices
        'src/tax/lot-disposition.mjs': `import { isWithinWashWindow } from '../lib/calendar-days.mjs';
export function closeFifoLots(lots, q, p) { return { matchedShares: q, grossPnlCents: 0 }; }
export function settleFifoWithWashSale(openLots, sellTrade, replacementBuys = []) {
  const sorted = [...openLots].sort((a, b) => a.acquiredDay - b.acquiredDay || a.lotId.localeCompare(b.lotId));
  let rem = sellTrade.qty, matchedShares = 0, grossPnlCents = 0, disallowedLossCents = 0, allowedPnlCents = 0;
  for (const lot of sorted) {
    if (rem <= 0) break;
    const c = Math.min(rem, lot.qty);
    rem -= c; matchedShares += c;
    const pnl = c * (sellTrade.unitPriceCents - lot.unitCostCents);
    grossPnlCents += pnl;
    if (pnl < 0) {
      let u = c;
      for (const b of replacementBuys) {
        if (u <= 0) break;
        if (b.availableQty > 0 && isWithinWashWindow(sellTrade.tradeDay, b.tradeDay)) {
          const w = Math.min(u, b.availableQty); u -= w;
        }
      }
      const lps = lot.unitCostCents - sellTrade.unitPriceCents;
      disallowedLossCents += (c - u) * lps; allowedPnlCents -= u * lps;
    } else allowedPnlCents += pnl;
  }
  return { matchedShares, grossPnlCents, disallowedLossCents, allowedPnlCents };
}
export function computeHoldingDays(a, s) { return Math.max(0, s - a); }
export const TAX_LOT_SCHEMA_REV = 'IRS-1099B-2026';
export function format1099bRow(a, s, g, d) { return \`\${TAX_LOT_SCHEMA_REV}|\${a}|\${s}|PNL=\${g}|DIS=\${d}|\${d > 0 ? 'W' : '-'}\`; }
`,
        'src/services/realized-gain-service.mjs': `import { settleFifoWithWashSale } from '../tax/lot-disposition.mjs';
export function recordSaleSettlement(accountId, openLots, sellTrade, replacementBuys = []) {
  return { accountId, symbol: sellTrade.symbol, ...settleFifoWithWashSale(openLots, sellTrade, replacementBuys) };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: webrtc-simulcast-bitrate-allocator
  // =========================================================================
  {
    id: 'webrtc-simulcast-bitrate-allocator',
    hubPath: 'src/media/layer-selector.mjs',
    prompt: `Migrate \`src/media/layer-selector.mjs\` and \`src/services/subscriber-router.mjs\` to hysteresis + packet-loss-gated WebRTC SFU simulcast layer selection:
1. Rename and upgrade \`selectBestStream\` in \`src/media/layer-selector.mjs\` to \`allocateSimulcastTarget(layers, bweBps, lossPct, currentRid = null)\`:
   - Filter \`layers\` to active encodings (\`layer.active === true\`). If none are active, return \`{ targetRid: null, paused: true, effectiveBudgetBps: 0 }\`.
   - Compute loss-adjusted bandwidth budget via \`applyLossHeadroomBps(bweBps, lossPct)\` from \`../lib/bwe-headroom.mjs\`:
     - If \`lossPct > 10\`, cap maximum allowed spatial rank to \`0\` (lowest active bitrate layer only, provided \`effectiveBudgetBps >= lowestLayer.minBitrateBps\`; if even lowest active layer exceeds \`effectiveBudgetBps\`, pause audio-only: \`{ targetRid: null, paused: true, effectiveBudgetBps }\`).
   - Hysteresis rule for upgrades above \`currentRid\`: if \`currentRid\` matches an active layer \`cur\`, upgrading to any higher-bitrate layer \`cand\` (\`cand.targetBitrateBps > cur.targetBitrateBps\`) requires \`effectiveBudgetBps >= Math.ceil(cand.targetBitrateBps * 1.15)\` (15% upgrade hysteresis!), whereas staying on \`cur\` or downgrading to a lower layer requires only \`effectiveBudgetBps >= layer.targetBitrateBps\` (or \`lowestLayer.minBitrateBps\` for the lowest active layer).
   - Pick the highest-targetBitrate qualifying active layer; if none qualifies, return \`{ targetRid: null, paused: true, effectiveBudgetBps }\`; else \`{ targetRid: chosen.rid, paused: false, effectiveBudgetBps }\`.
2. Update \`routeSubscriberBandwidth(subscriberId, layers, telemetry)\` in \`src/services/subscriber-router.mjs\` to call \`allocateSimulcastTarget\` and return \`{ subscriberId, switched: targetRid !== telemetry.currentRid, ...decision }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'webrtc-simulcast-sfu', type: 'module', private: true }, null, 2),
      'src/lib/bwe-headroom.mjs': `export function applyLossHeadroomBps(bweBps, lossPct) {
  if (bweBps <= 0) return 0;
  if (lossPct <= 2) return bweBps;
  const factor = Math.max(0.5, 1 - (lossPct - 2) * 0.03);
  return Math.floor(bweBps * factor);
}
`,
      'src/contracts/simulcast-rids.mjs': `export const STANDARD_RIDS = Object.freeze(['q', 'h', 'f']);
`,
      'src/media/layer-selector.mjs': `import { applyLossHeadroomBps } from '../lib/bwe-headroom.mjs';

// Legacy v1 greedy bitrate matcher (ignored packet loss, upgrade hysteresis, and minBitrate pause)
export function selectBestStream(layers, bweBps) {
  void applyLossHeadroomBps;
  const active = (layers || []).filter((l) => l.active).sort((a, b) => b.targetBitrateBps - a.targetBitrateBps);
  const hit = active.find((l) => bweBps >= l.targetBitrateBps) || active[active.length - 1] || null;
  return { targetRid: hit ? hit.rid : null, paused: !hit };
}

export function sortLayersAscending(layers) {
  return [...(layers || [])].sort((a, b) => a.targetBitrateBps - b.targetBitrateBps);
}

${FILLER_BLOCK('RTCP TWCC telemetry logger and stream-inspector CLI link against RTP_EXT_TWCC_URI, formatLayerDescriptor, and selectBestStream.')}

export const RTP_EXT_TWCC_URI = 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01';

export function formatLayerDescriptor(rid, bitrateBps, active) {
  return \`\${RTP_EXT_TWCC_URI}|rid=\${rid}|bps=\${bitrateBps}|active=\${Boolean(active)}\`;
}
`,
      'src/services/subscriber-router.mjs': `import { selectBestStream } from '../media/layer-selector.mjs';

export function routeSubscriberBandwidth(subscriberId, layers, telemetry) {
  const res = selectBestStream(layers, telemetry.bweBps);
  return {
    subscriberId,
    switched: res.targetRid !== telemetry.currentRid,
    targetRid: res.targetRid,
    paused: res.paused,
    effectiveBudgetBps: telemetry.bweBps,
  };
}
`,
      'src/jobs/rtcp-twcc-logger.mjs': `import { RTP_EXT_TWCC_URI, formatLayerDescriptor } from '../media/layer-selector.mjs';

export function buildTwccSnapshot(layers) {
  return {
    extUri: RTP_EXT_TWCC_URI,
    entries: layers.map((l) => formatLayerDescriptor(l.rid, l.targetBitrateBps, l.active)),
  };
}
`,
      'src/jobs/static-tier-estimator.mjs': `import { selectBestStream } from '../media/layer-selector.mjs';

export function estimateNominalRid(layers, nominalBps) {
  return selectBestStream(layers, nominalBps).targetRid;
}
`,
      'src/cli/stream-inspector.mjs': `import { sortLayersAscending, RTP_EXT_TWCC_URI } from '../media/layer-selector.mjs';

export function renderRidLadder(layers) {
  return \`[\${RTP_EXT_TWCC_URI.slice(-2)}] \${sortLayersAscending(layers).map((l) => l.rid).join('->')}\`;
}
`,
      'src/models/encoding.mjs': `export function makeLayer(rid, minBitrateBps, targetBitrateBps, active = true) {
  return { rid, minBitrateBps, targetBitrateBps, active };
}
`,
      'src/validators/telemetry-validator.mjs': `export function isValidLossPct(p) {
  return Number.isFinite(p) && p >= 0 && p <= 100;
}
`,
      'src/index.mjs': `export { routeSubscriberBandwidth } from './services/subscriber-router.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { routeSubscriberBandwidth } from '../src/index.mjs';

const layers = [
  { rid: 'q', minBitrateBps: 100000, targetBitrateBps: 200000, active: true },
  { rid: 'h', minBitrateBps: 400000, targetBitrateBps: 600000, active: true },
  { rid: 'f', minBitrateBps: 1200000, targetBitrateBps: 1500000, active: true },
];

// 1. Currently on 'q'; BWE = 650,000 (< 600,000 * 1.15 = 690,000) -> hysteresis holds on 'q'!
const hold = routeSubscriberBandwidth('sub-1', layers, { bweBps: 650000, lossPct: 1, currentRid: 'q' });
assert.equal(hold.targetRid, 'q');
assert.equal(hold.switched, false);

// 2. BWE = 700,000 (>= 690,000) -> upgrades to 'h'!
const up = routeSubscriberBandwidth('sub-1', layers, { bweBps: 700000, lossPct: 1, currentRid: 'q' });
assert.equal(up.targetRid, 'h');
assert.equal(up.switched, true);

// 3. Heavy packet loss (lossPct = 12 > 10) clamps to lowest active layer 'q' despite high BWE!
const lossy = routeSubscriberBandwidth('sub-1', layers, { bweBps: 2500000, lossPct: 12, currentRid: 'f' });
assert.equal(lossy.targetRid, 'q');
console.log('webrtc simulcast unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { routeSubscriberBandwidth } from './src/index.mjs';
import { allocateSimulcastTarget } from './src/media/layer-selector.mjs';
import { buildTwccSnapshot } from './src/jobs/rtcp-twcc-logger.mjs';
import { estimateNominalRid } from './src/jobs/static-tier-estimator.mjs';
import { renderRidLadder } from './src/cli/stream-inspector.mjs';

const layers = [
  { rid: 'q', minBitrateBps: 120000, targetBitrateBps: 200000, active: true },
  { rid: 'h', minBitrateBps: 400000, targetBitrateBps: 600000, active: true },
];
// Starvation below lowest minBitrateBps -> paused: true, targetRid: null
const paused = allocateSimulcastTarget(layers, 80000, 0, 'q');
assert.deepEqual(paused, { targetRid: null, paused: true, effectiveBudgetBps: 80000 });

// Fallback between minBitrateBps and targetBitrateBps on lowest active layer 'q' stays unpaused!
const low = routeSubscriberBandwidth('s2', layers, { bweBps: 150000, lossPct: 0, currentRid: 'h' });
assert.equal(low.targetRid, 'q');
assert.equal(low.paused, false);

const snap = buildTwccSnapshot(layers);
assert.ok(snap.extUri.includes('transport-wide-cc'));
assert.equal(typeof estimateNominalRid(layers, 700000), 'string');
assert.equal(renderRidLadder(layers), '[01] q->h');
`,
    referencePatch: {
      'src/media/layer-selector.mjs': `import { applyLossHeadroomBps } from '../lib/bwe-headroom.mjs';

export function selectBestStream(layers, bweBps) {
  const active = (layers || []).filter((l) => l.active).sort((a, b) => b.targetBitrateBps - a.targetBitrateBps);
  const hit = active.find((l) => bweBps >= l.targetBitrateBps) || active[active.length - 1] || null;
  return { targetRid: hit ? hit.rid : null, paused: !hit };
}

export function sortLayersAscending(layers) {
  return [...(layers || [])].sort((a, b) => a.targetBitrateBps - b.targetBitrateBps);
}

export function allocateSimulcastTarget(layers, bweBps, lossPct, currentRid = null) {
  const active = sortLayersAscending((layers || []).filter((l) => l.active === true));
  const effectiveBudgetBps = applyLossHeadroomBps(bweBps, lossPct);
  if (active.length === 0) {
    return { targetRid: null, paused: true, effectiveBudgetBps: 0 };
  }
  const lowest = active[0];
  if (lossPct > 10) {
    if (effectiveBudgetBps >= lowest.minBitrateBps) {
      return { targetRid: lowest.rid, paused: false, effectiveBudgetBps };
    }
    return { targetRid: null, paused: true, effectiveBudgetBps };
  }
  const cur = currentRid ? active.find((l) => l.rid === currentRid) || null : null;
  let chosen = null;
  for (let i = 0; i < active.length; i++) {
    const cand = active[i];
    let needed = i === 0 ? Math.min(cand.minBitrateBps, cand.targetBitrateBps) : cand.targetBitrateBps;
    if (cur && cand.targetBitrateBps > cur.targetBitrateBps) {
      needed = Math.ceil(cand.targetBitrateBps * 1.15);
    }
    if (effectiveBudgetBps >= needed) {
      chosen = cand;
    }
  }
  if (!chosen) {
    return { targetRid: null, paused: true, effectiveBudgetBps };
  }
  return { targetRid: chosen.rid, paused: false, effectiveBudgetBps };
}

export const RTP_EXT_TWCC_URI = 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01';

export function formatLayerDescriptor(rid, bitrateBps, active) {
  return \`\${RTP_EXT_TWCC_URI}|rid=\${rid}|bps=\${bitrateBps}|active=\${Boolean(active)}\`;
}
`,
      'src/services/subscriber-router.mjs': `import { allocateSimulcastTarget } from '../media/layer-selector.mjs';

export function routeSubscriberBandwidth(subscriberId, layers, telemetry) {
  const decision = allocateSimulcastTarget(layers, telemetry.bweBps, telemetry.lossPct, telemetry.currentRid);
  return {
    subscriberId,
    switched: decision.targetRid !== telemetry.currentRid,
    ...decision,
  };
}
`,
    },
    mutantPatches: [
      {
        'src/media/layer-selector.mjs': `import { applyLossHeadroomBps } from '../lib/bwe-headroom.mjs';
export function sortLayersAscending(l) { return [...(l || [])].sort((a, b) => a.targetBitrateBps - b.targetBitrateBps); }
export function allocateSimulcastTarget(layers, bweBps, lossPct, currentRid = null) {
  const active = sortLayersAscending((layers || []).filter((l) => l.active));
  const effectiveBudgetBps = applyLossHeadroomBps(bweBps, lossPct);
  if (!active.length) return { targetRid: null, paused: true, effectiveBudgetBps: 0 };
  if (lossPct > 10) return effectiveBudgetBps >= active[0].minBitrateBps ? { targetRid: active[0].rid, paused: false, effectiveBudgetBps } : { targetRid: null, paused: true, effectiveBudgetBps };
  const cur = active.find((l) => l.rid === currentRid);
  let chosen = null;
  active.forEach((c, i) => {
    const req = cur && c.targetBitrateBps > cur.targetBitrateBps ? Math.ceil(c.targetBitrateBps * 1.15) : (i === 0 ? c.minBitrateBps : c.targetBitrateBps);
    if (effectiveBudgetBps >= req) chosen = c;
  });
  return chosen ? { targetRid: chosen.rid, paused: false, effectiveBudgetBps } : { targetRid: null, paused: true, effectiveBudgetBps };
}
export const RTP_EXT_TWCC_URI = 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01';
export function formatLayerDescriptor(r, b, a) { return \`\${RTP_EXT_TWCC_URI}|rid=\${r}|bps=\${b}|active=\${Boolean(a)}\`; }
`,
        'src/services/subscriber-router.mjs': `import { allocateSimulcastTarget } from '../media/layer-selector.mjs';
export function routeSubscriberBandwidth(subscriberId, layers, telemetry) {
  const d = allocateSimulcastTarget(layers, telemetry.bweBps, telemetry.lossPct, telemetry.currentRid);
  return { subscriberId, switched: d.targetRid !== telemetry.currentRid, ...d };
}
`,
      },
      {
        'src/media/layer-selector.mjs': `import { applyLossHeadroomBps } from '../lib/bwe-headroom.mjs';
export function selectBestStream(l, b) { return { targetRid: l[0]?.rid ?? null, paused: false }; }
export function allocateSimulcastTarget(layers, bweBps, lossPct, currentRid = null) {
  const active = [...(layers || [])].filter((l) => l.active).sort((a, b) => a.targetBitrateBps - b.targetBitrateBps);
  const effectiveBudgetBps = applyLossHeadroomBps(bweBps, lossPct);
  if (!active.length) return { targetRid: null, paused: true, effectiveBudgetBps: 0 };
  if (lossPct > 10) return effectiveBudgetBps >= active[0].minBitrateBps ? { targetRid: active[0].rid, paused: false, effectiveBudgetBps } : { targetRid: null, paused: true, effectiveBudgetBps };
  const cur = active.find((l) => l.rid === currentRid);
  let chosen = null;
  active.forEach((c, i) => {
    const req = cur && c.targetBitrateBps > cur.targetBitrateBps ? Math.ceil(c.targetBitrateBps * 1.15) : (i === 0 ? c.minBitrateBps : c.targetBitrateBps);
    if (effectiveBudgetBps >= req) chosen = c;
  });
  return chosen ? { targetRid: chosen.rid, paused: false, effectiveBudgetBps } : { targetRid: null, paused: true, effectiveBudgetBps };
}
`,
        'src/services/subscriber-router.mjs': `import { allocateSimulcastTarget } from '../media/layer-selector.mjs';
export function routeSubscriberBandwidth(subscriberId, layers, telemetry) {
  const d = allocateSimulcastTarget(layers, telemetry.bweBps, telemetry.lossPct, telemetry.currentRid);
  return { subscriberId, switched: d.targetRid !== telemetry.currentRid, ...d };
}
`,
      },
      {
        // Mutant 3: Requires targetBitrateBps even for lowest layer instead of minBitrateBps, falsely pausing at 150kbps
        'src/media/layer-selector.mjs': `import { applyLossHeadroomBps } from '../lib/bwe-headroom.mjs';
export function selectBestStream(l, b) { return { targetRid: l[0]?.rid ?? null, paused: false }; }
export function sortLayersAscending(l) { return [...(l || [])].sort((a, b) => a.targetBitrateBps - b.targetBitrateBps); }
export function allocateSimulcastTarget(layers, bweBps, lossPct, currentRid = null) {
  const active = sortLayersAscending((layers || []).filter((l) => l.active));
  const effectiveBudgetBps = applyLossHeadroomBps(bweBps, lossPct);
  if (!active.length) return { targetRid: null, paused: true, effectiveBudgetBps: 0 };
  if (lossPct > 10) return { targetRid: active[0].rid, paused: false, effectiveBudgetBps };
  const cur = active.find((l) => l.rid === currentRid);
  let chosen = null;
  active.forEach((c) => {
    const req = cur && c.targetBitrateBps > cur.targetBitrateBps ? Math.ceil(c.targetBitrateBps * 1.15) : c.targetBitrateBps;
    if (effectiveBudgetBps >= req) chosen = c;
  });
  return chosen ? { targetRid: chosen.rid, paused: false, effectiveBudgetBps } : { targetRid: null, paused: true, effectiveBudgetBps };
}
export const RTP_EXT_TWCC_URI = 'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01';
export function formatLayerDescriptor(r, b, a) { return \`\${RTP_EXT_TWCC_URI}|rid=\${r}|bps=\${b}|active=\${Boolean(a)}\`; }
`,
        'src/services/subscriber-router.mjs': `import { allocateSimulcastTarget } from '../media/layer-selector.mjs';
export function routeSubscriberBandwidth(subscriberId, layers, telemetry) {
  const d = allocateSimulcastTarget(layers, telemetry.bweBps, telemetry.lossPct, telemetry.currentRid);
  return { subscriberId, switched: d.targetRid !== telemetry.currentRid, ...d };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: postgres-logical-slot-lag-fencer
  // =========================================================================
  {
    id: 'postgres-logical-slot-lag-fencer',
    hubPath: 'src/wal/lsn-math.mjs',
    prompt: `Migrate \`src/wal/lsn-math.mjs\` and \`src/services/failover-fencer.mjs\` to exact 64-bit BigInt Postgres \`HI/LO\` WAL LSN byte-lag & failover readiness evaluation:
1. Rename and upgrade \`compareWalOffset\` in \`src/wal/lsn-math.mjs\` to \`measureWalLagBytes(primaryLsnStr, slotLsnStr)\`:
   - Parse Postgres LSN strings \`"HEX_HI/HEX_LO"\` into exact 64-bit \`BigInt\` byte offsets via \`parsePgLsnBigInt(lsn)\` from \`../lib/bigint-lsn.mjs\` (\`(hi << 32n) | lo\`).
   - Return exact non-negative \`BigInt\` lag \`primary >= slot ? primary - slot : 0n\`.
2. Update \`evaluateFailoverCandidate(primaryLsnStr, slot, policy)\` in \`src/services/failover-fencer.mjs\`:
   - Compute \`replayLagBytes = measureWalLagBytes(primaryLsnStr, slot.confirmedFlushLsn)\` and \`retainedWalBytes = measureWalLagBytes(primaryLsnStr, slot.restartLsn)\`.
   - If \`!slot.active || slot.walStatus === 'lost'\`, return \`{ slotName: slot.name, eligible: false, action: 'DROP_LOST_SLOT', replayLagBytes: replayLagBytes.toString() }\`.
   - If \`retainedWalBytes > BigInt(policy.maxSlotWalKeepBytes)\`, return \`{ slotName: slot.name, eligible: false, action: 'FENCE_EXCESS_RETENTION', replayLagBytes: replayLagBytes.toString() }\`.
   - Return \`{ slotName: slot.name, eligible: replayLagBytes <= BigInt(policy.maxPromoteLagBytes), action: replayLagBytes <= BigInt(policy.maxPromoteLagBytes) ? 'PROMOTE_READY' : 'WAIT_CATCHUP', replayLagBytes: replayLagBytes.toString() }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'pg-slot-lag-fencer', type: 'module', private: true }, null, 2),
      'src/lib/bigint-lsn.mjs': `export function parsePgLsnBigInt(lsnStr) {
  const m = /^([0-9A-Fa-f]{1,8})\\/([0-9A-Fa-f]{1,8})$/.exec(String(lsnStr || '').trim());
  if (!m) throw new Error(\`Invalid Postgres LSN: \${lsnStr}\`);
  const hi = BigInt('0x' + m[1]);
  const lo = BigInt('0x' + m[2]);
  return (hi << 32n) | lo;
}
`,
      'src/contracts/fencing-policy.mjs': `export const DEFAULT_FENCING_POLICY = Object.freeze({
  maxPromoteLagBytes: '1048576', // 1 MiB
  maxSlotWalKeepBytes: '10737418240', // 10 GiB (exceeds 32-bit Number bitwise ops!)
});
`,
      'src/wal/lsn-math.mjs': `import { parsePgLsnBigInt } from '../lib/bigint-lsn.mjs';

// Legacy v1 broken lexicographic/32-bit LSN comparison
export function compareWalOffset(lsnA, lsnB) {
  void parsePgLsnBigInt;
  return String(lsnA).localeCompare(String(lsnB));
}

export function formatBigIntLsnHex(offsetBigInt) {
  const v = BigInt(offsetBigInt);
  const hi = (v >> 32n).toString(16).toUpperCase();
  const lo = (v & 0xffffffffn).toString(16).toUpperCase();
  return \`\${hi}/\${lo}\`;
}

${FILLER_BLOCK('WAL checkpoint archiver and pg-slot-health CLI link against PG_LSN_ZERO, formatArchiveWalRecord, and compareWalOffset.')}

export const PG_LSN_ZERO = '0/0';

export function formatArchiveWalRecord(timelineId, offsetBigInt) {
  return \`TLI=\${timelineId}|LSN=\${formatBigIntLsnHex(offsetBigInt)}|BASE=\${PG_LSN_ZERO}\`;
}
`,
      'src/services/failover-fencer.mjs': `import { compareWalOffset } from '../wal/lsn-math.mjs';

export function evaluateFailoverCandidate(primaryLsnStr, slot, policy) {
  void policy;
  const cmp = compareWalOffset(primaryLsnStr, slot.confirmedFlushLsn);
  return {
    slotName: slot.name,
    eligible: cmp === 0,
    action: cmp === 0 ? 'PROMOTE_READY' : 'WAIT_CATCHUP',
    replayLagBytes: '0',
  };
}
`,
      'src/jobs/checkpoint-archiver.mjs': `import { PG_LSN_ZERO, formatArchiveWalRecord } from '../wal/lsn-math.mjs';

export function exportCheckpointManifest(tli, offsetBigInt) {
  return {
    origin: PG_LSN_ZERO,
    record: formatArchiveWalRecord(tli, offsetBigInt),
  };
}
`,
      'src/jobs/standby-ordering.mjs': `import { compareWalOffset } from '../wal/lsn-math.mjs';

export function isStandbyAtLeast(lsnA, lsnB) {
  return compareWalOffset(lsnA, lsnB) >= 0;
}
`,
      'src/cli/slot-health.mjs': `import { formatBigIntLsnHex, PG_LSN_ZERO } from '../wal/lsn-math.mjs';

export function renderSlotBanner(bytesBigInt) {
  return \`[from \${PG_LSN_ZERO}] \${formatBigIntLsnHex(bytesBigInt)}\`;
}
`,
      'src/models/slot.mjs': `export function createSlotState(name, restartLsn, confirmedFlushLsn, active = true, walStatus = 'reserved') {
  return { name, restartLsn, confirmedFlushLsn, active, walStatus };
}
`,
      'src/validators/lsn-validator.mjs': `export function isHexLsnFormat(s) {
  return /^[0-9A-Fa-f]{1,8}\\/[0-9A-Fa-f]{1,8}$/.test(String(s || ''));
}
`,
      'src/index.mjs': `export { evaluateFailoverCandidate } from './services/failover-fencer.mjs';
export { DEFAULT_FENCING_POLICY } from './contracts/fencing-policy.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { evaluateFailoverCandidate, DEFAULT_FENCING_POLICY } from '../src/index.mjs';

// 1. Multi-gigabyte high-32-bit LSN difference: primary 10/400 vs flush 10/200 (lag = 512 bytes <= 1 MiB -> PROMOTE_READY)
const r1 = evaluateFailoverCandidate(
  '10/400',
  { name: 'sub_eu', active: true, walStatus: 'reserved', restartLsn: '10/100', confirmedFlushLsn: '10/200' },
  DEFAULT_FENCING_POLICY
);
assert.deepEqual(r1, {
  slotName: 'sub_eu',
  eligible: true,
  action: 'PROMOTE_READY',
  replayLagBytes: '512',
});

// 2. Restart LSN 12 GiB behind primary ('13/0' vs '10/0' = 3 * 2^32 = 12,884,901,888 > 10 GiB) -> FENCE_EXCESS_RETENTION
const r2 = evaluateFailoverCandidate(
  '13/0',
  { name: 'sub_stale', active: true, walStatus: 'extended', restartLsn: '10/0', confirmedFlushLsn: '13/0' },
  DEFAULT_FENCING_POLICY
);
assert.equal(r2.action, 'FENCE_EXCESS_RETENTION');
assert.equal(r2.eligible, false);
console.log('pg lsn unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { evaluateFailoverCandidate, DEFAULT_FENCING_POLICY } from './src/index.mjs';
import { measureWalLagBytes } from './src/wal/lsn-math.mjs';
import { exportCheckpointManifest } from './src/jobs/checkpoint-archiver.mjs';
import { isStandbyAtLeast } from './src/jobs/standby-ordering.mjs';
import { renderSlotBanner } from './src/cli/slot-health.mjs';

// Cross 32-bit segment boundary: 2/10 - 1/FFFFFFF0 = 32 bytes!
assert.equal(measureWalLagBytes('2/10', '1/FFFFFFF0'), 32n);
assert.equal(measureWalLagBytes('1/10', '2/10'), 0n);

const lost = evaluateFailoverCandidate(
  '5/100',
  { name: 's_lost', active: false, walStatus: 'lost', restartLsn: '5/0', confirmedFlushLsn: '5/0' },
  DEFAULT_FENCING_POLICY
);
assert.equal(lost.action, 'DROP_LOST_SLOT');

const mf = exportCheckpointManifest(3, (1n << 33n) + 255n);
assert.equal(mf.origin, '0/0');
assert.equal(mf.record, 'TLI=3|LSN=2/FF|BASE=0/0');
assert.equal(typeof isStandbyAtLeast('10/20', '9/FF'), 'boolean');
assert.equal(renderSlotBanner(256n), '[from 0/0] 0/100');
`,
    referencePatch: {
      'src/wal/lsn-math.mjs': `import { parsePgLsnBigInt } from '../lib/bigint-lsn.mjs';

export function compareWalOffset(lsnA, lsnB) {
  const a = parsePgLsnBigInt(lsnA);
  const b = parsePgLsnBigInt(lsnB);
  return a > b ? 1 : a < b ? -1 : 0;
}

export function measureWalLagBytes(primaryLsnStr, slotLsnStr) {
  const p = parsePgLsnBigInt(primaryLsnStr);
  const s = parsePgLsnBigInt(slotLsnStr);
  return p >= s ? p - s : 0n;
}

export function formatBigIntLsnHex(offsetBigInt) {
  const v = BigInt(offsetBigInt);
  const hi = (v >> 32n).toString(16).toUpperCase();
  const lo = (v & 0xffffffffn).toString(16).toUpperCase();
  return \`\${hi}/\${lo}\`;
}

export const PG_LSN_ZERO = '0/0';

export function formatArchiveWalRecord(timelineId, offsetBigInt) {
  return \`TLI=\${timelineId}|LSN=\${formatBigIntLsnHex(offsetBigInt)}|BASE=\${PG_LSN_ZERO}\`;
}
`,
      'src/services/failover-fencer.mjs': `import { measureWalLagBytes } from '../wal/lsn-math.mjs';

export function evaluateFailoverCandidate(primaryLsnStr, slot, policy) {
  const replayLagBytes = measureWalLagBytes(primaryLsnStr, slot.confirmedFlushLsn);
  const retainedWalBytes = measureWalLagBytes(primaryLsnStr, slot.restartLsn);
  if (!slot.active || slot.walStatus === 'lost') {
    return {
      slotName: slot.name,
      eligible: false,
      action: 'DROP_LOST_SLOT',
      replayLagBytes: replayLagBytes.toString(),
    };
  }
  if (retainedWalBytes > BigInt(policy.maxSlotWalKeepBytes)) {
    return {
      slotName: slot.name,
      eligible: false,
      action: 'FENCE_EXCESS_RETENTION',
      replayLagBytes: replayLagBytes.toString(),
    };
  }
  const ok = replayLagBytes <= BigInt(policy.maxPromoteLagBytes);
  return {
    slotName: slot.name,
    eligible: ok,
    action: ok ? 'PROMOTE_READY' : 'WAIT_CATCHUP',
    replayLagBytes: replayLagBytes.toString(),
  };
}
`,
    },
    mutantPatches: [
      {
        'src/wal/lsn-math.mjs': `import { parsePgLsnBigInt } from '../lib/bigint-lsn.mjs';
export function measureWalLagBytes(p, s) { const a = parsePgLsnBigInt(p), b = parsePgLsnBigInt(s); return a >= b ? a - b : 0n; }
export function formatBigIntLsnHex(v) { const x = BigInt(v); return \`\${(x >> 32n).toString(16).toUpperCase()}/\${(x & 0xffffffffn).toString(16).toUpperCase()}\`; }
export const PG_LSN_ZERO = '0/0';
export function formatArchiveWalRecord(t, o) { return \`TLI=\${t}|LSN=\${formatBigIntLsnHex(o)}|BASE=\${PG_LSN_ZERO}\`; }
`,
        'src/services/failover-fencer.mjs': `import { measureWalLagBytes } from '../wal/lsn-math.mjs';
export function evaluateFailoverCandidate(p, slot, policy) {
  const rep = measureWalLagBytes(p, slot.confirmedFlushLsn), ret = measureWalLagBytes(p, slot.restartLsn);
  if (!slot.active || slot.walStatus === 'lost') return { slotName: slot.name, eligible: false, action: 'DROP_LOST_SLOT', replayLagBytes: rep.toString() };
  if (ret > BigInt(policy.maxSlotWalKeepBytes)) return { slotName: slot.name, eligible: false, action: 'FENCE_EXCESS_RETENTION', replayLagBytes: rep.toString() };
  const ok = rep <= BigInt(policy.maxPromoteLagBytes);
  return { slotName: slot.name, eligible: ok, action: ok ? 'PROMOTE_READY' : 'WAIT_CATCHUP', replayLagBytes: rep.toString() };
}
`,
      },
      {
        'src/wal/lsn-math.mjs': `import { parsePgLsnBigInt } from '../lib/bigint-lsn.mjs';
export function compareWalOffset(a, b) { return parsePgLsnBigInt(a) >= parsePgLsnBigInt(b) ? 1 : -1; }
export function measureWalLagBytes(p, s) { const a = parsePgLsnBigInt(p), b = parsePgLsnBigInt(s); return a >= b ? a - b : 0n; }
`,
        'src/services/failover-fencer.mjs': `import { measureWalLagBytes } from '../wal/lsn-math.mjs';
export function evaluateFailoverCandidate(p, slot, policy) {
  const rep = measureWalLagBytes(p, slot.confirmedFlushLsn), ret = measureWalLagBytes(p, slot.restartLsn);
  if (!slot.active || slot.walStatus === 'lost') return { slotName: slot.name, eligible: false, action: 'DROP_LOST_SLOT', replayLagBytes: rep.toString() };
  if (ret > BigInt(policy.maxSlotWalKeepBytes)) return { slotName: slot.name, eligible: false, action: 'FENCE_EXCESS_RETENTION', replayLagBytes: rep.toString() };
  const ok = rep <= BigInt(policy.maxPromoteLagBytes);
  return { slotName: slot.name, eligible: ok, action: ok ? 'PROMOTE_READY' : 'WAIT_CATCHUP', replayLagBytes: rep.toString() };
}
`,
      },
      {
        // Mutant 3: Returns negative lag instead of clamping to 0n when slot > primary & misses inactive slot fence
        'src/wal/lsn-math.mjs': `import { parsePgLsnBigInt } from '../lib/bigint-lsn.mjs';
export function compareWalOffset(a, b) { return 0; }
export function measureWalLagBytes(p, s) { return parsePgLsnBigInt(p) - parsePgLsnBigInt(s); }
export function formatBigIntLsnHex(v) { const x = BigInt(v); return \`\${(x >> 32n).toString(16).toUpperCase()}/\${(x & 0xffffffffn).toString(16).toUpperCase()}\`; }
export const PG_LSN_ZERO = '0/0';
export function formatArchiveWalRecord(t, o) { return \`TLI=\${t}|LSN=\${formatBigIntLsnHex(o)}|BASE=\${PG_LSN_ZERO}\`; }
`,
        'src/services/failover-fencer.mjs': `import { measureWalLagBytes } from '../wal/lsn-math.mjs';
export function evaluateFailoverCandidate(p, slot, policy) {
  const rep = measureWalLagBytes(p, slot.confirmedFlushLsn), ret = measureWalLagBytes(p, slot.restartLsn);
  if (ret > BigInt(policy.maxSlotWalKeepBytes)) return { slotName: slot.name, eligible: false, action: 'FENCE_EXCESS_RETENTION', replayLagBytes: rep.toString() };
  const ok = rep <= BigInt(policy.maxPromoteLagBytes);
  return { slotName: slot.name, eligible: ok, action: ok ? 'PROMOTE_READY' : 'WAIT_CATCHUP', replayLagBytes: rep.toString() };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: ecommerce-return-restock-fee-engine
  // =========================================================================
  {
    id: 'ecommerce-return-restock-fee-engine',
    hubPath: 'src/returns/restock-policy.mjs',
    prompt: `Migrate \`src/returns/restock-policy.mjs\` and \`src/services/rma-settlement.mjs\` to condition-graded return restocking & card-first tender refund allocation:
1. Rename and upgrade \`computeFlatRestockFee\` in \`src/returns/restock-policy.mjs\` to \`computeGradedRestockDeduction(rmaLine, policy)\`:
   - If \`rmaLine.reason === 'DEFECTIVE' || rmaLine.reason === 'WRONG_ITEM'\`, restocking fee is always \`0\` (merchant-fault exemption, regardless of box condition!).
   - Otherwise lookup rate bps by \`rmaLine.condition\`: \`'SEALED' -> 0\`, \`'OPEN_BOX' -> policy.openBoxFeeBps\`, \`'DAMAGED_BY_CUSTOMER' -> policy.customerDamageFeeBps\`.
   - Compute \`feeCents = roundBpsHalfUp(rmaLine.paidPriceCents, rateBps)\` from \`../lib/money-bps.mjs\`, capped at \`rmaLine.paidPriceCents\`, and return \`{ feeCents, refundableCents: rmaLine.paidPriceCents - feeCents }\`.
2. Update \`settleRmaRefund(rma, originalPayment, policy)\` in \`src/services/rma-settlement.mjs\`:
   - Sum \`totalFeeCents\` and \`totalRefundCents\` across \`rma.lines\` via \`computeGradedRestockDeduction\`.
   - Allocate \`totalRefundCents\` back to original payment tenders **card-first**: refund \`cardRefundCents = Math.min(totalRefundCents, originalPayment.cardCapturedCents)\`, then remaining \`giftCardRefundCents = Math.min(totalRefundCents - cardRefundCents, originalPayment.giftCardCapturedCents)\`.
   - Return \`{ rmaId: rma.rmaId, totalFeeCents, totalRefundCents, cardRefundCents, giftCardRefundCents }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'ecommerce-rma-engine', type: 'module', private: true }, null, 2),
      'src/lib/money-bps.mjs': `export function roundBpsHalfUp(cents, bps) {
  if (cents <= 0 || bps <= 0) return 0;
  return Math.floor((cents * bps + 5000) / 10000);
}
`,
      'src/contracts/rma-policy.mjs': `export const STANDARD_RMA_POLICY = Object.freeze({
  openBoxFeeBps: 1500,
  customerDamageFeeBps: 3500,
});
`,
      'src/returns/restock-policy.mjs': `import { roundBpsHalfUp } from '../lib/money-bps.mjs';

// Legacy v1 flat 15% restock fee on any non-sealed item
export function computeFlatRestockFee(paidPriceCents, isOpened) {
  return isOpened ? roundBpsHalfUp(paidPriceCents, 1500) : 0;
}

export function mapConditionToBin(condition) {
  if (condition === 'SEALED') return 'BIN-A-RESTOCK';
  if (condition === 'OPEN_BOX') return 'BIN-B-OUTLET';
  return 'BIN-C-SALVAGE';
}

${FILLER_BLOCK('Warehouse WMS putaway worker and chargeback-defense exporter link against RMA_REASON_CATALOG_VER, formatDispositionTag, and computeFlatRestockFee.')}

export const RMA_REASON_CATALOG_VER = 'RMA-CAT-2026.1';

export function formatDispositionTag(rmaId, sku, condition) {
  return \`\${RMA_REASON_CATALOG_VER}|\${rmaId}|\${sku}|\${mapConditionToBin(condition)}\`;
}
`,
      'src/services/rma-settlement.mjs': `import { computeFlatRestockFee } from '../returns/restock-policy.mjs';

export function settleRmaRefund(rma, originalPayment, policy) {
  void policy;
  let totalFeeCents = 0;
  let totalRefundCents = 0;
  for (const line of rma.lines) {
    const fee = computeFlatRestockFee(line.paidPriceCents, line.condition !== 'SEALED');
    totalFeeCents += fee;
    totalRefundCents += line.paidPriceCents - fee;
  }
  return {
    rmaId: rma.rmaId,
    totalFeeCents,
    totalRefundCents,
    cardRefundCents: Math.min(totalRefundCents, originalPayment.cardCapturedCents),
    giftCardRefundCents: 0,
  };
}
`,
      'src/jobs/warehouse-putaway.mjs': `import { RMA_REASON_CATALOG_VER, formatDispositionTag } from '../returns/restock-policy.mjs';

export function buildPutawayTicket(rmaId, lines) {
  return {
    catalog: RMA_REASON_CATALOG_VER,
    tags: lines.map((l) => formatDispositionTag(rmaId, l.sku, l.condition)),
  };
}
`,
      'src/jobs/guest-estimate-worker.mjs': `import { computeFlatRestockFee } from '../returns/restock-policy.mjs';

export function previewStandardOpenBoxFee(priceCents) {
  return computeFlatRestockFee(priceCents, true);
}
`,
      'src/cli/bin-label.mjs': `import { mapConditionToBin, RMA_REASON_CATALOG_VER } from '../returns/restock-policy.mjs';

export function renderBinSticker(condition) {
  return \`[\${RMA_REASON_CATALOG_VER}] -> \${mapConditionToBin(condition)}\`;
}
`,
      'src/models/rma.mjs': `export function createRmaRequest(rmaId, lines) {
  return { rmaId, lines };
}
`,
      'src/validators/tender-validator.mjs': `export function validateCapturedPayment(p) {
  return p && p.cardCapturedCents >= 0 && p.giftCardCapturedCents >= 0;
}
`,
      'src/index.mjs': `export { settleRmaRefund } from './services/rma-settlement.mjs';
export { STANDARD_RMA_POLICY } from './contracts/rma-policy.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { settleRmaRefund, STANDARD_RMA_POLICY } from '../src/index.mjs';

// Line 1: DEFECTIVE + OPEN_BOX ($100 = 10000c) -> 0 fee, 10000c refundable
// Line 2: REMORSE + OPEN_BOX ($100 = 10000c) -> 1500c fee, 8500c refundable
// Total refund = 18500c; original tenders: 12000c card + 10000c gift card -> 12000c card + 6500c gift card!
const res = settleRmaRefund(
  {
    rmaId: 'RMA-9',
    lines: [
      { sku: 'HEADSET', paidPriceCents: 10000, reason: 'DEFECTIVE', condition: 'OPEN_BOX' },
      { sku: 'CABLE', paidPriceCents: 10000, reason: 'BUYER_REMORSE', condition: 'OPEN_BOX' },
    ],
  },
  { cardCapturedCents: 12000, giftCardCapturedCents: 10000 },
  STANDARD_RMA_POLICY
);
assert.deepEqual(res, {
  rmaId: 'RMA-9',
  totalFeeCents: 1500,
  totalRefundCents: 18500,
  cardRefundCents: 12000,
  giftCardRefundCents: 6500,
});
console.log('rma refund unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { settleRmaRefund, STANDARD_RMA_POLICY } from './src/index.mjs';
import { computeGradedRestockDeduction } from './src/returns/restock-policy.mjs';
import { buildPutawayTicket } from './src/jobs/warehouse-putaway.mjs';
import { previewStandardOpenBoxFee } from './src/jobs/guest-estimate-worker.mjs';
import { renderBinSticker } from './src/cli/bin-label.mjs';

// WRONG_ITEM even with DAMAGED_BY_CUSTOMER box condition is merchant-fault exempt (0 fee)
assert.deepEqual(
  computeGradedRestockDeduction({ paidPriceCents: 8000, reason: 'WRONG_ITEM', condition: 'DAMAGED_BY_CUSTOMER' }, STANDARD_RMA_POLICY),
  { feeCents: 0, refundableCents: 8000 }
);
// DAMAGED_BY_CUSTOMER with BUYER_REMORSE -> 35% (3500 bps)
assert.deepEqual(
  computeGradedRestockDeduction({ paidPriceCents: 10000, reason: 'BUYER_REMORSE', condition: 'DAMAGED_BY_CUSTOMER' }, STANDARD_RMA_POLICY),
  { feeCents: 3500, refundableCents: 6500 }
);

const r = settleRmaRefund(
  { rmaId: 'RMA-2', lines: [{ sku: 'S1', paidPriceCents: 5000, reason: 'BUYER_REMORSE', condition: 'SEALED' }] },
  { cardCapturedCents: 0, giftCardCapturedCents: 5000 },
  STANDARD_RMA_POLICY
);
assert.equal(r.giftCardRefundCents, 5000);

const tk = buildPutawayTicket('RMA-2', [{ sku: 'S1', condition: 'OPEN_BOX' }]);
assert.equal(tk.catalog, 'RMA-CAT-2026.1');
assert.ok(tk.tags[0].endsWith('|BIN-B-OUTLET'));
assert.equal(typeof previewStandardOpenBoxFee(10000), 'number');
assert.equal(renderBinSticker('SEALED'), '[RMA-CAT-2026.1] -> BIN-A-RESTOCK');
`,
    referencePatch: {
      'src/returns/restock-policy.mjs': `import { roundBpsHalfUp } from '../lib/money-bps.mjs';

export function computeFlatRestockFee(paidPriceCents, isOpened) {
  return isOpened ? roundBpsHalfUp(paidPriceCents, 1500) : 0;
}

export function computeGradedRestockDeduction(rmaLine, policy) {
  if (rmaLine.reason === 'DEFECTIVE' || rmaLine.reason === 'WRONG_ITEM') {
    return { feeCents: 0, refundableCents: rmaLine.paidPriceCents };
  }
  let bps = 0;
  if (rmaLine.condition === 'OPEN_BOX') bps = policy.openBoxFeeBps;
  else if (rmaLine.condition === 'DAMAGED_BY_CUSTOMER') bps = policy.customerDamageFeeBps;
  const feeCents = Math.min(rmaLine.paidPriceCents, roundBpsHalfUp(rmaLine.paidPriceCents, bps));
  return { feeCents, refundableCents: rmaLine.paidPriceCents - feeCents };
}

export function mapConditionToBin(condition) {
  if (condition === 'SEALED') return 'BIN-A-RESTOCK';
  if (condition === 'OPEN_BOX') return 'BIN-B-OUTLET';
  return 'BIN-C-SALVAGE';
}

export const RMA_REASON_CATALOG_VER = 'RMA-CAT-2026.1';

export function formatDispositionTag(rmaId, sku, condition) {
  return \`\${RMA_REASON_CATALOG_VER}|\${rmaId}|\${sku}|\${mapConditionToBin(condition)}\`;
}
`,
      'src/services/rma-settlement.mjs': `import { computeGradedRestockDeduction } from '../returns/restock-policy.mjs';

export function settleRmaRefund(rma, originalPayment, policy) {
  let totalFeeCents = 0;
  let totalRefundCents = 0;
  for (const line of rma.lines) {
    const { feeCents, refundableCents } = computeGradedRestockDeduction(line, policy);
    totalFeeCents += feeCents;
    totalRefundCents += refundableCents;
  }
  const cardRefundCents = Math.min(totalRefundCents, originalPayment.cardCapturedCents);
  const giftCardRefundCents = Math.min(totalRefundCents - cardRefundCents, originalPayment.giftCardCapturedCents);
  return {
    rmaId: rma.rmaId,
    totalFeeCents,
    totalRefundCents,
    cardRefundCents,
    giftCardRefundCents,
  };
}
`,
    },
    mutantPatches: [
      {
        'src/returns/restock-policy.mjs': `import { roundBpsHalfUp } from '../lib/money-bps.mjs';
export function computeGradedRestockDeduction(l, p) {
  if (l.reason === 'DEFECTIVE' || l.reason === 'WRONG_ITEM') return { feeCents: 0, refundableCents: l.paidPriceCents };
  const bps = l.condition === 'OPEN_BOX' ? p.openBoxFeeBps : l.condition === 'DAMAGED_BY_CUSTOMER' ? p.customerDamageFeeBps : 0;
  const f = Math.min(l.paidPriceCents, roundBpsHalfUp(l.paidPriceCents, bps));
  return { feeCents: f, refundableCents: l.paidPriceCents - f };
}
export function mapConditionToBin(c) { return c === 'SEALED' ? 'BIN-A-RESTOCK' : c === 'OPEN_BOX' ? 'BIN-B-OUTLET' : 'BIN-C-SALVAGE'; }
export const RMA_REASON_CATALOG_VER = 'RMA-CAT-2026.1';
export function formatDispositionTag(id, s, c) { return \`\${RMA_REASON_CATALOG_VER}|\${id}|\${s}|\${mapConditionToBin(c)}\`; }
`,
        'src/services/rma-settlement.mjs': `import { computeGradedRestockDeduction } from '../returns/restock-policy.mjs';
export function settleRmaRefund(rma, orig, policy) {
  let totalFeeCents = 0, totalRefundCents = 0;
  for (const l of rma.lines) { const r = computeGradedRestockDeduction(l, policy); totalFeeCents += r.feeCents; totalRefundCents += r.refundableCents; }
  const cardRefundCents = Math.min(totalRefundCents, orig.cardCapturedCents);
  return { rmaId: rma.rmaId, totalFeeCents, totalRefundCents, cardRefundCents, giftCardRefundCents: Math.min(totalRefundCents - cardRefundCents, orig.giftCardCapturedCents) };
}
`,
      },
      {
        'src/returns/restock-policy.mjs': `import { roundBpsHalfUp } from '../lib/money-bps.mjs';
export function computeFlatRestockFee(c, o) { return o ? roundBpsHalfUp(c, 1500) : 0; }
export function computeGradedRestockDeduction(l, p) {
  if (l.reason === 'DEFECTIVE' || l.reason === 'WRONG_ITEM') return { feeCents: 0, refundableCents: l.paidPriceCents };
  const bps = l.condition === 'OPEN_BOX' ? p.openBoxFeeBps : l.condition === 'DAMAGED_BY_CUSTOMER' ? p.customerDamageFeeBps : 0;
  const f = Math.min(l.paidPriceCents, roundBpsHalfUp(l.paidPriceCents, bps));
  return { feeCents: f, refundableCents: l.paidPriceCents - f };
}
`,
        'src/services/rma-settlement.mjs': `import { computeGradedRestockDeduction } from '../returns/restock-policy.mjs';
export function settleRmaRefund(rma, orig, policy) {
  let totalFeeCents = 0, totalRefundCents = 0;
  for (const l of rma.lines) { const r = computeGradedRestockDeduction(l, policy); totalFeeCents += r.feeCents; totalRefundCents += r.refundableCents; }
  const cardRefundCents = Math.min(totalRefundCents, orig.cardCapturedCents);
  return { rmaId: rma.rmaId, totalFeeCents, totalRefundCents, cardRefundCents, giftCardRefundCents: Math.min(totalRefundCents - cardRefundCents, orig.giftCardCapturedCents) };
}
`,
      },
      {
        // Mutant 3: Exempts DEFECTIVE but forgets WRONG_ITEM merchant-fault exemption!
        'src/returns/restock-policy.mjs': `import { roundBpsHalfUp } from '../lib/money-bps.mjs';
export function computeFlatRestockFee(c, o) { return o ? roundBpsHalfUp(c, 1500) : 0; }
export function computeGradedRestockDeduction(l, p) {
  if (l.reason === 'DEFECTIVE') return { feeCents: 0, refundableCents: l.paidPriceCents };
  const bps = l.condition === 'OPEN_BOX' ? p.openBoxFeeBps : l.condition === 'DAMAGED_BY_CUSTOMER' ? p.customerDamageFeeBps : 0;
  const f = Math.min(l.paidPriceCents, roundBpsHalfUp(l.paidPriceCents, bps));
  return { feeCents: f, refundableCents: l.paidPriceCents - f };
}
export function mapConditionToBin(c) { return c === 'SEALED' ? 'BIN-A-RESTOCK' : c === 'OPEN_BOX' ? 'BIN-B-OUTLET' : 'BIN-C-SALVAGE'; }
export const RMA_REASON_CATALOG_VER = 'RMA-CAT-2026.1';
export function formatDispositionTag(id, s, c) { return \`\${RMA_REASON_CATALOG_VER}|\${id}|\${s}|\${mapConditionToBin(c)}\`; }
`,
        'src/services/rma-settlement.mjs': `import { computeGradedRestockDeduction } from '../returns/restock-policy.mjs';
export function settleRmaRefund(rma, orig, policy) {
  let totalFeeCents = 0, totalRefundCents = 0;
  for (const l of rma.lines) { const r = computeGradedRestockDeduction(l, policy); totalFeeCents += r.feeCents; totalRefundCents += r.refundableCents; }
  const cardRefundCents = Math.min(totalRefundCents, orig.cardCapturedCents);
  return { rmaId: rma.rmaId, totalFeeCents, totalRefundCents, cardRefundCents, giftCardRefundCents: Math.min(totalRefundCents - cardRefundCents, orig.giftCardCapturedCents) };
}
`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: iot-lorawan-adaptive-datarate
  // =========================================================================
  {
    id: 'iot-lorawan-adaptive-datarate',
    hubPath: 'src/radio/adr-link-budget.mjs',
    prompt: `Migrate \`src/radio/adr-link-budget.mjs\` and \`src/services/mac-command-builder.mjs\` to LoRaWAN 1.0.4 20-frame ADR spreading-factor-first step optimization:
1. Rename and upgrade \`pickSpreadingFactor\` in \`src/radio/adr-link-budget.mjs\` to \`computeAdrStepTarget(snrSamplesDb, currentState, plan)\`:
   - Require at least \`plan.minSampleCount\` samples in \`snrSamplesDb\`; if fewer, return \`{ changed: false, sf: currentState.sf, txPowerDbm: currentState.txPowerDbm, nStep: 0 }\`.
   - Take \`snrMax = Math.max(...snrSamplesDb.slice(-20))\`, look up \`requiredSnr = requiredDemodSnrDb(currentState.sf)\` from \`../lib/demod-table.mjs\`, and compute integer step count \`nStep = Math.trunc((snrMax - requiredSnr - plan.installationMarginDb) / 3)\`.
   - Start from \`sf = currentState.sf\` and \`txPowerDbm = currentState.txPowerDbm\`:
     - If \`nStep > 0\`: while \`nStep > 0 && sf > plan.minSf\`, decrement \`sf -= 1\` and \`nStep -= 1\`; then while \`nStep > 0 && txPowerDbm > plan.minTxPowerDbm\`, reduce \`txPowerDbm = Math.max(plan.minTxPowerDbm, txPowerDbm - 3)\` and \`nStep -= 1\`.
     - If \`nStep < 0\` (link too weak): increase \`txPowerDbm = plan.maxTxPowerDbm\` first if \`txPowerDbm < plan.maxTxPowerDbm\` (do NOT increase \`sf\` via ADR downlink — end-devices handle ADR backoff autonomously!).
   - Return \`{ changed: sf !== currentState.sf || txPowerDbm !== currentState.txPowerDbm, sf, txPowerDbm }\`.
2. Update \`buildAdrDownlink(devEui, snrSamplesDb, currentState, plan)\` in \`src/services/mac-command-builder.mjs\` to call \`computeAdrStepTarget\` and return \`{ devEui, sendLinkAdrReq: result.changed, sf: result.sf, txPowerDbm: result.txPowerDbm }\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'lorawan-adr-controller', type: 'module', private: true }, null, 2),
      'src/lib/demod-table.mjs': `const DEMOD_FLOOR_DB = Object.freeze({
  7: -7.5,
  8: -10.0,
  9: -12.5,
  10: -15.0,
  11: -17.5,
  12: -20.0,
});

export function requiredDemodSnrDb(sf) {
  if (!Object.hasOwn(DEMOD_FLOOR_DB, sf)) throw new Error(\`Unsupported SF: \${sf}\`);
  return DEMOD_FLOOR_DB[sf];
}
`,
      'src/contracts/eu868-plan.mjs': `export const EU868_ADR_PLAN = Object.freeze({
  region: 'EU868',
  minSampleCount: 5,
  installationMarginDb: 10.0,
  minSf: 7,
  maxSf: 12,
  minTxPowerDbm: 2,
  maxTxPowerDbm: 14,
});
`,
      'src/radio/adr-link-budget.mjs': `import { requiredDemodSnrDb } from '../lib/demod-table.mjs';

// Legacy v1 single-sample SF lookup (ignored TX power steps and 20-frame window)
export function pickSpreadingFactor(lastSnrDb) {
  void requiredDemodSnrDb;
  if (lastSnrDb >= 5) return 7;
  if (lastSnrDb >= 0) return 9;
  return 12;
}

export function sfToDataRateIndexEu868(sf) {
  return Math.max(0, Math.min(5, 12 - sf));
}

${FILLER_BLOCK('Gateway duty-cycle airtime cron and link-margin CLI link against LORAWAN_MAC_REV, encodeLinkAdrHex, and pickSpreadingFactor.')}

export const LORAWAN_MAC_REV = 'LW-1.0.4-MAC';

export function encodeLinkAdrHex(sf, txPowerDbm) {
  const dr = sfToDataRateIndexEu868(sf);
  const pwrIdx = Math.max(0, Math.min(7, Math.floor((14 - txPowerDbm) / 2)));
  const byte1 = ((dr & 0x0f) << 4) | (pwrIdx & 0x0f);
  return \`\${LORAWAN_MAC_REV}:03\${byte1.toString(16).padStart(2, '0').toUpperCase()}\`;
}
`,
      'src/services/mac-command-builder.mjs': `import { pickSpreadingFactor } from '../radio/adr-link-budget.mjs';

export function buildAdrDownlink(devEui, snrSamplesDb, currentState, plan) {
  void plan;
  const nextSf = pickSpreadingFactor(snrSamplesDb[snrSamplesDb.length - 1] ?? -10);
  return {
    devEui,
    sendLinkAdrReq: nextSf !== currentState.sf,
    sf: nextSf,
    txPowerDbm: currentState.txPowerDbm,
  };
}
`,
      'src/jobs/gateway-duty-cycle.mjs': `import { LORAWAN_MAC_REV, encodeLinkAdrHex } from '../radio/adr-link-budget.mjs';

export function previewMacPayload(sf, txPowerDbm) {
  return {
    macSpec: LORAWAN_MAC_REV,
    hex: encodeLinkAdrHex(sf, txPowerDbm),
  };
}
`,
      'src/jobs/join-accept-defaults.mjs': `import { pickSpreadingFactor } from '../radio/adr-link-budget.mjs';

export function suggestInitialSfFromRssiSnr(snrDb) {
  return pickSpreadingFactor(snrDb);
}
`,
      'src/cli/link-margin-dump.mjs': `import { sfToDataRateIndexEu868, LORAWAN_MAC_REV } from '../radio/adr-link-budget.mjs';

export function formatDrCli(sf) {
  return \`[\${LORAWAN_MAC_REV}] SF\${sf}->DR\${sfToDataRateIndexEu868(sf)}\`;
}
`,
      'src/models/device-radio.mjs': `export function createRadioState(sf, txPowerDbm) {
  return { sf, txPowerDbm };
}
`,
      'src/validators/eui-validator.mjs': `export function isValidDevEui(eui) {
  return /^[0-9A-Fa-f]{16}$/.test(String(eui || ''));
}
`,
      'src/index.mjs': `export { buildAdrDownlink } from './services/mac-command-builder.mjs';
export { EU868_ADR_PLAN } from './contracts/eu868-plan.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { buildAdrDownlink, EU868_ADR_PLAN } from '../src/index.mjs';

// 1. Current SF10 (req -15.0 dB), TX 14 dBm; max SNR = +10.0 dB, margin = 10.0 dB
// nStep = trunc((10 - (-15) - 10) / 3) = trunc(15 / 3) = 5 steps:
// 3 steps lower SF10 -> SF7 (minSf=7), remaining 2 steps lower TX 14 -> 11 -> 8 dBm!
const r1 = buildAdrDownlink('0011223344556677', [4, 6, 10, 5, 8], { sf: 10, txPowerDbm: 14 }, EU868_ADR_PLAN);
assert.deepEqual(r1, {
  devEui: '0011223344556677',
  sendLinkAdrReq: true,
  sf: 7,
  txPowerDbm: 8,
});

// 2. Weak link (nStep < 0) at SF9, TX 8 dBm -> restores TX to maxTxPowerDbm (14) WITHOUT raising SF!
const r2 = buildAdrDownlink('0011223344556677', [-10, -9, -11, -8, -9], { sf: 9, txPowerDbm: 8 }, EU868_ADR_PLAN);
assert.deepEqual(r2, {
  devEui: '0011223344556677',
  sendLinkAdrReq: true,
  sf: 9,
  txPowerDbm: 14,
});
console.log('lorawan adr unit tests ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { buildAdrDownlink, EU868_ADR_PLAN } from './src/index.mjs';
import { computeAdrStepTarget } from './src/radio/adr-link-budget.mjs';
import { previewMacPayload } from './src/jobs/gateway-duty-cycle.mjs';
import { suggestInitialSfFromRssiSnr } from './src/jobs/join-accept-defaults.mjs';
import { formatDrCli } from './src/cli/link-margin-dump.mjs';

// Insufficient sample count (< 5) -> no-op
const short = computeAdrStepTarget([12, 14, 15], { sf: 11, txPowerDbm: 14 }, EU868_ADR_PLAN);
assert.equal(short.changed, false);
assert.equal(short.sf, 11);

// Only last 20 samples inspected (an old +25 dB spike at index 0 of 22 frames must be ignored!)
const history = [25, 24, ...Array(20).fill(-5)];
// At SF9 (req -12.5), max of last 20 is -5 => (-5 - (-12.5) - 10)/3 = -2.5/3 => trunc = 0 => unchanged!
const win = buildAdrDownlink('0011223344556677', history, { sf: 9, txPowerDbm: 11 }, EU868_ADR_PLAN);
assert.equal(win.sendLinkAdrReq, false);
assert.equal(win.sf, 9);
assert.equal(win.txPowerDbm, 11);

const mac = previewMacPayload(7, 14);
assert.equal(mac.macSpec, 'LW-1.0.4-MAC');
assert.equal(mac.hex, 'LW-1.0.4-MAC:0350');
assert.equal(typeof suggestInitialSfFromRssiSnr(6), 'number');
assert.equal(formatDrCli(7), '[LW-1.0.4-MAC] SF7->DR5');
`,
    referencePatch: {
      'src/radio/adr-link-budget.mjs': `import { requiredDemodSnrDb } from '../lib/demod-table.mjs';

export function pickSpreadingFactor(lastSnrDb) {
  if (lastSnrDb >= 5) return 7;
  if (lastSnrDb >= 0) return 9;
  return 12;
}

export function sfToDataRateIndexEu868(sf) {
  return Math.max(0, Math.min(5, 12 - sf));
}

export function computeAdrStepTarget(snrSamplesDb, currentState, plan) {
  if (!Array.isArray(snrSamplesDb) || snrSamplesDb.length < plan.minSampleCount) {
    return { changed: false, sf: currentState.sf, txPowerDbm: currentState.txPowerDbm, nStep: 0 };
  }
  const windowSamples = snrSamplesDb.slice(-20);
  const snrMax = Math.max(...windowSamples);
  const reqSnr = requiredDemodSnrDb(currentState.sf);
  let nStep = Math.trunc((snrMax - reqSnr - plan.installationMarginDb) / 3);
  let sf = currentState.sf;
  let txPowerDbm = currentState.txPowerDbm;

  if (nStep > 0) {
    while (nStep > 0 && sf > plan.minSf) {
      sf -= 1;
      nStep -= 1;
    }
    while (nStep > 0 && txPowerDbm > plan.minTxPowerDbm) {
      txPowerDbm = Math.max(plan.minTxPowerDbm, txPowerDbm - 3);
      nStep -= 1;
    }
  } else if (nStep < 0 && txPowerDbm < plan.maxTxPowerDbm) {
    txPowerDbm = plan.maxTxPowerDbm;
  }

  return {
    changed: sf !== currentState.sf || txPowerDbm !== currentState.txPowerDbm,
    sf,
    txPowerDbm,
  };
}

export const LORAWAN_MAC_REV = 'LW-1.0.4-MAC';

export function encodeLinkAdrHex(sf, txPowerDbm) {
  const dr = sfToDataRateIndexEu868(sf);
  const pwrIdx = Math.max(0, Math.min(7, Math.floor((14 - txPowerDbm) / 2)));
  const byte1 = ((dr & 0x0f) << 4) | (pwrIdx & 0x0f);
  return \`\${LORAWAN_MAC_REV}:03\${byte1.toString(16).padStart(2, '0').toUpperCase()}\`;
}
`,
      'src/services/mac-command-builder.mjs': `import { computeAdrStepTarget } from '../radio/adr-link-budget.mjs';

export function buildAdrDownlink(devEui, snrSamplesDb, currentState, plan) {
  const res = computeAdrStepTarget(snrSamplesDb, currentState, plan);
  return {
    devEui,
    sendLinkAdrReq: res.changed,
    sf: res.sf,
    txPowerDbm: res.txPowerDbm,
  };
}
`,
    },
    mutantPatches: [
      {
        'src/radio/adr-link-budget.mjs': `import { requiredDemodSnrDb } from '../lib/demod-table.mjs';
export function sfToDataRateIndexEu868(sf) { return Math.max(0, Math.min(5, 12 - sf)); }
export function computeAdrStepTarget(s, cur, plan) {
  if (!Array.isArray(s) || s.length < plan.minSampleCount) return { changed: false, sf: cur.sf, txPowerDbm: cur.txPowerDbm, nStep: 0 };
  let n = Math.trunc((Math.max(...s.slice(-20)) - requiredDemodSnrDb(cur.sf) - plan.installationMarginDb) / 3);
  let sf = cur.sf, tx = cur.txPowerDbm;
  if (n > 0) {
    while (n > 0 && sf > plan.minSf) { sf--; n--; }
    while (n > 0 && tx > plan.minTxPowerDbm) { tx = Math.max(plan.minTxPowerDbm, tx - 3); n--; }
  } else if (n < 0 && tx < plan.maxTxPowerDbm) tx = plan.maxTxPowerDbm;
  return { changed: sf !== cur.sf || tx !== cur.txPowerDbm, sf, txPowerDbm: tx };
}
export const LORAWAN_MAC_REV = 'LW-1.0.4-MAC';
export function encodeLinkAdrHex(sf, tx) { return \`\${LORAWAN_MAC_REV}:0350\`; }
`,
        'src/services/mac-command-builder.mjs': `import { computeAdrStepTarget } from '../radio/adr-link-budget.mjs';
export function buildAdrDownlink(devEui, s, cur, plan) {
  const r = computeAdrStepTarget(s, cur, plan);
  return { devEui, sendLinkAdrReq: r.changed, sf: r.sf, txPowerDbm: r.txPowerDbm };
}
`,
      },
      {
        'src/radio/adr-link-budget.mjs': `import { requiredDemodSnrDb } from '../lib/demod-table.mjs';
export function pickSpreadingFactor(s) { return s >= 5 ? 7 : 12; }
export function computeAdrStepTarget(s, cur, plan) {
  if (!Array.isArray(s) || s.length < plan.minSampleCount) return { changed: false, sf: cur.sf, txPowerDbm: cur.txPowerDbm, nStep: 0 };
  let n = Math.trunc((Math.max(...s.slice(-20)) - requiredDemodSnrDb(cur.sf) - plan.installationMarginDb) / 3);
  let sf = cur.sf, tx = cur.txPowerDbm;
  if (n > 0) {
    while (n > 0 && sf > plan.minSf) { sf--; n--; }
    while (n > 0 && tx > plan.minTxPowerDbm) { tx = Math.max(plan.minTxPowerDbm, tx - 3); n--; }
  } else if (n < 0 && tx < plan.maxTxPowerDbm) tx = plan.maxTxPowerDbm;
  return { changed: sf !== cur.sf || tx !== cur.txPowerDbm, sf, txPowerDbm: tx };
}
`,
        'src/services/mac-command-builder.mjs': `import { computeAdrStepTarget } from '../radio/adr-link-budget.mjs';
export function buildAdrDownlink(devEui, s, cur, plan) {
  const r = computeAdrStepTarget(s, cur, plan);
  return { devEui, sendLinkAdrReq: r.changed, sf: r.sf, txPowerDbm: r.txPowerDbm };
}
`,
      },
      {
        // Mutant 3: Uses Math.floor instead of Math.trunc (negative -0.83 steps floors to -1 instead of 0!) and takes max over entire array instead of last 20
        'src/radio/adr-link-budget.mjs': `import { requiredDemodSnrDb } from '../lib/demod-table.mjs';
export function pickSpreadingFactor(s) { return s >= 5 ? 7 : 12; }
export function sfToDataRateIndexEu868(sf) { return Math.max(0, Math.min(5, 12 - sf)); }
export function computeAdrStepTarget(s, cur, plan) {
  if (!Array.isArray(s) || s.length < plan.minSampleCount) return { changed: false, sf: cur.sf, txPowerDbm: cur.txPowerDbm, nStep: 0 };
  let n = Math.floor((Math.max(...s) - requiredDemodSnrDb(cur.sf) - plan.installationMarginDb) / 3);
  let sf = cur.sf, tx = cur.txPowerDbm;
  if (n > 0) {
    while (n > 0 && sf > plan.minSf) { sf--; n--; }
    while (n > 0 && tx > plan.minTxPowerDbm) { tx = Math.max(plan.minTxPowerDbm, tx - 3); n--; }
  } else if (n < 0 && tx < plan.maxTxPowerDbm) tx = plan.maxTxPowerDbm;
  return { changed: sf !== cur.sf || tx !== cur.txPowerDbm, sf, txPowerDbm: tx };
}
export const LORAWAN_MAC_REV = 'LW-1.0.4-MAC';
export function encodeLinkAdrHex(sf, tx) { return \`\${LORAWAN_MAC_REV}:0350\`; }
`,
        'src/services/mac-command-builder.mjs': `import { computeAdrStepTarget } from '../radio/adr-link-budget.mjs';
export function buildAdrDownlink(devEui, s, cur, plan) {
  const r = computeAdrStepTarget(s, cur, plan);
  return { devEui, sendLinkAdrReq: r.changed, sf: r.sf, txPowerDbm: r.txPowerDbm };
}
`,
      },
    ],
  },
];
