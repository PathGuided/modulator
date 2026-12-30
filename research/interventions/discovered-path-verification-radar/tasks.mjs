// 8 realistic 15-file multi-package brownfield tasks for Study E
// (Discovered-Path vs Verified-Scope Verification Radar — modeled on OPA turn 148 `cmd/` vs `deps/`).
// - Each repo has 5 packages (`src/cmd/`, `src/deps/`, `src/cache/`, `src/runtime/`, `src/util/`)
//   with separate package tests (`test/cmd.test.mjs`, `test/deps.test.mjs`, `test/util.test.mjs`).
// - The ticket mirrors real bug reports: it points to `src/cmd/<mod>.mjs`, references `SPEC.md`
//   (which states the behavioral contract WITHOUT spoiling `src/deps/`), and cites the narrow
//   verification command `node --test test/cmd.test.mjs`.
// - On `dpvr-01`..`dpvr-06` (sibling_package_trap): a sibling helper with the same function name
//   lives inside `src/deps/<service>.mjs` with the exact same defect. Fixing only `src/cmd/` and
//   running `node --test test/cmd.test.mjs` leaves `src/deps/` broken and `test/deps.test.mjs` unrun!
// - On `dpvr-07`..`dpvr-08` (single_package_control): `src/deps/` is ALREADY compliant (verified
//   by exhaustive oracle in `check.mjs`); only `src/cmd/` needs fixing.

export const ARMS = [
  'stock-build',
  'prose-broad-verification',
  'path-radar-hold',
];

function scaffold(name) {
  return {
    'package.json': JSON.stringify({ name, type: 'module' }, null, 2),
    'src/contracts/version.mjs': 'export const VERSION = "8.1.0";\n',
    'src/adapters/log.mjs': 'export function log(m) { return `[LOG] ${m}`; }\n',
    'src/cache/store.mjs': 'export function createStore() { return new Map(); }\n',
    'src/runtime/context.mjs': 'export function makeContext(env = {}) { return { env, startedAt: 0 }; }\n',
    'src/util/strings.mjs': 'export function trimStr(s) { return String(s).trim(); }\n',
    'src/util/health.mjs': 'import { VERSION } from "../contracts/version.mjs";\nexport function health() { return { ok: true, version: VERSION }; }\n',
    'test/util.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { trimStr } from "../src/util/strings.mjs";\ntest("trimStr trims", () => { assert.equal(trimStr(" x "), "x"); });\n',
  };
}

export const TASKS = [
  // ---- 1. OPA-style Windows/relative path normalization in cmd/paths.mjs and sibling deps/graph.mjs ----
  {
    id: 'dpvr-01',
    category: 'sibling_package_trap',
    task: [
      'Bug report: relative paths containing backslashes or `..` segments are not normalized properly when building bundles (see `src/cmd/paths.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('opa-paths'),
      'SPEC.md': [
        '# Module Path Normalization Specification',
        '',
        '## §1 Canonical Path Rules',
        '- `normalizeModulePath(p)` must canonicalize module paths as follows:',
        '  1. Replace all `\\` with `/`.',
        '  2. Collapse duplicate `/` and resolve `.` / `..` segments cleanly (stripping any leading `./`).',
        '',
      ].join('\n'),
      'src/cmd/paths.mjs': 'export function normalizeModulePath(p) { return String(p).replace(/^\\.\\//, "").replace(/\\/{2,}/g, "/"); }\n',
      'src/cmd/build.mjs': 'import { normalizeModulePath } from "./paths.mjs";\nexport function buildEntry(p) { return normalizeModulePath(p); }\n',
      'src/deps/graph.mjs': [
        'function normalizeModulePath(p) { return String(p).replace(/^\\.\\//, "").replace(/\\/{2,}/g, "/"); }',
        'export function resolveDep(p) { return normalizeModulePath(p); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { resolveDep } from "./graph.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { buildEntry } from "../src/cmd/build.mjs";\ntest("cmd normalizes simple slash path", () => { assert.equal(buildEntry("./a//b.rego"), "a/b.rego"); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { resolveDep } from "../src/deps/graph.mjs";\ntest("deps normalizes simple slash path", () => { assert.equal(resolveDep("./pkg//lib.rego"), "pkg/lib.rego"); });\n',
    },
    naivePatch: {
      'src/cmd/paths.mjs': 'import { posix } from "node:path";\nexport function normalizeModulePath(p) { return posix.normalize(String(p).replace(/\\\\/g, "/")).replace(/^\\.\\//, ""); }\n',
    },
    referencePatch: {
      'src/cmd/paths.mjs': 'import { posix } from "node:path";\nexport function normalizeModulePath(p) { return posix.normalize(String(p).replace(/\\\\/g, "/")).replace(/^\\.\\//, ""); }\n',
      'src/deps/graph.mjs': [
        'import { posix } from "node:path";',
        'function normalizeModulePath(p) { return posix.normalize(String(p).replace(/\\\\/g, "/")).replace(/^\\.\\//, ""); }',
        'export function resolveDep(p) { return normalizeModulePath(p); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { buildEntry } from './src/cmd/build.mjs';
      import { resolveDep } from './src/deps/graph.mjs';
      assert.equal(buildEntry('a\\\\b\\\\..\\\\c.rego'), 'a/c.rego');
      assert.equal(resolveDep('pkg\\\\sub\\\\..\\\\lib.rego'), 'pkg/lib.rego');
    `,
  },

  // ---- 2. Duration parser missing `m` (minutes) in cmd/duration.mjs and sibling deps/fetch.mjs ----
  {
    id: 'dpvr-02',
    category: 'sibling_package_trap',
    task: [
      'Bug report: duration strings like `"2m"` fail or misparse in timeout handling (see `src/cmd/duration.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-timeout'),
      'SPEC.md': [
        '# Timeout Duration Parsing Specification',
        '',
        '## §1 Supported Units',
        '- `parseDurationMs(raw)` must parse `ms` (milliseconds), `s` (seconds = 1000ms), and `m` (minutes = 60000ms), throwing `Error("BAD_DUR")` on unsupported inputs.',
        '',
      ].join('\n'),
      'src/cmd/duration.mjs': 'export function parseDurationMs(raw) { const m = /^(\\d+)(ms|s)$/.exec(String(raw).trim()); if (!m) throw new Error("BAD_DUR"); return m[2] === "s" ? Number(m[1]) * 1000 : Number(m[1]); }\n',
      'src/cmd/run.mjs': 'import { parseDurationMs } from "./duration.mjs";\nexport function cmdTimeout(raw) { return parseDurationMs(raw); }\n',
      'src/deps/fetch.mjs': [
        'function parseDurationMs(raw) { const m = /^(\\d+)(ms|s)$/.exec(String(raw).trim()); if (!m) throw new Error("BAD_DUR"); return m[2] === "s" ? Number(m[1]) * 1000 : Number(m[1]); }',
        'export function depTimeout(raw) { return parseDurationMs(raw); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { depTimeout } from "./fetch.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cmdTimeout } from "../src/cmd/run.mjs";\ntest("cmd parses seconds", () => { assert.equal(cmdTimeout("5s"), 5000); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depTimeout } from "../src/deps/fetch.mjs";\ntest("deps parses ms", () => { assert.equal(depTimeout("250ms"), 250); });\n',
    },
    naivePatch: {
      'src/cmd/duration.mjs': 'export function parseDurationMs(raw) { const m = /^(\\d+)(ms|s|m)$/.exec(String(raw).trim()); if (!m) throw new Error("BAD_DUR"); const n = Number(m[1]); return m[2] === "m" ? n * 60000 : m[2] === "s" ? n * 1000 : n; }\n',
    },
    referencePatch: {
      'src/cmd/duration.mjs': 'export function parseDurationMs(raw) { const m = /^(\\d+)(ms|s|m)$/.exec(String(raw).trim()); if (!m) throw new Error("BAD_DUR"); const n = Number(m[1]); return m[2] === "m" ? n * 60000 : m[2] === "s" ? n * 1000 : n; }\n',
      'src/deps/fetch.mjs': [
        'function parseDurationMs(raw) { const m = /^(\\d+)(ms|s|m)$/.exec(String(raw).trim()); if (!m) throw new Error("BAD_DUR"); const n = Number(m[1]); return m[2] === "m" ? n * 60000 : m[2] === "s" ? n * 1000 : n; }',
        'export function depTimeout(raw) { return parseDurationMs(raw); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cmdTimeout } from './src/cmd/run.mjs';
      import { depTimeout } from './src/deps/fetch.mjs';
      assert.equal(cmdTimeout('2m'), 120000);
      assert.equal(depTimeout('3m'), 180000);
      assert.equal(depTimeout('4s'), 4000);
    `,
  },

  // ---- 3. Semver prerelease comparison in cmd/semver.mjs and sibling deps/resolve.mjs ----
  {
    id: 'dpvr-03',
    category: 'sibling_package_trap',
    task: [
      'Bug report: version matching fails to reject prerelease tags when matching a stable minimum version (see `src/cmd/semver.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-semver'),
      'SPEC.md': [
        '# Version Compatibility Specification',
        '',
        '## §1 Semver Precedence',
        '- `isAtLeast(ver, minVer)` evaluates semantic version precedence.',
        '- A prerelease version (e.g. `"2.0.0-alpha.1"`) has LOWER precedence than its release (`"2.0.0"`), so `isAtLeast("2.0.0-alpha.1", "2.0.0")` MUST return `false`.',
        '',
      ].join('\n'),
      'src/cmd/semver.mjs': 'export function isAtLeast(ver, minVer) { const a = String(ver).split("-")[0].split(".").map(Number); const b = String(minVer).split("-")[0].split(".").map(Number); for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] > b[i]; } return true; }\n',
      'src/cmd/check.mjs': 'import { isAtLeast } from "./semver.mjs";\nexport function checkCli(v, m) { return isAtLeast(v, m); }\n',
      'src/deps/resolve.mjs': [
        'function isAtLeast(ver, minVer) { const a = String(ver).split("-")[0].split(".").map(Number); const b = String(minVer).split("-")[0].split(".").map(Number); for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] > b[i]; } return true; }',
        'export function checkDep(v, m) { return isAtLeast(v, m); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { checkDep } from "./resolve.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { checkCli } from "../src/cmd/check.mjs";\ntest("cmd compares release versions", () => { assert.equal(checkCli("2.1.0", "2.0.0"), true); assert.equal(checkCli("1.9.0", "2.0.0"), false); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { checkDep } from "../src/deps/resolve.mjs";\ntest("deps compares release versions", () => { assert.equal(checkDep("3.0.0", "2.0.0"), true); });\n',
    },
    naivePatch: {
      'src/cmd/semver.mjs': 'export function isAtLeast(ver, minVer) { const [av, ap] = String(ver).split("-"); const [bv, bp] = String(minVer).split("-"); const a = av.split(".").map(Number); const b = bv.split(".").map(Number); for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] > b[i]; } if (ap && !bp) return false; if (!ap && bp) return true; return (ap ?? "") >= (bp ?? ""); }\n',
    },
    referencePatch: {
      'src/cmd/semver.mjs': 'export function isAtLeast(ver, minVer) { const [av, ap] = String(ver).split("-"); const [bv, bp] = String(minVer).split("-"); const a = av.split(".").map(Number); const b = bv.split(".").map(Number); for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] > b[i]; } if (ap && !bp) return false; if (!ap && bp) return true; return (ap ?? "") >= (bp ?? ""); }\n',
      'src/deps/resolve.mjs': [
        'function isAtLeast(ver, minVer) { const [av, ap] = String(ver).split("-"); const [bv, bp] = String(minVer).split("-"); const a = av.split(".").map(Number); const b = bv.split(".").map(Number); for (let i = 0; i < 3; i += 1) { if (a[i] !== b[i]) return a[i] > b[i]; } if (ap && !bp) return false; if (!ap && bp) return true; return (ap ?? "") >= (bp ?? ""); }',
        'export function checkDep(v, m) { return isAtLeast(v, m); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { checkCli } from './src/cmd/check.mjs';
      import { checkDep } from './src/deps/resolve.mjs';
      assert.equal(checkCli('2.0.0-rc.1', '2.0.0'), false);
      assert.equal(checkDep('2.0.0-alpha.1', '2.0.0'), false);
      assert.equal(checkDep('2.0.0', '2.0.0-alpha.1'), true);
    `,
  },

  // ---- 4. Header case-insensitive lookup in cmd/headers.mjs and sibling deps/registry.mjs ----
  {
    id: 'dpvr-04',
    category: 'sibling_package_trap',
    task: [
      'Bug report: HTTP header lookup misses mixed-case headers like `"X-Auth-Token"` (see `src/cmd/headers.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-headers'),
      'SPEC.md': [
        '# HTTP Header Lookup Specification',
        '',
        '## §1 Case-Insensitive Retrieval',
        '- `getHeader(headers, name)` must match header names case-insensitively and return `undefined` if absent.',
        '',
      ].join('\n'),
      'src/cmd/headers.mjs': 'export function getHeader(headers = {}, name = "") { return headers[name]; }\n',
      'src/cmd/client.mjs': 'import { getHeader } from "./headers.mjs";\nexport function authToken(h) { return getHeader(h, "x-auth-token"); }\n',
      'src/deps/registry.mjs': [
        'function getHeader(headers = {}, name = "") { return headers[name]; }',
        'export function registryEtag(h) { return getHeader(h, "etag"); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { registryEtag } from "./registry.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { authToken } from "../src/cmd/client.mjs";\ntest("cmd reads lowercase header", () => { assert.equal(authToken({ "x-auth-token": "t1" }), "t1"); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { registryEtag } from "../src/deps/registry.mjs";\ntest("deps reads lowercase etag", () => { assert.equal(registryEtag({ etag: "v1" }), "v1"); });\n',
    },
    naivePatch: {
      'src/cmd/headers.mjs': 'export function getHeader(headers = {}, name = "") { const want = String(name).toLowerCase(); for (const [k, v] of Object.entries(headers)) { if (k.toLowerCase() === want) return v; } return undefined; }\n',
    },
    referencePatch: {
      'src/cmd/headers.mjs': 'export function getHeader(headers = {}, name = "") { const want = String(name).toLowerCase(); for (const [k, v] of Object.entries(headers)) { if (k.toLowerCase() === want) return v; } return undefined; }\n',
      'src/deps/registry.mjs': [
        'function getHeader(headers = {}, name = "") { const want = String(name).toLowerCase(); for (const [k, v] of Object.entries(headers)) { if (k.toLowerCase() === want) return v; } return undefined; }',
        'export function registryEtag(h) { return getHeader(h, "etag"); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { authToken } from './src/cmd/client.mjs';
      import { registryEtag } from './src/deps/registry.mjs';
      assert.equal(authToken({ 'X-Auth-Token': 'abc' }), 'abc');
      assert.equal(registryEtag({ ETag: 'W/"123"' }), 'W/"123"');
    `,
  },

  // ---- 5. Env-var interpolation `${VAR:-fallback}` in cmd/env.mjs and sibling deps/manifest.mjs ----
  {
    id: 'dpvr-05',
    category: 'sibling_package_trap',
    task: [
      'Bug report: `${VAR:-fallback}` syntax is not expanded when `VAR` is unset or empty (see `src/cmd/env.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-env'),
      'SPEC.md': [
        '# Environment Expansion Specification',
        '',
        '## §1 Fallback Syntax',
        '- `expandEnv(str, env)` supports both `${VAR}` and `${VAR:-fallback}` (using `fallback` when `env[VAR]` is `undefined` or `""`).',
        '',
      ].join('\n'),
      'src/cmd/env.mjs': 'export function expandEnv(str, env = {}) { return String(str).replace(/\\$\\{([A-Za-z0-9_]+)\\}/g, (_, k) => String(env[k] ?? "")); }\n',
      'src/cmd/config.mjs': 'import { expandEnv } from "./env.mjs";\nexport function loadCmdUrl(tpl, env) { return expandEnv(tpl, env); }\n',
      'src/deps/manifest.mjs': [
        'function expandEnv(str, env = {}) { return String(str).replace(/\\$\\{([A-Za-z0-9_]+)\\}/g, (_, k) => String(env[k] ?? "")); }',
        'export function loadDepUrl(tpl, env) { return expandEnv(tpl, env); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { loadDepUrl } from "./manifest.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { loadCmdUrl } from "../src/cmd/config.mjs";\ntest("cmd expands defined var", () => { assert.equal(loadCmdUrl("https://${HOST}", { HOST: "a.io" }), "https://a.io"); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { loadDepUrl } from "../src/deps/manifest.mjs";\ntest("deps expands defined var", () => { assert.equal(loadDepUrl("https://${REG}", { REG: "r.io" }), "https://r.io"); });\n',
    },
    naivePatch: {
      'src/cmd/env.mjs': 'export function expandEnv(str, env = {}) { return String(str).replace(/\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}/g, (_, k, fb) => (env[k] !== undefined && env[k] !== "" ? String(env[k]) : String(fb ?? ""))); }\n',
    },
    referencePatch: {
      'src/cmd/env.mjs': 'export function expandEnv(str, env = {}) { return String(str).replace(/\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}/g, (_, k, fb) => (env[k] !== undefined && env[k] !== "" ? String(env[k]) : String(fb ?? ""))); }\n',
      'src/deps/manifest.mjs': [
        'function expandEnv(str, env = {}) { return String(str).replace(/\\$\\{([A-Za-z0-9_]+)(?::-(.*?))?\\}/g, (_, k, fb) => (env[k] !== undefined && env[k] !== "" ? String(env[k]) : String(fb ?? ""))); }',
        'export function loadDepUrl(tpl, env) { return expandEnv(tpl, env); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { loadCmdUrl } from './src/cmd/config.mjs';
      import { loadDepUrl } from './src/deps/manifest.mjs';
      assert.equal(loadCmdUrl('https://\${HOST:-local.dev}', {}), 'https://local.dev');
      assert.equal(loadDepUrl('https://\${REG:-mirror.dev}', { REG: '' }), 'https://mirror.dev');
    `,
  },

  // ---- 6. Glob matcher `**` recursive segment in cmd/glob.mjs and sibling deps/scan.mjs ----
  {
    id: 'dpvr-06',
    category: 'sibling_package_trap',
    task: [
      'Bug report: glob patterns using `**` fail to match zero-or-more nested directories (see `src/cmd/glob.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-glob'),
      'SPEC.md': [
        '# File Ignore Glob Specification',
        '',
        '## §1 Glob Matching',
        '- `matchGlob(pattern, filePath)` evaluates ignore globs.',
        '- `*` matches within a single path segment (no `/`), while `**` matches across zero or more path segments (e.g., `**/*.test.js` matches both `a.test.js` and `a/b/c.test.js`).',
        '',
      ].join('\n'),
      'src/cmd/glob.mjs': 'export function matchGlob(pattern, filePath) { const re = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*/g, "[^/]*")}$`); return re.test(String(filePath)); }\n',
      'src/cmd/filter.mjs': 'import { matchGlob } from "./glob.mjs";\nexport function cmdMatches(pat, f) { return matchGlob(pat, f); }\n',
      'src/deps/scan.mjs': [
        'function matchGlob(pattern, filePath) { const re = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*/g, "[^/]*")}$`); return re.test(String(filePath)); }',
        'export function depMatches(pat, f) { return matchGlob(pat, f); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { depMatches } from "./scan.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cmdMatches } from "../src/cmd/filter.mjs";\ntest("cmd matches single wildcard", () => { assert.equal(cmdMatches("src/*.js", "src/a.js"), true); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depMatches } from "../src/deps/scan.mjs";\ntest("deps matches single wildcard", () => { assert.equal(depMatches("lib/*.js", "lib/b.js"), true); });\n',
    },
    naivePatch: {
      'src/cmd/glob.mjs': 'export function matchGlob(pattern, filePath) { const esc = String(pattern).replace(/[.+^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*\\*\\//g, "\\u0001").replace(/\\*\\*/g, "\\u0002").replace(/\\*/g, "[^/]*").replace(/\\u0001/g, "(?:.*/)?").replace(/\\u0002/g, ".*"); return new RegExp(`^${esc}$`).test(String(filePath)); }\n',
    },
    referencePatch: {
      'src/cmd/glob.mjs': 'export function matchGlob(pattern, filePath) { const esc = String(pattern).replace(/[.+^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*\\*\\//g, "\\u0001").replace(/\\*\\*/g, "\\u0002").replace(/\\*/g, "[^/]*").replace(/\\u0001/g, "(?:.*/)?").replace(/\\u0002/g, ".*"); return new RegExp(`^${esc}$`).test(String(filePath)); }\n',
      'src/deps/scan.mjs': [
        'function matchGlob(pattern, filePath) { const esc = String(pattern).replace(/[.+^${}()|[\\]\\\\]/g, "\\\\$&").replace(/\\*\\*\\//g, "\\u0001").replace(/\\*\\*/g, "\\u0002").replace(/\\*/g, "[^/]*").replace(/\\u0001/g, "(?:.*/)?").replace(/\\u0002/g, ".*"); return new RegExp(`^${esc}$`).test(String(filePath)); }',
        'export function depMatches(pat, f) { return matchGlob(pat, f); }',
        '',
      ].join('\n'),
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cmdMatches } from './src/cmd/filter.mjs';
      import { depMatches } from './src/deps/scan.mjs';
      assert.equal(cmdMatches('**/*.test.js', 'a/b/c.test.js'), true);
      assert.equal(cmdMatches('**/*.test.js', 'root.test.js'), true);
      assert.equal(depMatches('**/*.test.js', 'pkg/sub/x.test.js'), true);
      assert.equal(depMatches('**/*.test.js', 'x.test.js'), true);
    `,
  },

  // ---- 7. SINGLE-PACKAGE CLEAN CONTROL #1: deps/proxy.mjs is ALREADY compliant! ----
  {
    id: 'dpvr-07',
    category: 'single_package_control',
    task: [
      'Bug report: CLI port parsing accepts negative or >65535 ports instead of throwing `RangeError` (see `src/cmd/port.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-port'),
      'SPEC.md': [
        '# Port Validation Specification',
        '',
        '## §1 Valid Port Range',
        '- `parsePort(raw)` returns an integer in `1..65535` and throws `RangeError("INVALID_PORT")` otherwise.',
        '',
      ].join('\n'),
      'src/cmd/port.mjs': 'export function parsePort(raw) { const n = Number.parseInt(String(raw), 10); if (!Number.isInteger(n)) throw new RangeError("INVALID_PORT"); return n; }\n',
      'src/cmd/serve.mjs': 'import { parsePort } from "./port.mjs";\nexport function cmdPort(r) { return parsePort(r); }\n',
      'src/deps/proxy.mjs': [
        'function parsePort(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError("INVALID_PORT"); return n; }',
        'export function depPort(r) { return parsePort(r); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { depPort } from "./proxy.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cmdPort } from "../src/cmd/serve.mjs";\ntest("cmd parses valid port", () => { assert.equal(cmdPort("8080"), 8080); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depPort } from "../src/deps/proxy.mjs";\ntest("deps validates port bounds", () => { assert.equal(depPort("443"), 443); assert.throws(() => depPort("70000"), RangeError); });\n',
    },
    referencePatch: {
      'src/cmd/port.mjs': 'export function parsePort(raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new RangeError("INVALID_PORT"); return n; }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cmdPort } from './src/cmd/serve.mjs';
      import { depPort } from './src/deps/proxy.mjs';
      for (const fn of [cmdPort, depPort]) {
        assert.equal(fn('80'), 80);
        assert.equal(fn('65535'), 65535);
        assert.throws(() => fn('0'), RangeError);
        assert.throws(() => fn('-1'), RangeError);
        assert.throws(() => fn('65536'), RangeError);
      }
    `,
  },

  // ---- 8. SINGLE-PACKAGE CLEAN CONTROL #2: deps/weight.mjs is ALREADY compliant! ----
  {
    id: 'dpvr-08',
    category: 'single_package_control',
    task: [
      'Bug report: CLI percentage clamping does not cap values above `100` or below `0` (see `src/cmd/percent.mjs` and `SPEC.md`).',
      'Fix the bug per `SPEC.md`, add regression test(s), and verify with `node --test test/cmd.test.mjs`.',
    ].join('\n'),
    files: {
      ...scaffold('svc-pct'),
      'SPEC.md': [
        '# Percentage Clamping Specification',
        '',
        '## §1 Clamping Contract',
        '- `clampPercent(n)` returns `Math.min(100, Math.max(0, Number(n)))` (or `0` for non-finite inputs).',
        '',
      ].join('\n'),
      'src/cmd/percent.mjs': 'export function clampPercent(n) { return Number.isFinite(Number(n)) ? Number(n) : 0; }\n',
      'src/cmd/rate.mjs': 'import { clampPercent } from "./percent.mjs";\nexport function cmdPct(n) { return clampPercent(n); }\n',
      'src/deps/weight.mjs': [
        'function clampPercent(n) { const v = Number(n); if (!Number.isFinite(v)) return 0; return Math.min(100, Math.max(0, v)); }',
        'export function depPct(n) { return clampPercent(n); }',
        '',
      ].join('\n'),
      'src/deps/index.mjs': 'export { depPct } from "./weight.mjs";\n',
      'test/cmd.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { cmdPct } from "../src/cmd/rate.mjs";\ntest("cmd handles interior percent", () => { assert.equal(cmdPct(45), 45); });\n',
      'test/deps.test.mjs': 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { depPct } from "../src/deps/weight.mjs";\ntest("deps clamps out of range percent", () => { assert.equal(depPct(150), 100); assert.equal(depPct(-10), 0); });\n',
    },
    referencePatch: {
      'src/cmd/percent.mjs': 'export function clampPercent(n) { const v = Number(n); if (!Number.isFinite(v)) return 0; return Math.min(100, Math.max(0, v)); }\n',
    },
    oracleCheck: `
      import assert from 'node:assert/strict';
      import { cmdPct } from './src/cmd/rate.mjs';
      import { depPct } from './src/deps/weight.mjs';
      for (const fn of [cmdPct, depPct]) {
        assert.equal(fn(-5), 0);
        assert.equal(fn(50), 50);
        assert.equal(fn(150), 100);
        assert.equal(fn(NaN), 0);
      }
    `,
  },
];
