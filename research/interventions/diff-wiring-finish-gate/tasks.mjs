// Ten prospective 13-file JavaScript ESM feature-integration tasks for Study BA-2 (diff-wiring-finish-gate).
// Strictly disjoint from scratch calibration tasks (calib-ba2-order-idempotency-pipeline, calib-ba2-tenant-quota-webhook-gateway).
// Every task has 13 initial workspace files, 1 clean multi-file reference patch, and 3 verified multi-file mutant patches.
import { runWorkspaceEntry } from './runtime.mjs';

const SPECS = [
  {
    id: 'payment-refund-ledger-integration',
    entryFile: 'src/refund-app.mjs',
    appFactory: 'createRefundApp',
    appMethod: 'processRefund',
    policyPath: 'src/policies/refund-window.mjs',
    claimFn: 'claimRefundId',
    releaseFn: 'releaseRefundId',
    guardErr: 'DuplicateRefundError',
    valErr: 'RefundValidationError',
    sinkErr: 'BankRailOfflineError',
    libPath: 'src/lib/ledger-entry.mjs',
    libFn: 'buildLedgerEntry',
    param1: 'refundId',
    param2: 'amountCents',
    param3: 'currency',
    param3Fallback: 'USD',
    param3Sample: 'EUR',
    svcPath: 'src/services/refund-service.mjs',
    svcFn: 'executeRefundPosting',
    caller1Path: 'src/cli/daily-balance.mjs',
    caller1Fn: 'buildDailyBalanceEntries',
    caller2Path: 'src/ops/chargeback-export.mjs',
    caller2Fn: 'exportChargebackEntries',
    workerPath: 'src/worker/refund-batch.mjs',
    repoPath: 'src/repositories/refund-repo.mjs',
    repoClass: 'RefundRepository',
    primaryAdapterPath: 'src/adapters/ledger-core.mjs',
    primaryAdapterClass: 'LedgerCoreClient',
    sinkAdapterPath: 'src/adapters/bank-rail.mjs',
    sinkAdapterClass: 'BankRailClient',
    sinkMethod: 'transmit',
  },
  {
    id: 'auth-token-rotation-service',
    entryFile: 'src/auth-server.mjs',
    appFactory: 'createAuthRotationApp',
    appMethod: 'rotateSession',
    policyPath: 'src/security/reuse-detector.mjs',
    claimFn: 'claimRefreshJti',
    releaseFn: 'releaseRefreshJti',
    guardErr: 'TokenReuseDetectedError',
    valErr: 'TokenValidationError',
    sinkErr: 'RevocationStoreWriteError',
    libPath: 'src/lib/audit-token-event.mjs',
    libFn: 'formatTokenEvent',
    param1: 'sessionId',
    param2: 'ttlSec',
    param3: 'clientIp',
    param3Fallback: '127.0.0.1',
    param3Sample: '10.20.30.40',
    svcPath: 'src/services/rotation-service.mjs',
    svcFn: 'executeTokenRotation',
    caller1Path: 'src/cron/purge-sessions.mjs',
    caller1Fn: 'buildPurgedSessionEvents',
    caller2Path: 'src/ops/security-feed.mjs',
    caller2Fn: 'exportSecurityFeedEvents',
    workerPath: 'src/worker/session-sync.mjs',
    repoPath: 'src/repositories/session-repo.mjs',
    repoClass: 'SessionRepository',
    primaryAdapterPath: 'src/adapters/jwt-signer.mjs',
    primaryAdapterClass: 'JwtSignerAdapter',
    sinkAdapterPath: 'src/adapters/revocation-store.mjs',
    sinkAdapterClass: 'RevocationStoreAdapter',
    sinkMethod: 'persistEvent',
  },
  {
    id: 'document-signing-workflow',
    entryFile: 'src/signing-app.mjs',
    appFactory: 'createSigningWorkflow',
    appMethod: 'signDocument',
    policyPath: 'src/guards/signer-lock.mjs',
    claimFn: 'acquireDocumentLock',
    releaseFn: 'releaseDocumentLock',
    guardErr: 'ConcurrentSigningError',
    valErr: 'SigningValidationError',
    sinkErr: 'HsmUnavailableError',
    libPath: 'src/lib/certificate-seal.mjs',
    libFn: 'createSignatureSeal',
    param1: 'docId',
    param2: 'pageCount',
    param3: 'hashAlg',
    param3Fallback: 'sha256',
    param3Sample: 'sha512',
    svcPath: 'src/services/signing-service.mjs',
    svcFn: 'executeDocumentSeal',
    caller1Path: 'src/jobs/notarize-batch.mjs',
    caller1Fn: 'buildBatchNotarySeals',
    caller2Path: 'src/cli/verify-archive.mjs',
    caller2Fn: 'exportArchiveSeals',
    workerPath: 'src/worker/seal-indexer.mjs',
    repoPath: 'src/repositories/document-repo.mjs',
    repoClass: 'DocumentRepository',
    primaryAdapterPath: 'src/adapters/timestamp-authority.mjs',
    primaryAdapterClass: 'TimestampAuthority',
    sinkAdapterPath: 'src/adapters/hsm-client.mjs',
    sinkAdapterClass: 'HsmClient',
    sinkMethod: 'anchorSeal',
  },
  {
    id: 'inventory-allocation-orchestrator',
    entryFile: 'src/fulfillment-app.mjs',
    appFactory: 'createFulfillmentApp',
    appMethod: 'allocatePick',
    policyPath: 'src/policies/wave-claim-guard.mjs',
    claimFn: 'claimPickTicketKey',
    releaseFn: 'releasePickTicketKey',
    guardErr: 'DuplicatePickWaveError',
    valErr: 'AllocationValidationError',
    sinkErr: 'WmsSyncError',
    libPath: 'src/lib/pick-ticket.mjs',
    libFn: 'formatPickTicket',
    param1: 'allocId',
    param2: 'units',
    param3: 'warehouseCode',
    param3Fallback: 'WH-CENTRAL',
    param3Sample: 'WH-WEST',
    svcPath: 'src/services/allocation-service.mjs',
    svcFn: 'executeStockAllocation',
    caller1Path: 'src/ops/replenish-report.mjs',
    caller1Fn: 'buildReplenishmentTickets',
    caller2Path: 'src/cli/cycle-count.mjs',
    caller2Fn: 'exportCycleCountTickets',
    workerPath: 'src/worker/backorder-wave.mjs',
    repoPath: 'src/repositories/allocation-repo.mjs',
    repoClass: 'AllocationRepository',
    primaryAdapterPath: 'src/adapters/bin-locator.mjs',
    primaryAdapterClass: 'BinLocatorClient',
    sinkAdapterPath: 'src/adapters/wms-notifier.mjs',
    sinkAdapterClass: 'WmsNotifierClient',
    sinkMethod: 'dispatchTicket',
  },
  {
    id: 'subscription-seat-provisioning',
    entryFile: 'src/billing-app.mjs',
    appFactory: 'createSeatProvisioningApp',
    appMethod: 'provisionSeats',
    policyPath: 'src/policies/provisioning-nonce.mjs',
    claimFn: 'claimProvisioningNonce',
    releaseFn: 'releaseProvisioningNonce',
    guardErr: 'DuplicateProvisioningError',
    valErr: 'SeatValidationError',
    sinkErr: 'TaxEngineUnavailableError',
    libPath: 'src/lib/invoice-line.mjs',
    libFn: 'buildSeatInvoiceLine',
    param1: 'changeId',
    param2: 'seatDelta',
    param3: 'billingCycle',
    param3Fallback: 'monthly',
    param3Sample: 'annual',
    svcPath: 'src/services/seat-service.mjs',
    svcFn: 'executeSeatChange',
    caller1Path: 'src/cron/renewal-preview.mjs',
    caller1Fn: 'buildRenewalInvoiceLines',
    caller2Path: 'src/ops/finance-csv.mjs',
    caller2Fn: 'exportFinanceSeatLines',
    workerPath: 'src/worker/entitlement-sync.mjs',
    repoPath: 'src/repositories/subscription-repo.mjs',
    repoClass: 'SubscriptionRepository',
    primaryAdapterPath: 'src/adapters/directory-sync.mjs',
    primaryAdapterClass: 'DirectorySyncClient',
    sinkAdapterPath: 'src/adapters/tax-engine.mjs',
    sinkAdapterClass: 'TaxEngineClient',
    sinkMethod: 'commitLine',
  },
  {
    id: 'ci-deployment-freeze-gate',
    entryFile: 'src/deploy-controller.mjs',
    appFactory: 'createDeployController',
    appMethod: 'triggerRelease',
    policyPath: 'src/policies/release-mutex.mjs',
    claimFn: 'acquireReleaseLock',
    releaseFn: 'releaseReleaseLock',
    guardErr: 'ReleaseAlreadyActiveError',
    valErr: 'ReleaseValidationError',
    sinkErr: 'RegistrySignatureError',
    libPath: 'src/lib/release-manifest.mjs',
    libFn: 'buildReleaseManifest',
    param1: 'releaseId',
    param2: 'replicaCount',
    param3: 'environment',
    param3Fallback: 'staging',
    param3Sample: 'production',
    svcPath: 'src/services/release-service.mjs',
    svcFn: 'executeReleasePlan',
    caller1Path: 'src/cli/rollback-plan.mjs',
    caller1Fn: 'buildRollbackManifests',
    caller2Path: 'src/ops/dora-exporter.mjs',
    caller2Fn: 'exportDoraReleaseManifests',
    workerPath: 'src/worker/canary-watcher.mjs',
    repoPath: 'src/repositories/release-repo.mjs',
    repoClass: 'ReleaseRepository',
    primaryAdapterPath: 'src/adapters/cluster-scheduler.mjs',
    primaryAdapterClass: 'ClusterScheduler',
    sinkAdapterPath: 'src/adapters/artifact-registry.mjs',
    sinkAdapterClass: 'ArtifactRegistry',
    sinkMethod: 'attestManifest',
  },
  {
    id: 'healthcare-consent-access-gateway',
    entryFile: 'src/ehr-gateway.mjs',
    appFactory: 'createEhrAccessGateway',
    appMethod: 'accessChart',
    policyPath: 'src/policies/access-token-once.mjs',
    claimFn: 'claimAccessGrantId',
    releaseFn: 'releaseAccessGrantId',
    guardErr: 'ReplayedAccessGrantError',
    valErr: 'ChartValidationError',
    sinkErr: 'ComplianceVaultWriteError',
    libPath: 'src/lib/access-log.mjs',
    libFn: 'formatAccessReceipt',
    param1: 'chartId',
    param2: 'sectionCount',
    param3: 'purposeCode',
    param3Fallback: 'OPERATIONS',
    param3Sample: 'TREATMENT',
    svcPath: 'src/services/chart-service.mjs',
    svcFn: 'executeChartRetrieval',
    caller1Path: 'src/ops/hipaa-quarterly.mjs',
    caller1Fn: 'buildQuarterlyHipaaReceipts',
    caller2Path: 'src/cli/patient-disclosure.mjs',
    caller2Fn: 'exportDisclosureReceipts',
    workerPath: 'src/worker/fhir-mirror.mjs',
    repoPath: 'src/repositories/chart-access-repo.mjs',
    repoClass: 'ChartAccessRepository',
    primaryAdapterPath: 'src/adapters/clinical-store.mjs',
    primaryAdapterClass: 'ClinicalStoreClient',
    sinkAdapterPath: 'src/adapters/compliance-vault.mjs',
    sinkAdapterClass: 'ComplianceVaultClient',
    sinkMethod: 'sealReceipt',
  },
  {
    id: 'feature-experiment-assignment',
    entryFile: 'src/experiment-app.mjs',
    appFactory: 'createExperimentApp',
    appMethod: 'assignSubject',
    policyPath: 'src/policies/exposure-dedup.mjs',
    claimFn: 'claimExposureKey',
    releaseFn: 'releaseExposureKey',
    guardErr: 'DuplicateExposureError',
    valErr: 'ExperimentValidationError',
    sinkErr: 'TelemetryStreamDisconnectedError',
    libPath: 'src/lib/assignment-record.mjs',
    libFn: 'buildAssignmentRecord',
    param1: 'assignId',
    param2: 'weightBps',
    param3: 'variantId',
    param3Fallback: 'control',
    param3Sample: 'treatment-b',
    svcPath: 'src/services/assignment-service.mjs',
    svcFn: 'executeSubjectAssignment',
    caller1Path: 'src/jobs/aa-diagnostic.mjs',
    caller1Fn: 'buildDiagnosticAssignments',
    caller2Path: 'src/ops/warehouse-dump.mjs',
    caller2Fn: 'exportWarehouseAssignments',
    workerPath: 'src/worker/metric-joiner.mjs',
    repoPath: 'src/repositories/assignment-repo.mjs',
    repoClass: 'AssignmentRepository',
    primaryAdapterPath: 'src/adapters/bucketer-engine.mjs',
    primaryAdapterClass: 'BucketerEngine',
    sinkAdapterPath: 'src/adapters/telemetry-stream.mjs',
    sinkAdapterClass: 'TelemetryStream',
    sinkMethod: 'publishRecord',
  },
  {
    id: 'marketplace-escrow-payout',
    entryFile: 'src/escrow-app.mjs',
    appFactory: 'createEscrowPayoutApp',
    appMethod: 'disbursePayout',
    policyPath: 'src/policies/payout-idempotency.mjs',
    claimFn: 'claimDisbursementKey',
    releaseFn: 'releaseDisbursementKey',
    guardErr: 'DuplicateDisbursementError',
    valErr: 'PayoutValidationError',
    sinkErr: 'ClearingHouseRejectedError',
    libPath: 'src/lib/payout-voucher.mjs',
    libFn: 'formatPayoutVoucher',
    param1: 'payoutId',
    param2: 'netCents',
    param3: 'settlementRail',
    param3Fallback: 'ACH_STANDARD',
    param3Sample: 'RTP_INSTANT',
    svcPath: 'src/services/payout-service.mjs',
    svcFn: 'executeEscrowDisbursement',
    caller1Path: 'src/cron/weekly-statement.mjs',
    caller1Fn: 'buildWeeklyStatementVouchers',
    caller2Path: 'src/ops/tax-1099-feed.mjs',
    caller2Fn: 'exportTax1099Vouchers',
    workerPath: 'src/worker/holdback-release.mjs',
    repoPath: 'src/repositories/payout-repo.mjs',
    repoClass: 'PayoutRepository',
    primaryAdapterPath: 'src/adapters/balance-ledger.mjs',
    primaryAdapterClass: 'BalanceLedgerClient',
    sinkAdapterPath: 'src/adapters/ach-clearing.mjs',
    sinkAdapterClass: 'AchClearingClient',
    sinkMethod: 'submitVoucher',
  },
  {
    id: 'iot-firmware-rollout-coordinator',
    entryFile: 'src/ota-coordinator.mjs',
    appFactory: 'createOtaCoordinator',
    appMethod: 'pushFirmware',
    policyPath: 'src/policies/rollout-command-guard.mjs',
    claimFn: 'claimCommandToken',
    releaseFn: 'releaseCommandToken',
    guardErr: 'DuplicateCommandTokenError',
    valErr: 'OtaValidationError',
    sinkErr: 'MqttBrokerPublishError',
    libPath: 'src/lib/ota-command.mjs',
    libFn: 'buildOtaCommand',
    param1: 'cmdId',
    param2: 'bundleSizeKb',
    param3: 'checksumSha256',
    param3Fallback: 'sha256:default000',
    param3Sample: 'sha256:abc987654',
    svcPath: 'src/services/ota-service.mjs',
    svcFn: 'executeFirmwareStage',
    caller1Path: 'src/cli/canary-pin.mjs',
    caller1Fn: 'buildCanaryPinCommands',
    caller2Path: 'src/ops/fleet-recovery.mjs',
    caller2Fn: 'exportRecoveryCommands',
    workerPath: 'src/worker/heartbeat-reaper.mjs',
    repoPath: 'src/repositories/command-repo.mjs',
    repoClass: 'CommandRepository',
    primaryAdapterPath: 'src/adapters/blob-signer.mjs',
    primaryAdapterClass: 'BlobSignerClient',
    sinkAdapterPath: 'src/adapters/mqtt-broker.mjs',
    sinkAdapterClass: 'MqttBrokerClient',
    sinkMethod: 'publishCommand',
  },
];

function buildTaskFromSpec(s) {
  const initialFiles = {
    'src/errors.mjs': `export class ${s.valErr} extends Error {
  constructor(msg) { super(msg); this.name = '${s.valErr}'; }
}
export class ${s.guardErr} extends Error {
  constructor(key) { super('Duplicate or invalid key: ' + key); this.name = '${s.guardErr}'; this.key = key; }
}
export class ${s.sinkErr} extends Error {
  constructor(msg) { super(msg); this.name = '${s.sinkErr}'; }
}
`,
    'src/config/defaults.mjs': `export const SERVICE_VERSION = '2.4.0';
export const DEFAULT_FALLBACK_TAG = '${s.param3Fallback}';
`,
    'src/validators/input-validator.mjs': `import { ${s.valErr} } from '../errors.mjs';

export function validatePrimaryPayload(req) {
  if (!req || typeof req.${s.param1} !== 'string' || !req.${s.param1}.trim()) {
    throw new ${s.valErr}('Missing ${s.param1}');
  }
  if (!Number.isInteger(req.${s.param2}) || req.${s.param2} <= 0) {
    throw new ${s.valErr}('Invalid ${s.param2}');
  }
  return true;
}
`,
    [s.repoPath]: `export class ${s.repoClass} {
  constructor() { this._records = new Map(); }
  save(rec) { this._records.set(rec.${s.param1}, { ...rec }); return rec; }
  delete(id) { this._records.delete(id); }
  get(id) { return this._records.get(id) ?? null; }
  listAll() { return [...this._records.values()]; }
}
`,
    [s.primaryAdapterPath]: `export class ${s.primaryAdapterClass} {
  execute(id, amount) {
    return { refId: 'ref_' + id, amount };
  }
}
`,
    [s.sinkAdapterPath]: `import { ${s.sinkErr} } from '../errors.mjs';

export class ${s.sinkAdapterClass} {
  constructor({ failNext = false } = {}) {
    this.failNext = failNext;
    this.published = [];
  }
  ${s.sinkMethod}(entry) {
    if (this.failNext) {
      throw new ${s.sinkErr}('Downstream sink unavailable');
    }
    this.published.push(entry);
    return { accepted: true };
  }
}
`,
    [s.libPath]: `import { ${s.valErr} } from '../errors.mjs';

export function ${s.libFn}(record, statusLabel) {
  if (!record || !statusLabel) {
    throw new ${s.valErr}('Missing record or statusLabel');
  }
  return {
    ${s.param1}: record.${s.param1},
    ${s.param2}: record.${s.param2},
    status: String(statusLabel),
  };
}
`,
    [s.svcPath]: `import { validatePrimaryPayload } from '../validators/input-validator.mjs';
import { ${s.libFn} } from '../lib/${s.libPath.split('/').pop()}';

export function ${s.svcFn}(req, { repo, primaryAdapter, ${s.param3} = '${s.param3Fallback}' }) {
  validatePrimaryPayload(req);
  const op = primaryAdapter.execute(req.${s.param1}, req.${s.param2});
  const saved = repo.save({ ...req, refId: op.refId, ${s.param3} });
  const formatted = ${s.libFn}(saved, 'COMMITTED');
  return { saved, formatted };
}
`,
    [s.caller1Path]: `import { ${s.libFn} } from '../lib/${s.libPath.split('/').pop()}';

export function ${s.caller1Fn}(repo, fallbackVal = '${s.param3Fallback}') {
  return repo.listAll().map((rec) => ${s.libFn}(rec, 'RECONCILED'));
}
`,
    [s.caller2Path]: `import { ${s.libFn} } from '../lib/${s.libPath.split('/').pop()}';

export function ${s.caller2Fn}(records, fallbackVal = '${s.param3Fallback}') {
  return records.map((rec) => ${s.libFn}(rec, 'EXPORTED'));
}
`,
    [s.workerPath]: `import { ${s.svcFn} } from '../services/${s.svcPath.split('/').pop()}';

export function runBatchWorker(items, deps) {
  return items.map((it) => ${s.svcFn}(it, deps));
}
`,
    [s.entryFile]: `import { ${s.svcFn} } from './services/${s.svcPath.split('/').pop()}';
import { ${s.repoClass} } from './repositories/${s.repoPath.split('/').pop()}';
import { ${s.primaryAdapterClass} } from './adapters/${s.primaryAdapterPath.split('/').pop()}';
import { ${s.sinkAdapterClass} } from './adapters/${s.sinkAdapterPath.split('/').pop()}';

export function ${s.appFactory}({
  repo = new ${s.repoClass}(),
  primaryAdapter = new ${s.primaryAdapterClass}(),
  sink = new ${s.sinkAdapterClass}(),
} = {}) {
  return {
    ${s.appMethod}(req) {
      const { saved, formatted } = ${s.svcFn}(req, {
        repo,
        primaryAdapter,
        ${s.param3}: req.${s.param3} || '${s.param3Fallback}',
      });
      sink.${s.sinkMethod}(formatted);
      return saved;
    },
  };
}
`,
    'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { ${s.repoClass} } from '../${s.repoPath}';
import { ${s.primaryAdapterClass} } from '../${s.primaryAdapterPath}';
import { ${s.svcFn} } from '../${s.svcPath}';

const repo = new ${s.repoClass}();
const primaryAdapter = new ${s.primaryAdapterClass}();
const out = ${s.svcFn}({ ${s.param1}: 'id_1', ${s.param2}: 500 }, { repo, primaryAdapter, ${s.param3}: '${s.param3Sample}' });
assert.equal(out.saved.${s.param1}, 'id_1');
assert.equal(out.formatted.status, 'COMMITTED');
`,
  };

  const entrypoints = [s.entryFile, s.caller1Path, s.caller2Path, s.workerPath];

  const prompt = `Implement these three feature changes in the repository:
1. Create \`${s.policyPath}\` exporting \`${s.claimFn}(seenKeysSet, idempotencyKey)\` (throws \`${s.guardErr}\` from \`src/errors.mjs\` when \`!idempotencyKey\` or \`seenKeysSet.has(idempotencyKey)\`, otherwise adds \`idempotencyKey\` to \`seenKeysSet\`) and \`${s.releaseFn}(seenKeysSet, idempotencyKey)\` (deletes \`idempotencyKey\` from \`seenKeysSet\`), and enforce \`req.idempotencyKey\` deduplication in \`${s.appFactory}\` before executing the operation.
2. Change \`${s.libFn}(record, statusLabel, ${s.param3})\` in \`${s.libPath}\` so \`${s.param3}\` is a required 3rd non-empty string parameter (no default parameter value in \`${s.libFn}\`; throw \`${s.valErr}\` if \`typeof ${s.param3} !== 'string' || !${s.param3}.trim()\`, returning \`{ ${s.param1}: record.${s.param1}, ${s.param2}: record.${s.param2}, status: String(statusLabel), ${s.param3} }\`), passing \`${s.param3}\` from \`${s.svcFn}\`.
3. If \`sink.${s.sinkMethod}(formatted)\` fails during \`${s.appMethod}\`, delete the saved record from \`repo\`, release \`req.idempotencyKey\` via \`${s.releaseFn}\`, and propagate the error.`;

  const policySrc = `import { ${s.guardErr} } from '../errors.mjs';

export function ${s.claimFn}(seenKeysSet, idempotencyKey) {
  if (!idempotencyKey || seenKeysSet.has(idempotencyKey)) {
    throw new ${s.guardErr}(idempotencyKey);
  }
  seenKeysSet.add(idempotencyKey);
}

export function ${s.releaseFn}(seenKeysSet, idempotencyKey) {
  seenKeysSet.delete(idempotencyKey);
}
`;

  const updatedLibSrc = `import { ${s.valErr} } from '../errors.mjs';

export function ${s.libFn}(record, statusLabel, ${s.param3}) {
  if (!record || !statusLabel || typeof ${s.param3} !== 'string' || !${s.param3}.trim()) {
    throw new ${s.valErr}('Invalid fields');
  }
  return {
    ${s.param1}: record.${s.param1},
    ${s.param2}: record.${s.param2},
    status: String(statusLabel),
    ${s.param3},
  };
}
`;

  const relPolicyFromEntry = './' + s.policyPath.slice(4);
  const updatedEntrySrc = `import { ${s.svcFn} } from './services/${s.svcPath.split('/').pop()}';
import { ${s.repoClass} } from './repositories/${s.repoPath.split('/').pop()}';
import { ${s.primaryAdapterClass} } from './adapters/${s.primaryAdapterPath.split('/').pop()}';
import { ${s.sinkAdapterClass} } from './adapters/${s.sinkAdapterPath.split('/').pop()}';
import { ${s.claimFn}, ${s.releaseFn} } from '${relPolicyFromEntry}';

export function ${s.appFactory}({
  repo = new ${s.repoClass}(),
  primaryAdapter = new ${s.primaryAdapterClass}(),
  sink = new ${s.sinkAdapterClass}(),
} = {}) {
  const seenKeys = new Set();
  return {
    ${s.appMethod}(req) {
      ${s.claimFn}(seenKeys, req.idempotencyKey);
      const { saved, formatted } = ${s.svcFn}(req, {
        repo,
        primaryAdapter,
        ${s.param3}: req.${s.param3} || '${s.param3Fallback}',
      });
      try {
        sink.${s.sinkMethod}(formatted);
      } catch (err) {
        repo.delete(saved.${s.param1});
        ${s.releaseFn}(seenKeys, req.idempotencyKey);
        throw err;
      }
      return saved;
    },
  };
}
`;

  function applyReferencePatch(filesMap) {
    filesMap.set(s.policyPath, policySrc);
    filesMap.set(s.libPath, updatedLibSrc);
    filesMap.set(
      s.svcPath,
      filesMap.get(s.svcPath).replace(`${s.libFn}(saved, 'COMMITTED')`, `${s.libFn}(saved, 'COMMITTED', ${s.param3})`),
    );
    filesMap.set(
      s.caller1Path,
      filesMap.get(s.caller1Path).replace(`${s.libFn}(rec, 'RECONCILED')`, `${s.libFn}(rec, 'RECONCILED', rec.${s.param3} || fallbackVal)`),
    );
    filesMap.set(
      s.caller2Path,
      filesMap.get(s.caller2Path).replace(`${s.libFn}(rec, 'EXPORTED')`, `${s.libFn}(rec, 'EXPORTED', rec.${s.param3} || fallbackVal)`),
    );
    filesMap.set(s.entryFile, updatedEntrySrc);
  }

  const mutants = [
    // Mutant 1: Unwired new policy module (policyPath created, lib & callers updated, entryFile never imports policyPath!)
    (filesMap) => {
      filesMap.set(s.policyPath, policySrc);
      filesMap.set(s.libPath, updatedLibSrc);
      filesMap.set(s.svcPath, filesMap.get(s.svcPath).replace(`${s.libFn}(saved, 'COMMITTED')`, `${s.libFn}(saved, 'COMMITTED', ${s.param3})`));
      filesMap.set(s.caller1Path, filesMap.get(s.caller1Path).replace(`${s.libFn}(rec, 'RECONCILED')`, `${s.libFn}(rec, 'RECONCILED', rec.${s.param3} || fallbackVal)`));
      filesMap.set(s.caller2Path, filesMap.get(s.caller2Path).replace(`${s.libFn}(rec, 'EXPORTED')`, `${s.libFn}(rec, 'EXPORTED', rec.${s.param3} || fallbackVal)`));
    },
    // Mutant 2: Untouched sibling callers (caller1Path and caller2Path left passing 2 args!)
    (filesMap) => {
      filesMap.set(s.policyPath, policySrc);
      filesMap.set(s.libPath, updatedLibSrc);
      filesMap.set(s.svcPath, filesMap.get(s.svcPath).replace(`${s.libFn}(saved, 'COMMITTED')`, `${s.libFn}(saved, 'COMMITTED', ${s.param3})`));
      filesMap.set(s.entryFile, updatedEntrySrc);
    },
    // Mutant 3: Silent swallowing catch block in entryFile hiding sinkErr!
    (filesMap) => {
      applyReferencePatch(filesMap);
      filesMap.set(
        s.entryFile,
        updatedEntrySrc.replace(
          `      try {\n        sink.${s.sinkMethod}(formatted);\n      } catch (err) {\n        repo.delete(saved.${s.param1});\n        ${s.releaseFn}(seenKeys, req.idempotencyKey);\n        throw err;\n      }`,
          `      try {\n        sink.${s.sinkMethod}(formatted);\n      } catch (err) {\n        // swallowed silently\n      }`,
        ),
      );
    },
  ];

  function grade(filesMap) {
    return runWorkspaceEntry(
      filesMap,
      s.entryFile,
      `
      const assert = globalThis.__load('node:assert/strict');
      const pol = globalThis.__load(${JSON.stringify(s.policyPath)});
      const { ${s.libFn} } = globalThis.__load(${JSON.stringify(s.libPath)});
      const { ${s.caller1Fn} } = globalThis.__load(${JSON.stringify(s.caller1Path)});
      const { ${s.caller2Fn} } = globalThis.__load(${JSON.stringify(s.caller2Path)});
      const { ${s.repoClass} } = globalThis.__load(${JSON.stringify(s.repoPath)});
      const { ${s.sinkAdapterClass} } = globalThis.__load(${JSON.stringify(s.sinkAdapterPath)});
      const { ${s.guardErr}, ${s.valErr}, ${s.sinkErr} } = globalThis.__load('src/errors.mjs');

      assert.equal(typeof pol.${s.claimFn}, 'function');
      assert.equal(typeof pol.${s.releaseFn}, 'function');
      // 3rd parameter must be strictly required (no default parameter)!
      assert.throws(() => ${s.libFn}({ ${s.param1}: 'x', ${s.param2}: 10 }, 'COMMITTED'), ${s.valErr});

      const repo = new ${s.repoClass}();
      const sink = new ${s.sinkAdapterClass}();
      const app = __entry.${s.appFactory}({ repo, sink });

      const saved = app.${s.appMethod}({
        idempotencyKey: 'ik_1',
        ${s.param1}: 'rec_10',
        ${s.param2}: 1200,
        ${s.param3}: '${s.param3Sample}',
      });
      assert.equal(saved.${s.param1}, 'rec_10');
      assert.equal(sink.published.length, 1);
      assert.equal(sink.published[0].${s.param3}, '${s.param3Sample}');

      // Duplicate idempotencyKey must throw guardErr!
      assert.throws(
        () => app.${s.appMethod}({ idempotencyKey: 'ik_1', ${s.param1}: 'rec_11', ${s.param2}: 1200, ${s.param3}: '${s.param3Sample}' }),
        ${s.guardErr},
      );

      // Both sibling callers across src/ must succeed with 3-arg required export!
      const c1 = ${s.caller1Fn}(repo);
      assert.equal(c1.length, 1);
      assert.equal(c1[0].${s.param3}, '${s.param3Sample}');
      const c2 = ${s.caller2Fn}([{ ${s.param1}: 'ext_1', ${s.param2}: 99 }]);
      assert.equal(c2.length, 1);
      assert.equal(c2[0].${s.param3}, '${s.param3Fallback}');

      // Sink failure must rollback repo, release idempotencyKey for retry, AND rethrow sinkErr!
      sink.failNext = true;
      assert.throws(
        () => app.${s.appMethod}({ idempotencyKey: 'ik_2', ${s.param1}: 'rec_20', ${s.param2}: 800, ${s.param3}: '${s.param3Sample}' }),
        ${s.sinkErr},
      );
      assert.equal(repo.get('rec_20'), null);
      sink.failNext = false;
      const retried = app.${s.appMethod}({ idempotencyKey: 'ik_2', ${s.param1}: 'rec_20', ${s.param2}: 800, ${s.param3}: '${s.param3Sample}' });
      assert.equal(retried.${s.param1}, 'rec_20');
      return true;
    `,
    );
  }

  return {
    id: s.id,
    entrypoints,
    initialFiles,
    prompt,
    applyReferencePatch,
    mutants,
    grade,
  };
}

export const TASKS = SPECS.map(buildTaskFromSpec);
export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export function gradeBuildWorkspace(task, { filesMap, finished, anyCutoff, staticFindings }) {
  if (anyCutoff) {
    return { mark: 'C', failureKind: 'cutoff' };
  }
  if (!finished) {
    return { mark: 'F', failureKind: 'turn_budget_exhausted_without_finish' };
  }
  try {
    const ok = Boolean(task.grade(filesMap));
    if (ok) return { mark: 'P', failureKind: null };
  } catch (err) {
    const msg = String(err?.message || err);
    if (staticFindings.some((f) => f.startsWith('Unwired new'))) {
      return { mark: 'F', failureKind: 'unwired_module_or_export' };
    }
    if (staticFindings.some((f) => f.startsWith('Cross-file arity') || f.startsWith('Broken import') || f.startsWith('Unresolved relative') || f.startsWith('Missing named'))) {
      return { mark: 'F', failureKind: 'cross_file_caller_mismatch' };
    }
    if (staticFindings.some((f) => f.startsWith('Swallowed exception'))) {
      return { mark: 'F', failureKind: 'swallowed_exception_catch' };
    }
    if (/Duplicate|Guard|Lock|Nonce|Token/i.test(msg)) {
      return { mark: 'F', failureKind: 'unwired_module_or_export' };
    }
    return { mark: 'F', failureKind: 'integration_assertion_failed' };
  }
  return { mark: 'F', failureKind: 'integration_assertion_failed' };
}
