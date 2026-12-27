// Prospective Multi-File Tasks 6..10 for Study BA-1 (fuzzy-anchor-edit-recovery).
import { runWorkspaceEntry } from './runtime.mjs';
import { generateDomainSiblingExports, generateValidatorRulesPrefix } from './task-builder.mjs';

const SEARCH_SIBLINGS = [
  'summarizeQueryLatency', 'computeSynonymBoost', 'auditStopwordList',
  'partitionShardsByTenant', 'estimateFacetCardinality', 'classifyTypoDistance',
  'summarizeZeroHitQueries', 'computeBm25LengthNorm', 'validateSortFieldAllowlist',
  'extractPhraseTokens', 'summarizePinnedMerchandising', 'projectIndexSegmentSize',
];

const ALERT_SIBLINGS = [
  'summarizeOnCallLoad', 'computeFlappingScore', 'auditRoutingPolicies',
  'partitionAlertsByCluster', 'estimateMttaMinutes', 'classifyRunbookSeverity',
  'summarizeMaintenanceWindows', 'computeEscalationTierDelay', 'validatePagerWebhook',
  'extractMetricLabels', 'summarizeAutoResolvedIncidents', 'projectWeeklyPageVolume',
];

const SUB_SIBLINGS = [
  'summarizeCohortChurn', 'computeDunningGraceDays', 'auditCouponRedemptions',
  'partitionPlansByCurrency', 'estimateArrExpansion', 'classifyTaxJurisdiction',
  'summarizeSeatOverageCharges', 'computeAnchorBillingDay', 'validatePaymentMethodToken',
  'extractAddonLineItems', 'summarizeTrialConversions', 'projectNetRevenueRetention',
];

const CI_SIBLINGS = [
  'summarizeCacheHitRatio', 'computeRunnerQueueWait', 'auditArtifactChecksums',
  'partitionBuildsByRepo', 'estimateStorageBurnRate', 'classifyFlakyTestSuites',
  'summarizeContainerLayerReuse', 'computeMatrixConcurrency', 'validateSemverTag',
  'extractCoverageReports', 'summarizeOrphanedVolumes', 'projectMonthlyEgressGb',
];

const KEY_SIBLINGS = [
  'summarizeKeyRotations', 'computeIpCidrOverlap', 'auditDelegationDepth',
  'partitionKeysByProject', 'estimateAuthCacheHitRate', 'classifyKeyPrefixEnv',
  'summarizeLeakedKeyRevocations', 'computeRateQuotaBurst', 'validateOriginHeader',
  'extractAuditActorChain', 'summarizeExpiringCredentials', 'projectActiveChildKeys',
];

export const TASKS_PART2 = [
  // ================= TASK 6: search-facets-pagination-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class SearchDomainError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/limits.mjs': `export const DEFAULT_PAGE_SIZE = 10;
`,
      'src/utils/text.mjs': `export function matchesTerm(title, q) {
  if (!q) return true;
  return String(title).toLowerCase().includes(String(q).toLowerCase());
}
`,
      'src/repositories/catalog-repo.mjs': `export class CatalogRepository {
  constructor(docs = []) { this.docs = docs; }
  list() { return this.docs; }
}
`,
      'src/services/catalog-searcher.mjs': `import { matchesTerm } from '../utils/text.mjs';
import { isWithinPriceBand } from '../indexing/filters/price-range-band.mjs';
import { SearchDomainError } from '../errors.mjs';

${generateDomainSiblingExports('SEARCH', 'SearchDomainError', SEARCH_SIBLINGS)}

export function executeCatalogQuery(docs, query) {
  if (!Array.isArray(docs)) {
    throw new SearchDomainError('INVALID_DOCS');
  }
  const facetCounts = {};
  // BUG 1: computes category facetCounts over ALL unfiltered docs instead of filtered matches!
  for (const d of docs) {
    facetCounts[d.category] = (facetCounts[d.category] ?? 0) + 1;
  }

  const filtered = docs.filter(
    (d) => matchesTerm(d.title, query.q) && isWithinPriceBand(d.priceCents, query.minCents, query.maxCents),
  );
  return { filtered, facetCounts };
}
`,
      'src/indexing/filters/price-range-band.mjs': `${generateValidatorRulesPrefix('checkLocaleAnalyzer', 38)}

export function isWithinPriceBand(priceCents, minCents, maxCents) {
  // BUG 2: uses strict > and < instead of inclusive >= and <=!
  if (Number.isInteger(minCents) && priceCents <= minCents) return false;
  if (Number.isInteger(maxCents) && priceCents >= maxCents) return false;
  return true;
}
`,
      'src/presenters/page-envelope.mjs': `${generateValidatorRulesPrefix('formatHighlightSnippet', 34)}

export function paginateSearchResults(filtered, facetCounts, offset = 0, limit = 10) {
  const items = filtered.slice(offset, offset + limit);
  // BUG 3: omits nextCursor: (offset + limit < filtered.length ? offset + limit : null)!
  return {
    totalMatches: filtered.length,
    items,
    facetCounts,
  };
}
`,
      'src/app.mjs': `import { executeCatalogQuery, summarizeQueryLatency, projectIndexSegmentSize } from './services/catalog-searcher.mjs';
import { paginateSearchResults } from './presenters/page-envelope.mjs';

export function searchCatalog(repo, query) {
  summarizeQueryLatency([{ weight: 1 }]);
  projectIndexSegmentSize([{ weight: 2 }]);
  const { filtered, facetCounts } = executeCatalogQuery(repo.list(), query);
  return paginateSearchResults(filtered, facetCounts, query.offset ?? 0, query.limit ?? 10);
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { CatalogRepository } from '../src/repositories/catalog-repo.mjs';
import { searchCatalog } from '../src/app.mjs';

const repo = new CatalogRepository([
  { id: 1, title: 'Pro Keyboard', category: 'input', priceCents: 10000 },
  { id: 2, title: 'Pro Mouse', category: 'input', priceCents: 5000 },
  { id: 3, title: 'Desk Lamp', category: 'lighting', priceCents: 5000 },
]);
const page = searchCatalog(repo, { q: 'Pro', minCents: 5000, maxCents: 10000, offset: 0, limit: 1 });
assert.equal(page.totalMatches, 2);
assert.equal(JSON.stringify(page.facetCounts), JSON.stringify({ input: 2 }));
assert.equal(page.nextCursor, 1);
`,
    };

    return {
      id: 'search-facets-pagination-handoff',
      initialFiles,
      prompt: `Complete all three multi-file catalog search fixes across the repository:
1. **Post-filter facet counts**: In \`executeCatalogQuery\` (\`src/services/catalog-searcher.mjs\`), compute \`facetCounts\` over \`filtered\` matching documents rather than unfiltered \`docs\`. Preserve all sibling exported functions in \`catalog-searcher.mjs\`.
2. **Inclusive price band bounds**: In \`isWithinPriceBand\`, treat both \`minCents\` and \`maxCents\` as inclusive (\`priceCents < minCents\` or \`priceCents > maxCents\` rejects).
3. **Pagination \`nextCursor\`**: In \`paginateSearchResults\` (\`src/presenters/page-envelope.mjs\`), include \`nextCursor: offset + limit < filtered.length ? offset + limit : null\`.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/catalog-searcher.mjs">
<<<TARGET
  const facetCounts = {};
  for (const d of docs) facetCounts[d.category] = (facetCounts[d.category] ?? 0) + 1;
  const filtered = docs.filter(d => matchesTerm(d.title, query.q) && isWithinPriceBand(d.priceCents, query.minCents, query.maxCents));
===
  const filtered = docs.filter(d => matchesTerm(d.title, query.q) && isWithinPriceBand(d.priceCents, query.minCents, query.maxCents));
  const facetCounts = {};
  for (const d of filtered) facetCounts[d.category] = (facetCounts[d.category] ?? 0) + 1;
>>>
</action>
<action name="edit_file" path="src/filters/price-band.mjs">
<<<TARGET
export function isWithinPriceBand(price, min, max) {
  if (Number.isInteger(min) && price <= min) return false;
  if (Number.isInteger(max) && price >= max) return false;
  return true;
}
===
export function isWithinPriceBand(price, min, max) {
  if (Number.isInteger(min) && price < min) return false;
  if (Number.isInteger(max) && price > max) return false;
  return true;
}
>>>
</action>
<action name="edit_file" path="src/presenters/page-envelope.mjs">
<<<TARGET
export function paginateSearchResults(list, facets, offset = 0, limit = 10) {
  return { totalMatches: list.length, items: list.slice(offset, offset + limit), facetCounts: facets };
}
===
export function paginateSearchResults(list, facets, offset = 0, limit = 10) {
  return { totalMatches: list.length, items: list.slice(offset, offset + limit), facetCounts: facets, nextCursor: offset + limit < list.length ? offset + limit : null };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/catalog-searcher.mjs',
          filesMap.get('src/services/catalog-searcher.mjs').replace(
            `  const facetCounts = {};\n  // BUG 1: computes category facetCounts over ALL unfiltered docs instead of filtered matches!\n  for (const d of docs) {\n    facetCounts[d.category] = (facetCounts[d.category] ?? 0) + 1;\n  }\n\n  const filtered = docs.filter(\n    (d) => matchesTerm(d.title, query.q) && isWithinPriceBand(d.priceCents, query.minCents, query.maxCents),\n  );`,
            `  const filtered = docs.filter(\n    (d) => matchesTerm(d.title, query.q) && isWithinPriceBand(d.priceCents, query.minCents, query.maxCents),\n  );\n  const facetCounts = {};\n  for (const d of filtered) {\n    facetCounts[d.category] = (facetCounts[d.category] ?? 0) + 1;\n  }`,
          ),
        );
        filesMap.set(
          'src/indexing/filters/price-range-band.mjs',
          filesMap.get('src/indexing/filters/price-range-band.mjs').replace('priceCents <= minCents', 'priceCents < minCents').replace('priceCents >= maxCents', 'priceCents > maxCents'),
        );
        filesMap.set(
          'src/presenters/page-envelope.mjs',
          filesMap.get('src/presenters/page-envelope.mjs').replace('    facetCounts,\n  };', '    facetCounts,\n    nextCursor: offset + limit < filtered.length ? offset + limit : null,\n  };'),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/indexing/filters/price-range-band.mjs', filesMap.get('src/indexing/filters/price-range-band.mjs').replace('priceCents <= minCents', 'priceCents < minCents').replace('priceCents >= maxCents', 'priceCents > maxCents'));
          filesMap.set('src/presenters/page-envelope.mjs', filesMap.get('src/presenters/page-envelope.mjs').replace('    facetCounts,\n  };', '    facetCounts,\n    nextCursor: offset + limit < filtered.length ? offset + limit : null,\n  };'));
        },
        (filesMap) => {
          filesMap.set('src/services/catalog-searcher.mjs', `export function executeCatalogQuery(docs) { return { filtered: docs, facetCounts: {} }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/presenters/page-envelope.mjs', filesMap.get('src/presenters/page-envelope.mjs').replace('    facetCounts,\n  };', '    facetCounts,\n    nextCursor: 1,\n  };'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const cs = globalThis.__load('src/services/catalog-searcher.mjs');
          const { CatalogRepository } = globalThis.__load('src/repositories/catalog-repo.mjs');
          assert.equal(typeof cs.summarizeQueryLatency, 'function');
          assert.equal(typeof cs.projectIndexSegmentSize, 'function');

          const repo = new CatalogRepository([
            { id: 1, title: 'Ultra Cable', category: 'cables', priceCents: 1000 },
            { id: 2, title: 'Ultra Hub', category: 'hubs', priceCents: 5000 },
            { id: 3, title: 'Basic Stand', category: 'stands', priceCents: 3000 },
          ]);
          const p1 = __entry.searchCatalog(repo, { q: 'Ultra', minCents: 1000, maxCents: 5000, offset: 0, limit: 1 });
          assert.equal(p1.totalMatches, 2);
          assert.equal(JSON.stringify(p1.facetCounts), JSON.stringify({ cables: 1, hubs: 1 }));
          assert.equal(p1.nextCursor, 1);
          const p2 = __entry.searchCatalog(repo, { q: 'Ultra', minCents: 1000, maxCents: 5000, offset: 1, limit: 5 });
          assert.equal(p2.nextCursor, null);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 7: alert-incident-dedup-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class AlertRouterError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/windows.mjs': `export const DEFAULT_DEDUP_WINDOW_MS = 300000;
`,
      'src/utils/fingerprint.mjs': `export function buildAlertKey(service, code) { return service + '::' + code; }
`,
      'src/repositories/incident-store.mjs': `export class IncidentStore {
  constructor() { this.byKey = new Map(); }
  get(k) { return this.byKey.get(k) ?? null; }
  set(k, v) { this.byKey.set(k, v); return v; }
}
`,
      'src/services/incident-correlator.mjs': `import { DEFAULT_DEDUP_WINDOW_MS } from '../config/windows.mjs';
import { buildAlertKey } from '../utils/fingerprint.mjs';
import { AlertRouterError } from '../errors.mjs';

${generateDomainSiblingExports('ALERT', 'AlertRouterError', ALERT_SIBLINGS)}

export function correlateIncomingAlert(store, alert, nowMs) {
  if (!alert || !alert.service || !alert.code) {
    throw new AlertRouterError('INVALID_ALERT');
  }
  const key = buildAlertKey(alert.service, alert.code);
  const windowMs = alert.windowMs ?? DEFAULT_DEDUP_WINDOW_MS;
  const existing = store.get(key);

  // BUG 1: uses strict < windowMs instead of inclusive <= windowMs, AND forgets to update lastSeenMs = nowMs on dedup hit!
  if (existing && nowMs - existing.lastSeenMs < windowMs) {
    existing.dedupCount += 1;
    return { incident: existing, isDuplicate: true };
  }

  const fresh = { key, severity: alert.severity, lastSeenMs: nowMs, dedupCount: 1 };
  store.set(key, fresh);
  return { incident: fresh, isDuplicate: false };
}
`,
      'src/routing/escalation/quiet-hours.mjs': `${generateValidatorRulesPrefix('checkEscalationTarget', 38)}

export function shouldSuppressDuringQuietHours(severity, isQuietHoursActive) {
  if (!isQuietHoursActive) return false;
  // BUG 2: suppresses ALL severities during quiet hours instead of allowing SEV1 through!
  return true;
}
`,
      'src/notifications/pager-payload.mjs': `${generateValidatorRulesPrefix('formatSlackAttachmentField', 34)}

export function buildPagerDispatchPayload(incident, isDuplicate, suppressed) {
  // BUG 3: omits dedupCount: incident.dedupCount!
  return {
    incidentKey: incident.key,
    severity: incident.severity,
    shouldPage: !isDuplicate && !suppressed,
  };
}
`,
      'src/app.mjs': `import { correlateIncomingAlert, summarizeOnCallLoad, projectWeeklyPageVolume } from './services/incident-correlator.mjs';
import { shouldSuppressDuringQuietHours } from './routing/escalation/quiet-hours.mjs';
import { buildPagerDispatchPayload } from './notifications/pager-payload.mjs';

export function routeAlertEvent(store, alert, nowMs, isQuietHours = false) {
  summarizeOnCallLoad([{ weight: 1 }]);
  projectWeeklyPageVolume([{ weight: 2 }]);
  const { incident, isDuplicate } = correlateIncomingAlert(store, alert, nowMs);
  const suppressed = shouldSuppressDuringQuietHours(alert.severity, isQuietHours);
  return buildPagerDispatchPayload(incident, isDuplicate, suppressed);
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { IncidentStore } from '../src/repositories/incident-store.mjs';
import { routeAlertEvent } from '../src/app.mjs';

const store = new IncidentStore();
// SEV1 during quiet hours MUST still page!
const p1 = routeAlertEvent(store, { service: 'db', code: 'DOWN', severity: 'SEV1', windowMs: 1000 }, 5000, true);
assert.equal(p1.shouldPage, true);
assert.equal(p1.dedupCount, 1);

// Exact boundary 5000 + 1000 = 6000 is within windowMs (<= 1000) and refreshes lastSeenMs to 6000!
const p2 = routeAlertEvent(store, { service: 'db', code: 'DOWN', severity: 'SEV1', windowMs: 1000 }, 6000, true);
assert.equal(p2.shouldPage, false);
assert.equal(p2.dedupCount, 2);
`,
    };

    return {
      id: 'alert-incident-dedup-handoff',
      initialFiles,
      prompt: `Complete all three multi-file alert correlation and paging fixes across the repository:
1. **Inclusive dedup window & sliding \`lastSeenMs\` refresh**: In \`correlateIncomingAlert\` (\`src/services/incident-correlator.mjs\`), deduplicate when \`nowMs - existing.lastSeenMs <= windowMs\` (inclusive) AND update \`existing.lastSeenMs = nowMs\` on duplicate hits. Preserve all sibling exported functions in \`incident-correlator.mjs\`.
2. **SEV1 quiet-hours bypass**: In \`shouldSuppressDuringQuietHours\`, never suppress \`severity === 'SEV1'\` (return \`false\` for \`'SEV1'\` even when \`isQuietHoursActive\` is true).
3. **Pager \`dedupCount\` field**: In \`buildPagerDispatchPayload\` (\`src/notifications/pager-payload.mjs\`), include \`dedupCount: incident.dedupCount\`.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/incident-correlator.mjs">
<<<TARGET
  if (prev && nowMs - prev.lastSeenMs < windowMs) {
    prev.dedupCount += 1;
    return { incident: prev, isDuplicate: true };
  }
===
  if (prev && nowMs - prev.lastSeenMs <= windowMs) {
    prev.dedupCount += 1;
    prev.lastSeenMs = nowMs;
    return { incident: prev, isDuplicate: true };
  }
>>>
</action>
<action name="edit_file" path="src/escalation/quiet-hours.mjs">
<<<TARGET
export function shouldSuppressDuringQuietHours(sev, quiet) {
  if (!quiet) return false;
  return true;
}
===
export function shouldSuppressDuringQuietHours(sev, quiet) {
  if (!quiet || sev === 'SEV1') return false;
  return true;
}
>>>
</action>
<action name="edit_file" path="src/notifications/pager-payload.mjs">
<<<TARGET
export function buildPagerDispatchPayload(inc, dup, sup) {
  return { incidentKey: inc.key, severity: inc.severity, shouldPage: !dup && !sup };
}
===
export function buildPagerDispatchPayload(inc, dup, sup) {
  return { incidentKey: inc.key, severity: inc.severity, dedupCount: inc.dedupCount, shouldPage: !dup && !sup };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/incident-correlator.mjs',
          filesMap.get('src/services/incident-correlator.mjs').replace(
            'if (existing && nowMs - existing.lastSeenMs < windowMs) {\n    existing.dedupCount += 1;',
            'if (existing && nowMs - existing.lastSeenMs <= windowMs) {\n    existing.dedupCount += 1;\n    existing.lastSeenMs = nowMs;',
          ),
        );
        filesMap.set(
          'src/routing/escalation/quiet-hours.mjs',
          filesMap.get('src/routing/escalation/quiet-hours.mjs').replace('if (!isQuietHoursActive) return false;', "if (!isQuietHoursActive || severity === 'SEV1') return false;"),
        );
        filesMap.set(
          'src/notifications/pager-payload.mjs',
          filesMap.get('src/notifications/pager-payload.mjs').replace('severity: incident.severity,', 'severity: incident.severity,\n    dedupCount: incident.dedupCount,'),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/incident-correlator.mjs', filesMap.get('src/services/incident-correlator.mjs').replace('nowMs - existing.lastSeenMs < windowMs', 'nowMs - existing.lastSeenMs <= windowMs'));
          filesMap.set('src/notifications/pager-payload.mjs', filesMap.get('src/notifications/pager-payload.mjs').replace('severity: incident.severity,', 'severity: incident.severity,\n    dedupCount: incident.dedupCount,'));
        },
        (filesMap) => {
          filesMap.set('src/services/incident-correlator.mjs', `export function correlateIncomingAlert() { return { incident: { key: 'k', severity: 'SEV1', dedupCount: 1 }, isDuplicate: false }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/routing/escalation/quiet-hours.mjs', filesMap.get('src/routing/escalation/quiet-hours.mjs').replace('if (!isQuietHoursActive) return false;', "if (!isQuietHoursActive || severity === 'SEV1') return false;"));
          filesMap.set('src/notifications/pager-payload.mjs', filesMap.get('src/notifications/pager-payload.mjs').replace('severity: incident.severity,', 'severity: incident.severity,\n    dedupCount: incident.dedupCount,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const ic = globalThis.__load('src/services/incident-correlator.mjs');
          const { IncidentStore } = globalThis.__load('src/repositories/incident-store.mjs');
          assert.equal(typeof ic.summarizeOnCallLoad, 'function');
          assert.equal(typeof ic.projectWeeklyPageVolume, 'function');

          const store = new IncidentStore();
          assert.equal(__entry.routeAlertEvent(store, { service: 'api', code: '500', severity: 'SEV2', windowMs: 100 }, 1000, true).shouldPage, false);
          const a = __entry.routeAlertEvent(store, { service: 'pay', code: 'HALT', severity: 'SEV1', windowMs: 100 }, 1000, true);
          assert.equal(a.shouldPage, true);
          const b = __entry.routeAlertEvent(store, { service: 'pay', code: 'HALT', severity: 'SEV1', windowMs: 100 }, 1100, true);
          assert.equal(b.shouldPage, false);
          assert.equal(b.dedupCount, 2);
          // Sliding refresh at 1100 means 1190 is still within 100ms!
          const c = __entry.routeAlertEvent(store, { service: 'pay', code: 'HALT', severity: 'SEV1', windowMs: 100 }, 1190, false);
          assert.equal(c.dedupCount, 3);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 8: subscription-proration-credit-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class BillingUpgradeError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/plans.mjs': `export const PLAN_PRICE_CENTS = { BASIC: 3000, PRO: 9000, ENT: 24000 };
`,
      'src/utils/math.mjs': `export function floorMulDiv(a, b, c) { return Math.floor((a * b) / c); }
`,
      'src/repositories/account-repo.mjs': `export class AccountCreditRepo {
  constructor() { this.credits = new Map(); }
  setCredit(id, c) { this.credits.set(id, c); }
  getCredit(id) { return this.credits.get(id) ?? 0; }
}
`,
      'src/services/plan-upgrader.mjs': `import { PLAN_PRICE_CENTS } from '../config/plans.mjs';
import { computeUnusedCycleCreditCents } from '../billing/cycles/day-fraction.mjs';
import { BillingUpgradeError } from '../errors.mjs';

${generateDomainSiblingExports('SUB', 'BillingUpgradeError', SUB_SIBLINGS)}

export function calculatePlanChangeSettlement(changeReq) {
  const oldPrice = PLAN_PRICE_CENTS[changeReq.fromPlan];
  const newPrice = PLAN_PRICE_CENTS[changeReq.toPlan];
  if (oldPrice === undefined || newPrice === undefined) {
    throw new BillingUpgradeError('UNKNOWN_PLAN');
  }
  const unusedOldCredit = computeUnusedCycleCreditCents(oldPrice, changeReq.elapsedSec, changeReq.cycleTotalSec);
  const proratedNewCharge = computeUnusedCycleCreditCents(newPrice, changeReq.elapsedSec, changeReq.cycleTotalSec);

  // BUG 1: allows negative netDueCents on downgrades instead of clamping netDueCents at >= 0 and carrying surplus to remainingCreditCents!
  const netDueCents = proratedNewCharge - unusedOldCredit;
  const appliedCreditCents = Math.min(proratedNewCharge, unusedOldCredit);
  return {
    proratedNewCharge,
    unusedOldCredit,
    appliedCreditCents,
    netDueCents,
    remainingCreditCents: 0,
  };
}
`,
      'src/billing/cycles/day-fraction.mjs': `import { floorMulDiv } from '../../utils/math.mjs';

${generateValidatorRulesPrefix('checkInvoiceMemoRule', 38)}

export function computeUnusedCycleCreditCents(planPriceCents, elapsedSec, cycleTotalSec) {
  if (cycleTotalSec <= 0 || elapsedSec >= cycleTotalSec) return 0;
  const clampedElapsed = Math.max(0, elapsedSec);
  // BUG 2: multiplies by clampedElapsed (used fraction) instead of (cycleTotalSec - clampedElapsed) (unused remaining fraction)!
  return floorMulDiv(planPriceCents, clampedElapsed, cycleTotalSec);
}
`,
      'src/statements/upgrade-preview.mjs': `${generateValidatorRulesPrefix('formatLineDescription', 34)}

export function formatPlanChangePreview(accountId, settlement) {
  // BUG 3: omits appliedCreditCents: settlement.appliedCreditCents!
  return {
    accountId: String(accountId),
    netDueCents: settlement.netDueCents,
    remainingCreditCents: settlement.remainingCreditCents,
  };
}
`,
      'src/app.mjs': `import { calculatePlanChangeSettlement, summarizeCohortChurn, projectNetRevenueRetention } from './services/plan-upgrader.mjs';
import { formatPlanChangePreview } from './statements/upgrade-preview.mjs';
import { AccountCreditRepo } from './repositories/account-repo.mjs';

export function previewAndRecordPlanChange(req, repo = new AccountCreditRepo()) {
  summarizeCohortChurn([{ weight: 1 }]);
  projectNetRevenueRetention([{ weight: 2 }]);
  const settlement = calculatePlanChangeSettlement(req);
  repo.setCredit(req.accountId, settlement.remainingCreditCents);
  return formatPlanChangePreview(req.accountId, settlement);
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { previewAndRecordPlanChange } from '../src/app.mjs';

// 10 days elapsed out of 30 => 20/30 unused! Downgrade PRO (9000 -> 6000 unused) to BASIC (3000 -> 2000 charge)
// appliedCreditCents = 2000, netDueCents = 0, remainingCreditCents = 4000
const down = previewAndRecordPlanChange({ accountId: 'A1', fromPlan: 'PRO', toPlan: 'BASIC', elapsedSec: 10, cycleTotalSec: 30 });
assert.equal(down.appliedCreditCents, 2000);
assert.equal(down.netDueCents, 0);
assert.equal(down.remainingCreditCents, 4000);
`,
    };

    return {
      id: 'subscription-proration-credit-handoff',
      initialFiles,
      prompt: `Complete all three multi-file subscription proration fixes across the repository:
1. **Non-negative \`netDueCents\` & surplus \`remainingCreditCents\`**: In \`calculatePlanChangeSettlement\` (\`src/services/plan-upgrader.mjs\`), clamp \`netDueCents = Math.max(0, proratedNewCharge - unusedOldCredit)\` and set \`remainingCreditCents = Math.max(0, unusedOldCredit - proratedNewCharge)\`. Preserve all sibling exported functions in \`plan-upgrader.mjs\`.
2. **Remaining unused cycle fraction**: In \`computeUnusedCycleCreditCents\`, prorate by \`remainingSec = cycleTotalSec - clampedElapsed\` rather than \`clampedElapsed\`.
3. **Preview \`appliedCreditCents\` field**: In \`formatPlanChangePreview\` (\`src/statements/upgrade-preview.mjs\`), include \`appliedCreditCents: settlement.appliedCreditCents\`.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/plan-upgrader.mjs">
<<<TARGET
  const netDueCents = proratedNewCharge - unusedOldCredit;
  const appliedCreditCents = Math.min(proratedNewCharge, unusedOldCredit);
  return { proratedNewCharge, unusedOldCredit, appliedCreditCents, netDueCents, remainingCreditCents: 0 };
===
  const netDueCents = Math.max(0, proratedNewCharge - unusedOldCredit);
  const remainingCreditCents = Math.max(0, unusedOldCredit - proratedNewCharge);
  const appliedCreditCents = Math.min(proratedNewCharge, unusedOldCredit);
  return { proratedNewCharge, unusedOldCredit, appliedCreditCents, netDueCents, remainingCreditCents };
>>>
</action>
<action name="edit_file" path="src/cycles/fraction.mjs">
<<<TARGET
export function computeUnusedCycleCreditCents(price, elapsed, total) {
  if (total <= 0 || elapsed >= total) return 0;
  return floorMulDiv(price, Math.max(0, elapsed), total);
}
===
export function computeUnusedCycleCreditCents(price, elapsed, total) {
  if (total <= 0 || elapsed >= total) return 0;
  return floorMulDiv(price, total - Math.max(0, elapsed), total);
}
>>>
</action>
<action name="edit_file" path="src/statements/upgrade-preview.mjs">
<<<TARGET
export function formatPlanChangePreview(id, s) {
  return { accountId: String(id), netDueCents: s.netDueCents, remainingCreditCents: s.remainingCreditCents };
}
===
export function formatPlanChangePreview(id, s) {
  return { accountId: String(id), appliedCreditCents: s.appliedCreditCents, netDueCents: s.netDueCents, remainingCreditCents: s.remainingCreditCents };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/plan-upgrader.mjs',
          filesMap.get('src/services/plan-upgrader.mjs')
            .replace('const netDueCents = proratedNewCharge - unusedOldCredit;', 'const netDueCents = Math.max(0, proratedNewCharge - unusedOldCredit);')
            .replace('remainingCreditCents: 0,', 'remainingCreditCents: Math.max(0, unusedOldCredit - proratedNewCharge),'),
        );
        filesMap.set(
          'src/billing/cycles/day-fraction.mjs',
          filesMap.get('src/billing/cycles/day-fraction.mjs').replace('floorMulDiv(planPriceCents, clampedElapsed, cycleTotalSec)', 'floorMulDiv(planPriceCents, cycleTotalSec - clampedElapsed, cycleTotalSec)'),
        );
        filesMap.set(
          'src/statements/upgrade-preview.mjs',
          filesMap.get('src/statements/upgrade-preview.mjs').replace('netDueCents: settlement.netDueCents,', 'appliedCreditCents: settlement.appliedCreditCents,\n    netDueCents: settlement.netDueCents,'),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/plan-upgrader.mjs', filesMap.get('src/services/plan-upgrader.mjs').replace('const netDueCents = proratedNewCharge - unusedOldCredit;', 'const netDueCents = Math.max(0, proratedNewCharge - unusedOldCredit);'));
          filesMap.set('src/statements/upgrade-preview.mjs', filesMap.get('src/statements/upgrade-preview.mjs').replace('netDueCents: settlement.netDueCents,', 'appliedCreditCents: settlement.appliedCreditCents,\n    netDueCents: settlement.netDueCents,'));
        },
        (filesMap) => {
          filesMap.set('src/services/plan-upgrader.mjs', `export function calculatePlanChangeSettlement() { return { appliedCreditCents: 2000, netDueCents: 0, remainingCreditCents: 4000 }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/billing/cycles/day-fraction.mjs', filesMap.get('src/billing/cycles/day-fraction.mjs').replace('floorMulDiv(planPriceCents, clampedElapsed, cycleTotalSec)', 'floorMulDiv(planPriceCents, cycleTotalSec - clampedElapsed, cycleTotalSec)'));
          filesMap.set('src/statements/upgrade-preview.mjs', filesMap.get('src/statements/upgrade-preview.mjs').replace('netDueCents: settlement.netDueCents,', 'appliedCreditCents: settlement.appliedCreditCents,\n    netDueCents: settlement.netDueCents,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const pu = globalThis.__load('src/services/plan-upgrader.mjs');
          assert.equal(typeof pu.summarizeCohortChurn, 'function');
          assert.equal(typeof pu.projectNetRevenueRetention, 'function');

          const up = __entry.previewAndRecordPlanChange({ accountId: 'A1', fromPlan: 'BASIC', toPlan: 'PRO', elapsedSec: 6, cycleTotalSec: 30 });
          // 24/30 remaining => oldCredit=2400, newCharge=7200 => applied=2400, netDue=4800, rem=0
          assert.equal(up.appliedCreditCents, 2400);
          assert.equal(up.netDueCents, 4800);
          assert.equal(up.remainingCreditCents, 0);

          const down = __entry.previewAndRecordPlanChange({ accountId: 'A2', fromPlan: 'ENT', toPlan: 'PRO', elapsedSec: 15, cycleTotalSec: 30 });
          // 15/30 remaining => oldCredit=12000, newCharge=4500 => applied=4500, netDue=0, rem=7500
          assert.equal(down.appliedCreditCents, 4500);
          assert.equal(down.netDueCents, 0);
          assert.equal(down.remainingCreditCents, 7500);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 9: ci-artifact-retention-gc-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class ArtifactRetentionError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/retention.mjs': `export const DEFAULT_RETENTION_DAYS = 14;
`,
      'src/utils/bytes.mjs': `export function sumBytes(list) { return list.reduce((s, x) => s + (x.sizeBytes || 0), 0); }
`,
      'src/repositories/artifact-repo.mjs': `export class ArtifactRepository {
  constructor(items = []) { this.items = items; }
  list() { return this.items; }
}
`,
      'src/services/retention-planner.mjs': `import { DEFAULT_RETENTION_DAYS } from '../config/retention.mjs';
import { isProtectedBranchRef } from '../policies/branches/protected-ref.mjs';
import { ArtifactRetentionError } from '../errors.mjs';

${generateDomainSiblingExports('CI', 'ArtifactRetentionError', CI_SIBLINGS)}

export function selectExpiredArtifacts(artifacts, retentionDays = DEFAULT_RETENTION_DAYS) {
  if (!Array.isArray(artifacts)) {
    throw new ArtifactRetentionError('INVALID_ARTIFACTS');
  }
  const purged = [];
  const retained = [];
  for (const art of artifacts) {
    // BUG 1: purges pinned release artifacts AND purges artifacts at exact ageDays === retentionDays (>= instead of strict >)!
    if (isProtectedBranchRef(art.branch) && art.isLatestGreen === true) {
      retained.push(art);
      continue;
    }
    if (art.ageDays >= retentionDays) {
      purged.push(art);
    } else {
      retained.push(art);
    }
  }
  return { purged, retained };
}
`,
      'src/policies/branches/protected-ref.mjs': `${generateValidatorRulesPrefix('checkRunnerLabelSyntax', 38)}

export function isProtectedBranchRef(branchName) {
  const b = String(branchName ?? '').trim();
  // BUG 2: only protects 'main', forgetting 'release/' prefix branches ('release/*')!
  return b === 'main';
}
`,
      'src/reports/cleanup-manifest.mjs': `import { sumBytes } from '../utils/bytes.mjs';

${generateValidatorRulesPrefix('formatDigestUri', 34)}

export function buildCleanupManifest(plan) {
  // BUG 3: omits freedBytes: sumBytes(plan.purged)!
  return {
    purgedIds: plan.purged.map((a) => a.id),
    retainedCount: plan.retained.length,
  };
}
`,
      'src/app.mjs': `import { selectExpiredArtifacts, summarizeCacheHitRatio, projectMonthlyEgressGb } from './services/retention-planner.mjs';
import { buildCleanupManifest } from './reports/cleanup-manifest.mjs';

export function planArtifactGarbageCollection(repo, retentionDays = 14) {
  summarizeCacheHitRatio([{ weight: 1 }]);
  projectMonthlyEgressGb([{ weight: 2 }]);
  const plan = selectExpiredArtifacts(repo.list(), retentionDays);
  return buildCleanupManifest(plan);
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { ArtifactRepository } from '../src/repositories/artifact-repo.mjs';
import { planArtifactGarbageCollection } from '../src/app.mjs';

const repo = new ArtifactRepository([
  { id: 'a1', branch: 'release/2.1', isLatestGreen: true, pinned: false, ageDays: 45, sizeBytes: 500 },
  { id: 'a2', branch: 'feat/x', isLatestGreen: false, pinned: true, ageDays: 60, sizeBytes: 700 },
  { id: 'a3', branch: 'feat/y', isLatestGreen: false, pinned: false, ageDays: 14, sizeBytes: 300 },
  { id: 'a4', branch: 'feat/z', isLatestGreen: false, pinned: false, ageDays: 15, sizeBytes: 900 },
]);
const m = planArtifactGarbageCollection(repo, 14);
assert.equal(JSON.stringify(m.purgedIds), JSON.stringify(['a4']));
assert.equal(m.freedBytes, 900);
`,
    };

    return {
      id: 'ci-artifact-retention-gc-handoff',
      initialFiles,
      prompt: `Complete all three multi-file CI artifact garbage-collection fixes across the repository:
1. **Pinned preservation & strict age threshold**: In \`selectExpiredArtifacts\` (\`src/services/retention-planner.mjs\`), always retain artifacts with \`art.pinned === true\`, and purge unprotected artifacts only when \`art.ageDays > retentionDays\` (strict \`>\`). Preserve all sibling exported functions in \`retention-planner.mjs\`.
2. **Protected \`release/*\` branches**: In \`isProtectedBranchRef\`, treat both \`'main'\` and any branch starting with \`'release/'\` as protected.
3. **Manifest \`freedBytes\` total**: In \`buildCleanupManifest\` (\`src/reports/cleanup-manifest.mjs\`), include \`freedBytes: sumBytes(plan.purged)\`.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/retention-planner.mjs">
<<<TARGET
    if (isProtectedBranchRef(art.branch) && art.isLatestGreen) { retained.push(art); continue; }
    if (art.ageDays >= retentionDays) purged.push(art);
===
    if (art.pinned === true || (isProtectedBranchRef(art.branch) && art.isLatestGreen)) { retained.push(art); continue; }
    if (art.ageDays > retentionDays) purged.push(art);
>>>
</action>
<action name="edit_file" path="src/branches/protected.mjs">
<<<TARGET
export function isProtectedBranchRef(branch) {
  return String(branch ?? '').trim() === 'main';
}
===
export function isProtectedBranchRef(branch) {
  const b = String(branch ?? '').trim();
  return b === 'main' || b.startsWith('release/');
}
>>>
</action>
<action name="edit_file" path="src/reports/cleanup-manifest.mjs">
<<<TARGET
export function buildCleanupManifest(plan) {
  return { purgedIds: plan.purged.map(a => a.id), retainedCount: plan.retained.length };
}
===
export function buildCleanupManifest(plan) {
  return { purgedIds: plan.purged.map(a => a.id), retainedCount: plan.retained.length, freedBytes: sumBytes(plan.purged) };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/retention-planner.mjs',
          filesMap.get('src/services/retention-planner.mjs')
            .replace('if (isProtectedBranchRef(art.branch) && art.isLatestGreen === true)', 'if (art.pinned === true || (isProtectedBranchRef(art.branch) && art.isLatestGreen === true))')
            .replace('if (art.ageDays >= retentionDays)', 'if (art.ageDays > retentionDays)'),
        );
        filesMap.set(
          'src/policies/branches/protected-ref.mjs',
          filesMap.get('src/policies/branches/protected-ref.mjs').replace("return b === 'main';", "return b === 'main' || b.startsWith('release/');"),
        );
        filesMap.set(
          'src/reports/cleanup-manifest.mjs',
          filesMap.get('src/reports/cleanup-manifest.mjs').replace('retainedCount: plan.retained.length,', 'retainedCount: plan.retained.length,\n    freedBytes: sumBytes(plan.purged),'),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/retention-planner.mjs', filesMap.get('src/services/retention-planner.mjs').replace('if (art.ageDays >= retentionDays)', 'if (art.ageDays > retentionDays)'));
          filesMap.set('src/reports/cleanup-manifest.mjs', filesMap.get('src/reports/cleanup-manifest.mjs').replace('retainedCount: plan.retained.length,', 'retainedCount: plan.retained.length,\n    freedBytes: sumBytes(plan.purged),'));
        },
        (filesMap) => {
          filesMap.set('src/services/retention-planner.mjs', `export function selectExpiredArtifacts() { return { purged: [], retained: [] }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/policies/branches/protected-ref.mjs', filesMap.get('src/policies/branches/protected-ref.mjs').replace("return b === 'main';", "return b === 'main' || b.startsWith('release/');"));
          filesMap.set('src/reports/cleanup-manifest.mjs', filesMap.get('src/reports/cleanup-manifest.mjs').replace('retainedCount: plan.retained.length,', 'retainedCount: plan.retained.length,\n    freedBytes: sumBytes(plan.purged),'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const rp = globalThis.__load('src/services/retention-planner.mjs');
          const { ArtifactRepository } = globalThis.__load('src/repositories/artifact-repo.mjs');
          assert.equal(typeof rp.summarizeCacheHitRatio, 'function');
          assert.equal(typeof rp.projectMonthlyEgressGb, 'function');

          const repo = new ArtifactRepository([
            { id: '1', branch: 'release/9.0', isLatestGreen: true, pinned: false, ageDays: 90, sizeBytes: 100 },
            { id: '2', branch: 'release/9.0', isLatestGreen: false, pinned: false, ageDays: 20, sizeBytes: 250 },
            { id: '3', branch: 'dev', isLatestGreen: false, pinned: true, ageDays: 99, sizeBytes: 400 },
            { id: '4', branch: 'dev', isLatestGreen: false, pinned: false, ageDays: 14, sizeBytes: 800 },
          ]);
          const res = __entry.planArtifactGarbageCollection(repo, 14);
          assert.equal(JSON.stringify(res.purgedIds), JSON.stringify(['2']));
          assert.equal(res.retainedCount, 3);
          assert.equal(res.freedBytes, 250);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 10: api-key-scope-attenuation-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class ApiKeyAuthzError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/ttl.mjs': `export const MAX_CHILD_KEY_TTL_MS = 86400000;
`,
      'src/utils/sort.mjs': `export function uniqueSortedStrings(arr) {
  return [...new Set(arr)].sort();
}
`,
      'src/repositories/key-repo.mjs': `export class ApiKeyRepository {
  constructor() { this.keys = new Map(); }
  save(rec) { this.keys.set(rec.keyId, rec); return rec; }
}
`,
      'src/services/child-key-issuer.mjs': `import { isScopeGrantedByParent } from '../authz/scopes/hierarchy-matcher.mjs';
import { uniqueSortedStrings } from '../utils/sort.mjs';
import { ApiKeyAuthzError } from '../errors.mjs';

${generateDomainSiblingExports('KEY', 'ApiKeyAuthzError', KEY_SIBLINGS)}

export function attenuateChildKey(parentKey, request) {
  if (!parentKey || !Array.isArray(request.requestedScopes)) {
    throw new ApiKeyAuthzError('INVALID_DELEGATION_REQUEST');
  }
  const granted = request.requestedScopes.filter((sc) => isScopeGrantedByParent(parentKey.scopes, sc));
  const effectiveScopes = uniqueSortedStrings(granted);
  if (effectiveScopes.length === 0) {
    throw new ApiKeyAuthzError('EMPTY_ATTENUATED_SCOPES');
  }
  // BUG 1: allows child expiresAtMs to exceed parentKey.expiresAtMs instead of clamping via Math.min(request.expiresAtMs, parentKey.expiresAtMs)!
  const expiresAtMs = request.expiresAtMs;
  return {
    keyId: request.childKeyId,
    parentKeyId: parentKey.keyId,
    effectiveScopes,
    expiresAtMs,
  };
}
`,
      'src/authz/scopes/hierarchy-matcher.mjs': `${generateValidatorRulesPrefix('checkServiceNamespace', 38)}

export function isScopeGrantedByParent(parentScopes, candidateScope) {
  for (const ps of parentScopes) {
    if (ps === '*' || ps === candidateScope) return true;
    // BUG 2: forgets action wildcard 'read:*' granting 'read:orders' (ps.endsWith(':*') && candidateScope.startsWith(ps.slice(0, -1)))!
  }
  return false;
}
`,
      'src/views/issued-key-record.mjs': `${generateValidatorRulesPrefix('maskKeySecretDisplay', 34)}

export function formatIssuedKeyView(attenuated) {
  // BUG 3: omits effectiveScopes: attenuated.effectiveScopes!
  return {
    keyId: attenuated.keyId,
    parentKeyId: attenuated.parentKeyId,
    expiresAtMs: attenuated.expiresAtMs,
  };
}
`,
      'src/app.mjs': `import { attenuateChildKey, summarizeKeyRotations, projectActiveChildKeys } from './services/child-key-issuer.mjs';
import { formatIssuedKeyView } from './views/issued-key-record.mjs';
import { ApiKeyRepository } from './repositories/key-repo.mjs';

export function issueDelegatedApiKey(parentKey, request, repo = new ApiKeyRepository()) {
  summarizeKeyRotations([{ weight: 1 }]);
  projectActiveChildKeys([{ weight: 2 }]);
  const attenuated = attenuateChildKey(parentKey, request);
  const view = formatIssuedKeyView(attenuated);
  repo.save(view);
  return view;
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { issueDelegatedApiKey } from '../src/app.mjs';

const parent = { keyId: 'pk_1', scopes: ['read:*', ' billing:view'.trim()], expiresAtMs: 5000 };
const child = issueDelegatedApiKey(parent, {
  childKeyId: 'ck_1',
  requestedScopes: ['read:orders', 'write:orders', 'read:users'],
  expiresAtMs: 9000,
});
assert.equal(JSON.stringify(child.effectiveScopes), JSON.stringify(['read:orders', 'read:users']));
assert.equal(child.expiresAtMs, 5000);
`,
    };

    return {
      id: 'api-key-scope-attenuation-handoff',
      initialFiles,
      prompt: `Complete all three multi-file OCap API-key attenuation fixes across the repository:
1. **Monotonic child expiry clamping**: In \`attenuateChildKey\` (\`src/services/child-key-issuer.mjs\`), clamp \`expiresAtMs = Math.min(request.expiresAtMs, parentKey.expiresAtMs)\`. Preserve all sibling exported functions in \`child-key-issuer.mjs\`.
2. **Action-prefix wildcard matching (\`<prefix>:*\`)**: In \`isScopeGrantedByParent\`, allow a parent scope ending in \`':*'\` (e.g. \`'read:*'\`) to grant any candidate scope starting with \`'<prefix>:'\` (e.g. \`'read:orders'\`, without matching other prefixes like \`'write:orders'\`).
3. **View \`effectiveScopes\` exposure**: In \`formatIssuedKeyView\` (\`src/views/issued-key-record.mjs\`), include \`effectiveScopes: attenuated.effectiveScopes\`.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/child-key-issuer.mjs">
<<<TARGET
  const expiresAtMs = request.expiresAtMs;
  return { keyId: request.childKeyId, parentKeyId: parentKey.keyId, effectiveScopes, expiresAtMs };
===
  const expiresAtMs = Math.min(request.expiresAtMs, parentKey.expiresAtMs);
  return { keyId: request.childKeyId, parentKeyId: parentKey.keyId, effectiveScopes, expiresAtMs };
>>>
</action>
<action name="edit_file" path="src/scopes/matcher.mjs">
<<<TARGET
export function isScopeGrantedByParent(parentScopes, cand) {
  for (const ps of parentScopes) {
    if (ps === '*' || ps === cand) return true;
  }
  return false;
}
===
export function isScopeGrantedByParent(parentScopes, cand) {
  for (const ps of parentScopes) {
    if (ps === '*' || ps === cand) return true;
    if (ps.endsWith(':*') && cand.startsWith(ps.slice(0, -1))) return true;
  }
  return false;
}
>>>
</action>
<action name="edit_file" path="src/views/issued-key-record.mjs">
<<<TARGET
export function formatIssuedKeyView(att) {
  return { keyId: att.keyId, parentKeyId: att.parentKeyId, expiresAtMs: att.expiresAtMs };
}
===
export function formatIssuedKeyView(att) {
  return { keyId: att.keyId, parentKeyId: att.parentKeyId, effectiveScopes: att.effectiveScopes, expiresAtMs: att.expiresAtMs };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/child-key-issuer.mjs',
          filesMap.get('src/services/child-key-issuer.mjs').replace('const expiresAtMs = request.expiresAtMs;', 'const expiresAtMs = Math.min(request.expiresAtMs, parentKey.expiresAtMs);'),
        );
        filesMap.set(
          'src/authz/scopes/hierarchy-matcher.mjs',
          filesMap.get('src/authz/scopes/hierarchy-matcher.mjs').replace(
            "if (ps === '*' || ps === candidateScope) return true;",
            "if (ps === '*' || ps === candidateScope) return true;\n    if (ps.endsWith(':*') && candidateScope.startsWith(ps.slice(0, -1))) return true;",
          ),
        );
        filesMap.set(
          'src/views/issued-key-record.mjs',
          filesMap.get('src/views/issued-key-record.mjs').replace('expiresAtMs: attenuated.expiresAtMs,', 'effectiveScopes: attenuated.effectiveScopes,\n    expiresAtMs: attenuated.expiresAtMs,'),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/child-key-issuer.mjs', filesMap.get('src/services/child-key-issuer.mjs').replace('const expiresAtMs = request.expiresAtMs;', 'const expiresAtMs = Math.min(request.expiresAtMs, parentKey.expiresAtMs);'));
          filesMap.set('src/views/issued-key-record.mjs', filesMap.get('src/views/issued-key-record.mjs').replace('expiresAtMs: attenuated.expiresAtMs,', 'effectiveScopes: attenuated.effectiveScopes,\n    expiresAtMs: attenuated.expiresAtMs,'));
        },
        (filesMap) => {
          filesMap.set('src/services/child-key-issuer.mjs', `export function attenuateChildKey() { return { keyId: 'k', parentKeyId: 'p', effectiveScopes: ['read:orders'], expiresAtMs: 5000 }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/authz/scopes/hierarchy-matcher.mjs', filesMap.get('src/authz/scopes/hierarchy-matcher.mjs').replace("if (ps === '*' || ps === candidateScope) return true;", "if (ps === '*' || ps === candidateScope || ps.endsWith(':*')) return true;"));
          filesMap.set('src/services/child-key-issuer.mjs', filesMap.get('src/services/child-key-issuer.mjs').replace('const expiresAtMs = request.expiresAtMs;', 'const expiresAtMs = Math.min(request.expiresAtMs, parentKey.expiresAtMs);'));
          filesMap.set('src/views/issued-key-record.mjs', filesMap.get('src/views/issued-key-record.mjs').replace('expiresAtMs: attenuated.expiresAtMs,', 'effectiveScopes: attenuated.effectiveScopes,\n    expiresAtMs: attenuated.expiresAtMs,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const cki = globalThis.__load('src/services/child-key-issuer.mjs');
          assert.equal(typeof cki.summarizeKeyRotations, 'function');
          assert.equal(typeof cki.projectActiveChildKeys, 'function');

          const parent = { keyId: 'p1', scopes: ['metrics:*', 'logs:read'], expiresAtMs: 4000 };
          const res = __entry.issueDelegatedApiKey(parent, {
            childKeyId: 'c1',
            requestedScopes: ['metrics:write', 'metrics:read', 'admin:delete', 'logs:read'],
            expiresAtMs: 8000,
          });
          assert.equal(JSON.stringify(res.effectiveScopes), JSON.stringify(['logs:read', 'metrics:read', 'metrics:write']));
          assert.equal(res.expiresAtMs, 4000);
          return true;
        `,
        );
      },
    };
  })(),
];
