// Ten prospective integer-arithmetic control/queue tasks for astrom-antiwindup-hysteresis.
// Each task supplies a prose specification (no reference code), a pure reference `oracle(input)`,
// and 150 deterministic hidden input vectors generated from a seeded PRNG.
// Strictly disjoint from harel-hierarchical-statecharts, mealy-typestate-automaton,
// schedule-boundaries, and scratch calibration (calib-tank-float, calib-room-damper).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rangeInt(rnd, lo, hi) {
  return lo + Math.floor(rnd() * (hi - lo + 1));
}

function walkSeq(rnd, n, lo, hi, start) {
  const out = [];
  let v = start;
  for (let i = 0; i < n; i++) {
    v += rangeInt(rnd, lo, hi);
    out.push(v);
  }
  return out;
}

export const TASKS = [
  // ---------------------------------------------------------------------------
  // 1. PI autoscaler with conditional integration and scale-down dwell
  // ---------------------------------------------------------------------------
  {
    id: 'autoscaler-conditional-integration',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f01);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const minRep = rangeInt(rnd, 2, 5);
        const maxRep = minRep + rangeInt(rnd, 6, 15);
        const initRep = rangeInt(rnd, minRep, maxRep);
        const kp = rangeInt(rnd, 1, 3);
        const ki = rangeInt(rnd, 1, 2);
        const perRep = 10;
        const downDwell = rangeInt(rnd, 1, 3);
        const n = rangeInt(rnd, 12, 22);
        const ticks = [];
        let demand = rangeInt(rnd, minRep * perRep, maxRep * perRep);
        for (let i = 0; i < n; i++) {
          if (rnd() < 0.28) demand = rangeInt(rnd, 0, maxRep * perRep + 80);
          else demand = Math.max(0, demand + rangeInt(rnd, -25, 25));
          ticks.push({ demand });
        }
        vectors.push({ minRep, maxRep, initRep, kp, ki, perRep, downDwell, ticks });
      }
      return vectors;
    },
    oracle(input) {
      const { minRep, maxRep, initRep, kp, ki, perRep, downDwell, ticks } = input;
      let replicas = initRep;
      let integral = 0;
      let downCount = 0;
      const out = [];
      for (const { demand } of ticks) {
        const error = demand - replicas * perRep;
        const unsat = replicas + kp * error + integral;
        const sat = Math.min(maxRep, Math.max(minRep, unsat));
        const saturated = unsat !== sat;
        if (!saturated) integral += ki * error;
        if (sat > replicas) {
          replicas = sat;
          downCount = 0;
        } else if (sat < replicas) {
          downCount += 1;
          if (downCount >= downDwell) {
            replicas = sat;
            downCount = 0;
          }
        } else {
          downCount = 0;
        }
        out.push({ replicas, integral, saturated });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a fleet PI autoscaler with conditional-integration anti-windup and scale-down dwell.

Input: \`{ minRep, maxRep, initRep, kp, ki, perRep, downDwell, ticks: Array<{ demand }> }\` (all integers).

State before the first tick: \`replicas = initRep\`, \`integral = 0\`, \`downCount = 0\`.

For each tick in order:
1. \`error = demand - replicas * perRep\`.
2. Compute the unsaturated command \`unsat = replicas + kp * error + integral\` from the CURRENT \`replicas\` and \`integral\`.
3. Saturate: \`sat = Math.min(maxRep, Math.max(minRep, unsat))\`. Let \`saturated = (unsat !== sat)\`.
4. Conditional integration: update \`integral = integral + ki * error\` ONLY when \`!saturated\` (i.e. \`unsat\` lies inside \`[minRep, maxRep]\` inclusive); when saturated, leave \`integral\` unchanged.
5. Apply \`sat\` with scale-down dwell:
   - if \`sat > replicas\`: set \`replicas = sat\` immediately and reset \`downCount = 0\`;
   - else if \`sat < replicas\`: increment \`downCount\` by 1; if \`downCount >= downDwell\`, set \`replicas = sat\` and reset \`downCount = 0\`; otherwise leave both unchanged;
   - else (\`sat === replicas\`): reset \`downCount = 0\`.
6. Emit snapshot \`{ replicas, integral, saturated }\` from the post-update state.

Return the array of snapshots, one per input tick. Use exact integer arithmetic.`,
  },

  // ---------------------------------------------------------------------------
  // 2. PID furnace with back-calculation anti-windup and derivative on measurement
  // ---------------------------------------------------------------------------
  {
    id: 'furnace-pid-back-calculation',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f02);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const kp = rangeInt(rnd, 1, 5);
        const ki = rangeInt(rnd, 1, 2);
        const kd = rangeInt(rnd, 1, 2);
        const kb = rangeInt(rnd, 1, 2);
        const outMin = rangeInt(rnd, 0, 10);
        const outMax = outMin + rangeInt(rnd, 40, 90);
        const n = rangeInt(rnd, 14, 24);
        const ticks = [];
        for (let i = 0; i < n; i++) {
          const setpoint = rangeInt(rnd, 30, 80);
          let measured = setpoint + rangeInt(rnd, -30, 40);
          if (rnd() < 0.2) measured = rangeInt(rnd, 0, 110);
          ticks.push({ setpoint, measured });
        }
        vectors.push({ kp, ki, kd, kb, outMin, outMax, ticks });
      }
      return vectors;
    },
    oracle(input) {
      const { kp, ki, kd, kb, outMin, outMax, ticks } = input;
      let integral = 0;
      let prevMeasured = 0;
      const out = [];
      for (let i = 0; i < ticks.length; i++) {
        const { setpoint, measured } = ticks[i];
        const error = setpoint - measured;
        const derivative = i === 0 ? 0 : -kd * (measured - prevMeasured);
        const unsat = kp * error + integral + derivative;
        const sat = Math.min(outMax, Math.max(outMin, unsat));
        integral = integral + ki * error + kb * (sat - unsat);
        prevMeasured = measured;
        out.push({ output: sat, integral });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a saturated discrete PID furnace controller with back-calculation anti-windup and derivative-on-measurement.

Input: \`{ kp, ki, kd, kb, outMin, outMax, ticks: Array<{ setpoint, measured }> }\` (all integers).

State before the first tick: \`integral = 0\`, \`prevMeasured = 0\`.

For each tick index \`i\` in order:
1. \`error = setpoint - measured\`.
2. Derivative-on-measurement: \`derivative = 0\` when \`i === 0\`; otherwise \`derivative = -kd * (measured - prevMeasured)\` where \`prevMeasured\` is the measured value from tick \`i - 1\`.
3. Compute the unsaturated command \`unsat = kp * error + integral + derivative\` using the current \`integral\` BEFORE updating it.
4. Saturate: \`sat = Math.min(outMax, Math.max(outMin, unsat))\`.
5. Back-calculation update: \`integral = integral + ki * error + kb * (sat - unsat)\`.
6. Set \`prevMeasured = measured\`.
7. Emit snapshot \`{ output: sat, integral }\` using the updated \`integral\`.

Return the array of snapshots, one per input tick. Use exact integer arithmetic (no rounding).`,
  },

  // ---------------------------------------------------------------------------
  // 3. Schmitt-trigger staged thermostat with minimum dwell
  // ---------------------------------------------------------------------------
  {
    id: 'thermostat-schmitt-stages',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f03);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const base = rangeInt(rnd, 8, 24);
        const lowStage2 = base;
        const lowStage1 = base + rangeInt(rnd, 2, 5);
        const highStage1 = lowStage1 + rangeInt(rnd, 6, 12);
        const highStage2 = highStage1 + rangeInt(rnd, 5, 10);
        const minDwellMs = rangeInt(rnd, 500, 3000);
        const n = rangeInt(rnd, 16, 28);
        const ts = walkSeq(rnd, n, 100, 900, 0);
        const events = [];
        let temp = rangeInt(rnd, lowStage1 - 2, highStage1 + 2);
        for (let i = 0; i < n; i++) {
          temp += rangeInt(rnd, -6, 6);
          temp = Math.min(highStage2 + 4, Math.max(lowStage2 - 6, temp));
          events.push({ tsMs: ts[i], temp });
        }
        vectors.push({ lowStage1, highStage1, lowStage2, highStage2, minDwellMs, events });
      }
      return vectors;
    },
    oracle(input) {
      const { lowStage1, highStage1, lowStage2, highStage2, minDwellMs, events } = input;
      let stage = 0;
      let lastChangeMs = 0;
      const out = [];
      for (const { tsMs, temp } of events) {
        let next = stage;
        if (tsMs - lastChangeMs >= minDwellMs) {
          if (stage === 0 && temp <= lowStage1) next = 1;
          else if (stage === 1 && temp <= lowStage2) next = 2;
          else if (stage === 2 && temp >= highStage2) next = 1;
          else if (stage === 1 && temp >= highStage1) next = 0;
        }
        const changed = next !== stage;
        if (changed) lastChangeMs = tsMs;
        stage = next;
        out.push({ stage, changed });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a three-stage heater thermostat using Schmitt-trigger hysteresis thresholds and a minimum dwell timer.

Input: \`{ lowStage1, highStage1, lowStage2, highStage2, minDwellMs, events: Array<{ tsMs, temp }> }\` (all integers). Thresholds satisfy \`lowStage2 < lowStage1 < highStage1 < highStage2\`.

State before the first event: \`stage = 0\`, \`lastChangeMs = 0\`.

For each event in order:
1. Start from \`next = stage\` and change nothing unless \`tsMs - lastChangeMs >= minDwellMs\`.
2. When the dwell condition holds, apply at most ONE stage transition in this priority test, using the CURRENT \`stage\`:
   - if \`stage === 0\` and \`temp <= lowStage1\`: \`next = 1\`;
   - else if \`stage === 1\` and \`temp <= lowStage2\`: \`next = 2\`;
   - else if \`stage === 2\` and \`temp >= highStage2\`: \`next = 1\`;
   - else if \`stage === 1\` and \`temp >= highStage1\`: \`next = 0\`;
   - otherwise no change. (Only one step is taken even if several thresholds would be crossed.)
3. Let \`changed = (next !== stage)\`. If \`changed\`, set \`lastChangeMs = tsMs\`. Set \`stage = next\`.
4. Emit snapshot \`{ stage, changed }\` from the post-update state.

Return the array of snapshots, one per input event.`,
  },

  // ---------------------------------------------------------------------------
  // 4. Bounded queue with Little's-law capacity and high/low watermark hysteresis
  // ---------------------------------------------------------------------------
  {
    id: 'queue-littles-law-watermarks',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f04);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const ratePerSec = rangeInt(rnd, 5, 50);
        const deadlineMs = rangeInt(rnd, 200, 2000);
        const highNum = rangeInt(rnd, 3, 4);
        const highDen = highNum + 1;
        const lowNum = 1;
        const lowDen = rangeInt(rnd, 3, 5);
        const n = rangeInt(rnd, 14, 24);
        const events = [];
        for (let i = 0; i < n; i++) {
          events.push({ arrivals: rangeInt(rnd, 0, 8), service: rangeInt(rnd, 0, 8) });
        }
        vectors.push({ ratePerSec, deadlineMs, highNum, highDen, lowNum, lowDen, events });
      }
      return vectors;
    },
    oracle(input) {
      const { ratePerSec, deadlineMs, highNum, highDen, lowNum, lowDen, events } = input;
      const cap = Math.ceil((ratePerSec * deadlineMs) / 1000);
      const high = Math.ceil((cap * highNum) / highDen);
      const low = Math.floor((cap * lowNum) / lowDen);
      let queue = 0;
      let paused = false;
      let dropped = 0;
      let processed = 0;
      const out = [];
      for (const { arrivals, service } of events) {
        const serviced = Math.min(queue, service);
        queue -= serviced;
        processed += serviced;
        if (paused && queue <= low) paused = false;
        if (paused) {
          dropped += arrivals;
        } else {
          queue += arrivals;
        }
        if (queue > cap) {
          dropped += queue - cap;
          queue = cap;
        }
        if (!paused && queue >= high) paused = true;
        out.push({ queue, paused, dropped, processed });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a bounded producer/consumer queue whose capacity is derived from Little's law and whose pause state uses dual-watermark hysteresis.

Input: \`{ ratePerSec, deadlineMs, highNum, highDen, lowNum, lowDen, events: Array<{ arrivals, service }> }\` (all integers).

Precompute once:
- \`cap = Math.ceil(ratePerSec * deadlineMs / 1000)\`
- \`high = Math.ceil(cap * highNum / highDen)\`
- \`low = Math.floor(cap * lowNum / lowDen)\`
Thresholds satisfy \`0 <= low < high <= cap\`.

State before the first event: \`queue = 0\`, \`paused = false\`, \`dropped = 0\`, \`processed = 0\`.

For each event, apply these steps in this exact order:
1. Service: \`serviced = Math.min(queue, service)\`; \`queue -= serviced\`; \`processed += serviced\`.
2. Resume check (hysteresis): if \`paused && queue <= low\`, set \`paused = false\`.
3. Arrivals: if \`paused\`, add \`arrivals\` to \`dropped\` and leave \`queue\` unchanged; otherwise \`queue += arrivals\`.
4. Capacity clamp: if \`queue > cap\`, add \`queue - cap\` to \`dropped\` and set \`queue = cap\`.
5. Pause check (hysteresis): if \`!paused && queue >= high\`, set \`paused = true\`.
6. Emit snapshot \`{ queue, paused, dropped, processed }\` from the post-update state.

Return the array of snapshots, one per input event.`,
  },

  // ---------------------------------------------------------------------------
  // 5. Token bucket with idle-credit cap and debt clamp
  // ---------------------------------------------------------------------------
  {
    id: 'token-bucket-debt-clamp',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f05);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const capacity = rangeInt(rnd, 4, 30);
        const maxDebt = rangeInt(rnd, 0, 20);
        const refillPerSec = rangeInt(rnd, 1, 20);
        const startBalance = rangeInt(rnd, 0, capacity);
        const n = rangeInt(rnd, 14, 24);
        const ts = walkSeq(rnd, n, 0, 1500, 0);
        const events = [];
        for (let i = 0; i < n; i++) {
          events.push({ tsMs: ts[i], cost: rangeInt(rnd, 0, capacity * 2) });
        }
        vectors.push({ capacity, maxDebt, refillPerSec, startBalance, events });
      }
      return vectors;
    },
    oracle(input) {
      const { capacity, maxDebt, refillPerSec, startBalance, events } = input;
      let balance = startBalance;
      let lastTs = 0;
      const out = [];
      for (const ev of events) {
        const elapsed = ev.tsMs - lastTs;
        const refill = Math.floor((elapsed * refillPerSec) / 1000);
        balance = Math.min(capacity, balance + refill);
        lastTs = ev.tsMs;
        let admitted;
        if (ev.cost <= balance) {
          balance -= ev.cost;
          admitted = true;
        } else {
          balance = Math.max(-maxDebt, balance - ev.cost);
          admitted = false;
        }
        out.push({ balance, admitted });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a token-bucket admission shaper with an idle-credit cap and a clamped debt ledger.

Input: \`{ capacity, maxDebt, refillPerSec, startBalance, events: Array<{ tsMs, cost }> }\` (all integers, events in nondecreasing \`tsMs\`).

State before the first event: \`balance = startBalance\`, \`lastTs = 0\`.

For each event in order:
1. Refill using the elapsed time since the previous event: \`elapsed = tsMs - lastTs\`; \`refill = Math.floor(elapsed * refillPerSec / 1000)\`; \`balance = Math.min(capacity, balance + refill)\` (idle credit is capped at \`capacity\`). Then set \`lastTs = tsMs\`.
2. Admission:
   - if \`cost <= balance\`: \`balance -= cost\` and \`admitted = true\`;
   - otherwise: \`balance = Math.max(-maxDebt, balance - cost)\` (debt accumulates but is clamped at \`-maxDebt\`) and \`admitted = false\`.
3. Emit snapshot \`{ balance, admitted }\` from the post-update state.

Return the array of snapshots, one per input event. Negative balances are allowed down to \`-maxDebt\`.`,
  },

  // ---------------------------------------------------------------------------
  // 6. Retry controller with refill budget, capped backoff and open-breaker window
  // ---------------------------------------------------------------------------
  {
    id: 'retry-storm-token-budget',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f06);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const refillPerSec = rangeInt(rnd, 0, 4);
        const burst = rangeInt(rnd, 1, 5);
        const baseDelayMs = rangeInt(rnd, 1, 8) * 100;
        const maxDelayMs = baseDelayMs * rangeInt(rnd, 3, 8);
        const breakerThreshold = rangeInt(rnd, 2, 5);
        const openMs = rangeInt(rnd, 1, 5) * 1000;
        const startTokens = rangeInt(rnd, 0, burst);
        const n = rangeInt(rnd, 16, 26);
        const ts = walkSeq(rnd, n, 0, 1400, 0);
        const events = [];
        for (let i = 0; i < n; i++) {
          events.push({ tsMs: ts[i], outcome: rnd() < 0.3 ? 'ok' : 'fail' });
        }
        vectors.push({ refillPerSec, burst, baseDelayMs, maxDelayMs, breakerThreshold, openMs, startTokens, events });
      }
      return vectors;
    },
    oracle(input) {
      const {
        refillPerSec, burst, baseDelayMs, maxDelayMs, breakerThreshold, openMs, startTokens, events,
      } = input;
      let tokens = startTokens;
      let lastTs = 0;
      let consecutiveFails = 0;
      let backoffMs = 0;
      let breakerOpenUntil = 0;
      const out = [];
      for (const ev of events) {
        const elapsed = ev.tsMs - lastTs;
        const refill = Math.floor((elapsed * refillPerSec) / 1000);
        tokens = Math.min(burst, tokens + refill);
        lastTs = ev.tsMs;
        if (ev.outcome === 'ok') {
          consecutiveFails = 0;
          backoffMs = 0;
        } else {
          consecutiveFails += 1;
          backoffMs = backoffMs === 0 ? baseDelayMs : Math.min(maxDelayMs, backoffMs * 2);
          if (consecutiveFails >= breakerThreshold) {
            breakerOpenUntil = ev.tsMs + openMs;
            consecutiveFails = 0;
          }
        }
        let action;
        if (ev.tsMs < breakerOpenUntil) {
          action = 'OPEN';
        } else if (tokens >= 1) {
          tokens -= 1;
          action = 'RETRY';
        } else {
          action = 'EXHAUSTED';
        }
        out.push({ action, tokens, backoffMs, consecutiveFails });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a retry controller that combines a refillable retry-token budget, capped exponential backoff, and a time-windowed breaker.

Input: \`{ refillPerSec, burst, baseDelayMs, maxDelayMs, breakerThreshold, openMs, startTokens, events: Array<{ tsMs, outcome }> }\` (all integers; \`outcome\` is \`"ok"\` or \`"fail"\`; events in nondecreasing \`tsMs\`).

State before the first event: \`tokens = startTokens\`, \`lastTs = 0\`, \`consecutiveFails = 0\`, \`backoffMs = 0\`, \`breakerOpenUntil = 0\`.

For each event in order:
1. Refill tokens: \`tokens = Math.min(burst, tokens + Math.floor((tsMs - lastTs) * refillPerSec / 1000))\`; then \`lastTs = tsMs\`.
2. Outcome update:
   - if \`outcome === "ok"\`: set \`consecutiveFails = 0\` and \`backoffMs = 0\`;
   - if \`outcome === "fail"\`: increment \`consecutiveFails\`; set \`backoffMs = backoffMs === 0 ? baseDelayMs : Math.min(maxDelayMs, backoffMs * 2)\`; then if \`consecutiveFails >= breakerThreshold\`, set \`breakerOpenUntil = tsMs + openMs\` and reset \`consecutiveFails = 0\`.
3. Decide the action for this event, in this order:
   - if \`tsMs < breakerOpenUntil\`: \`action = "OPEN"\` (tokens are not spent);
   - else if \`tokens >= 1\`: decrement \`tokens\` by 1 and \`action = "RETRY"\`;
   - else \`action = "EXHAUSTED"\`.
4. Emit snapshot \`{ action, tokens, backoffMs, consecutiveFails }\` from the post-update state.

Return the array of snapshots, one per input event.`,
  },

  // ---------------------------------------------------------------------------
  // 7. AIMD congestion window with cooldown and timeout backoff
  // ---------------------------------------------------------------------------
  {
    id: 'congestion-aimd-cooldown',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f07);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const initCwnd = rangeInt(rnd, 4, 20);
        const minCwnd = rangeInt(rnd, 1, 4);
        const maxCwnd = rangeInt(rnd, 20, 60);
        const retryBudget = rangeInt(rnd, 2, 5);
        const baseBackoffMs = rangeInt(rnd, 1, 5) * 100;
        const maxBackoffMs = baseBackoffMs * rangeInt(rnd, 4, 8);
        const n = rangeInt(rnd, 16, 26);
        const events = [];
        for (let i = 0; i < n; i++) {
          const r = rnd();
          events.push({ type: r < 0.55 ? 'ack' : r < 0.8 ? 'loss' : 'timeout' });
        }
        vectors.push({ initCwnd, minCwnd, maxCwnd, retryBudget, baseBackoffMs, maxBackoffMs, events });
      }
      return vectors;
    },
    oracle(input) {
      const { initCwnd, minCwnd, maxCwnd, retryBudget, baseBackoffMs, maxBackoffMs, events } = input;
      let cwnd = initCwnd;
      let cooldown = 0;
      let backoffMs = 0;
      let retries = 0;
      const out = [];
      for (const ev of events) {
        if (ev.type === 'ack') {
          if (cooldown > 0) cooldown -= 1;
          else cwnd = Math.min(maxCwnd, cwnd + 1);
          backoffMs = 0;
          retries = 0;
        } else {
          cwnd = Math.max(minCwnd, Math.floor(cwnd / 2));
          if (ev.type === 'loss') {
            cooldown = 2;
          } else {
            cooldown = 3;
            backoffMs = backoffMs === 0 ? baseBackoffMs : Math.min(maxBackoffMs, backoffMs * 2);
          }
          retries = Math.min(retryBudget, retries + 1);
        }
        out.push({ cwnd, cooldown, backoffMs, retries });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for an additive-increase/multiplicative-decrease congestion-window controller with post-loss cooldown and timeout backoff.

Input: \`{ initCwnd, minCwnd, maxCwnd, retryBudget, baseBackoffMs, maxBackoffMs, events: Array<{ type }> }\` (all integers; \`type\` is \`"ack"\`, \`"loss"\`, or \`"timeout"\`).

State before the first event: \`cwnd = initCwnd\`, \`cooldown = 0\`, \`backoffMs = 0\`, \`retries = 0\`.

For each event in order:
1. If \`type === "ack"\`:
   - if \`cooldown > 0\`: \`cooldown -= 1\` and leave \`cwnd\` unchanged;
   - else: \`cwnd = Math.min(maxCwnd, cwnd + 1)\`;
   - then set \`backoffMs = 0\` and \`retries = 0\`.
2. Otherwise (\`"loss"\` or \`"timeout"\`):
   - multiplicative decrease: \`cwnd = Math.max(minCwnd, Math.floor(cwnd / 2))\`;
   - if \`type === "loss"\`: set \`cooldown = 2\`;
   - if \`type === "timeout"\`: set \`cooldown = 3\` and set \`backoffMs = backoffMs === 0 ? baseBackoffMs : Math.min(maxBackoffMs, backoffMs * 2)\`;
   - set \`retries = Math.min(retryBudget, retries + 1)\`.
3. Emit snapshot \`{ cwnd, cooldown, backoffMs, retries }\` from the post-update state.

Return the array of snapshots, one per input event.`,
  },

  // ---------------------------------------------------------------------------
  // 8. Admission controller with deadband integral freeze, slew limit and shed hysteresis
  // ---------------------------------------------------------------------------
  {
    id: 'admission-slew-integrator',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f08);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const minRate = rangeInt(rnd, 2, 8);
        const maxRate = minRate + rangeInt(rnd, 20, 50);
        const initRate = rangeInt(rnd, minRate, maxRate);
        const kp = rangeInt(rnd, 1, 2);
        const ki = rangeInt(rnd, 1, 2);
        const maxStep = rangeInt(rnd, 1, 5);
        const deadband = rangeInt(rnd, 0, 5);
        const shedLow = rangeInt(rnd, 0, maxRate);
        const shedHigh = shedLow + rangeInt(rnd, 3, 15);
        const n = rangeInt(rnd, 14, 24);
        const ticks = [];
        let load = rangeInt(rnd, 0, maxRate * 2);
        for (let i = 0; i < n; i++) {
          load = Math.max(0, load + rangeInt(rnd, -15, 15));
          ticks.push({ load });
        }
        vectors.push({ minRate, maxRate, initRate, kp, ki, maxStep, deadband, shedLow, shedHigh, ticks });
      }
      return vectors;
    },
    oracle(input) {
      const {
        minRate, maxRate, initRate, kp, ki, maxStep, deadband, shedLow, shedHigh, ticks,
      } = input;
      let rate = initRate;
      let integral = 0;
      let shedding = false;
      const out = [];
      for (const { load } of ticks) {
        const error = load - rate;
        const inDeadband = Math.abs(error) <= deadband;
        const unsat = rate + kp * error + integral;
        const sat = Math.min(maxRate, Math.max(minRate, unsat));
        const saturated = unsat !== sat;
        if (!saturated && !inDeadband) integral += ki * error;
        let next = rate;
        if (sat > rate) next = Math.min(sat, rate + maxStep);
        else if (sat < rate) next = Math.max(sat, rate - maxStep);
        rate = next;
        if (!shedding && load >= shedHigh) shedding = true;
        else if (shedding && load <= shedLow) shedding = false;
        out.push({ rate, integral, shedding, saturated });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for an admission-rate controller with deadband integral freeze, conditional-integration anti-windup, slew-rate limiting, and shed-state hysteresis.

Input: \`{ minRate, maxRate, initRate, kp, ki, maxStep, deadband, shedLow, shedHigh, ticks: Array<{ load }> }\` (all integers, \`shedHigh > shedLow\`).

State before the first tick: \`rate = initRate\`, \`integral = 0\`, \`shedding = false\`.

For each tick in order:
1. \`error = load - rate\`; let \`inDeadband = Math.abs(error) <= deadband\`.
2. Compute the unsaturated command \`unsat = rate + kp * error + integral\` from the current \`rate\` and \`integral\`.
3. Saturate: \`sat = Math.min(maxRate, Math.max(minRate, unsat))\`; let \`saturated = (unsat !== sat)\`.
4. Integral update: add \`ki * error\` to \`integral\` ONLY when \`!saturated && !inDeadband\`; otherwise leave \`integral\` unchanged.
5. Slew-limit the rate toward \`sat\` by at most \`maxStep\`:
   - if \`sat > rate\`: \`rate = Math.min(sat, rate + maxStep)\`;
   - else if \`sat < rate\`: \`rate = Math.max(sat, rate - maxStep)\`;
   - otherwise \`rate\` unchanged.
6. Shedding hysteresis (evaluated against the post-slew \`rate\`, using \`load\`):
   - if \`!shedding && load >= shedHigh\`: \`shedding = true\`;
   - else if \`shedding && load <= shedLow\`: \`shedding = false\`.
7. Emit snapshot \`{ rate, integral, shedding, saturated }\` from the post-update state.

Return the array of snapshots, one per input tick. Use exact integer arithmetic.`,
  },

  // ---------------------------------------------------------------------------
  // 9. Circuit breaker with sliding failure window and half-open probe hysteresis
  // ---------------------------------------------------------------------------
  {
    id: 'circuit-breaker-window-hysteresis',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f09);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const windowSize = rangeInt(rnd, 4, 8);
        const failThreshold = rangeInt(rnd, 2, Math.min(4, windowSize));
        const openMs = rangeInt(rnd, 1, 4) * 1000;
        const closeThreshold = rangeInt(rnd, 2, 3);
        const n = rangeInt(rnd, 16, 28);
        const ts = walkSeq(rnd, n, 100, 1200, 0);
        const events = [];
        for (let i = 0; i < n; i++) {
          events.push({ tsMs: ts[i], ok: rnd() < 0.55 });
        }
        vectors.push({ windowSize, failThreshold, openMs, closeThreshold, events });
      }
      return vectors;
    },
    oracle(input) {
      const { windowSize, failThreshold, openMs, closeThreshold, events } = input;
      let state = 'closed';
      let window = [];
      let openedAt = 0;
      let probesOk = 0;
      const out = [];
      for (const ev of events) {
        if (state === 'open' && ev.tsMs >= openedAt + openMs) {
          state = 'half-open';
          probesOk = 0;
        }
        if (state === 'closed') {
          window.push(!ev.ok);
          if (window.length > windowSize) window.shift();
          const failures = window.filter(Boolean).length;
          if (failures >= failThreshold) {
            state = 'open';
            openedAt = ev.tsMs;
            window = [];
            probesOk = 0;
          }
        } else if (state === 'half-open') {
          if (ev.ok) {
            probesOk += 1;
            if (probesOk >= closeThreshold) {
              state = 'closed';
              window = [];
              probesOk = 0;
            }
          } else {
            state = 'open';
            openedAt = ev.tsMs;
            probesOk = 0;
          }
        }
        out.push({
          state,
          failures: state === 'closed' ? window.filter(Boolean).length : 0,
          probesOk: state === 'half-open' ? probesOk : 0,
        });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a circuit breaker with a sliding failure window, timed open state, and half-open probe hysteresis.

Input: \`{ windowSize, failThreshold, openMs, closeThreshold, events: Array<{ tsMs, ok }> }\` (integers and booleans; events in nondecreasing \`tsMs\`).

State before the first event: \`state = "closed"\`, \`window = []\`, \`openedAt = 0\`, \`probesOk = 0\`. \`window\` holds booleans where \`true\` means a failure.

For each event in order:
1. If \`state === "open"\` and \`tsMs >= openedAt + openMs\`: set \`state = "half-open"\` and \`probesOk = 0\` (the current event is then evaluated as a probe in step 2).
2. Apply the transition for the current state:
   - if \`state === "closed"\`: append \`!ok\` to \`window\`, and if \`window.length > windowSize\` remove the oldest entry (shift). Count failures in \`window\`; if that count is \`>= failThreshold\`, set \`state = "open"\`, \`openedAt = tsMs\`, \`window = []\`, \`probesOk = 0\`.
   - else if \`state === "half-open"\`: if \`ok\`, increment \`probesOk\` and, when \`probesOk >= closeThreshold\`, set \`state = "closed"\`, \`window = []\`, \`probesOk = 0\`; if not \`ok\`, set \`state = "open"\`, \`openedAt = tsMs\`, \`probesOk = 0\`.
   - else (\`state === "open"\`): no transition.
3. Emit snapshot \`{ state, failures, probesOk }\` where \`failures\` is the count of \`true\` entries in \`window\` when \`state === "closed"\` (otherwise 0), and \`probesOk\` is the current probe count when \`state === "half-open"\` (otherwise 0).

Return the array of snapshots, one per input event.`,
  },

  // ---------------------------------------------------------------------------
  // 10. GCRA virtual-scheduling rate limiter (TAT ledger with burst tolerance)
  // ---------------------------------------------------------------------------
  {
    id: 'gcra-virtual-scheduling',
    buildHiddenVectors() {
      const rnd = mulberry32(0x51a1f0a);
      const vectors = [];
      for (let v = 0; v < 150; v++) {
        const incrementMs = rangeInt(rnd, 10, 50) * 10;
        const burstToleranceMs = incrementMs * rangeInt(rnd, 1, 4);
        const startTat = rangeInt(rnd, 0, 1000);
        const n = rangeInt(rnd, 14, 24);
        const ts = walkSeq(rnd, n, 0, incrementMs * 2, 0);
        const events = ts.map((tsMs) => ({ tsMs }));
        vectors.push({ startTat, incrementMs, burstToleranceMs, events });
      }
      return vectors;
    },
    oracle(input) {
      const { startTat, incrementMs, burstToleranceMs, events } = input;
      let tat = startTat;
      const out = [];
      for (const ev of events) {
        const base = Math.max(tat, ev.tsMs);
        const candidate = base + incrementMs;
        let admitted;
        if (candidate - burstToleranceMs <= ev.tsMs) {
          tat = candidate;
          admitted = true;
        } else {
          admitted = false;
        }
        out.push({ tat, admitted });
      }
      return out;
    },
    spec: `Implement \`function solve(input)\` for a GCRA (generic cell rate algorithm) virtual-scheduling admission limiter with a theoretical-arrival-time (TAT) ledger and burst tolerance.

Input: \`{ startTat, incrementMs, burstToleranceMs, events: Array<{ tsMs }> }\` (all integers; events in nondecreasing \`tsMs\`).

State before the first event: \`tat = startTat\`.

For each event in order:
1. \`base = Math.max(tat, tsMs)\`.
2. \`candidate = base + incrementMs\`.
3. Conformance test: if \`candidate - burstToleranceMs <= tsMs\`, then the arrival conforms: set \`tat = candidate\` and \`admitted = true\`; otherwise it does not conform: leave \`tat\` unchanged and \`admitted = false\`.
4. Emit snapshot \`{ tat, admitted }\` from the post-update state.

Return the array of snapshots, one per input event. Use exact integer arithmetic.`,
  },
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
