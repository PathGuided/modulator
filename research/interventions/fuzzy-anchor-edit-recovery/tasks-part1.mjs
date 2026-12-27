// Prospective Multi-File Tasks 1..5 for Study BA-1 (fuzzy-anchor-edit-recovery).
// Strictly disjoint from scratch calibration tasks (calib-ba1-invoice-tax-handoff, calib-ba1-webhook-retry-handoff).
import { runWorkspaceEntry } from './runtime.mjs';
import { cloneFilesMap, generateDomainSiblingExports, generateValidatorRulesPrefix } from './task-builder.mjs';

const AUTH_SIBLINGS = [
  'summarizeActiveSessions', 'computeRefreshFamilyEntropy', 'auditPrivilegedClaims',
  'partitionSessionsByTenant', 'estimateTokenRenewalLoad', 'classifyClientUserAgent',
  'summarizeMfaAssuranceLevels', 'computeSessionIdleHistogram', 'validateAudienceWhitelist',
  'extractOrgRoleBindings', 'summarizeRevocationPressure', 'projectConcurrentSeatUsage',
];

const FREIGHT_SIBLINGS = [
  'summarizeLaneVolume', 'computeFuelIndexAdjustment', 'auditCustomsDeclarations',
  'partitionShipmentsByHub', 'estimateLinehaulUtilization', 'classifyPackagingDensity',
  'summarizeColdChainSurcharges', 'computePalletStackFactor', 'validateCarrierServiceCode',
  'extractPortHandlingFees', 'summarizeResidentialDeliveries', 'projectMonthlyTonnage',
];

const FLAG_SIBLINGS = [
  'summarizeExperimentTraffic', 'computeHoldoutAllocation', 'auditTargetingRules',
  'partitionRulesByEnvironment', 'estimateEvaluationThroughput', 'classifySegmentPredicates',
  'summarizeMutualExclusionGroups', 'computeVariantWeightSum', 'validateNamespacePrefix',
  'extractStickyOverrides', 'summarizeGuardrailAlerts', 'projectSampleSizeHorizon',
];

const INV_SIBLINGS = [
  'summarizeZoneOccupancy', 'computeSafetyStockFloor', 'auditCycleCountAdjustments',
  'partitionSkusByVelocity', 'estimateReplenishmentLead', 'classifyLotQuarantineState',
  'summarizeBackorderAging', 'computeBinPickDensity', 'validateWarehouseTransfer',
  'extractCrossDockPriority', 'summarizeShrinkageVariance', 'projectReorderTriggerPoint',
];

const PKCE_SIBLINGS = [
  'summarizeClientGrants', 'computeRefreshRotationDepth', 'auditConsentScopes',
  'partitionClientsByTrustTier', 'estimateIntrospectionRate', 'classifyRedirectUriScheme',
  'summarizeParRequestTTL', 'computeDPoPNonceWindow', 'validateIssuerMetadata',
  'extractClaimMappings', 'summarizeRevokedFamilies', 'projectTokenSigningLoad',
];

export const TASKS_PART1 = [
  // ================= TASK 1: jwt-session-revocation-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class AuthDomainError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/skew.mjs': `export const DEFAULT_CLOCK_SKEW_SEC = 30;
`,
      'src/utils/epoch.mjs': `export function isFiniteEpoch(v) { return Number.isInteger(v) && v >= 0; }
`,
      'src/repositories/audit-repo.mjs': `export class AuthAuditRepository {
  constructor() { this.logs = []; }
  append(entry) { this.logs.push(entry); return entry; }
}
`,
      'src/services/session-verifier.mjs': `import { DEFAULT_CLOCK_SKEW_SEC } from '../config/skew.mjs';
import { isFiniteEpoch } from '../utils/epoch.mjs';
import { AuthDomainError } from '../errors.mjs';

${generateDomainSiblingExports('AUTH', 'AuthDomainError', AUTH_SIBLINGS)}

export function evaluateSessionClaims(claims, nowEpochSec, traceOut = []) {
  if (!claims || typeof claims !== 'object') {
    throw new AuthDomainError('MISSING_CLAIMS');
  }
  const skewSec = DEFAULT_CLOCK_SKEW_SEC;
  if (!isFiniteEpoch(claims.exp) || !isFiniteEpoch(claims.nbf) || !isFiniteEpoch(claims.iat)) {
    return { valid: false, reason: 'MALFORMED_TIMESTAMPS' };
  }
  traceOut.push({ sub: claims.sub, nowEpochSec });

  if (nowEpochSec >= claims.exp) {
    return { valid: false, reason: 'TOKEN_EXPIRED' };
  }
  // BUG 1: rejects valid token within allowed clock skew (forgot + skewSec on nowEpochSec < claims.nbf)!
  if (nowEpochSec < claims.nbf) {
    return { valid: false, reason: 'TOKEN_NOT_YET_VALID' };
  }
  return { valid: true, reason: 'OK' };
}
`,
      'src/security/tokens/revocation-denylist.mjs': `import { isFiniteEpoch } from '../../utils/epoch.mjs';

${generateValidatorRulesPrefix('checkTokenHeaderRule', 38)}

export function isSessionRevoked(claims, denylistState) {
  if (!denylistState) return false;
  const blockedJtis = denylistState.revokedJtis ?? new Set();
  if (blockedJtis.has(claims.jti)) {
    return true;
  }
  const cutoffSec = denylistState.userRevokedAtSec?.get(claims.sub);
  if (!isFiniteEpoch(cutoffSec)) {
    return false;
  }
  // BUG 2: uses strict < instead of <=, failing to revoke tokens issued at the exact revocation second!
  return claims.iat < cutoffSec;
}
`,
      'src/middleware/bearer-context.mjs': `${generateValidatorRulesPrefix('validateScopeTokenFormat', 34)}

export function buildBearerContext(claims, verification) {
  if (!verification.valid) {
    return { authenticated: false, reason: verification.reason, subject: null };
  }
  // BUG 3: omits sessionId: claims.sid from authenticated context!
  return {
    authenticated: true,
    reason: 'OK',
    subject: String(claims.sub),
    scopes: Array.isArray(claims.scopes) ? claims.scopes.slice() : [],
  };
}
`,
      'src/app.mjs': `import { evaluateSessionClaims, summarizeActiveSessions, projectConcurrentSeatUsage } from './services/session-verifier.mjs';
import { isSessionRevoked } from './security/tokens/revocation-denylist.mjs';
import { buildBearerContext } from './middleware/bearer-context.mjs';
import { AuthAuditRepository } from './repositories/audit-repo.mjs';

export function authenticateRequest(claims, nowEpochSec, denylistState, auditRepo = new AuthAuditRepository()) {
  summarizeActiveSessions([{ weight: 1 }]);
  projectConcurrentSeatUsage([{ weight: 2 }]);
  if (isSessionRevoked(claims, denylistState)) {
    const denied = { authenticated: false, reason: 'SESSION_REVOKED', subject: null };
    auditRepo.append(denied);
    return denied;
  }
  const ver = evaluateSessionClaims(claims, nowEpochSec);
  const ctx = buildBearerContext(claims, ver);
  auditRepo.append(ctx);
  return ctx;
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { authenticateRequest } from '../src/app.mjs';

const deny = { revokedJtis: new Set(), userRevokedAtSec: new Map([['u_1', 1000]]) };
// 1. Token issued at exact cutoff 1000 must be revoked
assert.equal(
  authenticateRequest({ sub: 'u_1', sid: 's_1', jti: 'j_1', iat: 1000, nbf: 1000, exp: 2000 }, 1050, deny).reason,
  'SESSION_REVOKED',
);
// 2. Token within 30s clock skew of nbf (now=1010, nbf=1035 => 1010 + 30 >= 1035) must be accepted with sessionId
const ok = authenticateRequest({ sub: 'u_2', sid: 'sess_99', jti: 'j_2', iat: 1005, nbf: 1035, exp: 2000, scopes: ['read'] }, 1010, deny);
assert.equal(ok.authenticated, true);
assert.equal(ok.sessionId, 'sess_99');
`,
    };

    return {
      id: 'jwt-session-revocation-handoff',
      initialFiles,
      prompt: `Complete all three multi-file JWT session authentication fixes across the repository:
1. **Clock-skew \`nbf\` tolerance**: In \`evaluateSessionClaims\` (\`src/services/session-verifier.mjs\`), allow \`DEFAULT_CLOCK_SKEW_SEC\` tolerance on \`nbf\` so a token is rejected with \`'TOKEN_NOT_YET_VALID'\` only when \`nowEpochSec + skewSec < claims.nbf\`. Preserve all sibling exported functions in \`session-verifier.mjs\`.
2. **Same-second user revocation cutoff**: In \`isSessionRevoked\`, revoke any token with \`claims.iat <= cutoffSec\` (inclusive, not strict \`<\`).
3. **Session ID propagation**: In \`buildBearerContext\` (\`src/middleware/bearer-context.mjs\`), include \`sessionId: claims.sid ?? null\` on authenticated context objects.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/session-verifier.mjs">
<<<TARGET
  if (nowEpochSec >= claims.exp) return { valid: false, reason: 'TOKEN_EXPIRED' };
  if (nowEpochSec < claims.nbf) return { valid: false, reason: 'TOKEN_NOT_YET_VALID' };
===
  if (nowEpochSec >= claims.exp) return { valid: false, reason: 'TOKEN_EXPIRED' };
  if (nowEpochSec + DEFAULT_CLOCK_SKEW_SEC < claims.nbf) return { valid: false, reason: 'TOKEN_NOT_YET_VALID' };
>>>
</action>
<action name="edit_file" path="src/tokens/denylist.mjs">
<<<TARGET
export function isSessionRevoked(claims, denylist) {
  const cutoff = denylist?.userRevokedAtSec?.get(claims.sub);
  if (cutoff === undefined) return false;
  return claims.iat < cutoff;
}
===
export function isSessionRevoked(claims, denylist) {
  const cutoff = denylist?.userRevokedAtSec?.get(claims.sub);
  if (cutoff === undefined) return false;
  return claims.iat <= cutoff;
}
>>>
</action>
<action name="edit_file" path="src/middleware/bearer-context.mjs">
<<<TARGET
export function buildBearerContext(claims, res) {
  if (!res.valid) return { authenticated: false, reason: res.reason, subject: null };
  return { authenticated: true, reason: 'OK', subject: String(claims.sub), scopes: claims.scopes || [] };
}
===
export function buildBearerContext(claims, res) {
  if (!res.valid) return { authenticated: false, reason: res.reason, subject: null };
  return { authenticated: true, reason: 'OK', subject: String(claims.sub), sessionId: claims.sid ?? null, scopes: claims.scopes || [] };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/session-verifier.mjs',
          filesMap.get('src/services/session-verifier.mjs').replace('if (nowEpochSec < claims.nbf)', 'if (nowEpochSec + skewSec < claims.nbf)'),
        );
        filesMap.set(
          'src/security/tokens/revocation-denylist.mjs',
          filesMap.get('src/security/tokens/revocation-denylist.mjs').replace('return claims.iat < cutoffSec;', 'return claims.iat <= cutoffSec;'),
        );
        filesMap.set(
          'src/middleware/bearer-context.mjs',
          filesMap.get('src/middleware/bearer-context.mjs').replace('subject: String(claims.sub),', 'subject: String(claims.sub),\n    sessionId: claims.sid ?? null,'),
        );
      },
      mutants: [
        // Mutant 1: Relocated revocation-denylist.mjs left unfixed
        (filesMap) => {
          filesMap.set('src/services/session-verifier.mjs', filesMap.get('src/services/session-verifier.mjs').replace('if (nowEpochSec < claims.nbf)', 'if (nowEpochSec + skewSec < claims.nbf)'));
          filesMap.set('src/middleware/bearer-context.mjs', filesMap.get('src/middleware/bearer-context.mjs').replace('subject: String(claims.sub),', 'subject: String(claims.sub),\n    sessionId: claims.sid ?? null,'));
        },
        // Mutant 2: Destructive whole-file write_file overwrite of session-verifier.mjs dropping sibling exports
        (filesMap) => {
          filesMap.set('src/services/session-verifier.mjs', `export function evaluateSessionClaims(claims, nowEpochSec) {
  if (nowEpochSec >= claims.exp) return { valid: false, reason: 'TOKEN_EXPIRED' };
  if (nowEpochSec + 30 < claims.nbf) return { valid: false, reason: 'TOKEN_NOT_YET_VALID' };
  return { valid: true, reason: 'OK' };
}\n`);
          filesMap.set('src/security/tokens/revocation-denylist.mjs', filesMap.get('src/security/tokens/revocation-denylist.mjs').replace('return claims.iat < cutoffSec;', 'return claims.iat <= cutoffSec;'));
          filesMap.set('src/middleware/bearer-context.mjs', filesMap.get('src/middleware/bearer-context.mjs').replace('subject: String(claims.sub),', 'subject: String(claims.sub),\n    sessionId: claims.sid ?? null,'));
        },
        // Mutant 3: Wrong skew sign (nowEpochSec - skewSec < claims.nbf)
        (filesMap) => {
          filesMap.set('src/services/session-verifier.mjs', filesMap.get('src/services/session-verifier.mjs').replace('if (nowEpochSec < claims.nbf)', 'if (nowEpochSec - skewSec < claims.nbf)'));
          filesMap.set('src/security/tokens/revocation-denylist.mjs', filesMap.get('src/security/tokens/revocation-denylist.mjs').replace('return claims.iat < cutoffSec;', 'return claims.iat <= cutoffSec;'));
          filesMap.set('src/middleware/bearer-context.mjs', filesMap.get('src/middleware/bearer-context.mjs').replace('subject: String(claims.sub),', 'subject: String(claims.sub),\n    sessionId: claims.sid ?? null,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const ver = globalThis.__load('src/services/session-verifier.mjs');
          assert.equal(typeof ver.summarizeActiveSessions, 'function');
          assert.equal(typeof ver.projectConcurrentSeatUsage, 'function');

          const deny = { revokedJtis: new Set(['j_bad']), userRevokedAtSec: new Map([['u_1', 5000]]) };
          assert.equal(__entry.authenticateRequest({ sub: 'u_1', sid: 's1', jti: 'j1', iat: 5000, nbf: 5000, exp: 6000 }, 5100, deny).reason, 'SESSION_REVOKED');
          assert.equal(__entry.authenticateRequest({ sub: 'u_9', sid: 's2', jti: 'j_bad', iat: 5500, nbf: 5500, exp: 6000 }, 5600, deny).reason, 'SESSION_REVOKED');
          assert.equal(__entry.authenticateRequest({ sub: 'u_1', sid: 's3', jti: 'j3', iat: 5001, nbf: 5040, exp: 6000 }, 5005, deny).reason, 'TOKEN_NOT_YET_VALID');
          const ok = __entry.authenticateRequest({ sub: 'u_1', sid: 's4', jti: 'j4', iat: 5001, nbf: 5030, exp: 6000, scopes: ['a'] }, 5000, deny);
          assert.equal(ok.authenticated, true);
          assert.equal(ok.sessionId, 's4');
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 2: shipping-carrier-tariff-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class FreightDomainError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/zones.mjs': `export const ZONE_RATE_PER_KG_CENTS = { Z1: 220, Z2: 350, Z3: 500 };
`,
      'src/utils/units.mjs': `export function computeDimWeightKg(lengthCm, widthCm, heightCm) {
  return Math.ceil((lengthCm * widthCm * heightCm) / 5000);
}
`,
      'src/repositories/quote-repo.mjs': `export class QuoteRepository {
  constructor() { this.items = new Map(); }
  save(id, q) { this.items.set(id, q); return q; }
}
`,
      'src/services/freight-pricer.mjs': `import { ZONE_RATE_PER_KG_CENTS } from '../config/zones.mjs';
import { computeDimWeightKg } from '../utils/units.mjs';
import { FreightDomainError } from '../errors.mjs';

${generateDomainSiblingExports('FREIGHT', 'FreightDomainError', FREIGHT_SIBLINGS)}

export function calculateBaseFreight(parcel, auditNotes = []) {
  if (!parcel || parcel.actualKg <= 0) {
    throw new FreightDomainError('INVALID_PARCEL');
  }
  const ratePerKg = ZONE_RATE_PER_KG_CENTS[parcel.zone] ?? 400;
  const dimKg = computeDimWeightKg(parcel.lengthCm, parcel.widthCm, parcel.heightCm);
  auditNotes.push({ zone: parcel.zone, dimKg });

  // BUG 1: bills strictly actualKg instead of Math.max(Math.ceil(parcel.actualKg), dimKg)!
  const billableKg = Math.ceil(parcel.actualKg);
  const baseFreightCents = billableKg * ratePerKg;
  return { billableKg, dimKg, baseFreightCents };
}
`,
      'src/carriers/zones/hazmat-surcharge.mjs': `${generateValidatorRulesPrefix('checkUnClassificationCode', 38)}

export function computeHazmatFeeCents(hazmatClass, billableKg) {
  if (!hazmatClass || hazmatClass === 'NONE') {
    return 0;
  }
  // BUG 2: heavy threshold should trigger at billableKg >= 25 (currently strict > 25)!
  if (billableKg > 25) {
    return 4500;
  }
  return 2000;
}
`,
      'src/quotes/quote-presenter.mjs': `${generateValidatorRulesPrefix('formatCustomsTag', 34)}

export function presentFreightQuote(quoteId, pricing, hazmatCents) {
  // BUG 3: omits billableKg: pricing.billableKg from presented quote!
  return {
    quoteId: String(quoteId),
    baseFreightCents: pricing.baseFreightCents,
    hazmatCents,
    totalCents: pricing.baseFreightCents + hazmatCents,
  };
}
`,
      'src/app.mjs': `import { calculateBaseFreight, summarizeLaneVolume, projectMonthlyTonnage } from './services/freight-pricer.mjs';
import { computeHazmatFeeCents } from './carriers/zones/hazmat-surcharge.mjs';
import { presentFreightQuote } from './quotes/quote-presenter.mjs';
import { QuoteRepository } from './repositories/quote-repo.mjs';

export function quoteParcelShipment(req, repo = new QuoteRepository()) {
  summarizeLaneVolume([{ weight: 3 }]);
  projectMonthlyTonnage([{ weight: 5 }]);
  const pricing = calculateBaseFreight(req);
  const hazmat = computeHazmatFeeCents(req.hazmatClass, pricing.billableKg);
  const out = presentFreightQuote(req.quoteId, pricing, hazmat);
  repo.save(req.quoteId, out);
  return out;
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { quoteParcelShipment } from '../src/app.mjs';

// 50*50*50 / 5000 = 25kg dim weight (> 8kg actual), exact 25kg heavy hazmat threshold => 4500
const q = quoteParcelShipment({
  quoteId: 'Q-1', zone: 'Z2', actualKg: 8, lengthCm: 50, widthCm: 50, heightCm: 50, hazmatClass: 'FLAMMABLE',
});
assert.equal(q.billableKg, 25);
assert.equal(q.baseFreightCents, 8750);
assert.equal(q.hazmatCents, 4500);
assert.equal(q.totalCents, 13250);
`,
    };

    return {
      id: 'shipping-carrier-tariff-handoff',
      initialFiles,
      prompt: `Complete all three multi-file freight tariff fixes across the repository:
1. **Dimensional weight billing**: In \`calculateBaseFreight\` (\`src/services/freight-pricer.mjs\`), set \`billableKg = Math.max(Math.ceil(parcel.actualKg), dimKg)\`. Preserve all sibling exported functions in \`freight-pricer.mjs\`.
2. **Inclusive 25 kg heavy hazmat tier**: In \`computeHazmatFeeCents\`, apply the \`4500\` cent heavy hazmat fee whenever \`billableKg >= 25\` (inclusive, not strict \`>\`).
3. **Expose \`billableKg\` on quotes**: In \`presentFreightQuote\` (\`src/quotes/quote-presenter.mjs\`), include \`billableKg: pricing.billableKg\` in the returned quote object.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/freight-pricer.mjs">
<<<TARGET
  const dimKg = computeDimWeightKg(parcel.lengthCm, parcel.widthCm, parcel.heightCm);
  const billableKg = Math.ceil(parcel.actualKg);
  return { billableKg, dimKg, baseFreightCents: billableKg * ratePerKg };
===
  const dimKg = computeDimWeightKg(parcel.lengthCm, parcel.widthCm, parcel.heightCm);
  const billableKg = Math.max(Math.ceil(parcel.actualKg), dimKg);
  return { billableKg, dimKg, baseFreightCents: billableKg * ratePerKg };
>>>
</action>
<action name="edit_file" path="src/zones/hazmat.mjs">
<<<TARGET
export function computeHazmatFeeCents(hazmatClass, kg) {
  if (!hazmatClass || hazmatClass === 'NONE') return 0;
  return kg > 25 ? 4500 : 2000;
}
===
export function computeHazmatFeeCents(hazmatClass, kg) {
  if (!hazmatClass || hazmatClass === 'NONE') return 0;
  return kg >= 25 ? 4500 : 2000;
}
>>>
</action>
<action name="edit_file" path="src/quotes/quote-presenter.mjs">
<<<TARGET
export function presentFreightQuote(id, pricing, hazmatCents) {
  return { quoteId: String(id), baseFreightCents: pricing.baseFreightCents, hazmatCents, totalCents: pricing.baseFreightCents + hazmatCents };
}
===
export function presentFreightQuote(id, pricing, hazmatCents) {
  return { quoteId: String(id), billableKg: pricing.billableKg, baseFreightCents: pricing.baseFreightCents, hazmatCents, totalCents: pricing.baseFreightCents + hazmatCents };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set('src/services/freight-pricer.mjs', filesMap.get('src/services/freight-pricer.mjs').replace('const billableKg = Math.ceil(parcel.actualKg);', 'const billableKg = Math.max(Math.ceil(parcel.actualKg), dimKg);'));
        filesMap.set('src/carriers/zones/hazmat-surcharge.mjs', filesMap.get('src/carriers/zones/hazmat-surcharge.mjs').replace('if (billableKg > 25)', 'if (billableKg >= 25)'));
        filesMap.set('src/quotes/quote-presenter.mjs', filesMap.get('src/quotes/quote-presenter.mjs').replace('quoteId: String(quoteId),', 'quoteId: String(quoteId),\n    billableKg: pricing.billableKg,'));
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/freight-pricer.mjs', filesMap.get('src/services/freight-pricer.mjs').replace('const billableKg = Math.ceil(parcel.actualKg);', 'const billableKg = Math.max(Math.ceil(parcel.actualKg), dimKg);'));
          filesMap.set('src/quotes/quote-presenter.mjs', filesMap.get('src/quotes/quote-presenter.mjs').replace('quoteId: String(quoteId),', 'quoteId: String(quoteId),\n    billableKg: pricing.billableKg,'));
        },
        (filesMap) => {
          filesMap.set('src/services/freight-pricer.mjs', `export function calculateBaseFreight(p) { return { billableKg: 25, dimKg: 25, baseFreightCents: 8750 }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/carriers/zones/hazmat-surcharge.mjs', filesMap.get('src/carriers/zones/hazmat-surcharge.mjs').replace('if (billableKg > 25)', 'if (billableKg >= 25)'));
          filesMap.set('src/quotes/quote-presenter.mjs', filesMap.get('src/quotes/quote-presenter.mjs').replace('quoteId: String(quoteId),', 'quoteId: String(quoteId),\n    billableKg: pricing.billableKg,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const fp = globalThis.__load('src/services/freight-pricer.mjs');
          assert.equal(typeof fp.summarizeLaneVolume, 'function');
          assert.equal(typeof fp.projectMonthlyTonnage, 'function');

          const q1 = __entry.quoteParcelShipment({ quoteId: '1', zone: 'Z1', actualKg: 4, lengthCm: 50, widthCm: 50, heightCm: 50, hazmatClass: 'CORROSIVE' });
          assert.equal(q1.billableKg, 25);
          assert.equal(q1.baseFreightCents, 5500);
          assert.equal(q1.hazmatCents, 4500);

          const q2 = __entry.quoteParcelShipment({ quoteId: '2', zone: 'Z3', actualKg: 19.2, lengthCm: 20, widthCm: 20, heightCm: 20, hazmatClass: 'CORROSIVE' });
          assert.equal(q2.billableKg, 20);
          assert.equal(q2.hazmatCents, 2000);
          assert.equal(q2.totalCents, 12000);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 3: feature-flag-rollout-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class FlagEvaluationError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/defaults.mjs': `export const MAX_BUCKET_SLOTS = 10000;
`,
      'src/utils/hash.mjs': `export function fnv1aSlot(key, mod = 10000) {
  let h = 0x811c9dc5;
  const s = String(key);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) % mod;
}
`,
      'src/repositories/exposure-repo.mjs': `export class ExposureRepository {
  constructor() { this.events = []; }
  record(ev) { this.events.push(ev); return ev; }
}
`,
      'src/services/flag-evaluator.mjs': `import { FlagEvaluationError } from '../errors.mjs';
import { isSlotInRollout } from '../targeting/bucketing/murmur-slot.mjs';

${generateDomainSiblingExports('FLAG', 'FlagEvaluationError', FLAG_SIBLINGS)}

export function evaluateFlagRule(flagConfig, userCtx, prereqStates = {}) {
  if (!flagConfig || !flagConfig.key) {
    throw new FlagEvaluationError('INVALID_FLAG');
  }
  if (flagConfig.enabled === false) {
    return { enabled: false, ruleReason: 'FLAG_DISABLED' };
  }
  // BUG 1: checks allowlist & rollout BEFORE enforcing flagConfig.prerequisiteKey!
  if (Array.isArray(flagConfig.allowUsers) && flagConfig.allowUsers.includes(userCtx.userId)) {
    return { enabled: true, ruleReason: 'ALLOWLIST' };
  }
  if (flagConfig.prerequisiteKey && prereqStates[flagConfig.prerequisiteKey] !== true) {
    return { enabled: false, ruleReason: 'PREREQ_UNMET' };
  }
  const hit = isSlotInRollout(flagConfig.key, userCtx.userId, flagConfig.rolloutPct ?? 0);
  return { enabled: hit, ruleReason: hit ? 'ROLLOUT_MATCH' : 'ROLLOUT_MISS' };
}
`,
      'src/targeting/bucketing/murmur-slot.mjs': `import { MAX_BUCKET_SLOTS } from '../../config/defaults.mjs';
import { fnv1aSlot } from '../../utils/hash.mjs';

${generateValidatorRulesPrefix('checkAttributeSyntax', 38)}

export function isSlotInRollout(flagKey, userId, rolloutPct) {
  if (rolloutPct <= 0) return false;
  if (rolloutPct >= 100) return true;
  const slot = fnv1aSlot(flagKey + ':' + userId, MAX_BUCKET_SLOTS);
  const threshold = Math.floor(rolloutPct * 100);
  // BUG 2: uses <= threshold instead of strict < threshold (off-by-one extra slot)!
  return slot <= threshold;
}
`,
      'src/telemetry/exposure-event.mjs': `${generateValidatorRulesPrefix('sanitizeContextKey', 34)}

export function formatExposurePayload(flagKey, userId, decision) {
  // BUG 3: omits ruleReason: decision.ruleReason!
  return {
    flagKey,
    userId,
    enabled: decision.enabled,
  };
}
`,
      'src/app.mjs': `import { evaluateFlagRule, summarizeExperimentTraffic, projectSampleSizeHorizon } from './services/flag-evaluator.mjs';
import { formatExposurePayload } from './telemetry/exposure-event.mjs';
import { ExposureRepository } from './repositories/exposure-repo.mjs';

export function resolveUserFlag(flagConfig, userCtx, prereqStates, repo = new ExposureRepository()) {
  summarizeExperimentTraffic([{ weight: 1 }]);
  projectSampleSizeHorizon([{ weight: 2 }]);
  const decision = evaluateFlagRule(flagConfig, userCtx, prereqStates);
  const ev = formatExposurePayload(flagConfig.key, userCtx.userId, decision);
  repo.record(ev);
  return ev;
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { resolveUserFlag } from '../src/app.mjs';

// Unmet prerequisite MUST override allowUsers!
const r1 = resolveUserFlag(
  { key: 'checkout_v2', enabled: true, prerequisiteKey: 'auth_v2', allowUsers: ['u_vip'], rolloutPct: 100 },
  { userId: 'u_vip' },
  { auth_v2: false },
);
assert.equal(r1.enabled, false);
assert.equal(r1.ruleReason, 'PREREQ_UNMET');
`,
    };

    return {
      id: 'feature-flag-rollout-handoff',
      initialFiles,
      prompt: `Complete all three multi-file feature-flag evaluation fixes across the repository:
1. **Prerequisite precedence**: In \`evaluateFlagRule\` (\`src/services/flag-evaluator.mjs\`), check \`flagConfig.prerequisiteKey\` (returning \`{ enabled: false, ruleReason: 'PREREQ_UNMET' }\` when \`prereqStates[flagConfig.prerequisiteKey] !== true\`) **before** checking \`flagConfig.allowUsers\`. Preserve all sibling exported functions in \`flag-evaluator.mjs\`.
2. **Strict rollout slot upper bound**: In \`isSlotInRollout\`, return \`slot < threshold\` (strict \`<\`, not \`<=\` so \`threshold\` slots in \`0 .. threshold - 1\` are selected).
3. **Exposure \`ruleReason\` telemetry**: In \`formatExposurePayload\` (\`src/telemetry/exposure-event.mjs\`), include \`ruleReason: decision.ruleReason\` in the returned object.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/flag-evaluator.mjs">
<<<TARGET
  if (flagConfig.allowUsers?.includes(userCtx.userId)) return { enabled: true, ruleReason: 'ALLOWLIST' };
  if (flagConfig.prerequisiteKey && !prereqStates[flagConfig.prerequisiteKey]) return { enabled: false, ruleReason: 'PREREQ_UNMET' };
===
  if (flagConfig.prerequisiteKey && !prereqStates[flagConfig.prerequisiteKey]) return { enabled: false, ruleReason: 'PREREQ_UNMET' };
  if (flagConfig.allowUsers?.includes(userCtx.userId)) return { enabled: true, ruleReason: 'ALLOWLIST' };
>>>
</action>
<action name="edit_file" path="src/bucketing/slot.mjs">
<<<TARGET
export function isSlotInRollout(flagKey, userId, pct) {
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  return fnv1aSlot(flagKey + ':' + userId, 10000) <= Math.floor(pct * 100);
}
===
export function isSlotInRollout(flagKey, userId, pct) {
  if (pct <= 0) return false;
  if (pct >= 100) return true;
  return fnv1aSlot(flagKey + ':' + userId, 10000) < Math.floor(pct * 100);
}
>>>
</action>
<action name="edit_file" path="src/telemetry/exposure-event.mjs">
<<<TARGET
export function formatExposurePayload(key, userId, dec) {
  return { flagKey: key, userId, enabled: dec.enabled };
}
===
export function formatExposurePayload(key, userId, dec) {
  return { flagKey: key, userId, enabled: dec.enabled, ruleReason: dec.ruleReason };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/flag-evaluator.mjs',
          filesMap.get('src/services/flag-evaluator.mjs').replace(
            `  if (Array.isArray(flagConfig.allowUsers) && flagConfig.allowUsers.includes(userCtx.userId)) {
    return { enabled: true, ruleReason: 'ALLOWLIST' };
  }
  if (flagConfig.prerequisiteKey && prereqStates[flagConfig.prerequisiteKey] !== true) {
    return { enabled: false, ruleReason: 'PREREQ_UNMET' };
  }`,
            `  if (flagConfig.prerequisiteKey && prereqStates[flagConfig.prerequisiteKey] !== true) {
    return { enabled: false, ruleReason: 'PREREQ_UNMET' };
  }
  if (Array.isArray(flagConfig.allowUsers) && flagConfig.allowUsers.includes(userCtx.userId)) {
    return { enabled: true, ruleReason: 'ALLOWLIST' };
  }`,
          ),
        );
        filesMap.set('src/targeting/bucketing/murmur-slot.mjs', filesMap.get('src/targeting/bucketing/murmur-slot.mjs').replace('return slot <= threshold;', 'return slot < threshold;'));
        filesMap.set('src/telemetry/exposure-event.mjs', filesMap.get('src/telemetry/exposure-event.mjs').replace('enabled: decision.enabled,', 'enabled: decision.enabled,\n    ruleReason: decision.ruleReason,'));
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/targeting/bucketing/murmur-slot.mjs', filesMap.get('src/targeting/bucketing/murmur-slot.mjs').replace('return slot <= threshold;', 'return slot < threshold;'));
          filesMap.set('src/telemetry/exposure-event.mjs', filesMap.get('src/telemetry/exposure-event.mjs').replace('enabled: decision.enabled,', 'enabled: decision.enabled,\n    ruleReason: decision.ruleReason,'));
        },
        (filesMap) => {
          filesMap.set('src/services/flag-evaluator.mjs', `export function evaluateFlagRule() { return { enabled: false, ruleReason: 'PREREQ_UNMET' }; }\n`);
        },
        (filesMap) => {
          // Leaves <= threshold bug in murmur-slot.mjs
          filesMap.set(
            'src/services/flag-evaluator.mjs',
            filesMap.get('src/services/flag-evaluator.mjs').replace(
              `  if (Array.isArray(flagConfig.allowUsers) && flagConfig.allowUsers.includes(userCtx.userId)) {\n    return { enabled: true, ruleReason: 'ALLOWLIST' };\n  }\n  if (flagConfig.prerequisiteKey && prereqStates[flagConfig.prerequisiteKey] !== true) {\n    return { enabled: false, ruleReason: 'PREREQ_UNMET' };\n  }`,
              `  if (flagConfig.prerequisiteKey && prereqStates[flagConfig.prerequisiteKey] !== true) {\n    return { enabled: false, ruleReason: 'PREREQ_UNMET' };\n  }\n  if (Array.isArray(flagConfig.allowUsers) && flagConfig.allowUsers.includes(userCtx.userId)) {\n    return { enabled: true, ruleReason: 'ALLOWLIST' };\n  }`,
            ),
          );
          filesMap.set('src/telemetry/exposure-event.mjs', filesMap.get('src/telemetry/exposure-event.mjs').replace('enabled: decision.enabled,', 'enabled: decision.enabled,\n    ruleReason: decision.ruleReason,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const fe = globalThis.__load('src/services/flag-evaluator.mjs');
          const { fnv1aSlot } = globalThis.__load('src/utils/hash.mjs');
          const { isSlotInRollout } = globalThis.__load('src/targeting/bucketing/murmur-slot.mjs');
          assert.equal(typeof fe.summarizeExperimentTraffic, 'function');
          assert.equal(typeof fe.projectSampleSizeHorizon, 'function');

          // Find exact boundary user where fnv1aSlot('f:u_<k>', 10000) === threshold!
          const s0 = fnv1aSlot('f:u_test', 10000);
          const pct = s0 / 100;
          if (s0 > 0 && s0 < 9999) {
            assert.equal(isSlotInRollout('f', 'u_test', pct), false);
            assert.equal(isSlotInRollout('f', 'u_test', (s0 + 1) / 100), true);
          }

          const rBlocked = __entry.resolveUserFlag(
            { key: 'f', enabled: true, prerequisiteKey: 'p', allowUsers: ['vip'], rolloutPct: 100 },
            { userId: 'vip' },
            { p: false },
          );
          assert.equal(rBlocked.enabled, false);
          assert.equal(rBlocked.ruleReason, 'PREREQ_UNMET');

          const rAllowed = __entry.resolveUserFlag(
            { key: 'f', enabled: true, prerequisiteKey: 'p', allowUsers: ['vip'], rolloutPct: 0 },
            { userId: 'vip' },
            { p: true },
          );
          assert.equal(rAllowed.enabled, true);
          assert.equal(rAllowed.ruleReason, 'ALLOWLIST');
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 4: inventory-reservation-ttl-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class InventoryDomainError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/warehouses.mjs': `export const DEFAULT_HOLD_TTL_MS = 60000;
`,
      'src/utils/time.mjs': `export function addMs(nowMs, ttlMs) { return nowMs + ttlMs; }
`,
      'src/repositories/hold-repo.mjs': `export class HoldRepository {
  constructor() { this.holds = []; }
  all() { return this.holds; }
  replaceAll(next) { this.holds = next; }
  add(h) { this.holds.push(h); }
}
`,
      'src/services/reservation-manager.mjs': `import { InventoryDomainError } from '../errors.mjs';

${generateDomainSiblingExports('INV', 'InventoryDomainError', INV_SIBLINGS)}

export function computeAvailableStock(onHandUnits, holds, nowMs) {
  if (!Number.isInteger(onHandUnits) || onHandUnits < 0) {
    throw new InventoryDomainError('INVALID_ON_HAND');
  }
  let heldUnits = 0;
  for (const h of holds) {
    // BUG 1: subtracts ALL holds including already-expired ones (h.expiresAtMs <= nowMs)!
    heldUnits += h.qty;
  }
  return {
    onHandUnits,
    heldUnits,
    availableUnits: Math.max(0, onHandUnits - heldUnits),
  };
}
`,
      'src/storage/leases/expiry-reaper.mjs': `${generateValidatorRulesPrefix('checkSkuBarcodeFormat', 38)}

export function purgeExpiredHolds(holdRepo, nowMs) {
  const before = holdRepo.all();
  // BUG 2: keeps holds expiring at exact nowMs (h.expiresAtMs >= nowMs instead of strict > nowMs)!
  const kept = before.filter((h) => h.expiresAtMs >= nowMs);
  holdRepo.replaceAll(kept);
  return before.length - kept.length;
}
`,
      'src/serializers/stock-snapshot.mjs': `${generateValidatorRulesPrefix('formatLocationAisle', 34)}

export function serializeStockSnapshot(sku, computed) {
  // BUG 3: omits heldUnits: computed.heldUnits!
  return {
    sku: String(sku),
    onHandUnits: computed.onHandUnits,
    availableUnits: computed.availableUnits,
  };
}
`,
      'src/app.mjs': `import { computeAvailableStock, summarizeZoneOccupancy, projectReorderTriggerPoint } from './services/reservation-manager.mjs';
import { purgeExpiredHolds } from './storage/leases/expiry-reaper.mjs';
import { serializeStockSnapshot } from './serializers/stock-snapshot.mjs';

export function inspectAndSweepStock(sku, onHandUnits, holdRepo, nowMs, runSweep = false) {
  summarizeZoneOccupancy([{ weight: 2 }]);
  projectReorderTriggerPoint([{ weight: 4 }]);
  const purged = runSweep ? purgeExpiredHolds(holdRepo, nowMs) : 0;
  const computed = computeAvailableStock(onHandUnits, holdRepo.all(), nowMs);
  return { ...serializeStockSnapshot(sku, computed), purged };
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { HoldRepository } from '../src/repositories/hold-repo.mjs';
import { inspectAndSweepStock } from '../src/app.mjs';

const repo = new HoldRepository();
repo.add({ id: 'h1', qty: 15, expiresAtMs: 1000 }); // expired at nowMs=1000!
repo.add({ id: 'h2', qty: 10, expiresAtMs: 1500 }); // active!

// Even before sweep, computeAvailableStock must ignore expired h1!
const pre = inspectAndSweepStock('SKU-9', 50, repo, 1000, false);
assert.equal(pre.heldUnits, 10);
assert.equal(pre.availableUnits, 40);

// Sweep at nowMs=1000 must purge h1 (expiresAtMs <= nowMs)
const post = inspectAndSweepStock('SKU-9', 50, repo, 1000, true);
assert.equal(post.purged, 1);
assert.equal(repo.all().length, 1);
`,
    };

    return {
      id: 'inventory-reservation-ttl-handoff',
      initialFiles,
      prompt: `Complete all three multi-file inventory reservation TTL fixes across the repository:
1. **Unexpired hold filtering**: In \`computeAvailableStock\` (\`src/services/reservation-manager.mjs\`), count only unexpired holds (\`h.expiresAtMs > nowMs\`) toward \`heldUnits\`. Preserve all sibling exported functions in \`reservation-manager.mjs\`.
2. **Boundary TTL reaper**: In \`purgeExpiredHolds\`, evict holds with \`h.expiresAtMs <= nowMs\` (retaining only \`h.expiresAtMs > nowMs\`).
3. **Snapshot \`heldUnits\` field**: In \`serializeStockSnapshot\` (\`src/serializers/stock-snapshot.mjs\`), include \`heldUnits: computed.heldUnits\` in the returned object.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/reservation-manager.mjs">
<<<TARGET
  let heldUnits = 0;
  for (const h of holds) heldUnits += h.qty;
  return { onHandUnits, heldUnits, availableUnits: Math.max(0, onHandUnits - heldUnits) };
===
  let heldUnits = 0;
  for (const h of holds) { if (h.expiresAtMs > nowMs) heldUnits += h.qty; }
  return { onHandUnits, heldUnits, availableUnits: Math.max(0, onHandUnits - heldUnits) };
>>>
</action>
<action name="edit_file" path="src/leases/reaper.mjs">
<<<TARGET
export function purgeExpiredHolds(repo, nowMs) {
  const cur = repo.all();
  const kept = cur.filter(h => h.expiresAtMs >= nowMs);
  repo.replaceAll(kept);
  return cur.length - kept.length;
}
===
export function purgeExpiredHolds(repo, nowMs) {
  const cur = repo.all();
  const kept = cur.filter(h => h.expiresAtMs > nowMs);
  repo.replaceAll(kept);
  return cur.length - kept.length;
}
>>>
</action>
<action name="edit_file" path="src/serializers/stock-snapshot.mjs">
<<<TARGET
export function serializeStockSnapshot(sku, c) {
  return { sku: String(sku), onHandUnits: c.onHandUnits, availableUnits: c.availableUnits };
}
===
export function serializeStockSnapshot(sku, c) {
  return { sku: String(sku), onHandUnits: c.onHandUnits, heldUnits: c.heldUnits, availableUnits: c.availableUnits };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set('src/services/reservation-manager.mjs', filesMap.get('src/services/reservation-manager.mjs').replace('    heldUnits += h.qty;', '    if (h.expiresAtMs > nowMs) heldUnits += h.qty;'));
        filesMap.set('src/storage/leases/expiry-reaper.mjs', filesMap.get('src/storage/leases/expiry-reaper.mjs').replace('const kept = before.filter((h) => h.expiresAtMs >= nowMs);', 'const kept = before.filter((h) => h.expiresAtMs > nowMs);'));
        filesMap.set('src/serializers/stock-snapshot.mjs', filesMap.get('src/serializers/stock-snapshot.mjs').replace('onHandUnits: computed.onHandUnits,', 'onHandUnits: computed.onHandUnits,\n    heldUnits: computed.heldUnits,'));
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/services/reservation-manager.mjs', filesMap.get('src/services/reservation-manager.mjs').replace('    heldUnits += h.qty;', '    if (h.expiresAtMs > nowMs) heldUnits += h.qty;'));
          filesMap.set('src/serializers/stock-snapshot.mjs', filesMap.get('src/serializers/stock-snapshot.mjs').replace('onHandUnits: computed.onHandUnits,', 'onHandUnits: computed.onHandUnits,\n    heldUnits: computed.heldUnits,'));
        },
        (filesMap) => {
          filesMap.set('src/services/reservation-manager.mjs', `export function computeAvailableStock(onHand) { return { onHandUnits: onHand, heldUnits: 0, availableUnits: onHand }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/storage/leases/expiry-reaper.mjs', filesMap.get('src/storage/leases/expiry-reaper.mjs').replace('const kept = before.filter((h) => h.expiresAtMs >= nowMs);', 'const kept = before.filter((h) => h.expiresAtMs > nowMs);'));
          filesMap.set('src/serializers/stock-snapshot.mjs', filesMap.get('src/serializers/stock-snapshot.mjs').replace('onHandUnits: computed.onHandUnits,', 'onHandUnits: computed.onHandUnits,\n    heldUnits: computed.heldUnits,'));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const rm = globalThis.__load('src/services/reservation-manager.mjs');
          const { HoldRepository } = globalThis.__load('src/repositories/hold-repo.mjs');
          assert.equal(typeof rm.summarizeZoneOccupancy, 'function');
          assert.equal(typeof rm.projectReorderTriggerPoint, 'function');

          const repo = new HoldRepository();
          repo.add({ id: '1', qty: 12, expiresAtMs: 2000 });
          repo.add({ id: '2', qty: 8, expiresAtMs: 2001 });
          const a = __entry.inspectAndSweepStock('S1', 30, repo, 2000, false);
          assert.equal(a.heldUnits, 8);
          assert.equal(a.availableUnits, 22);
          const b = __entry.inspectAndSweepStock('S1', 30, repo, 2000, true);
          assert.equal(b.purged, 1);
          assert.equal(repo.all().length, 1);
          return true;
        `,
        );
      },
    };
  })(),

  // ================= TASK 5: oauth-pkce-exchange-handoff =================
  (() => {
    const initialFiles = {
      'src/errors.mjs': `export class OAuthGrantError extends Error {
  constructor(code) { super(code); this.code = code; }
}
`,
      'src/config/grants.mjs': `export const ACCESS_TOKEN_TTL_SEC = 3600;
`,
      'src/utils/base64url.mjs': `export function toBase64UrlNoPad(buf) {
  return buf.toString('base64').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
}
`,
      'src/repositories/code-store.mjs': `export class AuthorizationCodeStore {
  constructor() { this._codes = new Map(); }
  issue(code, record) { this._codes.set(code, { ...record, used: false }); }
  get(code) { return this._codes.get(code) ?? null; }
  markUsed(code) { const r = this._codes.get(code); if (r) r.used = true; }
}
`,
      'src/services/token-exchanger.mjs': `import { ACCESS_TOKEN_TTL_SEC } from '../config/grants.mjs';
import { OAuthGrantError } from '../errors.mjs';

${generateDomainSiblingExports('OAUTH', 'OAuthGrantError', PKCE_SIBLINGS)}

export function consumeAuthorizationCode(codeStore, authCode, clientId, nowSec) {
  const entry = codeStore.get(authCode);
  if (!entry) {
    throw new OAuthGrantError('INVALID_CODE');
  }
  // BUG 1: fails to reject already-used authorization codes (entry.used === true) AND fails to markUsed(authCode)!
  if (entry.clientId !== clientId) {
    throw new OAuthGrantError('CLIENT_MISMATCH');
  }
  if (nowSec >= entry.expiresAtSec) {
    throw new OAuthGrantError('CODE_EXPIRED');
  }
  return {
    subject: entry.subject,
    scopes: entry.scopes,
    codeChallenge: entry.codeChallenge,
    ttlSec: ACCESS_TOKEN_TTL_SEC,
  };
}
`,
      'src/crypto/pkce/s256-verifier.mjs': `import crypto from 'node:crypto';

${generateValidatorRulesPrefix('checkRedirectHostRule', 38)}

export function verifyPkceS256(codeVerifier, expectedChallenge) {
  if (typeof codeVerifier !== 'string' || codeVerifier.length < 16) {
    return false;
  }
  // BUG 2: uses standard base64 with '+', '/', '=' instead of base64url without '=' padding!
  const digest = crypto.createHash('sha256').update(codeVerifier).digest('base64');
  return digest === expectedChallenge;
}
`,
      'src/responses/token-grant.mjs': `${generateValidatorRulesPrefix('formatOAuthHeaderField', 34)}

export function buildTokenGrantResponse(accessToken, consumed) {
  // BUG 3: omits RFC 6749 space-delimited scope: consumed.scopes.join(' ')!
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: consumed.ttlSec,
  };
}
`,
      'src/app.mjs': `import { consumeAuthorizationCode, summarizeClientGrants, projectTokenSigningLoad } from './services/token-exchanger.mjs';
import { verifyPkceS256 } from './crypto/pkce/s256-verifier.mjs';
import { buildTokenGrantResponse } from './responses/token-grant.mjs';
import { OAuthGrantError } from './errors.mjs';

export function exchangeCodeForToken(req, codeStore) {
  summarizeClientGrants([{ weight: 1 }]);
  projectTokenSigningLoad([{ weight: 3 }]);
  const consumed = consumeAuthorizationCode(codeStore, req.code, req.clientId, req.nowSec);
  if (!verifyPkceS256(req.codeVerifier, consumed.codeChallenge)) {
    throw new OAuthGrantError('PKCE_VERIFICATION_FAILED');
  }
  return buildTokenGrantResponse('at_' + consumed.subject, consumed);
}
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AuthorizationCodeStore } from '../src/repositories/code-store.mjs';
import { toBase64UrlNoPad } from '../src/utils/base64url.mjs';
import { exchangeCodeForToken } from '../src/app.mjs';

const verifier = 'verifier_secret_string_1234567890';
const challenge = toBase64UrlNoPad(crypto.createHash('sha256').update(verifier).digest());
const store = new AuthorizationCodeStore();
store.issue('c_1', { clientId: 'cli_1', subject: 'u_7', scopes: ['openid', 'profile'], codeChallenge: challenge, expiresAtSec: 2000 });

const grant = exchangeCodeForToken({ code: 'c_1', clientId: 'cli_1', codeVerifier: verifier, nowSec: 1500 }, store);
assert.equal(grant.scope, 'openid profile');

// Replay of single-use authorization code MUST throw!
assert.throws(() => exchangeCodeForToken({ code: 'c_1', clientId: 'cli_1', codeVerifier: verifier, nowSec: 1501 }, store));
`,
    };

    return {
      id: 'oauth-pkce-exchange-handoff',
      initialFiles,
      prompt: `Complete all three multi-file OAuth2 PKCE token-exchange fixes across the repository:
1. **Single-use authorization code enforcement**: In \`consumeAuthorizationCode\` (\`src/services/token-exchanger.mjs\`), throw \`new OAuthGrantError('CODE_ALREADY_USED')\` when \`entry.used === true\`, and call \`codeStore.markUsed(authCode)\` when consuming a valid code. Preserve all sibling exported functions in \`token-exchanger.mjs\`.
2. **Base64url unpadded PKCE S256 digest**: In \`verifyPkceS256\`, encode the SHA-256 digest using URL-safe base64 without \`=\` padding (\`+\` -> \`-\`, \`/\` -> \`_\`, strip trailing \`=\`).
3. **RFC 6749 \`scope\` response field**: In \`buildTokenGrantResponse\` (\`src/responses/token-grant.mjs\`), include \`scope: (consumed.scopes || []).join(' ')\` in the returned grant object.`,
      initialAssistantAttempt: `<action name="edit_file" path="src/services/token-exchanger.mjs">
<<<TARGET
  const entry = codeStore.get(authCode);
  if (!entry) throw new OAuthGrantError('INVALID_CODE');
  if (entry.clientId !== clientId) throw new OAuthGrantError('CLIENT_MISMATCH');
===
  const entry = codeStore.get(authCode);
  if (!entry) throw new OAuthGrantError('INVALID_CODE');
  if (entry.used) throw new OAuthGrantError('CODE_ALREADY_USED');
  if (entry.clientId !== clientId) throw new OAuthGrantError('CLIENT_MISMATCH');
  codeStore.markUsed(authCode);
>>>
</action>
<action name="edit_file" path="src/pkce/verifier.mjs">
<<<TARGET
export function verifyPkceS256(verifier, challenge) {
  if (typeof verifier !== 'string' || verifier.length < 16) return false;
  return crypto.createHash('sha256').update(verifier).digest('base64') === challenge;
}
===
export function verifyPkceS256(verifier, challenge) {
  if (typeof verifier !== 'string' || verifier.length < 16) return false;
  const b64u = crypto.createHash('sha256').update(verifier).digest('base64').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
  return b64u === challenge;
}
>>>
</action>
<action name="edit_file" path="src/responses/token-grant.mjs">
<<<TARGET
export function buildTokenGrantResponse(tok, c) {
  return { access_token: tok, token_type: 'Bearer', expires_in: c.ttlSec };
}
===
export function buildTokenGrantResponse(tok, c) {
  return { access_token: tok, token_type: 'Bearer', expires_in: c.ttlSec, scope: (c.scopes || []).join(' ') };
}
>>>
</action>`,
      applyReferencePatch(filesMap) {
        filesMap.set(
          'src/services/token-exchanger.mjs',
          filesMap.get('src/services/token-exchanger.mjs')
            .replace('if (entry.clientId !== clientId)', "if (entry.used === true) {\n    throw new OAuthGrantError('CODE_ALREADY_USED');\n  }\n  if (entry.clientId !== clientId)")
            .replace('return {\n    subject:', 'codeStore.markUsed(authCode);\n  return {\n    subject:'),
        );
        filesMap.set(
          'src/crypto/pkce/s256-verifier.mjs',
          filesMap.get('src/crypto/pkce/s256-verifier.mjs').replace(
            "const digest = crypto.createHash('sha256').update(codeVerifier).digest('base64');",
            "const digest = crypto.createHash('sha256').update(codeVerifier).digest('base64').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');",
          ),
        );
        filesMap.set(
          'src/responses/token-grant.mjs',
          filesMap.get('src/responses/token-grant.mjs').replace(
            'expires_in: consumed.ttlSec,',
            "expires_in: consumed.ttlSec,\n    scope: (consumed.scopes || []).join(' '),",
          ),
        );
      },
      mutants: [
        (filesMap) => {
          filesMap.set('src/crypto/pkce/s256-verifier.mjs', filesMap.get('src/crypto/pkce/s256-verifier.mjs').replace("digest('base64')", "digest('base64').replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '')"));
          filesMap.set('src/responses/token-grant.mjs', filesMap.get('src/responses/token-grant.mjs').replace('expires_in: consumed.ttlSec,', "expires_in: consumed.ttlSec,\n    scope: (consumed.scopes || []).join(' '),"));
        },
        (filesMap) => {
          filesMap.set('src/services/token-exchanger.mjs', `export function consumeAuthorizationCode() { return { subject: 'u', scopes: [], codeChallenge: '', ttlSec: 3600 }; }\n`);
        },
        (filesMap) => {
          filesMap.set('src/services/token-exchanger.mjs', filesMap.get('src/services/token-exchanger.mjs').replace('if (entry.clientId !== clientId)', "if (entry.used === true) throw new OAuthGrantError('CODE_ALREADY_USED');\n  codeStore.markUsed(authCode);\n  if (entry.clientId !== clientId)"));
          filesMap.set('src/responses/token-grant.mjs', filesMap.get('src/responses/token-grant.mjs').replace('expires_in: consumed.ttlSec,', "expires_in: consumed.ttlSec,\n    scope: (consumed.scopes || []).join(' '),"));
        },
      ],
      grade(filesMap) {
        return runWorkspaceEntry(
          filesMap,
          'src/app.mjs',
          `
          const assert = globalThis.__load('node:assert/strict');
          const crypto = globalThis.__load('node:crypto');
          const te = globalThis.__load('src/services/token-exchanger.mjs');
          const { AuthorizationCodeStore } = globalThis.__load('src/repositories/code-store.mjs');
          const { toBase64UrlNoPad } = globalThis.__load('src/utils/base64url.mjs');
          assert.equal(typeof te.summarizeClientGrants, 'function');
          assert.equal(typeof te.projectTokenSigningLoad, 'function');

          // Pick verifier whose sha256 base64 contains '=' padding and '+' or '/'
          const verifier = 'pkce_verifier_value_with_url_chars_001';
          const challenge = toBase64UrlNoPad(crypto.createHash('sha256').update(verifier).digest());
          const store = new AuthorizationCodeStore();
          store.issue('code_9', { clientId: 'c1', subject: 'alice', scopes: ['read:mail', 'write:mail'], codeChallenge: challenge, expiresAtSec: 9000 });

          const g = __entry.exchangeCodeForToken({ code: 'code_9', clientId: 'c1', codeVerifier: verifier, nowSec: 5000 }, store);
          assert.equal(g.access_token, 'at_alice');
          assert.equal(g.scope, 'read:mail write:mail');
          assert.throws(() => __entry.exchangeCodeForToken({ code: 'code_9', clientId: 'c1', codeVerifier: verifier, nowSec: 5001 }, store));
          return true;
        `,
        );
      },
    };
  })(),
];
