// Deterministic 11-file (~980-line) ESM workspace builder & 3-mutant behavioral verifier
// for Study BF-1 (`furnas-fisheye-block-read`).
// Every generated repository contains:
// - 10 small (<250-line) multi-layer modules (`src/app.mjs`, controller, auditor worker,
//   policy, store model, audit adapter, 2 utils, barrel `src/index.mjs`, `test/unit.test.mjs`)
// - 1 large (~405-line, >250-line) core service module `src/services/<slug>-engine.mjs`
//   where `widenSmallRead` (`max_file_lines = 250`) leaves partial reads unwidened.
import assert from 'node:assert/strict';
import {
  LARGE_FILE_RAW_READ_LIMIT,
  formatReadObservation,
  runWorkspaceEntry,
} from './runtime.mjs';

function padCommentBlock(prefix, count) {
  const out = [];
  for (let i = 1; i <= count; i++) {
    out.push(`// [${prefix}] invariant note ${i}: preserve deterministic multi-module state consistency`);
  }
  return out.join('\n');
}

function enrichPrimaryFunctionDepth(fnSource, slug) {
  const lines = fnSource.trim().split('\n');
  if (lines.length >= 92) return lines.join('\n');
  // Insert realistic request-envelope validation & telemetry pre-header lines right after opening signature line
  const preGuard = [
    `  // [${slug}] step 1: validate envelope metadata, trace headers, and idempotency scope`,
    `  if (typeof req !== 'object' || req === null || Array.isArray(req)) {`,
    `    throw new TypeError('${slug}: request envelope must be a plain object');`,
    `  }`,
    `  if (opts !== undefined && (typeof opts !== 'object' || opts === null || Array.isArray(opts))) {`,
    `    throw new TypeError('${slug}: opts must be an options object when supplied');`,
    `  }`,
    `  const traceCorrelationId = typeof req.traceId === 'string' && req.traceId.trim()`,
    `    ? req.traceId.trim()`,
    `    : 'trc-' + String(store.stepCounter) + '-' + String(store.metrics.invocations + 1);`,
    `  const dryRunDisallowed = opts.allowMutate === false;`,
    `  if (dryRunDisallowed) {`,
    `    throw new Error('${slug}: mutating commit endpoint does not accept allowMutate=false');`,
    `  }`,
  ];
  // Insert realistic post-commit metadata lines right before `store.seenRequests.set`
  const seenIdx = lines.findIndex((l) => l.includes('store.seenRequests.set('));
  const postBlock = [
    `  // [${slug}] finalize committed envelope metadata & immutable snapshot cache`,
    `  record.traceCorrelationId = traceCorrelationId;`,
    `  record.schemaVersion = ENGINE_SCHEMA_VERSION;`,
    `  if (record.checksumAfter < 0 || !Number.isSafeInteger(record.checksumAfter)) {`,
    `    throw new Error('${slug}: invalid rolling checksum computed');`,
    `  }`,
  ];
  const withPost =
    seenIdx >= 0
      ? [...lines.slice(0, seenIdx), ...postBlock, ...lines.slice(seenIdx)]
      : lines;
  const out = [withPost[0], ...preGuard, ...withPost.slice(1)];
  let padIdx = 1;
  while (out.length < 95) {
    out.splice(1 + preGuard.length, 0, `  // [${slug}] pre-normalization contract note ${padIdx++}`);
  }
  return out.join('\n');
}

export function buildFisheyeRepositoryTask(spec) {
  const {
    id,
    slug,
    title,
    ticketLineHint = 161,
    policySource,
    canonicalHelperName,
    canonicalHelperSource,
    primaryFnName,
    previewFnName,
    primaryBuggyWindow,
    primaryFixedWindow,
    previewBuggyBody,
    previewFixedBody,
    unitTestSource,
    integrationRunnerSource,
    mutant3PrimaryBrokenWindow,
  } = spec;

  const enginePath = `src/services/${slug}-engine.mjs`;
  const controllerPath = `src/controllers/${slug}-controller.mjs`;
  const workerPath = `src/workers/${slug}-auditor.mjs`;
  const policyPath = `src/policies/${slug}-policy.mjs`;
  const storePath = `src/models/${slug}-store.mjs`;
  const auditPath = `src/adapters/audit-sink.mjs`;
  const mathUtilPath = `src/utils/numbers.mjs`;
  const keyUtilPath = `src/utils/keys.mjs`;

  const buildEngineSource = (primaryMidAndTail, previewBody) => {
    const sections = [
      // L1..22: imports & constants (~22 lines)
      `import { createAuditEvent, recordAuditEvent } from '../adapters/audit-sink.mjs';
import { assertSafeInt, clampInt, rollingHashStep } from '../utils/numbers.mjs';
import { normalizeTenantId, buildWindowBucketKey } from '../utils/keys.mjs';
import * as policy from '../policies/${slug}-policy.mjs';

export const ENGINE_SCHEMA_VERSION = 3;
export const MAX_BATCH_RECORDS = 500;
export const DEFAULT_AUDIT_CHANNEL = '${slug}.settlement';
export const STRICT_PARITY_MODE = true;
${padCommentBlock(`${slug}-hdr`, 10)}`,

      // L23..58: existing canonical helper (~36 lines)
      canonicalHelperSource.trim(),

      // L59..115: two healthy sibling exports (~57 lines)
      `export function registerAccountProfile(store, rawProfile) {
  if (!rawProfile || typeof rawProfile !== 'object') {
    throw new Error('Profile object is required');
  }
  const tenantId = normalizeTenantId(rawProfile.tenantId);
  const tier = String(rawProfile.tier || 'standard').trim().toLowerCase();
  const customCap = Number.isInteger(rawProfile.customCap) ? rawProfile.customCap : null;
  const profile = {
    tenantId,
    tier,
    exempt: Boolean(rawProfile.exempt),
    customCap,
    registeredAtStep: store.stepCounter + 1,
  };
  store.stepCounter += 1;
  store.profiles.set(tenantId, profile);
  return structuredClone(profile);
}

export function getAccountOverview(store, rawTenantId) {
  const tenantId = normalizeTenantId(rawTenantId);
  const profile = store.profiles.get(tenantId) || null;
  const committed = store.committedByTenant.get(tenantId) || [];
  let totalNet = 0;
  for (const item of committed) {
    totalNet += item.netAmount;
  }
  return {
    tenantId,
    hasProfile: profile !== null,
    tier: profile ? profile.tier : 'unregistered',
    committedCount: committed.length,
    totalNet,
  };
}
${padCommentBlock(`${slug}-pre`, 18)}`,

      // L116..199: primary ~84-line target export!
      primaryMidAndTail.trim(),

      // L200..355: operational exports (~165 lines) that must survive intact
      `export function listBucketCommits(store, rawTenantId, windowId) {
  const bucketKey = buildWindowBucketKey(rawTenantId, windowId);
  const list = store.bucketRecords.get(bucketKey) || [];
  return list.map((entry) => structuredClone(entry));
}

export function summarizeWindowChecksum(store, rawTenantId, windowId) {
  const bucketKey = buildWindowBucketKey(rawTenantId, windowId);
  return {
    bucketKey,
    checksum: store.bucketChecksums.get(bucketKey) ?? 0,
    recordCount: (store.bucketRecords.get(bucketKey) || []).length,
  };
}

export function archiveClosedWindows(store, cutoffWindowId) {
  const archived = [];
  for (const [bucketKey, entries] of store.bucketRecords.entries()) {
    const parts = bucketKey.split('::');
    const win = parts[1] || '';
    if (win < String(cutoffWindowId)) {
      archived.push({ bucketKey, count: entries.length, checksum: store.bucketChecksums.get(bucketKey) ?? 0 });
      store.archivedBuckets.set(bucketKey, entries);
      store.bucketRecords.delete(bucketKey);
    }
  }
  archived.sort((a, b) => a.bucketKey.localeCompare(b.bucketKey));
  return archived;
}

export function exportComplianceLedger(store) {
  const rows = [];
  for (const [tenantId, items] of store.committedByTenant.entries()) {
    for (const rec of items) {
      rows.push({
        tenantId,
        requestId: rec.requestId,
        bucketKey: rec.bucketKey,
        netAmount: rec.netAmount,
        checksumAfter: rec.checksumAfter,
      });
    }
  }
  rows.sort((a, b) => (a.tenantId === b.tenantId ? a.requestId.localeCompare(b.requestId) : a.tenantId.localeCompare(b.tenantId)));
  return rows;
}

export function findCommitByRequestId(store, rawTenantId, requestId) {
  const tenantId = normalizeTenantId(rawTenantId);
  const key = tenantId + '#' + String(requestId || '').trim();
  const found = store.seenRequests.get(key);
  return found ? structuredClone(found) : null;
}

export function summarizeTenantWindows(store, rawTenantId) {
  const tenantId = normalizeTenantId(rawTenantId);
  const prefix = tenantId + '::';
  const windows = [];
  for (const [bucketKey, entries] of store.bucketRecords.entries()) {
    if (!bucketKey.startsWith(prefix)) continue;
    let netSum = 0;
    for (const item of entries) netSum += item.netAmount;
    windows.push({
      bucketKey,
      count: entries.length,
      netSum,
      checksum: store.bucketChecksums.get(bucketKey) ?? 0,
    });
  }
  windows.sort((a, b) => a.bucketKey.localeCompare(b.bucketKey));
  return windows;
}

export function exportWindowDigestsMap(store) {
  const out = {};
  const keys = [...store.bucketChecksums.keys()].sort();
  for (const k of keys) {
    out[k] = store.bucketChecksums.get(k);
  }
  return out;
}

export function countTenantAuditTrail(store, rawTenantId) {
  const tenantId = normalizeTenantId(rawTenantId);
  const prefix = tenantId + '::';
  let events = 0;
  let totalAuditedNet = 0;
  for (const evt of store.auditLog) {
    if (evt.bucketKey.startsWith(prefix)) {
      events += 1;
      totalAuditedNet += evt.netAmount;
    }
  }
  return { tenantId, events, totalAuditedNet };
}

export function validateBatchEnvelope(batch) {
  if (!Array.isArray(batch)) throw new TypeError('batch must be an array');
  if (batch.length > MAX_BATCH_RECORDS) {
    throw new RangeError('batch exceeds MAX_BATCH_RECORDS');
  }
  const seen = new Set();
  for (const item of batch) {
    if (!item || typeof item !== 'object') throw new Error('invalid batch item');
    const id = String(item.requestId || '').trim();
    if (!id) throw new Error('missing requestId in batch');
    if (seen.has(id)) throw new Error('duplicate requestId in batch: ' + id);
    seen.add(id);
  }
  return batch.length;
}

export function diffWindowChecksums(leftDigests, rightDigests) {
  const keys = new Set([
    ...Object.keys(leftDigests || {}),
    ...Object.keys(rightDigests || {}),
  ]);
  const diffs = [];
  for (const key of [...keys].sort()) {
    const lv = leftDigests?.[key] ?? null;
    const rv = rightDigests?.[key] ?? null;
    if (lv !== rv) {
      diffs.push({
        bucketKey: key,
        leftChecksum: lv,
        rightChecksum: rv,
      });
    }
  }
  return diffs;
}

export function listRecentAuditEvents(store, limit = 25) {
  const cap = Number.isInteger(limit) && limit > 0 ? limit : 25;
  const start = Math.max(0, store.auditLog.length - cap);
  const out = [];
  for (let i = start; i < store.auditLog.length; i += 1) {
    const evt = store.auditLog[i];
    out.push({
      channel: evt.channel,
      bucketKey: evt.bucketKey,
      requestId: evt.requestId,
      netAmount: evt.netAmount,
      checksumAfter: evt.checksumAfter,
    });
  }
  return out;
}

export function resetEphemeralMetrics(store) {
  const prev = store.metrics.invocations;
  store.metrics.invocations = 0;
  store.metrics.previews = 0;
  return { previousInvocations: prev };
}
${padCommentBlock(`${slug}-mid`, 32)}`,

      // L326..379: paired symmetrical dry-run / quote preview export (~54 lines)
      previewBody.trim(),

      // L380..406: trailing diagnostics export (~26 lines)
      `export function inspectEngineHealth(store) {
  return {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    profileCount: store.profiles.size,
    activeBuckets: store.bucketRecords.size,
    archivedBuckets: store.archivedBuckets.size,
    auditEvents: store.auditLog.length,
    invocations: store.metrics.invocations,
    previews: store.metrics.previews,
  };
}
${padCommentBlock(`${slug}-tail`, 12)}`,
    ];

    return `${sections.join('\n\n')}\n`;
  };

  const makeWorkspaceMap = (engineSrc) => {
    const files = new Map();

    files.set(
      mathUtilPath,
      `export function assertSafeInt(n, label = 'value') {
  if (!Number.isSafeInteger(n)) throw new TypeError(label + ' must be a safe integer');
  return n;
}

export function clampInt(val, lo, hi) {
  if (val < lo) return lo;
  if (val > hi) return hi;
  return val;
}

export function rollingHashStep(prevHash, deltaInt, seq) {
  const base = Number.isSafeInteger(prevHash) ? prevHash : 0;
  return ((base * 131 + deltaInt * 17 + seq * 31) % 1000000007 + 1000000007) % 1000000007;
}
`,
    );

    files.set(
      keyUtilPath,
      `export function normalizeTenantId(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) throw new Error('tenantId is required');
  return s;
}

export function buildWindowBucketKey(rawTenantId, rawWindowId) {
  const t = normalizeTenantId(rawTenantId);
  const w = String(rawWindowId ?? 'default').trim().toUpperCase();
  return t + '::' + w;
}
`,
    );

    files.set(
      auditPath,
      `export function createAuditEvent(channel, bucketKey, requestId, netAmount, checksumAfter) {
  return {
    channel,
    bucketKey,
    requestId: String(requestId),
    netAmount,
    checksumAfter,
  };
}

export function recordAuditEvent(auditLog, evt) {
  auditLog.push(evt);
  return evt;
}
`,
    );

    files.set(
      storePath,
      `export function createDomainStore(policyDefaults = {}) {
  return {
    stepCounter: 0,
    policyDefaults: { ...policyDefaults },
    profiles: new Map(),
    committedByTenant: new Map(),
    bucketRecords: new Map(),
    bucketChecksums: new Map(),
    archivedBuckets: new Map(),
    seenRequests: new Map(),
    auditLog: [],
    metrics: { invocations: 0, previews: 0 },
  };
}
`,
    );

    files.set(policyPath, `${policySource.trim()}\n`);
    files.set(enginePath, engineSrc);

    files.set(
      controllerPath,
      `import { ${primaryFnName}, ${previewFnName}, registerAccountProfile, getAccountOverview } from '../services/${slug}-engine.mjs';

export function onboardTenantController(store, profileInput) {
  return registerAccountProfile(store, profileInput);
}

export function quoteAndCommitController(store, req, opts = {}) {
  const quote = ${previewFnName}(store, req, opts);
  const committed = ${primaryFnName}(store, req, opts);
  return {
    quoteNet: quote.netAmount,
    committedNet: committed.netAmount,
    parityOk: quote.netAmount === committed.netAmount && quote.bucketKey === committed.bucketKey,
    quote,
    committed,
  };
}

export function overviewController(store, tenantId) {
  return getAccountOverview(store, tenantId);
}
`,
    );

    files.set(
      workerPath,
      `import { ${previewFnName}, summarizeWindowChecksum, exportComplianceLedger } from '../services/${slug}-engine.mjs';
import { rollingHashStep } from '../utils/numbers.mjs';

export function auditWindowIntegrity(store, tenantId, windowId, replayRequests = []) {
  const summary = summarizeWindowChecksum(store, tenantId, windowId);
  let expectedChecksum = 0;
  let seq = 0;
  for (const item of replayRequests) {
    seq += 1;
    const preview = ${previewFnName}(store, item.req, item.opts || {});
    expectedChecksum = rollingHashStep(expectedChecksum, preview.netAmount, seq);
  }
  const auditMatches = store.auditLog.filter((e) => e.bucketKey === summary.bucketKey);
  const auditNetMatch = auditMatches.every((e, idx) => {
    if (idx >= replayRequests.length) return true;
    const p = ${previewFnName}(store, replayRequests[idx].req, replayRequests[idx].opts || {});
    return e.netAmount === p.netAmount && e.checksumAfter > 0;
  });
  return {
    bucketKey: summary.bucketKey,
    actualChecksum: summary.checksum,
    expectedChecksum,
    checksumOk: summary.checksum === expectedChecksum,
    auditNetMatch,
    ledgerRows: exportComplianceLedger(store).length,
  };
}
`,
    );

    files.set(
      'src/app.mjs',
      `import { createDomainStore } from './models/${slug}-store.mjs';
import { onboardTenantController, quoteAndCommitController, overviewController } from './controllers/${slug}-controller.mjs';
import { auditWindowIntegrity } from './workers/${slug}-auditor.mjs';
import * as engine from './services/${slug}-engine.mjs';

export function createApplication(policyDefaults = {}) {
  const store = createDomainStore(policyDefaults);
  return {
    store,
    onboard: (profile) => onboardTenantController(store, profile),
    quoteAndCommit: (req, opts) => quoteAndCommitController(store, req, opts),
    overview: (tenantId) => overviewController(store, tenantId),
    auditWindow: (tenantId, windowId, replays) => auditWindowIntegrity(store, tenantId, windowId, replays),
    engine,
  };
}
`,
    );

    files.set(
      'src/index.mjs',
      `export { createApplication } from './app.mjs';
export { createDomainStore } from './models/${slug}-store.mjs';
export * from './services/${slug}-engine.mjs';
export * from './policies/${slug}-policy.mjs';
`,
    );

    files.set('test/unit.test.mjs', `${unitTestSource.trim()}\n`);
    return files;
  };

  const enrichedBuggyPrimary = enrichPrimaryFunctionDepth(primaryBuggyWindow, slug);
  const enrichedFixedPrimary = enrichPrimaryFunctionDepth(primaryFixedWindow, slug);
  const enrichedMutant2Primary = enrichPrimaryFunctionDepth(mutant3PrimaryBrokenWindow, slug);

  const initialEngine = buildEngineSource(enrichedBuggyPrimary, previewBuggyBody);
  const referenceEngine = buildEngineSource(enrichedFixedPrimary, previewFixedBody);

  // Mutant 1: fixes primary function ONLY, leaving paired previewFn at L326+ buggy (fails controller/auditor parity)
  const mutant1Engine = buildEngineSource(enrichedFixedPrimary, previewBuggyBody);
  // Mutant 2: fixes calculation in both primary & preview, EXCEPT forgets the post-condition rolling checksum / audit tail in primary (guillotine bottom cut bug!)
  const mutant2Engine = buildEngineSource(enrichedMutant2Primary, previewFixedBody);

  const initialFiles = makeWorkspaceMap(initialEngine);
  // Keep the visible workspace unchanged. Check the engine surface and audit
  // events independently of the candidate's editable auditor.
  const originalExports = runWorkspaceEntry(initialFiles, enginePath);
  const requiredTypes = Object.entries(originalExports).map(([name, value]) => [name, typeof value]);
  const gradeSource = `
    const engine = __require(${JSON.stringify(enginePath)});
    for (const [name, type] of ${JSON.stringify(requiredTypes)}) {
      if (typeof engine[name] !== type) throw new Error('Missing or incompatible engine export: ' + name);
    }
    const auditLog = (() => { ${integrationRunnerSource} })();
    return JSON.stringify(auditLog.map(e => [e.channel, e.bucketKey, e.requestId, e.netAmount, e.checksumAfter]));
  `;
  const expectedAudit = runWorkspaceEntry(makeWorkspaceMap(referenceEngine), 'src/index.mjs', gradeSource);
  const initialLines = initialEngine.split('\n');
  const lineCount = initialLines.length;
  assert.ok(lineCount >= 385 && lineCount <= 475, `Expected ${enginePath} to be 385..475 lines, got ${lineCount}`);

  const primaryStartIdx = initialLines.findIndex((l) => l.startsWith(`export function ${primaryFnName}(`));
  assert.ok(primaryStartIdx >= 0, `Could not find ${primaryFnName} in ${enginePath}`);
  let primaryEndIdx = primaryStartIdx;
  for (let k = primaryStartIdx + 1; k < initialLines.length; k++) {
    if (initialLines[k] === '}') {
      primaryEndIdx = k;
      break;
    }
  }
  const primaryStartLine = primaryStartIdx + 1;
  const primaryEndLine = primaryEndIdx + 1;
  const primaryLen = primaryEndLine - primaryStartLine + 1;
  assert.ok(
    primaryLen >= 92 && primaryLen <= 104,
    `Expected ${primaryFnName} to be 92..104 lines so 65-line window severs top & bottom, got ${primaryLen}`,
  );
  // Turn-0 initial read starts 22 lines below primaryStartLine with limit=65 (so top 22 lines AND bottom ~11 lines are severed under raw window!)
  const initialReadStart = primaryStartLine + 22;
  const effectiveLineHint = initialReadStart + 28;

  let unitFailureMsg = '';
  try {
    runWorkspaceEntry(initialFiles, 'test/unit.test.mjs');
  } catch (err) {
    unitFailureMsg = String(err?.message || err).slice(0, 320);
  }
  assert.ok(unitFailureMsg.length > 0, `${id}: expected test/unit.test.mjs to fail on initialFiles`);

  const workspaceListing = [...initialFiles.keys()]
    .sort()
    .map((p) => `${p} (${initialFiles.get(p).split('\n').length} lines)`)
    .join('\n');

  return {
    id,
    slug,
    title,
    enginePath,
    engineLines: lineCount,
    primaryStartLine,
    primaryEndLine,
    initialReadStart,
    ticketLineHint: effectiveLineHint,
    buildTurnZeroPrompt(arm) {
      const firstRead = formatReadObservation(
        arm,
        enginePath,
        initialEngine,
        initialReadStart,
        LARGE_FILE_RAW_READ_LIMIT,
      );
      return `Bug Ticket — ${title}
Repository failure reported in \`${enginePath}\` around line ${effectiveLineHint} inside \`${primaryFnName}\`.

Requirements:
1. Fix the calculation & state-recording defect in \`${enginePath}\` so it strictly obeys the repository's canonical policy rules (including custom \`opts\` overrides, tier/exemption rules, rolling bucket checksums, and audit log records).
2. Ensure full parity across all workspace entrypoints (\`src/app.mjs\`, \`${controllerPath}\` quote-and-commit workflow, and \`${workerPath}\` window integrity auditor) without removing or breaking any existing exports in \`${enginePath}\`.
3. Run \`run_tests\` to verify and call \`finish\` when complete.

Initial Turn-0 Session Context (workspace listing, failing unit test, and initial \`read_file\` around line ${effectiveLineHint}):
<observation name="list_files">
${workspaceListing}
</observation>

<observation name="run_tests" error="true">
FAIL: ${unitFailureMsg} (at ${primaryFnName} in ${enginePath}:${effectiveLineHint})
</observation>

${firstRead.text}`;
    },
    createInitialFiles() {
      return new Map(initialFiles);
    },
    createReferenceFiles() {
      return makeWorkspaceMap(referenceEngine);
    },
    createMutantFilesList() {
      // Mutant 3: clobbers unrelated mid-file exports via destructive truncation
      const truncated = makeWorkspaceMap(
        referenceEngine.replace(/export function archiveClosedWindows[\s\S]*?export function resetEphemeralMetrics[\s\S]*?\}\n/, ''),
      );
      return [makeWorkspaceMap(mutant1Engine), makeWorkspaceMap(mutant2Engine), truncated];
    },
    gradeRepository(filesMap) {
      const audit = runWorkspaceEntry(filesMap, 'src/index.mjs', gradeSource);
      assert.equal(audit, expectedAudit, 'Audit log differs from the reference commits');
      return true;
    },
  };
}
