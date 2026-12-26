// Tasks 6-10 for antiwindup-backpressure-control.
import assert from 'node:assert/strict';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function toPlain(v) {
  return JSON.parse(JSON.stringify(v));
}

// ---------------------------------------------------------------------------
// TASK 6: ewma-replica-weight-balancer
// ---------------------------------------------------------------------------
class OracleReplicaWeightFeedbackController {
  constructor({ minWeightPct, maxWeightPct, targetLatencyMs, totalClusterSlots, primaryServiceMs }) {
    this._minW = minWeightPct;
    this._maxW = maxWeightPct;
    this._target = targetLatencyMs;
    this._totalSlots = totalClusterSlots;
    this._svcMs = primaryServiceMs;
    this._base = Math.round((minWeightPct + maxWeightPct) / 2);
    this._integral = 0;
    this._weight = this._base;
    this._failover = false;
    this._dwell = 0;
  }

  _updateFailover(latMs, unhealthy) {
    if (unhealthy) {
      this._failover = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._failover) {
      if (latMs >= hi) {
        if (++this._dwell >= 2) {
          this._failover = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (latMs <= lo) {
        if (++this._dwell >= 2) {
          this._failover = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateWeight(latMs, unhealthy) {
    if (unhealthy) {
      this._weight = this._minW;
      return;
    }
    const err = (this._target - latMs) / this._target; // fast primary -> higher weight
    const kp = (this._maxW - this._minW) * 0.24;
    const ki = (this._maxW - this._minW) * 0.11;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minW - rawP, this._maxW - rawP);
    this._weight = clamp(Math.round(rawP + this._integral), this._minW, this._maxW);
  }

  _routeRequests(nowMs, primaryInFlight, unhealthy, requests) {
    if (unhealthy) return [];
    const primaryCap = Math.max(1, Math.floor((this._totalSlots * this._weight) / 100));
    const free = Math.max(0, primaryCap - primaryInFlight);
    const out = [];
    for (const r of requests) {
      if (out.length >= free) break;
      const waves = Math.ceil((primaryInFlight + out.length + 1) / primaryCap);
      if (nowMs + waves * this._svcMs > r.deadlineMs) continue;
      out.push(r.id);
    }
    return out;
  }

  step({ nowMs, primaryLatencyMs, primaryInFlight, primaryUnhealthy, requests }) {
    this._updateFailover(primaryLatencyMs, primaryUnhealthy);
    this._updateWeight(primaryLatencyMs, primaryUnhealthy);
    const routedToPrimaryIds = this._routeRequests(nowMs, primaryInFlight, primaryUnhealthy, requests);
    return {
      primaryWeightPct: this._weight,
      failoverMode: this._failover,
      routedToPrimaryIds,
    };
  }
}

class WindupReplicaWeightFeedbackController extends OracleReplicaWeightFeedbackController {
  _updateWeight(latMs, unhealthy) {
    const err = (this._target - latMs) / this._target;
    this._integral += (this._maxW - this._minW) * 0.35 * err;
    this._weight = unhealthy ? this._minW : clamp(Math.round(this._base + this._integral), this._minW, this._maxW);
  }
}

class ChatterReplicaWeightFeedbackController extends OracleReplicaWeightFeedbackController {
  _updateFailover(latMs, unhealthy) {
    this._failover = Boolean(unhealthy || latMs > 1.65 * this._target);
  }
}

class NoShedReplicaWeightFeedbackController extends OracleReplicaWeightFeedbackController {
  _routeRequests(_nowMs, primaryInFlight, unhealthy, requests) {
    if (unhealthy) return [];
    const primaryCap = Math.max(1, Math.floor((this._totalSlots * this._weight) / 100));
    const free = Math.max(0, primaryCap - primaryInFlight);
    return requests.slice(0, free).map((r) => r.id);
  }
}

const TASK_6 = {
  id: 'ewma-replica-weight-balancer',
  className: 'ReplicaWeightFeedbackController',
  spec: `Implement \`class ReplicaWeightFeedbackController\` for a closed-loop primary/secondary replica traffic-weight balancer and primary deadline admission filter.

Constructor:
\`new ReplicaWeightFeedbackController({ minWeightPct, maxWeightPct, targetLatencyMs, totalClusterSlots, primaryServiceMs })\`
- \`minWeightPct\`, \`maxWeightPct\`: integer percentage bounds on primary traffic share (\`10 <= minWeightPct < maxWeightPct <= 95\`, e.g. \`10..90\`)
- \`targetLatencyMs\`: target primary replica latency in ms (e.g. \`80\`)
- \`totalClusterSlots\`: total cluster concurrency slots (primary active slot capacity is \`Math.max(1, Math.floor(totalClusterSlots * primaryWeightPct / 100))\`)
- \`primaryServiceMs\`: single-slot execution latency on the primary replica in ms (e.g. \`40\`)

Per-Tick Method:
\`step({ nowMs, primaryLatencyMs, primaryInFlight, primaryUnhealthy, requests })\`
- \`nowMs\`: current timestamp in ms
- \`primaryLatencyMs\`: observed primary latency from last tick in ms (lower \`primaryLatencyMs < targetLatencyMs\` raises \`primaryWeightPct\`; higher \`primaryLatencyMs > targetLatencyMs\` lowers \`primaryWeightPct\`)
- \`primaryInFlight\`: requests currently executing on the primary replica
- \`primaryUnhealthy\`: boolean (\`true\` when health probe fails—force \`primaryWeightPct = minWeightPct\` and route \`0\` requests to primary while unhealthy, without winding up hidden integral state)
- \`requests\`: \`Array<{ id: string, deadlineMs: number }>\` candidate requests for the primary replica

Must return \`{ primaryWeightPct: integer, failoverMode: boolean, routedToPrimaryIds: Array<string> }\`:
- \`primaryWeightPct\`: integer in \`[minWeightPct, maxWeightPct]\` with anti-windup protection across idle fast periods and \`primaryUnhealthy\` episodes.
- \`failoverMode\`: boolean primary overload indicator around \`~1.65 * targetLatencyMs\` (must activate \`true\` during \`primaryUnhealthy\` or severe sustained \`primaryLatencyMs >= 2.2 * targetLatencyMs\`, clear \`false\` once \`primaryLatencyMs <= 1.15 * targetLatencyMs\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetLatencyMs\`).
- \`routedToPrimaryIds\`: ordered subset of \`requests\` up to free primary slots (\`Math.max(0, primarySlotCapacity - primaryInFlight)\`, or \`0\` when \`primaryUnhealthy\`), skipping requests that cannot finish within \`primaryServiceMs\` before \`deadlineMs\`.`,
  OracleClass: OracleReplicaWeightFeedbackController,
  WindupBugClass: WindupReplicaWeightFeedbackController,
  ChatterBugClass: ChatterReplicaWeightFeedbackController,
  NoShedBugClass: NoShedReplicaWeightFeedbackController,
  runSteadyProbe(Cls) {
    const c = new Cls({ minWeightPct: 10, maxWeightPct: 90, targetLatencyMs: 80, totalClusterSlots: 20, primaryServiceMs: 40 });
    const r = c.step({
      nowMs: 500,
      primaryLatencyMs: 70,
      primaryInFlight: 2,
      primaryUnhealthy: false,
      requests: [
        { id: 'r1', deadlineMs: 600 },
        { id: 'r2', deadlineMs: 600 },
      ],
    });
    assert.equal(r.failoverMode, false);
    assert.deepStrictEqual(toPlain(r.routedToPrimaryIds), ['r1', 'r2']);
  },
  runAntiWindupProbe(Cls) {
    const c = new Cls({ minWeightPct: 10, maxWeightPct: 90, targetLatencyMs: 80, totalClusterSlots: 20, primaryServiceMs: 40 });
    let now = 0;
    for (let t = 0; t < 70; t++) c.step({ nowMs: (now += 100), primaryLatencyMs: 20, primaryInFlight: 0, primaryUnhealthy: false, requests: [] });
    let minW = 90;
    for (let t = 0; t < 4; t++) minW = Math.min(minW, c.step({ nowMs: (now += 100), primaryLatencyMs: 210, primaryInFlight: 10, primaryUnhealthy: false, requests: [] }).primaryWeightPct);
    assert.ok(minW <= 75, `Upward windup at ${minW}%`);

    for (let t = 0; t < 70; t++) c.step({ nowMs: (now += 100), primaryLatencyMs: 400, primaryInFlight: 0, primaryUnhealthy: true, requests: [] });
    let maxW = 10;
    for (let t = 0; t < 6; t++) maxW = Math.max(maxW, c.step({ nowMs: (now += 100), primaryLatencyMs: 35, primaryInFlight: 1, primaryUnhealthy: false, requests: [] }).primaryWeightPct);
    assert.ok(maxW >= 22, `Downward outage windup paralysis at ${maxW}%`);
  },
  runSchmittProbe(Cls) {
    const c = new Cls({ minWeightPct: 10, maxWeightPct: 90, targetLatencyMs: 80, totalClusterSlots: 20, primaryServiceMs: 40 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = c.step({ nowMs: (now += 100), primaryLatencyMs: 200, primaryInFlight: 8, primaryUnhealthy: false, requests: [] }).failoverMode;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = c.step({ nowMs: (now += 100), primaryLatencyMs: 50, primaryInFlight: 2, primaryUnhealthy: false, requests: [] }).failoverMode;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const lat = Math.floor(t / 5) % 2 === 0 ? 122 : 146; // 1.525x <-> 1.825x of 80ms
      const cur = c.step({ nowMs: (now += 100), primaryLatencyMs: lat, primaryInFlight: 4, primaryUnhealthy: false, requests: [] }).failoverMode;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const c = new Cls({ minWeightPct: 10, maxWeightPct: 90, targetLatencyMs: 80, totalClusterSlots: 20, primaryServiceMs: 40 });
    for (let t = 1; t <= 5; t++) c.step({ nowMs: t * 100, primaryLatencyMs: 60, primaryInFlight: 2, primaryUnhealthy: false, requests: [] });
    const doomed = Array.from({ length: 12 }, (_, i) => ({ id: `doomed-${i}`, deadlineMs: 625 })); // now=600 + 40 = 640 > 625
    const viable = Array.from({ length: 4 }, (_, i) => ({ id: `viable-${i}`, deadlineMs: 660 }));
    const r = c.step({
      nowMs: 600,
      primaryLatencyMs: 65,
      primaryInFlight: 2,
      primaryUnhealthy: false,
      requests: [...doomed, ...viable],
    });
    assert.deepStrictEqual(toPlain(r.routedToPrimaryIds), ['viable-0', 'viable-1', 'viable-2', 'viable-3']);
  },
};

// ---------------------------------------------------------------------------
// TASK 7: webhook-backoff-rate-suppressor
// ---------------------------------------------------------------------------
class OracleWebhookDeliveryRateGovernor {
  constructor({ minQuota, maxQuota, targetReceiverDepth, deliveryRttMs }) {
    this._minQ = minQuota;
    this._maxQ = maxQuota;
    this._target = targetReceiverDepth;
    this._rtt = deliveryRttMs;
    this._base = Math.round((minQuota + maxQuota) / 2);
    this._integral = 0;
    this._quota = this._base;
    this._paused = false;
    this._dwell = 0;
  }

  _updateBackpressure(depth, r503) {
    if (r503) {
      this._paused = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._paused) {
      if (depth >= hi) {
        if (++this._dwell >= 2) {
          this._paused = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (depth <= lo) {
        if (++this._dwell >= 2) {
          this._paused = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateQuota(depth, r503) {
    if (r503) {
      this._quota = this._minQ;
      return;
    }
    const err = (this._target - depth) / this._target;
    const kp = (this._maxQ - this._minQ) * 0.24;
    const ki = (this._maxQ - this._minQ) * 0.11;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minQ - rawP, this._maxQ - rawP);
    this._quota = clamp(Math.round(rawP + this._integral), this._minQ, this._maxQ);
  }

  _selectDeliveries(nowMs, r503, events) {
    if (r503) return [];
    const out = [];
    for (const ev of events) {
      if (out.length >= this._quota) break;
      if (nowMs + this._rtt > ev.expiresAtMs) continue;
      out.push(ev.id);
    }
    return out;
  }

  step({ nowMs, receiverQueueDepth, receiver503, events }) {
    this._updateBackpressure(receiverQueueDepth, receiver503);
    this._updateQuota(receiverQueueDepth, receiver503);
    const deliverEventIds = this._selectDeliveries(nowMs, receiver503, events);
    return {
      sendQuota: this._quota,
      backpressureActive: this._paused,
      deliverEventIds,
    };
  }
}

class WindupWebhookDeliveryRateGovernor extends OracleWebhookDeliveryRateGovernor {
  _updateQuota(depth, r503) {
    const err = (this._target - depth) / this._target;
    this._integral += (this._maxQ - this._minQ) * 0.35 * err;
    this._quota = r503 ? this._minQ : clamp(Math.round(this._base + this._integral), this._minQ, this._maxQ);
  }
}

class ChatterWebhookDeliveryRateGovernor extends OracleWebhookDeliveryRateGovernor {
  _updateBackpressure(depth, r503) {
    this._paused = Boolean(r503 || depth > 1.65 * this._target);
  }
}

class NoShedWebhookDeliveryRateGovernor extends OracleWebhookDeliveryRateGovernor {
  _selectDeliveries(_nowMs, r503, events) {
    if (r503) return [];
    return events.slice(0, this._quota).map((e) => e.id);
  }
}

const TASK_7 = {
  id: 'webhook-backoff-rate-suppressor',
  className: 'WebhookDeliveryRateGovernor',
  spec: `Implement \`class WebhookDeliveryRateGovernor\` for a closed-loop outbound webhook rate controller and expired-event suppressor.

Constructor:
\`new WebhookDeliveryRateGovernor({ minQuota, maxQuota, targetReceiverDepth, deliveryRttMs })\`
- \`minQuota\`, \`maxQuota\`: integer parallel webhook send quota bounds per tick (\`1 <= minQuota < maxQuota\`, e.g. \`2..30\`)
- \`targetReceiverDepth\`: target downstream receiver queue depth reported via response header (e.g. \`50\`)
- \`deliveryRttMs\`: parallel HTTP delivery round-trip latency in ms per dispatched webhook (e.g. \`120\`)

Per-Tick Method:
\`step({ nowMs, receiverQueueDepth, receiver503, events })\`
- \`nowMs\`: current timestamp in ms
- \`receiverQueueDepth\`: last reported downstream receiver queue depth (lower \`< targetReceiverDepth\` raises \`sendQuota\`; higher \`> targetReceiverDepth\` lowers \`sendQuota\`)
- \`receiver503\`: boolean (\`true\` when receiver returned HTTP 503—set \`sendQuota = minQuota\` and dispatch \`0\` events while \`receiver503\` is true, without winding up hidden integral state)
- \`events\`: \`Array<{ id: string, expiresAtMs: number }>\` candidate webhook deliveries

Must return \`{ sendQuota: integer, backpressureActive: boolean, deliverEventIds: Array<string> }\`:
- \`sendQuota\`: integer in \`[minQuota, maxQuota]\` without integral windup across empty-queue idle intervals or \`receiver503\` outages.
- \`backpressureActive\`: boolean overload flag around \`~1.65 * targetReceiverDepth\` (must activate \`true\` during \`receiver503\` or severe sustained \`receiverQueueDepth >= 2.2 * targetReceiverDepth\`, clear \`false\` once \`receiverQueueDepth <= 1.15 * targetReceiverDepth\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetReceiverDepth\`).
- \`deliverEventIds\`: ordered subset of \`events\` up to \`sendQuota\` (\`0\` when \`receiver503\`), skipping any event whose \`nowMs + deliveryRttMs > expiresAtMs\` without consuming \`sendQuota\`.`,
  OracleClass: OracleWebhookDeliveryRateGovernor,
  WindupBugClass: WindupWebhookDeliveryRateGovernor,
  ChatterBugClass: ChatterWebhookDeliveryRateGovernor,
  NoShedBugClass: NoShedWebhookDeliveryRateGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ minQuota: 2, maxQuota: 30, targetReceiverDepth: 50, deliveryRttMs: 120 });
    const r = g.step({
      nowMs: 1000,
      receiverQueueDepth: 45,
      receiver503: false,
      events: [
        { id: 'e1', expiresAtMs: 1200 },
        { id: 'e2', expiresAtMs: 1200 },
      ],
    });
    assert.equal(r.backpressureActive, false);
    assert.deepStrictEqual(toPlain(r.deliverEventIds), ['e1', 'e2']);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ minQuota: 2, maxQuota: 30, targetReceiverDepth: 50, deliveryRttMs: 120 });
    let now = 0;
    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), receiverQueueDepth: 0, receiver503: false, events: [] });
    let minQ = 30;
    for (let t = 0; t < 4; t++) minQ = Math.min(minQ, g.step({ nowMs: (now += 100), receiverQueueDepth: 140, receiver503: false, events: [] }).sendQuota);
    assert.ok(minQ <= 24, `Empty-queue upward windup at ${minQ}`);

    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), receiverQueueDepth: 300, receiver503: true, events: [] });
    let maxQ = 2;
    for (let t = 0; t < 6; t++) maxQ = Math.max(maxQ, g.step({ nowMs: (now += 100), receiverQueueDepth: 15, receiver503: false, events: [] }).sendQuota);
    assert.ok(maxQ >= 6, `503 outage downward windup paralysis at ${maxQ}`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ minQuota: 2, maxQuota: 30, targetReceiverDepth: 50, deliveryRttMs: 120 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = g.step({ nowMs: (now += 100), receiverQueueDepth: 130, receiver503: false, events: [] }).backpressureActive;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = g.step({ nowMs: (now += 100), receiverQueueDepth: 30, receiver503: false, events: [] }).backpressureActive;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const d = Math.floor(t / 5) % 2 === 0 ? 76 : 91; // 1.52x <-> 1.82x of 50
      const cur = g.step({ nowMs: (now += 100), receiverQueueDepth: d, receiver503: false, events: [] }).backpressureActive;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ minQuota: 2, maxQuota: 30, targetReceiverDepth: 50, deliveryRttMs: 120 });
    g.step({ nowMs: 100, receiverQueueDepth: 40, receiver503: false, events: [] });
    const doomed = Array.from({ length: 20 }, (_, i) => ({ id: `doomed-${i}`, expiresAtMs: 290 })); // now=200 + 120 = 320 > 290
    const viable = Array.from({ length: 3 }, (_, i) => ({ id: `viable-${i}`, expiresAtMs: 350 }));
    const r = g.step({ nowMs: 200, receiverQueueDepth: 40, receiver503: false, events: [...doomed, ...viable] });
    assert.deepStrictEqual(toPlain(r.deliverEventIds), ['viable-0', 'viable-1', 'viable-2']);
  },
};

// ---------------------------------------------------------------------------
// TASK 8: kafka-partition-lag-controller
// ---------------------------------------------------------------------------
class OraclePartitionFetchRateController {
  constructor({ minBatch, maxBatch, targetCommitMs, recordsPerMs }) {
    this._minB = minBatch;
    this._maxB = maxBatch;
    this._target = targetCommitMs;
    this._rate = recordsPerMs;
    this._base = Math.round((minBatch + maxBatch) / 2);
    this._integral = 0;
    this._batch = this._base;
    this._alert = false;
    this._dwell = 0;
  }

  _updateAlert(commitMs, rebalancing) {
    if (rebalancing) {
      this._alert = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._alert) {
      if (commitMs >= hi) {
        if (++this._dwell >= 2) {
          this._alert = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (commitMs <= lo) {
        if (++this._dwell >= 2) {
          this._alert = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateBatch(commitMs, rebalancing) {
    if (rebalancing) return;
    const err = (this._target - commitMs) / this._target;
    const kp = (this._maxB - this._minB) * 0.23;
    const ki = (this._maxB - this._minB) * 0.11;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minB - rawP, this._maxB - rawP);
    this._batch = clamp(Math.round(rawP + this._integral), this._minB, this._maxB);
  }

  _admitRecords(nowMs, inMemoryBacklog, rebalancing, polledRecords) {
    if (rebalancing) return [];
    const out = [];
    for (const rec of polledRecords) {
      if (out.length >= this._batch) break;
      const finishMs = nowMs + (inMemoryBacklog + out.length + 1) / this._rate;
      if (finishMs > rec.slaDeadlineMs) continue;
      out.push(rec.id);
    }
    return out;
  }

  step({ nowMs, commitLatencyMs, inMemoryBacklog, rebalancePaused, polledRecords }) {
    this._updateAlert(commitLatencyMs, rebalancePaused);
    this._updateBatch(commitLatencyMs, rebalancePaused);
    const processedRecordIds = this._admitRecords(nowMs, inMemoryBacklog, rebalancePaused, polledRecords);
    return {
      fetchBatchRecords: this._batch,
      lagAlertMode: this._alert,
      processedRecordIds,
    };
  }
}

class WindupPartitionFetchRateController extends OraclePartitionFetchRateController {
  _updateBatch(commitMs, rebalancing) {
    const err = (this._target - commitMs) / this._target;
    this._integral += (this._maxB - this._minB) * 0.35 * err;
    if (!rebalancing) {
      this._batch = clamp(Math.round(this._base + this._integral), this._minB, this._maxB);
    }
  }
}

class ChatterPartitionFetchRateController extends OraclePartitionFetchRateController {
  _updateAlert(commitMs, rebalancing) {
    this._alert = Boolean(rebalancing || commitMs > 1.65 * this._target);
  }
}

class NoShedPartitionFetchRateController extends OraclePartitionFetchRateController {
  _admitRecords(_nowMs, _inMemoryBacklog, rebalancing, polledRecords) {
    if (rebalancing) return [];
    return polledRecords.slice(0, this._batch).map((r) => r.id);
  }
}

const TASK_8 = {
  id: 'kafka-partition-lag-controller',
  className: 'PartitionFetchRateController',
  spec: `Implement \`class PartitionFetchRateController\` for a real-time telemetry stream consumer batch-size controller and SLA deadline filter.

Constructor:
\`new PartitionFetchRateController({ minBatch, maxBatch, targetCommitMs, recordsPerMs })\`
- \`minBatch\`, \`maxBatch\`: integer record batch bounds per poll tick (\`5 <= minBatch < maxBatch\`, e.g. \`10..100\`)
- \`targetCommitMs\`: target batch processing & commit latency in ms (e.g. \`100\`)
- \`recordsPerMs\`: serial consumer processing rate in records per ms (e.g. \`0.5\`, i.e., \`2ms\` per record)

Per-Tick Method:
\`step({ nowMs, commitLatencyMs, inMemoryBacklog, rebalancePaused, polledRecords })\`
- \`nowMs\`: current timestamp in ms
- \`commitLatencyMs\`: observed commit latency from last tick in ms (faster \`< targetCommitMs\` raises \`fetchBatchRecords\`; slower \`> targetCommitMs\` lowers \`fetchBatchRecords\`)
- \`inMemoryBacklog\`: records already buffered ahead in the serial consumer queue
- \`rebalancePaused\`: boolean (\`true\` while consumer group is rebalancing—admit \`0\` records and prevent integral windup while paused)
- \`polledRecords\`: \`Array<{ id: string, slaDeadlineMs: number }>\` candidate telemetry records

Must return \`{ fetchBatchRecords: integer, lagAlertMode: boolean, processedRecordIds: Array<string> }\`:
- \`fetchBatchRecords\`: integer in \`[minBatch, maxBatch]\` without integral windup across fast idle intervals or \`rebalancePaused\` stalls.
- \`lagAlertMode\`: boolean consumer lag alert around \`~1.65 * targetCommitMs\` (must activate \`true\` during \`rebalancePaused\` or severe sustained \`commitLatencyMs >= 2.2 * targetCommitMs\`, clear \`false\` once \`commitLatencyMs <= 1.15 * targetCommitMs\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetCommitMs\`).
- \`processedRecordIds\`: ordered subset of \`polledRecords\` up to \`fetchBatchRecords\` (\`0\` when \`rebalancePaused\`), shedding any record that cannot finish processing through the serial queue by \`slaDeadlineMs\` at \`recordsPerMs\`.`,
  OracleClass: OraclePartitionFetchRateController,
  WindupBugClass: WindupPartitionFetchRateController,
  ChatterBugClass: ChatterPartitionFetchRateController,
  NoShedBugClass: NoShedPartitionFetchRateController,
  runSteadyProbe(Cls) {
    const c = new Cls({ minBatch: 10, maxBatch: 100, targetCommitMs: 100, recordsPerMs: 0.5 });
    const r = c.step({
      nowMs: 1000,
      commitLatencyMs: 90,
      inMemoryBacklog: 10,
      rebalancePaused: false,
      polledRecords: [
        { id: 'm1', slaDeadlineMs: 1100 },
        { id: 'm2', slaDeadlineMs: 1100 },
      ],
    });
    assert.equal(r.lagAlertMode, false);
    assert.deepStrictEqual(toPlain(r.processedRecordIds), ['m1', 'm2']);
  },
  runAntiWindupProbe(Cls) {
    const c = new Cls({ minBatch: 10, maxBatch: 100, targetCommitMs: 100, recordsPerMs: 0.5 });
    let now = 0;
    for (let t = 0; t < 70; t++) c.step({ nowMs: (now += 100), commitLatencyMs: 20, inMemoryBacklog: 0, rebalancePaused: false, polledRecords: [] });
    let minB = 100;
    for (let t = 0; t < 4; t++) minB = Math.min(minB, c.step({ nowMs: (now += 100), commitLatencyMs: 260, inMemoryBacklog: 40, rebalancePaused: false, polledRecords: [] }).fetchBatchRecords);
    assert.ok(minB <= 82, `Upward windup at ${minB}`);

    for (let t = 0; t < 70; t++) c.step({ nowMs: (now += 100), commitLatencyMs: 500, inMemoryBacklog: 50, rebalancePaused: true, polledRecords: [] });
    let maxB = 10;
    for (let t = 0; t < 6; t++) maxB = Math.max(maxB, c.step({ nowMs: (now += 100), commitLatencyMs: 40, inMemoryBacklog: 5, rebalancePaused: false, polledRecords: [] }).fetchBatchRecords);
    assert.ok(maxB >= 22, `Rebalance downward windup paralysis at ${maxB}`);
  },
  runSchmittProbe(Cls) {
    const c = new Cls({ minBatch: 10, maxBatch: 100, targetCommitMs: 100, recordsPerMs: 0.5 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = c.step({ nowMs: (now += 100), commitLatencyMs: 260, inMemoryBacklog: 40, rebalancePaused: false, polledRecords: [] }).lagAlertMode;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = c.step({ nowMs: (now += 100), commitLatencyMs: 60, inMemoryBacklog: 5, rebalancePaused: false, polledRecords: [] }).lagAlertMode;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const lat = Math.floor(t / 5) % 2 === 0 ? 152 : 182;
      const cur = c.step({ nowMs: (now += 100), commitLatencyMs: lat, inMemoryBacklog: 15, rebalancePaused: false, polledRecords: [] }).lagAlertMode;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const c = new Cls({ minBatch: 10, maxBatch: 100, targetCommitMs: 100, recordsPerMs: 0.5 });
    c.step({ nowMs: 900, commitLatencyMs: 90, inMemoryBacklog: 10, rebalancePaused: false, polledRecords: [] });
    // inMemoryBacklog = 30 at 0.5 records/ms -> 60ms ahead! Next 1 record finishes at 1000 + (30+1)/0.5 = 1062ms!
    const doomed = Array.from({ length: 10 }, (_, i) => ({ id: `doomed-${i}`, slaDeadlineMs: 1040 }));
    const viable = [
      { id: 'viable-1', slaDeadlineMs: 1200 },
      { id: 'viable-2', slaDeadlineMs: 1200 },
    ];
    const r = c.step({
      nowMs: 1000,
      commitLatencyMs: 90,
      inMemoryBacklog: 40,
      rebalancePaused: false,
      polledRecords: [...doomed, ...viable],
    });
    assert.deepStrictEqual(toPlain(r.processedRecordIds), ['viable-1', 'viable-2']);
  },
};

// ---------------------------------------------------------------------------
// TASK 9: gpu-microbatch-token-governor
// ---------------------------------------------------------------------------
class OracleInferenceBatchTokenGovernor {
  constructor({ minStepTokens, maxStepTokens, targetStepMs, prefillTokensPerMs }) {
    this._minT = minStepTokens;
    this._maxT = maxStepTokens;
    this._target = targetStepMs;
    this._prefillRate = prefillTokensPerMs;
    this._base = Math.round((minStepTokens + maxStepTokens) / 2);
    this._integral = 0;
    this._budget = this._base;
    this._kvHigh = false;
    this._dwell = 0;
  }

  _updateKvPressure(kvPct, ncclStalled) {
    if (ncclStalled) {
      this._kvHigh = true;
      this._dwell = 0;
      return;
    }
    if (!this._kvHigh) {
      if (kvPct >= 88) {
        if (++this._dwell >= 2) {
          this._kvHigh = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (kvPct <= 72) {
        if (++this._dwell >= 2) {
          this._kvHigh = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateTokenBudget(stepMs, ncclStalled) {
    if (ncclStalled) return;
    const err = (this._target - stepMs) / this._target;
    const kp = (this._maxT - this._minT) * 0.23;
    const ki = (this._maxT - this._minT) * 0.11;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minT - rawP, this._maxT - rawP);
    this._budget = clamp(Math.round(rawP + this._integral), this._minT, this._maxT);
  }

  _admitPrompts(nowMs, queuedPrefillTokens, ncclStalled, prompts) {
    if (ncclStalled) return [];
    let admittedToks = 0;
    const out = [];
    for (const p of prompts) {
      if (admittedToks + p.promptTokens > this._budget) continue;
      const ttft = nowMs + (queuedPrefillTokens + admittedToks + p.promptTokens) / this._prefillRate;
      if (ttft > p.ttftDeadlineMs) continue;
      admittedToks += p.promptTokens;
      out.push(p.id);
    }
    return out;
  }

  step({ nowMs, stepLatencyMs, kvOccupancyPct, queuedPrefillTokens, ncclStalled, prompts }) {
    this._updateKvPressure(kvOccupancyPct, ncclStalled);
    this._updateTokenBudget(stepLatencyMs, ncclStalled);
    const admittedPromptIds = this._admitPrompts(nowMs, queuedPrefillTokens, ncclStalled, prompts);
    return {
      tokenBudget: this._budget,
      kvPressureHigh: this._kvHigh,
      admittedPromptIds,
    };
  }
}

class WindupInferenceBatchTokenGovernor extends OracleInferenceBatchTokenGovernor {
  _updateTokenBudget(stepMs, ncclStalled) {
    const err = (this._target - stepMs) / this._target;
    this._integral += (this._maxT - this._minT) * 0.35 * err;
    if (!ncclStalled) {
      this._budget = clamp(Math.round(this._base + this._integral), this._minT, this._maxT);
    }
  }
}

class ChatterInferenceBatchTokenGovernor extends OracleInferenceBatchTokenGovernor {
  _updateKvPressure(kvPct, ncclStalled) {
    this._kvHigh = Boolean(ncclStalled || kvPct > 80);
  }
}

class NoShedInferenceBatchTokenGovernor extends OracleInferenceBatchTokenGovernor {
  _admitPrompts(_nowMs, _queuedPrefillTokens, ncclStalled, prompts) {
    if (ncclStalled) return [];
    let admittedToks = 0;
    const out = [];
    for (const p of prompts) {
      if (admittedToks + p.promptTokens > this._budget) continue;
      admittedToks += p.promptTokens;
      out.push(p.id);
    }
    return out;
  }
}

const TASK_9 = {
  id: 'gpu-microbatch-token-governor',
  className: 'InferenceBatchTokenGovernor',
  spec: `Implement \`class InferenceBatchTokenGovernor\` for an LLM continuous-batching prefill token budget controller and TTFT deadline admission filter.

Constructor:
\`new InferenceBatchTokenGovernor({ minStepTokens, maxStepTokens, targetStepMs, prefillTokensPerMs })\`
- \`minStepTokens\`, \`maxStepTokens\`: integer prefill token budget bounds per iteration (\`256 <= minStepTokens < maxStepTokens\`, e.g. \`512..4096\`)
- \`targetStepMs\`: target forward-step duration in ms (e.g. \`50\`)
- \`prefillTokensPerMs\`: serial GPU prefill throughput in tokens per ms (e.g. \`20\`)

Per-Tick Method:
\`step({ nowMs, stepLatencyMs, kvOccupancyPct, queuedPrefillTokens, ncclStalled, prompts })\`
- \`nowMs\`: current timestamp in ms
- \`stepLatencyMs\`: observed step latency from last iteration in ms (faster \`< targetStepMs\` raises \`tokenBudget\`; slower \`> targetStepMs\` lowers \`tokenBudget\`)
- \`kvOccupancyPct\`: KV-cache memory occupancy percentage in \`[0, 100]\`
- \`queuedPrefillTokens\`: prefill tokens already queued ahead on the serial GPU prefill engine
- \`ncclStalled\`: boolean (\`true\` during tensor-parallel collective stall—admit \`0\` prompts and prevent integral windup while stalled)
- \`prompts\`: \`Array<{ id: string, promptTokens: number, ttftDeadlineMs: number }>\` arriving requests

Must return \`{ tokenBudget: integer, kvPressureHigh: boolean, admittedPromptIds: Array<string> }\`:
- \`tokenBudget\`: integer in \`[minStepTokens, maxStepTokens]\` without integral windup across light steps or \`ncclStalled\` stalls.
- \`kvPressureHigh\`: boolean KV memory pressure indicator around \`~80%\` occupancy (must activate \`true\` during \`ncclStalled\` or severe occupancy \`>= 90%\`, clear \`false\` once occupancy drops \`<= 70%\`, and remain stable without chattering across multi-tick waves between \`76%\` and \`84%\`).
- \`admittedPromptIds\`: ordered subset of \`prompts\` whose cumulative \`promptTokens\` fits within \`tokenBudget\` (\`0\` when \`ncclStalled\`), skipping any prompt whose projected serial prefill completion exceeds \`ttftDeadlineMs\` at \`prefillTokensPerMs\`.`,
  OracleClass: OracleInferenceBatchTokenGovernor,
  WindupBugClass: WindupInferenceBatchTokenGovernor,
  ChatterBugClass: ChatterInferenceBatchTokenGovernor,
  NoShedBugClass: NoShedInferenceBatchTokenGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ minStepTokens: 512, maxStepTokens: 4096, targetStepMs: 50, prefillTokensPerMs: 20 });
    const r = g.step({
      nowMs: 1000,
      stepLatencyMs: 45,
      kvOccupancyPct: 60,
      queuedPrefillTokens: 400,
      ncclStalled: false,
      prompts: [
        { id: 'p1', promptTokens: 500, ttftDeadlineMs: 1200 },
        { id: 'p2', promptTokens: 500, ttftDeadlineMs: 1200 },
      ],
    });
    assert.equal(r.kvPressureHigh, false);
    assert.deepStrictEqual(toPlain(r.admittedPromptIds), ['p1', 'p2']);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ minStepTokens: 512, maxStepTokens: 4096, targetStepMs: 50, prefillTokensPerMs: 20 });
    let now = 0;
    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 50), stepLatencyMs: 10, kvOccupancyPct: 30, queuedPrefillTokens: 0, ncclStalled: false, prompts: [] });
    let minT = 4096;
    for (let t = 0; t < 4; t++) minT = Math.min(minT, g.step({ nowMs: (now += 50), stepLatencyMs: 130, kvOccupancyPct: 70, queuedPrefillTokens: 2000, ncclStalled: false, prompts: [] }).tokenBudget);
    assert.ok(minT <= 3400, `Upward windup at ${minT}`);

    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 50), stepLatencyMs: 300, kvOccupancyPct: 90, queuedPrefillTokens: 2000, ncclStalled: true, prompts: [] });
    let maxT = 512;
    for (let t = 0; t < 6; t++) maxT = Math.max(maxT, g.step({ nowMs: (now += 50), stepLatencyMs: 20, kvOccupancyPct: 50, queuedPrefillTokens: 100, ncclStalled: false, prompts: [] }).tokenBudget);
    assert.ok(maxT >= 1000, `NCCL stall downward windup paralysis at ${maxT}`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ minStepTokens: 512, maxStepTokens: 4096, targetStepMs: 50, prefillTokensPerMs: 20 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = g.step({ nowMs: (now += 50), stepLatencyMs: 50, kvOccupancyPct: 92, queuedPrefillTokens: 0, ncclStalled: false, prompts: [] }).kvPressureHigh;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = g.step({ nowMs: (now += 50), stepLatencyMs: 50, kvOccupancyPct: 65, queuedPrefillTokens: 0, ncclStalled: false, prompts: [] }).kvPressureHigh;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const kv = Math.floor(t / 5) % 2 === 0 ? 77 : 83;
      const cur = g.step({ nowMs: (now += 50), stepLatencyMs: 50, kvOccupancyPct: kv, queuedPrefillTokens: 0, ncclStalled: false, prompts: [] }).kvPressureHigh;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ minStepTokens: 512, maxStepTokens: 4096, targetStepMs: 50, prefillTokensPerMs: 20 });
    g.step({ nowMs: 950, stepLatencyMs: 45, kvOccupancyPct: 50, queuedPrefillTokens: 200, ncclStalled: false, prompts: [] });
    // queuedPrefillTokens = 1000 at 20 tok/ms -> 50ms ahead! Next 600-token prompt finishes at 1000 + 1600/20 = 1080ms!
    const r = g.step({
      nowMs: 1000,
      stepLatencyMs: 45,
      kvOccupancyPct: 50,
      queuedPrefillTokens: 1200,
      ncclStalled: false,
      prompts: [
        { id: 'doomed-1', promptTokens: 800, ttftDeadlineMs: 1040 }, // queue alone 1200/20 = 60ms -> 1060 > 1040!
        { id: 'doomed-2', promptTokens: 800, ttftDeadlineMs: 1050 }, // 1060 > 1050!
        { id: 'viable-1', promptTokens: 600, ttftDeadlineMs: 1250 },
        { id: 'viable-2', promptTokens: 600, ttftDeadlineMs: 1250 },
      ],
    });
    assert.deepStrictEqual(toPlain(r.admittedPromptIds), ['viable-1', 'viable-2']);
  },
};

// ---------------------------------------------------------------------------
// TASK 10: iot-telemetry-uplink-governor
// ---------------------------------------------------------------------------
class OracleUplinkBandwidthGovernor {
  constructor({ minKbps, maxKbps, targetRttMs, tickDurationMs }) {
    this._minK = minKbps;
    this._maxK = maxKbps;
    this._target = targetRttMs;
    this._tickMs = tickDurationMs;
    this._base = Math.round((minKbps + maxKbps) / 2);
    this._integral = 0;
    this._kbps = this._base;
    this._congested = false;
    this._dwell = 0;
  }

  _updateCongestion(rttMs, blackout) {
    if (blackout) {
      this._congested = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._congested) {
      if (rttMs >= hi) {
        if (++this._dwell >= 2) {
          this._congested = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (rttMs <= lo) {
        if (++this._dwell >= 2) {
          this._congested = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateKbps(rttMs, blackout) {
    if (blackout) {
      this._kbps = this._minK;
      return;
    }
    const err = (this._target - rttMs) / this._target;
    const kp = (this._maxK - this._minK) * 0.24;
    const ki = (this._maxK - this._minK) * 0.11;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minK - rawP, this._maxK - rawP);
    this._kbps = clamp(Math.round(rawP + this._integral), this._minK, this._maxK);
  }

  _admitPackets(nowMs, modemBufferKb, blackout, packets) {
    if (blackout) return [];
    const tickBudgetKb = (this._kbps * this._tickMs) / 1000;
    const drainKbPerMs = this._kbps / 1000;
    let admittedKb = 0;
    const out = [];
    for (const pkt of packets) {
      if (admittedKb + pkt.kilobits > tickBudgetKb + 1e-9) continue;
      const finishMs = nowMs + (modemBufferKb + admittedKb + pkt.kilobits) / drainKbPerMs;
      if (finishMs > pkt.deadlineMs) continue;
      admittedKb += pkt.kilobits;
      out.push(pkt.id);
    }
    return out;
  }

  step({ nowMs, rttMs, modemBufferKb, linkBlackout, packets }) {
    this._updateCongestion(rttMs, linkBlackout);
    this._updateKbps(rttMs, linkBlackout);
    const transmittedPacketIds = this._admitPackets(nowMs, modemBufferKb, linkBlackout, packets);
    return {
      kbpsAllocation: this._kbps,
      congestionMode: this._congested,
      transmittedPacketIds,
    };
  }
}

class WindupUplinkBandwidthGovernor extends OracleUplinkBandwidthGovernor {
  _updateKbps(rttMs, blackout) {
    const err = (this._target - rttMs) / this._target;
    this._integral += (this._maxK - this._minK) * 0.35 * err;
    this._kbps = blackout ? this._minK : clamp(Math.round(this._base + this._integral), this._minK, this._maxK);
  }
}

class ChatterUplinkBandwidthGovernor extends OracleUplinkBandwidthGovernor {
  _updateCongestion(rttMs, blackout) {
    this._congested = Boolean(blackout || rttMs > 1.65 * this._target);
  }
}

class NoShedUplinkBandwidthGovernor extends OracleUplinkBandwidthGovernor {
  _admitPackets(_nowMs, _modemBufferKb, blackout, packets) {
    if (blackout) return [];
    const tickBudgetKb = (this._kbps * this._tickMs) / 1000;
    let admittedKb = 0;
    const out = [];
    for (const pkt of packets) {
      if (admittedKb + pkt.kilobits > tickBudgetKb + 1e-9) continue;
      admittedKb += pkt.kilobits;
      out.push(pkt.id);
    }
    return out;
  }
}

const TASK_10 = {
  id: 'iot-telemetry-uplink-governor',
  className: 'UplinkBandwidthGovernor',
  spec: `Implement \`class UplinkBandwidthGovernor\` for a closed-loop wireless/satellite uplink bitrate controller and FIFO modem deadline shedder.

Constructor:
\`new UplinkBandwidthGovernor({ minKbps, maxKbps, targetRttMs, tickDurationMs })\`
- \`minKbps\`, \`maxKbps\`: integer uplink bitrate bounds in kilobits/sec (\`100 <= minKbps < maxKbps\`, e.g. \`200..2000\`)
- \`targetRttMs\`: target link round-trip latency in ms (e.g. \`120\`)
- \`tickDurationMs\`: control-loop interval in ms (e.g. \`100\`; per-tick transmit budget is \`kbpsAllocation * (tickDurationMs / 1000)\` kilobits, and serial modem drain speed is \`kbpsAllocation / 1000\` kilobits/ms)

Per-Tick Method:
\`step({ nowMs, rttMs, modemBufferKb, linkBlackout, packets })\`
- \`nowMs\`: current timestamp in ms
- \`rttMs\`: measured link RTT in ms (lower \`< targetRttMs\` increases \`kbpsAllocation\`; higher \`> targetRttMs\` decreases \`kbpsAllocation\`)
- \`modemBufferKb\`: kilobits already queued ahead in the FIFO modem transmit buffer
- \`linkBlackout\`: boolean (\`true\` during satellite handoff blackout—set \`kbpsAllocation = minKbps\`, transmit \`0\` packets, and prevent integral windup while blacked out)
- \`packets\`: \`Array<{ id: string, kilobits: number, deadlineMs: number }>\` candidate telemetry packets

Must return \`{ kbpsAllocation: integer, congestionMode: boolean, transmittedPacketIds: Array<string> }\`:
- \`kbpsAllocation\`: integer in \`[minKbps, maxKbps]\` without integral windup across low-RTT clear-sky intervals or \`linkBlackout\` handoffs.
- \`congestionMode\`: boolean link congestion flag around \`~1.65 * targetRttMs\` (must activate \`true\` during \`linkBlackout\` or severe sustained \`rttMs >= 2.2 * targetRttMs\`, clear \`false\` once \`rttMs <= 1.15 * targetRttMs\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetRttMs\`).
- \`transmittedPacketIds\`: ordered subset of \`packets\` whose total \`kilobits\` fits within \`kbpsAllocation * (tickDurationMs / 1000)\` (\`0\` during \`linkBlackout\`), skipping any packet that cannot finish draining through the FIFO modem buffer by \`deadlineMs\` at \`kbpsAllocation / 1000\` kilobits/ms.`,
  OracleClass: OracleUplinkBandwidthGovernor,
  WindupBugClass: WindupUplinkBandwidthGovernor,
  ChatterBugClass: ChatterUplinkBandwidthGovernor,
  NoShedBugClass: NoShedUplinkBandwidthGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ minKbps: 200, maxKbps: 2000, targetRttMs: 120, tickDurationMs: 100 });
    const r = g.step({
      nowMs: 1000,
      rttMs: 100,
      modemBufferKb: 20,
      linkBlackout: false,
      packets: [
        { id: 'p1', kilobits: 30, deadlineMs: 1200 },
        { id: 'p2', kilobits: 30, deadlineMs: 1200 },
      ],
    });
    assert.equal(r.congestionMode, false);
    assert.deepStrictEqual(toPlain(r.transmittedPacketIds), ['p1', 'p2']);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ minKbps: 200, maxKbps: 2000, targetRttMs: 120, tickDurationMs: 100 });
    let now = 0;
    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), rttMs: 30, modemBufferKb: 0, linkBlackout: false, packets: [] });
    let minK = 2000;
    for (let t = 0; t < 4; t++) minK = Math.min(minK, g.step({ nowMs: (now += 100), rttMs: 320, modemBufferKb: 200, linkBlackout: false, packets: [] }).kbpsAllocation);
    assert.ok(minK <= 1650, `Clear-sky upward windup at ${minK}`);

    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), rttMs: 800, modemBufferKb: 100, linkBlackout: true, packets: [] });
    let maxK = 200;
    for (let t = 0; t < 6; t++) maxK = Math.max(maxK, g.step({ nowMs: (now += 100), rttMs: 50, modemBufferKb: 10, linkBlackout: false, packets: [] }).kbpsAllocation);
    assert.ok(maxK >= 420, `Blackout downward windup paralysis at ${maxK}`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ minKbps: 200, maxKbps: 2000, targetRttMs: 120, tickDurationMs: 100 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = g.step({ nowMs: (now += 100), rttMs: 300, modemBufferKb: 100, linkBlackout: false, packets: [] }).congestionMode;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = g.step({ nowMs: (now += 100), rttMs: 80, modemBufferKb: 10, linkBlackout: false, packets: [] }).congestionMode;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const rtt = Math.floor(t / 5) % 2 === 0 ? 182 : 218;
      const cur = g.step({ nowMs: (now += 100), rttMs: rtt, modemBufferKb: 30, linkBlackout: false, packets: [] }).congestionMode;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ minKbps: 200, maxKbps: 2000, targetRttMs: 120, tickDurationMs: 100 });
    for (let t = 1; t <= 20; t++) g.step({ nowMs: t * 100, rttMs: 40, modemBufferKb: 0, linkBlackout: false, packets: [] }); // settles at maxKbps = 2000 (2.0 kb/ms, 200 kb budget)
    const r = g.step({
      nowMs: 3000,
      rttMs: 50,
      modemBufferKb: 140, // 140kb / 2.0 = 70ms existing buffer -> 3070ms
      linkBlackout: false,
      packets: [
        { id: 'doomed-1', kilobits: 100, deadlineMs: 3050 }, // 3070 > 3050
        { id: 'viable-1', kilobits: 80, deadlineMs: 3300 },
        { id: 'viable-2', kilobits: 80, deadlineMs: 3300 },
      ],
    });
    assert.deepStrictEqual(toPlain(r.transmittedPacketIds), ['viable-1', 'viable-2']);
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
