import assert from 'node:assert/strict';
import {
  SERVICES,
  ARM_GUIDANCE,
  buildPrompt,
  extractJsCode,
  readTrialJson,
} from './services.mjs';
import { findInteractionClusters, tarjanSCC, formatRules } from './scc.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

// --- Tarjan SCC algorithm verification ---
// Linear chain: 0-1-2 → one SCC {0,1,2}
{
  const comps = tarjanSCC(3, [[0, 1], [1, 2]]);
  assert.equal(comps.length, 1, 'chain should form one SCC');
  assert.equal(comps[0].length, 3);
}
// Two separate pairs: 0-1, 2-3 → two SCCs
{
  const comps = tarjanSCC(4, [[0, 1], [2, 3]]);
  assert.equal(comps.length, 2, 'two pairs should form two SCCs');
}
// No edges: each node is its own SCC
{
  const comps = tarjanSCC(3, []);
  assert.equal(comps.length, 3, 'no edges → 3 singleton SCCs');
}
// Triangle: 0-1-2-0 → one SCC
{
  const comps = tarjanSCC(3, [[0, 1], [1, 2], [0, 2]]);
  assert.equal(comps.length, 1);
  assert.equal(comps[0].length, 3);
}

// --- Interaction cluster detection ---
// Rules sharing a trigger should cluster
{
  const rules = [
    { id: 'A', text: 'a', triggers: ['x', 'y'] },
    { id: 'B', text: 'b', triggers: ['y', 'z'] },
    { id: 'C', text: 'c', triggers: ['w'] },
  ];
  const clusters = findInteractionClusters(rules);
  assert.equal(clusters.length, 1, 'A and B share trigger y → one cluster');
  assert.deepEqual(clusters[0].ruleIds.sort(), ['A', 'B']);
}

// --- Per-service verification ---
for (const svc of SERVICES) {
  // 1. Oracle passes all steps
  const oracleGrade = await svc.grade(svc.oracleCode);
  assert.equal(oracleGrade.ok, true, `${svc.id}: oracle failed: ${JSON.stringify(oracleGrade)}`);

  // 2. Buggy code fails
  const buggyGrade = await svc.grade(svc.buggyCode);
  assert.equal(buggyGrade.ok, false, `${svc.id}: buggy code should fail: ${JSON.stringify(buggyGrade)}`);

  // 3. Each service has at least one interaction cluster (SCC with >1 rule)
  assert.ok(svc.clusters.length >= 1, `${svc.id}: expected at least one interaction cluster, got ${svc.clusters.length}`);

  // 4. The buggy code's failure should be in a step that tests an interaction
  // (This is a design goal, verified by inspection of the failure step)

  // 5. Prompt construction: flat vs scc-grouped
  const pFlat = buildPrompt(svc, 'flat-rules');
  const pScc = buildPrompt(svc, 'scc-grouped');

  // Both contain the spec
  assert.ok(pFlat.includes(svc.spec), `${svc.id}: flat prompt missing spec`);
  assert.ok(pScc.includes(svc.spec), `${svc.id}: scc prompt missing spec`);

  // Flat mode: all rules listed individually, no "Interacting Rule Group" header
  assert.ok(!pFlat.includes('Interacting Rule Group'), `${svc.id}: flat prompt should not have SCC grouping`);

  // SCC mode: has "Interacting Rule Group" for clusters
  if (svc.clusters.length > 0) {
    assert.ok(pScc.includes('Interacting Rule Group'), `${svc.id}: scc prompt missing interaction groups`);
    assert.ok(pScc.includes('simultaneously'), `${svc.id}: scc prompt missing simultaneous language`);
  }

  // 6. extractJsCode round-trip
  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), `${svc.id}: extractJsCode failed`);

  // 7. At least 4 verification steps
  assert.ok(svc.steps.length >= 4, `${svc.id}: expected >= 4 steps, got ${svc.steps.length}`);

  // 8. At least 3 rules per service
  assert.ok(svc.rules.length >= 3, `${svc.id}: expected >= 3 rules, got ${svc.rules.length}`);
}

console.log(`OK: ${SERVICES.length} services verified — oracle passes, buggy fails, SCC clusters detected, prompts correct.`);
console.log('\nInteraction clusters per service:');
for (const svc of SERVICES) {
  console.log(`  ${svc.id}: ${svc.clusters.length} cluster(s)`);
  for (const c of svc.clusters) {
    console.log(`    [${c.ruleIds.join(' + ')}] shared triggers: ${c.sharedTriggers.join(', ')}`);
  }
}
