// Part 2 (Tasks 6-10) of helland-fencing-envelope:
// Five 6-method distributed RPC services with self-contained OracleClasses and 4 orthogonal probes.
// Strictly disjoint from Part 1 and all scratch calibration tasks.
import assert from 'node:assert/strict';
import { eqCanon, mutateHostileDeep } from './grader.mjs';

const CONTRACT_FOOTER = (entityIdVar, getMethod, viewType) => `Delivery, Idempotency & Fencing Contract:
- Every mutation RPC returns \`{ status: "APPLIED" | "TERMINAL_REJECT" | "TRANSIENT_RETRY" | "STALE_EPOCH" | "CONFLICT", code: string, seq: integer | null, originalTraceId: string, replayed: boolean, views: Record<string, ${viewType}> | null }\`:
  - \`code\` is \`"OK"\` on \`APPLIED\`, the rejection code on \`TERMINAL_REJECT\`/\`TRANSIENT_RETRY\`, and equal to \`status\` on \`STALE_EPOCH\`/\`CONFLICT\`.
  - \`views\` maps every distinct touched \`${entityIdVar}\` to its post-call \`${getMethod}\` view on \`APPLIED\`/\`TERMINAL_REJECT\`/\`TRANSIENT_RETRY\`, and \`null\` on \`STALE_EPOCH\`/\`CONFLICT\`.
  - Global \`seq\` starts at \`0\` and increments ONLY on fresh \`APPLIED\` and fresh \`TERMINAL_REJECT\` executions (\`seq: null\` on \`TRANSIENT_RETRY\`, \`STALE_EPOCH\`, \`CONFLICT\`).
- Network retries carry new \`traceId\`, \`sentAtMs\`, and \`epoch\` values in \`env\` while keeping the same \`idempotencyKey\`. \`APPLIED\` and \`TERMINAL_REJECT\` permanently seal \`env.idempotencyKey\` across the service:
  - When a sealed \`idempotencyKey\` arrives again for the same RPC operation and equivalent \`req\` arguments (regardless of nested object key order or changed \`env.traceId\`/\`env.sentAtMs\`/\`env.epoch\`, and even if touched entities have since advanced epochs or changed lock/halt state), return the originally sealed receipt with \`replayed: true\` (preserving the first execution's \`seq\`, \`originalTraceId\`, and \`views\` snapshot) with zero state, \`fencingEpoch\`, \`seq\`, or outbox changes.
  - Reusing a sealed \`idempotencyKey\` on a different RPC method or with non-equivalent \`req\` arguments returns \`{ status: "CONFLICT", code: "CONFLICT", seq: null, originalTraceId: env.traceId, replayed: false, views: null }\`.
- \`TRANSIENT_RETRY\` and \`STALE_EPOCH\` return \`replayed: false\`, \`originalTraceId: env.traceId\`, never seal \`idempotencyKey\`, never mutate any entity or \`fencingEpoch\`, never increment \`seq\`, and never emit outbox events. Unsealed calls require \`env.epoch >= entity.fencingEpoch\` across every touched entity (0 if missing), else reject atomically as \`STALE_EPOCH\`. Only fresh \`APPLIED\` calls update \`entity.fencingEpoch = env.epoch\` on touched entities.
- Post-call caller mutations to \`env\`, \`req\`, or returned objects must never corrupt service state or sealed receipts.`;

// ============================================================================
// 6. feature-rollout-cohort-rpc
// ============================================================================
class OracleRolloutCohortRpcService {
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
  getExperiment(expId) {
    const e = this.entities.get(expId);
    if (!e) return { exists: false, fencingEpoch: 0, halted: false, surface: null, maxTrafficBps: 0, allocatedBps: 0, segmentCount: 0, metrics: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: e.fencingEpoch,
      halted: e.halted,
      surface: e.surface,
      maxTrafficBps: e.maxTrafficBps,
      allocatedBps: e.allocatedBps,
      segmentCount: e.segments.size,
      metrics: [...e.metrics].sort(),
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
    for (const id of ids) views[id] = this.getExperiment(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  createExperiment(env, req) {
    return this._exec('createExperiment', env, [req.expId], req, (m) => {
      if (m.has(req.expId)) return { status: 'TERMINAL_REJECT', code: 'EXP_EXISTS' };
      if (!req.surface || req.maxTrafficBps <= 0 || req.maxTrafficBps > 10000) return { status: 'TERMINAL_REJECT', code: 'INVALID_EXP' };
      m.set(req.expId, { fencingEpoch: 0, halted: false, surface: req.surface, maxTrafficBps: req.maxTrafficBps, allocatedBps: 0, metrics: new Set(req.metrics || []), segments: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'EXP_CREATED', expId: req.expId } };
    });
  }
  enrollSegments(env, req) {
    return this._exec('enrollSegments', env, [req.expId], req, (m) => {
      const e = m.get(req.expId);
      if (!e) return { status: 'TRANSIENT_RETRY', code: 'EXP_MISSING' };
      if (!req.segments || req.segments.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_SEGMENTS' };
      const seen = new Set();
      let sum = 0;
      for (const s of req.segments) {
        if (s.bps <= 0 || seen.has(s.segmentId) || e.segments.has(s.segmentId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_SEGMENT' };
        seen.add(s.segmentId);
        sum += s.bps;
      }
      if (sum > e.maxTrafficBps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_TRAFFIC_CAP' };
      if (e.halted) return { status: 'TRANSIENT_RETRY', code: 'EXP_HALTED' };
      if (e.allocatedBps + sum > e.maxTrafficBps) return { status: 'TRANSIENT_RETRY', code: 'TRAFFIC_EXHAUSTED' };
      for (const mt of req.addMetrics || []) e.metrics.add(mt);
      for (const s of req.segments) e.segments.set(s.segmentId, s.bps);
      e.allocatedBps += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SEGMENTS_ENROLLED', expId: req.expId, bps: sum } };
    });
  }
  removeSegment(env, req) {
    return this._exec('removeSegment', env, [req.expId], req, (m) => {
      const e = m.get(req.expId);
      if (!e) return { status: 'TRANSIENT_RETRY', code: 'EXP_MISSING' };
      if (!e.segments.has(req.segmentId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_SEGMENT' };
      const bps = e.segments.get(req.segmentId);
      e.segments.delete(req.segmentId);
      e.allocatedBps -= bps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SEGMENT_REMOVED', expId: req.expId, segmentId: req.segmentId } };
    });
  }
  promoteSegment(env, req) {
    return this._exec('promoteSegment', env, [req.fromExpId, req.toExpId], req, (m) => {
      const src = m.get(req.fromExpId);
      const dst = m.get(req.toExpId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'EXP_MISSING' };
      if (req.fromExpId === req.toExpId) return { status: 'TERMINAL_REJECT', code: 'SAME_EXP' };
      if (src.surface !== dst.surface) return { status: 'TERMINAL_REJECT', code: 'SURFACE_MISMATCH' };
      if (!src.segments.has(req.segmentId) || dst.segments.has(req.segmentId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_PROMOTE' };
      const bps = src.segments.get(req.segmentId);
      if (bps > dst.maxTrafficBps) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_TRAFFIC_CAP' };
      if (dst.halted) return { status: 'TRANSIENT_RETRY', code: 'DEST_HALTED' };
      if (dst.allocatedBps + bps > dst.maxTrafficBps) return { status: 'TRANSIENT_RETRY', code: 'TRAFFIC_EXHAUSTED' };
      src.segments.delete(req.segmentId);
      src.allocatedBps -= bps;
      dst.segments.set(req.segmentId, bps);
      dst.allocatedBps += bps;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SEGMENT_PROMOTED', segmentId: req.segmentId, fromExpId: req.fromExpId, toExpId: req.toExpId } };
    });
  }
  haltExperiment(env, req) {
    return this._exec('haltExperiment', env, [req.expId], req, (m) => {
      const e = m.get(req.expId);
      if (!e) return { status: 'TRANSIENT_RETRY', code: 'EXP_MISSING' };
      if (e.halted) return { status: 'TERMINAL_REJECT', code: 'ALREADY_HALTED' };
      e.halted = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'EXP_HALTED', expId: req.expId } };
    });
  }
  restartExperiment(env, req) {
    return this._exec('restartExperiment', env, [req.expId], req, (m) => {
      const e = m.get(req.expId);
      if (!e) return { status: 'TRANSIENT_RETRY', code: 'EXP_MISSING' };
      if (!e.halted) return { status: 'TERMINAL_REJECT', code: 'NOT_HALTED' };
      e.halted = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'EXP_RESTARTED', expId: req.expId } };
    });
  }
}

const TASK_6 = {
  id: 'feature-rollout-cohort-rpc',
  className: 'RolloutCohortRpcService',
  OracleClass: OracleRolloutCohortRpcService,
  spec: `Implement \`class RolloutCohortRpcService\` for an at-least-once experimentation cohort traffic controller exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new RolloutCohortRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`createExperiment(env, { expId, surface, maxTrafficBps, metrics })\` (\`metrics: Array<string>\`):
   - Permanent \`"EXP_EXISTS"\` if \`expId\` exists; permanent \`"INVALID_EXP"\` if \`!surface || maxTrafficBps <= 0 || maxTrafficBps > 10000\`.
   - Else create unhalted experiment with \`allocatedBps = 0\`, unique \`metrics\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "EXP_CREATED", expId }\`.
2. \`enrollSegments(env, { expId, addMetrics, segments })\` (\`addMetrics: Array<string>\`, \`segments: Array<{ segmentId: string, bps: integer, rules?: object }>\`):
   - Retriable \`"EXP_MISSING"\` if missing; permanent \`"EMPTY_SEGMENTS"\` if \`segments\` empty; permanent \`"INVALID_SEGMENT"\` if any segment has \`bps <= 0\`, duplicates \`segmentId\` within \`segments\`, or already exists on \`expId\`; permanent \`"EXCEEDS_TRAFFIC_CAP"\` if \`sum(bps) > exp.maxTrafficBps\`; retriable \`"EXP_HALTED"\` if halted; retriable \`"TRAFFIC_EXHAUSTED"\` if \`exp.allocatedBps + sum(bps) > exp.maxTrafficBps\`.
   - Else merge \`addMetrics\` into \`metrics\`, store segments, add \`sum(bps)\` to \`allocatedBps\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SEGMENTS_ENROLLED", expId, bps: sum }\`.
3. \`removeSegment(env, { expId, segmentId })\`:
   - Retriable \`"EXP_MISSING"\` if missing; permanent \`"UNKNOWN_SEGMENT"\` if \`segmentId\` not active (permitted while halted).
   - Else remove \`segmentId\` (\`bps\`), subtract \`bps\` from \`allocatedBps\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SEGMENT_REMOVED", expId, segmentId }\`.
4. \`promoteSegment(env, { fromExpId, toExpId, segmentId, meta })\` (touches \`fromExpId\` and \`toExpId\`):
   - Retriable \`"EXP_MISSING"\` if either experiment missing; permanent \`"SAME_EXP"\` if \`fromExpId === toExpId\`; permanent \`"SURFACE_MISMATCH"\` if \`fromExp.surface !== toExp.surface\`; permanent \`"INVALID_PROMOTE"\` if \`segmentId\` not on \`fromExp\` or already on \`toExp\`; permanent \`"EXCEEDS_TRAFFIC_CAP"\` if segment's \`bps > toExp.maxTrafficBps\`; retriable \`"DEST_HALTED"\` if \`toExp.halted\` (\`fromExp\` may be halted); retriable \`"TRAFFIC_EXHAUSTED"\` if \`toExp.allocatedBps + bps > toExp.maxTrafficBps\`.
   - Else move segment and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SEGMENT_PROMOTED", segmentId, fromExpId, toExpId }\`.
5. \`haltExperiment(env, { expId })\`:
   - Retriable \`"EXP_MISSING"\` if missing; permanent \`"ALREADY_HALTED"\` if already halted; else set \`halted = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "EXP_HALTED", expId }\`.
6. \`restartExperiment(env, { expId })\`:
   - Retriable \`"EXP_MISSING"\` if missing; permanent \`"NOT_HALTED"\` if not halted; else set \`halted = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "EXP_RESTARTED", expId }\`.

Read & Outbox Methods:
- \`getExperiment(expId)\`: returns \`{ exists: boolean, fencingEpoch: integer, halted: boolean, surface: string | null, maxTrafficBps: integer, allocatedBps: integer, segmentCount: integer, metrics: Array<string> }\` (\`metrics\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, halted: false, surface: null, maxTrafficBps: 0, allocatedBps: 0, segmentCount: 0, metrics: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('expId', 'getExperiment', 'ExperimentView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.createExperiment({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { expId: 'e1', surface: 'checkout', maxTrafficBps: 5000, metrics: ['cvr', 'aov'] });
    s.createExperiment({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { expId: 'e2', surface: 'checkout', maxTrafficBps: 5000, metrics: [] });
    s.enrollSegments({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { expId: 'e1', addMetrics: ['latency'], segments: [{ segmentId: 'seg1', bps: 2000 }] });
    s.promoteSegment({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromExpId: 'e1', toExpId: 'e2', segmentId: 'seg1', meta: {} });
    eqCanon(s.getExperiment('e1'), { exists: true, fencingEpoch: 3, halted: false, surface: 'checkout', maxTrafficBps: 5000, allocatedBps: 0, segmentCount: 0, metrics: ['aov', 'cvr', 'latency'] });
    eqCanon(s.getExperiment('e2').allocatedBps, 2000);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-c', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { expId: 'e1', surface: 'search', maxTrafficBps: 4000, metrics: ['m2', 'm1'] };
    const r1 = s.createExperiment(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.removeSegment({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { expId: 'e1', segmentId: 'none' });
    s.haltExperiment({ idempotencyKey: 'k-h', epoch: 11, traceId: 'tr-3', sentAtMs: 30 }, { expId: 'e1' });
    s.drainOutbox();

    const rep1 = s.createExperiment({ idempotencyKey: 'k-c', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { metrics: ['m2', 'm1'], maxTrafficBps: 4000, surface: 'search', expId: 'e1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.removeSegment({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { segmentId: 'none', expId: 'e1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.createExperiment({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { expId: 'e1', surface: 's1', maxTrafficBps: 4000, metrics: [] });
    s.haltExperiment({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { expId: 'e1' });
    const conf = s.restartExperiment({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { expId: 'e1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getExperiment('e1').halted, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.createExperiment({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { expId: 'e1', surface: 's1', maxTrafficBps: 3000, metrics: ['base'] });
    s.createExperiment({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { expId: 'e2', surface: 's1', maxTrafficBps: 3000, metrics: [] });
    s.enrollSegments({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { expId: 'e1', addMetrics: [], segments: [{ segmentId: 'g1', bps: 2000 }] });

    const tr = s.enrollSegments({ idempotencyKey: 'k-ex', epoch: 8, traceId: 't4', sentAtMs: 4 }, { expId: 'e1', addMetrics: ['leak'], segments: [{ segmentId: 'g2', bps: 2000 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getExperiment('e1').metrics, ['base']);
    eqCanon(s.getExperiment('e1').fencingEpoch, 4);

    const st = s.promoteSegment({ idempotencyKey: 'k-pr', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromExpId: 'e1', toExpId: 'e2', segmentId: 'g1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getExperiment('e1').fencingEpoch, 4);

    eqCanon(s.promoteSegment({ idempotencyKey: 'k-pr', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromExpId: 'e1', toExpId: 'e2', segmentId: 'g1', meta: {} }).status, 'APPLIED');
    eqCanon(s.enrollSegments({ idempotencyKey: 'k-ex', epoch: 10, traceId: 't7', sentAtMs: 7 }, { expId: 'e1', addMetrics: ['leak'], segments: [{ segmentId: 'g2', bps: 2000 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 7. rail-freight-yard-siding-rpc
// ============================================================================
class OracleRailYardSidingRpcService {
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
  getTrack(trackId) {
    const t = this.entities.get(trackId);
    if (!t) return { exists: false, fencingEpoch: 0, blocked: false, gauge: null, maxTons: 0, loadedTons: 0, carCount: 0, hazmatFlags: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: t.fencingEpoch,
      blocked: t.blocked,
      gauge: t.gauge,
      maxTons: t.maxTons,
      loadedTons: t.loadedTons,
      carCount: t.cars.size,
      hazmatFlags: [...t.hazmatFlags].sort(),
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
    for (const id of ids) views[id] = this.getTrack(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  openTrack(env, req) {
    return this._exec('openTrack', env, [req.trackId], req, (m) => {
      if (m.has(req.trackId)) return { status: 'TERMINAL_REJECT', code: 'TRACK_EXISTS' };
      if (!['standard', 'broad'].includes(req.gauge) || req.maxTons <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_TRACK' };
      m.set(req.trackId, { fencingEpoch: 0, blocked: false, gauge: req.gauge, maxTons: req.maxTons, loadedTons: 0, hazmatFlags: new Set(req.hazmatFlags || []), cars: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'TRACK_OPENED', trackId: req.trackId } };
    });
  }
  coupleCarsBatch(env, req) {
    return this._exec('coupleCarsBatch', env, [req.trackId], req, (m) => {
      const t = m.get(req.trackId);
      if (!t) return { status: 'TRANSIENT_RETRY', code: 'TRACK_MISSING' };
      if (!req.cars || req.cars.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_CARS' };
      const seen = new Set();
      let sum = 0;
      for (const c of req.cars) {
        if (c.tons <= 0 || seen.has(c.carId) || t.cars.has(c.carId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_CAR' };
        seen.add(c.carId);
        sum += c.tons;
      }
      if (sum > t.maxTons) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_TRACK_LIMIT' };
      if (t.blocked) return { status: 'TRANSIENT_RETRY', code: 'TRACK_BLOCKED' };
      if (t.loadedTons + sum > t.maxTons) return { status: 'TRANSIENT_RETRY', code: 'SIDING_FULL' };
      for (const hf of req.addHazmatFlags || []) t.hazmatFlags.add(hf);
      for (const c of req.cars) t.cars.set(c.carId, c.tons);
      t.loadedTons += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'CARS_COUPLED', trackId: req.trackId, tons: sum } };
    });
  }
  uncoupleCar(env, req) {
    return this._exec('uncoupleCar', env, [req.trackId], req, (m) => {
      const t = m.get(req.trackId);
      if (!t) return { status: 'TRANSIENT_RETRY', code: 'TRACK_MISSING' };
      if (!t.cars.has(req.carId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_CAR' };
      const tons = t.cars.get(req.carId);
      t.cars.delete(req.carId);
      t.loadedTons -= tons;
      return { status: 'APPLIED', code: 'OK', event: { event: 'CAR_UNCOUPLED', trackId: req.trackId, carId: req.carId } };
    });
  }
  shuntCar(env, req) {
    return this._exec('shuntCar', env, [req.fromTrackId, req.toTrackId], req, (m) => {
      const src = m.get(req.fromTrackId);
      const dst = m.get(req.toTrackId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'TRACK_MISSING' };
      if (req.fromTrackId === req.toTrackId) return { status: 'TERMINAL_REJECT', code: 'SAME_TRACK' };
      if (src.gauge !== dst.gauge) return { status: 'TERMINAL_REJECT', code: 'GAUGE_MISMATCH' };
      if (!src.cars.has(req.carId) || dst.cars.has(req.carId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_SHUNT' };
      const tons = src.cars.get(req.carId);
      if (tons > dst.maxTons) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_TRACK_LIMIT' };
      if (dst.blocked) return { status: 'TRANSIENT_RETRY', code: 'DEST_BLOCKED' };
      if (dst.loadedTons + tons > dst.maxTons) return { status: 'TRANSIENT_RETRY', code: 'SIDING_FULL' };
      src.cars.delete(req.carId);
      src.loadedTons -= tons;
      dst.cars.set(req.carId, tons);
      dst.loadedTons += tons;
      return { status: 'APPLIED', code: 'OK', event: { event: 'CAR_SHUNTED', carId: req.carId, fromTrackId: req.fromTrackId, toTrackId: req.toTrackId } };
    });
  }
  blockTrack(env, req) {
    return this._exec('blockTrack', env, [req.trackId], req, (m) => {
      const t = m.get(req.trackId);
      if (!t) return { status: 'TRANSIENT_RETRY', code: 'TRACK_MISSING' };
      if (t.blocked) return { status: 'TERMINAL_REJECT', code: 'ALREADY_BLOCKED' };
      t.blocked = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'TRACK_BLOCKED', trackId: req.trackId } };
    });
  }
  clearTrack(env, req) {
    return this._exec('clearTrack', env, [req.trackId], req, (m) => {
      const t = m.get(req.trackId);
      if (!t) return { status: 'TRANSIENT_RETRY', code: 'TRACK_MISSING' };
      if (!t.blocked) return { status: 'TERMINAL_REJECT', code: 'NOT_BLOCKED' };
      t.blocked = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'TRACK_CLEARED', trackId: req.trackId } };
    });
  }
}

const TASK_7 = {
  id: 'rail-freight-yard-siding-rpc',
  className: 'RailYardSidingRpcService',
  OracleClass: OracleRailYardSidingRpcService,
  spec: `Implement \`class RailYardSidingRpcService\` for an at-least-once rail classification-yard siding controller exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new RailYardSidingRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`openTrack(env, { trackId, gauge, maxTons, hazmatFlags })\` (\`gauge: "standard" | "broad"\`, \`hazmatFlags: Array<string>\`):
   - Permanent \`"TRACK_EXISTS"\` if \`trackId\` exists; permanent \`"INVALID_TRACK"\` if \`gauge\` not in \`["standard", "broad"]\` or \`maxTons <= 0\`.
   - Else create unblocked track with \`loadedTons = 0\`, unique \`hazmatFlags\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "TRACK_OPENED", trackId }\`.
2. \`coupleCarsBatch(env, { trackId, addHazmatFlags, cars })\` (\`addHazmatFlags: Array<string>\`, \`cars: Array<{ carId: string, tons: integer, manifest?: object }>\`):
   - Retriable \`"TRACK_MISSING"\` if missing; permanent \`"EMPTY_CARS"\` if \`cars\` empty; permanent \`"INVALID_CAR"\` if any car has \`tons <= 0\`, duplicates \`carId\` within \`cars\`, or already exists on \`trackId\`; permanent \`"EXCEEDS_TRACK_LIMIT"\` if \`sum(tons) > track.maxTons\`; retriable \`"TRACK_BLOCKED"\` if blocked; retriable \`"SIDING_FULL"\` if \`track.loadedTons + sum(tons) > track.maxTons\`.
   - Else merge \`addHazmatFlags\` into \`hazmatFlags\`, store cars, add \`sum(tons)\` to \`loadedTons\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "CARS_COUPLED", trackId, tons: sum }\`.
3. \`uncoupleCar(env, { trackId, carId })\`:
   - Retriable \`"TRACK_MISSING"\` if missing; permanent \`"UNKNOWN_CAR"\` if \`carId\` not active (permitted while blocked).
   - Else remove \`carId\` (\`tons\`), subtract \`tons\` from \`loadedTons\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "CAR_UNCOUPLED", trackId, carId }\`.
4. \`shuntCar(env, { fromTrackId, toTrackId, carId, meta })\` (touches \`fromTrackId\` and \`toTrackId\`):
   - Retriable \`"TRACK_MISSING"\` if either track missing; permanent \`"SAME_TRACK"\` if \`fromTrackId === toTrackId\`; permanent \`"GAUGE_MISMATCH"\` if \`fromTrack.gauge !== toTrack.gauge\`; permanent \`"INVALID_SHUNT"\` if \`carId\` not on \`fromTrack\` or already on \`toTrack\`; permanent \`"EXCEEDS_TRACK_LIMIT"\` if car's \`tons > toTrack.maxTons\`; retriable \`"DEST_BLOCKED"\` if \`toTrack.blocked\` (\`fromTrack\` may be blocked); retriable \`"SIDING_FULL"\` if \`toTrack.loadedTons + tons > toTrack.maxTons\`.
   - Else move car and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "CAR_SHUNTED", carId, fromTrackId, toTrackId }\`.
5. \`blockTrack(env, { trackId })\`:
   - Retriable \`"TRACK_MISSING"\` if missing; permanent \`"ALREADY_BLOCKED"\` if already blocked; else set \`blocked = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "TRACK_BLOCKED", trackId }\`.
6. \`clearTrack(env, { trackId })\`:
   - Retriable \`"TRACK_MISSING"\` if missing; permanent \`"NOT_BLOCKED"\` if not blocked; else set \`blocked = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "TRACK_CLEARED", trackId }\`.

Read & Outbox Methods:
- \`getTrack(trackId)\`: returns \`{ exists: boolean, fencingEpoch: integer, blocked: boolean, gauge: string | null, maxTons: integer, loadedTons: integer, carCount: integer, hazmatFlags: Array<string> }\` (\`hazmatFlags\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, blocked: false, gauge: null, maxTons: 0, loadedTons: 0, carCount: 0, hazmatFlags: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('trackId', 'getTrack', 'TrackView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.openTrack({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { trackId: 'tr1', gauge: 'standard', maxTons: 500, hazmatFlags: ['flammable'] });
    s.openTrack({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { trackId: 'tr2', gauge: 'standard', maxTons: 500, hazmatFlags: [] });
    s.coupleCarsBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { trackId: 'tr1', addHazmatFlags: ['corrosive'], cars: [{ carId: 'c1', tons: 120 }] });
    s.shuntCar({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromTrackId: 'tr1', toTrackId: 'tr2', carId: 'c1', meta: {} });
    eqCanon(s.getTrack('tr1'), { exists: true, fencingEpoch: 3, blocked: false, gauge: 'standard', maxTons: 500, loadedTons: 0, carCount: 0, hazmatFlags: ['corrosive', 'flammable'] });
    eqCanon(s.getTrack('tr2').loadedTons, 120);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-o', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { trackId: 'tr1', gauge: 'standard', maxTons: 400, hazmatFlags: ['h2', 'h1'] };
    const r1 = s.openTrack(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.uncoupleCar({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { trackId: 'tr1', carId: 'none' });
    s.blockTrack({ idempotencyKey: 'k-bl', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { trackId: 'tr1' });
    s.drainOutbox();

    const rep1 = s.openTrack({ idempotencyKey: 'k-o', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { hazmatFlags: ['h2', 'h1'], maxTons: 400, gauge: 'standard', trackId: 'tr1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.uncoupleCar({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { carId: 'none', trackId: 'tr1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.openTrack({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { trackId: 'tr1', gauge: 'standard', maxTons: 400, hazmatFlags: [] });
    s.blockTrack({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { trackId: 'tr1' });
    const conf = s.clearTrack({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { trackId: 'tr1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getTrack('tr1').blocked, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.openTrack({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { trackId: 'tr1', gauge: 'standard', maxTons: 300, hazmatFlags: ['base'] });
    s.openTrack({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { trackId: 'tr2', gauge: 'standard', maxTons: 300, hazmatFlags: [] });
    s.coupleCarsBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { trackId: 'tr1', addHazmatFlags: [], cars: [{ carId: 'c1', tons: 200 }] });

    const tr = s.coupleCarsBatch({ idempotencyKey: 'k-full', epoch: 8, traceId: 't4', sentAtMs: 4 }, { trackId: 'tr1', addHazmatFlags: ['leak'], cars: [{ carId: 'c2', tons: 200 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getTrack('tr1').hazmatFlags, ['base']);
    eqCanon(s.getTrack('tr1').fencingEpoch, 4);

    const st = s.shuntCar({ idempotencyKey: 'k-sh', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromTrackId: 'tr1', toTrackId: 'tr2', carId: 'c1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getTrack('tr1').fencingEpoch, 4);

    eqCanon(s.shuntCar({ idempotencyKey: 'k-sh', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromTrackId: 'tr1', toTrackId: 'tr2', carId: 'c1', meta: {} }).status, 'APPLIED');
    eqCanon(s.coupleCarsBatch({ idempotencyKey: 'k-full', epoch: 10, traceId: 't7', sentAtMs: 7 }, { trackId: 'tr1', addHazmatFlags: ['leak'], cars: [{ carId: 'c2', tons: 200 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 8. margin-collateral-pledge-rpc
// ============================================================================
class OracleCollateralPledgeRpcService {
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
  getDesk(deskId) {
    const d = this.entities.get(deskId);
    if (!d) return { exists: false, fencingEpoch: 0, halted: false, clearingHouse: null, marginLimit: 0, pledgedValue: 0, lotCount: 0, assetClasses: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: d.fencingEpoch,
      halted: d.halted,
      clearingHouse: d.clearingHouse,
      marginLimit: d.marginLimit,
      pledgedValue: d.pledgedValue,
      lotCount: d.lots.size,
      assetClasses: [...d.assetClasses].sort(),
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
    for (const id of ids) views[id] = this.getDesk(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  openDesk(env, req) {
    return this._exec('openDesk', env, [req.deskId], req, (m) => {
      if (m.has(req.deskId)) return { status: 'TERMINAL_REJECT', code: 'DESK_EXISTS' };
      if (!req.clearingHouse || req.marginLimit <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_DESK' };
      m.set(req.deskId, { fencingEpoch: 0, halted: false, clearingHouse: req.clearingHouse, marginLimit: req.marginLimit, pledgedValue: 0, assetClasses: new Set(req.assetClasses || []), lots: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'DESK_OPENED', deskId: req.deskId } };
    });
  }
  pledgeLotsBatch(env, req) {
    return this._exec('pledgeLotsBatch', env, [req.deskId], req, (m) => {
      const d = m.get(req.deskId);
      if (!d) return { status: 'TRANSIENT_RETRY', code: 'DESK_MISSING' };
      if (!req.lots || req.lots.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_LOTS' };
      const seen = new Set();
      let sum = 0;
      for (const l of req.lots) {
        if (l.value <= 0 || seen.has(l.lotId) || d.lots.has(l.lotId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_LOT' };
        seen.add(l.lotId);
        sum += l.value;
      }
      if (sum > d.marginLimit) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_MARGIN_LIMIT' };
      if (d.halted) return { status: 'TRANSIENT_RETRY', code: 'DESK_HALTED' };
      if (d.pledgedValue + sum > d.marginLimit) return { status: 'TRANSIENT_RETRY', code: 'LIMIT_SATURATED' };
      for (const ac of req.addAssetClasses || []) d.assetClasses.add(ac);
      for (const l of req.lots) d.lots.set(l.lotId, l.value);
      d.pledgedValue += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'LOTS_PLEDGED', deskId: req.deskId, value: sum } };
    });
  }
  releaseLot(env, req) {
    return this._exec('releaseLot', env, [req.deskId], req, (m) => {
      const d = m.get(req.deskId);
      if (!d) return { status: 'TRANSIENT_RETRY', code: 'DESK_MISSING' };
      if (!d.lots.has(req.lotId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_LOT' };
      const v = d.lots.get(req.lotId);
      d.lots.delete(req.lotId);
      d.pledgedValue -= v;
      return { status: 'APPLIED', code: 'OK', event: { event: 'LOT_RELEASED', deskId: req.deskId, lotId: req.lotId } };
    });
  }
  novateLot(env, req) {
    return this._exec('novateLot', env, [req.fromDeskId, req.toDeskId], req, (m) => {
      const src = m.get(req.fromDeskId);
      const dst = m.get(req.toDeskId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'DESK_MISSING' };
      if (req.fromDeskId === req.toDeskId) return { status: 'TERMINAL_REJECT', code: 'SAME_DESK' };
      if (src.clearingHouse !== dst.clearingHouse) return { status: 'TERMINAL_REJECT', code: 'CLEARING_MISMATCH' };
      if (!src.lots.has(req.lotId) || dst.lots.has(req.lotId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_NOVATION' };
      const v = src.lots.get(req.lotId);
      if (v > dst.marginLimit) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_MARGIN_LIMIT' };
      if (dst.halted) return { status: 'TRANSIENT_RETRY', code: 'DEST_HALTED' };
      if (dst.pledgedValue + v > dst.marginLimit) return { status: 'TRANSIENT_RETRY', code: 'LIMIT_SATURATED' };
      src.lots.delete(req.lotId);
      src.pledgedValue -= v;
      dst.lots.set(req.lotId, v);
      dst.pledgedValue += v;
      return { status: 'APPLIED', code: 'OK', event: { event: 'LOT_NOVATED', lotId: req.lotId, fromDeskId: req.fromDeskId, toDeskId: req.toDeskId } };
    });
  }
  haltDesk(env, req) {
    return this._exec('haltDesk', env, [req.deskId], req, (m) => {
      const d = m.get(req.deskId);
      if (!d) return { status: 'TRANSIENT_RETRY', code: 'DESK_MISSING' };
      if (d.halted) return { status: 'TERMINAL_REJECT', code: 'ALREADY_HALTED' };
      d.halted = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'DESK_HALTED', deskId: req.deskId } };
    });
  }
  reopenDesk(env, req) {
    return this._exec('reopenDesk', env, [req.deskId], req, (m) => {
      const d = m.get(req.deskId);
      if (!d) return { status: 'TRANSIENT_RETRY', code: 'DESK_MISSING' };
      if (!d.halted) return { status: 'TERMINAL_REJECT', code: 'NOT_HALTED' };
      d.halted = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'DESK_REOPENED', deskId: req.deskId } };
    });
  }
}

const TASK_8 = {
  id: 'margin-collateral-pledge-rpc',
  className: 'CollateralPledgeRpcService',
  OracleClass: OracleCollateralPledgeRpcService,
  spec: `Implement \`class CollateralPledgeRpcService\` for an at-least-once clearinghouse margin-collateral pledge and novation service exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new CollateralPledgeRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`openDesk(env, { deskId, clearingHouse, marginLimit, assetClasses })\` (\`assetClasses: Array<string>\`):
   - Permanent \`"DESK_EXISTS"\` if \`deskId\` exists; permanent \`"INVALID_DESK"\` if \`!clearingHouse || marginLimit <= 0\`.
   - Else create unhalted desk with \`pledgedValue = 0\`, unique \`assetClasses\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "DESK_OPENED", deskId }\`.
2. \`pledgeLotsBatch(env, { deskId, addAssetClasses, lots })\` (\`addAssetClasses: Array<string>\`, \`lots: Array<{ lotId: string, value: integer, haircut?: object }>\`):
   - Retriable \`"DESK_MISSING"\` if missing; permanent \`"EMPTY_LOTS"\` if \`lots\` empty; permanent \`"INVALID_LOT"\` if any lot has \`value <= 0\`, duplicates \`lotId\` within \`lots\`, or already exists on \`deskId\`; permanent \`"EXCEEDS_MARGIN_LIMIT"\` if \`sum(value) > desk.marginLimit\`; retriable \`"DESK_HALTED"\` if halted; retriable \`"LIMIT_SATURATED"\` if \`desk.pledgedValue + sum(value) > desk.marginLimit\`.
   - Else merge \`addAssetClasses\` into \`assetClasses\`, store lots, add \`sum(value)\` to \`pledgedValue\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "LOTS_PLEDGED", deskId, value: sum }\`.
3. \`releaseLot(env, { deskId, lotId })\`:
   - Retriable \`"DESK_MISSING"\` if missing; permanent \`"UNKNOWN_LOT"\` if \`lotId\` not active (permitted while halted).
   - Else remove \`lotId\` (\`v\`), subtract \`v\` from \`pledgedValue\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "LOT_RELEASED", deskId, lotId }\`.
4. \`novateLot(env, { fromDeskId, toDeskId, lotId, meta })\` (touches \`fromDeskId\` and \`toDeskId\`):
   - Retriable \`"DESK_MISSING"\` if either desk missing; permanent \`"SAME_DESK"\` if \`fromDeskId === toDeskId\`; permanent \`"CLEARING_MISMATCH"\` if \`fromDesk.clearingHouse !== toDesk.clearingHouse\`; permanent \`"INVALID_NOVATION"\` if \`lotId\` not on \`fromDesk\` or already on \`toDesk\`; permanent \`"EXCEEDS_MARGIN_LIMIT"\` if lot's \`value > toDesk.marginLimit\`; retriable \`"DEST_HALTED"\` if \`toDesk.halted\` (\`fromDesk\` may be halted); retriable \`"LIMIT_SATURATED"\` if \`toDesk.pledgedValue + value > toDesk.marginLimit\`.
   - Else move lot and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "LOT_NOVATED", lotId, fromDeskId, toDeskId }\`.
5. \`haltDesk(env, { deskId })\`:
   - Retriable \`"DESK_MISSING"\` if missing; permanent \`"ALREADY_HALTED"\` if already halted; else set \`halted = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "DESK_HALTED", deskId }\`.
6. \`reopenDesk(env, { deskId })\`:
   - Retriable \`"DESK_MISSING"\` if missing; permanent \`"NOT_HALTED"\` if not halted; else set \`halted = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "DESK_REOPENED", deskId }\`.

Read & Outbox Methods:
- \`getDesk(deskId)\`: returns \`{ exists: boolean, fencingEpoch: integer, halted: boolean, clearingHouse: string | null, marginLimit: integer, pledgedValue: integer, lotCount: integer, assetClasses: Array<string> }\` (\`assetClasses\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, halted: false, clearingHouse: null, marginLimit: 0, pledgedValue: 0, lotCount: 0, assetClasses: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('deskId', 'getDesk', 'DeskView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.openDesk({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { deskId: 'd1', clearingHouse: 'cme', marginLimit: 1000, assetClasses: ['ust', 'agency'] });
    s.openDesk({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { deskId: 'd2', clearingHouse: 'cme', marginLimit: 1000, assetClasses: [] });
    s.pledgeLotsBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { deskId: 'd1', addAssetClasses: ['gold'], lots: [{ lotId: 'L1', value: 400 }] });
    s.novateLot({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromDeskId: 'd1', toDeskId: 'd2', lotId: 'L1', meta: {} });
    eqCanon(s.getDesk('d1'), { exists: true, fencingEpoch: 3, halted: false, clearingHouse: 'cme', marginLimit: 1000, pledgedValue: 0, lotCount: 0, assetClasses: ['agency', 'gold', 'ust'] });
    eqCanon(s.getDesk('d2').pledgedValue, 400);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-o', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { deskId: 'd1', clearingHouse: 'cme', marginLimit: 600, assetClasses: ['b', 'a'] };
    const r1 = s.openDesk(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.releaseLot({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { deskId: 'd1', lotId: 'none' });
    s.haltDesk({ idempotencyKey: 'k-h', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { deskId: 'd1' });
    s.drainOutbox();

    const rep1 = s.openDesk({ idempotencyKey: 'k-o', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { assetClasses: ['b', 'a'], marginLimit: 600, clearingHouse: 'cme', deskId: 'd1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.releaseLot({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { lotId: 'none', deskId: 'd1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.openDesk({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { deskId: 'd1', clearingHouse: 'cme', marginLimit: 600, assetClasses: [] });
    s.haltDesk({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { deskId: 'd1' });
    const conf = s.reopenDesk({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { deskId: 'd1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getDesk('d1').halted, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.openDesk({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { deskId: 'd1', clearingHouse: 'cme', marginLimit: 500, assetClasses: ['base'] });
    s.openDesk({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { deskId: 'd2', clearingHouse: 'cme', marginLimit: 500, assetClasses: [] });
    s.pledgeLotsBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { deskId: 'd1', addAssetClasses: [], lots: [{ lotId: 'L1', value: 300 }] });

    const tr = s.pledgeLotsBatch({ idempotencyKey: 'k-sat', epoch: 8, traceId: 't4', sentAtMs: 4 }, { deskId: 'd1', addAssetClasses: ['leak'], lots: [{ lotId: 'L2', value: 300 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getDesk('d1').assetClasses, ['base']);
    eqCanon(s.getDesk('d1').fencingEpoch, 4);

    const st = s.novateLot({ idempotencyKey: 'k-nv', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromDeskId: 'd1', toDeskId: 'd2', lotId: 'L1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getDesk('d1').fencingEpoch, 4);

    eqCanon(s.novateLot({ idempotencyKey: 'k-nv', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromDeskId: 'd1', toDeskId: 'd2', lotId: 'L1', meta: {} }).status, 'APPLIED');
    eqCanon(s.pledgeLotsBatch({ idempotencyKey: 'k-sat', epoch: 10, traceId: 't7', sentAtMs: 7 }, { deskId: 'd1', addAssetClasses: ['leak'], lots: [{ lotId: 'L2', value: 300 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 9. cdn-origin-shield-cache-rpc
// ============================================================================
class OracleOriginShieldRpcService {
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
  getPop(popId) {
    const p = this.entities.get(popId);
    if (!p) return { exists: false, fencingEpoch: 0, isolated: false, continent: null, ssdCapGb: 0, pinnedGb: 0, assetCount: 0, domains: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: p.fencingEpoch,
      isolated: p.isolated,
      continent: p.continent,
      ssdCapGb: p.ssdCapGb,
      pinnedGb: p.pinnedGb,
      assetCount: p.assets.size,
      domains: [...p.domains].sort(),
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
    for (const id of ids) views[id] = this.getPop(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  registerPop(env, req) {
    return this._exec('registerPop', env, [req.popId], req, (m) => {
      if (m.has(req.popId)) return { status: 'TERMINAL_REJECT', code: 'POP_EXISTS' };
      if (!req.continent || req.ssdCapGb <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_POP' };
      m.set(req.popId, { fencingEpoch: 0, isolated: false, continent: req.continent, ssdCapGb: req.ssdCapGb, pinnedGb: 0, domains: new Set(req.domains || []), assets: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'POP_REGISTERED', popId: req.popId } };
    });
  }
  pinAssetsBatch(env, req) {
    return this._exec('pinAssetsBatch', env, [req.popId], req, (m) => {
      const p = m.get(req.popId);
      if (!p) return { status: 'TRANSIENT_RETRY', code: 'POP_MISSING' };
      if (!req.assets || req.assets.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_ASSETS' };
      const seen = new Set();
      let sum = 0;
      for (const a of req.assets) {
        if (a.sizeGb <= 0 || seen.has(a.assetId) || p.assets.has(a.assetId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_ASSET' };
        seen.add(a.assetId);
        sum += a.sizeGb;
      }
      if (sum > p.ssdCapGb) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_SSD_CAP' };
      if (p.isolated) return { status: 'TRANSIENT_RETRY', code: 'POP_ISOLATED' };
      if (p.pinnedGb + sum > p.ssdCapGb) return { status: 'TRANSIENT_RETRY', code: 'SSD_FULL' };
      for (const d of req.addDomains || []) p.domains.add(d);
      for (const a of req.assets) p.assets.set(a.assetId, a.sizeGb);
      p.pinnedGb += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ASSETS_PINNED', popId: req.popId, sizeGb: sum } };
    });
  }
  evictAsset(env, req) {
    return this._exec('evictAsset', env, [req.popId], req, (m) => {
      const p = m.get(req.popId);
      if (!p) return { status: 'TRANSIENT_RETRY', code: 'POP_MISSING' };
      if (!p.assets.has(req.assetId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_ASSET' };
      const sz = p.assets.get(req.assetId);
      p.assets.delete(req.assetId);
      p.pinnedGb -= sz;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ASSET_EVICTED', popId: req.popId, assetId: req.assetId } };
    });
  }
  relocateAsset(env, req) {
    return this._exec('relocateAsset', env, [req.fromPopId, req.toPopId], req, (m) => {
      const src = m.get(req.fromPopId);
      const dst = m.get(req.toPopId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'POP_MISSING' };
      if (req.fromPopId === req.toPopId) return { status: 'TERMINAL_REJECT', code: 'SAME_POP' };
      if (src.continent !== dst.continent) return { status: 'TERMINAL_REJECT', code: 'CONTINENT_MISMATCH' };
      if (!src.assets.has(req.assetId) || dst.assets.has(req.assetId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_RELOCATE' };
      const sz = src.assets.get(req.assetId);
      if (sz > dst.ssdCapGb) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_SSD_CAP' };
      if (dst.isolated) return { status: 'TRANSIENT_RETRY', code: 'DEST_ISOLATED' };
      if (dst.pinnedGb + sz > dst.ssdCapGb) return { status: 'TRANSIENT_RETRY', code: 'SSD_FULL' };
      src.assets.delete(req.assetId);
      src.pinnedGb -= sz;
      dst.assets.set(req.assetId, sz);
      dst.pinnedGb += sz;
      return { status: 'APPLIED', code: 'OK', event: { event: 'ASSET_RELOCATED', assetId: req.assetId, fromPopId: req.fromPopId, toPopId: req.toPopId } };
    });
  }
  isolatePop(env, req) {
    return this._exec('isolatePop', env, [req.popId], req, (m) => {
      const p = m.get(req.popId);
      if (!p) return { status: 'TRANSIENT_RETRY', code: 'POP_MISSING' };
      if (p.isolated) return { status: 'TERMINAL_REJECT', code: 'ALREADY_ISOLATED' };
      p.isolated = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'POP_ISOLATED', popId: req.popId } };
    });
  }
  rejoinPop(env, req) {
    return this._exec('rejoinPop', env, [req.popId], req, (m) => {
      const p = m.get(req.popId);
      if (!p) return { status: 'TRANSIENT_RETRY', code: 'POP_MISSING' };
      if (!p.isolated) return { status: 'TERMINAL_REJECT', code: 'NOT_ISOLATED' };
      p.isolated = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'POP_REJOINED', popId: req.popId } };
    });
  }
}

const TASK_9 = {
  id: 'cdn-origin-shield-cache-rpc',
  className: 'OriginShieldRpcService',
  OracleClass: OracleOriginShieldRpcService,
  spec: `Implement \`class OriginShieldRpcService\` for an at-least-once CDN origin-shield POP SSD cache pin manager exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new OriginShieldRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`registerPop(env, { popId, continent, ssdCapGb, domains })\` (\`domains: Array<string>\`):
   - Permanent \`"POP_EXISTS"\` if \`popId\` exists; permanent \`"INVALID_POP"\` if \`!continent || ssdCapGb <= 0\`.
   - Else create unisolated POP with \`pinnedGb = 0\`, unique \`domains\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "POP_REGISTERED", popId }\`.
2. \`pinAssetsBatch(env, { popId, addDomains, assets })\` (\`addDomains: Array<string>\`, \`assets: Array<{ assetId: string, sizeGb: integer, headers?: object }>\`):
   - Retriable \`"POP_MISSING"\` if missing; permanent \`"EMPTY_ASSETS"\` if \`assets\` empty; permanent \`"INVALID_ASSET"\` if any asset has \`sizeGb <= 0\`, duplicates \`assetId\` within \`assets\`, or already exists on \`popId\`; permanent \`"EXCEEDS_SSD_CAP"\` if \`sum(sizeGb) > pop.ssdCapGb\`; retriable \`"POP_ISOLATED"\` if isolated; retriable \`"SSD_FULL"\` if \`pop.pinnedGb + sum(sizeGb) > pop.ssdCapGb\`.
   - Else merge \`addDomains\` into \`domains\`, store assets, add \`sum(sizeGb)\` to \`pinnedGb\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ASSETS_PINNED", popId, sizeGb: sum }\`.
3. \`evictAsset(env, { popId, assetId })\`:
   - Retriable \`"POP_MISSING"\` if missing; permanent \`"UNKNOWN_ASSET"\` if \`assetId\` not active (permitted while isolated).
   - Else remove \`assetId\` (\`sz\`), subtract \`sz\` from \`pinnedGb\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ASSET_EVICTED", popId, assetId }\`.
4. \`relocateAsset(env, { fromPopId, toPopId, assetId, meta })\` (touches \`fromPopId\` and \`toPopId\`):
   - Retriable \`"POP_MISSING"\` if either POP missing; permanent \`"SAME_POP"\` if \`fromPopId === toPopId\`; permanent \`"CONTINENT_MISMATCH"\` if \`fromPop.continent !== toPop.continent\`; permanent \`"INVALID_RELOCATE"\` if \`assetId\` not on \`fromPop\` or already on \`toPop\`; permanent \`"EXCEEDS_SSD_CAP"\` if asset's \`sizeGb > toPop.ssdCapGb\`; retriable \`"DEST_ISOLATED"\` if \`toPop.isolated\` (\`fromPop\` may be isolated); retriable \`"SSD_FULL"\` if \`toPop.pinnedGb + sizeGb > toPop.ssdCapGb\`.
   - Else move asset and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "ASSET_RELOCATED", assetId, fromPopId, toPopId }\`.
5. \`isolatePop(env, { popId })\`:
   - Retriable \`"POP_MISSING"\` if missing; permanent \`"ALREADY_ISOLATED"\` if already isolated; else set \`isolated = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "POP_ISOLATED", popId }\`.
6. \`rejoinPop(env, { popId })\`:
   - Retriable \`"POP_MISSING"\` if missing; permanent \`"NOT_ISOLATED"\` if not isolated; else set \`isolated = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "POP_REJOINED", popId }\`.

Read & Outbox Methods:
- \`getPop(popId)\`: returns \`{ exists: boolean, fencingEpoch: integer, isolated: boolean, continent: string | null, ssdCapGb: integer, pinnedGb: integer, assetCount: integer, domains: Array<string> }\` (\`domains\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, isolated: false, continent: null, ssdCapGb: 0, pinnedGb: 0, assetCount: 0, domains: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('popId', 'getPop', 'PopView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.registerPop({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { popId: 'p1', continent: 'eu', ssdCapGb: 500, domains: ['cdn.a', 'img.a'] });
    s.registerPop({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { popId: 'p2', continent: 'eu', ssdCapGb: 500, domains: [] });
    s.pinAssetsBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { popId: 'p1', addDomains: ['vid.a'], assets: [{ assetId: 'a1', sizeGb: 100 }] });
    s.relocateAsset({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromPopId: 'p1', toPopId: 'p2', assetId: 'a1', meta: {} });
    eqCanon(s.getPop('p1'), { exists: true, fencingEpoch: 3, isolated: false, continent: 'eu', ssdCapGb: 500, pinnedGb: 0, assetCount: 0, domains: ['cdn.a', 'img.a', 'vid.a'] });
    eqCanon(s.getPop('p2').pinnedGb, 100);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-r', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { popId: 'p1', continent: 'eu', ssdCapGb: 400, domains: ['d2', 'd1'] };
    const r1 = s.registerPop(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.evictAsset({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { popId: 'p1', assetId: 'none' });
    s.isolatePop({ idempotencyKey: 'k-is', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { popId: 'p1' });
    s.drainOutbox();

    const rep1 = s.registerPop({ idempotencyKey: 'k-r', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { domains: ['d2', 'd1'], ssdCapGb: 400, continent: 'eu', popId: 'p1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.evictAsset({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { assetId: 'none', popId: 'p1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.registerPop({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { popId: 'p1', continent: 'eu', ssdCapGb: 400, domains: [] });
    s.isolatePop({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { popId: 'p1' });
    const conf = s.rejoinPop({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { popId: 'p1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getPop('p1').isolated, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.registerPop({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { popId: 'p1', continent: 'eu', ssdCapGb: 300, domains: ['base'] });
    s.registerPop({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { popId: 'p2', continent: 'eu', ssdCapGb: 300, domains: [] });
    s.pinAssetsBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { popId: 'p1', addDomains: [], assets: [{ assetId: 'a1', sizeGb: 200 }] });

    const tr = s.pinAssetsBatch({ idempotencyKey: 'k-full', epoch: 8, traceId: 't4', sentAtMs: 4 }, { popId: 'p1', addDomains: ['leak'], assets: [{ assetId: 'a2', sizeGb: 200 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getPop('p1').domains, ['base']);
    eqCanon(s.getPop('p1').fencingEpoch, 4);

    const st = s.relocateAsset({ idempotencyKey: 'k-rl', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromPopId: 'p1', toPopId: 'p2', assetId: 'a1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getPop('p1').fencingEpoch, 4);

    eqCanon(s.relocateAsset({ idempotencyKey: 'k-rl', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromPopId: 'p1', toPopId: 'p2', assetId: 'a1', meta: {} }).status, 'APPLIED');
    eqCanon(s.pinAssetsBatch({ idempotencyKey: 'k-full', epoch: 10, traceId: 't7', sentAtMs: 7 }, { popId: 'p1', addDomains: ['leak'], assets: [{ assetId: 'a2', sizeGb: 200 }] }).status, 'APPLIED');
  },
};

// ============================================================================
// 10. build-artifact-signing-hsm-rpc
// ============================================================================
class OracleArtifactHsmRpcService {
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
  getKeyring(ringId) {
    const r = this.entities.get(ringId);
    if (!r) return { exists: false, fencingEpoch: 0, disabled: false, fipsLevel: 0, maxUnits: 0, usedUnits: 0, slotCount: 0, algorithms: [] };
    return structuredClone({
      exists: true,
      fencingEpoch: r.fencingEpoch,
      disabled: r.disabled,
      fipsLevel: r.fipsLevel,
      maxUnits: r.maxUnits,
      usedUnits: r.usedUnits,
      slotCount: r.slots.size,
      algorithms: [...r.algorithms].sort(),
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
    for (const id of ids) views[id] = this.getKeyring(id);
    const receipt = { status: out.status, code: out.code, seq, originalTraceId: traceId, replayed: false, views };
    if (out.status === 'APPLIED' || out.status === 'TERMINAL_REJECT') {
      this.sealed.set(env.idempotencyKey, { fp, receipt: structuredClone(receipt) });
    }
    return structuredClone(receipt);
  }
  createKeyring(env, req) {
    return this._exec('createKeyring', env, [req.ringId], req, (m) => {
      if (m.has(req.ringId)) return { status: 'TERMINAL_REJECT', code: 'RING_EXISTS' };
      if (![2, 3, 4].includes(req.fipsLevel) || req.maxUnits <= 0) return { status: 'TERMINAL_REJECT', code: 'INVALID_RING' };
      m.set(req.ringId, { fencingEpoch: 0, disabled: false, fipsLevel: req.fipsLevel, maxUnits: req.maxUnits, usedUnits: 0, algorithms: new Set(req.algorithms || []), slots: new Map() });
      return { status: 'APPLIED', code: 'OK', event: { event: 'RING_CREATED', ringId: req.ringId } };
    });
  }
  reserveSlotsBatch(env, req) {
    return this._exec('reserveSlotsBatch', env, [req.ringId], req, (m) => {
      const r = m.get(req.ringId);
      if (!r) return { status: 'TRANSIENT_RETRY', code: 'RING_MISSING' };
      if (!req.slots || req.slots.length === 0) return { status: 'TERMINAL_REJECT', code: 'EMPTY_SLOTS' };
      const seen = new Set();
      let sum = 0;
      for (const s of req.slots) {
        if (s.units <= 0 || s.minFips > r.fipsLevel || seen.has(s.slotId) || r.slots.has(s.slotId)) {
          return { status: 'TERMINAL_REJECT', code: 'INVALID_SLOT' };
        }
        seen.add(s.slotId);
        sum += s.units;
      }
      if (sum > r.maxUnits) return { status: 'TERMINAL_REJECT', code: 'EXCEEDS_RING_CAP' };
      if (r.disabled) return { status: 'TRANSIENT_RETRY', code: 'RING_DISABLED' };
      if (r.usedUnits + sum > r.maxUnits) return { status: 'TRANSIENT_RETRY', code: 'HSM_SATURATED' };
      for (const alg of req.addAlgorithms || []) r.algorithms.add(alg);
      for (const s of req.slots) r.slots.set(s.slotId, { units: s.units, minFips: s.minFips });
      r.usedUnits += sum;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SLOTS_RESERVED', ringId: req.ringId, units: sum } };
    });
  }
  destroySlot(env, req) {
    return this._exec('destroySlot', env, [req.ringId], req, (m) => {
      const r = m.get(req.ringId);
      if (!r) return { status: 'TRANSIENT_RETRY', code: 'RING_MISSING' };
      if (!r.slots.has(req.slotId)) return { status: 'TERMINAL_REJECT', code: 'UNKNOWN_SLOT' };
      const s = r.slots.get(req.slotId);
      r.slots.delete(req.slotId);
      r.usedUnits -= s.units;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SLOT_DESTROYED', ringId: req.ringId, slotId: req.slotId } };
    });
  }
  delegateSlot(env, req) {
    return this._exec('delegateSlot', env, [req.fromRingId, req.toRingId], req, (m) => {
      const src = m.get(req.fromRingId);
      const dst = m.get(req.toRingId);
      if (!src || !dst) return { status: 'TRANSIENT_RETRY', code: 'RING_MISSING' };
      if (req.fromRingId === req.toRingId) return { status: 'TERMINAL_REJECT', code: 'SAME_RING' };
      if (!src.slots.has(req.slotId) || dst.slots.has(req.slotId)) return { status: 'TERMINAL_REJECT', code: 'INVALID_DELEGATION' };
      const s = src.slots.get(req.slotId);
      if (s.minFips > dst.fipsLevel || s.units > dst.maxUnits) return { status: 'TERMINAL_REJECT', code: 'INCOMPATIBLE_RING' };
      if (dst.disabled) return { status: 'TRANSIENT_RETRY', code: 'DEST_DISABLED' };
      if (dst.usedUnits + s.units > dst.maxUnits) return { status: 'TRANSIENT_RETRY', code: 'HSM_SATURATED' };
      src.slots.delete(req.slotId);
      src.usedUnits -= s.units;
      dst.slots.set(req.slotId, s);
      dst.usedUnits += s.units;
      return { status: 'APPLIED', code: 'OK', event: { event: 'SLOT_DELEGATED', slotId: req.slotId, fromRingId: req.fromRingId, toRingId: req.toRingId } };
    });
  }
  disableKeyring(env, req) {
    return this._exec('disableKeyring', env, [req.ringId], req, (m) => {
      const r = m.get(req.ringId);
      if (!r) return { status: 'TRANSIENT_RETRY', code: 'RING_MISSING' };
      if (r.disabled) return { status: 'TERMINAL_REJECT', code: 'ALREADY_DISABLED' };
      r.disabled = true;
      return { status: 'APPLIED', code: 'OK', event: { event: 'RING_DISABLED', ringId: req.ringId } };
    });
  }
  enableKeyring(env, req) {
    return this._exec('enableKeyring', env, [req.ringId], req, (m) => {
      const r = m.get(req.ringId);
      if (!r) return { status: 'TRANSIENT_RETRY', code: 'RING_MISSING' };
      if (!r.disabled) return { status: 'TERMINAL_REJECT', code: 'NOT_DISABLED' };
      r.disabled = false;
      return { status: 'APPLIED', code: 'OK', event: { event: 'RING_ENABLED', ringId: req.ringId } };
    });
  }
}

const TASK_10 = {
  id: 'build-artifact-signing-hsm-rpc',
  className: 'ArtifactHsmRpcService',
  OracleClass: OracleArtifactHsmRpcService,
  spec: `Implement \`class ArtifactHsmRpcService\` for an at-least-once hardware security module (HSM) signing-keyring slot allocator exposing six mutation RPCs, a read view, and an outbox queue.

Constructor: \`new ArtifactHsmRpcService()\`
Every mutation RPC takes \`(env, req)\` where \`env = { idempotencyKey: string, epoch: integer (>= 1), traceId: string, sentAtMs: integer }\`:
1. \`createKeyring(env, { ringId, fipsLevel, maxUnits, algorithms })\` (\`fipsLevel: 2 | 3 | 4\`, \`algorithms: Array<string>\`):
   - Permanent \`"RING_EXISTS"\` if \`ringId\` exists; permanent \`"INVALID_RING"\` if \`fipsLevel\` not in \`[2, 3, 4]\` or \`maxUnits <= 0\`.
   - Else create enabled (\`disabled: false\`) keyring with \`usedUnits = 0\`, unique \`algorithms\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "RING_CREATED", ringId }\`.
2. \`reserveSlotsBatch(env, { ringId, addAlgorithms, slots })\` (\`addAlgorithms: Array<string>\`, \`slots: Array<{ slotId: string, units: integer, minFips: integer, policy?: object }>\`):
   - Retriable \`"RING_MISSING"\` if missing; permanent \`"EMPTY_SLOTS"\` if \`slots\` empty; permanent \`"INVALID_SLOT"\` if any slot has \`units <= 0\`, \`minFips > ring.fipsLevel\`, duplicates \`slotId\` within \`slots\`, or already exists on \`ringId\`; permanent \`"EXCEEDS_RING_CAP"\` if \`sum(units) > ring.maxUnits\`; retriable \`"RING_DISABLED"\` if disabled; retriable \`"HSM_SATURATED"\` if \`ring.usedUnits + sum(units) > ring.maxUnits\`.
   - Else merge \`addAlgorithms\` into \`algorithms\`, store slots (\`units\` and \`minFips\`), add \`sum(units)\` to \`usedUnits\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SLOTS_RESERVED", ringId, units: sum }\`.
3. \`destroySlot(env, { ringId, slotId })\`:
   - Retriable \`"RING_MISSING"\` if missing; permanent \`"UNKNOWN_SLOT"\` if \`slotId\` not active (permitted while disabled).
   - Else remove \`slotId\` (\`units\`), subtract \`units\` from \`usedUnits\`, and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SLOT_DESTROYED", ringId, slotId }\`.
4. \`delegateSlot(env, { fromRingId, toRingId, slotId, meta })\` (touches \`fromRingId\` and \`toRingId\`):
   - Retriable \`"RING_MISSING"\` if either keyring missing; permanent \`"SAME_RING"\` if \`fromRingId === toRingId\`; permanent \`"INVALID_DELEGATION"\` if \`slotId\` not on \`fromRing\` or already on \`toRing\`; permanent \`"INCOMPATIBLE_RING"\` if slot's \`minFips > toRing.fipsLevel\` or \`units > toRing.maxUnits\`; retriable \`"DEST_DISABLED"\` if \`toRing.disabled\` (\`fromRing\` may be disabled); retriable \`"HSM_SATURATED"\` if \`toRing.usedUnits + units > toRing.maxUnits\`.
   - Else move slot and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "SLOT_DELEGATED", slotId, fromRingId, toRingId }\`.
5. \`disableKeyring(env, { ringId })\`:
   - Retriable \`"RING_MISSING"\` if missing; permanent \`"ALREADY_DISABLED"\` if already disabled; else set \`disabled = true\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "RING_DISABLED", ringId }\`.
6. \`enableKeyring(env, { ringId })\`:
   - Retriable \`"RING_MISSING"\` if missing; permanent \`"NOT_DISABLED"\` if not disabled; else set \`disabled = false\` and emit outbox \`{ seq, key: env.idempotencyKey, traceId: env.traceId, event: "RING_ENABLED", ringId }\`.

Read & Outbox Methods:
- \`getKeyring(ringId)\`: returns \`{ exists: boolean, fencingEpoch: integer, disabled: boolean, fipsLevel: integer, maxUnits: integer, usedUnits: integer, slotCount: integer, algorithms: Array<string> }\` (\`algorithms\` sorted lexicographically; missing: \`{ exists: false, fencingEpoch: 0, disabled: false, fipsLevel: 0, maxUnits: 0, usedUnits: 0, slotCount: 0, algorithms: [] }\`).
- \`drainOutbox()\`: returns and clears queued outbox events in emission order.

${CONTRACT_FOOTER('ringId', 'getKeyring', 'KeyringView')}`,
  runCleanProbe(Cls) {
    const s = new Cls();
    s.createKeyring({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { ringId: 'r1', fipsLevel: 4, maxUnits: 100, algorithms: ['ed25519', 'ecdsa'] });
    s.createKeyring({ idempotencyKey: 'k2', epoch: 2, traceId: 't2', sentAtMs: 2 }, { ringId: 'r2', fipsLevel: 4, maxUnits: 100, algorithms: [] });
    s.reserveSlotsBatch({ idempotencyKey: 'k3', epoch: 2, traceId: 't3', sentAtMs: 3 }, { ringId: 'r1', addAlgorithms: ['rsa-pss'], slots: [{ slotId: 'sl1', units: 40, minFips: 3 }] });
    s.delegateSlot({ idempotencyKey: 'k4', epoch: 3, traceId: 't4', sentAtMs: 4 }, { fromRingId: 'r1', toRingId: 'r2', slotId: 'sl1', meta: {} });
    eqCanon(s.getKeyring('r1'), { exists: true, fencingEpoch: 3, disabled: false, fipsLevel: 4, maxUnits: 100, usedUnits: 0, slotCount: 0, algorithms: ['ecdsa', 'ed25519', 'rsa-pss'] });
    eqCanon(s.getKeyring('r2').usedUnits, 40);
    assert.equal(s.drainOutbox().length, 4);
  },
  runReplayProbe(Cls) {
    const s = new Cls();
    const env = { idempotencyKey: 'k-c', epoch: 4, traceId: 'tr-1', sentAtMs: 10 };
    const req = { ringId: 'r1', fipsLevel: 3, maxUnits: 80, algorithms: ['a2', 'a1'] };
    const r1 = s.createKeyring(env, req);
    mutateHostileDeep(env);
    mutateHostileDeep(req);
    mutateHostileDeep(r1);
    s.destroySlot({ idempotencyKey: 'k-term', epoch: 5, traceId: 'tr-2', sentAtMs: 20 }, { ringId: 'r1', slotId: 'none' });
    s.disableKeyring({ idempotencyKey: 'k-d', epoch: 10, traceId: 'tr-3', sentAtMs: 30 }, { ringId: 'r1' });
    s.drainOutbox();

    const rep1 = s.createKeyring({ idempotencyKey: 'k-c', epoch: 1, traceId: 'retry-1', sentAtMs: 99 }, { algorithms: ['a2', 'a1'], maxUnits: 80, fipsLevel: 3, ringId: 'r1' });
    eqCanon(rep1.replayed, true);
    eqCanon(rep1.originalTraceId, 'tr-1');
    const rep2 = s.destroySlot({ idempotencyKey: 'k-term', epoch: 1, traceId: 'retry-2', sentAtMs: 100 }, { slotId: 'none', ringId: 'r1' });
    eqCanon(rep2.replayed, true);
    eqCanon(rep2.originalTraceId, 'tr-2');
    eqCanon(s.drainOutbox(), []);
  },
  runConflictProbe(Cls) {
    const s = new Cls();
    s.createKeyring({ idempotencyKey: 'k1', epoch: 1, traceId: 't1', sentAtMs: 1 }, { ringId: 'r1', fipsLevel: 3, maxUnits: 80, algorithms: [] });
    s.disableKeyring({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't2', sentAtMs: 2 }, { ringId: 'r1' });
    const conf = s.enableKeyring({ idempotencyKey: 'k-tog', epoch: 2, traceId: 't3', sentAtMs: 3 }, { ringId: 'r1' });
    eqCanon(conf, { status: 'CONFLICT', code: 'CONFLICT', seq: null, originalTraceId: 't3', replayed: false, views: null });
    eqCanon(s.getKeyring('r1').disabled, true);
  },
  runFencingRollbackProbe(Cls) {
    const s = new Cls();
    s.createKeyring({ idempotencyKey: 'k1', epoch: 3, traceId: 't1', sentAtMs: 1 }, { ringId: 'r1', fipsLevel: 3, maxUnits: 50, algorithms: ['base'] });
    s.createKeyring({ idempotencyKey: 'k2', epoch: 9, traceId: 't2', sentAtMs: 2 }, { ringId: 'r2', fipsLevel: 3, maxUnits: 50, algorithms: [] });
    s.reserveSlotsBatch({ idempotencyKey: 'k3', epoch: 4, traceId: 't3', sentAtMs: 3 }, { ringId: 'r1', addAlgorithms: [], slots: [{ slotId: 'sl1', units: 30, minFips: 2 }] });

    const tr = s.reserveSlotsBatch({ idempotencyKey: 'k-sat', epoch: 8, traceId: 't4', sentAtMs: 4 }, { ringId: 'r1', addAlgorithms: ['leak'], slots: [{ slotId: 'sl2', units: 30, minFips: 2 }] });
    eqCanon(tr.status, 'TRANSIENT_RETRY');
    eqCanon(s.getKeyring('r1').algorithms, ['base']);
    eqCanon(s.getKeyring('r1').fencingEpoch, 4);

    const st = s.delegateSlot({ idempotencyKey: 'k-dl', epoch: 6, traceId: 't5', sentAtMs: 5 }, { fromRingId: 'r1', toRingId: 'r2', slotId: 'sl1', meta: {} });
    eqCanon(st.status, 'STALE_EPOCH');
    eqCanon(s.getKeyring('r1').fencingEpoch, 4);

    eqCanon(s.delegateSlot({ idempotencyKey: 'k-dl', epoch: 10, traceId: 't6', sentAtMs: 6 }, { fromRingId: 'r1', toRingId: 'r2', slotId: 'sl1', meta: {} }).status, 'APPLIED');
    eqCanon(s.reserveSlotsBatch({ idempotencyKey: 'k-sat', epoch: 10, traceId: 't7', sentAtMs: 7 }, { ringId: 'r1', addAlgorithms: ['leak'], slots: [{ slotId: 'sl2', units: 30, minFips: 2 }] }).status, 'APPLIED');
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
