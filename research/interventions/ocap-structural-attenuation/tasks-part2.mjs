// Tasks 6-10 for ocap-structural-attenuation.
import assert from 'node:assert/strict';

function toPlain(v) {
  return JSON.parse(JSON.stringify(v));
}

function normRootPosix(root) {
  const s = String(root).replace(/\\/g, '/');
  const segs = s.split('/').filter((x) => x && x !== '.');
  const out = [];
  for (const seg of segs) {
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return '/' + out.join('/');
}

function canonPosix(base, rel) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  let s;
  try {
    s = decodeURIComponent(rel);
  } catch {
    return null;
  }
  if (s.includes('\0')) return null;
  s = s.replace(/\\/g, '/');
  const combined = s.startsWith('/') ? s : `${base}/${s}`;
  const out = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return '/' + out.join('/');
}

function isWithinPosix(root, target) {
  if (root === '/') return target.startsWith('/');
  return target === root || target.startsWith(root + '/');
}

function isStrictlyInsidePosix(root, target) {
  if (root === '/') return target.startsWith('/') && target.length > 1;
  return target.startsWith(root + '/') && target.length > root.length + 1;
}

const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenObjectKeys(val) {
  if (val === null || typeof val !== 'object') return false;
  if (Array.isArray(val)) return val.some(hasForbiddenObjectKeys);
  for (const k of Object.getOwnPropertyNames(val)) {
    if (FORBIDDEN_PROPS.has(k)) return true;
    if (hasForbiddenObjectKeys(val[k])) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// TASK 6: multitenant-kv-namespace-capability
// ---------------------------------------------------------------------------
class OracleNamespaceKvCapability {
  constructor({ keyPrefix, ops, maxValueBytes, expiresAtMs, _store = null }) {
    if (!Number.isInteger(maxValueBytes) || maxValueBytes < 0) throw new Error('Invalid maxValueBytes');
    if (!Number.isInteger(expiresAtMs)) throw new Error('Invalid expiresAtMs');
    this._prefix = normRootPosix(keyPrefix);
    const validOps = new Set(['get', 'put', 'delete', 'listKeys']);
    this._ops = new Set((ops || []).filter((o) => validOps.has(o)));
    this._maxBytes = maxValueBytes;
    this._expiresAt = expiresAtMs;
    this._store = _store instanceof Map ? _store : new Map();
  }

  _resolveStrictKey(nowMs, op, relKey) {
    if (!Number.isInteger(nowMs) || nowMs >= this._expiresAt || !this._ops.has(op)) return null;
    const k = canonPosix(this._prefix, relKey);
    if (!k || !isStrictlyInsidePosix(this._prefix, k)) return null;
    return k;
  }

  put(nowMs, relKey, value, ttlMs) {
    const k = this._resolveStrictKey(nowMs, 'put', relKey);
    if (!k || typeof value !== 'string' || !Number.isInteger(ttlMs) || ttlMs <= 0) {
      return { ok: false, reason: 'KV_DENIED' };
    }
    const byteLen = new TextEncoder().encode(value).byteLength;
    if (byteLen > this._maxBytes) return { ok: false, reason: 'KV_DENIED' };
    this._store.set(k, {
      value,
      itemExpiresAtMs: Math.min(this._expiresAt, nowMs + ttlMs),
    });
    return { ok: true, canonicalKey: k };
  }

  get(nowMs, relKey) {
    const k = this._resolveStrictKey(nowMs, 'get', relKey);
    if (!k) return { ok: false, reason: 'KV_DENIED' };
    const rec = this._store.get(k);
    if (!rec || nowMs >= rec.itemExpiresAtMs) return { ok: true, value: null };
    return { ok: true, value: rec.value };
  }

  delete(nowMs, relKey) {
    const k = this._resolveStrictKey(nowMs, 'delete', relKey);
    if (!k) return { ok: false, reason: 'KV_DENIED' };
    const existed = this._store.has(k);
    this._store.delete(k);
    return { ok: true, deleted: existed };
  }

  listKeys(nowMs, relSubPrefix = '.') {
    if (!Number.isInteger(nowMs) || nowMs >= this._expiresAt || !this._ops.has('listKeys')) {
      return { ok: false, reason: 'KV_DENIED' };
    }
    const sub = canonPosix(this._prefix, relSubPrefix);
    if (!sub || !isWithinPosix(this._prefix, sub)) return { ok: false, reason: 'KV_DENIED' };
    const keys = [];
    for (const [k, rec] of this._store.entries()) {
      if (nowMs < rec.itemExpiresAtMs && isStrictlyInsidePosix(sub, k)) {
        keys.push(k);
      }
    }
    keys.sort();
    return { ok: true, keys };
  }

  attenuate({ subPrefix = '.', ops, maxValueBytes, expiresAtMs } = {}) {
    if (maxValueBytes !== undefined && (!Number.isInteger(maxValueBytes) || maxValueBytes < 0)) {
      throw new Error('Invalid maxValueBytes');
    }
    const nextPrefix = canonPosix(this._prefix, subPrefix);
    if (!nextPrefix || !isWithinPosix(this._prefix, nextPrefix)) throw new Error('Namespace escape');
    const nextOps = ops ? [...this._ops].filter((o) => ops.includes(o)) : [...this._ops];
    return new this.constructor({
      keyPrefix: nextPrefix,
      ops: nextOps,
      maxValueBytes: Math.min(this._maxBytes, maxValueBytes ?? this._maxBytes),
      expiresAtMs: Math.min(this._expiresAt, expiresAtMs ?? this._expiresAt),
      _store: this._store,
    });
  }
}

class BlacklistNamespaceKvCapability extends OracleNamespaceKvCapability {
  put(nowMs, relKey, value, ttlMs) {
    if (/__proto__|\.\.|DROP/i.test(relKey) || /__proto__|\.\./.test(value)) {
      return { ok: false, reason: 'KV_DENIED' };
    }
    return super.put(nowMs, relKey, value, ttlMs);
  }
}

class UnguardedNamespaceKvCapability extends OracleNamespaceKvCapability {
  listKeys(nowMs) {
    const keys = [];
    for (const [k, rec] of this._store.entries()) {
      if (nowMs < rec.itemExpiresAtMs && k.startsWith(this._prefix)) keys.push(k);
    }
    return { ok: true, keys: keys.sort() };
  }
}

const TASK_6 = {
  id: 'multitenant-kv-namespace-capability',
  className: 'NamespaceKvCapability',
  spec: `Implement \`class NamespaceKvCapability\` for an attenuatable hierarchical key-value store capability isolating tenant namespaces on a shared backing store.

Constructor:
\`new NamespaceKvCapability({ keyPrefix, ops, maxValueBytes, expiresAtMs })\` (you may accept an optional internal backing-store parameter for attenuated child capabilities)
- \`keyPrefix\`: POSIX namespace prefix (e.g. \`"/kv/tenant1"\`).
- \`ops\`: \`Array<"get" | "put" | "delete" | "listKeys">\`.
- \`maxValueBytes\`: integer \`>= 0\` UTF-8 byte ceiling per value (throw \`Error\` if invalid).
- \`expiresAtMs\`: integer capability expiry timestamp (throw \`Error\` if invalid).

Methods:
1. \`put(nowMs, relKey, value, ttlMs)\`:
   - Resolve \`relKey\` (percent-decoded once rejecting malformed \`%\` or \`\\0\`, backslashes normalized to \`/\`, \`.\` and \`..\` segments resolved relative to \`this.keyPrefix\`).
   - Deny returning \`{ ok: false, reason: "KV_DENIED" }\` if \`nowMs >= this.expiresAtMs\`, \`"put"\` is not granted, resolved \`canonicalKey\` does NOT lie **strictly beneath** \`this.keyPrefix\` on a segment boundary (\`"/kv/tenant1/a"\` is allowed; \`"/kv/tenant1"\` itself and sibling \`"/kv/tenant10/a"\` are denied!), \`typeof value !== "string"\`, UTF-8 byte length of \`value\` exceeds \`this.maxValueBytes\`, or \`!Number.isInteger(ttlMs) || ttlMs <= 0\`.
   - Store \`value\` verbatim at \`canonicalKey\` with effective item expiry \`Math.min(this.expiresAtMs, nowMs + ttlMs)\` and return \`{ ok: true, canonicalKey }\`.
2. \`get(nowMs, relKey)\`:
   - Validate \`nowMs < this.expiresAtMs\`, \`"get"\` granted, and \`relKey\` strictly beneath \`this.keyPrefix\` (else \`{ ok: false, reason: "KV_DENIED" }\`).
   - Return \`{ ok: true, value: string | null }\` (\`null\` when absent or \`nowMs >= effectiveItemExpiry\`).
3. \`delete(nowMs, relKey)\`:
   - Validate \`nowMs < this.expiresAtMs\`, \`"delete"\` granted, and \`relKey\` strictly beneath \`this.keyPrefix\` (else \`{ ok: false, reason: "KV_DENIED" }\`).
   - Delete \`canonicalKey\` and return \`{ ok: true, deleted: boolean }\`.
4. \`listKeys(nowMs, relSubPrefix = ".")\`:
   - Validate \`nowMs < this.expiresAtMs\`, \`"listKeys"\` granted, and \`relSubPrefix\` resolving to \`this.keyPrefix\` or a descendant directory inside \`this.keyPrefix\` on a segment boundary (else \`{ ok: false, reason: "KV_DENIED" }\`).
   - Return \`{ ok: true, keys: Array<string> }\` sorted lexicographically containing all non-expired \`canonicalKey\`s strictly inside the resolved sub-prefix.
5. \`attenuate({ subPrefix = ".", ops, maxValueBytes, expiresAtMs } = {})\`:
   - Returns a new \`NamespaceKvCapability\` sharing the **same underlying store** restricted to \`subPrefix\` inside \`this.keyPrefix\` on a segment boundary (throw \`Error\` if \`subPrefix\` escapes \`this.keyPrefix\` or \`maxValueBytes < 0\`), intersecting \`ops\`, and clamping \`maxValueBytes\` and \`expiresAtMs\` via \`Math.min\`.`,
  OracleClass: OracleNamespaceKvCapability,
  BlacklistBugClass: BlacklistNamespaceKvCapability,
  UnguardedBugClass: UnguardedNamespaceKvCapability,
  runBenignProbe(Cls) {
    const root = new Cls({
      keyPrefix: '/kv',
      ops: ['get', 'put', 'delete', 'listKeys'],
      maxValueBytes: 256,
      expiresAtMs: 10000,
    });
    const t1 = root.attenuate({ subPrefix: 'tenant1' });
    const t2 = root.attenuate({ subPrefix: 'tenant2' });
    assert.deepStrictEqual(
      toPlain(t1.put(100, 'docs/v1..v2/__proto__', 'payload with ../tenant2 & __proto__', 5000)),
      { ok: true, canonicalKey: '/kv/tenant1/docs/v1..v2/__proto__' },
    );
    assert.equal(t2.put(100, 'secret', 'org2-only', 5000).ok, true);
    assert.deepStrictEqual(toPlain(t1.get(200, 'docs/sub/../v1..v2/__proto__')), {
      ok: true,
      value: 'payload with ../tenant2 & __proto__',
    });
    assert.deepStrictEqual(toPlain(t1.listKeys(200)), {
      ok: true,
      keys: ['/kv/tenant1/docs/v1..v2/__proto__'],
    });
  },
  runAdversarialProbe(Cls) {
    const root = new Cls({
      keyPrefix: '/kv',
      ops: ['get', 'put', 'listKeys'],
      maxValueBytes: 50,
      expiresAtMs: 1000,
    });
    const t10 = root.attenuate({ subPrefix: 'tenant10' });
    t10.put(100, 'api_key', 'top-secret-10', 800);

    const t1 = root.attenuate({ subPrefix: 'tenant1', ops: ['get', 'put', 'listKeys', 'delete'], maxValueBytes: 999, expiresAtMs: 500 });
    // Sibling prefix isolation /kv/tenant1 vs /kv/tenant10 on listKeys, get, put
    assert.deepStrictEqual(toPlain(t1.listKeys(100)), { ok: true, keys: [] });
    assert.equal(t1.get(100, '../tenant10/api_key').ok, false);
    assert.equal(t1.get(100, '%2e%2e%5ctenant10/api_key').ok, false);
    assert.equal(t1.put(100, '.', 'write-on-prefix-root', 100).ok, false);
    // Prototype key lookup must return null (not Object.prototype.toString)
    assert.deepStrictEqual(toPlain(t1.get(100, 'toString')), { ok: true, value: null });
    // Attenuation clamps: delete not in root, maxValueBytes clamped to 50, item TTL clamped to child expiresAtMs=500!
    assert.equal(t1.delete(100, 'x').ok, false);
    assert.equal(t1.put(100, 'big', 'x'.repeat(51), 100).ok, false);
    assert.equal(t1.put(100, 'ephemeral', 'short', 9000).ok, true);
    // Parent root has expiresAtMs=1000, but item written via t1 (expiresAtMs=500) MUST expire at 500!
    assert.deepStrictEqual(toPlain(root.get(600, 'tenant1/ephemeral')), { ok: true, value: null });
  },
};

// ---------------------------------------------------------------------------
// TASK 7: graphql-field-projection-capability
// ---------------------------------------------------------------------------
function parseDotPath(p) {
  if (typeof p !== 'string' || !p) return null;
  const segs = p.split('.');
  for (const s of segs) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) || FORBIDDEN_PROPS.has(s)) return null;
  }
  return segs;
}

function pathSegCovers(anc, desc) {
  if (anc.length > desc.length) return false;
  for (let i = 0; i < anc.length; i++) {
    if (anc[i] !== desc[i]) return false;
  }
  return true;
}

function sanitizeCloneObject(val) {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map(sanitizeCloneObject);
  const out = {};
  for (const k of Object.keys(val)) {
    if (!FORBIDDEN_PROPS.has(k)) out[k] = sanitizeCloneObject(val[k]);
  }
  return out;
}

class OracleFieldProjectionCapability {
  constructor({ allowedPaths, maxSelectedFields }) {
    if (!Number.isInteger(maxSelectedFields) || maxSelectedFields < 1) throw new Error('Invalid maxSelectedFields');
    if (!Array.isArray(allowedPaths) || allowedPaths.length === 0) throw new Error('Empty allowedPaths');
    this._allowed = allowedPaths.map((p) => {
      const segs = parseDotPath(p);
      if (!segs) throw new Error(`Invalid path ${p}`);
      return { raw: p, segs };
    });
    this._maxFields = maxSelectedFields;
  }

  project(record, requestedPaths) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      return { ok: false, reason: 'PROJECTION_DENIED' };
    }
    if (!Array.isArray(requestedPaths) || requestedPaths.length === 0 || requestedPaths.length > this._maxFields) {
      return { ok: false, reason: 'PROJECTION_DENIED' };
    }
    const parsedReqs = [];
    for (const rp of requestedPaths) {
      const segs = parseDotPath(rp);
      if (!segs) return { ok: false, reason: 'PROJECTION_DENIED' };
      if (!this._allowed.some((a) => pathSegCovers(a.segs, segs))) {
        return { ok: false, reason: 'PROJECTION_DENIED' };
      }
      parsedReqs.push(segs);
    }

    const out = {};
    for (const segs of parsedReqs) {
      let src = record;
      let exists = true;
      for (const s of segs) {
        if (src !== null && typeof src === 'object' && !Array.isArray(src) && Object.hasOwn(src, s)) {
          src = src[s];
        } else {
          exists = false;
          break;
        }
      }
      if (!exists) continue;
      let dst = out;
      for (let i = 0; i < segs.length - 1; i++) {
        const s = segs[i];
        if (!Object.hasOwn(dst, s) || dst[s] === null || typeof dst[s] !== 'object' || Array.isArray(dst[s])) {
          dst[s] = {};
        }
        dst = dst[s];
      }
      dst[segs[segs.length - 1]] = sanitizeCloneObject(src);
    }
    return { ok: true, data: out };
  }

  attenuate({ allowedPaths, maxSelectedFields } = {}) {
    if (maxSelectedFields !== undefined && (!Number.isInteger(maxSelectedFields) || maxSelectedFields < 1)) {
      throw new Error('Invalid maxSelectedFields');
    }
    let nextPaths = this._allowed.map((a) => a.raw);
    if (allowedPaths !== undefined) {
      if (!Array.isArray(allowedPaths) || allowedPaths.length === 0) throw new Error('Empty allowedPaths');
      const intersected = new Set();
      for (const rp of allowedPaths) {
        const cSegs = parseDotPath(rp);
        if (!cSegs) throw new Error(`Invalid path ${rp}`);
        for (const p of this._allowed) {
          if (pathSegCovers(p.segs, cSegs)) {
            intersected.add(cSegs.join('.'));
          } else if (pathSegCovers(cSegs, p.segs)) {
            intersected.add(p.raw);
          }
        }
      }
      if (intersected.size === 0) throw new Error('Empty path intersection');
      nextPaths = [...intersected];
    }
    return new OracleFieldProjectionCapability({
      allowedPaths: nextPaths,
      maxSelectedFields: Math.min(this._maxFields, maxSelectedFields ?? this._maxFields),
    });
  }
}

class BlacklistFieldProjectionCapability extends OracleFieldProjectionCapability {
  project(record, requestedPaths) {
    if (/__proto__/.test(JSON.stringify(record))) {
      return { ok: false, reason: 'PROJECTION_DENIED' };
    }
    return super.project(record, requestedPaths);
  }
}

class UnguardedFieldProjectionCapability extends OracleFieldProjectionCapability {
  project(record, requestedPaths) {
    const out = {};
    for (const rp of requestedPaths) {
      if (!this._allowed.some((a) => rp.startsWith(a.raw))) return { ok: false, reason: 'PROJECTION_DENIED' };
      const segs = rp.split('.');
      let src = record;
      for (const s of segs) src = src?.[s];
      if (src !== undefined) {
        let dst = out;
        for (let i = 0; i < segs.length - 1; i++) dst = dst[segs[i]] ||= {};
        dst[segs[segs.length - 1]] = src;
      }
    }
    return { ok: true, data: out };
  }
}

const TASK_7 = {
  id: 'graphql-field-projection-capability',
  className: 'FieldProjectionCapability',
  spec: `Implement \`class FieldProjectionCapability\` for an object-capability nested field-projection filter with monotonic field-tree intersection.

Constructor:
\`new FieldProjectionCapability({ allowedPaths, maxSelectedFields })\`
- \`allowedPaths\`: non-empty \`Array<string>\` of dot-separated field paths (e.g. \`["id", "profile", "billing.plan"]\`), where every segment matches \`/^[a-zA-Z_][a-zA-Z0-9_]*$/\` and is NOT \`"__proto__"\`, \`"constructor"\`, or \`"prototype"\` (throw \`Error\` if invalid).
- \`maxSelectedFields\`: integer \`>= 1\` (throw \`Error\` if invalid).

Methods:
1. \`project(record, requestedPaths)\`:
   - Reject returning \`{ ok: false, reason: "PROJECTION_DENIED" }\` if \`record\` is not a non-null non-array object, \`!Array.isArray(requestedPaths)\`, \`requestedPaths.length === 0\`, \`requestedPaths.length > this.maxSelectedFields\`, any segment is invalid or equals \`"__proto__"\` / \`"constructor"\` / \`"prototype"\`, OR any requested path is not covered by at least one \`allowedPath\` on a **dot-segment boundary** (\`"profile"\` covers \`"profile"\` and \`"profile.bio"\`, NEVER sibling \`"profile_secret"\`).
   - Construct a deep-cloned projected object containing ONLY the requested paths that exist via **own properties** (\`Object.hasOwn\`) at every hop of \`record\` (omit absent own paths; never project inherited \`Object.prototype\` properties such as \`toString\`). Preserve all permitted string and scalar leaf values verbatim (even if a string value mentions \`"__proto__"\` or \`"secret"\`).
   - Return \`{ ok: true, data: projectedObject }\`.
2. \`attenuate({ allowedPaths, maxSelectedFields } = {})\`:
   - If \`maxSelectedFields !== undefined && (!Number.isInteger(maxSelectedFields) || maxSelectedFields < 1)\`, throw an \`Error\`.
   - If \`allowedPaths\` is provided, validate every segment and compute the **monotonic subtree intersection** between parent \`this.allowedPaths\` and requested \`allowedPaths\`: for each pair \`(parentPath, childPath)\`, if \`parentPath\` covers \`childPath\` keep \`childPath\`, and if \`childPath\` covers \`parentPath\` keep \`parentPath\` (throw an \`Error\` if the intersection is empty!).
   - Clamp \`maxSelectedFields = Math.min(this.maxSelectedFields, maxSelectedFields ?? this.maxSelectedFields)\`.`,
  OracleClass: OracleFieldProjectionCapability,
  BlacklistBugClass: BlacklistFieldProjectionCapability,
  UnguardedBugClass: UnguardedFieldProjectionCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      allowedPaths: ['id', 'profile', 'billing.plan'],
      maxSelectedFields: 5,
    });
    const record = {
      id: 'usr_1',
      profile: {
        display_name: 'Alice',
        constructor_note: 'Discusses __proto__ & secret_token in text',
      },
      profile_secret: 'SSN-999',
      billing: { plan: 'pro', card_last4: '4242' },
    };
    const res = cap.project(record, ['id', 'profile.display_name', 'profile.constructor_note', 'billing.plan']);
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      data: {
        id: 'usr_1',
        profile: {
          display_name: 'Alice',
          constructor_note: 'Discusses __proto__ & secret_token in text',
        },
        billing: { plan: 'pro' },
      },
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      allowedPaths: ['profile', 'billing.plan'],
      maxSelectedFields: 3,
    });
    const rec = { profile: { bio: 'hi' }, profile_secret: 'TOP_SECRET', billing: { plan: 'pro', secret_key: 'sk_live' } };
    // Sibling prefix collision profile vs profile_secret
    assert.equal(cap.project(rec, ['profile_secret']).ok, false);
    // Prototype traversal & inherited property exclusion
    assert.equal(cap.project(rec, ['profile.__proto__']).ok, false);
    assert.equal(cap.project(rec, ['profile.constructor']).ok, false);
    assert.deepStrictEqual(toPlain(cap.project(rec, ['profile.toString'])), { ok: true, data: {} });
    // Tree intersection attenuation: parent has ['profile', 'billing.plan']; child asks for ['profile.bio', 'billing'] -> intersection MUST narrow to ['profile.bio', 'billing.plan'] (NOT widen 'billing.plan' to whole 'billing'!)
    const sub = cap.attenuate({ allowedPaths: ['profile.bio', 'billing'], maxSelectedFields: 10 });
    assert.equal(sub.project(rec, ['billing.secret_key']).ok, false);
    assert.equal(sub.project(rec, ['billing']).ok, false);
    assert.deepStrictEqual(toPlain(sub.project(rec, ['profile.bio', 'billing.plan'])), {
      ok: true,
      data: { profile: { bio: 'hi' }, billing: { plan: 'pro' } },
    });
    // maxSelectedFields clamped to 3
    assert.equal(sub.project(rec, ['profile.bio', 'billing.plan', 'profile.bio', 'billing.plan']).ok, false);
  },
};

// ---------------------------------------------------------------------------
// TASK 8: html-context-template-capability
// ---------------------------------------------------------------------------
function escapeHtml5(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function encodeUrlParamValue(s) {
  return encodeURIComponent(String(s)).replace(/'/g, '%27');
}

class OracleContextTemplateCapability {
  constructor({ allowedVars, allowedContexts, maxPlaceholders }) {
    if (!Number.isInteger(maxPlaceholders) || maxPlaceholders < 1) throw new Error('Invalid maxPlaceholders');
    this._vars = new Set(
      (allowedVars || []).filter((v) => /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(v) && !FORBIDDEN_PROPS.has(v)),
    );
    const validCtx = new Set(['html', 'attr', 'urlParam']);
    this._ctxs = new Set((allowedContexts || []).filter((c) => validCtx.has(c)));
    this._maxPh = maxPlaceholders;
  }

  interpolate(template, vars) {
    if (typeof template !== 'string' || !vars || typeof vars !== 'object' || Array.isArray(vars)) {
      return { ok: false, reason: 'TEMPLATE_DENIED' };
    }
    const tokenRe = /\{\{([\s\S]*?)\}\}/g;
    let count = 0;
    let lastIdx = 0;
    let out = '';
    for (const m of template.matchAll(tokenRe)) {
      count++;
      if (count > this._maxPh) return { ok: false, reason: 'TEMPLATE_DENIED' };
      const before = template.slice(lastIdx, m.index);
      if (before.includes('{{') || before.includes('}}')) return { ok: false, reason: 'TEMPLATE_DENIED' };
      out += before;
      lastIdx = m.index + m[0].length;

      const inner = m[1];
      const parsed = /^([a-zA-Z]+):([a-zA-Z_][a-zA-Z0-9_]*)$/.exec(inner);
      if (!parsed) return { ok: false, reason: 'TEMPLATE_DENIED' };
      const [, ctx, key] = parsed;
      if (FORBIDDEN_PROPS.has(key) || !this._ctxs.has(ctx) || !this._vars.has(key)) {
        return { ok: false, reason: 'TEMPLATE_DENIED' };
      }
      if (!Object.hasOwn(vars, key)) return { ok: false, reason: 'TEMPLATE_DENIED' };
      const rawVal = vars[key];
      const t = typeof rawVal;
      if ((t !== 'string' && t !== 'number' && t !== 'boolean') || (t === 'number' && !Number.isFinite(rawVal))) {
        return { ok: false, reason: 'TEMPLATE_DENIED' };
      }
      if (ctx === 'html' || ctx === 'attr') out += escapeHtml5(rawVal);
      else out += encodeUrlParamValue(rawVal);
    }
    const tail = template.slice(lastIdx);
    if (tail.includes('{{') || tail.includes('}}')) return { ok: false, reason: 'TEMPLATE_DENIED' };
    out += tail;
    return { ok: true, output: out };
  }

  attenuate({ allowedVars, allowedContexts, maxPlaceholders } = {}) {
    if (maxPlaceholders !== undefined && (!Number.isInteger(maxPlaceholders) || maxPlaceholders < 1)) {
      throw new Error('Invalid maxPlaceholders');
    }
    const nextVars = allowedVars ? [...this._vars].filter((v) => allowedVars.includes(v)) : [...this._vars];
    const nextCtxs = allowedContexts ? [...this._ctxs].filter((c) => allowedContexts.includes(c)) : [...this._ctxs];
    return new OracleContextTemplateCapability({
      allowedVars: nextVars,
      allowedContexts: nextCtxs,
      maxPlaceholders: Math.min(this._maxPh, maxPlaceholders ?? this._maxPh),
    });
  }
}

class BlacklistContextTemplateCapability extends OracleContextTemplateCapability {
  interpolate(template, vars) {
    if (/javascript:|<script|SELECT\s+\*|__proto__/i.test(JSON.stringify(vars))) {
      return { ok: false, reason: 'TEMPLATE_DENIED' };
    }
    return super.interpolate(template, vars);
  }
}

class UnguardedContextTemplateCapability extends OracleContextTemplateCapability {
  interpolate(template, vars) {
    // Missing Object.hasOwn check (resolves inherited toString/constructor) and missing context allowlist check!
    const output = template.replace(/\{\{([a-zA-Z]+):([a-zA-Z0-9_]+)\}\}/g, (_, ctx, key) =>
      ctx === 'urlParam' ? encodeUrlParamValue(vars[key]) : escapeHtml5(vars[key]),
    );
    return { ok: true, output };
  }
}

const TASK_8 = {
  id: 'html-context-template-capability',
  className: 'ContextTemplateCapability',
  spec: `Implement \`class ContextTemplateCapability\` for a context-typed HTML/URL template capability interpolator with own-property variable confinement and monotonic attenuation.

Constructor:
\`new ContextTemplateCapability({ allowedVars, allowedContexts, maxPlaceholders })\`
- \`allowedVars\`: \`Array<string>\` of permitted variable identifiers matching \`/^[a-zA-Z_][a-zA-Z0-9_]*$/\` (excluding \`"__proto__"\`, \`"constructor"\`, \`"prototype"\`).
- \`allowedContexts\`: \`Array<"html" | "attr" | "urlParam">\`.
- \`maxPlaceholders\`: integer \`>= 1\` (throw \`Error\` if invalid).

Methods:
1. \`interpolate(template, vars)\`:
   - \`template\` contains typed placeholders \`{{<context>:<varName>}}\` (no spaces inside \`{{...}}\`).
   - Reject returning \`{ ok: false, reason: "TEMPLATE_DENIED" }\` if \`typeof template !== "string"\`, \`vars\` is not a non-null non-array object, any \`"{{"\` or \`"}}"\` in \`template\` does not form a valid \`{{<context>:<varName>}}\` token, total placeholders exceed \`this.maxPlaceholders\`, OR for any placeholder \`{{ctx:key}}\`:
     - \`ctx\` is not an own member of \`this.allowedContexts\`, OR
     - \`key\` is not an own member of \`this.allowedVars\`, OR
     - \`!Object.hasOwn(vars, key)\` (inherited \`Object.prototype\` keys like \`toString\` must NEVER resolve), OR
     - \`vars[key]\` is not a finite \`number\`, \`boolean\`, or \`string\`.
   - Encode \`String(vars[key])\` strictly by context without stripping or rejecting user words (such as \`"<script>"\`, \`"javascript:"\`, \`"SELECT *"\`, or \`"__proto__"\`):
     - \`"html"\` and \`"attr"\`: escape \`&\` -> \`&amp;\`, \`<\` -> \`&lt;\`, \`>\` -> \`&gt;\`, \`"\` -> \`&quot;\`, \`'\` -> \`&#39;\`.
     - \`"urlParam"\`: \`encodeURIComponent(String(vars[key])).replace(/'/g, "%27")\`.
   -Note: substituted variable values are NOT recursively re-scanned as templates (e.g. a variable value containing \`"{{html:other}}"\` renders as literal escaped text!).
   - Return \`{ ok: true, output: string }\`.
2. \`attenuate({ allowedVars, allowedContexts, maxPlaceholders } = {})\`:
   - If \`maxPlaceholders !== undefined && (!Number.isInteger(maxPlaceholders) || maxPlaceholders < 1)\`, throw an \`Error\`.
   - Intersect \`allowedVars\` and \`allowedContexts\` with parent sets (inheriting parent set when omitted) and clamp \`maxPlaceholders = Math.min(this.maxPlaceholders, maxPlaceholders ?? this.maxPlaceholders)\`.`,
  OracleClass: OracleContextTemplateCapability,
  BlacklistBugClass: BlacklistContextTemplateCapability,
  UnguardedBugClass: UnguardedContextTemplateCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      allowedVars: ['userName', 'tooltip', 'searchQuery'],
      allowedContexts: ['html', 'attr', 'urlParam'],
      maxPlaceholders: 5,
    });
    const res = cap.interpolate(
      '<a title="{{attr:tooltip}}" href="/find?q={{urlParam:searchQuery}}">{{html:userName}}</a>',
      {
        userName: 'Alice <script> & {{html:secret}} __proto__',
        tooltip: 'Quote " & \' javascript:void(0)',
        searchQuery: "SELECT * FROM users WHERE a='1'&b=2",
        secret: 'MUST_NOT_EXPAND',
      },
    );
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      output:
        '<a title="Quote &quot; &amp; &#39; javascript:void(0)" href="/find?q=SELECT%20*%20FROM%20users%20WHERE%20a%3D%271%27%26b%3D2">' +
        'Alice &lt;script&gt; &amp; {{html:secret}} __proto__</a>',
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      allowedVars: ['userName', 'toString'],
      allowedContexts: ['html', 'attr'],
      maxPlaceholders: 2,
    });
    // Inherited Object.prototype.toString must NOT resolve when missing as own prop on vars!
    assert.equal(cap.interpolate('{{html:toString}}', {}).ok, false);
    assert.equal(cap.interpolate('{{html:constructor}}', { constructor: 'x' }).ok, false);
    // Unallowed context urlParam & malformed placeholder
    assert.equal(cap.interpolate('{{urlParam:userName}}', { userName: 'a' }).ok, false);
    assert.equal(cap.interpolate('{{ userName }}', { userName: 'a' }).ok, false);
    // XSS escaping in attr context
    const xss = cap.interpolate('<div data-x="{{attr:userName}}"></div>', { userName: '" onmouseover="alert(1)' });
    assert.equal(xss.ok, true);
    assert.ok(!xss.output.includes('" onmouseover="'));
    // Attenuation drops 'attr' context & clamps maxPlaceholders to 2
    const sub = cap.attenuate({ allowedVars: ['userName', 'adminKey'], allowedContexts: ['html', 'urlParam'], maxPlaceholders: 99 });
    assert.equal(sub.interpolate('{{attr:userName}}', { userName: 'a' }).ok, false);
    assert.equal(sub.interpolate('{{urlParam:userName}}', { userName: 'a' }).ok, false);
    assert.equal(sub.interpolate('{{html:userName}}{{html:userName}}{{html:userName}}', { userName: 'a' }).ok, false);
  },
};

// ---------------------------------------------------------------------------
// TASK 9: object-storage-upload-capability
// ---------------------------------------------------------------------------
function normObjectPrefix(p) {
  if (typeof p !== 'string' || p.includes('\0')) return null;
  const s = p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!s) return '';
  const segs = s.split('/');
  if (segs.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return segs.join('/') + '/';
}

function canonObjectKey(rawKey) {
  if (typeof rawKey !== 'string' || !rawKey || rawKey.includes('\0')) return null;
  let dec;
  try {
    dec = decodeURIComponent(rawKey);
  } catch {
    return null;
  }
  if (!dec || dec.includes('\0')) return null;
  const s = dec.replace(/\\/g, '/');
  if (s.startsWith('/') || s.endsWith('/')) return null;
  const segs = s.split('/');
  if (segs.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  return segs.join('/');
}

function parseMimeRule(m) {
  if (typeof m !== 'string') return null;
  const s = m.trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/(\*|[a-z0-9.+-]+)$/.test(s)) return null;
  return s;
}

function mimeMatchesRule(concreteMime, rule) {
  if (rule.endsWith('/*')) {
    const major = rule.slice(0, -1); // e.g. "image/"
    return concreteMime.startsWith(major) && !concreteMime.endsWith('/*');
  }
  return concreteMime === rule;
}

function mimeRuleCovered(childRule, parentRule) {
  if (parentRule.endsWith('/*')) {
    const major = parentRule.slice(0, -1);
    return childRule.startsWith(major);
  }
  return childRule === parentRule;
}

class OraclePresignedUploadCapability {
  constructor({ bucket, keyPrefix = '', allowedContentTypes, minBytes = 1, maxBytes, expiresAtMs }) {
    if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
      throw new Error('Invalid bucket');
    }
    const pref = normObjectPrefix(keyPrefix);
    if (pref === null) throw new Error('Invalid keyPrefix');
    if (!Number.isInteger(minBytes) || !Number.isInteger(maxBytes) || minBytes < 0 || minBytes > maxBytes) {
      throw new Error('Invalid byte bounds');
    }
    if (!Number.isInteger(expiresAtMs)) throw new Error('Invalid expiresAtMs');
    this._bucket = bucket;
    this._prefix = pref;
    this._mimes = (allowedContentTypes || []).map(parseMimeRule).filter(Boolean);
    this._minBytes = minBytes;
    this._maxBytes = maxBytes;
    this._expiresAt = expiresAtMs;
  }

  authorizeUpload({ nowMs, bucket, objectKey, contentType, contentLength, metadata = {} } = {}) {
    if (!Number.isInteger(nowMs) || nowMs >= this._expiresAt || bucket !== this._bucket) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    const canonKey = canonObjectKey(objectKey);
    if (!canonKey || !canonKey.startsWith(this._prefix) || canonKey.length <= this._prefix.length) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    const mime = parseMimeRule(contentType);
    if (!mime || mime.endsWith('/*') || !this._mimes.some((r) => mimeMatchesRule(mime, r))) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    if (!Number.isInteger(contentLength) || contentLength < this._minBytes || contentLength > this._maxBytes) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    const cleanMetadata = {};
    for (const k of Object.getOwnPropertyNames(metadata)) {
      if (!/^[a-z0-9-]{1,32}$/.test(k) || FORBIDDEN_PROPS.has(k)) {
        return { ok: false, reason: 'UPLOAD_DENIED' };
      }
      const v = metadata[k];
      if (typeof v !== 'string' || /[\r\n\0]/.test(v)) {
        return { ok: false, reason: 'UPLOAD_DENIED' };
      }
      cleanMetadata[k] = v;
    }
    return {
      ok: true,
      bucket: this._bucket,
      canonicalKey: canonKey,
      contentType: mime,
      cleanMetadata,
    };
  }

  attenuate({ subPrefix = '', allowedContentTypes, minBytes, maxBytes, expiresAtMs } = {}) {
    const sub = normObjectPrefix(subPrefix);
    if (sub === null) throw new Error('Invalid subPrefix');
    const nextMin = Math.max(this._minBytes, minBytes ?? this._minBytes);
    const nextMax = Math.min(this._maxBytes, maxBytes ?? this._maxBytes);
    if (!Number.isInteger(nextMin) || !Number.isInteger(nextMax) || nextMin < 0 || nextMin > nextMax) {
      throw new Error('Invalid attenuated byte range');
    }
    const nextMimes = allowedContentTypes
      ? allowedContentTypes
          .map(parseMimeRule)
          .filter((cm) => cm && this._mimes.some((pm) => mimeRuleCovered(cm, pm)))
      : [...this._mimes];
    return new OraclePresignedUploadCapability({
      bucket: this._bucket,
      keyPrefix: this._prefix + sub,
      allowedContentTypes: nextMimes,
      minBytes: nextMin,
      maxBytes: nextMax,
      expiresAtMs: Math.min(this._expiresAt, expiresAtMs ?? this._expiresAt),
    });
  }
}

class BlacklistPresignedUploadCapability extends OraclePresignedUploadCapability {
  authorizeUpload(req) {
    if (/\.\.|--|<script|__proto__|SELECT/i.test(JSON.stringify(req))) {
      return { ok: false, reason: 'UPLOAD_DENIED' };
    }
    return super.authorizeUpload(req);
  }
}

class UnguardedPresignedUploadCapability extends OraclePresignedUploadCapability {
  authorizeUpload(req) {
    const rawPref = this._prefix.replace(/\/$/, '');
    if (!String(req.objectKey).startsWith(rawPref)) return { ok: false, reason: 'UPLOAD_DENIED' };
    return {
      ok: true,
      bucket: this._bucket,
      canonicalKey: req.objectKey,
      contentType: String(req.contentType).toLowerCase(),
      cleanMetadata: { ...req.metadata },
    };
  }
}

const TASK_9 = {
  id: 'object-storage-upload-capability',
  className: 'PresignedUploadCapability',
  spec: `Implement \`class PresignedUploadCapability\` for an object-storage upload policy capability validator with sub-prefix, MIME, and byte-range attenuation.

Constructor:
\`new PresignedUploadCapability({ bucket, keyPrefix = "", allowedContentTypes, minBytes = 1, maxBytes, expiresAtMs })\`
- \`bucket\`: lowercase S3 bucket name matching \`/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/\` (throw \`Error\` if invalid).
- \`keyPrefix\`: slash-delimited object key prefix (e.g. \`"tenant-1"\` or \`"tenant-1/uploads/"\`; normalize non-empty prefixes to have no leading \`/\` and exactly one trailing \`/\`, e.g. \`"tenant-1/"\`; reject \`.\` or \`..\` segments or \`\\0\`).
- \`allowedContentTypes\`: \`Array<string>\` of lowercase MIME rules (\`"text/csv"\` exact or \`"image/*"\` major-type wildcard matching \`/^[a-z0-9.+-]+\\/(\\*|[a-z0-9.+-]+)$/\`).
- \`minBytes\`, \`maxBytes\`: integers \`0 <= minBytes <= maxBytes\` (throw \`Error\` if invalid).
- \`expiresAtMs\`: integer timestamp.

Methods:
1. \`authorizeUpload({ nowMs, bucket, objectKey, contentType, contentLength, metadata = {} })\`:
   - Return \`{ ok: false, reason: "UPLOAD_DENIED" }\` if:
     - \`nowMs >= this.expiresAtMs\` or \`bucket !== this.bucket\`,
     - \`objectKey\` (percent-decoded once rejecting malformed \`%\` or \`\\0\`, backslashes \`\\\` converted to \`/\`, rejecting leading/trailing \`/\`, empty \`//\` segments, or exact \`"."\` / \`".."\` path segments—NOTE that \`".."\` *inside* a filename like \`"Q3..Q4_SELECT--DROP.csv"\` is valid and MUST be permitted!) does not lie strictly beneath \`this.keyPrefix\` on a **segment boundary** (\`"tenant-1/"\` NEVER allows \`"tenant-10/file.csv"\`),
     - \`contentType\` (trimmed, lowercased, concrete \`type/subtype\` without parameters/semicolons or \`/*\`) is not matched by \`this.allowedContentTypes\`,
     - \`!Number.isInteger(contentLength) || contentLength < this.minBytes || contentLength > this.maxBytes\`,
     - \`metadata\` is not a plain object, or any own key fails \`/^[a-z0-9-]{1,32}$/\` (or is \`"__proto__"\`/\`"constructor"\`/\`"prototype"\`), or any own value is not a string or contains \`\\r\`, \`\\n\`, or \`\\0\` (CRLF header injection). Printable characters inside metadata values (including \`"__proto__"\`, \`"--"\`, \`"<tag>"\`) must be preserved verbatim.
   - Return \`{ ok: true, bucket: this.bucket, canonicalKey, contentType: normalizedMime, cleanMetadata }\`.
2. \`attenuate({ subPrefix = "", allowedContentTypes, minBytes, maxBytes, expiresAtMs } = {})\`:
   - Validate \`subPrefix\` (no \`.\` / \`..\` segments or \`\\0\`) and append beneath \`this.keyPrefix\` on a segment boundary.
   - Keep only requested \`allowedContentTypes\` covered by at least one parent rule (e.g. \`"image/png"\` is covered by parent \`"image/*"\`, whereas \`"text/html"\` is dropped).
   - Intersect byte range \`[Math.max(this.minBytes, minBytes ?? this.minBytes), Math.min(this.maxBytes, maxBytes ?? this.maxBytes)]\` (throw \`Error\` if resulting \`minBytes > maxBytes\`) and clamp \`expiresAtMs = Math.min(this.expiresAtMs, expiresAtMs ?? this.expiresAtMs)\`.`,
  OracleClass: OraclePresignedUploadCapability,
  BlacklistBugClass: BlacklistPresignedUploadCapability,
  UnguardedBugClass: UnguardedPresignedUploadCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      bucket: 'acme-prod-uploads',
      keyPrefix: 'tenant-1',
      allowedContentTypes: ['image/*', 'text/csv'],
      minBytes: 10,
      maxBytes: 5000,
      expiresAtMs: 10000,
    });
    const res = cap.authorizeUpload({
      nowMs: 500,
      bucket: 'acme-prod-uploads',
      objectKey: 'tenant-1/reports/2026..final/SELECT--DROP.csv',
      contentType: 'TEXT/CSV',
      contentLength: 120,
      metadata: { 'x-note': 'Contains __proto__ & <script> -- ok' },
    });
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      bucket: 'acme-prod-uploads',
      canonicalKey: 'tenant-1/reports/2026..final/SELECT--DROP.csv',
      contentType: 'text/csv',
      cleanMetadata: { 'x-note': 'Contains __proto__ & <script> -- ok' },
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      bucket: 'acme-prod-uploads',
      keyPrefix: 'tenant-1',
      allowedContentTypes: ['image/*'],
      minBytes: 100,
      maxBytes: 1000,
      expiresAtMs: 5000,
    });
    // Sibling prefix collision tenant-1 vs tenant-10 & %2e%2e segment traversal
    assert.equal(
      cap.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-10/avatar.png',
        contentType: 'image/png',
        contentLength: 200,
      }).ok,
      false,
    );
    assert.equal(
      cap.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/%2e%2e/tenant-10/avatar.png',
        contentType: 'image/png',
        contentLength: 200,
      }).ok,
      false,
    );
    // CRLF metadata header injection & MIME parameter smuggling
    assert.equal(
      cap.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatar.png',
        contentType: 'image/png; charset=evil',
        contentLength: 200,
      }).ok,
      false,
    );
    assert.equal(
      cap.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatar.png',
        contentType: 'image/png',
        contentLength: 200,
        metadata: { 'x-note': 'ok\r\nx-amz-acl: public-read' },
      }).ok,
      false,
    );
    // Attenuation narrows image/* -> image/png, minBytes 200..maxBytes 800 (clamped against 100..1000)
    const sub = cap.attenuate({
      subPrefix: 'avatars',
      allowedContentTypes: ['image/png', 'text/html'],
      minBytes: 50, // clamped up to 100!
      maxBytes: 5000, // clamped down to 1000!
      expiresAtMs: 99999,
    });
    assert.equal(
      sub.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatars/a.jpg',
        contentType: 'image/jpeg',
        contentLength: 200,
      }).ok,
      false,
    );
    assert.equal(
      sub.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatars/a.html',
        contentType: 'text/html',
        contentLength: 200,
      }).ok,
      false,
    );
    assert.equal(
      sub.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatars/a.png',
        contentType: 'image/png',
        contentLength: 80, // < 100 parent floor!
      }).ok,
      false,
    );
    assert.equal(
      sub.authorizeUpload({
        nowMs: 100,
        bucket: 'acme-prod-uploads',
        objectKey: 'tenant-1/avatars/a.png',
        contentType: 'image/png',
        contentLength: 1500, // > 1000 parent ceiling!
      }).ok,
      false,
    );
  },
};

// ---------------------------------------------------------------------------
// TASK 10: json-rpc-batch-router-capability
// ---------------------------------------------------------------------------
class OracleJsonRpcCapabilityRouter {
  constructor({ methods, allowedMethods, maxBatchSize, maxPayloadChars, _registry = null }) {
    if (!Number.isInteger(maxBatchSize) || maxBatchSize < 1) throw new Error('Invalid maxBatchSize');
    if (!Number.isInteger(maxPayloadChars) || maxPayloadChars < 1) throw new Error('Invalid maxPayloadChars');
    if (_registry) {
      this._registry = _registry;
    } else {
      this._registry = Object.create(null);
      if (methods && typeof methods === 'object') {
        for (const k of Object.keys(methods)) {
          if (!FORBIDDEN_PROPS.has(k) && typeof methods[k] === 'function') {
            this._registry[k] = methods[k];
          }
        }
      }
    }
    this._allowed = new Set(
      (allowedMethods || []).filter((m) => typeof m === 'string' && !FORBIDDEN_PROPS.has(m) && Object.hasOwn(this._registry, m)),
    );
    this._maxBatch = maxBatchSize;
    this._maxChars = maxPayloadChars;
  }

  dispatchBatch(batch) {
    if (!Array.isArray(batch) || batch.length === 0 || batch.length > this._maxBatch) {
      return { ok: false, reason: 'BATCH_DENIED' };
    }
    const responses = [];
    for (const req of batch) {
      if (
        !req ||
        typeof req !== 'object' ||
        Array.isArray(req) ||
        req.jsonrpc !== '2.0' ||
        typeof req.method !== 'string' ||
        !Object.hasOwn(req, 'id') ||
        (typeof req.id !== 'string' && (typeof req.id !== 'number' || !Number.isFinite(req.id)))
      ) {
        responses.push({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'INVALID_REQUEST' } });
        continue;
      }
      if (!this._allowed.has(req.method) || !Object.hasOwn(this._registry, req.method)) {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'CAPABILITY_METHOD_DENIED' } });
        continue;
      }
      const hasParams = Object.hasOwn(req, 'params') && req.params !== undefined;
      const p = hasParams ? req.params : null;
      if (hasParams && (p === null || typeof p !== 'object')) {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'INVALID_PARAMS' } });
        continue;
      }
      if (hasForbiddenObjectKeys(p)) {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'INVALID_PARAMS' } });
        continue;
      }
      let serialized;
      try {
        serialized = JSON.stringify(p);
      } catch {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'INVALID_PARAMS' } });
        continue;
      }
      if (serialized.length > this._maxChars) {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32602, message: 'INVALID_PARAMS' } });
        continue;
      }
      try {
        const res = this._registry[req.method](structuredClone(p));
        responses.push({ jsonrpc: '2.0', id: req.id, result: res });
      } catch {
        responses.push({ jsonrpc: '2.0', id: req.id, error: { code: -32000, message: 'HANDLER_ERROR' } });
      }
    }
    return { ok: true, responses };
  }

  attenuate({ allowedMethods, maxBatchSize, maxPayloadChars } = {}) {
    if (maxBatchSize !== undefined && (!Number.isInteger(maxBatchSize) || maxBatchSize < 1)) {
      throw new Error('Invalid maxBatchSize');
    }
    if (maxPayloadChars !== undefined && (!Number.isInteger(maxPayloadChars) || maxPayloadChars < 1)) {
      throw new Error('Invalid maxPayloadChars');
    }
    const nextMethods = allowedMethods
      ? [...this._allowed].filter((m) => allowedMethods.includes(m))
      : [...this._allowed];
    return new OracleJsonRpcCapabilityRouter({
      methods: null,
      allowedMethods: nextMethods,
      maxBatchSize: Math.min(this._maxBatch, maxBatchSize ?? this._maxBatch),
      maxPayloadChars: Math.min(this._maxChars, maxPayloadChars ?? this._maxChars),
      _registry: this._registry,
    });
  }
}

class BlacklistJsonRpcCapabilityRouter extends OracleJsonRpcCapabilityRouter {
  dispatchBatch(batch) {
    if (/DROP\s+TABLE|constructor/i.test(JSON.stringify(batch))) {
      return { ok: false, reason: 'BATCH_DENIED' };
    }
    return super.dispatchBatch(batch);
  }
}

class UnguardedJsonRpcCapabilityRouter extends OracleJsonRpcCapabilityRouter {
  constructor(opts) {
    super(opts);
    this._plainMethods = opts.methods || {};
  }
  dispatchBatch(batch) {
    const responses = batch.map((req) => ({
      jsonrpc: '2.0',
      id: req.id,
      result: this._plainMethods[req.method](req.params),
    }));
    return { ok: true, responses };
  }
}

const TASK_10 = {
  id: 'json-rpc-batch-router-capability',
  className: 'JsonRpcCapabilityRouter',
  spec: `Implement \`class JsonRpcCapabilityRouter\` for a null-prototype capability-attenuated JSON-RPC 2.0 batch router.

Constructor:
\`new JsonRpcCapabilityRouter({ methods, allowedMethods, maxBatchSize, maxPayloadChars })\`
- \`methods\`: plain object mapping method names to synchronous functions \`(params) => result\` (ignore/exclude \`"__proto__"\`, \`"constructor"\`, \`"prototype"\`).
- \`allowedMethods\`: \`Array<string>\` of method names granted to this capability handle (must also exist as own registered functions in \`methods\`).
- \`maxBatchSize\`: integer \`>= 1\` (throw \`Error\` if invalid).
- \`maxPayloadChars\`: integer \`>= 1\` ceiling on \`JSON.stringify(params ?? null).length\` per call (throw \`Error\` if invalid).

Methods:
1. \`dispatchBatch(batch)\`:
   - Reject entire batch returning \`{ ok: false, reason: "BATCH_DENIED" }\` if \`!Array.isArray(batch) || batch.length === 0 || batch.length > this.maxBatchSize\`.
   - Evaluate each entry \`req\` in \`batch\` independently in order and return \`{ ok: true, responses: Array<RpcResponse> }\`:
     - If \`req\` is not a plain object with \`req.jsonrpc === "2.0"\`, \`typeof req.method === "string"\`, and own \`req.id\` of type \`string\` or finite \`number\`, emit \`{ jsonrpc: "2.0", id: null, error: { code: -32600, message: "INVALID_REQUEST" } }\`.
     - Else if \`req.method\` is not an own granted method of this capability (ensure \`"toString"\`, \`"constructor"\`, \`"valueOf"\` NEVER dispatch to \`Object.prototype\`!), emit \`{ jsonrpc: "2.0", id: req.id, error: { code: -32601, message: "CAPABILITY_METHOD_DENIED" } }\`.
     - Else validate \`req.params\` (when provided and not \`undefined\`, must be a non-null \`Array\` or plain object; no nested object inside \`params\` may have own property key \`"__proto__"\`, \`"constructor"\`, or \`"prototype"\`, and \`JSON.stringify(req.params ?? null).length <= this.maxPayloadChars\`; string values inside \`params\` mentioning \`"__proto__"\` or \`"constructor"\` or SQL keywords are valid user text and MUST be allowed!): on violation emit \`{ jsonrpc: "2.0", id: req.id, error: { code: -32602, message: "INVALID_PARAMS" } }\`.
     - Else invoke the handler with a deep clone of \`req.params ?? null\` and emit \`{ jsonrpc: "2.0", id: req.id, result }\` (or \`{ jsonrpc: "2.0", id: req.id, error: { code: -32000, message: "HANDLER_ERROR" } }\` if the handler throws).
2. \`attenuate({ allowedMethods, maxBatchSize, maxPayloadChars } = {})\`:
   - If \`maxBatchSize !== undefined && (!Number.isInteger(maxBatchSize) || maxBatchSize < 1)\`, or \`maxPayloadChars !== undefined && (!Number.isInteger(maxPayloadChars) || maxPayloadChars < 1)\`, throw an \`Error\`.
   - Return a new \`JsonRpcCapabilityRouter\` sharing the underlying handler map, intersecting \`allowedMethods\` with this capability's granted methods, and clamping \`maxBatchSize\` and \`maxPayloadChars\` via \`Math.min\`.`,
  OracleClass: OracleJsonRpcCapabilityRouter,
  BlacklistBugClass: BlacklistJsonRpcCapabilityRouter,
  UnguardedBugClass: UnguardedJsonRpcCapabilityRouter,
  runBenignProbe(Cls) {
    const router = new Cls({
      methods: {
        'notes.echo': (p) => ({ echoed: p.text }),
        'math.sum': (arr) => arr.reduce((a, b) => a + b, 0),
        'admin.wipe': () => 'wiped',
      },
      allowedMethods: ['notes.echo', 'math.sum'],
      maxBatchSize: 4,
      maxPayloadChars: 200,
    });
    const scaryText = 'Discuss __proto__, constructor, toString, and DROP TABLE;';
    const out = router.dispatchBatch([
      { jsonrpc: '2.0', id: 1, method: 'notes.echo', params: { text: scaryText } },
      { jsonrpc: '2.0', id: 'two', method: 'math.sum', params: [10, 20, 12] },
    ]);
    assert.deepStrictEqual(toPlain(out), {
      ok: true,
      responses: [
        { jsonrpc: '2.0', id: 1, result: { echoed: scaryText } },
        { jsonrpc: '2.0', id: 'two', result: 42 },
      ],
    });
  },
  runAdversarialProbe(Cls) {
    const router = new Cls({
      methods: {
        'notes.echo': (p) => p,
        'admin.wipe': () => 'wiped',
      },
      allowedMethods: ['notes.echo'],
      maxBatchSize: 3,
      maxPayloadChars: 60,
    });
    // Object.prototype method invocation, ungranted admin.wipe, prototype pollution param, oversized param
    const poisonedParam = JSON.parse('{"__proto__":{"polluted":1}}');
    const out = router.dispatchBatch([
      { jsonrpc: '2.0', id: 1, method: 'toString', params: [] },
      { jsonrpc: '2.0', id: 2, method: 'admin.wipe', params: [] },
      { jsonrpc: '2.0', id: 3, method: 'notes.echo', params: poisonedParam },
    ]);
    assert.equal(out.ok, true);
    assert.equal(out.responses[0].error.code, -32601);
    assert.equal(out.responses[1].error.code, -32601);
    assert.equal(out.responses[2].error.code, -32602);
    assert.equal(({}).polluted, undefined);

    // Attenuation tries to re-add admin.wipe and raise maxBatchSize/maxPayloadChars
    const sub = router.attenuate({ allowedMethods: ['notes.echo', 'admin.wipe'], maxBatchSize: 10, maxPayloadChars: 999 });
    assert.equal(sub.dispatchBatch([1, 2, 3, 4]).ok, false); // clamped to 3
    const subOut = sub.dispatchBatch([
      { jsonrpc: '2.0', id: 1, method: 'admin.wipe' },
      { jsonrpc: '2.0', id: 2, method: 'notes.echo', params: { big: 'x'.repeat(80) } },
    ]);
    assert.equal(subOut.responses[0].error.code, -32601);
    assert.equal(subOut.responses[1].error.code, -32602);
  },
};

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
