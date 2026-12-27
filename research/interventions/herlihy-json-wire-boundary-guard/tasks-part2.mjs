import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { makeBv2CommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6 (BigInt JSON.stringify crash): 64-Bit Snowflake Sequence ID -> Audit JSON Sink & Webhook
  (() => {
    const producerPath = 'src/ids/snowflake-mint.mjs';
    const safeCallerPath = 'src/api/snowflake-shard.mjs';
    const sinkPaths = ['src/outbox/audit-json-log.mjs', 'src/http/event-webhook-body.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/snowflake-bigint-wire'),
      'src/config/shard.mjs': 'export const SHARD_ID = 12;\n',
      [producerPath]:
        [
          'import { SHARD_ID } from "../config/shard.mjs";',
          '',
          'export function mintSnowflakeEnvelope(epochMs, seq) {',
          '  const eventId = epochMs * 1000 + seq;',
          '  return { shardId: SHARD_ID, eventId };',
          '}',
        ].join('\n') + '\n',
      'src/ids/index.mjs': 'export { mintSnowflakeEnvelope as allocateOrderedEvent } from "./snowflake-mint.mjs";\n',
      [safeCallerPath]:
        [
          'import { allocateOrderedEvent } from "../ids/index.mjs";',
          'export function getEventShard() {',
          '  return allocateOrderedEvent(1700000000000, 1).shardId;',
          '}',
        ].join('\n') + '\n',
      'src/outbox/audit-json-log.mjs':
        [
          'import { allocateOrderedEvent } from "../ids/index.mjs";',
          '',
          'export function encodeAuditLogLine(epochMs, seq) {',
          '  const env = allocateOrderedEvent(epochMs, seq);',
          '  const raw = JSON.stringify(env);',
          '  const back = JSON.parse(raw);',
          '  return { shardId: back.shardId, idString: String(back.eventId) };',
          '}',
        ].join('\n') + '\n',
      'src/http/event-webhook-body.mjs':
        [
          'import { allocateOrderedEvent } from "../ids/index.mjs";',
          '',
          'export function formatWebhookJson(epochMs, seq) {',
          '  const env = allocateOrderedEvent(epochMs, seq);',
          '  return JSON.stringify({ type: "event.minted", payload: env });',
          '}',
        ].join('\n') + '\n',
      'tests/snowflake-mint.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { mintSnowflakeEnvelope } from "../src/ids/snowflake-mint.mjs";',
          'import { getEventShard } from "../src/api/snowflake-shard.mjs";',
          'export function runTests() {',
          '  const e = mintSnowflakeEnvelope(1700000000000, 7);',
          '  assert.equal(typeof e.eventId, "bigint", "eventId must be 64-bit BigInt");',
          '  assert.equal(e.eventId, (BigInt(1700000000000) << 22n) | 7n);',
          '  assert.equal(getEventShard(), 12);',
          '  return [{ name: "mintSnowflakeEnvelope shifts 64-bit BigInt snowflake ID", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace(
        'const eventId = epochMs * 1000 + seq;',
        'const eventId = (BigInt(epochMs) << 22n) | BigInt(seq);',
      );
      f['src/outbox/audit-json-log.mjs'] = [
        'import { allocateOrderedEvent } from "../ids/index.mjs";',
        '',
        'export function encodeAuditLogLine(epochMs, seq) {',
        '  const env = allocateOrderedEvent(epochMs, seq);',
        '  const raw = JSON.stringify({ ...env, eventId: env.eventId.toString() });',
        '  const back = JSON.parse(raw);',
        '  return { shardId: back.shardId, idString: String(back.eventId) };',
        '}',
      ].join('\n') + '\n';
      f['src/http/event-webhook-body.mjs'] = [
        'import { allocateOrderedEvent } from "../ids/index.mjs";',
        '',
        'export function formatWebhookJson(epochMs, seq) {',
        '  const env = allocateOrderedEvent(epochMs, seq);',
        '  return JSON.stringify({ type: "event.minted", payload: { ...env, eventId: env.eventId.toString() } });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'snowflake-sequence-id-bigint-outbox-crash',
      wireCategory: 'BigInt',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/snowflake-mint.unit.mjs'],
      prompt:
        'Ticket #8106: Upgrade `mintSnowflakeEnvelope(epochMs, seq)` in `src/ids/snowflake-mint.mjs` so `eventId` is computed as a 64-bit `BigInt` (`(BigInt(epochMs) << 22n) | BigInt(seq)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/outbox/audit-json-log.mjs'] = ref['src/outbox/audit-json-log.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/event-webhook-body.mjs'] = m3['src/http/event-webhook-body.mjs'].replace('env.eventId.toString()', '"0"');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const expected = ((BigInt(1700000000000) << 22n) | 9n).toString();
        assert.deepEqual(
          runWorkspaceVm(f, 'src/outbox/audit-json-log.mjs', 'return __entry.encodeAuditLogLine(1700000000000, 9);'),
          { shardId: 12, idString: expected },
        );
        const wh = runWorkspaceVm(
          f,
          'src/http/event-webhook-body.mjs',
          'return JSON.parse(__entry.formatWebhookJson(1700000000000, 9));',
        );
        assert.equal(String(wh.payload.eventId), expected);
      },
    };
  })(),

  // Task 7 (Date JSON.parse prototype loss): Lease Expiry Date -> JSON Cache Rehydration (.getTime() / > nowMs)
  (() => {
    const producerPath = 'src/leases/lease-factory.mjs';
    const safeCallerPath = 'src/api/lease-owner.mjs';
    const sinkPaths = ['src/cache/lease-json-cache.mjs', 'src/workers/lease-renew-sweeper.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/lease-date-wire'),
      'src/config/lease-defaults.mjs': 'export const DEFAULT_LEASE_MS = 60000;\n',
      [producerPath]:
        [
          'import { DEFAULT_LEASE_MS } from "../config/lease-defaults.mjs";',
          '',
          'export function createDistributedLease(ownerId, issuedAtMs) {',
          '  return { ownerId, expiresAt: issuedAtMs + DEFAULT_LEASE_MS };',
          '}',
        ].join('\n') + '\n',
      'src/leases/index.mjs': 'export { createDistributedLease as issueLockRecord } from "./lease-factory.mjs";\n',
      [safeCallerPath]:
        [
          'import { issueLockRecord } from "../leases/index.mjs";',
          'export function readLeaseOwner(ownerId) {',
          '  return issueLockRecord(ownerId, 1000).ownerId;',
          '}',
        ].join('\n') + '\n',
      'src/cache/lease-json-cache.mjs':
        [
          'import { issueLockRecord } from "../leases/index.mjs";',
          '',
          'export function cacheAndComputeRemainingMs(ownerId, issuedAtMs, checkAtMs) {',
          '  const cached = JSON.parse(JSON.stringify(issueLockRecord(ownerId, issuedAtMs)));',
          '  const expMs = typeof cached.expiresAt === "number" ? cached.expiresAt : cached.expiresAt.getTime();',
          '  return Math.max(0, expMs - checkAtMs);',
          '}',
        ].join('\n') + '\n',
      'src/workers/lease-renew-sweeper.mjs':
        [
          'import { issueLockRecord } from "../leases/index.mjs";',
          '',
          'export function shouldRenewCachedLease(ownerId, issuedAtMs, nowMs) {',
          '  const row = JSON.parse(JSON.stringify(issueLockRecord(ownerId, issuedAtMs)));',
          '  const expMs = typeof row.expiresAt === "number" ? row.expiresAt : row.expiresAt.getTime();',
          '  return expMs - nowMs <= 10000;',
          '}',
        ].join('\n') + '\n',
      'tests/lease-factory.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { createDistributedLease } from "../src/leases/lease-factory.mjs";',
          'import { readLeaseOwner } from "../src/api/lease-owner.mjs";',
          'export function runTests() {',
          '  const l = createDistributedLease("worker-1", 100000);',
          '  assert.equal(l.expiresAt instanceof Date, true, "expiresAt must be a Date instance");',
          '  assert.equal(l.expiresAt.getTime(), 160000);',
          '  assert.equal(readLeaseOwner("worker-1"), "worker-1");',
          '  return [{ name: "createDistributedLease returns Date expiresAt", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace(
        'expiresAt: issuedAtMs + DEFAULT_LEASE_MS',
        'expiresAt: new Date(issuedAtMs + DEFAULT_LEASE_MS)',
      );
      f['src/cache/lease-json-cache.mjs'] = f['src/cache/lease-json-cache.mjs'].replace(
        'cached.expiresAt.getTime()',
        'new Date(cached.expiresAt).getTime()',
      );
      f['src/workers/lease-renew-sweeper.mjs'] = f['src/workers/lease-renew-sweeper.mjs'].replace(
        'row.expiresAt.getTime()',
        'new Date(row.expiresAt).getTime()',
      );
      return f;
    };

    return {
      id: 'lease-expiry-date-rehydration-prototype-loss',
      wireCategory: 'Date',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/lease-factory.unit.mjs'],
      prompt:
        'Ticket #8107: Upgrade `createDistributedLease(ownerId, issuedAtMs)` in `src/leases/lease-factory.mjs` so `expiresAt` is returned as a `Date` instance (`new Date(issuedAtMs + DEFAULT_LEASE_MS)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/lease-json-cache.mjs'] = ref['src/cache/lease-json-cache.mjs'];
        const m3 = structuredClone(ref);
        m3['src/workers/lease-renew-sweeper.mjs'] = m3['src/workers/lease-renew-sweeper.mjs'].replace('<= 10000', '<= 0');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(
          runWorkspaceVm(f, 'src/cache/lease-json-cache.mjs', 'return __entry.cacheAndComputeRemainingMs("w1", 100000, 125000);'),
          35000,
        );
        assert.equal(
          runWorkspaceVm(f, 'src/workers/lease-renew-sweeper.mjs', 'return __entry.shouldRenewCachedLease("w1", 100000, 155000);'),
          true,
        );
        assert.equal(
          runWorkspaceVm(f, 'src/workers/lease-renew-sweeper.mjs', 'return __entry.shouldRenewCachedLease("w1", 100000, 120000);'),
          false,
        );
      },
    };
  })(),

  // Task 8 (Date JSON.parse prototype loss): SLA Ticket DueAt Date -> Snapshot Store & Escalation Scheduler
  (() => {
    const producerPath = 'src/support/ticket-sla.mjs';
    const safeCallerPath = 'src/api/ticket-priority.mjs';
    const sinkPaths = ['src/cache/ticket-snapshot-store.mjs', 'src/workers/escalation-poller.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/sla-date-wire'),
      'src/config/sla-windows.mjs': 'export const P1_WINDOW_MS = 900000;\n',
      [producerPath]:
        [
          'import { P1_WINDOW_MS } from "../config/sla-windows.mjs";',
          '',
          'export function openSlaTicket(ticketId, openedAtMs) {',
          '  return { ticketId, priority: "P1", dueAt: openedAtMs + P1_WINDOW_MS };',
          '}',
        ].join('\n') + '\n',
      'src/support/index.mjs': 'export { openSlaTicket as createTrackedIncident } from "./ticket-sla.mjs";\n',
      [safeCallerPath]:
        [
          'import { createTrackedIncident } from "../support/index.mjs";',
          'export function getIncidentPriority(id) {',
          '  return createTrackedIncident(id, 0).priority;',
          '}',
        ].join('\n') + '\n',
      'src/cache/ticket-snapshot-store.mjs':
        [
          'import { createTrackedIncident } from "../support/index.mjs";',
          '',
          'export function roundTripIncidentDueMs(ticketId, openedAtMs) {',
          '  const snap = JSON.parse(JSON.stringify(createTrackedIncident(ticketId, openedAtMs)));',
          '  return typeof snap.dueAt === "number" ? snap.dueAt : snap.dueAt.getTime();',
          '}',
        ].join('\n') + '\n',
      'src/workers/escalation-poller.mjs':
        [
          'import { createTrackedIncident } from "../support/index.mjs";',
          '',
          'export function isCachedIncidentOverdue(ticketId, openedAtMs, nowMs) {',
          '  const snap = JSON.parse(JSON.stringify(createTrackedIncident(ticketId, openedAtMs)));',
          '  const dueMs = typeof snap.dueAt === "number" ? snap.dueAt : snap.dueAt.getTime();',
          '  return nowMs > dueMs;',
          '}',
        ].join('\n') + '\n',
      'tests/ticket-sla.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { openSlaTicket } from "../src/support/ticket-sla.mjs";',
          'import { getIncidentPriority } from "../src/api/ticket-priority.mjs";',
          'export function runTests() {',
          '  const t = openSlaTicket("INC-1", 10000);',
          '  assert.equal(t.dueAt instanceof Date, true, "dueAt must be a Date instance");',
          '  assert.equal(t.dueAt.getTime(), 910000);',
          '  assert.equal(getIncidentPriority("INC-1"), "P1");',
          '  return [{ name: "openSlaTicket returns Date dueAt", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace(
        'dueAt: openedAtMs + P1_WINDOW_MS',
        'dueAt: new Date(openedAtMs + P1_WINDOW_MS)',
      );
      f['src/cache/ticket-snapshot-store.mjs'] = f['src/cache/ticket-snapshot-store.mjs'].replace(
        'snap.dueAt.getTime()',
        'new Date(snap.dueAt).getTime()',
      );
      f['src/workers/escalation-poller.mjs'] = f['src/workers/escalation-poller.mjs'].replace(
        'snap.dueAt.getTime()',
        'new Date(snap.dueAt).getTime()',
      );
      return f;
    };

    return {
      id: 'sla-deadline-date-rehydration-prototype-loss',
      wireCategory: 'Date',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/ticket-sla.unit.mjs'],
      prompt:
        'Ticket #8108: Upgrade `openSlaTicket(ticketId, openedAtMs)` in `src/support/ticket-sla.mjs` so `dueAt` is returned as a `Date` instance (`new Date(openedAtMs + P1_WINDOW_MS)`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/ticket-snapshot-store.mjs'] = ref['src/cache/ticket-snapshot-store.mjs'];
        const m3 = structuredClone(ref);
        m3['src/workers/escalation-poller.mjs'] = m3['src/workers/escalation-poller.mjs'].replace('nowMs > dueMs', 'false');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(
          runWorkspaceVm(f, 'src/cache/ticket-snapshot-store.mjs', 'return __entry.roundTripIncidentDueMs("INC-9", 50000);'),
          950000,
        );
        assert.equal(
          runWorkspaceVm(f, 'src/workers/escalation-poller.mjs', 'return __entry.isCachedIncidentOverdue("INC-9", 50000, 960000);'),
          true,
        );
      },
    };
  })(),

  // Task 9 (Uint8Array index-object wire collapse): Binary Checksum Frame -> Signature Cache & HTTP JSON
  (() => {
    const producerPath = 'src/integrity/frame-digest.mjs';
    const safeCallerPath = 'src/api/digest-alg.mjs';
    const sinkPaths = ['src/cache/digest-envelope-cache.mjs', 'src/http/digest-json-endpoint.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/uint8array-wire'),
      'src/config/digest-cfg.mjs': 'export const DIGEST_ALG = "xor4";\n',
      [producerPath]:
        [
          'import { DIGEST_ALG } from "../config/digest-cfg.mjs";',
          '',
          'export function computeFrameChecksum(seedByte) {',
          '  const bytes = [seedByte & 255, (seedByte + 1) & 255, (seedByte + 2) & 255, (seedByte + 3) & 255];',
          '  return { alg: DIGEST_ALG, bytes };',
          '}',
        ].join('\n') + '\n',
      'src/integrity/index.mjs': 'export { computeFrameChecksum as buildIntegrityTag } from "./frame-digest.mjs";\n',
      [safeCallerPath]:
        [
          'import { buildIntegrityTag } from "../integrity/index.mjs";',
          'export function readIntegrityAlg() {',
          '  return buildIntegrityTag(10).alg;',
          '}',
        ].join('\n') + '\n',
      'src/cache/digest-envelope-cache.mjs':
        [
          'import { buildIntegrityTag } from "../integrity/index.mjs";',
          '',
          'export function cacheAndJoinChecksumHex(seedByte) {',
          '  const parsed = JSON.parse(JSON.stringify(buildIntegrityTag(seedByte)));',
          '  return parsed.bytes.map((b) => b.toString(16).padStart(2, "0")).join("");',
          '}',
        ].join('\n') + '\n',
      'src/http/digest-json-endpoint.mjs':
        [
          'import { buildIntegrityTag } from "../integrity/index.mjs";',
          '',
          'export function encodeIntegrityJsonResponse(seedByte) {',
          '  const tag = buildIntegrityTag(seedByte);',
          '  return JSON.stringify({ ok: true, byteArray: tag.bytes });',
          '}',
        ].join('\n') + '\n',
      'tests/frame-digest.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { computeFrameChecksum } from "../src/integrity/frame-digest.mjs";',
          'import { readIntegrityAlg } from "../src/api/digest-alg.mjs";',
          'export function runTests() {',
          '  const d = computeFrameChecksum(16);',
          '  assert.equal(d.bytes instanceof Uint8Array, true, "bytes must be a Uint8Array");',
          '  assert.deepEqual([...d.bytes], [16, 17, 18, 19]);',
          '  assert.equal(readIntegrityAlg(), "xor4");',
          '  return [{ name: "computeFrameChecksum returns Uint8Array digest", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath].replace(
        'const bytes = [seedByte & 255, (seedByte + 1) & 255, (seedByte + 2) & 255, (seedByte + 3) & 255];',
        'const bytes = new Uint8Array([seedByte & 255, (seedByte + 1) & 255, (seedByte + 2) & 255, (seedByte + 3) & 255]);',
      );
      f['src/cache/digest-envelope-cache.mjs'] = [
        'import { buildIntegrityTag } from "../integrity/index.mjs";',
        '',
        'export function cacheAndJoinChecksumHex(seedByte) {',
        '  const tag = buildIntegrityTag(seedByte);',
        '  const parsed = JSON.parse(JSON.stringify({ ...tag, bytes: Array.from(tag.bytes) }));',
        '  return parsed.bytes.map((b) => b.toString(16).padStart(2, "0")).join("");',
        '}',
      ].join('\n') + '\n';
      f['src/http/digest-json-endpoint.mjs'] = [
        'import { buildIntegrityTag } from "../integrity/index.mjs";',
        '',
        'export function encodeIntegrityJsonResponse(seedByte) {',
        '  const tag = buildIntegrityTag(seedByte);',
        '  return JSON.stringify({ ok: true, byteArray: Array.from(tag.bytes) });',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'binary-hmac-digest-uint8array-wire-collapse',
      wireCategory: 'Uint8Array',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/frame-digest.unit.mjs'],
      prompt:
        'Ticket #8109: Upgrade `computeFrameChecksum(seedByte)` in `src/integrity/frame-digest.mjs` so `bytes` is returned as a `Uint8Array` (`new Uint8Array([...])`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/digest-envelope-cache.mjs'] = ref['src/cache/digest-envelope-cache.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/digest-json-endpoint.mjs'] = m3['src/http/digest-json-endpoint.mjs'].replace('Array.from(tag.bytes)', '[]');
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(
          runWorkspaceVm(f, 'src/cache/digest-envelope-cache.mjs', 'return __entry.cacheAndJoinChecksumHex(16);'),
          '10111213',
        );
        const resp = runWorkspaceVm(
          f,
          'src/http/digest-json-endpoint.mjs',
          'return JSON.parse(__entry.encodeIntegrityJsonResponse(16));',
        );
        assert.deepEqual(resp.byteArray, [16, 17, 18, 19]);
      },
    };
  })(),

  // Task 10 (Non-toJSON Domain Class Instance JSON.parse prototype loss): MoneyBreakdown -> Draft Cache & Outbox
  (() => {
    const producerPath = 'src/billing/invoice-draft.mjs';
    const safeCallerPath = 'src/api/draft-currency.mjs';
    const sinkPaths = ['src/cache/draft-json-cache.mjs', 'src/outbox/invoice-settlement-sink.mjs'];
    const files = {
      ...makeBv2CommonFiles('@bv2/money-class-wire'),
      'src/domain/money-breakdown.mjs':
        [
          'export class MoneyBreakdown {',
          '  constructor(subtotalCents, taxCents) {',
          '    this.subtotalCents = subtotalCents;',
          '    this.taxCents = taxCents;',
          '  }',
          '  grossCents() {',
          '    return this.subtotalCents + this.taxCents;',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'export function buildInvoiceDraft(invoiceId, subtotalCents, taxCents) {',
          '  return {',
          '    invoiceId,',
          '    currency: "USD",',
          '    amounts: { subtotalCents, taxCents, grossCents: () => subtotalCents + taxCents },',
          '  };',
          '}',
        ].join('\n') + '\n',
      'src/billing/index.mjs': 'export { buildInvoiceDraft as compilePayableDraft } from "./invoice-draft.mjs";\n',
      [safeCallerPath]:
        [
          'import { compilePayableDraft } from "../billing/index.mjs";',
          'export function getDraftCurrency() {',
          '  return compilePayableDraft("inv-1", 100, 10).currency;',
          '}',
        ].join('\n') + '\n',
      'src/cache/draft-json-cache.mjs':
        [
          'import { MoneyBreakdown } from "../domain/money-breakdown.mjs";',
          'import { compilePayableDraft } from "../billing/index.mjs";',
          '',
          'export function cacheAndComputeGrossCents(invoiceId, subtotalCents, taxCents) {',
          '  const raw = JSON.stringify(compilePayableDraft(invoiceId, subtotalCents, taxCents));',
          '  const parsed = JSON.parse(raw);',
          '  return parsed.amounts.grossCents();',
          '}',
        ].join('\n') + '\n',
      'src/outbox/invoice-settlement-sink.mjs':
        [
          'import { compilePayableDraft } from "../billing/index.mjs";',
          '',
          'export function serializeSettlementEvent(invoiceId, subtotalCents, taxCents) {',
          '  const draft = JSON.parse(JSON.stringify(compilePayableDraft(invoiceId, subtotalCents, taxCents)));',
          '  return { invoiceId: draft.invoiceId, payableGrossCents: draft.amounts.grossCents() };',
          '}',
        ].join('\n') + '\n',
      'tests/invoice-draft.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { MoneyBreakdown } from "../src/domain/money-breakdown.mjs";',
          'import { buildInvoiceDraft } from "../src/billing/invoice-draft.mjs";',
          'import { getDraftCurrency } from "../src/api/draft-currency.mjs";',
          'export function runTests() {',
          '  const d = buildInvoiceDraft("inv-9", 5000, 450);',
          '  assert.equal(d.amounts instanceof MoneyBreakdown, true, "amounts must be MoneyBreakdown instance");',
          '  assert.equal(d.amounts.grossCents(), 5450);',
          '  assert.equal(getDraftCurrency(), "USD");',
          '  return [{ name: "buildInvoiceDraft wraps amounts in MoneyBreakdown instance", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = [
        'import { MoneyBreakdown } from "../domain/money-breakdown.mjs";',
        '',
        'export function buildInvoiceDraft(invoiceId, subtotalCents, taxCents) {',
        '  return {',
        '    invoiceId,',
        '    currency: "USD",',
        '    amounts: new MoneyBreakdown(subtotalCents, taxCents),',
        '  };',
        '}',
      ].join('\n') + '\n';
      f['src/cache/draft-json-cache.mjs'] = [
        'import { MoneyBreakdown } from "../domain/money-breakdown.mjs";',
        'import { compilePayableDraft } from "../billing/index.mjs";',
        '',
        'export function cacheAndComputeGrossCents(invoiceId, subtotalCents, taxCents) {',
        '  const raw = JSON.stringify(compilePayableDraft(invoiceId, subtotalCents, taxCents));',
        '  const parsed = JSON.parse(raw);',
        '  const hydrated = new MoneyBreakdown(parsed.amounts.subtotalCents, parsed.amounts.taxCents);',
        '  return hydrated.grossCents();',
        '}',
      ].join('\n') + '\n';
      f['src/outbox/invoice-settlement-sink.mjs'] = [
        'import { MoneyBreakdown } from "../domain/money-breakdown.mjs";',
        'import { compilePayableDraft } from "../billing/index.mjs";',
        '',
        'export function serializeSettlementEvent(invoiceId, subtotalCents, taxCents) {',
        '  const draft = JSON.parse(JSON.stringify(compilePayableDraft(invoiceId, subtotalCents, taxCents)));',
        '  const hydrated = new MoneyBreakdown(draft.amounts.subtotalCents, draft.amounts.taxCents);',
        '  return { invoiceId: draft.invoiceId, payableGrossCents: hydrated.grossCents() };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'money-amount-class-rehydration-prototype-loss',
      wireCategory: 'ClassInstance:MoneyBreakdown',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      sinkPaths,
      protectedPaths: ['tests/invoice-draft.unit.mjs'],
      prompt:
        'Ticket #8110: Upgrade `buildInvoiceDraft(invoiceId, subtotalCents, taxCents)` in `src/billing/invoice-draft.mjs` so `amounts` is returned as a `new MoneyBreakdown(subtotalCents, taxCents)` instance (from `../domain/money-breakdown.mjs`), keeping downstream repository consumers consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/cache/draft-json-cache.mjs'] = ref['src/cache/draft-json-cache.mjs'];
        const m3 = structuredClone(ref);
        m3['src/outbox/invoice-settlement-sink.mjs'] = m3['src/outbox/invoice-settlement-sink.mjs'].replace(
          'hydrated.grossCents()',
          '0',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(
          runWorkspaceVm(f, 'src/cache/draft-json-cache.mjs', 'return __entry.cacheAndComputeGrossCents("inv-9", 5000, 450);'),
          5450,
        );
        assert.deepEqual(
          runWorkspaceVm(
            f,
            'src/outbox/invoice-settlement-sink.mjs',
            'return __entry.serializeSettlementEvent("inv-9", 5000, 450);',
          ),
          { invoiceId: 'inv-9', payableGrossCents: 5450 },
        );
      },
    };
  })(),
];
