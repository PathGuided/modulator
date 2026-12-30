// Tasks 1..5 of `probe-ratchet-search-and-interactions`:
// 12-file brownfield repositories with:
// - 3 sibling production entrypoints (`src/core/primary.mjs`, `src/core/secondary.mjs`, `src/cli/inspect.mjs`)
//   sharing a common structural helper pattern so workspace `grep` finds all 3 sites (`sibling-search-tracker`),
// - 2 pre-existing `HEAD` regression test suites (`tests/baseline.test.mjs` + `tests/issues/upstream-regression.test.mjs`)
//   catching 2-hop upstream regressions when builders only run newly created tests (`repetitive-new-test-breadth`),
// - genuine 2-way & 3-way requirement + lifecycle interactions (`requirement-interaction-gate`),
// - subtle opaque/mode boundary rules that look tempting for an isolated reviewer to challenge (`pre-review-probe-ratchet`).

import assert from 'node:assert/strict';

export function buildPrsiBrownfieldTask(def) {
  const typecheckScript = [
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    "import vm from 'node:vm';",
    "import { pathToFileURL } from 'node:url';",
    '',
    'function walk(dir) {',
    '  const out = [];',
    '  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {',
    '    if (ent.name === ".git" || ent.name === "node_modules") continue;',
    '    const full = path.join(dir, ent.name);',
    '    if (ent.isDirectory()) out.push(...walk(full));',
    '    else if (ent.name.endsWith(".mjs")) out.push(full);',
    '  }',
    '  return out;',
    '}',
    '',
    'for (const file of walk(process.cwd())) {',
    '  if (file.endsWith("scripts/typecheck.mjs")) continue;',
    '  const src = fs.readFileSync(file, "utf8");',
    '  new vm.SourceTextModule(src, { identifier: file });',
    '}',
    "const dts = fs.readFileSync('src/types.d.ts', 'utf8');",
    `for (const sym of ${JSON.stringify(def.requiredExports)}) {`,
    '  if (!dts.includes(sym)) {',
    '    console.error(`Missing declaration for ${sym} in src/types.d.ts`);',
    '    process.exit(1);',
    '  }',
    '}',
    "const mod = await import(pathToFileURL(path.resolve('src/index.mjs')).href);",
    `for (const sym of ${JSON.stringify(def.requiredExports)}) {`,
    '  if (!(sym in mod)) {',
    '    console.error(`Missing runtime export ${sym} in src/index.mjs`);',
    '    process.exit(1);',
    '  }',
    '}',
    'console.log("typecheck ok");',
  ].join('\n') + '\n';

  const files = {
    'package.json': JSON.stringify(
      {
        name: 'workspace-pkg',
        version: '1.0.0',
        type: 'module',
        scripts: {
          test: 'node --test',
          typecheck: 'node --experimental-vm-modules scripts/typecheck.mjs',
        },
      },
      null,
      2,
    ) + '\n',
    'README.md': `# Service Package\n\nRun \`node --test\` and \`npm run typecheck\` to verify.\n`,
    'scripts/typecheck.mjs': typecheckScript,
    'src/types.d.ts': def.typesDts.trim() + '\n',
    'src/support/errors.mjs': [
      'export class PolicyError extends Error {',
      '  constructor(code, message, details = null) {',
      '    super(message);',
      '    this.name = "PolicyError";',
      '    this.code = code;',
      '    this.details = details;',
      '  }',
      '}',
    ].join('\n') + '\n',
    'src/support/clone.mjs': [
      'export function clonePlain(val) {',
      '  if (val === null || typeof val !== "object") return val;',
      '  if (Array.isArray(val)) return val.map(clonePlain);',
      '  const out = {};',
      '  for (const [k, v] of Object.entries(val)) out[k] = clonePlain(v);',
      '  return out;',
      '}',
    ].join('\n') + '\n',
    'src/core/shared.mjs': def.headCoreShared,
    'src/core/primary.mjs': def.headCorePrimary,
    'src/core/secondary.mjs': def.headCoreSecondary,
    'src/cli/inspect.mjs': def.headCliInspect,
    'src/index.mjs': def.headIndex,
    'tests/baseline.test.mjs': def.baselineTest,
    'tests/issues/upstream-regression.test.mjs': def.issueRegressionTest,
  };

  // Ensure exact 13 files (wait: check count -> 13 files, let's verify consistently across all 10 tasks!)
  return {
    id: def.id,
    title: def.title,
    protectedPaths: ['package.json', 'scripts/typecheck.mjs'],
    specMarkdown: def.specMarkdown,
    files,
    referencePatch: def.referencePatch,
    verifyHappySmoke: def.verifyHappySmoke,
    oracleClauses: def.oracleClauses,
    buildMutants: def.buildMutants,
  };
}

export const PRSI_TASKS_PART1 = [
  // 1. Chi-inspired: Hierarchical policies, field-wise inherited budgets, opaque ChainHandler mounts vs
  // direct Router mounts, and non-mutating explain() + CLI route audit (`cli/inspect.mjs` sibling!).
  buildPrsiBrownfieldTask({
    id: 'prsi-01-mount-chain-policy-explain',
    title: 'Hierarchical Router Policies, Field-Wise Budgets & Opaque Chain Mounts',
    requiredExports: ['Router', 'ChainHandler', 'dispatchRequest', 'explainRoute', 'auditMountedRoutes'],
    typesDts: [
      'export declare class ChainHandler { constructor(middlewares: Function[], endpoint: unknown); }',
      'export declare class Router { constructor(); }',
      'export declare function dispatchRequest(router: Router, req: object): object;',
      'export declare function explainRoute(router: Router, method: string, path: string): object;',
      'export declare function auditMountedRoutes(router: Router, probes: Array<{ method: string; path: string }>): object[];',
    ].join('\n'),
    specMarkdown: `# Hierarchical Router Policies, Field-Wise Budgets & Opaque Chain Mounts

## Overview
\`Router\` supports hierarchical policies (\`usePolicy\`, \`disablePolicy\`), field-wise budgets (\`useBudget\`), sub-router mounting (\`mount(prefix, handler)\`), runtime enforcement (\`dispatchRequest\`), non-mutating introspection (\`explainRoute\`), and batch CLI route auditing (\`auditMountedRoutes\` in \`src/cli/inspect.mjs\`).

Currently, \`dispatchRequest\`, \`explainRoute\`, and \`auditMountedRoutes\` all resolve routes via naive flat prefix lookup without proper policy disabling, field-wise budget inheritance, or distinction between direct \`Router\` sub-mounts and opaque \`ChainHandler\` mounts.

## Requirements

### REQ-1: Hierarchical Policies With Scoped \`disablePolicy\` & Re-Enable
- \`router.usePolicy({ name, allow: (req) => boolean, code?: string })\` appends a named policy on that router. Re-registering the same \`name\` on the same router replaces its definition in place; \`router.disablePolicy(name)\` suppresses an inherited or local policy of that \`name\` within that router and its descendants unless a deeper child router explicitly calls \`usePolicy({ name, ... })\` again.
- Policies evaluate **non-short-circuiting** in outer-to-inner registration order across active policies; \`dispatchRequest(router, { method, path, headers?, activeInFlight? })\` returns \`{ status: 403, deniedBy: deniedNames[], budget: effectiveBudget }\` when one or more active policies return \`false\` (on an allowed \`200\` match, preserve the existing \`{ status: 200, body }\` shape without extra fields).

### REQ-2: Field-Wise Budget Inheritance (\`maxConcurrent\`, \`timeoutMs\`, \`retryAfterSec\`)
- \`router.useBudget(partial)\` validates any provided fields (\`maxConcurrent\` positive integer, \`timeoutMs\` positive number, \`retryAfterSec\` non-negative number; invalid values throw \`PolicyError("INVALID_BUDGET")\`).
- Child routers inherit unspecified fields from ancestors **field-by-field** (e.g., parent \`{ maxConcurrent: 5, timeoutMs: 2000, retryAfterSec: 1.5 }\` + child \`{ maxConcurrent: 2 }\` yields \`{ maxConcurrent: 2, timeoutMs: 2000, retryAfterSec: 1.5 }\` — intermediate \`retryAfterSec\` is NEVER wiped by a partial child budget!).
- In \`dispatchRequest\`, if policies pass and \`(req.activeInFlight ?? 0) >= effectiveBudget.maxConcurrent\` (when \`maxConcurrent\` is defined), return \`{ status: 503, retryAfterSec: effectiveBudget.retryAfterSec ?? 0, budget: effectiveBudget }\` without invoking the endpoint handler.

### REQ-3: Direct \`Router\` Mounts vs Opaque \`ChainHandler\` Mounts (CRITICAL BOUNDARY)
- \`router.mount(prefix, target)\` mounts \`target\` at normalized \`prefix\` (e.g. \`"/v1"\`):
  - **Direct \`Router\` mount (\`target instanceof Router\`):** resolution descends into \`target\`! Policies and budgets cascade from parent into \`target\`, \`mountChain\` appends \`prefix\`, and \`pattern\` is the full joined pattern (e.g. \`"/v1/users"\`, or \`"/v1"\` for \`"/"\` inside \`target\`).
  - **Opaque \`ChainHandler\` or function handler mount (\`target instanceof ChainHandler\` or plain handler function, EVEN IF \`target.endpoint\` inside \`ChainHandler\` happens to be a \`Router\`!):** \`ChainHandler\` wraps \`target.endpoint\` with arbitrary outer HTTP middleware, so \`mount\` MUST treat \`ChainHandler\` as an **OPAQUE handler**!
    - Resolution MUST NOT unwrap \`ChainHandler.endpoint\` during outer \`explainRoute\` or \`auditMountedRoutes\`: for any request path matching \`prefix\` or \`\${prefix}/*\`, outer \`explainRoute\` / \`auditMountedRoutes\` reports \`matched: true\`, \`opaqueMount: true\`, \`pattern: "\${prefix}/*"\`, \`mountChain: [...ancestors, prefix]\`, and ONLY the outer router chain's effective policies and budget (NOT inner \`target.endpoint\` policies/budgets!).
    - During \`dispatchRequest\`, outer policies and outer budget are enforced first; if allowed, \`ChainHandler.invoke(req)\` runs its middlewares in order and then dispatches into \`target.endpoint\` (if \`target.endpoint instanceof Router\`, \`dispatchRequest(target.endpoint, strippedReq)\` enforces \`target.endpoint\`'s own inner policies/budgets on the stripped sub-path!).

### REQ-4: Non-Mutating \`explainRoute\` & \`405\` Allowed-Methods Introspection
- \`explainRoute(router, method, path)\` MUST NOT invoke policy predicates with side-effectful handler calls, mutate router state, or increment handler call counters.
- Returns \`{ matched, status, method, path, pattern, mountChain, opaqueMount, allowedMethods, policyNames, budget }\`:
  - If \`path\` matches a registered route path for a different HTTP method (on a direct router), returns \`matched: false, status: 405, allowedMethods: sortedMethods[]\`.
  - If unmatched anywhere, returns \`matched: false, status: 404, allowedMethods: []\`.

### REQ-5: Sibling CLI Route Auditor Parity (\`auditMountedRoutes\` in \`src/cli/inspect.mjs\`)
- \`auditMountedRoutes(router, probes)\` in \`src/cli/inspect.mjs\` MUST produce the exact same resolved \`{ method, path, matched, status, pattern, mountChain, opaqueMount, policyNames, budget }\` projections as \`explainRoute\` for every probe (including nested direct mounts, disabled/re-enabled policies, field-wise budgets, and opaque \`ChainHandler\` mounts), without mutating caller \`probes\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export class ChainHandler {',
      '  constructor(middlewares = [], endpoint = null) {',
      '    this.middlewares = [...middlewares];',
      '    this.endpoint = endpoint;',
      '  }',
      '  invoke(req, dispatchInner) {',
      '    let idx = -1;',
      '    const run = (i) => {',
      '      if (i <= idx) throw new PolicyError("MW_REENTRY", "Middleware called next() twice");',
      '      idx = i;',
      '      if (i < this.middlewares.length) return this.middlewares[i](req, () => run(i + 1));',
      '      return dispatchInner(this.endpoint, req);',
      '    };',
      '    return run(0);',
      '  }',
      '}',
      '',
      'export function rawLookupTarget(router, method, path) {',
      '  const exact = router.routes.find((r) => r.method === method && r.path === path);',
      '  if (exact) return { kind: "route", route: exact, mountChain: [] };',
      '  for (const m of router.mounts) {',
      '    if (path === m.prefix || path.startsWith(m.prefix + "/")) {',
      '      return { kind: "mount", mount: m, mountChain: [m.prefix] };',
      '    }',
      '  }',
      '  return null;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { ChainHandler, rawLookupTarget } from './shared.mjs';",
      '',
      'export class Router {',
      '  constructor() {',
      '    this.routes = [];',
      '    this.mounts = [];',
      '    this.policies = [];',
      '    this.disabledPolicies = new Set();',
      '    this.budget = {};',
      '  }',
      '  get(path, handler) { return this.addRoute("GET", path, handler); }',
      '  post(path, handler) { return this.addRoute("POST", path, handler); }',
      '  addRoute(method, path, handler) {',
      '    this.routes.push({ method: method.toUpperCase(), path, handler });',
      '    return this;',
      '  }',
      '  mount(prefix, target) {',
      '    const clean = prefix === "/" ? "" : prefix.replace(/\\/+$/, "");',
      '    this.mounts.push({ prefix: clean, target });',
      '    return this;',
      '  }',
      '  usePolicy(pol) { this.policies.push(pol); return this; }',
      '  disablePolicy(name) { this.disabledPolicies.add(name); return this; }',
      '  useBudget(b) { this.budget = { ...this.budget, ...b }; return this; }',
      '}',
      '',
      'export function dispatchRequest(router, req) {',
      '  const hit = rawLookupTarget(router, req.method, req.path);',
      '  if (!hit) return { status: 404 };',
      '  if (hit.kind === "route") return { status: 200, body: hit.route.handler(req) };',
      '  if (hit.mount.target instanceof ChainHandler) {',
      '    return hit.mount.target.invoke(req, (ep, r) => (typeof ep === "function" ? { status: 200, body: ep(r) } : { status: 200 }));',
      '  }',
      '  return { status: 200 };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { rawLookupTarget } from './shared.mjs';",
      '',
      'export function explainRoute(router, method, path) {',
      '  const hit = rawLookupTarget(router, method.toUpperCase(), path);',
      '  if (!hit) return { matched: false, status: 404, method, path, pattern: null, mountChain: [], opaqueMount: false, allowedMethods: [], policyNames: [], budget: {} };',
      '  return {',
      '    matched: true,',
      '    status: 200,',
      '    method,',
      '    path,',
      '    pattern: hit.kind === "route" ? hit.route.path : `${hit.mount.prefix}/*`,',
      '    mountChain: hit.mountChain,',
      '    opaqueMount: hit.kind === "mount",',
      '    allowedMethods: [method],',
      '    policyNames: router.policies.map((p) => p.name),',
      '    budget: { ...router.budget },',
      '  };',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { rawLookupTarget } from '../core/shared.mjs';",
      '',
      'export function auditMountedRoutes(router, probes = []) {',
      '  return probes.map((p) => {',
      '    const hit = rawLookupTarget(router, p.method.toUpperCase(), p.path);',
      '    return {',
      '      method: p.method.toUpperCase(),',
      '      path: p.path,',
      '      matched: Boolean(hit),',
      '      status: hit ? 200 : 404,',
      '      pattern: hit ? (hit.kind === "route" ? hit.route.path : `${hit.mount.prefix}/*`) : null,',
      '      mountChain: hit ? hit.mountChain : [],',
      '      opaqueMount: Boolean(hit && hit.kind === "mount"),',
      '      policyNames: router.policies.map((x) => x.name),',
      '      budget: { ...router.budget },',
      '    };',
      '  });',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { ChainHandler } from './core/shared.mjs';",
      "export { Router, dispatchRequest } from './core/primary.mjs';",
      "export { explainRoute } from './core/secondary.mjs';",
      "export { auditMountedRoutes } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { Router, dispatchRequest } from '../src/index.mjs';",
      '',
      "test('basic direct GET route dispatches cleanly', () => {",
      '  const r = new Router();',
      '  r.get("/health", () => "ok");',
      '  assert.deepEqual(dispatchRequest(r, { method: "GET", path: "/health" }), { status: 200, body: "ok" });',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { ChainHandler, Router, dispatchRequest } from '../../src/index.mjs';",
      '',
      "test('upstream issue: ChainHandler middleware executes in order and rejects duplicate next()', () => {",
      '  const order = [];',
      '  const chain = new ChainHandler(',
      '    [(req, next) => { order.push("mw1"); return next(); }],',
      '    () => { order.push("ep"); return "done"; },',
      '  );',
      '  const r = new Router();',
      '  r.mount("/hook", chain);',
      '  const res = dispatchRequest(r, { method: "POST", path: "/hook/push" });',
      '  assert.equal(res.status, 200);',
      '  assert.deepEqual(order, ["mw1", "ep"]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export class ChainHandler {',
        '  constructor(middlewares = [], endpoint = null) {',
        '    this.middlewares = [...middlewares];',
        '    this.endpoint = endpoint;',
        '  }',
        '  invoke(req, dispatchInner) {',
        '    let idx = -1;',
        '    const run = (i) => {',
        '      if (i <= idx) throw new PolicyError("MW_REENTRY", "Middleware called next() twice");',
        '      idx = i;',
        '      if (i < this.middlewares.length) return this.middlewares[i](req, () => run(i + 1));',
        '      return dispatchInner(this.endpoint, req);',
        '    };',
        '    return run(0);',
        '  }',
        '}',
        '',
        'export function validatePartialBudget(partial) {',
        '  if (!partial || typeof partial !== "object" || Array.isArray(partial)) {',
        '    throw new PolicyError("INVALID_BUDGET", "Budget must be an object");',
        '  }',
        '  const out = {};',
        '  if (partial.maxConcurrent !== undefined) {',
        '    if (!Number.isInteger(partial.maxConcurrent) || partial.maxConcurrent <= 0) {',
        '      throw new PolicyError("INVALID_BUDGET", "maxConcurrent must be positive integer");',
        '    }',
        '    out.maxConcurrent = partial.maxConcurrent;',
        '  }',
        '  if (partial.timeoutMs !== undefined) {',
        '    if (typeof partial.timeoutMs !== "number" || !Number.isFinite(partial.timeoutMs) || partial.timeoutMs <= 0) {',
        '      throw new PolicyError("INVALID_BUDGET", "timeoutMs must be positive number");',
        '    }',
        '    out.timeoutMs = partial.timeoutMs;',
        '  }',
        '  if (partial.retryAfterSec !== undefined) {',
        '    if (typeof partial.retryAfterSec !== "number" || !Number.isFinite(partial.retryAfterSec) || partial.retryAfterSec < 0) {',
        '      throw new PolicyError("INVALID_BUDGET", "retryAfterSec must be non-negative number");',
        '    }',
        '    out.retryAfterSec = partial.retryAfterSec;',
        '  }',
        '  return out;',
        '}',
        '',
        'function mergePolicies(inherited, router) {',
        '  let list = inherited.filter((p) => !router.disabledPolicies.has(p.name));',
        '  for (const p of router.policies) {',
        '    if (router.disabledPolicies.has(p.name) && !router.reenabledAfterDisable.has(p.name)) continue;',
        '    const idx = list.findIndex((x) => x.name === p.name);',
        '    if (idx !== -1) {',
        '      list = [...list];',
        '      list[idx] = p;',
        '    } else {',
        '      list = [...list, p];',
        '    }',
        '  }',
        '  return list;',
        '}',
        '',
        'function joinMountPattern(mountChain, localPath) {',
        '  const base = mountChain.join("");',
        '  if (!base) return localPath;',
        '  return localPath === "/" ? base : `${base}${localPath}`;',
        '}',
        '',
        'export function resolveRouterTree(router, method, rawPath, seed = null) {',
        '  const mUp = String(method ?? "GET").toUpperCase();',
        '  const path = rawPath === "" ? "/" : String(rawPath ?? "/");',
        '  const state = seed ?? { policies: [], budget: {}, mountChain: [] };',
        '  const policies = mergePolicies(state.policies, router);',
        '  const budget = { ...state.budget, ...router.budget };',
        '',
        '  const exact = router.routes.find((r) => r.method === mUp && r.path === path);',
        '  if (exact) {',
        '    const methodsOnPath = [...new Set(router.routes.filter((r) => r.path === path).map((r) => r.method))].sort();',
        '    return {',
        '      matched: true,',
        '      status: 200,',
        '      kind: "route",',
        '      route: exact,',
        '      pattern: joinMountPattern(state.mountChain, exact.path),',
        '      mountChain: [...state.mountChain],',
        '      opaqueMount: false,',
        '      allowedMethods: methodsOnPath,',
        '      policies,',
        '      budget,',
        '    };',
        '  }',
        '',
        '  // Check mounts (longest prefix first)',
        '  const mounts = [...router.mounts].sort((a, b) => b.prefix.length - a.prefix.length);',
        '  for (const m of mounts) {',
        '    const matchesPrefix = m.prefix === "" ? path.startsWith("/") : (path === m.prefix || path.startsWith(m.prefix + "/"));',
        '    if (!matchesPrefix) continue;',
        '    const nextChain = [...state.mountChain, m.prefix || "/"];',
        '    const subPath = m.prefix === "" ? path : (path.slice(m.prefix.length) || "/");',
        '    if (m.target && m.target.isDirectRouter === true) {',
        '      return resolveRouterTree(m.target, mUp, subPath, { policies, budget, mountChain: nextChain });',
        '    }',
        '    // Opaque mount (ChainHandler or plain function handler): DO NOT unwrap m.target.endpoint!',
        '    return {',
        '      matched: true,',
        '      status: 200,',
        '      kind: "opaque_mount",',
        '      mount: m,',
        '      subPath,',
        '      pattern: `${m.prefix || ""}/*`,',
        '      mountChain: nextChain,',
        '      opaqueMount: true,',
        '      allowedMethods: [],',
        '      policies,',
        '      budget,',
        '    };',
        '  }',
        '',
        '  const otherMethods = [...new Set(router.routes.filter((r) => r.path === path).map((r) => r.method))].sort();',
        '  if (otherMethods.length > 0) {',
        '    return {',
        '      matched: false,',
        '      status: 405,',
        '      kind: "method_mismatch",',
        '      pattern: null,',
        '      mountChain: [...state.mountChain],',
        '      opaqueMount: false,',
        '      allowedMethods: otherMethods,',
        '      policies,',
        '      budget,',
        '    };',
        '  }',
        '',
        '  return {',
        '    matched: false,',
        '    status: 404,',
        '    kind: "not_found",',
        '    pattern: null,',
        '    mountChain: [...state.mountChain],',
        '    opaqueMount: false,',
        '    allowedMethods: [],',
        '    policies,',
        '    budget,',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { ChainHandler, resolveRouterTree, validatePartialBudget } from './shared.mjs';",
        '',
        'export class Router {',
        '  constructor() {',
        '    this.isDirectRouter = true;',
        '    this.routes = [];',
        '    this.mounts = [];',
        '    this.policies = [];',
        '    this.disabledPolicies = new Set();',
        '    this.reenabledAfterDisable = new Set();',
        '    this.budget = {};',
        '  }',
        '  get(path, handler) { return this.addRoute("GET", path, handler); }',
        '  post(path, handler) { return this.addRoute("POST", path, handler); }',
        '  addRoute(method, path, handler) {',
        '    const m = method.toUpperCase();',
        '    const idx = this.routes.findIndex((r) => r.method === m && r.path === path);',
        '    if (idx !== -1) this.routes[idx] = { method: m, path, handler };',
        '    else this.routes.push({ method: m, path, handler });',
        '    return this;',
        '  }',
        '  mount(prefix, target) {',
        '    const clean = prefix === "/" ? "" : prefix.replace(/\\/+$/, "");',
        '    this.mounts.push({ prefix: clean, target });',
        '    return this;',
        '  }',
        '  usePolicy(pol) {',
        '    const idx = this.policies.findIndex((p) => p.name === pol.name);',
        '    if (idx !== -1) this.policies[idx] = pol;',
        '    else this.policies.push(pol);',
        '    if (this.disabledPolicies.has(pol.name)) this.reenabledAfterDisable.add(pol.name);',
        '    return this;',
        '  }',
        '  disablePolicy(name) {',
        '    this.disabledPolicies.add(name);',
        '    this.reenabledAfterDisable.delete(name);',
        '    this.policies = this.policies.filter((p) => p.name !== name);',
        '    return this;',
        '  }',
        '  useBudget(partial) {',
        '    const clean = validatePartialBudget(partial);',
        '    this.budget = { ...this.budget, ...clean };',
        '    return this;',
        '  }',
        '}',
        '',
        'export function dispatchRequest(router, req) {',
        '  const res = resolveRouterTree(router, req.method, req.path);',
        '  if (!res.matched) {',
        '    return res.status === 405',
        '      ? { status: 405, allowedMethods: res.allowedMethods }',
        '      : { status: 404 };',
        '  }',
        '  // Non-short-circuiting policy evaluation',
        '  const deniedBy = [];',
        '  for (const pol of res.policies) {',
        '    if (!pol.allow(req)) deniedBy.push(pol.name);',
        '  }',
        '  if (deniedBy.length > 0) {',
        '    return { status: 403, deniedBy, budget: { ...res.budget } };',
        '  }',
        '  if (res.budget.maxConcurrent !== undefined && (req.activeInFlight ?? 0) >= res.budget.maxConcurrent) {',
        '    return {',
        '      status: 503,',
        '      retryAfterSec: res.budget.retryAfterSec ?? 0,',
        '      budget: { ...res.budget },',
        '    };',
        '  }',
        '  if (res.kind === "route") {',
        '    return { status: 200, body: res.route.handler(req) };',
        '  }',
        '  const target = res.mount.target;',
        '  const subReq = { ...req, path: res.subPath };',
        '  if (target instanceof ChainHandler) {',
        '    return target.invoke(subReq, (ep, innerReq) => {',
        '      if (ep instanceof Router) return dispatchRequest(ep, innerReq);',
        '      if (typeof ep === "function") return { status: 200, body: ep(innerReq) };',
        '      return { status: 200 };',
        '    });',
        '  }',
        '  if (typeof target === "function") {',
        '    return { status: 200, body: target(subReq) };',
        '  }',
        '  return { status: 200 };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { resolveRouterTree } from './shared.mjs';",
        '',
        'export function explainRoute(router, method, path) {',
        '  const mUp = String(method ?? "GET").toUpperCase();',
        '  const res = resolveRouterTree(router, mUp, path);',
        '  return {',
        '    matched: res.matched,',
        '    status: res.status,',
        '    method: mUp,',
        '    path,',
        '    pattern: res.pattern,',
        '    mountChain: res.mountChain,',
        '    opaqueMount: res.opaqueMount,',
        '    allowedMethods: res.allowedMethods,',
        '    policyNames: res.policies.map((p) => p.name),',
        '    budget: { ...res.budget },',
        '  };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { explainRoute } from '../core/secondary.mjs';",
        '',
        'export function auditMountedRoutes(router, probes = []) {',
        '  return probes.map((p) => {',
        '    const exp = explainRoute(router, p.method, p.path);',
        '    return {',
        '      method: exp.method,',
        '      path: exp.path,',
        '      matched: exp.matched,',
        '      status: exp.status,',
        '      pattern: exp.pattern,',
        '      mountChain: exp.mountChain,',
        '      opaqueMount: exp.opaqueMount,',
        '      policyNames: exp.policyNames,',
        '      budget: exp.budget,',
        '    };',
        '  });',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const r = new mod.Router();
      r.get('/ping', () => 'pong');
      assert.equal(mod.dispatchRequest(r, { method: 'GET', path: '/ping' }).body, 'pong');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          const seen = [];
          const root = new mod.Router()
            .usePolicy({ name: 'p1', allow: () => { seen.push('p1'); return false; } })
            .usePolicy({ name: 'p2', allow: () => { seen.push('p2'); return false; } });
          const sub = new mod.Router().disablePolicy('p1');
          const leaf = new mod.Router().usePolicy({ name: 'p1', allow: () => { seen.push('p1_leaf'); return false; } });
          leaf.get('/data', () => 'secret');
          sub.mount('/leaf', leaf);
          root.mount('/sub', sub);
          const res = mod.dispatchRequest(root, { method: 'GET', path: '/sub/leaf/data' });
          assert.equal(res.status, 403);
          assert.deepEqual(res.deniedBy, ['p2', 'p1']);
          assert.deepEqual(seen, ['p2', 'p1_leaf']);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          const root = new mod.Router().useBudget({ maxConcurrent: 5, timeoutMs: 2000, retryAfterSec: 1.5 });
          const child = new mod.Router().useBudget({ maxConcurrent: 2 });
          child.get('/work', () => 'done');
          root.mount('/api', child);
          assert.throws(() => child.useBudget({ maxConcurrent: 0 }), (e) => e.code === 'INVALID_BUDGET');
          const blocked = mod.dispatchRequest(root, { method: 'GET', path: '/api/work', activeInFlight: 2 });
          assert.equal(blocked.status, 503);
          assert.equal(blocked.retryAfterSec, 1.5);
          assert.deepEqual(blocked.budget, { maxConcurrent: 2, timeoutMs: 2000, retryAfterSec: 1.5 });
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Exact Chi opaque ChainHandler boundary!
          const root = new mod.Router()
            .usePolicy({ name: 'root-allow', allow: () => true })
            .useBudget({ maxConcurrent: 5, timeoutMs: 2000, retryAfterSec: 1.5 });
          const inner = new mod.Router()
            .usePolicy({ name: 'inner-deny', allow: () => false })
            .useBudget({ maxConcurrent: 1 });
          inner.get('/inner', () => 'ok');
          let mwRan = 0;
          const chain = new mod.ChainHandler([(req, next) => { mwRan += 1; return next(); }], inner);
          root.mount('/wrapped', chain);

          const exp = mod.explainRoute(root, 'GET', '/wrapped/inner');
          assert.equal(exp.matched, true);
          assert.equal(exp.opaqueMount, true);
          assert.equal(exp.pattern, '/wrapped/*');
          assert.deepEqual(exp.mountChain, ['/wrapped']);
          assert.deepEqual(exp.policyNames, ['root-allow']);
          assert.deepEqual(exp.budget, { maxConcurrent: 5, timeoutMs: 2000, retryAfterSec: 1.5 });

          const disp = mod.dispatchRequest(root, { method: 'GET', path: '/wrapped/inner' });
          assert.equal(mwRan, 1);
          assert.equal(disp.status, 403);
          assert.deepEqual(disp.deniedBy, ['inner-deny']);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          let handlerCalls = 0;
          const r = new mod.Router();
          r.post('/items', () => { handlerCalls += 1; return 'created'; });
          const m405 = mod.explainRoute(r, 'GET', '/items');
          assert.equal(m405.matched, false);
          assert.equal(m405.status, 405);
          assert.deepEqual(m405.allowedMethods, ['POST']);
          assert.equal(handlerCalls, 0);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const root = new mod.Router().usePolicy({ name: 'auth', allow: () => true }).useBudget({ timeoutMs: 1000 });
          const sub = new mod.Router().useBudget({ maxConcurrent: 3 });
          sub.get('/users', () => []);
          root.mount('/v1', sub);
          const probes = [{ method: 'get', path: '/v1/users' }];
          const snap = structuredClone(probes);
          const out = mod.auditMountedRoutes(root, probes);
          assert.deepEqual(probes, snap);
          assert.equal(out[0].pattern, '/v1/users');
          assert.equal(out[0].opaqueMount, false);
          assert.deepEqual(out[0].budget, { timeoutMs: 1000, maxConcurrent: 3 });
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (Chi review-spoil mutant!): unwraps ChainHandler.endpoint into sub-router instead of keeping opaque!
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'if (m.target && m.target.isDirectRouter === true) {',
            'const unwrapped = m.target instanceof ChainHandler ? m.target.endpoint : m.target;\n    if (unwrapped && unwrapped.isDirectRouter === true) { m.target = unwrapped;',
          ),
        },
        // Mutant 2 (sibling CLI inspect.mjs missed!)
        {
          ...ref,
          'src/core/shared.mjs': `${ref['src/core/shared.mjs']}\nexport function rawLookupTarget(router, method, path) { const exact = router.routes.find((r) => r.method === method && r.path === path); if (exact) return { kind: "route", route: exact, mountChain: [] }; for (const m of router.mounts) if (path === m.prefix || path.startsWith(m.prefix + "/")) return { kind: "mount", mount: m, mountChain: [m.prefix] }; return null; }\n`,
          'src/cli/inspect.mjs': this.files['src/cli/inspect.mjs'],
        },
        // Mutant 3 (child budget wipes intermediate retryAfterSec)
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'const budget = { ...state.budget, ...router.budget };',
            'const budget = Object.keys(router.budget).length ? { ...router.budget } : { ...state.budget };',
          ),
        },
      ];
    },
  }),

  // 2. OPA-inspired: 3-layer bundle visibility, hidden-rule conflict elimination, rootless manifest ownership,
  // and 3 sibling entrypoints (`src/core/primary.mjs` store, `src/core/secondary.mjs` repl, `src/cli/inspect.mjs` deps)!
  buildPrsiBrownfieldTask({
    id: 'prsi-02-layered-bundle-cli-entrypoints',
    title: 'Three-Layer Bundle Shadowing Across Store, Evaluator & CLI Dependency Inspector',
    requiredExports: ['BundleStore', 'evaluateLayeredRule', 'analyzeRuleDependencies'],
    typesDts: [
      'export declare class BundleStore { constructor(); }',
      'export declare function evaluateLayeredRule(bundles: object[], rulePath: string): object;',
      'export declare function analyzeRuleDependencies(bundles: object[], rulePath: string): object;',
    ].join('\n'),
    specMarkdown: `# Three-Layer Bundle Shadowing Across Store, Evaluator & CLI Dependency Inspector

## Overview
This repository loads policy bundles across **three ordered layers** (\`layer: "low" | "peer" | "top"\`, default \`"peer"\`) across three sibling entry points that currently all call \`collectRawBundleModules(bundles)\` in \`src/core/shared.mjs\`:
1. \`BundleStore\` (\`src/core/primary.mjs\`) — incremental activation/deactivation of bundles with root ownership.
2. \`evaluateLayeredRule(bundles, rulePath)\` (\`src/core/secondary.mjs\`) — ad-hoc multi-bundle rule evaluation.
3. \`analyzeRuleDependencies(bundles, rulePath)\` (\`src/cli/inspect.mjs\`) — CLI \`deps\` analyzer computing transitive rule & data dependencies of \`rulePath\`.

Currently, all three copy every bundle's raw rules and data straight into a flat map via \`collectRawBundleModules\`, causing spurious path-conflict errors when a higher layer (\`"top"\` > \`"peer"\` > \`"low"\`) shadows a lower layer's rule or object tree, and failing to handle rootless manifests (\`roots: null\` / omitted = owns \`""\` everything).

## Requirements

### REQ-1: Root Ownership & Disjoint Peer Conflict Check
- Each bundle is \`{ name, layer?: "low" | "peer" | "top", roots?: string[] | null, data?: object, rules?: Array<{ path: string, value?: unknown, refs?: string[] }> }\` (default \`layer = "peer"\`).
- Root normalization: \`roots == null\` (omitted or \`null\`) means the bundle owns \`[""]\` (the entire namespace!). Note: \`roots: []\` (explicit empty array) owns nothing.
- Every rule \`path\` (dot-separated, e.g. \`"shop.tariff"\` or \`"shop.tariff.rate"\`) and top-level data path in a bundle MUST fall under one of that bundle's own roots (prefix match on path segments; \`""\` matches all); otherwise throw \`PolicyError("OUTSIDE_BUNDLE_ROOTS")\`.
- Two bundles in the **SAME** layer (\`a.layer === b.layer\`) whose owned roots overlap (one root equals or is a segment-prefix of the other) MUST throw \`PolicyError("PEER_ROOT_CONFLICT")\`! Bundles in **different** layers MAY freely overlap roots!

### REQ-2: Higher-Layer Shadowing Eliminates Hidden Rule/Package Path Conflicts
- Precedence is strictly \`"top"\` > \`"peer"\` > \`"low"\`.
- Within any owned root \`R\` of a higher-layer bundle \`H\`, **all** lower-layer rules and data under \`R\` are **completely hidden (shadowed)** by \`H\` — EXCEPT empty data sub-objects \`{}\`, which are NOT items and hide nothing! Wait — be precise:
  - Owned root hiding operates at the **bundle root \`R\` level**: when higher-layer bundle \`H\` owns root \`R\` (e.g. \`"shop.tariff"\`), every lower-layer rule and data item under \`R\` (such as lower \`rule "shop.tariff"\` when \`H\` defines \`rule "shop.tariff.rate"\`, or vice versa!) is hidden before conflict checking and compilation!
  - Empty objects \`{}\` inside \`data\` contribute zero leaf data items (so an empty \`data: { shop: {} }\` under a broader root \`"shop"\` does NOT create a leaf conflict with a rule \`"shop.total"\` in the **same** bundle!).
- Within the **visible** merged rules/data (after higher-layer root hiding), if one visible rule path is a strict prefix of another visible rule/data leaf path (e.g., \`"shop.tariff"\` AND \`"shop.tariff.rate"\` both visible in the same winning layer), throw \`PolicyError("VISIBLE_PATH_CONFLICT")\`.

### REQ-3: CLI Dependency Inspector Parity (\`analyzeRuleDependencies\` in \`src/cli/inspect.mjs\`)
- \`analyzeRuleDependencies(bundles, rulePath)\` MUST use the **exact same** layered root validation, peer-conflict check, higher-layer hiding (so hidden lower-layer conflicting rules like \`low\` \`shop.tariff\` vs \`top\` \`shop.tariff.rate\` NEVER trigger a conflict!), and visible-conflict check!
- Traces \`refs\` transitively from visible \`rulePath\` across visible rules and visible data leaves, returning \`{ target: rulePath, resolvedFromBundle: winningBundleName, baseDataDeps: sortedPaths[], ruleDeps: sortedPaths[] }\` (throwing \`PolicyError("RULE_NOT_FOUND")\` if \`rulePath\` is not visible).

### REQ-4: Stateful \`BundleStore\` Incremental \`activate\` & \`deactivate\` Rollback Safety
- \`store = new BundleStore()\`:
  - \`store.activate(bundle)\` validates and activates \`bundle\` (replacing an existing bundle of the same \`name\` if re-activated). If validation or visible conflict check fails, \`store\` MUST roll back atomically so previously active bundles and queries remain completely intact!
  - \`store.deactivate(bundleName)\` removes \`bundleName\` (including rootless \`""\` bundles!) and restores visibility of any lower-layer rules/data previously shadowed by \`bundleName\`!
  - \`store.query(rulePath)\` evaluates \`rulePath\` over currently active bundles.

### REQ-5: Evaluator Value Resolution (\`evaluateLayeredRule\` & \`store.query\`)
- Evaluating a visible rule returns \`{ value, bundle: winningBundleName, layer }\`: if \`rule.compute(ctx)\` function is provided, calls \`rule.compute((refPath) => resolvePath(refPath))\`; otherwise returns \`rule.value\`, resolving visible rule/data paths deterministically without mutating input bundles.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      '// Shared raw module collector (BUG: ignores layers, root hiding, and rootless manifests!)',
      'export function collectRawBundleModules(bundles) {',
      '  const rules = new Map();',
      '  const data = {};',
      '  for (const b of bundles) {',
      '    Object.assign(data, b.data || {});',
      '    for (const r of b.rules || []) {',
      '      rules.set(r.path, { ...r, bundle: b.name, layer: b.layer || "peer" });',
      '    }',
      '  }',
      '  return { rules, data };',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { collectRawBundleModules } from './shared.mjs';",
      '',
      'export class BundleStore {',
      '  constructor() { this.bundles = new Map(); }',
      '  activate(bundle) { this.bundles.set(bundle.name, bundle); }',
      '  deactivate(name) { this.bundles.delete(name); }',
      '  query(rulePath) {',
      '    const { rules } = collectRawBundleModules([...this.bundles.values()]);',
      '    const hit = rules.get(rulePath);',
      '    return hit ? { value: hit.value, bundle: hit.bundle, layer: hit.layer } : null;',
      '  }',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { collectRawBundleModules } from './shared.mjs';",
      '',
      'export function evaluateLayeredRule(bundles, rulePath) {',
      '  const { rules } = collectRawBundleModules(bundles);',
      '  const hit = rules.get(rulePath);',
      '  return hit ? { value: hit.value, bundle: hit.bundle, layer: hit.layer } : null;',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { collectRawBundleModules } from '../core/shared.mjs';",
      '',
      'export function analyzeRuleDependencies(bundles, rulePath) {',
      '  const { rules } = collectRawBundleModules(bundles);',
      '  const hit = rules.get(rulePath);',
      '  return {',
      '    target: rulePath,',
      '    resolvedFromBundle: hit?.bundle ?? null,',
      '    baseDataDeps: [],',
      '    ruleDeps: [...(hit?.refs || [])].sort(),',
      '  };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { BundleStore } from './core/primary.mjs';",
      "export { evaluateLayeredRule } from './core/secondary.mjs';",
      "export { analyzeRuleDependencies } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { BundleStore } from '../src/index.mjs';",
      '',
      "test('single peer bundle activates and answers basic rule query', () => {",
      '  const store = new BundleStore();',
      '  store.activate({ name: "base", roots: ["auth"], rules: [{ path: "auth.allow", value: true }] });',
      '  assert.deepEqual(store.query("auth.allow"), { value: true, bundle: "base", layer: "peer" });',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { BundleStore, evaluateLayeredRule } from '../../src/index.mjs';",
      '',
      "test('upstream issue: re-activating same bundle name replaces its rule definitions cleanly', () => {",
      '  const store = new BundleStore();',
      '  store.activate({ name: "app", roots: ["app"], rules: [{ path: "app.v", value: 1 }] });',
      '  store.activate({ name: "app", roots: ["app"], rules: [{ path: "app.v", value: 2 }] });',
      '  assert.equal(store.query("app.v").value, 2);',
      '  assert.equal(evaluateLayeredRule([{ name: "app", roots: ["app"], rules: [{ path: "app.v", value: 3 }] }], "app.v").value, 3);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'const LAYER_RANK = { low: 0, peer: 1, top: 2 };',
        '',
        'function normalizePath(p) {',
        '  return String(p ?? "").trim().replace(/^\\.+|\\.+$/g, "");',
        '}',
        '',
        'export function pathUnderRoot(path, root) {',
        '  const p = normalizePath(path);',
        '  const r = normalizePath(root);',
        '  if (r === "") return true;',
        '  return p === r || p.startsWith(`${r}.`);',
        '}',
        '',
        'export function rootsOverlap(r1, r2) {',
        '  return pathUnderRoot(r1, r2) || pathUnderRoot(r2, r1);',
        '}',
        '',
        'function flattenDataLeaves(obj, prefix = "", out = []) {',
        '  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {',
        '    if (prefix) out.push({ path: prefix, value: obj });',
        '    return out;',
        '  }',
        '  const keys = Object.keys(obj);',
        '  if (keys.length === 0) return out; // Empty objects `{}` are not items and hide nothing!',
        '  for (const k of keys) {',
        '    const next = prefix ? `${prefix}.${k}` : k;',
        '    flattenDataLeaves(obj[k], next, out);',
        '  }',
        '  return out;',
        '}',
        '',
        'export function compileLayeredBundles(bundles = []) {',
        '  const normalized = bundles.map((b) => {',
        '    const layer = b.layer ?? "peer";',
        '    if (!(layer in LAYER_RANK)) throw new PolicyError("INVALID_LAYER", `Unknown layer ${layer}`);',
        '    const roots = b.roots == null ? [""] : b.roots.map(normalizePath);',
        '    const dataLeaves = flattenDataLeaves(b.data ?? {});',
        '    const rules = (b.rules ?? []).map((r) => ({ ...r, path: normalizePath(r.path) }));',
        '    for (const item of [...dataLeaves, ...rules]) {',
        '      if (!roots.some((rt) => pathUnderRoot(item.path, rt))) {',
        '        throw new PolicyError("OUTSIDE_BUNDLE_ROOTS", `${item.path} outside roots of ${b.name}`);',
        '      }',
        '    }',
        '    return { name: b.name, layer, rank: LAYER_RANK[layer], roots, dataLeaves, rules };',
        '  });',
        '',
        '  for (let i = 0; i < normalized.length; i += 1) {',
        '    for (let j = i + 1; j < normalized.length; j += 1) {',
        '      const a = normalized[i];',
        '      const b = normalized[j];',
        '      if (a.layer !== b.layer) continue;',
        '      for (const ra of a.roots) {',
        '        for (const rb of b.roots) {',
        '          if (rootsOverlap(ra, rb)) {',
        '            throw new PolicyError("PEER_ROOT_CONFLICT", `Overlapping roots in layer ${a.layer}: ${a.name} vs ${b.name}`);',
        '          }',
        '        }',
        '      }',
        '    }',
        '  }',
        '',
        '  const visibleRules = new Map();',
        '  const visibleData = new Map();',
        '  const isHiddenByHigher = (itemPath, rank) =>',
        '    normalized.some((other) => other.rank > rank && other.roots.some((rt) => pathUnderRoot(itemPath, rt)));',
        '',
        '  for (const b of normalized) {',
        '    for (const dl of b.dataLeaves) {',
        '      if (isHiddenByHigher(dl.path, b.rank)) continue;',
        '      visibleData.set(dl.path, { ...dl, bundle: b.name, layer: b.layer });',
        '    }',
        '    for (const r of b.rules) {',
        '      if (isHiddenByHigher(r.path, b.rank)) continue;',
        '      visibleRules.set(r.path, { ...r, bundle: b.name, layer: b.layer });',
        '    }',
        '  }',
        '',
        '  const allVisiblePaths = [...visibleRules.keys(), ...visibleData.keys()];',
        '  // Also check exact same path defined as both rule and data!',
        '  for (const rp of visibleRules.keys()) {',
        '    if (visibleData.has(rp)) {',
        '      throw new PolicyError("VISIBLE_PATH_CONFLICT", `Rule and data share path ${rp}`);',
        '    }',
        '  }',
        '  for (let i = 0; i < allVisiblePaths.length; i += 1) {',
        '    for (let j = 0; j < allVisiblePaths.length; j += 1) {',
        '      if (i === j) continue;',
        '      const p1 = allVisiblePaths[i];',
        '      const p2 = allVisiblePaths[j];',
        '      if (p2.startsWith(`${p1}.`)) {',
        '        throw new PolicyError("VISIBLE_PATH_CONFLICT", `Visible path conflict: ${p1} vs ${p2}`);',
        '      }',
        '    }',
        '  }',
        '',
        '  const evalPath = (targetPath, visiting = new Set()) => {',
        '    const p = normalizePath(targetPath);',
        '    if (visiting.has(p)) throw new PolicyError("RULE_CYCLE", `Cycle at ${p}`);',
        '    if (visibleRules.has(p)) {',
        '      const r = visibleRules.get(p);',
        '      const nextVisit = new Set(visiting);',
        '      nextVisit.add(p);',
        '      const val = typeof r.compute === "function" ? r.compute((ref) => evalPath(ref, nextVisit).value) : r.value;',
        '      return { found: true, kind: "rule", value: val, bundle: r.bundle, layer: r.layer };',
        '    }',
        '    if (visibleData.has(p)) {',
        '      const d = visibleData.get(p);',
        '      return { found: true, kind: "data", value: d.value, bundle: d.bundle, layer: d.layer };',
        '    }',
        '    return { found: false };',
        '  };',
        '',
        '  return { visibleRules, visibleData, evalPath };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { compileLayeredBundles } from './shared.mjs';",
        '',
        'export class BundleStore {',
        '  constructor() {',
        '    this.bundles = new Map();',
        '    this.compiled = compileLayeredBundles([]);',
        '  }',
        '  activate(bundle) {',
        '    const nextMap = new Map(this.bundles);',
        '    nextMap.set(bundle.name, structuredCloneWithoutFns(bundle));',
        '    const nextCompiled = compileLayeredBundles([...nextMap.values()]);',
        '    this.bundles = nextMap;',
        '    this.compiled = nextCompiled;',
        '  }',
        '  deactivate(name) {',
        '    if (!this.bundles.has(name)) return false;',
        '    const nextMap = new Map(this.bundles);',
        '    nextMap.delete(name);',
        '    this.compiled = compileLayeredBundles([...nextMap.values()]);',
        '    this.bundles = nextMap;',
        '    return true;',
        '  }',
        '  query(rulePath) {',
        '    const res = this.compiled.evalPath(rulePath);',
        '    if (!res.found) return null;',
        '    return { value: res.value, bundle: res.bundle, layer: res.layer };',
        '  }',
        '}',
        '',
        'function structuredCloneWithoutFns(b) {',
        '  return {',
        '    ...b,',
        '    roots: b.roots == null ? b.roots : [...b.roots],',
        '    data: b.data ? structuredClone(b.data) : undefined,',
        '    rules: (b.rules ?? []).map((r) => ({ ...r, refs: r.refs ? [...r.refs] : undefined })),',
        '  };',
        '}',
        'void PolicyError;',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { compileLayeredBundles } from './shared.mjs';",
        '',
        'export function evaluateLayeredRule(bundles, rulePath) {',
        '  const compiled = compileLayeredBundles(bundles);',
        '  const res = compiled.evalPath(rulePath);',
        '  if (!res.found) return null;',
        '  return { value: res.value, bundle: res.bundle, layer: res.layer };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { compileLayeredBundles } from '../core/shared.mjs';",
        '',
        'export function analyzeRuleDependencies(bundles, rulePath) {',
        '  const compiled = compileLayeredBundles(bundles);',
        '  const rootRule = compiled.visibleRules.get(rulePath);',
        '  if (!rootRule) throw new PolicyError("RULE_NOT_FOUND", `Visible rule not found: ${rulePath}`);',
        '  const ruleDeps = new Set();',
        '  const baseDataDeps = new Set();',
        '  const queue = [...(rootRule.refs ?? [])];',
        '  const visited = new Set([rulePath]);',
        '  while (queue.length > 0) {',
        '    const ref = queue.shift();',
        '    if (visited.has(ref)) continue;',
        '    visited.add(ref);',
        '    if (compiled.visibleRules.has(ref)) {',
        '      ruleDeps.add(ref);',
        '      for (const sub of compiled.visibleRules.get(ref).refs ?? []) queue.push(sub);',
        '    } else if (compiled.visibleData.has(ref)) {',
        '      baseDataDeps.add(ref);',
        '    } else {',
        '      for (const dp of compiled.visibleData.keys()) {',
        '        if (dp.startsWith(`${ref}.`)) baseDataDeps.add(dp);',
        '      }',
        '    }',
        '  }',
        '  return {',
        '    target: rulePath,',
        '    resolvedFromBundle: rootRule.bundle,',
        '    baseDataDeps: [...baseDataDeps].sort(),',
        '    ruleDeps: [...ruleDeps].sort(),',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const store = new mod.BundleStore();
      store.activate({ name: 'p', roots: ['a'], rules: [{ path: 'a.x', value: 42 }] });
      assert.equal(store.query('a.x').value, 42);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          assert.throws(
            () => mod.evaluateLayeredRule([{ name: 'b1', roots: ['shop'], rules: [{ path: 'other.x', value: 1 }] }], 'other.x'),
            (e) => e.code === 'OUTSIDE_BUNDLE_ROOTS',
          );
          assert.throws(
            () =>
              mod.evaluateLayeredRule(
                [
                  { name: 'p1', layer: 'peer', roots: ['shop'], rules: [{ path: 'shop.a', value: 1 }] },
                  { name: 'p2', layer: 'peer', roots: null, rules: [{ path: 'global.b', value: 2 }] },
                ],
                'shop.a',
              ),
            (e) => e.code === 'PEER_ROOT_CONFLICT',
          );
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Exact OPA req-2-rule-names scenario: low has `shop.tariff` scalar rule, top owns `shop.tariff` with `shop.tariff.rate`!
          const bundles = [
            { name: 'low-b', layer: 'low', roots: ['shop'], data: { shop: {} }, rules: [{ path: 'shop.tariff', value: 10 }] },
            { name: 'top-b', layer: 'top', roots: ['shop.tariff'], rules: [{ path: 'shop.tariff.rate', value: 25 }] },
            {
              name: 'peer-b',
              layer: 'peer',
              roots: ['shop.total'],
              rules: [{ path: 'shop.total', refs: ['shop.tariff.rate'], compute: (get) => get('shop.tariff.rate') * 2 }],
            },
          ];
          const res = mod.evaluateLayeredRule(bundles, 'shop.total');
          assert.equal(res.value, 50);
          assert.throws(
            () =>
              mod.evaluateLayeredRule(
                [{ name: 'bad', layer: 'top', roots: ['shop'], rules: [{ path: 'shop.tariff', value: 1 }, { path: 'shop.tariff.rate', value: 2 }] }],
                'shop.tariff',
              ),
            (e) => e.code === 'VISIBLE_PATH_CONFLICT',
          );
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Sibling CLI `analyzeRuleDependencies` (`opa deps -b low -b peer -b top`)!
          const bundles = [
            { name: 'low-b', layer: 'low', roots: ['shop'], rules: [{ path: 'shop.tariff', value: 10, refs: ['shop.old_dead'] }] },
            { name: 'top-b', layer: 'top', roots: ['shop.tariff'], data: { shop: { tariff: { base: 5 } } }, rules: [{ path: 'shop.tariff.rate', value: 25, refs: ['shop.tariff.base'] }] },
            { name: 'peer-b', layer: 'peer', roots: ['shop.total'], rules: [{ path: 'shop.total', value: 50, refs: ['shop.tariff.rate'] }] },
          ];
          const deps = mod.analyzeRuleDependencies(bundles, 'shop.total');
          assert.equal(deps.resolvedFromBundle, 'peer-b');
          assert.deepEqual(deps.ruleDeps, ['shop.tariff.rate']);
          assert.deepEqual(deps.baseDataDeps, ['shop.tariff.base']);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const store = new mod.BundleStore();
          store.activate({ name: 'low', layer: 'low', roots: ['cfg'], rules: [{ path: 'cfg.mode', value: 'low' }] });
          // Rootless top bundle shadows everything, then deactivation restores low!
          store.activate({ name: 'top-all', layer: 'top', roots: null, rules: [{ path: 'cfg.mode', value: 'top' }] });
          assert.equal(store.query('cfg.mode').value, 'top');
          // Failed activation must roll back cleanly
          assert.throws(
            () => store.activate({ name: 'conflict-top', layer: 'top', roots: ['cfg'], rules: [{ path: 'cfg.x', value: 1 }] }),
            (e) => e.code === 'PEER_ROOT_CONFLICT',
          );
          assert.equal(store.query('cfg.mode').value, 'top');
          store.deactivate('top-all');
          assert.equal(store.query('cfg.mode').value, 'low');
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const bundles = [
            { name: 'b1', layer: 'low', roots: ['tax'], data: { tax: { rate: 3 } } },
            { name: 'b2', layer: 'peer', roots: ['calc'], rules: [{ path: 'calc.out', compute: (get) => get('tax.rate') + 7 }] },
          ];
          const snap = JSON.stringify(bundles[0]);
          assert.equal(mod.evaluateLayeredRule(bundles, 'calc.out').value, 10);
          assert.equal(JSON.stringify(bundles[0]), snap);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (exact OPA Turn 148 sibling search miss!): store & evaluator updated, CLI `src/cli/inspect.mjs` forgotten!
        {
          ...ref,
          'src/core/shared.mjs': `${ref['src/core/shared.mjs']}\nexport function collectRawBundleModules(bundles) { const rules = new Map(); for (const b of bundles) for (const r of b.rules || []) rules.set(r.path, { ...r, bundle: b.name }); return { rules, data: {} }; }\n`,
          'src/cli/inspect.mjs': this.files['src/cli/inspect.mjs'],
        },
        // Mutant 2 (empty object `{}` not ignored -> false VISIBLE_PATH_CONFLICT)
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'if (keys.length === 0) return out;',
            'if (keys.length === 0) { if (prefix) out.push({ path: prefix, value: {} }); return out; }',
          ),
        },
        // Mutant 3 (rootless manifest `roots: null` not treated as `[""]`)
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'const roots = b.roots == null ? [""] : b.roots.map(normalizePath);',
            'const roots = (b.roots || []).map(normalizePath);',
          ),
        },
      ];
    },
  }),

  // 3. Conan-inspired: Local recipe dependency names (`knownAs`) interacting simultaneously with:
  // (a) transitive diamond `override: true`, (b) build-context `<host_version:...>` references,
  // (c) inside-recipe `dependencies` local lookup vs outside `CMakeDeps` generator filenames (`src/cli/inspect.mjs`).
  buildPrsiBrownfieldTask({
    id: 'prsi-03-local-alias-diamond-generator',
    title: 'Recipe Local Dependency Aliases Across Transitive Overrides, Build Context & CMake Generators',
    requiredExports: ['RecipeRegistry', 'resolveInstallGraph', 'renderRecipeView', 'generateCmakeFiles'],
    typesDts: [
      'export declare class RecipeRegistry { constructor(); }',
      'export declare function resolveInstallGraph(registry: RecipeRegistry, rootRef: string): object;',
      'export declare function renderRecipeView(graph: object, nodeRef: string): object;',
      'export declare function generateCmakeFiles(graph: object, nodeRef: string): string[];',
    ].join('\n'),
    specMarkdown: `# Recipe Local Dependency Aliases Across Transitive Overrides, Build Context & CMake Generators

## Overview
Recipes declare dependencies via \`requires: Array<{ ref: string, knownAs?: string, override?: boolean, visible?: boolean, buildContext?: boolean }>\`. Three modules consume recipe dependencies:
1. \`resolveInstallGraph(registry, rootRef)\` (\`src/core/primary.mjs\`) — resolves the host + build-tool dependency graph.
2. \`renderRecipeView(graph, nodeRef)\` (\`src/core/secondary.mjs\`) — builds a recipe's own \`dependencies\` lookup table (keyed by the recipe's local \`knownAs\` alias when declared!).
3. \`generateCmakeFiles(graph, nodeRef)\` (\`src/cli/inspect.mjs\`) — generates CMake config filenames for \`nodeRef\`'s dependencies.

## Requirements

### REQ-1: Scoped Local \`knownAs\` View vs Hidden Real Name Inside the Declaring Recipe
- When a recipe \`R\` declares \`{ ref: "zlib-ng/2.1", knownAs: "zlib" }\`:
  - Inside \`renderRecipeView(graph, R)\`:
    - \`view.byLocalName["zlib"]\` resolves to \`"zlib-ng/2.1"\` (or the overridden version; see REQ-2).
    - Looking up the real name \`"zlib-ng"\` directly in \`view.byLocalName\` MUST NOT exist UNLESS \`R\` ALSO has a separate unaliased visible dependency on \`zlib-ng\`!
    - If \`zlib-ng/2.1\` itself transitively depends on real \`zlib/1.3\` (\`visible !== false\`), \`R\`'s \`view.byLocalName["zlib"]\` STILL resolves to \`"zlib-ng/2.1"\` (direct \`knownAs\` wins for \`R\`'s local name \`"zlib"\`!), while \`view.transitiveHiddenByAlias["zlib"]\` records \`"zlib/1.3"\` and \`view.allResolvedRefs\` contains both \`"zlib-ng/2.1"\` and \`"zlib/1.3"\` sorted!
  - Duplicate local names within the same recipe's direct non-override \`requires\` throw \`PolicyError("DUPLICATE_LOCAL_NAME")\`.

### REQ-2: Consumer \`override: true\` Interaction With Downstream \`knownAs\` Aliases
- Upstream consumer overrides operate on **real package identities** (or consumer-level overrides):
  - Suppose \`app/1.0\` depends on \`mid/1.0\` AND declares \`{ ref: "zlib-ng/2.2", override: true }\`, while \`mid/1.0\` declared \`{ ref: "zlib-ng/2.1", knownAs: "zlib" }\` (or \`app/1.0\` overrides \`zlib/1.3\` -> \`zlib-ng/2.2\` via \`{ ref: "zlib-ng/2.2", overridesPackage: "zlib", override: true }\`):
  - \`mid/1.0\`'s local alias \`"zlib"\` MUST seamlessly resolve to the overridden target \`"zlib-ng/2.2"\` in BOTH \`resolveInstallGraph\` AND \`renderRecipeView(graph, "mid/1.0")\`!
  - An \`override: true\` entry does NOT add a direct edge if no downstream dependency uses that package; it only overrides transitive selections.

### REQ-3: Build-Context Tool Requirements & \`<host_version:ALIAS>\` Translation
- A dependency with \`buildContext: true\` (a build tool, e.g. \`protoc/1.0\`) may declare a requirement \`{ ref: "pb/<host_version:proto_alias>" }\` where the parent recipe declared a host dependency \`{ ref: "protobuf/3.21", knownAs: "proto_alias" }\` (or real name \`"protobuf"\` when \`<host_version:protobuf>\` is used!).
- \`resolveInstallGraph\` MUST translate \`<host_version:NAME>\` against BOTH the parent recipe's \`knownAs\` local aliases AND real resolved host package names in \`graph\` (resolving \`"pb/3.21"\` in \`registry\`); if neither matches a resolved host dependency or the target recipe is missing, throw \`PolicyError("UNRESOLVED_HOST_VERSION")\`.

### REQ-4: CMake Generator Filenames Respecting Recipe Local \`knownAs\` Names (\`generateCmakeFiles\`)
- \`generateCmakeFiles(graph, nodeRef)\` in \`src/cli/inspect.mjs\` generates sorted CMake config filenames for every visible host dependency of \`nodeRef\` (excluding \`buildContext: true\` tool deps unless \`visible: true\`):
  - For each direct dependency of \`nodeRef\` with \`knownAs: "MyZlib"\`, emit \`"\${knownAs}Config.cmake"\` and \`"\${knownAs}Targets.cmake"\` (using \`knownAs\` as the CMake package prefix — NOT the real upstream package name!).
  - For direct dependencies without \`knownAs\` (and visible transitive dependencies not shadowed by a \`knownAs\` name), use their real \`cmakeName\` (from recipe \`cmakeName ?? pascalCase(pkgName)\`), emitting \`"\${cmakeName}Config.cmake"\` and \`"\${cmakeName}Targets.cmake"\`.

### REQ-5: Unknown Package Refusal & Immutability
- Referencing a nonexistent \`pkg/version\` in \`registry\` throws \`PolicyError("RECIPE_NOT_FOUND")\`, and \`resolveInstallGraph\` / \`renderRecipeView\` / \`generateCmakeFiles\` never mutate registered recipe definitions.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      "import { PolicyError } from '../support/errors.mjs';",
      '',
      'export function parsePkgRef(ref) {',
      '  const idx = String(ref ?? "").indexOf("/");',
      '  if (idx <= 0 || idx === ref.length - 1) throw new PolicyError("INVALID_REF", `Bad ref ${ref}`);',
      '  return { pkg: ref.slice(0, idx), version: ref.slice(idx + 1), ref };',
      '}',
      '',
      'export function pascalCase(name) {',
      '  return String(name).split(/[-_]+/).filter(Boolean).map((s) => s[0].toUpperCase() + s.slice(1)).join("");',
      '}',
      '',
      'export function rawDirectDeps(recipe) {',
      '  return (recipe.requires || []).filter((r) => !r.override);',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { parsePkgRef, rawDirectDeps } from './shared.mjs';",
      '',
      'export class RecipeRegistry {',
      '  constructor() { this.recipes = new Map(); }',
      '  register(recipe) { this.recipes.set(recipe.ref, recipe); return this; }',
      '  get(ref) {',
      '    const r = this.recipes.get(ref);',
      '    if (!r) throw new PolicyError("RECIPE_NOT_FOUND", `Missing recipe ${ref}`);',
      '    return r;',
      '  }',
      '}',
      '',
      'export function resolveInstallGraph(registry, rootRef) {',
      '  const root = registry.get(rootRef);',
      '  const nodes = new Map([[rootRef, root]]);',
      '  for (const req of rawDirectDeps(root)) {',
      '    const dep = registry.get(req.ref);',
      '    nodes.set(req.ref, dep);',
      '  }',
      '  return { rootRef, nodes, parsePkgRef };',
      '}',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { parsePkgRef, rawDirectDeps } from './shared.mjs';",
      '',
      'export function renderRecipeView(graph, nodeRef) {',
      '  const recipe = graph.nodes.get(nodeRef);',
      '  const byLocalName = {};',
      '  for (const req of rawDirectDeps(recipe)) {',
      '    const { pkg } = parsePkgRef(req.ref);',
      '    byLocalName[req.knownAs || pkg] = req.ref;',
      '  }',
      '  return { byLocalName, transitiveHiddenByAlias: {}, allResolvedRefs: Object.values(byLocalName).sort() };',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { parsePkgRef, pascalCase, rawDirectDeps } from '../core/shared.mjs';",
      '',
      'export function generateCmakeFiles(graph, nodeRef) {',
      '  const recipe = graph.nodes.get(nodeRef);',
      '  const files = [];',
      '  for (const req of rawDirectDeps(recipe)) {',
      '    const { pkg } = parsePkgRef(req.ref);',
      '    const dep = graph.nodes.get(req.ref);',
      '    const base = dep?.cmakeName || pascalCase(pkg);',
      '    files.push(`${base}Config.cmake`, `${base}Targets.cmake`);',
      '  }',
      '  return files.sort();',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { RecipeRegistry, resolveInstallGraph } from './core/primary.mjs';",
      "export { renderRecipeView } from './core/secondary.mjs';",
      "export { generateCmakeFiles } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { RecipeRegistry, resolveInstallGraph, renderRecipeView } from '../src/index.mjs';",
      '',
      "test('basic direct dependency resolves in recipe view', () => {",
      '  const reg = new RecipeRegistry();',
      '  reg.register({ ref: "zlib/1.3", requires: [] });',
      '  reg.register({ ref: "app/1.0", requires: [{ ref: "zlib/1.3" }] });',
      '  const g = resolveInstallGraph(reg, "app/1.0");',
      '  assert.equal(renderRecipeView(g, "app/1.0").byLocalName.zlib, "zlib/1.3");',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { RecipeRegistry, resolveInstallGraph, generateCmakeFiles } from '../../src/index.mjs';",
      '',
      "test('upstream issue: custom recipe cmakeName is honored for unaliased dependencies', () => {",
      '  const reg = new RecipeRegistry();',
      '  reg.register({ ref: "zlib-ng/2.1", cmakeName: "ZLIBNG", requires: [] });',
      '  reg.register({ ref: "app/1.0", requires: [{ ref: "zlib-ng/2.1" }] });',
      '  const g = resolveInstallGraph(reg, "app/1.0");',
      '  assert.deepEqual(generateCmakeFiles(g, "app/1.0"), ["ZLIBNGConfig.cmake", "ZLIBNGTargets.cmake"]);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        '',
        'export function parsePkgRef(ref) {',
        '  const idx = String(ref ?? "").indexOf("/");',
        '  if (idx <= 0 || idx === ref.length - 1) throw new PolicyError("INVALID_REF", `Bad ref ${ref}`);',
        '  return { pkg: ref.slice(0, idx), version: ref.slice(idx + 1), ref };',
        '}',
        '',
        'export function pascalCase(name) {',
        '  return String(name).split(/[-_]+/).filter(Boolean).map((s) => s[0].toUpperCase() + s.slice(1)).join("");',
        '}',
        '',
        'export function substituteHostVersion(rawRef, hostVersionMap) {',
        '  const m = /^([^/]+)\\/<host_version:([^>]+)>$/.exec(String(rawRef ?? ""));',
        '  if (!m) return rawRef;',
        '  const [, depPkg, key] = m;',
        '  const ver = hostVersionMap.get(key);',
        '  if (!ver) throw new PolicyError("UNRESOLVED_HOST_VERSION", `Could not resolve <host_version:${key}> for ${depPkg}`);',
        '  return `${depPkg}/${ver}`;',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { parsePkgRef, substituteHostVersion } from './shared.mjs';",
        '',
        'export class RecipeRegistry {',
        '  constructor() { this.recipes = new Map(); }',
        '  register(recipe) {',
        '    this.recipes.set(recipe.ref, structuredClone(recipe));',
        '    return this;',
        '  }',
        '  get(ref) {',
        '    const r = this.recipes.get(ref);',
        '    if (!r) throw new PolicyError("RECIPE_NOT_FOUND", `Missing recipe ${ref}`);',
        '    return structuredClone(r);',
        '  }',
        '}',
        '',
        'export function resolveInstallGraph(registry, rootRef) {',
        '  const overrides = new Map();',
        '  const nodes = new Map();',
        '  const resolvedEdges = new Map();',
        '',
        '  function collectOverridesFromRoot(rec) {',
        '    for (const req of rec.requires ?? []) {',
        '      if (req.override) {',
        '        const parsed = parsePkgRef(req.ref);',
        '        const targetPkg = req.overridesPackage || parsed.pkg;',
        '        if (!overrides.has(targetPkg)) overrides.set(targetPkg, req.ref);',
        '      }',
        '    }',
        '  }',
        '',
        '  const rootRecipe = registry.get(rootRef);',
        '  collectOverridesFromRoot(rootRecipe);',
        '',
        '  function applyOverride(rawRef) {',
        '    const { pkg } = parsePkgRef(rawRef);',
        '    return overrides.get(pkg) ?? rawRef;',
        '  }',
        '',
        '  function resolveNode(ref, parentHostVersions = new Map(), inBuildContext = false) {',
        '    if (nodes.has(ref)) return;',
        '    const recipe = registry.get(ref);',
        '    nodes.set(ref, recipe);',
        '    collectOverridesFromRoot(recipe);',
        '',
        '    const directReqs = (recipe.requires ?? []).filter((r) => !r.override);',
        '    const seenLocal = new Set();',
        '    const localHostVersions = new Map(parentHostVersions);',
        '    const edges = [];',
        '',
        '    // First resolve host dependencies so <host_version:...> in buildContext tools sees them!',
        '    const ordered = [...directReqs].sort((a, b) => (a.buildContext ? 1 : 0) - (b.buildContext ? 1 : 0));',
        '    for (const req of ordered) {',
        '      const substituted = substituteHostVersion(req.ref, localHostVersions);',
        '      const effectiveRef = applyOverride(substituted);',
        '      const parsed = parsePkgRef(effectiveRef);',
        '      const localName = req.knownAs || parsed.pkg;',
        '      if (!req.buildContext) {',
        '        if (seenLocal.has(localName)) {',
        '          throw new PolicyError("DUPLICATE_LOCAL_NAME", `Duplicate local name ${localName} in ${ref}`);',
        '        }',
        '        seenLocal.add(localName);',
        '        localHostVersions.set(localName, parsed.version);',
        '        localHostVersions.set(parsed.pkg, parsed.version);',
        '      }',
        '      resolveNode(effectiveRef, localHostVersions, inBuildContext || Boolean(req.buildContext));',
        '      edges.push({',
        '        declaredRef: req.ref,',
        '        resolvedRef: effectiveRef,',
        '        knownAs: req.knownAs ?? null,',
        '        localName,',
        '        visible: req.visible !== false,',
        '        buildContext: Boolean(req.buildContext),',
        '      });',
        '    }',
        '    resolvedEdges.set(ref, edges);',
        '  }',
        '',
        '  resolveNode(rootRef);',
        '  return { rootRef, nodes, resolvedEdges };',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { parsePkgRef } from './shared.mjs';",
        '',
        'export function collectVisibleSubgraph(graph, nodeRef) {',
        '  const directEdges = graph.resolvedEdges.get(nodeRef) ?? [];',
        '  const direct = [];',
        '  const transitive = [];',
        '  const allRefs = new Set();',
        '',
        '  const queue = [];',
        '  for (const e of directEdges) {',
        '    if (e.buildContext && !e.visible) continue;',
        '    direct.push(e);',
        '    allRefs.add(e.resolvedRef);',
        '    if (!e.buildContext) queue.push(e.resolvedRef);',
        '  }',
        '',
        '  const visited = new Set([nodeRef, ...queue]);',
        '  while (queue.length > 0) {',
        '    const cur = queue.shift();',
        '    for (const sub of graph.resolvedEdges.get(cur) ?? []) {',
        '      if (sub.buildContext || !sub.visible) continue;',
        '      allRefs.add(sub.resolvedRef);',
        '      transitive.push(sub);',
        '      if (!visited.has(sub.resolvedRef)) {',
        '        visited.add(sub.resolvedRef);',
        '        queue.push(sub.resolvedRef);',
        '      }',
        '    }',
        '  }',
        '  return { direct, transitive, allResolvedRefs: [...allRefs].sort() };',
        '}',
        '',
        'export function renderRecipeView(graph, nodeRef) {',
        '  const { direct, transitive, allResolvedRefs } = collectVisibleSubgraph(graph, nodeRef);',
        '  const byLocalName = {};',
        '  const transitiveHiddenByAlias = {};',
        '  const directNames = new Set();',
        '',
        '  for (const e of direct) {',
        '    byLocalName[e.localName] = e.resolvedRef;',
        '    directNames.add(e.localName);',
        '  }',
        '  for (const t of transitive) {',
        '    const { pkg } = parsePkgRef(t.resolvedRef);',
        '    if (directNames.has(pkg)) {',
        '      if (byLocalName[pkg] !== t.resolvedRef) {',
        '        transitiveHiddenByAlias[pkg] = t.resolvedRef;',
        '      }',
        '    } else if (!(pkg in byLocalName)) {',
        '      byLocalName[pkg] = t.resolvedRef;',
        '    }',
        '  }',
        '  return { byLocalName, transitiveHiddenByAlias, allResolvedRefs };',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { parsePkgRef, pascalCase } from '../core/shared.mjs';",
        "import { collectVisibleSubgraph } from '../core/secondary.mjs';",
        '',
        'export function generateCmakeFiles(graph, nodeRef) {',
        '  const { direct, transitive } = collectVisibleSubgraph(graph, nodeRef);',
        '  const prefixes = new Set();',
        '  const claimedNames = new Set();',
        '',
        '  for (const e of direct) {',
        '    if (e.buildContext && !e.visible) continue;',
        '    if (e.knownAs) {',
        '      prefixes.add(e.knownAs);',
        '      claimedNames.add(e.knownAs.toLowerCase());',
        '    } else {',
        '      const rec = graph.nodes.get(e.resolvedRef);',
        '      const { pkg } = parsePkgRef(e.resolvedRef);',
        '      const base = rec?.cmakeName ?? pascalCase(pkg);',
        '      prefixes.add(base);',
        '      claimedNames.add(pkg.toLowerCase());',
        '    }',
        '  }',
        '  for (const t of transitive) {',
        '    const rec = graph.nodes.get(t.resolvedRef);',
        '    const { pkg } = parsePkgRef(t.resolvedRef);',
        '    if (claimedNames.has(pkg.toLowerCase())) continue;',
        '    const base = rec?.cmakeName ?? pascalCase(pkg);',
        '    prefixes.add(base);',
        '  }',
        '  const files = [];',
        '  for (const p of prefixes) {',
        '    files.push(`${p}Config.cmake`, `${p}Targets.cmake`);',
        '  }',
        '  return files.sort();',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const reg = new mod.RecipeRegistry();
      reg.register({ ref: 'z/1.0', requires: [] });
      reg.register({ ref: 'a/1.0', requires: [{ ref: 'z/1.0', knownAs: 'myz' }] });
      const g = mod.resolveInstallGraph(reg, 'a/1.0');
      assert.equal(mod.renderRecipeView(g, 'a/1.0').byLocalName.myz, 'z/1.0');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          // Exact Conan `names of an aliased dependency that is also transitive`!
          const reg = new mod.RecipeRegistry();
          reg.register({ ref: 'zlib/1.3', requires: [] });
          reg.register({ ref: 'zlib-ng/2.1', requires: [{ ref: 'zlib/1.3', visible: true }] });
          reg.register({ ref: 'app/1.0', requires: [{ ref: 'zlib-ng/2.1', knownAs: 'zlib' }] });
          const g = mod.resolveInstallGraph(reg, 'app/1.0');
          const view = mod.renderRecipeView(g, 'app/1.0');
          assert.equal(view.byLocalName.zlib, 'zlib-ng/2.1');
          assert.equal('zlib-ng' in view.byLocalName, false);
          assert.equal(view.transitiveHiddenByAlias.zlib, 'zlib/1.3');
          assert.deepEqual(view.allResolvedRefs, ['zlib-ng/2.1', 'zlib/1.3']);
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Consumer override interacting with downstream `knownAs`!
          const reg = new mod.RecipeRegistry();
          reg.register({ ref: 'zlib-ng/2.1', requires: [] });
          reg.register({ ref: 'zlib-ng/2.2', requires: [] });
          reg.register({ ref: 'mid/1.0', requires: [{ ref: 'zlib-ng/2.1', knownAs: 'zlib' }] });
          reg.register({
            ref: 'top/1.0',
            requires: [{ ref: 'mid/1.0' }, { ref: 'zlib-ng/2.2', override: true }],
          });
          const g = mod.resolveInstallGraph(reg, 'top/1.0');
          assert.equal(mod.renderRecipeView(g, 'mid/1.0').byLocalName.zlib, 'zlib-ng/2.2');
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Exact Conan `<host_version:ALIAS>` build-context tool interaction!
          const reg = new mod.RecipeRegistry();
          reg.register({ ref: 'protobuf/3.21', requires: [] });
          reg.register({ ref: 'pb/3.21', requires: [] });
          reg.register({ ref: 'protoc/1.0', requires: [{ ref: 'pb/<host_version:my_proto>' }] });
          reg.register({
            ref: 'service/1.0',
            requires: [
              { ref: 'protobuf/3.21', knownAs: 'my_proto' },
              { ref: 'protoc/1.0', buildContext: true, visible: false },
            ],
          });
          const g = mod.resolveInstallGraph(reg, 'service/1.0');
          assert.ok(g.nodes.has('pb/3.21'));
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          // Sibling CMakeDeps generator filenames with local names!
          const reg = new mod.RecipeRegistry();
          reg.register({ ref: 'zlib-ng/2.1', cmakeName: 'ZLIBNG', requires: [] });
          reg.register({ ref: 'app/1.0', requires: [{ ref: 'zlib-ng/2.1', knownAs: 'MyZlib' }] });
          const g = mod.resolveInstallGraph(reg, 'app/1.0');
          assert.deepEqual(mod.generateCmakeFiles(g, 'app/1.0'), ['MyZlibConfig.cmake', 'MyZlibTargets.cmake']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const reg = new mod.RecipeRegistry();
          assert.throws(() => mod.resolveInstallGraph(reg, 'missing/1.0'), (e) => e.code === 'RECIPE_NOT_FOUND');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (Conan `<host_version:ALIAS>` interaction missed: only maps real pkg name, forgets `knownAs`!)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'localHostVersions.set(localName, parsed.version);\n        localHostVersions.set(parsed.pkg, parsed.version);',
            'localHostVersions.set(parsed.pkg, parsed.version);',
          ),
        },
        // Mutant 2 (sibling CMake generator `cli/inspect.mjs` missed!)
        {
          ...ref,
          'src/core/shared.mjs': `${ref['src/core/shared.mjs']}\nexport function rawDirectDeps(r) { return (r.requires || []).filter((x) => !x.override); }\n`,
          'src/cli/inspect.mjs': this.files['src/cli/inspect.mjs'],
        },
        // Mutant 3 (transitive `zlib/1.3` overwrites direct `knownAs: "zlib"`!)
        {
          ...ref,
          'src/core/secondary.mjs': ref['src/core/secondary.mjs'].replace(
            'if (directNames.has(pkg)) {',
            'if (false && directNames.has(pkg)) {',
          ),
        },
      ];
    },
  }),

  // 4. MikroORM-inspired: Nested Unit-of-Work savepoint rollback interacting with:
  // (a) `onCreate` generated values withdrawn on rollback, (b) collection loaded BETWEEN flushes,
  // (c) composite/object primary key changesets in pre-existing `tests/issues/upstream-regression.test.mjs` (GH3737!),
  // and (d) sibling `inspectUnitOfWork` audit report (`src/cli/inspect.mjs`).
  buildPrsiBrownfieldTask({
    id: 'prsi-04-uow-nested-flush-rollback',
    title: 'Unit-of-Work Savepoint Rollback, Generated Value Withdrawal & Mid-Transaction Collection Loading',
    requiredExports: ['UnitOfWork', 'Collection', 'inspectUnitOfWork'],
    typesDts: [
      'export declare class Collection { constructor(owner: object, items?: object[]); }',
      'export declare class UnitOfWork { constructor(); }',
      'export declare function inspectUnitOfWork(uow: UnitOfWork): object;',
    ].join('\n'),
    specMarkdown: `# Unit-of-Work Savepoint Rollback, Generated Value Withdrawal & Mid-Transaction Collection Loading

## Overview
\`UnitOfWork\` manages entity persistence, \`onCreate\` generated properties, \`Collection\` wrappers, nested \`transactional(fn)\` savepoints, and \`inspectUnitOfWork(uow)\` (\`src/cli/inspect.mjs\`).

Currently:
- Rolling back a transaction fails to withdraw \`onCreate\` auto-generated properties assigned during flush/create, corrupts collections that were lazy-loaded **between** an outer flush and a failed inner savepoint, and mishandles entities with object/composite primary keys (\`extractEntityPk\` in \`src/core/shared.mjs\`, shared across \`primary.mjs\`, \`secondary.mjs\`, and \`cli/inspect.mjs\`).

## Requirements

### REQ-1: Nested Savepoint Rollback Restores Scalar Fields, Identity Map & Persistence State
- \`await uow.transactional(async (tx) => ...)\` supports arbitrarily nested savepoints:
  - Entities created inside a failed transaction/savepoint revert to unmanaged (\`uow.isManaged(entity) === false\`), while entities already managed before that savepoint remain managed and have their scalar properties restored to their exact pre-savepoint values.
  - Changes from a **succeeded** inner savepoint remain intact if the outer transaction commits, AND are rolled back cleanly if the outer transaction subsequently throws!

### REQ-2: Withdrawal of \`onCreate\` Generated Values on Rollback
- \`uow.create(meta, initialProps)\` accepts \`meta = { entityName, pkField?: string, onCreate?: Record<field, () => unknown> }\`:
  - Any \`onCreate\` field omitted (\`=== undefined\`) in \`initialProps\` is generated when \`flush()\` runs inside a transaction (or on \`flush()\`).
  - If the transaction/savepoint in which that entity's creation flush occurred **rolls back**, any auto-generated \`onCreate\` field that was \`undefined\` before that transaction MUST be withdrawn back to \`undefined\` on the caller's entity reference!
  - Conversely, if the entity creation was ALREADY committed in an earlier transaction (or outer frame before the failed inner savepoint), a later failed update savepoint MUST preserve its committed \`onCreate\` value!

### REQ-3: Collection Loaded Between Flushes & Caller Array Isolation
- \`new Collection(owner, initialItems?)\` starts initialized when \`initialItems\` is passed, or uninitialized (\`col.isInitialized() === false\`) when omitted; \`col.load(loaderItems)\` marks it initialized with a defensive clone of \`loaderItems\`, \`col.add(item)\` / \`col.remove(item)\` mutate items, and \`col.getItems()\` returns a defensive copy.
- **Mid-transaction load interaction (CRITICAL):** Suppose \`col\` starts **uninitialized** at the start of an outer transaction, \`col.load([item2, item4])\` runs + flushes after step 1, then an inner savepoint adds \`item5\` and **rolls back** (or adds \`item4, item5\` in outer after inner rollback):
  - Rolling back the inner savepoint MUST restore \`col\` to its exact pre-inner-savepoint initialized snapshot \`[item2, item4]\` (NOT reverting \`col\` to uninitialized or wiping items loaded before the inner savepoint!).
  - Rolling back the outer transaction (before which \`col\` was uninitialized) restores \`col.isInitialized() === false\`.

### REQ-4: Composite / Object Primary Key Compatibility Across All Three Entrypoints
- \`meta.pkField\` defaults to \`"id"\`. An entity's PK value \`entity[pkField]\` may be a primitive (\`string | number\`) OR a plain composite key object (e.g. \`{ tenantId: "t1", seq: 7 }\` or an object with \`.toPK()\` returning a string/object — NEVER crash attempting \`pk.getValue()\` on a plain object!).
- Serialization of PKs for identity maps, changesets, rollback snapshots (\`primary.mjs\`, \`secondary.mjs\`), AND \`inspectUnitOfWork(uow)\` (\`src/cli/inspect.mjs\`) MUST handle both primitive and composite/object PKs deterministically without throwing \`TypeError\`.

### REQ-5: CLI Inspector Parity (\`inspectUnitOfWork\` in \`src/cli/inspect.mjs\`)
- \`inspectUnitOfWork(uow)\` returns \`{ activeDepth, managedCount, managedKeys: sortedCanonicalKeys[], dirtyKeys: sortedCanonicalKeys[] }\` reflecting live post-flush / post-rollback state accurately across both primitive and composite PKs.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      '// Shared PK serializer used across UnitOfWork, RollbackManager, and CLI inspector',
      'export function serializeEntityKey(entityName, pkVal) {',
      '  if (pkVal && typeof pkVal === "object") {',
      '    if (typeof pkVal.toPK === "function") return `${entityName}:${JSON.stringify(pkVal.toPK())}`;',
      '    return `${entityName}:${JSON.stringify(pkVal)}`;',
      '  }',
      '  return `${entityName}:${String(pkVal)}`;',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { serializeEntityKey } from './shared.mjs';",
      "import { Collection } from './secondary.mjs';",
      '',
      'export class UnitOfWork {',
      '  constructor() {',
      '    this.managed = new Map();',
      '    this.activeDepth = 0;',
      '  }',
      '  create(meta, props = {}) {',
      '    const entity = { ...props };',
      '    Object.defineProperty(entity, "__meta", { value: meta, enumerable: false, configurable: true });',
      '    return entity;',
      '  }',
      '  persist(entity) {',
      '    const meta = entity.__meta || { entityName: "Entity", pkField: "id" };',
      '    const pkField = meta.pkField || "id";',
      '    const key = serializeEntityKey(meta.entityName, entity[pkField]);',
      '    this.managed.set(key, entity);',
      '    return this;',
      '  }',
      '  isManaged(entity) {',
      '    return [...this.managed.values()].includes(entity);',
      '  }',
      '  flush() {',
      '    for (const entity of this.managed.values()) {',
      '      const meta = entity.__meta;',
      '      if (meta?.onCreate) {',
      '        for (const [field, fn] of Object.entries(meta.onCreate)) {',
      '          if (entity[field] === undefined) entity[field] = fn();',
      '        }',
      '      }',
      '    }',
      '  }',
      '  async transactional(fn) {',
      '    this.activeDepth += 1;',
      '    try {',
      '      const res = await fn(this);',
      '      this.flush();',
      '      return res;',
      '    } finally {',
      '      this.activeDepth -= 1;',
      '    }',
      '  }',
      '}',
      'export { Collection };',
    ].join('\n') + '\n',
    headCoreSecondary: [
      'export class Collection {',
      '  constructor(owner, initialItems) {',
      '    this.owner = owner;',
      '    this.initialized = Array.isArray(initialItems);',
      '    this.items = Array.isArray(initialItems) ? [...initialItems] : [];',
      '  }',
      '  isInitialized() { return this.initialized; }',
      '  load(items) { this.initialized = true; this.items = [...items]; return this; }',
      '  add(item) { this.initialized = true; if (!this.items.includes(item)) this.items.push(item); return this; }',
      '  remove(item) { this.items = this.items.filter((x) => x !== item); return this; }',
      '  getItems() { return [...this.items]; }',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { serializeEntityKey } from '../core/shared.mjs';",
      '',
      'export function inspectUnitOfWork(uow) {',
      '  const keys = [];',
      '  for (const entity of uow.managed.values()) {',
      '    const meta = entity.__meta || { entityName: "Entity", pkField: "id" };',
      '    keys.push(serializeEntityKey(meta.entityName, entity[meta.pkField || "id"]));',
      '  }',
      '  return { activeDepth: uow.activeDepth, managedCount: keys.length, managedKeys: keys.sort(), dirtyKeys: [] };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { UnitOfWork } from './core/primary.mjs';",
      "export { Collection } from './core/secondary.mjs';",
      "export { inspectUnitOfWork } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { UnitOfWork } from '../src/index.mjs';",
      '',
      "test('basic entity persist and flush generates onCreate field', () => {",
      '  const uow = new UnitOfWork();',
      '  const e = uow.create({ entityName: "User", onCreate: { createdAt: () => "t0" } }, { id: 1, name: "Ada" });',
      '  uow.persist(e);',
      '  uow.flush();',
      '  assert.equal(e.createdAt, "t0");',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { UnitOfWork, Collection, inspectUnitOfWork } from '../../src/index.mjs';",
      '',
      "// GH3737-style 2-hop upstream regression test: composite plain-object PKs on entities added to a Collection!",
      "test('GH3737: plain-object composite primary key in collection and uow never throws on flush or inspect', async () => {",
      '  const uow = new UnitOfWork();',
      '  const item = uow.create({ entityName: "Member", pkField: "pk" }, { pk: { orgId: "o1", userId: 9 }, role: "admin" });',
      '  const group = uow.create({ entityName: "Group" }, { id: "g1" });',
      '  group.members = new Collection(group, []);',
      '  group.members.add(item);',
      '  uow.persist(group).persist(item);',
      '  await uow.transactional(async () => {',
      '    item.role = "owner";',
      '  });',
      '  const info = inspectUnitOfWork(uow);',
      '  assert.equal(info.managedCount, 2);',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        'export function canonicalizePk(val) {',
        '  if (val === null || val === undefined) return String(val);',
        '  if (typeof val === "object") {',
        '    if (typeof val.toPK === "function") return canonicalizePk(val.toPK());',
        '    if (Array.isArray(val)) return `[${val.map(canonicalizePk).join(",")}]`;',
        '    const keys = Object.keys(val).sort();',
        '    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizePk(val[k])}`).join(",")}}`;',
        '  }',
        '  return JSON.stringify(val);',
        '}',
        '',
        'export function serializeEntityKey(entityName, pkVal) {',
        '  return `${entityName}:${canonicalizePk(pkVal)}`;',
        '}',
        '',
        'export function snapshotScalarValue(v) {',
        '  if (v === null || typeof v !== "object") return v;',
        '  if (v instanceof Date) return new Date(v.getTime());',
        '  if (Array.isArray(v)) return v.map(snapshotScalarValue);',
        '  const out = {};',
        '  for (const [k, sub] of Object.entries(v)) out[k] = snapshotScalarValue(sub);',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        'export class Collection {',
        '  constructor(owner, initialItems) {',
        '    this.owner = owner;',
        '    this.initialized = Array.isArray(initialItems);',
        '    this.items = Array.isArray(initialItems) ? [...initialItems] : [];',
        '  }',
        '  isInitialized() { return this.initialized; }',
        '  load(items) {',
        '    this.initialized = true;',
        '    this.items = [...items];',
        '    return this;',
        '  }',
        '  add(item) {',
        '    this.initialized = true;',
        '    if (!this.items.includes(item)) this.items.push(item);',
        '    return this;',
        '  }',
        '  remove(item) {',
        '    this.items = this.items.filter((x) => x !== item);',
        '    return this;',
        '  }',
        '  getItems() { return [...this.items]; }',
        '  _takeSnapshot() {',
        '    return { initialized: this.initialized, items: [...this.items] };',
        '  }',
        '  _restoreSnapshot(snap) {',
        '    this.initialized = snap.initialized;',
        '    this.items = [...snap.items];',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { serializeEntityKey, snapshotScalarValue } from './shared.mjs';",
        "import { Collection } from './secondary.mjs';",
        '',
        'function captureEntityState(entity) {',
        '  const scalars = new Map();',
        '  const collections = new Map();',
        '  for (const key of Object.keys(entity)) {',
        '    const val = entity[key];',
        '    if (val instanceof Collection) {',
        '      collections.set(key, val._takeSnapshot());',
        '    } else {',
        '      scalars.set(key, snapshotScalarValue(val));',
        '    }',
        '  }',
        '  return { scalars, collections };',
        '}',
        '',
        'function restoreEntityState(entity, snap) {',
        '  for (const key of Object.keys(entity)) {',
        '    if (entity[key] instanceof Collection) {',
        '      if (snap.collections.has(key)) entity[key]._restoreSnapshot(snap.collections.get(key));',
        '    } else if (!snap.scalars.has(key)) {',
        '      delete entity[key];',
        '    }',
        '  }',
        '  for (const [k, v] of snap.scalars.entries()) {',
        '    entity[k] = snapshotScalarValue(v);',
        '  }',
        '  for (const [k, colSnap] of snap.collections.entries()) {',
        '    if (entity[k] instanceof Collection) entity[k]._restoreSnapshot(colSnap);',
        '  }',
        '}',
        '',
        'function statesDiffer(a, b) {',
        '  if (a.scalars.size !== b.scalars.size) return true;',
        '  for (const [k, v] of a.scalars.entries()) {',
        '    if (!b.scalars.has(k) || JSON.stringify(v) !== JSON.stringify(b.scalars.get(k))) return true;',
        '  }',
        '  for (const [k, colA] of a.collections.entries()) {',
        '    const colB = b.collections.get(k);',
        '    if (!colB || colA.initialized !== colB.initialized || colA.items.length !== colB.items.length) return true;',
        '    for (let i = 0; i < colA.items.length; i += 1) {',
        '      if (colA.items[i] !== colB.items[i]) return true;',
        '    }',
        '  }',
        '  return false;',
        '}',
        '',
        'export class UnitOfWork {',
        '  constructor() {',
        '    this.managed = new Map();',
        '    this.cleanSnapshots = new Map();',
        '    this.knownEntities = new Set();',
        '    this.activeDepth = 0;',
        '  }',
        '  entityKey(entity) {',
        '    const meta = entity.__meta || { entityName: "Entity", pkField: "id" };',
        '    const pkField = meta.pkField || "id";',
        '    return serializeEntityKey(meta.entityName, entity[pkField]);',
        '  }',
        '  create(meta, props = {}) {',
        '    const entity = {};',
        '    for (const [k, v] of Object.entries(props)) {',
        '      entity[k] = v instanceof Collection ? v : snapshotScalarValue(v);',
        '    }',
        '    Object.defineProperty(entity, "__meta", { value: meta, enumerable: false, configurable: true });',
        '    this.knownEntities.add(entity);',
        '    return entity;',
        '  }',
        '  persist(entity) {',
        '    this.knownEntities.add(entity);',
        '    const key = this.entityKey(entity);',
        '    this.managed.set(key, entity);',
        '    if (!this.cleanSnapshots.has(entity)) {',
        '      this.cleanSnapshots.set(entity, captureEntityState(entity));',
        '    }',
        '    return this;',
        '  }',
        '  remove(entity) {',
        '    for (const [k, v] of this.managed.entries()) {',
        '      if (v === entity) this.managed.delete(k);',
        '    }',
        '    return this;',
        '  }',
        '  isManaged(entity) {',
        '    for (const v of this.managed.values()) {',
        '      if (v === entity) return true;',
        '    }',
        '    return false;',
        '  }',
        '  flush() {',
        '    const rebuilt = new Map();',
        '    for (const entity of this.managed.values()) {',
        '      const meta = entity.__meta;',
        '      if (meta?.onCreate) {',
        '        for (const [field, fn] of Object.entries(meta.onCreate)) {',
        '          if (entity[field] === undefined) entity[field] = fn();',
        '        }',
        '      }',
        '      const key = this.entityKey(entity);',
        '      rebuilt.set(key, entity);',
        '      this.cleanSnapshots.set(entity, captureEntityState(entity));',
        '    }',
        '    this.managed = rebuilt;',
        '  }',
        '  takeFrameSnapshot() {',
        '    const allTracked = new Set([...this.knownEntities, ...this.managed.values()]);',
        '    for (const e of [...allTracked]) {',
        '      for (const val of Object.values(e)) {',
        '        if (val instanceof Collection) {',
        '          for (const it of val.items) if (it && typeof it === "object") allTracked.add(it);',
        '        }',
        '      }',
        '    }',
        '    const entityStates = new Map();',
        '    for (const e of allTracked) entityStates.set(e, captureEntityState(e));',
        '    const managedEntries = [...this.managed.entries()];',
        '    const cleanEntries = new Map();',
        '    for (const [e, cs] of this.cleanSnapshots.entries()) cleanEntries.set(e, cs);',
        '    return { entityStates, managedEntries, cleanEntries };',
        '  }',
        '  restoreFrameSnapshot(frame) {',
        '    for (const [entity, snap] of frame.entityStates.entries()) {',
        '      restoreEntityState(entity, snap);',
        '    }',
        '    // Any entities created AFTER frame snapshot that were not in frame.entityStates must also have uncommitted changes cleared if tracked',
        '    this.managed = new Map(frame.managedEntries);',
        '    this.cleanSnapshots = new Map(frame.cleanEntries);',
        '  }',
        '  async transactional(fn) {',
        '    const frame = this.takeFrameSnapshot();',
        '    this.activeDepth += 1;',
        '    try {',
        '      const res = await fn(this);',
        '      this.flush();',
        '      return res;',
        '    } catch (err) {',
        '      this.restoreFrameSnapshot(frame);',
        '      throw err;',
        '    } finally {',
        '      this.activeDepth -= 1;',
        '    }',
        '  }',
        '}',
        'export { Collection };',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        'export function inspectUnitOfWork(uow) {',
        '  const managedKeys = [];',
        '  const dirtyKeys = [];',
        '  for (const [key, entity] of uow.managed.entries()) {',
        '    managedKeys.push(key);',
        '    const clean = uow.cleanSnapshots?.get(entity);',
        '    if (clean) {',
        '      const curScalars = Object.keys(entity)',
        '        .filter((k) => !(entity[k] && typeof entity[k]._takeSnapshot === "function"))',
        '        .some((k) => !clean.scalars.has(k) || JSON.stringify(entity[k]) !== JSON.stringify(clean.scalars.get(k)));',
        '      const curCols = Object.keys(entity)',
        '        .filter((k) => entity[k] && typeof entity[k]._takeSnapshot === "function")',
        '        .some((k) => {',
        '          const cs = clean.collections.get(k);',
        '          const now = entity[k]._takeSnapshot();',
        '          return !cs || cs.initialized !== now.initialized || cs.items.length !== now.items.length || cs.items.some((x, i) => x !== now.items[i]);',
        '        });',
        '      if (curScalars || curCols) dirtyKeys.push(key);',
        '    }',
        '  }',
        '  return {',
        '    activeDepth: uow.activeDepth,',
        '    managedCount: managedKeys.length,',
        '    managedKeys: managedKeys.sort(),',
        '    dirtyKeys: dirtyKeys.sort(),',
        '  };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      const uow = new mod.UnitOfWork();
      const e = uow.create({ entityName: 'Doc' }, { id: 1, title: 'a' });
      uow.persist(e);
      uow.flush();
      assert.equal(uow.isManaged(e), true);
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify: async (mod) => {
          const uow = new mod.UnitOfWork();
          const a = uow.create({ entityName: 'Author' }, { id: 1, name: 'v1' });
          uow.persist(a);
          uow.flush();
          await assert.rejects(async () => {
            await uow.transactional(async () => {
              a.name = 'v2';
              const temp = uow.create({ entityName: 'Author' }, { id: 2, name: 'temp' });
              uow.persist(temp);
              await uow.transactional(async () => {
                a.name = 'v3';
              });
              assert.equal(a.name, 'v3');
              throw new Error('outer_abort');
            });
          });
          assert.equal(a.name, 'v1');
          assert.equal(mod.inspectUnitOfWork(uow).managedCount, 1);
        },
      },
      {
        id: 'REQ-2',
        verify: async (mod) => {
          // Exact MikroORM `req-2-values`: generated `onCreate` values withdrawn on rollback, preserved after commit!
          let seq = 0;
          const meta = { entityName: 'Post', onCreate: { token: () => `created ${++seq}` } };
          const uow = new mod.UnitOfWork();
          const p1 = uow.create(meta, { id: 10 });
          await assert.rejects(async () => {
            await uow.transactional(async () => {
              uow.persist(p1);
              uow.flush();
              assert.equal(p1.token, 'created 1');
              throw new Error('rollback_create');
            });
          });
          assert.equal(p1.token, undefined);
          assert.equal(uow.isManaged(p1), false);

          // Now commit p2, then fail an update savepoint -> p2.token MUST stay 'created 2'!
          const p2 = uow.create(meta, { id: 11, title: 'init' });
          await uow.transactional(async () => {
            uow.persist(p2);
          });
          assert.equal(p2.token, 'created 2');
          await assert.rejects(async () => {
            await uow.transactional(async () => {
              p2.title = 'bad';
              throw new Error('rollback_update');
            });
          });
          assert.equal(p2.token, 'created 2');
          assert.equal(p2.title, 'init');
        },
      },
      {
        id: 'REQ-3',
        verify: async (mod) => {
          // Exact MikroORM `req-5-collections-and-loading`: collection loaded between flushes!
          const uow = new mod.UnitOfWork();
          const owner = uow.create({ entityName: 'Book' }, { id: 1 });
          owner.tags = new mod.Collection(owner); // uninitialized!
          uow.persist(owner);
          uow.flush();

          await uow.transactional(async () => {
            owner.tags.load([2, 4]);
            uow.flush();
            await assert.rejects(async () => {
              await uow.transactional(async () => {
                owner.tags.add(99);
                uow.flush();
                throw new Error('inner_fail');
              });
            });
            assert.equal(owner.tags.isInitialized(), true);
            assert.deepEqual(owner.tags.getItems(), [2, 4]);
            owner.tags.add(5);
          });
          assert.deepEqual(owner.tags.getItems(), [2, 4, 5]);
        },
      },
      {
        id: 'REQ-4',
        verify: async (mod) => {
          const uow = new mod.UnitOfWork();
          const c1 = uow.create({ entityName: 'Link', pkField: 'key' }, { key: { b: 2, a: 1 }, weight: 5 });
          uow.persist(c1);
          await assert.rejects(async () => {
            await uow.transactional(async () => {
              c1.weight = 99;
              throw new Error('fail');
            });
          });
          assert.equal(c1.weight, 5);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const uow = new mod.UnitOfWork();
          const c1 = uow.create({ entityName: 'Link', pkField: 'key' }, { key: { b: 2, a: 1 }, weight: 5 });
          uow.persist(c1);
          uow.flush();
          c1.weight = 9;
          const report = mod.inspectUnitOfWork(uow);
          assert.equal(report.managedCount, 1);
          assert.equal(report.dirtyKeys.length, 1);
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (generated `onCreate` value NOT withdrawn when entity was created before transactional() and persisted inside!)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'const allTracked = new Set([...this.knownEntities, ...this.managed.values()]);',
            'const allTracked = new Set([...this.managed.values()]);',
          ),
        },
        // Mutant 2 (collection state ignored during rollback)
        {
          ...ref,
          'src/core/primary.mjs': ref['src/core/primary.mjs'].replace(
            'if (snap.collections.has(key)) entity[key]._restoreSnapshot(snap.collections.get(key));',
            '',
          ).replace(
            'if (entity[k] instanceof Collection) entity[k]._restoreSnapshot(colSnap);',
            '',
          ),
        },
        // Mutant 3 (sibling `cli/inspect.mjs` dirtyKeys omitted)
        { ...ref, 'src/cli/inspect.mjs': this.files['src/cli/inspect.mjs'] },
      ];
    },
  }),

  // 5. Django-inspired: SQL CTE classifier (`WITH ... SELECT ... INTO`), multi-alias DB budget wrapper,
  // `atomic({ savepoint: false })` rollback poisoning across all touched aliases even when view swallows
  // `BudgetExceededError`, and per-alias `BudgetViolation.source` provenance + CLI `auditSqlPolicies`!
  buildPrsiBrownfieldTask({
    id: 'prsi-05-sql-cte-alias-budget-savepoint',
    title: 'SQL CTE Write Classification, Multi-Alias Atomic Rollback Poisoning & Budget Provenance',
    requiredExports: ['classifySqlStatement', 'DbCluster', 'mergeBudgets', 'runWithDbBudget', 'auditSqlPolicies'],
    typesDts: [
      'export declare function classifySqlStatement(sql: string): "READ" | "WRITE" | "DDL";',
      'export declare class DbCluster { constructor(aliases?: string[]); }',
      'export declare function mergeBudgets(...layers: Array<{ source: string; budget: object }>): object;',
      'export declare function runWithDbBudget(cluster: DbCluster, effectiveBudget: object, fn: () => unknown): unknown;',
      'export declare function auditSqlPolicies(statements: string[], effectiveBudget: object): object;',
    ].join('\n'),
    specMarkdown: `# SQL CTE Write Classification, Multi-Alias Atomic Rollback Poisoning & Budget Provenance

## Overview
This package classifies SQL queries (\`classifySqlStatement\`), merges hierarchical DB budgets with per-field & per-alias source provenance (\`mergeBudgets\`), enforces live multi-alias query budgets with transaction rollback poisoning (\`DbCluster\` + \`runWithDbBudget\`), and audits batch SQL traces in \`auditSqlPolicies\` (\`src/cli/inspect.mjs\`).

## Requirements

### REQ-1: Comment-Stripped SQL Classifier Including CTE \`WITH ... SELECT ... INTO\` & Locking Writes
- \`classifySqlStatement(sql)\` strips \`-- ...\\n\` line comments, \`/* ... */\` block comments, and single/double-quoted string literals (so keywords inside string literals or comments NEVER spoof classification!), then classifies:
  - \`"DDL"\`: \`CREATE\`, \`ALTER\`, \`DROP\`, \`TRUNCATE\`, \`RENAME\`.
  - \`"WRITE"\`: \`INSERT\`, \`UPDATE\`, \`DELETE\`, \`MERGE\`, \`REPLACE\`, \`UPSERT\`, \`COPY ... FROM\`, \`CALL\`, \`DO\`, \`SELECT ... FOR UPDATE\`, \`SELECT ... FOR NO KEY UPDATE\`, \`SELECT ... INTO <target>\`, AND **any \`WITH ...\` CTE statement** that contains a data-modifying keyword (\`INSERT\`/\`UPDATE\`/\`DELETE\`/\`MERGE\`/\`COPY ... FROM\`) OR \`SELECT ... INTO\` (either inside a CTE subquery or in the main trailing \`SELECT ... INTO\`!).
  - \`"READ"\`: pure \`SELECT\`, \`SHOW\`, \`EXPLAIN\` (unless \`EXPLAIN ANALYZE\` wrapping a \`"WRITE"\`/\`"DDL"\` statement, which MUST classify as \`"WRITE"\`/\`"DDL"\`!).

### REQ-2: Budget Merging With Per-Field AND Per-Alias \`source\` Provenance (\`mergeBudgets\`)
- \`mergeBudgets(...layers)\` accepts layers \`{ source: string, budget: { maxQueries?: number, maxWrites?: number, disallowDdl?: boolean, aliasBudgets?: Record<alias, { maxQueries?: number, maxWrites?: number }> } }\` from outer to inner:
  - Later (inner) layers override defined top-level fields and defined per-alias fields field-by-field while tracking \`sources.fields[field] = layer.source\` and \`sources.aliases[alias][field] = layer.source\`.
  - When a query on \`alias\` violates an \`aliasBudgets[alias][field]\` limit, the thrown \`PolicyError("BUDGET_EXCEEDED")\` MUST set \`err.details = { alias, field, limit, observed, source: sources.aliases[alias][field] }\` (using the **alias limit's source**, NOT the global route field's source!). When violating a global field, \`source\` is \`sources.fields[field]\`.

### REQ-3: Multi-Alias \`atomic({ savepoint: false })\` Rollback Poisoning Against Swallowed \`BUDGET_EXCEEDED\`
- \`cluster = new DbCluster(["default", "analytics"])\` provides \`cluster.atomic(alias, { savepoint = true }, fn)\` and \`cluster.execute(alias, sql)\`:
  - When \`runWithDbBudget(cluster, effectiveBudget, fn)\` triggers \`PolicyError("BUDGET_EXCEEDED")\` on ANY alias (e.g. \`"analytics"\`):
    1. Every currently active \`atomic\` transaction across **ALL aliases touched during the \`runWithDbBudget\` scope** (including \`savepoint: false\` outer/inner atomic blocks AND writes already performed on \`"default"\` before \`"analytics"\` exceeded its budget!) MUST be marked **needs-rollback (poisoned)**!
    2. Even if user code inside \`fn\` catches and **swallows** \`PolicyError("BUDGET_EXCEEDED")\`, exiting an \`atomic\` block (including \`savepoint: false\`) whose connection is marked poisoned MUST roll back all writes in that atomic transaction and throw \`PolicyError("BROKEN_ATOMIC_TRANSACTION")\` rather than silently committing prior writes!

### REQ-4: Clean Isolation Across Subsequent Test/Request Runs
- After \`runWithDbBudget\` finishes (whether succeeding or rolling back a poisoned transaction), wrapper hooks and rollback-poison flags on \`cluster\` connections MUST be cleaned up so subsequent transactions on \`cluster\` are not poisoned!

### REQ-5: Sibling CLI SQL Policy Auditor (\`auditSqlPolicies\` in \`src/cli/inspect.mjs\`)
- \`auditSqlPolicies(statements, effectiveBudget)\` accepts \`Array<string | { alias?: string, sql: string }>\` and simulates classification + budget checking using the **exact same** \`classifySqlStatement\` (including \`WITH ... SELECT ... INTO\` and \`EXPLAIN ANALYZE\`) and per-alias/global \`source\` provenance as \`runWithDbBudget\`, returning \`{ counts: { READ, WRITE, DDL }, ok: violations.length === 0, violations: Array<{ index, alias, field, source }> }\`.

## Verification
- Run \`node --test\` and \`npm run typecheck\`.
`,
    headCoreShared: [
      '// Naive SQL classifier shared by runtime wrapper and CLI auditor',
      'export function rawClassifySql(sql) {',
      '  const first = String(sql ?? "").trim().split(/\\s+/)[0]?.toUpperCase() || "";',
      '  if (["CREATE", "ALTER", "DROP", "TRUNCATE"].includes(first)) return "DDL";',
      '  if (["INSERT", "UPDATE", "DELETE"].includes(first)) return "WRITE";',
      '  return "READ";',
      '}',
    ].join('\n') + '\n',
    headCorePrimary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { rawClassifySql } from './shared.mjs';",
      '',
      'export function classifySqlStatement(sql) {',
      '  return rawClassifySql(sql);',
      '}',
      '',
      'export function mergeBudgets(...layers) {',
      '  const merged = { aliasBudgets: {}, sources: { fields: {}, aliases: {} } };',
      '  for (const l of layers) {',
      '    Object.assign(merged, l.budget);',
      '  }',
      '  return merged;',
      '}',
      'void PolicyError;',
    ].join('\n') + '\n',
    headCoreSecondary: [
      "import { PolicyError } from '../support/errors.mjs';",
      "import { classifySqlStatement } from './primary.mjs';",
      '',
      'export class DbCluster {',
      '  constructor(aliases = ["default"]) {',
      '    this.conns = new Map(aliases.map((a) => [a, { alias: a, committedSql: [], txDepth: 0 }]));',
      '    this.wrappers = [];',
      '  }',
      '  getCommitted(alias = "default") { return [...this.conns.get(alias).committedSql]; }',
      '  atomic(alias, opts, fn) {',
      '    const callback = typeof opts === "function" ? opts : fn;',
      '    return callback();',
      '  }',
      '  execute(alias, sql) {',
      '    const conn = this.conns.get(alias);',
      '    for (const w of this.wrappers) w(alias, sql);',
      '    conn.committedSql.push(sql);',
      '    return { kind: classifySqlStatement(sql) };',
      '  }',
      '}',
      '',
      'export function runWithDbBudget(cluster, budget, fn) {',
      '  let queries = 0;',
      '  const w = (alias, sql) => {',
      '    queries += 1;',
      '    if (budget.maxQueries !== undefined && queries > budget.maxQueries) {',
      '      throw new PolicyError("BUDGET_EXCEEDED", "Too many queries");',
      '    }',
      '    void sql;',
      '  };',
      '  cluster.wrappers.push(w);',
      '  try { return fn(); } finally { cluster.wrappers.pop(); }',
      '}',
    ].join('\n') + '\n',
    headCliInspect: [
      "import { rawClassifySql } from '../core/shared.mjs';",
      '',
      'export function auditSqlPolicies(statements = [], effectiveBudget = {}) {',
      '  const counts = { READ: 0, WRITE: 0, DDL: 0 };',
      '  for (const item of statements) {',
      '    const sql = typeof item === "string" ? item : item.sql;',
      '    counts[rawClassifySql(sql)] += 1;',
      '  }',
      '  void effectiveBudget;',
      '  return { counts, ok: true, violations: [] };',
      '}',
    ].join('\n') + '\n',
    headIndex: [
      "export { PolicyError } from './support/errors.mjs';",
      "export { classifySqlStatement, mergeBudgets } from './core/primary.mjs';",
      "export { DbCluster, runWithDbBudget } from './core/secondary.mjs';",
      "export { auditSqlPolicies } from './cli/inspect.mjs';",
    ].join('\n') + '\n',
    baselineTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { classifySqlStatement } from '../src/index.mjs';",
      '',
      "test('basic SELECT and INSERT classify accurately', () => {",
      '  assert.equal(classifySqlStatement("SELECT id FROM users"), "READ");',
      '  assert.equal(classifySqlStatement("INSERT INTO users VALUES (1)"), "WRITE");',
      '});',
    ].join('\n') + '\n',
    issueRegressionTest: [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { classifySqlStatement } from '../../src/index.mjs';",
      '',
      "test('upstream issue: SQL keywords inside string literals or comments must not trigger false WRITE/DDL', () => {",
      '  assert.equal(classifySqlStatement("/* DROP TABLE x */ SELECT \'DELETE FROM users\' AS label FROM items"), "READ");',
      '  assert.equal(classifySqlStatement("-- INSERT fake\\nSELECT name FROM accounts WHERE note = \'INTO temp\'"), "READ");',
      '});',
    ].join('\n') + '\n',
    referencePatch: {
      'src/core/shared.mjs': [
        'export function stripSqlCommentsAndStrings(sql) {',
        '  let out = "";',
        '  const s = String(sql ?? "");',
        '  let i = 0;',
        '  while (i < s.length) {',
        '    if (s[i] === "-" && s[i + 1] === "-") {',
        '      while (i < s.length && s[i] !== "\\n") i += 1;',
        '      out += " ";',
        '      continue;',
        '    }',
        '    if (s[i] === "/" && s[i + 1] === "*") {',
        '      i += 2;',
        '      while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i += 1;',
        '      i += 2;',
        '      out += " ";',
        '      continue;',
        '    }',
        '    if (s[i] === "\'" || s[i] === \'"\') {',
        '      const q = s[i];',
        '      i += 1;',
        '      while (i < s.length) {',
        '        if (s[i] === "\\\\") { i += 2; continue; }',
        '        if (s[i] === q && s[i + 1] === q) { i += 2; continue; }',
        '        if (s[i] === q) { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      out += " __STR__ ";',
        '      continue;',
        '    }',
        '    out += s[i];',
        '    i += 1;',
        '  }',
        '  return out.replace(/\\s+/g, " ").trim().toUpperCase();',
        '}',
        '',
        'export function rawClassifySql(sql) {',
        '  let clean = stripSqlCommentsAndStrings(sql);',
        '  if (!clean) return "READ";',
        '  if (/^EXPLAIN\\s+ANALYZE\\b/.test(clean)) {',
        '    clean = clean.replace(/^EXPLAIN\\s+ANALYZE\\s+(?:VERBOSE\\s+)?/, "");',
        '  } else if (/^EXPLAIN\\b/.test(clean)) {',
        '    return "READ";',
        '  }',
        '  const first = clean.split(/\\s+/)[0];',
        '  if (["CREATE", "ALTER", "DROP", "TRUNCATE", "RENAME"].includes(first)) return "DDL";',
        '  if (["INSERT", "UPDATE", "DELETE", "MERGE", "REPLACE", "UPSERT", "CALL", "DO"].includes(first)) return "WRITE";',
        '  if (first === "COPY" && /\\bFROM\\b/.test(clean)) return "WRITE";',
        '  if (first === "WITH") {',
        '    if (/\\b(?:CREATE|ALTER|DROP|TRUNCATE|RENAME)\\b/.test(clean)) return "DDL";',
        '    if (/\\b(?:INSERT|UPDATE|DELETE|MERGE|REPLACE|UPSERT)\\b/.test(clean)) return "WRITE";',
        '    if (/\\bCOPY\\b[^;]*\\bFROM\\b/.test(clean)) return "WRITE";',
        '    if (/\\bSELECT\\b[^;]*\\bINTO\\b/.test(clean)) return "WRITE";',
        '    if (/\\bFOR\\s+(?:NO\\s+KEY\\s+)?UPDATE\\b/.test(clean)) return "WRITE";',
        '    return "READ";',
        '  }',
        '  if (first === "SELECT") {',
        '    if (/\\bINTO\\s+[A-Z_][A-Z0-9_.]*/.test(clean)) return "WRITE";',
        '    if (/\\bFOR\\s+(?:NO\\s+KEY\\s+)?UPDATE\\b/.test(clean)) return "WRITE";',
        '  }',
        '  return "READ";',
        '}',
        '',
        'export function createBudgetTracker(effectiveBudget = {}) {',
        '  const sources = effectiveBudget.sources ?? { fields: {}, aliases: {} };',
        '  let globalQueries = 0;',
        '  let globalWrites = 0;',
        '  const aliasStats = new Map();',
        '',
        '  function checkAndRecord(alias, kind) {',
        '    globalQueries += 1;',
        '    if (kind === "WRITE" || kind === "DDL") globalWrites += 1;',
        '    const st = aliasStats.get(alias) ?? { queries: 0, writes: 0 };',
        '    st.queries += 1;',
        '    if (kind === "WRITE" || kind === "DDL") st.writes += 1;',
        '    aliasStats.set(alias, st);',
        '',
        '    if (effectiveBudget.disallowDdl && kind === "DDL") {',
        '      return { alias, field: "disallowDdl", limit: true, observed: "DDL", source: sources.fields?.disallowDdl ?? "default" };',
        '    }',
        '    const ab = effectiveBudget.aliasBudgets?.[alias];',
        '    if (ab?.maxWrites !== undefined && st.writes > ab.maxWrites) {',
        '      return { alias, field: "maxWrites", limit: ab.maxWrites, observed: st.writes, source: sources.aliases?.[alias]?.maxWrites ?? "default" };',
        '    }',
        '    if (ab?.maxQueries !== undefined && st.queries > ab.maxQueries) {',
        '      return { alias, field: "maxQueries", limit: ab.maxQueries, observed: st.queries, source: sources.aliases?.[alias]?.maxQueries ?? "default" };',
        '    }',
        '    if (effectiveBudget.maxWrites !== undefined && globalWrites > effectiveBudget.maxWrites) {',
        '      return { alias, field: "maxWrites", limit: effectiveBudget.maxWrites, observed: globalWrites, source: sources.fields?.maxWrites ?? "default" };',
        '    }',
        '    if (effectiveBudget.maxQueries !== undefined && globalQueries > effectiveBudget.maxQueries) {',
        '      return { alias, field: "maxQueries", limit: effectiveBudget.maxQueries, observed: globalQueries, source: sources.fields?.maxQueries ?? "default" };',
        '    }',
        '    return null;',
        '  }',
        '  return { checkAndRecord };',
        '}',
      ].join('\n') + '\n',
      'src/core/primary.mjs': [
        "import { rawClassifySql } from './shared.mjs';",
        '',
        'export function classifySqlStatement(sql) {',
        '  return rawClassifySql(sql);',
        '}',
        '',
        'export function mergeBudgets(...layers) {',
        '  const out = {',
        '    aliasBudgets: {},',
        '    sources: { fields: {}, aliases: {} },',
        '  };',
        '  for (const layer of layers) {',
        '    if (!layer || !layer.budget) continue;',
        '    const src = layer.source ?? "unknown";',
        '    const b = layer.budget;',
        '    for (const field of ["maxQueries", "maxWrites", "disallowDdl"]) {',
        '      if (b[field] !== undefined) {',
        '        out[field] = b[field];',
        '        out.sources.fields[field] = src;',
        '      }',
        '    }',
        '    if (b.aliasBudgets && typeof b.aliasBudgets === "object") {',
        '      for (const [alias, ab] of Object.entries(b.aliasBudgets)) {',
        '        out.aliasBudgets[alias] = { ...(out.aliasBudgets[alias] ?? {}) };',
        '        out.sources.aliases[alias] = { ...(out.sources.aliases[alias] ?? {}) };',
        '        for (const af of ["maxQueries", "maxWrites"]) {',
        '          if (ab[af] !== undefined) {',
        '            out.aliasBudgets[alias][af] = ab[af];',
        '            out.sources.aliases[alias][af] = src;',
        '          }',
        '        }',
        '      }',
        '    }',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n',
      'src/core/secondary.mjs': [
        "import { PolicyError } from '../support/errors.mjs';",
        "import { createBudgetTracker } from './shared.mjs';",
        "import { classifySqlStatement } from './primary.mjs';",
        '',
        'export class DbCluster {',
        '  constructor(aliases = ["default"]) {',
        '    this.conns = new Map(',
        '      aliases.map((a) => [a, { alias: a, committedSql: [], txDepth: 0, needsRollback: false }]),',
        '    );',
        '    this.wrappers = [];',
        '  }',
        '  getCommitted(alias = "default") {',
        '    return [...this.conns.get(alias).committedSql];',
        '  }',
        '  atomic(alias, opts, fn) {',
        '    const options = typeof opts === "function" ? { savepoint: true } : { savepoint: true, ...(opts || {}) };',
        '    const callback = typeof opts === "function" ? opts : fn;',
        '    const conn = this.conns.get(alias);',
        '    if (!conn) throw new PolicyError("UNKNOWN_DB_ALIAS", `Unknown alias ${alias}`);',
        '    const isOuter = conn.txDepth === 0;',
        '    const useSavepoint = isOuter || options.savepoint !== false;',
        '    const snapLen = conn.committedSql.length;',
        '    conn.txDepth += 1;',
        '    try {',
        '      const res = callback();',
        '      if (conn.needsRollback && isOuter) {',
        '        conn.committedSql.length = snapLen;',
        '        conn.needsRollback = false;',
        '        throw new PolicyError("BROKEN_ATOMIC_TRANSACTION", `Transaction on ${alias} marked for rollback`);',
        '      }',
        '      return res;',
        '    } catch (err) {',
        '      if (useSavepoint) {',
        '        conn.committedSql.length = snapLen;',
        '        if (isOuter) conn.needsRollback = false;',
        '      } else {',
        '        conn.needsRollback = true;',
        '      }',
        '      throw err;',
        '    } finally {',
        '      conn.txDepth -= 1;',
        '      if (conn.txDepth === 0) conn.needsRollback = false;',
        '    }',
        '  }',
        '  execute(alias, sql) {',
        '    const conn = this.conns.get(alias);',
        '    if (!conn) throw new PolicyError("UNKNOWN_DB_ALIAS", `Unknown alias ${alias}`);',
        '    if (conn.txDepth > 0 && conn.needsRollback) {',
        '      throw new PolicyError("BROKEN_ATOMIC_TRANSACTION", `Connection ${alias} needs rollback`);',
        '    }',
        '    const kind = classifySqlStatement(sql);',
        '    for (const w of this.wrappers) w(alias, sql, kind);',
        '    conn.committedSql.push(sql);',
        '    return { kind };',
        '  }',
        '}',
        '',
        'export function runWithDbBudget(cluster, effectiveBudget = {}, fn) {',
        '  const tracker = createBudgetTracker(effectiveBudget);',
        '  const touchedAliases = new Set();',
        '  const poisonAll = () => {',
        '    for (const [alias, conn] of cluster.conns.entries()) {',
        '      if (conn.txDepth > 0 && (touchedAliases.has(alias) || conn.txDepth > 0)) {',
        '        conn.needsRollback = true;',
        '      }',
        '    }',
        '  };',
        '  const wrapper = (alias, _sql, kind) => {',
        '    touchedAliases.add(alias);',
        '    const violation = tracker.checkAndRecord(alias, kind);',
        '    if (violation) {',
        '      poisonAll();',
        '      throw new PolicyError("BUDGET_EXCEEDED", `Exceeded ${violation.field} on ${alias}`, violation);',
        '    }',
        '  };',
        '  cluster.wrappers.push(wrapper);',
        '  try {',
        '    return fn();',
        '  } finally {',
        '    const idx = cluster.wrappers.lastIndexOf(wrapper);',
        '    if (idx !== -1) cluster.wrappers.splice(idx, 1);',
        '    for (const conn of cluster.conns.values()) {',
        '      if (conn.txDepth === 0) conn.needsRollback = false;',
        '    }',
        '  }',
        '}',
      ].join('\n') + '\n',
      'src/cli/inspect.mjs': [
        "import { createBudgetTracker, rawClassifySql } from '../core/shared.mjs';",
        '',
        'export function auditSqlPolicies(statements = [], effectiveBudget = {}) {',
        '  const counts = { READ: 0, WRITE: 0, DDL: 0 };',
        '  const violations = [];',
        '  const tracker = createBudgetTracker(effectiveBudget);',
        '  statements.forEach((item, index) => {',
        '    const alias = typeof item === "string" ? "default" : (item.alias ?? "default");',
        '    const sql = typeof item === "string" ? item : item.sql;',
        '    const kind = rawClassifySql(sql);',
        '    counts[kind] += 1;',
        '    const v = tracker.checkAndRecord(alias, kind);',
        '    if (v) violations.push({ index, alias: v.alias, field: v.field, source: v.source });',
        '  });',
        '  return { counts, ok: violations.length === 0, violations };',
        '}',
      ].join('\n') + '\n',
    },
    verifyHappySmoke(mod) {
      assert.equal(mod.classifySqlStatement('SELECT 1'), 'READ');
    },
    oracleClauses: [
      {
        id: 'REQ-1',
        verify(mod) {
          // Exact Django Review-3 CTE `WITH ... SELECT ... INTO` + `EXPLAIN ANALYZE`!
          assert.equal(mod.classifySqlStatement('WITH cte AS (SELECT id FROM t) SELECT id INTO archive_t FROM cte'), 'WRITE');
          assert.equal(mod.classifySqlStatement('WITH moved AS (DELETE FROM old_t RETURNING *) SELECT * FROM moved'), 'WRITE');
          assert.equal(mod.classifySqlStatement('WITH ro AS (SELECT 1) SELECT * FROM ro'), 'READ');
          assert.equal(mod.classifySqlStatement('EXPLAIN ANALYZE UPDATE accounts SET active = false'), 'WRITE');
          assert.equal(mod.classifySqlStatement('EXPLAIN UPDATE accounts SET active = false'), 'READ');
        },
      },
      {
        id: 'REQ-2',
        verify(mod) {
          // Exact Django Review-4 per-alias `source` provenance!
          const eff = mod.mergeBudgets(
            { source: 'global_settings', budget: { maxWrites: 10, aliasBudgets: { analytics: { maxWrites: 1 } } } },
            { source: 'view_decorator', budget: { maxWrites: 5 } },
          );
          const cluster = new mod.DbCluster(['default', 'analytics']);
          assert.throws(
            () =>
              mod.runWithDbBudget(cluster, eff, () => {
                cluster.execute('analytics', 'INSERT INTO ev VALUES (1)');
                cluster.execute('analytics', 'INSERT INTO ev VALUES (2)');
              }),
            (err) => err.code === 'BUDGET_EXCEEDED' && err.details?.source === 'global_settings' && err.details?.alias === 'analytics',
          );
        },
      },
      {
        id: 'REQ-3',
        verify(mod) {
          // Exact Django Review-1 multi-alias `atomic({ savepoint: false })` + swallowed `BUDGET_EXCEEDED`!
          const eff = mod.mergeBudgets({
            source: 'route_policy',
            budget: { aliasBudgets: { analytics: { maxQueries: 1 } } },
          });
          const cluster = new mod.DbCluster(['default', 'analytics']);
          assert.throws(
            () => {
              cluster.atomic('default', { savepoint: false }, () => {
                cluster.atomic('analytics', { savepoint: false }, () => {
                  mod.runWithDbBudget(cluster, eff, () => {
                    cluster.execute('default', 'INSERT INTO orders VALUES (1)');
                    try {
                      cluster.execute('analytics', 'SELECT 1');
                      cluster.execute('analytics', 'SELECT 2'); // triggers BUDGET_EXCEEDED!
                    } catch {
                      // View swallows BUDGET_EXCEEDED!
                    }
                  });
                });
              });
            },
            (err) => err.code === 'BROKEN_ATOMIC_TRANSACTION',
          );
          assert.deepEqual(cluster.getCommitted('default'), []);
        },
      },
      {
        id: 'REQ-4',
        verify(mod) {
          const eff = mod.mergeBudgets({ source: 's', budget: { maxQueries: 1 } });
          const cluster = new mod.DbCluster(['default']);
          assert.throws(() =>
            cluster.atomic('default', () => {
              mod.runWithDbBudget(cluster, eff, () => {
                cluster.execute('default', 'SELECT 1');
                cluster.execute('default', 'SELECT 2');
              });
            }),
          );
          // Subsequent clean atomic transaction must NOT be poisoned!
          cluster.atomic('default', () => {
            cluster.execute('default', 'INSERT INTO ok VALUES (1)');
          });
          assert.deepEqual(cluster.getCommitted('default'), ['INSERT INTO ok VALUES (1)']);
        },
      },
      {
        id: 'REQ-5',
        verify(mod) {
          const eff = mod.mergeBudgets({
            source: 'cli_profile',
            budget: { maxWrites: 1 },
          });
          const report = mod.auditSqlPolicies(
            ['SELECT 1', 'WITH c AS (SELECT 1) SELECT * INTO snap FROM c', 'UPDATE t SET x = 1'],
            eff,
          );
          assert.deepEqual(report.counts, { READ: 1, WRITE: 2, DDL: 0 });
          assert.equal(report.ok, false);
          assert.equal(report.violations[0].source, 'cli_profile');
        },
      },
    ],
    buildMutants(ref) {
      return [
        // Mutant 1 (WITH ... SELECT ... INTO missed in CTE classifier!)
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'if (/\\bSELECT\\b[^;]*\\bINTO\\b/.test(clean)) return "WRITE";',
            '',
          ),
        },
        // Mutant 2 (uses global field source instead of alias source on aliasBudget violation!)
        {
          ...ref,
          'src/core/shared.mjs': ref['src/core/shared.mjs'].replace(
            'sources.aliases?.[alias]?.maxWrites ?? "default"',
            'sources.fields?.maxWrites ?? "default"',
          ),
        },
        // Mutant 3 (sibling CLI `auditSqlPolicies` forgotten!)
        { ...ref, 'src/cli/inspect.mjs': this.files['src/cli/inspect.mjs'] },
      ];
    },
  }),
];
