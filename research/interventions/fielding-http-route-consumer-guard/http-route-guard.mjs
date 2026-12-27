// $0-LLM (<2ms) Fielding URI-Template HTTP Route-to-Consumer Contract Guard
// Complements symbol-import guards in src/adapters/pi/pi-hooks.mjs:1596-1675 and
// OpenAPI-file-only triggers in src/adapters/openapi-signals.mjs:90-126.

const TEST_FILE_RE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec|unit)\.[A-Za-z0-9]+$/i;

export function normalizeUriPathTemplate(rawUrlOrPath) {
  let s = String(rawUrlOrPath ?? '').trim();
  if (!s) return null;
  // Strip template prefix like `${baseUrl}` or `http://...`
  s = s.replace(/^\$\{[^}]+\}/, '').replace(/^https?:\/\/[^/]+/i, '');
  // Strip query string (`?...` or `?${...}`)
  const qIdx = s.indexOf('?');
  if (qIdx !== -1) s = s.slice(0, qIdx);
  if (!s.startsWith('/')) return null;

  const segs = s
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (
        seg.startsWith(':') ||
        /^\{[^}]+\}$/.test(seg) ||
        /^\$\{[^}]+\}$/.test(seg) ||
        seg === '([^/]+)' ||
        seg.includes('${')
      ) {
        return '*';
      }
      return seg;
    });

  return segs.length > 0 ? '/' + segs.join('/') : null;
}

export function extractServerRoutes(source) {
  const routes = [];
  const text = String(source ?? '');

  // Pattern 1: ROUTE_SPEC = { method: "GET", path: "/v1/..." }
  for (const m of text.matchAll(/method\s*:\s*["']([A-Z]+)["']\s*,\s*path\s*:\s*["']([^"']+)["']/g)) {
    const norm = normalizeUriPathTemplate(m[2]);
    if (norm) routes.push({ method: m[1].toUpperCase(), rawPath: m[2], normalizedPath: norm });
  }

  // Pattern 2: router.get("/v1/...", ...) or app.post("/api/...", ...)
  for (const m of text.matchAll(/\b(?:router|app)\.(get|post|put|patch|delete)\s*\(\s*["']([^"']+)["']/gi)) {
    const norm = normalizeUriPathTemplate(m[2]);
    if (norm) routes.push({ method: m[1].toUpperCase(), rawPath: m[2], normalizedPath: norm });
  }

  const dedup = new Map();
  for (const r of routes) dedup.set(`${r.method} ${r.normalizedPath}`, r);
  return [...dedup.values()];
}

export function extractClientHttpCalls(source) {
  const calls = [];
  const lines = String(source ?? '').split('\n');
  lines.forEach((line, idx) => {
    // Match httpRequest("METHOD", `...` | "...")
    let m = /\bhttpRequest\s*\(\s*["']([A-Z]+)["']\s*,\s*(?:`([^`]+)`|["']([^"']+)["'])/.exec(line);
    if (m) {
      const rawUrl = m[2] ?? m[3];
      const norm = normalizeUriPathTemplate(rawUrl);
      const qPart = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1) : '';
      if (norm) {
        calls.push({
          method: m[1].toUpperCase(),
          rawUrl,
          normalizedPath: norm,
          queryRaw: qPart,
          lineNumber: idx + 1,
        });
      }
      return;
    }

    // Match apiClient.<get|post|put|patch|delete>(`...` | "...")
    m = /\b(?:apiClient|client)\.(get|post|put|patch|delete)\s*\(\s*(?:`([^`]+)`|["']([^"']+)["'])/i.exec(line);
    if (m) {
      const rawUrl = m[2] ?? m[3];
      const norm = normalizeUriPathTemplate(rawUrl);
      const qPart = rawUrl.includes('?') ? rawUrl.slice(rawUrl.indexOf('?') + 1) : '';
      if (norm) {
        calls.push({
          method: m[1].toUpperCase(),
          rawUrl,
          normalizedPath: norm,
          queryRaw: qPart,
          lineNumber: idx + 1,
        });
      }
    }
  });
  return calls;
}

function extractBodyObjectKeys(source) {
  const keys = new Set();
  const text = String(source ?? '');
  for (const m of text.matchAll(/\bbody\s*:\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)) {
    const inner = m[1];
    // Strip nested object values so we inspect top-level keys of `body: { ... }` + 1-level nested keys
    const stripped = inner.replace(/:\s*\{[^{}]*\}/g, ': null');
    for (const part of stripped.split(',')) {
      const km = part.trim().match(/^([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::|$)/);
      if (km) keys.add(km[1]);
    }
  }
  return keys;
}

function extractSuccessStatuses(source) {
  const statuses = new Set();
  for (const m of String(source ?? '').matchAll(/\bstatus\s*:\s*(2\d\d)\b/g)) {
    statuses.add(Number(m[1]));
  }
  return [...statuses].sort();
}

function extractReqAccessKeys(source, kind) {
  const keys = new Set();
  const re = new RegExp(`\\breq\\.${kind}(?:\\?\\.|\\.)([A-Za-z_$][A-Za-z0-9_$]*)`, 'g');
  for (const m of String(source ?? '').matchAll(re)) {
    keys.add(m[1]);
  }
  return keys;
}

function hasStructuredErrorObject(source) {
  return /\berror\s*:\s*\{\s*code\s*:/.test(String(source ?? ''));
}

export function detectHttpRouteContractDelta(beforeSrc, afterSrc) {
  const routes = extractServerRoutes(afterSrc);
  if (routes.length === 0) return null;

  const beforeKeys = extractBodyObjectKeys(beforeSrc);
  const afterKeys = extractBodyObjectKeys(afterSrc);
  const removedBodyKeys = [...beforeKeys].filter((k) => !afterKeys.has(k));
  const addedBodyKeys = [...afterKeys].filter((k) => !beforeKeys.has(k));

  const beforeStatuses = extractSuccessStatuses(beforeSrc);
  const afterStatuses = extractSuccessStatuses(afterSrc);
  const oldStatus = beforeStatuses.find((s) => !afterStatuses.includes(s)) ?? null;
  const newStatus = afterStatuses.find((s) => !beforeStatuses.includes(s)) ?? null;

  const beforeQuery = extractReqAccessKeys(beforeSrc, 'query');
  const afterQuery = extractReqAccessKeys(afterSrc, 'query');
  const addedQueryKeys = [...afterQuery].filter((k) => !beforeQuery.has(k));

  const beforeReqBody = extractReqAccessKeys(beforeSrc, 'body');
  const afterReqBody = extractReqAccessKeys(afterSrc, 'body');
  const addedReqBodyKeys = [...afterReqBody].filter((k) => !beforeReqBody.has(k));

  const structuredErrorAdded = !hasStructuredErrorObject(beforeSrc) && hasStructuredErrorObject(afterSrc);

  const hasDelta =
    removedBodyKeys.length > 0 ||
    addedBodyKeys.length > 0 ||
    (oldStatus !== null && newStatus !== null) ||
    addedQueryKeys.length > 0 ||
    addedReqBodyKeys.length > 0 ||
    structuredErrorAdded;

  if (!hasDelta) return null;

  return {
    routes,
    removedBodyKeys,
    addedBodyKeys,
    oldStatus,
    newStatus,
    addedQueryKeys,
    addedReqBodyKeys,
    structuredErrorAdded,
  };
}

function consumerNeedsMigration(consumerSrc, call, delta) {
  const reasons = [];
  for (const rk of delta.removedBodyKeys) {
    const directBodyPropRe = new RegExp(
      `\\.body(?:\\?\\.|\\.)${rk}\\b|\\{[^{}]*\\b${rk}\\b[^{}]*\\}\\s*=\\s*[A-Za-z0-9_$]+\\.body\\b`,
    );
    if (directBodyPropRe.test(consumerSrc)) {
      reasons.push(`projects old field '.body.${rk}'`);
    }
  }
  if (delta.oldStatus !== null && delta.newStatus !== null) {
    if (new RegExp(`\\.status\\s*(?:===|!==)\\s*${delta.oldStatus}\\b`).test(consumerSrc)) {
      reasons.push(`checks old HTTP status ${delta.oldStatus} (now ${delta.newStatus})`);
    }
  }
  for (const qk of delta.addedQueryKeys) {
    if (!new RegExp(`\\b${qk}=`).test(call.queryRaw) && !consumerSrc.includes(`${qk}=`)) {
      reasons.push(`omits required query parameter '${qk}'`);
    }
  }
  for (const bk of delta.addedReqBodyKeys) {
    if (!new RegExp(`\\b${bk}\\b`).test(consumerSrc)) {
      reasons.push(`omits required request body field '${bk}'`);
    }
  }
  if (delta.structuredErrorAdded) {
    if (/\.error\.(?:toUpperCase|toLowerCase|slice|includes|startsWith)\b|typeof\s+[^=]+\.error\s*===\s*["']string["']/.test(consumerSrc)) {
      reasons.push(`treats 'body.error' as plain string instead of '{ code, message }'`);
    }
  }
  // Also catch envelope wrap where body: { data: { ... } } was added (`addedBodyKeys` includes `data`/`envelope` while consumer reads `body.<inner>` directly without `.data`)
  for (const ak of delta.addedBodyKeys) {
    if ((ak === 'data' || ak === 'payload' || ak === 'result') && !new RegExp(`\\.body(?:\\?\\.|\\.)${ak}\\b`).test(consumerSrc)) {
      reasons.push(`has not unwrapped new '.body.${ak}' response envelope`);
    }
  }
  return reasons;
}

export function scanUnadaptedHttpConsumers(workspaceFiles, editedPath, beforeSrc, afterSrc) {
  const delta = detectHttpRouteContractDelta(beforeSrc, afterSrc);
  if (!delta) return null;

  const routeKeys = new Set(delta.routes.map((r) => `${r.method} ${r.normalizedPath}`));
  const affectedConsumers = [];

  for (const fp of Object.keys(workspaceFiles).sort()) {
    if (fp === editedPath || TEST_FILE_RE.test(fp)) continue;
    if (fp.startsWith('services/api/')) continue; // Exclude server-side router/siblings
    const src = workspaceFiles[fp];
    const calls = extractClientHttpCalls(src);
    for (const c of calls) {
      if (!routeKeys.has(`${c.method} ${c.normalizedPath}`)) continue;
      const reasons = consumerNeedsMigration(src, c, delta);
      if (reasons.length === 0) continue;

      const lines = src.split('\n');
      const start = Math.max(0, c.lineNumber - 1);
      const end = Math.min(lines.length, c.lineNumber + 4);
      const snippet = [];
      for (let ln = start; ln < end; ln++) {
        if (lines[ln].trim()) snippet.push(`    L${ln + 1}: ${lines[ln].trim()}`);
      }
      affectedConsumers.push({
        file: fp,
        line: c.lineNumber,
        method: c.method,
        normalizedPath: c.normalizedPath,
        reasons,
        snippet: snippet.slice(0, 4),
      });
    }
  }

  return {
    delta,
    affectedConsumers,
  };
}

export function buildHttpRouteEditAdvisory(workspaceFiles, editedPath, beforeSrc, afterSrc, arm, sessionDeliveredSet) {
  if (arm === 'stock-edit-hook') return { text: '', triggered: false, matchedConsumers: 0 };

  const scan = scanUnadaptedHttpConsumers(workspaceFiles, editedPath, beforeSrc, afterSrc);
  if (!scan || scan.affectedConsumers.length === 0) {
    return { text: '', triggered: false, matchedConsumers: 0 };
  }

  const routeSig = scan.delta.routes.map((r) => `${r.method} ${r.normalizedPath}`).join(',');
  const dedupKey = `${editedPath}::${routeSig}`;
  if (sessionDeliveredSet) {
    if (sessionDeliveredSet.has(dedupKey) || sessionDeliveredSet.size >= 4) {
      return { text: '', triggered: false, matchedConsumers: scan.affectedConsumers.length };
    }
    sessionDeliveredSet.add(dedupKey);
  }

  if (arm === 'shipped-openapi-consumer-prose') {
    return {
      text: '\nNote: This edit modifies an HTTP endpoint contract (status code, request parameters, or response payload fields). Check client/SDK callers and BFF consumers across the workspace so HTTP wire contracts remain aligned.',
      triggered: true,
      matchedConsumers: scan.affectedConsumers.length,
    };
  }

  if (arm === 'fielding-route-template-consumer-slice') {
    const lines = [
      `\n[Modulator: HTTP Route Consumer Contract Guard — ${routeSig}]`,
      `Unadapted decoupled HTTP consumers matching normalized URI template (0 ESM imports):`,
    ];
    for (const c of scan.affectedConsumers) {
      lines.push(`  - ${c.file}:${c.line} (${c.reasons.join('; ')}):`);
      lines.push(...c.snippet);
    }
    return {
      text: lines.join('\n'),
      triggered: true,
      matchedConsumers: scan.affectedConsumers.length,
    };
  }

  return { text: '', triggered: false, matchedConsumers: 0 };
}
