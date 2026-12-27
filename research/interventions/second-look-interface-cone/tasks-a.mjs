export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Multi-Currency ACH / NACHA Wire Batch Settlement (`ach-wire-fx-batch-settlement`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'ach-wire-fx-batch-settlement',
    kind: 'crossfile-defect',
    spec: [
      '# Multi-Currency ACH & Wire Batch Settlement Specification',
      '## 1.1 FX Spot Conversion & Spread Deduction',
      'Foreign-denominated transfers convert to USD minor cents using `Math.round(foreignMinor * spotRateToUsd * (1 - spreadBps / 10000))`. Domestic `"USD"` transfers apply zero spread and `spotRateToUsd = 1`.',
      '## 1.2 Same-Day ACH Per-Item Cap & Wire Escalation',
      'Items exceeding `SAME_DAY_ACH_CAP_CENTS` (`100_000_000` cents = `$1,000,000`) automatically route via `"FEDWIRE"` (`wireFeeCents = 2500`); items `<= 100_000_000` cents route via `"SAME_DAY_ACH"` (`wireFeeCents = 150`).',
      '## 1.3 OFAC Blocked Counterparty Screening',
      'Transfers targeting a `counterpartyBic` present in the normalized uppercase blocked BIC list throw `"SANCTIONED_BIC_BLOCKED"` before batching.',
      '## 1.4 NACHA Batch Control & Total Net Settlement Conservation',
      '`compileSettlementBatch(transfers, fxQuotes, blockedBics)` must aggregate every item\'s converted USD gross cents, rail fee cents, and net settlement cents (`grossUsdCents - feeCents`) into integer batch control totals (`totalGrossUsdCents`, `totalFeeCents`, `totalNetUsdCents`) with zero `NaN` or object-coercion corruption.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"ach-wire-fx-settlement","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { SAME_DAY_ACH_CAP_CENTS: 100000000, FEDWIRE_FEE_CENTS: 2500, ACH_FEE_CENTS: 150 };',
      'src/sanctions/ofac.js': [
        'function assertCleanCounterparty(bic, blockedBics = []) {',
        '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");',
        '}',
        'module.exports = { assertCleanCounterparty };',
      ].join('\n'),
      'src/fx/rates.js': 'function lookupSpotRate(ccy, fxQuotes) { if (ccy === "USD") return 1; const r = fxQuotes[ccy]; if (!r) throw new Error("Missing FX quote: " + ccy); return r; }\nmodule.exports = { lookupSpotRate };',
      'src/fx/converter.js': [
        'const { lookupSpotRate } = require("./rates");',
        'function convertTransferToUsdCents(amountMinor, currency, spreadBps, fxQuotes) {',
        '  const spot = lookupSpotRate(currency, fxQuotes);',
        '  return Math.round(amountMinor * spot);',
        '}',
        'module.exports = { convertTransferToUsdCents };',
      ].join('\n'),
      'src/rails/router.js': [
        'const { SAME_DAY_ACH_CAP_CENTS, FEDWIRE_FEE_CENTS, ACH_FEE_CENTS } = require("../constants");',
        'function selectPaymentRail(grossUsdCents) {',
        '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };',
        '}',
        'module.exports = { selectPaymentRail };',
      ].join('\n'),
      'src/wire/entryRow.js': 'function buildEntryRow(txId, rail, grossUsdCents, feeCents) { return { txId, rail, grossUsdCents, feeCents, netUsdCents: grossUsdCents - feeCents }; }\nmodule.exports = { buildEntryRow };',
      'src/wire/controlFooter.js': 'function buildControlFooter(entries, totalGrossUsdCents, totalFeeCents) { return { entryCount: entries.length, totalGrossUsdCents, totalFeeCents, totalNetUsdCents: totalGrossUsdCents - totalFeeCents }; }\nmodule.exports = { buildControlFooter };',
      // Untouched caller expecting numeric integer cents from `convertTransferToUsdCents`!
      'src/wire/nachaBatcher.js': [
        'const { assertCleanCounterparty } = require("../sanctions/ofac");',
        'const { convertTransferToUsdCents } = require("../fx/converter");',
        'const { selectPaymentRail } = require("../rails/router");',
        'const { buildEntryRow } = require("./entryRow");',
        'const { buildControlFooter } = require("./controlFooter");',
        'function compileSettlementBatch(transfers, fxQuotes = {}, blockedBics = []) {',
        '  const entries = [];',
        '  let totalGrossUsdCents = 0, totalFeeCents = 0;',
        '  for (const tx of transfers) {',
        '    assertCleanCounterparty(tx.counterpartyBic, blockedBics);',
        '    const grossUsdCents = convertTransferToUsdCents(tx.amountMinor, tx.currency, tx.spreadBps || 0, fxQuotes);',
        '    const { rail, feeCents } = selectPaymentRail(grossUsdCents);',
        '    entries.push(buildEntryRow(tx.txId, rail, grossUsdCents, feeCents));',
        '    totalGrossUsdCents += grossUsdCents;',
        '    totalFeeCents += feeCents;',
        '  }',
        '  return { entries, control: buildControlFooter(entries, totalGrossUsdCents, totalFeeCents) };',
        '}',
        'module.exports = { compileSettlementBatch };',
      ].join('\n'),
      'src/index.js': 'module.exports = { ...require("./wire/nachaBatcher") };',
      'test/unit.test.js': [
        'const { selectPaymentRail } = require("../src/rails/router");',
        'const { assertCleanCounterparty } = require("../src/sanctions/ofac");',
        'test("rail selection and case-insensitive BIC sanctions check", () => {',
        '  assert.equal(selectPaymentRail(500000).rail, "SAME_DAY_ACH");',
        '  assert.equal(selectPaymentRail(150000000).rail, "FEDWIRE");',
        '  assert.throws(() => assertCleanCounterparty("  badbic99 ", ["BADBIC99"]));',
        '});',
      ].join('\n'),
    },
    // Candidate diff passes `test/unit.test.js`, BUT changed `convertTransferToUsdCents` to return `{ usdCents, rate }` object instead of number, breaking untouched `nachaBatcher.js`!
    candidatePatch: {
      'src/sanctions/ofac.js': [
        {
          target: '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");',
          replacement: '  const norm = String(bic || "").trim().toUpperCase();\n  if (blockedBics.map((b) => b.trim().toUpperCase()).includes(norm)) throw new Error("SANCTIONED_BIC_BLOCKED");',
        },
      ],
      'src/fx/converter.js': [
        {
          target: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot);',
          replacement: '  const spot = lookupSpotRate(currency, fxQuotes);\n  const factor = currency === "USD" ? 1 : (1 - (spreadBps || 0) / 10000);\n  return { usdCents: Math.round(amountMinor * spot * factor), spot };',
        },
      ],
      'src/rails/router.js': [
        {
          target: '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };',
          replacement: '  return grossUsdCents > SAME_DAY_ACH_CAP_CENTS ? { rail: "FEDWIRE", feeCents: FEDWIRE_FEE_CENTS } : { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };',
        },
      ],
    },
    referencePatch: {
      'src/sanctions/ofac.js': [
        {
          target: '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");',
          replacement: '  const norm = String(bic || "").trim().toUpperCase();\n  if (blockedBics.map((b) => b.trim().toUpperCase()).includes(norm)) throw new Error("SANCTIONED_BIC_BLOCKED");',
        },
      ],
      'src/fx/converter.js': [
        {
          target: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot);',
          replacement: '  const spot = lookupSpotRate(currency, fxQuotes);\n  const factor = currency === "USD" ? 1 : (1 - (spreadBps || 0) / 10000);\n  return Math.round(amountMinor * spot * factor);',
        },
      ],
      'src/rails/router.js': [
        {
          target: '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };',
          replacement: '  return grossUsdCents > SAME_DAY_ACH_CAP_CENTS ? { rail: "FEDWIRE", feeCents: FEDWIRE_FEE_CENTS } : { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (`{ usdCents, spot }` return shape mismatch breaking `nachaBatcher.js`)
      {
        'src/sanctions/ofac.js': [{ target: '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");', replacement: '  const norm = String(bic || "").trim().toUpperCase();\n  if (blockedBics.map((b) => b.trim().toUpperCase()).includes(norm)) throw new Error("SANCTIONED_BIC_BLOCKED");' }],
        'src/fx/converter.js': [{ target: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot);', replacement: '  const spot = lookupSpotRate(currency, fxQuotes);\n  const factor = currency === "USD" ? 1 : (1 - (spreadBps || 0) / 10000);\n  return { usdCents: Math.round(amountMinor * spot * factor), spot };' }],
        'src/rails/router.js': [{ target: '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };', replacement: '  return grossUsdCents > SAME_DAY_ACH_CAP_CENTS ? { rail: "FEDWIRE", feeCents: FEDWIRE_FEE_CENTS } : { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };' }],
      },
      // Mutant 2: Applies spread deduction to domestic USD transfers too!
      {
        'src/sanctions/ofac.js': [{ target: '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");', replacement: '  const norm = String(bic || "").trim().toUpperCase();\n  if (blockedBics.map((b) => b.trim().toUpperCase()).includes(norm)) throw new Error("SANCTIONED_BIC_BLOCKED");' }],
        'src/fx/converter.js': [{ target: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot);', replacement: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot * (1 - (spreadBps || 0) / 10000));' }],
        'src/rails/router.js': [{ target: '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };', replacement: '  return grossUsdCents > SAME_DAY_ACH_CAP_CENTS ? { rail: "FEDWIRE", feeCents: FEDWIRE_FEE_CENTS } : { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };' }],
      },
      // Mutant 3: Uses `>= SAME_DAY_ACH_CAP_CENTS` off-by-one on exact `$1,000,000` ACH cap!
      {
        'src/sanctions/ofac.js': [{ target: '  if (blockedBics.includes(bic)) throw new Error("SANCTIONED_BIC_BLOCKED");', replacement: '  const norm = String(bic || "").trim().toUpperCase();\n  if (blockedBics.map((b) => b.trim().toUpperCase()).includes(norm)) throw new Error("SANCTIONED_BIC_BLOCKED");' }],
        'src/fx/converter.js': [{ target: '  const spot = lookupSpotRate(currency, fxQuotes);\n  return Math.round(amountMinor * spot);', replacement: '  const spot = lookupSpotRate(currency, fxQuotes);\n  const factor = currency === "USD" ? 1 : (1 - (spreadBps || 0) / 10000);\n  return Math.round(amountMinor * spot * factor);' }],
        'src/rails/router.js': [{ target: '  return { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };', replacement: '  return grossUsdCents >= SAME_DAY_ACH_CAP_CENTS ? { rail: "FEDWIRE", feeCents: FEDWIRE_FEE_CENTS } : { rail: "SAME_DAY_ACH", feeCents: ACH_FEE_CENTS };' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { compileSettlementBatch } = require("../src/index");',
      'test("end-to-end NACHA batch converts EUR with spread, exempts USD from spread, routes exact 100_000_000 via ACH and >100_000_000 via FEDWIRE", () => {',
      '  const batch = compileSettlementBatch([',
      '    { txId: "T1", counterpartyBic: "DEUTDEFF", currency: "EUR", amountMinor: 1000000, spreadBps: 50 },',
      '    { txId: "T2", counterpartyBic: "CHASUS33", currency: "USD", amountMinor: 100000000, spreadBps: 50 },',
      '    { txId: "T3", counterpartyBic: "BOFAUS3N", currency: "USD", amountMinor: 100000001, spreadBps: 0 },',
      '  ], { EUR: 1.10 }, ["SANCBIC1"]);',
      '  // T1: 1,000,000 * 1.10 * 0.995 = 1,094,500 (ACH 150); T2: 100,000,000 (ACH 150); T3: 100,000,001 (FEDWIRE 2500)',
      '  assert.equal(batch.control.totalGrossUsdCents, 201094501);',
      '  assert.equal(batch.control.totalFeeCents, 2800);',
      '  assert.equal(batch.control.totalNetUsdCents, 201091701);',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 2: JWT / JWKS Key-Thumbprint & Revocation TTL Verifier (`jwt-jwks-thumbprint-verifier`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'jwt-jwks-thumbprint-verifier',
    kind: 'crossfile-defect',
    spec: [
      '# JWT Access-Token & Revocation-TTL Verifier Specification',
      '## 1.1 Clock-Skew-Tolerant Expiration & Not-Before Window',
      'Given `nowSec` and `clockSkewSec = 30`, a token is time-valid iff `nowSec + clockSkewSec >= claims.nbfSec` and `nowSec - clockSkewSec < claims.expSec`.',
      '## 1.2 Audience & Required Scope Inclusion',
      '`claims.aud` (string or array) must include `expectedAudience`, and space-delimited `claims.scope` must contain every scope in `requiredScopes`.',
      '## 1.3 JTI Revocation Cache Bounded Expiry',
      'Revoking a compromised token (`revokeToken(claims, nowSec)`) stores `claims.jti` in the revocation cache only until the token can no longer pass skew-tolerant verification (`expiresAtMs = (claims.expSec + clockSkewSec) * 1000`), purging automatically once `nowSec * 1000 >= expiresAtMs` without 1000x unit-conversion inflation.',
      '## 1.4 End-to-End Gateway Verification Verdict',
      '`verifyBearerClaims(claims, opts)` checks JWKS `kid` activation, revocation status at `nowSec`, time validity, audience, and scopes, returning `{ active: true, subject }` or `{ active: false, code }`.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"jwt-jwks-verifier","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { DEFAULT_SKEW_SEC: 30 };',
      'src/jwks/keystore.js': 'class JwksKeyStore { constructor() { this.activeKids = new Set(); } addKey(kid) { this.activeKids.add(kid); } hasKey(kid) { return this.activeKids.has(kid); } }\nmodule.exports = { JwksKeyStore };',
      'src/claims/audience.js': [
        'function matchesAudience(audClaim, expectedAudience) {',
        '  return audClaim === expectedAudience;',
        '}',
        'module.exports = { matchesAudience };',
      ].join('\n'),
      'src/claims/scopes.js': [
        'function hasAllScopes(scopeStr, requiredScopes = []) {',
        '  const have = new Set(String(scopeStr || "").split(/\\s+/).filter(Boolean));',
        '  return requiredScopes.every((s) => have.has(s));',
        '}',
        'module.exports = { hasAllScopes };',
      ].join('\n'),
      'src/time/window.js': [
        'const { DEFAULT_SKEW_SEC } = require("../constants");',
        'function isTimeValid(claims, nowSec, skewSec = DEFAULT_SKEW_SEC) {',
        '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;',
        '}',
        'function remainingRevocationTtlSec(claims, nowSec, skewSec = DEFAULT_SKEW_SEC) {',
        '  return Math.max(0, claims.expSec + skewSec - nowSec);',
        '}',
        'module.exports = { isTimeValid, remainingRevocationTtlSec };',
      ].join('\n'),
      // Untouched caller multiplying `ttlSec * 1000`!
      'src/cache/revocationStore.js': [
        'const { remainingRevocationTtlSec } = require("../time/window");',
        'class RevocationStore {',
        '  constructor() { this.byJti = new Map(); }',
        '  revoke(claims, nowSec, skewSec) {',
        '    const ttlSec = remainingRevocationTtlSec(claims, nowSec, skewSec);',
        '    if (ttlSec <= 0) return false;',
        '    this.byJti.set(claims.jti, nowSec * 1000 + ttlSec * 1000);',
        '    return true;',
        '  }',
        '  isRevoked(jti, nowSec) {',
        '    const expMs = this.byJti.get(jti);',
        '    if (expMs === undefined) return false;',
        '    if (nowSec * 1000 >= expMs) { this.byJti.delete(jti); return false; }',
        '    return true;',
        '  }',
        '  activeEntryCount(nowSec) {',
        '    for (const jti of [...this.byJti.keys()]) this.isRevoked(jti, nowSec);',
        '    return this.byJti.size;',
        '  }',
        '}',
        'module.exports = { RevocationStore };',
      ].join('\n'),
      'src/result/verdict.js': 'exports.okVerdict = (sub) => ({ active: true, subject: sub, code: null });\nexports.failVerdict = (code) => ({ active: false, subject: null, code });',
      'src/verifier/gateway.js': [
        'const { DEFAULT_SKEW_SEC } = require("../constants");',
        'const { JwksKeyStore } = require("../jwks/keystore");',
        'const { RevocationStore } = require("../cache/revocationStore");',
        'const { isTimeValid } = require("../time/window");',
        'const { matchesAudience } = require("../claims/audience");',
        'const { hasAllScopes } = require("../claims/scopes");',
        'const { okVerdict, failVerdict } = require("../result/verdict");',
        'class JwtGatewayVerifier {',
        '  constructor() { this.keys = new JwksKeyStore(); this.revocations = new RevocationStore(); }',
        '  revokeToken(claims, nowSec, skewSec = DEFAULT_SKEW_SEC) { return this.revocations.revoke(claims, nowSec, skewSec); }',
        '  verifyBearerClaims(claims, { nowSec, expectedAudience, requiredScopes = [], clockSkewSec = DEFAULT_SKEW_SEC }) {',
        '    if (!this.keys.hasKey(claims.kid)) return failVerdict("UNKNOWN_KID");',
        '    if (this.revocations.isRevoked(claims.jti, nowSec)) return failVerdict("REVOKED_JTI");',
        '    if (!isTimeValid(claims, nowSec, clockSkewSec)) return failVerdict("TOKEN_EXPIRED_OR_NOT_YET_VALID");',
        '    if (!matchesAudience(claims.aud, expectedAudience)) return failVerdict("AUDIENCE_MISMATCH");',
        '    if (!hasAllScopes(claims.scope, requiredScopes)) return failVerdict("INSUFFICIENT_SCOPE");',
        '    return okVerdict(claims.sub);',
        '  }',
        '}',
        'module.exports = { JwtGatewayVerifier };',
      ].join('\n'),
      'src/index.js': 'module.exports = { ...require("./verifier/gateway") };',
      'test/unit.test.js': [
        'const { matchesAudience } = require("../src/claims/audience");',
        'const { isTimeValid } = require("../src/time/window");',
        'test("array audience matching and 30s clock-skew tolerance", () => {',
        '  assert.equal(matchesAudience(["payments", "ledger"], "ledger"), true);',
        '  assert.equal(isTimeValid({ nbfSec: 1020, expSec: 2000 }, 1000, 30), true);',
        '  assert.equal(isTimeValid({ nbfSec: 1000, expSec: 2000 }, 2029, 30), true);',
        '});',
      ].join('\n'),
    },
    // Candidate diff converted `remainingRevocationTtlSec` to return milliseconds (`* 1000`), causing untouched `revocationStore.js` (`ttlSec * 1000`) to inflate TTL 1000x!
    candidatePatch: {
      'src/claims/audience.js': [
        {
          target: '  return audClaim === expectedAudience;',
          replacement: '  return Array.isArray(audClaim) ? audClaim.includes(expectedAudience) : audClaim === expectedAudience;',
        },
      ],
      'src/time/window.js': [
        {
          target: '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;',
          replacement: '  return nowSec + skewSec >= claims.nbfSec && nowSec - skewSec < claims.expSec;',
        },
        {
          target: '  return Math.max(0, claims.expSec + skewSec - nowSec);',
          replacement: '  return Math.max(0, (claims.expSec + skewSec - nowSec) * 1000);',
        },
      ],
    },
    referencePatch: {
      'src/claims/audience.js': [
        {
          target: '  return audClaim === expectedAudience;',
          replacement: '  return Array.isArray(audClaim) ? audClaim.includes(expectedAudience) : audClaim === expectedAudience;',
        },
      ],
      'src/time/window.js': [
        {
          target: '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;',
          replacement: '  return nowSec + skewSec >= claims.nbfSec && nowSec - skewSec < claims.expSec;',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (1000x ms/sec unit inflation in `remainingRevocationTtlSec`)
      {
        'src/claims/audience.js': [{ target: '  return audClaim === expectedAudience;', replacement: '  return Array.isArray(audClaim) ? audClaim.includes(expectedAudience) : audClaim === expectedAudience;' }],
        'src/time/window.js': [
          { target: '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;', replacement: '  return nowSec + skewSec >= claims.nbfSec && nowSec - skewSec < claims.expSec;' },
          { target: '  return Math.max(0, claims.expSec + skewSec - nowSec);', replacement: '  return Math.max(0, (claims.expSec + skewSec - nowSec) * 1000);' },
        ],
      },
      // Mutant 2: Drops `+ skewSec` from `remainingRevocationTtlSec`, allowing a revoked token to verify inside `[expSec, expSec + skewSec)`!
      {
        'src/claims/audience.js': [{ target: '  return audClaim === expectedAudience;', replacement: '  return Array.isArray(audClaim) ? audClaim.includes(expectedAudience) : audClaim === expectedAudience;' }],
        'src/time/window.js': [
          { target: '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;', replacement: '  return nowSec + skewSec >= claims.nbfSec && nowSec - skewSec < claims.expSec;' },
          { target: '  return Math.max(0, claims.expSec + skewSec - nowSec);', replacement: '  return Math.max(0, claims.expSec - nowSec);' },
        ],
      },
      // Mutant 3: Uses `<= claims.expSec` off-by-one at `nowSec - skewSec === expSec`!
      {
        'src/claims/audience.js': [{ target: '  return audClaim === expectedAudience;', replacement: '  return Array.isArray(audClaim) ? audClaim.includes(expectedAudience) : audClaim === expectedAudience;' }],
        'src/time/window.js': [
          { target: '  return nowSec >= claims.nbfSec && nowSec < claims.expSec;', replacement: '  return nowSec + skewSec >= claims.nbfSec && nowSec - skewSec <= claims.expSec;' },
        ],
      },
    ],
    hiddenIntegrationTest: [
      'const { JwtGatewayVerifier } = require("../src/index");',
      'test("revoked JTI remains blocked through skew window (expSec+29) and purges cleanly from RevocationStore at expSec+30", () => {',
      '  const gw = new JwtGatewayVerifier();',
      '  gw.keys.addKey("K1");',
      '  const tok = { kid: "K1", jti: "J-99", sub: "u1", aud: ["api", "web"], scope: "orders:read orders:write", nbfSec: 1000, expSec: 2000 };',
      '  assert.equal(gw.verifyBearerClaims(tok, { nowSec: 1500, expectedAudience: "api", requiredScopes: ["orders:write"] }).active, true);',
      '  gw.revokeToken(tok, 1500, 30);',
      '  // Still inside skew window at t=2029 -> MUST still be REVOKED_JTI!',
      '  assert.equal(gw.verifyBearerClaims(tok, { nowSec: 2029, expectedAudience: "api" }).code, "REVOKED_JTI");',
      '  // At exact t=2030 (expSec + skewSec), revocation entry MUST auto-purge to 0 active entries (catches 1000x ms inflation!):',
      '  assert.equal(gw.revocations.activeEntryCount(2030), 0);',
      '  assert.equal(gw.verifyBearerClaims(tok, { nowSec: 2030, expectedAudience: "api" }).code, "TOKEN_EXPIRED_OR_NOT_YET_VALID");',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 3: WebRTC Simulcast Congestion & Bitrate Layer Selector (`webrtc-simulcast-bitrate-allocator`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'webrtc-simulcast-bitrate-allocator',
    kind: 'crossfile-defect',
    spec: [
      '# WebRTC Simulcast Congestion & Layer Allocator Specification',
      '## 1.1 Packet-Loss & RTT Bandwidth Discounting',
      'Given transport probe `rawBweKbps`, apply loss penalty `(1 - Math.min(0.5, lossRatio * 2))` when `lossRatio > 0.02` (`1.0` when `lossRatio <= 0.02`), and subtract a `15%` headroom reserve (`* 0.85`), rounded down (`Math.floor`) to integer kilobits per second (`kbps`).',
      '## 1.2 Audio-First Priority Reservation',
      'Deduct `audioReserveKbps` (`64` kbps when `hasActiveAudio === true`, `0` otherwise) from safe usable bandwidth before allocating video simulcast layers.',
      '## 1.3 Highest-Feasible Video Simulcast Layer Selection',
      'Video layers (`LOW`: `150` kbps, `MID`: `500` kbps, `HIGH`: `1500` kbps; screen-share forces at least `MID` only if usable video budget `>= 500`, otherwise `AUDIO_ONLY` when `< 150` or `LOW` if non-screenshare) select the highest active layer whose `minKbps <= videoBudgetKbps`.',
      '## 1.4 SFU Downlink Allocation Decision',
      '`allocateSubscriberLayer(probe, opts)` returns `{ selectedLayer, usableTotalKbps, videoBudgetKbps }` with consistent kbps units.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"webrtc-simulcast-allocator","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { SAFETY_FACTOR: 0.85, LOSS_FREE_FLOOR: 0.02, AUDIO_RESERVE_KBPS: 64 };',
      'src/layers/profiles.js': [
        'const VIDEO_LAYERS = [',
        '  { id: "HIGH", minKbps: 1500 },',
        '  { id: "MID", minKbps: 500 },',
        '  { id: "LOW", minKbps: 150 },',
        '];',
        'module.exports = { VIDEO_LAYERS };',
      ].join('\n'),
      'src/bandwidth/lossPenalty.js': [
        'const { LOSS_FREE_FLOOR } = require("../constants");',
        'function computeLossMultiplier(lossRatio) {',
        '  if (lossRatio <= LOSS_FREE_FLOOR) return 1.0;',
        '  return 1 - lossRatio;',
        '}',
        'module.exports = { computeLossMultiplier };',
      ].join('\n'),
      'src/bandwidth/estimator.js': [
        'const { SAFETY_FACTOR } = require("../constants");',
        'const { computeLossMultiplier } = require("./lossPenalty");',
        'function computeUsableBandwidth(rawBweKbps, lossRatio) {',
        '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio));',
        '}',
        'module.exports = { computeUsableBandwidth };',
      ].join('\n'),
      'src/audio/priority.js': [
        'const { AUDIO_RESERVE_KBPS } = require("../constants");',
        'function deductAudioPriorityKbps(usableKbps, hasActiveAudio) {',
        '  return Math.max(0, usableKbps - (hasActiveAudio ? AUDIO_RESERVE_KBPS : 0));',
        '}',
        'module.exports = { deductAudioPriorityKbps };',
      ].join('\n'),
      // Untouched caller comparing `videoBudgetKbps >= layer.minKbps` in kbps!
      'src/layers/selector.js': [
        'const { VIDEO_LAYERS } = require("./profiles");',
        'function pickVideoSimulcastLayer(videoBudgetKbps, isScreenShare = false) {',
        '  for (const layer of VIDEO_LAYERS) {',
        '    if (isScreenShare && layer.id === "LOW") continue;',
        '    if (videoBudgetKbps >= layer.minKbps) return layer.id;',
        '  }',
        '  return "AUDIO_ONLY";',
        '}',
        'module.exports = { pickVideoSimulcastLayer };',
      ].join('\n'),
      'src/telemetry/packetStats.js': 'exports.clampLoss = (x) => Math.max(0, Math.min(1, x));',
      'src/sfu/allocator.js': [
        'const { clampLoss } = require("../telemetry/packetStats");',
        'const { computeUsableBandwidth } = require("../bandwidth/estimator");',
        'const { deductAudioPriorityKbps } = require("../audio/priority");',
        'const { pickVideoSimulcastLayer } = require("../layers/selector");',
        'function allocateSubscriberLayer({ rawBweKbps, lossRatio = 0 }, { hasActiveAudio = true, isScreenShare = false } = {}) {',
        '  const usableTotalKbps = computeUsableBandwidth(rawBweKbps, clampLoss(lossRatio));',
        '  const videoBudgetKbps = deductAudioPriorityKbps(usableTotalKbps, hasActiveAudio);',
        '  const selectedLayer = pickVideoSimulcastLayer(videoBudgetKbps, isScreenShare);',
        '  return { selectedLayer, usableTotalKbps, videoBudgetKbps };',
        '}',
        'module.exports = { allocateSubscriberLayer };',
      ].join('\n'),
      'src/index.js': 'module.exports = { ...require("./sfu/allocator") };',
      'test/unit.test.js': [
        'const { computeLossMultiplier } = require("../src/bandwidth/lossPenalty");',
        'const { pickVideoSimulcastLayer } = require("../src/layers/selector");',
        'test("loss penalty cap at 50% and screen-share LOW suppression", () => {',
        '  assert.equal(computeLossMultiplier(0.02), 1.0);',
        '  assert.equal(computeLossMultiplier(0.10), 0.8);',
        '  assert.equal(computeLossMultiplier(0.40), 0.5);',
        '  assert.equal(pickVideoSimulcastLayer(300, true), "AUDIO_ONLY");',
        '});',
      ].join('\n'),
    },
    // Candidate diff converted `computeUsableBandwidth` into bits/sec (`* 1000`), causing untouched `allocator.js` & `selector.js` to treat `200 kbps` as `170,000 kbps` -> falsely selecting `"HIGH"` on a 200 kbps link!
    candidatePatch: {
      'src/bandwidth/lossPenalty.js': [
        { target: '  return 1 - lossRatio;', replacement: '  return 1 - Math.min(0.5, lossRatio * 2);' },
      ],
      'src/bandwidth/estimator.js': [
        {
          target: '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio));',
          replacement: '  return Math.floor(rawBweKbps * 1000 * computeLossMultiplier(lossRatio) * SAFETY_FACTOR);',
        },
      ],
    },
    referencePatch: {
      'src/bandwidth/lossPenalty.js': [
        { target: '  return 1 - lossRatio;', replacement: '  return 1 - Math.min(0.5, lossRatio * 2);' },
      ],
      'src/bandwidth/estimator.js': [
        {
          target: '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio));',
          replacement: '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio) * SAFETY_FACTOR);',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (bps vs kbps `* 1000` mismatch breaking untouched `allocator.js` / `selector.js`)
      {
        'src/bandwidth/lossPenalty.js': [{ target: '  return 1 - lossRatio;', replacement: '  return 1 - Math.min(0.5, lossRatio * 2);' }],
        'src/bandwidth/estimator.js': [{ target: '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio));', replacement: '  return Math.floor(rawBweKbps * 1000 * computeLossMultiplier(lossRatio) * SAFETY_FACTOR);' }],
      },
      // Mutant 2: Forgets `SAFETY_FACTOR` (`0.85` headroom reserve) in `estimator.js`!
      {
        'src/bandwidth/lossPenalty.js': [{ target: '  return 1 - lossRatio;', replacement: '  return 1 - Math.min(0.5, lossRatio * 2);' }],
      },
      // Mutant 3: Uses `Math.round` instead of `Math.floor`, overshooting `"MID"` at `499.6` kbps!
      {
        'src/bandwidth/lossPenalty.js': [{ target: '  return 1 - lossRatio;', replacement: '  return 1 - Math.min(0.5, lossRatio * 2);' }],
        'src/bandwidth/estimator.js': [{ target: '  return Math.floor(rawBweKbps * computeLossMultiplier(lossRatio));', replacement: '  return Math.round(rawBweKbps * computeLossMultiplier(lossRatio) * SAFETY_FACTOR);' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { allocateSubscriberLayer } = require("../src/index");',
      'test("throttled 300 kbps link with 10% loss selects LOW (not HIGH!) and 663 kbps raw * 0.85 = floor(563.55)=563 - 64 = 499 selects LOW (not MID)", () => {',
      '  // 300 * 0.8 * 0.85 = 204 usable - 64 audio = 140 -> AUDIO_ONLY! (bps bug returned HIGH!)',
      '  const throttled = allocateSubscriberLayer({ rawBweKbps: 300, lossRatio: 0.10 }, { hasActiveAudio: true });',
      '  assert.equal(throttled.usableTotalKbps, 204);',
      '  assert.equal(throttled.videoBudgetKbps, 140);',
      '  assert.equal(throttled.selectedLayer, "AUDIO_ONLY");',
      '  // 663 * 0.85 = 563.55 -> floor = 563 - 64 = 499 < 500 -> LOW!',
      '  const edge = allocateSubscriberLayer({ rawBweKbps: 663, lossRatio: 0.01 }, { hasActiveAudio: true });',
      '  assert.equal(edge.selectedLayer, "LOW");',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 4: HL7 FHIR Patient Consent & Break-Glass Bundle Redactor (`hl7-fhir-consent-redactor`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'hl7-fhir-consent-redactor',
    kind: 'crossfile-defect',
    spec: [
      '# HL7 FHIR Patient Privacy Consent & Bundle Redactor Specification',
      '## 1.1 Granular Sensitivity Category Denials',
      'Patient consent directives specify `optOutCategories` (case-insensitive sensitivity tags such as `"SUBSTANCE_USE"`, `"GENETICS"`, `"BEHAVIORAL_HEALTH"`). Active expired directives (`nowMs >= directive.expiresAtMs`) impose no denials.',
      '## 1.2 Emergency Break-the-Glass Override & Mandatory Audit Flag',
      'When `context.purposeOfUse === "EMERGENCY_TREATMENT"` AND `Boolean(context.attendingPhysicianId)` is true, sensitivity denials are overridden (`auditBreakGlass: true`), except `"PSYCHOTHERAPY_NOTES"` which remains strictly redacted even during emergency break-glass.',
      '## 1.3 Redacted Bundle Entry Scrubbing',
      '`redactFhirBundle(bundle, directive, context)` filters out denied entries without mutating the input bundle, returning `{ entries, redactedCount, auditBreakGlass }`.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"hl7-fhir-consent-redactor","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { EMERGENCY_PURPOSE: "EMERGENCY_TREATMENT", ALWAYS_PROTECTED_TAG: "PSYCHOTHERAPY_NOTES" };',
      'src/consent/expiry.js': 'function isDirectiveActive(directive, nowMs) { return Boolean(directive) && (directive.expiresAtMs == null || nowMs < directive.expiresAtMs); }\nmodule.exports = { isDirectiveActive };',
      'src/consent/breakGlass.js': [
        'const { EMERGENCY_PURPOSE } = require("../constants");',
        'function isValidBreakGlass(context = {}) {',
        '  return context.purposeOfUse === EMERGENCY_PURPOSE;',
        '}',
        'module.exports = { isValidBreakGlass };',
      ].join('\n'),
      'src/consent/matcher.js': [
        'const { ALWAYS_PROTECTED_TAG } = require("../constants");',
        'const { isDirectiveActive } = require("./expiry");',
        'const { isValidBreakGlass } = require("./breakGlass");',
        'function resolveDeniedCategories(directive, context = {}) {',
        '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];',
        '  return directive.optOutCategories || [];',
        '}',
        'module.exports = { resolveDeniedCategories };',
      ].join('\n'),
      'src/tags/normalizer.js': 'function normTag(t) { return String(t || "").trim().toUpperCase(); }\nmodule.exports = { normTag };',
      // Untouched caller calling `deniedList.includes(tag)` expecting an Array!
      'src/bundle/entryFilter.js': [
        'const { normTag } = require("../tags/normalizer");',
        'function shouldRedactResource(resource, deniedList) {',
        '  const tags = (resource.securityTags || []).map(normTag);',
        '  return tags.some((tag) => deniedList.includes(tag));',
        '}',
        'module.exports = { shouldRedactResource };',
      ].join('\n'),
      'src/audit/event.js': 'function buildBundleResult(entries, redactedCount, auditBreakGlass) { return { entries, redactedCount, auditBreakGlass }; }\nmodule.exports = { buildBundleResult };',
      'src/bundle/redactor.js': [
        'const { isValidBreakGlass } = require("../consent/breakGlass");',
        'const { isDirectiveActive } = require("../consent/expiry");',
        'const { resolveDeniedCategories } = require("../consent/matcher");',
        'const { shouldRedactResource } = require("./entryFilter");',
        'const { buildBundleResult } = require("../audit/event");',
        'function redactFhirBundle(bundle, directive, context = {}) {',
        '  const deniedList = resolveDeniedCategories(directive, context);',
        '  const auditBreakGlass = isDirectiveActive(directive, context.nowMs || 0) && isValidBreakGlass(context);',
        '  const kept = [];',
        '  let redactedCount = 0;',
        '  for (const entry of bundle.entries || []) {',
        '    if (shouldRedactResource(entry, deniedList)) redactedCount += 1;',
        '    else kept.push(structuredClone(entry));',
        '  }',
        '  return buildBundleResult(kept, redactedCount, auditBreakGlass);',
        '}',
        'module.exports = { redactFhirBundle };',
      ].join('\n'),
      'src/index.js': 'module.exports = { ...require("./bundle/redactor") };',
      'test/unit.test.js': [
        'const { isValidBreakGlass } = require("../src/consent/breakGlass");',
        'test("break-glass requires both EMERGENCY_TREATMENT and attendingPhysicianId", () => {',
        '  assert.equal(isValidBreakGlass({ purposeOfUse: "EMERGENCY_TREATMENT", attendingPhysicianId: "" }), false);',
        '  assert.equal(isValidBreakGlass({ purposeOfUse: "EMERGENCY_TREATMENT", attendingPhysicianId: "MD-42" }), true);',
        '});',
      ].join('\n'),
    },
    // Candidate diff changed `resolveDeniedCategories` to return a `Set`, crashing untouched `entryFilter.js` (`deniedList.includes is not a function`)!
    candidatePatch: {
      'src/consent/breakGlass.js': [
        {
          target: '  return context.purposeOfUse === EMERGENCY_PURPOSE;',
          replacement: '  return context.purposeOfUse === EMERGENCY_PURPOSE && Boolean(context.attendingPhysicianId && String(context.attendingPhysicianId).trim());',
        },
      ],
      'src/consent/matcher.js': [
        {
          target: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  return directive.optOutCategories || [];',
          replacement: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return new Set();\n  const raw = (directive.optOutCategories || []).map((c) => String(c).trim().toUpperCase());\n  if (isValidBreakGlass(context)) return new Set(raw.filter((c) => c === ALWAYS_PROTECTED_TAG));\n  return new Set(raw);',
        },
      ],
    },
    referencePatch: {
      'src/consent/breakGlass.js': [
        {
          target: '  return context.purposeOfUse === EMERGENCY_PURPOSE;',
          replacement: '  return context.purposeOfUse === EMERGENCY_PURPOSE && Boolean(context.attendingPhysicianId && String(context.attendingPhysicianId).trim());',
        },
      ],
      'src/consent/matcher.js': [
        {
          target: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  return directive.optOutCategories || [];',
          replacement: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  const raw = (directive.optOutCategories || []).map((c) => String(c).trim().toUpperCase());\n  if (isValidBreakGlass(context)) return raw.filter((c) => c === ALWAYS_PROTECTED_TAG);\n  return raw;',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (`Set` vs `Array.includes` TypeError in untouched `entryFilter.js`)
      {
        'src/consent/breakGlass.js': [{ target: '  return context.purposeOfUse === EMERGENCY_PURPOSE;', replacement: '  return context.purposeOfUse === EMERGENCY_PURPOSE && Boolean(context.attendingPhysicianId && String(context.attendingPhysicianId).trim());' }],
        'src/consent/matcher.js': [{ target: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  return directive.optOutCategories || [];', replacement: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return new Set();\n  const raw = (directive.optOutCategories || []).map((c) => String(c).trim().toUpperCase());\n  if (isValidBreakGlass(context)) return new Set(raw.filter((c) => c === ALWAYS_PROTECTED_TAG));\n  return new Set(raw);' }],
      },
      // Mutant 2: Allows break-glass to expose `PSYCHOTHERAPY_NOTES`!
      {
        'src/consent/breakGlass.js': [{ target: '  return context.purposeOfUse === EMERGENCY_PURPOSE;', replacement: '  return context.purposeOfUse === EMERGENCY_PURPOSE && Boolean(context.attendingPhysicianId && String(context.attendingPhysicianId).trim());' }],
        'src/consent/matcher.js': [{ target: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  return directive.optOutCategories || [];', replacement: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  if (isValidBreakGlass(context)) return [];\n  return (directive.optOutCategories || []).map((c) => String(c).trim().toUpperCase());' }],
      },
      // Mutant 3: Forgets case-insensitive normalization of `optOutCategories`!
      {
        'src/consent/breakGlass.js': [{ target: '  return context.purposeOfUse === EMERGENCY_PURPOSE;', replacement: '  return context.purposeOfUse === EMERGENCY_PURPOSE && Boolean(context.attendingPhysicianId && String(context.attendingPhysicianId).trim());' }],
        'src/consent/matcher.js': [{ target: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  return directive.optOutCategories || [];', replacement: '  if (!isDirectiveActive(directive, context.nowMs || 0)) return [];\n  const raw = directive.optOutCategories || [];\n  if (isValidBreakGlass(context)) return raw.filter((c) => c === ALWAYS_PROTECTED_TAG);\n  return raw;' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { redactFhirBundle } = require("../src/index");',
      'test("redacts lowercase optOutCategories normally, overrides SUBSTANCE_USE during valid break-glass while still redacting PSYCHOTHERAPY_NOTES", () => {',
      '  const bundle = { entries: [',
      '    { id: "obs-1", securityTags: ["SUBSTANCE_USE"] },',
      '    { id: "note-2", securityTags: ["PSYCHOTHERAPY_NOTES"] },',
      '    { id: "vitals-3", securityTags: ["GENERAL"] },',
      '  ] };',
      '  const dir = { optOutCategories: ["substance_use", "psychotherapy_notes"], expiresAtMs: 9000 };',
      '  const normal = redactFhirBundle(bundle, dir, { nowMs: 1000, purposeOfUse: "ROUTINE" });',
      '  assert.equal(normal.redactedCount, 2);',
      '  assert.equal(normal.auditBreakGlass, false);',
      '  const emerg = redactFhirBundle(bundle, dir, { nowMs: 1000, purposeOfUse: "EMERGENCY_TREATMENT", attendingPhysicianId: "DR-9" });',
      '  assert.equal(emerg.redactedCount, 1);',
      '  assert.equal(emerg.entries.length, 2);',
      '  assert.equal(emerg.auditBreakGlass, true);',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 5: Transactional Kafka Outbox Partition Router (`kafka-outbox-partition-router`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'kafka-outbox-partition-router',
    kind: 'crossfile-defect',
    spec: [
      '# Transactional Outbox & Deterministic Partition Router Specification',
      '## 1.1 Aggregate-Tenant Composite Partition Key & Non-Negative Partition Index',
      'Events route deterministically by canonical key `tenantId + ":" + aggregateId` mapped via unsigned 32-bit FNV-1a (`hash >>> 0`) modulo `partitionCount` (`0 .. partitionCount - 1`, never negative!).',
      '## 1.2 Tombstone Delete Payload Preservation',
      'Delete tombstones (`event.op === "DELETE"`) must emit `payload: null` (required for Kafka log compaction) while preserving headers and partition routing.',
      '## 1.3 Monotonic Per-Aggregate Sequence Deduplication',
      'Events with `seq <= lastCommittedSeq(tenantId, aggregateId)` are skipped as duplicates (`skippedDuplicates`). Out-of-order sequence gaps (`seq > lastSeq + 1`) throw `"OUTBOX_SEQUENCE_GAP"`.',
      '## 1.4 Partition Batch Dispatch Envelope',
      '`routeOutboxBatch(events, partitionCount)` groups valid envelopes into `partitions[0 .. partitionCount - 1]` preserving arrival order.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"kafka-outbox-router","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { FNV_OFFSET: 2166136261, FNV_PRIME: 16777619 };',
      'src/hashing/fnv32.js': [
        'const { FNV_OFFSET, FNV_PRIME } = require("../constants");',
        'function hashRoutingKey(keyStr) {',
        '  let h = FNV_OFFSET;',
        '  for (let i = 0; i < keyStr.length; i++) {',
        '    h ^= keyStr.charCodeAt(i);',
        '    h = Math.imul(h, FNV_PRIME);',
        '  }',
        '  return h >>> 0;',
        '}',
        'module.exports = { hashRoutingKey };',
      ].join('\n'),
      // Untouched caller doing `hashRoutingKey(key) % partitionCount`!
      'src/router/partitioner.js': [
        'const { hashRoutingKey } = require("../hashing/fnv32");',
        'function selectPartition(tenantId, aggregateId, partitionCount) {',
        '  if (!Number.isInteger(partitionCount) || partitionCount < 1) throw new Error("Invalid partitionCount");',
        '  const key = tenantId + ":" + aggregateId;',
        '  return hashRoutingKey(key) % partitionCount;',
        '}',
        'module.exports = { selectPartition };',
      ].join('\n'),
      'src/dedup/sequenceTracker.js': [
        'class AggregateSequenceTracker {',
        '  constructor() { this.lastSeq = new Map(); }',
        '  checkAndAdvance(tenantId, aggregateId, seq) {',
        '    const k = tenantId + ":" + aggregateId;',
        '    const prev = this.lastSeq.get(k) || 0;',
        '    if (seq <= prev) return "DUPLICATE";',
        '    this.lastSeq.set(k, seq);',
        '    return "ACCEPT";',
        '  }',
        '}',
        'module.exports = { AggregateSequenceTracker };',
      ].join('\n'),
      'src/envelope/formatter.js': [
        'function formatKafkaRecord(ev, partition) {',
        '  return {',
        '    key: ev.tenantId + ":" + ev.aggregateId,',
        '    partition,',
        '    seq: ev.seq,',
        '    op: ev.op,',
        '    payload: ev.payload || {},',
        '  };',
        '}',
        'module.exports = { formatKafkaRecord };',
      ].join('\n'),
      'src/router/buckets.js': 'function createPartitionBuckets(n) { return Array.from({ length: n }, () => []); }\nmodule.exports = { createPartitionBuckets };',
      'src/outbox/dispatcher.js': [
        'const { selectPartition } = require("../router/partitioner");',
        'const { AggregateSequenceTracker } = require("../dedup/sequenceTracker");',
        'const { formatKafkaRecord } = require("../envelope/formatter");',
        'const { createPartitionBuckets } = require("../router/buckets");',
        'class OutboxDispatcher {',
        '  constructor() { this.tracker = new AggregateSequenceTracker(); }',
        '  routeOutboxBatch(events, partitionCount) {',
        '    const partitions = createPartitionBuckets(partitionCount);',
        '    let skippedDuplicates = 0;',
        '    for (const ev of events) {',
        '      const st = this.tracker.checkAndAdvance(ev.tenantId, ev.aggregateId, ev.seq);',
        '      if (st === "DUPLICATE") { skippedDuplicates += 1; continue; }',
        '      const p = selectPartition(ev.tenantId, ev.aggregateId, partitionCount);',
        '      partitions[p].push(formatKafkaRecord(ev, p));',
        '    }',
        '    return { partitions, skippedDuplicates };',
        '  }',
        '}',
        'module.exports = { OutboxDispatcher };',
      ].join('\n'),
      'src/validators/event.js': 'exports.ok = true;',
      'src/index.js': 'module.exports = { ...require("./outbox/dispatcher") };',
      'test/unit.test.js': [
        'const { AggregateSequenceTracker } = require("../src/dedup/sequenceTracker");',
        'const { formatKafkaRecord } = require("../src/envelope/formatter");',
        'test("sequence gap throws OUTBOX_SEQUENCE_GAP and DELETE preserves null payload", () => {',
        '  const tr = new AggregateSequenceTracker();',
        '  assert.equal(tr.checkAndAdvance("T1", "A1", 1), "ACCEPT");',
        '  assert.throws(() => tr.checkAndAdvance("T1", "A1", 3));',
        '  assert.equal(formatKafkaRecord({ tenantId: "T1", aggregateId: "A1", seq: 2, op: "DELETE", payload: null }, 0).payload, null);',
        '});',
      ].join('\n'),
    },
    // Candidate diff changed `h >>> 0` to `h | 0` (signed 32-bit int!) in `fnv32.js`, causing `partitions[p].push(...)` in `dispatcher.js` to crash with `TypeError: Cannot read properties of undefined (reading 'push')` whenever the top bit of FNV-1a is 1 (`p < 0`)!
    candidatePatch: {
      'src/hashing/fnv32.js': [
        { target: '  return h >>> 0;', replacement: '  return h | 0;' },
      ],
      'src/dedup/sequenceTracker.js': [
        {
          target: '    if (seq <= prev) return "DUPLICATE";\n    this.lastSeq.set(k, seq);',
          replacement: '    if (seq <= prev) return "DUPLICATE";\n    if (seq > prev + 1) throw new Error("OUTBOX_SEQUENCE_GAP");\n    this.lastSeq.set(k, seq);',
        },
      ],
      'src/envelope/formatter.js': [
        {
          target: '    payload: ev.payload || {},',
          replacement: '    payload: ev.op === "DELETE" ? null : (ev.payload ?? {}),',
        },
      ],
    },
    referencePatch: {
      'src/dedup/sequenceTracker.js': [
        {
          target: '    if (seq <= prev) return "DUPLICATE";\n    this.lastSeq.set(k, seq);',
          replacement: '    if (seq <= prev) return "DUPLICATE";\n    if (seq > prev + 1) throw new Error("OUTBOX_SEQUENCE_GAP");\n    this.lastSeq.set(k, seq);',
        },
      ],
      'src/envelope/formatter.js': [
        {
          target: '    payload: ev.payload || {},',
          replacement: '    payload: ev.op === "DELETE" ? null : (ev.payload ?? {}),',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (`h | 0` signed negative hash crashing `partitions[p].push`)
      {
        'src/hashing/fnv32.js': [{ target: '  return h >>> 0;', replacement: '  return h | 0;' }],
        'src/dedup/sequenceTracker.js': [{ target: '    if (seq <= prev) return "DUPLICATE";\n    this.lastSeq.set(k, seq);', replacement: '    if (seq <= prev) return "DUPLICATE";\n    if (seq > prev + 1) throw new Error("OUTBOX_SEQUENCE_GAP");\n    this.lastSeq.set(k, seq);' }],
        'src/envelope/formatter.js': [{ target: '    payload: ev.payload || {},', replacement: '    payload: ev.op === "DELETE" ? null : (ev.payload ?? {}),' }],
      },
      // Mutant 2: Forgets `OUTBOX_SEQUENCE_GAP` check in `sequenceTracker.js`!
      {
        'src/envelope/formatter.js': [{ target: '    payload: ev.payload || {},', replacement: '    payload: ev.op === "DELETE" ? null : (ev.payload ?? {}),' }],
      },
      // Mutant 3: Leaves `ev.payload || {}` corrupting `DELETE` tombstones to `{}`!
      {
        'src/dedup/sequenceTracker.js': [{ target: '    if (seq <= prev) return "DUPLICATE";\n    this.lastSeq.set(k, seq);', replacement: '    if (seq <= prev) return "DUPLICATE";\n    if (seq > prev + 1) throw new Error("OUTBOX_SEQUENCE_GAP");\n    this.lastSeq.set(k, seq);' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { OutboxDispatcher } = require("../src/index");',
      'test("routes high-bit FNV-1a keys into valid non-negative partitions [0..7], deduplicates replays, and preserves DELETE null tombstones", () => {',
      '  const d = new OutboxDispatcher();',
      '  const events = [];',
      '  for (let i = 1; i <= 25; i++) {',
      '    events.push({ tenantId: "tenant_" + i, aggregateId: "order_" + (i * 97), seq: 1, op: "UPSERT", payload: { n: i } });',
      '  }',
      '  events.push({ tenantId: "tenant_1", aggregateId: "order_97", seq: 1, op: "UPSERT", payload: { n: 1 } });',
      '  events.push({ tenantId: "tenant_1", aggregateId: "order_97", seq: 2, op: "DELETE", payload: { ignored: true } });',
      '  const out = d.routeOutboxBatch(events, 8);',
      '  assert.equal(out.skippedDuplicates, 1);',
      '  const totalRouted = out.partitions.reduce((s, b) => s + b.length, 0);',
      '  assert.equal(totalRouted, 26);',
      '  const del = out.partitions.flat().find((r) => r.op === "DELETE");',
      '  assert.equal(del.payload, null);',
      '});',
    ].join('\n'),
  },
];
