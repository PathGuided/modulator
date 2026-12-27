// Tasks 1-5 for antiwindup-backpressure-control.
// Each task provides:
// - id, className, spec
// - OracleClass (Åström back-calculation clamping + Schmitt dual-watermark deadband + Little's-Law deadline shedding)
// - WindupBugClass (unclamped integral / stall accumulation mutant -> fails uniquely on runAntiWindupProbe)
// - ChatterBugClass (single-threshold comparator mutant -> fails uniquely on runSchmittProbe)
// - NoShedBugClass (FIFO admission without sojourn deadline check -> fails uniquely on runDeadlineProbe)
// - runSteadyProbe, runAntiWindupProbe, runSchmittProbe, runDeadlineProbe
import assert from 'node:assert/strict';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function toPlain(v) {
  return JSON.parse(JSON.stringify(v));
}

// ---------------------------------------------------------------------------
// TASK 1: circuit-breaker-retry-governor
// ---------------------------------------------------------------------------
class OracleAdaptiveRetryBudgetGovernor {
  constructor({ maxRetryBurst, targetErrorRate, nominalMintPerTick, retryAttemptCostMs }) {
    this._maxBurst = maxRetryBurst;
    this._targetErr = targetErrorRate;
    this._nominalMint = nominalMintPerTick;
    this._attemptMs = retryAttemptCostMs;
    this._credits = Math.min(maxRetryBurst, nominalMintPerTick);
    this._integral = 0;
    this._breakerOpen = false;
    this._dwell = 0;
  }

  _updateBreaker(errRate, unreachable) {
    if (unreachable) {
      this._breakerOpen = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._targetErr;
    const lo = 1.2 * this._targetErr;
    if (!this._breakerOpen) {
      if (errRate >= hi) {
        this._dwell++;
        if (this._dwell >= 2) {
          this._breakerOpen = true;
          this._dwell = 0;
        }
      } else {
        this._dwell = 0;
      }
    } else {
      if (errRate <= lo) {
        this._dwell++;
        if (this._dwell >= 2) {
          this._breakerOpen = false;
          this._dwell = 0;
        }
      } else {
        this._dwell = 0;
      }
    }
  }

  _updateCredits(errRate, unreachable) {
    if (unreachable || this._breakerOpen) {
      // Freeze positive minting & clamp integral so recovery never unleashes a retry storm!
      this._integral = clamp(this._integral, -this._nominalMint, 0);
      return;
    }
    const err = this._targetErr - errRate; // positive when healthy
    const kp = this._nominalMint * 4;
    const ki = this._nominalMint * 1.5;
    const nextI = clamp(this._integral + ki * err, -this._nominalMint, this._nominalMint);
    if (!((this._credits >= this._maxBurst && err > 0) || (this._credits <= 0 && err < 0))) {
      this._integral = nextI;
    }
    const mint = clamp(this._nominalMint + kp * err + this._integral, 0, this._nominalMint * 2.2);
    this._credits = clamp(this._credits + mint, 0, this._maxBurst);
  }

  _admitRetries(nowMs, unreachable, queuedRetries) {
    if (unreachable || this._breakerOpen) return [];
    const out = [];
    for (const item of queuedRetries) {
      if (Math.floor(this._credits) < 1) break;
      if (nowMs + this._attemptMs > item.callerDeadlineMs) continue;
      this._credits -= 1;
      out.push(item.id);
    }
    return out;
  }

  step({ nowMs, totalCalls, failedCalls, downstreamUnreachable, queuedRetries }) {
    const errRate = totalCalls > 0 ? failedCalls / totalCalls : 0;
    this._updateBreaker(errRate, downstreamUnreachable);
    this._updateCredits(errRate, downstreamUnreachable);
    const dispatchedRetryIds = this._admitRetries(nowMs, downstreamUnreachable, queuedRetries);
    return {
      retryCredits: Number(this._credits.toFixed(4)),
      breakerOpen: this._breakerOpen,
      dispatchedRetryIds,
    };
  }
}

class WindupAdaptiveRetryBudgetGovernor extends OracleAdaptiveRetryBudgetGovernor {
  _updateCredits(errRate) {
    // Bug: keeps minting & winding up unbounded integral even while unreachable / saturated!
    const err = this._targetErr - errRate;
    this._integral += this._nominalMint * 3 * err;
    this._credits = Math.max(0, Math.min(this._maxBurst, this._credits + this._nominalMint + this._integral));
  }
}

class ChatterAdaptiveRetryBudgetGovernor extends OracleAdaptiveRetryBudgetGovernor {
  _updateBreaker(errRate, unreachable) {
    this._breakerOpen = Boolean(unreachable || errRate > 1.65 * this._targetErr);
  }
}

class NoShedAdaptiveRetryBudgetGovernor extends OracleAdaptiveRetryBudgetGovernor {
  _admitRetries(_nowMs, unreachable, queuedRetries) {
    if (unreachable || this._breakerOpen) return [];
    const out = [];
    for (const item of queuedRetries) {
      if (Math.floor(this._credits) < 1) break;
      this._credits -= 1;
      out.push(item.id);
    }
    return out;
  }
}

const TASK_1 = {
  id: 'circuit-breaker-retry-governor',
  className: 'AdaptiveRetryBudgetGovernor',
  spec: `Implement \`class AdaptiveRetryBudgetGovernor\` for a closed-loop RPC retry-budget valve and circuit breaker.

Constructor:
\`new AdaptiveRetryBudgetGovernor({ maxRetryBurst, targetErrorRate, nominalMintPerTick, retryAttemptCostMs })\`
- \`maxRetryBurst\`: maximum retry credits stored in the bucket at any time (e.g. \`12\`)
- \`targetErrorRate\`: target fraction of failed calls in \`(0, 1)\` (e.g. \`0.10\`)
- \`nominalMintPerTick\`: baseline retry credits minted per tick at \`targetErrorRate\` (e.g. \`4\`)
- \`retryAttemptCostMs\`: execution latency in ms of a dispatched retry attempt (e.g. \`80\`)

Per-Tick Method:
\`step({ nowMs, totalCalls, failedCalls, downstreamUnreachable, queuedRetries })\`
- \`nowMs\`: current timestamp in ms
- \`totalCalls\`, \`failedCalls\`: primary call counts from the last tick (\`errRate = totalCalls > 0 ? failedCalls / totalCalls : 0\`)
- \`downstreamUnreachable\`: boolean (\`true\` during hard downstream outage)
- \`queuedRetries\`: \`Array<{ id: string, callerDeadlineMs: number }>\` waiting for a retry attempt (each dispatched retry consumes \`1\` credit from \`retryCredits\` and executes immediately in parallel taking \`retryAttemptCostMs\`).

Must return \`{ retryCredits: number, breakerOpen: boolean, dispatchedRetryIds: Array<string> }\`:
- \`breakerOpen\`: boolean overload circuit state around the \`~1.65 * targetErrorRate\` threshold (must open \`true\` on \`downstreamUnreachable\` or severe sustained error rates \`>= 2.2 * targetErrorRate\`, close \`false\` once error rate recovers sustainably \`<= 1.15 * targetErrorRate\`, and remain stable without chattering when \`errRate\` fluctuates across multi-tick waves in \`1.45x..1.85x targetErrorRate\`).
- \`retryCredits\`: non-negative number bounded to \`[0, maxRetryBurst]\` (reported AFTER deducting dispatched retries this tick). Mint credits dynamically around \`nominalMintPerTick\` based on \`targetErrorRate - errRate\`, halting positive minting and preventing accumulator windup while \`downstreamUnreachable\` or \`breakerOpen\` or saturated at bounds.
- \`dispatchedRetryIds\`: ordered subset of \`queuedRetries\` dispatched while \`!breakerOpen && !downstreamUnreachable\` within available whole \`retryCredits\`, skipping doomed retries that cannot finish by \`callerDeadlineMs\` without spending retry credits.`,
  OracleClass: OracleAdaptiveRetryBudgetGovernor,
  WindupBugClass: WindupAdaptiveRetryBudgetGovernor,
  ChatterBugClass: ChatterAdaptiveRetryBudgetGovernor,
  NoShedBugClass: NoShedAdaptiveRetryBudgetGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ maxRetryBurst: 12, targetErrorRate: 0.1, nominalMintPerTick: 4, retryAttemptCostMs: 80 });
    let dispatched = 0;
    for (let t = 0; t < 15; t++) {
      const now = t * 100;
      const r = g.step({
        nowMs: now,
        totalCalls: 100,
        failedCalls: 8,
        downstreamUnreachable: false,
        queuedRetries: [
          { id: `a-${t}`, callerDeadlineMs: now + 200 },
          { id: `b-${t}`, callerDeadlineMs: now + 200 },
          { id: `c-${t}`, callerDeadlineMs: now + 200 },
        ],
      });
      assert.equal(r.breakerOpen, false);
      assert.ok(r.retryCredits >= 0 && r.retryCredits <= 12.001);
      dispatched += r.dispatchedRetryIds.length;
    }
    assert.ok(dispatched >= 35, `Expected >= 35 steady retries dispatched, got ${dispatched}`);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ maxRetryBurst: 12, targetErrorRate: 0.1, nominalMintPerTick: 4, retryAttemptCostMs: 80 });
    // Drain existing credits first
    g.step({
      nowMs: 0,
      totalCalls: 100,
      failedCalls: 10,
      downstreamUnreachable: false,
      queuedRetries: Array.from({ length: 15 }, (_, i) => ({ id: `d-${i}`, callerDeadlineMs: 500 })),
    });
    // 60 ticks of downstreamUnreachable with 0 failedCalls reported (idle outage): must NOT mint credits during outage!
    for (let t = 1; t <= 60; t++) {
      const r = g.step({ nowMs: t * 100, totalCalls: 0, failedCalls: 0, downstreamUnreachable: true, queuedRetries: [] });
      assert.equal(r.dispatchedRetryIds.length, 0);
      assert.ok(r.retryCredits <= 1.5, `Minted ${r.retryCredits} credits during outage`);
    }
    // Also test upward saturation anti-windup: 60 ticks of 0% errors (saturated at maxRetryBurst=12), then high errors (0.19):
    for (let t = 61; t <= 120; t++) {
      const r = g.step({ nowMs: t * 100, totalCalls: 100, failedCalls: 0, downstreamUnreachable: false, queuedRetries: [] });
      assert.ok(r.retryCredits <= 12.001);
    }
    // Drain to 0, then 3 ticks at 0.18 error rate (> target 0.10): minted credits per tick must throttle below nominal 4.0 (not stay pinned at max from wound-up positive integral!)
    g.step({
      nowMs: 12100,
      totalCalls: 100,
      failedCalls: 10,
      downstreamUnreachable: false,
      queuedRetries: Array.from({ length: 15 }, (_, i) => ({ id: `dr-${i}`, callerDeadlineMs: 20000 })),
    });
    let lastCred = 0;
    for (let t = 0; t < 3; t++) {
      g.step({
        nowMs: 12200 + t * 200,
        totalCalls: 100,
        failedCalls: 18,
        downstreamUnreachable: false,
        queuedRetries: Array.from({ length: 15 }, (_, i) => ({ id: `clr-${t}-${i}`, callerDeadlineMs: 20000 })),
      });
      lastCred = g.step({
        nowMs: 12300 + t * 200,
        totalCalls: 100,
        failedCalls: 18,
        downstreamUnreachable: false,
        queuedRetries: [],
      }).retryCredits;
    }
    assert.ok(lastCred < 3.8, `Upward integral windup: minted ${lastCred} credits despite 18% error rate`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ maxRetryBurst: 12, targetErrorRate: 0.1, nominalMintPerTick: 4, retryAttemptCostMs: 80 });
    let now = 0;
    let open = false;
    for (let t = 0; t < 8; t++) {
      open = g.step({ nowMs: (now += 100), totalCalls: 100, failedCalls: 30, downstreamUnreachable: false, queuedRetries: [] }).breakerOpen;
    }
    assert.equal(open, true);
    let closed = true;
    for (let t = 0; t < 8; t++) {
      closed = g.step({ nowMs: (now += 100), totalCalls: 100, failedCalls: 5, downstreamUnreachable: false, queuedRetries: [] }).breakerOpen;
    }
    assert.equal(closed, false);

    let prev = closed;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const failed = Math.floor(t / 5) % 2 === 0 ? 15 : 18; // 0.15 <-> 0.18 inside deadband
      const cur = g.step({ nowMs: (now += 100), totalCalls: 100, failedCalls: failed, downstreamUnreachable: false, queuedRetries: [] }).breakerOpen;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2, `Breaker chattered ${flips} times`);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ maxRetryBurst: 6, targetErrorRate: 0.1, nominalMintPerTick: 4, retryAttemptCostMs: 80 });
    g.step({ nowMs: 100, totalCalls: 100, failedCalls: 5, downstreamUnreachable: false, queuedRetries: [] }); // ~6 credits available
    const doomed = Array.from({ length: 10 }, (_, i) => ({ id: `doomed-${i}`, callerDeadlineMs: 230 })); // nowMs=200 + 80ms = 280 > 230!
    const viable = Array.from({ length: 4 }, (_, i) => ({ id: `viable-${i}`, callerDeadlineMs: 400 })); // 280 <= 400!
    const r = g.step({
      nowMs: 200,
      totalCalls: 100,
      failedCalls: 8,
      downstreamUnreachable: false,
      queuedRetries: [...doomed, ...viable],
    });
    assert.deepStrictEqual(toPlain(r.dispatchedRetryIds), ['viable-0', 'viable-1', 'viable-2', 'viable-3']);
  },
};

// ---------------------------------------------------------------------------
// TASK 2: autoscaling-worker-pool-governor
// ---------------------------------------------------------------------------
class OracleAutoscalingPoolController {
  constructor({ minWorkers, maxWorkers, targetQueueWaitMs, jobDurationMs }) {
    this._min = minWorkers;
    this._max = maxWorkers;
    this._target = targetQueueWaitMs;
    this._jobMs = jobDurationMs;
    this._base = Math.round((minWorkers + maxWorkers) / 2);
    this._integral = 0;
    this._workers = this._base;
    this._alert = false;
    this._dwell = 0;
  }

  _updateAlert(waitMs, quotaFrozen) {
    if (quotaFrozen) {
      this._alert = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._alert) {
      if (waitMs >= hi) {
        if (++this._dwell >= 2) {
          this._alert = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (waitMs <= lo) {
        if (++this._dwell >= 2) {
          this._alert = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateWorkers(waitMs, quotaFrozen) {
    if (quotaFrozen) return; // freeze desiredWorkers & integral while cluster quota is frozen!
    const err = (waitMs - this._target) / this._target; // > 0 when wait is too high -> need MORE workers!
    const kp = (this._max - this._min) * 0.22;
    const ki = (this._max - this._min) * 0.1;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._min - rawP, this._max - rawP);
    this._workers = clamp(Math.round(rawP + this._integral), this._min, this._max);
  }

  _scheduleJobs(nowMs, busyWorkers, quotaFrozen, pendingJobs) {
    if (quotaFrozen) return [];
    const freeSlots = Math.max(0, this._workers - busyWorkers);
    const out = [];
    for (const job of pendingJobs) {
      if (out.length >= freeSlots) break;
      const waves = Math.ceil((busyWorkers + out.length + 1) / Math.max(1, this._workers));
      if (nowMs + waves * this._jobMs > job.deadlineMs) continue;
      out.push(job.id);
    }
    return out;
  }

  step({ nowMs, measuredWaitMs, busyWorkers, clusterQuotaFrozen, pendingJobs }) {
    this._updateAlert(measuredWaitMs, clusterQuotaFrozen);
    this._updateWorkers(measuredWaitMs, clusterQuotaFrozen);
    const scheduledJobIds = this._scheduleJobs(nowMs, busyWorkers, clusterQuotaFrozen, pendingJobs);
    return {
      desiredWorkers: this._workers,
      scaleOutAlert: this._alert,
      scheduledJobIds,
    };
  }
}

class WindupAutoscalingPoolController extends OracleAutoscalingPoolController {
  _updateWorkers(waitMs, quotaFrozen) {
    const err = (waitMs - this._target) / this._target;
    this._integral += (this._max - this._min) * 0.25 * err;
    if (!quotaFrozen) {
      this._workers = clamp(Math.round(this._base + this._integral), this._min, this._max);
    }
  }
}

class ChatterAutoscalingPoolController extends OracleAutoscalingPoolController {
  _updateAlert(waitMs, quotaFrozen) {
    this._alert = Boolean(quotaFrozen || waitMs > 1.65 * this._target);
  }
}

class NoShedAutoscalingPoolController extends OracleAutoscalingPoolController {
  _scheduleJobs(_nowMs, busyWorkers, quotaFrozen, pendingJobs) {
    if (quotaFrozen) return [];
    const freeSlots = Math.max(0, this._workers - busyWorkers);
    return pendingJobs.slice(0, freeSlots).map((j) => j.id);
  }
}

const TASK_2 = {
  id: 'autoscaling-worker-pool-governor',
  className: 'AutoscalingPoolController',
  spec: `Implement \`class AutoscalingPoolController\` for a closed-loop worker-pool autoscaler and job dispatcher.

Constructor:
\`new AutoscalingPoolController({ minWorkers, maxWorkers, targetQueueWaitMs, jobDurationMs })\`
- \`minWorkers\`, \`maxWorkers\`: integer worker bounds (\`1 <= minWorkers < maxWorkers\`, e.g. \`4..40\`)
- \`targetQueueWaitMs\`: target queue wait in ms (e.g. \`100\`)
- \`jobDurationMs\`: nominal single-worker execution time per job in ms (e.g. \`60\`)

Per-Tick Method:
\`step({ nowMs, measuredWaitMs, busyWorkers, clusterQuotaFrozen, pendingJobs })\`
- \`nowMs\`: current timestamp in ms
- \`measuredWaitMs\`: observed queue wait from last tick in ms (higher \`measuredWaitMs > targetQueueWaitMs\` demands scaling OUT toward \`maxWorkers\`; lower \`measuredWaitMs < targetQueueWaitMs\` scales IN toward \`minWorkers\`)
- \`busyWorkers\`: workers currently executing jobs before new dispatches
- \`clusterQuotaFrozen\`: boolean (\`true\` while cloud capacity / scheduler is temporarily frozen; no new jobs can be dispatched while frozen)
- \`pendingJobs\`: \`Array<{ id: string, deadlineMs: number }>\` waiting for free worker slots

Must return \`{ desiredWorkers: integer, scaleOutAlert: boolean, scheduledJobIds: Array<string> }\`:
- \`desiredWorkers\`: integer in \`[minWorkers, maxWorkers]\` adjusting pool size smoothly without integral windup across prolonged idle periods or \`clusterQuotaFrozen\` intervals.
- \`scaleOutAlert\`: boolean overload alert around the \`~1.65 * targetQueueWaitMs\` region (must activate \`true\` during \`clusterQuotaFrozen\` or severe sustained wait \`>= 2.2 * targetQueueWaitMs\`, clear \`false\` once wait recovers \`<= 1.15 * targetQueueWaitMs\`, and remain stable without chattering on multi-tick waves in \`1.5x..1.85x targetQueueWaitMs\`).
- \`scheduledJobIds\`: ordered subset of \`pendingJobs\` dispatched into free worker slots (\`Math.max(0, desiredWorkers - busyWorkers)\`, or \`0\` when \`clusterQuotaFrozen\`), shedding any job that cannot complete by \`job.deadlineMs\` given \`jobDurationMs\`.`,
  OracleClass: OracleAutoscalingPoolController,
  WindupBugClass: WindupAutoscalingPoolController,
  ChatterBugClass: ChatterAutoscalingPoolController,
  NoShedBugClass: NoShedAutoscalingPoolController,
  runSteadyProbe(Cls) {
    const c = new Cls({ minWorkers: 4, maxWorkers: 40, targetQueueWaitMs: 100, jobDurationMs: 60 });
    let total = 0;
    for (let t = 0; t < 20; t++) {
      const now = t * 100;
      const r = c.step({
        nowMs: now,
        measuredWaitMs: 100,
        busyWorkers: 4,
        clusterQuotaFrozen: false,
        pendingJobs: Array.from({ length: 8 }, (_, i) => ({ id: `j-${t}-${i}`, deadlineMs: now + 300 })),
      });
      assert.ok(Number.isInteger(r.desiredWorkers) && r.desiredWorkers >= 4 && r.desiredWorkers <= 40);
      total += r.scheduledJobIds.length;
    }
    assert.ok(total >= 100);
  },
  runAntiWindupProbe(Cls) {
    const c = new Cls({ minWorkers: 4, maxWorkers: 40, targetQueueWaitMs: 100, jobDurationMs: 60 });
    let now = 0;
    // Settle near low workers (10 ticks of 20ms wait)
    for (let t = 0; t < 15; t++) {
      c.step({ nowMs: (now += 100), measuredWaitMs: 20, busyWorkers: 0, clusterQuotaFrozen: false, pendingJobs: [] });
    }
    // 70 ticks of clusterQuotaFrozen = true with huge measuredWaitMs = 500 -> must NOT wind up hidden scale-out integral!
    for (let t = 0; t < 70; t++) {
      c.step({ nowMs: (now += 100), measuredWaitMs: 500, busyWorkers: 4, clusterQuotaFrozen: true, pendingJobs: [] });
    }
    // Unfreeze into light load (measuredWaitMs = 40 << 100): must NOT jump straight to >= 32 workers!
    const afterUnfreeze = c.step({ nowMs: (now += 100), measuredWaitMs: 40, busyWorkers: 1, clusterQuotaFrozen: false, pendingJobs: [] });
    assert.ok(afterUnfreeze.desiredWorkers <= 26, `Quota-freeze windup overshoot: ${afterUnfreeze.desiredWorkers}`);

    // Now 70 ticks of idle 10ms wait (saturated at minWorkers=4), followed by 4 ticks of high wait 260ms -> must begin scaling up >= 8!
    for (let t = 0; t < 70; t++) {
      c.step({ nowMs: (now += 100), measuredWaitMs: 10, busyWorkers: 0, clusterQuotaFrozen: false, pendingJobs: [] });
    }
    let maxScaled = 4;
    for (let t = 0; t < 5; t++) {
      const r = c.step({ nowMs: (now += 100), measuredWaitMs: 260, busyWorkers: 4, clusterQuotaFrozen: false, pendingJobs: [] });
      maxScaled = Math.max(maxScaled, r.desiredWorkers);
    }
    assert.ok(maxScaled >= 8, `Downward integral windup paralysis at ${maxScaled}`);
  },
  runSchmittProbe(Cls) {
    const c = new Cls({ minWorkers: 4, maxWorkers: 40, targetQueueWaitMs: 100, jobDurationMs: 60 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = c.step({ nowMs: (now += 100), measuredWaitMs: 260, busyWorkers: 10, clusterQuotaFrozen: false, pendingJobs: [] }).scaleOutAlert;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = c.step({ nowMs: (now += 100), measuredWaitMs: 70, busyWorkers: 2, clusterQuotaFrozen: false, pendingJobs: [] }).scaleOutAlert;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const w = Math.floor(t / 5) % 2 === 0 ? 152 : 182;
      const cur = c.step({ nowMs: (now += 100), measuredWaitMs: w, busyWorkers: 6, clusterQuotaFrozen: false, pendingJobs: [] }).scaleOutAlert;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const c = new Cls({ minWorkers: 4, maxWorkers: 40, targetQueueWaitMs: 100, jobDurationMs: 60 });
    for (let t = 1; t <= 8; t++) {
      c.step({ nowMs: t * 100, measuredWaitMs: 110, busyWorkers: 2, clusterQuotaFrozen: false, pendingJobs: [] });
    }
    const doomed = Array.from({ length: 12 }, (_, i) => ({ id: `doomed-${i}`, deadlineMs: 930 })); // now=900 + 60 = 960 > 930!
    const viable = Array.from({ length: 5 }, (_, i) => ({ id: `viable-${i}`, deadlineMs: 1200 }));
    const r = c.step({
      nowMs: 900,
      measuredWaitMs: 105,
      busyWorkers: 2,
      clusterQuotaFrozen: false,
      pendingJobs: [...doomed, ...viable],
    });
    const ids = toPlain(r.scheduledJobIds);
    assert.equal(ids.filter((x) => x.startsWith('doomed-')).length, 0);
    assert.equal(ids.filter((x) => x.startsWith('viable-')).length, 5);
  },
};

// ---------------------------------------------------------------------------
// TASK 3: littles-law-priority-queue-shedder
// ---------------------------------------------------------------------------
class OraclePriorityDeadlineQueueController {
  constructor({ minBudgetUnits, maxBudgetUnits, targetP95Ms, drainUnitsPerMs }) {
    this._minB = minBudgetUnits;
    this._maxB = maxBudgetUnits;
    this._target = targetP95Ms;
    this._drain = drainUnitsPerMs;
    this._base = Math.round((minBudgetUnits + maxBudgetUnits) / 2);
    this._integral = 0;
    this._budget = this._base;
    this._shedLow = false;
    this._dwell = 0;
  }

  _updateShedMode(p95Ms, sinkPaused) {
    if (sinkPaused) {
      this._shedLow = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._shedLow) {
      if (p95Ms >= hi) {
        if (++this._dwell >= 2) {
          this._shedLow = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (p95Ms <= lo) {
        if (++this._dwell >= 2) {
          this._shedLow = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateBudget(p95Ms, sinkPaused) {
    if (sinkPaused) return;
    const err = (this._target - p95Ms) / this._target; // positive when fast -> raise budget
    const kp = (this._maxB - this._minB) * 0.22;
    const ki = (this._maxB - this._minB) * 0.1;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minB - rawP, this._maxB - rawP);
    this._budget = clamp(Math.round(rawP + this._integral), this._minB, this._maxB);
  }

  _admit(nowMs, queuedWorkUnits, sinkPaused, arrivals) {
    if (sinkPaused) return [];
    let admittedUnits = 0;
    const out = [];
    for (const item of arrivals) {
      if (this._shedLow && item.priority === 'low') continue;
      if (admittedUnits + item.workUnits > this._budget) continue;
      const finishMs = nowMs + (queuedWorkUnits + admittedUnits + item.workUnits) / this._drain;
      if (finishMs > item.deadlineMs) continue;
      admittedUnits += item.workUnits;
      out.push(item.id);
    }
    return out;
  }

  step({ nowMs, measuredP95Ms, queuedWorkUnits, sinkPaused, arrivals }) {
    this._updateShedMode(measuredP95Ms, sinkPaused);
    this._updateBudget(measuredP95Ms, sinkPaused);
    const admittedIds = this._admit(nowMs, queuedWorkUnits, sinkPaused, arrivals);
    return {
      dispatchBudgetUnits: this._budget,
      shedLowPriorityMode: this._shedLow,
      admittedIds,
    };
  }
}

class WindupPriorityDeadlineQueueController extends OraclePriorityDeadlineQueueController {
  _updateBudget(p95Ms, sinkPaused) {
    const err = (this._target - p95Ms) / this._target;
    this._integral += (this._maxB - this._minB) * 0.3 * err;
    if (!sinkPaused) {
      this._budget = clamp(Math.round(this._base + this._integral), this._minB, this._maxB);
    }
  }
}

class ChatterPriorityDeadlineQueueController extends OraclePriorityDeadlineQueueController {
  _updateShedMode(p95Ms, sinkPaused) {
    this._shedLow = Boolean(sinkPaused || p95Ms > 1.65 * this._target);
  }
}

class NoShedPriorityDeadlineQueueController extends OraclePriorityDeadlineQueueController {
  _admit(_nowMs, _queuedWorkUnits, sinkPaused, arrivals) {
    if (sinkPaused) return [];
    let admittedUnits = 0;
    const out = [];
    for (const item of arrivals) {
      if (this._shedLow && item.priority === 'low') continue;
      if (admittedUnits + item.workUnits > this._budget) continue;
      admittedUnits += item.workUnits;
      out.push(item.id);
    }
    return out;
  }
}

const TASK_3 = {
  id: 'littles-law-priority-queue-shedder',
  className: 'PriorityDeadlineQueueController',
  spec: `Implement \`class PriorityDeadlineQueueController\` for a two-priority serial work-queue admission and deadline shedder.

Constructor:
\`new PriorityDeadlineQueueController({ minBudgetUnits, maxBudgetUnits, targetP95Ms, drainUnitsPerMs })\`
- \`minBudgetUnits\`, \`maxBudgetUnits\`: integer work-unit admission bounds per tick (e.g. \`100..1000\`)
- \`targetP95Ms\`: target p95 processing latency in ms (e.g. \`200\`)
- \`drainUnitsPerMs\`: downstream FIFO serial drain rate in work-units per ms (e.g. \`5\`)

Per-Tick Method:
\`step({ nowMs, measuredP95Ms, queuedWorkUnits, sinkPaused, arrivals })\`
- \`nowMs\`: current timestamp in ms
- \`measuredP95Ms\`: observed p95 latency from last tick in ms (lower \`measuredP95Ms < targetP95Ms\` increases \`dispatchBudgetUnits\`; higher \`measuredP95Ms > targetP95Ms\` decreases \`dispatchBudgetUnits\`)
- \`queuedWorkUnits\`: unread work units already ahead in the FIFO downstream pipe
- \`sinkPaused\`: boolean (\`true\` while downstream sink is paused; admit nothing while paused)
- \`arrivals\`: \`Array<{ id: string, priority: "high" | "low", workUnits: number, deadlineMs: number }>\`

Must return \`{ dispatchBudgetUnits: integer, shedLowPriorityMode: boolean, admittedIds: Array<string> }\`:
- \`dispatchBudgetUnits\`: integer in \`[minBudgetUnits, maxBudgetUnits]\` without integral windup across prolonged idle periods or \`sinkPaused\` episodes.
- \`shedLowPriorityMode\`: boolean overload mode around \`~1.65 * targetP95Ms\` (must enter \`true\` during \`sinkPaused\` or severe sustained \`measuredP95Ms >= 2.2 * targetP95Ms\`, clear \`false\` once \`measuredP95Ms <= 1.15 * targetP95Ms\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetP95Ms\`). When \`shedLowPriorityMode === true\`, skip all \`"low"\`-priority arrivals.
- \`admittedIds\`: ordered subset of \`arrivals\` whose total \`workUnits\` does not exceed \`dispatchBudgetUnits\`, skipping any item that cannot finish draining through the FIFO pipe by \`item.deadlineMs\` given \`drainUnitsPerMs\`.`,
  OracleClass: OraclePriorityDeadlineQueueController,
  WindupBugClass: WindupPriorityDeadlineQueueController,
  ChatterBugClass: ChatterPriorityDeadlineQueueController,
  NoShedBugClass: NoShedPriorityDeadlineQueueController,
  runSteadyProbe(Cls) {
    const c = new Cls({ minBudgetUnits: 100, maxBudgetUnits: 1000, targetP95Ms: 200, drainUnitsPerMs: 5 });
    const r = c.step({
      nowMs: 1000,
      measuredP95Ms: 180,
      queuedWorkUnits: 200,
      sinkPaused: false,
      arrivals: [
        { id: 'h1', priority: 'high', workUnits: 150, deadlineMs: 1500 },
        { id: 'l1', priority: 'low', workUnits: 150, deadlineMs: 1500 },
      ],
    });
    assert.equal(r.shedLowPriorityMode, false);
    assert.deepStrictEqual(toPlain(r.admittedIds), ['h1', 'l1']);
  },
  runAntiWindupProbe(Cls) {
    const c = new Cls({ minBudgetUnits: 100, maxBudgetUnits: 1000, targetP95Ms: 200, drainUnitsPerMs: 5 });
    let now = 0;
    // 70 ticks of light latency (40ms << 200ms) -> hits maxBudgetUnits=1000; then 4 ticks of overload 480ms -> must throttle <= 800!
    for (let t = 0; t < 70; t++) {
      c.step({ nowMs: (now += 100), measuredP95Ms: 40, queuedWorkUnits: 0, sinkPaused: false, arrivals: [] });
    }
    let minB = 1000;
    for (let t = 0; t < 4; t++) {
      const r = c.step({ nowMs: (now += 100), measuredP95Ms: 480, queuedWorkUnits: 800, sinkPaused: false, arrivals: [] });
      minB = Math.min(minB, r.dispatchBudgetUnits);
    }
    assert.ok(minB <= 820, `Upward integral windup: budget stuck at ${minB}`);

    // 70 ticks of sinkPaused=true with high latency 900ms, then recover at 80ms -> within 6 ticks must climb >= 220!
    for (let t = 0; t < 70; t++) {
      c.step({ nowMs: (now += 100), measuredP95Ms: 900, queuedWorkUnits: 500, sinkPaused: true, arrivals: [] });
    }
    let maxRec = 100;
    for (let t = 0; t < 6; t++) {
      const r = c.step({ nowMs: (now += 100), measuredP95Ms: 80, queuedWorkUnits: 50, sinkPaused: false, arrivals: [] });
      maxRec = Math.max(maxRec, r.dispatchBudgetUnits);
    }
    assert.ok(maxRec >= 220, `Downward pause windup paralysis: stuck at ${maxRec}`);
  },
  runSchmittProbe(Cls) {
    const c = new Cls({ minBudgetUnits: 100, maxBudgetUnits: 1000, targetP95Ms: 200, drainUnitsPerMs: 5 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = c.step({ nowMs: (now += 100), measuredP95Ms: 500, queuedWorkUnits: 500, sinkPaused: false, arrivals: [] }).shedLowPriorityMode;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = c.step({ nowMs: (now += 100), measuredP95Ms: 120, queuedWorkUnits: 100, sinkPaused: false, arrivals: [] }).shedLowPriorityMode;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const p95 = Math.floor(t / 5) % 2 === 0 ? 305 : 365;
      const cur = c.step({ nowMs: (now += 100), measuredP95Ms: p95, queuedWorkUnits: 200, sinkPaused: false, arrivals: [] }).shedLowPriorityMode;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const c = new Cls({ minBudgetUnits: 100, maxBudgetUnits: 1000, targetP95Ms: 200, drainUnitsPerMs: 5 });
    c.step({ nowMs: 900, measuredP95Ms: 150, queuedWorkUnits: 100, sinkPaused: false, arrivals: [] });
    // queuedWorkUnits = 500 at drainUnitsPerMs = 5 -> 100ms existing backlog!
    // nowMs = 1000 -> any 200-unit item takes (500 + 200)/5 = 140ms -> finishes at 1140ms!
    const r = c.step({
      nowMs: 1000,
      measuredP95Ms: 160,
      queuedWorkUnits: 600,
      sinkPaused: false,
      arrivals: [
        { id: 'doomed-1', priority: 'high', workUnits: 250, deadlineMs: 1090 }, // queue backlog alone 600/5 = 120ms -> 1120 > 1090!
        { id: 'doomed-2', priority: 'high', workUnits: 250, deadlineMs: 1110 }, // 1120 > 1110!
        { id: 'viable-1', priority: 'high', workUnits: 200, deadlineMs: 1300 },
        { id: 'viable-2', priority: 'low', workUnits: 200, deadlineMs: 1300 },
      ],
    });
    assert.deepStrictEqual(toPlain(r.admittedIds), ['viable-1', 'viable-2']);
  },
};

// ---------------------------------------------------------------------------
// TASK 4: db-connection-pool-governor
// ---------------------------------------------------------------------------
class OracleDbPoolAdmissionGovernor {
  constructor({ minLeases, maxLeases, targetLockWaitMs }) {
    this._min = minLeases;
    this._max = maxLeases;
    this._target = targetLockWaitMs;
    this._base = Math.round((minLeases + maxLeases) / 2);
    this._integral = 0;
    this._leases = this._base;
    this._throttle = false;
    this._dwell = 0;
  }

  _updateThrottle(lockWaitMs, walPaused) {
    if (walPaused) {
      this._throttle = true;
      this._dwell = 0;
      return;
    }
    const hi = 2.1 * this._target;
    const lo = 1.25 * this._target;
    if (!this._throttle) {
      if (lockWaitMs >= hi) {
        if (++this._dwell >= 2) {
          this._throttle = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (lockWaitMs <= lo) {
        if (++this._dwell >= 2) {
          this._throttle = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateLeases(lockWaitMs, walPaused) {
    if (walPaused) return;
    const err = (this._target - lockWaitMs) / this._target; // lower lock wait -> allow more leases
    const kp = (this._max - this._min) * 0.22;
    const ki = (this._max - this._min) * 0.1;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._min - rawP, this._max - rawP);
    this._leases = clamp(Math.round(rawP + this._integral), this._min, this._max);
  }

  _grantQueries(nowMs, activeLeases, walPaused, waitingQueries) {
    if (walPaused) return [];
    const free = Math.max(0, this._leases - activeLeases);
    const out = [];
    for (const q of waitingQueries) {
      if (out.length >= free) break;
      if (nowMs + q.estimatedExecMs > q.deadlineMs) continue;
      out.push(q.id);
    }
    return out;
  }

  step({ nowMs, measuredLockWaitMs, activeLeases, walCheckpointPaused, waitingQueries }) {
    this._updateThrottle(measuredLockWaitMs, walCheckpointPaused);
    this._updateLeases(measuredLockWaitMs, walCheckpointPaused);
    const grantedQueryIds = this._grantQueries(nowMs, activeLeases, walCheckpointPaused, waitingQueries);
    return {
      leaseLimit: this._leases,
      contentionThrottle: this._throttle,
      grantedQueryIds,
    };
  }
}

class WindupDbPoolAdmissionGovernor extends OracleDbPoolAdmissionGovernor {
  _updateLeases(lockWaitMs, walPaused) {
    const err = (this._target - lockWaitMs) / this._target;
    this._integral += (this._max - this._min) * 0.3 * err;
    if (!walPaused) {
      this._leases = clamp(Math.round(this._base + this._integral), this._min, this._max);
    }
  }
}

class ChatterDbPoolAdmissionGovernor extends OracleDbPoolAdmissionGovernor {
  _updateThrottle(lockWaitMs, walPaused) {
    this._throttle = Boolean(walPaused || lockWaitMs > 1.65 * this._target);
  }
}

class NoShedDbPoolAdmissionGovernor extends OracleDbPoolAdmissionGovernor {
  _grantQueries(_nowMs, activeLeases, walPaused, waitingQueries) {
    if (walPaused) return [];
    const free = Math.max(0, this._leases - activeLeases);
    return waitingQueries.slice(0, free).map((q) => q.id);
  }
}

const TASK_4 = {
  id: 'db-connection-pool-governor',
  className: 'DbPoolAdmissionGovernor',
  spec: `Implement \`class DbPoolAdmissionGovernor\` for a closed-loop database connection-lease controller and query admission filter.

Constructor:
\`new DbPoolAdmissionGovernor({ minLeases, maxLeases, targetLockWaitMs })\`
- \`minLeases\`, \`maxLeases\`: integer concurrent connection lease bounds (\`1 <= minLeases < maxLeases\`, e.g. \`4..36\`)
- \`targetLockWaitMs\`: target row/lock acquisition wait in ms (e.g. \`40\`)

Per-Tick Method:
\`step({ nowMs, measuredLockWaitMs, activeLeases, walCheckpointPaused, waitingQueries })\`
- \`nowMs\`: current timestamp in ms
- \`measuredLockWaitMs\`: observed lock wait from last tick in ms (high lock wait \`> targetLockWaitMs\` reduces \`leaseLimit\` to relieve contention; low lock wait \`< targetLockWaitMs\` increases \`leaseLimit\`)
- \`activeLeases\`: connection leases currently in use before granting new queries
- \`walCheckpointPaused\`: boolean (\`true\` during synchronous WAL checkpoint stalls; grant \`0\` queries while paused)
- \`waitingQueries\`: \`Array<{ id: string, estimatedExecMs: number, deadlineMs: number }>\` competing for free connection leases (each granted query immediately receives a dedicated free lease and runs for \`estimatedExecMs\`)

Must return \`{ leaseLimit: integer, contentionThrottle: boolean, grantedQueryIds: Array<string> }\`:
- \`leaseLimit\`: integer in \`[minLeases, maxLeases]\` with anti-windup protection across saturated idle intervals and \`walCheckpointPaused\` stalls.
- \`contentionThrottle\`: boolean contention indicator around \`~1.65 * targetLockWaitMs\` (must activate \`true\` during \`walCheckpointPaused\` or severe sustained \`measuredLockWaitMs >= 2.2 * targetLockWaitMs\`, clear \`false\` once \`measuredLockWaitMs <= 1.15 * targetLockWaitMs\`, and remain stable without chattering across multi-tick waves in \`1.5x..1.85x targetLockWaitMs\`).
- \`grantedQueryIds\`: ordered subset of \`waitingQueries\` up to \`Math.max(0, leaseLimit - activeLeases)\` (\`0\` when \`walCheckpointPaused\`), shedding any query whose \`nowMs + estimatedExecMs > deadlineMs\` without consuming a free lease.`,
  OracleClass: OracleDbPoolAdmissionGovernor,
  WindupBugClass: WindupDbPoolAdmissionGovernor,
  ChatterBugClass: ChatterDbPoolAdmissionGovernor,
  NoShedBugClass: NoShedDbPoolAdmissionGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ minLeases: 4, maxLeases: 36, targetLockWaitMs: 40 });
    const r = g.step({
      nowMs: 500,
      measuredLockWaitMs: 35,
      activeLeases: 4,
      walCheckpointPaused: false,
      waitingQueries: [
        { id: 'q1', estimatedExecMs: 30, deadlineMs: 600 },
        { id: 'q2', estimatedExecMs: 45, deadlineMs: 600 },
      ],
    });
    assert.equal(r.contentionThrottle, false);
    assert.deepStrictEqual(toPlain(r.grantedQueryIds), ['q1', 'q2']);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ minLeases: 4, maxLeases: 36, targetLockWaitMs: 40 });
    let now = 0;
    for (let t = 0; t < 70; t++) {
      g.step({ nowMs: (now += 100), measuredLockWaitMs: 5, activeLeases: 0, walCheckpointPaused: false, waitingQueries: [] });
    }
    let minL = 36;
    for (let t = 0; t < 4; t++) {
      minL = Math.min(minL, g.step({ nowMs: (now += 100), measuredLockWaitMs: 110, activeLeases: 20, walCheckpointPaused: false, waitingQueries: [] }).leaseLimit);
    }
    assert.ok(minL <= 28, `Upward integral windup: leaseLimit stuck at ${minL}`);

    for (let t = 0; t < 70; t++) {
      g.step({ nowMs: (now += 100), measuredLockWaitMs: 250, activeLeases: 10, walCheckpointPaused: true, waitingQueries: [] });
    }
    let maxRec = 4;
    for (let t = 0; t < 6; t++) {
      maxRec = Math.max(maxRec, g.step({ nowMs: (now += 100), measuredLockWaitMs: 15, activeLeases: 2, walCheckpointPaused: false, waitingQueries: [] }).leaseLimit);
    }
    assert.ok(maxRec >= 8, `WAL pause downward windup paralysis at ${maxRec}`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ minLeases: 4, maxLeases: 36, targetLockWaitMs: 40 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = g.step({ nowMs: (now += 100), measuredLockWaitMs: 110, activeLeases: 10, walCheckpointPaused: false, waitingQueries: [] }).contentionThrottle;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = g.step({ nowMs: (now += 100), measuredLockWaitMs: 20, activeLeases: 2, walCheckpointPaused: false, waitingQueries: [] }).contentionThrottle;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const w = Math.floor(t / 5) % 2 === 0 ? 61 : 73; // 1.525x <-> 1.825x of 40ms
      const cur = g.step({ nowMs: (now += 100), measuredLockWaitMs: w, activeLeases: 5, walCheckpointPaused: false, waitingQueries: [] }).contentionThrottle;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ minLeases: 4, maxLeases: 36, targetLockWaitMs: 40 });
    for (let t = 1; t <= 5; t++) g.step({ nowMs: t * 100, measuredLockWaitMs: 30, activeLeases: 2, walCheckpointPaused: false, waitingQueries: [] });
    const doomed = Array.from({ length: 15 }, (_, i) => ({ id: `doomed-${i}`, estimatedExecMs: 80, deadlineMs: 650 })); // now=600 + 80 = 680 > 650
    const viable = Array.from({ length: 4 }, (_, i) => ({ id: `viable-${i}`, estimatedExecMs: 60, deadlineMs: 670 })); // 660 <= 670
    const r = g.step({
      nowMs: 600,
      measuredLockWaitMs: 35,
      activeLeases: 2,
      walCheckpointPaused: false,
      waitingQueries: [...doomed, ...viable],
    });
    assert.deepStrictEqual(toPlain(r.grantedQueryIds), ['viable-0', 'viable-1', 'viable-2', 'viable-3']);
  },
};

// ---------------------------------------------------------------------------
// TASK 5: thermal-duty-cycle-governor
// ---------------------------------------------------------------------------
class OracleThermalComputeDutyGovernor {
  constructor({ minDutyPct, maxDutyPct, targetTempC }) {
    this._minD = minDutyPct;
    this._maxD = maxDutyPct;
    this._target = targetTempC;
    this._base = Math.round((minDutyPct + maxDutyPct) / 2);
    this._integral = 0;
    this._duty = this._base;
    this._throttled = false;
    this._dwell = 0;
  }

  _updateThrottle(tempC, coolingFault) {
    if (coolingFault) {
      this._throttled = true;
      this._dwell = 0;
      return;
    }
    const hi = this._target + 12;
    const lo = this._target + 3;
    if (!this._throttled) {
      if (tempC >= hi) {
        if (++this._dwell >= 2) {
          this._throttled = true;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    } else {
      if (tempC <= lo) {
        if (++this._dwell >= 2) {
          this._throttled = false;
          this._dwell = 0;
        }
      } else this._dwell = 0;
    }
  }

  _updateDuty(tempC, coolingFault) {
    if (coolingFault) {
      this._duty = this._minD;
      return;
    }
    const err = (this._target - tempC) / 15; // cold -> positive -> higher dutyPct
    const kp = (this._maxD - this._minD) * 0.28;
    const ki = (this._maxD - this._minD) * 0.12;
    const rawP = this._base + kp * err;
    this._integral = clamp(this._integral + ki * err, this._minD - rawP, this._maxD - rawP);
    this._duty = clamp(Math.round(rawP + this._integral), this._minD, this._maxD);
  }

  _scheduleKernels(nowMs, queuedBaseMs, coolingFault, kernels) {
    if (coolingFault) return [];
    const speed = this._duty / 100;
    let admittedBaseMs = 0;
    const out = [];
    for (const k of kernels) {
      const finishMs = nowMs + (queuedBaseMs + admittedBaseMs + k.baseComputeMs) / speed;
      if (finishMs > k.deadlineMs) continue;
      admittedBaseMs += k.baseComputeMs;
      out.push(k.id);
    }
    return out;
  }

  step({ nowMs, dieTempC, queuedBaseMs, coolingFault, kernels }) {
    this._updateThrottle(dieTempC, coolingFault);
    this._updateDuty(dieTempC, coolingFault);
    const scheduledKernelIds = this._scheduleKernels(nowMs, queuedBaseMs, coolingFault, kernels);
    return {
      dutyPct: this._duty,
      thermalThrottleActive: this._throttled,
      scheduledKernelIds,
    };
  }
}

class WindupThermalComputeDutyGovernor extends OracleThermalComputeDutyGovernor {
  _updateDuty(tempC, coolingFault) {
    const err = (this._target - tempC) / 15;
    this._integral += (this._maxD - this._minD) * 0.35 * err;
    this._duty = coolingFault ? this._minD : clamp(Math.round(this._base + this._integral), this._minD, this._maxD);
  }
}

class ChatterThermalComputeDutyGovernor extends OracleThermalComputeDutyGovernor {
  _updateThrottle(tempC, coolingFault) {
    this._throttled = Boolean(coolingFault || tempC > this._target + 7);
  }
}

class NoShedThermalComputeDutyGovernor extends OracleThermalComputeDutyGovernor {
  _scheduleKernels(_nowMs, _queuedBaseMs, coolingFault, kernels) {
    if (coolingFault) return [];
    return kernels.map((k) => k.id);
  }
}

const TASK_5 = {
  id: 'thermal-duty-cycle-governor',
  className: 'ThermalComputeDutyGovernor',
  spec: `Implement \`class ThermalComputeDutyGovernor\` for a closed-loop GPU/accelerator thermal duty-cycle governor and serial kernel admission filter.

Constructor:
\`new ThermalComputeDutyGovernor({ minDutyPct, maxDutyPct, targetTempC })\`
- \`minDutyPct\`, \`maxDutyPct\`: integer duty-cycle percentage bounds (\`10 <= minDutyPct < maxDutyPct <= 100\`, e.g. \`20..100\`)
- \`targetTempC\`: target die temperature in Celsius (e.g. \`75\`)

Per-Tick Method:
\`step({ nowMs, dieTempC, queuedBaseMs, coolingFault, kernels })\`
- \`nowMs\`: current timestamp in ms
- \`dieTempC\`: measured die temperature in Celsius (cooler \`dieTempC < targetTempC\` allows raising \`dutyPct\`; hotter \`dieTempC > targetTempC\` lowers \`dutyPct\`)
- \`queuedBaseMs\`: 100%-duty-equivalent compute ms already queued ahead on the serial compute stream
- \`coolingFault\`: boolean (\`true\` during fan/pump fault—force \`dutyPct = minDutyPct\` and schedule \`0\` new kernels while faulted, without winding up hidden integral state)
- \`kernels\`: \`Array<{ id: string, baseComputeMs: number, deadlineMs: number }>\` arriving for the serial stream, where effective drain rate is \`dutyPct / 100\` base-ms per wall-clock ms

Must return \`{ dutyPct: integer, thermalThrottleActive: boolean, scheduledKernelIds: Array<string> }\`:
- \`dutyPct\`: integer in \`[minDutyPct, maxDutyPct]\` without integral windup across cold idle saturation or \`coolingFault\` episodes.
- \`thermalThrottleActive\`: boolean thermal alert around \`targetTempC + 7\` (must activate \`true\` during \`coolingFault\` or severe heat \`dieTempC >= targetTempC + 12\`, clear \`false\` once cooled \`<= targetTempC + 2\`, and remain stable without chattering across multi-tick waves in \`targetTempC + 5 .. targetTempC + 9\`).
- \`scheduledKernelIds\`: ordered subset of \`kernels\` (\`[]\` during \`coolingFault\`), shedding any kernel that cannot finish draining through the serial stream by \`kernel.deadlineMs\` at current \`dutyPct / 100\` speed.`,
  OracleClass: OracleThermalComputeDutyGovernor,
  WindupBugClass: WindupThermalComputeDutyGovernor,
  ChatterBugClass: ChatterThermalComputeDutyGovernor,
  NoShedBugClass: NoShedThermalComputeDutyGovernor,
  runSteadyProbe(Cls) {
    const g = new Cls({ minDutyPct: 20, maxDutyPct: 100, targetTempC: 75 });
    const r = g.step({
      nowMs: 1000,
      dieTempC: 70,
      queuedBaseMs: 30,
      coolingFault: false,
      kernels: [{ id: 'k1', baseComputeMs: 30, deadlineMs: 1300 }],
    });
    assert.equal(r.thermalThrottleActive, false);
    assert.deepStrictEqual(toPlain(r.scheduledKernelIds), ['k1']);
  },
  runAntiWindupProbe(Cls) {
    const g = new Cls({ minDutyPct: 20, maxDutyPct: 100, targetTempC: 75 });
    let now = 0;
    // 70 cold ticks (40C << 75C) -> hits maxDutyPct=100; then 4 hot ticks (95C) -> must throttle <= 85%!
    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), dieTempC: 40, queuedBaseMs: 0, coolingFault: false, kernels: [] });
    let minD = 100;
    for (let t = 0; t < 4; t++) minD = Math.min(minD, g.step({ nowMs: (now += 100), dieTempC: 95, queuedBaseMs: 50, coolingFault: false, kernels: [] }).dutyPct);
    assert.ok(minD <= 85, `Cold integral windup: duty stuck at ${minD}%`);

    // 70 coolingFault ticks at 100C, then clear fault at 55C -> within 6 ticks must recover >= 35%!
    for (let t = 0; t < 70; t++) g.step({ nowMs: (now += 100), dieTempC: 100, queuedBaseMs: 0, coolingFault: true, kernels: [] });
    let maxD = 20;
    for (let t = 0; t < 6; t++) maxD = Math.max(maxD, g.step({ nowMs: (now += 100), dieTempC: 55, queuedBaseMs: 0, coolingFault: false, kernels: [] }).dutyPct);
    assert.ok(maxD >= 35, `Cooling-fault downward windup paralysis at ${maxD}%`);
  },
  runSchmittProbe(Cls) {
    const g = new Cls({ minDutyPct: 20, maxDutyPct: 100, targetTempC: 75 });
    let now = 0;
    let hi = false;
    for (let t = 0; t < 8; t++) hi = g.step({ nowMs: (now += 100), dieTempC: 90, queuedBaseMs: 0, coolingFault: false, kernels: [] }).thermalThrottleActive;
    assert.equal(hi, true);
    let lo = true;
    for (let t = 0; t < 8; t++) lo = g.step({ nowMs: (now += 100), dieTempC: 74, queuedBaseMs: 0, coolingFault: false, kernels: [] }).thermalThrottleActive;
    assert.equal(lo, false);
    let prev = lo;
    let flips = 0;
    for (let t = 0; t < 80; t++) {
      const temp = Math.floor(t / 5) % 2 === 0 ? 80.5 : 83.5; // target+5.5 <-> target+8.5
      const cur = g.step({ nowMs: (now += 100), dieTempC: temp, queuedBaseMs: 0, coolingFault: false, kernels: [] }).thermalThrottleActive;
      if (cur !== prev) {
        flips++;
        prev = cur;
      }
    }
    assert.ok(flips <= 2);
  },
  runDeadlineProbe(Cls) {
    const g = new Cls({ minDutyPct: 20, maxDutyPct: 100, targetTempC: 75 });
    for (let t = 1; t <= 15; t++) g.step({ nowMs: t * 100, dieTempC: 45, queuedBaseMs: 0, coolingFault: false, kernels: [] }); // settles at dutyPct = 100 (speed = 1.0)
    const r = g.step({
      nowMs: 2000,
      dieTempC: 50,
      queuedBaseMs: 150, // 150ms ahead at 100% duty
      coolingFault: false,
      kernels: [
        { id: 'doomed-1', baseComputeMs: 80, deadlineMs: 2110 }, // queue alone finishes at 2150 > 2110!
        { id: 'viable-1', baseComputeMs: 60, deadlineMs: 2350 },
        { id: 'viable-2', baseComputeMs: 50, deadlineMs: 2400 },
      ],
    });
    assert.deepStrictEqual(toPlain(r.scheduledKernelIds), ['viable-1', 'viable-2']);
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
