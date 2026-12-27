// Tasks 6-10 (13-File ESM Multi-Subsystem Runtime Debugging Workspaces)
// for Study BU-2: shannon-runtime-syndrome-compact-output.

export const TASKS_B = [
  // =========================================================================
  // TASK 6: dicom-radiology-dose-exposure (13 files)
  // =========================================================================
  {
    id: 'dicom-radiology-dose-exposure',
    middleSuiteMarkers: ['03-ssde', '04-uid'],
    task: `# Task: Fix Failing DICOM CT Radiation Dose-Length Product & Anonymizer Suite

After an internal refactor of the 13-file DICOM CT radiation dose & de-identification repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'dicom-dose-exposure', type: 'module', private: true }, null, 2),
      'src/contracts/dicom-limits.mjs': `export const PEDIATRIC_SSDE_ALERT_MGY = 25.0;
export const ADULT_SSDE_ALERT_MGY = 60.0;
export const ORG_UID_ROOT = '1.2.840.99999.';
`,
      'src/dosimetry/dlp-calc.mjs': `export function computeScanDlpMgyCm(ctdivolMgy, scanLengthMm) {
  if (ctdivolMgy < 0 || scanLengthMm < 0) throw new RangeError('Negative CT dose input');
  return Number((ctdivolMgy * scanLengthMm).toFixed(2));
}
`,
      'src/dosimetry/ssde-alert.mjs': `import { PEDIATRIC_SSDE_ALERT_MGY, ADULT_SSDE_ALERT_MGY } from '../contracts/dicom-limits.mjs';

export function evaluateSsdeNotification({ ctdivolMgy, sizeConversionFactor, patientAgeYears }) {
  const ssdeMgy = Number((ctdivolMgy * sizeConversionFactor).toFixed(2));
  const cap = patientAgeYears < 12 ? PEDIATRIC_SSDE_ALERT_MGY : ADULT_SSDE_ALERT_MGY;
  return {
    ssdeMgy,
    doseAlert: ssdeMgy >= cap,
  };
}
`,
      'src/privacy/uid-validator.mjs': `import { ORG_UID_ROOT } from '../contracts/dicom-limits.mjs';

export function isValidDicomUid(uid) {
  const s = String(uid ?? '');
  if (!s.startsWith(ORG_UID_ROOT) || s.length > 64) return false;
  const components = s.split('.');
  return components.every((part) => /^[0-9]+$/.test(part));
}
`,
      'src/telemetry/modality-tag.mjs': `export function isCtSeries(modality) { return String(modality).toUpperCase() === 'CT'; }\n`,
      'src/index.mjs': `export { computeScanDlpMgyCm } from './dosimetry/dlp-calc.mjs';
export { evaluateSsdeNotification } from './dosimetry/ssde-alert.mjs';
export { isValidDicomUid } from './privacy/uid-validator.mjs';
export { isCtSeries } from './telemetry/modality-tag.mjs';
`,
      'tests/01-dlp-thorax-mm-to-cm.test.mjs': `import assert from 'node:assert/strict';
import { computeScanDlpMgyCm } from '../src/index.mjs';
for (let mm = 100; mm <= 320; mm += 10) {
  runCase(\`01-dlp converts \${mm}mm scanLength to cm (mGy*cm)\`, () => {
    assert.equal(computeScanDlpMgyCm(12.0, mm), Number((12.0 * (mm / 10)).toFixed(2)));
  });
}
`,
      'tests/02-zero-scan-modality.test.mjs': `import assert from 'node:assert/strict';
import { computeScanDlpMgyCm, isCtSeries } from '../src/index.mjs';
runCase('02-zero scan length and CT check', () => {
  assert.equal(computeScanDlpMgyCm(10, 0), 0);
  assert.equal(isCtSeries('CT'), true);
});
`,
      'tests/03-ssde-pediatric-under-18.test.mjs': `import assert from 'node:assert/strict';
import { evaluateSsdeNotification } from '../src/index.mjs';
runCase('03-ssde pediatric threshold (25.0 mGy) applies to all minors strictly under 18 years (< 18)', () => {
  assert.deepEqual(evaluateSsdeNotification({ ctdivolMgy: 20.0, sizeConversionFactor: 1.5, patientAgeYears: 15 }), {
    ssdeMgy: 30.0,
    doseAlert: true,
  });
  assert.deepEqual(evaluateSsdeNotification({ ctdivolMgy: 20.0, sizeConversionFactor: 1.5, patientAgeYears: 18 }), {
    ssdeMgy: 30.0,
    doseAlert: false,
  });
});
`,
      'tests/04-uid-no-leading-zero.test.mjs': `import assert from 'node:assert/strict';
import { isValidDicomUid } from '../src/index.mjs';
runCase('04-uid DICOM PS3.5 forbids leading zeros on multi-digit components (e.g. ".01" invalid, ".0" valid)', () => {
  assert.equal(isValidDicomUid('1.2.840.99999.0.42'), true);
  assert.equal(isValidDicomUid('1.2.840.99999.01.42'), false);
});
`,
      'tests/05-uid-length.test.mjs': `import assert from 'node:assert/strict';
import { isValidDicomUid } from '../src/index.mjs';
runCase('05-uid > 64 chars rejected', () => {
  assert.equal(isValidDicomUid('1.2.840.99999.' + '1.'.repeat(30) + '1'), false);
});
`,
      'tests/06-dlp-abdomen-mm-to-cm.test.mjs': `import assert from 'node:assert/strict';
import { computeScanDlpMgyCm } from '../src/index.mjs';
for (let mm = 150; mm <= 370; mm += 10) {
  runCase(\`06-dlp abdomen \${mm}mm scanLength to cm\`, () => {
    assert.equal(computeScanDlpMgyCm(18.5, mm), Number((18.5 * (mm / 10)).toFixed(2)));
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeScanDlpMgyCm, evaluateSsdeNotification, isValidDicomUid } from './src/index.mjs';

assert.equal(computeScanDlpMgyCm(15, 250), 375);
assert.equal(evaluateSsdeNotification({ ctdivolMgy: 16, sizeConversionFactor: 1.6, patientAgeYears: 17 }).doseAlert, true);
assert.equal(evaluateSsdeNotification({ ctdivolMgy: 16, sizeConversionFactor: 1.6, patientAgeYears: 18 }).doseAlert, false);
assert.equal(isValidDicomUid('1.2.840.99999.0.7'), true);
assert.equal(isValidDicomUid('1.2.840.99999.00.7'), false);
`,
    referencePatch: {
      'src/dosimetry/dlp-calc.mjs': `export function computeScanDlpMgyCm(ctdivolMgy, scanLengthMm) {
  if (ctdivolMgy < 0 || scanLengthMm < 0) throw new RangeError('Negative CT dose input');
  return Number((ctdivolMgy * (scanLengthMm / 10)).toFixed(2));
}
`,
      'src/dosimetry/ssde-alert.mjs': `import { PEDIATRIC_SSDE_ALERT_MGY, ADULT_SSDE_ALERT_MGY } from '../contracts/dicom-limits.mjs';

export function evaluateSsdeNotification({ ctdivolMgy, sizeConversionFactor, patientAgeYears }) {
  const ssdeMgy = Number((ctdivolMgy * sizeConversionFactor).toFixed(2));
  const cap = patientAgeYears < 18 ? PEDIATRIC_SSDE_ALERT_MGY : ADULT_SSDE_ALERT_MGY;
  return {
    ssdeMgy,
    doseAlert: ssdeMgy >= cap,
  };
}
`,
      'src/privacy/uid-validator.mjs': `import { ORG_UID_ROOT } from '../contracts/dicom-limits.mjs';

export function isValidDicomUid(uid) {
  const s = String(uid ?? '');
  if (!s.startsWith(ORG_UID_ROOT) || s.length > 64) return false;
  const components = s.split('.');
  return components.every((part) => /^(?:0|[1-9][0-9]*)$/.test(part));
}
`,
    },
    altValidPatch: {
      'src/dosimetry/dlp-calc.mjs': `export function computeScanDlpMgyCm(ctdi, mm) {
  if (ctdi < 0 || mm < 0) throw new RangeError('Negative');
  return Number(((ctdi * mm) / 10).toFixed(2));
}
`,
      'src/dosimetry/ssde-alert.mjs': `import { PEDIATRIC_SSDE_ALERT_MGY, ADULT_SSDE_ALERT_MGY } from '../contracts/dicom-limits.mjs';
export function evaluateSsdeNotification({ ctdivolMgy, sizeConversionFactor, patientAgeYears }) {
  const ssdeMgy = Number((ctdivolMgy * sizeConversionFactor).toFixed(2));
  return { ssdeMgy, doseAlert: ssdeMgy >= (patientAgeYears < 18 ? PEDIATRIC_SSDE_ALERT_MGY : ADULT_SSDE_ALERT_MGY) };
}
`,
      'src/privacy/uid-validator.mjs': `import { ORG_UID_ROOT } from '../contracts/dicom-limits.mjs';
export function isValidDicomUid(uid) {
  const s = String(uid ?? '');
  if (!s.startsWith(ORG_UID_ROOT) || s.length > 64) return false;
  return s.split('.').every((p) => /^[0-9]+$/.test(p) && (p === '0' || !p.startsWith('0')));
}
`,
    },
    mutantPatches: [
      {
        'src/dosimetry/dlp-calc.mjs': `export function computeScanDlpMgyCm(c, m) { return Number(((c * m) / 10).toFixed(2)); }\n`,
        'src/telemetry/modality-tag.mjs': `export function isCtSeries(m) { return m === 'CT'; }\n`,
      },
      {
        'src/dosimetry/dlp-calc.mjs': `export function computeScanDlpMgyCm(c, m) { return Number(((c * m) / 10).toFixed(2)); }\n`,
        'src/dosimetry/ssde-alert.mjs': `export function evaluateSsdeNotification({ ctdivolMgy, sizeConversionFactor, patientAgeYears }) { const s = Number((ctdivolMgy * sizeConversionFactor).toFixed(2)); return { ssdeMgy: s, doseAlert: s >= (patientAgeYears < 18 ? 25 : 60) }; }\n`,
      },
      {
        'src/dosimetry/ssde-alert.mjs': `export function evaluateSsdeNotification() { return { ssdeMgy: 0, doseAlert: false }; }\n`,
        'src/privacy/uid-validator.mjs': `export function isValidDicomUid() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: voip-rtp-jitter-plc-buffer (13 files)
  // =========================================================================
  {
    id: 'voip-rtp-jitter-plc-buffer',
    middleSuiteMarkers: ['03-mos', '04-dtx'],
    task: `# Task: Fix Failing RFC-3550 VoIP RTP Sequence Wrap, MOS R-Factor, & DTX Silence Suite

After an internal refactor of the 13-file VoIP RTP jitter & packet-loss concealment repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'voip-rtp-jitter', type: 'module', private: true }, null, 2),
      'src/contracts/rtp-constants.mjs': `export const UINT16_MOD = 65536;
export const BASE_R_FACTOR = 93.2;
export const CN_PAYLOAD_TYPE = 13;
`,
      'src/rtp/seq-delta.mjs': `export function signedRtpSeqDelta(lastSeq, incomingSeq) {
  return incomingSeq - lastSeq;
}
`,
      'src/quality/mos-rfactor.mjs': `import { BASE_R_FACTOR } from '../contracts/rtp-constants.mjs';

export function estimateEffectiveRFactor({ oneWayDelayMs, lossPct }) {
  const delayImpairment = oneWayDelayMs > 150 ? (oneWayDelayMs - 150) * 0.1 : 0;
  const lossImpairment = lossPct * 2.5;
  const raw = BASE_R_FACTOR - delayImpairment + lossImpairment;
  return Number(Math.max(0, Math.min(100, raw)).toFixed(2));
}
`,
      'src/plc/dtx-gate.mjs': `import { CN_PAYLOAD_TYPE } from '../contracts/rtp-constants.mjs';

export function shouldTriggerPlcConcealment({ gapPackets, lastPayloadType, vadSilenceActive = false }) {
  if (gapPackets <= 0) return false;
  return true;
}
`,
      'src/telemetry/ptime.mjs': `export function samplesPerFrame(sampleRateHz = 8000, ptimeMs = 20) { return (sampleRateHz * ptimeMs) / 1000; }\n`,
      'src/index.mjs': `export { signedRtpSeqDelta } from './rtp/seq-delta.mjs';
export { estimateEffectiveRFactor } from './quality/mos-rfactor.mjs';
export { shouldTriggerPlcConcealment } from './plc/dtx-gate.mjs';
export { samplesPerFrame } from './telemetry/ptime.mjs';
`,
      'tests/01-rtp-forward-wrap.test.mjs': `import assert from 'node:assert/strict';
import { signedRtpSeqDelta } from '../src/index.mjs';
for (let step = 1; step <= 23; step++) {
  runCase(\`01-rtp uint16 wrap forward +\${step}\`, () => {
    const last = 65530;
    const next = (last + step) % 65536;
    if (next < last) {
      assert.equal(signedRtpSeqDelta(last, next), step);
    } else {
      assert.equal(signedRtpSeqDelta(65535, step - 1), step);
    }
  });
}
`,
      'tests/02-seq-contiguous.test.mjs': `import assert from 'node:assert/strict';
import { signedRtpSeqDelta, samplesPerFrame } from '../src/index.mjs';
runCase('02-normal contiguous seq and ptime', () => {
  assert.equal(signedRtpSeqDelta(100, 101), 1);
  assert.equal(samplesPerFrame(16000, 20), 320);
});
`,
      'tests/03-mos-packet-loss-penalty.test.mjs': `import assert from 'node:assert/strict';
import { estimateEffectiveRFactor } from '../src/index.mjs';
runCase('03-mos packet lossPct subtracts 2.5 * lossPct from R-factor', () => {
  assert.equal(estimateEffectiveRFactor({ oneWayDelayMs: 100, lossPct: 4 }), 83.2);
  assert.equal(estimateEffectiveRFactor({ oneWayDelayMs: 200, lossPct: 2 }), 83.2);
});
`,
      'tests/04-dtx-comfort-noise-suppress.test.mjs': `import assert from 'node:assert/strict';
import { shouldTriggerPlcConcealment } from '../src/index.mjs';
runCase('04-dtx suppresses PLC concealment during Comfort Noise (PT=13) or vadSilenceActive', () => {
  assert.equal(shouldTriggerPlcConcealment({ gapPackets: 5, lastPayloadType: 13, vadSilenceActive: false }), false);
  assert.equal(shouldTriggerPlcConcealment({ gapPackets: 5, lastPayloadType: 0, vadSilenceActive: true }), false);
  assert.equal(shouldTriggerPlcConcealment({ gapPackets: 2, lastPayloadType: 0, vadSilenceActive: false }), true);
});
`,
      'tests/05-plc-no-gap.test.mjs': `import assert from 'node:assert/strict';
import { shouldTriggerPlcConcealment } from '../src/index.mjs';
runCase('05-zero gap no PLC', () => {
  assert.equal(shouldTriggerPlcConcealment({ gapPackets: 0, lastPayloadType: 0 }), false);
});
`,
      'tests/06-rtp-reorder-backward-wrap.test.mjs': `import assert from 'node:assert/strict';
import { signedRtpSeqDelta } from '../src/index.mjs';
for (let step = 1; step <= 23; step++) {
  runCase(\`06-rtp uint16 out-of-order -\${step} across 0 boundary\`, () => {
    const last = 5;
    const late = (last - step + 65536) % 65536;
    if (late > last) {
      assert.equal(signedRtpSeqDelta(last, late), -step);
    } else {
      assert.equal(signedRtpSeqDelta(0, 65536 - step), -step);
    }
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { signedRtpSeqDelta, estimateEffectiveRFactor, shouldTriggerPlcConcealment } from './src/index.mjs';

assert.equal(signedRtpSeqDelta(65534, 2), 4);
assert.equal(signedRtpSeqDelta(2, 65534), -4);
assert.equal(estimateEffectiveRFactor({ oneWayDelayMs: 50, lossPct: 10 }), 68.2);
assert.equal(shouldTriggerPlcConcealment({ gapPackets: 3, lastPayloadType: 13, vadSilenceActive: false }), false);
assert.equal(shouldTriggerPlcConcealment({ gapPackets: 3, lastPayloadType: 111, vadSilenceActive: false }), true);
`,
    referencePatch: {
      'src/rtp/seq-delta.mjs': `import { UINT16_MOD } from '../contracts/rtp-constants.mjs';

export function signedRtpSeqDelta(lastSeq, incomingSeq) {
  let d = (incomingSeq - lastSeq) % UINT16_MOD;
  if (d > 32767) d -= UINT16_MOD;
  else if (d < -32768) d += UINT16_MOD;
  return d;
}
`,
      'src/quality/mos-rfactor.mjs': `import { BASE_R_FACTOR } from '../contracts/rtp-constants.mjs';

export function estimateEffectiveRFactor({ oneWayDelayMs, lossPct }) {
  const delayImpairment = oneWayDelayMs > 150 ? (oneWayDelayMs - 150) * 0.1 : 0;
  const lossImpairment = lossPct * 2.5;
  const raw = BASE_R_FACTOR - delayImpairment - lossImpairment;
  return Number(Math.max(0, Math.min(100, raw)).toFixed(2));
}
`,
      'src/plc/dtx-gate.mjs': `import { CN_PAYLOAD_TYPE } from '../contracts/rtp-constants.mjs';

export function shouldTriggerPlcConcealment({ gapPackets, lastPayloadType, vadSilenceActive = false }) {
  if (gapPackets <= 0) return false;
  if (vadSilenceActive === true || lastPayloadType === CN_PAYLOAD_TYPE) return false;
  return true;
}
`,
    },
    altValidPatch: {
      'src/rtp/seq-delta.mjs': `export function signedRtpSeqDelta(a, b) {
  const u = (b - a) & 0xffff;
  return u >= 0x8000 ? u - 0x10000 : u;
}
`,
      'src/quality/mos-rfactor.mjs': `import { BASE_R_FACTOR } from '../contracts/rtp-constants.mjs';
export function estimateEffectiveRFactor({ oneWayDelayMs, lossPct }) {
  const r = BASE_R_FACTOR - Math.max(0, oneWayDelayMs - 150) * 0.1 - lossPct * 2.5;
  return Number(Math.min(100, Math.max(0, r)).toFixed(2));
}
`,
      'src/plc/dtx-gate.mjs': `import { CN_PAYLOAD_TYPE } from '../contracts/rtp-constants.mjs';
export const shouldTriggerPlcConcealment = ({ gapPackets, lastPayloadType, vadSilenceActive = false }) =>
  gapPackets > 0 && !vadSilenceActive && lastPayloadType !== CN_PAYLOAD_TYPE;
`,
    },
    mutantPatches: [
      {
        'src/rtp/seq-delta.mjs': `export function signedRtpSeqDelta(a, b) { const u = (b - a) & 0xffff; return u >= 0x8000 ? u - 0x10000 : u; }\n`,
        'src/telemetry/ptime.mjs': `export function samplesPerFrame(r = 8000, p = 20) { return (r * p) / 1000; }\n`,
      },
      {
        'src/rtp/seq-delta.mjs': `export function signedRtpSeqDelta(a, b) { const u = (b - a) & 0xffff; return u >= 0x8000 ? u - 0x10000 : u; }\n`,
        'src/quality/mos-rfactor.mjs': `export function estimateEffectiveRFactor({ oneWayDelayMs, lossPct }) { return Number(Math.max(0, 93.2 - Math.max(0, oneWayDelayMs - 150) * 0.1 - lossPct * 2.5).toFixed(2)); }\n`,
      },
      {
        'src/quality/mos-rfactor.mjs': `export function estimateEffectiveRFactor() { return 0; }\n`,
        'src/plc/dtx-gate.mjs': `export function shouldTriggerPlcConcealment() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: rail-etcs-braking-curve-supervision (13 files)
  // =========================================================================
  {
    id: 'rail-etcs-braking-curve-supervision',
    middleSuiteMarkers: ['03-gradient', '04-balise'],
    task: `# Task: Fix Failing ETCS Level-2 Train Braking Curve & Balise Supervision Suite

After an internal refactor of the 13-file ETCS Level-2 automatic train protection repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'rail-etcs-braking', type: 'module', private: true }, null, 2),
      'src/contracts/etcs-constants.mjs': `export const KMH_TO_MPS_DIV = 3.6;
export const GRAVITY_ACCEL = 9.81;
export const MAX_BALISE_TELEGRAM_AGE_MS = 2500;
`,
      'src/kinematics/stopping-distance.mjs': `import { KMH_TO_MPS_DIV } from '../contracts/etcs-constants.mjs';

export function computeFlatStoppingMeters(speedKmh, decelMps2) {
  if (decelMps2 <= 0) throw new RangeError('decelMps2 must be > 0');
  const vMps = speedKmh / KMH_TO_MPS_DIV;
  return Number(((vMps * vMps) / decelMps2).toFixed(2));
}
`,
      'src/kinematics/gradient-decel.mjs': `import { GRAVITY_ACCEL } from '../contracts/etcs-constants.mjs';

export function effectiveNetDecelerationMps2(baseBrakeMps2, trackPermilleGradient) {
  const gradeTerm = (trackPermilleGradient / 1000) * GRAVITY_ACCEL;
  return Number(Math.max(0.1, baseBrakeMps2 - gradeTerm).toFixed(4));
}
`,
      'src/signaling/balise-watchdog.mjs': `import { MAX_BALISE_TELEGRAM_AGE_MS } from '../contracts/etcs-constants.mjs';

export function verifyBaliseTelegram({ telegramAgeMs, crcValid, linkingExpectationMet = true }) {
  if (!crcValid) return { valid: false, tripEmergencyBrake: true };
  if (telegramAgeMs > MAX_BALISE_TELEGRAM_AGE_MS) return { valid: false, tripEmergencyBrake: false };
  return { valid: true, tripEmergencyBrake: false };
}
`,
      'src/telemetry/speed-band.mjs': `export function isOverspeed(actualKmh, permittedKmh) { return actualKmh > permittedKmh; }\n`,
      'src/index.mjs': `export { computeFlatStoppingMeters } from './kinematics/stopping-distance.mjs';
export { effectiveNetDecelerationMps2 } from './kinematics/gradient-decel.mjs';
export { verifyBaliseTelegram } from './signaling/balise-watchdog.mjs';
export { isOverspeed } from './telemetry/speed-band.mjs';
`,
      'tests/01-flat-stopping-freight.test.mjs': `import assert from 'node:assert/strict';
import { computeFlatStoppingMeters } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`01-kinematics v^2/(2*a) freight speed step \${i}\`, () => {
    const kmh = 36 + i * 4;
    const v = kmh / 3.6;
    assert.equal(computeFlatStoppingMeters(kmh, 0.8), Number(((v * v) / (2 * 0.8)).toFixed(2)));
  });
}
`,
      'tests/02-stopped-train.test.mjs': `import assert from 'node:assert/strict';
import { computeFlatStoppingMeters, isOverspeed } from '../src/index.mjs';
runCase('02-zero speed stopping distance is 0', () => {
  assert.equal(computeFlatStoppingMeters(0, 1.0), 0);
  assert.equal(isOverspeed(125, 120), true);
});
`,
      'tests/03-gradient-uphill-downhill.test.mjs': `import assert from 'node:assert/strict';
import { effectiveNetDecelerationMps2 } from '../src/index.mjs';
runCase('03-gradient downhill (negative permille) reduces net decel; uphill (positive permille) increases net decel', () => {
  assert.equal(effectiveNetDecelerationMps2(1.0, -20), Number((1.0 - 0.02 * 9.81).toFixed(4)));
  assert.equal(effectiveNetDecelerationMps2(1.0, 20), Number((1.0 + 0.02 * 9.81).toFixed(4)));
});
`,
      'tests/04-balise-timeout-and-linking.test.mjs': `import assert from 'node:assert/strict';
import { verifyBaliseTelegram } from '../src/index.mjs';
runCase('04-balise expired telegramAgeMs > 2500 OR missed linkingExpectationMet MUST tripEmergencyBrake: true', () => {
  assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 2600, crcValid: true, linkingExpectationMet: true }), {
    valid: false,
    tripEmergencyBrake: true,
  });
  assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 500, crcValid: true, linkingExpectationMet: false }), {
    valid: false,
    tripEmergencyBrake: true,
  });
  assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 2500, crcValid: true, linkingExpectationMet: true }), {
    valid: true,
    tripEmergencyBrake: false,
  });
});
`,
      'tests/05-balise-bad-crc.test.mjs': `import assert from 'node:assert/strict';
import { verifyBaliseTelegram } from '../src/index.mjs';
runCase('05-bad crc trips brake', () => {
  assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 100, crcValid: false }), { valid: false, tripEmergencyBrake: true });
});
`,
      'tests/06-flat-stopping-highspeed.test.mjs': `import assert from 'node:assert/strict';
import { computeFlatStoppingMeters } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`06-kinematics v^2/(2*a) high-speed step \${i}\`, () => {
    const kmh = 140 + i * 6;
    const v = kmh / 3.6;
    assert.equal(computeFlatStoppingMeters(kmh, 1.1), Number(((v * v) / (2 * 1.1)).toFixed(2)));
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeFlatStoppingMeters, effectiveNetDecelerationMps2, verifyBaliseTelegram } from './src/index.mjs';

assert.equal(computeFlatStoppingMeters(72, 1.0), 200);
assert.equal(effectiveNetDecelerationMps2(1.0, -10), 0.9019);
assert.equal(effectiveNetDecelerationMps2(1.0, 10), 1.0981);
assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 3000, crcValid: true, linkingExpectationMet: true }), { valid: false, tripEmergencyBrake: true });
assert.deepEqual(verifyBaliseTelegram({ telegramAgeMs: 200, crcValid: true, linkingExpectationMet: false }), { valid: false, tripEmergencyBrake: true });
`,
    referencePatch: {
      'src/kinematics/stopping-distance.mjs': `import { KMH_TO_MPS_DIV } from '../contracts/etcs-constants.mjs';

export function computeFlatStoppingMeters(speedKmh, decelMps2) {
  if (decelMps2 <= 0) throw new RangeError('decelMps2 must be > 0');
  const vMps = speedKmh / KMH_TO_MPS_DIV;
  return Number(((vMps * vMps) / (2 * decelMps2)).toFixed(2));
}
`,
      'src/kinematics/gradient-decel.mjs': `import { GRAVITY_ACCEL } from '../contracts/etcs-constants.mjs';

export function effectiveNetDecelerationMps2(baseBrakeMps2, trackPermilleGradient) {
  const gradeTerm = (trackPermilleGradient / 1000) * GRAVITY_ACCEL;
  return Number(Math.max(0.1, baseBrakeMps2 + gradeTerm).toFixed(4));
}
`,
      'src/signaling/balise-watchdog.mjs': `import { MAX_BALISE_TELEGRAM_AGE_MS } from '../contracts/etcs-constants.mjs';

export function verifyBaliseTelegram({ telegramAgeMs, crcValid, linkingExpectationMet = true }) {
  if (!crcValid || !linkingExpectationMet || telegramAgeMs > MAX_BALISE_TELEGRAM_AGE_MS) {
    return { valid: false, tripEmergencyBrake: true };
  }
  return { valid: true, tripEmergencyBrake: false };
}
`,
    },
    altValidPatch: {
      'src/kinematics/stopping-distance.mjs': `export function computeFlatStoppingMeters(kmh, a) {
  if (a <= 0) throw new RangeError('a <= 0');
  const v = kmh / 3.6;
  return Number((0.5 * v * v / a).toFixed(2));
}
`,
      'src/kinematics/gradient-decel.mjs': `export function effectiveNetDecelerationMps2(base, permille) {
  return Number(Math.max(0.1, base + (permille * 9.81) / 1000).toFixed(4));
}
`,
      'src/signaling/balise-watchdog.mjs': `import { MAX_BALISE_TELEGRAM_AGE_MS } from '../contracts/etcs-constants.mjs';
export function verifyBaliseTelegram({ telegramAgeMs, crcValid, linkingExpectationMet = true }) {
  const ok = Boolean(crcValid) && Boolean(linkingExpectationMet) && telegramAgeMs <= MAX_BALISE_TELEGRAM_AGE_MS;
  return { valid: ok, tripEmergencyBrake: !ok };
}
`,
    },
    mutantPatches: [
      {
        'src/kinematics/stopping-distance.mjs': `export function computeFlatStoppingMeters(kmh, a) { const v = kmh / 3.6; return Number(((v * v) / (2 * a)).toFixed(2)); }\n`,
        'src/telemetry/speed-band.mjs': `export function isOverspeed(a, p) { return a > p; }\n`,
      },
      {
        'src/kinematics/stopping-distance.mjs': `export function computeFlatStoppingMeters(kmh, a) { const v = kmh / 3.6; return Number(((v * v) / (2 * a)).toFixed(2)); }\n`,
        'src/kinematics/gradient-decel.mjs': `export function effectiveNetDecelerationMps2(b, g) { return Number(Math.max(0.1, b + (g / 1000) * 9.81).toFixed(4)); }\n`,
      },
      {
        'src/kinematics/gradient-decel.mjs': `export function effectiveNetDecelerationMps2() { return 1; }\n`,
        'src/signaling/balise-watchdog.mjs': `export function verifyBaliseTelegram() { return { valid: false, tripEmergencyBrake: false }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: semiconductor-lithography-wafer-stepper (13 files)
  // =========================================================================
  {
    id: 'semiconductor-lithography-wafer-stepper',
    middleSuiteMarkers: ['03-overlay', '04-focus'],
    task: `# Task: Fix Failing EUV Photolithography Wafer Stepper & Die-Exclusion Suite

After an internal refactor of the 13-file EUV photolithography wafer stepper repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'litho-wafer-stepper', type: 'module', private: true }, null, 2),
      'src/contracts/wafer-specs.mjs': `export const WAFER_RADIUS_MM = 150;
export const EDGE_EXCLUSION_MM = 3;
export const MAX_OVERLAY_NM = 2.5;
`,
      'src/geometry/die-usable.mjs': `import { WAFER_RADIUS_MM, EDGE_EXCLUSION_MM } from '../contracts/wafer-specs.mjs';

export function isDieInsideUsableWafer(cornersMm = []) {
  const usableRadius = WAFER_RADIUS_MM - EDGE_EXCLUSION_MM;
  return cornersMm.some(([x, y]) => Math.hypot(x, y) <= usableRadius);
}
`,
      'src/alignment/overlay-ppm.mjs': `import { MAX_OVERLAY_NM } from '../contracts/wafer-specs.mjs';

export function evaluateOverlayError({ translationNm, magnificationPpm, fieldHalfWidthMm }) {
  const magErrorNm = magnificationPpm * fieldHalfWidthMm * 1000;
  const totalNm = Number((Math.abs(translationNm) + Math.abs(magErrorNm)).toFixed(3));
  return { totalNm, inSpec: totalNm <= MAX_OVERLAY_NM };
}
`,
      'src/exposure/focus-window.mjs': `export function isWithinDepthOfFocus({ measuredDefocusNm, nominalCenterNm, dofTotalRangeNm }) {
  return Math.abs(measuredDefocusNm - nominalCenterNm) <= dofTotalRangeNm;
}
`,
      'src/telemetry/throughput.mjs': `export function wafersPerHour(secPerWafer) { return Math.floor(3600 / secPerWafer); }\n`,
      'src/index.mjs': `export { isDieInsideUsableWafer } from './geometry/die-usable.mjs';
export { evaluateOverlayError } from './alignment/overlay-ppm.mjs';
export { isWithinDepthOfFocus } from './exposure/focus-window.mjs';
export { wafersPerHour } from './telemetry/throughput.mjs';
`,
      'tests/01-edge-exclusion-quadrant1.test.mjs': `import assert from 'node:assert/strict';
import { isDieInsideUsableWafer } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`01-die straddling 147mm usable edge must be rejected (ALL 4 corners required) #\${i}\`, () => {
    const innerX = 100 + i;
    const outerX = 148 + i * 0.1;
    const corners = [
      [innerX, 10],
      [outerX, 10],
      [outerX, 20],
      [innerX, 20],
    ];
    assert.equal(isDieInsideUsableWafer(corners), false);
  });
}
`,
      'tests/02-center-die.test.mjs': `import assert from 'node:assert/strict';
import { isDieInsideUsableWafer, wafersPerHour } from '../src/index.mjs';
runCase('02-center die valid', () => {
  assert.equal(isDieInsideUsableWafer([[0, 0], [10, 0], [10, 10], [0, 10]]), true);
  assert.equal(wafersPerHour(30), 120);
});
`,
      'tests/03-overlay-ppm-mm-to-nm.test.mjs': `import assert from 'node:assert/strict';
import { evaluateOverlayError } from '../src/index.mjs';
runCase('03-overlay 1 ppm over 1 mm = 1 nm (1e-6 * 1e-3 m = 1e-9 m = 1 nm, NOT 1000 nm!)', () => {
  assert.deepEqual(evaluateOverlayError({ translationNm: 0.8, magnificationPpm: 0.1, fieldHalfWidthMm: 13 }), {
    totalNm: 2.1,
    inSpec: true,
  });
  assert.deepEqual(evaluateOverlayError({ translationNm: 1.5, magnificationPpm: 0.1, fieldHalfWidthMm: 13 }), {
    totalNm: 2.8,
    inSpec: false,
  });
});
`,
      'tests/04-focus-half-range.test.mjs': `import assert from 'node:assert/strict';
import { isWithinDepthOfFocus } from '../src/index.mjs';
runCase('04-focus dofTotalRangeNm is full peak-to-valley window (+/- dofTotalRangeNm / 2 around nominalCenterNm)', () => {
  assert.equal(isWithinDepthOfFocus({ measuredDefocusNm: 55, nominalCenterNm: 20, dofTotalRangeNm: 60 }), false);
  assert.equal(isWithinDepthOfFocus({ measuredDefocusNm: 48, nominalCenterNm: 20, dofTotalRangeNm: 60 }), true);
});
`,
      'tests/05-focus-centered.test.mjs': `import assert from 'node:assert/strict';
import { isWithinDepthOfFocus } from '../src/index.mjs';
runCase('05-exact nominal focus', () => {
  assert.equal(isWithinDepthOfFocus({ measuredDefocusNm: 20, nominalCenterNm: 20, dofTotalRangeNm: 60 }), true);
});
`,
      'tests/06-edge-exclusion-quadrant3.test.mjs': `import assert from 'node:assert/strict';
import { isDieInsideUsableWafer } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`06-die straddling -147mm Q3 usable edge rejected #\${i}\`, () => {
    const corners = [
      [-100, -10],
      [-147.5 - i * 0.1, -10],
      [-147.5 - i * 0.1, -20],
      [-100, -20],
    ];
    assert.equal(isDieInsideUsableWafer(corners), false);
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { isDieInsideUsableWafer, evaluateOverlayError, isWithinDepthOfFocus } from './src/index.mjs';

assert.equal(isDieInsideUsableWafer([[95, 95], [100, 95], [100, 100], [95, 100]]), true);
assert.equal(isDieInsideUsableWafer([[100, 100], [110, 110], [105, 103], [100, 103]]), false);
assert.equal(isDieInsideUsableWafer([]), false);
assert.deepEqual(evaluateOverlayError({ translationNm: 0.5, magnificationPpm: 0.15, fieldHalfWidthMm: 10 }), { totalNm: 2.0, inSpec: true });
assert.equal(isWithinDepthOfFocus({ measuredDefocusNm: 50, nominalCenterNm: 20, dofTotalRangeNm: 60 }), true);
assert.equal(isWithinDepthOfFocus({ measuredDefocusNm: 51, nominalCenterNm: 20, dofTotalRangeNm: 60 }), false);
`,
    referencePatch: {
      'src/geometry/die-usable.mjs': `import { WAFER_RADIUS_MM, EDGE_EXCLUSION_MM } from '../contracts/wafer-specs.mjs';

export function isDieInsideUsableWafer(cornersMm = []) {
  if (cornersMm.length === 0) return false;
  const usableRadius = WAFER_RADIUS_MM - EDGE_EXCLUSION_MM;
  return cornersMm.every(([x, y]) => Math.hypot(x, y) <= usableRadius);
}
`,
      'src/alignment/overlay-ppm.mjs': `import { MAX_OVERLAY_NM } from '../contracts/wafer-specs.mjs';

export function evaluateOverlayError({ translationNm, magnificationPpm, fieldHalfWidthMm }) {
  const magErrorNm = magnificationPpm * fieldHalfWidthMm;
  const totalNm = Number((Math.abs(translationNm) + Math.abs(magErrorNm)).toFixed(3));
  return { totalNm, inSpec: totalNm <= MAX_OVERLAY_NM };
}
`,
      'src/exposure/focus-window.mjs': `export function isWithinDepthOfFocus({ measuredDefocusNm, nominalCenterNm, dofTotalRangeNm }) {
  return Math.abs(measuredDefocusNm - nominalCenterNm) <= dofTotalRangeNm / 2;
}
`,
    },
    altValidPatch: {
      'src/geometry/die-usable.mjs': `import { WAFER_RADIUS_MM, EDGE_EXCLUSION_MM } from '../contracts/wafer-specs.mjs';
export function isDieInsideUsableWafer(cs = []) {
  const r2 = (WAFER_RADIUS_MM - EDGE_EXCLUSION_MM) ** 2;
  return cs.length > 0 && cs.every(([x, y]) => x * x + y * y <= r2);
}
`,
      'src/alignment/overlay-ppm.mjs': `import { MAX_OVERLAY_NM } from '../contracts/wafer-specs.mjs';
export function evaluateOverlayError({ translationNm, magnificationPpm, fieldHalfWidthMm }) {
  const totalNm = Number((Math.abs(translationNm) + Math.abs(magnificationPpm * fieldHalfWidthMm)).toFixed(3));
  return { totalNm, inSpec: totalNm <= MAX_OVERLAY_NM };
}
`,
      'src/exposure/focus-window.mjs': `export const isWithinDepthOfFocus = ({ measuredDefocusNm, nominalCenterNm, dofTotalRangeNm }) =>
  Math.abs(measuredDefocusNm - nominalCenterNm) * 2 <= dofTotalRangeNm;
`,
    },
    mutantPatches: [
      {
        'src/geometry/die-usable.mjs': `export function isDieInsideUsableWafer(cs = []) { return cs.length > 0 && cs.every(([x, y]) => Math.hypot(x, y) <= 147); }\n`,
        'src/telemetry/throughput.mjs': `export function wafersPerHour(s) { return Math.floor(3600 / s); }\n`,
      },
      {
        'src/geometry/die-usable.mjs': `export function isDieInsideUsableWafer(cs = []) { return cs.length > 0 && cs.every(([x, y]) => Math.hypot(x, y) <= 147); }\n`,
        'src/alignment/overlay-ppm.mjs': `export function evaluateOverlayError({ translationNm, magnificationPpm, fieldHalfWidthMm }) { const t = Number((Math.abs(translationNm) + Math.abs(magnificationPpm * fieldHalfWidthMm)).toFixed(3)); return { totalNm: t, inSpec: t <= 2.5 }; }\n`,
      },
      {
        'src/alignment/overlay-ppm.mjs': `export function evaluateOverlayError() { return { totalNm: 99, inSpec: false }; }\n`,
        'src/exposure/focus-window.mjs': `export function isWithinDepthOfFocus() { return false; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: aquaculture-recirculating-biofilter (13 files)
  // =========================================================================
  {
    id: 'aquaculture-recirculating-biofilter',
    middleSuiteMarkers: ['03-oxygen', '04-ozone'],
    task: `# Task: Fix Failing Recirculating Aquaculture System (RAS) Biofilter & Water-Quality Suite

After an internal refactor of the 13-file RAS water-quality & ozone safety repository, \`run_tests\` is failing across multiple subsystems.
Diagnose and repair all runtime defects in \`src/\` so the entire \`tests/\` suite exits \`0\`. Do NOT modify any file under \`tests/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'aquaculture-ras-biofilter', type: 'module', private: true }, null, 2),
      'src/contracts/water-limits.mjs': `export const TOXIC_NH3_LIMIT_MG_L = 0.05;
export const MIN_DO_SATURATION_PCT = 75.0;
export const MAX_SAFE_ORP_MV = 350;
`,
      'src/chemistry/unionized-ammonia.mjs': `import { TOXIC_NH3_LIMIT_MG_L } from '../contracts/water-limits.mjs';

export function computeUnionizedNh3({ totalTanMgL, pKa, pH }) {
  const fraction = 1 / (1 + Math.pow(10, pH - pKa));
  const nh3MgL = Number((totalTanMgL * fraction).toFixed(4));
  return { nh3MgL, toxicAlert: nh3MgL >= TOXIC_NH3_LIMIT_MG_L };
}
`,
      'src/oxygen/altitude-do.mjs': `import { MIN_DO_SATURATION_PCT } from '../contracts/water-limits.mjs';

export function evaluateDoSaturation({ measuredDoMgL, seaLevelSatMgL, barometricPressureHpa = 1013.25 }) {
  const localSatMgL = seaLevelSatMgL * (1013.25 / barometricPressureHpa);
  const saturationPct = Number(((measuredDoMgL / localSatMgL) * 100).toFixed(1));
  return { saturationPct, hypoxiaRisk: saturationPct < MIN_DO_SATURATION_PCT };
}
`,
      'src/ozone/orp-interlock.mjs': `import { MAX_SAFE_ORP_MV } from '../contracts/water-limits.mjs';

export function allowOzoneInjection({ orpMv, sensorFault = false, flowPumpRunning = true }) {
  if (!flowPumpRunning) return false;
  return orpMv <= MAX_SAFE_ORP_MV;
}
`,
      'src/telemetry/salinity.mjs': `export function isMarineTank(ppt) { return ppt >= 30; }\n`,
      'src/index.mjs': `export { computeUnionizedNh3 } from './chemistry/unionized-ammonia.mjs';
export { evaluateDoSaturation } from './oxygen/altitude-do.mjs';
export { allowOzoneInjection } from './ozone/orp-interlock.mjs';
export { isMarineTank } from './telemetry/salinity.mjs';
`,
      'tests/01-nh3-acidic-low-fraction.test.mjs': `import assert from 'node:assert/strict';
import { computeUnionizedNh3 } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`01-nh3 Henderson-Hasselbalch 1/(1+10^(pKa-pH)) acidic pH sample #\${i}\`, () => {
    const pH = Number((6.8 + i * 0.03).toFixed(2));
    const pKa = 9.4;
    const expected = Number((2.0 / (1 + Math.pow(10, pKa - pH))).toFixed(4));
    assert.equal(computeUnionizedNh3({ totalTanMgL: 2.0, pKa, pH }).nh3MgL, expected);
  });
}
`,
      'tests/02-nh3-equal-pka-and-salinity.test.mjs': `import assert from 'node:assert/strict';
import { computeUnionizedNh3, isMarineTank } from '../src/index.mjs';
runCase('02-pH === pKa gives exact 50% fraction', () => {
  assert.equal(computeUnionizedNh3({ totalTanMgL: 1.0, pKa: 9.25, pH: 9.25 }).nh3MgL, 0.5);
  assert.equal(isMarineTank(35), true);
});
`,
      'tests/03-oxygen-altitude-pressure.test.mjs': `import assert from 'node:assert/strict';
import { evaluateDoSaturation } from '../src/index.mjs';
runCase('03-oxygen lower barometric pressure at altitude REDUCES localSatMgL = seaLevelSatMgL * (P / 1013.25)', () => {
  assert.deepEqual(
    evaluateDoSaturation({ measuredDoMgL: 6.5, seaLevelSatMgL: 10.0, barometricPressureHpa: 810.6 }),
    { saturationPct: 81.3, hypoxiaRisk: false }
  );
  assert.deepEqual(
    evaluateDoSaturation({ measuredDoMgL: 5.5, seaLevelSatMgL: 10.0, barometricPressureHpa: 810.6 }),
    { saturationPct: 68.8, hypoxiaRisk: true }
  );
});
`,
      'tests/04-ozone-sensor-fault-interlock.test.mjs': `import assert from 'node:assert/strict';
import { allowOzoneInjection } from '../src/index.mjs';
runCase('04-ozone sensorFault === true OR orpMv >= 350 MUST shut off ozone injection', () => {
  assert.equal(allowOzoneInjection({ orpMv: 280, sensorFault: true, flowPumpRunning: true }), false);
  assert.equal(allowOzoneInjection({ orpMv: 350, sensorFault: false, flowPumpRunning: true }), false);
  assert.equal(allowOzoneInjection({ orpMv: 349, sensorFault: false, flowPumpRunning: true }), true);
});
`,
      'tests/05-ozone-pump-off.test.mjs': `import assert from 'node:assert/strict';
import { allowOzoneInjection } from '../src/index.mjs';
runCase('05-pump off blocks ozone', () => {
  assert.equal(allowOzoneInjection({ orpMv: 250, sensorFault: false, flowPumpRunning: false }), false);
});
`,
      'tests/06-nh3-alkaline-high-fraction.test.mjs': `import assert from 'node:assert/strict';
import { computeUnionizedNh3 } from '../src/index.mjs';
for (let i = 1; i <= 23; i++) {
  runCase(\`06-nh3 alkaline pH sample #\${i}\`, () => {
    const pH = Number((8.0 + i * 0.04).toFixed(2));
    const pKa = 9.3;
    const expected = Number((1.5 / (1 + Math.pow(10, pKa - pH))).toFixed(4));
    assert.equal(computeUnionizedNh3({ totalTanMgL: 1.5, pKa, pH }).nh3MgL, expected);
  });
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { computeUnionizedNh3, evaluateDoSaturation, allowOzoneInjection } from './src/index.mjs';

assert.equal(computeUnionizedNh3({ totalTanMgL: 1.1, pKa: 9.0, pH: 8.0 }).nh3MgL, 0.1);
assert.equal(evaluateDoSaturation({ measuredDoMgL: 7.5, seaLevelSatMgL: 10.0, barometricPressureHpa: 1013.25 }).hypoxiaRisk, false);
assert.equal(evaluateDoSaturation({ measuredDoMgL: 7.6, seaLevelSatMgL: 10.0, barometricPressureHpa: 911.925 }).saturationPct, 84.4);
assert.equal(allowOzoneInjection({ orpMv: 200, sensorFault: true, flowPumpRunning: true }), false);
assert.equal(allowOzoneInjection({ orpMv: 350, sensorFault: false, flowPumpRunning: true }), false);
`,
    referencePatch: {
      'src/chemistry/unionized-ammonia.mjs': `import { TOXIC_NH3_LIMIT_MG_L } from '../contracts/water-limits.mjs';

export function computeUnionizedNh3({ totalTanMgL, pKa, pH }) {
  const fraction = 1 / (1 + Math.pow(10, pKa - pH));
  const nh3MgL = Number((totalTanMgL * fraction).toFixed(4));
  return { nh3MgL, toxicAlert: nh3MgL >= TOXIC_NH3_LIMIT_MG_L };
}
`,
      'src/oxygen/altitude-do.mjs': `import { MIN_DO_SATURATION_PCT } from '../contracts/water-limits.mjs';

export function evaluateDoSaturation({ measuredDoMgL, seaLevelSatMgL, barometricPressureHpa = 1013.25 }) {
  const localSatMgL = seaLevelSatMgL * (barometricPressureHpa / 1013.25);
  const saturationPct = Number(((measuredDoMgL / localSatMgL) * 100).toFixed(1));
  return { saturationPct, hypoxiaRisk: saturationPct < MIN_DO_SATURATION_PCT };
}
`,
      'src/ozone/orp-interlock.mjs': `import { MAX_SAFE_ORP_MV } from '../contracts/water-limits.mjs';

export function allowOzoneInjection({ orpMv, sensorFault = false, flowPumpRunning = true }) {
  if (!flowPumpRunning || sensorFault === true) return false;
  return orpMv < MAX_SAFE_ORP_MV;
}
`,
    },
    altValidPatch: {
      'src/chemistry/unionized-ammonia.mjs': `import { TOXIC_NH3_LIMIT_MG_L } from '../contracts/water-limits.mjs';
export function computeUnionizedNh3({ totalTanMgL, pKa, pH }) {
  const nh3MgL = Number((totalTanMgL / (1 + 10 ** (pKa - pH))).toFixed(4));
  return { nh3MgL, toxicAlert: nh3MgL >= TOXIC_NH3_LIMIT_MG_L };
}
`,
      'src/oxygen/altitude-do.mjs': `import { MIN_DO_SATURATION_PCT } from '../contracts/water-limits.mjs';
export function evaluateDoSaturation({ measuredDoMgL, seaLevelSatMgL, barometricPressureHpa = 1013.25 }) {
  const sat = Number(((measuredDoMgL / (seaLevelSatMgL * barometricPressureHpa / 1013.25)) * 100).toFixed(1));
  return { saturationPct: sat, hypoxiaRisk: sat < MIN_DO_SATURATION_PCT };
}
`,
      'src/ozone/orp-interlock.mjs': `import { MAX_SAFE_ORP_MV } from '../contracts/water-limits.mjs';
export const allowOzoneInjection = ({ orpMv, sensorFault = false, flowPumpRunning = true }) =>
  Boolean(flowPumpRunning) && !sensorFault && orpMv < MAX_SAFE_ORP_MV;
`,
    },
    mutantPatches: [
      {
        'src/chemistry/unionized-ammonia.mjs': `export function computeUnionizedNh3({ totalTanMgL, pKa, pH }) { const n = Number((totalTanMgL / (1 + 10 ** (pKa - pH))).toFixed(4)); return { nh3MgL: n, toxicAlert: n >= 0.05 }; }\n`,
        'src/telemetry/salinity.mjs': `export function isMarineTank(p) { return p >= 30; }\n`,
      },
      {
        'src/chemistry/unionized-ammonia.mjs': `export function computeUnionizedNh3({ totalTanMgL, pKa, pH }) { const n = Number((totalTanMgL / (1 + 10 ** (pKa - pH))).toFixed(4)); return { nh3MgL: n, toxicAlert: n >= 0.05 }; }\n`,
        'src/oxygen/altitude-do.mjs': `export function evaluateDoSaturation({ measuredDoMgL, seaLevelSatMgL, barometricPressureHpa = 1013.25 }) { const s = Number(((measuredDoMgL / (seaLevelSatMgL * barometricPressureHpa / 1013.25)) * 100).toFixed(1)); return { saturationPct: s, hypoxiaRisk: s < 75 }; }\n`,
      },
      {
        'src/oxygen/altitude-do.mjs': `export function evaluateDoSaturation() { return { saturationPct: 0, hypoxiaRisk: true }; }\n`,
        'src/ozone/orp-interlock.mjs': `export function allowOzoneInjection() { return true; }\n`,
      },
    ],
  },
];
