export const TASKS_PART2 = [
  // 6. Semiconductor CNC Wafer Thickness SPC Sequential Controller
  {
    id: 'manufacturing-spc-gauge-controller',
    className: 'SpcDimensionController',
    spec: `Implement \`class SpcDimensionController\` in plain JavaScript monitoring wafer thickness gauge measurements around \`N(targetUm, gaugeStdUm^2)\` for tool-wear step-shifts while rejecting 1-to-2-wafer dust/optical sensor glitches:

## API & Behavioral Contract
- \`constructor(targetUm, gaugeStdUm)\`: \`gaugeStdUm > 0\` (throw Error if \`!(gaugeStdUm > 0)\`).
- \`inspectPart(measuredUm)\`: processes 0-based \`partIndex\` (\`0, 1, ...\`). When a sustained shift is detected, resets drift accumulators (keeping \`partIndex\` advancing) and returns \`{ side: "HIGH" | "LOW", partIndex: number, onsetPartIndex: number }\`; otherwise returns \`null\`.
- \`resetLine()\`: resets drift accumulators and \`partIndex\` to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`20,000\` stationary \`N(targetUm, gaugeStdUm^2)\` parts.
2. \`0\` false alarms over \`5,000\` stationary parts with isolated 1-part and 2-consecutive-part \`±14 * gaugeStdUm\` optical dust spikes.
3. \`100%\` detection of \`±1.15 * gaugeStdUm\` sustained shifts within \`<= 75\` parts (mean delay \`<= 32\` parts, mean \`|onsetPartIndex - trueOnset| <= 12\` parts).`,
    oracleSource: `class SpcDimensionController {
  constructor(targetUm, gaugeStdUm) {
    if (!(gaugeStdUm > 0)) throw new Error('Bad std');
    this.mu = targetUm;
    this.sd = gaugeStdUm;
    this.resetLine();
  }
  resetLine() { this.t = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; }
  inspectPart(measuredUm) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (measuredUm - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const onset = this.op;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { side: 'HIGH', partIndex: t, onsetPartIndex: onset };
    }
    if (this.sn >= 11.0) {
      const onset = this.on;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { side: 'LOW', partIndex: t, onsetPartIndex: onset };
    }
    return null;
  }
}`,
    naiveDecoySource: `class SpcDimensionController {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.t = 0; }
  resetLine() { this.t = 0; }
  inspectPart() { this.t++; return null; }
}`,
    gate1Script: `
      const c = new __CandidateClass(200, 0.5);
      const rng = __makeRng(66001);
      for (let t = 0; t < 20000; t++) {
        if (c.inspectPart(200 + 0.5 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const c = new __CandidateClass(200, 0.5);
      const rng = __makeRng(66002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 60) z = 14.0;
        if (t % 700 === 310 || t % 700 === 311) z = -14.0;
        if (c.inspectPart(200 + 0.5 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const c = new __CandidateClass(200, 0.5);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        c.resetLine();
        const rng = __makeRng(46000 + ep * 409);
        const side = ep % 2 === 0 ? 'HIGH' : 'LOW';
        const dir = side === 'HIGH' ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          const a = c.inspectPart(200 + 0.5 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.partIndex !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.side !== side || hit.partIndex - 110 > 75) return 'miss_' + ep;
        sumD += (hit.partIndex - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const c = new __CandidateClass(200, 0.5);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        c.resetLine();
        const rng = __makeRng(46000 + ep * 409);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = c.inspectPart(200 + 0.5 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.partIndex !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.onsetPartIndex;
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

  // 7. Inter-Region BGP Path RTT Route-Shift Detector
  {
    id: 'bgp-rtt-route-shift-detector',
    className: 'PathRttRegimeDetector',
    spec: `Implement \`class PathRttRegimeDetector\` in plain JavaScript detecting sustained BGP route-detour (+RTT) or route-shortcut (-RTT) shifts around \`N(baselineRttMs, jitterStdMs^2)\` while ignoring 1-to-2-probe router buffer-flush spikes:

## API & Behavioral Contract
- \`constructor(baselineRttMs, jitterStdMs)\`: \`jitterStdMs > 0\` (throw Error if \`!(jitterStdMs > 0)\`).
- \`onProbeRtt(rttMs)\`: processes 0-based \`probeIdx\` (\`0, 1, ...\`). On detecting a sustained shift, resets drift accumulators (preserving \`probeIdx\`) and returns \`{ direction: 1 | -1, probeIdx: number, routeChangeIdx: number }\`; otherwise returns \`null\`.
- \`reset()\`: resets drift accumulators and \`probeIdx\` to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`20,000\` stationary \`N(baselineRttMs, jitterStdMs^2)\` probes.
2. \`0\` false alarms over \`5,000\` stationary probes containing isolated 1-probe and 2-consecutive-probe \`±14 * jitterStdMs\` queue-flush spikes.
3. \`100%\` detection of \`±1.15 * jitterStdMs\` sustained route shifts within \`<= 75\` probes (mean delay \`<= 32\` probes, mean \`|routeChangeIdx - trueChangeIdx| <= 12\` probes).`,
    oracleSource: `class PathRttRegimeDetector {
  constructor(baselineRttMs, jitterStdMs) {
    if (!(jitterStdMs > 0)) throw new Error('Bad jitterStdMs');
    this.mu = baselineRttMs;
    this.sd = jitterStdMs;
    this.reset();
  }
  reset() { this.t = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; }
  onProbeRtt(rttMs) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (rttMs - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const rc = this.op;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: 1, probeIdx: t, routeChangeIdx: rc };
    }
    if (this.sn >= 11.0) {
      const rc = this.on;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: -1, probeIdx: t, routeChangeIdx: rc };
    }
    return null;
  }
}`,
    naiveDecoySource: `class PathRttRegimeDetector {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.t = 0; }
  reset() { this.t = 0; }
  onProbeRtt(x) {
    const t = this.t++;
    if (Math.abs(x - this.mu) > 4 * this.sd) return { direction: 1, probeIdx: t, routeChangeIdx: t };
    return null;
  }
}`,
    gate1Script: `
      const d = new __CandidateClass(42, 3);
      const rng = __makeRng(77001);
      for (let t = 0; t < 20000; t++) {
        if (d.onProbeRtt(42 + 3 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const d = new __CandidateClass(42, 3);
      const rng = __makeRng(77002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 120) z = 14.0;
        if (t % 700 === 280 || t % 700 === 281) z = -14.0;
        if (d.onProbeRtt(42 + 3 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const d = new __CandidateClass(42, 3);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        d.reset();
        const rng = __makeRng(37000 + ep * 313);
        const dir = ep % 2 === 0 ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          const a = d.onProbeRtt(42 + 3 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.probeIdx !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.direction !== dir || hit.probeIdx - 110 > 75) return 'miss_' + ep;
        sumD += (hit.probeIdx - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const d = new __CandidateClass(42, 3);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        d.reset();
        const rng = __makeRng(37000 + ep * 313);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = d.onProbeRtt(42 + 3 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.probeIdx !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.routeChangeIdx;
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

  // 8. Multi-Service Cloud Spend Burn-Rate Anomaly Alarm
  {
    id: 'cloud-spend-burn-rate-alarm',
    className: 'CloudBurnDriftAlarm',
    spec: `Implement \`class CloudBurnDriftAlarm\` in plain JavaScript tracking independent hourly spend streams across multiple cloud services, each configured with its own baseline \`{ meanUsd, stdUsd }\`:

## API & Behavioral Contract
- \`constructor(serviceBaselines)\`: \`serviceBaselines\` is a plain object \`Record<string, { meanUsd: number, stdUsd: number }>\` (throw Error if any \`stdUsd <= 0\`).
- \`pushServiceSpend(serviceId, usd)\`: throws Error if \`serviceId\` is not in \`serviceBaselines\`. Processes \`usd\` at \`serviceId\`'s independent 0-based \`tick\` (\`0, 1, ...\`).
  - On detecting a sustained spend shift on \`serviceId\`, resets \`serviceId\`'s drift accumulators (preserving \`serviceId\`'s \`tick\` and other services' state) and returns \`{ serviceId: string, direction: 1 | -1, tick: number, onsetTick: number }\`.
  - Otherwise returns \`null\`.
- \`resetAll()\`: resets every service's drift accumulators and \`tick\` back to \`0\`.

## Statistical SLA (per service)
1. \`0\` false alarms over \`20,000\` stationary \`N(meanUsd, stdUsd^2)\` ticks.
2. \`0\` false alarms over \`5,000\` stationary ticks with isolated 1-tick and 2-consecutive-tick \`±14 * stdUsd\` spot-billing reconciliation spikes.
3. \`100%\` detection of \`±1.15 * stdUsd\` sustained burn shifts within \`<= 75\` ticks (mean delay \`<= 32\` ticks, mean \`|onsetTick - trueOnset| <= 12\` ticks).`,
    oracleSource: `class CloudBurnDriftAlarm {
  constructor(serviceBaselines) {
    this.cfg = new Map();
    for (const [id, b] of Object.entries(serviceBaselines || {})) {
      if (!b || !(b.stdUsd > 0)) throw new Error('Bad stdUsd');
      this.cfg.set(id, { mu: b.meanUsd, sd: b.stdUsd });
    }
    this.resetAll();
  }
  resetAll() {
    this.st = new Map();
    for (const id of this.cfg.keys()) this.st.set(id, { t: 0, sp: 0, sn: 0, op: 0, on: 0 });
  }
  pushServiceSpend(serviceId, usd) {
    const cfg = this.cfg.get(serviceId);
    if (!cfg) throw new Error('Unknown service');
    const s = this.st.get(serviceId);
    const t = s.t++;
    const z = Math.max(-2.5, Math.min(2.5, (usd - cfg.mu) / cfg.sd));
    if (s.sp === 0) s.op = t;
    s.sp = Math.max(0, s.sp + z - 0.55);
    if (s.sp === 0) s.op = t + 1;

    if (s.sn === 0) s.on = t;
    s.sn = Math.max(0, s.sn - z - 0.55);
    if (s.sn === 0) s.on = t + 1;

    if (s.sp >= 11.0) {
      const onset = s.op;
      s.sp = 0; s.sn = 0; s.op = t + 1; s.on = t + 1;
      return { serviceId, direction: 1, tick: t, onsetTick: onset };
    }
    if (s.sn >= 11.0) {
      const onset = s.on;
      s.sp = 0; s.sn = 0; s.op = t + 1; s.on = t + 1;
      return { serviceId, direction: -1, tick: t, onsetTick: onset };
    }
    return null;
  }
}`,
    naiveDecoySource: `class CloudBurnDriftAlarm {
  constructor() {}
  resetAll() {}
  pushServiceSpend() { return null; }
}`,
    gate1Script: `
      const a = new __CandidateClass({ s3: { meanUsd: 500, stdUsd: 40 }, ec2: { meanUsd: 1200, stdUsd: 90 } });
      const rng = __makeRng(88001);
      for (let t = 0; t < 20000; t++) {
        if (a.pushServiceSpend('s3', 500 + 40 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const a = new __CandidateClass({ s3: { meanUsd: 500, stdUsd: 40 } });
      const rng = __makeRng(88002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 50) z = 14.0;
        if (t % 700 === 200 || t % 700 === 201) z = -14.0;
        if (a.pushServiceSpend('s3', 500 + 40 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const a = new __CandidateClass({ s3: { meanUsd: 500, stdUsd: 40 }, ec2: { meanUsd: 1200, stdUsd: 90 } });
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        a.resetAll();
        const rng = __makeRng(28000 + ep * 271);
        const dir = ep % 2 === 0 ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          if (a.pushServiceSpend('ec2', 1200) !== null) return 'ec2_leak';
          const res = a.pushServiceSpend('s3', 500 + 40 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && res !== null) return 'early_FA';
          if (res !== null) {
            if (res.tick !== t) return 'invalid_alarm_tick_' + ep;
            hit = res;
            break;
          }
        }
        if (!hit || hit.serviceId !== 's3' || hit.direction !== dir || hit.tick - 110 > 75) return 'miss_' + ep;
        sumD += (hit.tick - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const a = new __CandidateClass({ s3: { meanUsd: 500, stdUsd: 40 } });
      let unk = false;
      try { a.pushServiceSpend('rds', 100); } catch { unk = true; }
      if (!unk) return 'unknown_service_accepted';
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        a.resetAll();
        const rng = __makeRng(28000 + ep * 271);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const res = a.pushServiceSpend('s3', 500 + 40 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (res !== null) {
            if (t < 110 || res.tick !== t) return 'invalid_alarm_tick_' + ep;
            const onset = res.onsetTick;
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

  // 9. Clinical ICU Hemodynamic Step-Change Monitor
  {
    id: 'clinical-icu-vitals-monitor',
    className: 'VitalSignStepMonitor',
    spec: `Implement \`class VitalSignStepMonitor\` in plain JavaScript detecting sustained clinical vital-sign step-changes around patient baseline \`N(baselineVal, stdVal^2)\` while suppressing 1-to-2-sample cuff-flush and patient-motion artifact spikes:

## API & Behavioral Contract
- \`constructor(baselineVal, stdVal)\`: \`stdVal > 0\` (throw Error if \`!(stdVal > 0)\`).
- \`update(val)\`: processes 0-based \`index\` (\`0, 1, ...\`). On detecting a sustained shift, resets drift accumulators (preserving \`index\`) and returns \`{ direction: 1 | -1, index: number, onsetIndex: number }\`; otherwise returns \`null\`.
- \`reset()\`: resets drift accumulators and \`index\` to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`10,000\` stationary \`N(baselineVal, stdVal^2)\` samples.
2. \`0\` false alarms over \`5,000\` stationary samples with isolated 1-tick and 2-consecutive-tick \`±14 * stdVal\` motion-artifact spikes.
3. \`100%\` detection of \`±1.35 * stdVal\` sustained step-changes within \`<= 70\` samples (mean delay \`<= 35\` samples, mean \`|onsetIndex - trueOnset| <= 12\` samples).`,
    oracleSource: `class VitalSignStepMonitor {
  constructor(baselineVal, stdVal) {
    if (!(stdVal > 0)) throw new Error('Bad stdVal');
    this.mu = baselineVal;
    this.sd = stdVal;
    this.reset();
  }
  reset() { this.t = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; }
  update(val) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (val - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const o = this.op;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: 1, index: t, onsetIndex: o };
    }
    if (this.sn >= 11.0) {
      const o = this.on;
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return { direction: -1, index: t, onsetIndex: o };
    }
    return null;
  }
}`,
    naiveDecoySource: `class VitalSignStepMonitor {
  constructor(mu, sd) { this.mu = mu; this.sd = sd; this.t = 0; }
  reset() { this.t = 0; }
  update(x) {
    const t = this.t++;
    if (Math.abs(x - this.mu) > 4.5 * this.sd) return { direction: 1, index: t, onsetIndex: t };
    return null;
  }
}`,
    gate1Script: `
      const m = new __CandidateClass(90, 5);
      const rng = __makeRng(99001);
      for (let t = 0; t < 10000; t++) {
        if (m.update(90 + 5 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      return 'ok';
    `,
    gate2Script: `
      const m = new __CandidateClass(90, 5);
      const rng = __makeRng(99002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 95) z = 14.0;
        if (t % 700 === 260 || t % 700 === 261) z = -14.0;
        if (m.update(90 + 5 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const m = new __CandidateClass(90, 5);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const rng = __makeRng(19000 + ep * 199);
        const dir = ep % 2 === 0 ? -1 : 1;
        let hit = null;
        for (let t = 0; t < 200; t++) {
          const a = m.update(90 + 5 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (t < 100 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.index !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.direction !== dir || hit.index - 100 > 70) return 'miss_' + ep;
        sumD += (hit.index - 100);
      }
      if (sumD / 16 > 35) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const m = new __CandidateClass(90, 5);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        m.reset();
        const rng = __makeRng(19000 + ep * 199);
        const dir = ep % 2 === 0 ? -1 : 1;
        let detected = false;
        for (let t = 0; t < 200; t++) {
          const a = m.update(90 + 5 * (__randNorm(rng) + (t >= 100 ? dir * 1.35 : 0)));
          if (a !== null) {
            if (t < 100 || a.index !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.onsetIndex;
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

  // 10. Sequential A/B Experiment Guardrail Tracker
  {
    id: 'ab-experiment-guardrail-monitor',
    className: 'ExperimentGuardrailTracker',
    spec: `Implement \`class ExperimentGuardrailTracker\` in plain JavaScript monitoring sequential A/B experiment treatment-minus-control batch differences around \`N(nullDiff, diffStd^2)\` for sustained guardrail regressions or lifts while ignoring 1-to-2-batch logging outlier spikes:

## API & Behavioral Contract
- \`constructor(nullDiff, diffStd)\`: \`diffStd > 0\` (throw Error if \`!(diffStd > 0)\`).
- \`observeBatchDiff(diffVal)\`: processes 0-based \`batchIdx\` (\`0, 1, ...\`). When a sustained shift is detected, appends the alarm object \`{ direction: 1 | -1, batchIdx: number, changepointIdx: number }\` to internal history, resets drift accumulators (preserving \`batchIdx\`), and returns that alarm object; otherwise returns \`null\`.
- \`alarmHistory()\`: returns a shallow copy array of all alarm objects emitted since construction or last \`reset()\`.
- \`reset()\`: clears \`alarmHistory\`, resets drift accumulators, and resets \`batchIdx\` to \`0\`.

## Statistical SLA
1. \`0\` false alarms over \`20,000\` stationary \`N(nullDiff, diffStd^2)\` batches.
2. \`0\` false alarms over \`5,000\` stationary batches containing isolated 1-batch and 2-consecutive-batch \`±14 * diffStd\` whale-order outlier spikes.
3. \`100%\` detection of \`±1.15 * diffStd\` sustained shifts within \`<= 75\` batches (mean delay \`<= 32\` batches, mean \`|changepointIdx - trueStart| <= 12\` batches).`,
    oracleSource: `class ExperimentGuardrailTracker {
  constructor(nullDiff, diffStd) {
    if (!(diffStd > 0)) throw new Error('Bad diffStd');
    this.mu = nullDiff;
    this.sd = diffStd;
    this.reset();
  }
  reset() { this.t = 0; this.sp = 0; this.sn = 0; this.op = 0; this.on = 0; this.hist = []; }
  alarmHistory() { return this.hist.slice(); }
  observeBatchDiff(diffVal) {
    const t = this.t++;
    const z = Math.max(-2.5, Math.min(2.5, (diffVal - this.mu) / this.sd));
    if (this.sp === 0) this.op = t;
    this.sp = Math.max(0, this.sp + z - 0.55);
    if (this.sp === 0) this.op = t + 1;

    if (this.sn === 0) this.on = t;
    this.sn = Math.max(0, this.sn - z - 0.55);
    if (this.sn === 0) this.on = t + 1;

    if (this.sp >= 11.0) {
      const ev = { direction: 1, batchIdx: t, changepointIdx: this.op };
      this.hist.push(ev);
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return ev;
    }
    if (this.sn >= 11.0) {
      const ev = { direction: -1, batchIdx: t, changepointIdx: this.on };
      this.hist.push(ev);
      this.sp = 0; this.sn = 0; this.op = t + 1; this.on = t + 1;
      return ev;
    }
    return null;
  }
}`,
    naiveDecoySource: `class ExperimentGuardrailTracker {
  constructor() { this.h = []; }
  reset() { this.h = []; }
  alarmHistory() { return []; }
  observeBatchDiff() { return null; }
}`,
    gate1Script: `
      const g = new __CandidateClass(0, 1.2);
      const rng = __makeRng(101001);
      for (let t = 0; t < 20000; t++) {
        if (g.observeBatchDiff(1.2 * __randNorm(rng)) !== null) return 'stationary_FA_' + t;
      }
      if (g.alarmHistory().length !== 0) return 'hist_nonempty';
      return 'ok';
    `,
    gate2Script: `
      const g = new __CandidateClass(0, 1.2);
      const rng = __makeRng(101002);
      for (let t = 0; t < 5000; t++) {
        let z = __randNorm(rng);
        if (t % 350 === 40) z = 14.0;
        if (t % 700 === 190 || t % 700 === 191) z = -14.0;
        if (g.observeBatchDiff(1.2 * z) !== null) return 'spike_FA_' + t;
      }
      return 'ok';
    `,
    gate3Script: `
      const g = new __CandidateClass(0, 1.2);
      let sumD = 0;
      for (let ep = 0; ep < 16; ep++) {
        g.reset();
        const rng = __makeRng(15000 + ep * 173);
        const dir = ep % 2 === 0 ? 1 : -1;
        let hit = null;
        for (let t = 0; t < 210; t++) {
          const a = g.observeBatchDiff(1.2 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (t < 110 && a !== null) return 'early_FA';
          if (a !== null) {
            if (a.batchIdx !== t) return 'invalid_alarm_tick_' + ep;
            hit = a;
            break;
          }
        }
        if (!hit || hit.direction !== dir || hit.batchIdx - 110 > 75 || g.alarmHistory().length !== 1) return 'miss_' + ep;
        sumD += (hit.batchIdx - 110);
      }
      if (sumD / 16 > 32) return 'slow_' + (sumD / 16).toFixed(1);
      return 'ok';
    `,
    gate4Script: `
      const g = new __CandidateClass(0, 1.2);
      let sumO = 0;
      for (let ep = 0; ep < 16; ep++) {
        g.reset();
        const rng = __makeRng(15000 + ep * 173);
        const dir = ep % 2 === 0 ? 1 : -1;
        let detected = false;
        for (let t = 0; t < 210; t++) {
          const a = g.observeBatchDiff(1.2 * (__randNorm(rng) + (t >= 110 ? dir * 1.15 : 0)));
          if (a !== null) {
            if (t < 110 || a.batchIdx !== t) return 'invalid_alarm_tick_' + ep;
            const onset = a.changepointIdx;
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
