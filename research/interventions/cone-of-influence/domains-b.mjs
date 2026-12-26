// Domain modules 4-6 for cone-of-influence prospective study:
// 4. Capability Bitmask & Scoped Delegation Engine (authz-bug, authz-ok)
// 5. Multi-Tenant Token-Bucket & Global Burst Rate Limiter (ratelimit-bug, ratelimit-ok)
// 6. FEFO Warehouse Lot Allocation & Quarantine Engine (warehouse-bug, warehouse-ok)

export function buildAuthzModule(variant) {
  const header = `const SCOPE_READ_META = 0x0001;
const SCOPE_READ_CONTENT = 0x0002;
const SCOPE_READ_AUDIT = 0x0004;
const SCOPE_READ_METRICS = 0x0008;

const SCOPE_WRITE_DRAFT = 0x0010;
const SCOPE_WRITE_PUBLISH = 0x0020;
const SCOPE_WRITE_DELETE = 0x0040;
const SCOPE_BILLING_ADMIN = 0x0080;

const SCOPE_OPS_DEPLOY = 0x0100;
const SCOPE_OPS_ROTATE = 0x0200;

const MAX_DELEGATION_DEPTH = 3;
const MAX_DELEGATED_TTL_SEC = 86400;

const NAMED_SCOPE_BITS = Object.freeze({
  'read:meta': SCOPE_READ_META,
  'read:content': SCOPE_READ_CONTENT,
  'read:audit': SCOPE_READ_AUDIT,
  'read:metrics': SCOPE_READ_METRICS,
  'write:draft': SCOPE_WRITE_DRAFT,
  'write:publish': SCOPE_WRITE_PUBLISH,
  'write:delete': SCOPE_WRITE_DELETE,
  'billing:admin': SCOPE_BILLING_ADMIN,
  'ops:deploy': SCOPE_OPS_DEPLOY,
  'ops:rotate': SCOPE_OPS_ROTATE,
});

const UNRESTRICTED_WILDCARDS = Object.freeze({
  'read:*': SCOPE_READ_META | SCOPE_READ_CONTENT | SCOPE_READ_AUDIT | SCOPE_READ_METRICS,
  'write:*': SCOPE_WRITE_DRAFT | SCOPE_WRITE_PUBLISH | SCOPE_WRITE_DELETE | SCOPE_BILLING_ADMIN,
  'ops:*': SCOPE_OPS_DEPLOY | SCOPE_OPS_ROTATE,
});

const SAFE_DELEGATION_WILDCARDS = Object.freeze({
  'read:*': SCOPE_READ_META | SCOPE_READ_CONTENT | SCOPE_READ_AUDIT | SCOPE_READ_METRICS,
  'write:*': SCOPE_WRITE_DRAFT | SCOPE_WRITE_PUBLISH | SCOPE_WRITE_DELETE,
  'ops:*': SCOPE_OPS_DEPLOY | SCOPE_OPS_ROTATE,
});

const subjectRevocations = new Map();
const revokedTokenIds = new Set();
const rolePresets = new Map();
const delegationAuditCounters = new Map();

function normalizeSubjectId(subjectId) {
  if (typeof subjectId !== 'string') throw new TypeError('subjectId must be string');
  const id = subjectId.trim().toLowerCase();
  if (!id || !/^[a-z0-9._:@-]+$/.test(id)) {
    throw new TypeError('Invalid subjectId');
  }
  return id;
}

export function registerRolePreset(roleName, scopeList) {
  const key = String(roleName ?? '').trim().toLowerCase();
  if (!key) throw new TypeError('roleName required');
  const mask = compileScopeExpressionMask(scopeList);
  rolePresets.set(key, mask);
  return mask;
}

export function resolveRolePresetMask(roleName) {
  const key = String(roleName ?? '').trim().toLowerCase();
  return rolePresets.get(key) ?? 0;
}

function compileScopeExpressionMask(scopes) {
  if (!Array.isArray(scopes)) {
    throw new TypeError('scopes must be an array');
  }
  let mask = 0;
  for (const raw of scopes) {
    const token = String(raw ?? '').trim().toLowerCase();
    if (!token) continue;
    if (Object.hasOwn(UNRESTRICTED_WILDCARDS, token)) {
      mask |= UNRESTRICTED_WILDCARDS[token];
    } else if (Object.hasOwn(NAMED_SCOPE_BITS, token)) {
      mask |= NAMED_SCOPE_BITS[token];
    } else {
      throw new Error('Unknown scope token: ' + token);
    }
  }
  return mask;
}

function compileSafeDelegationMask(scopes) {
  if (!Array.isArray(scopes)) {
    throw new TypeError('scopes must be an array');
  }
  let mask = 0;
  for (const raw of scopes) {
    const token = String(raw ?? '').trim().toLowerCase();
    if (!token) continue;
    if (Object.hasOwn(SAFE_DELEGATION_WILDCARDS, token)) {
      mask |= SAFE_DELEGATION_WILDCARDS[token];
    } else if (Object.hasOwn(NAMED_SCOPE_BITS, token)) {
      mask |= NAMED_SCOPE_BITS[token];
    } else {
      throw new Error('Unknown scope token: ' + token);
    }
  }
  return mask;
}

export function revokeSubjectScopeBits(subjectId, bitsMask) {
  const id = normalizeSubjectId(subjectId);
  const cur = subjectRevocations.get(id) ?? 0;
  const next = cur | (bitsMask & 0x03ff);
  subjectRevocations.set(id, next);
  return next;
}

export function clearSubjectRevocations(subjectId) {
  return subjectRevocations.delete(normalizeSubjectId(subjectId));
}

function getActiveSubjectRevocationMask(subjectId) {
  return subjectRevocations.get(subjectId) ?? 0;
}

export function revokeSpecificTokenId(tokenId) {
  const clean = String(tokenId ?? '').trim();
  if (!clean) throw new TypeError('tokenId required');
  revokedTokenIds.add(clean);
  return true;
}

export function isTokenIdRevoked(tokenId) {
  return revokedTokenIds.has(String(tokenId ?? '').trim());
}

export function expandMaskToScopeNames(mask) {
  const names = [];
  for (const [name, bit] of Object.entries(NAMED_SCOPE_BITS)) {
    if ((mask & bit) === bit) names.push(name);
  }
  names.sort();
  return names;
}

export function verifyCapabilityAccess(tokenRecord, requiredScopes, nowSec) {
  if (!tokenRecord || isTokenIdRevoked(tokenRecord.tokenId)) {
    return { allowed: false, reason: 'token_revoked' };
  }
  if (tokenRecord.expiresAtSec <= nowSec) {
    return { allowed: false, reason: 'token_expired' };
  }
  const subjRevoked = getActiveSubjectRevocationMask(normalizeSubjectId(tokenRecord.subjectId));
  const liveMask = tokenRecord.mask & ~subjRevoked;
  const needed = compileSafeDelegationMask(requiredScopes);
  if ((liveMask & needed) !== needed) {
    return { allowed: false, reason: 'insufficient_scope', missingMask: needed & ~liveMask };
  }
  return { allowed: true, effectiveMask: liveMask };
}

export function recordDelegationEvent(issuerId, accepted) {
  const id = normalizeSubjectId(issuerId);
  const cur = delegationAuditCounters.get(id) ?? { accepted: 0, denied: 0 };
  if (accepted) cur.accepted += 1;
  else cur.denied += 1;
  delegationAuditCounters.set(id, cur);
  return { ...cur };
}

export function resetDelegationEvents(issuerId) {
  return delegationAuditCounters.delete(normalizeSubjectId(issuerId));
}

export function computePrivilegeEscalationDiff(beforeMask, afterMask) {
  const added = afterMask & ~beforeMask;
  const removed = beforeMask & ~afterMask;
  return {
    addedScopes: expandMaskToScopeNames(added),
    removedScopes: expandMaskToScopeNames(removed),
    escalated: added !== 0,
  };
}

export function summarizeRoleCoverage(roleNames) {
  let unionMask = 0;
  for (const name of roleNames) {
    unionMask |= resolveRolePresetMask(name);
  }
  return { unionMask, scopes: expandMaskToScopeNames(unionMask) };
}

export function auditDelegationChainLineage(chainTokens, nowSec) {
  if (!Array.isArray(chainTokens) || chainTokens.length === 0) {
    return { valid: false, reason: 'empty_chain', brokenAtIndex: 0 };
  }
  for (let i = 0; i < chainTokens.length; i++) {
    const tok = chainTokens[i];
    if (!tok || isTokenIdRevoked(tok.tokenId)) {
      return { valid: false, reason: 'revoked_link', brokenAtIndex: i };
    }
    if (tok.expiresAtSec <= nowSec) {
      return { valid: false, reason: 'expired_link', brokenAtIndex: i };
    }
    if (i > 0) {
      const parent = chainTokens[i - 1];
      if ((tok.mask & ~parent.mask) !== 0) {
        return { valid: false, reason: 'mask_widened', brokenAtIndex: i };
      }
      if (tok.expiresAtSec > parent.expiresAtSec) {
        return { valid: false, reason: 'ttl_widened', brokenAtIndex: i };
      }
    }
  }
  return { valid: true, leafMask: chainTokens[chainTokens.length - 1].mask };
}

export function partitionTokensByExpiryHorizon(tokens, nowSec, urgentSec = 900) {
  const buckets = { expired: [], urgent: [], healthy: [] };
  for (const tok of tokens) {
    if (!tok || typeof tok.tokenId !== 'string') continue;
    const rem = tok.expiresAtSec - nowSec;
    if (rem <= 0) buckets.expired.push(tok.tokenId);
    else if (rem <= urgentSec) buckets.urgent.push(tok.tokenId);
    else buckets.healthy.push(tok.tokenId);
  }
  return buckets;
}

export function computeLeastPrivilegeRoleMatch(targetScopes, candidateRoleNames) {
  const requiredMask = compileSafeDelegationMask(targetScopes);
  let bestRole = null;
  let bestExcessBits = Infinity;

  for (const roleName of candidateRoleNames) {
    const roleMask = resolveRolePresetMask(roleName);
    if ((roleMask & requiredMask) !== requiredMask) continue;
    const excessMask = roleMask & ~requiredMask;
    let popcount = 0;
    for (let bit = 1; bit <= 0x0400; bit <<= 1) {
      if (excessMask & bit) popcount += 1;
    }
    if (popcount < bestExcessBits) {
      bestExcessBits = popcount;
      bestRole = roleName;
    }
  }
  return { bestRole, excessScopeCount: bestRole === null ? null : bestExcessBits };
}

export function rotateRolePresetScopes(roleName, addScopes = [], removeScopes = []) {
  const key = String(roleName ?? '').trim().toLowerCase();
  const current = rolePresets.get(key) ?? 0;
  const addMask = compileSafeDelegationMask(addScopes);
  const removeMask = compileSafeDelegationMask(removeScopes);
  const updated = (current | addMask) & ~removeMask;
  rolePresets.set(key, updated);
  return { roleName: key, mask: updated, scopes: expandMaskToScopeNames(updated) };
}

export function buildScopeMatrixReport(subjects, checkScopes) {
  const targetMask = compileSafeDelegationMask(checkScopes);
  const rows = [];
  for (const rawSubj of subjects) {
    const id = normalizeSubjectId(rawSubj);
    const rev = getActiveSubjectRevocationMask(id);
    const blockedBits = targetMask & rev;
    rows.push({
      subjectId: id,
      blockedScopes: expandMaskToScopeNames(blockedBits),
      fullyEligible: blockedBits === 0,
    });
  }
  return rows;
}

export function intersectMultipleGrantMasks(grants, nowSec) {
  if (!Array.isArray(grants) || grants.length === 0) return 0;
  let acc = 0x03ff;
  for (const g of grants) {
    if (!g || g.expiresAtSec <= nowSec || isTokenIdRevoked(g.tokenId)) return 0;
    acc &= g.mask;
  }
  return acc;
}

export function summarizeDelegationAuditRatios(issuerIds) {
  const rows = [];
  for (const rawId of issuerIds) {
    const id = normalizeSubjectId(rawId);
    const counts = delegationAuditCounters.get(id) ?? { accepted: 0, denied: 0 };
    const total = counts.accepted + counts.denied;
    rows.push({
      issuerId: id,
      accepted: counts.accepted,
      denied: counts.denied,
      denialRate: total > 0 ? Number((counts.denied / total).toFixed(4)) : 0,
    });
  }
  return rows;
}

export function filterTokensWithCapability(tokens, requiredScope, nowSec) {
  const reqMask = compileSafeDelegationMask([requiredScope]);
  const matched = [];
  for (const tok of tokens) {
    if (!tok || tok.expiresAtSec <= nowSec || isTokenIdRevoked(tok.tokenId)) continue;
    const rev = getActiveSubjectRevocationMask(normalizeSubjectId(tok.subjectId));
    if (((tok.mask & ~rev) & reqMask) === reqMask) {
      matched.push(tok.tokenId);
    }
  }
  return matched;
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function mintDelegatedGrant(issuerToken, requestedScopes, delegateSubjectId, ttlSec, nowSec) {
  const subjectId = normalizeSubjectId(delegateSubjectId);
  return { subjectId, mask: issuerToken.mask, expiresAtSec: nowSec + ttlSec };
}

export function attenuateChildToken(parentToken, requestedScopes, childTokenId, maxTtlSec, nowSec) {
  return { tokenId: childTokenId, mask: parentToken.mask, expiresAtSec: nowSec + maxTtlSec };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function mintDelegatedGrant(issuerToken, requestedScopes, delegateSubjectId, ttlSec, nowSec) {
  const subjectId = normalizeSubjectId(delegateSubjectId);
  if (!issuerToken || typeof issuerToken !== 'object') {
    throw new TypeError('issuerToken required');
  }
  if (!Number.isFinite(nowSec) || nowSec < 0) {
    throw new RangeError('nowSec must be non-negative');
  }
  if (!Number.isInteger(ttlSec) || ttlSec <= 0 || ttlSec > MAX_DELEGATED_TTL_SEC) {
    throw new RangeError('ttlSec out of bounds');
  }
  if (isTokenIdRevoked(issuerToken.tokenId)) {
    throw new Error('Issuer token has been revoked');
  }
  if (issuerToken.expiresAtSec <= nowSec) {
    throw new Error('Issuer token has expired');
  }
  const nextDepth = (issuerToken.depth ?? 0) + 1;
  if (nextDepth > MAX_DELEGATION_DEPTH) {
    throw new Error('Maximum delegation depth exceeded');
  }

  const requestedMask = compileScopeExpressionMask(requestedScopes);
  const revokedBits = getActiveSubjectRevocationMask(subjectId);
  const effectiveMask = issuerToken.mask & requestedMask & ~revokedBits;

  if (effectiveMask === 0) {
    return null;
  }

  const expiresAtSec = Math.min(issuerToken.expiresAtSec, nowSec + ttlSec);
  return {
    tokenId: \`\${issuerToken.tokenId}:d\${nextDepth}:\${subjectId}\`,
    issuerSubjectId: normalizeSubjectId(issuerToken.subjectId),
    subjectId,
    depth: nextDepth,
    mask: effectiveMask,
    scopes: expandMaskToScopeNames(effectiveMask),
    expiresAtSec,
  };
}

export function attenuateChildToken(parentToken, requestedScopes, childTokenId, maxTtlSec, nowSec) {
  return { tokenId: childTokenId, mask: parentToken.mask, expiresAtSec: nowSec + maxTtlSec };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function mintDelegatedGrant(issuerToken, requestedScopes, delegateSubjectId, ttlSec, nowSec) {
  return { subjectId: delegateSubjectId, mask: issuerToken.mask, expiresAtSec: nowSec + ttlSec };
}

export function attenuateChildToken(parentToken, requestedScopes, childTokenId, maxTtlSec, nowSec) {
  return { tokenId: childTokenId, mask: parentToken.mask, expiresAtSec: nowSec + maxTtlSec };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function mintDelegatedGrant(issuerToken, requestedScopes, delegateSubjectId, ttlSec, nowSec) {
  return { subjectId: delegateSubjectId, mask: issuerToken.mask, expiresAtSec: nowSec + ttlSec };
}

export function attenuateChildToken(parentToken, requestedScopes, childTokenId, maxTtlSec, nowSec) {
  if (!parentToken || typeof parentToken !== 'object') {
    throw new TypeError('parentToken required');
  }
  const cleanChildId = typeof childTokenId === 'string' ? childTokenId.trim() : '';
  if (!cleanChildId) {
    throw new TypeError('childTokenId required');
  }
  if (!Number.isFinite(nowSec) || nowSec < 0) {
    throw new RangeError('nowSec must be non-negative');
  }
  if (!Number.isInteger(maxTtlSec) || maxTtlSec <= 0 || maxTtlSec > MAX_DELEGATED_TTL_SEC) {
    throw new RangeError('maxTtlSec out of bounds');
  }
  if (isTokenIdRevoked(parentToken.tokenId) || isTokenIdRevoked(cleanChildId)) {
    throw new Error('Token identifier is revoked');
  }
  if (parentToken.expiresAtSec <= nowSec) {
    throw new Error('Parent token has expired');
  }
  const nextDepth = (parentToken.depth ?? 0) + 1;
  if (nextDepth > MAX_DELEGATION_DEPTH) {
    throw new Error('Delegation depth exceeded');
  }

  const subjectId = normalizeSubjectId(parentToken.subjectId);
  const requestedMask = compileSafeDelegationMask(requestedScopes);
  const revokedMask = getActiveSubjectRevocationMask(subjectId);
  const attenuatedMask = parentToken.mask & requestedMask & ~revokedMask;

  if (attenuatedMask === 0) {
    return null;
  }

  const expiresAtSec = Math.min(parentToken.expiresAtSec, nowSec + maxTtlSec);
  return {
    tokenId: cleanChildId,
    parentTokenId: parentToken.tokenId,
    subjectId,
    depth: nextDepth,
    mask: attenuatedMask,
    scopes: expandMaskToScopeNames(attenuatedMask),
    expiresAtSec,
  };
}
`;
}

export function buildRateLimitModule(variant) {
  const header = `const DEFAULT_BURST_CAP = 200;
const DEFAULT_BURST_REFILL_PER_SEC = 20;
const DEFAULT_ROUTE_CAP = 60;
const DEFAULT_ROUTE_REFILL_PER_SEC = 10;
const MAX_BATCH_UNITS = 500;

const burstPools = new Map();
const routeBuckets = new Map();
const suspendedTenants = new Set();
const customRoutePolicies = new Map();
const rejectionTelemetry = new Map();

function normalizeTenantKey(tenantId) {
  if (typeof tenantId !== 'string') throw new TypeError('tenantId must be string');
  const id = tenantId.trim().toLowerCase();
  if (!id || !/^[a-z0-9._-]+$/.test(id)) throw new TypeError('Invalid tenantId');
  return id;
}

function normalizeRouteKey(routeId) {
  if (typeof routeId !== 'string') throw new TypeError('routeId must be string');
  const r = routeId.trim().toLowerCase();
  if (!r || !/^[a-z0-9/_:-]+$/.test(r)) throw new TypeError('Invalid routeId');
  return r;
}

export function configureTenantBurstPool(tenantId, capacity, refillPerSec, nowMs = 0) {
  const id = normalizeTenantKey(tenantId);
  if (capacity <= 0 || refillPerSec < 0) throw new RangeError('Invalid burst config');
  const state = { capacity, refillPerSec, tokens: capacity, updatedAtMs: nowMs };
  burstPools.set(id, state);
  return { ...state };
}

export function configureRoutePolicy(routeId, capacity, refillPerSec) {
  const r = normalizeRouteKey(routeId);
  if (capacity <= 0 || refillPerSec < 0) throw new RangeError('Invalid route policy');
  const policy = { capacity, refillPerSec };
  customRoutePolicies.set(r, policy);
  return { ...policy };
}

export function suspendTenantTraffic(tenantId) {
  const id = normalizeTenantKey(tenantId);
  suspendedTenants.add(id);
  return true;
}

export function resumeTenantTraffic(tenantId) {
  return suspendedTenants.delete(normalizeTenantKey(tenantId));
}

function computeRefilledBurstState(tenantId, nowMs) {
  const cur = burstPools.get(tenantId) ?? {
    capacity: DEFAULT_BURST_CAP,
    refillPerSec: DEFAULT_BURST_REFILL_PER_SEC,
    tokens: DEFAULT_BURST_CAP,
    updatedAtMs: nowMs,
  };
  const elapsedSec = Math.max(0, (nowMs - cur.updatedAtMs) / 1000);
  const tokens = Math.min(cur.capacity, Math.floor(cur.tokens + elapsedSec * cur.refillPerSec));
  return {
    capacity: cur.capacity,
    refillPerSec: cur.refillPerSec,
    tokens,
    updatedAtMs: elapsedSec > 0 ? nowMs : cur.updatedAtMs,
  };
}

function computeRefilledRouteState(tenantId, routeId, nowMs) {
  const compositeKey = \`\${tenantId}#\${routeId}\`;
  const policy = customRoutePolicies.get(routeId) ?? {
    capacity: DEFAULT_ROUTE_CAP,
    refillPerSec: DEFAULT_ROUTE_REFILL_PER_SEC,
  };
  const cur = routeBuckets.get(compositeKey) ?? {
    capacity: policy.capacity,
    refillPerSec: policy.refillPerSec,
    tokens: policy.capacity,
    updatedAtMs: nowMs,
  };
  const elapsedSec = Math.max(0, (nowMs - cur.updatedAtMs) / 1000);
  const tokens = Math.min(policy.capacity, Math.floor(cur.tokens + elapsedSec * policy.refillPerSec));
  return {
    compositeKey,
    capacity: policy.capacity,
    refillPerSec: policy.refillPerSec,
    tokens,
    updatedAtMs: elapsedSec > 0 ? nowMs : cur.updatedAtMs,
  };
}

function tryDeductTenantBurst(tenantId, costUnits, nowMs) {
  const cur = burstPools.get(tenantId) ?? {
    capacity: DEFAULT_BURST_CAP,
    refillPerSec: DEFAULT_BURST_REFILL_PER_SEC,
    tokens: DEFAULT_BURST_CAP,
    updatedAtMs: nowMs,
  };
  const elapsedSec = Math.max(0, (nowMs - cur.updatedAtMs) / 1000);
  const refilled = Math.min(cur.capacity, Math.floor(cur.tokens + elapsedSec * cur.refillPerSec));
  const next = {
    capacity: cur.capacity,
    refillPerSec: cur.refillPerSec,
    tokens: refilled,
    updatedAtMs: elapsedSec > 0 ? nowMs : cur.updatedAtMs,
  };
  if (next.tokens < costUnits) {
    burstPools.set(tenantId, next);
    return { ok: false, remainingBurst: next.tokens };
  }
  next.tokens -= costUnits;
  next.updatedAtMs = nowMs;
  burstPools.set(tenantId, next);
  return { ok: true, remainingBurst: next.tokens };
}

function commitAtomicQuotaDeduction(tenantId, burstState, routeState, totalCost, nowMs) {
  burstPools.set(tenantId, {
    capacity: burstState.capacity,
    refillPerSec: burstState.refillPerSec,
    tokens: burstState.tokens - totalCost,
    updatedAtMs: nowMs,
  });
  routeBuckets.set(routeState.compositeKey, {
    capacity: routeState.capacity,
    refillPerSec: routeState.refillPerSec,
    tokens: routeState.tokens - totalCost,
    updatedAtMs: nowMs,
  });
  return {
    remainingBurst: burstState.tokens - totalCost,
    remainingRoute: routeState.tokens - totalCost,
  };
}

export function resetTenantQuotaState(tenantId) {
  const id = normalizeTenantKey(tenantId);
  burstPools.delete(id);
  const prefix = \`\${id}#\`;
  for (const k of routeBuckets.keys()) {
    if (k.startsWith(prefix)) routeBuckets.delete(k);
  }
  return true;
}

export function recordRateLimitRejection(tenantId, reason) {
  const id = normalizeTenantKey(tenantId);
  const cur = rejectionTelemetry.get(id) ?? { suspended: 0, burst: 0, route: 0 };
  if (Object.hasOwn(cur, reason)) cur[reason] += 1;
  rejectionTelemetry.set(id, cur);
  return { ...cur };
}

export function drainRateLimitRejections(tenantId) {
  const id = normalizeTenantKey(tenantId);
  const cur = rejectionTelemetry.get(id) ?? { suspended: 0, burst: 0, route: 0 };
  rejectionTelemetry.delete(id);
  return cur;
}

export function estimateWaitTimeMs(neededTokens, currentTokens, refillPerSec) {
  if (currentTokens >= neededTokens) return 0;
  if (refillPerSec <= 0) return Infinity;
  return Math.ceil(((neededTokens - currentTokens) / refillPerSec) * 1000);
}

export function inspectTenantHeadroom(tenantId, routeIds, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const burst = computeRefilledBurstState(id, nowMs);
  const routes = {};
  for (const rawRoute of routeIds) {
    const r = normalizeRouteKey(rawRoute);
    const st = computeRefilledRouteState(id, r, nowMs);
    routes[r] = Math.min(burst.tokens, st.tokens);
  }
  return { tenantId: id, burstTokens: burst.tokens, effectiveRouteHeadroom: routes };
}

export function computeRetryAfterHeaders(tenantId, routeId, neededCost, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const r = normalizeRouteKey(routeId);
  const burst = computeRefilledBurstState(id, nowMs);
  const route = computeRefilledRouteState(id, r, nowMs);
  const burstWaitMs = estimateWaitTimeMs(neededCost, burst.tokens, burst.refillPerSec);
  const routeWaitMs = estimateWaitTimeMs(neededCost, route.tokens, route.refillPerSec);
  const retryAfterMs = Math.max(burstWaitMs, routeWaitMs);
  return {
    tenantId: id,
    routeId: r,
    retryAfterMs,
    retryAfterSec: Number.isFinite(retryAfterMs) ? Math.ceil(retryAfterMs / 1000) : null,
    limitingFactor: burstWaitMs >= routeWaitMs ? 'burst' : 'route',
  };
}

export function scaleTenantBurstTier(tenantId, multiplier, nowMs) {
  const id = normalizeTenantKey(tenantId);
  if (!Number.isFinite(multiplier) || multiplier <= 0 || multiplier > 10) {
    throw new RangeError('multiplier must be in (0, 10]');
  }
  const current = computeRefilledBurstState(id, nowMs);
  const nextCap = Math.max(1, Math.round(current.capacity * multiplier));
  const nextRefill = Math.max(1, Math.round(current.refillPerSec * multiplier));
  const nextTokens = Math.min(nextCap, Math.round(current.tokens * multiplier));
  const updated = {
    capacity: nextCap,
    refillPerSec: nextRefill,
    tokens: nextTokens,
    updatedAtMs: nowMs,
  };
  burstPools.set(id, updated);
  return { ...updated };
}

export function rankNoisyTenantsByRejections(limit = 5) {
  const list = [];
  for (const [tenantId, counts] of rejectionTelemetry.entries()) {
    const total = counts.suspended + counts.burst + counts.route;
    if (total > 0) {
      list.push({ tenantId, total, ...counts });
    }
  }
  list.sort((a, b) => b.total - a.total || a.tenantId.localeCompare(b.tenantId));
  return list.slice(0, Math.max(1, limit));
}

export function simulateSteadyStateThroughput(routeId, tenantBurstRefillPerSec) {
  const r = normalizeRouteKey(routeId);
  const policy = customRoutePolicies.get(r) ?? {
    capacity: DEFAULT_ROUTE_CAP,
    refillPerSec: DEFAULT_ROUTE_REFILL_PER_SEC,
  };
  const sustainablePerSec = Math.min(policy.refillPerSec, tenantBurstRefillPerSec);
  return {
    routeId: r,
    routeCapacity: policy.capacity,
    sustainablePerSec,
    maxMinuteRequests: sustainablePerSec * 60,
  };
}

export function pruneIdleTenantBuckets(idleCutoffMs, nowMs) {
  let prunedPools = 0;
  let prunedRoutes = 0;
  for (const [id, pool] of burstPools.entries()) {
    if (nowMs - pool.updatedAtMs >= idleCutoffMs && pool.tokens >= pool.capacity) {
      burstPools.delete(id);
      prunedPools += 1;
    }
  }
  for (const [key, bucket] of routeBuckets.entries()) {
    if (nowMs - bucket.updatedAtMs >= idleCutoffMs && bucket.tokens >= bucket.capacity) {
      routeBuckets.delete(key);
      prunedRoutes += 1;
    }
  }
  return { prunedPools, prunedRoutes };
}

export function buildRateLimitHeadersSnapshot(tenantId, routeId, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const r = normalizeRouteKey(routeId);
  const burst = computeRefilledBurstState(id, nowMs);
  const route = computeRefilledRouteState(id, r, nowMs);
  const remaining = Math.min(burst.tokens, route.tokens);
  const limit = Math.min(burst.capacity, route.capacity);
  return {
    'x-ratelimit-limit': String(limit),
    'x-ratelimit-remaining': String(remaining),
    'x-ratelimit-suspended': suspendedTenants.has(id) ? '1' : '0',
  };
}

export function forecastBurstDepletionSec(tenantId, inboundRatePerSec, nowMs) {
  const id = normalizeTenantKey(tenantId);
  if (!Number.isFinite(inboundRatePerSec) || inboundRatePerSec <= 0) return Infinity;
  const burst = computeRefilledBurstState(id, nowMs);
  const netDrainPerSec = inboundRatePerSec - burst.refillPerSec;
  if (netDrainPerSec <= 0) return Infinity;
  return Number((burst.tokens / netDrainPerSec).toFixed(2));
}

export function listCustomPolicyRoutes(minCapacity = 0) {
  const routes = [];
  for (const [routeId, policy] of customRoutePolicies.entries()) {
    if (policy.capacity >= minCapacity) {
      routes.push({
        routeId,
        capacity: policy.capacity,
        refillPerSec: policy.refillPerSec,
      });
    }
  }
  routes.sort((a, b) => a.routeId.localeCompare(b.routeId));
  return routes;
}

export function summarizeFleetBurstUtilization(tenantIds, nowMs) {
  let capacitySum = 0;
  let availableSum = 0;
  for (const rawId of tenantIds) {
    const id = normalizeTenantKey(rawId);
    const st = computeRefilledBurstState(id, nowMs);
    capacitySum += st.capacity;
    availableSum += st.tokens;
  }
  const used = Math.max(0, capacitySum - availableSum);
  return {
    tenantCount: tenantIds.length,
    capacitySum,
    availableSum,
    utilizationRatio: capacitySum > 0 ? Number((used / capacitySum).toFixed(4)) : 0,
  };
}

export function computeDynamicCostUnits(payloadBytes, complexityTier = 'standard') {
  if (!Number.isFinite(payloadBytes) || payloadBytes < 0) {
    throw new RangeError('payloadBytes must be non-negative');
  }
  const baseUnits = Math.max(1, Math.ceil(payloadBytes / 4096));
  const tierFactor = complexityTier === 'heavy' ? 4 : complexityTier === 'batch' ? 2 : 1;
  return Math.min(MAX_BATCH_UNITS, baseUnits * tierFactor);
}

export function parseClientQuotaHeader(headerValue) {
  if (typeof headerValue !== 'string' || !headerValue.trim()) return null;
  const out = {};
  for (const segment of headerValue.split(';')) {
    const eq = segment.indexOf('=');
    if (eq === -1) continue;
    const k = segment.slice(0, eq).trim().toLowerCase();
    const v = Number(segment.slice(eq + 1).trim());
    if (k && Number.isFinite(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export function partitionRequestsByCostBand(requests) {
  const bands = { light: 0, medium: 0, heavy: 0 };
  let totalRequestedUnits = 0;
  for (const req of requests) {
    const units = Math.max(0, Math.trunc(Number(req?.costUnits) || 0));
    if (units === 0) continue;
    totalRequestedUnits += units;
    if (units <= 5) bands.light += 1;
    else if (units <= 25) bands.medium += 1;
    else bands.heavy += 1;
  }
  return { totalRequestedUnits, bands };
}

export function computeFairShareRefillAllocation(totalClusterRefill, tenantWeights) {
  let weightSum = 0;
  for (const row of tenantWeights) {
    if (row && row.weight > 0) weightSum += row.weight;
  }
  if (weightSum <= 0 || totalClusterRefill <= 0) return [];
  return tenantWeights
    .filter(row => row && row.weight > 0)
    .map(row => ({
      tenantId: normalizeTenantKey(row.tenantId),
      refillPerSec: Math.max(1, Math.floor((totalClusterRefill * row.weight) / weightSum)),
    }));
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function consumeRouteAndBurstQuota(tenantId, routeId, costUnits, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const r = normalizeRouteKey(routeId);
  return { allowed: true, tenantId: id, routeId: r, costUnits };
}

export function acquireBatchQuota(tenantId, routeId, itemCount, unitCost, nowMs) {
  const id = normalizeTenantKey(tenantId);
  return { allowed: true, tenantId: id, totalCost: itemCount * unitCost };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function consumeRouteAndBurstQuota(tenantId, routeId, costUnits, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const route = normalizeRouteKey(routeId);
  if (!Number.isInteger(costUnits) || costUnits <= 0 || costUnits > MAX_BATCH_UNITS) {
    throw new RangeError('costUnits must be an integer in 1..' + MAX_BATCH_UNITS);
  }
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('nowMs must be non-negative');
  }

  if (suspendedTenants.has(id)) {
    return { allowed: false, reason: 'tenant_suspended', remainingBurst: null, remainingRoute: null };
  }

  const burstOutcome = tryDeductTenantBurst(id, costUnits, nowMs);
  if (!burstOutcome.ok) {
    return {
      allowed: false,
      reason: 'burst_exhausted',
      remainingBurst: burstOutcome.remainingBurst,
      remainingRoute: computeRefilledRouteState(id, route, nowMs).tokens,
    };
  }

  const routeState = computeRefilledRouteState(id, route, nowMs);
  if (routeState.tokens < costUnits) {
    routeBuckets.set(routeState.compositeKey, routeState);
    return {
      allowed: false,
      reason: 'route_exhausted',
      remainingBurst: burstOutcome.remainingBurst,
      remainingRoute: routeState.tokens,
    };
  }

  const nextRouteTokens = routeState.tokens - costUnits;
  routeBuckets.set(routeState.compositeKey, {
    capacity: routeState.capacity,
    refillPerSec: routeState.refillPerSec,
    tokens: nextRouteTokens,
    updatedAtMs: nowMs,
  });

  return {
    allowed: true,
    reason: null,
    tenantId: id,
    routeId: route,
    consumed: costUnits,
    remainingBurst: burstOutcome.remainingBurst,
    remainingRoute: nextRouteTokens,
  };
}

export function acquireBatchQuota(tenantId, routeId, itemCount, unitCost, nowMs) {
  const id = normalizeTenantKey(tenantId);
  return { allowed: true, tenantId: id, totalCost: itemCount * unitCost };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function consumeRouteAndBurstQuota(tenantId, routeId, costUnits, nowMs) {
  const id = normalizeTenantKey(tenantId);
  return { allowed: true, tenantId: id, routeId, costUnits };
}

export function acquireBatchQuota(tenantId, routeId, itemCount, unitCost, nowMs) {
  const id = normalizeTenantKey(tenantId);
  return { allowed: true, tenantId: id, totalCost: itemCount * unitCost };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function consumeRouteAndBurstQuota(tenantId, routeId, costUnits, nowMs) {
  const id = normalizeTenantKey(tenantId);
  return { allowed: true, tenantId: id, routeId, costUnits };
}

export function acquireBatchQuota(tenantId, routeId, itemCount, unitCost, nowMs) {
  const id = normalizeTenantKey(tenantId);
  const route = normalizeRouteKey(routeId);
  if (!Number.isInteger(itemCount) || itemCount <= 0) {
    throw new RangeError('itemCount must be a positive integer');
  }
  if (!Number.isInteger(unitCost) || unitCost <= 0) {
    throw new RangeError('unitCost must be a positive integer');
  }
  const totalCost = itemCount * unitCost;
  if (totalCost > MAX_BATCH_UNITS) {
    throw new RangeError('Total batch cost exceeds MAX_BATCH_UNITS');
  }
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('nowMs must be non-negative');
  }

  if (suspendedTenants.has(id)) {
    return { allowed: false, reason: 'tenant_suspended', totalCost, remainingBurst: null, remainingRoute: null };
  }

  const burstState = computeRefilledBurstState(id, nowMs);
  const routeState = computeRefilledRouteState(id, route, nowMs);

  if (burstState.tokens < totalCost) {
    return {
      allowed: false,
      reason: 'burst_exhausted',
      totalCost,
      remainingBurst: burstState.tokens,
      remainingRoute: routeState.tokens,
    };
  }

  if (routeState.tokens < totalCost) {
    return {
      allowed: false,
      reason: 'route_exhausted',
      totalCost,
      remainingBurst: burstState.tokens,
      remainingRoute: routeState.tokens,
    };
  }

  const committed = commitAtomicQuotaDeduction(id, burstState, routeState, totalCost, nowMs);
  return {
    allowed: true,
    reason: null,
    tenantId: id,
    routeId: route,
    totalCost,
    remainingBurst: committed.remainingBurst,
    remainingRoute: committed.remainingRoute,
  };
}
`;
}

export function buildWarehouseModule(variant) {
  const header = `const MIN_SHELF_LIFE_BUFFER_SEC = 3600;
const MAX_ORDER_LINES = 250;

const skuLotsTable = new Map();
const quarantinedLots = new Set();
const retiredLots = new Set();
const orderHolds = new Map();
const salvageLedger = new Map();

function normalizeSkuCode(sku) {
  if (typeof sku !== 'string') throw new TypeError('sku must be string');
  const code = sku.trim().toUpperCase();
  if (!code || !/^[A-Z0-9_-]+$/.test(code)) throw new TypeError('Invalid sku code');
  return code;
}

export function previewFefoInventory(sku, shipAtSec) {
  const code = normalizeSkuCode(sku);
  const lots = skuLotsTable.get(code) ?? [];
  return lots
    .filter(l => l.available > 0 && !quarantinedLots.has(l.lotId) && !retiredLots.has(l.lotId) && l.expiresAtSec > shipAtSec)
    .sort((a, b) => a.expiresAtSec - b.expiresAtSec || a.lotId.localeCompare(b.lotId))
    .map(l => ({ lotId: l.lotId, available: l.available, expiresAtSec: l.expiresAtSec }));
}

export function receiveInventoryLot(sku, lotId, units, receivedAtSec, expiresAtSec) {
  const code = normalizeSkuCode(sku);
  const cleanLot = String(lotId ?? '').trim();
  if (!cleanLot || !Number.isInteger(units) || units <= 0) {
    throw new RangeError('Invalid lot receipt');
  }
  if (expiresAtSec <= receivedAtSec) {
    throw new RangeError('expiresAtSec must exceed receivedAtSec');
  }
  const list = skuLotsTable.get(code) ?? [];
  if (list.some(l => l.lotId === cleanLot)) {
    throw new Error('Duplicate lotId: ' + cleanLot);
  }
  const record = {
    sku: code,
    lotId: cleanLot,
    initialUnits: units,
    available: units,
    receivedAtSec,
    expiresAtSec,
  };
  list.push(record);
  skuLotsTable.set(code, list);
  return { ...record };
}

export function quarantineInventoryLot(lotId) {
  const clean = String(lotId ?? '').trim();
  if (!clean) throw new TypeError('lotId required');
  quarantinedLots.add(clean);
  return true;
}

export function releaseQuarantinedLot(lotId) {
  return quarantinedLots.delete(String(lotId ?? '').trim());
}

export function retireInventoryLot(lotId) {
  const clean = String(lotId ?? '').trim();
  if (!clean) throw new TypeError('lotId required');
  retiredLots.add(clean);
  return true;
}

function selectDispatchableSkuLots(skuCode, shipAtSec) {
  const list = skuLotsTable.get(skuCode) ?? [];
  const minExpirySec = shipAtSec + MIN_SHELF_LIFE_BUFFER_SEC;
  const eligible = [];
  for (const lot of list) {
    if (lot.available <= 0) continue;
    if (quarantinedLots.has(lot.lotId) || retiredLots.has(lot.lotId)) continue;
    if (lot.expiresAtSec < minExpirySec) continue;
    eligible.push(lot);
  }
  eligible.sort((a, b) => a.receivedAtSec - b.receivedAtSec || a.lotId.localeCompare(b.lotId));
  return eligible;
}

function restoreUnitsToLotOrSalvage(skuCode, lotId, units) {
  if (retiredLots.has(lotId) || quarantinedLots.has(lotId)) {
    const prevSalvage = salvageLedger.get(skuCode) ?? 0;
    salvageLedger.set(skuCode, prevSalvage + units);
    return { destination: 'salvage', restoredToStock: 0, salvaged: units };
  }
  const list = skuLotsTable.get(skuCode) ?? [];
  const lot = list.find(l => l.lotId === lotId);
  if (!lot) {
    const prevSalvage = salvageLedger.get(skuCode) ?? 0;
    salvageLedger.set(skuCode, prevSalvage + units);
    return { destination: 'salvage', restoredToStock: 0, salvaged: units };
  }
  const headroom = Math.max(0, lot.initialUnits - lot.available);
  const toStock = Math.min(headroom, units);
  const overflow = units - toStock;
  lot.available += toStock;
  if (overflow > 0) {
    salvageLedger.set(skuCode, (salvageLedger.get(skuCode) ?? 0) + overflow);
  }
  return { destination: 'stock', restoredToStock: toStock, salvaged: overflow };
}

export function registerOrderHoldForTest(orderId, sku, picks) {
  const cleanOrder = String(orderId ?? '').trim();
  const code = normalizeSkuCode(sku);
  orderHolds.set(cleanOrder, {
    orderId: cleanOrder,
    sku: code,
    picks: picks.map(p => ({ lotId: p.lotId, units: p.units })),
  });
}

export function inspectSalvageUnits(sku) {
  return salvageLedger.get(normalizeSkuCode(sku)) ?? 0;
}

export function drainSalvageUnits(sku) {
  const code = normalizeSkuCode(sku);
  const cur = salvageLedger.get(code) ?? 0;
  salvageLedger.delete(code);
  return cur;
}

export function summarizeSkuExpirationBuckets(sku, nowSec) {
  const code = normalizeSkuCode(sku);
  const list = skuLotsTable.get(code) ?? [];
  let expiredUnits = 0;
  let nearExpiryUnits = 0;
  let healthyUnits = 0;
  for (const lot of list) {
    if (lot.available <= 0 || retiredLots.has(lot.lotId)) continue;
    if (lot.expiresAtSec <= nowSec) expiredUnits += lot.available;
    else if (lot.expiresAtSec <= nowSec + 7 * 86400) nearExpiryUnits += lot.available;
    else healthyUnits += lot.available;
  }
  return { sku: code, expiredUnits, nearExpiryUnits, healthyUnits };
}

export function purgeZeroedExpiredLots(sku, cutoffSec) {
  const code = normalizeSkuCode(sku);
  const list = skuLotsTable.get(code) ?? [];
  const kept = list.filter(l => !(l.available === 0 && l.expiresAtSec <= cutoffSec));
  const removed = list.length - kept.length;
  skuLotsTable.set(code, kept);
  return removed;
}

export function computeStockTurnVelocity(dispatchedUnits, averageInventoryUnits) {
  if (averageInventoryUnits <= 0 || dispatchedUnits <= 0) return 0;
  return Number((dispatchedUnits / averageInventoryUnits).toFixed(4));
}

export function planReplenishmentReorder(sku, safetyStockUnits, targetDaysCover, dailyDemandRate, nowSec) {
  const code = normalizeSkuCode(sku);
  if (dailyDemandRate < 0 || targetDaysCover < 0 || safetyStockUnits < 0) {
    throw new RangeError('Replenishment parameters must be non-negative');
  }
  const usable = previewFefoInventory(code, nowSec + MIN_SHELF_LIFE_BUFFER_SEC);
  let netAvailable = 0;
  for (const row of usable) netAvailable += row.available;

  const targetLevel = Math.ceil(safetyStockUnits + targetDaysCover * dailyDemandRate);
  const orderQty = Math.max(0, targetLevel - netAvailable);
  return {
    sku: code,
    netAvailable,
    targetLevel,
    reorderRequired: orderQty > 0,
    recommendedOrderUnits: orderQty,
  };
}

export function auditSkuConservationBalance(sku) {
  const code = normalizeSkuCode(sku);
  const list = skuLotsTable.get(code) ?? [];
  let initialSum = 0;
  let availableSum = 0;
  for (const lot of list) {
    initialSum += lot.initialUnits;
    availableSum += lot.available;
  }
  let heldSum = 0;
  for (const hold of orderHolds.values()) {
    if (hold.sku !== code) continue;
    for (const p of hold.picks) heldSum += p.units;
  }
  const salvageUnits = salvageLedger.get(code) ?? 0;
  return {
    sku: code,
    initialSum,
    availableSum,
    heldSum,
    salvageUnits,
    unaccountedDispatched: initialSum - (availableSum + heldSum + salvageUnits),
  };
}

export function sweepImminentExpiryToSalvage(sku, horizonSec, nowSec) {
  const code = normalizeSkuCode(sku);
  const list = skuLotsTable.get(code) ?? [];
  const cutoff = nowSec + Math.max(0, horizonSec);
  let sweptLots = 0;
  let sweptUnits = 0;

  for (const lot of list) {
    if (lot.available <= 0 || retiredLots.has(lot.lotId)) continue;
    if (lot.expiresAtSec <= cutoff) {
      sweptUnits += lot.available;
      lot.available = 0;
      retiredLots.add(lot.lotId);
      sweptLots += 1;
    }
  }
  if (sweptUnits > 0) {
    salvageLedger.set(code, (salvageLedger.get(code) ?? 0) + sweptUnits);
  }
  return { sku: code, sweptLots, sweptUnits };
}

export function splitInventoryLotSubpallet(sku, sourceLotId, childLotId, splitUnits) {
  const code = normalizeSkuCode(sku);
  const cleanChild = String(childLotId ?? '').trim();
  if (!cleanChild || !Number.isInteger(splitUnits) || splitUnits <= 0) {
    throw new RangeError('Invalid split arguments');
  }
  const list = skuLotsTable.get(code) ?? [];
  if (list.some(l => l.lotId === cleanChild)) {
    throw new Error('Duplicate childLotId');
  }
  const src = list.find(l => l.lotId === sourceLotId);
  if (!src || src.available <= splitUnits || quarantinedLots.has(sourceLotId) || retiredLots.has(sourceLotId)) {
    return null;
  }
  src.available -= splitUnits;
  src.initialUnits -= splitUnits;
  const child = {
    sku: code,
    lotId: cleanChild,
    initialUnits: splitUnits,
    available: splitUnits,
    receivedAtSec: src.receivedAtSec,
    expiresAtSec: src.expiresAtSec,
  };
  list.push(child);
  return { ...child };
}

export function rankSkusByQuarantineExposure(skus) {
  const report = [];
  for (const rawSku of skus) {
    const code = normalizeSkuCode(rawSku);
    const list = skuLotsTable.get(code) ?? [];
    let totalUnits = 0;
    let quarantinedUnits = 0;
    for (const lot of list) {
      totalUnits += lot.available;
      if (quarantinedLots.has(lot.lotId)) quarantinedUnits += lot.available;
    }
    const ratio = totalUnits > 0 ? Number((quarantinedUnits / totalUnits).toFixed(4)) : 0;
    report.push({ sku: code, quarantinedUnits, totalUnits, exposureRatio: ratio });
  }
  report.sort((a, b) => b.exposureRatio - a.exposureRatio || a.sku.localeCompare(b.sku));
  return report;
}

export function formatPackingSlipSummary(orderId) {
  const hold = orderHolds.get(String(orderId ?? '').trim());
  if (!hold) return null;
  const lines = hold.picks.map(p => \`\${p.lotId}x\${p.units}\`);
  return \`\${hold.orderId}:\${hold.sku}[\${lines.join(',')}]\`;
}

export function estimateShelfLifeWeightedAge(sku, nowSec) {
  const code = normalizeSkuCode(sku);
  const list = skuLotsTable.get(code) ?? [];
  let unitSum = 0;
  let weightedRemaining = 0;
  for (const lot of list) {
    if (lot.available <= 0 || retiredLots.has(lot.lotId) || quarantinedLots.has(lot.lotId)) continue;
    const rem = Math.max(0, lot.expiresAtSec - nowSec);
    unitSum += lot.available;
    weightedRemaining += rem * lot.available;
  }
  if (unitSum === 0) return null;
  return {
    sku: code,
    activeUnits: unitSum,
    meanRemainingSec: Math.round(weightedRemaining / unitSum),
  };
}

export function listOrdersTouchingLot(targetLotId) {
  const cleanLot = String(targetLotId ?? '').trim();
  const affected = [];
  for (const hold of orderHolds.values()) {
    for (const pick of hold.picks) {
      if (pick.lotId === cleanLot && pick.units > 0) {
        affected.push({ orderId: hold.orderId, sku: hold.sku, heldUnits: pick.units });
      }
    }
  }
  affected.sort((a, b) => a.orderId.localeCompare(b.orderId));
  return affected;
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function reserveOrderInventory(sku, orderId, quantity, shipAtSec) {
  const code = normalizeSkuCode(sku);
  return { reserved: false, sku: code, orderId, quantity, shipAtSec };
}

export function releaseOrderHoldUnits(orderId, releaseQty) {
  return { orderId, releasedUnits: releaseQty };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function reserveOrderInventory(sku, orderId, quantity, shipAtSec) {
  const skuCode = normalizeSkuCode(sku);
  const cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
  if (!cleanOrderId) {
    throw new TypeError('orderId must be a non-empty string');
  }
  if (orderHolds.has(cleanOrderId)) {
    throw new Error('Duplicate orderId hold: ' + cleanOrderId);
  }
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_ORDER_LINES * 100) {
    throw new RangeError('quantity must be a positive integer within limit');
  }
  if (!Number.isFinite(shipAtSec) || shipAtSec < 0) {
    throw new RangeError('shipAtSec must be non-negative');
  }

  const candidates = selectDispatchableSkuLots(skuCode, shipAtSec);
  let totalAvailable = 0;
  for (const lot of candidates) totalAvailable += lot.available;

  if (totalAvailable < quantity) {
    return {
      reserved: false,
      reason: 'insufficient_stock',
      sku: skuCode,
      availableUnits: totalAvailable,
      picks: [],
    };
  }

  let remaining = quantity;
  const picks = [];
  for (const lot of candidates) {
    if (remaining <= 0) break;
    const take = Math.min(lot.available, remaining);
    lot.available -= take;
    remaining -= take;
    picks.push({ lotId: lot.lotId, units: take, expiresAtSec: lot.expiresAtSec });
  }

  orderHolds.set(cleanOrderId, {
    orderId: cleanOrderId,
    sku: skuCode,
    picks: picks.map(p => ({ lotId: p.lotId, units: p.units })),
  });

  return {
    reserved: true,
    reason: null,
    orderId: cleanOrderId,
    sku: skuCode,
    quantity,
    picks,
  };
}

export function releaseOrderHoldUnits(orderId, releaseQty) {
  return { orderId, releasedUnits: releaseQty };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function reserveOrderInventory(sku, orderId, quantity, shipAtSec) {
  const code = normalizeSkuCode(sku);
  return { reserved: false, sku: code, orderId, quantity };
}

export function releaseOrderHoldUnits(orderId, releaseQty) {
  const hold = orderHolds.get(orderId);
  if (!hold) return null;
  orderHolds.delete(orderId);
  return { orderId, releasedUnits: releaseQty };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function reserveOrderInventory(sku, orderId, quantity, shipAtSec) {
  const code = normalizeSkuCode(sku);
  return { reserved: false, sku: code, orderId, quantity };
}

export function releaseOrderHoldUnits(orderId, releaseQty) {
  const cleanOrderId = typeof orderId === 'string' ? orderId.trim() : '';
  if (!cleanOrderId) {
    throw new TypeError('orderId must be a non-empty string');
  }
  if (!Number.isInteger(releaseQty) || releaseQty <= 0) {
    throw new RangeError('releaseQty must be a positive integer');
  }

  const hold = orderHolds.get(cleanOrderId);
  if (!hold) {
    return null;
  }

  const skuCode = normalizeSkuCode(hold.sku);
  let heldTotal = 0;
  for (const p of hold.picks) heldTotal += p.units;
  if (releaseQty > heldTotal) {
    throw new RangeError('releaseQty exceeds currently held units');
  }

  let toRelease = releaseQty;
  let restoredToStock = 0;
  let divertedToSalvage = 0;

  for (let i = hold.picks.length - 1; i >= 0 && toRelease > 0; i--) {
    const pick = hold.picks[i];
    if (pick.units <= 0) continue;
    const chunk = Math.min(pick.units, toRelease);
    pick.units -= chunk;
    toRelease -= chunk;
    const outcome = restoreUnitsToLotOrSalvage(skuCode, pick.lotId, chunk);
    restoredToStock += outcome.restoredToStock;
    divertedToSalvage += outcome.salvaged;
  }

  hold.picks = hold.picks.filter(p => p.units > 0);
  const remainingHeld = heldTotal - releaseQty;
  if (remainingHeld === 0) {
    orderHolds.delete(cleanOrderId);
  }

  return {
    orderId: cleanOrderId,
    sku: hold.sku,
    releasedUnits: releaseQty,
    restoredToStock,
    divertedToSalvage,
    remainingHeld,
  };
}
`;
}
