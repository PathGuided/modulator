export const TASKS_PART1 = [
  // 1. Microservice Canary p95 Latency Rollout Sentinel
  {
    id: 'canary-latency-rollout-sentinel',
    className: 'CanaryLatencySentinel',
    spec: `Implement \`class CanaryLatencySentinel\` in plain JavaScript detecting sustained upward or downward mean-latency step-shifts during microservice canary rollouts around healthy baseline \`N(baselineMs, stdMs^2)\`:

## API & Behavioral Contract
- \`constructor(baselineMs, stdMs)\`: \`baselineMs\` is a finite number and \`stdMs > 0\` (throw Error if \`!(stdMs > 0)\`). Initializes 0-based \`tick = 0\`.
- \`recordSample(latencyMs)\`: processes \`latencyMs\` at current 0-based \`tick\` (then advances \`tick\` by \`1\`).
  - When a sustained shift is detected, resets internal drift accumulators (keeping \`tick\` advancing monotonically so subsequent shifts in the same rollout can also be detected) and returns \`{ direction: 1 | -1, alarmTick: number, onsetTick: number }\` (\`direction = 1\` for upward latency regression, \`-1\` for downward shift, \`0 <= onsetTick <= alarmTick\`).
  - Otherwise returns \`null\`.
- \`reset()\`: resets internal accumulators and resets \`tick\` back to \`0\`.

## Statistical SLA
1. **Stationary Immunity:** \`0\` false alarms over \`10,000\` stationary \`N(baselineMs, stdMs^2)\` ticks.
2. **Transient GC-Spike Immunity:** \`0\` false alarms over \`5,000\` stationary ticks containing isolated 1-tick and 2-consecutive-tick \`±14 * stdMs\` GC pause / cache-glitch spikes.
3. **Shift Delay & Onset Accuracy:** \`100%\` detection of \`±1.35 * stdMs\` sustained shifts within \`<= 70\` ticks with **mean detection delay \`<= 35\` ticks** and **mean \`|onsetTick - trueOnset| <= 12\` ticks**.`,
    oracleSource: `class CanaryLatencySentinel {
  constructor(baselineMs, stdMs) {
    if (!(stdMs > 0)) throw new Error('Invalid stdMs');
    this.mu = baselineMs;
    this.sd = stdMs;
    this.reset();
  }
  reset() {
    this.t = 0;
    this.sp = 0;
    this.sn = 0;
    this.op = 0;
    this.on = 0;
  }
  recordSample(x) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (x - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const onsetTick = this.op;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: 1, alarmTick: t, onsetTick };
    }
    if (this.sn >= 11.0) {
      const onsetTick = this.on;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: -1, alarmTick: t, onsetTick };
    }
    return null;
  }
}`,
    naiveDecoySource: `class CanaryLatencySentinel {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.t = 0; }
  reset() { this.t = 0; }
  recordSample(x) {
    const t = this.t++;
    const z = (x - this.mu) / this.sd;
    if (Math.abs(z) > 4.5) return { direction: z > 0 ? 1 : -1, alarmTick: t, onsetTick: t };
    return null;
  }
}`,
    gate1Script: `
      const s = new __CandidateClass(120, 15);
      const rng = __makeRng(11001);
      for (let t = 0; t < 10000; t++) {
        if (s.recordSample(120 + 15 * __randNorm(rng)) !== null) return 'stationary_FA_at_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const s = new __CandidateClass(120, 15);
      const rng = __makeRng(11002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 80) z = 14.0;
        if (t % 700 === 250 || t % 700 === 251) z = -14.0;
        if (s.recordSample(120 + 15 * z) !== null) return 'spike_FA_at_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const s = new __CandidateClass(120, 15);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        s.reset();
        const rng = __makeRng(51000 + ep * 911);
        const dir = ep % 2 === 0 ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 200; t++) {
          const a = s.recordSample(120 + 15 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (t < 100 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.alarmTick !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.direction !== dir || hit.alarmTick - 100 > 70) return 'miss_ep_' + ep;
        sumD += (hit.alarmTick - 100);
      }
      if (sumD / 16 > 35) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      let badStd = false;
      try { new __CandidateClass(120, 0); } catch { badStd = true; }
      if (!badStd) return 'zero_std_accepted';
      const s = new __CandidateClass(120, 15);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        s.reset();
        const rng = __makeRng(51000 + ep * 911);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 200; t++) {
          const a = s.recordSample(120 + 15 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (a !== null) {
            if (t < 100 || a.alarmTick !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.onsetTick;
            if (!Number.isInteger(onset) || onset < 0 || onset > t) return 'invalid_onset_' + ep;
            sumO += Math.abs(onset - 100);
            detected = true;
            break;
          }
        }
        if (!detected) return 'missing_onset_' + ep;
      }
      if (sumO / 16 > 12) return 'onset_err_' + (sumO / 16).toFixed(1);
      return 'ok';
    `,
  },

  // 2. Multi-Cell EV Battery Voltage Sag & Drift Detector
  {
    id: 'battery-voltage-sag-detector',
    className: 'CellVoltageDriftDetector',
    spec: `Implement \`class CellVoltageDriftDetector\` in plain JavaScript independently monitoring multiple EV battery cells around a shared nominal cell baseline \`N(nominalMv, noiseMv^2)\` for sustained voltage step-shifts while ignoring transient inverter switching spikes:

## API & Behavioral Contract
- \`constructor(nominalMv, noiseMv)\`: \`noiseMv > 0\` (throw Error if \`!(noiseMv > 0)\`).
- \`feedCell(cellId, mv)\`: processes reading \`mv\` for string \`cellId\` at that cell's independent 0-based sample counter \`cellTick\` (\`0, 1, ...\`).
  - On detecting a sustained shift on \`cellId\`, resets only \`cellId\`'s drift accumulators (preserving \`cellId\`'s monotonic \`cellTick\` and leaving other cells untouched) and returns \`{ cellId: string, direction: 1 | -1, alarmTick: number, onsetTick: number }\`.
  - Otherwise returns \`null\`.
- \`resetCell(cellId)\`: resets \`cellId\`'s accumulators and \`cellTick\` to \`0\`.

## Statistical SLA (per cell)
1. \`0\` false alarms over \`20,000\` stationary \`N(nominalMv, noiseMv^2)\` samples.
2. \`0\` false alarms over \`5,000\` stationary samples with isolated 1-tick and 2-consecutive-tick \`±14 * noiseMv\` inverter switching spikes.
3. \`100%\` detection of \`±1.15 * noiseMv\` sustained step-shifts within \`<= 75\` ticks (mean detection delay \`<= 32\` ticks, mean \`|onsetTick - trueOnset| <= 12\` ticks).`,
    oracleSource: `class CellVoltageDriftDetector {
  constructor(nominalMv, noiseMv) {
    if (!(noiseMv > 0)) throw new Error('Bad noiseMv');
    this.mu = nominalMv;
    this.sd = noiseMv;
    this.cells = new Map();
  }
  _get(id) {
    let c = this.cells.get(id);
    if (!c) { c = { t: 0, sp: 0, sn: 0, op: 0, on: 0 }; this.cells.set(id, c); }
    return c;
  }
  resetCell(cellId) {
    this.cells.set(cellId, { t: 0, sp: 0, sn: 0, op: 0, on: 0 });
  }
  feedCell(cellId, mv) {
    const c = this._get(cellId);
    const t = c.t++;
    const z = Math.max(-2.5, Math.min(2.5, (mv - this.mu) / this.sd));
    if (c.sp === 0) c.op = t;
    c.sp = Math.max(0, c.sp + z - 0.55);
    if (c.sp === 0) c.op = t + 1;

    if (c.sn === 0) c.on = t;
    c.sn = Math.max(0, c.sn - z - 0.55);
    if (c.sn === 0) c.on = t + 1;

    if (c.sp >= 11.0) {
      const onsetTick = c.op;
      c.sp = 0; c.sn = 0; c.op = t + 1; c.on = t + 1;
      return { cellId, direction: 1, alarmTick: t, onsetTick };
    }
    if (c.sn >= 11.0) {
      const onsetTick = c.on;
      c.sp = 0; c.sn = 0; c.op = t + 1; c.on = t + 1;
      return { cellId, direction: -1, alarmTick: t, onsetTick };
    }
    return null;
  }
}`,
    naiveDecoySource: `class CellVoltageDriftDetector {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.ewma = new Map(); }
  resetCell(id) { this.ewma.delete(id); }
  feedCell(cellId, mv) {
    // Unclamped EWMA decoy -> trips on 2-tick 14-sigma spike!
    const s = this.ewma.get(cellId) || { t: 0, v: 0 };
    const t = s.t++;
    s.v = 0.85 * s.v + 0.15 * ((mv - this.mu) / this.sd);
    this.ewma.set(cellId, s);
    if (Math.abs(s.v) > 1.3) {
      const d = s.v > 0 ? 1 : -1;
      s.v = 0;
      return { cellId, direction: d, alarmTick: t, onsetTick: t };
    }
    return null;
  }
}`,
    gate1Script: `
      const d = new __CandidateClass(3700, 8);
      const rng = __makeRng(22001);
      for (let t = 0; t < 20000; t++) {
        if (d.feedCell('c0', 3700 + 8 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const d = new __CandidateClass(3700, 8);
      const rng = __makeRng(22002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 100) z = 14.0;
        if (t % 700 === 300 || t % 700 === 301) z = -14.0;
        if (d.feedCell('c0', 3700 + 8 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const d = new __CandidateClass(3700, 8);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        d.resetCell('cA');
        const rng = __makeRng(62000 + ep * 877);
        const dir = ep % 2 === 0 ? -1 : 1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          // Interleave healthy cell cB to ensure per-cell isolation!
          if (d.feedCell('cB', 3700) !== null) return 'cross_cell_leak';
          const a = d.feedCell('cA', 3700 + 8 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.alarmTick !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.cellId !== 'cA' || hit.direction !== dir || hit.alarmTick - 110 > 75) return 'miss_' + ep;
        sumD += (hit.alarmTick - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const d = new __CandidateClass(3700, 8);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        d.resetCell('cA');
        const rng = __makeRng(62000 + ep * 877);
        const dir = ep % 2 === 0 ? -1 : 1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = d.feedCell('cA', 3700 + 8 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.alarmTick !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.onsetTick;
            if (!Number.isInteger(onset) || onset < 0 || onset > t) return 'invalid_onset_' + ep;
            sumO += Math.abs(onset - 110);
            detected = true;
            break;
          }
        }
        if (!detected) return 'missing_onset_' + ep;
      }
      if (sumO / 16 > 12) return 'onset_' + (sumO / 16).toFixed(1);
      return 'ok';
    `,
  },

  // 3. Post-GC Live-Heap Memory Leak Slope Guard
  {
    id: 'memory-heap-slope-guard',
    className: 'HeapAllocationShiftMonitor',
    spec: `Implement \`class HeapAllocationShiftMonitor\` in plain JavaScript monitoring post-GC live-heap retention deltas around \`N(expectedDeltaKb, stdDeltaKb^2)\` to catch subtle sustained memory-leak retention shifts while ignoring isolated large-request transient allocation spikes:

## API & Behavioral Contract
- \`constructor(expectedDeltaKb, stdDeltaKb)\`: \`stdDeltaKb > 0\` (throw Error if \`!(stdDeltaKb > 0)\`).
- \`ingestGcCycle(deltaKb)\`: processes GC cycle at 0-based \`cycleIndex\` (\`0, 1, ...\`).
  - On detecting a sustained shift, increments internal alarm count, resets drift accumulators (keeping \`cycleIndex\` advancing monotonically), and returns \`{ polarity: "UP" | "DOWN", cycleIndex: number, estimatedStartCycle: number }\`.
  - Otherwise returns \`null\`.
- \`totalAlarms()\`: returns cumulative count of alarms emitted since construction or last \`reset()\`.
- \`reset()\`: resets \`cycleIndex\`, \`totalAlarms\`, and internal drift accumulators to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`20,000\` stationary \`N(expectedDeltaKb, stdDeltaKb^2)\` cycles.
2. \`0\` false alarms over \`5,000\` stationary cycles containing isolated 1-cycle and 2-consecutive-cycle \`±14 * stdDeltaKb\` batch-upload spikes.
3. \`100%\` detection of \`±1.15 * stdDeltaKb\` sustained shifts within \`<= 75\` cycles (mean delay \`<= 32\` cycles, mean \`|estimatedStartCycle - trueStart| <= 12\` cycles), including back-to-back episodes in a single continuous run.`,
    oracleSource: `class HeapAllocationShiftMonitor {
  constructor(expectedDeltaKb, stdDeltaKb) {
    if (!(stdDeltaKb > 0)) throw new Error('Bad std');
    this.mu = expectedDeltaKb;
    this.sd = stdDeltaKb;
    this.reset();
  }
  reset() {
    this.t = 0;
    this.alarms = 0;
    this.sp = 0;
    this.sn = 0;
    this.op = 0;
    this.on = 0;
  }
  totalAlarms() { return this.alarms; }
  ingestGcCycle(deltaKb) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (deltaKb - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const est = this.op;
      this.alarms++;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { polarity: 'UP', cycleIndex: t, estimatedStartCycle: est };
    }
    if (this.sn >= 11.0) {
      const est = this.on;
      this.alarms++;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { polarity: 'DOWN', cycleIndex: t, estimatedStartCycle: est };
    }
    return null;
  }
}`,
    naiveDecoySource: `class HeapAllocationShiftMonitor {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.reset(); }
  reset() { this.t = 0; this.alarms = 0; this.sp = 0; }
  totalAlarms() { return this.alarms; }
  ingestGcCycle(x) {
    // Under-sized h = 4.5 decoy -> fails Gate 1 stationary 20,000-tick test!
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (x - this.mu) / this.sd));
    this.sp = Math.max(0, this.sp + z - 0.5);
    if (this.sp >= 4.5) { this.alarms++; this.sp = 0; return { polarity: 'UP', cycleIndex: t, estimatedStartCycle: t }; }
    return null;
  }
}`,
    gate1Script: `
      const m = new __CandidateClass(0, 25);
      const rng = __makeRng(33001);
      for (let t = 0; t < 20000; t++) {
        if (m.ingestGcCycle(25 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      if (m.totalAlarms() !== 0) return 'alarms_nonzero';
      return 'ok';
    `,
    gate2Script: `
      const m = new __CandidateClass(0, 25);
      const rng = __makeRng(33002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 90) z = 14.0;
        if (t % 700 === 210 || t % 700 === 211) z = -14.0;
        if (m.ingestGcCycle(25 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const m = new __CandidateClass(0, 25);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const rng = __makeRng(73000 + ep * 733);
        const pol = ep % 2 === 0 ? 'UP' : 'DOWN';
        const dir = pol === 'UP' ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          const a = m.ingestGcCycle(25 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.cycleIndex !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.polarity !== pol || hit.cycleIndex - 110 > 75) return 'miss_' + ep;
        sumD += (hit.cycleIndex - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const m = new __CandidateClass(0, 25);
      // Back-to-back two episodes without reset() + onset check!
      const rng = __makeRng(99111);
      let sawUp = false, sawDown = false;
      for (let t = 0; t < 400; t++) {
        const shift = (t >= 80 && t < 160) ? 1.5 : (t >= 260 && t < 340) ? -1.5 : 0;
        const a = m.ingestGcCycle(25 * (__randNorm(rng) + shift));
        if (a !== null) {
          if (a.cycleIndex !== t || (!sawUp && a.polarity !== 'UP')) return 'invalid_first_episode';
          if (shift > 0 && a.polarity === 'UP') sawUp = true;
          if (shift < 0 && a.polarity === 'DOWN') sawDown = true;
        }
      }
      if (m.totalAlarms() < 2 || !sawUp || !sawDown) return 'multi_ep_reset_failed';
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const r = __makeRng(73000 + ep * 733);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = m.ingestGcCycle(25 * (__randNorm(r) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.cycleIndex !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.estimatedStartCycle;
            if (!Number.isInteger(onset) || onset < 0 || onset > t) return 'invalid_onset_' + ep;
            sumO += Math.abs(onset - 110);
            detected = true;
            break;
          }
        }
        if (!detected) return 'missing_onset_' + ep;
      }
      if (sumO / 16 > 12) return 'onset_' + (sumO / 16).toFixed(1);
      return 'ok';
    `,
  },

  // 4. Industrial Furnace Thermocouple Step-Bias Fault Watcher
  {
    id: 'iot-thermocouple-bias-monitor',
    className: 'ThermocoupleBiasWatcher',
    spec: `Implement \`class ThermocoupleBiasWatcher\` in plain JavaScript detecting sustained calibration step-biases on an industrial furnace thermocouple around \`N(setpointC, sigmaC^2)\` while rejecting EMI voltage transients:

## API & Behavioral Contract
- \`constructor(setpointC, sigmaC)\`: \`sigmaC > 0\` (throw Error if \`!(sigmaC > 0)\`).
- \`pushReading(tempC)\`: processes 0-based \`sampleIdx\` (\`0, 1, ...\`). On alarm, resets drift accumulators (preserving \`sampleIdx\`) and returns \`{ direction: 1 | -1, triggerSample: number, shiftOriginSample: number }\`; otherwise returns \`null\`.
- \`clear()\`: resets drift accumulators and \`sampleIdx\` to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`10,000\` stationary \`N(setpointC, sigmaC^2)\` readings.
2. \`0\` false alarms over \`5,000\` stationary readings with isolated 1-tick and 2-consecutive-tick \`±14 * sigmaC\` EMI arc spikes.
3. \`100%\` detection of \`±1.35 * sigmaC\` sustained biases within \`<= 70\` readings (mean delay \`<= 35\` readings, mean \`|shiftOriginSample - trueOrigin| <= 12\` readings).`,
    oracleSource: `class ThermocoupleBiasWatcher {
  constructor(setpointC, sigmaC) {
    if (!(sigmaC > 0)) throw new Error('Bad sigmaC');
    this.mu = setpointC;
    this.sd = sigmaC;
    this.clear();
  }
  clear() { this.t = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; }
  pushReading(tempC) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (tempC - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const orig = this.op;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: 1, triggerSample: t, shiftOriginSample: orig };
    }
    if (this.sn >= 11.0) {
      const orig = this.on;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: -1, triggerSample: t, shiftOriginSample: orig };
    }
    return null;
  }
}`,
    naiveDecoySource: `class ThermocoupleBiasWatcher {
  constructor() { this.buf = []; this.t = 0; }
  clear() { this.buf = []; this.t = 0; }
  pushReading() { this.t++; return null; }
}`,
    gate1Script: `
      const w = new __CandidateClass(850, 2.5);
      const rng = __makeRng(44001);
      for (let t = 0; t < 10000; t++) {
        if (w.pushReading(850 + 2.5 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const w = new __CandidateClass(850, 2.5);
      const rng = __makeRng(44002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 70) z = -14.0;
        if (t % 700 === 400 || t % 700 === 401) z = 14.0;
        if (w.pushReading(850 + 2.5 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const w = new __CandidateClass(850, 2.5);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        w.clear();
        const rng = __makeRng(84000 + ep * 617);
        const dir = ep % 2 === 0 ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 200; t++) {
          const a = w.pushReading(850 + 2.5 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (t < 100 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.triggerSample !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.direction !== dir || hit.triggerSample - 100 > 70) return 'miss_' + ep;
        sumD += (hit.triggerSample - 100);
      }
      if (sumD / 16 > 35) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const w = new __CandidateClass(850, 2.5);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        w.clear();
        const rng = __makeRng(84000 + ep * 617);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 200; t++) {
          const a = w.pushReading(850 + 2.5 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (a !== null) {
            if (t < 100 || a.triggerSample !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.shiftOriginSample;
            if (!Number.isInteger(onset) || onset < 0 || onset > t) return 'invalid_onset_' + ep;
            sumO += Math.abs(onset - 100);
            detected = true;
            break;
          }
        }
        if (!detected) return 'missing_onset_' + ep;
      }
      if (sumO / 16 > 12) return 'onset_' + (sumO / 16).toFixed(1);
      return 'ok';
    `,
  },

  // 5. Payment Processor Authorization-Rate Regime Monitor
  {
    id: 'payment-auth-rate-monitor',
    className: 'PaymentAuthRegimeMonitor',
    spec: `Implement \`class PaymentAuthRegimeMonitor\` in plain JavaScript monitoring per-minute payment authorization rates around \`N(baselineRate, tickStd^2)\` for issuer-outage or fraud-wave step-shifts while ignoring 1-to-2-minute network blip spikes:

## API & Behavioral Contract
- \`constructor(baselineRate, tickStd)\`: \`tickStd > 0\` (throw Error if \`!(tickStd > 0)\`).
- \`step(rateSample)\`: processes 0-based \`stepIndex\` (\`0, 1, ...\`). When a sustained regime shift is detected, increments internal \`shiftCount\` (\`1, 2, ...\`), resets drift accumulators (keeping \`stepIndex\` advancing), and returns \`{ sign: 1 | -1, stepIndex: number, changeStartStep: number, shiftCount: number }\`; otherwise returns \`null\`.
- \`reset()\`: resets \`stepIndex\`, \`shiftCount\`, and drift accumulators to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`20,000\` stationary \`N(baselineRate, tickStd^2)\` minutes.
2. \`0\` false alarms over \`5,000\` stationary minutes containing isolated 1-tick and 2-consecutive-tick \`±14 * tickStd\` retry-storm outlier spikes.
3. \`100%\` detection of \`±1.15 * tickStd\` sustained shifts within \`<= 75\` minutes (mean delay \`<= 32\` minutes, mean \`|changeStartStep - trueStart| <= 12\` minutes).`,
    oracleSource: `class PaymentAuthRegimeMonitor {
  constructor(baselineRate, tickStd) {
    if (!(tickStd > 0)) throw new Error('Bad std');
    this.mu = baselineRate;
    this.sd = tickStd;
    this.reset();
  }
  reset() { this.t = 0; this.cnt = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; }
  step(rateSample) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (rateSample - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const st = this.op;
      this.cnt++;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { sign: 1, stepIndex: t, changeStartStep: st, shiftCount: this.cnt };
    }
    if (this.sn >= 11.0) {
      const st = this.on;
      this.cnt++;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { sign: -1, stepIndex: t, changeStartStep: st, shiftCount: this.cnt };
    }
    return null;
  }
}`,
    naiveDecoySource: `class PaymentAuthRegimeMonitor {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.t = 0; }
  reset() { this.t = 0; }
  step(x) {
    const t = this.t++;
    if (Math.abs(x - this.mu) > 3 * this.sd) return { sign: 1, stepIndex: t, changeStartStep: t, shiftCount: 1 };
    return null;
  }
}`,
    gate1Script: `
      const m = new __CandidateClass(0.94, 0.01);
      const rng = __makeRng(55001);
      for (let t = 0; t < 20000; t++) {
        if (m.step(0.94 + 0.01 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const m = new __CandidateClass(0.94, 0.01);
      const rng = __makeRng(55002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 110) z = 14.0;
        if (t % 700 === 330 || t % 700 === 331) z = -14.0;
        if (m.step(0.94 + 0.01 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const m = new __CandidateClass(0.94, 0.01);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const rng = __makeRng(95000 + ep * 541);
        const dir = ep % 2 === 0 ? -1 : 1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          const a = m.step(0.94 + 0.01 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.stepIndex !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.sign !== dir || hit.shiftCount !== 1 || hit.stepIndex - 110 > 75) return 'miss_' + ep;
        sumD += (hit.stepIndex - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const m = new __CandidateClass(0.94, 0.01);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const rng = __makeRng(95000 + ep * 541);
        const dir = ep % 2 === 0 ? -1 : 1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = m.step(0.94 + 0.01 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.stepIndex !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.changeStartStep;
            if (!Number.isInteger(onset) || onset < 0 || onset > t) return 'invalid_onset_' + ep;
            sumO += Math.abs(onset - 110);
            detected = true;
            break;
          }
        }
        if (!detected) return 'missing_onset_' + ep;
      }
      if (sumO / 16 > 12) return 'onset_' + (sumO / 16).toFixed(1);
      return 'ok';
    `,
  },
];
