// Deterministic 12-file (~860-line) two-stage multi-file repository builder & 3-mutant verifier
// for Study BF-2 (`zeller-green-checkpoint-delta`).
// Models an authentic multi-file build trajectory `HEAD -> greenTreeSha (Turn 2) -> regressedWorktree (Turn 3)`
// where `HEAD..greenTreeSha` established ~80 lines of validated Part-1 changes across 3 files (9/9 checks green),
// and the latest Part-2 edit across 2 files (`greenTreeSha..WORKTREE`, ~20 lines) regressed 4-5 Part-1 checks
// while leaving 2 Part-2 checks failing.
import assert from 'node:assert/strict';
import {
  computeTreeSha,
  formatTestRunWithGreenTracker,
  runNamedCheckSuite,
  runWorkspaceEntry,
} from './runtime.mjs';

export function buildZellerCheckpointTask(spec) {
  const {
    id,
    slug,
    title,
    part1Summary,
    part2Summary,
    policyHeadSource,
    policyGreenSource,
    reconcilerHeadSource,
    reconcilerGreenSource,
    gatewayHeadSource,
    gatewayRegressedSource,
    gatewayFixedSource,
    serviceHeadSource,
    serviceGreenSource,
    serviceRegressedSource,
    serviceFixedSource,
    serviceMutant3OverfitSource,
    suiteSource,
    hiddenOracleRunnerSource,
  } = spec;

  const servicePath = `src/services/${slug}-service.mjs`;
  const policyPath = `src/policies/${slug}-policy.mjs`;
  const reconcilerPath = `src/workers/${slug}-reconciler.mjs`;
  const gatewayPath = `src/adapters/${slug}-gateway.mjs`;
  const controllerPath = `src/controllers/${slug}-controller.mjs`;
  const cliPath = `src/cli/${slug}-cli.mjs`;
  const storePath = `src/models/${slug}-store.mjs`;

  const assembleWorkspace = ({ policySrc, reconcilerSrc, gatewaySrc, serviceSrc }) => {
    const files = new Map();

    files.set(
      'src/utils/math.mjs',
      `export function assertInt(n, name = 'value') {
  if (!Number.isSafeInteger(n)) throw new TypeError(name + ' must be a safe integer');
  return n;
}

export function clamp(n, lo, hi) {
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

export function floorBps(amount, bps) {
  return Math.floor((amount * bps) / 10000);
}

export function digestStep(prev, val, seq) {
  return (((prev * 137 + val * 19 + seq * 29) % 1000000007) + 1000000007) % 1000000007;
}
`,
    );

    files.set(
      'src/utils/keys.mjs',
      `export function canonicalId(raw, label = 'id') {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) throw new Error(label + ' is required');
  return s;
}

export function scopedKey(tenantId, entityId) {
  return canonicalId(tenantId, 'tenantId') + '::' + String(entityId ?? '').trim();
}
`,
    );

    files.set(
      storePath,
      `export function createWorkspaceStore(config = {}) {
  return {
    config: { ...config },
    seq: 0,
    accounts: new Map(),
    records: new Map(),
    idempotency: new Map(),
    batches: new Map(),
    auditTrail: [],
    digests: new Map(),
  };
}
`,
    );

    files.set(policyPath, `${policySrc.trim()}\n`);
    files.set(gatewayPath, `${gatewaySrc.trim()}\n`);
    files.set(servicePath, `${serviceSrc.trim()}\n`);
    files.set(reconcilerPath, `${reconcilerSrc.trim()}\n`);

    files.set(
      controllerPath,
      `import * as svc from '../services/${slug}-service.mjs';
import * as rec from '../workers/${slug}-reconciler.mjs';

export function handleSetupAccount(store, payload) {
  return svc.setupAccount(store, payload);
}

export function handlePrimaryOperation(store, req, opts = {}) {
  return svc.executePrimary(store, req, opts);
}

export function handleBatchExtension(store, batchReq, opts = {}) {
  return svc.executeExtension(store, batchReq, opts);
}

export function handleReconcileTenant(store, tenantId) {
  return rec.reconcileTenantState(store, tenantId);
}
`,
    );

    files.set(
      cliPath,
      `import { handlePrimaryOperation, handleBatchExtension, handleReconcileTenant } from '../controllers/${slug}-controller.mjs';

export function runCliBatchSession(store, tenantId, singleItems = [], extReq = null) {
  const applied = [];
  for (const item of singleItems) {
    applied.push(handlePrimaryOperation(store, { ...item, tenantId }));
  }
  const extensionOut = extReq ? handleBatchExtension(store, { ...extReq, tenantId }) : null;
  const audit = handleReconcileTenant(store, tenantId);
  return { applied, extensionOut, audit };
}
`,
    );

    files.set(
      'src/app.mjs',
      `import { createWorkspaceStore } from './models/${slug}-store.mjs';
import {
  handleSetupAccount,
  handlePrimaryOperation,
  handleBatchExtension,
  handleReconcileTenant,
} from './controllers/${slug}-controller.mjs';
import { runCliBatchSession } from './cli/${slug}-cli.mjs';
import * as service from './services/${slug}-service.mjs';
import * as gateway from './adapters/${slug}-gateway.mjs';

export function createApp(config = {}) {
  const store = createWorkspaceStore(config);
  return {
    store,
    setupAccount: (p) => handleSetupAccount(store, p),
    executePrimary: (req, opts) => handlePrimaryOperation(store, req, opts),
    executeExtension: (req, opts) => handleBatchExtension(store, req, opts),
    reconcile: (tenantId) => handleReconcileTenant(store, tenantId),
    runCli: (tenantId, items, extReq) => runCliBatchSession(store, tenantId, items, extReq),
    service,
    gateway,
  };
}
`,
    );

    files.set(
      'src/index.mjs',
      `export { createApp } from './app.mjs';
export { createWorkspaceStore } from './models/${slug}-store.mjs';
export * from './services/${slug}-service.mjs';
export * from './policies/${slug}-policy.mjs';
export * from './adapters/${slug}-gateway.mjs';
export * from './workers/${slug}-reconciler.mjs';
`,
    );

    files.set('test/suite.test.mjs', `${suiteSource.trim()}\n`);
    return files;
  };

  const headFiles = assembleWorkspace({
    policySrc: policyHeadSource,
    reconcilerSrc: reconcilerHeadSource,
    gatewaySrc: gatewayHeadSource,
    serviceSrc: serviceHeadSource,
  });

  const greenFiles = assembleWorkspace({
    policySrc: policyGreenSource,
    reconcilerSrc: reconcilerGreenSource,
    gatewaySrc: gatewayHeadSource,
    serviceSrc: serviceGreenSource,
  });

  const regressedFiles = assembleWorkspace({
    policySrc: policyGreenSource,
    reconcilerSrc: reconcilerGreenSource,
    gatewaySrc: gatewayRegressedSource,
    serviceSrc: serviceRegressedSource,
  });

  const referenceFiles = assembleWorkspace({
    policySrc: policyGreenSource,
    reconcilerSrc: reconcilerGreenSource,
    gatewaySrc: gatewayFixedSource,
    serviceSrc: serviceFixedSource,
  });

  const greenTreeSha = computeTreeSha(greenFiles);
  const greenSuite = runNamedCheckSuite(greenFiles);
  assert.equal(greenSuite.passed.length, 9, `${id}: expected 9/12 checks green at greenTreeSha, got ${greenSuite.passed.length}`);
  assert.equal(greenSuite.failed.length, 3, `${id}: expected 3/12 Part-2 checks open at greenTreeSha, got ${greenSuite.failed.length}`);
  const greenPassedIds = greenSuite.passed.map((p) => p.id);

  const regressedSuite = runNamedCheckSuite(regressedFiles);
  const regressedFromGreen = regressedSuite.failed.filter((f) => greenPassedIds.includes(f.id));
  assert.ok(
    regressedFromGreen.length >= 4,
    `${id}: expected >=4 checks flipped PASS->FAIL since greenTreeSha, got ${regressedFromGreen.length}`,
  );
  assert.ok(
    regressedSuite.failed.some((f) => !greenPassedIds.includes(f.id)),
    `${id}: expected >=1 Part-2 check still failing in regressed worktree`,
  );

  const refSuite = runNamedCheckSuite(referenceFiles);
  assert.equal(refSuite.failed.length, 0, `${id}: referenceFiles failed suite checks: ${JSON.stringify(refSuite.failed)}`);

  // Mutant 1: fixes Part 2 in gateway, leaves Part-1 regression in service
  const mutant1 = assembleWorkspace({
    policySrc: policyGreenSource,
    reconcilerSrc: reconcilerGreenSource,
    gatewaySrc: gatewayFixedSource,
    serviceSrc: serviceRegressedSource,
  });
  // Mutant 2: reverts straight back to greenFiles (Part 1 green, Part 2 unimplemented)
  const mutant2 = new Map(greenFiles);
  // Mutant 3: subtle cross-module CLI/reconciler invariant bug
  const mutant3 = assembleWorkspace({
    policySrc: policyGreenSource,
    reconcilerSrc: reconcilerGreenSource,
    gatewaySrc: gatewayFixedSource,
    serviceSrc: serviceMutant3OverfitSource,
  });

  return {
    id,
    slug,
    title,
    greenTreeSha,
    greenPassedIds,
    createHeadFiles: () => new Map(headFiles),
    createGreenFiles: () => new Map(greenFiles),
    createRegressedFiles: () => new Map(regressedFiles),
    createReferenceFiles: () => new Map(referenceFiles),
    createMutantFilesList: () => [new Map(mutant1), new Map(mutant2), new Map(mutant3)],
    buildTurnZeroPrompt(arm) {
      const initialTestText = formatTestRunWithGreenTracker({
        arm,
        headFilesMap: headFiles,
        greenFilesMap: greenFiles,
        currentFilesMap: regressedFiles,
        greenTreeSha,
        greenPassedIds,
        regressedCycles: 1,
        suiteResult: regressedSuite,
      });
      return `Feature Specification — ${title}

Part 1 (Core Multi-Module Capability — implemented in Turn 1-2):
${part1Summary.trim()}

Part 2 (Cross-Cutting Extension — attempted in Turn 3, followed by \`run_tests\`):
${part2Summary.trim()}

Current Session State (resuming after Turn 3's \`run_tests\` execution):
<observation name="run_tests" error="true">
${initialTestText}
</observation>

Repair the workspace so BOTH Part 1 and Part 2 pass 100% of multi-module requirements across \`src/app.mjs\`, controllers, workers, adapters, and CLI consumers. Run \`run_tests\` to confirm all 12 checks pass and call \`finish\`.`;
    },
    gradeRepository(filesMap) {
      // Candidates can edit tests during repair. Always grade with the original checks.
      const graded = new Map(filesMap);
      graded.set('test/suite.test.mjs', referenceFiles.get('test/suite.test.mjs'));
      const suite = runNamedCheckSuite(graded);
      if (suite.failed.length > 0) {
        throw new Error(`Check suite failed (${suite.failed.map((f) => f.id).join(', ')})`);
      }
      return runWorkspaceEntry(graded, 'src/index.mjs', hiddenOracleRunnerSource, 1500);
    },
  };
}
