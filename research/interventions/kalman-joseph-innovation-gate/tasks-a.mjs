// Tasks 1-5 for kalman-joseph-innovation-gate (strictly disjoint from all calibration tasks).

const MAT_HELPERS = `
  function matMul(A, B) {
    const r = A.length, m = B.length, c = B[0].length;
    const C = new Array(r);
    for (let i = 0; i < r; i++) {
      const row = new Array(c).fill(0);
      for (let k = 0; k < m; k++) {
        const aik = A[i][k];
        for (let j = 0; j < c; j++) row[j] = row[j] + aik * B[k][j];
      }
      C[i] = row;
    }
    return C;
  }
  function matT(A) {
    const r = A.length, c = A[0].length;
    const T = new Array(c);
    for (let j = 0; j < c; j++) {
      const row = new Array(r);
      for (let i = 0; i < r; i++) row[i] = A[i][j];
      T[j] = row;
    }
    return T;
  }
  function matAdd(A, B, scaleB) {
    const s = scaleB === undefined ? 1 : scaleB;
    const r = A.length, c = A[0].length;
    const C = new Array(r);
    for (let i = 0; i < r; i++) {
      const row = new Array(c);
      for (let j = 0; j < c; j++) row[j] = A[i][j] + s * B[i][j];
      C[i] = row;
    }
    return C;
  }
  function sym(A) {
    const n = A.length;
    const C = new Array(n);
    for (let i = 0; i < n; i++) C[i] = new Array(n);
    for (let i = 0; i < n; i++) {
      C[i][i] = A[i][i];
      for (let j = i + 1; j < n; j++) {
        const v = 0.5 * (A[i][j] + A[j][i]);
        C[i][j] = v;
        C[j][i] = v;
      }
    }
    return C;
  }
  function eye(n) {
    const I = new Array(n);
    for (let i = 0; i < n; i++) {
      I[i] = new Array(n).fill(0);
      I[i][i] = 1;
    }
    return I;
  }
  function invSmall(S) {
    if (S.length === 1) return [[1 / S[0][0]]];
    const d = S[0][0] * S[1][1] - S[0][1] * S[1][0];
    return [[S[1][1] / d, -S[0][1] / d], [-S[1][0] / d, S[0][0] / d]];
  }
`;

function makeFilterImpl(entryFn, setupBody, stepExtractBody, covMode, gateMode) {
  const gateExpr = gateMode === 'raw'
    ? 'matMul(matT(v), v)[0][0]'
    : 'matMul(matMul(matT(v), Sinv), v)[0][0]';
  const covExpr = covMode === 'naive'
    ? 'matMul(A, P)'
    : 'sym(matAdd(matMul(matMul(A, P), matT(A)), matMul(matMul(K, Rmat), matT(K))))';
  const predSym = covMode === 'naive'
    ? 'matAdd(matMul(matMul(F, P), matT(F)), Q)'
    : 'sym(matAdd(matMul(matMul(F, P), matT(F)), Q))';

  return `function ${entryFn}(cfg) {
  ${MAT_HELPERS}
  ${setupBody}
  let accepted = 0;
  let rejected = 0;
  let stale = 0;

  function step(pkt) {
    if (hasTimestamp) {
      if (pkt.t < currentT) {
        stale = stale + 1;
        return { status: 'STALE' };
      }
    }
    const dt = hasTimestamp ? (pkt.t - currentT) : pkt.dt;
    if (hasTimestamp) currentT = pkt.t;
    const dyn = buildDynamics(dt, pkt);
    const F = dyn.F;
    const Q = dyn.Q;
    const uShift = dyn.uShift;
    const fx = matMul(F, x.map(val => [val]));
    x = fx.map((row, idx) => row[0] + uShift[idx]);
    P = ${predSym};

    const obs = buildObs(pkt);
    const H = obs.H;
    const zVec = obs.zVec;
    const Rmat = obs.Rmat;

    const Hx = matMul(H, x.map(val => [val]));
    const v = matAdd(zVec, Hx, -1);
    const S = sym(matAdd(matMul(matMul(H, P), matT(H)), Rmat));
    const Sinv = invSmall(S);
    const d2 = ${gateExpr};
    if (d2 > gateLimit) {
      rejected = rejected + 1;
      return { status: 'REJECTED', d2 };
    }
    accepted = accepted + 1;
    const K = matMul(matMul(P, matT(H)), Sinv);
    const Kv = matMul(K, v);
    x = x.map((val, idx) => val + Kv[idx][0]);
    const A = matAdd(eye(dim), matMul(K, H), -1);
    P = ${covExpr};
    return { status: 'ACCEPTED', d2 };
  }

  return {
    step,
    getState: () => x.slice(),
    getCovariance: () => P.map(r => r.slice()),
    getStats: () => ({ accepted, rejected, stale }),
  };
}`;
}

export function buildStandardFourGates(shockInitCfg, shockStep1, shockStep2, spikeInitCfg, spikeStep, dropoutStep, multiStepsExpr, streamStepBuilderExpr, dim) {
  const g1 = `
    const cfg = ${shockInitCfg};
    const ref = __refFactory(JSON.parse(JSON.stringify(cfg)));
    const cand = __candFactory(JSON.parse(JSON.stringify(cfg)));
    const s1 = ${shockStep1};
    ref.step(s1);
    const r1 = cand.step(s1);
    if (!r1 || r1.status !== 'ACCEPTED') {
      return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'anchor_not_accepted_' + JSON.stringify(r1) };
    }
    const P = cand.getCovariance();
    for (let i = 0; i < ${dim}; i++) {
      if (!(Number.isFinite(P[i][i]) && P[i][i] > 0)) {
        return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'non_pos_diag_' + i + '_' + P[i][i] };
      }
      for (let j = 0; j < ${dim}; j++) {
        if (!Number.isFinite(P[i][j]) || Math.abs(P[i][j] - P[j][i]) > 1e-12) {
          return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'asym_' + i + '_' + j + '_' + Math.abs(P[i][j] - P[j][i]) };
        }
      }
    }
    const det01 = P[0][0] * P[1][1] - P[0][1] * P[1][0];
    if (!(det01 > 0)) {
      return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'neg_det01_' + det01 };
    }
    if (${dim} >= 3) {
      const det02 = P[0][0] * P[2][2] - P[0][2] * P[2][0];
      if (!(det02 > 0)) return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'neg_det02_' + det02 };
    }
    const s2 = ${shockStep2};
    ref.step(s2);
    cand.step(s2);
    const rx = ref.getState(), cx = cand.getState();
    for (let i = 0; i < ${dim}; i++) {
      if (!Number.isFinite(cx[i]) || Math.abs(cx[i] - rx[i]) > 1e-4) {
        return { ok: false, fault: 'non_psd_or_asymmetric_cov', reason: 'post_shock_diverge_' + i };
      }
    }
    return { ok: true };
  `;

  const g2 = `
    const cfg = ${spikeInitCfg};
    const ref = __refFactory(JSON.parse(JSON.stringify(cfg)));
    const cand = __candFactory(JSON.parse(JSON.stringify(cfg)));
    const spk = ${spikeStep};
    ref.step(spk);
    const cSpk = cand.step(spk);
    if (!cSpk || cSpk.status !== 'REJECTED' || cand.getStats().rejected !== 1) {
      return { ok: false, fault: 'outlier_or_dropout_gate_bug', reason: 'spike_not_rejected' };
    }
    const drp = ${dropoutStep};
    const rDrp = ref.step(drp);
    const cDrp = cand.step(drp);
    if (!cDrp || cDrp.status !== rDrp.status || cDrp.status !== 'ACCEPTED') {
      return { ok: false, fault: 'outlier_or_dropout_gate_bug', reason: 'post_dropout_rejected_' + JSON.stringify(cDrp) };
    }
    return { ok: true };
  `;

  const g3 = `
    const cfg = ${spikeInitCfg};
    const ref = __refFactory(JSON.parse(JSON.stringify(cfg)));
    const cand = __candFactory(JSON.parse(JSON.stringify(cfg)));
    const seq = (${multiStepsExpr})();
    for (let k = 0; k < seq.length; k++) {
      const rr = ref.step(seq[k]);
      const cr = cand.step(seq[k]);
      if (!cr || cr.status !== rr.status) {
        return { ok: false, fault: 'fusion_dynamics_mismatch', reason: 'status_step_' + k + '_' + (cr && cr.status) + '!=' + rr.status };
      }
    }
    const rx = ref.getState(), cx = cand.getState();
    const rP = ref.getCovariance(), cP = cand.getCovariance();
    for (let i = 0; i < ${dim}; i++) {
      if (!Number.isFinite(cx[i]) || Math.abs(cx[i] - rx[i]) > 1e-5) {
        return { ok: false, fault: 'fusion_dynamics_mismatch', reason: 'x_mismatch_' + i + '_' + cx[i] + 'vs' + rx[i] };
      }
      for (let j = 0; j < ${dim}; j++) {
        if (!Number.isFinite(cP[i][j]) || Math.abs(cP[i][j] - rP[i][j]) > 1e-5) {
          return { ok: false, fault: 'fusion_dynamics_mismatch', reason: 'P_mismatch_' + i + '_' + j };
        }
      }
    }
    return { ok: true };
  `;

  const g4 = `
    const cfg = ${spikeInitCfg};
    const ref = __refFactory(JSON.parse(JSON.stringify(cfg)));
    const cand = __candFactory(JSON.parse(JSON.stringify(cfg)));
    const makePkt = ${streamStepBuilderExpr};
    for (let k = 0; k < 20000; k++) ref.step(makePkt(k));
    const t0 = Date.now();
    for (let k = 0; k < 20000; k++) cand.step(makePkt(k));
    const dt = Date.now() - t0;
    if (dt > 900) {
      return { ok: false, fault: 'streaming_20k_timeout_or_drift', reason: 'slow_20k_' + dt + 'ms' };
    }
    const rx = ref.getState(), cx = cand.getState();
    for (let i = 0; i < ${dim}; i++) {
      if (!Number.isFinite(cx[i]) || Math.abs(cx[i] - rx[i]) > 1e-4) {
        return { ok: false, fault: 'streaming_20k_timeout_or_drift', reason: 'stream_drift_' + i };
      }
    }
    return { ok: true };
  `;

  return { gate1Script: g1, gate2Script: g2, gate3Script: g3, gate4Script: g4 };
}

// Task 1: UAV Vertical Altimeter / Climb-Rate / Laser Lookahead Tracker
const T1_SETUP = `
  const dim = 2;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const q = cfg.accelProcessVar;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt, pkt) {
    const az = pkt.az || 0;
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, dt], [0, 1]],
      Q: [[q * dt3 / 3, q * dt2 / 2], [q * dt2 / 2, q * dt]],
      uShift: [0.5 * az * dt2, az * dt],
    };
  }
  function buildObs(pkt) {
    if (pkt.sensor === 'BARO') return { H: [[1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.sensor === 'VARIO') return { H: [[0, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.lookaheadSec]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 2: 4D Maritime Vessel GNSS + Doppler + Coastal Slant Radar
const T2_SETUP = `
  const dim = 4;
  const hasTimestamp = true;
  let currentT = cfg.initTime;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const q = cfg.waveAccelVar;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, 0, dt, 0], [0, 1, 0, dt], [0, 0, 1, 0], [0, 0, 0, 1]],
      Q: [
        [q * dt3 / 3, 0, q * dt2 / 2, 0],
        [0, q * dt3 / 3, 0, q * dt2 / 2],
        [q * dt2 / 2, 0, q * dt, 0],
        [0, q * dt2 / 2, 0, q * dt],
      ],
      uShift: [0, 0, 0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.channel === 'GNSS_POS') {
      return { H: [[1, 0, 0, 0], [0, 1, 0, 0]], zVec: [[pkt.z[0]], [pkt.z[1]]], Rmat: pkt.R };
    }
    if (pkt.channel === 'DOPPLER_VEL') {
      return { H: [[0, 0, 1, 0], [0, 0, 0, 1]], zVec: [[pkt.z[0]], [pkt.z[1]]], Rmat: pkt.R };
    }
    const nx = pkt.bearingVec[0], ny = pkt.bearingVec[1], tau = pkt.leadSec;
    return { H: [[nx, ny, tau * nx, tau * ny]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 3: Datacenter CPU Junction Thermal & Drift Estimator
const T3_SETUP = `
  const dim = 2;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const tau = cfg.coolingTauSec;
  const qTemp = cfg.qTemp;
  const qDrift = cfg.qDrift;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt, pkt) {
    const e = Math.exp(-dt / tau);
    const pwr = pkt.powerWatts || 0;
    return {
      F: [[e, dt], [0, 1]],
      Q: [[qTemp * dt, 0], [0, qDrift * dt]],
      uShift: [cfg.powerGain * pwr * dt, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.probe === 'THERMISTOR') return { H: [[1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.probe === 'DRIFT_RATE') return { H: [[0, 1]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, pkt.horizonSec]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 4: 3D Underwater ROV Depth, Vertical Velocity, & Buoyancy Bias Filter
const T4_SETUP = `
  const dim = 3;
  const hasTimestamp = false;
  let currentT = 0;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const qVel = cfg.qVel;
  const qBias = cfg.qBias;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt) {
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, dt, 0.5 * dt2], [0, 1, dt], [0, 0, 1]],
      Q: [
        [qVel * dt3 / 3, qVel * dt2 / 2, 0],
        [qVel * dt2 / 2, qVel * dt, 0],
        [0, 0, qBias * dt],
      ],
      uShift: [0, 0, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.sensor === 'PRESSURE_DEPTH') return { H: [[1, 0, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    if (pkt.sensor === 'DVL_VEL') return { H: [[0, 1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    const t = pkt.pingLeadSec;
    return { H: [[1, t, 0.5 * t * t]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

// Task 5: Spacecraft Single-Axis Attitude & Gyro-Bias Star-Tracker Filter
const T5_SETUP = `
  const dim = 2;
  const hasTimestamp = true;
  let currentT = cfg.initTime;
  let x = cfg.initState.slice();
  let P = cfg.initCov.map(r => r.slice());
  const qAngle = cfg.qAngle;
  const qBias = cfg.qBias;
  const gateLimit = cfg.gateChi2;
  function buildDynamics(dt, pkt) {
    const omega = pkt.gyroRate || 0;
    const dt2 = dt * dt, dt3 = dt2 * dt;
    return {
      F: [[1, -dt], [0, 1]],
      Q: [[qAngle * dt + qBias * dt3 / 3, -qBias * dt2 / 2], [-qBias * dt2 / 2, qBias * dt]],
      uShift: [omega * dt, 0],
    };
  }
  function buildObs(pkt) {
    if (pkt.sensor === 'SUN_ANGLE') return { H: [[1, 0]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
    return { H: [[1, -pkt.exposureSec]], zVec: [[pkt.z]], Rmat: [[pkt.R]] };
  }
`;

export const TASKS_A = [
  {
    id: 'uav-altimeter-baro-lidar-tracker',
    entryFn: 'createUavAltitudeTracker',
    spec: `Implement \`function createUavAltitudeTracker(cfg)\` estimating 2D vertical UAV state \`x = [altitudeM, climbRateMps]\`:
- \`cfg\`: \`{ initState, initCov, accelProcessVar, gateChi2 }\` (\`initState\` length-2 array, \`initCov\` 2x2 matrix, \`accelProcessVar >= 0\` scalar \`q\`, \`gateChi2 > 0\` innovation chi-square threshold).
- Each \`step(pkt)\` advances across \`pkt.dt >= 0\` with optional vertical acceleration \`az = pkt.az || 0\`:
  - \`F(dt) = [[1, dt], [0, 1]]\`, control shift \`[0.5 * az * dt^2, az * dt]\`,
  - \`Q(dt) = [[q * dt^3 / 3, q * dt^2 / 2], [q * dt^2 / 2, q * dt]]\`.
- Sensor types in \`pkt.sensor\` (with scalar reading \`pkt.z\` and scalar variance \`pkt.R > 0\`):
  - \`'BARO'\`: observes \`altitudeM\` (\`H = [[1, 0]]\`).
  - \`'VARIO'\`: observes \`climbRateMps\` (\`H = [[0, 1]]\`).
  - \`'LIDAR_LOOKAHEAD'\`: observes \`altitudeM + pkt.lookaheadSec * climbRateMps\` (\`H = [[1, pkt.lookaheadSec]]\`).
- Validate each measurement against \`gateChi2\`: if rejected, keep the predicted \`(x, P)\` and return \`{ status: 'REJECTED', d2 }\`; if accepted, fuse and return \`{ status: 'ACCEPTED', d2 }\`.
- Return \`{ step, getState, getCovariance, getStats }\` where \`getStats()\` returns \`{ accepted, rejected, stale }\` (\`stale\` stays \`0\`).`,
    oracleCode: makeFilterImpl('createUavAltitudeTracker', T1_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createUavAltitudeTracker', T1_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createUavAltitudeTracker', T1_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [100, 3], initCov: [[1, 0], [0, 1e4]], accelProcessVar: 1e-13, gateChi2: 9.21 }`,
      `{ dt: 10000, sensor: 'LIDAR_LOOKAHEAD', lookaheadSec: 0.7, z: 30102.1, R: 1e-12 }`,
      `{ dt: 0, sensor: 'BARO', z: 30100.002, R: 1.5e-5 }`,
      `{ initState: [50, 2], initCov: [[0.5, 0], [0, 0.5]], accelProcessVar: 0.08, gateChi2: 9.21 }`,
      `{ dt: 1, sensor: 'BARO', z: 9500, R: 0.25 }`,
      `{ dt: 60, sensor: 'BARO', z: 50 + 61 * 2 + 28, R: 1.0 }`,
      `function() {
        const out = [];
        for (let i = 0; i < 35; i++) {
          const s = i % 3 === 0 ? 'BARO' : (i % 3 === 1 ? 'VARIO' : 'LIDAR_LOOKAHEAD');
          const z = i === 12 ? 99999 : (s === 'VARIO' ? 2.1 : 50 + i * 1.1);
          out.push({ dt: 0.5, az: 0.02, sensor: s, lookaheadSec: 0.4, z, R: 0.3 + (i % 4) * 0.1 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.1, az: 0.01, sensor: (k & 1) ? 'BARO' : 'LIDAR_LOOKAHEAD', lookaheadSec: 0.25, z: 50 + k * 0.05, R: 0.5 };
      }`,
      2,
    ),
  },
  {
    id: 'gnss-doppler-2d-maritime-vessel',
    entryFn: 'createMaritimeVesselTracker',
    spec: `Implement \`function createMaritimeVesselTracker(cfg)\` estimating 4D surface vessel kinematics \`x = [eastM, northM, vEast, vNorth]\`:
- \`cfg\`: \`{ initTime, initState, initCov, waveAccelVar, gateChi2 }\` (\`initState\` length-4, \`initCov\` 4x4, \`waveAccelVar >= 0\` scalar \`q\`, \`gateChi2 > 0\`).
- On \`step(pkt)\`:
  - If \`pkt.t < currentTime\`, increment \`stale\` and return \`{ status: 'STALE' }\` without mutating state, covariance, or \`currentTime\`.
  - Otherwise let \`dt = pkt.t - currentTime\`, advance \`currentTime = pkt.t\`, propagate with \`F(dt) = [[1,0,dt,0],[0,1,0,dt],[0,0,1,0],[0,0,0,1]]\` and block-coupled \`Q(dt) = [[q*dt^3/3, 0, q*dt^2/2, 0], [0, q*dt^3/3, 0, q*dt^2/2], [q*dt2/2, 0, q*dt, 0], [0, q*dt2/2, 0, q*dt]]\`.
- \`pkt.channel\`:
  - \`'GNSS_POS'\`: 2D vector \`pkt.z = [e, n]\` with 2x2 covariance \`pkt.R\` (\`H = [[1,0,0,0],[0,1,0,0]]\`).
  - \`'DOPPLER_VEL'\`: 2D vector \`pkt.z = [ve, vn]\` with 2x2 covariance \`pkt.R\` (\`H = [[0,0,1,0],[0,0,0,1]]\`).
  - \`'COASTAL_RADAR'\`: 1D scalar \`pkt.z\` with scalar variance \`pkt.R\`, \`pkt.bearingVec = [nx, ny]\`, and \`pkt.leadSec\`, observing \`H = [[nx, ny, leadSec * nx, leadSec * ny]]\`.
- Validate against \`gateChi2\` (returning \`{ status: 'REJECTED', d2 }\` on outlier while keeping predicted state/cov at \`pkt.t\`, or \`{ status: 'ACCEPTED', d2 }\` after fusing).
- Return \`{ step, getState, getCovariance, getStats }\` (\`getStats() -> { accepted, rejected, stale }\`).`,
    oracleCode: makeFilterImpl('createMaritimeVesselTracker', T2_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createMaritimeVesselTracker', T2_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createMaritimeVesselTracker', T2_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initTime: 0, initState: [0, 0, 4, 3], initCov: [[1,0,0,0],[0,1,0,0],[0,0,1e4,0],[0,0,0,1e4]], waveAccelVar: 1e-13, gateChi2: 11.34 }`,
      `{ t: 10000, channel: 'COASTAL_RADAR', bearingVec: [1, 0], leadSec: 0.7, z: 40002.8, R: 1e-12 }`,
      `{ t: 10000, channel: 'GNSS_POS', z: [40000.002, 30000], R: [[1.5e-5, 0], [0, 1.0]] }`,
      `{ initTime: 0, initState: [10, 20, 1, -1], initCov: [[0.4,0,0,0],[0,0.4,0,0],[0,0,0.4,0],[0,0,0,0.4]], waveAccelVar: 0.06, gateChi2: 11.34 }`,
      `{ t: 1, channel: 'GNSS_POS', z: [50000, -50000], R: [[0.5, 0], [0, 0.5]] }`,
      `{ t: 70, channel: 'GNSS_POS', z: [10 + 70 * 1 + 25, 20 - 70 * 1 - 20], R: [[1.0, 0], [0, 1.0]] }`,
      `function() {
        const out = [];
        let t = 0;
        for (let i = 0; i < 32; i++) {
          if (i === 7) { out.push({ t: t - 0.5, channel: 'GNSS_POS', z: [0, 0], R: [[1,0],[0,1]] }); continue; }
          t = t + 0.5;
          if (i % 3 === 0) out.push({ t, channel: 'GNSS_POS', z: i === 15 ? [99999, 99999] : [10 + t, 20 - t], R: [[0.5, 0.05], [0.05, 0.6]] });
          else if (i % 3 === 1) out.push({ t, channel: 'DOPPLER_VEL', z: [1.02, -0.98], R: [[0.2, 0], [0, 0.2]] });
          else out.push({ t, channel: 'COASTAL_RADAR', bearingVec: [0.6, 0.8], leadSec: 0.5, z: 0.6 * (10 + t + 0.5) + 0.8 * (20 - t - 0.5), R: 0.4 });
        }
        return out;
      }`,
      `function(k) {
        const t = (k + 1) * 0.1;
        return { t, channel: 'COASTAL_RADAR', bearingVec: [0.8, 0.6], leadSec: 0.2, z: 0.8 * (10 + t) + 0.6 * (20 - t), R: 0.5 };
      }`,
      4,
    ),
  },
  {
    id: 'datacenter-cpu-thermal-power-kalman',
    entryFn: 'createCpuThermalKalman',
    spec: `Implement \`function createCpuThermalKalman(cfg)\` estimating 2D processor thermal state \`x = [deltaTempC, driftRateCps]\`:
- \`cfg\`: \`{ initState, initCov, coolingTauSec, powerGain, qTemp, qDrift, gateChi2 }\`.
- On \`step(pkt)\` with \`pkt.dt >= 0\` and optional \`powerWatts = pkt.powerWatts || 0\`:
  - \`F(dt) = [[Math.exp(-dt / coolingTauSec), dt], [0, 1]]\`, additive control shift \`[powerGain * powerWatts * dt, 0]\`,
  - \`Q(dt) = [[qTemp * dt, 0], [0, qDrift * dt]]\`.
- \`pkt.probe\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'THERMISTOR'\`: observes \`deltaTempC\` (\`H = [[1, 0]]\`).
  - \`'DRIFT_RATE'\`: observes \`driftRateCps\` (\`H = [[0, 1]]\`).
  - \`'IR_CALIBRATION'\`: observes \`deltaTempC + pkt.horizonSec * driftRateCps\` (\`H = [[1, pkt.horizonSec]]\`).
- Reject outliers above \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\` (\`getStats() -> { accepted, rejected, stale }\`).`,
    oracleCode: makeFilterImpl('createCpuThermalKalman', T3_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createCpuThermalKalman', T3_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createCpuThermalKalman', T3_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [20, 0.5], initCov: [[1, 0], [0, 1e4]], coolingTauSec: 1e9, powerGain: 0.01, qTemp: 1e-13, qDrift: 1e-13, gateChi2: 9.21 }`,
      `{ dt: 10000, probe: 'IR_CALIBRATION', horizonSec: 0.7, z: 5020.35, R: 1e-12 }`,
      `{ dt: 0, probe: 'THERMISTOR', z: 5020.002, R: 1.5e-5 }`,
      `{ initState: [15, 0.1], initCov: [[0.3, 0], [0, 0.3]], coolingTauSec: 200, powerGain: 0.01, qTemp: 0.05, qDrift: 0.02, gateChi2: 9.21 }`,
      `{ dt: 1, probe: 'THERMISTOR', z: 8000, R: 0.2 }`,
      `{ dt: 75, probe: 'THERMISTOR', z: 22.5, R: 1.0 }`,
      `function() {
        const out = [];
        for (let i = 0; i < 30; i++) {
          const p = i % 3 === 0 ? 'THERMISTOR' : (i % 3 === 1 ? 'DRIFT_RATE' : 'IR_CALIBRATION');
          out.push({ dt: 0.5, powerWatts: 65, probe: p, horizonSec: 0.5, z: i === 9 ? -9999 : (p === 'DRIFT_RATE' ? 0.12 : 16 + i * 0.2), R: 0.25 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.1, powerWatts: 50, probe: (k & 1) ? 'THERMISTOR' : 'IR_CALIBRATION', horizonSec: 0.3, z: 20 + (k % 10) * 0.1, R: 0.4 };
      }`,
      2,
    ),
  },
  {
    id: 'autonomous-rov-depth-buoyancy-estimator',
    entryFn: 'createRovDepthEstimator',
    spec: `Implement \`function createRovDepthEstimator(cfg)\` estimating 3D underwater ROV vertical state \`x = [depthM, velMps, buoyancyAccelMps2]\`:
- \`cfg\`: \`{ initState, initCov, qVel, qBias, gateChi2 }\` (\`initState\` length-3, \`initCov\` 3x3).
- Over \`pkt.dt >= 0\`:
  - \`F(dt) = [[1, dt, 0.5 * dt^2], [0, 1, dt], [0, 0, 1]]\`,
  - \`Q(dt) = [[qVel * dt^3 / 3, qVel * dt^2 / 2, 0], [qVel * dt^2 / 2, qVel * dt, 0], [0, 0, qBias * dt]]\`.
- \`pkt.sensor\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'PRESSURE_DEPTH'\`: observes \`depthM\` (\`H = [[1, 0, 0]]\`).
  - \`'DVL_VEL'\`: observes \`velMps\` (\`H = [[0, 1, 0]]\`).
  - \`'USBL_PING'\`: observes \`depthM + t * velMps + 0.5 * t^2 * buoyancyAccelMps2\` where \`t = pkt.pingLeadSec\` (\`H = [[1, t, 0.5 * t * t]]\`).
- Reject outliers above \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createRovDepthEstimator', T4_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createRovDepthEstimator', T4_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createRovDepthEstimator', T4_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initState: [50, 1.0, 0.0], initCov: [[1, 0, 0], [0, 1e4, 0], [0, 0, 1e-2]], qVel: 1e-13, qBias: 1e-13, gateChi2: 9.21 }`,
      `{ dt: 10000, sensor: 'USBL_PING', pingLeadSec: 0.7, z: 10050.7, R: 1e-12 }`,
      `{ dt: 0, sensor: 'PRESSURE_DEPTH', z: 10050.002, R: 1.5e-5 }`,
      `{ initState: [30, 0.5, 0.01], initCov: [[0.2, 0, 0], [0, 0.2, 0], [0, 0, 0.05]], qVel: 0.04, qBias: 0.002, gateChi2: 9.21 }`,
      `{ dt: 1, sensor: 'PRESSURE_DEPTH', z: -4000, R: 0.2 }`,
      `{ dt: 50, sensor: 'PRESSURE_DEPTH', z: 30 + 51 * 0.5 + 0.5 * 51 * 51 * 0.01 + 18, R: 1.0 }`,
      `function() {
        const out = [];
        for (let i = 0; i < 30; i++) {
          const s = i % 3 === 0 ? 'PRESSURE_DEPTH' : (i % 3 === 1 ? 'DVL_VEL' : 'USBL_PING');
          out.push({ dt: 0.4, sensor: s, pingLeadSec: 0.6, z: i === 11 ? 88888 : (s === 'DVL_VEL' ? 0.55 : 30 + i * 0.25), R: 0.3 });
        }
        return out;
      }`,
      `function(k) {
        return { dt: 0.05, sensor: (k % 2 === 0) ? 'PRESSURE_DEPTH' : 'USBL_PING', pingLeadSec: 0.3, z: 30 + k * 0.01, R: 0.5 };
      }`,
      3,
    ),
  },
  {
    id: 'satellite-attitude-gyro-startracker',
    entryFn: 'createAttitudeStarFilter',
    spec: `Implement \`function createAttitudeStarFilter(cfg)\` estimating 2D single-axis spacecraft attitude & gyro bias \`x = [angleRad, gyroBiasRadPerSec]\`:
- \`cfg\`: \`{ initTime, initState, initCov, qAngle, qBias, gateChi2 }\`.
- On \`step(pkt)\`:
  - If \`pkt.t < currentTime\`, increment \`stale\` and return \`{ status: 'STALE' }\` with zero state/time mutation.
  - Otherwise let \`dt = pkt.t - currentTime\`, update \`currentTime = pkt.t\`, and propagate using gyro reading \`omega = pkt.gyroRate || 0\`:
    - \`anglePred = angle + (omega - bias) * dt\`, \`biasPred = bias\` (so \`F(dt) = [[1, -dt], [0, 1]]\` with control shift \`[omega * dt, 0]\`),
    - \`Q(dt) = [[qAngle * dt + qBias * dt^3 / 3, -qBias * dt2 / 2], [-qBias * dt2 / 2, qBias * dt]]\` where \`dt2 = dt * dt\`.
- \`pkt.sensor\` (scalar \`pkt.z\`, scalar variance \`pkt.R > 0\`):
  - \`'SUN_ANGLE'\`: observes \`angleRad\` (\`H = [[1, 0]]\`).
  - \`'STAR_TRACKER'\`: exposure-compensated angle observing \`angleRad - pkt.exposureSec * gyroBiasRadPerSec\` (\`H = [[1, -pkt.exposureSec]]\`).
- Reject outliers exceeding \`gateChi2\` (\`{ status: 'REJECTED', d2 }\`), otherwise fuse (\`{ status: 'ACCEPTED', d2 }\`).
- Return \`{ step, getState, getCovariance, getStats }\`.`,
    oracleCode: makeFilterImpl('createAttitudeStarFilter', T5_SETUP, '', 'joseph', 'mahalanobis'),
    naiveCovDecoyCode: makeFilterImpl('createAttitudeStarFilter', T5_SETUP, '', 'naive', 'mahalanobis'),
    rawResidualDecoyCode: makeFilterImpl('createAttitudeStarFilter', T5_SETUP, '', 'joseph', 'raw'),
    ...buildStandardFourGates(
      `{ initTime: 0, initState: [0.2, 0.001], initCov: [[1, 0], [0, 1e4]], qAngle: 1e-13, qBias: 1e-13, gateChi2: 9.21 }`,
      `{ t: 10000, gyroRate: 0.001, sensor: 'STAR_TRACKER', exposureSec: 0.7, z: 0.1993, R: 1e-12 }`,
      `{ t: 10000, gyroRate: 0, sensor: 'SUN_ANGLE', z: 0.202, R: 1.5e-5 }`,
      `{ initTime: 0, initState: [0.5, 0.01], initCov: [[0.2, 0], [0, 0.2]], qAngle: 0.03, qBias: 0.01, gateChi2: 9.21 }`,
      `{ t: 1, gyroRate: 0.01, sensor: 'SUN_ANGLE', z: 500.0, R: 0.1 }`,
      `{ t: 60, gyroRate: 0.01, sensor: 'SUN_ANGLE', z: 0.5 + 15.0, R: 1.0 }`,
      `function() {
        const out = [];
        let t = 0;
        for (let i = 0; i < 32; i++) {
          if (i === 5) { out.push({ t: t - 0.2, gyroRate: 0, sensor: 'SUN_ANGLE', z: 0, R: 1 }); continue; }
          t = t + 0.5;
          const s = (i & 1) ? 'SUN_ANGLE' : 'STAR_TRACKER';
          out.push({ t, gyroRate: 0.02, sensor: s, exposureSec: 0.4, z: i === 18 ? -999 : 0.5 + t * 0.01, R: 0.2 });
        }
        return out;
      }`,
      `function(k) {
        const t = (k + 1) * 0.1;
        return { t, gyroRate: 0.01, sensor: (k & 1) ? 'SUN_ANGLE' : 'STAR_TRACKER', exposureSec: 0.2, z: 0.5, R: 0.3 };
      }`,
      2,
    ),
  },
];

export { makeFilterImpl };
