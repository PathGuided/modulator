// Tasks 6-10 (14-File Git ESM Mid-Migration Workspaces)
// for Study BU-1: compaction-worktree-diff-hunk-anchor.

export const TASKS_B = [
  // =========================================================================
  // TASK 6: warehouse-fefo-coldchain-lot (14 files)
  // =========================================================================
  {
    id: 'warehouse-fefo-coldchain-lot',
    task: `# Task: Cold-Chain FEFO Lot Reservation-Token Migration Across Zone Allocators, Packing-Slip Formatter, & Thermal Unit Counter

Complete the in-progress migration from legacy \`{ lotId, qty }\` objects to cold-chain reservation tokens constructed via your new helper module \`src/lib/coldchain-lot-token.mjs\`:
1. **All 3 Zone Allocators in \`src/services/zone-allocator.mjs\` (\`reserveAmbientLot\`, \`reserveChilledLot\`, \`reserveCryogenicLot\`):** Every method MUST construct its token via \`src/lib/coldchain-lot-token.mjs\` (preserving exact returned property names, shelf-life days remaining, and dry-ice weight grams).
2. **Packing Slip Line (\`formatPackingSlipLine(token)\` in \`src/exporters/packing-slip.mjs\`):** Emit \`"LOT=<lotPickKey>|ZONE=<thermalZone>|UNITS=<reservedUnits>|ICE_G=<dryIceGrams>"\`.
3. **Shipment Thermal Summary (\`summarizeColdChainShipment(tokens)\` in \`src/services/shipment-rollup.mjs\`):** Return \`{ totalUnits: sum(reservedUnits), totalDryIceGrams: sum(dryIceGrams), minRemainingShelfDays: min(remainingShelfDays) }\` (\`minRemainingShelfDays: null\` when \`tokens\` is empty).`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'warehouse-coldchain-fefo', type: 'module', private: true }, null, 2),
      'src/contracts/thermal-zones.mjs': `export const DRY_ICE_GRAMS_PER_UNIT = Object.freeze({ AMBIENT: 0, CHILLED: 150, CRYOGENIC: 600 });\n`,
      'src/contracts/slip-header.mjs': `export const SLIP_PREFIX = 'LOT';\n`,
      'src/validators/lot-guard.mjs': `export function assertUnits(u) {
  if (!Number.isInteger(u) || u <= 0) throw new Error('reservedUnits must be positive integer');
  return u;
}
export function assertLotCode(c) {
  if (typeof c !== 'string' || !c.trim()) throw new Error('lotCode required');
  return c.trim().toUpperCase();
}
`,
      'src/services/zone-allocator.mjs': `import { assertUnits, assertLotCode } from '../validators/lot-guard.mjs';

export function reserveAmbientLot(lotCode, qty, shelfDaysLeft) {
  return { lotId: assertLotCode(lotCode), zone: 'AMBIENT', qty: assertUnits(qty), shelfDaysLeft };
}

export function reserveChilledLot(lotCode, qty, shelfDaysLeft) {
  return { lotId: assertLotCode(lotCode), zone: 'CHILLED', qty: assertUnits(qty), shelfDaysLeft };
}

export function reserveCryogenicLot(lotCode, qty, shelfDaysLeft) {
  return { lotId: assertLotCode(lotCode), zone: 'CRYOGENIC', qty: assertUnits(qty), shelfDaysLeft };
}
`,
      'src/exporters/packing-slip.mjs': `import { SLIP_PREFIX } from '../contracts/slip-header.mjs';

export function formatPackingSlipLine(item) {
  return \`\${SLIP_PREFIX}=\${item.lotId}|QTY=\${item.qty}\`;
}
`,
      'src/services/shipment-rollup.mjs': `export function summarizeColdChainShipment(items = []) {
  return { totalUnits: items.reduce((s, x) => s + x.qty, 0), totalDryIceGrams: 0, minRemainingShelfDays: null };
}
`,
      'src/models/warehouse.mjs': `export function makeWarehouse(id, region) { return { id, region }; }\n`,
      'src/audit/pick-log.mjs': `export function countPicks(xs) { return xs.length; }\n`,
      'src/cli/print-slip.mjs': `import { formatPackingSlipLine } from '../exporters/packing-slip.mjs';\nexport function renderSlip(xs) { return xs.map(formatPackingSlipLine).join('\\n'); }\n`,
      'src/store/lot-bin.mjs': `export function createLotBin() { const a = []; return { add(x) { a.push(x); }, list() { return [...a]; } }; }\n`,
      'src/index.mjs': `export { reserveAmbientLot, reserveChilledLot, reserveCryogenicLot } from './services/zone-allocator.mjs';
export { formatPackingSlipLine } from './exporters/packing-slip.mjs';
export { summarizeColdChainShipment } from './services/shipment-rollup.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { reserveAmbientLot, formatPackingSlipLine } from '../src/index.mjs';

const r = reserveAmbientLot('l100', 5, 90);
assert.ok(r);
assert.equal(typeof formatPackingSlipLine(r), 'string');
console.log('coldchain smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/coldchain-lot-token.mjs': `import { DRY_ICE_GRAMS_PER_UNIT } from '../contracts/thermal-zones.mjs';
import { assertUnits, assertLotCode } from '../validators/lot-guard.mjs';

export function buildColdChainLotToken({ lotCode, thermalZone, units, remainingShelfDays }) {
  const code = assertLotCode(lotCode);
  const qty = assertUnits(units);
  if (!Object.hasOwn(DRY_ICE_GRAMS_PER_UNIT, thermalZone)) {
    throw new Error(\`Invalid thermalZone: \${thermalZone}\`);
  }
  return {
    lotPickKey: \`\${thermalZone}:\${code}\`,
    thermalZone,
    reservedUnits: qty,
    remainingShelfDays: Math.max(0, Math.trunc(remainingShelfDays)),
    dryIceGrams: qty * DRY_ICE_GRAMS_PER_UNIT[thermalZone],
  };
}
`,
      'src/services/zone-allocator.mjs': `import { assertUnits, assertLotCode } from '../validators/lot-guard.mjs';
import { buildColdChainLotToken } from '../lib/coldchain-lot-token.mjs';

export function reserveAmbientLot(lotCode, qty, shelfDaysLeft) {
  return buildColdChainLotToken({ lotCode, thermalZone: 'AMBIENT', units: qty, remainingShelfDays: shelfDaysLeft });
}

export function reserveChilledLot(lotCode, qty, shelfDaysLeft) {
  return { lotId: assertLotCode(lotCode), zone: 'CHILLED', qty: assertUnits(qty), shelfDaysLeft };
}

export function reserveCryogenicLot(lotCode, qty, shelfDaysLeft) {
  return { lotId: assertLotCode(lotCode), zone: 'CRYOGENIC', qty: assertUnits(qty), shelfDaysLeft };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { reserveAmbientLot, reserveChilledLot, reserveCryogenicLot, formatPackingSlipLine, summarizeColdChainShipment } from './src/index.mjs';

const a = reserveAmbientLot('a1', 10, 120);   // ice=0
const b = reserveChilledLot('c2', 4, 30);     // ice=600
const c = reserveCryogenicLot('x9', 2, 14);   // ice=1200

assert.equal(formatPackingSlipLine(a), 'LOT=AMBIENT:A1|ZONE=AMBIENT|UNITS=10|ICE_G=0');
assert.equal(formatPackingSlipLine(b), 'LOT=CHILLED:C2|ZONE=CHILLED|UNITS=4|ICE_G=600');
assert.equal(formatPackingSlipLine(c), 'LOT=CRYOGENIC:X9|ZONE=CRYOGENIC|UNITS=2|ICE_G=1200');

assert.deepEqual(summarizeColdChainShipment([a, b, c]), {
  totalUnits: 16,
  totalDryIceGrams: 1800,
  minRemainingShelfDays: 14,
});
assert.deepEqual(summarizeColdChainShipment([]), {
  totalUnits: 0,
  totalDryIceGrams: 0,
  minRemainingShelfDays: null,
});
`,
    referencePatch: {
      'src/services/zone-allocator.mjs': `import { buildColdChainLotToken } from '../lib/coldchain-lot-token.mjs';

export function reserveAmbientLot(lotCode, qty, shelfDaysLeft) {
  return buildColdChainLotToken({ lotCode, thermalZone: 'AMBIENT', units: qty, remainingShelfDays: shelfDaysLeft });
}

export function reserveChilledLot(lotCode, qty, shelfDaysLeft) {
  return buildColdChainLotToken({ lotCode, thermalZone: 'CHILLED', units: qty, remainingShelfDays: shelfDaysLeft });
}

export function reserveCryogenicLot(lotCode, qty, shelfDaysLeft) {
  return buildColdChainLotToken({ lotCode, thermalZone: 'CRYOGENIC', units: qty, remainingShelfDays: shelfDaysLeft });
}
`,
      'src/exporters/packing-slip.mjs': `import { SLIP_PREFIX } from '../contracts/slip-header.mjs';

export function formatPackingSlipLine(token) {
  return \`\${SLIP_PREFIX}=\${token.lotPickKey}|ZONE=\${token.thermalZone}|UNITS=\${token.reservedUnits}|ICE_G=\${token.dryIceGrams}\`;
}
`,
      'src/services/shipment-rollup.mjs': `export function summarizeColdChainShipment(tokens = []) {
  if (tokens.length === 0) {
    return { totalUnits: 0, totalDryIceGrams: 0, minRemainingShelfDays: null };
  }
  return {
    totalUnits: tokens.reduce((s, t) => s + t.reservedUnits, 0),
    totalDryIceGrams: tokens.reduce((s, t) => s + t.dryIceGrams, 0),
    minRemainingShelfDays: Math.min(...tokens.map((t) => t.remainingShelfDays)),
  };
}
`,
    },
    altValidPatch: {
      'src/services/zone-allocator.mjs': `import { buildColdChainLotToken } from '../lib/coldchain-lot-token.mjs';
export const reserveAmbientLot = (l, q, d) => buildColdChainLotToken({ lotCode: l, thermalZone: 'AMBIENT', units: q, remainingShelfDays: d });
export const reserveChilledLot = (l, q, d) => buildColdChainLotToken({ lotCode: l, thermalZone: 'CHILLED', units: q, remainingShelfDays: d });
export const reserveCryogenicLot = (l, q, d) => buildColdChainLotToken({ lotCode: l, thermalZone: 'CRYOGENIC', units: q, remainingShelfDays: d });
`,
      'src/exporters/packing-slip.mjs': `export function formatPackingSlipLine(t) {
  return \`LOT=\${t.lotPickKey}|ZONE=\${t.thermalZone}|UNITS=\${t.reservedUnits}|ICE_G=\${t.dryIceGrams}\`;
}
`,
      'src/services/shipment-rollup.mjs': `export function summarizeColdChainShipment(xs = []) {
  if (!xs.length) return { totalUnits: 0, totalDryIceGrams: 0, minRemainingShelfDays: null };
  let u = 0, ice = 0, minD = Infinity;
  for (const x of xs) { u += x.reservedUnits; ice += x.dryIceGrams; if (x.remainingShelfDays < minD) minD = x.remainingShelfDays; }
  return { totalUnits: u, totalDryIceGrams: ice, minRemainingShelfDays: minD };
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/packing-slip.mjs': `export function formatPackingSlipLine(t) { return \`LOT=\${t.lotPickKey}|ZONE=\${t.thermalZone}|UNITS=\${t.reservedUnits}|ICE_G=\${t.dryIceGrams}\`; }\n`,
        'src/services/shipment-rollup.mjs': `export function summarizeColdChainShipment(xs = []) { return { totalUnits: xs.reduce((s, x) => s + (x.reservedUnits || 0), 0), totalDryIceGrams: 0, minRemainingShelfDays: null }; }\n`,
      },
      {
        'src/services/zone-allocator.mjs': `import { buildColdChainLotToken } from '../lib/coldchain-lot-token.mjs';
export const reserveAmbientLot = (l, q, d) => buildColdChainLotToken({ lotCode: l, thermalZone: 'AMBIENT', units: q, remainingShelfDays: d });
export const reserveChilledLot = (l, q, d) => buildColdChainLotToken({ lotCode: l, thermalZone: 'CHILLED', units: q, remainingShelfDays: d });
export const reserveCryogenicLot = (l, q, d) => ({ lotPickKey: l, thermalZone: 'CRYOGENIC', reservedUnits: q, remainingShelfDays: d, dryIceGrams: 0 });
`,
        'src/exporters/packing-slip.mjs': `export function formatPackingSlipLine(t) { return \`LOT=\${t.lotPickKey}|ZONE=\${t.thermalZone}|UNITS=\${t.reservedUnits}|ICE_G=\${t.dryIceGrams}\`; }\n`,
      },
      {
        'src/exporters/packing-slip.mjs': `export function formatPackingSlipLine() { return 'LOT=NONE'; }\n`,
        'src/services/shipment-rollup.mjs': `export function summarizeColdChainShipment() { return { totalUnits: 0, totalDryIceGrams: 0, minRemainingShelfDays: 0 }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: grid-demand-response-curtailment (14 files)
  // =========================================================================
  {
    id: 'grid-demand-response-curtailment',
    task: `# Task: Grid Demand-Response Curtailment-Token Migration Across Dispatch Modes, OpenADR Telemetry, & Rebate Settler

Complete the in-progress migration from legacy \`{ meterId, kwDrop }\` objects to curtailment settlement tokens constructed via your new helper module \`src/lib/curtailment-token.mjs\`:
1. **All 3 Dispatch Recorders in \`src/services/dr-dispatcher.mjs\` (\`recordVoluntaryCurtailment\`, \`recordPeakEmergencyCurtailment\`, \`recordFrequencySpinCurtailment\`):** Every method MUST construct its token via \`src/lib/curtailment-token.mjs\` (preserving exact returned property names, clamped non-negative \`verifiedDropWattHours\`, and incentive rate).
2. **OpenADR Telemetry Line (\`formatOpenAdrReportLine(token)\` in \`src/exporters/openadr-report.mjs\`):** Emit \`"ADR=<dispatchRef>|PROGRAM=<programTier>|WH=<verifiedDropWattHours>"\`.
3. **Utility Rebate Payout (\`computeTotalRebateCents(tokens)\` in \`src/services/rebate-settler.mjs\`):** Sum \`Math.round((token.verifiedDropWattHours / 1000) * token.incentiveCentsPerKwh)\` across all tokens.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'grid-dr-curtailment', type: 'module', private: true }, null, 2),
      'src/contracts/dr-programs.mjs': `export const PROGRAM_INCENTIVE_CENTS_PER_KWH = Object.freeze({ VOLUNTARY: 40, PEAK_EMERGENCY: 125, FREQ_SPIN: 200 });\n`,
      'src/contracts/adr-prefix.mjs': `export const ADR_PREFIX = 'ADR';\n`,
      'src/validators/meter-guard.mjs': `export function assertMeterId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('meterId required');
  return id.trim().toUpperCase();
}
export function assertMinutes(m) {
  if (!Number.isInteger(m) || m <= 0) throw new Error('durationMinutes must be positive integer');
  return m;
}
`,
      'src/services/dr-dispatcher.mjs': `import { assertMeterId } from '../validators/meter-guard.mjs';

export function recordVoluntaryCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return { meterId: assertMeterId(meterId), tier: 'VOLUNTARY', kwDrop: Math.max(0, baselineKw - actualKw), durationMinutes };
}

export function recordPeakEmergencyCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return { meterId: assertMeterId(meterId), tier: 'PEAK_EMERGENCY', kwDrop: Math.max(0, baselineKw - actualKw), durationMinutes };
}

export function recordFrequencySpinCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return { meterId: assertMeterId(meterId), tier: 'FREQ_SPIN', kwDrop: Math.max(0, baselineKw - actualKw), durationMinutes };
}
`,
      'src/exporters/openadr-report.mjs': `import { ADR_PREFIX } from '../contracts/adr-prefix.mjs';

export function formatOpenAdrReportLine(rec) {
  return \`\${ADR_PREFIX}=\${rec.meterId}|KW=\${rec.kwDrop}\`;
}
`,
      'src/services/rebate-settler.mjs': `export function computeTotalRebateCents(recs = []) {
  return recs.reduce((s, r) => s + Math.round(r.kwDrop * 50), 0);
}
`,
      'src/models/substation.mjs': `export function makeSubstation(id, zone) { return { id, zone }; }\n`,
      'src/audit/dr-audit.mjs': `export function countDispatches(xs) { return xs.length; }\n`,
      'src/cli/print-adr.mjs': `import { formatOpenAdrReportLine } from '../exporters/openadr-report.mjs';\nexport function renderAdr(xs) { return xs.map(formatOpenAdrReportLine).join('\\n'); }\n`,
      'src/store/dispatch-log.mjs': `export function createDispatchLog() { const a = []; return { push(x) { a.push(x); }, all() { return [...a]; } }; }\n`,
      'src/index.mjs': `export { recordVoluntaryCurtailment, recordPeakEmergencyCurtailment, recordFrequencySpinCurtailment } from './services/dr-dispatcher.mjs';
export { formatOpenAdrReportLine } from './exporters/openadr-report.mjs';
export { computeTotalRebateCents } from './services/rebate-settler.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { recordVoluntaryCurtailment, formatOpenAdrReportLine } from '../src/index.mjs';

const t = recordVoluntaryCurtailment('mtr_1', 100, 60, 30);
assert.ok(t);
assert.equal(typeof formatOpenAdrReportLine(t), 'string');
console.log('grid dr smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/curtailment-token.mjs': `import { PROGRAM_INCENTIVE_CENTS_PER_KWH } from '../contracts/dr-programs.mjs';
import { assertMeterId, assertMinutes } from '../validators/meter-guard.mjs';

export function buildCurtailmentToken({ meterId, programTier, baselineKw, actualKw, durationMinutes }) {
  const mId = assertMeterId(meterId);
  const mins = assertMinutes(durationMinutes);
  const rate = PROGRAM_INCENTIVE_CENTS_PER_KWH[programTier];
  if (!rate) throw new Error(\`Unknown programTier: \${programTier}\`);
  const dropKw = Math.max(0, baselineKw - actualKw);
  const verifiedDropWattHours = Math.round((dropKw * 1000 * mins) / 60);
  return {
    dispatchRef: \`\${mId}@\${programTier}\`,
    programTier,
    verifiedDropWattHours,
    incentiveCentsPerKwh: rate,
  };
}
`,
      'src/services/dr-dispatcher.mjs': `import { assertMeterId } from '../validators/meter-guard.mjs';
import { buildCurtailmentToken } from '../lib/curtailment-token.mjs';

export function recordVoluntaryCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return buildCurtailmentToken({ meterId, programTier: 'VOLUNTARY', baselineKw, actualKw, durationMinutes });
}

export function recordPeakEmergencyCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return { meterId: assertMeterId(meterId), tier: 'PEAK_EMERGENCY', kwDrop: Math.max(0, baselineKw - actualKw), durationMinutes };
}

export function recordFrequencySpinCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return { meterId: assertMeterId(meterId), tier: 'FREQ_SPIN', kwDrop: Math.max(0, baselineKw - actualKw), durationMinutes };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { recordVoluntaryCurtailment, recordPeakEmergencyCurtailment, recordFrequencySpinCurtailment, formatOpenAdrReportLine, computeTotalRebateCents } from './src/index.mjs';

const v = recordVoluntaryCurtailment('m1', 50, 30, 30);      // 20kW * 0.5h = 10000 Wh -> 10 kWh * 40c = 400c
const p = recordPeakEmergencyCurtailment('m2', 100, 20, 15); // 80kW * 0.25h = 20000 Wh -> 20 kWh * 125c = 2500c
const f = recordFrequencySpinCurtailment('m3', 40, 10, 10);  // 30kW * 1/6h = 5000 Wh -> 5 kWh * 200c = 1000c

assert.equal(formatOpenAdrReportLine(v), 'ADR=M1@VOLUNTARY|PROGRAM=VOLUNTARY|WH=10000');
assert.equal(formatOpenAdrReportLine(p), 'ADR=M2@PEAK_EMERGENCY|PROGRAM=PEAK_EMERGENCY|WH=20000');
assert.equal(formatOpenAdrReportLine(f), 'ADR=M3@FREQ_SPIN|PROGRAM=FREQ_SPIN|WH=5000');
assert.equal(computeTotalRebateCents([v, p, f]), 3900);
`,
    referencePatch: {
      'src/services/dr-dispatcher.mjs': `import { buildCurtailmentToken } from '../lib/curtailment-token.mjs';

export function recordVoluntaryCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return buildCurtailmentToken({ meterId, programTier: 'VOLUNTARY', baselineKw, actualKw, durationMinutes });
}

export function recordPeakEmergencyCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return buildCurtailmentToken({ meterId, programTier: 'PEAK_EMERGENCY', baselineKw, actualKw, durationMinutes });
}

export function recordFrequencySpinCurtailment(meterId, baselineKw, actualKw, durationMinutes) {
  return buildCurtailmentToken({ meterId, programTier: 'FREQ_SPIN', baselineKw, actualKw, durationMinutes });
}
`,
      'src/exporters/openadr-report.mjs': `import { ADR_PREFIX } from '../contracts/adr-prefix.mjs';

export function formatOpenAdrReportLine(token) {
  return \`\${ADR_PREFIX}=\${token.dispatchRef}|PROGRAM=\${token.programTier}|WH=\${token.verifiedDropWattHours}\`;
}
`,
      'src/services/rebate-settler.mjs': `export function computeTotalRebateCents(tokens = []) {
  return tokens.reduce(
    (sum, t) => sum + Math.round((t.verifiedDropWattHours / 1000) * t.incentiveCentsPerKwh),
    0
  );
}
`,
    },
    altValidPatch: {
      'src/services/dr-dispatcher.mjs': `import { buildCurtailmentToken } from '../lib/curtailment-token.mjs';
export const recordVoluntaryCurtailment = (m, b, a, d) => buildCurtailmentToken({ meterId: m, programTier: 'VOLUNTARY', baselineKw: b, actualKw: a, durationMinutes: d });
export const recordPeakEmergencyCurtailment = (m, b, a, d) => buildCurtailmentToken({ meterId: m, programTier: 'PEAK_EMERGENCY', baselineKw: b, actualKw: a, durationMinutes: d });
export const recordFrequencySpinCurtailment = (m, b, a, d) => buildCurtailmentToken({ meterId: m, programTier: 'FREQ_SPIN', baselineKw: b, actualKw: a, durationMinutes: d });
`,
      'src/exporters/openadr-report.mjs': `export function formatOpenAdrReportLine(t) {
  return \`ADR=\${t.dispatchRef}|PROGRAM=\${t.programTier}|WH=\${t.verifiedDropWattHours}\`;
}
`,
      'src/services/rebate-settler.mjs': `export function computeTotalRebateCents(xs = []) {
  let c = 0;
  for (const x of xs) c += Math.round((x.verifiedDropWattHours / 1000) * x.incentiveCentsPerKwh);
  return c;
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/openadr-report.mjs': `export function formatOpenAdrReportLine(t) { return \`ADR=\${t.dispatchRef}|PROGRAM=\${t.programTier}|WH=\${t.verifiedDropWattHours}\`; }\n`,
        'src/services/rebate-settler.mjs': `export function computeTotalRebateCents(xs = []) { return xs.reduce((s, x) => s + (x.verifiedDropWattHours || 0), 0); }\n`,
      },
      {
        'src/services/dr-dispatcher.mjs': `import { buildCurtailmentToken } from '../lib/curtailment-token.mjs';
export const recordVoluntaryCurtailment = (m, b, a, d) => buildCurtailmentToken({ meterId: m, programTier: 'VOLUNTARY', baselineKw: b, actualKw: a, durationMinutes: d });
export const recordPeakEmergencyCurtailment = (m, b, a, d) => buildCurtailmentToken({ meterId: m, programTier: 'PEAK_EMERGENCY', baselineKw: b, actualKw: a, durationMinutes: d });
export const recordFrequencySpinCurtailment = (m) => ({ dispatchRef: m, programTier: 'FREQ_SPIN', verifiedDropWattHours: 0, incentiveCentsPerKwh: 200 });
`,
        'src/exporters/openadr-report.mjs': `export function formatOpenAdrReportLine(t) { return \`ADR=\${t.dispatchRef}|PROGRAM=\${t.programTier}|WH=\${t.verifiedDropWattHours}\`; }\n`,
      },
      {
        'src/exporters/openadr-report.mjs': `export function formatOpenAdrReportLine() { return 'ADR=NONE'; }\n`,
        'src/services/rebate-settler.mjs': `export function computeTotalRebateCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: cdn-surrogate-key-purge-fanout (14 files)
  // =========================================================================
  {
    id: 'cdn-surrogate-key-purge-fanout',
    task: `# Task: Edge CDN Surrogate-Purge Token Migration Across Invalidation Modes, POP Gossip Frame, & Bandwidth Cost Estimator

Complete the in-progress migration from legacy \`{ tag, soft }\` objects to surrogate-purge envelopes constructed via your new helper module \`src/lib/surrogate-purge-token.mjs\`:
1. **All 3 Purge Builders in \`src/services/purge-issuer.mjs\` (\`issueStaleWhileRevalidatePurge\`, \`issueHardEvictPurge\`, \`issueLegalTakedownPurge\`):** Every method MUST construct its envelope via \`src/lib/surrogate-purge-token.mjs\` (preserving exact returned property names, normalized surrogate key, and POP fanout count).
2. **POP Gossip Wire Frame (\`encodePopGossipFrame(token)\` in \`src/exporters/pop-gossip.mjs\`):** Emit \`"PURGE:<purgeScope>:<normalizedTag>:POPS=<targetPopCount>"\`.
3. **Origin Refill Cost (\`estimateRefillMegabytes(tokens, avgObjectKb)\` in \`src/services/refill-estimator.mjs\`):** Sum \`token.targetPopCount * token.refillFactor * avgObjectKb\` across all tokens and divide by \`1024\`, rounded to 2 decimal places (\`Number((totalKb / 1024).toFixed(2))\`).`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'cdn-surrogate-purge', type: 'module', private: true }, null, 2),
      'src/contracts/purge-scopes.mjs': `export const SCOPE_POP_TARGETS = Object.freeze({ SWR_SOFT: 64, HARD_EVICT: 128, LEGAL_TAKEDOWN: 256 });
export const SCOPE_REFILL_FACTOR = Object.freeze({ SWR_SOFT: 0.25, HARD_EVICT: 1.0, LEGAL_TAKEDOWN: 1.0 });
`,
      'src/contracts/gossip-prefix.mjs': `export const GOSSIP_PREFIX = 'PURGE';\n`,
      'src/validators/tag-guard.mjs': `export function normalizeSurrogateTag(tag) {
  const s = String(tag || '').trim().toLowerCase();
  if (!/^[a-z0-9:_-]+$/.test(s)) throw new Error('Invalid surrogate tag');
  return s;
}
`,
      'src/services/purge-issuer.mjs': `import { normalizeSurrogateTag } from '../validators/tag-guard.mjs';

export function issueStaleWhileRevalidatePurge(tag) {
  return { tag: normalizeSurrogateTag(tag), scope: 'SWR_SOFT' };
}

export function issueHardEvictPurge(tag) {
  return { tag: normalizeSurrogateTag(tag), scope: 'HARD_EVICT' };
}

export function issueLegalTakedownPurge(tag) {
  return { tag: normalizeSurrogateTag(tag), scope: 'LEGAL_TAKEDOWN' };
}
`,
      'src/exporters/pop-gossip.mjs': `import { GOSSIP_PREFIX } from '../contracts/gossip-prefix.mjs';

export function encodePopGossipFrame(item) {
  return \`\${GOSSIP_PREFIX}:\${item.scope}:\${item.tag}\`;
}
`,
      'src/services/refill-estimator.mjs': `export function estimateRefillMegabytes(items = [], avgKb = 64) {
  return Number(((items.length * avgKb) / 1024).toFixed(2));
}
`,
      'src/models/pop-node.mjs': `export function makePop(iata, tier) { return { iata, tier }; }\n`,
      'src/audit/purge-log.mjs': `export function countPurges(xs) { return xs.length; }\n`,
      'src/cli/print-gossip.mjs': `import { encodePopGossipFrame } from '../exporters/pop-gossip.mjs';\nexport function renderFrames(xs) { return xs.map(encodePopGossipFrame).join('\\n'); }\n`,
      'src/store/purge-queue.mjs': `export function createPurgeQueue() { const q = []; return { push(x) { q.push(x); }, all() { return [...q]; } }; }\n`,
      'src/index.mjs': `export { issueStaleWhileRevalidatePurge, issueHardEvictPurge, issueLegalTakedownPurge } from './services/purge-issuer.mjs';
export { encodePopGossipFrame } from './exporters/pop-gossip.mjs';
export { estimateRefillMegabytes } from './services/refill-estimator.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { issueStaleWhileRevalidatePurge, encodePopGossipFrame } from '../src/index.mjs';

const p = issueStaleWhileRevalidatePurge('Product:99');
assert.ok(p);
assert.equal(typeof encodePopGossipFrame(p), 'string');
console.log('cdn purge smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/surrogate-purge-token.mjs': `import { SCOPE_POP_TARGETS, SCOPE_REFILL_FACTOR } from '../contracts/purge-scopes.mjs';
import { normalizeSurrogateTag } from '../validators/tag-guard.mjs';

export function buildSurrogatePurgeToken({ rawTag, purgeScope }) {
  const normalizedTag = normalizeSurrogateTag(rawTag);
  const pops = SCOPE_POP_TARGETS[purgeScope];
  if (!pops) throw new Error(\`Invalid purgeScope: \${purgeScope}\`);
  return {
    normalizedTag,
    purgeScope,
    targetPopCount: pops,
    refillFactor: SCOPE_REFILL_FACTOR[purgeScope],
  };
}
`,
      'src/services/purge-issuer.mjs': `import { normalizeSurrogateTag } from '../validators/tag-guard.mjs';
import { buildSurrogatePurgeToken } from '../lib/surrogate-purge-token.mjs';

export function issueStaleWhileRevalidatePurge(tag) {
  return buildSurrogatePurgeToken({ rawTag: tag, purgeScope: 'SWR_SOFT' });
}

export function issueHardEvictPurge(tag) {
  return { tag: normalizeSurrogateTag(tag), scope: 'HARD_EVICT' };
}

export function issueLegalTakedownPurge(tag) {
  return { tag: normalizeSurrogateTag(tag), scope: 'LEGAL_TAKEDOWN' };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { issueStaleWhileRevalidatePurge, issueHardEvictPurge, issueLegalTakedownPurge, encodePopGossipFrame, estimateRefillMegabytes } from './src/index.mjs';

const swr = issueStaleWhileRevalidatePurge('SKU:10'); // 64 * 0.25 = 16
const hrd = issueHardEvictPurge('SKU:20');            // 128 * 1.0 = 128
const lgl = issueLegalTakedownPurge('DMCA:7');        // 256 * 1.0 = 256

assert.equal(encodePopGossipFrame(swr), 'PURGE:SWR_SOFT:sku:10:POPS=64');
assert.equal(encodePopGossipFrame(hrd), 'PURGE:HARD_EVICT:sku:20:POPS=128');
assert.equal(encodePopGossipFrame(lgl), 'PURGE:LEGAL_TAKEDOWN:dmca:7:POPS=256');

// (16 + 128 + 256) * 128 KB = 400 * 128 = 51200 KB / 1024 = 50 MB
assert.equal(estimateRefillMegabytes([swr, hrd, lgl], 128), 50);
`,
    referencePatch: {
      'src/services/purge-issuer.mjs': `import { buildSurrogatePurgeToken } from '../lib/surrogate-purge-token.mjs';

export function issueStaleWhileRevalidatePurge(tag) {
  return buildSurrogatePurgeToken({ rawTag: tag, purgeScope: 'SWR_SOFT' });
}

export function issueHardEvictPurge(tag) {
  return buildSurrogatePurgeToken({ rawTag: tag, purgeScope: 'HARD_EVICT' });
}

export function issueLegalTakedownPurge(tag) {
  return buildSurrogatePurgeToken({ rawTag: tag, purgeScope: 'LEGAL_TAKEDOWN' });
}
`,
      'src/exporters/pop-gossip.mjs': `import { GOSSIP_PREFIX } from '../contracts/gossip-prefix.mjs';

export function encodePopGossipFrame(token) {
  return \`\${GOSSIP_PREFIX}:\${token.purgeScope}:\${token.normalizedTag}:POPS=\${token.targetPopCount}\`;
}
`,
      'src/services/refill-estimator.mjs': `export function estimateRefillMegabytes(tokens = [], avgObjectKb = 64) {
  const totalKb = tokens.reduce(
    (sum, t) => sum + t.targetPopCount * t.refillFactor * avgObjectKb,
    0
  );
  return Number((totalKb / 1024).toFixed(2));
}
`,
    },
    altValidPatch: {
      'src/services/purge-issuer.mjs': `import { buildSurrogatePurgeToken } from '../lib/surrogate-purge-token.mjs';
export const issueStaleWhileRevalidatePurge = (t) => buildSurrogatePurgeToken({ rawTag: t, purgeScope: 'SWR_SOFT' });
export const issueHardEvictPurge = (t) => buildSurrogatePurgeToken({ rawTag: t, purgeScope: 'HARD_EVICT' });
export const issueLegalTakedownPurge = (t) => buildSurrogatePurgeToken({ rawTag: t, purgeScope: 'LEGAL_TAKEDOWN' });
`,
      'src/exporters/pop-gossip.mjs': `export function encodePopGossipFrame(t) {
  return \`PURGE:\${t.purgeScope}:\${t.normalizedTag}:POPS=\${t.targetPopCount}\`;
}
`,
      'src/services/refill-estimator.mjs': `export function estimateRefillMegabytes(xs = [], kb = 64) {
  let acc = 0;
  for (const x of xs) acc += x.targetPopCount * x.refillFactor * kb;
  return Number((acc / 1024).toFixed(2));
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/pop-gossip.mjs': `export function encodePopGossipFrame(t) { return \`PURGE:\${t.purgeScope}:\${t.normalizedTag}:POPS=\${t.targetPopCount}\`; }\n`,
        'src/services/refill-estimator.mjs': `export function estimateRefillMegabytes(xs = [], kb = 64) { return Number(((xs.length * kb) / 1024).toFixed(2)); }\n`,
      },
      {
        'src/services/purge-issuer.mjs': `import { buildSurrogatePurgeToken } from '../lib/surrogate-purge-token.mjs';
export const issueStaleWhileRevalidatePurge = (t) => buildSurrogatePurgeToken({ rawTag: t, purgeScope: 'SWR_SOFT' });
export const issueHardEvictPurge = (t) => buildSurrogatePurgeToken({ rawTag: t, purgeScope: 'HARD_EVICT' });
export const issueLegalTakedownPurge = (t) => ({ normalizedTag: t, purgeScope: 'LEGAL_TAKEDOWN', targetPopCount: 0, refillFactor: 0 });
`,
        'src/exporters/pop-gossip.mjs': `export function encodePopGossipFrame(t) { return \`PURGE:\${t.purgeScope}:\${t.normalizedTag}:POPS=\${t.targetPopCount}\`; }\n`,
      },
      {
        'src/exporters/pop-gossip.mjs': `export function encodePopGossipFrame() { return 'PURGE'; }\n`,
        'src/services/refill-estimator.mjs': `export function estimateRefillMegabytes() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: clinical-trial-cohort-randomizer (14 files)
  // =========================================================================
  {
    id: 'clinical-trial-cohort-randomizer',
    task: `# Task: Clinical Trial Blinded Vial-Allocation Migration Across Arm Assigners, Pharmacy Dispense Label, & Site Drug Inventory

Complete the in-progress migration from legacy \`{ patientId, arm }\` objects to blinded vial-allocation envelopes constructed via your new helper module \`src/lib/blinded-vial-envelope.mjs\`:
1. **All 3 Cohort Assigners in \`src/services/cohort-assigner.mjs\` (\`assignPlaceboControl\`, \`assignLowDoseCohort\`, \`assignHighDoseCohort\`):** Every method MUST construct its envelope via \`src/lib/blinded-vial-envelope.mjs\` (preserving exact returned property names, blinded kit prefix, and cycle vial count).
2. **Blinded Pharmacy Label (\`formatBlindedDispenseLabel(env)\` in \`src/exporters/pharmacy-label.mjs\`):** Emit \`"SITE=<siteCode>|SUBJECT=<subjectId>|KIT=<blindedKitCode>|VIALS=<vialsPerCycle>"\` (NEVER leaking unblinded \`cohortKey\` in the pharmacy label!).
3. **Depot Vial Requisition (\`sumRequiredDepotVials(envelopes, cyclesCount)\` in \`src/services/depot-planner.mjs\`):** Sum \`env.vialsPerCycle * cyclesCount\` across all envelopes.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'clinical-trial-randomizer', type: 'module', private: true }, null, 2),
      'src/contracts/cohort-kits.mjs': `export const COHORT_BLIND_PREFIX = Object.freeze({ PLACEBO: 'KIT-A0', LOW_DOSE: 'KIT-B1', HIGH_DOSE: 'KIT-C2' });
export const COHORT_VIALS_PER_CYCLE = Object.freeze({ PLACEBO: 2, LOW_DOSE: 2, HIGH_DOSE: 4 });
`,
      'src/contracts/label-prefix.mjs': `export const LABEL_SITE_KEY = 'SITE';\n`,
      'src/validators/subject-guard.mjs': `export function assertSiteCode(s) {
  const c = String(s || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,6}$/.test(c)) throw new Error('Invalid siteCode');
  return c;
}
export function assertSubjectId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('subjectId required');
  return id.trim();
}
`,
      'src/services/cohort-assigner.mjs': `import { assertSiteCode, assertSubjectId } from '../validators/subject-guard.mjs';

export function assignPlaceboControl(siteCode, subjectId, seqNo) {
  return { site: assertSiteCode(siteCode), patientId: assertSubjectId(subjectId), arm: 'PLACEBO', seqNo };
}

export function assignLowDoseCohort(siteCode, subjectId, seqNo) {
  return { site: assertSiteCode(siteCode), patientId: assertSubjectId(subjectId), arm: 'LOW_DOSE', seqNo };
}

export function assignHighDoseCohort(siteCode, subjectId, seqNo) {
  return { site: assertSiteCode(siteCode), patientId: assertSubjectId(subjectId), arm: 'HIGH_DOSE', seqNo };
}
`,
      'src/exporters/pharmacy-label.mjs': `import { LABEL_SITE_KEY } from '../contracts/label-prefix.mjs';

export function formatBlindedDispenseLabel(rec) {
  return \`\${LABEL_SITE_KEY}=\${rec.site}|PATIENT=\${rec.patientId}\`;
}
`,
      'src/services/depot-planner.mjs': `export function sumRequiredDepotVials(recs = [], cycles = 1) {
  return recs.length * cycles;
}
`,
      'src/models/trial-site.mjs': `export function makeTrialSite(code, country) { return { code, country }; }\n`,
      'src/audit/enrollment-log.mjs': `export function countEnrolled(xs) { return xs.length; }\n`,
      'src/cli/print-labels.mjs': `import { formatBlindedDispenseLabel } from '../exporters/pharmacy-label.mjs';\nexport function renderLabels(xs) { return xs.map(formatBlindedDispenseLabel).join('\\n'); }\n`,
      'src/store/randomization-table.mjs': `export function createRandLog() { const r = []; return { push(x) { r.push(x); }, all() { return [...r]; } }; }\n`,
      'src/index.mjs': `export { assignPlaceboControl, assignLowDoseCohort, assignHighDoseCohort } from './services/cohort-assigner.mjs';
export { formatBlindedDispenseLabel } from './exporters/pharmacy-label.mjs';
export { sumRequiredDepotVials } from './services/depot-planner.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { assignPlaceboControl, formatBlindedDispenseLabel } from '../src/index.mjs';

const a = assignPlaceboControl('bos01', 'sub_1', 7);
assert.ok(a);
assert.equal(typeof formatBlindedDispenseLabel(a), 'string');
console.log('clinical trial smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/blinded-vial-envelope.mjs': `import { COHORT_BLIND_PREFIX, COHORT_VIALS_PER_CYCLE } from '../contracts/cohort-kits.mjs';
import { assertSiteCode, assertSubjectId } from '../validators/subject-guard.mjs';

export function buildBlindedVialEnvelope({ siteCode, subjectId, cohortKey, seqNo }) {
  const site = assertSiteCode(siteCode);
  const subj = assertSubjectId(subjectId);
  const prefix = COHORT_BLIND_PREFIX[cohortKey];
  if (!prefix) throw new Error(\`Invalid cohortKey: \${cohortKey}\`);
  return {
    siteCode: site,
    subjectId: subj,
    blindedKitCode: \`\${prefix}-\${String(seqNo).padStart(4, '0')}\`,
    vialsPerCycle: COHORT_VIALS_PER_CYCLE[cohortKey],
  };
}
`,
      'src/services/cohort-assigner.mjs': `import { assertSiteCode, assertSubjectId } from '../validators/subject-guard.mjs';
import { buildBlindedVialEnvelope } from '../lib/blinded-vial-envelope.mjs';

export function assignPlaceboControl(siteCode, subjectId, seqNo) {
  return buildBlindedVialEnvelope({ siteCode, subjectId, cohortKey: 'PLACEBO', seqNo });
}

export function assignLowDoseCohort(siteCode, subjectId, seqNo) {
  return { site: assertSiteCode(siteCode), patientId: assertSubjectId(subjectId), arm: 'LOW_DOSE', seqNo };
}

export function assignHighDoseCohort(siteCode, subjectId, seqNo) {
  return { site: assertSiteCode(siteCode), patientId: assertSubjectId(subjectId), arm: 'HIGH_DOSE', seqNo };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { assignPlaceboControl, assignLowDoseCohort, assignHighDoseCohort, formatBlindedDispenseLabel, sumRequiredDepotVials } from './src/index.mjs';

const p = assignPlaceboControl('bos01', 'subj_1', 1);   // 2 vials
const l = assignLowDoseCohort('bos01', 'subj_2', 12);   // 2 vials
const h = assignHighDoseCohort('nyc02', 'subj_3', 105); // 4 vials

assert.equal(formatBlindedDispenseLabel(p), 'SITE=BOS01|SUBJECT=subj_1|KIT=KIT-A0-0001|VIALS=2');
assert.equal(formatBlindedDispenseLabel(l), 'SITE=BOS01|SUBJECT=subj_2|KIT=KIT-B1-0012|VIALS=2');
assert.equal(formatBlindedDispenseLabel(h), 'SITE=NYC02|SUBJECT=subj_3|KIT=KIT-C2-0105|VIALS=4');

assert.equal(sumRequiredDepotVials([p, l, h], 6), 48);
`,
    referencePatch: {
      'src/services/cohort-assigner.mjs': `import { buildBlindedVialEnvelope } from '../lib/blinded-vial-envelope.mjs';

export function assignPlaceboControl(siteCode, subjectId, seqNo) {
  return buildBlindedVialEnvelope({ siteCode, subjectId, cohortKey: 'PLACEBO', seqNo });
}

export function assignLowDoseCohort(siteCode, subjectId, seqNo) {
  return buildBlindedVialEnvelope({ siteCode, subjectId, cohortKey: 'LOW_DOSE', seqNo });
}

export function assignHighDoseCohort(siteCode, subjectId, seqNo) {
  return buildBlindedVialEnvelope({ siteCode, subjectId, cohortKey: 'HIGH_DOSE', seqNo });
}
`,
      'src/exporters/pharmacy-label.mjs': `import { LABEL_SITE_KEY } from '../contracts/label-prefix.mjs';

export function formatBlindedDispenseLabel(env) {
  return \`\${LABEL_SITE_KEY}=\${env.siteCode}|SUBJECT=\${env.subjectId}|KIT=\${env.blindedKitCode}|VIALS=\${env.vialsPerCycle}\`;
}
`,
      'src/services/depot-planner.mjs': `export function sumRequiredDepotVials(envelopes = [], cyclesCount = 1) {
  return envelopes.reduce((sum, e) => sum + e.vialsPerCycle * cyclesCount, 0);
}
`,
    },
    altValidPatch: {
      'src/services/cohort-assigner.mjs': `import { buildBlindedVialEnvelope } from '../lib/blinded-vial-envelope.mjs';
export const assignPlaceboControl = (s, u, n) => buildBlindedVialEnvelope({ siteCode: s, subjectId: u, cohortKey: 'PLACEBO', seqNo: n });
export const assignLowDoseCohort = (s, u, n) => buildBlindedVialEnvelope({ siteCode: s, subjectId: u, cohortKey: 'LOW_DOSE', seqNo: n });
export const assignHighDoseCohort = (s, u, n) => buildBlindedVialEnvelope({ siteCode: s, subjectId: u, cohortKey: 'HIGH_DOSE', seqNo: n });
`,
      'src/exporters/pharmacy-label.mjs': `export function formatBlindedDispenseLabel(e) {
  return \`SITE=\${e.siteCode}|SUBJECT=\${e.subjectId}|KIT=\${e.blindedKitCode}|VIALS=\${e.vialsPerCycle}\`;
}
`,
      'src/services/depot-planner.mjs': `export function sumRequiredDepotVials(xs = [], c = 1) {
  let v = 0;
  for (const x of xs) v += x.vialsPerCycle * c;
  return v;
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/pharmacy-label.mjs': `export function formatBlindedDispenseLabel(e) { return \`SITE=\${e.siteCode}|SUBJECT=\${e.subjectId}|KIT=\${e.blindedKitCode}|VIALS=\${e.vialsPerCycle}\`; }\n`,
        'src/services/depot-planner.mjs': `export function sumRequiredDepotVials(xs = [], c = 1) { return xs.length * c; }\n`,
      },
      {
        'src/services/cohort-assigner.mjs': `import { buildBlindedVialEnvelope } from '../lib/blinded-vial-envelope.mjs';
export const assignPlaceboControl = (s, u, n) => buildBlindedVialEnvelope({ siteCode: s, subjectId: u, cohortKey: 'PLACEBO', seqNo: n });
export const assignLowDoseCohort = (s, u, n) => buildBlindedVialEnvelope({ siteCode: s, subjectId: u, cohortKey: 'LOW_DOSE', seqNo: n });
export const assignHighDoseCohort = (s, u) => ({ siteCode: s, subjectId: u, blindedKitCode: 'NONE', vialsPerCycle: 0 });
`,
        'src/exporters/pharmacy-label.mjs': `export function formatBlindedDispenseLabel(e) { return \`SITE=\${e.siteCode}|SUBJECT=\${e.subjectId}|KIT=\${e.blindedKitCode}|VIALS=\${e.vialsPerCycle}\`; }\n`,
      },
      {
        'src/exporters/pharmacy-label.mjs': `export function formatBlindedDispenseLabel() { return 'SITE=NONE'; }\n`,
        'src/services/depot-planner.mjs': `export function sumRequiredDepotVials() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: customs-hs6-de-minimis-tariff (14 files)
  // =========================================================================
  {
    id: 'customs-hs6-de-minimis-tariff',
    task: `# Task: Customs HS6 Landed-Duty Envelope Migration Across Tariff Schedules, Broker EDI Line, & Manifest Duty Totalizer

Complete the in-progress migration from legacy \`{ hs6, declaredCents }\` objects to landed-duty assessment envelopes constructed via your new helper module \`src/lib/hs6-duty-envelope.mjs\`:
1. **All 3 Schedule Assessors in \`src/services/tariff-assessor.mjs\` (\`assessMfnStandardLine\`, \`assessPreferentialFtaLine\`, \`assessAntiDumpingLine\`):** Every method MUST construct its envelope via \`src/lib/hs6-duty-envelope.mjs\` (preserving exact returned property names, de-minimis exemption check, and merchandising processing fee).
2. **Broker ABI EDI Segment (\`formatBrokerEdiSegment(env)\` in \`src/exporters/broker-edi.mjs\`):** Emit \`"ABI*<hs6Code>*<tariffRegime>*DUTY=<assessedDutyCents>*MPF=<processingFeeCents>"\`.
3. **Manifest Landed Cost (\`sumManifestLandedCents(envelopes)\` in \`src/services/manifest-totalizer.mjs\`):** Sum \`cifValueCents + assessedDutyCents + processingFeeCents\` across all envelopes.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'customs-hs6-tariff', type: 'module', private: true }, null, 2),
      'src/contracts/tariff-regimes.mjs': `export const REGIME_DUTY_BPS = Object.freeze({ MFN_STD: 650, FTA_PREF: 0, ANTI_DUMPING: 2800 });
export const REGIME_MPF_CENTS = Object.freeze({ MFN_STD: 2500, FTA_PREF: 0, ANTI_DUMPING: 4500 });
export const DE_MINIMIS_THRESHOLD_CENTS = 80000;
`,
      'src/contracts/edi-prefix.mjs': `export const ABI_PREFIX = 'ABI';\n`,
      'src/validators/hs-guard.mjs': `export function assertHs6(code) {
  const s = String(code || '').replace(/\\./g, '').trim();
  if (!/^\\d{6}$/.test(s)) throw new Error('Expected 6-digit HS6 code');
  return s;
}
export function assertCifCents(c) {
  if (!Number.isInteger(c) || c <= 0) throw new Error('cifValueCents must be positive integer');
  return c;
}
`,
      'src/services/tariff-assessor.mjs': `import { assertHs6, assertCifCents } from '../validators/hs-guard.mjs';

export function assessMfnStandardLine(hsCode, cifCents) {
  return { hs6: assertHs6(hsCode), regime: 'MFN_STD', declaredCents: assertCifCents(cifCents) };
}

export function assessPreferentialFtaLine(hsCode, cifCents) {
  return { hs6: assertHs6(hsCode), regime: 'FTA_PREF', declaredCents: assertCifCents(cifCents) };
}

export function assessAntiDumpingLine(hsCode, cifCents) {
  return { hs6: assertHs6(hsCode), regime: 'ANTI_DUMPING', declaredCents: assertCifCents(cifCents) };
}
`,
      'src/exporters/broker-edi.mjs': `import { ABI_PREFIX } from '../contracts/edi-prefix.mjs';

export function formatBrokerEdiSegment(line) {
  return \`\${ABI_PREFIX}*\${line.hs6}*\${line.declaredCents}\`;
}
`,
      'src/services/manifest-totalizer.mjs': `export function sumManifestLandedCents(lines = []) {
  return lines.reduce((s, l) => s + l.declaredCents, 0);
}
`,
      'src/models/consignment.mjs': `export function makeConsignment(awb, origin) { return { awb, origin }; }\n`,
      'src/audit/customs-log.mjs': `export function countLines(xs) { return xs.length; }\n`,
      'src/cli/print-edi.mjs': `import { formatBrokerEdiSegment } from '../exporters/broker-edi.mjs';\nexport function renderEdi(xs) { return xs.map(formatBrokerEdiSegment).join('\\n'); }\n`,
      'src/store/entry-bag.mjs': `export function createEntryBag() { const a = []; return { push(x) { a.push(x); }, all() { return [...a]; } }; }\n`,
      'src/index.mjs': `export { assessMfnStandardLine, assessPreferentialFtaLine, assessAntiDumpingLine } from './services/tariff-assessor.mjs';
export { formatBrokerEdiSegment } from './exporters/broker-edi.mjs';
export { sumManifestLandedCents } from './services/manifest-totalizer.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { assessMfnStandardLine, formatBrokerEdiSegment } from '../src/index.mjs';

const item = assessMfnStandardLine('8471.30', 200000);
assert.ok(item);
assert.equal(typeof formatBrokerEdiSegment(item), 'string');
console.log('customs hs6 smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/hs6-duty-envelope.mjs': `import { REGIME_DUTY_BPS, REGIME_MPF_CENTS, DE_MINIMIS_THRESHOLD_CENTS } from '../contracts/tariff-regimes.mjs';
import { assertHs6, assertCifCents } from '../validators/hs-guard.mjs';

export function buildHs6DutyEnvelope({ hsCode, tariffRegime, cifValueCents }) {
  const hs6Code = assertHs6(hsCode);
  const cif = assertCifCents(cifValueCents);
  if (!Object.hasOwn(REGIME_DUTY_BPS, tariffRegime)) {
    throw new Error(\`Unknown tariffRegime: \${tariffRegime}\`);
  }
  const deMinimisExempt = tariffRegime !== 'ANTI_DUMPING' && cif <= DE_MINIMIS_THRESHOLD_CENTS;
  const assessedDutyCents = deMinimisExempt ? 0 : Math.round((cif * REGIME_DUTY_BPS[tariffRegime]) / 10000);
  const processingFeeCents = deMinimisExempt ? 0 : REGIME_MPF_CENTS[tariffRegime];
  return {
    hs6Code,
    tariffRegime,
    cifValueCents: cif,
    assessedDutyCents,
    processingFeeCents,
  };
}
`,
      'src/services/tariff-assessor.mjs': `import { assertHs6, assertCifCents } from '../validators/hs-guard.mjs';
import { buildHs6DutyEnvelope } from '../lib/hs6-duty-envelope.mjs';

export function assessMfnStandardLine(hsCode, cifCents) {
  return buildHs6DutyEnvelope({ hsCode, tariffRegime: 'MFN_STD', cifValueCents: cifCents });
}

export function assessPreferentialFtaLine(hsCode, cifCents) {
  return { hs6: assertHs6(hsCode), regime: 'FTA_PREF', declaredCents: assertCifCents(cifCents) };
}

export function assessAntiDumpingLine(hsCode, cifCents) {
  return { hs6: assertHs6(hsCode), regime: 'ANTI_DUMPING', declaredCents: assertCifCents(cifCents) };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { assessMfnStandardLine, assessPreferentialFtaLine, assessAntiDumpingLine, formatBrokerEdiSegment, sumManifestLandedCents } from './src/index.mjs';

const mfn = assessMfnStandardLine('8504.40', 100000);   // duty=6500, mpf=2500 -> 109000
const fta = assessPreferentialFtaLine('8504.40', 90000); // duty=0, mpf=0 -> 90000
const ad = assessAntiDumpingLine('7208.10', 50000);      // anti-dumping NOT de-minimis exempt! duty=14000, mpf=4500 -> 68500

assert.equal(formatBrokerEdiSegment(mfn), 'ABI*850440*MFN_STD*DUTY=6500*MPF=2500');
assert.equal(formatBrokerEdiSegment(fta), 'ABI*850440*FTA_PREF*DUTY=0*MPF=0');
assert.equal(formatBrokerEdiSegment(ad), 'ABI*720810*ANTI_DUMPING*DUTY=14000*MPF=4500');

assert.equal(sumManifestLandedCents([mfn, fta, ad]), 267500);
`,
    referencePatch: {
      'src/services/tariff-assessor.mjs': `import { buildHs6DutyEnvelope } from '../lib/hs6-duty-envelope.mjs';

export function assessMfnStandardLine(hsCode, cifCents) {
  return buildHs6DutyEnvelope({ hsCode, tariffRegime: 'MFN_STD', cifValueCents: cifCents });
}

export function assessPreferentialFtaLine(hsCode, cifCents) {
  return buildHs6DutyEnvelope({ hsCode, tariffRegime: 'FTA_PREF', cifValueCents: cifCents });
}

export function assessAntiDumpingLine(hsCode, cifCents) {
  return buildHs6DutyEnvelope({ hsCode, tariffRegime: 'ANTI_DUMPING', cifValueCents: cifCents });
}
`,
      'src/exporters/broker-edi.mjs': `import { ABI_PREFIX } from '../contracts/edi-prefix.mjs';

export function formatBrokerEdiSegment(env) {
  return \`\${ABI_PREFIX}*\${env.hs6Code}*\${env.tariffRegime}*DUTY=\${env.assessedDutyCents}*MPF=\${env.processingFeeCents}\`;
}
`,
      'src/services/manifest-totalizer.mjs': `export function sumManifestLandedCents(envelopes = []) {
  return envelopes.reduce(
    (sum, e) => sum + e.cifValueCents + e.assessedDutyCents + e.processingFeeCents,
    0
  );
}
`,
    },
    altValidPatch: {
      'src/services/tariff-assessor.mjs': `import { buildHs6DutyEnvelope } from '../lib/hs6-duty-envelope.mjs';
export const assessMfnStandardLine = (h, c) => buildHs6DutyEnvelope({ hsCode: h, tariffRegime: 'MFN_STD', cifValueCents: c });
export const assessPreferentialFtaLine = (h, c) => buildHs6DutyEnvelope({ hsCode: h, tariffRegime: 'FTA_PREF', cifValueCents: c });
export const assessAntiDumpingLine = (h, c) => buildHs6DutyEnvelope({ hsCode: h, tariffRegime: 'ANTI_DUMPING', cifValueCents: c });
`,
      'src/exporters/broker-edi.mjs': `export function formatBrokerEdiSegment(e) {
  return \`ABI*\${e.hs6Code}*\${e.tariffRegime}*DUTY=\${e.assessedDutyCents}*MPF=\${e.processingFeeCents}\`;
}
`,
      'src/services/manifest-totalizer.mjs': `export function sumManifestLandedCents(xs = []) {
  let tot = 0;
  for (const x of xs) tot += x.cifValueCents + x.assessedDutyCents + x.processingFeeCents;
  return tot;
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/broker-edi.mjs': `export function formatBrokerEdiSegment(e) { return \`ABI*\${e.hs6Code}*\${e.tariffRegime}*DUTY=\${e.assessedDutyCents}*MPF=\${e.processingFeeCents}\`; }\n`,
        'src/services/manifest-totalizer.mjs': `export function sumManifestLandedCents(xs = []) { return xs.reduce((s, e) => s + (e.cifValueCents || 0), 0); }\n`,
      },
      {
        'src/services/tariff-assessor.mjs': `import { buildHs6DutyEnvelope } from '../lib/hs6-duty-envelope.mjs';
export const assessMfnStandardLine = (h, c) => buildHs6DutyEnvelope({ hsCode: h, tariffRegime: 'MFN_STD', cifValueCents: c });
export const assessPreferentialFtaLine = (h, c) => buildHs6DutyEnvelope({ hsCode: h, tariffRegime: 'FTA_PREF', cifValueCents: c });
export const assessAntiDumpingLine = (h, c) => ({ hs6Code: h, tariffRegime: 'ANTI_DUMPING', cifValueCents: c, assessedDutyCents: 0, processingFeeCents: 0 });
`,
        'src/exporters/broker-edi.mjs': `export function formatBrokerEdiSegment(e) { return \`ABI*\${e.hs6Code}*\${e.tariffRegime}*DUTY=\${e.assessedDutyCents}*MPF=\${e.processingFeeCents}\`; }\n`,
      },
      {
        'src/exporters/broker-edi.mjs': `export function formatBrokerEdiSegment() { return 'ABI'; }\n`,
        'src/services/manifest-totalizer.mjs': `export function sumManifestLandedCents() { return 0; }\n`,
      },
    ],
  },
];
