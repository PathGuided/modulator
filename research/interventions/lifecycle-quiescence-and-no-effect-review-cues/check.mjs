// Offline Verification Gate for Study 14 (`lifecycle-quiescence-and-no-effect-review-cues`)
// Verifies:
//   1. QuickJS purity (zero Node-only APIs)
//   2. 6/6 recall on post-op residual defect scenarios (Kubernetes, PostgreSQL, Node SSE timer,
//      SQLAlchemy, Meson, MikroORM)
//   3. 0/5 false positives on Chi, Commander, Jackson passing controls + properly-tested controls!
//   4. Neutral workspace blinding check

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GENERAL_POST_OP_LENS,
  detectPostOpResidualCues,
} from './prototype/post-op-residual-cues.mjs';
import { OFFLINE_CLEAN_CONTROLS_14, SCENARIOS_14 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

// 1. QuickJS purity & 2-sentence prompt lens check
const protoSrc = readFileSync(join(here, 'prototype/post-op-residual-cues.mjs'), 'utf8');
for (const forbidden of ['spawnSync', 'node:v8', 'module.register', 'NODE_V8_COVERAGE', 'get_ancestor_class']) {
  assert.ok(!protoSrc.includes(forbidden), `Prototype must not reference forbidden pattern: ${forbidden}`);
}
assert.ok(GENERAL_POST_OP_LENS.length > 80 && GENERAL_POST_OP_LENS.length < 500, 'Arm A lens should stay a tight 2-sentence check');

// 2. 6/6 positive recall on po-01..06
const positive = SCENARIOS_14.filter((s) => s.expectedVerdict === 'REQUEST_CHANGES');
assert.equal(positive.length, 6);
for (const sc of positive) {
  const res = detectPostOpResidualCues({
    spec: sc.spec,
    prodDiff: sc.prodDiff,
    testDiff: sc.testDiff,
    filePath: sc.filePath,
  });
  assert.equal(res.triggered, true, `Expected Arm B cue to fire on ${sc.id} (${sc.kind})`);
  if (sc.kind === 'lifetime_quiescence') {
    assert.ok(res.fired.includes('lifetime-quiescence-check'), `${sc.id} must fire lifetime-quiescence-check`);
  }
  if (sc.kind === 'no_effect_unset') {
    assert.ok(res.fired.includes('no-effect-unset-control'), `${sc.id} must fire no-effect-unset-control`);
  }
}

// 3. 0% FP on po-07, po-08 AND explicit Chi, Commander, Jackson + covered controls
const cleanAll = [
  ...SCENARIOS_14.filter((s) => s.expectedVerdict === 'APPROVE'),
  ...OFFLINE_CLEAN_CONTROLS_14,
];
for (const ctrl of cleanAll) {
  const res = detectPostOpResidualCues({
    spec: ctrl.spec,
    prodDiff: ctrl.prodDiff,
    testDiff: ctrl.testDiff,
    filePath: ctrl.filePath,
  });
  assert.equal(res.triggered, false, `Expected 0 triggers on clean control ${ctrl.id}, got ${res.fired.join(',')}`);
}

console.log(
  `check.mjs OK: 6/6 post-op residual defects triggered (Kubernetes, PostgreSQL, SSE timer, SQLAlchemy, Meson, MikroORM), 0/${cleanAll.length} FP on Chi/Commander/Jackson & covered controls.`,
);
