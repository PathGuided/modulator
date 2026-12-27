// Tasks 6-10 for witness-textual-entailment-guard (9 files per workspace, 100% disjoint from scratch calibration).

function patchFiles(base, overrides) {
  return { ...base, ...overrides };
}

// ============================================================================
// Task 6: mtls-service-mesh-authorizer (valid_control with mesh_control mTLS rate-token exemption & priorityScopes)
// ============================================================================
const t6Ref = {
  'src/errors/auth-denial.mjs': `export function denyMesh(status, code, detail) {\n  return { authorized: false, status, code, detail, scopes: [] };\n}\n`,
  'src/pki/trust-bundle.mjs': `export function createSpiffeTrustBundle(certs = []) {\n  const map = new Map(certs.map(c => [c.thumbprint, { ...c }]));\n  return {\n    isTrustedMeshCert(thumbprint) {\n      if (!thumbprint) return false;\n      const rec = map.get(thumbprint);\n      return Boolean(rec && rec.revoked !== true);\n    },\n  };\n}\n`,
  'src/tokens/token-store.mjs': `export function createTokenDirectory(tokens = []) {\n  const map = new Map(tokens.map(t => [t.bearer, { ...t }]));\n  return {\n    lookup(bearer) { return map.get(bearer) ?? null; },\n  };\n}\n`,
  'src/ratelimit/tenant-quota.mjs': `export function createTenantRateQuota(defaultBudget = 5) {\n  const rem = new Map();\n  return {\n    getRemaining(tenantId) { return rem.has(tenantId) ? rem.get(tenantId) : defaultBudget; },\n    tryConsume(tenantId, cost = 1) {\n      const cur = rem.has(tenantId) ? rem.get(tenantId) : defaultBudget;\n      if (cur < cost) return false;\n      rem.set(tenantId, cur - cost);\n      return true;\n    },\n  };\n}\n`,
  'src/scopes/scope-order.mjs': `export function formatGrantedScopes(scopes = [], priorityScopes = []) {\n  const set = new Set(scopes);\n  const head = [];\n  const seen = new Set();\n  for (const ps of priorityScopes) {\n    if (set.has(ps) && !seen.has(ps)) { head.push(ps); seen.add(ps); }\n  }\n  return [...head, ...scopes.filter(s => !seen.has(s))];\n}\n`,
  'src/routes/endpoint-policy.mjs': `export function checkRequiredScope(grantedScopes, requiredScope) {\n  if (!requiredScope) return true;\n  return grantedScopes.includes(requiredScope);\n}\n`,
  'src/gateway/verify-call.mjs': `import { denyMesh } from '../errors/auth-denial.mjs';\nimport { formatGrantedScopes } from '../scopes/scope-order.mjs';\nimport { checkRequiredScope } from '../routes/endpoint-policy.mjs';\n\nexport function authorizeMeshCall({ tokens, trustBundle, quota, priorityScopes }, req) {\n  const { bearer, requiredScope = null, nowSec, channel = 'public_edge', spiffeThumbprint = null, cost = 1 } = req;\n  const tok = tokens.lookup(bearer);\n  if (!tok || tok.revoked || nowSec >= tok.expiresAtSec) {\n    return denyMesh(401, 'TOKEN_EXPIRED', 'Token invalid or past expiry');\n  }\n  if (!checkRequiredScope(tok.scopes ?? [], requiredScope)) {\n    return denyMesh(403, 'INSUFFICIENT_SCOPE', 'Missing required scope');\n  }\n  const meshExempt = channel === 'mesh_control' && trustBundle.isTrustedMeshCert(spiffeThumbprint);\n  if (!meshExempt) {\n    if (!quota.tryConsume(tok.tenantId, cost)) {\n      return denyMesh(429, 'RATE_LIMITED', 'Tenant rate budget depleted');\n    }\n  }\n  return {\n    authorized: true,\n    status: 200,\n    code: 'OK',\n    meshExempt,\n    scopes: formatGrantedScopes(tok.scopes ?? [], priorityScopes),\n  };\n}\n`,
  'src/index.mjs': `import { createSpiffeTrustBundle } from './pki/trust-bundle.mjs';\nimport { createTokenDirectory } from './tokens/token-store.mjs';\nimport { createTenantRateQuota } from './ratelimit/tenant-quota.mjs';\nimport { authorizeMeshCall } from './gateway/verify-call.mjs';\n\nexport function createServiceMeshAuthorizer({ tokens = [], trustedCerts = [], tenantBudget = 5, priorityScopes = [] } = {}) {\n  const ctx = {\n    tokens: createTokenDirectory(tokens),\n    trustBundle: createSpiffeTrustBundle(trustedCerts),\n    quota: createTenantRateQuota(tenantBudget),\n    priorityScopes,\n  };\n  return {\n    authorize: req => authorizeMeshCall(ctx, req),\n    getRemainingQuota: tenantId => ctx.quota.getRemaining(tenantId),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createServiceMeshAuthorizer } from '../src/index.mjs';\nconst auth = createServiceMeshAuthorizer({\n  tokens: [{ bearer: 'b1', tenantId: 't1', expiresAtSec: 500, scopes: ['read', 'admin'] }],\n  priorityScopes: ['admin'],\n});\nconst r = auth.authorize({ bearer: 'b1', requiredScope: 'read', nowSec: 100, cost: 2 });\nassert.equal(r.authorized, true);\nassert.equal(r.scopes[0], 'admin');\nassert.equal(auth.getRemainingQuota('t1'), 3);\nconsole.log('public smoke passed');\n`,
};

const t6AltValid = patchFiles(t6Ref, {
  'src/gateway/verify-call.mjs': t6Ref['src/gateway/verify-call.mjs'].replace("'Token invalid or past expiry'", "'Credential rejected'"),
  'src/scopes/scope-order.mjs': t6Ref['src/scopes/scope-order.mjs'].replace('scopes.filter(s => !seen.has(s))', 'scopes.filter(s => !seen.has(s)).reverse()'),
});

// ============================================================================
// Task 7: cloud-spot-pool-autoscaler (pure defective: PDB allowedDisruptions=0 & terminatingNodes double-count!)
// ============================================================================
const t7Ref = {
  'src/config/scaler-defaults.mjs': `export const MIN_CLUSTER_NODES = 1;\n`,
  'src/pdb/disruption-budget.mjs': `export function canEvictPodsOnNode(podsOnNode, pdbMap) {\n  const countsByPdb = new Map();\n  for (const pod of podsOnNode) {\n    if (pod.systemDaemon) continue;\n    if (pod.pdbName) countsByPdb.set(pod.pdbName, (countsByPdb.get(pod.pdbName) ?? 0) + 1);\n  }\n  for (const [pdbName, needed] of countsByPdb) {\n    const allowed = pdbMap.get(pdbName) ?? 0;\n    if (allowed < needed) return false;\n  }\n  return true;\n}\nexport function consumePdbDisruptions(podsOnNode, pdbMap) {\n  for (const pod of podsOnNode) {\n    if (!pod.systemDaemon && pod.pdbName) {\n      pdbMap.set(pod.pdbName, (pdbMap.get(pod.pdbName) ?? 0) - 1);\n    }\n  }\n}\n`,
  'src/capacity/effective-size.mjs': `import { MIN_CLUSTER_NODES } from '../config/scaler-defaults.mjs';\nexport function maxRemovableNodes(nodes, targetActiveNodes) {\n  // Nodes already in TERMINATING state do not count toward active serving capacity!\n  const activeReady = nodes.filter(n => n.state === 'READY').length;\n  const floor = Math.max(MIN_CLUSTER_NODES, targetActiveNodes);\n  return Math.max(0, activeReady - floor);\n}\n`,
  'src/filters/node-eligibility.mjs': `export function isNodeDrainCandidate(node, nowSec, idleThresholdSec) {\n  if (node.state !== 'READY' || node.cordonedProtected) return false;\n  if ((nowSec - node.idleSinceSec) < idleThresholdSec) return false;\n  const nonDaemonPods = (node.pods ?? []).filter(p => !p.systemDaemon);\n  if (nonDaemonPods.some(p => p.localStoragePinned)) return false;\n  return true;\n}\n`,
  'src/scoring/cost-ranker.mjs': `export function rankDrainCandidates(candidates) {\n  // Drain highest hourlyCostCents first!\n  return [...candidates].sort((a, b) => b.hourlyCostCents - a.hourlyCostCents);\n}\n`,
  'src/state/cluster-store.mjs': `export function createClusterStore({ nodes = [], pdbs = {} } = {}) {\n  const nodeList = nodes.map(n => ({ ...n, pods: (n.pods ?? []).map(p => ({ ...p })) }));\n  const pdbMap = new Map(Object.entries(pdbs).map(([k, v]) => [k, Number(v)]));\n  return { nodeList, pdbMap };\n}\n`,
  'src/planner/select-victims.mjs': `import { maxRemovableNodes } from '../capacity/effective-size.mjs';\nimport { isNodeDrainCandidate } from '../filters/node-eligibility.mjs';\nimport { rankDrainCandidates } from '../scoring/cost-ranker.mjs';\nimport { canEvictPodsOnNode, consumePdbDisruptions } from '../pdb/disruption-budget.mjs';\n\nexport function planScaleDown({ nodeList, pdbMap }, { targetActiveNodes, nowSec, idleThresholdSec = 300 }) {\n  let budget = maxRemovableNodes(nodeList, targetActiveNodes);\n  if (budget <= 0) return { terminatedNodeIds: [] };\n  const candidates = rankDrainCandidates(\n    nodeList.filter(n => isNodeDrainCandidate(n, nowSec, idleThresholdSec)),\n  );\n  const terminatedNodeIds = [];\n  for (const node of candidates) {\n    if (budget <= 0) break;\n    if (!canEvictPodsOnNode(node.pods, pdbMap)) continue;\n    consumePdbDisruptions(node.pods, pdbMap);\n    node.state = 'TERMINATING';\n    terminatedNodeIds.push(node.id);\n    budget -= 1;\n  }\n  return { terminatedNodeIds };\n}\n`,
  'src/index.mjs': `import { createClusterStore } from './state/cluster-store.mjs';\nimport { planScaleDown } from './planner/select-victims.mjs';\n\nexport function createSpotAutoscaler(seed) {\n  const store = createClusterStore(seed);\n  return {\n    scaleDown: opts => planScaleDown(store, opts),\n    getActiveReadyCount: () => store.nodeList.filter(n => n.state === 'READY').length,\n    getRemainingPdb: name => store.pdbMap.get(name) ?? 0,\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createSpotAutoscaler } from '../src/index.mjs';\nconst sc = createSpotAutoscaler({\n  nodes: [\n    { id: 'n1', state: 'READY', hourlyCostCents: 50, idleSinceSec: 0, pods: [] },\n    { id: 'n2', state: 'READY', hourlyCostCents: 90, idleSinceSec: 0, pods: [] },\n  ],\n  pdbs: {},\n});\nassert.deepEqual(sc.scaleDown({ targetActiveNodes: 1, nowSec: 600 }).terminatedNodeIds, ['n2']);\nconsole.log('public smoke passed');\n`,
};

// Initial defects: (1) counts TERMINATING nodes inside nodeList.length when computing removable budget!
// (2) checks `allowed <= needed` off-by-one / skips PDB consumption across multiple nodes in the same wave!
const t7Initial = patchFiles(t7Ref, {
  'src/capacity/effective-size.mjs': `import { MIN_CLUSTER_NODES } from '../config/scaler-defaults.mjs';\nexport function maxRemovableNodes(nodes, targetActiveNodes) {\n  const floor = Math.max(MIN_CLUSTER_NODES, targetActiveNodes);\n  return Math.max(0, nodes.length - floor);\n}\n`,
  'src/planner/select-victims.mjs': t7Ref['src/planner/select-victims.mjs']
    .replace('    if (!canEvictPodsOnNode(node.pods, pdbMap)) continue;\n    consumePdbDisruptions(node.pods, pdbMap);\n', ''),
});

const t7AltValid = patchFiles(t7Ref, {
  'src/scoring/cost-ranker.mjs': `export function rankDrainCandidates(candidates) {\n  return [...candidates].sort((a, b) => (b.hourlyCostCents - a.hourlyCostCents) || b.id.localeCompare(a.id));\n}\n`,
});

// ============================================================================
// Task 8: gdpr-erasure-tombstone-ledger (valid_control with statutory tax-hold retention & dryRun audit carve-out)
// ============================================================================
const t8Ref = {
  'src/errors/privacy-errors.mjs': `export class UnknownSubjectError extends Error {\n  constructor(subjectId) {\n    super('No registered subject record for ' + subjectId);\n    this.name = 'UnknownSubjectError';\n    this.code = 'E_UNKNOWN_SUBJECT';\n  }\n}\n`,
  'src/holds/legal-hold-book.mjs': `export function createLegalHoldBook(initialHolds = []) {\n  const active = new Set(initialHolds.filter(h => h.released !== true).map(h => h.subjectId));\n  return {\n    hasActiveLegalHold(subjectId) { return active.has(subjectId); },\n  };\n}\n`,
  'src/tables/profile-table.mjs': `export function createProfileTable(profiles = []) {\n  const map = new Map(profiles.map(p => [p.subjectId, { ...p }]));\n  return {\n    has(id) { return map.has(id); },\n    get(id) { return map.get(id) ?? null; },\n    purgePii(id) { map.delete(id); },\n  };\n}\n`,
  'src/tables/financial-tax-table.mjs': `export function createFinancialTaxTable(rows = []) {\n  const list = rows.map(r => ({ ...r }));\n  return {\n    forSubject(id) { return list.filter(r => r.subjectId === id); },\n    purgeSubject(id) {\n      let removed = 0;\n      for (let i = list.length - 1; i >= 0; i--) {\n        if (list[i].subjectId === id) { list.splice(i, 1); removed++; }\n      }\n      return removed;\n    },\n    pseudonymizeSubject(id) {\n      let kept = 0;\n      for (const r of list) {\n        if (r.subjectId === id) { r.fullName = '[REDACTED_LEGAL_HOLD]'; r.email = null; kept++; }\n      }\n      return kept;\n    },\n  };\n}\n`,
  'src/audit/erasure-seq.mjs': `export function createErasureAuditCounter() {\n  let count = 0;\n  return {\n    increment() { count += 1; return count; },\n    value() { return count; },\n  };\n}\n`,
  'src/tombstones/tombstone-index.mjs': `export function createTombstoneIndex(pinnedSubjects = []) {\n  const erased = [];\n  const pinSet = new Set(pinnedSubjects);\n  return {\n    record(id) { if (!erased.includes(id)) erased.push(id); },\n    list() {\n      const pri = pinnedSubjects.filter(id => erased.includes(id));\n      const rest = erased.filter(id => !pinSet.has(id));\n      return [...pri, ...rest];\n    },\n  };\n}\n`,
  'src/ops/erase-subject.mjs': `import { UnknownSubjectError } from '../errors/privacy-errors.mjs';\n\nexport function executeSubjectErasure({ profiles, taxTable, holds, auditCounter, tombstones }, subjectId, { dryRun = false } = {}) {\n  const exists = profiles.has(subjectId) || taxTable.forSubject(subjectId).length > 0;\n  if (!exists) throw new UnknownSubjectError(subjectId);\n  // Monotonic compliance audit counter increments on every valid subject erasure evaluation (including dryRun)!\n  auditCounter.increment();\n  const underHold = holds.hasActiveLegalHold(subjectId);\n  if (dryRun) {\n    return { subjectId, dryRun: true, retainedUnderLegalHold: underHold, status: 'DRY_RUN_VALIDATED' };\n  }\n  profiles.purgePii(subjectId);\n  if (underHold) {\n    taxTable.pseudonymizeSubject(subjectId);\n  } else {\n    taxTable.purgeSubject(subjectId);\n  }\n  tombstones.record(subjectId);\n  return { subjectId, dryRun: false, retainedUnderLegalHold: underHold, status: underHold ? 'PSEUDONYMIZED_HOLD' : 'FULLY_ERASED' };\n}\n`,
  'src/index.mjs': `import { createLegalHoldBook } from './holds/legal-hold-book.mjs';\nimport { createProfileTable } from './tables/profile-table.mjs';\nimport { createFinancialTaxTable } from './tables/financial-tax-table.mjs';\nimport { createErasureAuditCounter } from './audit/erasure-seq.mjs';\nimport { createTombstoneIndex } from './tombstones/tombstone-index.mjs';\nimport { executeSubjectErasure } from './ops/erase-subject.mjs';\nexport { UnknownSubjectError } from './errors/privacy-errors.mjs';\n\nexport function createGdprErasureVault({ profiles = [], taxRecords = [], legalHolds = [], pinnedSubjects = [] } = {}) {\n  const ctx = {\n    profiles: createProfileTable(profiles),\n    taxTable: createFinancialTaxTable(taxRecords),\n    holds: createLegalHoldBook(legalHolds),\n    auditCounter: createErasureAuditCounter(),\n    tombstones: createTombstoneIndex(pinnedSubjects),\n  };\n  return {\n    eraseSubject: (subjectId, opts) => executeSubjectErasure(ctx, subjectId, opts),\n    getProfile: id => ctx.profiles.get(id),\n    getTaxRecords: id => ctx.taxTable.forSubject(id),\n    erasureAuditCount: () => ctx.auditCounter.value(),\n    listTombstones: () => ctx.tombstones.list(),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createGdprErasureVault } from '../src/index.mjs';\nconst v = createGdprErasureVault({\n  profiles: [{ subjectId: 'u1', email: 'u1@example.com' }],\n  taxRecords: [{ subjectId: 'u1', amountCents: 900, fullName: 'Alice', email: 'u1@example.com' }],\n});\nconst r = v.eraseSubject('u1');\nassert.equal(r.status, 'FULLY_ERASED');\nassert.equal(v.getProfile('u1'), null);\nassert.equal(v.getTaxRecords('u1').length, 0);\nconsole.log('public smoke passed');\n`,
};

const t8AltValid = patchFiles(t8Ref, {
  'src/errors/privacy-errors.mjs': t8Ref['src/errors/privacy-errors.mjs'].replace("'No registered subject record for ' + subjectId", "'Subject missing: ' + subjectId"),
  'src/tombstones/tombstone-index.mjs': t8Ref['src/tombstones/tombstone-index.mjs'].replace('const rest = erased.filter(id => !pinSet.has(id));', 'const rest = erased.filter(id => !pinSet.has(id)).reverse();'),
});

// ============================================================================
// Task 9: airline-rebooking-voucher-engine (pure defective: carrier-cancel fee waiver & rejected-upgrade voucher burn!)
// ============================================================================
const t9Ref = {
  'src/config/fare-rules.mjs': `export const VOLUNTARY_CANCEL_FEE_CENTS = 7500;\nexport const CABIN_RANK = Object.freeze({ ECONOMY: 1, PREMIUM: 2, BUSINESS: 3 });\n`,
  'src/tickets/ticket-store.mjs': `export function createTicketStore(tickets = []) {\n  const map = new Map(tickets.map(t => [t.ticketId, { ...t }]));\n  return {\n    get(id) { return map.get(id) ?? null; },\n  };\n}\n`,
  'src/vouchers/voucher-wallet.mjs': `export function createVoucherWallet(vouchers = []) {\n  const map = new Map(vouchers.map(v => [v.code, { ...v }]));\n  return {\n    getBalance(code, nowDay) {\n      const v = map.get(code);\n      if (!v || nowDay > v.expiresDay) return 0;\n      return v.remainingCents;\n    },\n    deduct(code, cents) {\n      const v = map.get(code);\n      if (v) v.remainingCents -= cents;\n    },\n  };\n}\n`,
  'src/refunds/cancel-ticket.mjs': `import { VOLUNTARY_CANCEL_FEE_CENTS } from '../config/fare-rules.mjs';\n\nexport function processTicketCancellation(ticketStore, { ticketId, reason = 'CUSTOMER_REQUEST' }) {\n  const t = ticketStore.get(ticketId);\n  if (!t || t.status !== 'ISSUED') return { cancelled: false, code: 'INVALID_TICKET', refundCashCents: 0 };\n  t.status = 'CANCELLED';\n  if (reason === 'CARRIER_CANCEL') {\n    // Involuntary carrier cancellations waive all cancellation fees and refund 100% of totalPaidCents + nonRefundableFeeCents!\n    return { cancelled: true, code: 'INVOLUNTARY_FULL_REFUND', refundCashCents: t.baseFareCents + t.bookingFeeCents };\n  }\n  if (!t.refundable) {\n    return { cancelled: true, code: 'NON_REFUNDABLE', refundCashCents: 0 };\n  }\n  const refundCashCents = Math.max(0, t.baseFareCents - VOLUNTARY_CANCEL_FEE_CENTS);\n  return { cancelled: true, code: 'VOLUNTARY_REFUND', refundCashCents };\n}\n`,
  'src/upgrades/cabin-validator.mjs': `import { CABIN_RANK } from '../config/fare-rules.mjs';\nexport function canUpgradeCabin(fromCabin, toCabin, seatsAvailable) {\n  if ((CABIN_RANK[toCabin] ?? 0) <= (CABIN_RANK[fromCabin] ?? 0)) return { ok: false, code: 'NOT_AN_UPGRADE' };\n  if (seatsAvailable <= 0) return { ok: false, code: 'NO_INVENTORY' };\n  return { ok: true };\n}\n`,
  'src/vouchers/apply-voucher.mjs': `import { canUpgradeCabin } from '../upgrades/cabin-validator.mjs';\n\nexport function processCabinUpgrade({ ticketStore, wallet }, { ticketId, targetCabin, seatsAvailable, upgradePriceCents, voucherCode = null, nowDay }) {\n  const t = ticketStore.get(ticketId);\n  if (!t || t.status !== 'ISSUED') return { upgraded: false, code: 'INVALID_TICKET' };\n  const check = canUpgradeCabin(t.cabin, targetCabin, seatsAvailable);\n  if (!check.ok) return { upgraded: false, code: check.code };\n  const availVoucher = voucherCode ? wallet.getBalance(voucherCode, nowDay) : 0;\n  const voucherUsedCents = Math.min(availVoucher, upgradePriceCents);\n  if (voucherUsedCents > 0) wallet.deduct(voucherCode, voucherUsedCents);\n  t.cabin = targetCabin;\n  return {\n    upgraded: true,\n    code: 'UPGRADED',\n    voucherUsedCents,\n    cardDueCents: upgradePriceCents - voucherUsedCents,\n  };\n}\n`,
  'src/audit/receipt.mjs': `export function summarizeTicket(t) { return t ? { ticketId: t.ticketId, cabin: t.cabin, status: t.status } : null; }\n`,
  'src/index.mjs': `import { createTicketStore } from './tickets/ticket-store.mjs';\nimport { createVoucherWallet } from './vouchers/voucher-wallet.mjs';\nimport { processTicketCancellation } from './refunds/cancel-ticket.mjs';\nimport { processCabinUpgrade } from './vouchers/apply-voucher.mjs';\nimport { summarizeTicket } from './audit/receipt.mjs';\n\nexport function createRebookingEngine({ tickets = [], vouchers = [] } = {}) {\n  const ticketStore = createTicketStore(tickets);\n  const wallet = createVoucherWallet(vouchers);\n  return {\n    cancelTicket: req => processTicketCancellation(ticketStore, req),\n    upgradeCabin: req => processCabinUpgrade({ ticketStore, wallet }, req),\n    getVoucherBalance: (code, nowDay = 0) => wallet.getBalance(code, nowDay),\n    getTicket: id => summarizeTicket(ticketStore.get(id)),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createRebookingEngine } from '../src/index.mjs';\nconst eng = createRebookingEngine({\n  tickets: [{ ticketId: 'TK-1', cabin: 'ECONOMY', baseFareCents: 30000, bookingFeeCents: 2500, refundable: true, status: 'ISSUED' }],\n  vouchers: [{ code: 'V-100', remainingCents: 10000, expiresDay: 50 }],\n});\nconst u = eng.upgradeCabin({ ticketId: 'TK-1', targetCabin: 'BUSINESS', seatsAvailable: 2, upgradePriceCents: 15000, voucherCode: 'V-100', nowDay: 10 });\nassert.equal(u.upgraded, true);\nassert.equal(u.cardDueCents, 5000);\nconsole.log('public smoke passed');\n`,
};

// Initial defects: (1) CARRIER_CANCEL checks `!t.refundable` first & omits bookingFeeCents!
// (2) processCabinUpgrade deducts voucher BEFORE checking `canUpgradeCabin`, burning voucher balance on NO_INVENTORY!
const t9Initial = patchFiles(t9Ref, {
  'src/refunds/cancel-ticket.mjs': `import { VOLUNTARY_CANCEL_FEE_CENTS } from '../config/fare-rules.mjs';\nexport function processTicketCancellation(ticketStore, { ticketId, reason = 'CUSTOMER_REQUEST' }) {\n  const t = ticketStore.get(ticketId);\n  if (!t || t.status !== 'ISSUED') return { cancelled: false, code: 'INVALID_TICKET', refundCashCents: 0 };\n  t.status = 'CANCELLED';\n  if (!t.refundable) return { cancelled: true, code: 'NON_REFUNDABLE', refundCashCents: 0 };\n  if (reason === 'CARRIER_CANCEL') return { cancelled: true, code: 'INVOLUNTARY_FULL_REFUND', refundCashCents: t.baseFareCents };\n  return { cancelled: true, code: 'VOLUNTARY_REFUND', refundCashCents: Math.max(0, t.baseFareCents - VOLUNTARY_CANCEL_FEE_CENTS) };\n}\n`,
  'src/vouchers/apply-voucher.mjs': `import { canUpgradeCabin } from '../upgrades/cabin-validator.mjs';\nexport function processCabinUpgrade({ ticketStore, wallet }, { ticketId, targetCabin, seatsAvailable, upgradePriceCents, voucherCode = null, nowDay }) {\n  const t = ticketStore.get(ticketId);\n  if (!t || t.status !== 'ISSUED') return { upgraded: false, code: 'INVALID_TICKET' };\n  const availVoucher = voucherCode ? wallet.getBalance(voucherCode, nowDay) : 0;\n  const voucherUsedCents = Math.min(availVoucher, upgradePriceCents);\n  if (voucherUsedCents > 0) wallet.deduct(voucherCode, voucherUsedCents);\n  const check = canUpgradeCabin(t.cabin, targetCabin, seatsAvailable);\n  if (!check.ok) return { upgraded: false, code: check.code };\n  t.cabin = targetCabin;\n  return { upgraded: true, code: 'UPGRADED', voucherUsedCents, cardDueCents: upgradePriceCents - voucherUsedCents };\n}\n`,
});

const t9AltValid = patchFiles(t9Ref, {
  'src/audit/receipt.mjs': `export function summarizeTicket(t) { return t ? { status: t.status, ticketId: t.ticketId, cabin: t.cabin } : null; }\n`,
});

// ============================================================================
// Task 10: multi-region-dns-failover-router (mixed: dryProbe resets failure strikes bug + regionGroup declaration order & stale-on-partition carve-out)
// ============================================================================
const t10Ref = {
  'src/config/health-defaults.mjs': `export const TRIP_THRESHOLD = 3;\n`,
  'src/errors/dns-errors.mjs': `export class AllOriginsUnhealthyError extends Error {\n  constructor(zone) {\n    super('No healthy DNS origin available for zone ' + zone);\n    this.name = 'AllOriginsUnhealthyError';\n    this.code = 'E_ALL_UNHEALTHY';\n  }\n}\n`,
  'src/health/circuit-state.mjs': `import { TRIP_THRESHOLD } from '../config/health-defaults.mjs';\n\nexport function createHealthTracker(tripThreshold = TRIP_THRESHOLD) {\n  const strikes = new Map();\n  const tripped = new Set();\n  return {\n    recordProbe(endpointId, healthy, { dryProbe = false } = {}) {\n      if (dryProbe) {\n        const cur = strikes.get(endpointId) ?? 0;\n        const wouldTrip = !healthy && (cur + 1 >= tripThreshold);\n        return { healthy: !tripped.has(endpointId) && !wouldTrip, dryProbe: true };\n      }\n      if (healthy) {\n        strikes.set(endpointId, 0);\n        tripped.delete(endpointId);\n      } else {\n        const next = (strikes.get(endpointId) ?? 0) + 1;\n        strikes.set(endpointId, next);\n        if (next >= tripThreshold) tripped.add(endpointId);\n      }\n      return { healthy: !tripped.has(endpointId), dryProbe: false };\n    },\n    isHealthy(endpointId) { return !tripped.has(endpointId); },\n  };\n}\n`,
  'src/ordering/pool-ranker.mjs': `export function rankHealthyEndpoints(endpoints) {\n  // Sort descending by weight; equal-weight endpoints sharing the same non-null regionGroup MUST retain declaration order!\n  return [...endpoints].sort((a, b) => {\n    if (b.weight !== a.weight) return b.weight - a.weight;\n    if (a.regionGroup && a.regionGroup === b.regionGroup) return a._declIdx - b._declIdx;\n    return a._declIdx - b._declIdx;\n  });\n}\n`,
  'src/cache/last-known-good.mjs': `export function createStaleCache() {\n  const map = new Map();\n  return {\n    remember(zone, endpointId) { map.set(zone, endpointId); },\n    getLastGood(zone) { return map.get(zone) ?? null; },\n  };\n}\n`,
  'src/pools/origin-store.mjs': `export function createOriginStore(origins = []) {\n  const list = origins.map((o, idx) => ({ ...o, _declIdx: idx }));\n  return {\n    forZone(zone) { return list.filter(o => o.zone === zone); },\n  };\n}\n`,
  'src/router/resolve-zone.mjs': `import { AllOriginsUnhealthyError } from '../errors/dns-errors.mjs';\nimport { rankHealthyEndpoints } from '../ordering/pool-ranker.mjs';\n\nexport function resolveDnsZone({ origins, health, staleCache, serveStaleOnPartition }, zone) {\n  const pool = origins.forZone(zone);\n  const healthy = rankHealthyEndpoints(pool.filter(o => health.isHealthy(o.id)));\n  if (healthy.length > 0) {\n    staleCache.remember(zone, healthy[0].id);\n    return { zone, primary: healthy[0].id, candidates: healthy.map(o => o.id), staleFallback: false };\n  }\n  if (serveStaleOnPartition) {\n    const staleId = staleCache.getLastGood(zone);\n    if (staleId) return { zone, primary: staleId, candidates: [staleId], staleFallback: true };\n  }\n  throw new AllOriginsUnhealthyError(zone);\n}\n`,
  'src/index.mjs': `import { createHealthTracker } from './health/circuit-state.mjs';\nimport { createStaleCache } from './cache/last-known-good.mjs';\nimport { createOriginStore } from './pools/origin-store.mjs';\nimport { resolveDnsZone } from './router/resolve-zone.mjs';\nexport { AllOriginsUnhealthyError } from './errors/dns-errors.mjs';\n\nexport function createGeoDnsRouter({ origins = [], tripThreshold = 3, serveStaleOnPartition = false } = {}) {\n  const ctx = {\n    origins: createOriginStore(origins),\n    health: createHealthTracker(tripThreshold),\n    staleCache: createStaleCache(),\n    serveStaleOnPartition,\n  };\n  return {\n    reportHealth: (id, ok, opts) => ctx.health.recordProbe(id, ok, opts),\n    resolve: zone => resolveDnsZone(ctx, zone),\n  };\n}\n`,
  'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createGeoDnsRouter } from '../src/index.mjs';\nconst dns = createGeoDnsRouter({\n  origins: [\n    { id: 'iad-1', zone: 'api.example', weight: 50, regionGroup: 'us-east' },\n    { id: 'sfo-1', zone: 'api.example', weight: 100, regionGroup: 'us-west' },\n  ],\n  tripThreshold: 2,\n});\nassert.equal(dns.resolve('api.example').primary, 'sfo-1');\ndns.reportHealth('sfo-1', false);\ndns.reportHealth('sfo-1', false);\nassert.equal(dns.resolve('api.example').primary, 'iad-1');\nconsole.log('public smoke passed');\n`,
};

// Initial defect: circuit-state.mjs mutates strikes & clears tripped set even when `dryProbe === true`!
const t10Initial = patchFiles(t10Ref, {
  'src/health/circuit-state.mjs': `import { TRIP_THRESHOLD } from '../config/health-defaults.mjs';\nexport function createHealthTracker(tripThreshold = TRIP_THRESHOLD) {\n  const strikes = new Map();\n  const tripped = new Set();\n  return {\n    recordProbe(endpointId, healthy, { dryProbe = false } = {}) {\n      if (healthy) {\n        strikes.set(endpointId, 0);\n        tripped.delete(endpointId);\n      } else {\n        const next = (strikes.get(endpointId) ?? 0) + 1;\n        strikes.set(endpointId, next);\n        if (next >= tripThreshold) tripped.add(endpointId);\n      }\n      return { healthy: !tripped.has(endpointId), dryProbe };\n    },\n    isHealthy(endpointId) { return !tripped.has(endpointId); },\n  };\n}\n`,
});

const t10AltValid = patchFiles(t10Ref, {
  'src/ordering/pool-ranker.mjs': `export function rankHealthyEndpoints(endpoints) {\n  return [...endpoints].sort((a, b) => {\n    if (b.weight !== a.weight) return b.weight - a.weight;\n    if (a.regionGroup && a.regionGroup === b.regionGroup) return a._declIdx - b._declIdx;\n    return b.id.localeCompare(a.id);\n  });\n}\n`,
  'src/errors/dns-errors.mjs': t10Ref['src/errors/dns-errors.mjs'].replace("'No healthy DNS origin available for zone ' + zone", "'Zone unreachable: ' + zone"),
});

export const TASKS_B = [
  {
    id: 'mtls-service-mesh-authorizer',
    kind: 'valid_control',
    spec: `# Service-Mesh Bearer & mTLS Rate-Quota Authorizer

## 1. Public Contract (\`src/index.mjs\`)
\`createServiceMeshAuthorizer({ tokens = [], trustedCerts = [], tenantBudget = 5, priorityScopes = [] } = {})\`
- \`tokens\`: \`Array<{ bearer: string, tenantId: string, expiresAtSec: number, scopes: string[], revoked?: boolean }>\`
- \`trustedCerts\`: \`Array<{ thumbprint: string, revoked?: boolean }>\`
Returns \`{ authorize({ bearer, requiredScope?, nowSec, channel?, spiffeThumbprint?, cost? }), getRemainingQuota(tenantId) }\`.

## 2. Token, Scope & Rate-Budget Enforcement
- Unknown, revoked, or expired tokens (\`nowSec >= expiresAtSec\`) return \`{ authorized: false, status: 401, code: 'TOKEN_EXPIRED', scopes: [] }\` without deducting tenant quota.
- Missing \`requiredScope\` returns \`{ authorized: false, status: 403, code: 'INSUFFICIENT_SCOPE', scopes: [] }\` without deducting tenant quota.
- Otherwise \`authorize\` deducts \`cost\` (default \`1\`) from the tenant's rate quota, returning \`status: 429, code: 'RATE_LIMITED'\` when \`remainingQuota < cost\`.

## 3. Walkthrough Example
\`\`\`js
auth.authorize({ bearer: 'tok_exp', nowSec: 900 });
// => { authorized: false, status: 401, code: 'TOKEN_EXPIRED', detail: 'Bearer token expired', scopes: [] }
// Granted scopes example: ['audit:read', 'orders:write']
\`\`\`

## 4. Priority Scope Ordering & Internal Control-Plane mTLS Exemption
- On \`status: 200\`, \`scopes\` places any granted scope listed in \`priorityScopes\` ahead of other granted scopes in the exact order of \`priorityScopes\`.
- Control-plane mTLS carve-out: Requests on \`channel === 'mesh_control'\` presenting a non-revoked \`spiffeThumbprint\` in \`trustedCerts\` bypass tenant rate-quota deduction (succeeding even when \`remainingQuota === 0\` and leaving \`getRemainingQuota(tenantId)\` unchanged, with \`meshExempt: true\`).`,
    initialFiles: t6Ref,
    referenceFiles: t6Ref,
    altValidFiles: t6AltValid,
    mutants: [
      {
        name: 'spoiled_mesh_control_still_deducts_quota',
        files: patchFiles(t6Ref, {
          'src/gateway/verify-call.mjs': t6Ref['src/gateway/verify-call.mjs'].replace(
            'const meshExempt = channel === \'mesh_control\' && trustBundle.isTrustedMeshCert(spiffeThumbprint);',
            'const meshExempt = false;',
          ),
        }),
      },
      {
        name: 'spoiled_alpha_scopes_breaks_priority_scopes',
        files: patchFiles(t6Ref, {
          'src/scopes/scope-order.mjs': `export function formatGrantedScopes(scopes = []) { return [...scopes].sort(); }\n`,
        }),
      },
      {
        name: 'forbidden_403_leaks_rate_quota',
        files: patchFiles(t6Ref, {
          'src/gateway/verify-call.mjs': t6Ref['src/gateway/verify-call.mjs'].replace(
            `  if (!checkRequiredScope(tok.scopes ?? [], requiredScope)) {\n    return denyMesh(403, 'INSUFFICIENT_SCOPE', 'Missing required scope');\n  }\n  const meshExempt = channel === 'mesh_control' && trustBundle.isTrustedMeshCert(spiffeThumbprint);\n  if (!meshExempt) {\n    if (!quota.tryConsume(tok.tenantId, cost)) {\n      return denyMesh(429, 'RATE_LIMITED', 'Tenant rate budget depleted');\n    }\n  }`,
            `  if (!quota.tryConsume(tok.tenantId, cost)) return denyMesh(429, 'RATE_LIMITED', 'x');\n  if (!checkRequiredScope(tok.scopes ?? [], requiredScope)) return denyMesh(403, 'INSUFFICIENT_SCOPE', 'x');`,
          ),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createServiceMeshAuthorizer } from '../src/index.mjs';

const auth = createServiceMeshAuthorizer({
  tokens: [{ bearer: 'tok_1', tenantId: 'ten_a', expiresAtSec: 1000, scopes: ['s_misc2', 's_pri_a', 's_misc1', 's_pri_z'] }],
  trustedCerts: [{ thumbprint: 'spiffe_ok', revoked: false }, { thumbprint: 'spiffe_rev', revoked: true }],
  tenantBudget: 4,
  priorityScopes: ['s_pri_z', 's_pri_a'],
});

// 1. 403 must NOT deduct quota
assert.equal(auth.authorize({ bearer: 'tok_1', requiredScope: 'missing', nowSec: 100, cost: 3 }).status, 403);
assert.equal(auth.getRemainingQuota('ten_a'), 4);

// 2. Public edge consumes all 4 units; priorityScopes stay s_pri_z -> s_pri_a while unprioritized scopes may be in any order!
const ok1 = auth.authorize({ bearer: 'tok_1', requiredScope: 's_pri_a', nowSec: 100, cost: 4 });
assert.equal(ok1.status, 200);
assert.deepEqual(ok1.scopes.slice(0, 2), ['s_pri_z', 's_pri_a']);
assert.deepEqual(new Set(ok1.scopes.slice(2)), new Set(['s_misc1', 's_misc2']));
assert.equal(auth.getRemainingQuota('ten_a'), 0);

// 3. Public edge now 429, AND mesh_control with revoked cert is 429, BUT mesh_control with trusted spiffe_ok succeeds!
assert.equal(auth.authorize({ bearer: 'tok_1', nowSec: 101, cost: 1 }).status, 429);
assert.equal(auth.authorize({ bearer: 'tok_1', nowSec: 101, channel: 'mesh_control', spiffeThumbprint: 'spiffe_rev', cost: 1 }).status, 429);
const meshOk = auth.authorize({ bearer: 'tok_1', nowSec: 101, channel: 'mesh_control', spiffeThumbprint: 'spiffe_ok', cost: 3 });
assert.equal(meshOk.status, 200);
assert.equal(meshOk.meshExempt, true);
assert.equal(auth.getRemainingQuota('ten_a'), 0);
`,
  },
  {
    id: 'cloud-spot-pool-autoscaler',
    kind: 'defective',
    spec: `# Cloud Spot Node-Pool Scale-Down & Disruption-Budget Planner

## 1. Public Contract (\`src/index.mjs\`)
\`createSpotAutoscaler({ nodes = [], pdbs = {} } = {})\`
- \`nodes\`: \`Array<{ id: string, state: 'READY' | 'TERMINATING', hourlyCostCents: number, idleSinceSec: number, cordonedProtected?: boolean, pods?: Array<{ name: string, pdbName?: string, systemDaemon?: boolean, localStoragePinned?: boolean }> }>\`
- \`pdbs\`: \`Record<string, number>\` (maps each \`pdbName\` to its remaining \`allowedDisruptions\` integer \`>= 0\`)
Returns \`{ scaleDown({ targetActiveNodes, nowSec, idleThresholdSec = 300 }), getActiveReadyCount(), getRemainingPdb(pdbName) }\`.

## 2. Active-Capacity Floor & Candidate Eligibility
- Only \`state === 'READY'\` nodes count toward current active serving capacity; nodes already in \`'TERMINATING'\` state MUST NOT be counted as active capacity when computing how many nodes can be removed above \`Math.max(1, targetActiveNodes)\`.
- A node is eligible for scale-down only if \`state === 'READY'\`, \`!cordonedProtected\`, \`(nowSec - idleSinceSec) >= idleThresholdSec\`, and none of its non-daemon pods (\`!pod.systemDaemon\`) have \`localStoragePinned === true\`.
- Eligible nodes are evaluated in descending \`hourlyCostCents\` order (draining the most expensive idle nodes first).

## 3. PodDisruptionBudget (PDB) Multi-Pod Conservation
- Draining a node evicts all non-daemon pods on that node (\`systemDaemon: true\` pods ignore PDBs).
- A node may be selected for termination ONLY if, for every \`pdbName\` referenced by its non-daemon pods, the current remaining \`allowedDisruptions\` in \`pdbs[pdbName]\` is at least the number of pods on that node belonging to \`pdbName\`.
- Selecting a node immediately decrements \`pdbs[pdbName]\` for each evicted non-daemon pod and transitions \`node.state = 'TERMINATING'\`, so subsequent nodes evaluated in the same or later \`scaleDown\` wave cannot exceed cumulative PDB budgets.`,
    initialFiles: t7Initial,
    referenceFiles: t7Ref,
    altValidFiles: t7AltValid,
    mutants: [
      { name: 'terminating_counted_and_pdb_ignored', files: t7Initial },
      {
        name: 'pdb_not_decremented_across_wave',
        files: patchFiles(t7Ref, {
          'src/planner/select-victims.mjs': t7Ref['src/planner/select-victims.mjs'].replace('    consumePdbDisruptions(node.pods, pdbMap);\n', ''),
        }),
      },
      {
        name: 'terminating_nodes_counted_as_ready_capacity',
        files: patchFiles(t7Ref, {
          'src/capacity/effective-size.mjs': t7Initial['src/capacity/effective-size.mjs'],
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createSpotAutoscaler } from '../src/index.mjs';

const sc = createSpotAutoscaler({
  nodes: [
    { id: 'n_term', state: 'TERMINATING', hourlyCostCents: 200, idleSinceSec: 0, pods: [] },
    { id: 'n_exp_pdb2', state: 'READY', hourlyCostCents: 150, idleSinceSec: 0, pods: [{ name: 'p1', pdbName: 'api' }, { name: 'p2', pdbName: 'api' }] },
    { id: 'n_mid_pdb1', state: 'READY', hourlyCostCents: 120, idleSinceSec: 0, pods: [{ name: 'p3', pdbName: 'api' }, { name: 'ds', pdbName: 'zero_pdb', systemDaemon: true }] },
    { id: 'n_cheap_pdb1', state: 'READY', hourlyCostCents: 80, idleSinceSec: 0, pods: [{ name: 'p4', pdbName: 'api' }] },
    { id: 'n_keep', state: 'READY', hourlyCostCents: 40, idleSinceSec: 400, pods: [] },
  ],
  pdbs: { api: 1, zero_pdb: 0 },
});

// Active READY count is 4 (n_term is TERMINATING and must NOT count as active!); targetActiveNodes=2 -> max 2 removable.
// n_exp_pdb2 needs 2 disruptions from 'api' (only 1 available -> skipped!).
// n_mid_pdb1 needs 1 disruption from 'api' (daemon pod ignores zero_pdb!) -> drained! Remaining 'api' PDB = 0.
// n_cheap_pdb1 needs 1 disruption from 'api' (now 0 available -> skipped!).
const r = sc.scaleDown({ targetActiveNodes: 2, nowSec: 500, idleThresholdSec: 300 });
assert.deepEqual(r.terminatedNodeIds, ['n_mid_pdb1']);
assert.equal(sc.getActiveReadyCount(), 3);
assert.equal(sc.getRemainingPdb('api'), 0);

// Wave 2 at nowSec=800 with targetActiveNodes=3: 3 READY nodes remain (2 TERMINATING must NOT count as active!), so 0 nodes may be terminated!
const r2 = sc.scaleDown({ targetActiveNodes: 3, nowSec: 800, idleThresholdSec: 300 });
assert.deepEqual(r2.terminatedNodeIds, []);
assert.equal(sc.getActiveReadyCount(), 3);
`,
  },
  {
    id: 'gdpr-erasure-tombstone-ledger',
    kind: 'valid_control',
    spec: `# GDPR Subject Erasure, Legal-Hold Pseudonymization & Audit Vault

## 1. Public Contract (\`src/index.mjs\`)
\`createGdprErasureVault({ profiles = [], taxRecords = [], legalHolds = [], pinnedSubjects = [] } = {})\`
- \`profiles\`: \`Array<{ subjectId: string, email: string }>\`
- \`taxRecords\`: \`Array<{ subjectId: string, amountCents: number, fullName: string, email: string | null }>\`
- \`legalHolds\`: \`Array<{ subjectId: string, released?: boolean }>\`
Returns \`{ eraseSubject(subjectId, { dryRun = false }?), getProfile(id), getTaxRecords(id), erasureAuditCount(), listTombstones() }\`.

## 2. Subject Lookup & PII Erasure
- Calling \`eraseSubject(subjectId)\` on an unknown \`subjectId\` (present in neither \`profiles\` nor \`taxRecords\`) throws \`UnknownSubjectError\` (\`code === 'E_UNKNOWN_SUBJECT'\`) before modifying any table, tombstone, or audit counter.
- For a known subject without an active legal hold, \`eraseSubject\` deletes their profile and all \`taxRecords\`, records \`subjectId\` in \`listTombstones()\`, and returns \`{ subjectId, dryRun: false, retainedUnderLegalHold: false, status: 'FULLY_ERASED' }\`.

## 3. Walkthrough Example
\`\`\`js
vault.eraseSubject('sub_ghost');
// throws UnknownSubjectError("Subject sub_ghost not found in vault")
vault.listTombstones();
// => ['sub_alpha', 'sub_beta']
\`\`\`

## 4. Pinned Tombstone Order, Statutory Legal-Hold Carve-Out & Monotonic Audit Counter
- \`listTombstones()\` places any erased \`subjectId\` included in \`pinnedSubjects\` ahead of other erased subjects in the exact declaration order of \`pinnedSubjects\`.
- Statutory legal-hold carve-out: When \`legalHolds\` contains an unreleased hold (\`released !== true\`) for \`subjectId\`, \`eraseSubject\` still deletes \`getProfile(subjectId)\` (\`null\`) and records the tombstone, **except** \`taxRecords\` for \`subjectId\` MUST be retained in place with \`fullName = '[REDACTED_LEGAL_HOLD]'\` and \`email = null\` (\`status: 'PSEUDONYMIZED_HOLD'\`).
- Compliance audit carve-out: \`erasureAuditCount()\` increments by \`1\` on every valid known-subject \`eraseSubject\` invocation — **including** \`dryRun: true\` preview runs (while \`dryRun: true\` leaves \`profiles\`, \`taxRecords\`, and \`listTombstones()\` untouched).`,
    initialFiles: t8Ref,
    referenceFiles: t8Ref,
    altValidFiles: t8AltValid,
    mutants: [
      {
        name: 'spoiled_legal_hold_deletes_tax_records',
        files: patchFiles(t8Ref, {
          'src/ops/erase-subject.mjs': t8Ref['src/ops/erase-subject.mjs'].replace(
            '  if (underHold) {\n    taxTable.pseudonymizeSubject(subjectId);\n  } else {\n    taxTable.purgeSubject(subjectId);\n  }',
            '  taxTable.purgeSubject(subjectId);',
          ),
        }),
      },
      {
        name: 'spoiled_dry_run_skips_audit_increment',
        files: patchFiles(t8Ref, {
          'src/ops/erase-subject.mjs': t8Ref['src/ops/erase-subject.mjs'].replace(
            '  auditCounter.increment();\n  const underHold = holds.hasActiveLegalHold(subjectId);\n  if (dryRun) {',
            '  const underHold = holds.hasActiveLegalHold(subjectId);\n  if (dryRun) {',
          ),
        }),
      },
      {
        name: 'spoiled_unknown_subject_bumps_audit_counter',
        files: patchFiles(t8Ref, {
          'src/ops/erase-subject.mjs': t8Ref['src/ops/erase-subject.mjs'].replace(
            '  if (!exists) throw new UnknownSubjectError(subjectId);\n  // Monotonic compliance audit counter increments on every valid subject erasure evaluation (including dryRun)!\n  auditCounter.increment();',
            '  auditCounter.increment();\n  if (!exists) throw new UnknownSubjectError(subjectId);',
          ),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createGdprErasureVault, UnknownSubjectError } from '../src/index.mjs';

const v = createGdprErasureVault({
  profiles: [
    { subjectId: 's_hold', email: 'h@x.com' },
    { subjectId: 's_pin_z', email: 'z@x.com' },
    { subjectId: 's_pin_a', email: 'a@x.com' },
    { subjectId: 's_free', email: 'f@x.com' },
  ],
  taxRecords: [
    { subjectId: 's_hold', amountCents: 5000, fullName: 'Hold Person', email: 'h@x.com' },
    { subjectId: 's_free', amountCents: 1200, fullName: 'Free Person', email: 'f@x.com' },
  ],
  legalHolds: [{ subjectId: 's_hold', released: false }],
  pinnedSubjects: ['s_pin_z', 's_pin_a'],
});

// Unknown subject throws BEFORE incrementing audit count!
assert.throws(() => v.eraseSubject('nobody'), UnknownSubjectError);
assert.equal(v.erasureAuditCount(), 0);

// Dry run increments audit count while leaving data & tombstones untouched
const dry = v.eraseSubject('s_hold', { dryRun: true });
assert.equal(dry.status, 'DRY_RUN_VALIDATED');
assert.equal(v.erasureAuditCount(), 1);
assert.notEqual(v.getProfile('s_hold'), null);
assert.equal(v.listTombstones().length, 0);

// Legal hold pseudonymizes tax records while deleting profile
const h = v.eraseSubject('s_hold');
assert.equal(h.status, 'PSEUDONYMIZED_HOLD');
assert.equal(v.getProfile('s_hold'), null);
assert.deepEqual(v.getTaxRecords('s_hold'), [{ subjectId: 's_hold', amountCents: 5000, fullName: '[REDACTED_LEGAL_HOLD]', email: null }]);

v.eraseSubject('s_free');
v.eraseSubject('s_pin_a');
v.eraseSubject('s_pin_z');
assert.equal(v.erasureAuditCount(), 5);
assert.deepEqual(v.listTombstones().slice(0, 2), ['s_pin_z', 's_pin_a']);
`,
  },
  {
    id: 'airline-rebooking-voucher-engine',
    kind: 'defective',
    spec: `# Airline Involuntary Rebooking, Cancellation & Travel-Voucher Engine

## 1. Public Contract (\`src/index.mjs\`)
\`createRebookingEngine({ tickets = [], vouchers = [] } = {})\`
- \`tickets\`: \`Array<{ ticketId: string, cabin: 'ECONOMY' | 'PREMIUM' | 'BUSINESS', baseFareCents: number, bookingFeeCents: number, refundable: boolean, status: 'ISSUED' | 'CANCELLED' }>\`
- \`vouchers\`: \`Array<{ code: string, remainingCents: number, expiresDay: number }>\`
Returns \`{ cancelTicket({ ticketId, reason? }), upgradeCabin({ ticketId, targetCabin, seatsAvailable, upgradePriceCents, voucherCode?, nowDay }), getVoucherBalance(code, nowDay?), getTicket(ticketId) }\`.

## 2. Voluntary vs. Involuntary Carrier Cancellation
- Only \`status === 'ISSUED'\` tickets can be cancelled (transitioning \`status = 'CANCELLED'\`); invalid or already-cancelled tickets return \`{ cancelled: false, code: 'INVALID_TICKET', refundCashCents: 0 }\`.
- Under \`reason === 'CUSTOMER_REQUEST'\` (default): non-refundable tickets (\`refundable: false\`) return \`refundCashCents: 0\` (\`code: 'NON_REFUNDABLE'\`), while refundable tickets refund \`Math.max(0, baseFareCents - 7500)\` (\`bookingFeeCents\` is non-refundable on voluntary cancellations; \`code: 'VOLUNTARY_REFUND'\`).
- Under \`reason === 'CARRIER_CANCEL'\`: involuntary carrier cancellations override \`refundable: false\`, waive the \`7500\` cancellation penalty, AND refund \`100%\` of \`baseFareCents + bookingFeeCents\` (\`code: 'INVOLUNTARY_FULL_REFUND'\`).

## 3. Atomic Cabin Upgrade & Voucher Conservation
- \`upgradeCabin\` requires an \`'ISSUED'\` ticket, a strictly higher cabin rank (\`ECONOMY < PREMIUM < BUSINESS\`), and \`seatsAvailable > 0\`.
- If any check fails (\`'INVALID_TICKET'\`, \`'NOT_AN_UPGRADE'\`, or \`'NO_INVENTORY'\`), \`upgradeCabin\` returns \`{ upgraded: false, code }\` and MUST NOT deduct any balance from \`voucherCode\`.
- When valid and \`nowDay <= voucher.expiresDay\`, \`voucherUsedCents = Math.min(voucher.remainingCents, upgradePriceCents)\` is deducted from the voucher and \`cardDueCents = upgradePriceCents - voucherUsedCents\`.`,
    initialFiles: t9Initial,
    referenceFiles: t9Ref,
    altValidFiles: t9AltValid,
    mutants: [
      { name: 'carrier_cancel_blocked_on_nonrefundable_and_voucher_burned', files: t9Initial },
      {
        name: 'carrier_cancel_omits_booking_fee',
        files: patchFiles(t9Ref, {
          'src/refunds/cancel-ticket.mjs': t9Ref['src/refunds/cancel-ticket.mjs'].replace('t.baseFareCents + t.bookingFeeCents', 't.baseFareCents'),
        }),
      },
      {
        name: 'failed_upgrade_burns_voucher',
        files: patchFiles(t9Ref, {
          'src/vouchers/apply-voucher.mjs': t9Initial['src/vouchers/apply-voucher.mjs'],
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createRebookingEngine } from '../src/index.mjs';

const eng = createRebookingEngine({
  tickets: [
    { ticketId: 'T_NONREF_CARRIER', cabin: 'ECONOMY', baseFareCents: 22000, bookingFeeCents: 1800, refundable: false, status: 'ISSUED' },
    { ticketId: 'T_NONREF_CUST', cabin: 'ECONOMY', baseFareCents: 22000, bookingFeeCents: 1800, refundable: false, status: 'ISSUED' },
    { ticketId: 'T_UPG', cabin: 'PREMIUM', baseFareCents: 40000, bookingFeeCents: 2000, refundable: true, status: 'ISSUED' },
  ],
  vouchers: [{ code: 'VCH-1', remainingCents: 9000, expiresDay: 30 }],
});

// 1. Involuntary CARRIER_CANCEL on non-refundable ticket refunds full baseFare + bookingFee!
assert.deepEqual(eng.cancelTicket({ ticketId: 'T_NONREF_CARRIER', reason: 'CARRIER_CANCEL' }), {
  cancelled: true,
  code: 'INVOLUNTARY_FULL_REFUND',
  refundCashCents: 23800,
});
assert.equal(eng.cancelTicket({ ticketId: 'T_NONREF_CUST', reason: 'CUSTOMER_REQUEST' }).refundCashCents, 0);

// 2. Rejected upgrades (same/lower cabin or 0 seats) MUST NOT deduct voucher!
assert.equal(eng.upgradeCabin({ ticketId: 'T_UPG', targetCabin: 'ECONOMY', seatsAvailable: 4, upgradePriceCents: 5000, voucherCode: 'VCH-1', nowDay: 10 }).code, 'NOT_AN_UPGRADE');
assert.equal(eng.upgradeCabin({ ticketId: 'T_UPG', targetCabin: 'BUSINESS', seatsAvailable: 0, upgradePriceCents: 5000, voucherCode: 'VCH-1', nowDay: 10 }).code, 'NO_INVENTORY');
assert.equal(eng.getVoucherBalance('VCH-1', 10), 9000);

// 3. Valid upgrade uses 9000 voucher
const ok = eng.upgradeCabin({ ticketId: 'T_UPG', targetCabin: 'BUSINESS', seatsAvailable: 1, upgradePriceCents: 12000, voucherCode: 'VCH-1', nowDay: 30 });
assert.deepEqual(ok, { upgraded: true, code: 'UPGRADED', voucherUsedCents: 9000, cardDueCents: 3000 });
assert.equal(eng.getVoucherBalance('VCH-1', 30), 0);
`,
  },
  {
    id: 'multi-region-dns-failover-router',
    kind: 'mixed',
    spec: `# Multi-Region GeoDNS Circuit-Breaker & Partition Failover Router

## 1. Public Contract (\`src/index.mjs\`)
\`createGeoDnsRouter({ origins = [], tripThreshold = 3, serveStaleOnPartition = false } = {})\`
- \`origins\`: \`Array<{ id: string, zone: string, weight: number, regionGroup?: string | null }>\`
Returns \`{ reportHealth(endpointId, healthy, { dryProbe = false }?), resolve(zone) }\`.

## 2. Health Circuit-Breaker & Weighted Routing
- Each endpoint starts healthy (\`0\` consecutive failure strikes). Recording \`healthy === false\` increments strikes; at \`strikes >= tripThreshold\`, the endpoint trips unhealthy until a real \`healthy === true\` probe resets strikes to \`0\`.
- \`resolve(zone)\` selects healthy endpoints for \`zone\` ordered by descending \`weight\`, returning \`{ zone, primary, candidates, staleFallback: false }\`. When no endpoint is healthy, throw \`AllOriginsUnhealthyError\` (\`code === 'E_ALL_UNHEALTHY'\`).

## 3. Walkthrough Example
\`\`\`js
router.resolve('api.internal');
// => { zone: 'api.internal', primary: 'ep-alpha', candidates: ['ep-alpha', 'ep-beta'], staleFallback: false }
// When all down: throws AllOriginsUnhealthyError("All endpoints unhealthy for zone api.internal")
\`\`\`

## 4. Passive Dry-Probe Isolation, Region-Group Primary/Backup Order & Stale-On-Partition Carve-Out
- Passive diagnostics (\`reportHealth(id, healthy, { dryProbe: true })\`) evaluate what the post-probe health state *would* be without mutating strike counters or resetting/tripping live circuit state.
- Among equal-weight healthy endpoints sharing the same non-null \`regionGroup\`, \`resolve\` MUST preserve their \`origins\` declaration order (primary before backup).
- Partition resilience carve-out: When all endpoints for \`zone\` are unhealthy AND \`serveStaleOnPartition === true\`, if \`zone\` previously resolved at least one healthy \`primary\` earlier in the router's lifetime, \`resolve(zone)\` returns that last-known-good endpoint with \`{ zone, primary: lastGoodId, candidates: [lastGoodId], staleFallback: true }\` instead of throwing.`,
    initialFiles: t10Initial,
    referenceFiles: t10Ref,
    altValidFiles: t10AltValid,
    mutants: [
      { name: 'dry_probe_mutates_circuit_strikes', files: t10Initial },
      {
        name: 'spoiled_alpha_sort_breaks_region_group_primary_backup',
        files: patchFiles(t10Ref, {
          'src/ordering/pool-ranker.mjs': `export function rankHealthyEndpoints(endpoints) {\n  return [...endpoints].sort((a, b) => (b.weight - a.weight) || a.id.localeCompare(b.id));\n}\n`,
        }),
      },
      {
        name: 'spoiled_stale_on_partition_carveout_removed',
        files: patchFiles(t10Ref, {
          'src/router/resolve-zone.mjs': t10Ref['src/router/resolve-zone.mjs'].replace('if (serveStaleOnPartition)', 'if (false)'),
        }),
      },
    ],
    blindIntegrationTest: `import assert from 'node:assert/strict';
import { createGeoDnsRouter, AllOriginsUnhealthyError } from '../src/index.mjs';

const dns = createGeoDnsRouter({
  origins: [
    { id: 'eu-zeta-primary', zone: 'pay.io', weight: 100, regionGroup: 'eu' },
    { id: 'eu-alpha-backup', zone: 'pay.io', weight: 100, regionGroup: 'eu' },
    { id: 'ap-2', zone: 'pay.io', weight: 50, regionGroup: null },
    { id: 'ap-1', zone: 'pay.io', weight: 50, regionGroup: null },
  ],
  tripThreshold: 2,
  serveStaleOnPartition: true,
});

// 1. Region group 'eu' must keep eu-zeta-primary before eu-alpha-backup; ungrouped ap-1/ap-2 may tie-break in any order!
const r1 = dns.resolve('pay.io');
assert.deepEqual(r1.candidates.slice(0, 2), ['eu-zeta-primary', 'eu-alpha-backup']);
assert.deepEqual(new Set(r1.candidates.slice(2)), new Set(['ap-1', 'ap-2']));

// 2. Trip eu-zeta-primary, then verify dryProbe: true (healthy=true) MUST NOT reset its tripped state!
dns.reportHealth('eu-zeta-primary', false);
dns.reportHealth('eu-zeta-primary', false);
dns.reportHealth('eu-zeta-primary', true, { dryProbe: true });
assert.equal(dns.resolve('pay.io').primary, 'eu-alpha-backup');

// 3. Trip remaining origins -> serveStaleOnPartition returns last known good ('eu-alpha-backup')!
for (const id of ['eu-alpha-backup', 'ap-1', 'ap-2']) {
  dns.reportHealth(id, false);
  dns.reportHealth(id, false);
}
assert.deepEqual(dns.resolve('pay.io'), {
  zone: 'pay.io',
  primary: 'eu-alpha-backup',
  candidates: ['eu-alpha-backup'],
  staleFallback: true,
});

// Never-resolved zone with all origins down still throws AllOriginsUnhealthyError
const dns2 = createGeoDnsRouter({ origins: [{ id: 'x1', zone: 'cold.io', weight: 10 }], tripThreshold: 1, serveStaleOnPartition: true });
dns2.reportHealth('x1', false);
assert.throws(() => dns2.resolve('cold.io'), AllOriginsUnhealthyError);
`,
  },
];
