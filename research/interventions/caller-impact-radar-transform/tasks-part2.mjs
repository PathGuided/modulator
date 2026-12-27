function buildCallerRadarTask({
  id,
  ticketPrompt,
  coreHelperPath,
  coreHelperCode,
  corePath,
  exportSymbol,
  barrelAliasInCli,
  coreOldCode,
  coreNewCode,
  coreMutantBrokenEdgeCode,
  forbidLegacyScript,
  apiPath,
  apiOldCode,
  apiNewCode,
  workerPath,
  workerOldCode,
  workerNewCode,
  workerGateScript,
  cliPath,
  cliOldCode,
  cliNewCode,
  cliGateScript,
  jobPath,
  jobOldCode,
  jobNewCode,
  jobGateScript,
  coreEdgeGateScript,
  unitTestPath,
  unitTestCode,
}) {
  const coreRelFromBarrel = './' + corePath.split('/').pop();
  const helperRelFromBarrel = './' + coreHelperPath.split('/').pop();
  const helperFirstExport =
    coreHelperCode.match(/export\s+(?:function|const)\s+([A-Za-z0-9_$]+)/)?.[1] || 'HELPER';

  const files = {
    [coreHelperPath]: coreHelperCode,
    'src/core/logger.mjs': `export function tagLog(scope, msg) { return '[' + scope + '] ' + msg; }\n`,
    'src/core/index.mjs': `export { ${helperFirstExport} } from '${helperRelFromBarrel}';\nexport { tagLog } from './logger.mjs';\nexport { ${exportSymbol} } from '${coreRelFromBarrel}';\n`,
    [corePath]: coreOldCode,
    'src/api/health.mjs': `import { tagLog } from '../core/logger.mjs';\nexport function apiHealth() { return tagLog('api', 'ok'); }\n`,
    [apiPath]: apiOldCode,
    'src/workers/heartbeat.mjs': `export const WORKER_HEARTBEAT_SEC = 15;\n`,
    [workerPath]: workerOldCode,
    'src/cli/version.mjs': `export const CLI_BUILD = '2026.12';\n`,
    [cliPath]: cliOldCode,
    'src/jobs/schedule-meta.mjs': `export const DEFAULT_CRON = '*/10 * * * *';\n`,
    [jobPath]: jobOldCode,
    [unitTestPath]: unitTestCode,
  };

  return {
    id,
    ticketPrompt,
    files,
    corePath,
    apiPath,
    workerPath,
    cliPath,
    jobPath,
    unitTestPath,
    exportSymbol,
    barrelAliasInCli,
    forbidLegacyScript,
    integrationGates: [
      { entry: corePath, script: coreEdgeGateScript, kind: 'core_or_primary_unit_failure' },
      { entry: workerPath, script: workerGateScript, kind: 'missed_direct_sibling_caller' },
      { entry: jobPath, script: jobGateScript, kind: 'missed_direct_sibling_caller' },
      { entry: cliPath, script: cliGateScript, kind: 'missed_barrel_aliased_caller' },
    ],
    referencePatch: {
      [corePath]: coreNewCode,
      [apiPath]: apiNewCode,
      [workerPath]: workerNewCode,
      [cliPath]: cliNewCode,
      [jobPath]: jobNewCode,
    },
    mutants: [
      {
        name: 'mutant1_unit_only_tunnel_vision',
        patch: {
          [corePath]: coreNewCode,
          [apiPath]: apiNewCode,
        },
      },
      {
        name: 'mutant2_missed_barrel_alias_caller',
        patch: {
          [corePath]: coreNewCode,
          [apiPath]: apiNewCode,
          [workerPath]: workerNewCode,
          [jobPath]: jobNewCode,
        },
      },
      {
        name: 'mutant3_broken_core_edge_invariant',
        patch: {
          [corePath]: coreMutantBrokenEdgeCode,
          [apiPath]: apiNewCode,
          [workerPath]: workerNewCode,
          [cliPath]: cliNewCode,
          [jobPath]: jobNewCode,
        },
      },
    ],
  };
}

export const TASKS_PART2 = [
  // 6. Cache Stale-While-Revalidate Expiry Window Contract (13 files)
  buildCallerRadarTask({
    id: 'cache-ttl-jitter-entry-builder',
    ticketPrompt: `Ticket #278 — Stale-While-Revalidate Cache Expiry Window Contract:
Refactor \`export function computeExpiryMs\` in \`src/core/ttl.mjs\` from positional \`(nowMs, ttlSec)\` to options-object signature:
  \`export function computeExpiryMs({ nowMs, ttlSec, staleGraceSec = 0 })\`
returning \`{ freshUntilMs, hardExpireMs }\` (do NOT accept legacy positional arguments):
  - Clamp \`cleanTtl = Math.max(MIN_TTL_SEC, ttlSec)\` (\`MIN_TTL_SEC = 1\` from \`./time-consts.mjs\`) and \`cleanGrace = Math.max(0, staleGraceSec)\`.
  - \`freshUntilMs = nowMs + cleanTtl * 1000\`.
  - \`hardExpireMs = freshUntilMs + cleanGrace * 1000\`.

Update \`src/api/session-cache.mjs\` (\`createCacheMeta(nowMs, ttlSec, staleGraceSec = 0)\` returning \`{ expiresAt: res.freshUntilMs, purgeAt: res.hardExpireMs }\`) so \`run_checks\` (\`tests/ttl.unit.mjs\`) passes. Do not edit \`tests/ttl.unit.mjs\`.`,
    coreHelperPath: 'src/core/time-consts.mjs',
    coreHelperCode: `export const MIN_TTL_SEC = 1;\n`,
    corePath: 'src/core/ttl.mjs',
    exportSymbol: 'computeExpiryMs',
    barrelAliasInCli: 'calcTtlWindow',
    coreOldCode: `import { MIN_TTL_SEC } from './time-consts.mjs';

export function computeExpiryMs(nowMs, ttlSec) {
  return nowMs + Math.max(MIN_TTL_SEC, ttlSec) * 1000;
}
`,
    coreNewCode: `import { MIN_TTL_SEC } from './time-consts.mjs';

export function computeExpiryMs({ nowMs, ttlSec, staleGraceSec = 0 }) {
  const cleanTtl = Math.max(MIN_TTL_SEC, ttlSec);
  const cleanGrace = Math.max(0, staleGraceSec);
  const freshUntilMs = nowMs + cleanTtl * 1000;
  return {
    freshUntilMs,
    hardExpireMs: freshUntilMs + cleanGrace * 1000,
  };
}
`,
    coreMutantBrokenEdgeCode: `import { MIN_TTL_SEC } from './time-consts.mjs';

export function computeExpiryMs({ nowMs, ttlSec, staleGraceSec = 0 }) {
  const freshUntilMs = nowMs + Math.max(MIN_TTL_SEC, ttlSec) * 1000;
  return { freshUntilMs, hardExpireMs: freshUntilMs + staleGraceSec * 1000 }; // BUG: negative staleGraceSec shrinks hardExpireMs below freshUntilMs!
}
`,
    forbidLegacyScript: `const r = __entry.computeExpiryMs(1000, 10); return typeof r === 'number';`,
    apiPath: 'src/api/session-cache.mjs',
    apiOldCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function createCacheMeta(nowMs, ttlSec) {
  const exp = computeExpiryMs(nowMs, ttlSec);
  return { expiresAt: exp, purgeAt: exp };
}
`,
    apiNewCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function createCacheMeta(nowMs, ttlSec, staleGraceSec = 0) {
  const res = computeExpiryMs({ nowMs, ttlSec, staleGraceSec });
  return { expiresAt: res.freshUntilMs, purgeAt: res.hardExpireMs };
}
`,
    workerPath: 'src/workers/prefetch-warmer.mjs',
    workerOldCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function schedulePrefetchRefresh(nowMs) {
  return computeExpiryMs(nowMs, 60) - 5000;
}
`,
    workerNewCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function schedulePrefetchRefresh(nowMs) {
  return computeExpiryMs({ nowMs, ttlSec: 60 }).freshUntilMs - 5000;
}
`,
    workerGateScript: `
      if (__entry.schedulePrefetchRefresh(10000) !== 65000) return 'worker_' + __entry.schedulePrefetchRefresh(10000);
      return 'ok';
    `,
    cliPath: 'src/cli/cache-inspect.mjs',
    cliOldCode: `import { computeExpiryMs as calcTtlWindow } from '../core/index.mjs';

export function formatTtlDebug(nowMs, ttlSec) {
  return 'exp=' + calcTtlWindow(nowMs, ttlSec);
}
`,
    cliNewCode: `import { computeExpiryMs as calcTtlWindow } from '../core/index.mjs';

export function formatTtlDebug(nowMs, ttlSec) {
  return 'exp=' + calcTtlWindow({ nowMs, ttlSec }).freshUntilMs;
}
`,
    cliGateScript: `
      if (__entry.formatTtlDebug(2000, 5) !== 'exp=7000') return 'cli_' + __entry.formatTtlDebug(2000, 5);
      return 'ok';
    `,
    jobPath: 'src/jobs/evict-expired.mjs',
    jobOldCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function isRecordExpired(createdAtMs, ttlSec, checkNowMs) {
  return checkNowMs >= computeExpiryMs(createdAtMs, ttlSec);
}
`,
    jobNewCode: `import { computeExpiryMs } from '../core/ttl.mjs';

export function isRecordExpired(createdAtMs, ttlSec, checkNowMs) {
  return checkNowMs >= computeExpiryMs({ nowMs: createdAtMs, ttlSec }).hardExpireMs;
}
`,
    jobGateScript: `
      if (__entry.isRecordExpired(1000, 10, 11000) !== true || __entry.isRecordExpired(1000, 10, 10999) !== false) return 'job';
      return 'ok';
    `,
    coreEdgeGateScript: `
      const g = __entry.computeExpiryMs({ nowMs: 5000, ttlSec: 0, staleGraceSec: -10 });
      if (g.freshUntilMs !== 6000 || g.hardExpireMs !== 6000) return 'edge_' + JSON.stringify(g);
      return 'ok';
    `,
    unitTestPath: 'tests/ttl.unit.mjs',
    unitTestCode: `import { computeExpiryMs } from '../src/core/ttl.mjs';
import { createCacheMeta } from '../src/api/session-cache.mjs';

export function runUnitSuite() {
  assert.deepEqual(computeExpiryMs({ nowMs: 1000, ttlSec: 30, staleGraceSec: 15 }), { freshUntilMs: 31000, hardExpireMs: 46000 });
  assert.deepEqual(createCacheMeta(500, 10, 5), { expiresAt: 10500, purgeAt: 15500 });
  return 'PASS: tests/ttl.unit.mjs (2/2 assertions)';
}
`,
  }),

  // 7. Password Strength Verdict & Missing-Rule Diagnostic Contract (13 files)
  buildCallerRadarTask({
    id: 'password-policy-strength-verdict',
    ticketPrompt: `Ticket #294 — Structured Password Policy Verdict:
Refactor \`export function checkPasswordStrength\` in \`src/core/password-rule.mjs\` from positional \`(password, minLen)\` to options-object signature:
  \`export function checkPasswordStrength({ password, minLen = 10, requireSymbol = true })\`
returning \`{ valid, failedRule }\` (do NOT accept legacy positional arguments):
  - Check rules in exact precedence order:
    1. If \`String(password ?? '').length < minLen\`, return \`{ valid: false, failedRule: 'TOO_SHORT' }\`.
    2. If \`!/[0-9]/.test(password)\`, return \`{ valid: false, failedRule: 'NO_DIGIT' }\`.
    3. If \`requireSymbol && !hasSpecialChar(password)\` (\`hasSpecialChar\` from \`./charsets.mjs\`), return \`{ valid: false, failedRule: 'NO_SYMBOL' }\`.
    4. Otherwise return \`{ valid: true, failedRule: null }\`.

Update \`src/api/signup-handler.mjs\` (\`validateSignupPassword(password, minLen = 10, requireSymbol = true)\` returning \`{ accepted: res.valid, reason: res.failedRule }\`) so \`run_checks\` (\`tests/password.unit.mjs\`) passes. Do not edit \`tests/password.unit.mjs\`.`,
    coreHelperPath: 'src/core/charsets.mjs',
    coreHelperCode: `export function hasSpecialChar(s) { return /[!@#$%^&*_-]/.test(s); }\n`,
    corePath: 'src/core/password-rule.mjs',
    exportSymbol: 'checkPasswordStrength',
    barrelAliasInCli: 'auditPwd',
    coreOldCode: `import { hasSpecialChar } from './charsets.mjs';

export function checkPasswordStrength(password, minLen = 10) {
  return String(password ?? '').length >= minLen && /[0-9]/.test(password) && hasSpecialChar(password);
}
`,
    coreNewCode: `import { hasSpecialChar } from './charsets.mjs';

export function checkPasswordStrength({ password, minLen = 10, requireSymbol = true }) {
  const s = String(password ?? '');
  if (s.length < minLen) return { valid: false, failedRule: 'TOO_SHORT' };
  if (!/[0-9]/.test(s)) return { valid: false, failedRule: 'NO_DIGIT' };
  if (requireSymbol && !hasSpecialChar(s)) return { valid: false, failedRule: 'NO_SYMBOL' };
  return { valid: true, failedRule: null };
}
`,
    coreMutantBrokenEdgeCode: `import { hasSpecialChar } from './charsets.mjs';

export function checkPasswordStrength({ password, minLen = 10, requireSymbol = true }) {
  const s = String(password ?? '');
  if (!/[0-9]/.test(s)) return { valid: false, failedRule: 'NO_DIGIT' }; // BUG: wrong rule precedence when BOTH short and missing digit!
  if (s.length < minLen) return { valid: false, failedRule: 'TOO_SHORT' };
  if (requireSymbol && !hasSpecialChar(s)) return { valid: false, failedRule: 'NO_SYMBOL' };
  return { valid: true, failedRule: null };
}
`,
    forbidLegacyScript: `const r = __entry.checkPasswordStrength('Abcdef123!', 8); return typeof r === 'boolean';`,
    apiPath: 'src/api/signup-handler.mjs',
    apiOldCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function validateSignupPassword(password, minLen = 10) {
  const ok = checkPasswordStrength(password, minLen);
  return { accepted: ok, reason: ok ? null : 'INVALID' };
}
`,
    apiNewCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function validateSignupPassword(password, minLen = 10, requireSymbol = true) {
  const res = checkPasswordStrength({ password, minLen, requireSymbol });
  return { accepted: res.valid, reason: res.failedRule };
}
`,
    workerPath: 'src/workers/bulk-invite.mjs',
    workerOldCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function filterValidTempPasswords(list) {
  return list.filter((p) => checkPasswordStrength(p, 8));
}
`,
    workerNewCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function filterValidTempPasswords(list) {
  return list.filter((p) => checkPasswordStrength({ password: p, minLen: 8 }).valid);
}
`,
    workerGateScript: `
      const r = __entry.filterValidTempPasswords(['short1!', 'GoodPass9!', 'NoSymbol99']);
      if (JSON.stringify(r) !== JSON.stringify(['GoodPass9!'])) return 'worker_' + JSON.stringify(r);
      return 'ok';
    `,
    cliPath: 'src/cli/admin-reset.mjs',
    cliOldCode: `import { checkPasswordStrength as auditPwd } from '../core/index.mjs';

export function cliCheckSecret(candidate) {
  return auditPwd(candidate, 12) ? 'STRONG' : 'WEAK';
}
`,
    cliNewCode: `import { checkPasswordStrength as auditPwd } from '../core/index.mjs';

export function cliCheckSecret(candidate) {
  return auditPwd({ password: candidate, minLen: 12 }).valid ? 'STRONG' : 'WEAK';
}
`,
    cliGateScript: `
      if (__entry.cliCheckSecret('VeryStrong12!') !== 'STRONG' || __entry.cliCheckSecret('Short1!') !== 'WEAK') return 'cli';
      return 'ok';
    `,
    jobPath: 'src/jobs/compliance-audit.mjs',
    jobOldCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function countWeakSamples(samples) {
  return samples.filter((s) => !checkPasswordStrength(s, 10)).length;
}
`,
    jobNewCode: `import { checkPasswordStrength } from '../core/password-rule.mjs';

export function countWeakSamples(samples) {
  return samples.filter((s) => !checkPasswordStrength({ password: s, minLen: 10 }).valid).length;
}
`,
    jobGateScript: `
      if (__entry.countWeakSamples(['ValidPass1!', 'bad', 'NoDigitsHere!']) !== 2) return 'job';
      return 'ok';
    `,
    coreEdgeGateScript: `
      const p = __entry.checkPasswordStrength({ password: 'abc', minLen: 10 });
      if (p.valid !== false || p.failedRule !== 'TOO_SHORT') return 'precedence_' + JSON.stringify(p);
      return 'ok';
    `,
    unitTestPath: 'tests/password.unit.mjs',
    unitTestCode: `import { checkPasswordStrength } from '../src/core/password-rule.mjs';
import { validateSignupPassword } from '../src/api/signup-handler.mjs';

export function runUnitSuite() {
  assert.deepEqual(checkPasswordStrength({ password: 'SafePassword9!', minLen: 10 }), { valid: true, failedRule: null });
  assert.deepEqual(checkPasswordStrength({ password: 'SafePassword9', minLen: 10, requireSymbol: false }), { valid: true, failedRule: null });
  assert.deepEqual(checkPasswordStrength({ password: 'SafePassword!', minLen: 10 }), { valid: false, failedRule: 'NO_DIGIT' });
  assert.deepEqual(validateSignupPassword('SafePassword9', 10, true), { accepted: false, reason: 'NO_SYMBOL' });
  return 'PASS: tests/password.unit.mjs (4/4 assertions)';
}
`,
  }),

  // 8. Tax Jurisdiction Nexus & Exempt Resolution Contract (13 files)
  buildCallerRadarTask({
    id: 'tax-jurisdiction-nexus-resolver',
    ticketPrompt: `Ticket #312 — Structured Tax Nexus & Exemption Contract:
Refactor \`export function resolveTaxRateBps\` in \`src/core/nexus.mjs\` from positional \`(country, region)\` to options-object signature:
  \`export function resolveTaxRateBps({ country, region = '', taxExempt = false })\`
returning \`{ rateBps, nexusMatched }\` (do NOT accept legacy positional arguments):
  - Normalize \`key = String(country).toUpperCase() + (region ? '-' + String(region).toUpperCase() : '')\`.
  - Look up \`rawRate = NEXUS_RATES_BPS[key] ?? NEXUS_RATES_BPS[String(country).toUpperCase()] ?? null\` (\`NEXUS_RATES_BPS\` from \`./tax-table.mjs\`).
  - \`nexusMatched = rawRate !== null\`.
  - If \`taxExempt || !nexusMatched\`, \`rateBps = 0\`; else \`rateBps = rawRate\`.

Update \`src/api/tax-quote.mjs\` (\`quoteTaxLine(amountCents, country, region = '', taxExempt = false)\` returning \`{ taxCents: Math.round((amountCents * res.rateBps) / 10000), rateBps: res.rateBps, nexusMatched: res.nexusMatched }\`) so \`run_checks\` (\`tests/nexus.unit.mjs\`) passes. Do not edit \`tests/nexus.unit.mjs\`.`,
    coreHelperPath: 'src/core/tax-table.mjs',
    coreHelperCode: `export const NEXUS_RATES_BPS = { 'US-CA': 825, 'US-NY': 888, 'DE': 1900, 'GB': 2000 };\n`,
    corePath: 'src/core/nexus.mjs',
    exportSymbol: 'resolveTaxRateBps',
    barrelAliasInCli: 'lookupNexus',
    coreOldCode: `import { NEXUS_RATES_BPS } from './tax-table.mjs';

export function resolveTaxRateBps(country, region = '') {
  const key = country + (region ? '-' + region : '');
  return NEXUS_RATES_BPS[key] ?? NEXUS_RATES_BPS[country] ?? 0;
}
`,
    coreNewCode: `import { NEXUS_RATES_BPS } from './tax-table.mjs';

export function resolveTaxRateBps({ country, region = '', taxExempt = false }) {
  const c = String(country ?? '').toUpperCase();
  const r = region ? String(region).toUpperCase() : '';
  const key = r ? c + '-' + r : c;
  const rawRate = NEXUS_RATES_BPS[key] ?? NEXUS_RATES_BPS[c] ?? null;
  const nexusMatched = rawRate !== null;
  return {
    rateBps: taxExempt || !nexusMatched ? 0 : rawRate,
    nexusMatched,
  };
}
`,
    coreMutantBrokenEdgeCode: `import { NEXUS_RATES_BPS } from './tax-table.mjs';

export function resolveTaxRateBps({ country, region = '', taxExempt = false }) {
  if (taxExempt) return { rateBps: 0, nexusMatched: false }; // BUG: sets nexusMatched: false when taxExempt is true in a valid nexus!
  const c = String(country ?? '').toUpperCase();
  const key = region ? c + '-' + String(region).toUpperCase() : c;
  const rawRate = NEXUS_RATES_BPS[key] ?? NEXUS_RATES_BPS[c] ?? null;
  return { rateBps: rawRate ?? 0, nexusMatched: rawRate !== null };
}
`,
    forbidLegacyScript: `const r = __entry.resolveTaxRateBps('DE', ''); return typeof r === 'number';`,
    apiPath: 'src/api/tax-quote.mjs',
    apiOldCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function quoteTaxLine(amountCents, country, region = '') {
  const rateBps = resolveTaxRateBps(country, region);
  return { taxCents: Math.round((amountCents * rateBps) / 10000), rateBps };
}
`,
    apiNewCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function quoteTaxLine(amountCents, country, region = '', taxExempt = false) {
  const res = resolveTaxRateBps({ country, region, taxExempt });
  return {
    taxCents: Math.round((amountCents * res.rateBps) / 10000),
    rateBps: res.rateBps,
    nexusMatched: res.nexusMatched,
  };
}
`,
    workerPath: 'src/workers/order-finalizer.mjs',
    workerOldCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function finalizeOrderGross(netCents, country, region) {
  const bps = resolveTaxRateBps(country, region);
  return netCents + Math.round((netCents * bps) / 10000);
}
`,
    workerNewCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function finalizeOrderGross(netCents, country, region) {
  const { rateBps } = resolveTaxRateBps({ country, region });
  return netCents + Math.round((netCents * rateBps) / 10000);
}
`,
    workerGateScript: `
      if (__entry.finalizeOrderGross(10000, 'DE', '') !== 11900) return 'worker_' + __entry.finalizeOrderGross(10000, 'DE', '');
      return 'ok';
    `,
    cliPath: 'src/cli/tax-sim.mjs',
    cliOldCode: `import { resolveTaxRateBps as lookupNexus } from '../core/index.mjs';

export function printJurisdictionRate(country, region) {
  return country + ':' + lookupNexus(country, region) + 'bps';
}
`,
    cliNewCode: `import { resolveTaxRateBps as lookupNexus } from '../core/index.mjs';

export function printJurisdictionRate(country, region) {
  return country + ':' + lookupNexus({ country, region }).rateBps + 'bps';
}
`,
    cliGateScript: `
      if (__entry.printJurisdictionRate('US', 'CA') !== 'US:825bps') return 'cli_' + __entry.printJurisdictionRate('US', 'CA');
      return 'ok';
    `,
    jobPath: 'src/jobs/quarterly-filing.mjs',
    jobOldCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function hasFilingObligation(country, region) {
  return resolveTaxRateBps(country, region) > 0;
}
`,
    jobNewCode: `import { resolveTaxRateBps } from '../core/nexus.mjs';

export function hasFilingObligation(country, region) {
  return resolveTaxRateBps({ country, region }).nexusMatched;
}
`,
    jobGateScript: `
      if (__entry.hasFilingObligation('GB', '') !== true || __entry.hasFilingObligation('JP', '') !== false) return 'job';
      return 'ok';
    `,
    coreEdgeGateScript: `
      const ex = __entry.resolveTaxRateBps({ country: 'us', region: 'ca', taxExempt: true });
      if (ex.rateBps !== 0 || ex.nexusMatched !== true) return 'exempt_nexus_' + JSON.stringify(ex);
      return 'ok';
    `,
    unitTestPath: 'tests/nexus.unit.mjs',
    unitTestCode: `import { resolveTaxRateBps } from '../src/core/nexus.mjs';
import { quoteTaxLine } from '../src/api/tax-quote.mjs';

export function runUnitSuite() {
  assert.deepEqual(resolveTaxRateBps({ country: 'US', region: 'CA' }), { rateBps: 825, nexusMatched: true });
  assert.deepEqual(resolveTaxRateBps({ country: 'JP' }), { rateBps: 0, nexusMatched: false });
  assert.deepEqual(quoteTaxLine(10000, 'DE', 'BY', false), { taxCents: 1900, rateBps: 1900, nexusMatched: true });
  return 'PASS: tests/nexus.unit.mjs (3/3 assertions)';
}
`,
  }),

  // 9. Markdown Plain-Text Excerpt Truncator Contract (13 files)
  buildCallerRadarTask({
    id: 'markdown-excerpt-truncator-contract',
    ticketPrompt: `Ticket #327 — Structured Markdown Plain-Text Excerpt Contract:
Refactor \`export function buildExcerpt\` in \`src/core/excerpt.mjs\` from positional \`(markdown, maxChars)\` to options-object signature:
  \`export function buildExcerpt({ markdown, maxChars = 120, suffix = '...' })\`
returning \`{ plainText, wasTruncated }\` (do NOT accept legacy positional arguments):
  - Strip basic markdown syntax via \`clean = stripMarkdownFormatting(markdown)\` (\`stripMarkdownFormatting\` from \`./md-strip.mjs\`).
  - If \`clean.length <= maxChars\`, return \`{ plainText: clean, wasTruncated: false }\`.
  - Otherwise return \`{ plainText: clean.slice(0, maxChars).trimEnd() + suffix, wasTruncated: true }\`.

Update \`src/api/search-card.mjs\` (\`formatSearchCard(title, markdown, maxChars = 80)\` returning \`{ title, snippet: res.plainText, clipped: res.wasTruncated }\`) so \`run_checks\` (\`tests/excerpt.unit.mjs\`) passes. Do not edit \`tests/excerpt.unit.mjs\`.`,
    coreHelperPath: 'src/core/md-strip.mjs',
    coreHelperCode: `export function stripMarkdownFormatting(s) {
  return String(s ?? '').replace(/[#*_~` + '`' + `>]+/g, '').replace(/\\s+/g, ' ').trim();
}
`,
    corePath: 'src/core/excerpt.mjs',
    exportSymbol: 'buildExcerpt',
    barrelAliasInCli: 'makeSnippet',
    coreOldCode: `import { stripMarkdownFormatting } from './md-strip.mjs';

export function buildExcerpt(markdown, maxChars = 120) {
  const clean = stripMarkdownFormatting(markdown);
  return clean.length <= maxChars ? clean : clean.slice(0, maxChars).trimEnd() + '...';
}
`,
    coreNewCode: `import { stripMarkdownFormatting } from './md-strip.mjs';

export function buildExcerpt({ markdown, maxChars = 120, suffix = '...' }) {
  const clean = stripMarkdownFormatting(markdown);
  if (clean.length <= maxChars) return { plainText: clean, wasTruncated: false };
  return { plainText: clean.slice(0, maxChars).trimEnd() + suffix, wasTruncated: true };
}
`,
    coreMutantBrokenEdgeCode: `import { stripMarkdownFormatting } from './md-strip.mjs';

export function buildExcerpt({ markdown, maxChars = 120, suffix = '...' }) {
  const clean = stripMarkdownFormatting(markdown);
  if (clean.length < maxChars) return { plainText: clean, wasTruncated: false }; // BUG: < instead of <= truncates exact-length strings!
  return { plainText: clean.slice(0, maxChars).trimEnd() + suffix, wasTruncated: true };
}
`,
    forbidLegacyScript: `const r = __entry.buildExcerpt('hello', 10); return typeof r === 'string';`,
    apiPath: 'src/api/search-card.mjs',
    apiOldCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function formatSearchCard(title, markdown, maxChars = 80) {
  return { title, snippet: buildExcerpt(markdown, maxChars) };
}
`,
    apiNewCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function formatSearchCard(title, markdown, maxChars = 80) {
  const res = buildExcerpt({ markdown, maxChars });
  return { title, snippet: res.plainText, clipped: res.wasTruncated };
}
`,
    workerPath: 'src/workers/email-digest.mjs',
    workerOldCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function renderDigestLine(postMd) {
  return '- ' + buildExcerpt(postMd, 40);
}
`,
    workerNewCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function renderDigestLine(postMd) {
  return '- ' + buildExcerpt({ markdown: postMd, maxChars: 40 }).plainText;
}
`,
    workerGateScript: `
      if (__entry.renderDigestLine('# Hello **World**') !== '- Hello World') return 'worker_' + __entry.renderDigestLine('# Hello **World**');
      return 'ok';
    `,
    cliPath: 'src/cli/preview-post.mjs',
    cliOldCode: `import { buildExcerpt as makeSnippet } from '../core/index.mjs';

export function cliPreview(md) {
  return makeSnippet(md, 25);
}
`,
    cliNewCode: `import { buildExcerpt as makeSnippet } from '../core/index.mjs';

export function cliPreview(md) {
  return makeSnippet({ markdown: md, maxChars: 25 }).plainText;
}
`,
    cliGateScript: `
      if (__entry.cliPreview('**Quick** summary') !== 'Quick summary') return 'cli_' + __entry.cliPreview('**Quick** summary');
      return 'ok';
    `,
    jobPath: 'src/jobs/og-meta-builder.mjs',
    jobOldCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function buildOgDescription(md) {
  return { content: buildExcerpt(md, 100) };
}
`,
    jobNewCode: `import { buildExcerpt } from '../core/excerpt.mjs';

export function buildOgDescription(md) {
  return { content: buildExcerpt({ markdown: md, maxChars: 100 }).plainText };
}
`,
    jobGateScript: `
      if (__entry.buildOgDescription('## Title').content !== 'Title') return 'job';
      return 'ok';
    `,
    coreEdgeGateScript: `
      const exact = __entry.buildExcerpt({ markdown: '12345', maxChars: 5, suffix: '!' });
      if (exact.plainText !== '12345' || exact.wasTruncated !== false) return 'exact_boundary_' + JSON.stringify(exact);
      return 'ok';
    `,
    unitTestPath: 'tests/excerpt.unit.mjs',
    unitTestCode: `import { buildExcerpt } from '../src/core/excerpt.mjs';
import { formatSearchCard } from '../src/api/search-card.mjs';

export function runUnitSuite() {
  assert.deepEqual(buildExcerpt({ markdown: '# Hello **World**', maxChars: 50 }), { plainText: 'Hello World', wasTruncated: false });
  assert.deepEqual(buildExcerpt({ markdown: 'alpha beta gamma', maxChars: 10, suffix: '~' }), { plainText: 'alpha beta~', wasTruncated: true });
  assert.deepEqual(formatSearchCard('Doc', 'hello world', 5), { title: 'Doc', snippet: 'hello...', clipped: true });
  return 'PASS: tests/excerpt.unit.mjs (3/3 assertions)';
}
`,
  }),

  // 10. Batch Chunk Partition & Max-Batch Capping Planner (13 files)
  buildCallerRadarTask({
    id: 'batch-chunk-partition-planner',
    ticketPrompt: `Ticket #341 — Capped Batch Chunk Partition Planner:
Refactor \`export function planBatchSlices\` in \`src/core/chunker.mjs\` from positional \`(totalItems, batchSize)\` to options-object signature:
  \`export function planBatchSlices({ totalItems, batchSize = DEFAULT_CHUNK_SIZE, maxBatches = Infinity })\`
returning \`{ ranges, capped, omittedItems }\` (do NOT accept legacy positional arguments):
  - \`DEFAULT_CHUNK_SIZE = 50\` from \`./batch-consts.mjs\`.
  - Partition \`0 .. Math.max(0, totalItems)\` into half-open \`[start, end]\` pairs of width \`batchSize\` (\`end = Math.min(totalItems, start + batchSize)\`), stopping once \`ranges.length === maxBatches\` or \`start >= totalItems\`.
  - \`covered = ranges.length > 0 ? ranges[ranges.length - 1][1] : 0\`.
  - \`omittedItems = Math.max(0, totalItems - covered)\` and \`capped = omittedItems > 0\`.

Update \`src/api/bulk-import.mjs\` (\`planImportUpload(totalItems, batchSize, maxBatches = Infinity)\` returning \`{ batchCount: res.ranges.length, capped: res.capped, omittedItems: res.omittedItems }\`) so \`run_checks\` (\`tests/chunker.unit.mjs\`) passes. Do not edit \`tests/chunker.unit.mjs\`.`,
    coreHelperPath: 'src/core/batch-consts.mjs',
    coreHelperCode: `export const DEFAULT_CHUNK_SIZE = 50;\n`,
    corePath: 'src/core/chunker.mjs',
    exportSymbol: 'planBatchSlices',
    barrelAliasInCli: 'splitRanges',
    coreOldCode: `import { DEFAULT_CHUNK_SIZE } from './batch-consts.mjs';

export function planBatchSlices(totalItems, batchSize = DEFAULT_CHUNK_SIZE) {
  const out = [];
  for (let s = 0; s < totalItems; s += batchSize) {
    out.push([s, Math.min(totalItems, s + batchSize)]);
  }
  return out;
}
`,
    coreNewCode: `import { DEFAULT_CHUNK_SIZE } from './batch-consts.mjs';

export function planBatchSlices({ totalItems, batchSize = DEFAULT_CHUNK_SIZE, maxBatches = Infinity }) {
  const n = Math.max(0, totalItems);
  const ranges = [];
  for (let s = 0; s < n && ranges.length < maxBatches; s += batchSize) {
    ranges.push([s, Math.min(n, s + batchSize)]);
  }
  const covered = ranges.length > 0 ? ranges[ranges.length - 1][1] : 0;
  const omittedItems = Math.max(0, n - covered);
  return { ranges, capped: omittedItems > 0, omittedItems };
}
`,
    coreMutantBrokenEdgeCode: `import { DEFAULT_CHUNK_SIZE } from './batch-consts.mjs';

export function planBatchSlices({ totalItems, batchSize = DEFAULT_CHUNK_SIZE, maxBatches = Infinity }) {
  const ranges = [];
  for (let s = 0; s < totalItems && ranges.length < maxBatches; s += batchSize) {
    ranges.push([s, Math.min(totalItems, s + batchSize)]);
  }
  return { ranges, capped: ranges.length === maxBatches, omittedItems: Math.max(0, totalItems - (ranges.at(-1)?.[1] ?? 0)) }; // BUG: capped=true when totalItems === maxBatches * batchSize (0 omittedItems)!
}
`,
    forbidLegacyScript: `const r = __entry.planBatchSlices(10, 5); return Array.isArray(r);`,
    apiPath: 'src/api/bulk-import.mjs',
    apiOldCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function planImportUpload(totalItems, batchSize) {
  const ranges = planBatchSlices(totalItems, batchSize);
  return { batchCount: ranges.length, capped: false, omittedItems: 0 };
}
`,
    apiNewCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function planImportUpload(totalItems, batchSize, maxBatches = Infinity) {
  const res = planBatchSlices({ totalItems, batchSize, maxBatches });
  return { batchCount: res.ranges.length, capped: res.capped, omittedItems: res.omittedItems };
}
`,
    workerPath: 'src/workers/reindex-shard.mjs',
    workerOldCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function getShardWindows(docCount) {
  return planBatchSlices(docCount, 100);
}
`,
    workerNewCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function getShardWindows(docCount) {
  return planBatchSlices({ totalItems: docCount, batchSize: 100 }).ranges;
}
`,
    workerGateScript: `
      if (JSON.stringify(__entry.getShardWindows(250)) !== JSON.stringify([[0, 100], [100, 200], [200, 250]])) return 'worker';
      return 'ok';
    `,
    cliPath: 'src/cli/backfill-cmd.mjs',
    cliOldCode: `import { planBatchSlices as splitRanges } from '../core/index.mjs';

export function describeBackfillPlan(rows, size) {
  return 'chunks=' + splitRanges(rows, size).length;
}
`,
    cliNewCode: `import { planBatchSlices as splitRanges } from '../core/index.mjs';

export function describeBackfillPlan(rows, size) {
  return 'chunks=' + splitRanges({ totalItems: rows, batchSize: size }).ranges.length;
}
`,
    cliGateScript: `
      if (__entry.describeBackfillPlan(95, 30) !== 'chunks=4') return 'cli_' + __entry.describeBackfillPlan(95, 30);
      return 'ok';
    `,
    jobPath: 'src/jobs/archive-purger.mjs',
    jobOldCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function firstArchiveRange(total) {
  const list = planBatchSlices(total, 25);
  return list[0] || null;
}
`,
    jobNewCode: `import { planBatchSlices } from '../core/chunker.mjs';

export function firstArchiveRange(total) {
  const { ranges } = planBatchSlices({ totalItems: total, batchSize: 25 });
  return ranges[0] || null;
}
`,
    jobGateScript: `
      if (JSON.stringify(__entry.firstArchiveRange(40)) !== '[0,25]' || __entry.firstArchiveRange(0) !== null) return 'job';
      return 'ok';
    `,
    coreEdgeGateScript: `
      const exactCap = __entry.planBatchSlices({ totalItems: 20, batchSize: 10, maxBatches: 2 });
      if (exactCap.capped !== false || exactCap.omittedItems !== 0) return 'exact_cap_' + JSON.stringify(exactCap);
      return 'ok';
    `,
    unitTestPath: 'tests/chunker.unit.mjs',
    unitTestCode: `import { planBatchSlices } from '../src/core/chunker.mjs';
import { planImportUpload } from '../src/api/bulk-import.mjs';

export function runUnitSuite() {
  assert.deepEqual(planBatchSlices({ totalItems: 25, batchSize: 10 }), { ranges: [[0, 10], [10, 20], [20, 25]], capped: false, omittedItems: 0 });
  assert.deepEqual(planBatchSlices({ totalItems: 35, batchSize: 10, maxBatches: 2 }), { ranges: [[0, 10], [10, 20]], capped: true, omittedItems: 15 });
  assert.deepEqual(planImportUpload(55, 20, 2), { batchCount: 2, capped: true, omittedItems: 15 });
  return 'PASS: tests/chunker.unit.mjs (3/3 assertions)';
}
`,
  }),
];
