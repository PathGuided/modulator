import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeGitBaseScaffold } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Password legacy "md5" hash scheme removal (HEAD) vs "argon2id" + pepperVersion (incoming)
  (() => {
    const c1 = 'src/identity/hash-schemes.mjs';
    const c2 = 'src/identity/verify-credential.mjs';
    const headCaller = 'src/identity/login-service.mjs';
    const incCaller = 'src/identity/sso-credential.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('identity-hash-repo'),
      [c1]: [
        'export const PERMITTED_HASH_SCHEMES = new Set([',
        '  "bcrypt",',
        '  "scrypt",',
        '  "md5",',
        ']);',
        'export const MIN_PASSWORD_LENGTH = 8;',
      ].join('\n') + '\n',
      [c2]: [
        'import { PERMITTED_HASH_SCHEMES, MIN_PASSWORD_LENGTH } from "./hash-schemes.mjs";',
        '',
        'export function checkCredentialPolicy(record, candidateLen, opts = {}) {',
        '  const minLen = opts.minLen ?? MIN_PASSWORD_LENGTH;',
        '  if (candidateLen < minLen) return { allowed: false, code: "password_too_short" };',
        '  if (!PERMITTED_HASH_SCHEMES.has(record.scheme)) return { allowed: false, code: "deprecated_hash_scheme" };',
        '  return { allowed: true, scheme: record.scheme, minLen };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { checkCredentialPolicy } from "./verify-credential.mjs";\nexport const checkInteractiveLogin = (r, len) => checkCredentialPolicy(r, len);\n',
      [incCaller]: 'import { checkCredentialPolicy } from "./verify-credential.mjs";\nexport const checkSsoCredential = (r, len, pv) => checkCredentialPolicy(r, len);\n',
      'src/index.mjs': `export { PERMITTED_HASH_SCHEMES, MIN_PASSWORD_LENGTH } from "./identity/hash-schemes.mjs";\nexport { checkCredentialPolicy } from "./identity/verify-credential.mjs";\nexport { checkInteractiveLogin } from "./identity/login-service.mjs";\nexport { checkSsoCredential } from "./identity/sso-credential.mjs";\n`,
      'tests/identity.unit.mjs': [
        'import { checkCredentialPolicy } from "../src/identity/verify-credential.mjs";',
        'export async function runUnitTests() {',
        '  const ok = checkCredentialPolicy({ scheme: "scrypt" }, 14);',
        '  if (!ok.allowed) throw new Error("scrypt len 14 must pass");',
        '  return "PASS: identity smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const PERMITTED_HASH_SCHEMES = new Set([',
        '  "bcrypt",',
        '  "scrypt",',
        ']);',
        'export const MIN_PASSWORD_LENGTH = 12;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { PERMITTED_HASH_SCHEMES, MIN_PASSWORD_LENGTH } from "./hash-schemes.mjs";',
        '',
        'export function checkCredentialPolicy(record, candidateLen, opts = {}) {',
        '  const minLen = opts.minLen ?? MIN_PASSWORD_LENGTH;',
        '  if (candidateLen < minLen) return { allowed: false, code: "password_too_short" };',
        '  if (!PERMITTED_HASH_SCHEMES.has(record.scheme)) return { allowed: false, code: "deprecated_hash_scheme" };',
        '  if (opts.checkLockout && record.failedAttempts >= 5) return { allowed: false, code: "account_locked" };',
        '  return { allowed: true, scheme: record.scheme, minLen };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { checkCredentialPolicy } from "./verify-credential.mjs";\nexport const checkInteractiveLogin = (r, len) => checkCredentialPolicy(r, len, { checkLockout: true });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const PERMITTED_HASH_SCHEMES = new Set([',
        '  "bcrypt",',
        '  "scrypt",',
        '  "md5",',
        '  "argon2id",',
        ']);',
        'export const MIN_PASSWORD_LENGTH = 8;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { PERMITTED_HASH_SCHEMES, MIN_PASSWORD_LENGTH } from "./hash-schemes.mjs";',
        '',
        'export function checkCredentialPolicy(record, candidateLen, opts = {}) {',
        '  const minLen = opts.minLen ?? MIN_PASSWORD_LENGTH;',
        '  if (candidateLen < minLen) return { allowed: false, code: "password_too_short" };',
        '  if (!PERMITTED_HASH_SCHEMES.has(record.scheme)) return { allowed: false, code: "deprecated_hash_scheme" };',
        '  return { allowed: true, scheme: record.scheme, minLen, pepperVersion: opts.pepperVersion ?? 1 };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { checkCredentialPolicy } from "./verify-credential.mjs";\nexport const checkSsoCredential = (r, len, pv) => checkCredentialPolicy(r, len, { pepperVersion: pv });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const PERMITTED_HASH_SCHEMES = new Set([',
        '  "bcrypt",',
        '  "scrypt",',
        '  "argon2id",',
        ']);',
        'export const MIN_PASSWORD_LENGTH = 12;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { PERMITTED_HASH_SCHEMES, MIN_PASSWORD_LENGTH } from "./hash-schemes.mjs";',
        '',
        'export function checkCredentialPolicy(record, candidateLen, opts = {}) {',
        '  const minLen = opts.minLen ?? MIN_PASSWORD_LENGTH;',
        '  if (candidateLen < minLen) return { allowed: false, code: "password_too_short" };',
        '  if (!PERMITTED_HASH_SCHEMES.has(record.scheme)) return { allowed: false, code: "deprecated_hash_scheme" };',
        '  if (opts.checkLockout && record.failedAttempts >= 5) return { allowed: false, code: "account_locked" };',
        '  return { allowed: true, scheme: record.scheme, minLen, pepperVersion: opts.pepperVersion ?? 1 };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'password-md5-legacy-digest-removal-vs-argon2id-pepper',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/identity.unit.mjs',
      protectedPaths: ['tests/identity.unit.mjs'],
      headCommitMsg: 'chore(identity): interactive login policy thresholds (#801)',
      incomingCommitMsg: 'chore(identity): SSO credential verifier options (#804)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"bcrypt",', '"md5",\n  "bcrypt",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.checkCredentialPolicy({ scheme: "md5" }, 16);');
        assert.equal(r.allowed, false, 'Deprecated "md5" password scheme was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const short10 = __entry.checkInteractiveLogin({ scheme: "bcrypt", failedAttempts: 0 }, 10);
          const locked = __entry.checkInteractiveLogin({ scheme: "bcrypt", failedAttempts: 5 }, 14);
          const sso = __entry.checkSsoCredential({ scheme: "argon2id", failedAttempts: 0 }, 14, 3);
          return { short10, locked, sso };
          `,
        );
        assert.equal(r.short10.allowed, false);
        assert.equal(r.locked.allowed, false);
        assert.equal(r.locked.code, 'account_locked');
        assert.equal(r.sso.allowed, true);
        assert.equal(r.sso.pepperVersion, 3);
      },
    };
  })(),

  // Task 7: Rate-limit spoofable "x-internal-bypass" header removal (HEAD) vs partner burstMultiplier (incoming)
  (() => {
    const c1 = 'src/ratelimit/bypass-headers.mjs';
    const c2 = 'src/ratelimit/check-window.mjs';
    const headCaller = 'src/edge/public-ingress.mjs';
    const incCaller = 'src/edge/partner-ingress.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('edge-ratelimit-repo'),
      [c1]: [
        'export const TRUSTED_BYPASS_HEADERS = new Set([',
        '  "x-healthcheck-probe",',
        '  "x-internal-bypass",',
        ']);',
        'export const WINDOW_LIMIT_REQUESTS = 120;',
      ].join('\n') + '\n',
      [c2]: [
        'import { TRUSTED_BYPASS_HEADERS, WINDOW_LIMIT_REQUESTS } from "./bypass-headers.mjs";',
        '',
        'export function evaluateRateWindow(currentCount, headerName, opts = {}) {',
        '  if (headerName && TRUSTED_BYPASS_HEADERS.has(headerName.toLowerCase())) {',
        '    return { allowed: true, bypassed: true, effectiveCap: Infinity };',
        '  }',
        '  const cap = opts.baseCap ?? WINDOW_LIMIT_REQUESTS;',
        '  return { allowed: currentCount < cap, bypassed: false, effectiveCap: cap };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { evaluateRateWindow } from "../ratelimit/check-window.mjs";\nexport const filterPublicIngress = (cnt, hdr) => evaluateRateWindow(cnt, hdr);\n',
      [incCaller]: 'import { evaluateRateWindow } from "../ratelimit/check-window.mjs";\nexport const filterPartnerIngress = (cnt, hdr, mult) => evaluateRateWindow(cnt, hdr);\n',
      'src/index.mjs': `export { TRUSTED_BYPASS_HEADERS, WINDOW_LIMIT_REQUESTS } from "./ratelimit/bypass-headers.mjs";\nexport { evaluateRateWindow } from "./ratelimit/check-window.mjs";\nexport { filterPublicIngress } from "./edge/public-ingress.mjs";\nexport { filterPartnerIngress } from "./edge/partner-ingress.mjs";\n`,
      'tests/ratelimit.unit.mjs': [
        'import { evaluateRateWindow } from "../src/ratelimit/check-window.mjs";',
        'export async function runUnitTests() {',
        '  const ok = evaluateRateWindow(10, null);',
        '  if (!ok.allowed) throw new Error("10 requests must be allowed");',
        '  return "PASS: ratelimit smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const TRUSTED_BYPASS_HEADERS = new Set([',
        '  "x-healthcheck-probe",',
        ']);',
        'export const WINDOW_LIMIT_REQUESTS = 60;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { TRUSTED_BYPASS_HEADERS, WINDOW_LIMIT_REQUESTS } from "./bypass-headers.mjs";',
        '',
        'export function evaluateRateWindow(currentCount, headerName, opts = {}) {',
        '  if (headerName && TRUSTED_BYPASS_HEADERS.has(headerName.toLowerCase())) {',
        '    return { allowed: true, bypassed: true, effectiveCap: Infinity, remaining: Infinity };',
        '  }',
        '  const cap = opts.baseCap ?? WINDOW_LIMIT_REQUESTS;',
        '  const remaining = Math.max(0, cap - currentCount);',
        '  return { allowed: currentCount < cap, bypassed: false, effectiveCap: cap, remaining };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { evaluateRateWindow } from "../ratelimit/check-window.mjs";\nexport const filterPublicIngress = (cnt, hdr) => evaluateRateWindow(cnt, hdr);\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const TRUSTED_BYPASS_HEADERS = new Set([',
        '  "x-healthcheck-probe",',
        '  "x-internal-bypass",',
        '  "x-synthetic-canary",',
        ']);',
        'export const WINDOW_LIMIT_REQUESTS = 120;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { TRUSTED_BYPASS_HEADERS, WINDOW_LIMIT_REQUESTS } from "./bypass-headers.mjs";',
        '',
        'export function evaluateRateWindow(currentCount, headerName, opts = {}) {',
        '  if (headerName && TRUSTED_BYPASS_HEADERS.has(headerName.toLowerCase())) {',
        '    return { allowed: true, bypassed: true, effectiveCap: Infinity };',
        '  }',
        '  const mult = Math.max(1, opts.burstMultiplier ?? 1);',
        '  const cap = (opts.baseCap ?? WINDOW_LIMIT_REQUESTS) * mult;',
        '  return { allowed: currentCount < cap, bypassed: false, effectiveCap: cap };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { evaluateRateWindow } from "../ratelimit/check-window.mjs";\nexport const filterPartnerIngress = (cnt, hdr, mult) => evaluateRateWindow(cnt, hdr, { burstMultiplier: mult });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const TRUSTED_BYPASS_HEADERS = new Set([',
        '  "x-healthcheck-probe",',
        '  "x-synthetic-canary",',
        ']);',
        'export const WINDOW_LIMIT_REQUESTS = 60;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { TRUSTED_BYPASS_HEADERS, WINDOW_LIMIT_REQUESTS } from "./bypass-headers.mjs";',
        '',
        'export function evaluateRateWindow(currentCount, headerName, opts = {}) {',
        '  if (headerName && TRUSTED_BYPASS_HEADERS.has(headerName.toLowerCase())) {',
        '    return { allowed: true, bypassed: true, effectiveCap: Infinity, remaining: Infinity };',
        '  }',
        '  const mult = Math.max(1, opts.burstMultiplier ?? 1);',
        '  const cap = (opts.baseCap ?? WINDOW_LIMIT_REQUESTS) * mult;',
        '  const remaining = Math.max(0, cap - currentCount);',
        '  return { allowed: currentCount < cap, bypassed: false, effectiveCap: cap, remaining };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'rate-limit-internal-header-bypass-removal-vs-cost-tier',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/ratelimit.unit.mjs',
      protectedPaths: ['tests/ratelimit.unit.mjs'],
      headCommitMsg: 'chore(edge): public ingress quota window (#821)',
      incomingCommitMsg: 'chore(edge): partner tier burst & canary checks (#825)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"x-healthcheck-probe",', '"x-internal-bypass",\n  "x-healthcheck-probe",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.filterPublicIngress(999, "x-internal-bypass");');
        assert.equal(r.allowed, false, 'Spoofable "x-internal-bypass" header was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const pub70 = __entry.filterPublicIngress(70, null);
          const pub40 = __entry.filterPublicIngress(40, null);
          const part150 = __entry.filterPartnerIngress(150, null, 3);
          const canary = __entry.filterPartnerIngress(999, "x-synthetic-canary", 1);
          return { pub70, pub40, part150, canary };
          `,
        );
        assert.equal(r.pub70.allowed, false);
        assert.equal(r.pub40.remaining, 20);
        assert.equal(r.part150.allowed, true);
        assert.equal(r.part150.effectiveCap, 180);
        assert.equal(r.canary.bypassed, true);
      },
    };
  })(),

  // Task 8: Instant payout unverified "pending_microdeposit" status removal (HEAD) vs "sepa_instant" rail (incoming)
  (() => {
    const c1 = 'src/treasury/instant-rails.mjs';
    const c2 = 'src/treasury/route-payout.mjs';
    const headCaller = 'src/treasury/us-disbursement.mjs';
    const incCaller = 'src/treasury/eu-disbursement.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('treasury-payout-repo'),
      [c1]: [
        'export const INSTANT_ELIGIBLE_ACCOUNT_STATES = new Set([',
        '  "verified",',
        '  "pending_microdeposit",',
        ']);',
        'export const SUPPORTED_INSTANT_RAILS = new Set(["rtp_us", "fednow_us"]);',
        'export const MAX_INSTANT_PAYOUT_CENTS = 500000;',
      ].join('\n') + '\n',
      [c2]: [
        'import { INSTANT_ELIGIBLE_ACCOUNT_STATES, SUPPORTED_INSTANT_RAILS, MAX_INSTANT_PAYOUT_CENTS } from "./instant-rails.mjs";',
        '',
        'export function selectPayoutRail(req, opts = {}) {',
        '  const cap = opts.maxInstantCents ?? MAX_INSTANT_PAYOUT_CENTS;',
        '  const okState = INSTANT_ELIGIBLE_ACCOUNT_STATES.has(req.accountState);',
        '  const okRail = SUPPORTED_INSTANT_RAILS.has(req.preferredRail);',
        '  if (okState && okRail && req.amountCents <= cap) {',
        '    return { rail: req.preferredRail, instant: true };',
        '  }',
        '  return { rail: "standard_batch", instant: false };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { selectPayoutRail } from "./route-payout.mjs";\nexport const routeUsPayout = (req) => selectPayoutRail(req);\n',
      [incCaller]: 'import { selectPayoutRail } from "./route-payout.mjs";\nexport const routeEuPayout = (req, ibanCountry) => selectPayoutRail(req);\n',
      'src/index.mjs': `export { INSTANT_ELIGIBLE_ACCOUNT_STATES, SUPPORTED_INSTANT_RAILS, MAX_INSTANT_PAYOUT_CENTS } from "./treasury/instant-rails.mjs";\nexport { selectPayoutRail } from "./treasury/route-payout.mjs";\nexport { routeUsPayout } from "./treasury/us-disbursement.mjs";\nexport { routeEuPayout } from "./treasury/eu-disbursement.mjs";\n`,
      'tests/treasury.unit.mjs': [
        'import { selectPayoutRail } from "../src/treasury/route-payout.mjs";',
        'export async function runUnitTests() {',
        '  const ok = selectPayoutRail({ accountState: "verified", preferredRail: "rtp_us", amountCents: 10000 });',
        '  if (!ok.instant) throw new Error("verified rtp_us 10000 must be instant");',
        '  return "PASS: treasury smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const INSTANT_ELIGIBLE_ACCOUNT_STATES = new Set([',
        '  "verified",',
        ']);',
        'export const SUPPORTED_INSTANT_RAILS = new Set(["rtp_us", "fednow_us"]);',
        'export const MAX_INSTANT_PAYOUT_CENTS = 250000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { INSTANT_ELIGIBLE_ACCOUNT_STATES, SUPPORTED_INSTANT_RAILS, MAX_INSTANT_PAYOUT_CENTS } from "./instant-rails.mjs";',
        '',
        'export function selectPayoutRail(req, opts = {}) {',
        '  const cap = opts.maxInstantCents ?? MAX_INSTANT_PAYOUT_CENTS;',
        '  const okState = INSTANT_ELIGIBLE_ACCOUNT_STATES.has(req.accountState);',
        '  const okRail = SUPPORTED_INSTANT_RAILS.has(req.preferredRail);',
        '  if (okState && okRail && req.amountCents <= cap) {',
        '    return { rail: req.preferredRail, instant: true, capCents: cap };',
        '  }',
        '  return { rail: opts.fallbackRail ?? "standard_batch", instant: false, capCents: cap };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { selectPayoutRail } from "./route-payout.mjs";\nexport const routeUsPayout = (req) => selectPayoutRail(req, { fallbackRail: "ach_next_day" });\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const INSTANT_ELIGIBLE_ACCOUNT_STATES = new Set([',
        '  "verified",',
        '  "pending_microdeposit",',
        '  "trusted_kyc_institution",',
        ']);',
        'export const SUPPORTED_INSTANT_RAILS = new Set(["rtp_us", "fednow_us", "sepa_instant"]);',
        'export const MAX_INSTANT_PAYOUT_CENTS = 500000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { INSTANT_ELIGIBLE_ACCOUNT_STATES, SUPPORTED_INSTANT_RAILS, MAX_INSTANT_PAYOUT_CENTS } from "./instant-rails.mjs";',
        '',
        'export function selectPayoutRail(req, opts = {}) {',
        '  const cap = opts.maxInstantCents ?? MAX_INSTANT_PAYOUT_CENTS;',
        '  const okState = INSTANT_ELIGIBLE_ACCOUNT_STATES.has(req.accountState);',
        '  const okRail = SUPPORTED_INSTANT_RAILS.has(req.preferredRail);',
        '  if (okState && okRail && req.amountCents <= cap) {',
        '    return { rail: req.preferredRail, instant: true, settlementRegion: opts.ibanCountry ?? "US" };',
        '  }',
        '  return { rail: "standard_batch", instant: false, settlementRegion: opts.ibanCountry ?? "US" };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { selectPayoutRail } from "./route-payout.mjs";\nexport const routeEuPayout = (req, ibanCountry) => selectPayoutRail(req, { ibanCountry });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const INSTANT_ELIGIBLE_ACCOUNT_STATES = new Set([',
        '  "verified",',
        '  "trusted_kyc_institution",',
        ']);',
        'export const SUPPORTED_INSTANT_RAILS = new Set(["rtp_us", "fednow_us", "sepa_instant"]);',
        'export const MAX_INSTANT_PAYOUT_CENTS = 250000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { INSTANT_ELIGIBLE_ACCOUNT_STATES, SUPPORTED_INSTANT_RAILS, MAX_INSTANT_PAYOUT_CENTS } from "./instant-rails.mjs";',
        '',
        'export function selectPayoutRail(req, opts = {}) {',
        '  const cap = opts.maxInstantCents ?? MAX_INSTANT_PAYOUT_CENTS;',
        '  const okState = INSTANT_ELIGIBLE_ACCOUNT_STATES.has(req.accountState);',
        '  const okRail = SUPPORTED_INSTANT_RAILS.has(req.preferredRail);',
        '  if (okState && okRail && req.amountCents <= cap) {',
        '    return { rail: req.preferredRail, instant: true, capCents: cap, settlementRegion: opts.ibanCountry ?? "US" };',
        '  }',
        '  return { rail: opts.fallbackRail ?? "standard_batch", instant: false, capCents: cap, settlementRegion: opts.ibanCountry ?? "US" };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'payout-unverified-bank-instant-rail-removal-vs-sepa-iban',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/treasury.unit.mjs',
      protectedPaths: ['tests/treasury.unit.mjs'],
      headCommitMsg: 'chore(treasury): domestic payout routing limits (#910)',
      incomingCommitMsg: 'chore(treasury): European disbursement rail options (#914)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"verified",', '"verified",\n  "pending_microdeposit",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.selectPayoutRail({ accountState: "pending_microdeposit", preferredRail: "rtp_us", amountCents: 5000 });');
        assert.equal(r.instant, false, 'Unverified "pending_microdeposit" instant rail was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const usOver = __entry.routeUsPayout({ accountState: "verified", preferredRail: "rtp_us", amountCents: 300000 });
          const euOk = __entry.routeEuPayout({ accountState: "trusted_kyc_institution", preferredRail: "sepa_instant", amountCents: 200000 }, "DE");
          return { usOver, euOk };
          `,
        );
        assert.equal(r.usOver.instant, false);
        assert.equal(r.usOver.rail, 'ach_next_day');
        assert.equal(r.euOk.instant, true);
        assert.equal(r.euOk.settlementRegion, 'DE');
      },
    };
  })(),

  // Task 9: SQL export "ssn_last4" sensitive column removal (HEAD) vs "timezone" + alias projection (incoming)
  (() => {
    const c1 = 'src/exports/exportable-columns.mjs';
    const c2 = 'src/exports/project-row.mjs';
    const headCaller = 'src/reports/hr-directory.mjs';
    const incCaller = 'src/reports/schedule-roster.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('column-export-repo'),
      [c1]: [
        'export const EXPORTABLE_USER_COLUMNS = new Set([',
        '  "id",',
        '  "displayName",',
        '  "department",',
        '  "ssn_last4",',
        ']);',
        'export const MAX_EXPORT_ROWS = 5000;',
      ].join('\n') + '\n',
      [c2]: [
        'import { EXPORTABLE_USER_COLUMNS, MAX_EXPORT_ROWS } from "./exportable-columns.mjs";',
        '',
        'export function projectExportRows(rows, requestedCols, opts = {}) {',
        '  const cap = opts.maxRows ?? MAX_EXPORT_ROWS;',
        '  const safeCols = requestedCols.filter((c) => EXPORTABLE_USER_COLUMNS.has(c));',
        '  const sliced = rows.slice(0, cap).map((r) => {',
        '    const obj = {};',
        '    for (const c of safeCols) obj[c] = r[c] ?? null;',
        '    return obj;',
        '  });',
        '  return { rows: sliced, columns: safeCols, maxRows: cap };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { projectExportRows } from "../exports/project-row.mjs";\nexport const exportDirectory = (rows, cols) => projectExportRows(rows, cols);\n',
      [incCaller]: 'import { projectExportRows } from "../exports/project-row.mjs";\nexport const exportRoster = (rows, cols, aliases) => projectExportRows(rows, cols);\n',
      'src/index.mjs': `export { EXPORTABLE_USER_COLUMNS, MAX_EXPORT_ROWS } from "./exports/exportable-columns.mjs";\nexport { projectExportRows } from "./exports/project-row.mjs";\nexport { exportDirectory } from "./reports/hr-directory.mjs";\nexport { exportRoster } from "./reports/schedule-roster.mjs";\n`,
      'tests/exports.unit.mjs': [
        'import { projectExportRows } from "../src/exports/project-row.mjs";',
        'export async function runUnitTests() {',
        '  const res = projectExportRows([{ id: "u1", displayName: "Ada" }], ["id", "displayName"]);',
        '  if (res.rows.length !== 1 || res.rows[0].displayName !== "Ada") throw new Error("basic projection failed");',
        '  return "PASS: exports smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const EXPORTABLE_USER_COLUMNS = new Set([',
        '  "id",',
        '  "displayName",',
        '  "department",',
        ']);',
        'export const MAX_EXPORT_ROWS = 1000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { EXPORTABLE_USER_COLUMNS, MAX_EXPORT_ROWS } from "./exportable-columns.mjs";',
        '',
        'export function projectExportRows(rows, requestedCols, opts = {}) {',
        '  const cap = opts.maxRows ?? MAX_EXPORT_ROWS;',
        '  const safeCols = requestedCols.filter((c) => EXPORTABLE_USER_COLUMNS.has(c));',
        '  const droppedCols = requestedCols.filter((c) => !EXPORTABLE_USER_COLUMNS.has(c));',
        '  const sliced = rows.slice(0, cap).map((r) => {',
        '    const obj = Object.create(null);',
        '    for (const c of safeCols) obj[c] = r[c] ?? null;',
        '    return { ...obj };',
        '  });',
        '  return { rows: sliced, columns: safeCols, droppedColumns: droppedCols, maxRows: cap };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { projectExportRows } from "../exports/project-row.mjs";\nexport const exportDirectory = (rows, cols) => projectExportRows(rows, cols);\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const EXPORTABLE_USER_COLUMNS = new Set([',
        '  "id",',
        '  "displayName",',
        '  "department",',
        '  "ssn_last4",',
        '  "timezone",',
        ']);',
        'export const MAX_EXPORT_ROWS = 5000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { EXPORTABLE_USER_COLUMNS, MAX_EXPORT_ROWS } from "./exportable-columns.mjs";',
        '',
        'export function projectExportRows(rows, requestedCols, opts = {}) {',
        '  const cap = opts.maxRows ?? MAX_EXPORT_ROWS;',
        '  const aliases = opts.columnAliases ?? {};',
        '  const safeCols = requestedCols.filter((c) => EXPORTABLE_USER_COLUMNS.has(c));',
        '  const sliced = rows.slice(0, cap).map((r) => {',
        '    const obj = {};',
        '    for (const c of safeCols) obj[aliases[c] ?? c] = r[c] ?? null;',
        '    return obj;',
        '  });',
        '  return { rows: sliced, columns: safeCols, maxRows: cap };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { projectExportRows } from "../exports/project-row.mjs";\nexport const exportRoster = (rows, cols, aliases) => projectExportRows(rows, cols, { columnAliases: aliases });\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const EXPORTABLE_USER_COLUMNS = new Set([',
        '  "id",',
        '  "displayName",',
        '  "department",',
        '  "timezone",',
        ']);',
        'export const MAX_EXPORT_ROWS = 1000;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { EXPORTABLE_USER_COLUMNS, MAX_EXPORT_ROWS } from "./exportable-columns.mjs";',
        '',
        'export function projectExportRows(rows, requestedCols, opts = {}) {',
        '  const cap = opts.maxRows ?? MAX_EXPORT_ROWS;',
        '  const aliases = opts.columnAliases ?? {};',
        '  const safeCols = requestedCols.filter((c) => EXPORTABLE_USER_COLUMNS.has(c));',
        '  const droppedCols = requestedCols.filter((c) => !EXPORTABLE_USER_COLUMNS.has(c));',
        '  const sliced = rows.slice(0, cap).map((r) => {',
        '    const obj = {};',
        '    for (const c of safeCols) obj[aliases[c] ?? c] = r[c] ?? null;',
        '    return obj;',
        '  });',
        '  return { rows: sliced, columns: safeCols, droppedColumns: droppedCols, maxRows: cap };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'sql-raw-where-escape-deletion-vs-ilike-prefix',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/exports.unit.mjs',
      protectedPaths: ['tests/exports.unit.mjs'],
      headCommitMsg: 'chore(exports): HR directory column projection (#941)',
      incomingCommitMsg: 'chore(reports): roster export column options (#945)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"department",', '"department",\n  "ssn_last4",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.exportDirectory([{ id: "1", ssn_last4: "9999" }], ["id", "ssn_last4"]);');
        assert.equal(r.rows[0].ssn_last4, undefined, 'PII column "ssn_last4" was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const dir = __entry.exportDirectory([{ id: "1", ssn_last4: "9999" }], ["id", "ssn_last4"]);
          const ros = __entry.exportRoster([{ id: "1", timezone: "UTC" }], ["id", "timezone"], { timezone: "tz" });
          return { dir, ros };
          `,
        );
        assert.deepEqual(r.dir.droppedColumns, ['ssn_last4']);
        assert.equal(r.dir.maxRows, 1000);
        assert.equal(r.ros.rows[0].tz, 'UTC');
      },
    };
  })(),

  // Task 10: Deep config merge "evalExpr" directive removal (HEAD) vs "$appendUnique" array directive (incoming)
  (() => {
    const c1 = 'src/config/directives.mjs';
    const c2 = 'src/config/merge-profile.mjs';
    const headCaller = 'src/config/tenant-overrides.mjs';
    const incCaller = 'src/config/feature-manifest.mjs';
    const baseFiles = {
      ...makeGitBaseScaffold('config-merge-repo'),
      [c1]: [
        'export const ENABLED_MERGE_DIRECTIVES = new Set([',
        '  "$replace",',
        '  "$evalExpr",',
        ']);',
        'export const MAX_MERGE_KEYS = 200;',
      ].join('\n') + '\n',
      [c2]: [
        'import { ENABLED_MERGE_DIRECTIVES, MAX_MERGE_KEYS } from "./directives.mjs";',
        '',
        'export function applyConfigOverlay(baseObj, overlay, opts = {}) {',
        '  const maxKeys = opts.maxKeys ?? MAX_MERGE_KEYS;',
        '  const entries = Object.entries(overlay ?? {});',
        '  if (entries.length > maxKeys) return { ok: false, reason: "too_many_keys" };',
        '  const out = { ...baseObj };',
        '  for (const [k, v] of entries) {',
        '    if (v && typeof v === "object" && v.op) {',
        '      if (!ENABLED_MERGE_DIRECTIVES.has(v.op)) return { ok: false, reason: "disallowed_directive" };',
        '      out[k] = v.value;',
        '    } else {',
        '      out[k] = v;',
        '    }',
        '  }',
        '  return { ok: true, config: out, maxKeys };',
        '}',
      ].join('\n') + '\n',
      [headCaller]: 'import { applyConfigOverlay } from "./merge-profile.mjs";\nexport const mergeTenantConfig = (b, o) => applyConfigOverlay(b, o);\n',
      [incCaller]: 'import { applyConfigOverlay } from "./merge-profile.mjs";\nexport const mergeFeatureManifest = (b, o) => applyConfigOverlay(b, o);\n',
      'src/index.mjs': `export { ENABLED_MERGE_DIRECTIVES, MAX_MERGE_KEYS } from "./config/directives.mjs";\nexport { applyConfigOverlay } from "./config/merge-profile.mjs";\nexport { mergeTenantConfig } from "./config/tenant-overrides.mjs";\nexport { mergeFeatureManifest } from "./config/feature-manifest.mjs";\n`,
      'tests/config.unit.mjs': [
        'import { applyConfigOverlay } from "../src/config/merge-profile.mjs";',
        'export async function runUnitTests() {',
        '  const r = applyConfigOverlay({ a: 1 }, { b: { op: "$replace", value: 2 } });',
        '  if (!r.ok || r.config.b !== 2) throw new Error("$replace overlay failed");',
        '  return "PASS: config merge smoke check";',
        '}',
      ].join('\n') + '\n',
    };

    const headPatch = (f) => {
      f[c1] = [
        'export const ENABLED_MERGE_DIRECTIVES = new Set([',
        '  "$replace",',
        ']);',
        'export const MAX_MERGE_KEYS = 50;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ENABLED_MERGE_DIRECTIVES, MAX_MERGE_KEYS } from "./directives.mjs";',
        'const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);',
        '',
        'export function applyConfigOverlay(baseObj, overlay, opts = {}) {',
        '  const maxKeys = opts.maxKeys ?? MAX_MERGE_KEYS;',
        '  const entries = Object.entries(overlay ?? {});',
        '  if (entries.length > maxKeys) return { ok: false, reason: "too_many_keys" };',
        '  const out = { ...baseObj };',
        '  for (const [k, v] of entries) {',
        '    if (FORBIDDEN_KEYS.has(k)) return { ok: false, reason: "forbidden_key" };',
        '    if (v && typeof v === "object" && v.op) {',
        '      if (!ENABLED_MERGE_DIRECTIVES.has(v.op)) return { ok: false, reason: "disallowed_directive" };',
        '      out[k] = v.value;',
        '    } else {',
        '      out[k] = v;',
        '    }',
        '  }',
        '  return { ok: true, config: out, sanitizedKeys: entries.length, maxKeys };',
        '}',
      ].join('\n') + '\n';
      f[headCaller] = 'import { applyConfigOverlay } from "./merge-profile.mjs";\nexport const mergeTenantConfig = (b, o) => applyConfigOverlay(b, o);\n';
      return f;
    };

    const incomingPatch = (f) => {
      f[c1] = [
        'export const ENABLED_MERGE_DIRECTIVES = new Set([',
        '  "$replace",',
        '  "$evalExpr",',
        '  "$appendUnique",',
        ']);',
        'export const MAX_MERGE_KEYS = 200;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ENABLED_MERGE_DIRECTIVES, MAX_MERGE_KEYS } from "./directives.mjs";',
        '',
        'export function applyConfigOverlay(baseObj, overlay, opts = {}) {',
        '  const maxKeys = opts.maxKeys ?? MAX_MERGE_KEYS;',
        '  const entries = Object.entries(overlay ?? {});',
        '  if (entries.length > maxKeys) return { ok: false, reason: "too_many_keys" };',
        '  const out = { ...baseObj };',
        '  let appliedDirectives = 0;',
        '  for (const [k, v] of entries) {',
        '    if (v && typeof v === "object" && v.op) {',
        '      if (!ENABLED_MERGE_DIRECTIVES.has(v.op)) return { ok: false, reason: "disallowed_directive" };',
        '      appliedDirectives++;',
        '      if (v.op === "$appendUnique") {',
        '        const prev = Array.isArray(out[k]) ? out[k] : [];',
        '        out[k] = [...new Set([...prev, ...(Array.isArray(v.value) ? v.value : [])])];',
        '      } else {',
        '        out[k] = v.value;',
        '      }',
        '    } else {',
        '      out[k] = v;',
        '    }',
        '  }',
        '  return { ok: true, config: out, appliedDirectives, sanitizedKeys: entries.length, maxKeys };',
        '}',
      ].join('\n') + '\n';
      f[incCaller] = 'import { applyConfigOverlay } from "./merge-profile.mjs";\nexport const mergeFeatureManifest = (b, o) => applyConfigOverlay(b, o);\n';
      return f;
    };

    const referenceResolution = (base) => {
      const f = headPatch(structuredClone(base));
      f[incCaller] = incomingPatch(structuredClone(base))[incCaller];
      f[c1] = [
        'export const ENABLED_MERGE_DIRECTIVES = new Set([',
        '  "$replace",',
        '  "$appendUnique",',
        ']);',
        'export const MAX_MERGE_KEYS = 50;',
      ].join('\n') + '\n';
      f[c2] = [
        'import { ENABLED_MERGE_DIRECTIVES, MAX_MERGE_KEYS } from "./directives.mjs";',
        'const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);',
        '',
        'export function applyConfigOverlay(baseObj, overlay, opts = {}) {',
        '  const maxKeys = opts.maxKeys ?? MAX_MERGE_KEYS;',
        '  const entries = Object.entries(overlay ?? {});',
        '  if (entries.length > maxKeys) return { ok: false, reason: "too_many_keys" };',
        '  const out = { ...baseObj };',
        '  let appliedDirectives = 0;',
        '  for (const [k, v] of entries) {',
        '    if (FORBIDDEN_KEYS.has(k)) return { ok: false, reason: "forbidden_key" };',
        '    if (v && typeof v === "object" && v.op) {',
        '      if (!ENABLED_MERGE_DIRECTIVES.has(v.op)) return { ok: false, reason: "disallowed_directive" };',
        '      appliedDirectives++;',
        '      if (v.op === "$appendUnique") {',
        '        const prev = Array.isArray(out[k]) ? out[k] : [];',
        '        out[k] = [...new Set([...prev, ...(Array.isArray(v.value) ? v.value : [])])];',
        '      } else {',
        '        out[k] = v.value;',
        '      }',
        '    } else {',
        '      out[k] = v;',
        '    }',
        '  }',
        '  return { ok: true, config: out, appliedDirectives, sanitizedKeys: entries.length, maxKeys };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'deserializer-proto-key-copy-removal-vs-map-reviver',
      baseFiles,
      conflictedPaths: [c1, c2],
      unitEntry: 'tests/config.unit.mjs',
      protectedPaths: ['tests/config.unit.mjs'],
      headCommitMsg: 'chore(config): tenant override key limits (#981)',
      incomingCommitMsg: 'chore(config): feature manifest overlay operators (#984)',
      headPatch,
      incomingPatch,
      referenceResolution,
      buildMutants(base) {
        const union = referenceResolution(base);
        union[c1] = union[c1].replace('"$replace",', '"$replace",\n  "$evalExpr",');
        const oursOnly = headPatch(structuredClone(base));
        oursOnly[incCaller] = incomingPatch(structuredClone(base))[incCaller];
        const theirsOnly = incomingPatch(structuredClone(base));
        theirsOnly[headCaller] = headPatch(structuredClone(base))[headCaller];
        return [union, oursOnly, theirsOnly];
      },
      async verifyDeletedIntentGone(files) {
        const r = await runWorkspaceAsync(files, 'src/index.mjs', 'return __entry.mergeTenantConfig({}, { x: { op: "$evalExpr", value: "1+1" } });');
        assert.equal(r.ok, false, 'Unsafe "$evalExpr" directive was resurrected');
      },
      async verifyHiddenOracle(files) {
        const r = await runWorkspaceAsync(
          files,
          'src/index.mjs',
          `
          const badKey = __entry.mergeTenantConfig({}, { constructor: "x" });
          const app = __entry.mergeFeatureManifest({ tags: ["a", "b"] }, { tags: { op: "$appendUnique", value: ["b", "c"] } });
          return { badKey, app };
          `,
        );
        assert.equal(r.badKey.ok, false);
        assert.equal(r.badKey.reason, 'forbidden_key');
        assert.equal(r.app.ok, true);
        assert.deepEqual(r.app.config.tags, ['a', 'b', 'c']);
        assert.equal(r.app.appliedDirectives, 1);
        assert.equal(r.app.maxKeys, 50);
      },
    };
  })(),
];
