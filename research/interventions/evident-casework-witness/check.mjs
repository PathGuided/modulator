import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { crystallizeCaseworkRecipe } from '../../../src/adapters/pi/casework-verifier.mjs';
import { ARMS, CLEAN_BUILDS, ITEMS } from './tasks.mjs';
import { materializeCandidateRepo, runRepoUnitTests } from './workspace.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'evident-casework-saved-builds');
const CASEWORK_BIN = process.env.CASEWORK_BIN || 'casework';

assert.equal(ITEMS.length, 12, 'Expected 12 saved-build verification items (8 failing + 4 passing)');
assert.deepEqual(ARMS, ['plain-witness', 'raw-casework-witness', 'evident-casework-witness']);

// Every item's own unit test suite MUST pass (simulating builds that slipped past unit tests!)
for (const item of ITEMS) {
  const dir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, `ecw-chk-${item.id}-`);
  try {
    const unit = runRepoUnitTests(dir);
    assert.equal(unit.ok, true, `${item.id}: author's own unit tests must pass (${unit.error})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Verify KNighter patch-grounded recipe crystallization on items with built-in Casework recipes
let crystallizedCount = 0;
for (const item of ITEMS.filter((x) => x.knighterRecipe)) {
  const preDir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, `ecw-pre-${item.id}-`);
  const clean = CLEAN_BUILDS[item.contract];
  const postDir = materializeCandidateRepo(clean.baseFiles, clean.candidatePatch, `ecw-post-${item.id}-`);
  try {
    const cryst = await crystallizeCaseworkRecipe({
      recipe: item.knighterRecipe,
      preFixDir: preDir,
      postFixDir: postDir,
      specQuote: item.spec.slice(0, 120),
      summary: `KNighter recipe for ${item.id}`,
      caseworkBin: CASEWORK_BIN,
    });
    assert.equal(cryst.valid, true, `${item.id}: KNighter crystallization failed: ${cryst.reason}`);
    assert.equal(cryst.crystallized.validation.pre_fix_reproduced, '3/3');
    assert.ok(cryst.crystallized.validation.post_fix_diff_lines_hit > 0, item.id);
    crystallizedCount += 1;
  } finally {
    rmSync(preDir, { recursive: true, force: true });
    rmSync(postDir, { recursive: true, force: true });
  }
}
assert.ok(crystallizedCount >= 3, `Expected >=3 crystallized KNighter recipes, got ${crystallizedCount}`);

// Validate frozen plan.json (and result.json if present)
const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
  }
}

console.log(`check.mjs OK: ${ITEMS.length} items verified (100% pass unit tests), ${crystallizedCount} KNighter recipes patch-validated.`);
