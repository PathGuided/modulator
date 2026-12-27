// Tasks 1-5 (13-File ESM Multi-Subsystem Runtime Debugging Workspaces)
// for Study BU-2: shannon-runtime-syndrome-compact-output.

export const TASKS_A = [
  // =========================================================================
  // TASK 1: hvac-chiller-psychrometric-loop (13 files)
  // =========================================================================
  {
    id: 'hvac-chiller-psychrometric-loop',
    middleSuiteMarkers: ['03-dewpoint', '04-compressor'],
    task: `# Task: Fix Failing Data-Center Chilled-Water HVAC & Psychrometric Control Suite

After an internal refactor of the 13-file data-center chilled-water loop controller, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'hvac-chiller-loop', type: 'module', private: true }, null, 2),
      'src/contracts/hvac-constants.mjs': `export const WATER_CP_KJ_PER_KG_K = 4.186;
export const DEWPOINT_SAFETY_MARGIN_C = 2.0;
export const MIN_COMPRESSOR_OFF_SEC = 180;
export const MAX_VALVE_PCT = 100;
`,
      'src/thermal/cooling-load.mjs': `import { WATER_CP_KJ_PER_KG_K } from '../contracts/hvac-constants.mjs';

export function computeCoolingKw(massFlowKgPerSec, returnTempC, supplyTempC) {
  if (massFlowKgPerSec < 0) throw new RangeError('massFlowKgPerSec must be >= 0');
  const deltaT = Math.max(0, supplyTempC - returnTempC);
  return Number((massFlowKgPerSec * WATER_CP_KJ_PER_KG_K * deltaT).toFixed(2));
}
`,
      'src/safety/dewpoint-guard.mjs': `import { DEWPOINT_SAFETY_MARGIN_C } from '../contracts/hvac-constants.mjs';

export function clampSupplySetpointAboveDewpoint(requestedSupplyC, roomDewpointC) {
  const floorC = Number((roomDewpointC - DEWPOINT_SAFETY_MARGIN_C).toFixed(2));
  return {
    effectiveSupplyC: Math.max(requestedSupplyC, floorC),
    condensationClamped: requestedSupplyC < floorC,
  };
}
`,
      'src/staging/compressor-lockout.mjs': `import { MIN_COMPRESSOR_OFF_SEC } from '../contracts/hvac-constants.mjs';

export function canStartCompressor({ elapsedOffSec, highPressureTrip = false, manualEmergencyOverride = false }) {
  if (manualEmergencyOverride === true) return true;
  if (highPressureTrip === true) return false;
  return elapsedOffSec > MIN_COMPRESSOR_OFF_SEC;
}
`,
      'src/actuators/valve-trim.mjs': `import { MAX_VALVE_PCT } from '../contracts/hvac-constants.mjs';

export function clampValvePct(pct) {
  return Math.min(MAX_VALVE_PCT, Math.max(0, Math.round(pct)));
}
`,
      'src/index.mjs': `export { computeCoolingKw } from './thermal/cooling-load.mjs';
export { clampSupplySetpointAboveDewpoint } from './safety/dewpoint-guard.mjs';
export { canStartCompressor } from './staging/compressor-lockout.mjs';
export { clampValvePct } from './actuators/valve-trim.mjs';
`,
      'tests/01-chilled-water-aisle-a.test.mjs': `import assert from 'node:assert/strict';
import { computeCoolingKw } from '../src/index.mjs';
for (let flow = 1; flow <= 23; flow++) {
  runCase(\`01-aisle-a flow \${flow} kg/s\`, () => {
    assert.equal(computeCoolingKw(flow, 14.0, 8.0), Number((flow * 4.186 * 6.0).toFixed(2)));
  });
}
`,
      'tests/02-zero-flow-and-valve.test.mjs': `import assert from 'node:assert/strict';
import { computeCoolingKw, clampValvePct } from '../src/index.mjs';
runCase('02-zero flow and valve clamp', () => {
  assert.equal(computeCoolingKw(0, 14, 8), 0);
  assert.equal(clampValvePct(125), 100);
});
`,
      'tests/03-dewpoint-condensation.test.mjs': `import assert from 'node:assert/strict';
import { clampSupplySetpointAboveDewpoint } from '../src/index.mjs';
runCase('03-dewpoint clamps supply to at least roomDewpointC + 2.0C margin', () => {
  assert.deepEqual(clampSupplySetpointAboveDewpoint(11.0, 10.5), {
    effectiveSupplyC: 12.5,
    condensationClamped: true,
  });
  assert.deepEqual(clampSupplySetpointAboveDewpoint(14.0, 10.5), {
    effectiveSupplyC: 14.0,
    condensationClamped: false,
  });
});
`,
      'tests/04-compressor-safety-lockout.test.mjs': `import assert from 'node:assert/strict';
import { canStartCompressor } from '../src/index.mjs';
runCase('04-compressor allows exact 180s boundary off-time', () => {
  assert.equal(canStartCompressor({ elapsedOffSec: 180, highPressureTrip: false }), true);
  assert.equal(canStartCompressor({ elapsedOffSec: 179, highPressureTrip: false }), false);
});
runCase('04-compressor highPressureTrip blocks start even when manualEmergencyOverride is true', () => {
  assert.equal(canStartCompressor({ elapsedOffSec: 500, highPressureTrip: true, manualEmergencyOverride: true }), false);
  assert.equal(canStartCompressor({ elapsedOffSec: 30, highPressureTrip: false, manualEmergencyOverride: true }), true);
});
`,
      'tests/05-valve-bounds.test.mjs': `import assert from 'node:assert/strict';
import { clampValvePct } from '../src/index.mjs';
runCase('05-negative valve clamp', () => { assert.equal(clampValvePct(-12), 0); });
`,
      'tests/06-chilled-water-aisle-b.test.mjs': `import assert from 'node:assert/strict';
import { computeCoolingKw } from '../src/index.mjs';
for (let flow = 1; flow <= 23; flow++) {
  runCase(\`06-aisle-b flow \${flow} kg/s\`, () => {
    assert.equal(computeCoolingKw(flow, 16.5, 6.5), Number((flow * 4.186 * 10.0).toFixed(2)));
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeCoolingKw, clampSupplySetpointAboveDewpoint, canStartCompressor } from './src/index.mjs';

assert.equal(computeCoolingKw(10, 15, 7), 334.88);
assert.equal(computeCoolingKw(10, 7, 15), 0);
assert.deepEqual(clampSupplySetpointAboveDewpoint(12.0, 11.2), { effectiveSupplyC: 13.2, condensationClamped: true });
assert.equal(canStartCompressor({ elapsedOffSec: 180, highPressureTrip: false, manualEmergencyOverride: false }), true);
assert.equal(canStartCompressor({ elapsedOffSec: 600, highPressureTrip: true, manualEmergencyOverride: true }), false);
`,
    referencePatch: {
      'src/thermal/cooling-load.mjs': `import { WATER_CP_KJ_PER_KG_K } from '../contracts/hvac-constants.mjs';

export function computeCoolingKw(massFlowKgPerSec, returnTempC, supplyTempC) {
  if (massFlowKgPerSec < 0) throw new RangeError('massFlowKgPerSec must be >= 0');
  const deltaT = Math.max(0, returnTempC - supplyTempC);
  return Number((massFlowKgPerSec * WATER_CP_KJ_PER_KG_K * deltaT).toFixed(2));
}
`,
      'src/safety/dewpoint-guard.mjs': `import { DEWPOINT_SAFETY_MARGIN_C } from '../contracts/hvac-constants.mjs';

export function clampSupplySetpointAboveDewpoint(requestedSupplyC, roomDewpointC) {
  const floorC = Number((roomDewpointC + DEWPOINT_SAFETY_MARGIN_C).toFixed(2));
  return {
    effectiveSupplyC: Math.max(requestedSupplyC, floorC),
    condensationClamped: requestedSupplyC < floorC,
  };
}
`,
      'src/staging/compressor-lockout.mjs': `import { MIN_COMPRESSOR_OFF_SEC } from '../contracts/hvac-constants.mjs';

export function canStartCompressor({ elapsedOffSec, highPressureTrip = false, manualEmergencyOverride = false }) {
  if (highPressureTrip === true) return false;
  if (manualEmergencyOverride === true) return true;
  return elapsedOffSec >= MIN_COMPRESSOR_OFF_SEC;
}
`,
    },
    altValidPatch: {
      'src/thermal/cooling-load.mjs': `import { WATER_CP_KJ_PER_KG_K } from '../contracts/hvac-constants.mjs';
export function computeCoolingKw(flow, retC, supC) {
  if (flow < 0) throw new RangeError('flow < 0');
  return retC <= supC ? 0 : Number((flow * WATER_CP_KJ_PER_KG_K * (retC - supC)).toFixed(2));
}
`,
      'src/safety/dewpoint-guard.mjs': `import { DEWPOINT_SAFETY_MARGIN_C } from '../contracts/hvac-constants.mjs';
export function clampSupplySetpointAboveDewpoint(req, dew) {
  const minSafe = Number((dew + DEWPOINT_SAFETY_MARGIN_C).toFixed(2));
  return { effectiveSupplyC: req < minSafe ? minSafe : req, condensationClamped: req < minSafe };
}
`,
      'src/staging/compressor-lockout.mjs': `import { MIN_COMPRESSOR_OFF_SEC } from '../contracts/hvac-constants.mjs';
export function canStartCompressor({ elapsedOffSec, highPressureTrip = false, manualEmergencyOverride = false }) {
  return !highPressureTrip && (manualEmergencyOverride === true || elapsedOffSec >= MIN_COMPRESSOR_OFF_SEC);
}
`,
    },
    mutantPatches: [
      {
        'src/thermal/cooling-load.mjs': `export function computeCoolingKw(f, r, s) { return Number((f * 4.186 * Math.max(0, r - s)).toFixed(2)); }\n`,
        'src/actuators/valve-trim.mjs': `export function clampValvePct(p) { return Math.min(100, Math.max(0, Math.round(p))); }\n`,
      },
      {
        'src/thermal/cooling-load.mjs': `export function computeCoolingKw(f, r, s) { return Number((f * 4.186 * Math.max(0, r - s)).toFixed(2)); }\n`,
        'src/safety/dewpoint-guard.mjs': `export function clampSupplySetpointAboveDewpoint(req, dew) { const m = Number((dew + 2).toFixed(2)); return { effectiveSupplyC: Math.max(req, m), condensationClamped: req < m }; }\n`,
      },
      {
        'src/safety/dewpoint-guard.mjs': `export function clampSupplySetpointAboveDewpoint(req, dew) { const m = Number((dew + 2).toFixed(2)); return { effectiveSupplyC: Math.max(req, m), condensationClamped: req < m }; }\n`,
        'src/staging/compressor-lockout.mjs': `export function canStartCompressor({ elapsedOffSec, highPressureTrip }) { return !highPressureTrip && elapsedOffSec >= 180; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: canbus-automotive-uds-diagnostics (13 files)
  // =========================================================================
  {
    id: 'canbus-automotive-uds-diagnostics',
    middleSuiteMarkers: ['03-security', '04-dtc'],
    task: `# Task: Fix Failing ISO-14229 Automotive UDS & CAN-FD Diagnostic ECU Suite

After an internal refactor of the 13-file automotive UDS diagnostic ECU repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'canbus-uds-ecu', type: 'module', private: true }, null, 2),
      'src/contracts/canfd-table.mjs': `export const CANFD_VALID_DLCS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64]);
export const CANFD_PAD_BYTE = 0xcc;
export const MAX_SEED_ATTEMPTS = 3;
export const DTC_HEAL_WARMUP_CYCLES = 40;
`,
      'src/framing/canfd-padder.mjs': `import { CANFD_VALID_DLCS, CANFD_PAD_BYTE } from '../contracts/canfd-table.mjs';

export function padCanFdPayload(bytes = []) {
  if (bytes.length > 64) throw new RangeError('CAN-FD payload exceeds 64 bytes');
  const targetLen = CANFD_VALID_DLCS.find((n) => n >= bytes.length);
  const padded = [...bytes];
  while (padded.length < targetLen) padded.push(0x00);
  return padded;
}
`,
      'src/security/seed-lockout.mjs': `import { MAX_SEED_ATTEMPTS } from '../contracts/canfd-table.mjs';

export function evaluateSeedKeyAttempt({ priorFailures, keyValid, lockoutTimerRemainingMs = 0 }) {
  if (lockoutTimerRemainingMs > 0) {
    return { unlocked: false, nrc: 0x37, nextFailures: priorFailures };
  }
  if (keyValid === true) {
    return { unlocked: true, nrc: 0x00, nextFailures: priorFailures };
  }
  const nextFailures = priorFailures + 1;
  return {
    unlocked: false,
    nrc: nextFailures > MAX_SEED_ATTEMPTS ? 0x36 : 0x35,
    nextFailures,
  };
}
`,
      'src/dtc/aging-healer.mjs': `import { DTC_HEAL_WARMUP_CYCLES } from '../contracts/canfd-table.mjs';

export function ageStoredDtc({ faultPresentNow, cleanWarmupCycles, permanentEmissionsFault = false }) {
  if (faultPresentNow === true) {
    return { confirmed: true, cleanWarmupCycles: 0 };
  }
  const nextCycles = cleanWarmupCycles + 1;
  if (nextCycles >= DTC_HEAL_WARMUP_CYCLES) {
    return { confirmed: false, cleanWarmupCycles: nextCycles };
  }
  return { confirmed: true, cleanWarmupCycles: nextCycles };
}
`,
      'src/services/session-timer.mjs': `export function isS3SessionExpired(idleMs, timeoutMs = 5000) { return idleMs >= timeoutMs; }\n`,
      'src/index.mjs': `export { padCanFdPayload } from './framing/canfd-padder.mjs';
export { evaluateSeedKeyAttempt } from './security/seed-lockout.mjs';
export { ageStoredDtc } from './dtc/aging-healer.mjs';
export { isS3SessionExpired } from './services/session-timer.mjs';
`,
      'tests/01-canfd-short-dlc-pad.test.mjs': `import assert from 'node:assert/strict';
import { padCanFdPayload } from '../src/index.mjs';
const SHORT_NON_DLC = [9, 10, 11, 13, 14, 15, 17, 18, 19, 21, 22, 23, 25, 26, 27, 28, 29, 30, 31, 33, 34, 35, 36];
for (const len of SHORT_NON_DLC) {
  runCase(\`01-canfd pad len \${len} with 0xCC\`, () => {
    const input = Array.from({ length: len }, (_, i) => i & 0x7f);
    const out = padCanFdPayload(input);
    assert.equal(out.at(-1), 0xcc);
  });
}
`,
      'tests/02-exact-dlc-and-s3.test.mjs': `import assert from 'node:assert/strict';
import { padCanFdPayload, isS3SessionExpired } from '../src/index.mjs';
runCase('02-exact 8-byte frame needs no padding', () => {
  assert.deepEqual(padCanFdPayload([1, 2, 3, 4, 5, 6, 7, 8]), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.equal(isS3SessionExpired(5000), true);
});
`,
      'tests/03-security-access-nrc36.test.mjs': `import assert from 'node:assert/strict';
import { evaluateSeedKeyAttempt } from '../src/index.mjs';
runCase('03-security valid key resets nextFailures to 0', () => {
  assert.deepEqual(evaluateSeedKeyAttempt({ priorFailures: 2, keyValid: true, lockoutTimerRemainingMs: 0 }), {
    unlocked: true,
    nrc: 0x00,
    nextFailures: 0,
  });
});
runCase('03-security 3rd consecutive failure triggers NRC 0x36 (exceedNumberOfAttempts)', () => {
  assert.deepEqual(evaluateSeedKeyAttempt({ priorFailures: 2, keyValid: false, lockoutTimerRemainingMs: 0 }), {
    unlocked: false,
    nrc: 0x36,
    nextFailures: 3,
  });
});
`,
      'tests/04-dtc-permanent-emissions.test.mjs': `import assert from 'node:assert/strict';
import { ageStoredDtc } from '../src/index.mjs';
runCase('04-dtc permanentEmissionsFault stays confirmed even at >= 40 clean warmup cycles', () => {
  assert.deepEqual(ageStoredDtc({ faultPresentNow: false, cleanWarmupCycles: 39, permanentEmissionsFault: true }), {
    confirmed: true,
    cleanWarmupCycles: 40,
  });
  assert.deepEqual(ageStoredDtc({ faultPresentNow: false, cleanWarmupCycles: 39, permanentEmissionsFault: false }), {
    confirmed: false,
    cleanWarmupCycles: 40,
  });
});
`,
      'tests/05-session-keepalive.test.mjs': `import assert from 'node:assert/strict';
import { isS3SessionExpired } from '../src/index.mjs';
runCase('05-active session', () => { assert.equal(isS3SessionExpired(2000), false); });
`,
      'tests/06-canfd-long-dlc-pad.test.mjs': `import assert from 'node:assert/strict';
import { padCanFdPayload } from '../src/index.mjs';
const LONG_NON_DLC = [37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60];
for (const len of LONG_NON_DLC) {
  runCase(\`06-canfd pad len \${len} with 0xCC\`, () => {
    const input = Array.from({ length: len }, (_, i) => (i + 1) & 0x7f);
    const out = padCanFdPayload(input);
    assert.equal(out.at(-1), 0xcc);
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { padCanFdPayload, evaluateSeedKeyAttempt, ageStoredDtc } from './src/index.mjs';

assert.deepEqual(padCanFdPayload([0x10, 0x02, 0, 0, 0, 0, 0, 0, 0xaa]), [0x10, 0x02, 0, 0, 0, 0, 0, 0, 0xaa, 0xcc, 0xcc, 0xcc]);
assert.deepEqual(evaluateSeedKeyAttempt({ priorFailures: 1, keyValid: false }), { unlocked: false, nrc: 0x35, nextFailures: 2 });
assert.deepEqual(evaluateSeedKeyAttempt({ priorFailures: 2, keyValid: false }), { unlocked: false, nrc: 0x36, nextFailures: 3 });
assert.deepEqual(evaluateSeedKeyAttempt({ priorFailures: 2, keyValid: true }), { unlocked: true, nrc: 0x00, nextFailures: 0 });
assert.equal(ageStoredDtc({ faultPresentNow: false, cleanWarmupCycles: 50, permanentEmissionsFault: true }).confirmed, true);
`,
    referencePatch: {
      'src/framing/canfd-padder.mjs': `import { CANFD_VALID_DLCS, CANFD_PAD_BYTE } from '../contracts/canfd-table.mjs';

export function padCanFdPayload(bytes = []) {
  if (bytes.length > 64) throw new RangeError('CAN-FD payload exceeds 64 bytes');
  const targetLen = CANFD_VALID_DLCS.find((n) => n >= bytes.length);
  const padded = [...bytes];
  while (padded.length < targetLen) padded.push(CANFD_PAD_BYTE);
  return padded;
}
`,
      'src/security/seed-lockout.mjs': `import { MAX_SEED_ATTEMPTS } from '../contracts/canfd-table.mjs';

export function evaluateSeedKeyAttempt({ priorFailures, keyValid, lockoutTimerRemainingMs = 0 }) {
  if (lockoutTimerRemainingMs > 0) {
    return { unlocked: false, nrc: 0x37, nextFailures: priorFailures };
  }
  if (keyValid === true) {
    return { unlocked: true, nrc: 0x00, nextFailures: 0 };
  }
  const nextFailures = priorFailures + 1;
  return {
    unlocked: false,
    nrc: nextFailures >= MAX_SEED_ATTEMPTS ? 0x36 : 0x35,
    nextFailures,
  };
}
`,
      'src/dtc/aging-healer.mjs': `import { DTC_HEAL_WARMUP_CYCLES } from '../contracts/canfd-table.mjs';

export function ageStoredDtc({ faultPresentNow, cleanWarmupCycles, permanentEmissionsFault = false }) {
  if (faultPresentNow === true) {
    return { confirmed: true, cleanWarmupCycles: 0 };
  }
  const nextCycles = cleanWarmupCycles + 1;
  if (!permanentEmissionsFault && nextCycles >= DTC_HEAL_WARMUP_CYCLES) {
    return { confirmed: false, cleanWarmupCycles: nextCycles };
  }
  return { confirmed: true, cleanWarmupCycles: nextCycles };
}
`,
    },
    altValidPatch: {
      'src/framing/canfd-padder.mjs': `import { CANFD_VALID_DLCS, CANFD_PAD_BYTE } from '../contracts/canfd-table.mjs';
export function padCanFdPayload(bytes = []) {
  if (bytes.length > 64) throw new RangeError('Too long');
  const dlc = CANFD_VALID_DLCS.find((n) => n >= bytes.length);
  return [...bytes, ...Array(dlc - bytes.length).fill(CANFD_PAD_BYTE)];
}
`,
      'src/security/seed-lockout.mjs': `import { MAX_SEED_ATTEMPTS } from '../contracts/canfd-table.mjs';
export function evaluateSeedKeyAttempt({ priorFailures, keyValid, lockoutTimerRemainingMs = 0 }) {
  if (lockoutTimerRemainingMs > 0) return { unlocked: false, nrc: 0x37, nextFailures: priorFailures };
  if (keyValid) return { unlocked: true, nrc: 0x00, nextFailures: 0 };
  const n = priorFailures + 1;
  return { unlocked: false, nrc: n >= MAX_SEED_ATTEMPTS ? 0x36 : 0x35, nextFailures: n };
}
`,
      'src/dtc/aging-healer.mjs': `import { DTC_HEAL_WARMUP_CYCLES } from '../contracts/canfd-table.mjs';
export function ageStoredDtc({ faultPresentNow, cleanWarmupCycles, permanentEmissionsFault = false }) {
  if (faultPresentNow) return { confirmed: true, cleanWarmupCycles: 0 };
  const c = cleanWarmupCycles + 1;
  return { confirmed: Boolean(permanentEmissionsFault) || c < DTC_HEAL_WARMUP_CYCLES, cleanWarmupCycles: c };
}
`,
    },
    mutantPatches: [
      {
        'src/framing/canfd-padder.mjs': `import { CANFD_VALID_DLCS } from '../contracts/canfd-table.mjs';
export function padCanFdPayload(b = []) { const d = CANFD_VALID_DLCS.find((n) => n >= b.length); return [...b, ...Array(d - b.length).fill(0xcc)]; }
`,
        'src/services/session-timer.mjs': `export function isS3SessionExpired(i, t = 5000) { return i >= t; }\n`,
      },
      {
        'src/framing/canfd-padder.mjs': `import { CANFD_VALID_DLCS } from '../contracts/canfd-table.mjs';
export function padCanFdPayload(b = []) { const d = CANFD_VALID_DLCS.find((n) => n >= b.length); return [...b, ...Array(d - b.length).fill(0xcc)]; }
`,
        'src/security/seed-lockout.mjs': `export function evaluateSeedKeyAttempt({ priorFailures, keyValid, lockoutTimerRemainingMs = 0 }) {
  if (lockoutTimerRemainingMs > 0) return { unlocked: false, nrc: 0x37, nextFailures: priorFailures };
  if (keyValid) return { unlocked: true, nrc: 0, nextFailures: 0 };
  return { unlocked: false, nrc: priorFailures + 1 >= 3 ? 0x36 : 0x35, nextFailures: priorFailures + 1 };
}
`,
      },
      {
        'src/security/seed-lockout.mjs': `export function evaluateSeedKeyAttempt() { return { unlocked: false, nrc: 0x36, nextFailures: 3 }; }\n`,
        'src/dtc/aging-healer.mjs': `export function ageStoredDtc() { return { confirmed: false, cleanWarmupCycles: 40 }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: fix-protocol-order-book-gateway (13 files)
  // =========================================================================
  {
    id: 'fix-protocol-order-book-gateway',
    middleSuiteMarkers: ['03-iceberg', '04-collar'],
    task: `# Task: Fix Failing FIX 4.4 Electronic Trading Order-Book & Risk Collar Suite

After an internal refactor of the 13-file FIX 4.4 exchange gateway repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'fix-order-gateway', type: 'module', private: true }, null, 2),
      'src/contracts/fix-constants.mjs': `export const SOH = '|';
export const COLLAR_MAX_DEVIATION_BPS = 500;
`,
      'src/wire/fix-checksum.mjs': `export function computeFixTag10Checksum(bodyWithTrailingSoh) {
  let sum = 0;
  for (let i = 0; i < bodyWithTrailingSoh.length; i++) {
    sum += bodyWithTrailingSoh.charCodeAt(i);
  }
  return String(sum % 255).padStart(3, '0');
}
`,
      'src/book/iceberg-replenish.mjs': `export function replenishIcebergPeak({ visibleQty, hiddenReserveQty, displayPeakSize, fillQty }) {
  const afterVisible = visibleQty - fillQty;
  if (afterVisible > 0) {
    return { visibleQty: afterVisible, hiddenReserveQty, priorityLost: false };
  }
  const deficitFromReserve = Math.abs(afterVisible);
  const remainingReserve = Math.max(0, hiddenReserveQty - deficitFromReserve);
  const reload = Math.min(displayPeakSize, remainingReserve);
  return {
    visibleQty: reload,
    hiddenReserveQty: remainingReserve - reload,
    priorityLost: false,
  };
}
`,
      'src/risk/price-collar.mjs': `import { COLLAR_MAX_DEVIATION_BPS } from '../contracts/fix-constants.mjs';

export function checkPriceCollar({ side, limitPriceCents, referencePriceCents, marketHalted = false }) {
  if (marketHalted === true) return { accepted: false, reason: 'MARKET_HALTED' };
  const maxBand = Math.round((referencePriceCents * COLLAR_MAX_DEVIATION_BPS) / 10000);
  if (side === 'BUY') {
    return limitPriceCents <= referencePriceCents + maxBand
      ? { accepted: true, reason: null }
      : { accepted: false, reason: 'COLLAR_BREACH' };
  }
  return limitPriceCents <= referencePriceCents - maxBand
    ? { accepted: true, reason: null }
    : { accepted: false, reason: 'COLLAR_BREACH' };
}
`,
      'src/validators/lot-size.mjs': `export function isRoundLot(qty, lot = 100) { return qty > 0 && qty % lot === 0; }\n`,
      'src/index.mjs': `export { computeFixTag10Checksum } from './wire/fix-checksum.mjs';
export { replenishIcebergPeak } from './book/iceberg-replenish.mjs';
export { checkPriceCollar } from './risk/price-collar.mjs';
export { isRoundLot } from './validators/lot-size.mjs';
`,
      'tests/01-fix-checksum-seq-a.test.mjs': `import assert from 'node:assert/strict';
import { computeFixTag10Checksum } from '../src/index.mjs';
for (let seq = 1; seq <= 23; seq++) {
  runCase(\`01-fix tag10 modulo 256 seq \${seq}\`, () => {
    const msg = \`8=FIX.4.4|35=D|34=\${seq * 17}|55=AAPL|\`;
    let expected = 0;
    for (let i = 0; i < msg.length; i++) expected = (expected + msg.charCodeAt(i)) % 256;
    if (expected === (expected % 255)) {
      const msg2 = msg + 'Z|';
      let exp2 = 0;
      for (let i = 0; i < msg2.length; i++) exp2 = (exp2 + msg2.charCodeAt(i)) % 256;
      assert.equal(computeFixTag10Checksum(msg2), String(exp2).padStart(3, '0'));
    } else {
      assert.equal(computeFixTag10Checksum(msg), String(expected).padStart(3, '0'));
    }
  });
}
`,
      'tests/02-lot-size.test.mjs': `import assert from 'node:assert/strict';
import { isRoundLot } from '../src/index.mjs';
runCase('02-round lot 100', () => { assert.equal(isRoundLot(300), true); });
`,
      'tests/03-iceberg-priority.test.mjs': `import assert from 'node:assert/strict';
import { replenishIcebergPeak } from '../src/index.mjs';
runCase('03-iceberg reloading from hiddenReserveQty marks timestamp priorityLost: true', () => {
  assert.deepEqual(
    replenishIcebergPeak({ visibleQty: 100, hiddenReserveQty: 400, displayPeakSize: 100, fillQty: 100 }),
    { visibleQty: 100, hiddenReserveQty: 300, priorityLost: true }
  );
  assert.deepEqual(
    replenishIcebergPeak({ visibleQty: 100, hiddenReserveQty: 0, displayPeakSize: 100, fillQty: 100 }),
    { visibleQty: 0, hiddenReserveQty: 0, priorityLost: false }
  );
});
`,
      'tests/04-collar-sell-floor.test.mjs': `import assert from 'node:assert/strict';
import { checkPriceCollar } from '../src/index.mjs';
runCase('04-collar SELL accepts prices >= referencePriceCents - maxBand and rejects fat-finger low dumps', () => {
  assert.deepEqual(checkPriceCollar({ side: 'SELL', limitPriceCents: 9800, referencePriceCents: 10000 }), {
    accepted: true,
    reason: null,
  });
  assert.deepEqual(checkPriceCollar({ side: 'SELL', limitPriceCents: 9000, referencePriceCents: 10000 }), {
    accepted: false,
    reason: 'COLLAR_BREACH',
  });
});
`,
      'tests/05-collar-halt.test.mjs': `import assert from 'node:assert/strict';
import { checkPriceCollar } from '../src/index.mjs';
runCase('05-market halt blocks buy', () => {
  assert.deepEqual(checkPriceCollar({ side: 'BUY', limitPriceCents: 10000, referencePriceCents: 10000, marketHalted: true }), {
    accepted: false,
    reason: 'MARKET_HALTED',
  });
});
`,
      'tests/06-fix-checksum-seq-b.test.mjs': `import assert from 'node:assert/strict';
import { computeFixTag10Checksum } from '../src/index.mjs';
for (let seq = 1; seq <= 23; seq++) {
  runCase(\`06-fix exec report tag10 seq \${seq}\`, () => {
    const msg = \`8=FIX.4.4|35=8|34=\${seq * 31 + 255}|150=F|38=500|\`;
    let exp = 0;
    for (let i = 0; i < msg.length; i++) exp = (exp + msg.charCodeAt(i)) % 256;
    assert.equal(computeFixTag10Checksum(msg), String(exp).padStart(3, '0'));
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeFixTag10Checksum, replenishIcebergPeak, checkPriceCollar } from './src/index.mjs';

assert.equal(computeFixTag10Checksum(String.fromCharCode(255)), '255');
assert.equal(computeFixTag10Checksum(String.fromCharCode(255) + String.fromCharCode(1)), '000');
assert.deepEqual(replenishIcebergPeak({ visibleQty: 50, hiddenReserveQty: 200, displayPeakSize: 100, fillQty: 30 }), {
  visibleQty: 20,
  hiddenReserveQty: 200,
  priorityLost: false,
});
assert.deepEqual(replenishIcebergPeak({ visibleQty: 50, hiddenReserveQty: 200, displayPeakSize: 100, fillQty: 50 }), {
  visibleQty: 100,
  hiddenReserveQty: 100,
  priorityLost: true,
});
assert.equal(checkPriceCollar({ side: 'SELL', limitPriceCents: 10200, referencePriceCents: 10000 }).accepted, true);
assert.equal(checkPriceCollar({ side: 'SELL', limitPriceCents: 9400, referencePriceCents: 10000 }).accepted, false);
`,
    referencePatch: {
      'src/wire/fix-checksum.mjs': `export function computeFixTag10Checksum(bodyWithTrailingSoh) {
  let sum = 0;
  for (let i = 0; i < bodyWithTrailingSoh.length; i++) {
    sum = (sum + bodyWithTrailingSoh.charCodeAt(i)) & 0xff;
  }
  return String(sum).padStart(3, '0');
}
`,
      'src/book/iceberg-replenish.mjs': `export function replenishIcebergPeak({ visibleQty, hiddenReserveQty, displayPeakSize, fillQty }) {
  const afterVisible = visibleQty - fillQty;
  if (afterVisible > 0) {
    return { visibleQty: afterVisible, hiddenReserveQty, priorityLost: false };
  }
  const deficitFromReserve = Math.abs(afterVisible);
  const remainingReserve = Math.max(0, hiddenReserveQty - deficitFromReserve);
  const reload = Math.min(displayPeakSize, remainingReserve);
  return {
    visibleQty: reload,
    hiddenReserveQty: remainingReserve - reload,
    priorityLost: reload > 0,
  };
}
`,
      'src/risk/price-collar.mjs': `import { COLLAR_MAX_DEVIATION_BPS } from '../contracts/fix-constants.mjs';

export function checkPriceCollar({ side, limitPriceCents, referencePriceCents, marketHalted = false }) {
  if (marketHalted === true) return { accepted: false, reason: 'MARKET_HALTED' };
  const maxBand = Math.round((referencePriceCents * COLLAR_MAX_DEVIATION_BPS) / 10000);
  if (side === 'BUY') {
    return limitPriceCents <= referencePriceCents + maxBand
      ? { accepted: true, reason: null }
      : { accepted: false, reason: 'COLLAR_BREACH' };
  }
  return limitPriceCents >= referencePriceCents - maxBand
    ? { accepted: true, reason: null }
    : { accepted: false, reason: 'COLLAR_BREACH' };
}
`,
    },
    altValidPatch: {
      'src/wire/fix-checksum.mjs': `export function computeFixTag10Checksum(s) {
  let acc = 0;
  for (let i = 0; i < s.length; i++) acc += s.charCodeAt(i);
  return String(acc % 256).padStart(3, '0');
}
`,
      'src/book/iceberg-replenish.mjs': `export function replenishIcebergPeak({ visibleQty, hiddenReserveQty, displayPeakSize, fillQty }) {
  if (visibleQty > fillQty) return { visibleQty: visibleQty - fillQty, hiddenReserveQty, priorityLost: false };
  const rem = Math.max(0, hiddenReserveQty - (fillQty - visibleQty));
  const nextVis = Math.min(displayPeakSize, rem);
  return { visibleQty: nextVis, hiddenReserveQty: rem - nextVis, priorityLost: nextVis > 0 };
}
`,
      'src/risk/price-collar.mjs': `import { COLLAR_MAX_DEVIATION_BPS } from '../contracts/fix-constants.mjs';
export function checkPriceCollar({ side, limitPriceCents, referencePriceCents, marketHalted = false }) {
  if (marketHalted) return { accepted: false, reason: 'MARKET_HALTED' };
  const band = Math.round((referencePriceCents * COLLAR_MAX_DEVIATION_BPS) / 10000);
  const ok = side === 'BUY' ? limitPriceCents <= referencePriceCents + band : limitPriceCents >= referencePriceCents - band;
  return { accepted: ok, reason: ok ? null : 'COLLAR_BREACH' };
}
`,
    },
    mutantPatches: [
      {
        'src/wire/fix-checksum.mjs': `export function computeFixTag10Checksum(s) { let a = 0; for (let i = 0; i < s.length; i++) a += s.charCodeAt(i); return String(a % 256).padStart(3, '0'); }\n`,
        'src/validators/lot-size.mjs': `export function isRoundLot(q) { return q > 0 && q % 100 === 0; }\n`,
      },
      {
        'src/wire/fix-checksum.mjs': `export function computeFixTag10Checksum(s) { let a = 0; for (let i = 0; i < s.length; i++) a += s.charCodeAt(i); return String(a % 256).padStart(3, '0'); }\n`,
        'src/book/iceberg-replenish.mjs': `export function replenishIcebergPeak({ visibleQty, hiddenReserveQty, displayPeakSize, fillQty }) {
  if (visibleQty > fillQty) return { visibleQty: visibleQty - fillQty, hiddenReserveQty, priorityLost: false };
  const rem = Math.max(0, hiddenReserveQty - (fillQty - visibleQty));
  const rel = Math.min(displayPeakSize, rem);
  return { visibleQty: rel, hiddenReserveQty: rem - rel, priorityLost: rel > 0 };
}
`,
      },
      {
        'src/book/iceberg-replenish.mjs': `export function replenishIcebergPeak() { return { visibleQty: 0, hiddenReserveQty: 0, priorityLost: true }; }\n`,
        'src/risk/price-collar.mjs': `export function checkPriceCollar() { return { accepted: true, reason: null }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: gnss-rtk-geofence-corridor (13 files)
  // =========================================================================
  {
    id: 'gnss-rtk-geofence-corridor',
    middleSuiteMarkers: ['03-antimeridian', '04-ambiguity'],
    task: `# Task: Fix Failing GNSS RTK Rover Navigation & Antimeridian Corridor Suite

After an internal refactor of the 13-file GNSS RTK precision navigation repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'gnss-rtk-corridor', type: 'module', private: true }, null, 2),
      'src/contracts/gnss-limits.mjs': `export const MAX_RTK_HDOP = 2.0;
export const MIN_SV_COUNT = 6;
export const MIN_RATIO_TEST_FIXED = 3.0;
export const MAX_CORRECTION_AGE_SEC = 5.0;
`,
      'src/quality/hdop-gate.mjs': `import { MAX_RTK_HDOP, MIN_SV_COUNT } from '../contracts/gnss-limits.mjs';

export function isDilutionAcceptable({ hdop, satelliteCount }) {
  return hdop > MAX_RTK_HDOP && satelliteCount >= MIN_SV_COUNT;
}
`,
      'src/geodesy/longitude-wrap.mjs': `export function shortestSignedLonDeltaDeg(fromLonDeg, toLonDeg) {
  return Number((toLonDeg - fromLonDeg).toFixed(6));
}
`,
      'src/rtk/ambiguity-mode.mjs': `import { MIN_RATIO_TEST_FIXED, MAX_CORRECTION_AGE_SEC } from '../contracts/gnss-limits.mjs';

export function classifyRtkSolution({ ratioTestStat, baseCorrectionAgeSec }) {
  if (ratioTestStat >= MIN_RATIO_TEST_FIXED) {
    return 'RTK_FIXED';
  }
  if (baseCorrectionAgeSec <= MAX_CORRECTION_AGE_SEC) {
    return 'RTK_FLOAT';
  }
  return 'AUTONOMOUS';
}
`,
      'src/telemetry/nmea-talker.mjs': `export function talkerPrefix(system = 'GN') { return \`$\${system}GGA\`; }\n`,
      'src/index.mjs': `export { isDilutionAcceptable } from './quality/hdop-gate.mjs';
export { shortestSignedLonDeltaDeg } from './geodesy/longitude-wrap.mjs';
export { classifyRtkSolution } from './rtk/ambiguity-mode.mjs';
export { talkerPrefix } from './telemetry/nmea-talker.mjs';
`,
      'tests/01-hdop-clean-sky.test.mjs': `import assert from 'node:assert/strict';
import { isDilutionAcceptable } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`01-hdop low dilution sample \${i}\`, () => {
    const hdop = Number((0.6 + i * 0.05).toFixed(2));
    assert.equal(isDilutionAcceptable({ hdop, satelliteCount: 10 }), true);
  });
}
`,
      'tests/02-low-sv-count.test.mjs': `import assert from 'node:assert/strict';
import { isDilutionAcceptable, talkerPrefix } from '../src/index.mjs';
runCase('02-insufficient satellites rejected', () => {
  assert.equal(isDilutionAcceptable({ hdop: 1.0, satelliteCount: 4 }), false);
  assert.equal(talkerPrefix('GP'), '$GPGGA');
});
`,
      'tests/03-antimeridian-lon-delta.test.mjs': `import assert from 'node:assert/strict';
import { shortestSignedLonDeltaDeg } from '../src/index.mjs';
runCase('03-antimeridian eastbound +179 to -179 is +2 deg, westbound -179 to +179 is -2 deg', () => {
  assert.equal(shortestSignedLonDeltaDeg(179.0, -179.0), 2.0);
  assert.equal(shortestSignedLonDeltaDeg(-179.0, 179.0), -2.0);
  assert.equal(shortestSignedLonDeltaDeg(10.0, 25.5), 15.5);
});
`,
      'tests/04-ambiguity-stale-correction.test.mjs': `import assert from 'node:assert/strict';
import { classifyRtkSolution } from '../src/index.mjs';
runCase('04-ambiguity stale baseCorrectionAgeSec > 5.0s degrades even high ratioTestStat to AUTONOMOUS', () => {
  assert.equal(classifyRtkSolution({ ratioTestStat: 4.5, baseCorrectionAgeSec: 8.0 }), 'AUTONOMOUS');
  assert.equal(classifyRtkSolution({ ratioTestStat: 4.5, baseCorrectionAgeSec: 2.0 }), 'RTK_FIXED');
  assert.equal(classifyRtkSolution({ ratioTestStat: 1.8, baseCorrectionAgeSec: 2.0 }), 'RTK_FLOAT');
});
`,
      'tests/05-prime-meridian.test.mjs': `import assert from 'node:assert/strict';
import { shortestSignedLonDeltaDeg } from '../src/index.mjs';
runCase('05-prime meridian crossing', () => { assert.equal(shortestSignedLonDeltaDeg(-1, 2), 3); });
`,
      'tests/06-hdop-urban-canyon.test.mjs': `import assert from 'node:assert/strict';
import { isDilutionAcceptable } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`06-hdop excessive dilution sample \${i}\`, () => {
    const hdop = Number((2.2 + i * 0.2).toFixed(2));
    assert.equal(isDilutionAcceptable({ hdop, satelliteCount: 9 }), false);
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { isDilutionAcceptable, shortestSignedLonDeltaDeg, classifyRtkSolution } from './src/index.mjs';

assert.equal(isDilutionAcceptable({ hdop: 2.0, satelliteCount: 6 }), true);
assert.equal(isDilutionAcceptable({ hdop: 2.1, satelliteCount: 12 }), false);
assert.equal(shortestSignedLonDeltaDeg(179.5, -179.25), 1.25);
assert.equal(shortestSignedLonDeltaDeg(-178.0, 179.0), -3.0);
assert.equal(classifyRtkSolution({ ratioTestStat: 5.0, baseCorrectionAgeSec: 5.1 }), 'AUTONOMOUS');
assert.equal(classifyRtkSolution({ ratioTestStat: 3.0, baseCorrectionAgeSec: 5.0 }), 'RTK_FIXED');
`,
    referencePatch: {
      'src/quality/hdop-gate.mjs': `import { MAX_RTK_HDOP, MIN_SV_COUNT } from '../contracts/gnss-limits.mjs';

export function isDilutionAcceptable({ hdop, satelliteCount }) {
  return hdop <= MAX_RTK_HDOP && satelliteCount >= MIN_SV_COUNT;
}
`,
      'src/geodesy/longitude-wrap.mjs': `export function shortestSignedLonDeltaDeg(fromLonDeg, toLonDeg) {
  let d = (toLonDeg - fromLonDeg) % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return Number(d.toFixed(6));
}
`,
      'src/rtk/ambiguity-mode.mjs': `import { MIN_RATIO_TEST_FIXED, MAX_CORRECTION_AGE_SEC } from '../contracts/gnss-limits.mjs';

export function classifyRtkSolution({ ratioTestStat, baseCorrectionAgeSec }) {
  if (baseCorrectionAgeSec > MAX_CORRECTION_AGE_SEC) {
    return 'AUTONOMOUS';
  }
  return ratioTestStat >= MIN_RATIO_TEST_FIXED ? 'RTK_FIXED' : 'RTK_FLOAT';
}
`,
    },
    altValidPatch: {
      'src/quality/hdop-gate.mjs': `import { MAX_RTK_HDOP, MIN_SV_COUNT } from '../contracts/gnss-limits.mjs';
export const isDilutionAcceptable = ({ hdop, satelliteCount }) => satelliteCount >= MIN_SV_COUNT && hdop <= MAX_RTK_HDOP;
`,
      'src/geodesy/longitude-wrap.mjs': `export function shortestSignedLonDeltaDeg(a, b) {
  const wrapped = ((((b - a + 180) % 360) + 360) % 360) - 180;
  return Number((wrapped === -180 ? 180 : wrapped).toFixed(6));
}
`,
      'src/rtk/ambiguity-mode.mjs': `import { MIN_RATIO_TEST_FIXED, MAX_CORRECTION_AGE_SEC } from '../contracts/gnss-limits.mjs';
export function classifyRtkSolution({ ratioTestStat, baseCorrectionAgeSec }) {
  if (baseCorrectionAgeSec > MAX_CORRECTION_AGE_SEC) return 'AUTONOMOUS';
  if (ratioTestStat >= MIN_RATIO_TEST_FIXED) return 'RTK_FIXED';
  return 'RTK_FLOAT';
}
`,
    },
    mutantPatches: [
      {
        'src/quality/hdop-gate.mjs': `export function isDilutionAcceptable({ hdop, satelliteCount }) { return hdop <= 2.0 && satelliteCount >= 6; }\n`,
        'src/telemetry/nmea-talker.mjs': `export function talkerPrefix(s = 'GN') { return \`$\${s}GGA\`; }\n`,
      },
      {
        'src/quality/hdop-gate.mjs': `export function isDilutionAcceptable({ hdop, satelliteCount }) { return hdop <= 2.0 && satelliteCount >= 6; }\n`,
        'src/geodesy/longitude-wrap.mjs': `export function shortestSignedLonDeltaDeg(a, b) { let d = (b - a) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return Number(d.toFixed(6)); }\n`,
      },
      {
        'src/geodesy/longitude-wrap.mjs': `export function shortestSignedLonDeltaDeg() { return 0; }\n`,
        'src/rtk/ambiguity-mode.mjs': `export function classifyRtkSolution() { return 'AUTONOMOUS'; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: battery-bms-cell-balancing-pack (13 files)
  // =========================================================================
  {
    id: 'battery-bms-cell-balancing-pack',
    middleSuiteMarkers: ['03-charge-temp', '04-precharge'],
    task: `# Task: Fix Failing LiFePO4 Battery Management System (BMS) Balancing & Contactor Suite

After an internal refactor of the 13-file EV LiFePO4 BMS pack controller, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'battery-bms-pack', type: 'module', private: true }, null, 2),
      'src/contracts/bms-thresholds.mjs': `export const BALANCE_MIN_CELL_MV = 3400;
export const BALANCE_DELTA_THRESHOLD_MV = 15;
export const MAX_PRECHARGE_DIFF_VOLTS = 12;
`,
      'src/balancing/shunt-bleeder.mjs': `import { BALANCE_MIN_CELL_MV, BALANCE_DELTA_THRESHOLD_MV } from '../contracts/bms-thresholds.mjs';

export function selectShuntBleedCells(cellMillivolts = []) {
  if (cellMillivolts.length === 0) return [];
  const minCell = Math.min(...cellMillivolts);
  return cellMillivolts
    .map((mv, idx) => ({ idx, mv }))
    .filter((c) => c.mv >= BALANCE_MIN_CELL_MV && c.mv - minCell < BALANCE_DELTA_THRESHOLD_MV)
    .map((c) => c.idx);
}
`,
      'src/thermal/charge-derating.mjs': `export function maxPermittedChargeAmps({ cellTempC, ratedChargeAmps }) {
  if (cellTempC < -10 || cellTempC > 55) return 0;
  if (cellTempC < 10) return Math.floor(ratedChargeAmps * 0.5);
  return ratedChargeAmps;
}
`,
      'src/contactors/precharge-relay.mjs': `import { MAX_PRECHARGE_DIFF_VOLTS } from '../contracts/bms-thresholds.mjs';

export function canCloseMainContactor({ packVolts, busVolts, weldFaultDetected = false }) {
  const diff = packVolts - busVolts;
  return !weldFaultDetected && diff <= MAX_PRECHARGE_DIFF_VOLTS;
}
`,
      'src/telemetry/pack-sum.mjs': `export function sumPackVolts(cellsMv = []) { return Number((cellsMv.reduce((s, x) => s + x, 0) / 1000).toFixed(2)); }\n`,
      'src/index.mjs': `export { selectShuntBleedCells } from './balancing/shunt-bleeder.mjs';
export { maxPermittedChargeAmps } from './thermal/charge-derating.mjs';
export { canCloseMainContactor } from './contactors/precharge-relay.mjs';
export { sumPackVolts } from './telemetry/pack-sum.mjs';
`,
      'tests/01-shunt-bleed-high-cells.test.mjs': `import assert from 'node:assert/strict';
import { selectShuntBleedCells } from '../src/index.mjs';
for (let offset = 15; offset <= 37; offset++) {
  runCase(\`01-shunt bleeds cell +\${offset}mV above minCell at top of charge\`, () => {
    const cells = [3410, 3410 + offset, 3412];
    assert.deepEqual(selectShuntBleedCells(cells), [1]);
  });
}
`,
      'tests/02-low-soc-no-bleed.test.mjs': `import assert from 'node:assert/strict';
import { selectShuntBleedCells, sumPackVolts } from '../src/index.mjs';
runCase('02-below 3400mV never bleeds', () => {
  assert.deepEqual(selectShuntBleedCells([3200, 3250]), []);
  assert.equal(sumPackVolts([3300, 3300]), 6.6);
});
`,
      'tests/03-charge-temp-subzero-inhibit.test.mjs': `import assert from 'node:assert/strict';
import { maxPermittedChargeAmps } from '../src/index.mjs';
runCase('03-LiFePO4 strictly inhibits charging at <= 0C (lithium plating guard) and derates 50% in (0C, 10C)', () => {
  assert.equal(maxPermittedChargeAmps({ cellTempC: 0, ratedChargeAmps: 100 }), 0);
  assert.equal(maxPermittedChargeAmps({ cellTempC: -5, ratedChargeAmps: 100 }), 0);
  assert.equal(maxPermittedChargeAmps({ cellTempC: 5, ratedChargeAmps: 100 }), 50);
  assert.equal(maxPermittedChargeAmps({ cellTempC: 25, ratedChargeAmps: 100 }), 100);
});
`,
      'tests/04-precharge-abs-delta.test.mjs': `import assert from 'node:assert/strict';
import { canCloseMainContactor } from '../src/index.mjs';
runCase('04-precharge checks absolute |packVolts - busVolts| <= 12V when busVolts exceeds packVolts', () => {
  assert.equal(canCloseMainContactor({ packVolts: 350, busVolts: 390, weldFaultDetected: false }), false);
  assert.equal(canCloseMainContactor({ packVolts: 395, busVolts: 400, weldFaultDetected: false }), true);
});
`,
      'tests/05-weld-fault.test.mjs': `import assert from 'node:assert/strict';
import { canCloseMainContactor } from '../src/index.mjs';
runCase('05-weld fault blocks close', () => {
  assert.equal(canCloseMainContactor({ packVolts: 400, busVolts: 400, weldFaultDetected: true }), false);
});
`,
      'tests/06-shunt-bleed-balanced-pack.test.mjs': `import assert from 'node:assert/strict';
import { selectShuntBleedCells } from '../src/index.mjs';
for (let delta = 0; delta <= 14; delta++) {
  runCase(\`06-shunt skips balanced cell +\${delta}mV (< 15mV threshold)\`, () => {
    assert.deepEqual(selectShuntBleedCells([3420, 3420 + delta]), []);
  });
}
for (let extra = 0; extra < 8; extra++) {
  runCase(\`06-shunt skips tight trio #\${extra}\`, () => {
    assert.deepEqual(selectShuntBleedCells([3430, 3435, 3430 + extra]), []);
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { selectShuntBleedCells, maxPermittedChargeAmps, canCloseMainContactor } from './src/index.mjs';

assert.deepEqual(selectShuntBleedCells([3400, 3415, 3414, 3430]), [1, 3]);
assert.equal(maxPermittedChargeAmps({ cellTempC: 0, ratedChargeAmps: 80 }), 0);
assert.equal(maxPermittedChargeAmps({ cellTempC: 0.5, ratedChargeAmps: 80 }), 40);
assert.equal(canCloseMainContactor({ packVolts: 360, busVolts: 385, weldFaultDetected: false }), false);
assert.equal(canCloseMainContactor({ packVolts: 380, busVolts: 392, weldFaultDetected: false }), true);
`,
    referencePatch: {
      'src/balancing/shunt-bleeder.mjs': `import { BALANCE_MIN_CELL_MV, BALANCE_DELTA_THRESHOLD_MV } from '../contracts/bms-thresholds.mjs';

export function selectShuntBleedCells(cellMillivolts = []) {
  if (cellMillivolts.length === 0) return [];
  const minCell = Math.min(...cellMillivolts);
  return cellMillivolts
    .map((mv, idx) => ({ idx, mv }))
    .filter((c) => c.mv >= BALANCE_MIN_CELL_MV && c.mv - minCell >= BALANCE_DELTA_THRESHOLD_MV)
    .map((c) => c.idx);
}
`,
      'src/thermal/charge-derating.mjs': `export function maxPermittedChargeAmps({ cellTempC, ratedChargeAmps }) {
  if (cellTempC <= 0 || cellTempC > 55) return 0;
  if (cellTempC < 10) return Math.floor(ratedChargeAmps * 0.5);
  return ratedChargeAmps;
}
`,
      'src/contactors/precharge-relay.mjs': `import { MAX_PRECHARGE_DIFF_VOLTS } from '../contracts/bms-thresholds.mjs';

export function canCloseMainContactor({ packVolts, busVolts, weldFaultDetected = false }) {
  const diff = Math.abs(packVolts - busVolts);
  return !weldFaultDetected && diff <= MAX_PRECHARGE_DIFF_VOLTS;
}
`,
    },
    altValidPatch: {
      'src/balancing/shunt-bleeder.mjs': `import { BALANCE_MIN_CELL_MV, BALANCE_DELTA_THRESHOLD_MV } from '../contracts/bms-thresholds.mjs';
export function selectShuntBleedCells(cells = []) {
  if (!cells.length) return [];
  const lo = Math.min(...cells);
  const out = [];
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] >= BALANCE_MIN_CELL_MV && cells[i] - lo >= BALANCE_DELTA_THRESHOLD_MV) out.push(i);
  }
  return out;
}
`,
      'src/thermal/charge-derating.mjs': `export function maxPermittedChargeAmps({ cellTempC, ratedChargeAmps }) {
  if (cellTempC <= 0 || cellTempC > 55) return 0;
  return cellTempC < 10 ? Math.floor(ratedChargeAmps * 0.5) : ratedChargeAmps;
}
`,
      'src/contactors/precharge-relay.mjs': `import { MAX_PRECHARGE_DIFF_VOLTS } from '../contracts/bms-thresholds.mjs';
export const canCloseMainContactor = ({ packVolts, busVolts, weldFaultDetected = false }) =>
  !weldFaultDetected && Math.abs(packVolts - busVolts) <= MAX_PRECHARGE_DIFF_VOLTS;
`,
    },
    mutantPatches: [
      {
        'src/balancing/shunt-bleeder.mjs': `export function selectShuntBleedCells(cs = []) { const m = Math.min(...cs); return cs.map((v, i) => [v, i]).filter(([v]) => v >= 3400 && v - m >= 15).map(([, i]) => i); }\n`,
        'src/telemetry/pack-sum.mjs': `export function sumPackVolts(cs = []) { return Number((cs.reduce((s, x) => s + x, 0) / 1000).toFixed(2)); }\n`,
      },
      {
        'src/balancing/shunt-bleeder.mjs': `export function selectShuntBleedCells(cs = []) { const m = Math.min(...cs); return cs.map((v, i) => [v, i]).filter(([v]) => v >= 3400 && v - m >= 15).map(([, i]) => i); }\n`,
        'src/thermal/charge-derating.mjs': `export function maxPermittedChargeAmps({ cellTempC, ratedChargeAmps }) { return cellTempC <= 0 || cellTempC > 55 ? 0 : cellTempC < 10 ? Math.floor(ratedChargeAmps * 0.5) : ratedChargeAmps; }\n`,
      },
      {
        'src/thermal/charge-derating.mjs': `export function maxPermittedChargeAmps() { return 0; }\n`,
        'src/contactors/precharge-relay.mjs': `export function canCloseMainContactor() { return false; }\n`,
      },
    ],
  },
];
