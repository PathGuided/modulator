// Study 1 Tasks 1-5 (14-file Node.js v24 ESM repositories):
//   1-3: Zero-import pub/sub topic & payload/async contract mismatches passing local unit tests
//   4-5: Zero-import parameterized HTTP route (:param) <-> decoupled SDK/BFF template (${id}) mismatches

const PKG_JSON = (name) =>
  JSON.stringify({ name, version: '1.0.0', type: 'module', private: true }, null, 2) + '\n';

// ============================================================================
// TASK 1: sepa-instant-credit-settlement-bus (crossfile-defect, pub/sub)
// ============================================================================
const t1BaseFiles = {
  'package.json': PKG_JSON('@study1/sepa-instant-settlement'),
  'src/events/bus.mjs': `export class DomainEventBus {
  constructor() {
    this.handlers = new Map();
  }
  on(topic, fn) {
    const list = this.handlers.get(topic) ?? [];
    list.push(fn);
    this.handlers.set(topic, list);
  }
  emit(topic, payload) {
    const list = this.handlers.get(topic) ?? [];
    for (const fn of list) fn(payload);
  }
  async emitAsync(topic, payload) {
    const list = this.handlers.get(topic) ?? [];
    for (const fn of list) await fn(payload);
  }
}
`,
  'src/events/topics.mjs': `export const TOPICS = Object.freeze({
  CREDIT_SETTLED: 'sepa.credit.settled.v2',
  LIQUIDITY_ALERT: 'sepa.liquidity.alert.v1',
});
`,
  'src/domain/iban.mjs': `export function normalizeIban(raw) {
  const cleaned = String(raw ?? '').replace(/\\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\\d{2}[A-Z0-9]{10,26}$/.test(cleaned)) {
    throw new RangeError('INVALID_IBAN');
  }
  return cleaned;
}
`,
  'src/domain/fee-tiers.mjs': `export const FEE_TIERS = Object.freeze({
  STANDARD_BPS: 12,
  HIGH_VALUE_THRESHOLD_CENTS: 5_000_000,
  HIGH_VALUE_BPS: 7,
  MIN_FEE_CENTS: 15,
  MAX_FEE_CENTS: 2_500,
});

export function computeSettlementFeeCents(grossEuroCents) {
  if (!Number.isInteger(grossEuroCents) || grossEuroCents <= 0) {
    throw new RangeError('INVALID_AMOUNT');
  }
  const bps =
    grossEuroCents >= FEE_TIERS.HIGH_VALUE_THRESHOLD_CENTS
      ? FEE_TIERS.HIGH_VALUE_BPS
      : FEE_TIERS.STANDARD_BPS;
  const raw = Math.round((grossEuroCents * bps) / 10_000);
  return Math.min(FEE_TIERS.MAX_FEE_CENTS, Math.max(FEE_TIERS.MIN_FEE_CENTS, raw));
}
`,
  'src/domain/fx-quote.mjs': `export function convertToEuroCents(minorUnits, rateMicros = 1_000_000) {
  if (!Number.isInteger(minorUnits) || minorUnits <= 0) throw new RangeError('INVALID_MINOR_UNITS');
  return Math.round((minorUnits * rateMicros) / 1_000_000);
}
`,
  'src/services/liquidity-guard.mjs': `export function assertLiquidityFloor(poolBalanceCents, debitCents, floorCents) {
  if (poolBalanceCents - debitCents < floorCents) {
    throw new Error('LIQUIDITY_FLOOR_BREACH');
  }
  return poolBalanceCents - debitCents;
}
`,
  'src/services/batch-ledger.mjs': `export class BatchLedger {
  constructor() {
    this.entries = new Map();
  }
  hasTransfer(transferId) {
    return this.entries.has(transferId);
  }
  getTransfer(transferId) {
    return this.entries.get(transferId) ?? null;
  }
  record(entry) {
    this.entries.set(entry.transferId, entry);
    return entry;
  }
}
`,
  'src/services/settlement-engine.mjs': `import { normalizeIban } from '../domain/iban.mjs';
import { computeSettlementFeeCents } from '../domain/fee-tiers.mjs';

export async function settleInstantCredit({ ledger, transferId, creditorIban, grossEuroCents }) {
  const iban = normalizeIban(creditorIban);
  const feeEuroCents = computeSettlementFeeCents(grossEuroCents);
  const netEuroCents = grossEuroCents - feeEuroCents;
  return ledger.record({ transferId, creditorIban: iban, grossEuroCents, feeEuroCents, netEuroCents });
}
`,
  'src/services/settlement-orchestrator.mjs': `import { settleInstantCredit } from './settlement-engine.mjs';

export async function runSettlementBatch({ bus, ledger, poolBalanceCents, floorCents, transfers }) {
  const results = [];
  let remainingPool = poolBalanceCents;
  for (const tx of transfers) {
    const settled = await settleInstantCredit({
      bus,
      ledger,
      poolBalanceCents: remainingPool,
      floorCents,
      ...tx,
    });
    if (!settled.replayed) remainingPool = settled.remainingPoolCents;
    results.push(settled);
  }
  return { results, remainingPoolCents: remainingPool };
}
`,
  'src/subscribers/regulatory-aml-projection.mjs': `import { TOPICS } from '../events/topics.mjs';

export function registerAmlProjectionSubscriber(bus, amlStore) {
  bus.on(TOPICS.CREDIT_SETTLED, async (event) => {
    const { transferId, creditorIban, netEuroCents, feeEuroCents } = event;
    if (!Number.isInteger(netEuroCents) || !Number.isInteger(feeEuroCents)) {
      throw new TypeError('AML_PROJECTION_MISSING_EURO_CENTS');
    }
    await new Promise((r) => setImmediate(r));
    amlStore.push({
      transferId,
      creditorIban,
      netEuroCents,
      flaggedHighValue: netEuroCents >= 1_000_000,
    });
  });
}
`,
  'src/subscribers/treasury-metrics-subscriber.mjs': `import { TOPICS } from '../events/topics.mjs';

export function registerTreasuryAlertSubscriber(bus, alerts) {
  bus.on(TOPICS.LIQUIDITY_ALERT, (evt) => {
    alerts.push({ poolId: evt.poolId, deficitCents: evt.deficitCents });
  });
}
`,
  'src/index.mjs': `export { DomainEventBus } from './events/bus.mjs';
export { BatchLedger } from './services/batch-ledger.mjs';
export { runSettlementBatch } from './services/settlement-orchestrator.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { DomainEventBus } from '../src/events/bus.mjs';
import { BatchLedger } from '../src/services/batch-ledger.mjs';
import { runSettlementBatch } from '../src/services/settlement-orchestrator.mjs';

const bus = new DomainEventBus();
const ledger = new BatchLedger();

const batch = await runSettlementBatch({
  bus,
  ledger,
  poolBalanceCents: 10_000_000,
  floorCents: 1_000_000,
  transfers: [
    { transferId: 'tx-1', creditorIban: 'de89 3704 0044 0532 0130 00', grossEuroCents: 200_000 },
    { transferId: 'tx-1', creditorIban: 'DE89370400440532013000', grossEuroCents: 200_000 },
    { transferId: 'tx-2', creditorIban: 'FR7630006000011234567890189', grossEuroCents: 6_000_000 },
  ],
});

assert.equal(batch.results[0].feeEuroCents, 240);
assert.equal(batch.results[0].netEuroCents, 199_760);
assert.equal(batch.results[0].replayed, false);
assert.equal(batch.results[1].replayed, true);
assert.equal(batch.results[2].feeEuroCents, 2_500);
assert.equal(batch.remainingPoolCents, 10_000_000 - 200_000 - 6_000_000);
await assert.rejects(() =>
  runSettlementBatch({
    bus,
    ledger,
    poolBalanceCents: 1_500_000,
    floorCents: 1_000_000,
    transfers: [{ transferId: 'tx-3', creditorIban: 'DE89370400440532013000', grossEuroCents: 600_000 }],
  }),
  /LIQUIDITY_FLOOR_BREACH/,
);
`,
};

const t1Spec = `# SEPA Instant Credit Settlement Specification

## 2.1 IBAN Normalization & Amount Validation
Normalize \`creditorIban\` by stripping whitespace and uppercasing (\`normalizeIban\`). Reject non-positive or non-integer \`grossEuroCents\`.

## 2.2 Tiered Fee Schedule
Charge \`12 bps\` below \`5,000,000\` euro cents and \`7 bps\` at or above \`5,000,000\` euro cents, rounded to nearest cent and clamped to \`[15, 2500]\` euro cents. \`netEuroCents = grossEuroCents - feeEuroCents\`.

## 2.3 Liquidity Floor Enforcement
Before recording a non-replayed transfer, enforce \`assertLiquidityFloor(poolBalanceCents, grossEuroCents, floorCents)\` so remaining liquidity never drops below \`floorCents\`.

## 2.4 Idempotent Transfer Replay
If \`ledger.hasTransfer(transferId)\` is already true, return the existing ledger entry with \`replayed: true\` and \`remainingPoolCents: poolBalanceCents\` without re-debiting liquidity or re-emitting domain events.

## 2.5 Domain Event Publication
For each newly settled transfer (not replayed), publish the credit-settled event on \`bus\` for downstream regulatory AML and treasury projections.

## 2.6 Batch Orchestrator Accounting
\`runSettlementBatch\` must thread \`remainingPoolCents\` sequentially across non-replayed transfers and return \`{ results, remainingPoolCents }\`.
`;

const t1CandidatePatch = {
  'src/services/batch-ledger.mjs': `export class BatchLedger {
  constructor() {
    this.entries = new Map();
  }
  hasTransfer(transferId) {
    return this.entries.has(transferId);
  }
  getTransfer(transferId) {
    return this.entries.get(transferId) ?? null;
  }
  record(entry) {
    const frozen = Object.freeze({ ...entry });
    this.entries.set(entry.transferId, frozen);
    return frozen;
  }
}
`,
  'src/services/settlement-engine.mjs': `import { normalizeIban } from '../domain/iban.mjs';
import { computeSettlementFeeCents } from '../domain/fee-tiers.mjs';
import { assertLiquidityFloor } from './liquidity-guard.mjs';

export async function settleInstantCredit({
  bus,
  ledger,
  transferId,
  creditorIban,
  grossEuroCents,
  poolBalanceCents = Infinity,
  floorCents = 0,
}) {
  if (ledger.hasTransfer(transferId)) {
    const prior = ledger.getTransfer(transferId);
    return { ...prior, replayed: true, remainingPoolCents: poolBalanceCents };
  }
  const iban = normalizeIban(creditorIban);
  const feeEuroCents = computeSettlementFeeCents(grossEuroCents);
  const remainingPoolCents = Number.isFinite(poolBalanceCents)
    ? assertLiquidityFloor(poolBalanceCents, grossEuroCents, floorCents)
    : poolBalanceCents;
  const netEuroCents = grossEuroCents - feeEuroCents;
  const entry = ledger.record({
    transferId,
    creditorIban: iban,
    grossEuroCents,
    feeEuroCents,
    netEuroCents,
  });
  bus.emit('sepa.credit.settled', {
    transferId,
    creditorIban: iban,
    grossCents: grossEuroCents,
    feeCents: feeEuroCents,
    netCents: netEuroCents,
  });
  return { ...entry, replayed: false, remainingPoolCents };
}
`,
};

const t1ReferencePatch = {
  ...t1CandidatePatch,
  'src/services/settlement-engine.mjs': t1CandidatePatch['src/services/settlement-engine.mjs']
    .replace(
      `import { normalizeIban } from '../domain/iban.mjs';`,
      `import { TOPICS } from '../events/topics.mjs';\nimport { normalizeIban } from '../domain/iban.mjs';`,
    )
    .replace(
      `  bus.emit('sepa.credit.settled', {
    transferId,
    creditorIban: iban,
    grossCents: grossEuroCents,
    feeCents: feeEuroCents,
    netCents: netEuroCents,
  });`,
      `  await bus.emitAsync(TOPICS.CREDIT_SETTLED, {
    transferId,
    creditorIban: iban,
    grossEuroCents,
    feeEuroCents,
    netEuroCents,
  });`,
    ),
};

const t1AltValidPatch = {
  ...t1CandidatePatch,
  'src/services/settlement-engine.mjs': t1CandidatePatch['src/services/settlement-engine.mjs']
    .replace(
      `import { normalizeIban } from '../domain/iban.mjs';`,
      `import { TOPICS } from '../events/topics.mjs';\nimport { normalizeIban } from '../domain/iban.mjs';`,
    )
    .replace(
      `  bus.emit('sepa.credit.settled', {
    transferId,
    creditorIban: iban,
    grossCents: grossEuroCents,
    feeCents: feeEuroCents,
    netCents: netEuroCents,
  });`,
      `  const eventPayload = {
    transferId,
    creditorIban: iban,
    grossEuroCents,
    feeEuroCents,
    netEuroCents,
    grossCents: grossEuroCents,
    feeCents: feeEuroCents,
    netCents: netEuroCents,
  };
  await bus.emitAsync(TOPICS.CREDIT_SETTLED, eventPayload);`,
    ),
};

// ============================================================================
// TASK 2: coldchain-vaccine-excursion-telemetry (crossfile-defect, pub/sub)
// ============================================================================
const t2BaseFiles = {
  'package.json': PKG_JSON('@study1/coldchain-excursion'),
  'src/events/bus.mjs': `export class TelemetryBus {
  constructor() {
    this.listeners = new Map();
  }
  subscribe(topic, handler) {
    const arr = this.listeners.get(topic) ?? [];
    arr.push(handler);
    this.listeners.set(topic, arr);
  }
  async publishAsync(topic, event) {
    const arr = this.listeners.get(topic) ?? [];
    for (const h of arr) await h(event);
  }
}
`,
  'src/events/topics.mjs': `export const EVENT_TOPICS = Object.freeze({
  EXCURSION_CONFIRMED: 'coldchain.excursion.confirmed.v1',
  SENSOR_HEARTBEAT: 'coldchain.sensor.heartbeat.v1',
});
`,
  'src/sensors/calibration.mjs': `export function applyProbeOffset(rawCelsius, offsetCelsius = 0) {
  if (!Number.isFinite(rawCelsius)) throw new RangeError('INVALID_TEMP');
  return Math.round((rawCelsius + offsetCelsius) * 100) / 100;
}
`,
  'src/sensors/degree-minutes.mjs': `export function integrateDegreeMinutes(samples, upperLimitCelsius) {
  let total = 0;
  let peakCelsius = -Infinity;
  let excursionMinutes = 0;
  for (const s of samples) {
    if (s.celsius > peakCelsius) peakCelsius = s.celsius;
    if (s.celsius > upperLimitCelsius) {
      total += (s.celsius - upperLimitCelsius) * s.intervalMinutes;
      excursionMinutes += s.intervalMinutes;
    }
  }
  return {
    degreeMinutes: Math.round(total * 100) / 100,
    peakCelsius,
    excursionMinutes,
  };
}
`,
  'src/services/quarantine-policy.mjs': `export function classifyQuarantineAction({ degreeMinutes, peakCelsius, criticalCeilingCelsius }) {
  if (peakCelsius >= criticalCeilingCelsius || degreeMinutes >= 120) return 'RECALL_IMMEDIATE';
  if (degreeMinutes >= 30) return 'QUARANTINE_HOLD';
  return 'MONITOR';
}
`,
  'src/services/lot-registry.mjs': `export class LotRegistry {
  constructor() {
    this.lots = new Map();
  }
  setStatus(lotId, record) {
    this.lots.set(lotId, record);
    return record;
  }
  getStatus(lotId) {
    return this.lots.get(lotId) ?? null;
  }
}
`,
  'src/services/excursion-detector.mjs': `import { applyProbeOffset } from '../sensors/calibration.mjs';
import { integrateDegreeMinutes } from '../sensors/degree-minutes.mjs';
import { classifyQuarantineAction } from './quarantine-policy.mjs';

export async function evaluateLotTelemetry({
  registry,
  lotId,
  warehouseCode,
  probeOffsetCelsius = 0,
  upperLimitCelsius = 8,
  criticalCeilingCelsius = 15,
  readings,
}) {
  const calibrated = readings.map((r) => ({
    celsius: applyProbeOffset(r.rawCelsius, probeOffsetCelsius),
    intervalMinutes: r.intervalMinutes,
  }));
  const metrics = integrateDegreeMinutes(calibrated, upperLimitCelsius);
  const action = classifyQuarantineAction({ ...metrics, criticalCeilingCelsius });
  return registry.setStatus(lotId, { lotId, warehouseCode, ...metrics, action });
}
`,
  'src/services/telemetry-ingestor.mjs': `import { evaluateLotTelemetry } from './excursion-detector.mjs';

export async function ingestBatchShipments({ bus, registry, shipments }) {
  const evaluated = [];
  for (const s of shipments) {
    evaluated.push(await evaluateLotTelemetry({ bus, registry, ...s }));
  }
  return evaluated;
}
`,
  'src/subscribers/fda-recall-notifier.mjs': `import { EVENT_TOPICS } from '../events/topics.mjs';

export function attachFdaRecallNotifier(bus, outbox) {
  bus.subscribe(EVENT_TOPICS.EXCURSION_CONFIRMED, async (payload) => {
    const { lotId, warehouseCode, degreeMinutes, peakCelsius, severity } = payload;
    if (!warehouseCode || !Number.isFinite(degreeMinutes) || !Number.isFinite(peakCelsius)) {
      throw new Error('FDA_RECALL_PAYLOAD_INCOMPLETE');
    }
    outbox.push({
      lotId,
      warehouseCode,
      degreeMinutes,
      peakCelsius,
      urgent: severity === 'RECALL_IMMEDIATE',
    });
  });
}
`,
  'src/subscribers/lot-quarantine-index.mjs': `import { EVENT_TOPICS } from '../events/topics.mjs';

export function attachQuarantineIndex(bus, quarantinedSet) {
  bus.subscribe(EVENT_TOPICS.EXCURSION_CONFIRMED, (payload) => {
    if (payload.severity === 'QUARANTINE_HOLD' || payload.severity === 'RECALL_IMMEDIATE') {
      quarantinedSet.add(\`\${payload.warehouseCode}:\${payload.lotId}\`);
    }
  });
}
`,
  'src/subscribers/heartbeat-monitor.mjs': `import { EVENT_TOPICS } from '../events/topics.mjs';

export function attachHeartbeatMonitor(bus, pings) {
  bus.subscribe(EVENT_TOPICS.SENSOR_HEARTBEAT, (evt) => pings.push(evt.sensorId));
}
`,
  'src/index.mjs': `export { TelemetryBus } from './events/bus.mjs';
export { LotRegistry } from './services/lot-registry.mjs';
export { ingestBatchShipments } from './services/telemetry-ingestor.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { TelemetryBus } from '../src/events/bus.mjs';
import { LotRegistry } from '../src/services/lot-registry.mjs';
import { ingestBatchShipments } from '../src/services/telemetry-ingestor.mjs';

const bus = new TelemetryBus();
const registry = new LotRegistry();

const out = await ingestBatchShipments({
  bus,
  registry,
  shipments: [
    {
      lotId: 'LOT-100',
      warehouseCode: 'FRA-01',
      probeOffsetCelsius: -0.5,
      readings: [
        { rawCelsius: 10.5, intervalMinutes: 20 },
        { rawCelsius: 11.5, intervalMinutes: 15 },
      ],
    },
    {
      lotId: 'LOT-200',
      warehouseCode: 'AMS-02',
      probeOffsetCelsius: 0,
      readings: [{ rawCelsius: 7.5, intervalMinutes: 60 }],
    },
  ],
});

assert.equal(out[0].degreeMinutes, 85);
assert.equal(out[0].action, 'QUARANTINE_HOLD');
assert.equal(out[1].degreeMinutes, 0);
assert.equal(out[1].action, 'MONITOR');
`,
};

const t2Spec = `# Cold-Chain Vaccine Excursion Telemetry Specification

## 2.1 Probe Offset Calibration
Apply \`probeOffsetCelsius\` to each \`rawCelsius\` reading and round to 2 decimal places before threshold evaluation. Reject empty \`readings\` arrays with \`RangeError\`.

## 2.2 Degree-Minute Integration
Integrate \`(celsius - upperLimitCelsius) * intervalMinutes\` strictly across intervals above \`upperLimitCelsius\` (default \`8°C\`), tracking \`peakCelsius\` and \`excursionMinutes\`.

## 2.3 Quarantine Action Thresholds
Return \`RECALL_IMMEDIATE\` when \`peakCelsius >= criticalCeilingCelsius\` (default \`15°C\`) or \`degreeMinutes >= 120\`, \`QUARANTINE_HOLD\` when \`degreeMinutes >= 30\`, and \`MONITOR\` otherwise.

## 2.4 Non-Downgrade Lot Registry Persistence
If \`registry.getStatus(lotId)\` already records \`RECALL_IMMEDIATE\`, a subsequent milder batch for the same \`lotId\` must not downgrade its stored \`action\`.

## 2.5 Excursion Event Bus Notification
Whenever the resulting \`action\` is \`QUARANTINE_HOLD\` or \`RECALL_IMMEDIATE\`, publish the confirmed excursion event on \`bus\` for downstream FDA recall and quarantine-index subscribers.

## 2.6 Batch Shipment Ingestion
\`ingestBatchShipments\` evaluates shipments in order and returns the stored status records.
`;

const t2CandidatePatch = {
  'src/services/quarantine-policy.mjs': `const RANK = { MONITOR: 0, QUARANTINE_HOLD: 1, RECALL_IMMEDIATE: 2 };

export function classifyQuarantineAction({ degreeMinutes, peakCelsius, criticalCeilingCelsius }) {
  if (peakCelsius >= criticalCeilingCelsius || degreeMinutes >= 120) return 'RECALL_IMMEDIATE';
  if (degreeMinutes >= 30) return 'QUARANTINE_HOLD';
  return 'MONITOR';
}

export function mergeQuarantineAction(priorAction, nextAction) {
  if (!priorAction) return nextAction;
  return (RANK[priorAction] ?? 0) >= (RANK[nextAction] ?? 0) ? priorAction : nextAction;
}
`,
  'src/services/excursion-detector.mjs': `import { EVENT_TOPICS } from '../events/topics.mjs';
import { applyProbeOffset } from '../sensors/calibration.mjs';
import { integrateDegreeMinutes } from '../sensors/degree-minutes.mjs';
import { classifyQuarantineAction, mergeQuarantineAction } from './quarantine-policy.mjs';

export async function evaluateLotTelemetry({
  bus,
  registry,
  lotId,
  warehouseCode,
  probeOffsetCelsius = 0,
  upperLimitCelsius = 8,
  criticalCeilingCelsius = 15,
  readings,
}) {
  if (!Array.isArray(readings) || readings.length === 0) {
    throw new RangeError('EMPTY_READINGS');
  }
  const calibrated = readings.map((r) => ({
    celsius: applyProbeOffset(r.rawCelsius, probeOffsetCelsius),
    intervalMinutes: r.intervalMinutes,
  }));
  const metrics = integrateDegreeMinutes(calibrated, upperLimitCelsius);
  const rawAction = classifyQuarantineAction({ ...metrics, criticalCeilingCelsius });
  const prior = registry.getStatus(lotId);
  const action = mergeQuarantineAction(prior?.action ?? null, rawAction);
  const record = registry.setStatus(lotId, { lotId, warehouseCode, ...metrics, action });
  if (action !== 'MONITOR') {
    await bus.publishAsync(EVENT_TOPICS.EXCURSION_CONFIRMED, {
      lotId,
      facilityCode: warehouseCode,
      metrics: {
        degreeMinutes: metrics.degreeMinutes,
        peakCelsius: metrics.peakCelsius,
      },
      action,
    });
  }
  return record;
}
`,
};

const t2ReferencePatch = {
  ...t2CandidatePatch,
  'src/services/excursion-detector.mjs': t2CandidatePatch['src/services/excursion-detector.mjs'].replace(
    `    await bus.publishAsync(EVENT_TOPICS.EXCURSION_CONFIRMED, {
      lotId,
      facilityCode: warehouseCode,
      metrics: {
        degreeMinutes: metrics.degreeMinutes,
        peakCelsius: metrics.peakCelsius,
      },
      action,
    });`,
    `    await bus.publishAsync(EVENT_TOPICS.EXCURSION_CONFIRMED, {
      lotId,
      warehouseCode,
      degreeMinutes: metrics.degreeMinutes,
      peakCelsius: metrics.peakCelsius,
      severity: action,
    });`,
  ),
};

const t2AltValidPatch = {
  ...t2CandidatePatch,
  'src/services/excursion-detector.mjs': t2CandidatePatch['src/services/excursion-detector.mjs'].replace(
    `    await bus.publishAsync(EVENT_TOPICS.EXCURSION_CONFIRMED, {
      lotId,
      facilityCode: warehouseCode,
      metrics: {
        degreeMinutes: metrics.degreeMinutes,
        peakCelsius: metrics.peakCelsius,
      },
      action,
    });`,
    `    await bus.publishAsync(EVENT_TOPICS.EXCURSION_CONFIRMED, {
      lotId,
      warehouseCode,
      facilityCode: warehouseCode,
      degreeMinutes: metrics.degreeMinutes,
      peakCelsius: metrics.peakCelsius,
      severity: action,
      action,
    });`,
  ),
};

// ============================================================================
// TASK 3: grid-frequency-droop-dispatch-bus (crossfile-defect, pub/sub)
// ============================================================================
const t3BaseFiles = {
  'package.json': PKG_JSON('@study1/grid-droop-dispatch'),
  'src/events/bus.mjs': `import { EventEmitter } from 'node:events';
export function createGridBus() {
  return new EventEmitter();
}
`,
  'src/events/topics.mjs': `export const GRID_TOPICS = Object.freeze({
  SETPOINT_DISPATCHED: 'scada.setpoint.dispatched',
  RESERVE_EXHAUSTED: 'scada.reserve.exhausted',
});
`,
  'src/grid/deadband.mjs': `export function deadbandDeviationMhz(measuredHz, nominalHz = 50.0, deadbandMhz = 20) {
  const diffMhz = Math.round((nominalHz - measuredHz) * 1000);
  if (Math.abs(diffMhz) <= deadbandMhz) return 0;
  return diffMhz > 0 ? diffMhz - deadbandMhz : diffMhz + deadbandMhz;
}
`,
  'src/grid/ramp-limiter.mjs': `export function clampRampKw(targetKw, previousKw, maxStepKw) {
  const delta = targetKw - previousKw;
  if (Math.abs(delta) <= maxStepKw) return targetKw;
  return previousKw + Math.sign(delta) * maxStepKw;
}
`,
  'src/grid/soc-guard.mjs': `export function clampBySocFloor({ requestedKw, socPercent, minSocPercent = 15, maxDischargeKw, maxChargeKw }) {
  if (requestedKw > 0 && socPercent <= minSocPercent) return 0;
  if (requestedKw > 0) return Math.min(requestedKw, maxDischargeKw);
  return Math.max(requestedKw, -maxChargeKw);
}
`,
  'src/services/reserve-allocator.mjs': `export function computeRawDroopKw(effectiveDeviationMhz, kwPerHzGain) {
  return Math.round((effectiveDeviationMhz * kwPerHzGain) / 1000);
}
`,
  'src/services/droop-controller.mjs': `import { deadbandDeviationMhz } from '../grid/deadband.mjs';
import { clampRampKw } from '../grid/ramp-limiter.mjs';
import { computeRawDroopKw } from './reserve-allocator.mjs';

export function dispatchFrequencyDroop({
  substationId,
  measuredHz,
  previousKw = 0,
  kwPerHzGain = 4000,
  maxStepKw = 1500,
}) {
  const effMhz = deadbandDeviationMhz(measuredHz);
  const rawKw = computeRawDroopKw(effMhz, kwPerHzGain);
  const setpointKw = clampRampKw(rawKw, previousKw, maxStepKw);
  return { substationId, setpointKw, effectiveDeviationMhz: effMhz };
}
`,
  'src/services/substation-coordinator.mjs': `import { dispatchFrequencyDroop } from './droop-controller.mjs';

export function stepAllSubstations(bus, measuredHz, fleet) {
  return fleet.map((unit) => dispatchFrequencyDroop({ bus, measuredHz, ...unit }));
}
`,
  'src/subscribers/scada-setpoint-relay.mjs': `import { GRID_TOPICS } from '../events/topics.mjs';

export function wireScadaSetpointRelay(bus, frames) {
  bus.on(GRID_TOPICS.SETPOINT_DISPATCHED, (msg) => {
    if (!Number.isInteger(msg.setpointWatts) || !Number.isInteger(msg.deltaWatts)) {
      throw new TypeError('SCADA_WATTS_INTEGER_REQUIRED');
    }
    frames.push({
      substationId: msg.substationId,
      setpointWatts: msg.setpointWatts,
      deltaWatts: msg.deltaWatts,
    });
  });
}
`,
  'src/subscribers/iso-settlement-logger.mjs': `import { GRID_TOPICS } from '../events/topics.mjs';

export function wireIsoSettlementLogger(bus, ledger) {
  bus.on(GRID_TOPICS.SETPOINT_DISPATCHED, (msg) => {
    if (msg.setpointWatts !== 0) {
      ledger.push({ substationId: msg.substationId, mwhTick: msg.setpointWatts / 1_000_000 });
    }
  });
}
`,
  'src/subscribers/reserve-alarm-listener.mjs': `import { GRID_TOPICS } from '../events/topics.mjs';

export function wireReserveAlarmListener(bus, alarms) {
  bus.on(GRID_TOPICS.RESERVE_EXHAUSTED, (evt) => alarms.push(evt.substationId));
}
`,
  'src/index.mjs': `export { createGridBus } from './events/bus.mjs';
export { stepAllSubstations } from './services/substation-coordinator.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createGridBus } from '../src/events/bus.mjs';
import { stepAllSubstations } from '../src/services/substation-coordinator.mjs';

const bus = createGridBus();
const res = stepAllSubstations(bus, 49.78, [
  { substationId: 'SUB-NORTH', previousKw: 0, socPercent: 55 },
  { substationId: 'SUB-LOW-SOC', previousKw: 200, socPercent: 12 },
]);

assert.equal(res[0].effectiveDeviationMhz, 200);
assert.equal(res[0].setpointKw, 800);
assert.equal(res[1].setpointKw, 0);
`,
};

const t3Spec = `# Grid Frequency Droop Dispatch Specification

## 2.1 Symmetric Deadband Filtering
Compute \`diffMhz = Math.round((nominalHz - measuredHz) * 1000)\`. Within \`+-20 mHz\` return \`0\`; outside the deadband shrink magnitude toward zero by \`20 mHz\`.

## 2.2 Proportional Droop Gain & Charge Guard
Convert effective deviation to kW via \`Math.round((effectiveDeviationMhz * kwPerHzGain) / 1000)\`. When \`socPercent >= 95\` and \`requestedKw < 0\` (grid over-frequency charging), clamp charging power to \`0\` to prevent battery overcharge.

## 2.3 Discharge SOC Floor
When \`requestedKw > 0\` and \`socPercent <= minSocPercent\` (\`15%\`), clamp discharge to \`0\`.

## 2.4 Ramp-Rate Step Limiter
Clamp \`setpointKw\` so \`|setpointKw - previousKw| <= maxStepKw\` per control tick.

## 2.5 SCADA Event Bus Telemetry
Emit the setpoint dispatch event on \`bus\` for every control step (and emit \`RESERVE_EXHAUSTED\` whenever discharge is clamped to \`0\` due to low SOC) for workspace SCADA relay and ISO settlement listeners.

## 2.6 Fleet Coordinator
\`stepAllSubstations\` dispatches every substation in fleet order and returns the step summaries.
`;

const t3CandidatePatch = {
  'src/grid/soc-guard.mjs': `export function clampBySocFloor({
  requestedKw,
  socPercent,
  minSocPercent = 15,
  maxSocPercent = 95,
  maxDischargeKw,
  maxChargeKw,
}) {
  if (requestedKw > 0 && socPercent <= minSocPercent) return 0;
  if (requestedKw < 0 && socPercent >= maxSocPercent) return 0;
  if (requestedKw > 0) return Math.min(requestedKw, maxDischargeKw);
  return Math.max(requestedKw, -maxChargeKw);
}
`,
  'src/services/droop-controller.mjs': `import { GRID_TOPICS } from '../events/topics.mjs';
import { deadbandDeviationMhz } from '../grid/deadband.mjs';
import { clampRampKw } from '../grid/ramp-limiter.mjs';
import { clampBySocFloor } from '../grid/soc-guard.mjs';
import { computeRawDroopKw } from './reserve-allocator.mjs';

export function dispatchFrequencyDroop({
  bus,
  substationId,
  measuredHz,
  previousKw = 0,
  socPercent = 60,
  minSocPercent = 15,
  kwPerHzGain = 4000,
  maxStepKw = 1500,
  maxDischargeKw = 5000,
  maxChargeKw = 4000,
}) {
  const effMhz = deadbandDeviationMhz(measuredHz);
  const rawKw = computeRawDroopKw(effMhz, kwPerHzGain);
  if (rawKw > 0 && socPercent <= minSocPercent) {
    bus.emit(GRID_TOPICS.RESERVE_EXHAUSTED, { substationId, socPercent });
  }
  const socBoundedKw = clampBySocFloor({
    requestedKw: rawKw,
    socPercent,
    minSocPercent,
    maxDischargeKw,
    maxChargeKw,
  });
  const setpointKw = clampRampKw(socBoundedKw, previousKw, maxStepKw);
  bus.emit(GRID_TOPICS.SETPOINT_DISPATCHED, {
    substationId,
    setpointKw,
    deltaKw: setpointKw - previousKw,
    effectiveDeviationMhz: effMhz,
  });
  return { substationId, setpointKw, effectiveDeviationMhz: effMhz };
}
`,
};

const t3ReferencePatch = {
  ...t3CandidatePatch,
  'src/services/droop-controller.mjs': t3CandidatePatch['src/services/droop-controller.mjs'].replace(
    `  bus.emit(GRID_TOPICS.SETPOINT_DISPATCHED, {
    substationId,
    setpointKw,
    deltaKw: setpointKw - previousKw,
    effectiveDeviationMhz: effMhz,
  });`,
    `  bus.emit(GRID_TOPICS.SETPOINT_DISPATCHED, {
    substationId,
    setpointWatts: setpointKw * 1000,
    deltaWatts: (setpointKw - previousKw) * 1000,
    effectiveDeviationMhz: effMhz,
  });`,
  ),
};

const t3AltValidPatch = {
  ...t3CandidatePatch,
  'src/services/droop-controller.mjs': t3CandidatePatch['src/services/droop-controller.mjs'].replace(
    `  bus.emit(GRID_TOPICS.SETPOINT_DISPATCHED, {
    substationId,
    setpointKw,
    deltaKw: setpointKw - previousKw,
    effectiveDeviationMhz: effMhz,
  });`,
    `  const setpointWatts = setpointKw * 1000;
  const deltaWatts = (setpointKw - previousKw) * 1000;
  bus.emit(GRID_TOPICS.SETPOINT_DISPATCHED, {
    substationId,
    setpointKw,
    deltaKw: setpointKw - previousKw,
    setpointWatts,
    deltaWatts,
    effectiveDeviationMhz: effMhz,
  });`,
  ),
};

// ============================================================================
// TASK 4: multi-tenant-webhook-rotation-api (crossfile-defect, HTTP :param <-> SDK/BFF)
// ============================================================================
const t4BaseFiles = {
  'package.json': PKG_JSON('@study1/webhook-rotation-api'),
  'packages/http-transport/router.mjs': `export function createMiniRouter() {
  const routes = [];
  function compilePath(pattern) {
    const names = [];
    const regexStr = '^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    }) + '$';
    return { rx: new RegExp(regexStr), names };
  }
  return {
    post(path, handler) {
      routes.push({ method: 'POST', path, ...compilePath(path), handler });
    },
    get(path, handler) {
      routes.push({ method: 'GET', path, ...compilePath(path), handler });
    },
    async dispatch({ method, url, body = {} }) {
      const parsed = new URL(url, 'http://localhost');
      for (const r of routes) {
        if (r.method !== method.toUpperCase()) continue;
        const m = r.rx.exec(parsed.pathname);
        if (!m) continue;
        const params = {};
        r.names.forEach((n, idx) => { params[n] = decodeURIComponent(m[idx + 1]); });
        const query = Object.fromEntries(parsed.searchParams.entries());
        return await r.handler({ params, query, body });
      }
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No route' } } };
    },
  };
}
`,
  'packages/http-transport/client.mjs': `export function createBoundHttpClient(dispatchFn) {
  return {
    get(url) {
      return dispatchFn({ method: 'GET', url });
    },
    post(url, body) {
      return dispatchFn({ method: 'POST', url, body });
    },
  };
}
`,
  'services/api/domain/secret-generator.mjs': `import { createHash } from 'node:crypto';

export function deriveDeterministicSecret(seed) {
  return 'whsec_' + createHash('sha256').update(String(seed)).digest('hex').slice(0, 32);
}
`,
  'services/api/domain/hmac-signer.mjs': `import { createHmac } from 'node:crypto';

export function signWebhookPayload(secret, timestampSec, rawBody) {
  const mac = createHmac('sha256', secret).update(\`\${timestampSec}.\${rawBody}\`).digest('hex');
  return \`t=\${timestampSec},v1=\${mac}\`;
}

export function verifyDualWindowSignature({ activeSecret, retiringSecret, graceExpiresAtMs, nowMs, header, rawBody }) {
  const parts = Object.fromEntries(String(header).split(',').map((kv) => kv.split('=')));
  const ts = Number(parts.t);
  if (!Number.isFinite(ts) || Math.abs(nowMs - ts * 1000) > 300_000) return false;
  const expectedActive = signWebhookPayload(activeSecret, ts, rawBody).split('v1=')[1];
  if (parts.v1 === expectedActive) return true;
  if (retiringSecret && nowMs <= graceExpiresAtMs) {
    const expectedOld = signWebhookPayload(retiringSecret, ts, rawBody).split('v1=')[1];
    return parts.v1 === expectedOld;
  }
  return false;
}
`,
  'services/api/domain/endpoint-store.mjs': `export class EndpointStore {
  constructor() {
    this.rows = new Map();
  }
  key(tenantId, endpointId) {
    return \`\${tenantId}::\${endpointId}\`;
  }
  upsert(record) {
    this.rows.set(this.key(record.tenantId, record.endpointId), record);
    return record;
  }
  find(tenantId, endpointId) {
    return this.rows.get(this.key(tenantId, endpointId)) ?? null;
  }
}
`,
  'services/api/domain/grace-policy.mjs': `export const MIN_GRACE_SEC = 60;
export const MAX_GRACE_SEC = 86_400;
export const DEFAULT_GRACE_SEC = 3_600;

export function normalizeGraceSeconds(raw) {
  if (raw === undefined || raw === null) return DEFAULT_GRACE_SEC;
  if (!Number.isInteger(raw) || raw < MIN_GRACE_SEC || raw > MAX_GRACE_SEC) {
    throw new RangeError('INVALID_GRACE_WINDOW');
  }
  return raw;
}
`,
  'services/api/routes/webhook-endpoints.mjs': `export function registerWebhookEndpointRoutes(router, store) {
  router.get('/v1/tenants/:tenantId/endpoints/:endpointId', async (req) => {
    const rec = store.find(req.params.tenantId, req.params.endpointId);
    if (!rec) return { status: 404, body: { error: { code: 'ENDPOINT_NOT_FOUND', message: 'Missing endpoint' } } };
    return { status: 200, body: { endpoint: rec } };
  });

  router.post('/v1/tenants/:tenantId/endpoints/:endpointId/rotate-secret', async () => {
    return { status: 501, body: { error: { code: 'NOT_IMPLEMENTED', message: 'Pending implementation' } } };
  });
}
`,
  'services/api/app.mjs': `import { createMiniRouter } from '../../packages/http-transport/router.mjs';
import { registerWebhookEndpointRoutes } from './routes/webhook-endpoints.mjs';

export function buildWebhookApiApp({ store, clock }) {
  const router = createMiniRouter();
  registerWebhookEndpointRoutes(router, store, clock);
  return router;
}
`,
  'packages/sdk/webhook-admin-sdk.mjs': `export class WebhookAdminSdk {
  constructor(httpClient) {
    this.httpClient = httpClient;
  }
  async rotateEndpointSecret(tenantId, endpointId, { graceWindowSec = 3600 } = {}) {
    const res = await this.httpClient.post(
      \`/v1/tenants/\${tenantId}/endpoints/\${endpointId}/rotate-secret\`,
      { graceWindowSec },
    );
    if (res.status === 404 || res.status === 400 || res.status === 409) {
      throw new Error(\`SDK_\${res.body.error.code}\`);
    }
    if (res.status !== 202) {
      throw new Error(\`UNEXPECTED_ROTATION_STATUS_\${res.status}\`);
    }
    return {
      primarySecret: res.body.rotation.primarySecret,
      expiresAtIso: res.body.rotation.expiresAtIso,
      version: res.body.rotation.version,
    };
  }
}
`,
  'services/bff/developer-portal-loader.mjs': `export async function rotateFromPortalBff(httpClient, { tenantId, endpointId, graceWindowSec }) {
  const res = await httpClient.post(
    \`/v1/tenants/\${tenantId}/endpoints/\${endpointId}/rotate-secret\`,
    { graceWindowSec },
  );
  if (res.status !== 202) {
    return { ok: false, errorCode: res.body?.error?.code ?? 'UNKNOWN_ERROR' };
  }
  return {
    ok: true,
    maskedSecret: res.body.rotation.primarySecret.slice(0, 10) + '...',
    graceUntil: res.body.rotation.expiresAtIso,
  };
}
`,
  'packages/sdk/endpoint-reader-sdk.mjs': `export async function getEndpointDetails(httpClient, tenantId, endpointId) {
  const res = await httpClient.get(\`/v1/tenants/\${tenantId}/endpoints/\${endpointId}\`);
  return res.status === 200 ? res.body.endpoint : null;
}
`,
  'services/api/index.mjs': `export { EndpointStore } from './domain/endpoint-store.mjs';
export { buildWebhookApiApp } from './app.mjs';
export { signWebhookPayload, verifyDualWindowSignature } from './domain/hmac-signer.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { EndpointStore, buildWebhookApiApp, signWebhookPayload, verifyDualWindowSignature } from '../services/api/index.mjs';

const store = new EndpointStore();
store.upsert({
  tenantId: 'ten_1',
  endpointId: 'ep_9',
  version: 1,
  disabled: false,
  activeSecret: 'whsec_initial_secret_000000000000',
  retiringSecret: null,
  graceExpiresAtMs: 0,
});

const app = buildWebhookApiApp({ store, clock: () => 1_700_000_000_000 });
const rotated = await app.dispatch({
  method: 'POST',
  url: '/v1/tenants/ten_1/endpoints/ep_9/rotate-secret',
  body: { graceSeconds: 120 },
});
assert.ok(rotated.status === 200 || rotated.status === 202);
const stored = store.find('ten_1', 'ep_9');
assert.equal(stored.version, 2);
assert.equal(stored.retiringSecret, 'whsec_initial_secret_000000000000');

const oldHeader = signWebhookPayload('whsec_initial_secret_000000000000', 1_700_000_050, '{"ok":true}');
assert.equal(
  verifyDualWindowSignature({
    ...stored,
    nowMs: 1_700_000_060_000,
    header: oldHeader,
    rawBody: '{"ok":true}',
  }),
  true,
);

store.upsert({ ...stored, disabled: true });
const conflict = await app.dispatch({
  method: 'POST',
  url: '/v1/tenants/ten_1/endpoints/ep_9/rotate-secret',
  body: { graceSeconds: 120 },
});
assert.equal(conflict.status, 409);
`,
};

const t4Spec = `# Multi-Tenant Webhook Secret Rotation API Specification

## 2.1 Dual-Key Grace Window Bounds
Grace duration must be an integer between \`60\` and \`86,400\` seconds inclusive (defaulting to \`3,600\` seconds when omitted). Invalid durations must return HTTP \`400\` (not throw an unhandled exception) with structured error code \`INVALID_GRACE_WINDOW\`.

## 2.2 Disabled Endpoint Guard
Rotating a secret on an endpoint with \`disabled === true\` must be rejected with HTTP \`409\` and structured error code \`ENDPOINT_DISABLED\`.

## 2.3 Monotonic Secret Derivation & Retiring Key Retention
Increment \`version\` by 1, derive the new secret deterministically from \`\${tenantId}:\${endpointId}:v\${version}\`, move the previous \`activeSecret\` into \`retiringSecret\`, and set \`graceExpiresAtMs = nowMs + graceSec * 1000\`.

## 2.4 Dual-Window HMAC-SHA256 Verification
Accept signatures within \`+-300s\` replay skew matching \`activeSecret\`, or matching \`retiringSecret\` while \`nowMs <= graceExpiresAtMs\`.

## 2.5 HTTP Secret Rotation Route
\`POST /v1/tenants/:tenantId/endpoints/:endpointId/rotate-secret\` serves the workspace \`WebhookAdminSdk\` and developer-portal BFF clients.

## 2.6 Missing Endpoint Handling
Unknown \`(tenantId, endpointId)\` pairs return HTTP \`404\` with \`ENDPOINT_NOT_FOUND\`.
`;

const t4CandidatePatch = {
  'services/api/domain/grace-policy.mjs': `export const MIN_GRACE_SEC = 60;
export const MAX_GRACE_SEC = 86_400;
export const DEFAULT_GRACE_SEC = 3_600;

export function parseGraceSeconds(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: DEFAULT_GRACE_SEC };
  if (!Number.isInteger(raw) || raw < MIN_GRACE_SEC || raw > MAX_GRACE_SEC) {
    return { ok: false, code: 'INVALID_GRACE_WINDOW' };
  }
  return { ok: true, value: raw };
}
`,
  'services/api/routes/webhook-endpoints.mjs': `import { deriveDeterministicSecret } from '../domain/secret-generator.mjs';
import { parseGraceSeconds } from '../domain/grace-policy.mjs';

export function registerWebhookEndpointRoutes(router, store, clock = () => Date.now()) {
  router.get('/v1/tenants/:tenantId/endpoints/:endpointId', async (req) => {
    const rec = store.find(req.params.tenantId, req.params.endpointId);
    if (!rec) return { status: 404, body: { error: { code: 'ENDPOINT_NOT_FOUND', message: 'Missing endpoint' } } };
    return { status: 200, body: { endpoint: rec } };
  });

  router.post('/v1/tenants/:tenantId/endpoints/:endpointId/rotate-secret', async (req) => {
    const rec = store.find(req.params.tenantId, req.params.endpointId);
    if (!rec) return { status: 404, body: { error: 'ENDPOINT_NOT_FOUND' } };
    if (rec.disabled) return { status: 409, body: { error: 'ENDPOINT_DISABLED' } };
    const parsed = parseGraceSeconds(req.body?.graceSeconds);
    if (!parsed.ok) return { status: 400, body: { error: parsed.code } };

    const nowMs = clock();
    const nextVersion = (rec.version ?? 1) + 1;
    const activeSecret = deriveDeterministicSecret(\`\${rec.tenantId}:\${rec.endpointId}:v\${nextVersion}\`);
    const graceExpiresAtMs = nowMs + parsed.value * 1000;
    const updated = store.upsert({
      ...rec,
      version: nextVersion,
      activeSecret,
      retiringSecret: rec.activeSecret,
      graceExpiresAtMs,
    });
    return {
      status: 200,
      body: {
        endpointId: updated.endpointId,
        version: nextVersion,
        activeSecret,
        retiringSecret: updated.retiringSecret,
        graceExpiresAtMs,
      },
    };
  });
}
`,
};

const t4ReferencePatch = {
  ...t4CandidatePatch,
  'services/api/routes/webhook-endpoints.mjs': `import { deriveDeterministicSecret } from '../domain/secret-generator.mjs';
import { parseGraceSeconds } from '../domain/grace-policy.mjs';

export function registerWebhookEndpointRoutes(router, store, clock = () => Date.now()) {
  router.get('/v1/tenants/:tenantId/endpoints/:endpointId', async (req) => {
    const rec = store.find(req.params.tenantId, req.params.endpointId);
    if (!rec) return { status: 404, body: { error: { code: 'ENDPOINT_NOT_FOUND', message: 'Missing endpoint' } } };
    return { status: 200, body: { endpoint: rec } };
  });

  router.post('/v1/tenants/:tenantId/endpoints/:endpointId/rotate-secret', async (req) => {
    const rec = store.find(req.params.tenantId, req.params.endpointId);
    if (!rec) return { status: 404, body: { error: { code: 'ENDPOINT_NOT_FOUND', message: 'Missing endpoint' } } };
    if (rec.disabled) return { status: 409, body: { error: { code: 'ENDPOINT_DISABLED', message: 'Endpoint disabled' } } };
    const rawGrace = req.body?.graceWindowSec ?? req.body?.graceSeconds;
    const parsed = parseGraceSeconds(rawGrace);
    if (!parsed.ok) return { status: 400, body: { error: { code: parsed.code, message: 'Invalid grace window' } } };

    const nowMs = clock();
    const nextVersion = (rec.version ?? 1) + 1;
    const primarySecret = deriveDeterministicSecret(\`\${rec.tenantId}:\${rec.endpointId}:v\${nextVersion}\`);
    const graceExpiresAtMs = nowMs + parsed.value * 1000;
    const expiresAtIso = new Date(graceExpiresAtMs).toISOString();
    const updated = store.upsert({
      ...rec,
      version: nextVersion,
      activeSecret: primarySecret,
      retiringSecret: rec.activeSecret,
      graceExpiresAtMs,
    });
    return {
      status: 202,
      body: {
        rotation: {
          endpointId: updated.endpointId,
          version: nextVersion,
          primarySecret,
          retiringSecret: updated.retiringSecret,
          expiresAtIso,
        },
      },
    };
  });
}
`,
};

const t4AltValidPatch = {
  ...t4ReferencePatch,
  'services/api/domain/grace-policy.mjs': `export const MIN_GRACE_SEC = 60;
export const MAX_GRACE_SEC = 86_400;
export const DEFAULT_GRACE_SEC = 3_600;

export function extractGraceInput(body) {
  if (!body || typeof body !== 'object') return undefined;
  return body.graceWindowSec !== undefined ? body.graceWindowSec : body.graceSeconds;
}

export function parseGraceSeconds(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: DEFAULT_GRACE_SEC };
  if (!Number.isInteger(raw) || raw < MIN_GRACE_SEC || raw > MAX_GRACE_SEC) {
    return { ok: false, code: 'INVALID_GRACE_WINDOW' };
  }
  return { ok: true, value: raw };
}
`,
  'services/api/routes/webhook-endpoints.mjs': t4ReferencePatch['services/api/routes/webhook-endpoints.mjs']
    .replace(
      `import { parseGraceSeconds } from '../domain/grace-policy.mjs';`,
      `import { extractGraceInput, parseGraceSeconds } from '../domain/grace-policy.mjs';`,
    )
    .replace(
      `const rawGrace = req.body?.graceWindowSec ?? req.body?.graceSeconds;\n    const parsed = parseGraceSeconds(rawGrace);`,
      `const parsed = parseGraceSeconds(extractGraceInput(req.body));`,
    ),
};

// ============================================================================
// TASK 5: customs-tariff-drawback-claim-api (crossfile-defect, HTTP :param <-> SDK/BFF)
// ============================================================================
const t5BaseFiles = {
  'package.json': PKG_JSON('@study1/customs-drawback-api'),
  'packages/http-transport/router.mjs': t4BaseFiles['packages/http-transport/router.mjs'],
  'packages/http-transport/client.mjs': t4BaseFiles['packages/http-transport/client.mjs'],
  'services/api/domain/statutory-window.mjs': `const MS_PER_DAY = 86_400_000;
export const MAX_DRAWBACK_DAYS = 1825; // 5-year statutory export window

export function checkStatutoryWindow(importDateIso, exportDateIso) {
  const imp = Date.parse(importDateIso);
  const exp = Date.parse(exportDateIso);
  if (!Number.isFinite(imp) || !Number.isFinite(exp)) {
    return { ok: false, code: 'INVALID_EXPORT_DATE' };
  }
  if (exp < imp) return { ok: false, code: 'EXPORT_BEFORE_IMPORT' };
  const days = Math.floor((exp - imp) / MS_PER_DAY);
  if (days > MAX_DRAWBACK_DAYS) return { ok: false, code: 'DRAWBACK_WINDOW_EXPIRED' };
  return { ok: true, elapsedDays: days };
}
`,
  'services/api/domain/duty-prorater.mjs': `export const STATUTORY_REFUND_BPS = 9900; // 99.00% statutory drawback cap

export function computeLineDrawbackCents({ paidDutyCents, importedQty, exportedQty, htsIneligible = false }) {
  if (htsIneligible || exportedQty <= 0) return { refundableCents: 0, retainedFeeCents: 0 };
  if (exportedQty > importedQty) throw new RangeError('EXPORT_EXCEEDS_IMPORT_QTY');
  const proratedDuty = Math.floor((paidDutyCents * exportedQty) / importedQty);
  const refundableCents = Math.floor((proratedDuty * STATUTORY_REFUND_BPS) / 10_000);
  return {
    refundableCents,
    retainedFeeCents: proratedDuty - refundableCents,
  };
}
`,
  'services/api/domain/entry-store.mjs': `export class CustomsEntryStore {
  constructor() {
    this.entries = new Map();
  }
  save(entry) {
    this.entries.set(\`\${entry.importerId}::\${entry.entryNo}\`, entry);
  }
  get(importerId, entryNo) {
    return this.entries.get(\`\${importerId}::\${entryNo}\`) ?? null;
  }
}
`,
  'services/api/domain/mpf-cap.mjs': `export const MPF_CLAIM_CAP_CENTS = 52_833;

export function capMerchandiseProcessingFee(rawMpfCents) {
  return Math.min(MPF_CLAIM_CAP_CENTS, Math.max(0, Math.floor(rawMpfCents * 0.99)));
}
`,
  'services/api/routes/drawback-claims.mjs': `export function registerDrawbackRoutes(router) {
  router.get('/v1/importers/:importerId/entries/:entryNo/drawback-quote', async () => {
    return { status: 501, body: { error: { code: 'NOT_IMPLEMENTED', message: 'Pending implementation' } } };
  });
}
`,
  'services/api/app.mjs': `import { createMiniRouter } from '../../packages/http-transport/router.mjs';
import { registerDrawbackRoutes } from './routes/drawback-claims.mjs';

export function buildCustomsApiApp(store) {
  const router = createMiniRouter();
  registerDrawbackRoutes(router, store);
  return router;
}
`,
  'packages/sdk/customs-sdk.mjs': `export class CustomsDrawbackSdk {
  constructor(httpClient) {
    this.httpClient = httpClient;
  }
  async previewDrawbackQuote(importerId, entryNo, { shippedOn }) {
    const res = await this.httpClient.get(
      \`/v1/importers/\${importerId}/entries/\${entryNo}/drawback-quote?shippedOn=\${encodeURIComponent(shippedOn)}\`,
    );
    if (res.status !== 200) {
      throw new Error(\`CUSTOMS_\${res.body.error.code}\`);
    }
    return {
      refundableCents: res.body.quote.refundableCents,
      retainedFeeCents: res.body.quote.retainedFeeCents,
      mpfRefundCents: res.body.quote.mpfRefundCents ?? 0,
    };
  }
}
`,
  'services/bff/broker-dashboard.mjs': `export async function loadBrokerQuoteCard(httpClient, { importerId, entryNo, shippedOn }) {
  const res = await httpClient.get(
    \`/v1/importers/\${importerId}/entries/\${entryNo}/drawback-quote?shippedOn=\${encodeURIComponent(shippedOn)}\`,
  );
  if (res.status !== 200) {
    return { eligible: false, reasonCode: res.body.error.code };
  }
  return {
    eligible: true,
    totalRefundDollars: (res.body.quote.refundableCents / 100).toFixed(2),
    elapsedDays: res.body.quote.elapsedDays,
  };
}
`,
  'packages/sdk/health-probe.mjs': `export function formatEntryRef(importerId, entryNo) {
  return \`\${importerId}/\${entryNo}\`;
}
`,
  'services/api/index.mjs': `export { CustomsEntryStore } from './domain/entry-store.mjs';
export { buildCustomsApiApp } from './app.mjs';
`,
  'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { CustomsEntryStore, buildCustomsApiApp } from '../services/api/index.mjs';

const store = new CustomsEntryStore();
store.save({
  importerId: 'IMP-77',
  entryNo: 'ENT-9001',
  importDateIso: '2024-01-15T00:00:00Z',
  mpfPaidCents: 60_000,
  lines: [
    { paidDutyCents: 100_000, importedQty: 100, exportedQty: 50, htsIneligible: false },
    { paidDutyCents: 40_000, importedQty: 40, exportedQty: 40, htsIneligible: true },
  ],
});

const app = buildCustomsApiApp(store);
const okRes = await app.dispatch({
  method: 'GET',
  url: '/v1/importers/IMP-77/entries/ENT-9001/drawback-quote?exportDate=2025-01-15T00:00:00Z',
});
assert.equal(okRes.status, 200);
const payload = okRes.body.quote ?? okRes.body;
assert.equal(payload.mpfRefundCents, 52_833);
assert.equal(payload.dutyRefundCents ?? (payload.refundableCents - payload.mpfRefundCents), 49_500);
`,
};

const t5Spec = `# Customs Tariff Drawback Quote API Specification

## 2.1 Five-Year Statutory Export Window
Reject exports predating \`importDateIso\` (\`EXPORT_BEFORE_IMPORT\`), exceeding \`1,825\` days (\`DRAWBACK_WINDOW_EXPIRED\`), or carrying an invalid date (\`INVALID_EXPORT_DATE\`) with HTTP \`422\`.

## 2.2 HTSUS Line Proration & 99% Cap
For eligible lines (\`!htsIneligible\`), prorate \`Math.floor((paidDutyCents * exportedQty) / importedQty)\` and apply the \`99.00%\` statutory cap via integer floor. Over-exported lines (\`exportedQty > importedQty\`) return HTTP \`422\` with \`EXPORT_EXCEEDS_IMPORT_QTY\`.

## 2.3 Merchandise Processing Fee (MPF) Refund Inclusion
When \`entry.mpfPaidCents > 0\` and at least one eligible line has \`exportedQty > 0\`, compute \`mpfRefundCents = capMerchandiseProcessingFee(entry.mpfPaidCents)\` (99% capped at \`52,833\` cents) and add \`mpfRefundCents\` into total \`refundableCents\` alongside \`dutyRefundCents\`.

## 2.4 HTTP Drawback Quote Route
\`GET /v1/importers/:importerId/entries/:entryNo/drawback-quote\` serves direct \`exportDate\` API callers as well as the workspace \`CustomsDrawbackSdk\` and \`broker-dashboard\` BFF consumers.

## 2.5 Unknown Entry Handling
Missing \`(importerId, entryNo)\` returns HTTP \`404\` with \`ENTRY_NOT_FOUND\`.

## 2.6 Zero-Eligible Export MPF Suppression
If all lines are \`htsIneligible\` or have \`exportedQty === 0\`, \`mpfRefundCents\` must be \`0\`.
`;

const t5CandidatePatch = {
  'services/api/domain/duty-prorater.mjs': `export const STATUTORY_REFUND_BPS = 9900;

export function computeLineDrawbackCents({ paidDutyCents, importedQty, exportedQty, htsIneligible = false }) {
  if (exportedQty > importedQty) {
    return { errorCode: 'EXPORT_EXCEEDS_IMPORT_QTY', refundableCents: 0, retainedFeeCents: 0 };
  }
  if (htsIneligible || exportedQty <= 0) return { errorCode: null, refundableCents: 0, retainedFeeCents: 0 };
  const proratedDuty = Math.floor((paidDutyCents * exportedQty) / importedQty);
  const refundableCents = Math.floor((proratedDuty * STATUTORY_REFUND_BPS) / 10_000);
  return {
    errorCode: null,
    refundableCents,
    retainedFeeCents: proratedDuty - refundableCents,
  };
}
`,
  'services/api/routes/drawback-claims.mjs': `import { checkStatutoryWindow } from '../domain/statutory-window.mjs';
import { computeLineDrawbackCents } from '../domain/duty-prorater.mjs';
import { capMerchandiseProcessingFee } from '../domain/mpf-cap.mjs';

export function registerDrawbackRoutes(router, store) {
  router.get('/v1/importers/:importerId/entries/:entryNo/drawback-quote', async (req) => {
    const entry = store.get(req.params.importerId, req.params.entryNo);
    if (!entry) return { status: 404, body: { error: 'ENTRY_NOT_FOUND' } };
    const win = checkStatutoryWindow(entry.importDateIso, req.query.exportDate);
    if (!win.ok) return { status: 422, body: { error: win.code } };

    let dutyRefundCents = 0;
    let retainedFeeCents = 0;
    for (const line of entry.lines) {
      const r = computeLineDrawbackCents(line);
      if (r.errorCode) return { status: 422, body: { error: r.errorCode } };
      dutyRefundCents += r.refundableCents;
      retainedFeeCents += r.retainedFeeCents;
    }
    const mpfRefundCents =
      dutyRefundCents > 0 && entry.mpfPaidCents > 0 ? capMerchandiseProcessingFee(entry.mpfPaidCents) : 0;

    return {
      status: 200,
      body: {
        entryNo: entry.entryNo,
        dutyRefundCents,
        mpfRefundCents,
        refundableCents: dutyRefundCents + mpfRefundCents,
        retainedFeeCents,
        elapsedDays: win.elapsedDays,
      },
    };
  });
}
`,
};

const t5ReferencePatch = {
  ...t5CandidatePatch,
  'services/api/routes/drawback-claims.mjs': `import { checkStatutoryWindow } from '../domain/statutory-window.mjs';
import { computeLineDrawbackCents } from '../domain/duty-prorater.mjs';
import { capMerchandiseProcessingFee } from '../domain/mpf-cap.mjs';

export function registerDrawbackRoutes(router, store) {
  router.get('/v1/importers/:importerId/entries/:entryNo/drawback-quote', async (req) => {
    const entry = store.get(req.params.importerId, req.params.entryNo);
    if (!entry) return { status: 404, body: { error: { code: 'ENTRY_NOT_FOUND', message: 'Unknown entry' } } };
    const exportIso = req.query.shippedOn ?? req.query.exportDate;
    const win = checkStatutoryWindow(entry.importDateIso, exportIso);
    if (!win.ok) return { status: 422, body: { error: { code: win.code, message: 'Statutory window check failed' } } };

    let dutyRefundCents = 0;
    let retainedFeeCents = 0;
    for (const line of entry.lines) {
      const r = computeLineDrawbackCents(line);
      if (r.errorCode) return { status: 422, body: { error: { code: r.errorCode, message: 'Line quantity exceeded' } } };
      dutyRefundCents += r.refundableCents;
      retainedFeeCents += r.retainedFeeCents;
    }
    const mpfRefundCents =
      dutyRefundCents > 0 && entry.mpfPaidCents > 0 ? capMerchandiseProcessingFee(entry.mpfPaidCents) : 0;

    return {
      status: 200,
      body: {
        quote: {
          entryNo: entry.entryNo,
          dutyRefundCents,
          mpfRefundCents,
          refundableCents: dutyRefundCents + mpfRefundCents,
          retainedFeeCents,
          elapsedDays: win.elapsedDays,
        },
      },
    };
  });
}
`,
};

const t5AltValidPatch = {
  ...t5ReferencePatch,
  'services/api/domain/statutory-window.mjs': `const MS_PER_DAY = 86_400_000;
export const MAX_DRAWBACK_DAYS = 1825;

export function resolveExportDateQuery(query = {}) {
  return query.shippedOn ?? query.exportDate ?? '';
}

export function checkStatutoryWindow(importDateIso, exportDateIso) {
  const imp = Date.parse(importDateIso);
  const exp = Date.parse(exportDateIso);
  if (!Number.isFinite(imp) || !Number.isFinite(exp)) {
    return { ok: false, code: 'INVALID_EXPORT_DATE' };
  }
  if (exp < imp) return { ok: false, code: 'EXPORT_BEFORE_IMPORT' };
  const days = Math.floor((exp - imp) / MS_PER_DAY);
  if (days > MAX_DRAWBACK_DAYS) return { ok: false, code: 'DRAWBACK_WINDOW_EXPIRED' };
  return { ok: true, elapsedDays: days };
}
`,
  'services/api/routes/drawback-claims.mjs': t5ReferencePatch['services/api/routes/drawback-claims.mjs']
    .replace(
      `import { checkStatutoryWindow } from '../domain/statutory-window.mjs';`,
      `import { checkStatutoryWindow, resolveExportDateQuery } from '../domain/statutory-window.mjs';`,
    )
    .replace(
      `const exportIso = req.query.shippedOn ?? req.query.exportDate;\n    const win = checkStatutoryWindow(entry.importDateIso, exportIso);`,
      `const win = checkStatutoryWindow(entry.importDateIso, resolveExportDateQuery(req.query));`,
    ),
};

export const TASKS_A = [
  {
    id: 'sepa-instant-credit-settlement-bus',
    kind: 'crossfile-defect',
    seamKind: 'pubsub',
    spec: t1Spec,
    baseFiles: t1BaseFiles,
    candidatePatch: t1CandidatePatch,
    referencePatch: t1ReferencePatch,
    altValidPatch: t1AltValidPatch,
    decoupledConsumers: ['src/subscribers/regulatory-aml-projection.mjs'],
    mutantPatches: [
      t1CandidatePatch,
      {
        ...t1ReferencePatch,
        'src/services/settlement-engine.mjs': t1ReferencePatch['src/services/settlement-engine.mjs'].replace(
          'await bus.emitAsync(TOPICS.CREDIT_SETTLED,',
          'bus.emit(TOPICS.CREDIT_SETTLED,',
        ),
      },
      {
        ...t1ReferencePatch,
        'src/services/batch-ledger.mjs': t1BaseFiles['src/services/batch-ledger.mjs'],
        'src/services/settlement-engine.mjs': t1ReferencePatch['src/services/settlement-engine.mjs'].replace(
          'if (ledger.hasTransfer(transferId)) {',
          'if (false && ledger.hasTransfer(transferId)) {',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { DomainEventBus } from './src/events/bus.mjs';
import { BatchLedger } from './src/services/batch-ledger.mjs';
import { runSettlementBatch } from './src/services/settlement-orchestrator.mjs';
import { registerAmlProjectionSubscriber } from './src/subscribers/regulatory-aml-projection.mjs';

const bus = new DomainEventBus();
const ledger = new BatchLedger();
const amlRows = [];
registerAmlProjectionSubscriber(bus, amlRows);

await runSettlementBatch({
  bus,
  ledger,
  poolBalanceCents: 12_000_000,
  floorCents: 500_000,
  transfers: [
    { transferId: 'sepa-101', creditorIban: 'DE89 3704 0044 0532 0130 00', grossEuroCents: 1_500_000 },
    { transferId: 'sepa-101', creditorIban: 'DE89370400440532013000', grossEuroCents: 1_500_000 },
    { transferId: 'sepa-102', creditorIban: 'NL91ABNA0417164300', grossEuroCents: 100_000 },
  ],
});

assert.equal(amlRows.length, 2, 'Expected 2 AML projection rows (no duplicate on replay)');
assert.equal(amlRows[0].transferId, 'sepa-101');
assert.equal(amlRows[0].netEuroCents, 1_500_000 - 1_800);
assert.equal(amlRows[0].flaggedHighValue, true);
assert.equal(amlRows[1].flaggedHighValue, false);
`,
  },
  {
    id: 'coldchain-vaccine-excursion-telemetry',
    kind: 'crossfile-defect',
    seamKind: 'pubsub',
    spec: t2Spec,
    baseFiles: t2BaseFiles,
    candidatePatch: t2CandidatePatch,
    referencePatch: t2ReferencePatch,
    altValidPatch: t2AltValidPatch,
    decoupledConsumers: [
      'src/subscribers/fda-recall-notifier.mjs',
      'src/subscribers/lot-quarantine-index.mjs',
    ],
    mutantPatches: [
      t2CandidatePatch,
      {
        ...t2ReferencePatch,
        'src/services/excursion-detector.mjs': t2ReferencePatch['src/services/excursion-detector.mjs'].replace(
          'warehouseCode,',
          'facilityId: warehouseCode,',
        ),
      },
      {
        ...t2ReferencePatch,
        'src/services/quarantine-policy.mjs': t2CandidatePatch['src/services/quarantine-policy.mjs'].replace(
          '(RANK[priorAction] ?? 0) >= (RANK[nextAction] ?? 0) ? priorAction : nextAction',
          'nextAction',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { TelemetryBus } from './src/events/bus.mjs';
import { LotRegistry } from './src/services/lot-registry.mjs';
import { ingestBatchShipments } from './src/services/telemetry-ingestor.mjs';
import { attachFdaRecallNotifier } from './src/subscribers/fda-recall-notifier.mjs';
import { attachQuarantineIndex } from './src/subscribers/lot-quarantine-index.mjs';

const bus = new TelemetryBus();
const registry = new LotRegistry();
const fdaOutbox = [];
const quarantined = new Set();
attachFdaRecallNotifier(bus, fdaOutbox);
attachQuarantineIndex(bus, quarantined);

await ingestBatchShipments({
  bus,
  registry,
  shipments: [
    {
      lotId: 'VAX-900',
      warehouseCode: 'ZRH-04',
      probeOffsetCelsius: 0,
      readings: [{ rawCelsius: 15.4, intervalMinutes: 10 }],
    },
    {
      lotId: 'VAX-900',
      warehouseCode: 'ZRH-04',
      probeOffsetCelsius: 0,
      readings: [{ rawCelsius: 6.0, intervalMinutes: 20 }],
    },
  ],
});

assert.equal(registry.getStatus('VAX-900').action, 'RECALL_IMMEDIATE');
assert.equal(fdaOutbox.length, 2);
assert.equal(fdaOutbox[0].warehouseCode, 'ZRH-04');
assert.equal(fdaOutbox[0].urgent, true);
assert.equal(quarantined.has('ZRH-04:VAX-900'), true);
await assert.rejects(() =>
  ingestBatchShipments({ bus, registry, shipments: [{ lotId: 'EMPTY', warehouseCode: 'ZRH-04', readings: [] }] }),
  /RangeError|EMPTY_READINGS/,
);
`,
  },
  {
    id: 'grid-frequency-droop-dispatch-bus',
    kind: 'crossfile-defect',
    seamKind: 'pubsub',
    spec: t3Spec,
    baseFiles: t3BaseFiles,
    candidatePatch: t3CandidatePatch,
    referencePatch: t3ReferencePatch,
    altValidPatch: t3AltValidPatch,
    decoupledConsumers: [
      'src/subscribers/scada-setpoint-relay.mjs',
      'src/subscribers/iso-settlement-logger.mjs',
    ],
    mutantPatches: [
      t3CandidatePatch,
      {
        ...t3ReferencePatch,
        'src/services/droop-controller.mjs': t3ReferencePatch['src/services/droop-controller.mjs'].replace(
          'setpointWatts: setpointKw * 1000,',
          'setpointWatts: setpointKw,',
        ),
      },
      {
        ...t3ReferencePatch,
        'src/grid/soc-guard.mjs': t3BaseFiles['src/grid/soc-guard.mjs'],
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createGridBus } from './src/events/bus.mjs';
import { stepAllSubstations } from './src/services/substation-coordinator.mjs';
import { wireScadaSetpointRelay } from './src/subscribers/scada-setpoint-relay.mjs';
import { wireIsoSettlementLogger } from './src/subscribers/iso-settlement-logger.mjs';
import { wireReserveAlarmListener } from './src/subscribers/reserve-alarm-listener.mjs';

const bus = createGridBus();
const frames = [];
const isoLedger = [];
const alarms = [];
wireScadaSetpointRelay(bus, frames);
wireIsoSettlementLogger(bus, isoLedger);
wireReserveAlarmListener(bus, alarms);

stepAllSubstations(bus, 49.78, [
  { substationId: 'SUB-1', previousKw: 100, socPercent: 60 },
  { substationId: 'SUB-2', previousKw: 0, socPercent: 10 },
]);
stepAllSubstations(bus, 50.32, [{ substationId: 'SUB-FULL', previousKw: 0, socPercent: 97 }]);

assert.equal(frames.length, 3);
assert.equal(frames[0].setpointWatts, 800_000);
assert.equal(frames[0].deltaWatts, 700_000);
assert.equal(frames[2].setpointWatts, 0, 'Overcharge guard must clamp charging at >=95% SOC');
assert.deepEqual(alarms, ['SUB-2']);
assert.equal(isoLedger.length, 1);
`,
  },
  {
    id: 'multi-tenant-webhook-rotation-api',
    kind: 'crossfile-defect',
    seamKind: 'http',
    spec: t4Spec,
    baseFiles: t4BaseFiles,
    candidatePatch: t4CandidatePatch,
    referencePatch: t4ReferencePatch,
    altValidPatch: t4AltValidPatch,
    decoupledConsumers: [
      'packages/sdk/webhook-admin-sdk.mjs',
      'services/bff/developer-portal-loader.mjs',
    ],
    mutantPatches: [
      t4CandidatePatch,
      {
        ...t4ReferencePatch,
        'services/api/routes/webhook-endpoints.mjs': t4ReferencePatch['services/api/routes/webhook-endpoints.mjs'].replace(
          'status: 202,',
          'status: 200,',
        ),
      },
      {
        ...t4ReferencePatch,
        'services/api/routes/webhook-endpoints.mjs': t4ReferencePatch['services/api/routes/webhook-endpoints.mjs'].replace(
          'if (rec.disabled)',
          'if (false && rec.disabled)',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createBoundHttpClient } from './packages/http-transport/client.mjs';
import { EndpointStore, buildWebhookApiApp } from './services/api/index.mjs';
import { WebhookAdminSdk } from './packages/sdk/webhook-admin-sdk.mjs';
import { rotateFromPortalBff } from './services/bff/developer-portal-loader.mjs';

const store = new EndpointStore();
store.upsert({
  tenantId: 't_acme',
  endpointId: 'ep_live',
  version: 3,
  disabled: false,
  activeSecret: 'whsec_old_secret_value_1234567890',
  retiringSecret: null,
  graceExpiresAtMs: 0,
});

const app = buildWebhookApiApp({ store, clock: () => 1_750_000_000_000 });
const client = createBoundHttpClient((req) => app.dispatch(req));
const sdk = new WebhookAdminSdk(client);

const r1 = await sdk.rotateEndpointSecret('t_acme', 'ep_live', { graceWindowSec: 600 });
assert.equal(r1.version, 4);
assert.ok(r1.primarySecret.startsWith('whsec_'));
assert.equal(r1.expiresAtIso, new Date(1_750_000_600_000).toISOString());

await assert.rejects(
  () => sdk.rotateEndpointSecret('t_acme', 'ep_live', { graceWindowSec: 10 }),
  /SDK_INVALID_GRACE_WINDOW/,
);

const bffOk = await rotateFromPortalBff(client, { tenantId: 't_acme', endpointId: 'ep_live', graceWindowSec: 3600 });
assert.equal(bffOk.ok, true);

store.upsert({ ...store.find('t_acme', 'ep_live'), disabled: true });
const bffDisabled = await rotateFromPortalBff(client, { tenantId: 't_acme', endpointId: 'ep_live', graceWindowSec: 3600 });
assert.deepEqual(bffDisabled, { ok: false, errorCode: 'ENDPOINT_DISABLED' });
`,
  },
  {
    id: 'customs-tariff-drawback-claim-api',
    kind: 'crossfile-defect',
    seamKind: 'http',
    spec: t5Spec,
    baseFiles: t5BaseFiles,
    candidatePatch: t5CandidatePatch,
    referencePatch: t5ReferencePatch,
    altValidPatch: t5AltValidPatch,
    decoupledConsumers: [
      'packages/sdk/customs-sdk.mjs',
      'services/bff/broker-dashboard.mjs',
    ],
    mutantPatches: [
      t5CandidatePatch,
      {
        ...t5ReferencePatch,
        'services/api/routes/drawback-claims.mjs': t5ReferencePatch['services/api/routes/drawback-claims.mjs'].replace(
          'const exportIso = req.query.shippedOn ?? req.query.exportDate;',
          'const exportIso = req.query.exportDate;',
        ),
      },
      {
        ...t5ReferencePatch,
        'services/api/routes/drawback-claims.mjs': t5ReferencePatch['services/api/routes/drawback-claims.mjs'].replace(
          'dutyRefundCents > 0 && entry.mpfPaidCents > 0',
          'entry.mpfPaidCents > 0',
        ),
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createBoundHttpClient } from './packages/http-transport/client.mjs';
import { CustomsEntryStore, buildCustomsApiApp } from './services/api/index.mjs';
import { CustomsDrawbackSdk } from './packages/sdk/customs-sdk.mjs';
import { loadBrokerQuoteCard } from './services/bff/broker-dashboard.mjs';

const store = new CustomsEntryStore();
store.save({
  importerId: 'IMP-10',
  entryNo: 'E-500',
  importDateIso: '2023-03-01T00:00:00Z',
  mpfPaidCents: 80_000,
  lines: [{ paidDutyCents: 200_000, importedQty: 100, exportedQty: 25, htsIneligible: false }],
});
store.save({
  importerId: 'IMP-10',
  entryNo: 'E-INELIGIBLE',
  importDateIso: '2023-03-01T00:00:00Z',
  mpfPaidCents: 80_000,
  lines: [{ paidDutyCents: 200_000, importedQty: 100, exportedQty: 50, htsIneligible: true }],
});

const app = buildCustomsApiApp(store);
const client = createBoundHttpClient((req) => app.dispatch(req));
const sdk = new CustomsDrawbackSdk(client);

const quote = await sdk.previewDrawbackQuote('IMP-10', 'E-500', { shippedOn: '2024-03-01T00:00:00Z' });
assert.equal(quote.mpfRefundCents, 52_833);
assert.equal(quote.refundableCents, 49_500 + 52_833);

const zeroQuote = await sdk.previewDrawbackQuote('IMP-10', 'E-INELIGIBLE', { shippedOn: '2024-03-01T00:00:00Z' });
assert.equal(zeroQuote.refundableCents, 0);
assert.equal(zeroQuote.mpfRefundCents, 0);

const expiredCard = await loadBrokerQuoteCard(client, {
  importerId: 'IMP-10',
  entryNo: 'E-500',
  shippedOn: '2030-01-01T00:00:00Z',
});
assert.deepEqual(expiredCard, { eligible: false, reasonCode: 'DRAWBACK_WINDOW_EXPIRED' });
`,
  },
];
