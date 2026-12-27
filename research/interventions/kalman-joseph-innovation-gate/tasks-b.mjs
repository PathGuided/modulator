// Tasks 6-10 for kalman-joseph-innovation-gate (strictly disjoint from all calibration tasks).
import { buildStandardFourGates, makeFilterImpl } from './tasks-a.mjs';

// Task 6: 3D Chirp Radar Range / Radial-Velocity / Acceleration Target Tracker
const T6_SETUP = `
  const dim = 3;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const qJerk = cfg.qJerk;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const dt2 = dt * dt, dt3 = dt2 * dt, dt4 = dt2 * dt2, dt5 = dt4 * dt;
    return {
      F: [[1, dt, 0.5 * dt2], [0, 1, dt], [0, 0, 1]],
      Q: [
        [qJerk * dt5 / 20, qJerk * dt4 / 8, qJerk * dt3 / 6],
        [qJerk * dt4 / 8, qJerk * dt3 / 3, qJerk * dt2 / 2],
        [qJerk * dt3 / 6, qJerk * dt2 / 2, qJerk * dt],
      ],
      uShift: [0, 0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.mode === 'PULSE_RANGE') return { H: [[1, 0, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.mode === 'CW_DOPPLER') return { H: [[0, 1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.chirpCouplingSec, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 7: Cloud Autoscaler RPS Level & Trend Slope Filter
const T7_SETUP = `
  const dim = 2;
  const hasTimestamp = true;
  let currentT = cfg.initTime;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const qLevel = cfg.qLevel;
  const qSlope = cfg.qSlope;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, dt], [0, 1]],
      Q: [[qLevel * dt + qSlope * dt3 / 3, qSlope * dt2 / 2], [qSlope * dt2 / 2, qSlope * dt]],
      uShift: [0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.source === 'EDGE_RPS') return { H: [[1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.source === 'QUEUE_SLOPE') return { H: [[0, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.forecastSec]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 8: 4D Surgical Catheter Tip EM + Biplane Fluoroscopy Fusion
const T8_SETUP = `
  const dim = 4;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const dampRate = cfg.viscousDamping;
  const qPos = cfg.qPos;
  const qVel = cfg.qVel;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const d = Math.exp(-dampRate * dt);
    return {
      F: [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, d, 0], [0, 0, 0, d]],
      Q: [
        [qPos * dt, 0, 0, 0],
        [0, qPos * dt, 0, 0],
        [0, 0, qVel * dt, 0],
        [0, 0, 0, qVel * dt],
      ],
      uShift: [0, 0, 0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.modality === 'EM_2D') {
      return { H: [[1, 0, 0, 0], [0, 1, 0, 0]], zVec: [[pkt.z[0]], [pkt.z[1]]], Rmat: pkt.R };
    }
    const cx = pkt.projCos, sy = pkt.projSin, tau = pkt.shutterSec;
    return { H: [[cx, sy, tau * cx, tau * sy]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 9: Seismic Borehole Tilt & Crustal Creep Rate Filter
const T9_SETUP = `
  const dim = 2;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const qCreep = cfg.qCreep;
  const pressureGain = cfg.pressureGain;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt, pkt) {
    const dp = pkt.pumpBar || 0;
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, dt], [0, 1]],
      Q: [[qCreep * dt3 / 3, qCreep * dt2 / 2], [qCreep * dt2 / 2, qCreep * dt]],
      uShift: [pressureGain * dp * dt, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.instrument === 'TILTMETER') return { H: [[1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.instrument === 'GNSS_STRAIN_RATE') return { H: [[0, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.baselineSec]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 10: 3D Precision CNC Spindle Wear & Thermal Bow Estimator
const T10_SETUP = `
  const dim = 3;
  const hasTimestamp = true;
  let currentT = cfg.initTime;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const tauBow = cfg.bowDecaySec;
  const qWear = cfg.qWear;
  const qBow = cfg.qBow;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const dt2 = dt * dt, dt3 = dt2 * dt;
    const e = Math.exp(-dt / tauBow);
    return {
      F: [[1, dt, 0], [0, 1, 0], [0, 0, e]],
      Q: [
        [qWear * dt3 / 3, qWear * dt2 / 2, 0],
        [qWear * dt2 / 2, qWear * dt, 0],
        [0, 0, qBow * dt],
      ],
      uShift: [0, 0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.gauge === 'EDDY_GAP') return { H: [[1, 0, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.gauge === 'ACOUSTIC_WEAR') return { H: [[0, 1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.dwellSec, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

export const TASKS_B = [
  {
    id: 'chirp-radar-range-accel-target-tracker',
    entryFn: 'createChirpRadarTracker',
    spec: `Implement \`function createChirpRadarTracker(cfg)\` tracking 3D radial target state \`x = [rangeM, velMps, accelMps2]\`:
- \`cfg\`: \`{ initState, initCov, qJerk, gateChi2 }\` (\`initState\` length-3, \`initCov\` 3x3, \`qJerk >= 0\`, \`gateChi2 > 0\`).
- Over \`pkt.dt >= 0\`:
  - \`F(dt) = [[1, dt, 0.5 * dt^2], [0, 1, dt], [0, 0, 1]]\`,
  - \`Q(dt) = qJerk * [[dt^5 / 20, dt^4 / 8, dt^3 / 6], [dt^4 / 8, dt^3 / 3, dt^2 / 2], [dt^3 / 6, dt^2 / 2, dt]]\`.
- \`pkt.mode\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'PULSE_RANGE'\`: observes \`rangeM\` (\`H = [[1, 0, 0]]\`).
  - \`'CW_DOPPLER'\`: observes \`velMps\` (\`H = [[0, 1, 0]]\`).
  - \`'LFMCW_CHIRP'\`: range-Doppler coupled measurement observing \`rangeM + pkt.chirpCouplingSec * velMps\` (\`H = [[1, pkt.chirpCouplingSec, 0]]\`).
- Validate against \`gateChi2\` (\`{ status: 'REJECTED', d2 }\` vs \`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\` (\`getStats() -> { accepted, rejected, stale }\`).`,
    oracleCode: makeFilterImpl('createChirpRadarTracker', T6_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createChirpRadarTracker', T6_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createChirpRadarTracker', T6_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [1000, -25, 0], initCov: [[1, 0, 0], [0, 1e4, 0], [0, 0, 1e-4]], qJerk: 1e-22, gateChi2: 9.21 }`,
      `{ dt: 10000, mode: 'LFMCW_CHIRP', chirpCouplingSec: 0.7, z: -249017.5, R: 1e-12 }`,
      `{ dt: 0, mode: 'PULSE_RANGE', z: -249000.002, R: 1.5e-5 }`,
      `{ initState: [500, -10, 0.2], initCov: [[0.5, 0, 0], [0, 0.5, 0], [0, 0, 0.05]], qJerk: 0.005, gateChi2: 9.21 }`,
      `{ dt: 1, mode: 'PULSE_RANGE', z: 999999, R: 0.4 }`,
      `{ dt: 25, mode: 'PULSE_RANGE', z: 500 - 26 * 10 + 0.5 * 26 * 26 * 0.2 + 30, R: 1.0 }`,
      `function() {
        const out = [];
        for (let i = 0; i < 30; i++) {
          const m = i % 3 === 0 ? 'PULSE_RANGE' : (i % 3 === 1 ? 'CW_DOPPLER' : 'LFMCW_CHIRP');
          out.push({ dt: 0.2, mode: m, chirpCouplingSec: 0.15, z: i === 14 ? -777777 : (m === 'CW_DOPPLER' ? -9.8 : 500 - i * 2), R: 0.5 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.05, mode: (k & 1) ? 'PULSE_RANGE' : 'LFMCW_CHIRP', chirpCouplingSec: 0.1, z: 500 - k * 0.05, R: 0.6 };
      }`,
      3,
    ),
  },
  {
    id: 'cloud-autoscaler-rps-trend-filter',
    entryFn: 'createAutoscalerTrendFilter',
    spec: `Implement \`function createAutoscalerTrendFilter(cfg)\` estimating 2D service request load & growth slope \`x = [rpsLevel, rpsSlope]\`:
- \`cfg\`: \`{ initTime, initState, initCov, qLevel, qSlope, gateChi2 }\`.
- On \`step(pkt)\`:
  - If \`pkt.t < currentTime\`, increment \`stale\` and return \`{ status: 'STALE' }\` with zero mutation.
  - Otherwise let \`dt = pkt.t - currentTime\`, advance \`currentTime = pkt.t\`, propagate with \`F(dt) = [[1, dt], [0, 1]]\` and \`Q(dt) = [[qLevel * dt + qSlope * dt^3 / 3, qSlope * dt^2 / 2], [qSlope * dt2 / 2, qSlope * dt]]\` (\`dt2 = dt * dt\`).
- \`pkt.source\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'EDGE_RPS'\`: observes \`rpsLevel\` (\`H = [[1, 0]]\`).
  - \`'QUEUE_SLOPE'\`: observes \`rpsSlope\` (\`H = [[0, 1]]\`).
  - \`'INGRESS_FORECAST'\`: observes \`rpsLevel + pkt.forecastSec * rpsSlope\` (\`H = [[1, pkt.forecastSec]]\`).
- Reject telemetry glitches exceeding \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createAutoscalerTrendFilter', T7_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createAutoscalerTrendFilter', T7_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createAutoscalerTrendFilter', T7_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initTime: 0, initState: [1000, 5], initCov: [[1, 0], [0, 1e4]], qLevel: 1e-13, qSlope: 1e-13, gateChi2: 9.21 }`,
      `{ t: 10000, source: 'INGRESS_FORECAST', forecastSec: 0.7, z: 51003.5, R: 1e-12 }`,
      `{ t: 10000, source: 'EDGE_RPS', z: 51000.002, R: 1.5e-5 }`,
      `{ initTime: 0, initState: [200, 2], initCov: [[0.5, 0], [0, 0.5]], qLevel: 0.1, qSlope: 0.05, gateChi2: 9.21 }`,
      `{ t: 1, source: 'EDGE_RPS', z: 999999, R: 0.5 }`,
      `{ t: 60, source: 'EDGE_RPS', z: 200 + 60 * 2 + 25, R: 1.0 }`,
      `function() {
        const out = [];
        let t = 0;
        for (let i = 0; i < 30; i++) {
          if (i === 4) { out.push({ t: t - 1, source: 'EDGE_RPS', z: 100, R: 1 }); continue; }
          t = t + 1;
          const src = i % 3 === 0 ? 'EDGE_RPS' : (i % 3 === 1 ? 'QUEUE_SLOPE' : 'INGRESS_FORECAST');
          out.push({ t, source: src, forecastSec: 0.5, z: i === 20 ? 500000 : (src === 'QUEUE_SLOPE' ? 2.1 : 200 + t * 2), R: 0.4 });
        }
        return out;
      }`,
      `function(k) {
        const t = (k + 1) * 0.2;
        return { t, source: (k & 1) ? 'EDGE_RPS' : 'INGRESS_FORECAST', forecastSec: 0.4, z: 200 + t * 2, R: 0.5 };
      }`,
      2,
    ),
  },
  {
    id: 'surgical-catheter-em-fluoroscopy-fusion',
    entryFn: 'createCatheterTipFilter',
    spec: `Implement \`function createCatheterTipFilter(cfg)\` estimating 4D damped catheter-tip kinematics \`x = [xMm, yMm, vxMm, vyMm]\`:
- \`cfg\`: \`{ initState, initCov, viscousDamping, qPos, qVel, gateChi2 }\` (\`initState\` length-4, \`initCov\` 4x4).
- Over \`pkt.dt >= 0\` with \`d = Math.exp(-viscousDamping * dt)\`:
  - \`F(dt) = [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, d, 0], [0, 0, 0, d]]\`,
  - \`Q(dt) = [[qPos * dt, 0, 0, 0], [0, qPos * dt, 0, 0], [0, 0, qVel * dt, 0], [0, 0, 0, qVel * dt]]\`.
- \`pkt.modality\`:
  - \`'EM_2D'\`: 2D vector \`pkt.z = [zx, zy]\` with 2x2 covariance \`pkt.R\` (\`H = [[1, 0, 0, 0], [0, 1, 0, 0]]\`).
  - \`'FLUORO_RAY'\`: 1D X-ray projection scalar \`pkt.z\` with scalar variance \`pkt.R\`, projection direction \`(pkt.projCos, pkt.projSin)\`, and shutter lead \`pkt.shutterSec\`, observing \`H = [[projCos, projSin, shutterSec * projCos, shutterSec * projSin]]\`.
- Validate against \`gateChi2\` (\`{ status: 'REJECTED', d2 }\` vs \`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createCatheterTipFilter', T8_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createCatheterTipFilter', T8_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createCatheterTipFilter', T8_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [10, 5, 1, 0.5], initCov: [[1,0,0,0],[0,1,0,0],[0,0,1e4,0],[0,0,0,1e4]], viscousDamping: 1e-10, qPos: 1e-13, qVel: 1e-13, gateChi2: 11.34 }`,
      `{ dt: 10000, modality: 'FLUORO_RAY', projCos: 1, projSin: 0, shutterSec: 0.7, z: 10010.7, R: 1e-12 }`,
      `{ dt: 0, modality: 'EM_2D', z: [10010.002, 5005], R: [[1.5e-5, 0], [0, 1.0]] }`,
      `{ initState: [5, 5, 0.2, 0.2], initCov: [[0.2,0,0,0],[0,0.2,0,0],[0,0,0.2,0],[0,0,0,0.2]], viscousDamping: 0.01, qPos: 0.1, qVel: 0.05, gateChi2: 11.34 }`,
      `{ dt: 0.5, modality: 'EM_2D', z: [9000, -9000], R: [[0.2, 0], [0, 0.2]] }`,
      `{ dt: 80, modality: 'EM_2D', z: [30, 28], R: [[1.0, 0], [0, 1.0]] }`,
      `function() {
        const out = [];
        for (let i = 0; i < 30; i++) {
          if (i % 2 === 0) out.push({ dt: 0.2, modality: 'EM_2D', z: i === 10 ? [5555, 5555] : [5 + i * 0.05, 5 + i * 0.04], R: [[0.2, 0.02], [0.02, 0.2]] });
          else out.push({ dt: 0.2, modality: 'FLUORO_RAY', projCos: 0.6, projSin: 0.8, shutterSec: 0.1, z: 7.0 + i * 0.06, R: 0.15 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.05, modality: 'FLUORO_RAY', projCos: 0.8, projSin: 0.6, shutterSec: 0.05, z: 7.0, R: 0.25 };
      }`,
      4,
    ),
  },
  {
    id: 'seismic-borehole-tilt-strain-estimator',
    entryFn: 'createBoreholeTiltFilter',
    spec: `Implement \`function createBoreholeTiltFilter(cfg)\` estimating 2D crustal deformation \`x = [tiltMicroRad, creepRate]\`:
- \`cfg\`: \`{ initState, initCov, qCreep, pressureGain, gateChi2 }\`.
- Over \`pkt.dt >= 0\` with optional injection pressure \`dp = pkt.pumpBar || 0\`:
  - \`F(dt) = [[1, dt], [0, 1]]\`, control shift \`[pressureGain * dp * dt, 0]\`,
  - \`Q(dt) = [[qCreep * dt^3 / 3, qCreep * dt^2 / 2], [qCreep * dt^2 / 2, qCreep * dt]]\`.
- \`pkt.instrument\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'TILTMETER'\`: observes \`tiltMicroRad\` (\`H = [[1, 0]]\`).
  - \`'GNSS_STRAIN_RATE'\`: observes \`creepRate\` (\`H = [[0, 1]]\`).
  - \`'LASER_INTERFEROMETER'\`: observes \`tiltMicroRad + pkt.baselineSec * creepRate\` (\`H = [[1, pkt.baselineSec]]\`).
- Reject surface-blast spikes exceeding \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createBoreholeTiltFilter', T9_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createBoreholeTiltFilter', T9_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createBoreholeTiltFilter', T9_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [12, 0.4], initCov: [[1, 0], [0, 1e4]], qCreep: 1e-13, pressureGain: 0.05, gateChi2: 9.21 }`,
      `{ dt: 10000, pumpBar: 0, instrument: 'LASER_INTERFEROMETER', baselineSec: 0.7, z: 4012.28, R: 1e-12 }`,
      `{ dt: 0, pumpBar: 0, instrument: 'TILTMETER', z: 4012.002, R: 1.5e-5 }`,
      `{ initState: [4, 0.1], initCov: [[0.3, 0], [0, 0.3]], qCreep: 0.05, pressureGain: 0.02, gateChi2: 9.21 }`,
      `{ dt: 1, pumpBar: 2, instrument: 'TILTMETER', z: -75000, R: 0.2 }`,
      `{ dt: 65, pumpBar: 1, instrument: 'TILTMETER', z: 4 + 66 * 0.1 + 22, R: 1.0 }`,
      `function() {
        const out = [];
        for (let i = 0; i < 30; i++) {
          const inst = i % 3 === 0 ? 'TILTMETER' : (i % 3 === 1 ? 'GNSS_STRAIN_RATE' : 'LASER_INTERFEROMETER');
          out.push({ dt: 0.5, pumpBar: 3, instrument: inst, baselineSec: 0.5, z: i === 8 ? 44444 : (inst === 'GNSS_STRAIN_RATE' ? 0.11 : 4 + i * 0.1), R: 0.3 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.1, pumpBar: 1, instrument: (k & 1) ? 'TILTMETER' : 'LASER_INTERFEROMETER', baselineSec: 0.3, z: 5.0, R: 0.4 };
      }`,
      2,
    ),
  },
  {
    id: 'precision-cnc-spindle-wear-kalman',
    entryFn: 'createSpindleWearKalman',
    spec: `Implement \`function createSpindleWearKalman(cfg)\` estimating 3D CNC toolpath error \`x = [wearOffsetUm, wearRateUmPerSec, thermalBowUm]\`:
- \`cfg\`: \`{ initTime, initState, initCov, bowDecaySec, qWear, qBow, gateChi2 }\` (\`initState\` length-3, \`initCov\` 3x3).
- On \`step(pkt)\`:
  - If \`pkt.t < currentTime\`, increment \`stale\` and return \`{ status: 'STALE' }\` with zero mutation.
  - Otherwise let \`dt = pkt.t - currentTime\`, advance \`currentTime = pkt.t\`, and propagate with \`e = Math.exp(-dt / bowDecaySec)\`:
    - \`F(dt) = [[1, dt, 0], [0, 1, 0], [0, 0, e]]\`,
    - \`Q(dt) = [[qWear * dt^3 / 3, qWear * dt^2 / 2, 0], [qWear * dt2 / 2, qWear * dt, 0], [0, 0, qBow * dt]]\` (\`dt2 = dt * dt\`).
- \`pkt.gauge\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'EDDY_GAP'\`: observes total instantaneous tip offset \`wearOffsetUm + thermalBowUm\` (\`H = [[1, 0, 1]]\`).
  - \`'ACOUSTIC_WEAR'\`: observes \`wearRateUmPerSec\` (\`H = [[0, 1, 0]]\`).
  - \`'LASER_TOUCHOFF'\`: observes \`wearOffsetUm + pkt.dwellSec * wearRateUmPerSec + thermalBowUm\` (\`H = [[1, pkt.dwellSec, 1]]\`).
- Reject chip-debris glitches exceeding \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createSpindleWearKalman', T10_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createSpindleWearKalman', T10_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createSpindleWearKalman', T10_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initTime: 0, initState: [2, 0.05, 1], initCov: [[1, 0, 0], [0, 1e4, 0], [0, 0, 1e-4]], bowDecaySec: 1e9, qWear: 1e-13, qBow: 1e-13, gateChi2: 9.21 }`,
      `{ t: 10000, gauge: 'LASER_TOUCHOFF', dwellSec: 0.7, z: 503.035, R: 1e-12 }`,
      `{ t: 10000, gauge: 'EDDY_GAP', z: 503.002, R: 1.5e-5 }`,
      `{ initTime: 0, initState: [1, 0.02, 0.5], initCov: [[0.2, 0, 0], [0, 0.2, 0], [0, 0, 0.1]], bowDecaySec: 300, qWear: 0.04, qBow: 0.02, gateChi2: 9.21 }`,
      `{ t: 1, gauge: 'EDDY_GAP', z: 50000, R: 0.2 }`,
      `{ t: 60, gauge: 'EDDY_GAP', z: 22.0, R: 1.0 }`,
      `function() {
        const out = [];
        let t = 0;
        for (let i = 0; i < 30; i++) {
          if (i === 6) { out.push({ t: t - 0.5, gauge: 'EDDY_GAP', z: 0, R: 1 }); continue; }
          t = t + 0.5;
          const g = i % 3 === 0 ? 'EDDY_GAP' : (i % 3 === 1 ? 'ACOUSTIC_WEAR' : 'LASER_TOUCHOFF');
          out.push({ t, gauge: g, dwellSec: 0.4, z: i === 16 ? -88888 : (g === 'ACOUSTIC_WEAR' ? 0.025 : 1.5 + t * 0.02), R: 0.25 });
        }
        return out;
      }`,
      `function(k) {
        const t = (k + 1) * 0.1;
        return { t, gauge: (k & 1) ? 'EDDY_GAP' : 'LASER_TOUCHOFF', dwellSec: 0.25, z: 2.0, R: 0.4 };
      }`,
      3,
    ),
  },
];
