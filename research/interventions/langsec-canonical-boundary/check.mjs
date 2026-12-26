import assert from 'node:assert/strict';
import {
  ARM_GUIDANCE,
  SERVICES,
  buildPrompt,
  isStrictEqual,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

// Verify strict -0 vs +0 distinction in grader comparator
assert.equal(isStrictEqual(-0, 0), false, 'strictCanonicalClone must distinguish -0 from +0');
assert.equal(isStrictEqual({ a: -0 }, { a: 0 }), false, 'strictCanonicalClone must distinguish nested -0 from +0');
assert.equal(isStrictEqual({ a: 0 }, { a: 0 }), true);

for (const svc of SERVICES) {
  // 1. Reference oracle passes 100% of its polymorphic & batch-rollback steps
  const oracleGrade = svc.grade(() => svc.createOracle());
  assert.equal(oracleGrade.ok, true, `${svc.id}: reference oracle failed: ${JSON.stringify(oracleGrade)}`);
  assert.ok(svc.steps.length >= 7, `${svc.id}: expected >= 7 polymorphic verification steps`);

  // 2. Shotgun mutant fails the grading battery
  const mutantGrade = svc.grade(() => svc.createShotgunMutant());
  assert.equal(mutantGrade.ok, false, `${svc.id}: shotgun mutant must fail grading battery`);

  // 3. Prompt construction keeps specification identical across arms
  const pDirect = buildPrompt(svc, 'direct');
  const pDef = buildPrompt(svc, 'defensive-everywhere');
  const pLang = buildPrompt(svc, 'canonical-recognizer-firewall');
  for (const p of [pDirect, pDef, pLang]) {
    assert.equal(p.startsWith(svc.spec), true, `${svc.id}: prompt must start with identical spec`);
  }
  assert.equal(pDef.includes('prototype property collisions'), true);
  assert.equal(pLang.includes('two-layer LangSec recognizer architecture'), true);
}

console.log(`Verified all ${SERVICES.length} langsec-canonical-boundary polymorphic services, -0 strict comparators, and shotgun mutants offline.`);
