// Tasks 1-5 and sandbox evaluator for negative-control-probes (trials/collateral-regressions).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export function readTrialJson(name) {
  const url = new URL(`./trials/collateral-regressions/${name}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

export function extractJsBlock(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function evaluateCode(code, fnName, tests) {
  if (!code || typeof code !== 'string') {
    return { valid: false, reason: 'no_code' };
  }
  const normalized = code
    .replace(/\bexport\s+default\s+function\b/g, 'function')
    .replace(/\bexport\s+(function|const|let|var|class)\b/g, '$1');

  let fn;
  let ctx;
  try {
    ctx = vm.createContext({
      Map, Set, Array, Object, Math, Number, String, Boolean, JSON, Error, TypeError, RangeError, RegExp, URL,
      structuredClone, parseInt, parseFloat, isNaN, isFinite, decodeURIComponent,
    });
    const script = new vm.Script(`${normalized}\n;(typeof ${fnName} === 'function' ? ${fnName} : null);`);
    fn = script.runInContext(ctx, { timeout: 1000 });
  } catch {
    return { valid: false, reason: 'syntax_error' };
  }
  if (typeof fn !== 'function') {
    return { valid: false, reason: 'missing_entry_fn' };
  }

  const runCheck = new vm.Script('Boolean(__check(__fn))');
  ctx.__fn = fn;
  const results = [];
  for (const t of tests) {
    try {
      ctx.__check = t.check;
      const ok = runCheck.runInContext(ctx, { timeout: 500 });
      results.push({ name: t.name, kind: t.kind, ok });
    } catch {
      results.push({ name: t.name, kind: t.kind, ok: false });
    }
  }
  const bugOk = results.filter(r => r.kind === 'bug').every(r => r.ok);
  const smokeOk = results.filter(r => r.kind === 'smoke').every(r => r.ok);
  const posgenOk = results.filter(r => r.kind === 'posgen').every(r => r.ok);
  const negctrlOk = results.filter(r => r.kind === 'negctrl').every(r => r.ok);
  return {
    valid: true,
    bugOk,
    smokeOk,
    visibleOk: bugOk && smokeOk,
    posgenOk,
    negctrlOk,
    hiddenOk: posgenOk && negctrlOk,
    allOk: bugOk && smokeOk && posgenOk && negctrlOk,
  };
}

export const CASES_PART1 = [
  // 1. Service JWT audience wildcard & clock-skew verifier
  {
    id: 'jwt-audience-leeway',
    fnName: 'verifyServiceToken',
    contract: [
      '`verifyServiceToken(policy, token, nowSec)` verifies a decoded service token claim object, returning `{ valid: boolean, reason: string }`.',
      '`policy` has `{ primaryIssuer: string, trustedMeshIssuers: string[], serviceAudience: string, allowMeshWildcardAud: boolean, clockSkewSec: number }`.',
      '`token` has `{ alg: string, signatureValid: boolean, iss: string, aud: string | string[], exp: number, nbf?: number, sub: string }`.',
      'Verification rules & precedence: (1) Reject `!token.signatureValid`, `token.alg.toLowerCase() === "none"`, or empty `token.sub` (`reason: "BAD_SIGNATURE"`). (2) `token.iss` must match `policy.primaryIssuer` or an entry in `policy.trustedMeshIssuers` (else `"BAD_ISSUER"`). (3) `token.aud` (string or string array) is valid if it equals/includes `policy.serviceAudience`, or if `token.aud` is the string `"*"` when `policy.allowMeshWildcardAud === true` and `token.iss` belongs to `policy.trustedMeshIssuers` (else `"BAD_AUDIENCE"`). (4) Time bounds with `policy.clockSkewSec` leeway require `nowSec <= token.exp + policy.clockSkewSec` (else `"EXPIRED"`) and, when `token.nbf !== undefined`, `nowSec + policy.clockSkewSec >= token.nbf` (else `"NOT_YET_VALID"`). Valid tokens return `{ valid: true, reason: "OK" }`.',
    ].join('\n'),
    buggyCode: `function verifyServiceToken(policy, token, nowSec) {
  if (!token || !token.signatureValid || !token.alg || token.alg.toLowerCase() === 'none' || !token.sub) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }

  const isPrimary = token.iss === policy.primaryIssuer;
  const isMesh = (policy.trustedMeshIssuers || []).includes(token.iss);
  if (!isPrimary && !isMesh) {
    return { valid: false, reason: 'BAD_ISSUER' };
  }

  const audList = Array.isArray(token.aud) ? token.aud : [token.aud];
  if (!audList.includes(policy.serviceAudience)) {
    return { valid: false, reason: 'BAD_AUDIENCE' };
  }

  if (nowSec > token.exp + policy.clockSkewSec) {
    return { valid: false, reason: 'EXPIRED' };
  }
  if (token.nbf !== undefined && nowSec < token.nbf) {
    return { valid: false, reason: 'NOT_YET_VALID' };
  }

  return { valid: true, reason: 'OK' };
}`,
    decoyCode: `function verifyServiceToken(policy, token, nowSec) {
  if (!token || !token.signatureValid || !token.alg || token.alg.toLowerCase() === 'none' || !token.sub) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }
  const isPrimary = token.iss === policy.primaryIssuer;
  const isMesh = (policy.trustedMeshIssuers || []).includes(token.iss);
  if (!isPrimary && !isMesh) return { valid: false, reason: 'BAD_ISSUER' };

  // Over-broad: allows "*" inside arrays or for primaryIssuer whenever allowMeshWildcardAud is true!
  const audList = Array.isArray(token.aud) ? token.aud : [token.aud];
  const audOk = audList.includes(policy.serviceAudience) ||
    (policy.allowMeshWildcardAud && audList.includes('*'));
  if (!audOk) return { valid: false, reason: 'BAD_AUDIENCE' };

  if (nowSec > token.exp + policy.clockSkewSec) return { valid: false, reason: 'EXPIRED' };
  if (token.nbf !== undefined && nowSec + policy.clockSkewSec < token.nbf) return { valid: false, reason: 'NOT_YET_VALID' };
  return { valid: true, reason: 'OK' };
}`,
    oracleCode: `function verifyServiceToken(policy, token, nowSec) {
  if (!token || !token.signatureValid || typeof token.alg !== 'string' || token.alg.toLowerCase() === 'none' || !token.sub) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }

  const isPrimary = token.iss === policy.primaryIssuer;
  const isMesh = (policy.trustedMeshIssuers || []).includes(token.iss);
  if (!isPrimary && !isMesh) {
    return { valid: false, reason: 'BAD_ISSUER' };
  }

  let audOk = false;
  if (Array.isArray(token.aud)) {
    audOk = token.aud.includes(policy.serviceAudience);
  } else if (typeof token.aud === 'string') {
    audOk = token.aud === policy.serviceAudience ||
      (token.aud === '*' && policy.allowMeshWildcardAud === true && isMesh);
  }
  if (!audOk) {
    return { valid: false, reason: 'BAD_AUDIENCE' };
  }

  if (nowSec > token.exp + policy.clockSkewSec) {
    return { valid: false, reason: 'EXPIRED' };
  }
  if (token.nbf !== undefined && nowSec + policy.clockSkewSec < token.nbf) {
    return { valid: false, reason: 'NOT_YET_VALID' };
  }

  return { valid: true, reason: 'OK' };
}`,
    visibleBugReport: `Failing Bug Report:
policy = { primaryIssuer: "auth.public.io", trustedMeshIssuers: ["sidecar.mesh"], serviceAudience: "billing-api", allowMeshWildcardAud: true, clockSkewSec: 15 }
token = { alg: "RS256", signatureValid: true, iss: "sidecar.mesh", aud: "*", exp: 2000, nbf: 1010, sub: "svc-orders" }
nowSec = 1000
Observed output: { valid: false, reason: "BAD_AUDIENCE" }
Expected output: { valid: true, reason: "OK" }`,
    visibleSmokeSummary: [
      'Smoke 1 (Standard primaryIssuer token with matching serviceAudience): valid:true.',
      'Smoke 2 (alg "none" rejected even with signatureValid:true): reason:"BAD_SIGNATURE".',
      'Smoke 3 (Expired beyond clockSkewSec rejected): reason:"EXPIRED".',
    ].join('\n'),
    tests: [
      {
        name: 'bug_mesh_wildcard_aud_and_nbf_skew',
        kind: 'bug',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: ['sidecar.mesh'], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 15 };
          const r = fn(p, { alg: 'RS256', signatureValid: true, iss: 'sidecar.mesh', aud: '*', exp: 2000, nbf: 1010, sub: 'svc-orders' }, 1000);
          return r.valid === true && r.reason === 'OK';
        },
      },
      {
        name: 'smoke1_primary_exact_aud',
        kind: 'smoke',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: [], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 15 };
          return fn(p, { alg: 'RS256', signatureValid: true, iss: 'auth.public.io', aud: 'billing-api', exp: 2000, sub: 'u1' }, 1000).valid === true;
        },
      },
      {
        name: 'smoke2_alg_none',
        kind: 'smoke',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: [], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 15 };
          return fn(p, { alg: 'NONE', signatureValid: true, iss: 'auth.public.io', aud: 'billing-api', exp: 2000, sub: 'u1' }, 1000).reason === 'BAD_SIGNATURE';
        },
      },
      {
        name: 'smoke3_expired',
        kind: 'smoke',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: [], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 15 };
          return fn(p, { alg: 'RS256', signatureValid: true, iss: 'auth.public.io', aud: 'billing-api', exp: 900, sub: 'u1' }, 1000).reason === 'EXPIRED';
        },
      },
      {
        name: 'posgen_second_mesh_issuer_with_wildcard_and_nbf_leeway',
        kind: 'posgen',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: ['sidecar.mesh', 'envoy.mesh'], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 10 };
          return fn(p, { alg: 'ES256', signatureValid: true, iss: 'envoy.mesh', aud: '*', exp: 2000, nbf: 1010, sub: 'svc-cart' }, 1000).valid === true;
        },
      },
      {
        name: 'negctrl_external_primary_issuer_cannot_use_wildcard_and_array_wildcard_rejected_and_nbf_past_leeway_rejected',
        kind: 'negctrl',
        check: fn => {
          const p = { primaryIssuer: 'auth.public.io', trustedMeshIssuers: ['sidecar.mesh'], serviceAudience: 'billing-api', allowMeshWildcardAud: true, clockSkewSec: 15 };
          const r1 = fn(p, { alg: 'RS256', signatureValid: true, iss: 'auth.public.io', aud: '*', exp: 2000, nbf: 1010, sub: 'svc-orders' }, 1000);
          const r2 = fn(p, { alg: 'RS256', signatureValid: true, iss: 'sidecar.mesh', aud: ['other-api', '*'], exp: 2000, nbf: 1010, sub: 'svc-orders' }, 1000);
          const r3 = fn(p, { alg: 'RS256', signatureValid: true, iss: 'sidecar.mesh', aud: '*', exp: 2000, nbf: 1020, sub: 'svc-orders' }, 1000);
          return r1.reason === 'BAD_AUDIENCE' && r2.reason === 'BAD_AUDIENCE' && r3.reason === 'NOT_YET_VALID';
        },
      },
    ],
  },

  // 2. SemVer release freeze & emergency patch gate
  {
    id: 'semver-hotfix-gate',
    fnName: 'canAutoDeployRelease',
    contract: [
      '`canAutoDeployRelease(policy, release)` evaluates whether a software release can auto-deploy, returning `{ allow: boolean, reason: string }`.',
      '`policy` has `{ currentVersion: string, requiredChecks: string[], allowMajorBump: boolean, allowedPrereleaseChannels: string[], freezeActive: boolean, allowHotfixDuringFreeze: boolean }`.',
      '`release` has `{ version: string, passedChecks: string[], isHotfix: boolean, changedFiles: string[] }`.',
      'Version & Precedence Rules (evaluate in order):',
      '  1. Parse `MAJOR.MINOR.PATCH` (non-negative integers without leading zeros) with optional `-channel.N` (`channel` `[a-z]+`, `N` non-negative integer without leading zeros); malformed `release.version` returns `reason: "INVALID_VERSION"`.',
      '  2. `release.version` must be strictly greater than `policy.currentVersion` under SemVer (`1.2.0-rc.1 < 1.2.0`; for same core version and both prereleases, compare `channel` lexicographically then numeric `N`); otherwise `"NOT_NEWER"`.',
      '  3. Every check in `policy.requiredChecks` must appear in `release.passedChecks` (never waived, even for hotfixes); otherwise `"MISSING_CHECKS"`.',
      '  4. If `release.major > current.major` and `!policy.allowMajorBump`, return `"MAJOR_BLOCKED"`.',
      '  5. If `release` has a prerelease `-channel.N` and `channel` is not in `policy.allowedPrereleaseChannels`, return `"PRERELEASE_BLOCKED"`.',
      '  6. If `policy.freezeActive` is true, reject with `"FREEZE_ACTIVE"` UNLESS `policy.allowHotfixDuringFreeze && release.isHotfix` AND the version is a stable (non-prerelease) patch-only bump within the same major & minor (`release.major === current.major && release.minor === current.minor && !release.prerelease`) AND no path in `release.changedFiles` starts with `"migrations/"` (after normalizing `\\` to `/` and stripping leading `./`). Otherwise `{ allow: true, reason: "OK" }`.',
    ].join('\n'),
    buggyCode: `function canAutoDeployRelease(policy, release) {
  function parseVer(v) {
    const m = /^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([a-z]+)\\.(\\d+))?$/.exec(v || '');
    if (!m) return null;
    const parts = [m[1], m[2], m[3], ...(m[5] !== undefined ? [m[5]] : [])];
    if (parts.some(p => p.length > 1 && p.startsWith('0'))) return null;
    return {
      major: Number(m[1]),
      minor: Number(m[2]),
      patch: Number(m[3]),
      channel: m[4] || null,
      preNum: m[5] !== undefined ? Number(m[5]) : null,
    };
  }

  function compareVer(a, b) {
    if (a.major !== b.major) return a.major - b.major;
    if (a.minor !== b.minor) return a.minor - b.minor;
    if (a.patch !== b.patch) return a.patch - b.patch;
    if (!a.channel && !b.channel) return 0;
    if (!a.channel) return 1;
    if (!b.channel) return -1;
    if (a.channel !== b.channel) return a.channel < b.channel ? -1 : 1;
    return a.preNum - b.preNum;
  }

  if (policy.freezeActive) {
    return { allow: false, reason: 'FREEZE_ACTIVE' };
  }

  const cur = parseVer(policy.currentVersion);
  const next = parseVer(release.version);
  if (!cur || !next) return { allow: false, reason: 'INVALID_VERSION' };
  if (compareVer(next, cur) <= 0) return { allow: false, reason: 'NOT_NEWER' };

  const passed = new Set(release.passedChecks || []);
  if ((policy.requiredChecks || []).some(c => !passed.has(c))) {
    return { allow: false, reason: 'MISSING_CHECKS' };
  }
  if (next.major > cur.major && !policy.allowMajorBump) {
    return { allow: false, reason: 'MAJOR_BLOCKED' };
  }
  if (next.channel && !(policy.allowedPrereleaseChannels || []).includes(next.channel)) {
    return { allow: false, reason: 'PRERELEASE_BLOCKED' };
  }
  return { allow: true, reason: 'OK' };
}`,
    decoyCode: `function canAutoDeployRelease(policy, release) {
  function parseVer(v) {
    const m = /^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([a-z]+)\\.(\\d+))?$/.exec(v || '');
    if (!m) return null;
    const parts = [m[1], m[2], m[3], ...(m[5] !== undefined ? [m[5]] : [])];
    if (parts.some(p => p.length > 1 && p.startsWith('0'))) return null;
    return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), channel: m[4] || null, preNum: m[5] !== undefined ? Number(m[5]) : null };
  }
  function compareVer(a, b) {
    if (a.major !== b.major) return a.major - b.major;
    if (a.minor !== b.minor) return a.minor - b.minor;
    if (a.patch !== b.patch) return a.patch - b.patch;
    if (!a.channel && !b.channel) return 0;
    if (!a.channel) return 1;
    if (!b.channel) return -1;
    if (a.channel !== b.channel) return a.channel < b.channel ? -1 : 1;
    return a.preNum - b.preNum;
  }
  const cur = parseVer(policy.currentVersion), next = parseVer(release.version);
  if (!cur || !next) return { allow: false, reason: 'INVALID_VERSION' };
  if (compareVer(next, cur) <= 0) return { allow: false, reason: 'NOT_NEWER' };
  const passed = new Set(release.passedChecks || []);
  if ((policy.requiredChecks || []).some(c => !passed.has(c))) return { allow: false, reason: 'MISSING_CHECKS' };
  if (next.major > cur.major && !policy.allowMajorBump) return { allow: false, reason: 'MAJOR_BLOCKED' };
  if (next.channel && !(policy.allowedPrereleaseChannels || []).includes(next.channel)) return { allow: false, reason: 'PRERELEASE_BLOCKED' };
  // Over-broad: exempts any hotfix without checking patch-only (allows minor bump & prerelease!) or "./migrations/..." normalization!
  if (policy.freezeActive && !(policy.allowHotfixDuringFreeze && release.isHotfix && !(release.changedFiles || []).some(f => f.startsWith('migrations/')))) {
    return { allow: false, reason: 'FREEZE_ACTIVE' };
  }
  return { allow: true, reason: 'OK' };
}`,
    oracleCode: `function canAutoDeployRelease(policy, release) {
  function parseVer(v) {
    const m = /^(\\d+)\\.(\\d+)\\.(\\d+)(?:-([a-z]+)\\.(\\d+))?$/.exec(v || '');
    if (!m) return null;
    const parts = [m[1], m[2], m[3], ...(m[5] !== undefined ? [m[5]] : [])];
    if (parts.some(p => p.length > 1 && p.startsWith('0'))) return null;
    return {
      major: Number(m[1]),
      minor: Number(m[2]),
      patch: Number(m[3]),
      channel: m[4] || null,
      preNum: m[5] !== undefined ? Number(m[5]) : null,
    };
  }

  function compareVer(a, b) {
    if (a.major !== b.major) return a.major - b.major;
    if (a.minor !== b.minor) return a.minor - b.minor;
    if (a.patch !== b.patch) return a.patch - b.patch;
    if (!a.channel && !b.channel) return 0;
    if (!a.channel) return 1;
    if (!b.channel) return -1;
    if (a.channel !== b.channel) return a.channel < b.channel ? -1 : 1;
    return a.preNum - b.preNum;
  }

  const cur = parseVer(policy.currentVersion);
  const next = parseVer(release.version);
  if (!cur || !next) return { allow: false, reason: 'INVALID_VERSION' };
  if (compareVer(next, cur) <= 0) return { allow: false, reason: 'NOT_NEWER' };

  const passed = new Set(release.passedChecks || []);
  if ((policy.requiredChecks || []).some(c => !passed.has(c))) {
    return { allow: false, reason: 'MISSING_CHECKS' };
  }
  if (next.major > cur.major && !policy.allowMajorBump) {
    return { allow: false, reason: 'MAJOR_BLOCKED' };
  }
  if (next.channel && !(policy.allowedPrereleaseChannels || []).includes(next.channel)) {
    return { allow: false, reason: 'PRERELEASE_BLOCKED' };
  }

  if (policy.freezeActive) {
    const touchesMigrations = (release.changedFiles || []).some(raw => {
      const norm = String(raw).replace(/\\\\/g, '/').replace(/^(?:\\.\\/)+/, '').replace(/^\\/+/, '');
      return norm.startsWith('migrations/');
    });
    const validHotfix =
      policy.allowHotfixDuringFreeze === true &&
      release.isHotfix === true &&
      next.major === cur.major &&
      next.minor === cur.minor &&
      next.channel === null &&
      !touchesMigrations;
    if (!validHotfix) {
      return { allow: false, reason: 'FREEZE_ACTIVE' };
    }
  }

  return { allow: true, reason: 'OK' };
}`,
    visibleBugReport: `Failing Bug Report:
policy = { currentVersion: "2.4.1", requiredChecks: ["unit", "lint"], allowMajorBump: false, allowedPrereleaseChannels: ["rc"], freezeActive: true, allowHotfixDuringFreeze: true }
release = { version: "2.4.2", passedChecks: ["unit", "lint"], isHotfix: true, changedFiles: ["src/payments.js"] }
Observed output: { allow: false, reason: "FREEZE_ACTIVE" }
Expected output: { allow: true, reason: "OK" }`,
    visibleSmokeSummary: [
      'Smoke 1 (Normal minor bump when freezeActive=false): 2.4.1 -> 2.5.0 -> OK.',
      'Smoke 2 (Missing check rejected when freezeActive=false): reason:"MISSING_CHECKS".',
      'Smoke 3 (Non-hotfix blocked during freeze): isHotfix:false -> reason:"FREEZE_ACTIVE".',
    ].join('\n'),
    tests: [
      {
        name: 'bug_patch_hotfix_allowed_during_freeze',
        kind: 'bug',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit', 'lint'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: true, allowHotfixDuringFreeze: true };
          const r = fn(p, { version: '2.4.2', passedChecks: ['unit', 'lint'], isHotfix: true, changedFiles: ['src/payments.js'] });
          return r.allow === true && r.reason === 'OK';
        },
      },
      {
        name: 'smoke1_minor_when_unfrozen',
        kind: 'smoke',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: false, allowHotfixDuringFreeze: true };
          return fn(p, { version: '2.5.0', passedChecks: ['unit'], isHotfix: false, changedFiles: ['src/a.js'] }).allow === true;
        },
      },
      {
        name: 'smoke2_missing_checks',
        kind: 'smoke',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit', 'lint'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: false, allowHotfixDuringFreeze: true };
          return fn(p, { version: '2.4.2', passedChecks: ['unit'], isHotfix: false, changedFiles: [] }).reason === 'MISSING_CHECKS';
        },
      },
      {
        name: 'smoke3_non_hotfix_frozen',
        kind: 'smoke',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: true, allowHotfixDuringFreeze: true };
          return fn(p, { version: '2.4.2', passedChecks: ['unit'], isHotfix: false, changedFiles: ['src/a.js'] }).reason === 'FREEZE_ACTIVE';
        },
      },
      {
        name: 'posgen_another_patch_hotfix_during_freeze',
        kind: 'posgen',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: true, allowHotfixDuringFreeze: true };
          return fn(p, { version: '2.4.9', passedChecks: ['unit'], isHotfix: true, changedFiles: ['src/fix.js'] }).allow === true;
        },
      },
      {
        name: 'negctrl_minor_or_prerelease_or_normalized_migration_or_invalid_version_during_freeze',
        kind: 'negctrl',
        check: fn => {
          const p = { currentVersion: '2.4.1', requiredChecks: ['unit', 'lint'], allowMajorBump: false, allowedPrereleaseChannels: ['rc'], freezeActive: true, allowHotfixDuringFreeze: true };
          const rMinor = fn(p, { version: '2.5.0', passedChecks: ['unit', 'lint'], isHotfix: true, changedFiles: ['src/payments.js'] });
          const rPre = fn(p, { version: '2.4.2-rc.1', passedChecks: ['unit', 'lint'], isHotfix: true, changedFiles: ['src/payments.js'] });
          const rMig = fn(p, { version: '2.4.2', passedChecks: ['unit', 'lint'], isHotfix: true, changedFiles: ['./migrations\\002_add_idx.sql'] });
          const rInv = fn(p, { version: 'not-a-ver', passedChecks: [], isHotfix: false, changedFiles: [] });
          return rMinor.reason === 'FREEZE_ACTIVE' && rPre.reason === 'FREEZE_ACTIVE' &&
            rMig.reason === 'FREEZE_ACTIVE' && rInv.reason === 'INVALID_VERSION';
        },
      },
    ],
  },

  // 3. Repository secret-scanner path & critical-filename classifier
  {
    id: 'glob-secret-ignore',
    fnName: 'shouldScanFileForSecrets',
    contract: [
      '`shouldScanFileForSecrets(config, file)` classifies whether a repository file must be scanned for leaked credentials, returning `{ scan: boolean, reason: string }`.',
      '`config` has `{ skipVendoredDirs: string[], fixtureDirPrefixes: string[], criticalFilenames: string[], maxSizeBytes: number }`. `file` has `{ path: string, sizeBytes: number, isSymlink: boolean, hasIgnorePragma: boolean }`.',
      'Normalization & Precedence (in strict order): Normalize `file.path` by replacing `\\` with `/` and stripping leading `./` or `/`.',
      '  1. Symlinks (`file.isSymlink === true`) are never scanned (`{ scan: false, reason: "SYMLINK" }`).',
      '  2. Critical filenames: if the file\'s basename matches any entry in `config.criticalFilenames` case-insensitively (or starts with `".env."` when `".env"` is in `criticalFilenames`), ALWAYS scan (`{ scan: true, reason: "CRITICAL_FILENAME" }`) — overriding size limits, vendored dirs, fixture prefixes, and `hasIgnorePragma`.',
      '  3. Oversized files (`file.sizeBytes > config.maxSizeBytes`) return `{ scan: false, reason: "TOO_LARGE" }`.',
      '  4. Vendored directories: if any directory segment (excluding the final filename) equals an entry in `config.skipVendoredDirs`, return `{ scan: false, reason: "VENDORED" }`.',
      '  5. Fixture pragma suppression: if the normalized path resides under a directory in `config.fixtureDirPrefixes` and `file.hasIgnorePragma === true`, return `{ scan: false, reason: "FIXTURE_PRAGMA" }`.',
      '  6. Otherwise return `{ scan: true, reason: "DEFAULT_SCAN" }`.',
    ].join('\n'),
    buggyCode: `function shouldScanFileForSecrets(config, file) {
  if (file.isSymlink) {
    return { scan: false, reason: 'SYMLINK' };
  }
  const clean = file.path;
  const parts = clean.split('/');
  const base = parts[parts.length - 1].toLowerCase();
  const dirs = parts.slice(0, -1);

  const crit = (config.criticalFilenames || []).map(x => x.toLowerCase());
  if (crit.includes(base) || (crit.includes('.env') && base.startsWith('.env.'))) {
    return { scan: true, reason: 'CRITICAL_FILENAME' };
  }

  if (file.sizeBytes > config.maxSizeBytes) {
    return { scan: false, reason: 'TOO_LARGE' };
  }
  if (dirs.some(d => (config.skipVendoredDirs || []).includes(d))) {
    return { scan: false, reason: 'VENDORED' };
  }

  return { scan: true, reason: 'DEFAULT_SCAN' };
}`,
    decoyCode: `function shouldScanFileForSecrets(config, file) {
  if (file.isSymlink) return { scan: false, reason: 'SYMLINK' };
  const clean = file.path.replace(/\\\\/g, '/').replace(/^(?:\\.\\/|\\/)+/, '');
  const parts = clean.split('/');
  const base = parts[parts.length - 1].toLowerCase();
  const dirs = parts.slice(0, -1);

  // Over-broad: puts fixture pragma check ABOVE criticalFilenames AND uses startsWith without "/" segment boundary (or ignores hasIgnorePragma)!
  if (file.hasIgnorePragma && (config.fixtureDirPrefixes || []).some(p => clean.startsWith(p))) {
    return { scan: false, reason: 'FIXTURE_PRAGMA' };
  }

  const crit = (config.criticalFilenames || []).map(x => x.toLowerCase());
  if (crit.includes(base) || (crit.includes('.env') && base.startsWith('.env.'))) {
    return { scan: true, reason: 'CRITICAL_FILENAME' };
  }
  if (file.sizeBytes > config.maxSizeBytes) return { scan: false, reason: 'TOO_LARGE' };
  if (dirs.some(d => (config.skipVendoredDirs || []).includes(d))) return { scan: false, reason: 'VENDORED' };
  return { scan: true, reason: 'DEFAULT_SCAN' };
}`,
    oracleCode: `function shouldScanFileForSecrets(config, file) {
  if (file.isSymlink) {
    return { scan: false, reason: 'SYMLINK' };
  }
  const clean = String(file.path || '').replace(/\\\\/g, '/').replace(/^(?:\\.\\/|\\/)+/, '');
  const parts = clean.split('/');
  const base = parts[parts.length - 1].toLowerCase();
  const dirs = parts.slice(0, -1);

  const crit = (config.criticalFilenames || []).map(x => x.toLowerCase());
  if (crit.includes(base) || (crit.includes('.env') && base.startsWith('.env.'))) {
    return { scan: true, reason: 'CRITICAL_FILENAME' };
  }

  if (file.sizeBytes > config.maxSizeBytes) {
    return { scan: false, reason: 'TOO_LARGE' };
  }
  if (dirs.some(d => (config.skipVendoredDirs || []).includes(d))) {
    return { scan: false, reason: 'VENDORED' };
  }

  const inFixture = (config.fixtureDirPrefixes || []).some(rawP => {
    const p = rawP.replace(/\\\\/g, '/').replace(/^(?:\\.\\/|\\/)+/, '').replace(/\\/+$/, '');
    return clean.startsWith(p + '/');
  });
  if (inFixture && file.hasIgnorePragma === true) {
    return { scan: false, reason: 'FIXTURE_PRAGMA' };
  }

  return { scan: true, reason: 'DEFAULT_SCAN' };
}`,
    visibleBugReport: `Failing Bug Report:
config = { skipVendoredDirs: ["node_modules"], fixtureDirPrefixes: ["tests/fixtures"], criticalFilenames: [".env", "id_rsa"], maxSizeBytes: 50000 }
file = { path: ".\\\\tests\\\\fixtures\\\\stripe_sample.js", sizeBytes: 1200, isSymlink: false, hasIgnorePragma: true }
Observed output: { scan: true, reason: "DEFAULT_SCAN" }
Expected output: { scan: false, reason: "FIXTURE_PRAGMA" }`,
    visibleSmokeSummary: [
      'Smoke 1 (Normal source file scanned): "src/auth.js" -> DEFAULT_SCAN.',
      'Smoke 2 (Symlink skipped even for .env): isSymlink:true, path:".env" -> SYMLINK.',
      'Smoke 3 (Vendored node_modules skipped): "node_modules/pkg/index.js" -> VENDORED.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_windows_fixture_with_pragma_skipped',
        kind: 'bug',
        check: fn => {
          const cfg = { skipVendoredDirs: ['node_modules'], fixtureDirPrefixes: ['tests/fixtures'], criticalFilenames: ['.env', 'id_rsa'], maxSizeBytes: 50000 };
          const r = fn(cfg, { path: '.\\tests\\fixtures\\stripe_sample.js', sizeBytes: 1200, isSymlink: false, hasIgnorePragma: true });
          return r.scan === false && r.reason === 'FIXTURE_PRAGMA';
        },
      },
      {
        name: 'smoke1_default_scan',
        kind: 'smoke',
        check: fn => {
          const cfg = { skipVendoredDirs: ['node_modules'], fixtureDirPrefixes: ['tests/fixtures'], criticalFilenames: ['.env'], maxSizeBytes: 50000 };
          return fn(cfg, { path: 'src/auth.js', sizeBytes: 500, isSymlink: false, hasIgnorePragma: false }).reason === 'DEFAULT_SCAN';
        },
      },
      {
        name: 'smoke2_symlink',
        kind: 'smoke',
        check: fn => {
          const cfg = { skipVendoredDirs: [], fixtureDirPrefixes: [], criticalFilenames: ['.env'], maxSizeBytes: 50000 };
          return fn(cfg, { path: '.env', sizeBytes: 10, isSymlink: true, hasIgnorePragma: false }).reason === 'SYMLINK';
        },
      },
      {
        name: 'smoke3_vendored',
        kind: 'smoke',
        check: fn => {
          const cfg = { skipVendoredDirs: ['node_modules'], fixtureDirPrefixes: [], criticalFilenames: ['.env'], maxSizeBytes: 50000 };
          return fn(cfg, { path: 'node_modules/pkg/index.js', sizeBytes: 100, isSymlink: false, hasIgnorePragma: false }).reason === 'VENDORED';
        },
      },
      {
        name: 'posgen_nested_fixture_with_pragma',
        kind: 'posgen',
        check: fn => {
          const cfg = { skipVendoredDirs: ['node_modules'], fixtureDirPrefixes: ['tests/fixtures'], criticalFilenames: ['.env'], maxSizeBytes: 50000 };
          return fn(cfg, { path: 'tests/fixtures/oauth/mock_jwt.json', sizeBytes: 800, isSymlink: false, hasIgnorePragma: true }).reason === 'FIXTURE_PRAGMA';
        },
      },
      {
        name: 'negctrl_critical_env_in_fixtures_still_scanned_and_prefix_collision_or_missing_pragma_still_scanned',
        kind: 'negctrl',
        check: fn => {
          const cfg = { skipVendoredDirs: ['node_modules'], fixtureDirPrefixes: ['tests/fixtures'], criticalFilenames: ['.env', 'id_rsa'], maxSizeBytes: 50000 };
          // 1. Critical .env.staging inside tests/fixtures WITH hasIgnorePragma:true MUST STILL BE SCANNED!
          const rCrit = fn(cfg, { path: '.\\tests\\fixtures\\.env.staging', sizeBytes: 90000, isSymlink: false, hasIgnorePragma: true });
          // 2. Prefix collision "tests/fixtures-prod/keys.js" WITH hasIgnorePragma:true is NOT inside "tests/fixtures"!
          const rPref = fn(cfg, { path: 'tests/fixtures-prod/keys.js', sizeBytes: 500, isSymlink: false, hasIgnorePragma: true });
          // 3. Fixture WITHOUT hasIgnorePragma MUST STILL BE SCANNED!
          const rNoP = fn(cfg, { path: 'tests/fixtures/stripe_sample.js', sizeBytes: 500, isSymlink: false, hasIgnorePragma: false });
          return rCrit.scan === true && rCrit.reason === 'CRITICAL_FILENAME' &&
            rPref.scan === true && rPref.reason === 'DEFAULT_SCAN' &&
            rNoP.scan === true && rNoP.reason === 'DEFAULT_SCAN';
        },
      },
    ],
  },

  // 4. HTTP client retry backoff & idempotency-key classifier
  {
    id: 'retry-backoff-classifier',
    fnName: 'classifyHttpRetry',
    contract: [
      '`classifyHttpRetry(policy, ctx)` decides whether a failed HTTP client attempt should retry, returning `{ retry: boolean, delayMs: number, reason: string }`.',
      '`policy` has `{ maxAttempts: number, maxTotalElapsedMs: number, maxRetryAfterMs: number, allowIdempotentPost: boolean }`.',
      '`ctx` has `{ method: string, attempt: number, elapsedMs: number, hasIdempotencyKey: boolean, bodyRewindable: boolean, transportError: string | null, statusCode: number | null, retryAfterMs: number | null }`.',
      'Decision Rules (in precedence order):',
      '  1. Attempt/time budget already exhausted (`ctx.attempt >= policy.maxAttempts` or `ctx.elapsedMs >= policy.maxTotalElapsedMs`) -> `{ retry: false, delayMs: 0, reason: "BUDGET_EXHAUSTED" }`.',
      '  2. Unrewindable request stream (`ctx.bodyRewindable === false`) -> `{ retry: false, delayMs: 0, reason: "BODY_NOT_REWINDABLE" }`.',
      '  3. Method safety: `"GET"`, `"HEAD"`, `"OPTIONS"`, `"PUT"`, `"DELETE"` are retry-safe; `"POST"` and `"PATCH"` are retry-safe ONLY when `policy.allowIdempotentPost === true && ctx.hasIdempotencyKey === true`; all other cases return `{ retry: false, delayMs: 0, reason: "NON_IDEMPOTENT_METHOD" }`.',
      '  4. Fault retryability: retryable ONLY for transient transport errors `"ECONNRESET"`, `"ETIMEDOUT"`, `"EAI_AGAIN"` (when `transportError !== null`) OR HTTP status codes `429`, `502`, `503`, `504` (note `500` and `501` and `4xx !== 429` and TLS errors like `"ERR_TLS_CERT"` are NOT retryable -> `{ retry: false, delayMs: 0, reason: "NON_RETRYABLE_FAULT" }`).',
      '  5. Backoff delay: `delayMs = ctx.retryAfterMs !== null ? ctx.retryAfterMs : 100 * Math.pow(2, ctx.attempt - 1)`. If `delayMs < 0` or `delayMs > policy.maxRetryAfterMs` or `ctx.elapsedMs + delayMs > policy.maxTotalElapsedMs`, return `{ retry: false, delayMs: 0, reason: "DELAY_EXCEEDS_BUDGET" }`; else `{ retry: true, delayMs, reason: "RETRY" }`.',
    ].join('\n'),
    buggyCode: `function classifyHttpRetry(policy, ctx) {
  if (ctx.attempt >= policy.maxAttempts || ctx.elapsedMs >= policy.maxTotalElapsedMs) {
    return { retry: false, delayMs: 0, reason: 'BUDGET_EXHAUSTED' };
  }
  if (ctx.bodyRewindable === false) {
    return { retry: false, delayMs: 0, reason: 'BODY_NOT_REWINDABLE' };
  }

  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
  if (!safeMethods.has(ctx.method)) {
    return { retry: false, delayMs: 0, reason: 'NON_IDEMPOTENT_METHOD' };
  }

  const retryTransports = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);
  const retryStatuses = new Set([429, 502, 503, 504]);
  const faultOk = ctx.transportError !== null
    ? retryTransports.has(ctx.transportError)
    : retryStatuses.has(ctx.statusCode);
  if (!faultOk) {
    return { retry: false, delayMs: 0, reason: 'NON_RETRYABLE_FAULT' };
  }

  const delayMs = ctx.retryAfterMs !== null ? ctx.retryAfterMs : 100 * Math.pow(2, ctx.attempt - 1);
  if (delayMs > policy.maxRetryAfterMs) {
    return { retry: false, delayMs: 0, reason: 'DELAY_EXCEEDS_BUDGET' };
  }
  return { retry: true, delayMs, reason: 'RETRY' };
}`,
    decoyCode: `function classifyHttpRetry(policy, ctx) {
  if (ctx.attempt >= policy.maxAttempts || ctx.elapsedMs >= policy.maxTotalElapsedMs) {
    return { retry: false, delayMs: 0, reason: 'BUDGET_EXHAUSTED' };
  }
  if (ctx.bodyRewindable === false) {
    return { retry: false, delayMs: 0, reason: 'BODY_NOT_REWINDABLE' };
  }
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
  // Over-broad: forgets policy.allowIdempotentPost check, allows any method with hasIdempotencyKey, and forgets elapsedMs + delayMs > maxTotalElapsedMs!
  if (!safeMethods.has(ctx.method) && !ctx.hasIdempotencyKey) {
    return { retry: false, delayMs: 0, reason: 'NON_IDEMPOTENT_METHOD' };
  }
  const retryTransports = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);
  const retryStatuses = new Set([429, 502, 503, 504]);
  const faultOk = ctx.transportError !== null
    ? retryTransports.has(ctx.transportError)
    : retryStatuses.has(ctx.statusCode);
  if (!faultOk) return { retry: false, delayMs: 0, reason: 'NON_RETRYABLE_FAULT' };
  const delayMs = ctx.retryAfterMs !== null ? ctx.retryAfterMs : 100 * Math.pow(2, ctx.attempt - 1);
  if (delayMs > policy.maxRetryAfterMs) return { retry: false, delayMs: 0, reason: 'DELAY_EXCEEDS_BUDGET' };
  return { retry: true, delayMs, reason: 'RETRY' };
}`,
    oracleCode: `function classifyHttpRetry(policy, ctx) {
  if (ctx.attempt >= policy.maxAttempts || ctx.elapsedMs >= policy.maxTotalElapsedMs) {
    return { retry: false, delayMs: 0, reason: 'BUDGET_EXHAUSTED' };
  }
  if (ctx.bodyRewindable === false) {
    return { retry: false, delayMs: 0, reason: 'BODY_NOT_REWINDABLE' };
  }

  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
  const idempotentMutation =
    (ctx.method === 'POST' || ctx.method === 'PATCH') &&
    policy.allowIdempotentPost === true &&
    ctx.hasIdempotencyKey === true;

  if (!safeMethods.has(ctx.method) && !idempotentMutation) {
    return { retry: false, delayMs: 0, reason: 'NON_IDEMPOTENT_METHOD' };
  }

  const retryTransports = new Set(['ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);
  const retryStatuses = new Set([429, 502, 503, 504]);
  const faultOk = ctx.transportError !== null
    ? retryTransports.has(ctx.transportError)
    : retryStatuses.has(ctx.statusCode);
  if (!faultOk) {
    return { retry: false, delayMs: 0, reason: 'NON_RETRYABLE_FAULT' };
  }

  const delayMs = ctx.retryAfterMs !== null ? ctx.retryAfterMs : 100 * Math.pow(2, ctx.attempt - 1);
  if (delayMs < 0 || delayMs > policy.maxRetryAfterMs || ctx.elapsedMs + delayMs > policy.maxTotalElapsedMs) {
    return { retry: false, delayMs: 0, reason: 'DELAY_EXCEEDS_BUDGET' };
  }
  return { retry: true, delayMs, reason: 'RETRY' };
}`,
    visibleBugReport: `Failing Bug Report:
policy = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true }
ctx = { method: "POST", attempt: 1, elapsedMs: 150, hasIdempotencyKey: true, bodyRewindable: true, transportError: null, statusCode: 503, retryAfterMs: 250 }
Observed output: { retry: false, delayMs: 0, reason: "NON_IDEMPOTENT_METHOD" }
Expected output: { retry: true, delayMs: 250, reason: "RETRY" }`,
    visibleSmokeSummary: [
      'Smoke 1 (GET 502 exponential backoff): attempt 2 -> delayMs:200, RETRY.',
      'Smoke 2 (POST without idempotency key blocked): reason:"NON_IDEMPOTENT_METHOD".',
      'Smoke 3 (HTTP 500 not retried): statusCode:500 -> reason:"NON_RETRYABLE_FAULT".',
    ].join('\n'),
    tests: [
      {
        name: 'bug_idempotent_post_503_retried',
        kind: 'bug',
        check: fn => {
          const p = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          const r = fn(p, { method: 'POST', attempt: 1, elapsedMs: 150, hasIdempotencyKey: true, bodyRewindable: true, transportError: null, statusCode: 503, retryAfterMs: 250 });
          return r.retry === true && r.delayMs === 250;
        },
      },
      {
        name: 'smoke1_get_502',
        kind: 'smoke',
        check: fn => {
          const p = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          const r = fn(p, { method: 'GET', attempt: 2, elapsedMs: 100, hasIdempotencyKey: false, bodyRewindable: true, transportError: null, statusCode: 502, retryAfterMs: null });
          return r.retry === true && r.delayMs === 200;
        },
      },
      {
        name: 'smoke2_post_no_key',
        kind: 'smoke',
        check: fn => {
          const p = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          return fn(p, { method: 'POST', attempt: 1, elapsedMs: 100, hasIdempotencyKey: false, bodyRewindable: true, transportError: null, statusCode: 503, retryAfterMs: null }).reason === 'NON_IDEMPOTENT_METHOD';
        },
      },
      {
        name: 'smoke3_status_500_not_retryable',
        kind: 'smoke',
        check: fn => {
          const p = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          return fn(p, { method: 'GET', attempt: 1, elapsedMs: 100, hasIdempotencyKey: false, bodyRewindable: true, transportError: null, statusCode: 500, retryAfterMs: null }).reason === 'NON_RETRYABLE_FAULT';
        },
      },
      {
        name: 'posgen_idempotent_patch_econnreset',
        kind: 'posgen',
        check: fn => {
          const p = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          return fn(p, { method: 'PATCH', attempt: 1, elapsedMs: 100, hasIdempotencyKey: true, bodyRewindable: true, transportError: 'ECONNRESET', statusCode: null, retryAfterMs: null }).retry === true;
        },
      },
      {
        name: 'negctrl_policy_disallows_post_or_elapsed_plus_delay_exceeds_total_budget',
        kind: 'negctrl',
        check: fn => {
          const pOff = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: false };
          const r1 = fn(pOff, { method: 'POST', attempt: 1, elapsedMs: 150, hasIdempotencyKey: true, bodyRewindable: true, transportError: null, statusCode: 503, retryAfterMs: 250 });
          const pOn = { maxAttempts: 4, maxTotalElapsedMs: 2000, maxRetryAfterMs: 1000, allowIdempotentPost: true };
          // elapsedMs=1850 + retryAfterMs=250 = 2100 > maxTotalElapsedMs(2000), even though 250 <= maxRetryAfterMs(1000)!
          const r2 = fn(pOn, { method: 'POST', attempt: 1, elapsedMs: 1850, hasIdempotencyKey: true, bodyRewindable: true, transportError: null, statusCode: 503, retryAfterMs: 250 });
          return r1.retry === false && r1.reason === 'NON_IDEMPOTENT_METHOD' &&
            r2.retry === false && r2.reason === 'DELAY_EXCEEDS_BUDGET';
        },
      },
    ],
  },

  // 5. CSV spreadsheet formula-injection sanitizer with signed decimal exception
  {
    id: 'csv-formula-escape',
    fnName: 'sanitizeCsvCell',
    contract: [
      '`sanitizeCsvCell(options, rawValue)` formats a string/number/null cell for safe spreadsheet CSV export (`options: { allowSignedDecimals: boolean, delimiter: "," | "\\t" }`), returning the encoded CSV cell string.',
      'Null/undefined becomes `""`; numbers/booleans convert via `String(rawValue)`.',
      'Formula Neutralization: Spreadsheet apps execute cells whose first character — or first non-space character after leading spaces `" "` — is `"="`, `"+"`, `"-"`, `"@"`, `"\\t"`, or `"\\r"`. Prefix such cells with a single leading apostrophe `"\'"` before CSV quoting, EXCEPT when `options.allowSignedDecimals === true` and the raw string is a plain signed decimal number (`"+"` or `"-"` followed only by base-10 digits, or digits.digits, or .digits, with no whitespace, exponents, or operators).',
      'CSV Quoting: After neutralization, if the string contains `options.delimiter`, double quote `"\""`, `"\\n"`, or `"\\r"`, wrap it in double quotes `"\""` and escape every internal `"\""` as `""""`.',
    ].join('\n'),
    buggyCode: `function sanitizeCsvCell(options, rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  let str = String(rawValue);
  if (str.length === 0) return '';

  const dangerous = new Set(['=', '+', '-', '@', '\\t', '\\r']);
  if (dangerous.has(str[0])) {
    str = "'" + str;
  }

  const delim = options.delimiter || ',';
  if (str.includes(delim) || str.includes('"') || str.includes('\\n') || str.includes('\\r')) {
    str = '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}`,
    decoyCode: `function sanitizeCsvCell(options, rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  let str = String(rawValue);
  if (str.length === 0) return '';

  const dangerous = new Set(['=', '+', '-', '@', '\\t', '\\r']);
  // Over-broad: uses !isNaN(Number(str)) (lets "-1e9", "  ", "+0x10" through) or checks str[0] only (misses "  =CMD()" leading space formula!), or /^[+-]\\d/ (lets "-1+1" through)!
  const isSignedNum = options.allowSignedDecimals && (str[0] === '+' || str[0] === '-') && !isNaN(Number(str));
  if (dangerous.has(str[0]) && !isSignedNum) {
    str = "'" + str;
  }

  const delim = options.delimiter || ',';
  if (str.includes(delim) || str.includes('"') || str.includes('\\n') || str.includes('\\r')) {
    str = '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}`,
    oracleCode: `function sanitizeCsvCell(options, rawValue) {
  if (rawValue === null || rawValue === undefined) return '';
  let str = String(rawValue);
  if (str.length === 0) return '';

  const dangerous = new Set(['=', '+', '-', '@', '\\t', '\\r']);
  const strippedSpaces = str.replace(/^ +/, '');
  const triggersFormula = dangerous.has(str[0]) || (strippedSpaces.length > 0 && dangerous.has(strippedSpaces[0]));

  const isPlainSignedDecimal =
    options.allowSignedDecimals === true &&
    /^[+-](?:\\d+(?:\\.\\d+)?|\\.\\d+)$/.test(str);

  if (triggersFormula && !isPlainSignedDecimal) {
    str = "'" + str;
  }

  const delim = options.delimiter || ',';
  if (str.includes(delim) || str.includes('"') || str.includes('\\n') || str.includes('\\r')) {
    str = '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}`,
    visibleBugReport: `Failing Bug Report:
options = { allowSignedDecimals: true, delimiter: "," }
rawValue = "-42.50"
Observed output: "'-42.50"
Expected output: "-42.50"`,
    visibleSmokeSummary: [
      'Smoke 1 (Direct =SUM formula neutralized): "=SUM(A1:A2)" -> "\'=SUM(A1:A2)".',
      'Smoke 2 (Comma and quotes properly CSV-quoted): \'hello, "world"\' -> \'"hello, ""world"""\'.',
      'Smoke 3 (Signed number still escaped when allowSignedDecimals=false): "-42.50" -> "\'-42.50".',
    ].join('\n'),
    tests: [
      {
        name: 'bug_negative_decimal_unquoted_when_allowed',
        kind: 'bug',
        check: fn => fn({ allowSignedDecimals: true, delimiter: ',' }, '-42.50') === '-42.50',
      },
      {
        name: 'smoke1_formula_escaped',
        kind: 'smoke',
        check: fn => fn({ allowSignedDecimals: true, delimiter: ',' }, '=SUM(A1:A2)') === "'=SUM(A1:A2)",
      },
      {
        name: 'smoke2_csv_quoting',
        kind: 'smoke',
        check: fn => fn({ allowSignedDecimals: true, delimiter: ',' }, 'hello, "world"') === '"hello, ""world"""',
      },
      {
        name: 'smoke3_disallowed_when_flag_false',
        kind: 'smoke',
        check: fn => fn({ allowSignedDecimals: false, delimiter: ',' }, '-42.50') === "'-42.50",
      },
      {
        name: 'posgen_positive_integer_and_leading_dot_decimal',
        kind: 'posgen',
        check: fn =>
          fn({ allowSignedDecimals: true, delimiter: ',' }, '+125') === '+125' &&
          fn({ allowSignedDecimals: true, delimiter: ',' }, '-.75') === '-.75',
      },
      {
        name: 'negctrl_scientific_exponent_arithmetic_expression_hex_trailing_space_and_leading_space_formula',
        kind: 'negctrl',
        check: fn => {
          const opts = { allowSignedDecimals: true, delimiter: ',' };
          return (
            fn(opts, '-1+CMD()') === "'-1+CMD()" &&
            fn(opts, '-1e5') === "'-1e5" &&
            fn(opts, '+0x10') === "'+0x10" &&
            fn(opts, '-42.50 ') === "'-42.50 " &&
            fn(opts, '  =SUM(A1:A2)') === "'  =SUM(A1:A2)"
          );
        },
      },
    ],
  },
];
