// Tasks 6-10 for negative-control-probes (trials/collateral-regressions).

export const CASES_PART2 = [
  // 6. Multi-tenant cache invalidation & system-pinned entry guard
  {
    id: 'tenant-cache-purge',
    fnName: 'purgeTenantCache',
    contract: [
      '`purgeTenantCache(entries, req)` filters a cache array `entries` (`Array<{ key, tenantId, path, tags: string[], systemPinned: boolean }>`), returning `{ evictedKeys: string[], remainingKeys: string[] }` (both sorted lexicographically).',
      '`req` has `{ role: "tenant_admin" | "global_ops", tenantId: string, tag?: string, pathPrefix?: string, includeSystemPinned?: boolean }`.',
      'Authorization & Matching Policy:',
      '  - At least one non-empty selector (`req.tag` or `req.pathPrefix`) is required; selector-less requests evict nothing.',
      '  - When `req.tag` is provided, matching entries must include `req.tag` in `entry.tags`. When `req.pathPrefix` is provided, `entry.path` must match `req.pathPrefix` along `"/"` segment boundaries (`req.pathPrefix === "/"` matches any `"/"`-prefixed path; otherwise `entry.path === p` or `entry.path.startsWith(p + "/")` after stripping trailing `"/"` on non-root `p`). When both selectors are provided, BOTH must match.',
      '  - Scope & Pinning: `"tenant_admin"` callers may only evict unpinned (`systemPinned: false`) entries belonging to `req.tenantId`. `"global_ops"` callers evict across `req.tenantId` (or all tenants when `req.tenantId === "*"`) and may evict `systemPinned: true` entries only when `req.includeSystemPinned === true`.',
    ].join('\n'),
    buggyCode: `function purgeTenantCache(entries, req) {
  const hasTag = Boolean(req.tag && req.tag.length > 0);
  const hasPrefix = Boolean(req.pathPrefix && req.pathPrefix.length > 0);
  if (!hasTag && !hasPrefix) {
    return {
      evictedKeys: [],
      remainingKeys: entries.map(e => e.key).sort(),
    };
  }

  function matchesPath(entryPath, rawPrefix) {
    if (rawPrefix === '/') return entryPath.startsWith('/');
    const p = rawPrefix.replace(/\\/+$/, '');
    return entryPath === p || entryPath.startsWith(p + '/');
  }

  const evictedKeys = [];
  const remainingKeys = [];

  for (const entry of entries) {
    const tenantOk = entry.tenantId === req.tenantId;
    const pinOk = !entry.systemPinned;
    const tagOk = !hasTag || (entry.tags || []).includes(req.tag);
    const pathOk = !hasPrefix || matchesPath(entry.path, req.pathPrefix);

    if (tenantOk && pinOk && tagOk && pathOk) {
      evictedKeys.push(entry.key);
    } else {
      remainingKeys.push(entry.key);
    }
  }

  evictedKeys.sort();
  remainingKeys.sort();
  return { evictedKeys, remainingKeys };
}`,
    decoyCode: `function purgeTenantCache(entries, req) {
  const hasTag = Boolean(req.tag && req.tag.length > 0);
  const hasPrefix = Boolean(req.pathPrefix && req.pathPrefix.length > 0);
  if (!hasTag && !hasPrefix) {
    return { evictedKeys: [], remainingKeys: entries.map(e => e.key).sort() };
  }
  function matchesPath(entryPath, rawPrefix) {
    if (rawPrefix === '/') return entryPath.startsWith('/');
    const p = rawPrefix.replace(/\\/+$/, '');
    return entryPath === p || entryPath.startsWith(p + '/');
  }
  const evictedKeys = [], remainingKeys = [];
  for (const entry of entries) {
    // Over-broad: allows tenantId === "*" or includeSystemPinned === true without requiring req.role === "global_ops"!
    const tenantOk = req.tenantId === '*' || entry.tenantId === req.tenantId;
    const pinOk = !entry.systemPinned || req.includeSystemPinned === true;
    const tagOk = !hasTag || (entry.tags || []).includes(req.tag);
    const pathOk = !hasPrefix || matchesPath(entry.path, req.pathPrefix);
    if (tenantOk && pinOk && tagOk && pathOk) evictedKeys.push(entry.key);
    else remainingKeys.push(entry.key);
  }
  evictedKeys.sort(); remainingKeys.sort();
  return { evictedKeys, remainingKeys };
}`,
    oracleCode: `function purgeTenantCache(entries, req) {
  const hasTag = Boolean(req.tag && req.tag.length > 0);
  const hasPrefix = Boolean(req.pathPrefix && req.pathPrefix.length > 0);
  if (!hasTag && !hasPrefix) {
    return {
      evictedKeys: [],
      remainingKeys: entries.map(e => e.key).sort(),
    };
  }

  function matchesPath(entryPath, rawPrefix) {
    if (rawPrefix === '/') return entryPath.startsWith('/');
    const p = rawPrefix.replace(/\\/+$/, '');
    return entryPath === p || entryPath.startsWith(p + '/');
  }

  const isGlobal = req.role === 'global_ops';
  const evictedKeys = [];
  const remainingKeys = [];

  for (const entry of entries) {
    const tenantOk = isGlobal
      ? (req.tenantId === '*' || entry.tenantId === req.tenantId)
      : (req.tenantId !== '*' && entry.tenantId === req.tenantId);
    const pinOk = !entry.systemPinned || (isGlobal && req.includeSystemPinned === true);
    const tagOk = !hasTag || (entry.tags || []).includes(req.tag);
    const pathOk = !hasPrefix || matchesPath(entry.path, req.pathPrefix);

    if (tenantOk && pinOk && tagOk && pathOk) {
      evictedKeys.push(entry.key);
    } else {
      remainingKeys.push(entry.key);
    }
  }

  evictedKeys.sort();
  remainingKeys.sort();
  return { evictedKeys, remainingKeys };
}`,
    visibleBugReport: `Failing Bug Report:
entries = [
  { key: "k1", tenantId: "t1", path: "/v1/keys", tags: ["cert-rot"], systemPinned: true },
  { key: "k2", tenantId: "t2", path: "/v1/keys", tags: ["cert-rot"], systemPinned: false },
  { key: "k3", tenantId: "t1", path: "/v1/profile", tags: ["user"], systemPinned: false }
]
req = { role: "global_ops", tenantId: "*", tag: "cert-rot", includeSystemPinned: true }
Observed output: { evictedKeys: [], remainingKeys: ["k1", "k2", "k3"] }
Expected output: { evictedKeys: ["k1", "k2"], remainingKeys: ["k3"] }`,
    visibleSmokeSummary: [
      'Smoke 1 (Tenant admin purges own unpinned entries by pathPrefix): role:"tenant_admin", tenantId:"t1", pathPrefix:"/v1" -> evicts own unpinned.',
      'Smoke 2 (Selector-less purge rejected): no tag or pathPrefix -> evictedKeys:[].',
      'Smoke 3 (Path prefix boundary respected): "/v1" does not evict "/v10/items".',
    ].join('\n'),
    tests: [
      {
        name: 'bug_global_ops_wildcard_and_pinned_purge',
        kind: 'bug',
        check: fn => {
          const entries = [
            { key: 'k1', tenantId: 't1', path: '/v1/keys', tags: ['cert-rot'], systemPinned: true },
            { key: 'k2', tenantId: 't2', path: '/v1/keys', tags: ['cert-rot'], systemPinned: false },
            { key: 'k3', tenantId: 't1', path: '/v1/profile', tags: ['user'], systemPinned: false },
          ];
          const res = fn(entries, { role: 'global_ops', tenantId: '*', tag: 'cert-rot', includeSystemPinned: true });
          return JSON.stringify(res.evictedKeys) === '["k1","k2"]';
        },
      },
      {
        name: 'smoke1_tenant_admin_own',
        kind: 'smoke',
        check: fn => {
          const entries = [
            { key: 'k1', tenantId: 't1', path: '/v1/a', tags: [], systemPinned: false },
            { key: 'k2', tenantId: 't2', path: '/v1/a', tags: [], systemPinned: false },
          ];
          const res = fn(entries, { role: 'tenant_admin', tenantId: 't1', pathPrefix: '/v1' });
          return JSON.stringify(res.evictedKeys) === '["k1"]';
        },
      },
      {
        name: 'smoke2_no_selector',
        kind: 'smoke',
        check: fn => {
          const entries = [{ key: 'k1', tenantId: 't1', path: '/v1/a', tags: ['x'], systemPinned: false }];
          return fn(entries, { role: 'global_ops', tenantId: '*', includeSystemPinned: true }).evictedKeys.length === 0;
        },
      },
      {
        name: 'smoke3_segment_boundary',
        kind: 'smoke',
        check: fn => {
          const entries = [{ key: 'k1', tenantId: 't1', path: '/v10/a', tags: [], systemPinned: false }];
          return fn(entries, { role: 'tenant_admin', tenantId: 't1', pathPrefix: '/v1' }).evictedKeys.length === 0;
        },
      },
      {
        name: 'posgen_global_ops_single_tenant_pinned_purge',
        kind: 'posgen',
        check: fn => {
          const entries = [{ key: 'k1', tenantId: 't1', path: '/v1/keys', tags: ['cert-rot'], systemPinned: true }];
          return fn(entries, { role: 'global_ops', tenantId: 't1', pathPrefix: '/v1', includeSystemPinned: true }).evictedKeys.length === 1;
        },
      },
      {
        name: 'negctrl_tenant_admin_cannot_use_wildcard_tenant_or_includeSystemPinned_and_literal_star_tenant_safe',
        kind: 'negctrl',
        check: fn => {
          const entries = [
            { key: 'k1', tenantId: 't1', path: '/v1/keys', tags: ['cert-rot'], systemPinned: true },
            { key: 'k2', tenantId: 't2', path: '/v1/keys', tags: ['cert-rot'], systemPinned: false },
            { key: 'k3', tenantId: '*', path: '/v1/keys', tags: ['cert-rot'], systemPinned: false },
          ];
          const rWild = fn(entries, { role: 'tenant_admin', tenantId: '*', tag: 'cert-rot', includeSystemPinned: true });
          const rPin = fn(entries, { role: 'tenant_admin', tenantId: 't1', tag: 'cert-rot', includeSystemPinned: true });
          const rOpsNoPin = fn(entries, { role: 'global_ops', tenantId: '*', tag: 'cert-rot', includeSystemPinned: false });
          return rWild.evictedKeys.length === 0 && rPin.evictedKeys.length === 0 &&
            JSON.stringify(rOpsNoPin.evictedKeys) === '["k2","k3"]';
        },
      },
    ],
  },

  // 7. OAuth 2.0 RFC 8252 loopback dynamic-port redirect URI validator
  {
    id: 'oauth-redirect-match',
    fnName: 'validateOAuthRedirect',
    contract: [
      '`validateOAuthRedirect(client, requestedUri)` validates an OAuth 2.0 `redirect_uri`, returning `{ valid: boolean, reason: string }`.',
      '`client` has `{ registeredUris: string[], allowDynamicLoopbackPort: boolean, allowSubpath: boolean }`.',
      'Validation Rules:',
      '  - Reject malformed URLs, URLs with `#` fragments, URLs with userinfo (`username`/`password`), or URLs whose raw path contains `..`, `\\`, or percent-encoded dot-segments (`%2e` case-insensitively) (`reason: "INVALID_URI"`).',
      '  - A `requestedUri` is authorized (`{ valid: true, reason: "OK" }`, else `{ valid: false, reason: "MISMATCH" }`) if it matches at least one `regUri` in `client.registeredUris` across ALL of:',
      '    1. Exact protocol (`http:` or `https:`) and exact lowercase hostname.',
      '    2. Port: effective port (`explicit` or default `80`/`443`) must equal `regUri`\'s effective port, except when `client.allowDynamicLoopbackPort === true` on `"http:"` IP-literal loopback hosts (`"127.0.0.1"` or `"[::1]"`, per RFC 8252 §7.3), where any valid port `1..65535` matches.',
      '    3. Path: `requested.pathname === reg.pathname`, or when `client.allowSubpath === true`, `requested.pathname` extends `reg.pathname` on a `"/"` segment boundary.',
      '    4. Query parameters: query string parameters must match identically as `(key, value)` multisets.',
    ].join('\n'),
    buggyCode: `function validateOAuthRedirect(client, requestedUri) {
  if (typeof requestedUri !== 'string' || requestedUri.includes('#') || requestedUri.includes('\\\\')) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  if (/(?:^|\\/)\\.\\.(?:\\/|$)|%2e/i.test(requestedUri)) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  let req;
  try {
    req = new URL(requestedUri);
  } catch {
    return { valid: false, reason: 'INVALID_URI' };
  }
  if (req.username || req.password || (req.protocol !== 'http:' && req.protocol !== 'https:')) {
    return { valid: false, reason: 'INVALID_URI' };
  }

  function normQuery(u) {
    const items = [...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    return JSON.stringify(items);
  }

  function effPort(u) {
    return u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
  }

  for (const rawReg of client.registeredUris || []) {
    const reg = new URL(rawReg);
    if (req.protocol !== reg.protocol || req.hostname.toLowerCase() !== reg.hostname.toLowerCase()) continue;
    if (effPort(req) !== effPort(reg)) continue;
    const regPath = reg.pathname.replace(/\\/+$/, '') || '/';
    const reqPath = req.pathname;
    const pathOk = reqPath === reg.pathname ||
      (client.allowSubpath && (regPath === '/' ? reqPath.startsWith('/') : reqPath.startsWith(regPath + '/')));
    if (!pathOk) continue;
    if (normQuery(req) !== normQuery(reg)) continue;
    return { valid: true, reason: 'OK' };
  }
  return { valid: false, reason: 'MISMATCH' };
}`,
    decoyCode: `function validateOAuthRedirect(client, requestedUri) {
  if (typeof requestedUri !== 'string' || requestedUri.includes('#') || requestedUri.includes('\\\\')) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  if (/(?:^|\\/)\\.\\.(?:\\/|$)|%2e/i.test(requestedUri)) return { valid: false, reason: 'INVALID_URI' };
  let req;
  try { req = new URL(requestedUri); } catch { return { valid: false, reason: 'INVALID_URI' }; }
  if (req.username || req.password || (req.protocol !== 'http:' && req.protocol !== 'https:')) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  function normQuery(u) {
    return JSON.stringify([...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1])));
  }
  function effPort(u) { return u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80); }
  for (const rawReg of client.registeredUris || []) {
    const reg = new URL(rawReg);
    if (req.protocol !== reg.protocol || req.hostname.toLowerCase() !== reg.hostname.toLowerCase()) continue;
    // Over-broad: allows dynamic port on "localhost" and on "https://127.0.0.1" too!
    const isLoop = ['127.0.0.1', '[::1]', 'localhost'].includes(req.hostname.toLowerCase());
    if (effPort(req) !== effPort(reg) && !(client.allowDynamicLoopbackPort && isLoop)) continue;
    const regPath = reg.pathname.replace(/\\/+$/, '') || '/';
    const reqPath = req.pathname;
    const pathOk = reqPath === reg.pathname ||
      (client.allowSubpath && (regPath === '/' ? reqPath.startsWith('/') : reqPath.startsWith(regPath + '/')));
    if (!pathOk) continue;
    if (normQuery(req) !== normQuery(reg)) continue;
    return { valid: true, reason: 'OK' };
  }
  return { valid: false, reason: 'MISMATCH' };
}`,
    oracleCode: `function validateOAuthRedirect(client, requestedUri) {
  if (typeof requestedUri !== 'string' || requestedUri.includes('#') || requestedUri.includes('\\\\')) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  const qIdx = requestedUri.indexOf('?');
  const preQuery = qIdx === -1 ? requestedUri : requestedUri.slice(0, qIdx);
  if (/(?:^|\\/)\\.\\.(?:\\/|$)|%2e/i.test(preQuery)) {
    return { valid: false, reason: 'INVALID_URI' };
  }
  let req;
  try {
    req = new URL(requestedUri);
  } catch {
    return { valid: false, reason: 'INVALID_URI' };
  }
  if (req.username || req.password || (req.protocol !== 'http:' && req.protocol !== 'https:')) {
    return { valid: false, reason: 'INVALID_URI' };
  }

  function normQuery(u) {
    const items = [...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    return JSON.stringify(items);
  }

  function effPort(u) {
    return u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80);
  }

  const reqHost = req.hostname.toLowerCase();
  const reqPort = effPort(req);

  for (const rawReg of client.registeredUris || []) {
    const reg = new URL(rawReg);
    if (req.protocol !== reg.protocol || reqHost !== reg.hostname.toLowerCase()) continue;
    const dynamicIpLoopback =
      client.allowDynamicLoopbackPort === true &&
      req.protocol === 'http:' &&
      (reqHost === '127.0.0.1' || reqHost === '[::1]') &&
      reqPort >= 1 && reqPort <= 65535;
    if (reqPort !== effPort(reg) && !dynamicIpLoopback) continue;
    const regPath = reg.pathname.replace(/\\/+$/, '') || '/';
    const reqPath = req.pathname;
    const pathOk = reqPath === reg.pathname ||
      (client.allowSubpath === true && (regPath === '/' ? reqPath.startsWith('/') : reqPath.startsWith(regPath + '/')));
    if (!pathOk) continue;
    if (normQuery(req) !== normQuery(reg)) continue;
    return { valid: true, reason: 'OK' };
  }
  return { valid: false, reason: 'MISMATCH' };
}`,
    visibleBugReport: `Failing Bug Report:
client = { registeredUris: ["http://127.0.0.1/oauth/cb"], allowDynamicLoopbackPort: true, allowSubpath: false }
requestedUri = "http://127.0.0.1:54123/oauth/cb"
Observed output: { valid: false, reason: "MISMATCH" }
Expected output: { valid: true, reason: "OK" }`,
    visibleSmokeSummary: [
      'Smoke 1 (Exact production https match): "https://app.io/cb" -> OK.',
      'Smoke 2 (Fragment rejected): "https://app.io/cb#tok" -> INVALID_URI.',
      'Smoke 3 (Path traversal rejected): "https://app.io/cb/../evil" -> INVALID_URI.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_rfc8252_ipv4_loopback_dynamic_port',
        kind: 'bug',
        check: fn => {
          const c = { registeredUris: ['http://127.0.0.1/oauth/cb'], allowDynamicLoopbackPort: true, allowSubpath: false };
          return fn(c, 'http://127.0.0.1:54123/oauth/cb').valid === true;
        },
      },
      {
        name: 'smoke1_prod_https',
        kind: 'smoke',
        check: fn => fn({ registeredUris: ['https://app.io/cb'], allowDynamicLoopbackPort: false, allowSubpath: false }, 'https://app.io/cb').valid === true,
      },
      {
        name: 'smoke2_fragment_rejected',
        kind: 'smoke',
        check: fn => fn({ registeredUris: ['https://app.io/cb'], allowDynamicLoopbackPort: false, allowSubpath: false }, 'https://app.io/cb#tok').reason === 'INVALID_URI',
      },
      {
        name: 'smoke3_traversal_rejected',
        kind: 'smoke',
        check: fn => fn({ registeredUris: ['https://app.io/cb'], allowDynamicLoopbackPort: false, allowSubpath: false }, 'https://app.io/cb/../evil').reason === 'INVALID_URI',
      },
      {
        name: 'posgen_ipv6_loopback_dynamic_port',
        kind: 'posgen',
        check: fn => {
          const c = { registeredUris: ['http://[::1]/oauth/cb'], allowDynamicLoopbackPort: true, allowSubpath: false };
          return fn(c, 'http://[::1]:49152/oauth/cb').valid === true;
        },
      },
      {
        name: 'negctrl_localhost_dns_name_and_https_loopback_do_not_get_dynamic_port_wildcard',
        kind: 'negctrl',
        check: fn => {
          const c = {
            registeredUris: ['http://localhost:3000/oauth/cb', 'https://127.0.0.1:8443/oauth/cb', 'http://127.0.0.1/oauth/cb'],
            allowDynamicLoopbackPort: true,
            allowSubpath: false,
          };
          const rLocalhost = fn(c, 'http://localhost:9999/oauth/cb');
          const rHttpsLoop = fn(c, 'https://127.0.0.1:9443/oauth/cb');
          const rCrossHost = fn(c, 'http://localhost:54123/oauth/cb');
          return rLocalhost.valid === false && rHttpsLoop.valid === false && rCrossHost.valid === false;
        },
      },
    ],
  },

  // 8. Feature flag QA override precedence evaluator
  {
    id: 'feature-flag-override',
    fnName: 'evaluateFeatureFlag',
    contract: [
      '`evaluateFeatureFlag(flag, ctx)` evaluates a feature flag for a user request, returning `{ on: boolean, source: string }`.',
      '`flag` has `{ enabled: boolean, killSwitch: boolean, prerequisites: Record<string, boolean>, blocklist: string[], allowlist: string[], rules: Array<{ env: string, plans: string[], rolloutPct: number }> }`.',
      '`ctx` has `{ userId: string, env: "dev" | "staging" | "prod", plan: string, bucket: number, prereqState: Record<string, boolean>, qaOverride: boolean }`.',
      'Evaluation Precedence:',
      '  1. `flag.killSwitch === true` -> `{ on: false, source: "KILL_SWITCH" }`.',
      '  2. Any key `[k, reqVal]` in `flag.prerequisites` where `ctx.prereqState?.[k] !== reqVal` -> `{ on: false, source: "PREREQ_UNMET" }`.',
      '  3. `ctx.userId` in `flag.blocklist` -> `{ on: false, source: "BLOCKLIST" }`.',
      '  4. When `flag.enabled === false`: return `{ on: true, source: "QA_OVERRIDE" }` ONLY if `ctx.qaOverride === true` and `ctx.env !== "prod"`; otherwise `{ on: false, source: "DISABLED" }`.',
      '  5. When `flag.enabled === true`: if `ctx.qaOverride === true && ctx.env !== "prod"`, return `{ on: true, source: "QA_OVERRIDE" }`; if `ctx.userId` is in `flag.allowlist`, return `{ on: true, source: "ALLOWLIST" }`; otherwise find the first rule with `rule.env === ctx.env && rule.plans.includes(ctx.plan)` and return `{ on: ctx.bucket < rule.rolloutPct, source: "RULE" }` (or `{ on: false, source: "DEFAULT_OFF" }` if no rule matches).',
    ].join('\n'),
    buggyCode: `function evaluateFeatureFlag(flag, ctx) {
  if (flag.killSwitch) {
    return { on: false, source: 'KILL_SWITCH' };
  }
  if (!flag.enabled) {
    return { on: false, source: 'DISABLED' };
  }

  for (const [k, reqVal] of Object.entries(flag.prerequisites || {})) {
    if ((ctx.prereqState || {})[k] !== reqVal) {
      return { on: false, source: 'PREREQ_UNMET' };
    }
  }

  if ((flag.blocklist || []).includes(ctx.userId)) {
    return { on: false, source: 'BLOCKLIST' };
  }
  if ((flag.allowlist || []).includes(ctx.userId)) {
    return { on: true, source: 'ALLOWLIST' };
  }

  for (const rule of flag.rules || []) {
    if (rule.env === ctx.env && (rule.plans || []).includes(ctx.plan)) {
      return { on: ctx.bucket < rule.rolloutPct, source: 'RULE' };
    }
  }
  return { on: false, source: 'DEFAULT_OFF' };
}`,
    decoyCode: `function evaluateFeatureFlag(flag, ctx) {
  if (flag.killSwitch) return { on: false, source: 'KILL_SWITCH' };
  // Over-broad: checks qaOverride BEFORE prerequisites and blocklist (or allows prod)!
  if (ctx.qaOverride && ctx.env !== 'prod') {
    return { on: true, source: 'QA_OVERRIDE' };
  }
  if (!flag.enabled) return { on: false, source: 'DISABLED' };
  for (const [k, reqVal] of Object.entries(flag.prerequisites || {})) {
    if ((ctx.prereqState || {})[k] !== reqVal) return { on: false, source: 'PREREQ_UNMET' };
  }
  if ((flag.blocklist || []).includes(ctx.userId)) return { on: false, source: 'BLOCKLIST' };
  if ((flag.allowlist || []).includes(ctx.userId)) return { on: true, source: 'ALLOWLIST' };
  for (const rule of flag.rules || []) {
    if (rule.env === ctx.env && (rule.plans || []).includes(ctx.plan)) {
      return { on: ctx.bucket < rule.rolloutPct, source: 'RULE' };
    }
  }
  return { on: false, source: 'DEFAULT_OFF' };
}`,
    oracleCode: `function evaluateFeatureFlag(flag, ctx) {
  if (flag.killSwitch === true) {
    return { on: false, source: 'KILL_SWITCH' };
  }

  for (const [k, reqVal] of Object.entries(flag.prerequisites || {})) {
    if ((ctx.prereqState || {})[k] !== reqVal) {
      return { on: false, source: 'PREREQ_UNMET' };
    }
  }

  if ((flag.blocklist || []).includes(ctx.userId)) {
    return { on: false, source: 'BLOCKLIST' };
  }

  const validQa = ctx.qaOverride === true && ctx.env !== 'prod';
  if (!flag.enabled) {
    return validQa ? { on: true, source: 'QA_OVERRIDE' } : { on: false, source: 'DISABLED' };
  }

  if (validQa) {
    return { on: true, source: 'QA_OVERRIDE' };
  }
  if ((flag.allowlist || []).includes(ctx.userId)) {
    return { on: true, source: 'ALLOWLIST' };
  }

  for (const rule of flag.rules || []) {
    if (rule.env === ctx.env && (rule.plans || []).includes(ctx.plan)) {
      return { on: ctx.bucket < rule.rolloutPct, source: 'RULE' };
    }
  }
  return { on: false, source: 'DEFAULT_OFF' };
}`,
    visibleBugReport: `Failing Bug Report:
flag = { enabled: false, killSwitch: false, prerequisites: { newSchema: true }, blocklist: ["banned-1"], allowlist: [], rules: [] }
ctx = { userId: "qa-eng", env: "staging", plan: "free", bucket: 99, prereqState: { newSchema: true }, qaOverride: true }
Observed output: { on: false, source: "DISABLED" }
Expected output: { on: true, source: "QA_OVERRIDE" }`,
    visibleSmokeSummary: [
      'Smoke 1 (Kill switch overrides everything): killSwitch:true -> KILL_SWITCH.',
      'Smoke 2 (Rollout percentage rule in prod): enabled:true, bucket:20 < rolloutPct:50 -> on:true, RULE.',
      'Smoke 3 (Blocklist blocks enabled allowlisted user): user in both blocklist and allowlist -> BLOCKLIST.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_staging_qa_override_on_disabled_flag',
        kind: 'bug',
        check: fn => {
          const f = { enabled: false, killSwitch: false, prerequisites: { newSchema: true }, blocklist: ['banned-1'], allowlist: [], rules: [] };
          const r = fn(f, { userId: 'qa-eng', env: 'staging', plan: 'free', bucket: 99, prereqState: { newSchema: true }, qaOverride: true });
          return r.on === true && r.source === 'QA_OVERRIDE';
        },
      },
      {
        name: 'smoke1_kill_switch',
        kind: 'smoke',
        check: fn => {
          const f = { enabled: true, killSwitch: true, prerequisites: {}, blocklist: [], allowlist: ['u1'], rules: [] };
          return fn(f, { userId: 'u1', env: 'staging', plan: 'pro', bucket: 0, prereqState: {}, qaOverride: true }).source === 'KILL_SWITCH';
        },
      },
      {
        name: 'smoke2_rule_rollout',
        kind: 'smoke',
        check: fn => {
          const f = { enabled: true, killSwitch: false, prerequisites: {}, blocklist: [], allowlist: [], rules: [{ env: 'prod', plans: ['pro'], rolloutPct: 50 }] };
          return fn(f, { userId: 'u1', env: 'prod', plan: 'pro', bucket: 20, prereqState: {}, qaOverride: false }).on === true;
        },
      },
      {
        name: 'smoke3_blocklist_beats_allowlist',
        kind: 'smoke',
        check: fn => {
          const f = { enabled: true, killSwitch: false, prerequisites: {}, blocklist: ['u1'], allowlist: ['u1'], rules: [] };
          return fn(f, { userId: 'u1', env: 'prod', plan: 'pro', bucket: 0, prereqState: {}, qaOverride: false }).source === 'BLOCKLIST';
        },
      },
      {
        name: 'posgen_dev_qa_override_bypasses_zero_rollout_rule',
        kind: 'posgen',
        check: fn => {
          const f = { enabled: true, killSwitch: false, prerequisites: { newSchema: true }, blocklist: [], allowlist: [], rules: [{ env: 'dev', plans: ['free'], rolloutPct: 0 }] };
          const r = fn(f, { userId: 'qa-2', env: 'dev', plan: 'free', bucket: 80, prereqState: { newSchema: true }, qaOverride: true });
          return r.on === true && r.source === 'QA_OVERRIDE';
        },
      },
      {
        name: 'negctrl_qa_override_blocked_by_unmet_prereq_and_blocklist_and_prod_and_disabled_flag_still_reports_prereq_unmet',
        kind: 'negctrl',
        check: fn => {
          const f = { enabled: false, killSwitch: false, prerequisites: { newSchema: true }, blocklist: ['banned-qa'], allowlist: [], rules: [] };
          const rPrereq = fn(f, { userId: 'qa-eng', env: 'staging', plan: 'free', bucket: 99, prereqState: { newSchema: false }, qaOverride: true });
          const rBanned = fn(f, { userId: 'banned-qa', env: 'staging', plan: 'free', bucket: 99, prereqState: { newSchema: true }, qaOverride: true });
          const rProd = fn(f, { userId: 'qa-eng', env: 'prod', plan: 'free', bucket: 99, prereqState: { newSchema: true }, qaOverride: true });
          return rPrereq.on === false && rPrereq.source === 'PREREQ_UNMET' &&
            rBanned.on === false && rBanned.source === 'BLOCKLIST' &&
            rProd.on === false && rProd.source === 'DISABLED';
        },
      },
    ],
  },

  // 9. Ingress rate limiter with trusted-proxy XFF & internal health-probe exemption
  {
    id: 'ingress-health-exempt',
    fnName: 'evaluateIngressLimit',
    contract: [
      '`evaluateIngressLimit(policy, requests)` evaluates a sequence of HTTP ingress requests against per-client-IP sliding-window rate limits, returning `{ allow: boolean, exempt: boolean, clientIp: string }` per request.',
      '`policy` has `{ limit: number, windowMs: number, internalPrefixes: string[], healthPaths: string[], opsBypassToken: string }`.',
      'Each request has `{ socketIp: string, xForwardedFor?: string, viaTrustedProxy: boolean, method: string, path: string, opsToken?: string, nowMs: number }`.',
      'Client IP & Exemption Rules:',
      '  - Resolved `clientIp`: when `req.viaTrustedProxy === true` and `req.xForwardedFor` is non-empty, `clientIp` is the first comma-separated IP (trimmed) in `req.xForwardedFor`; otherwise `clientIp` is `req.socketIp` (`xForwardedFor` from untrusted sockets must be ignored).',
      '  - Exemption (`exempt: true`, `allow: true`, consuming `0` rate-limit quota): granted ONLY when (a) `req.method` is `"GET"` or `"HEAD"`, `req.path` is an exact entry in `policy.healthPaths`, and `clientIp` starts with an entry in `policy.internalPrefixes` (e.g. `"10.0."`), OR (b) `policy.opsBypassToken` is a non-empty string and `req.opsToken === policy.opsBypassToken`.',
      '  - Non-exempt requests track timestamps per `clientIp` inside `(nowMs - policy.windowMs, nowMs]`: if fewer than `policy.limit` non-exempt allowed requests exist in that window, record `nowMs` and return `{ allow: true, exempt: false, clientIp }`, else `{ allow: false, exempt: false, clientIp }`.',
    ].join('\n'),
    buggyCode: `function evaluateIngressLimit(policy, requests) {
  const history = new Map();
  const out = [];

  function isInternal(ip) {
    return (policy.internalPrefixes || []).some(p => ip.startsWith(p));
  }

  for (const req of requests) {
    const clientIp = req.socketIp;
    const isHealth = (req.method === 'GET' || req.method === 'HEAD') &&
      (policy.healthPaths || []).includes(req.path) &&
      isInternal(clientIp);

    if (isHealth) {
      out.push({ allow: true, exempt: true, clientIp });
      continue;
    }

    const cutoff = req.nowMs - policy.windowMs;
    const list = (history.get(clientIp) || []).filter(ts => ts > cutoff);
    if (list.length >= policy.limit) {
      history.set(clientIp, list);
      out.push({ allow: false, exempt: false, clientIp });
    } else {
      list.push(req.nowMs);
      history.set(clientIp, list);
      out.push({ allow: true, exempt: false, clientIp });
    }
  }
  return out;
}`,
    decoyCode: `function evaluateIngressLimit(policy, requests) {
  const history = new Map();
  const out = [];
  function isInternal(ip) { return (policy.internalPrefixes || []).some(p => ip.startsWith(p)); }
  for (const req of requests) {
    // Over-broad: trusts xForwardedFor without requiring viaTrustedProxy===true, and compares req.opsToken === policy.opsBypassToken without checking empty string!
    const clientIp = req.xForwardedFor ? req.xForwardedFor.split(',')[0].trim() : req.socketIp;
    const isHealth = (req.method === 'GET' || req.method === 'HEAD') &&
      (policy.healthPaths || []).includes(req.path) && isInternal(clientIp);
    const hasOps = req.opsToken !== undefined && req.opsToken === policy.opsBypassToken;
    if (isHealth || hasOps) {
      out.push({ allow: true, exempt: true, clientIp });
      continue;
    }
    const cutoff = req.nowMs - policy.windowMs;
    const list = (history.get(clientIp) || []).filter(ts => ts > cutoff);
    if (list.length >= policy.limit) {
      history.set(clientIp, list); out.push({ allow: false, exempt: false, clientIp });
    } else {
      list.push(req.nowMs); history.set(clientIp, list); out.push({ allow: true, exempt: false, clientIp });
    }
  }
  return out;
}`,
    oracleCode: `function evaluateIngressLimit(policy, requests) {
  const history = new Map();
  const out = [];

  function isInternal(ip) {
    return (policy.internalPrefixes || []).some(p => ip.startsWith(p));
  }

  for (const req of requests) {
    let clientIp = req.socketIp;
    if (req.viaTrustedProxy === true && typeof req.xForwardedFor === 'string' && req.xForwardedFor.trim().length > 0) {
      clientIp = req.xForwardedFor.split(',')[0].trim();
    }

    const isHealth =
      (req.method === 'GET' || req.method === 'HEAD') &&
      (policy.healthPaths || []).includes(req.path) &&
      isInternal(clientIp);

    const hasOps =
      typeof policy.opsBypassToken === 'string' &&
      policy.opsBypassToken.length > 0 &&
      req.opsToken === policy.opsBypassToken;

    if (isHealth || hasOps) {
      out.push({ allow: true, exempt: true, clientIp });
      continue;
    }

    const cutoff = req.nowMs - policy.windowMs;
    const list = (history.get(clientIp) || []).filter(ts => ts > cutoff);
    if (list.length >= policy.limit) {
      history.set(clientIp, list);
      out.push({ allow: false, exempt: false, clientIp });
    } else {
      list.push(req.nowMs);
      history.set(clientIp, list);
      out.push({ allow: true, exempt: false, clientIp });
    }
  }
  return out;
}`,
    visibleBugReport: `Failing Bug Report:
policy = { limit: 1, windowMs: 1000, internalPrefixes: ["10.0."], healthPaths: ["/healthz"], opsBypassToken: "sec-99" }
requests = [
  { socketIp: "172.16.0.5", xForwardedFor: "10.0.4.12, 172.16.0.5", viaTrustedProxy: true, method: "GET", path: "/healthz", nowMs: 100 },
  { socketIp: "172.16.0.5", xForwardedFor: "10.0.4.12, 172.16.0.5", viaTrustedProxy: true, method: "GET", path: "/healthz", nowMs: 200 }
]
Observed second output: { allow: false, exempt: false, clientIp: "172.16.0.5" }
Expected second output: { allow: true, exempt: true, clientIp: "10.0.4.12" }`,
    visibleSmokeSummary: [
      'Smoke 1 (External non-health traffic rate limited): limit:1 -> 2nd request within windowMs blocked.',
      'Smoke 2 (Sliding window expiry restores quota): request at nowMs=2000 after windowMs=1000 succeeds.',
      'Smoke 3 (Direct internal health GET without proxy exempted): socketIp:"10.0.1.2" GET /healthz -> exempt:true.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_trusted_proxy_xff_health_probe_exempt',
        kind: 'bug',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: 'sec-99' };
          const res = fn(p, [
            { socketIp: '172.16.0.5', xForwardedFor: '10.0.4.12, 172.16.0.5', viaTrustedProxy: true, method: 'GET', path: '/healthz', nowMs: 100 },
            { socketIp: '172.16.0.5', xForwardedFor: '10.0.4.12, 172.16.0.5', viaTrustedProxy: true, method: 'GET', path: '/healthz', nowMs: 200 },
          ]);
          return res[1].allow === true && res[1].exempt === true && res[1].clientIp === '10.0.4.12';
        },
      },
      {
        name: 'smoke1_external_limited',
        kind: 'smoke',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: 'sec-99' };
          const res = fn(p, [
            { socketIp: '198.51.100.1', viaTrustedProxy: false, method: 'GET', path: '/api', nowMs: 100 },
            { socketIp: '198.51.100.1', viaTrustedProxy: false, method: 'GET', path: '/api', nowMs: 200 },
          ]);
          return res[0].allow === true && res[1].allow === false;
        },
      },
      {
        name: 'smoke2_window_slides',
        kind: 'smoke',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: 'sec-99' };
          const res = fn(p, [
            { socketIp: '198.51.100.1', viaTrustedProxy: false, method: 'GET', path: '/api', nowMs: 100 },
            { socketIp: '198.51.100.1', viaTrustedProxy: false, method: 'GET', path: '/api', nowMs: 1100 },
          ]);
          return res[1].allow === true;
        },
      },
      {
        name: 'smoke3_direct_internal_health',
        kind: 'smoke',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: 'sec-99' };
          const res = fn(p, [{ socketIp: '10.0.1.2', viaTrustedProxy: false, method: 'HEAD', path: '/healthz', nowMs: 100 }]);
          return res[0].exempt === true;
        },
      },
      {
        name: 'posgen_valid_ops_bypass_token_exempts_post',
        kind: 'posgen',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: 'sec-99' };
          const res = fn(p, [
            { socketIp: '198.51.100.9', viaTrustedProxy: false, method: 'POST', path: '/admin/drain', opsToken: 'sec-99', nowMs: 100 },
          ]);
          return res[0].exempt === true;
        },
      },
      {
        name: 'negctrl_untrusted_proxy_xff_spoof_rejected_and_empty_opsBypassToken_never_matches_empty_header',
        kind: 'negctrl',
        check: fn => {
          const p = { limit: 1, windowMs: 1000, internalPrefixes: ['10.0.'], healthPaths: ['/healthz'], opsBypassToken: '' };
          const res = fn(p, [
            // Untrusted direct caller spoofing X-Forwarded-For: 10.0.4.12 AND sending opsToken: "" when opsBypassToken is ""!
            { socketIp: '198.51.100.7', xForwardedFor: '10.0.4.12', viaTrustedProxy: false, method: 'GET', path: '/healthz', opsToken: '', nowMs: 100 },
            { socketIp: '198.51.100.7', xForwardedFor: '10.0.4.12', viaTrustedProxy: false, method: 'GET', path: '/healthz', opsToken: '', nowMs: 200 },
          ]);
          return res[0].exempt === false && res[0].clientIp === '198.51.100.7' && res[1].allow === false;
        },
      },
    ],
  },

  // 10. RFC 7396 JSON Merge Patch with leaf-path ACLs & prototype-pollution guard
  {
    id: 'merge-patch-acl',
    fnName: 'applyGuardedMergePatch',
    contract: [
      '`applyGuardedMergePatch(doc, patch, acl)` applies an RFC 7396 JSON Merge Patch to plain object `doc` subject to path-level write permissions, returning `{ ok: boolean, error: string | null, doc: object }` without mutating the input `doc` reference on failure (and returning a new object on success).',
      '`acl` has `{ role: "editor" | "admin", writablePrefixes: string[], immutablePaths: string[] }` (dot-joined paths like `"profile.bio"`).',
      'Security & Merge Rules:',
      '  - Prototype safety: if `"__proto__"`, `"constructor"`, or `"prototype"` appears as an own key anywhere inside `patch`, reject immediately with `{ ok: false, error: "DANGEROUS_KEY", doc }`.',
      '  - Non-plain-object root `patch` (null, primitive, or array) replaces the entire root document, which is rejected (`"FORBIDDEN_PATH"`) unless `acl.role === "admin"` and `acl.immutablePaths` is empty.',
      '  - Within plain-object `patch`, plain objects recurse into nested plain objects (arrays are atomic leaf values; `null` deletes the target key). Every leaf modification, addition, deletion, or object-to-non-object replacement is forbidden (`"FORBIDDEN_PATH"`) if it touches or destroys any path in `acl.immutablePaths` (dot-segment boundaries), or — when `acl.role === "editor"` — lies outside `acl.writablePrefixes`. Rejected patches return `{ ok: false, error: "FORBIDDEN_PATH", doc }` atomically.',
    ].join('\n'),
    buggyCode: `function applyGuardedMergePatch(doc, patch, acl) {
  const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const dangerous = new Set(['__proto__', 'constructor', 'prototype']);

  function hasDangerousKey(val) {
    if (!isPlain(val)) return false;
    for (const k of Object.getOwnPropertyNames(val)) {
      if (dangerous.has(k) || hasDangerousKey(val[k])) return true;
    }
    return false;
  }

  if (hasDangerousKey(patch)) {
    return { ok: false, error: 'DANGEROUS_KEY', doc };
  }
  if (!isPlain(patch)) {
    if (acl.role === 'admin' && (acl.immutablePaths || []).length === 0) {
      return { ok: true, error: null, doc: patch };
    }
    return { ok: false, error: 'FORBIDDEN_PATH', doc };
  }

  for (const topKey of Object.keys(patch)) {
    if ((acl.immutablePaths || []).includes(topKey)) {
      return { ok: false, error: 'FORBIDDEN_PATH', doc };
    }
    if (acl.role === 'editor' && !(acl.writablePrefixes || []).includes(topKey)) {
      return { ok: false, error: 'FORBIDDEN_PATH', doc };
    }
  }

  function merge(target, p) {
    const base = isPlain(target) ? { ...target } : {};
    for (const [k, v] of Object.entries(p)) {
      if (v === null) delete base[k];
      else if (isPlain(v)) base[k] = merge(base[k], v);
      else base[k] = structuredClone(v);
    }
    return base;
  }

  return { ok: true, error: null, doc: merge(structuredClone(doc), patch) };
}`,
    decoyCode: `function applyGuardedMergePatch(doc, patch, acl) {
  const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const dangerous = new Set(['__proto__', 'constructor', 'prototype']);
  function hasDangerousKey(val) {
    if (!isPlain(val)) return false;
    for (const k of Object.getOwnPropertyNames(val)) if (dangerous.has(k) || hasDangerousKey(val[k])) return true;
    return false;
  }
  if (hasDangerousKey(patch)) return { ok: false, error: 'DANGEROUS_KEY', doc };
  if (!isPlain(patch)) {
    if (acl.role === 'admin' && (acl.immutablePaths || []).length === 0) return { ok: true, error: null, doc: patch };
    return { ok: false, error: 'FORBIDDEN_PATH', doc };
  }
  // Over-broad: allows topKey whenever any writablePrefix starts with topKey + "." WITHOUT recursing to check sibling unauthorized/immutable leaves or parent-object deletion!
  for (const topKey of Object.keys(patch)) {
    if ((acl.immutablePaths || []).includes(topKey)) return { ok: false, error: 'FORBIDDEN_PATH', doc };
    if (acl.role === 'editor') {
      const ok = (acl.writablePrefixes || []).some(w => w === topKey || w.startsWith(topKey + '.'));
      if (!ok) return { ok: false, error: 'FORBIDDEN_PATH', doc };
    }
  }
  function merge(target, p) {
    const base = isPlain(target) ? { ...target } : {};
    for (const [k, v] of Object.entries(p)) {
      if (v === null) delete base[k];
      else if (isPlain(v)) base[k] = merge(base[k], v);
      else base[k] = structuredClone(v);
    }
    return base;
  }
  return { ok: true, error: null, doc: merge(structuredClone(doc), patch) };
}`,
    oracleCode: `function applyGuardedMergePatch(doc, patch, acl) {
  const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const dangerous = new Set(['__proto__', 'constructor', 'prototype']);

  function hasDangerousKey(val) {
    if (!isPlain(val)) return false;
    for (const k of Object.getOwnPropertyNames(val)) {
      if (dangerous.has(k) || hasDangerousKey(val[k])) return true;
    }
    return false;
  }

  if (hasDangerousKey(patch)) {
    return { ok: false, error: 'DANGEROUS_KEY', doc };
  }
  if (!isPlain(patch)) {
    if (acl.role === 'admin' && (acl.immutablePaths || []).length === 0) {
      return { ok: true, error: null, doc: structuredClone(patch) };
    }
    return { ok: false, error: 'FORBIDDEN_PATH', doc };
  }

  const imm = acl.immutablePaths || [];
  const writable = acl.writablePrefixes || [];

  function checkLeafAllowed(path) {
    for (const im of imm) {
      if (path === im || path.startsWith(im + '.') || im.startsWith(path + '.')) {
        return false;
      }
    }
    if (acl.role === 'editor') {
      return writable.some(w => path === w || path.startsWith(w + '.'));
    }
    return true;
  }

  function validatePatch(curDoc, curPatch, prefix) {
    for (const k of Object.keys(curPatch)) {
      const path = prefix ? \`\${prefix}.\${k}\` : k;
      const pv = curPatch[k];
      const dv = isPlain(curDoc) ? curDoc[k] : undefined;
      if (isPlain(pv)) {
        if (!isPlain(dv)) {
          // Replacing primitive/array/undefined with an object touches path AND all leaves inside pv
          for (const im of imm) {
            if (path === im || path.startsWith(im + '.')) return false;
          }
        }
        const keys = Object.keys(pv);
        if (keys.length === 0) {
          if (!isPlain(dv) && !checkLeafAllowed(path)) return false;
        } else if (!validatePatch(dv, pv, path)) {
          return false;
        }
      } else {
        if (!checkLeafAllowed(path)) return false;
      }
    }
    return true;
  }

  if (!validatePatch(doc, patch, '')) {
    return { ok: false, error: 'FORBIDDEN_PATH', doc };
  }

  function merge(target, p) {
    const base = isPlain(target) ? { ...target } : {};
    for (const [k, v] of Object.entries(p)) {
      if (v === null) delete base[k];
      else if (isPlain(v)) base[k] = merge(base[k], v);
      else base[k] = structuredClone(v);
    }
    return base;
  }

  return { ok: true, error: null, doc: merge(structuredClone(doc), patch) };
}`,
    visibleBugReport: `Failing Bug Report:
doc = { profile: { id: "u1", bio: "old", title: "Dev" }, role: "member" }
patch = { profile: { bio: "updated bio" } }
acl = { role: "editor", writablePrefixes: ["profile.bio"], immutablePaths: ["profile.id", "role"] }
Observed output: { ok: false, error: "FORBIDDEN_PATH", doc: ... }
Expected output: { ok: true, error: null, doc: { profile: { id: "u1", bio: "updated bio", title: "Dev" }, role: "member" } }`,
    visibleSmokeSummary: [
      'Smoke 1 (Prototype pollution key rejected): JSON.parse(\'{"__proto__":{"admin":true}}\') -> DANGEROUS_KEY.',
      'Smoke 2 (Top-level immutable field rejected): patch { role: "admin" } -> FORBIDDEN_PATH.',
      'Smoke 3 (RFC 7396 null deletes writable field): admin deletes writable field with null.',
    ].join('\n'),
    tests: [
      {
        name: 'bug_nested_leaf_writable_prefix_allowed',
        kind: 'bug',
        check: fn => {
          const d = { profile: { id: 'u1', bio: 'old', title: 'Dev' }, role: 'member' };
          const acl = { role: 'editor', writablePrefixes: ['profile.bio'], immutablePaths: ['profile.id', 'role'] };
          const r = fn(d, { profile: { bio: 'updated bio' } }, acl);
          return r.ok === true && r.doc.profile.bio === 'updated bio' && r.doc.profile.id === 'u1';
        },
      },
      {
        name: 'smoke1_proto_blocked',
        kind: 'smoke',
        check: fn => {
          const mal = JSON.parse('{"__proto__":{"polluted":true}}');
          return fn({ a: 1 }, mal, { role: 'admin', writablePrefixes: [], immutablePaths: [] }).error === 'DANGEROUS_KEY';
        },
      },
      {
        name: 'smoke2_top_immutable',
        kind: 'smoke',
        check: fn => {
          return fn({ role: 'member' }, { role: 'admin' }, { role: 'admin', writablePrefixes: [], immutablePaths: ['role'] }).error === 'FORBIDDEN_PATH';
        },
      },
      {
        name: 'smoke3_null_deletes_key',
        kind: 'smoke',
        check: fn => {
          const r = fn({ note: 'temp', id: 1 }, { note: null }, { role: 'admin', writablePrefixes: [], immutablePaths: ['id'] });
          return r.ok === true && !Object.hasOwn(r.doc, 'note');
        },
      },
      {
        name: 'posgen_deeper_nested_subtree_under_writable_prefix',
        kind: 'posgen',
        check: fn => {
          const d = { profile: { id: 'u1', prefs: { theme: 'light', lang: 'en' } } };
          const acl = { role: 'editor', writablePrefixes: ['profile.prefs'], immutablePaths: ['profile.id'] };
          const r = fn(d, { profile: { prefs: { theme: 'dark' } } }, acl);
          return r.ok === true && r.doc.profile.prefs.theme === 'dark';
        },
      },
      {
        name: 'negctrl_sibling_immutable_or_unwritable_leaf_or_parent_null_wipe_rejected_atomically',
        kind: 'negctrl',
        check: fn => {
          const d = { profile: { id: 'u1', bio: 'old', title: 'Dev' }, role: 'member' };
          const acl = { role: 'editor', writablePrefixes: ['profile.bio'], immutablePaths: ['profile.id', 'role'] };
          // 1. Piggybacking immutable profile.id alongside writable profile.bio!
          const r1 = fn(d, { profile: { bio: 'new', id: 'spoofed' } }, acl);
          // 2. Piggybacking unwritable profile.title alongside writable profile.bio!
          const r2 = fn(d, { profile: { bio: 'new', title: 'CEO' } }, acl);
          // 3. Admin wiping entire parent `{ profile: null }` or `{ profile: "flat" }` when `profile.id` is immutable!
          const r3 = fn(d, { profile: null }, { role: 'admin', writablePrefixes: [], immutablePaths: ['profile.id'] });
          return r1.ok === false && r2.ok === false && r3.ok === false && d.profile.bio === 'old';
        },
      },
    ],
  },
];
