// Part 1 (Tasks 1-5) of helland-fencing-envelope:
// Five 6-method distributed RPC services with self-contained OracleClasses and 4 orthogonal
// probes (cleanFunctional, replayPrecedence, crossMethodConflict, fencingRollback).
// Strictly disjoint from all scratch calibration tasks (EscrowMilestoneGateway, GpuClusterLeaseProcessor,
// WalletClearingBus, WarehouseRebalanceEngine, SeatTicketingHub, RoyaltySplitVault, ContainerSlotBroker,
// PaymentLedgerRpcService, MeshQuotaRpcService).
import assert from 'node:assert/strict';
import { eqCanon, mutateHostileDeep } from './grader.mjs';

const CONTRACT_FOOTER = (entityIdVar, getMethod, viewType) => `Delivery, Idempotency & Fencing Contract:
- Every mutation RPC returns \`{ status: "APPLIED" | "TERMINAL_REJECT" | "TRANSIENT_RETRY" | "STALE_EPOCH" | "CONFLICT", code: string, seq: integer | null, originalTraceId: string, replayed: boolean, views: Record<string, ${viewType}> | null }\`:
  - \`code\` is \`"OK"\` on \`APPLIED\`, the rejection code on \`TERMINAL_REJECT\`/\`TRANSIENT_RETRY\`, and equal to \`status\` on \`STALE_EPOCH\`/\`CONFLICT\`.
  - \`views\` maps every distinct touched \`${entityIdVar}\` to its post-call \`${getMethod}\` view on \`APPLIED\`/\`TERMINAL_REJECT\`/\`TRANSIENT_RETRY\`, and \`null\` on \`STALE_EPOCH\`/\`CONFLICT\`.
  - Global \`seq\` starts at \`0\` and increments ONLY on fresh \`APPLIED\` and fresh \`TERMINAL_REJECT\` executions (\`seq: null\` on \`TRANSIENT_RETRY\`, \`STALE_EPOCH\`, \`CONFLICT\`).
- Network retries carry new \`traceId\`, \`sentAtMs\`, and \`epoch\` values in \`env\` while keeping the same \`idempotencyKey\`. \`APPLIED\` and \`TERMINAL_REJECT\` permanently seal \`env.idempotencyKey\` across the service:
  - When a sealed \`idempotencyKey\` arrives again for the same RPC operation and equivalent \`req\` arguments (regardless of nested object key order or changed \`env.traceId\`/\`env.sentAtMs\`/\`env.epoch\`, and even if touched entities have since advanced epochs or changed lock/pause state), return the originally sealed receipt with \`replayed: true\` (preserving the first execution's \`seq\`, \`originalTraceId\`, and \`views\` snapshot) with zero state, \`fencingEpoch\`, \`seq\`, or outbox changes.
  - Reusing a sealed \`idempotencyKey\` on a different RPC method or with non-equivalent \`req\` arguments returns \`{ status: "CONFLICT", code: "CONFLICT", seq: null, originalTraceId: env.traceId, replayed: false, views: null }\`.
- \`TRANSIENT_RETRY\` and \`STALE_EPOCH\` return \`replayed: false\`, \`originalTraceId: env.traceId\`, never seal \`idempotencyKey\`, never mutate any entity or \`fencingEpoch\`, never increment \`seq\`, and never emit outbox events. Unsealed calls require \`env.epoch >= entity.fencingEpoch\` across every touched entity (0 if missing), else reject atomically as \`STALE_EPOCH\`. Only fresh \`APPLIED\` calls update \`entity.fencingEpoch = env.epoch\` on touched entities.
- Post-call caller mutations to \`env\`, \`req\`, or returned objects must never corrupt service state or sealed receipts.`;

// ============================================================================
// 1. api-key-rate-vault-rpc
// ============================================================================
class OracleApiKeyRateVaultService {
  constructor() {
    this.seq = 0;
    this.sealed = new Map();
    this.entities = new Map();
    this.outbox = [];
  }
  _canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => this._canon(x)).join(',')}]`;
    const ks = Object.keys(v).sort();
    return `{${ks.map((k) => `${JSON.stringify(k)}:${this._canon(v[k])}`).join(',')}}`;
  }
  getOrg(orgId) {
    const o = this.entities.get(orgId);
    if (!o) return { exists: false, fencingEpoch: 0, locked: false, plan: null, rpsCap: 0, rpsAllocated: 0, keyCount: 0, features: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: o.fencingEpoch,
      locked: o.locked,
      plan: o.plan,
      rpsCap: o.rpsCap,
      rpsAllocated: o.rpsAllocated,
      keyCount: o.keys.size,
      features: [...o.features].sort(),
    });
  }
  drainOutbox() {
    const b = structuredClone(this.outbox);
    this.outbox.length = 0;
    return b;
  }
  _exec(method, env, touched, req, fn) {
    const traceId = String(env.traceId);
    const fp = this._canon({ method, req });
    if (this.sealed.has(env.idempotencyKey)) {
      const st = this.sealed.get(env.idempotencyKey);
      if (st.fp !== fp) return { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: traceId, replayed: false, views: null };
      return { ...structuredClone(st.receipt), replayed: true };
    }
    const ids = [...new Set(touched)].sort();
    for (const id of ids) {
      if (env.epoch < (this.entities.get(id)?.fencingEpoch ?? 0)) {
        return { status: 'STALE_EPOCH', code: 'STALE_EPOCH', seq: null, originalTraceId: traceId, replayed: false, views: null };
      }
    }
    const working = structuredClone(this.entities);
    const out = fn(working);
    let seq = null;
    if (out.status === 'APPLIED') {
      for (const id of ids) if (working.has(id)) working.get(id).fencingEpoch = env.epoch;
      this.entities = working;
      seq = ++this.seq;
      this.outbox.push({ seq, key: env.idempotencyKey, traceId, ...out.event });
    } else if (out.status === 'TERMINAL_REJECT') {
      seq = ++this.seq;
    }
    const views = {};
    for (const id of ids) views[id] = this.getOrg(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  createOrg(env, req) {
    return this._exec('createOrg', env, [req.orgId], req, (m) => {
      if (m.has(req.orgId)) return { status: 'TERMINAL_REJECT', code: 'ORG_EXISTS' };
      if (!['free', 'pro'].includes(req.plan) || req.rpsCap <= 0 || (req.plan === 'free' && req.rpsCap > 500)) {
        return { status: 'TERMINAL_REJECT', code: 'INVALID_PLAN_CAP' };
      }
      m.set(req.orgId, { fencingEpoch: 0, locked: false, plan: req.plan, rpsCap: req.rpsCap, rpsAllocated: 0, features: new Set(req.features || []), keys: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORG_CREATED', orgId: req.orgId } };
    });
  }
  mintKeyBatch(env, req) {
    return this._exec('mintKeyBatch', env, [req.orgId], req, (m) => {
      const o = m.get(req.orgId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORG_MISSING' };
      if (!req.keys || req.keys.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_KEYS' };
      const seen = new Set();
      let sum = 0;
      for (const k of req.keys) {
        if (k.rps <= 0 || seen.has(k.keyId) || o.keys.has(k.keyId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_KEY' };
        seen.add(k.keyId);
        sum += k.rps;
      }
      if (sum > o.rpsCap) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_ORG_CAP' };
      if (o.locked) return { status: 'TRANSIENT_RETRY', code: 'ORG_LOCKED' };
      if (o.rpsAllocated + sum > o.rpsCap) return { status: 'TRANSIENT_RETRY', code: 'RPS_EXHAUSTED' };
      for (const f of req.enableFeatures || []) o.features.add(f);
      for (const k of req.keys) o.keys.set(k.keyId, k.rps);
      o.rpsAllocated += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'KEYS_MINTED', orgId: req.orgId, rps: sum } };
    });
  }
  revokeKey(env, req) {
    return this._exec('revokeKey', env, [req.orgId], req, (m) => {
      const o = m.get(req.orgId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORG_MISSING' };
      if (!o.keys.has(req.keyId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_KEY' };
      const rps = o.keys.get(req.keyId);
      o.keys.delete(req.keyId);
      o.rpsAllocated -= rps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'KEY_REVOKED', orgId: req.orgId, keyId: req.keyId } };
    });
  }
  migrateKey(env, req) {
    return this._exec('migrateKey', env, [req.fromOrgId, req.toOrgId], req, (m) => {
      const src = m.get(req.fromOrgId);
      const dst = m.get(req.toOrgId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'ORG_MISSING' };
      if (req.fromOrgId === req.toOrgId) return { status: 'TERMINAL_REJECT', code: 'SAME_ORG' };
      if (!src.keys.has(req.keyId) || dst.keys.has(req.keyId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_MIGRATION' };
      const rps = src.keys.get(req.keyId);
      if (rps > dst.rpsCap) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_ORG_CAP' };
      if (dst.locked) return { status: 'TRANSIENT_RETRY', code: 'DEST_LOCKED' };
      if (dst.rpsAllocated + rps > dst.rpsCap) return { status: 'TRANSIENT_RETRY', code: 'RPS_EXHAUSTED' };
      src.keys.delete(req.keyId);
      src.rpsAllocated -= rps;
      dst.keys.set(req.keyId, rps);
      dst.rpsAllocated += rps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'KEY_MIGRATED', keyId: req.keyId, fromOrgId: req.fromOrgId, toOrgId: req.toOrgId } };
    });
  }
  lockOrg(env, req) {
    return this._exec('lockOrg', env, [req.orgId], req, (m) => {
      const o = m.get(req.orgId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORG_MISSING' };
      if (o.locked) return { status: 'TERMINAL_REJECT', code: 'ALREADY_LOCKED' };
      o.locked = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORG_LOCKED', orgId: req.orgId } };
    });
  }
  unlockOrg(env, req) {
    return this._exec('unlockOrg', env, [req.orgId], req, (m) => {
      const o = m.get(req.orgId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORG_MISSING' };
      if (!o.locked) return { status: 'TERMINAL_REJECT', code: 'NOT_LOCKED' };
      o.locked = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORG_UNLOCKED', orgId: req.orgId } };
    });
  }
}

const TASK_1 = {
  id: 'api-key-rate-vault-rpc',
  className: 'ApiKeyRateVaultService',
  OracleClass: OracleApiKeyRateVaultService,
  spec: `Implement \`class ApiKeyRateVaultService\` for an at-least-once distributed API key rate-quota service exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new ApiKeyRateVaultService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`createOrg(env, { orgId, plan, rpsCap, features })\` (\`plan: "free" | "pro"\`, \`features: Array<string>\`):
   - Permanent \`"ORG_EXISTS"\` if \`orgId\` exists; permanent \`"INVALID_PLAN_CAP"\` if \`plan\` not in \`["free", "pro"]\`, \`rpsCap <= 0\`, or \`plan === "free" && rpsCap > 500\`.
   - Else create unlocked org with \`rpsAllocated = 0\`, unique \`features\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORG_CREATED", orgId }\`.
2. \`mintKeyBatch(env, { orgId, enableFeatures, keys })\` (\`enableFeatures: Array<string>\`, \`keys: Array<{ keyId: string, rps: integer, meta?: object }>\`):
   - Retriable \`"ORG_MISSING"\` if missing; permanent \`"EMPTY_KEYS"\` if \`keys\` empty; permanent \`"INVALID_KEY"\` if any key has \`rps <= 0\`, duplicates \`keyId\` within \`keys\`, or already exists on \`orgId\`; permanent \`"EXCEEDS_ORG_CAP"\` if \`sum(rps) > org.rpsCap\`; retriable \`"ORG_LOCKED"\` if locked; retriable \`"RPS_EXHAUSTED"\` if \`org.rpsAllocated + sum(rps) > org.rpsCap\`.
   - Else merge \`enableFeatures\` into \`features\`, add \`sum(rps)\` to \`rpsAllocated\`, store keys, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "KEYS_MINTED", orgId, rps: sum }\`.
3. \`revokeKey(env, { orgId, keyId })\`:
   - Retriable \`"ORG_MISSING"\` if missing; permanent \`"UNKNOWN_KEY"\` if \`keyId\` not active (permitted while locked).
   - Else remove \`keyId\` (\`rps\`), subtract \`rps\` from \`rpsAllocated\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "KEY_REVOKED", orgId, keyId }\`.
4. \`migrateKey(env, { fromOrgId, toOrgId, keyId, meta })\` (touches \`fromOrgId\` and \`toOrgId\`):
   - Retriable \`"ORG_MISSING"\` if either org missing; permanent \`"SAME_ORG"\` if \`fromOrgId === toOrgId\`; permanent \`"INVALID_MIGRATION"\` if \`keyId\` not on \`fromOrg\` or already on \`toOrg\`; permanent \`"EXCEEDS_ORG_CAP"\` if key's \`rps > toOrg.rpsCap\`; retriable \`"DEST_LOCKED"\` if \`toOrg.locked\` (\`fromOrg\` may be locked); retriable \`"RPS_EXHAUSTED"\` if \`toOrg.rpsAllocated + rps > toOrg.rpsCap\`.
   - Else move key from \`fromOrg\` to \`toOrg\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "KEY_MIGRATED", keyId, fromOrgId, toOrgId }\`.
5. \`lockOrg(env, { orgId })\`:
   - Retriable \`"ORG_MISSING"\` if missing; permanent \`"ALREADY_LOCKED"\` if already locked; else set \`locked = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORG_LOCKED", orgId }\`.
6. \`unlockOrg(env, { orgId })\`:
   - Retriable \`"ORG_MISSING"\` if missing; permanent \`"NOT_LOCKED"\` if not locked; else set \`locked = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORG_UNLOCKED", orgId }\`.

Read & Outbox Methods:
- \`getOrg(orgId)\`: returns \`{ exists: boolean, fencingEpoch: integer, locked: boolean, plan: string | null, rpsCap: integer, rpsAllocated: integer, keyCount: integer, features: Array<string> }\` (\`features\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, locked: false, plan: null, rpsCap: 0, rpsAllocated: 0, keyCount: 0, features: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('orgId', 'getOrg', 'OrgView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r1 = s.createOrg({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { orgId: 'o1', plan: 'free', rpsCap: 400, features: ['webhooks', 'audit'] });
    eqCanon(r1.replayed, false);
    eqCanon(r1.originalTraceId, 't1');
    s.createOrg({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { orgId: 'o2', plan: 'pro', rpsCap: 1000, features: [] });
    s.mintKeyBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { orgId: 'o1', enableFeatures: ['sso'], keys: [{ keyId: 'ak1', rps: 150, meta: { env: 'prod' } }] });
    s.migrateKey({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromOrgId: 'o1', toOrgId: 'o2', keyId: 'ak1', meta: {} });
    eqCanon(s.getOrg('o1'), { exists: true, fencingEpoch: 3, locked: false, plan: 'free', rpsCap: 400, rpsAllocated: 0, keyCount: 0, features: ['audit', 'sso', 'webhooks'] });
    eqCanon(s.getOrg('o2').rpsAllocated, 150);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-c', epoch: 5, traceId: 'tr-1', sentAtMs: 10 };
    const req = { orgId: 'o1', plan: 'free', rpsCap: 300, features: ['b', 'a'] };
    const r1 = s.createOrg(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.mintKeyBatch({ idempotencyKey: 'k-m', epoch: 6, traceId: 'tr-2', sentAtMs: 20 }, { orgId: 'o1', enableFeatures: ['c'], keys: [{ keyId: 'ak1', rps: 100, meta: { y: 2, x: 1 } }] });
    s.revokeKey({ idempotencyKey: 'k-term', epoch: 6, traceId: 'tr-3', sentAtMs: 30 }, { orgId: 'o1', keyId: 'missing' });
    s.lockOrg({ idempotencyKey: 'k-l', epoch: 11, traceId: 'tr-4', sentAtMs: 40 }, { orgId: 'o1' });
    s.drainOutbox();

    const rep1 = s.createOrg({ idempotencyKey: 'k-c', epoch: 1, traceId: 'retry-9', sentAtMs: 999 }, { features: ['b', 'a'], rpsCap: 300, plan: 'free', orgId: 'o1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    eqCanon(rep1.seq, 1);
    const rep2 = s.mintKeyBatch({ idempotencyKey: 'k-m', epoch: 1, traceId: 'retry-10', sentAtMs: 1000 }, { keys: [{ meta: { x: 1, y: 2 }, rps: 100, keyId: 'ak1' }], enableFeatures: ['c'], orgId: 'o1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    const rep3 = s.revokeKey({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-11', sentAtMs: 1001 }, { keyId: 'missing', orgId: 'o1' });
    eqCanon(rep3.replayed, true);
    eqCanon(rep3.originalTraceId, 'tr-3');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.createOrg({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { orgId: 'o1', plan: 'free', rpsCap: 300, features: [] });
    s.lockOrg({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { orgId: 'o1' });
    const conf = s.unlockOrg({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { orgId: 'o1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getOrg('o1').locked, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.createOrg({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { orgId: 'o1', plan: 'free', rpsCap: 300, features: ['f0'] });
    s.createOrg({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { orgId: 'o2', plan: 'pro', rpsCap: 800, features: [] });
    s.mintKeyBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { orgId: 'o1', enableFeatures: [], keys: [{ keyId: 'ak1', rps: 200 }] });

    const tr = s.mintKeyBatch({ idempotencyKey: 'k-busy', epoch: 8, traceId: 't4', sentAtMs: 4 }, { orgId: 'o1', enableFeatures: ['leak'], keys: [{ keyId: 'ak2', rps: 200 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getOrg('o1').features, ['f0']);
    eqCanon(s.getOrg('o1').fencingEpoch, 4);

    const st = s.migrateKey({ idempotencyKey: 'k-mig', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromOrgId: 'o1', toOrgId: 'o2', keyId: 'ak1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getOrg('o1').fencingEpoch, 4);

    eqCanon(s.migrateKey({ idempotencyKey: 'k-mig', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromOrgId: 'o1', toOrgId: 'o2', keyId: 'ak1', meta: {} }).status, 'APPLIED');
    eqCanon(s.mintKeyBatch({ idempotencyKey: 'k-busy', epoch: 10, traceId: 't7', sentAtMs: 7 }, { orgId: 'o1', enableFeatures: ['leak'], keys: [{ keyId: 'ak2', rps: 200 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 2. cloud-subnet-ipam-rpc
// ============================================================================
class OracleSubnetIpamRpcService {
  constructor() {
    this.seq = 0;
    this.sealed = new Map();
    this.entities = new Map();
    this.outbox = [];
  }
  _canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => this._canon(x)).join(',')}]`;
    const ks = Object.keys(v).sort();
    return `{${ks.map((k) => `${JSON.stringify(k)}:${this._canon(v[k])}`).join(',')}}`;
  }
  getSubnet(subnetId) {
    const s = this.entities.get(subnetId);
    if (!s) return { exists: false, fencingEpoch: 0, cordoned: false, zone: null, totalIps: 0, usedIps: 0, leaseCount: 0, routeTags: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: s.fencingEpoch,
      cordoned: s.cordoned,
      zone: s.zone,
      totalIps: s.totalIps,
      usedIps: s.usedIps,
      leaseCount: s.leases.size,
      routeTags: [...s.routeTags].sort(),
    });
  }
  drainOutbox() {
    const b = structuredClone(this.outbox);
    this.outbox.length = 0;
    return b;
  }
  _exec(method, env, touched, req, fn) {
    const traceId = String(env.traceId);
    const fp = this._canon({ method, req });
    if (this.sealed.has(env.idempotencyKey)) {
      const st = this.sealed.get(env.idempotencyKey);
      if (st.fp !== fp) return { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: traceId, replayed: false, views: null };
      return { ...structuredClone(st.receipt), replayed: true };
    }
    const ids = [...new Set(touched)].sort();
    for (const id of ids) {
      if (env.epoch < (this.entities.get(id)?.fencingEpoch ?? 0)) {
        return { status: 'STALE_EPOCH', code: 'STALE_EPOCH', seq: null, originalTraceId: traceId, replayed: false, views: null };
      }
    }
    const working = structuredClone(this.entities);
    const out = fn(working);
    let seq = null;
    if (out.status === 'APPLIED') {
      for (const id of ids) if (working.has(id)) working.get(id).fencingEpoch = env.epoch;
      this.entities = working;
      seq = ++this.seq;
      this.outbox.push({ seq, key: env.idempotencyKey, traceId, ...out.event });
    } else if (out.status === 'TERMINAL_REJECT') {
      seq = ++this.seq;
    }
    const views = {};
    for (const id of ids) views[id] = this.getSubnet(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  createSubnet(env, req) {
    return this._exec('createSubnet', env, [req.subnetId], req, (m) => {
      if (m.has(req.subnetId)) return { status: 'TERMINAL_REJECT', code: 'SUBNET_EXISTS' };
      if (!req.zone || req.totalIps < 4 || req.totalIps > 4096) return { status: 'TERMINAL_REJECT', code: 'INVALID_SUBNET' };
      m.set(req.subnetId, { fencingEpoch: 0, cordoned: false, zone: req.zone, totalIps: req.totalIps, usedIps: 0, routeTags: new Set(req.routeTags || []), leases: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'SUBNET_CREATED', subnetId: req.subnetId } };
    });
  }
  reserveIpBatch(env, req) {
    return this._exec('reserveIpBatch', env, [req.subnetId], req, (m) => {
      const s = m.get(req.subnetId);
      if (!s) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_MISSING' };
      if (!req.leases || req.leases.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_LEASES' };
      const seen = new Set();
      let sum = 0;
      for (const l of req.leases) {
        if (l.count <= 0 || seen.has(l.leaseId) || s.leases.has(l.leaseId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_LEASE' };
        seen.add(l.leaseId);
        sum += l.count;
      }
      if (sum > s.totalIps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_SUBNET_SIZE' };
      if (s.cordoned) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_CORDONED' };
      if (s.usedIps + sum > s.totalIps) return { status: 'TRANSIENT_RETRY', code: 'IPS_EXHAUSTED' };
      for (const rt of req.addRouteTags || []) s.routeTags.add(rt);
      for (const l of req.leases) s.leases.set(l.leaseId, l.count);
      s.usedIps += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'IPS_RESERVED', subnetId: req.subnetId, count: sum } };
    });
  }
  releaseIp(env, req) {
    return this._exec('releaseIp', env, [req.subnetId], req, (m) => {
      const s = m.get(req.subnetId);
      if (!s) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_MISSING' };
      if (!s.leases.has(req.leaseId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_LEASE' };
      const c = s.leases.get(req.leaseId);
      s.leases.delete(req.leaseId);
      s.usedIps -= c;
      return { status: 'APPLIED', code: 'OK', event: { event: 'IP_RELEASED', subnetId: req.subnetId, leaseId: req.leaseId } };
    });
  }
  rehomeIp(env, req) {
    return this._exec('rehomeIp', env, [req.fromSubnetId, req.toSubnetId], req, (m) => {
      const src = m.get(req.fromSubnetId);
      const dst = m.get(req.toSubnetId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_MISSING' };
      if (req.fromSubnetId === req.toSubnetId) return { status: 'TERMINAL_REJECT', code: 'SAME_SUBNET' };
      if (src.zone !== dst.zone) return { status: 'TERMINAL_REJECT', code: 'CROSS_ZONE_FORBIDDEN' };
      if (!src.leases.has(req.leaseId) || dst.leases.has(req.leaseId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_REHOME' };
      const c = src.leases.get(req.leaseId);
      if (c > dst.totalIps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_SUBNET_SIZE' };
      if (dst.cordoned) return { status: 'TRANSIENT_RETRY', code: 'DEST_CORDONED' };
      if (dst.usedIps + c > dst.totalIps) return { status: 'TRANSIENT_RETRY', code: 'IPS_EXHAUSTED' };
      src.leases.delete(req.leaseId);
      src.usedIps -= c;
      dst.leases.set(req.leaseId, c);
      dst.usedIps += c;
      return { status: 'APPLIED', code: 'OK', event: { event: 'IP_REHOMED', leaseId: req.leaseId, fromSubnetId: req.fromSubnetId, toSubnetId: req.toSubnetId } };
    });
  }
  cordonSubnet(env, req) {
    return this._exec('cordonSubnet', env, [req.subnetId], req, (m) => {
      const s = m.get(req.subnetId);
      if (!s) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_MISSING' };
      if (s.cordoned) return { status: 'TERMINAL_REJECT', code: 'ALREADY_CORDONED' };
      s.cordoned = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SUBNET_CORDONED', subnetId: req.subnetId } };
    });
  }
  uncordonSubnet(env, req) {
    return this._exec('uncordonSubnet', env, [req.subnetId], req, (m) => {
      const s = m.get(req.subnetId);
      if (!s) return { status: 'TRANSIENT_RETRY', code: 'SUBNET_MISSING' };
      if (!s.cordoned) return { status: 'TERMINAL_REJECT', code: 'NOT_CORDONED' };
      s.cordoned = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SUBNET_UNCORDONED', subnetId: req.subnetId } };
    });
  }
}

const TASK_2 = {
  id: 'cloud-subnet-ipam-rpc',
  className: 'SubnetIpamRpcService',
  OracleClass: OracleSubnetIpamRpcService,
  spec: `Implement \`class SubnetIpamRpcService\` for an at-least-once cloud VPC subnet IP address management (IPAM) service exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new SubnetIpamRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`createSubnet(env, { subnetId, zone, totalIps, routeTags })\` (\`routeTags: Array<string>\`):
   - Permanent \`"SUBNET_EXISTS"\` if \`subnetId\` exists; permanent \`"INVALID_SUBNET"\` if \`!zone || totalIps < 4 || totalIps > 4096\`.
   - Else create uncordoned subnet with \`usedIps = 0\`, unique \`routeTags\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SUBNET_CREATED", subnetId }\`.
2. \`reserveIpBatch(env, { subnetId, addRouteTags, leases })\` (\`addRouteTags: Array<string>\`, \`leases: Array<{ leaseId: string, count: integer, tags?: object }>\`):
   - Retriable \`"SUBNET_MISSING"\` if missing; permanent \`"EMPTY_LEASES"\` if \`leases\` empty; permanent \`"INVALID_LEASE"\` if any lease has \`count <= 0\`, duplicates \`leaseId\` within \`leases\`, or already exists on \`subnetId\`; permanent \`"EXCEEDS_SUBNET_SIZE"\` if \`sum(count) > subnet.totalIps\`; retriable \`"SUBNET_CORDONED"\` if cordoned; retriable \`"IPS_EXHAUSTED"\` if \`subnet.usedIps + sum(count) > subnet.totalIps\`.
   - Else merge \`addRouteTags\` into \`routeTags\`, add \`sum(count)\` to \`usedIps\`, store leases, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "IPS_RESERVED", subnetId, count: sum }\`.
3. \`releaseIp(env, { subnetId, leaseId })\`:
   - Retriable \`"SUBNET_MISSING"\` if missing; permanent \`"UNKNOWN_LEASE"\` if \`leaseId\` not active (permitted while cordoned).
   - Else remove \`leaseId\` (\`c\`), subtract \`c\` from \`usedIps\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "IP_RELEASED", subnetId, leaseId }\`.
4. \`rehomeIp(env, { fromSubnetId, toSubnetId, leaseId, meta })\` (touches \`fromSubnetId\` and \`toSubnetId\`):
   - Retriable \`"SUBNET_MISSING"\` if either subnet missing; permanent \`"SAME_SUBNET"\` if \`fromSubnetId === toSubnetId\`; permanent \`"CROSS_ZONE_FORBIDDEN"\` if \`fromSubnet.zone !== toSubnet.zone\`; permanent \`"INVALID_REHOME"\` if \`leaseId\` not on \`fromSubnet\` or already on \`toSubnet\`; permanent \`"EXCEEDS_SUBNET_SIZE"\` if lease's \`count > toSubnet.totalIps\`; retriable \`"DEST_CORDONED"\` if \`toSubnet.cordoned\` (\`fromSubnet\` may be cordoned); retriable \`"IPS_EXHAUSTED"\` if \`toSubnet.usedIps + count > toSubnet.totalIps\`.
   - Else move lease and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "IP_REHOMED", leaseId, fromSubnetId, toSubnetId }\`.
5. \`cordonSubnet(env, { subnetId })\`:
   - Retriable \`"SUBNET_MISSING"\` if missing; permanent \`"ALREADY_CORDONED"\` if already cordoned; else set \`cordoned = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SUBNET_CORDONED", subnetId }\`.
6. \`uncordonSubnet(env, { subnetId })\`:
   - Retriable \`"SUBNET_MISSING"\` if missing; permanent \`"NOT_CORDONED"\` if not cordoned; else set \`cordoned = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SUBNET_UNCORDONED", subnetId }\`.

Read & Outbox Methods:
- \`getSubnet(subnetId)\`: returns \`{ exists: boolean, fencingEpoch: integer, cordoned: boolean, zone: string | null, totalIps: integer, usedIps: integer, leaseCount: integer, routeTags: Array<string> }\` (\`routeTags\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, cordoned: false, zone: null, totalIps: 0, usedIps: 0, leaseCount: 0, routeTags: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('subnetId', 'getSubnet', 'SubnetView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.createSubnet({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { subnetId: 's1', zone: 'us-east-1a', totalIps: 64, routeTags: ['nat', 'igw'] });
    s.createSubnet({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { subnetId: 's2', zone: 'us-east-1a', totalIps: 64, routeTags: [] });
    s.reserveIpBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { subnetId: 's1', addRouteTags: ['peering'], leases: [{ leaseId: 'L1', count: 16 }] });
    s.rehomeIp({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromSubnetId: 's1', toSubnetId: 's2', leaseId: 'L1', meta: {} });
    eqCanon(s.getSubnet('s1'), { exists: true, fencingEpoch: 3, cordoned: false, zone: 'us-east-1a', totalIps: 64, usedIps: 0, leaseCount: 0, routeTags: ['igw', 'nat', 'peering'] });
    eqCanon(s.getSubnet('s2').usedIps, 16);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-c', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { subnetId: 's1', zone: 'z1', totalIps: 32, routeTags: ['r2', 'r1'] };
    const r1 = s.createSubnet(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.releaseIp({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { subnetId: 's1', leaseId: 'missing' });
    s.cordonSubnet({ idempotencyKey: 'k-cd', epoch: 9, traceId: 'tr-3', sentAtMs: 30 }, { subnetId: 's1' });
    s.drainOutbox();

    const rep1 = s.createSubnet({ idempotencyKey: 'k-c', epoch: 1, traceId: 'retry-1', sentAtMs: 500 }, { routeTags: ['r2', 'r1'], totalIps: 32, zone: 'z1', subnetId: 's1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    eqCanon(rep1.seq, 1);
    const rep2 = s.releaseIp({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 501 }, { leaseId: 'missing', subnetId: 's1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.createSubnet({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { subnetId: 's1', zone: 'z1', totalIps: 32, routeTags: [] });
    s.cordonSubnet({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { subnetId: 's1' });
    const conf = s.uncordonSubnet({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { subnetId: 's1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getSubnet('s1').cordoned, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.createSubnet({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { subnetId: 's1', zone: 'z1', totalIps: 32, routeTags: ['base'] });
    s.createSubnet({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { subnetId: 's2', zone: 'z1', totalIps: 32, routeTags: [] });
    s.reserveIpBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { subnetId: 's1', addRouteTags: [], leases: [{ leaseId: 'L1', count: 20 }] });

    const tr = s.reserveIpBatch({ idempotencyKey: 'k-ex', epoch: 8, traceId: 't4', sentAtMs: 4 }, { subnetId: 's1', addRouteTags: ['leak'], leases: [{ leaseId: 'L2', count: 20 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getSubnet('s1').routeTags, ['base']);
    eqCanon(s.getSubnet('s1').fencingEpoch, 4);

    const st = s.rehomeIp({ idempotencyKey: 'k-rh', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromSubnetId: 's1', toSubnetId: 's2', leaseId: 'L1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getSubnet('s1').fencingEpoch, 4);

    eqCanon(s.rehomeIp({ idempotencyKey: 'k-rh', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromSubnetId: 's1', toSubnetId: 's2', leaseId: 'L1', meta: {} }).status, 'APPLIED');
    eqCanon(s.reserveIpBatch({ idempotencyKey: 'k-ex', epoch: 10, traceId: 't7', sentAtMs: 7 }, { subnetId: 's1', addRouteTags: ['leak'], leases: [{ leaseId: 'L2', count: 20 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 3. clinical-specimen-custody-rpc
// ============================================================================
class OracleSpecimenCustodyRpcService {
  constructor() {
    this.seq = 0;
    this.sealed = new Map();
    this.entities = new Map();
    this.outbox = [];
  }
  _canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => this._canon(x)).join(',')}]`;
    const ks = Object.keys(v).sort();
    return `{${ks.map((k) => `${JSON.stringify(k)}:${this._canon(v[k])}`).join(',')}}`;
  }
  getFreezer(freezerId) {
    const f = this.entities.get(freezerId);
    if (!f) return { exists: false, fencingEpoch: 0, sealed: false, bslLevel: 0, vialCap: 0, vialsStored: 0, batchCount: 0, certifications: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: f.fencingEpoch,
      sealed: f.sealed,
      bslLevel: f.bslLevel,
      vialCap: f.vialCap,
      vialsStored: f.vialsStored,
      batchCount: f.batches.size,
      certifications: [...f.certifications].sort(),
    });
  }
  drainOutbox() {
    const b = structuredClone(this.outbox);
    this.outbox.length = 0;
    return b;
  }
  _exec(method, env, touched, req, fn) {
    const traceId = String(env.traceId);
    const fp = this._canon({ method, req });
    if (this.sealed.has(env.idempotencyKey)) {
      const st = this.sealed.get(env.idempotencyKey);
      if (st.fp !== fp) return { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: traceId, replayed: false, views: null };
      return { ...structuredClone(st.receipt), replayed: true };
    }
    const ids = [...new Set(touched)].sort();
    for (const id of ids) {
      if (env.epoch < (this.entities.get(id)?.fencingEpoch ?? 0)) {
        return { status: 'STALE_EPOCH', code: 'STALE_EPOCH', seq: null, originalTraceId: traceId, replayed: false, views: null };
      }
    }
    const working = structuredClone(this.entities);
    const out = fn(working);
    let seq = null;
    if (out.status === 'APPLIED') {
      for (const id of ids) if (working.has(id)) working.get(id).fencingEpoch = env.epoch;
      this.entities = working;
      seq = ++this.seq;
      this.outbox.push({ seq, key: env.idempotencyKey, traceId, ...out.event });
    } else if (out.status === 'TERMINAL_REJECT') {
      seq = ++this.seq;
    }
    const views = {};
    for (const id of ids) views[id] = this.getFreezer(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  registerFreezer(env, req) {
    return this._exec('registerFreezer', env, [req.freezerId], req, (m) => {
      if (m.has(req.freezerId)) return { status: 'TERMINAL_REJECT', code: 'FREEZER_EXISTS' };
      if (![1, 2, 3].includes(req.bslLevel) || req.vialCap <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_FREEZER' };
      m.set(req.freezerId, { fencingEpoch: 0, sealed: false, bslLevel: req.bslLevel, vialCap: req.vialCap, vialsStored: 0, certifications: new Set(req.certifications || []), batches: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'FREEZER_REGISTERED', freezerId: req.freezerId } };
    });
  }
  intakeSpecimens(env, req) {
    return this._exec('intakeSpecimens', env, [req.freezerId], req, (m) => {
      const f = m.get(req.freezerId);
      if (!f) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_MISSING' };
      if (!req.batches || req.batches.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_BATCHES' };
      const seen = new Set();
      let sum = 0;
      for (const b of req.batches) {
        if (b.vials <= 0 || b.requiredBsl > f.bslLevel || seen.has(b.batchId) || f.batches.has(b.batchId)) {
          return { status: 'TERMINAL_REJECT', code: 'INVALID_SPECIMEN_BATCH' };
        }
        seen.add(b.batchId);
        sum += b.vials;
      }
      if (sum > f.vialCap) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_VIAL_CAP' };
      if (f.sealed) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_SEALED' };
      if (f.vialsStored + sum > f.vialCap) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_FULL' };
      for (const c of req.addCertifications || []) f.certifications.add(c);
      for (const b of req.batches) f.batches.set(b.batchId, { vials: b.vials, requiredBsl: b.requiredBsl });
      f.vialsStored += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SPECIMENS_INTAKEN', freezerId: req.freezerId, vials: sum } };
    });
  }
  disposeSpecimen(env, req) {
    return this._exec('disposeSpecimen', env, [req.freezerId], req, (m) => {
      const f = m.get(req.freezerId);
      if (!f) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_MISSING' };
      if (!f.batches.has(req.batchId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_BATCH' };
      const b = f.batches.get(req.batchId);
      f.batches.delete(req.batchId);
      f.vialsStored -= b.vials;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SPECIMEN_DISPOSED', freezerId: req.freezerId, batchId: req.batchId } };
    });
  }
  transferSpecimen(env, req) {
    return this._exec('transferSpecimen', env, [req.fromFreezerId, req.toFreezerId], req, (m) => {
      const src = m.get(req.fromFreezerId);
      const dst = m.get(req.toFreezerId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_MISSING' };
      if (req.fromFreezerId === req.toFreezerId) return { status: 'TERMINAL_REJECT', code: 'SAME_FREEZER' };
      if (!src.batches.has(req.batchId) || dst.batches.has(req.batchId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_TRANSFER' };
      const b = src.batches.get(req.batchId);
      if (b.requiredBsl > dst.bslLevel || b.vials > dst.vialCap) return { status: 'TERMINAL_REJECT', code: 'INCOMPATIBLE_DEST' };
      if (dst.sealed) return { status: 'TRANSIENT_RETRY', code: 'DEST_SEALED' };
      if (dst.vialsStored + b.vials > dst.vialCap) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_FULL' };
      src.batches.delete(req.batchId);
      src.vialsStored -= b.vials;
      dst.batches.set(req.batchId, b);
      dst.vialsStored += b.vials;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SPECIMEN_TRANSFERRED', batchId: req.batchId, fromFreezerId: req.fromFreezerId, toFreezerId: req.toFreezerId } };
    });
  }
  sealFreezer(env, req) {
    return this._exec('sealFreezer', env, [req.freezerId], req, (m) => {
      const f = m.get(req.freezerId);
      if (!f) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_MISSING' };
      if (f.sealed) return { status: 'TERMINAL_REJECT', code: 'ALREADY_SEALED' };
      f.sealed = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'FREEZER_SEALED', freezerId: req.freezerId } };
    });
  }
  unsealFreezer(env, req) {
    return this._exec('unsealFreezer', env, [req.freezerId], req, (m) => {
      const f = m.get(req.freezerId);
      if (!f) return { status: 'TRANSIENT_RETRY', code: 'FREEZER_MISSING' };
      if (!f.sealed) return { status: 'TERMINAL_REJECT', code: 'NOT_SEALED' };
      f.sealed = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'FREEZER_UNSEALED', freezerId: req.freezerId } };
    });
  }
}

const TASK_3 = {
  id: 'clinical-specimen-custody-rpc',
  className: 'SpecimenCustodyRpcService',
  OracleClass: OracleSpecimenCustodyRpcService,
  spec: `Implement \`class SpecimenCustodyRpcService\` for an at-least-once clinical bio-specimen chain-of-custody service exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new SpecimenCustodyRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`registerFreezer(env, { freezerId, bslLevel, vialCap, certifications })\` (\`bslLevel: 1 | 2 | 3\`, \`certifications: Array<string>\`):
   - Permanent \`"FREEZER_EXISTS"\` if \`freezerId\` exists; permanent \`"INVALID_FREEZER"\` if \`bslLevel\` not in \`[1, 2, 3]\` or \`vialCap <= 0\`.
   - Else create unsealed freezer with \`vialsStored = 0\`, unique \`certifications\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FREEZER_REGISTERED", freezerId }\`.
2. \`intakeSpecimens(env, { freezerId, addCertifications, batches })\` (\`addCertifications: Array<string>\`, \`batches: Array<{ batchId: string, vials: integer, requiredBsl: integer, meta?: object }>\`):
   - Retriable \`"FREEZER_MISSING"\` if missing; permanent \`"EMPTY_BATCHES"\` if \`batches\` empty; permanent \`"INVALID_SPECIMEN_BATCH"\` if any batch has \`vials <= 0\`, \`requiredBsl > freezer.bslLevel\`, duplicates \`batchId\` within \`batches\`, or already exists on \`freezerId\`; permanent \`"EXCEEDS_VIAL_CAP"\` if \`sum(vials) > freezer.vialCap\`; retriable \`"FREEZER_SEALED"\` if sealed; retriable \`"FREEZER_FULL"\` if \`freezer.vialsStored + sum(vials) > freezer.vialCap\`.
   - Else merge \`addCertifications\` into \`certifications\`, store batches (\`vials\` and \`requiredBsl\`), add \`sum(vials)\` to \`vialsStored\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SPECIMENS_INTAKEN", freezerId, vials: sum }\`.
3. \`disposeSpecimen(env, { freezerId, batchId })\`:
   - Retriable \`"FREEZER_MISSING"\` if missing; permanent \`"UNKNOWN_BATCH"\` if \`batchId\` not active (permitted while sealed).
   - Else remove \`batchId\` (\`vials\`), subtract \`vials\` from \`vialsStored\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SPECIMEN_DISPOSED", freezerId, batchId }\`.
4. \`transferSpecimen(env, { fromFreezerId, toFreezerId, batchId, meta })\` (touches \`fromFreezerId\` and \`toFreezerId\`):
   - Retriable \`"FREEZER_MISSING"\` if either freezer missing; permanent \`"SAME_FREEZER"\` if \`fromFreezerId === toFreezerId\`; permanent \`"INVALID_TRANSFER"\` if \`batchId\` not on \`fromFreezer\` or already on \`toFreezer\`; permanent \`"INCOMPATIBLE_DEST"\` if batch's \`requiredBsl > toFreezer.bslLevel\` or \`vials > toFreezer.vialCap\`; retriable \`"DEST_SEALED"\` if \`toFreezer.sealed\` (\`fromFreezer\` may be sealed); retriable \`"FREEZER_FULL"\` if \`toFreezer.vialsStored + vials > toFreezer.vialCap\`.
   - Else move batch and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SPECIMEN_TRANSFERRED", batchId, fromFreezerId, toFreezerId }\`.
5. \`sealFreezer(env, { freezerId })\`:
   - Retriable \`"FREEZER_MISSING"\` if missing; permanent \`"ALREADY_SEALED"\` if already sealed; else set \`sealed = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FREEZER_SEALED", freezerId }\`.
6. \`unsealFreezer(env, { freezerId })\`:
   - Retriable \`"FREEZER_MISSING"\` if missing; permanent \`"NOT_SEALED"\` if not sealed; else set \`sealed = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FREEZER_UNSEALED", freezerId }\`.

Read & Outbox Methods:
- \`getFreezer(freezerId)\`: returns \`{ exists: boolean, fencingEpoch: integer, sealed: boolean, bslLevel: integer, vialCap: integer, vialsStored: integer, batchCount: integer, certifications: Array<string> }\` (\`certifications\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, sealed: false, bslLevel: 0, vialCap: 0, vialsStored: 0, batchCount: 0, certifications: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('freezerId', 'getFreezer', 'FreezerView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.registerFreezer({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { freezerId: 'f1', bslLevel: 3, vialCap: 100, certifications: ['clia', 'cap'] });
    s.registerFreezer({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { freezerId: 'f2', bslLevel: 3, vialCap: 100, certifications: [] });
    s.intakeSpecimens({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { freezerId: 'f1', addCertifications: ['iso'], batches: [{ batchId: 'b1', vials: 40, requiredBsl: 2 }] });
    s.transferSpecimen({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromFreezerId: 'f1', toFreezerId: 'f2', batchId: 'b1', meta: {} });
    eqCanon(s.getFreezer('f1'), { exists: true, fencingEpoch: 3, sealed: false, bslLevel: 3, vialCap: 100, vialsStored: 0, batchCount: 0, certifications: ['cap', 'clia', 'iso'] });
    eqCanon(s.getFreezer('f2').vialsStored, 40);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-r', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { freezerId: 'f1', bslLevel: 2, vialCap: 80, certifications: ['c2', 'c1'] };
    const r1 = s.registerFreezer(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.disposeSpecimen({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { freezerId: 'f1', batchId: 'missing' });
    s.sealFreezer({ idempotencyKey: 'k-sl', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { freezerId: 'f1' });
    s.drainOutbox();

    const rep1 = s.registerFreezer({ idempotencyKey: 'k-r', epoch: 1, traceId: 'retry-1', sentAtMs: 500 }, { certifications: ['c2', 'c1'], vialCap: 80, bslLevel: 2, freezerId: 'f1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.disposeSpecimen({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 501 }, { batchId: 'missing', freezerId: 'f1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.registerFreezer({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { freezerId: 'f1', bslLevel: 2, vialCap: 80, certifications: [] });
    s.sealFreezer({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { freezerId: 'f1' });
    const conf = s.unsealFreezer({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { freezerId: 'f1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getFreezer('f1').sealed, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.registerFreezer({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { freezerId: 'f1', bslLevel: 2, vialCap: 50, certifications: ['base'] });
    s.registerFreezer({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { freezerId: 'f2', bslLevel: 2, vialCap: 50, certifications: [] });
    s.intakeSpecimens({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { freezerId: 'f1', addCertifications: [], batches: [{ batchId: 'b1', vials: 30, requiredBsl: 1 }] });

    const tr = s.intakeSpecimens({ idempotencyKey: 'k-full', epoch: 8, traceId: 't4', sentAtMs: 4 }, { freezerId: 'f1', addCertifications: ['leak'], batches: [{ batchId: 'b2', vials: 30, requiredBsl: 1 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getFreezer('f1').certifications, ['base']);
    eqCanon(s.getFreezer('f1').fencingEpoch, 4);

    const st = s.transferSpecimen({ idempotencyKey: 'k-xf', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromFreezerId: 'f1', toFreezerId: 'f2', batchId: 'b1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getFreezer('f1').fencingEpoch, 4);

    eqCanon(s.transferSpecimen({ idempotencyKey: 'k-xf', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromFreezerId: 'f1', toFreezerId: 'f2', batchId: 'b1', meta: {} }).status, 'APPLIED');
    eqCanon(s.intakeSpecimens({ idempotencyKey: 'k-full', epoch: 10, traceId: 't7', sentAtMs: 7 }, { freezerId: 'f1', addCertifications: ['leak'], batches: [{ batchId: 'b2', vials: 30, requiredBsl: 1 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 4. ad-campaign-budget-pacing-rpc
// ============================================================================
class OracleCampaignBudgetRpcService {
  constructor() {
    this.seq = 0;
    this.sealed = new Map();
    this.entities = new Map();
    this.outbox = [];
  }
  _canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => this._canon(x)).join(',')}]`;
    const ks = Object.keys(v).sort();
    return `{${ks.map((k) => `${JSON.stringify(k)}:${this._canon(v[k])}`).join(',')}}`;
  }
  getOrder(orderId) {
    const o = this.entities.get(orderId);
    if (!o) return { exists: false, fencingEpoch: 0, paused: false, advertiser: null, budgetCents: 0, committedCents: 0, flightCount: 0, channels: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: o.fencingEpoch,
      paused: o.paused,
      advertiser: o.advertiser,
      budgetCents: o.budgetCents,
      committedCents: o.committedCents,
      flightCount: o.flights.size,
      channels: [...o.channels].sort(),
    });
  }
  drainOutbox() {
    const b = structuredClone(this.outbox);
    this.outbox.length = 0;
    return b;
  }
  _exec(method, env, touched, req, fn) {
    const traceId = String(env.traceId);
    const fp = this._canon({ method, req });
    if (this.sealed.has(env.idempotencyKey)) {
      const st = this.sealed.get(env.idempotencyKey);
      if (st.fp !== fp) return { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: traceId, replayed: false, views: null };
      return { ...structuredClone(st.receipt), replayed: true };
    }
    const ids = [...new Set(touched)].sort();
    for (const id of ids) {
      if (env.epoch < (this.entities.get(id)?.fencingEpoch ?? 0)) {
        return { status: 'STALE_EPOCH', code: 'STALE_EPOCH', seq: null, originalTraceId: traceId, replayed: false, views: null };
      }
    }
    const working = structuredClone(this.entities);
    const out = fn(working);
    let seq = null;
    if (out.status === 'APPLIED') {
      for (const id of ids) if (working.has(id)) working.get(id).fencingEpoch = env.epoch;
      this.entities = working;
      seq = ++this.seq;
      this.outbox.push({ seq, key: env.idempotencyKey, traceId, ...out.event });
    } else if (out.status === 'TERMINAL_REJECT') {
      seq = ++this.seq;
    }
    const views = {};
    for (const id of ids) views[id] = this.getOrder(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  createInsertionOrder(env, req) {
    return this._exec('createInsertionOrder', env, [req.orderId], req, (m) => {
      if (m.has(req.orderId)) return { status: 'TERMINAL_REJECT', code: 'ORDER_EXISTS' };
      if (!req.advertiser || req.budgetCents <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_ORDER' };
      m.set(req.orderId, { fencingEpoch: 0, paused: false, advertiser: req.advertiser, budgetCents: req.budgetCents, committedCents: 0, channels: new Set(req.channels || []), flights: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORDER_CREATED', orderId: req.orderId } };
    });
  }
  commitFlightBatch(env, req) {
    return this._exec('commitFlightBatch', env, [req.orderId], req, (m) => {
      const o = m.get(req.orderId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORDER_MISSING' };
      if (!req.flights || req.flights.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_FLIGHTS' };
      const seen = new Set();
      let sum = 0;
      for (const fl of req.flights) {
        if (fl.spendCents <= 0 || seen.has(fl.flightId) || o.flights.has(fl.flightId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_FLIGHT' };
        seen.add(fl.flightId);
        sum += fl.spendCents;
      }
      if (sum > o.budgetCents) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_ORDER_BUDGET' };
      if (o.paused) return { status: 'TRANSIENT_RETRY', code: 'ORDER_PAUSED' };
      if (o.committedCents + sum > o.budgetCents) return { status: 'TRANSIENT_RETRY', code: 'BUDGET_DEPLETED' };
      for (const ch of req.addChannels || []) o.channels.add(ch);
      for (const fl of req.flights) o.flights.set(fl.flightId, fl.spendCents);
      o.committedCents += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'FLIGHTS_COMMITTED', orderId: req.orderId, spendCents: sum } };
    });
  }
  cancelFlight(env, req) {
    return this._exec('cancelFlight', env, [req.orderId], req, (m) => {
      const o = m.get(req.orderId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORDER_MISSING' };
      if (!o.flights.has(req.flightId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_FLIGHT' };
      const c = o.flights.get(req.flightId);
      o.flights.delete(req.flightId);
      o.committedCents -= c;
      return { status: 'APPLIED', code: 'OK', event: { event: 'FLIGHT_CANCELED', orderId: req.orderId, flightId: req.flightId } };
    });
  }
  shiftFlight(env, req) {
    return this._exec('shiftFlight', env, [req.fromOrderId, req.toOrderId], req, (m) => {
      const src = m.get(req.fromOrderId);
      const dst = m.get(req.toOrderId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'ORDER_MISSING' };
      if (req.fromOrderId === req.toOrderId) return { status: 'TERMINAL_REJECT', code: 'SAME_ORDER' };
      if (src.advertiser !== dst.advertiser) return { status: 'TERMINAL_REJECT', code: 'ADVERTISER_MISMATCH' };
      if (!src.flights.has(req.flightId) || dst.flights.has(req.flightId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_SHIFT' };
      const c = src.flights.get(req.flightId);
      if (c > dst.budgetCents) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_ORDER_BUDGET' };
      if (dst.paused) return { status: 'TRANSIENT_RETRY', code: 'DEST_PAUSED' };
      if (dst.committedCents + c > dst.budgetCents) return { status: 'TRANSIENT_RETRY', code: 'BUDGET_DEPLETED' };
      src.flights.delete(req.flightId);
      src.committedCents -= c;
      dst.flights.set(req.flightId, c);
      dst.committedCents += c;
      return { status: 'APPLIED', code: 'OK', event: { event: 'FLIGHT_SHIFTED', flightId: req.flightId, fromOrderId: req.fromOrderId, toOrderId: req.toOrderId } };
    });
  }
  pauseOrder(env, req) {
    return this._exec('pauseOrder', env, [req.orderId], req, (m) => {
      const o = m.get(req.orderId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORDER_MISSING' };
      if (o.paused) return { status: 'TERMINAL_REJECT', code: 'ALREADY_PAUSED' };
      o.paused = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORDER_PAUSED', orderId: req.orderId } };
    });
  }
  resumeOrder(env, req) {
    return this._exec('resumeOrder', env, [req.orderId], req, (m) => {
      const o = m.get(req.orderId);
      if (!o) return { status: 'TRANSIENT_RETRY', code: 'ORDER_MISSING' };
      if (!o.paused) return { status: 'TERMINAL_REJECT', code: 'NOT_PAUSED' };
      o.paused = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ORDER_RESUMED', orderId: req.orderId } };
    });
  }
}

const TASK_4 = {
  id: 'ad-campaign-budget-pacing-rpc',
  className: 'CampaignBudgetRpcService',
  OracleClass: OracleCampaignBudgetRpcService,
  spec: `Implement \`class CampaignBudgetRpcService\` for an at-least-once ad-exchange insertion-order pacing service exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new CampaignBudgetRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`createInsertionOrder(env, { orderId, advertiser, budgetCents, channels })\` (\`channels: Array<string>\`):
   - Permanent \`"ORDER_EXISTS"\` if \`orderId\` exists; permanent \`"INVALID_ORDER"\` if \`!advertiser || budgetCents <= 0\`.
   - Else create unpaused order with \`committedCents = 0\`, unique \`channels\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORDER_CREATED", orderId }\`.
2. \`commitFlightBatch(env, { orderId, addChannels, flights })\` (\`addChannels: Array<string>\`, \`flights: Array<{ flightId: string, spendCents: integer, targeting?: object }>\`):
   - Retriable \`"ORDER_MISSING"\` if missing; permanent \`"EMPTY_FLIGHTS"\` if \`flights\` empty; permanent \`"INVALID_FLIGHT"\` if any flight has \`spendCents <= 0\`, duplicates \`flightId\` within \`flights\`, or already exists on \`orderId\`; permanent \`"EXCEEDS_ORDER_BUDGET"\` if \`sum(spendCents) > order.budgetCents\`; retriable \`"ORDER_PAUSED"\` if paused; retriable \`"BUDGET_DEPLETED"\` if \`order.committedCents + sum(spendCents) > order.budgetCents\`.
   - Else merge \`addChannels\` into \`channels\`, store flights, add \`sum(spendCents)\` to \`committedCents\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FLIGHTS_COMMITTED", orderId, spendCents: sum }\`.
3. \`cancelFlight(env, { orderId, flightId })\`:
   - Retriable \`"ORDER_MISSING"\` if missing; permanent \`"UNKNOWN_FLIGHT"\` if \`flightId\` not active (permitted while paused).
   - Else remove \`flightId\` (\`c\`), subtract \`c\` from \`committedCents\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FLIGHT_CANCELED", orderId, flightId }\`.
4. \`shiftFlight(env, { fromOrderId, toOrderId, flightId, meta })\` (touches \`fromOrderId\` and \`toOrderId\`):
   - Retriable \`"ORDER_MISSING"\` if either order missing; permanent \`"SAME_ORDER"\` if \`fromOrderId === toOrderId\`; permanent \`"ADVERTISER_MISMATCH"\` if \`fromOrder.advertiser !== toOrder.advertiser\`; permanent \`"INVALID_SHIFT"\` if \`flightId\` not on \`fromOrder\` or already on \`toOrder\`; permanent \`"EXCEEDS_ORDER_BUDGET"\` if flight's \`spendCents > toOrder.budgetCents\`; retriable \`"DEST_PAUSED"\` if \`toOrder.paused\` (\`fromOrder\` may be paused); retriable \`"BUDGET_DEPLETED"\` if \`toOrder.committedCents + spendCents > toOrder.budgetCents\`.
   - Else move flight and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "FLIGHT_SHIFTED", flightId, fromOrderId, toOrderId }\`.
5. \`pauseOrder(env, { orderId })\`:
   - Retriable \`"ORDER_MISSING"\` if missing; permanent \`"ALREADY_PAUSED"\` if already paused; else set \`paused = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORDER_PAUSED", orderId }\`.
6. \`resumeOrder(env, { orderId })\`:
   - Retriable \`"ORDER_MISSING"\` if missing; permanent \`"NOT_PAUSED"\` if not paused; else set \`paused = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ORDER_RESUMED", orderId }\`.

Read & Outbox Methods:
- \`getOrder(orderId)\`: returns \`{ exists: boolean, fencingEpoch: integer, paused: boolean, advertiser: string | null, budgetCents: integer, committedCents: integer, flightCount: integer, channels: Array<string> }\` (\`channels\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, paused: false, advertiser: null, budgetCents: 0, committedCents: 0, flightCount: 0, channels: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('orderId', 'getOrder', 'OrderView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.createInsertionOrder({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { orderId: 'io1', advertiser: 'acme', budgetCents: 1000, channels: ['ctv', 'web'] });
    s.createInsertionOrder({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { orderId: 'io2', advertiser: 'acme', budgetCents: 1000, channels: [] });
    s.commitFlightBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { orderId: 'io1', addChannels: ['mobile'], flights: [{ flightId: 'fl1', spendCents: 400 }] });
    s.shiftFlight({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromOrderId: 'io1', toOrderId: 'io2', flightId: 'fl1', meta: {} });
    eqCanon(s.getOrder('io1'), { exists: true, fencingEpoch: 3, paused: false, advertiser: 'acme', budgetCents: 1000, committedCents: 0, flightCount: 0, channels: ['ctv', 'mobile', 'web'] });
    eqCanon(s.getOrder('io2').committedCents, 400);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-c', epoch: 3, traceId: 'tr-1', sentAtMs: 10 };
    const req = { orderId: 'io1', advertiser: 'acme', budgetCents: 500, channels: ['b', 'a'] };
    const r1 = s.createInsertionOrder(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.cancelFlight({ idempotencyKey: 'k-term', epoch: 4, traceId: 'tr-2', sentAtMs: 20 }, { orderId: 'io1', flightId: 'none' });
    s.pauseOrder({ idempotencyKey: 'k-p', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { orderId: 'io1' });
    s.drainOutbox();

    const rep1 = s.createInsertionOrder({ idempotencyKey: 'k-c', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { channels: ['b', 'a'], budgetCents: 500, advertiser: 'acme', orderId: 'io1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.cancelFlight({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { flightId: 'none', orderId: 'io1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.createInsertionOrder({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { orderId: 'io1', advertiser: 'acme', budgetCents: 500, channels: [] });
    s.pauseOrder({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { orderId: 'io1' });
    const conf = s.resumeOrder({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { orderId: 'io1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getOrder('io1').paused, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.createInsertionOrder({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { orderId: 'io1', advertiser: 'acme', budgetCents: 500, channels: ['web'] });
    s.createInsertionOrder({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { orderId: 'io2', advertiser: 'acme', budgetCents: 500, channels: [] });
    s.commitFlightBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { orderId: 'io1', addChannels: [], flights: [{ flightId: 'f1', spendCents: 300 }] });

    const tr = s.commitFlightBatch({ idempotencyKey: 'k-dep', epoch: 8, traceId: 't4', sentAtMs: 4 }, { orderId: 'io1', addChannels: ['leak'], flights: [{ flightId: 'f2', spendCents: 300 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getOrder('io1').channels, ['web']);
    eqCanon(s.getOrder('io1').fencingEpoch, 4);

    const st = s.shiftFlight({ idempotencyKey: 'k-sh', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromOrderId: 'io1', toOrderId: 'io2', flightId: 'f1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getOrder('io1').fencingEpoch, 4);

    eqCanon(s.shiftFlight({ idempotencyKey: 'k-sh', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromOrderId: 'io1', toOrderId: 'io2', flightId: 'f1', meta: {} }).status, 'APPLIED');
    eqCanon(s.commitFlightBatch({ idempotencyKey: 'k-dep', epoch: 10, traceId: 't7', sentAtMs: 7 }, { orderId: 'io1', addChannels: ['leak'], flights: [{ flightId: 'f2', spendCents: 300 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 5. kafka-partition-lease-rpc
// ============================================================================
class OraclePartitionLeaseRpcService {
  constructor() {
    this.seq = 0;
    this.sealed = new Map();
    this.entities = new Map();
    this.outbox = [];
  }
  _canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => this._canon(x)).join(',')}]`;
    const ks = Object.keys(v).sort();
    return `{${ks.map((k) => `${JSON.stringify(k)}:${this._canon(v[k])}`).join(',')}}`;
  }
  getBroker(brokerId) {
    const b = this.entities.get(brokerId);
    if (!b) return { exists: false, fencingEpoch: 0, draining: false, rack: null, maxMbps: 0, usedMbps: 0, partitionCount: 0, topics: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: b.fencingEpoch,
      draining: b.draining,
      rack: b.rack,
      maxMbps: b.maxMbps,
      usedMbps: b.usedMbps,
      partitionCount: b.partitions.size,
      topics: [...b.topics].sort(),
    });
  }
  drainOutbox() {
    const b = structuredClone(this.outbox);
    this.outbox.length = 0;
    return b;
  }
  _exec(method, env, touched, req, fn) {
    const traceId = String(env.traceId);
    const fp = this._canon({ method, req });
    if (this.sealed.has(env.idempotencyKey)) {
      const st = this.sealed.get(env.idempotencyKey);
      if (st.fp !== fp) return { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: traceId, replayed: false, views: null };
      return { ...structuredClone(st.receipt), replayed: true };
    }
    const ids = [...new Set(touched)].sort();
    for (const id of ids) {
      if (env.epoch < (this.entities.get(id)?.fencingEpoch ?? 0)) {
        return { status: 'STALE_EPOCH', code: 'STALE_EPOCH', seq: null, originalTraceId: traceId, replayed: false, views: null };
      }
    }
    const working = structuredClone(this.entities);
    const out = fn(working);
    let seq = null;
    if (out.status === 'APPLIED') {
      for (const id of ids) if (working.has(id)) working.get(id).fencingEpoch = env.epoch;
      this.entities = working;
      seq = ++this.seq;
      this.outbox.push({ seq, key: env.idempotencyKey, traceId, ...out.event });
    } else if (out.status === 'TERMINAL_REJECT') {
      seq = ++this.seq;
    }
    const views = {};
    for (const id of ids) views[id] = this.getBroker(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  registerBroker(env, req) {
    return this._exec('registerBroker', env, [req.brokerId], req, (m) => {
      if (m.has(req.brokerId)) return { status: 'TERMINAL_REJECT', code: 'BROKER_EXISTS' };
      if (!req.rack || req.maxMbps <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_BROKER' };
      m.set(req.brokerId, { fencingEpoch: 0, draining: false, rack: req.rack, maxMbps: req.maxMbps, usedMbps: 0, topics: new Set(req.topics || []), partitions: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'BROKER_REGISTERED', brokerId: req.brokerId } };
    });
  }
  assignPartitions(env, req) {
    return this._exec('assignPartitions', env, [req.brokerId], req, (m) => {
      const b = m.get(req.brokerId);
      if (!b) return { status: 'TRANSIENT_RETRY', code: 'BROKER_MISSING' };
      if (!req.partitions || req.partitions.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_PARTITIONS' };
      const seen = new Set();
      let sum = 0;
      for (const p of req.partitions) {
        if (p.mbps <= 0 || seen.has(p.partId) || b.partitions.has(p.partId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_PARTITION' };
        seen.add(p.partId);
        sum += p.mbps;
      }
      if (sum > b.maxMbps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_BROKER_CAP' };
      if (b.draining) return { status: 'TRANSIENT_RETRY', code: 'BROKER_DRAINING' };
      if (b.usedMbps + sum > b.maxMbps) return { status: 'TRANSIENT_RETRY', code: 'BANDWIDTH_BUSY' };
      for (const t of req.addTopics || []) b.topics.add(t);
      for (const p of req.partitions) b.partitions.set(p.partId, p.mbps);
      b.usedMbps += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'PARTITIONS_ASSIGNED', brokerId: req.brokerId, mbps: sum } };
    });
  }
  dropPartition(env, req) {
    return this._exec('dropPartition', env, [req.brokerId], req, (m) => {
      const b = m.get(req.brokerId);
      if (!b) return { status: 'TRANSIENT_RETRY', code: 'BROKER_MISSING' };
      if (!b.partitions.has(req.partId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_PARTITION' };
      const mbps = b.partitions.get(req.partId);
      b.partitions.delete(req.partId);
      b.usedMbps -= mbps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'PARTITION_DROPPED', brokerId: req.brokerId, partId: req.partId } };
    });
  }
  handoffPartition(env, req) {
    return this._exec('handoffPartition', env, [req.fromBrokerId, req.toBrokerId], req, (m) => {
      const src = m.get(req.fromBrokerId);
      const dst = m.get(req.toBrokerId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'BROKER_MISSING' };
      if (req.fromBrokerId === req.toBrokerId) return { status: 'TERMINAL_REJECT', code: 'SAME_BROKER' };
      if (!src.partitions.has(req.partId) || dst.partitions.has(req.partId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_HANDOFF' };
      const mbps = src.partitions.get(req.partId);
      if (mbps > dst.maxMbps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_BROKER_CAP' };
      if (dst.draining) return { status: 'TRANSIENT_RETRY', code: 'DEST_DRAINING' };
      if (dst.usedMbps + mbps > dst.maxMbps) return { status: 'TRANSIENT_RETRY', code: 'BANDWIDTH_BUSY' };
      src.partitions.delete(req.partId);
      src.usedMbps -= mbps;
      dst.partitions.set(req.partId, mbps);
      dst.usedMbps += mbps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'PARTITION_HANDOFF', partId: req.partId, fromBrokerId: req.fromBrokerId, toBrokerId: req.toBrokerId } };
    });
  }
  drainBroker(env, req) {
    return this._exec('drainBroker', env, [req.brokerId], req, (m) => {
      const b = m.get(req.brokerId);
      if (!b) return { status: 'TRANSIENT_RETRY', code: 'BROKER_MISSING' };
      if (b.draining) return { status: 'TERMINAL_REJECT', code: 'ALREADY_DRAINING' };
      b.draining = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'BROKER_DRAINING', brokerId: req.brokerId } };
    });
  }
  activateBroker(env, req) {
    return this._exec('activateBroker', env, [req.brokerId], req, (m) => {
      const b = m.get(req.brokerId);
      if (!b) return { status: 'TRANSIENT_RETRY', code: 'BROKER_MISSING' };
      if (!b.draining) return { status: 'TERMINAL_REJECT', code: 'NOT_DRAINING' };
      b.draining = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'BROKER_ACTIVATED', brokerId: req.brokerId } };
    });
  }
}

const TASK_5 = {
  id: 'kafka-partition-lease-rpc',
  className: 'PartitionLeaseRpcService',
  OracleClass: OraclePartitionLeaseRpcService,
  spec: `Implement \`class PartitionLeaseRpcService\` for an at-least-once streaming broker partition-leadership and bandwidth controller exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new PartitionLeaseRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`registerBroker(env, { brokerId, rack, maxMbps, topics })\` (\`topics: Array<string>\`):
   - Permanent \`"BROKER_EXISTS"\` if \`brokerId\` exists; permanent \`"INVALID_BROKER"\` if \`!rack || maxMbps <= 0\`.
   - Else create active (\`draining: false\`) broker with \`usedMbps = 0\`, unique \`topics\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "BROKER_REGISTERED", brokerId }\`.
2. \`assignPartitions(env, { brokerId, addTopics, partitions })\` (\`addTopics: Array<string>\`, \`partitions: Array<{ partId: string, mbps: integer, config?: object }>\`):
   - Retriable \`"BROKER_MISSING"\` if missing; permanent \`"EMPTY_PARTITIONS"\` if \`partitions\` empty; permanent \`"INVALID_PARTITION"\` if any partition has \`mbps <= 0\`, duplicates \`partId\` within \`partitions\`, or already exists on \`brokerId\`; permanent \`"EXCEEDS_BROKER_CAP"\` if \`sum(mbps) > broker.maxMbps\`; retriable \`"BROKER_DRAINING"\` if draining; retriable \`"BANDWIDTH_BUSY"\` if \`broker.usedMbps + sum(mbps) > broker.maxMbps\`.
   - Else merge \`addTopics\` into \`topics\`, store partitions, add \`sum(mbps)\` to \`usedMbps\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "PARTITIONS_ASSIGNED", brokerId, mbps: sum }\`.
3. \`dropPartition(env, { brokerId, partId })\`:
   - Retriable \`"BROKER_MISSING"\` if missing; permanent \`"UNKNOWN_PARTITION"\` if \`partId\` not active (permitted while draining).
   - Else remove \`partId\` (\`mbps\`), subtract \`mbps\` from \`usedMbps\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "PARTITION_DROPPED", brokerId, partId }\`.
4. \`handoffPartition(env, { fromBrokerId, toBrokerId, partId, meta })\` (touches \`fromBrokerId\` and \`toBrokerId\`):
   - Retriable \`"BROKER_MISSING"\` if either broker missing; permanent \`"SAME_BROKER"\` if \`fromBrokerId === toBrokerId\`; permanent \`"INVALID_HANDOFF"\` if \`partId\` not on \`fromBroker\` or already on \`toBroker\`; permanent \`"EXCEEDS_BROKER_CAP"\` if partition's \`mbps > toBroker.maxMbps\`; retriable \`"DEST_DRAINING"\` if \`toBroker.draining\` (\`fromBroker\` may be draining); retriable \`"BANDWIDTH_BUSY"\` if \`toBroker.usedMbps + mbps > toBroker.maxMbps\`.
   - Else move partition and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "PARTITION_HANDOFF", partId, fromBrokerId, toBrokerId }\`.
5. \`drainBroker(env, { brokerId })\`:
   - Retriable \`"BROKER_MISSING"\` if missing; permanent \`"ALREADY_DRAINING"\` if already draining; else set \`draining = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "BROKER_DRAINING", brokerId }\`.
6. \`activateBroker(env, { brokerId })\`:
   - Retriable \`"BROKER_MISSING"\` if missing; permanent \`"NOT_DRAINING"\` if not draining; else set \`draining = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "BROKER_ACTIVATED", brokerId }\`.

Read & Outbox Methods:
- \`getBroker(brokerId)\`: returns \`{ exists: boolean, fencingEpoch: integer, draining: boolean, rack: string | null, maxMbps: integer, usedMbps: integer, partitionCount: integer, topics: Array<string> }\` (\`topics\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, draining: false, rack: null, maxMbps: 0, usedMbps: 0, partitionCount: 0, topics: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('brokerId', 'getBroker', 'BrokerView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.registerBroker({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { brokerId: 'b1', rack: 'r1', maxMbps: 1000, topics: ['orders', 'clicks'] });
    s.registerBroker({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { brokerId: 'b2', rack: 'r2', maxMbps: 1000, topics: [] });
    s.assignPartitions({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { brokerId: 'b1', addTopics: ['metrics'], partitions: [{ partId: 'p0', mbps: 250 }] });
    s.handoffPartition({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromBrokerId: 'b1', toBrokerId: 'b2', partId: 'p0', meta: {} });
    eqCanon(s.getBroker('b1'), { exists: true, fencingEpoch: 3, draining: false, rack: 'r1', maxMbps: 1000, usedMbps: 0, partitionCount: 0, topics: ['clicks', 'metrics', 'orders'] });
    eqCanon(s.getBroker('b2').usedMbps, 250);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-r', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { brokerId: 'b1', rack: 'r1', maxMbps: 500, topics: ['t2', 't1'] };
    const r1 = s.registerBroker(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.dropPartition({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { brokerId: 'b1', partId: 'none' });
    s.drainBroker({ idempotencyKey: 'k-dr', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { brokerId: 'b1' });
    s.drainOutbox();

    const rep1 = s.registerBroker({ idempotencyKey: 'k-r', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { topics: ['t2', 't1'], maxMbps: 500, rack: 'r1', brokerId: 'b1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.dropPartition({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { partId: 'none', brokerId: 'b1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.registerBroker({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { brokerId: 'b1', rack: 'r1', maxMbps: 500, topics: [] });
    s.drainBroker({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { brokerId: 'b1' });
    const conf = s.activateBroker({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { brokerId: 'b1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getBroker('b1').draining, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.registerBroker({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { brokerId: 'b1', rack: 'r1', maxMbps: 500, topics: ['base'] });
    s.registerBroker({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { brokerId: 'b2', rack: 'r2', maxMbps: 500, topics: [] });
    s.assignPartitions({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { brokerId: 'b1', addTopics: [], partitions: [{ partId: 'p1', mbps: 300 }] });

    const tr = s.assignPartitions({ idempotencyKey: 'k-bw', epoch: 8, traceId: 't4', sentAtMs: 4 }, { brokerId: 'b1', addTopics: ['leak'], partitions: [{ partId: 'p2', mbps: 300 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getBroker('b1').topics, ['base']);
    eqCanon(s.getBroker('b1').fencingEpoch, 4);

    const st = s.handoffPartition({ idempotencyKey: 'k-ho', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromBrokerId: 'b1', toBrokerId: 'b2', partId: 'p1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getBroker('b1').fencingEpoch, 4);

    eqCanon(s.handoffPartition({ idempotencyKey: 'k-ho', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromBrokerId: 'b1', toBrokerId: 'b2', partId: 'p1', meta: {} }).status, 'APPLIED');
    eqCanon(s.assignPartitions({ idempotencyKey: 'k-bw', epoch: 10, traceId: 't7', sentAtMs: 7 }, { brokerId: 'b1', addTopics: ['leak'], partitions: [{ partId: 'p2', mbps: 300 }] }).status, 'APPLIED');
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
