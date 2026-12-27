import assert from 'node:assert/strict';
import {
  SERVICES,
  ARM_GUIDANCE,
  buildPrompt,
  buildSpecText,
  buildFeedback,
  extractJsCode,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

for (const svc of SERVICES) {
  // 1. Oracle passes all steps
  const oracleGrade = await svc.grade(svc.oracleCode);
  assert.equal(oracleGrade.ok, true, `${svc.id}: oracle failed: ${JSON.stringify(oracleGrade)}`);

  // 2. Each service has sections with check mappings
  assert.ok(svc.sections.length >= 3, `${svc.id}: expected >= 3 sections`);
  assert.ok(Object.keys(svc.checkToSection).length >= 3, `${svc.id}: expected >= 3 checks`);

  // 3. Prior failed checks map to valid sections
  assert.ok(svc.priorFailedChecks.length >= 1, `${svc.id}: expected prior failed checks`);
  for (const check of svc.priorFailedChecks) {
    assert.ok(svc.checkToSection[check], `${svc.id}: check ${check} has no section mapping`);
  }

  // 4. Prompt construction for each arm
  const pNo = buildPrompt(svc, 'no-feedback');
  const pGeneric = buildPrompt(svc, 'generic-feedback');
  const pChecks = buildPrompt(svc, 'check-ids');
  const pSection = buildPrompt(svc, 'section-map');

  // All prompts contain the spec
  for (const p of [pNo, pGeneric, pChecks, pSection]) {
    assert.ok(p.includes(svc.spec), `${svc.id}: prompt missing spec`);
    for (const section of svc.sections) {
      assert.ok(p.includes(section.title), `${svc.id}: prompt missing section ${section.title}`);
    }
  }

  // no-feedback: no prior attempt report
  assert.ok(!pNo.includes('Prior Attempt'), `${svc.id}: no-feedback should not have prior report`);

  // generic-feedback: has prior report but no specific check IDs or section numbers
  assert.ok(pGeneric.includes('Prior Attempt'), `${svc.id}: generic missing prior report`);
  assert.ok(!pGeneric.includes('CHK-'), `${svc.id}: generic should not have check IDs`);

  // check-ids: has check IDs but no section mapping
  assert.ok(pChecks.includes('Prior Attempt'), `${svc.id}: check-ids missing prior report`);
  for (const check of svc.priorFailedChecks) {
    assert.ok(pChecks.includes(check), `${svc.id}: check-ids missing ${check}`);
  }
  assert.ok(!pChecks.includes('→ Section'), `${svc.id}: check-ids should not have section mapping`);

  // section-map: has check IDs AND section mapping
  assert.ok(pSection.includes('Prior Attempt'), `${svc.id}: section-map missing prior report`);
  assert.ok(pSection.includes('→ Section'), `${svc.id}: section-map missing section arrows`);
  for (const check of svc.priorFailedChecks) {
    assert.ok(pSection.includes(check), `${svc.id}: section-map missing ${check}`);
  }

  // 5. extractJsCode round-trip
  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), `${svc.id}: extractJsCode failed`);

  // 6. At least 4 verification steps
  assert.ok(svc.steps.length >= 4, `${svc.id}: expected >= 4 steps, got ${svc.steps.length}`);
}

console.log(`OK: ${SERVICES.length} services verified.`);
console.log('\nCheck-to-section mappings:');
for (const svc of SERVICES) {
  console.log(`\n  ${svc.id}:`);
  console.log(`    Prior failed: ${svc.priorFailedChecks.join(', ')}`);
  for (const check of svc.priorFailedChecks) {
    const m = svc.checkToSection[check];
    console.log(`      ${check} → ${m.sectionId} (${m.sectionTitle})`);
  }
}
