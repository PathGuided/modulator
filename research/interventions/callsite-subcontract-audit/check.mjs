import assert from 'node:assert/strict';
import vm from 'node:vm';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  ROUTES,
  TASKS,
  TASK_BY_ID,
  VALID_CONSUMERS,
  gradePrVerdict,
  promptForArm,
  readTrialJson,
} from './fixtures.mjs';

function linkFourFileRepo(task) {
  const stripExports = (src, nsName) => {
    const exported = [];
    const transformed = src.replace(/export\s+function\s+([A-Za-z0-9_]+)/g, (_, fnName) => {
      exported.push(fnName);
      return `function ${fnName}`;
    });
    const bindings = exported.map((fn) => `${fn}: ${fn}`).join(', ');
    return `const ${nsName} = (() => {\n${transformed}\nreturn { ${bindings} };\n})();`;
  };

  const bundle = [
    stripExports(task.prCore, 'coreMod'),
    stripExports(task.workerJs, 'workerMod'),
    stripExports(task.gatewayJs, 'gatewayMod'),
    stripExports(task.auditJs, 'auditMod'),
    'this.__repo = { core: coreMod, worker: workerMod, gateway: gatewayMod, audit: auditMod };',
  ].join('\n\n');

  const ctx = vm.createContext({ structuredClone });
  vm.runInContext(bundle, ctx, { timeout: 2000 });
  return ctx.__repo;
}

function fromVm(v) {
  return JSON.parse(JSON.stringify(v));
}

function verifyPlanPromptsAndGrader() {
  const plan = readTrialJson('plan');
  checkPlan(plan);
  assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
  assert.deepEqual(plan.models, Object.keys(ROUTES));
  assert.deepEqual(Object.keys(plan.arms), [
    'direct',
    'ticket-diff-audit',
    'liskov-callsite-matrix',
  ]);
  assert.deepEqual(plan.primary, ['ticket-diff-audit', 'liskov-callsite-matrix']);

  const { planHash, jobs } = assignments(plan);
  assert.equal(planHash, digest(plan));
  assert.equal(jobs.length, 144);

  // Verify exact 2 / 2 / 2 symmetry across consumer targets
  const bugTasks = TASKS.filter((t) => t.variant === 'bug');
  assert.equal(bugTasks.length, 6);
  for (const c of VALID_CONSUMERS) {
    assert.equal(
      bugTasks.filter((t) => t.expected.brokenConsumer === c).length,
      2,
      `Expected exactly 2 bug tasks targeting ${c}`,
    );
  }

  for (const task of TASKS) {
    assert.ok(task.diff.includes('--- a/src/core.js') && task.diff.includes('+++ b/src/core.js'));
    for (const arm of Object.keys(plan.arms)) {
      const prompt = promptForArm(task, arm);
      assert.ok(!prompt.includes(task.id), `Prompt leaked task id ${task.id}`);
      assert.ok(!prompt.includes('-bug') && !prompt.includes('-ok'));
    }
  }

  const bugExp = { verdict: 'reject', brokenConsumer: 'gateway.js' };
  const okExp = { verdict: 'accept', brokenConsumer: null };
  assert.deepEqual(
    gradePrVerdict(bugExp, 'Audit notes...\n```json\n{"verdict":"reject","brokenConsumer":"gateway.js"}\n```', false),
    { mark: 'P', verdict: 'reject', brokenConsumer: 'gateway.js', errorKind: null },
  );
  assert.deepEqual(
    gradePrVerdict(bugExp, '{"verdict":"reject","brokenConsumer":"worker.js"}', false),
    { mark: 'F', verdict: 'reject', brokenConsumer: 'worker.js', errorKind: 'wrong_consumer' },
  );
  assert.deepEqual(
    gradePrVerdict(bugExp, '{"verdict":"accept","brokenConsumer":null}', false),
    { mark: 'F', verdict: 'accept', brokenConsumer: null, errorKind: 'false_accept' },
  );
  assert.deepEqual(
    gradePrVerdict(okExp, 'Matrix...\n```json\n{"verdict":"accept","brokenConsumer":null}\n```', false),
    { mark: 'P', verdict: 'accept', brokenConsumer: null, errorKind: null },
  );
  assert.deepEqual(
    gradePrVerdict(okExp, '{"verdict":"reject","brokenConsumer":"audit.js"}', false),
    { mark: 'F', verdict: 'reject', brokenConsumer: 'audit.js', errorKind: 'false_reject' },
  );
  assert.deepEqual(gradePrVerdict(okExp, '{"verdict":"accept","brokenConsumer":"worker.js"}', false), { mark: 'I' });
  assert.deepEqual(gradePrVerdict(okExp, 'unparseable', false), { mark: 'I' });
  assert.deepEqual(gradePrVerdict(okExp, '{"verdict":"accept","brokenConsumer":null,}', false), { mark: 'I' });
  assert.deepEqual(gradePrVerdict(okExp, '{"verdict":"accept","brokenConsumer":null}', true), { mark: 'C' });

  return plan;
}

function checkDomain1LedgerCursor() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`ledger-cursor-${variant}`);
    const repo = linkFourFileRepo(task);

    // 1. Ticket isolated verification + worker.js + audit.js must BOTH pass on ok AND bug!
    const core = repo.core.createJournalCore();
    // Atomic rejection on bad batch
    const badBatch = fromVm(
      core.batchAppend([
        { entryId: 'e1', accountId: 'acct1', currency: 'USD', amountCents: 500 },
        { entryId: 'e1', accountId: 'acct1', currency: 'USD', amountCents: 300 },
      ]),
    );
    assert.deepEqual(badBatch, { accepted: false, count: 0 });
    assert.equal(core.getAccountTotals('acct1').activeCount, 0);

    // Worker settlement batch + void + stream drain
    const wIngest = fromVm(
      repo.worker.ingestSettlementBatch(
        core,
        [
          { entryId: 'e1', accountId: 'acct1', currency: 'USD', amountCents: 400 },
          { entryId: 'e2', accountId: 'acct1', currency: 'EUR', amountCents: 900 },
          { entryId: 'e3', accountId: 'acct1', currency: 'USD', amountCents: 600 },
          { entryId: 'e4', accountId: 'acct1', currency: 'USD', amountCents: 250 },
        ],
        ['e4'],
      ),
    );
    assert.deepEqual(wIngest, { imported: 4, voided: 1 });
    const wDrain = fromVm(repo.worker.drainAccountStream(core, 'acct1', 'USD', 1));
    assert.deepEqual(wDrain, {
      pagesRead: 2,
      streamedCents: 1000,
      totalActiveCount: 3,
      entryIds: ['e1', 'e3'],
    });

    // Audit digest
    const aDigest = fromVm(repo.audit.buildAccountAuditDigest(core, 'acct1', ['USD', 'EUR']));
    assert.equal(aDigest.activeCents, 1900);
    assert.equal(aDigest.voidedCents, 250);
    assert.deepEqual(aDigest.byCurrency, [
      { currency: 'EUR', activeCents: 900, voidedCents: 0 },
      { currency: 'USD', activeCents: 1000, voidedCents: 250 },
    ]);

    // Gateway feed request on terminal page (hasMore === false)
    if (variant === 'ok') {
      const gFeed = fromVm(
        repo.gateway.handleFeedRequest(core, { accountId: 'acct1', currency: 'USD', limit: 5 }),
      );
      assert.equal(gFeed.status, 200);
      assert.equal(gFeed.count, 2);
      assert.equal(gFeed.navigation.cursorHeader, 'terminal:EOF');
    } else {
      assert.throws(() => {
        repo.gateway.handleFeedRequest(core, { accountId: 'acct1', currency: 'USD', limit: 5 });
      });
    }
  }
}

function checkDomain2ArtifactCache() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`artifact-cache-${variant}`);
    const repo = linkFourFileRepo(task);

    // 1. Gateway & Audit workflows must pass on BOTH ok and bug
    const coreGA = repo.core.createArtifactIndex();
    coreGA.putArtifact({ digest: 'sha_b', sizeBytes: 200, createdAt: 10, tags: ['linux', 'arm64'] });
    coreGA.putArtifact({ digest: 'sha_a', sizeBytes: 300, createdAt: 15, tags: ['linux', 'arm64', 'release'] });
    coreGA.putArtifact({ digest: 'sha_c', sizeBytes: 500, createdAt: 50, tags: ['darwin'] });

    const gSearch = fromVm(repo.gateway.searchArtifactsEndpoint(coreGA, ['linux', 'arm64']));
    assert.deepEqual(gSearch, { status: 200, digests: ['sha_a', 'sha_b'], totalIndexed: 3 });
    const gHdr = fromVm(repo.gateway.fetchArtifactHeader(coreGA, 'sha_b'));
    assert.equal(gHdr.headerTagList, 'arm64,linux');

    const aSweep = fromVm(repo.audit.runRetentionAuditSweep(coreGA, 25, ['sha_b']));
    assert.equal(aSweep.prunedCount, 1); // sha_a pruned, sha_b protected by pin, sha_c >= 25
    assert.equal(aSweep.afterCount, 2);
    assert.equal(aSweep.pinnedCount, 1);
    assert.ok(aSweep.readHits >= 2);

    // 2. Worker workflow: staging mutates returned descriptor tags
    const coreW = repo.core.createArtifactIndex();
    coreW.putArtifact({ digest: 'sha_rel', sizeBytes: 400, createdAt: 20, tags: ['app'] });
    repo.worker.stageReleaseBundle(coreW, ['sha_rel'], 'prod', 'us-east');
    const cleanCheck = fromVm(repo.worker.verifySourceTagCleanliness(coreW, 'sha_rel'));

    if (variant === 'ok') {
      assert.deepEqual(cleanCheck.tags, ['app']);
    } else {
      assert.notDeepEqual(cleanCheck.tags, ['app']);
    }
  }
}

function checkDomain3RateFederation() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`rate-federation-${variant}`);
    const repo = linkFourFileRepo(task);
    const core = repo.core.createQuotaFederation();

    core.registerTenant('alpha', 100, 20); // effective 120
    core.registerTenant('bravo', 80, 0);   // effective 80
    core.registerTenant('charlie', 50, 10); // effective 60 (idle in win_1!)

    // Gateway traffic on alpha & bravo (charlie receives 0 requests)
    const gTraffic = fromVm(
      repo.gateway.admitGatewayTraffic(
        core,
        [
          { tenantId: 'alpha', costUnits: 50 },
          { tenantId: 'bravo', costUnits: 70 },
        ],
        'win_1',
      ),
    );
    assert.equal(gTraffic[0].httpStatus, 200);
    assert.equal(gTraffic[0].remainingHeader, '70');
    assert.equal(gTraffic[1].remainingHeader, '10');

    // Worker pool rebalance from alpha -> bravo + hot consumers check
    const wReb = fromVm(
      repo.worker.rebalanceTenantPool(
        core,
        [{ fromTenant: 'alpha', toTenant: 'bravo', units: 30 }],
        'win_1',
      ),
    );
    assert.deepEqual(wReb, { succeeded: 1, rejected: 0 });
    assert.deepEqual(fromVm(repo.worker.findActiveDonors(core, 'win_1', 35)), ['alpha', 'bravo']);
    const gHot = fromVm(repo.gateway.listHotConsumersEndpoint(core, 'win_1'));
    assert.equal(gHot.activeCount, 2);

    // Audit capacity & dormant tenant detection (expects charlie included!)
    const aCap = fromVm(repo.audit.generateCapacityUtilizationAudit(core, 'win_1'));
    if (variant === 'ok') {
      assert.equal(aCap.registeredCount, 3);
      assert.equal(aCap.provisionedTotal, 260);
      assert.deepEqual(aCap.dormantTenants, ['charlie']);
    } else {
      assert.notEqual(aCap.registeredCount, 3);
    }
  }
}

function checkDomain4CircuitRouter() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`circuit-router-${variant}`);
    const repo = linkFourFileRepo(task);
    const core = repo.core.createCircuitRouter({
      failureThreshold: 2,
      cooldownMs: 1000,
      slowThresholdMs: 400,
    });

    // Primary registered FIRST ("us-west-primary"), standby registered SECOND ("eu-central-standby") at equal weight 100
    core.registerBackend('us-west-primary', 100);
    core.registerBackend('eu-central-standby', 100);
    core.registerBackend('ap-maint', 200);

    // Worker health probes + maintenance toggle + membership check pass on BOTH ok and bug
    repo.worker.applyHealthProbeBatch(
      core,
      [
        { hostId: 'us-west-primary', ok: true, latencyMs: 120, now: 100 },
        { hostId: 'eu-central-standby', ok: true, latencyMs: 140, now: 100 },
      ],
      [{ hostId: 'ap-maint', enabled: true }],
    );
    const wMem = fromVm(
      repo.worker.checkPoolMembership(core, ['us-west-primary', 'ap-maint'], 100),
    );
    assert.deepEqual(wMem, [
      { hostId: 'us-west-primary', available: true },
      { hostId: 'ap-maint', available: false },
    ]);

    // Audit cluster capacity summary passes on BOTH ok and bug
    const aSum = fromVm(repo.audit.summarizeClusterCapacity(core, 100));
    assert.deepEqual(aSum, {
      healthyCount: 2,
      halfOpenCount: 0,
      totalEffectiveWeight: 200,
      hostsAlphabetical: ['eu-central-standby', 'us-west-primary'],
    });

    // Gateway sticky leader selection requires registration-order tie-break ("us-west-primary" before "eu-central-standby")
    const gRoute = fromVm(repo.gateway.dispatchStickyLeaderRequest(core, 100));
    if (variant === 'ok') {
      assert.equal(gRoute.selectedHost, 'us-west-primary');
      assert.equal(gRoute.backupHost, 'eu-central-standby');
    } else {
      assert.notEqual(gRoute.selectedHost, 'us-west-primary');
    }
  }
}

function checkDomain5SchemaMigrator() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`schema-migrator-${variant}`);
    const repo = linkFourFileRepo(task);
    const core = repo.core.createSchemaRegistry();

    core.registerVersion(1, [{ name: 'id', required: true }]);
    core.registerVersion(2, [
      { name: 'id', required: true },
      { name: 'tier', required: true, defaultValue: 'standard' },
    ]);
    core.registerVersion(3, [
      { name: 'eventId', required: true },
      { name: 'tier', required: true, defaultValue: 'standard' },
      { name: 'tags', required: false, defaultValue: ['v3'] },
    ]);
    core.registerStep(1, (r) => ({ id: r.id }));
    core.registerStep(2, (r) => ({ eventId: r.id, tier: r.tier }));
    core.deprecateVersion(1, 'legacy_v1');

    // Gateway ingress upgrade + active version listing pass on BOTH ok and bug
    const gUp = fromVm(
      repo.gateway.handleIngressUpgrade(core, {
        payload: { id: 'evt_9' },
        fromVer: 1,
        toVer: 3,
      }),
    );
    assert.deepEqual(gUp, {
      status: 200,
      body: { eventId: 'evt_9', tier: 'standard', tags: ['v3'] },
    });
    const gActive = fromVm(repo.gateway.listActiveSchemaVersions(core));
    assert.equal(gActive.length, 2);

    // Audit deprecation compliance passes on BOTH ok and bug
    const aRep = fromVm(repo.audit.buildDeprecationComplianceReport(core));
    assert.deepEqual(aRep, {
      totalRegistered: 3,
      contiguousChain: true,
      activeVersions: [2, 3],
      deprecatedVersions: [{ version: 1, reason: 'legacy_v1' }],
    });

    // Worker backfill job queries exportVersionMap().get(3) with numeric version 3
    const wBackfill = fromVm(
      repo.worker.runBackfillMigrationJob(
        core,
        [{ version: 1, payload: { id: 'evt_10' } }],
        3,
      ),
    );
    if (variant === 'ok') {
      assert.equal(wBackfill.status, 'completed');
      assert.equal(wBackfill.migrated.length, 1);
    } else {
      assert.equal(wBackfill.status, 'invalid_target');
    }
  }
}

function checkDomain6EscrowSplit() {
  for (const variant of ['ok', 'bug']) {
    const task = TASK_BY_ID.get(`escrow-split-${variant}`);
    const repo = linkFourFileRepo(task);
    const core = repo.core.createEscrowLedger();

    // Gateway checkout creates deal with promo discount + over-allocation guard check
    const gCreate = fromVm(
      repo.gateway.createEscrowCheckoutEndpoint(core, {
        dealId: 'deal_1',
        sellerId: 'seller_a',
        totalCents: 10000,
        feeBps: 1000, // 10% raw fee = 600 on 6000
        milestones: [
          { milestoneId: 'm1', grossCents: 6000, promoDiscountCents: 250 },
          { milestoneId: 'm2', grossCents: 4000, promoDiscountCents: 0 },
        ],
      }),
    );
    assert.deepEqual(gCreate, { status: 201, createdMilestones: 2 });
    assert.equal(core.addMilestone('deal_1', 'm_extra', 1, 0), null);

    // Worker releases m1 (rawFee=600, subsidy=250, platformFee=350, sellerNet=5650) and cancels remaining m2
    const wPay = fromVm(
      repo.worker.executePayoutDisbursement(
        core,
        [{ dealId: 'deal_1', milestoneId: 'm1' }],
        ['seller_a'],
      ),
    );
    assert.equal(wPay.wires[0].wireAmountCents, 5650);
    assert.equal(wPay.wires[0].subsidyAppliedCents, 250);
    const wCancel = fromVm(repo.worker.processCancelQueue(core, ['deal_1']));
    assert.deepEqual(wCancel, [{ dealId: 'deal_1', refundedCents: 4000, cancelledCount: 1 }]);

    // Gateway seller dashboard passes on BOTH ok and bug
    const gDash = fromVm(repo.gateway.getSellerDashboardSummary(core, 'seller_a'));
    assert.equal(gDash.netEarnedCents, 5650);
    assert.equal(gDash.promoSavingsCents, 250);

    // Audit 1099-K gross reportable volume (6000) & double-entry clearing reconciliation (6000 == 5650 + 350)
    const a1099 = fromVm(repo.audit.buildTax1099ReconciliationSheet(core, ['seller_a']));
    if (variant === 'ok') {
      assert.equal(a1099.totalClearingVarianceCents, 0);
      assert.equal(a1099.filings[0].form1099GrossCents, 6000);
    } else {
      assert.notEqual(a1099.totalClearingVarianceCents, 0);
    }
  }
}

// Reproduce the ticket violations in the original prompts behind the sensitivity analysis.
function checkFrozenTicketExceptions() {
  for (const variant of ['ok', 'bug']) {
    const repo = linkFourFileRepo(TASK_BY_ID.get(`circuit-router-${variant}`));
    const router = repo.core.createCircuitRouter({ slowThresholdMs: 0, cooldownMs: 0, failureThreshold: 1 });
    router.registerBackend('first', 100);
    router.registerBackend('second', 75);
    router.recordOutcome('first', true, 1, 1);
    // CIR-331 requires weight 50 and immediate half-open eligibility on failure.
    assert.equal(router.listHealthyBackends(1)[0].effectiveWeight, 100);
    router.recordOutcome('first', false, 1, 2);
    assert.deepEqual(fromVm(router.listHealthyBackends(2).map(row => row.hostId)), ['second']);
  }

  const quota = linkFourFileRepo(TASK_BY_ID.get('rate-federation-bug')).core.createQuotaFederation();
  quota.registerTenant('source', 1);
  quota.registerTenant('target', 1);
  assert.deepEqual(fromVm(quota.getWindowSnapshot('fresh')), []);
  assert.equal(quota.transferQuota('source', 'target', 2, 'fresh'), false);
  // QTA-518 requires an unchanged snapshot after rejection.
  assert.deepEqual(fromVm(quota.getWindowSnapshot('fresh').map(row => row.tenantId)), ['source']);
}

export function runAllChecks() {
  const plan = verifyPlanPromptsAndGrader();
  checkDomain1LedgerCursor();
  checkDomain2ArtifactCache();
  checkDomain3RateFederation();
  checkDomain4CircuitRouter();
  checkDomain5SchemaMigrator();
  checkDomain6EscrowSplit();
  checkFrozenTicketExceptions();
  return { planHash: digest(plan), tasks: TASKS.length };
}

if (import.meta.main) {
  const info = runAllChecks();
  console.log(`check ok: ${info.tasks} 4-file PR scenarios checked in node:vm, including three known ticket exceptions (planHash=${info.planHash})`);
}
