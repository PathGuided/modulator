import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/shotgun-parsing/${name}.json`, import.meta.url), 'utf8'));
}

export function makeSandbox() {
  const sb = {
    Object, Math, Number, String, Boolean, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, JSON, parseInt, parseFloat, isNaN, isFinite, Infinity, NaN,
    console: { log() {}, warn() {}, error() {} },
  };
  vm.createContext(sb);
  return sb;
}

// Distinguishes -0 from +0 so leaked IEEE-754 negative zero is caught!
export function strictCanonicalClone(val) {
  if (val === undefined) return { __undef: true };
  if (val === null || typeof val !== 'object') {
    if (typeof val === 'number' && Object.is(val, -0)) return { __negZero: true };
    if (typeof val === 'number' && Number.isNaN(val)) return { __nan: true };
    return val;
  }
  if (Array.isArray(val)) return Array.from(val, strictCanonicalClone);
  const out = {};
  for (const k of Object.keys(val).sort()) {
    out[k] = strictCanonicalClone(val[k]);
  }
  return out;
}

export function isStrictEqual(a, b) {
  try {
    assert.deepStrictEqual(strictCanonicalClone(a), strictCanonicalClone(b));
    return true;
  } catch {
    return false;
  }
}

export function compareStep(oracleFn, candidateFn) {
  let oVal = null, oErr = false;
  let cVal = null, cErr = false, cErrMsg = '';
  try { oVal = oracleFn(); } catch { oErr = true; }
  try { cVal = candidateFn(); } catch (err) { cErr = true; cErrMsg = String(err?.message || err); }
  if (oErr !== cErr) {
    return {
      ok: false,
      kind: oErr ? 'coercion-or-collision-accepted' : 'valid-input-rejected',
      detail: oErr ? `expected throw, got ${JSON.stringify(cVal)}` : `expected ${JSON.stringify(oVal)}, threw ${cErrMsg}`,
    };
  }
  if (!oErr && !isStrictEqual(cVal, oVal)) {
    return {
      ok: false,
      kind: 'canonical-drift',
      detail: `expected ${JSON.stringify(strictCanonicalClone(oVal))}, got ${JSON.stringify(strictCanonicalClone(cVal))}`,
    };
  }
  return { ok: true };
}

export function loadServiceFactory(code) {
  const sb = makeSandbox();
  vm.runInContext(`${code}\n;globalThis.__cs = typeof createService === 'function' ? createService : null;`, sb, { timeout: 1500 });
  if (typeof sb.__cs !== 'function') throw new Error('Missing function createService');
  return sb.__cs;
}

const FOOTER = `Keep internal reasoning concise and output ONLY one self-contained fenced \`\`\`js ... \`\`\` block defining \`function createService()\` (no imports/exports, no prose outside the fence).`;

export const ARM_GUIDANCE = {
  direct: '',
  'defensive-everywhere': `Validate, sanitize, and normalize inputs carefully inside every method and helper before operating on state: guard against malformed strings, whitespace/case variations, bad numeric coercions, \`-0\`, object prototype property collisions, duplicate or invalid batch items, and partial mutations on error.`,
  'canonical-recognizer-firewall': `Enforce a strict two-layer LangSec recognizer architecture:
1. Define pure entry canonicalizers at the top boundary (e.g. dedicated \`canon*\` recognizers for each domain primitive and batch payload) that strictly parse raw inputs into normalized plain values—normalizing case/whitespace/separators, converting \`-0\` to \`0\`, rejecting non-decimal/boolean/null/empty coercions, resolving \`undefined\` defaults via \`??\` without clobbering \`0\` or \`false\`, and validating/canonicalizing entire batches completely before any state mutation—using \`Map\`/\`Set\` containers for all keyed state so prototype keys like \`"constructor"\` or \`"__proto__"\` cannot collide.
2. Implement all core domain state logic exclusively over already-canonicalized values with zero ad-hoc input parsing inside state mutations or queries.`,
};

export function buildPrompt(serviceTask, arm) {
  if (!Object.hasOwn(ARM_GUIDANCE, arm)) throw new Error('Unknown arm: ' + arm);
  const extra = ARM_GUIDANCE[arm] ? `\n\n${ARM_GUIDANCE[arm]}` : '';
  return `${serviceTask.spec}${extra}\n\n${FOOTER}`;
}

// Shared strict recognizer primitives used ONLY inside our reference oracles
function parseStrictInt(raw) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) throw new Error('non-integer');
    return raw === 0 ? 0 : raw;
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!/^[+-]?\d+$/.test(s)) throw new Error('bad int string');
    const v = parseInt(s, 10);
    return v === 0 ? 0 : v;
  }
  throw new Error('invalid int type');
}

function parseNonNegInt(raw) {
  const v = parseStrictInt(raw);
  if (v < 0) throw new Error('negative');
  return v;
}

function parsePosInt(raw) {
  const v = parseStrictInt(raw);
  if (v <= 0) throw new Error('non-positive');
  return v;
}

function parseSlug(raw) {
  if (typeof raw !== 'string') throw new Error('bad slug');
  const s = raw.trim().toLowerCase();
  if (!s || /\s/.test(s)) throw new Error('empty or whitespace slug');
  return s;
}

function parsePosixPath(raw) {
  if (typeof raw !== 'string') throw new Error('bad path');
  const t = raw.trim().replace(/\\/g, '/');
  if (!t.startsWith('/')) throw new Error('must start with /');
  const stack = [];
  for (const seg of t.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length === 0) throw new Error('escapes root');
      stack.pop();
    } else {
      stack.push(seg.toLowerCase());
    }
  }
  return '/' + stack.join('/');
}

function parseDurationMs(raw) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0) throw new Error('bad ms');
    return raw;
  }
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^(\d+)\s*(ms|s|m)$/i);
    if (!m) {
      if (/^\d+$/.test(raw.trim())) {
        const v = parseInt(raw.trim(), 10);
        if (v <= 0) throw new Error('zero ms');
        return v;
      }
      throw new Error('bad duration');
    }
    const val = parseInt(m[1], 10);
    if (val <= 0) throw new Error('zero duration');
    const u = m[2].toLowerCase();
    return u === 'm' ? val * 60000 : u === 's' ? val * 1000 : val;
  }
  throw new Error('bad duration type');
}

function runSteps(createOracle, createCandidate, steps) {
  const or = createOracle();
  let ca;
  try {
    ca = createCandidate();
  } catch (err) {
    return { ok: false, step: -1, kind: 'init-throw', detail: String(err?.message || err) };
  }
  for (let i = 0; i < steps.length; i++) {
    const res = compareStep(() => steps[i](or), () => steps[i](ca));
    if (!res.ok) return { ok: false, step: i, ...res };
  }
  return { ok: true };
}

// ============================================================================
// 10 Disjoint Polymorphic-Input Services (LangSec Canonical Boundary Study)
// ============================================================================
export const SERVICES = [
  // 1. webhook-topic-router
  {
    id: 'webhook-topic-router',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage an event webhook topic router with delivery deduplication. Subscriber IDs and delivery IDs are non-empty trimmed lowercased strings without internal whitespace (identifiers like \`"constructor"\` or \`"toString"\` are valid). Topic patterns are dot-separated lowercase segments after trimming (e.g. \`" Orders.Created "\` -> \`"orders.created"\`); empty segments (\`"a..b"\`, \`".a"\`, \`""\`) are invalid. Subscriptions allow single-segment \`"*"\` wildcards (e.g. \`"orders.*"\`), whereas published event topics must be concrete (no \`"*"\`). Retry limits accept non-negative integers (normalizing \`-0\` to \`0\`) or base-10 integer strings (rejecting floats, booleans, \`null\`, \`""\`, hex). Invalid inputs or batch collisions must throw an \`Error\` atomically.

Methods:
- \`subscribe(subscriberId, topicPattern, opts = {})\` -> \`{ subscriberId, pattern, maxRetries }\` (\`opts.maxRetries\` defaults to \`3\` when \`undefined\`, preserving explicit \`0\`; upserts \`(subscriberId, pattern)\`).
- \`unsubscribeBatch(entries)\` -> \`{ removed }\` (array of \`{ subscriberId, topicPattern }\`; rejects atomically if any entry is malformed or two entries in the batch collide on canonical \`(subscriberId, pattern)\`; counts subscriptions actually deleted).
- \`routeEvent(deliveryId, topic, timestampMs)\` -> \`{ duplicate, matchedSubscribers, totalRetryBudget }\` (validates \`timestampMs\` as non-negative integer or base-10 string even on duplicates; if canonical \`deliveryId\` was already routed, returns \`{ duplicate: true, matchedSubscribers: [], totalRetryBudget: 0 }\`; otherwise matches every distinct subscriber having \`>= 1\` matching pattern—taking that subscriber's **maximum** \`maxRetries\` across its matching patterns for this event—returns sorted \`matchedSubscribers\` and the sum of their effective \`maxRetries\`).
- \`subscriberStats(subscriberId)\` -> \`{ subscriberId, patterns, deliveriesMatched }\` (sorted \`patterns\`, \`0\` if unknown).`,
    createOracle() {
      const parseTopic = (raw, allowWild) => {
        if (typeof raw !== 'string') throw new Error('bad topic');
        const t = raw.trim().toLowerCase();
        if (!t) throw new Error('empty');
        const segs = t.split('.');
        for (const s of segs) {
          if (!s || /\s/.test(s)) throw new Error('bad seg');
          if (s.includes('*') && (!allowWild || s !== '*')) throw new Error('bad wild');
        }
        return segs.join('.');
      };
      const subs = new Map(); // subId -> Map(pattern -> maxRetries)
      const matchedCount = new Map(); // subId -> int
      const deliveries = new Set();

      return {
        subscribe(subRaw, patRaw, opts = {}) {
          if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new Error('bad opts');
          const sid = parseSlug(subRaw);
          const pat = parseTopic(patRaw, true);
          const maxRetries = opts.maxRetries === undefined ? 3 : parseNonNegInt(opts.maxRetries);
          if (!subs.has(sid)) subs.set(sid, new Map());
          subs.get(sid).set(pat, maxRetries);
          return { subscriberId: sid, pattern: pat, maxRetries };
        },
        unsubscribeBatch(entries) {
          if (!Array.isArray(entries)) throw new Error('bad batch');
          const parsed = [];
          const seen = new Set();
          for (const e of entries) {
            if (!e || typeof e !== 'object') throw new Error('bad entry');
            const sid = parseSlug(e.subscriberId);
            const pat = parseTopic(e.topicPattern, true);
            const k = `${sid}|${pat}`;
            if (seen.has(k)) throw new Error('dup in batch');
            seen.add(k);
            parsed.push({ sid, pat });
          }
          let removed = 0;
          for (const p of parsed) {
            const m = subs.get(p.sid);
            if (m && m.delete(p.pat)) {
              removed++;
              if (m.size === 0) subs.delete(p.sid);
            }
          }
          return { removed };
        },
        routeEvent(delRaw, topRaw, tsRaw) {
          const did = parseSlug(delRaw);
          const top = parseTopic(topRaw, false);
          parseNonNegInt(tsRaw);
          if (deliveries.has(did)) return { duplicate: true, matchedSubscribers: [], totalRetryBudget: 0 };
          deliveries.add(did);
          const tSegs = top.split('.');
          const winners = [];
          let totalRetryBudget = 0;
          for (const [sid, m] of subs.entries()) {
            let best = -1;
            for (const [pat, mr] of m.entries()) {
              const pSegs = pat.split('.');
              if (pSegs.length === tSegs.length && pSegs.every((ps, i) => ps === '*' || ps === tSegs[i])) {
                if (mr > best) best = mr;
              }
            }
            if (best >= 0) {
              winners.push(sid);
              totalRetryBudget += best;
              matchedCount.set(sid, (matchedCount.get(sid) || 0) + 1);
            }
          }
          winners.sort();
          return { duplicate: false, matchedSubscribers: winners, totalRetryBudget };
        },
        subscriberStats(subRaw) {
          const sid = parseSlug(subRaw);
          const m = subs.get(sid);
          return {
            subscriberId: sid,
            patterns: m ? [...m.keys()].sort() : [],
            deliveriesMatched: matchedCount.get(sid) || 0,
          };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      // Shotgun bug: uses `opts.maxRetries || 3`, clobbering `0`!
      return {
        ...o,
        subscribe(s, p, opts = {}) { return o.subscribe(s, p, { maxRetries: opts?.maxRetries || 3 }); },
      };
    },
    steps: [
      s => s.subscribe(' Constructor ', ' Orders.* ', { maxRetries: '-0' }),
      s => s.subscribe('CONSTRUCTOR', 'orders.created', { maxRetries: '5' }),
      s => s.subscribe('toString', 'orders.created'),
      s => s.subscribe('bad', 'orders..created'),
      s => s.subscribe('bad', 'orders.created', { maxRetries: false }),
      s => s.subscribe('bad', 'orders.created', { maxRetries: '' }),
      s => s.routeEvent(' Del-1 ', ' ORDERS.CREATED ', '-0'),
      s => s.routeEvent('DEL-1', 'orders.created', 'bad_ts'), // must still validate tsRaw and throw!
      s => s.routeEvent('DEL-1', 'orders.created', '100'),
      s => s.unsubscribeBatch([
        { subscriberId: 'constructor', topicPattern: 'orders.created' },
        { subscriberId: ' CONSTRUCTOR ', topicPattern: ' Orders.Created ' }, // collision -> throw atomically!
      ]),
      s => s.subscriberStats(' constructor '),
      s => s.unsubscribeBatch([{ subscriberId: 'CONSTRUCTOR', topicPattern: 'orders.created' }]),
      s => s.routeEvent('del-2', 'orders.created', 200), // constructor now matches only orders.* with maxRetries=0!
      s => s.subscriberStats('toString'),
    ],
  },

  // 2. sku-promo-checkout
  {
    id: 'sku-promo-checkout',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a SKU catalog and promotional checkout calculator in integer cents. SKU codes trim surrounding whitespace, collapse internal whitespace or \`"_"\` runs to \`"-"\`, and uppercase (matching \`/^[A-Z0-9]+(-[A-Z0-9]+)*$/\`). Promo codes trim and uppercase (non-empty alphanumeric/hyphen/underscore; words like \`"CONSTRUCTOR"\` valid). Prices and fixed discounts accept non-negative integer cents (normalizing \`-0\` to \`0\`) or trimmed \`"$D.CC"\` 2-decimal dollar strings (e.g. \`"$12.50"\`, \`"$0.00"\`; floats, booleans, \`null\`, \`""\`, hex rejected). Quantities and basis points (\`0..10000\`) accept integer numbers or base-10 integer strings (\`qty >= 1\`). Invalid inputs or batch collisions must throw an \`Error\` atomically.

Methods:
- \`setCatalogBatch(items)\` -> \`{ updated, catalogSize }\` (array of \`{ sku, unitPrice }\`; rejects atomically on duplicate canonical \`sku\` within \`items\`).
- \`definePromo(code, spec)\` -> \`{ code, kind, value }\` (\`spec.kind\` trimmed lowercased in \`['bps', 'fixed']\`; for \`'bps'\`, \`value\` is \`0..10000\`; for \`'fixed'\`, \`value\` is non-negative cents).
- \`quoteCart(lineItems, promoCodes = [])\` -> \`{ lineCount, subtotalCents, discountCents, totalCents }\` (non-empty \`lineItems\` array of \`{ sku, qty }\` where multiple entries referencing the **same canonical \`sku\` consolidate their quantities**; \`promoCodes\` accepts a comma-separated string or array of distinct canonical promo codes—throwing if an unknown or duplicate promo code is passed! Apply all \`'bps'\` promos first by summing their bps capped at \`10000\` with \`Math.floor(subtotal * sumBps / 10000)\`, then add all \`'fixed'\` promo cents, capping total \`discountCents\` at \`subtotalCents\`; \`lineCount\` = distinct canonical SKUs in cart).
- \`removeSku(sku)\` -> \`{ removed }\` (boolean).`,
    createOracle() {
      const parseSku = raw => {
        if (typeof raw !== 'string') throw new Error('bad sku');
        const s = raw.trim().replace(/[\s_]+/g, '-').toUpperCase();
        if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(s)) throw new Error('bad sku fmt');
        return s;
      };
      const parsePromo = raw => {
        if (typeof raw !== 'string') throw new Error('bad promo');
        const s = raw.trim().toUpperCase();
        if (!/^[A-Z0-9_-]+$/.test(s)) throw new Error('bad promo fmt');
        return s;
      };
      const parseMoney = raw => {
        if (typeof raw === 'number') {
          if (!Number.isInteger(raw) || raw < 0) throw new Error('bad cents');
          return raw === 0 ? 0 : raw;
        }
        if (typeof raw === 'string') {
          const t = raw.trim();
          const dm = t.match(/^\$(\d+)\.(\d{2})$/);
          if (dm) return parseInt(dm[1], 10) * 100 + parseInt(dm[2], 10);
          if (/^[+]?\d+$/.test(t) || t === '-0') return parseInt(t, 10) === 0 ? 0 : parseInt(t, 10);
        }
        throw new Error('bad money');
      };
      const catalog = new Map();
      const promos = new Map();

      return {
        setCatalogBatch(items) {
          if (!Array.isArray(items)) throw new Error('bad items');
          const parsed = [];
          const seen = new Set();
          for (const it of items) {
            if (!it || typeof it !== 'object') throw new Error('bad item');
            const sku = parseSku(it.sku);
            if (seen.has(sku)) throw new Error('dup sku');
            seen.add(sku);
            parsed.push({ sku, price: parseMoney(it.unitPrice) });
          }
          for (const p of parsed) catalog.set(p.sku, p.price);
          return { updated: parsed.length, catalogSize: catalog.size };
        },
        definePromo(codeRaw, spec) {
          if (!spec || typeof spec !== 'object') throw new Error('bad spec');
          const code = parsePromo(codeRaw);
          const kind = typeof spec.kind === 'string' ? spec.kind.trim().toLowerCase() : '';
          let value;
          if (kind === 'bps') {
            value = parseNonNegInt(spec.value);
            if (value > 10000) throw new Error('bps > 10000');
          } else if (kind === 'fixed') {
            value = parseMoney(spec.value);
          } else {
            throw new Error('bad kind');
          }
          promos.set(code, { kind, value });
          return { code, kind, value };
        },
        quoteCart(lineItems, promoInput = []) {
          if (!Array.isArray(lineItems) || lineItems.length === 0) throw new Error('empty cart');
          const consolidated = new Map();
          for (const li of lineItems) {
            if (!li || typeof li !== 'object') throw new Error('bad line');
            const sku = parseSku(li.sku);
            if (!catalog.has(sku)) throw new Error('unknown sku');
            const qty = parsePosInt(li.qty);
            consolidated.set(sku, (consolidated.get(sku) || 0) + qty);
          }
          let promoList;
          if (typeof promoInput === 'string') {
            promoList = promoInput.trim() === '' ? [] : promoInput.split(',');
          } else if (Array.isArray(promoInput)) {
            promoList = promoInput;
          } else {
            throw new Error('bad promos');
          }
          const seenP = new Set();
          let sumBps = 0, sumFixed = 0;
          for (const pr of promoList) {
            const code = parsePromo(pr);
            if (seenP.has(code) || !promos.has(code)) throw new Error('dup or unknown promo');
            seenP.add(code);
            const p = promos.get(code);
            if (p.kind === 'bps') sumBps += p.value;
            else sumFixed += p.value;
          }
          let subtotalCents = 0;
          for (const [sku, qty] of consolidated.entries()) subtotalCents += catalog.get(sku) * qty;
          const bpsDisc = Math.floor((subtotalCents * Math.min(10000, sumBps)) / 10000);
          const discountCents = Math.min(subtotalCents, bpsDisc + sumFixed);
          return {
            lineCount: consolidated.size,
            subtotalCents,
            discountCents,
            totalCents: subtotalCents - discountCents,
          };
        },
        removeSku(skuRaw) {
          return { removed: catalog.delete(parseSku(skuRaw)) };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return {
        ...o,
        removeSku(s) { return { removed: false && Boolean(s) }; },
      };
    },
    steps: [
      s => s.setCatalogBatch([
        { sku: ' tee_shirt 01 ', unitPrice: '$19.99' },
        { sku: 'mug-02', unitPrice: -0 },
      ]),
      s => s.setCatalogBatch([
        { sku: 'hat_1', unitPrice: 500 },
        { sku: 'HAT-1', unitPrice: 600 }, // dup -> throw atomically!
      ]),
      s => s.definePromo(' constructor ', { kind: ' BPS ', value: '1000' }),
      s => s.definePromo('TAKE5', { kind: 'fixed', value: '$5.00' }),
      s => s.definePromo('bad', { kind: 'fixed', value: 12.5 }),
      s => s.quoteCart(
        [{ sku: 'tee_shirt_01', qty: '2' }, { sku: ' TEE-SHIRT-01 ', qty: 1 }, { sku: 'MUG_02', qty: 4 }],
        'constructor, take5'
      ),
      s => s.quoteCart([{ sku: 'TEE-SHIRT-01', qty: 1 }], ['TAKE5', ' take5 ']), // dup promo -> throw!
      s => s.removeSku(' tee shirt_01 '),
    ],
  },

  // 3. dns-zone-records
  {
    id: 'dns-zone-records',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage an authoritative DNS zone store enforcing CNAME exclusivity. Domain names (FQDNs) trim whitespace, lowercase ASCII, strip optional single trailing dot, validate non-empty dot-separated labels matching \`/^[a-z0-9-]+$/\`, and normalize to include a single trailing dot (e.g. \`" Api.Example.COM "\` -> \`"api.example.com."\`; \`"a..b.com"\` or \`"a.b.."\` invalid). Record types normalize to uppercase in \`['A', 'CNAME', 'TXT']\`. Values trim whitespace (non-empty; for \`'CNAME'\`, \`value\` is itself canonicalized as an FQDN!). TTLs accept \`undefined\` (default \`300\`), non-negative integer seconds (normalizing \`-0\` to \`0\`), or \`"<nonNegInt>[s|m|h]"\` strings (e.g. \`"0s"\`, \`"5m"\`, \`"1h"\`; floats/booleans/\`""\`/\`null\` rejected). **CNAME exclusivity**: an FQDN holding a \`CNAME\` cannot coexist with \`A\` or \`TXT\` records at the same FQDN, and holds at most one \`CNAME\` target (upserting a \`CNAME\` overwrites an existing \`CNAME\`'s target/TTL iff no \`A\`/\`TXT\` exists at that FQDN; \`A\`/\`TXT\` records store distinct \`value\` sets per \`(fqdn, type)\` updating the RRset's TTL). Invalid calls or batch violations must throw an \`Error\` atomically.

Methods:
- \`upsertBatch(records)\` -> \`{ applied, totalRrsets }\` (array of \`{ name, type, value, ttl }\`; atomic across all items—validate the resulting zone state before committing!).
- \`removeRecord(name, type, value = null)\` -> \`{ removedValues }\` (if \`value === null\`, deletes the entire \`(name, type)\` RRset returning count of values deleted; otherwise deletes that single canonical \`value\` from \`(name, type)\`).
- \`resolve(name, type)\` -> \`{ name, type, ttl, values }\` (returns \`{ name, type, ttl: null, values: [] }\` if absent, with \`values\` sorted).
- \`zoneSummary()\` -> \`{ names, rrsets, totalValues }\` (\`names\` = distinct FQDNs currently holding \`>= 1\` record).`,
    createOracle() {
      const parseFqdn = raw => {
        if (typeof raw !== 'string') throw new Error('bad fqdn');
        let s = raw.trim().toLowerCase();
        if (s.endsWith('.')) {
          s = s.slice(0, -1);
          if (s.endsWith('.')) throw new Error('double trailing dot');
        }
        if (!s) throw new Error('empty fqdn');
        const labels = s.split('.');
        for (const lb of labels) {
          if (!/^[a-z0-9-]+$/.test(lb)) throw new Error('bad label');
        }
        return s + '.';
      };
      const parseType = raw => {
        if (typeof raw !== 'string') throw new Error('bad type');
        const t = raw.trim().toUpperCase();
        if (!['A', 'CNAME', 'TXT'].includes(t)) throw new Error('unsupported type');
        return t;
      };
      const parseTtl = raw => {
        if (raw === undefined) return 300;
        if (typeof raw === 'number') {
          if (!Number.isInteger(raw) || raw < 0) throw new Error('bad ttl');
          return raw === 0 ? 0 : raw;
        }
        if (typeof raw === 'string') {
          const m = raw.trim().match(/^([+-]?\d+)\s*(s|m|h)?$/i);
          if (!m) throw new Error('bad ttl str');
          const v = parseInt(m[1], 10);
          if (v < 0) throw new Error('neg ttl');
          const u = (m[2] || 's').toLowerCase();
          const sec = u === 'h' ? v * 3600 : u === 'm' ? v * 60 : v;
          return sec === 0 ? 0 : sec;
        }
        throw new Error('bad ttl type');
      };
      const parseVal = (type, raw) => {
        if (type === 'CNAME') return parseFqdn(raw);
        if (typeof raw !== 'string' || !raw.trim()) throw new Error('bad val');
        return raw.trim();
      };

      let zone = new Map(); // fqdn -> Map(type -> { ttl, values: Set })
      const cloneZone = z => {
        const next = new Map();
        for (const [k, m] of z.entries()) {
          const nm = new Map();
          for (const [t, r] of m.entries()) nm.set(t, { ttl: r.ttl, values: new Set(r.values) });
          next.set(k, nm);
        }
        return next;
      };

      return {
        upsertBatch(records) {
          if (!Array.isArray(records)) throw new Error('bad batch');
          const sim = cloneZone(zone);
          for (const rec of records) {
            if (!rec || typeof rec !== 'object') throw new Error('bad rec');
            const name = parseFqdn(rec.name);
            const type = parseType(rec.type);
            const val = parseVal(type, rec.value);
            const ttl = parseTtl(rec.ttl);
            if (!sim.has(name)) sim.set(name, new Map());
            const byT = sim.get(name);
            if (type === 'CNAME') {
              if (byT.has('A') || byT.has('TXT')) throw new Error('CNAME conflict');
              byT.set('CNAME', { ttl, values: new Set([val]) });
            } else {
              if (byT.has('CNAME')) throw new Error('CNAME conflict');
              if (!byT.has(type)) byT.set(type, { ttl, values: new Set() });
              const rr = byT.get(type);
              rr.ttl = ttl;
              rr.values.add(val);
            }
          }
          zone = sim;
          let totalRrsets = 0;
          for (const m of zone.values()) totalRrsets += m.size;
          return { applied: records.length, totalRrsets };
        },
        removeRecord(nameRaw, typeRaw, valRaw = null) {
          const name = parseFqdn(nameRaw);
          const type = parseType(typeRaw);
          const cVal = valRaw === null ? null : parseVal(type, valRaw);
          const byT = zone.get(name);
          if (!byT || !byT.has(type)) return { removedValues: 0 };
          const rr = byT.get(type);
          if (cVal === null) {
            const cnt = rr.values.size;
            byT.delete(type);
            if (byT.size === 0) zone.delete(name);
            return { removedValues: cnt };
          }
          const hit = rr.values.delete(cVal) ? 1 : 0;
          if (rr.values.size === 0) byT.delete(type);
          if (byT.size === 0) zone.delete(name);
          return { removedValues: hit };
        },
        resolve(nameRaw, typeRaw) {
          const name = parseFqdn(nameRaw);
          const type = parseType(typeRaw);
          const rr = zone.get(name)?.get(type);
          if (!rr) return { name, type, ttl: null, values: [] };
          return { name, type, ttl: rr.ttl, values: [...rr.values].sort() };
        },
        zoneSummary() {
          let rrsets = 0, totalValues = 0;
          for (const m of zone.values()) {
            rrsets += m.size;
            for (const r of m.values()) totalValues += r.values.size;
          }
          return { names: zone.size, rrsets, totalValues };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, zoneSummary() { return { names: -1, rrsets: 0, totalValues: 0 }; } };
    },
    steps: [
      s => s.upsertBatch([
        { name: ' Api.Example.COM ', type: 'cname', value: ' Edge.CDN.Net ', ttl: '0s' },
        { name: 'constructor.example.com.', type: 'A', value: ' 10.0.0.1 ', ttl: '5m' },
        { name: 'CONSTRUCTOR.example.com', type: 'a', value: '10.0.0.2', ttl: '5m' },
      ]),
      s => s.upsertBatch([
        { name: 'www.example.com', type: 'A', value: '1.1.1.1', ttl: 60 },
        { name: 'WWW.EXAMPLE.COM.', type: 'CNAME', value: 'target.com' }, // conflict inside batch -> rollback www!
      ]),
      s => s.resolve('www.example.com.', 'a'), // must still be absent!
      s => s.resolve('api.example.com', 'CNAME'), // ttl must be 0, value 'edge.cdn.net.'!
      s => s.upsertBatch([{ name: 'bad..com', type: 'A', value: '1.2.3.4' }]),
      s => s.removeRecord('API.EXAMPLE.COM.', 'cname', 'edge.cdn.net'),
      s => s.zoneSummary(),
    ],
  },

  // 4. metric-tag-aggregator
  {
    id: 'metric-tag-aggregator',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a dimensional metric time-series aggregator. Metric names trim and lowercase matching \`/^[a-z0-9._-]+$/\` (words like \`"constructor"\` valid). Tag sets accept \`undefined\` / \`""\` / \`[]\` / \`{}\` (empty tags), a comma-separated \`"k=v, k2=v2"\` string, an array of \`"k=v"\` strings, or a plain object \`{ k: v }\`: every tag key and tag value is trimmed and lowercased (must be non-empty without \`"="\`, \`","\`, or whitespace; \`v\` must be a string or integer converted to base-10 string after normalizing \`-0\` to \`"0"\`), rejecting duplicate canonical tag keys within the same tag set (e.g. \`"env=a, ENV=b"\` or \`{ env: "a", ENV: "b" }\` throws!). Values and timestamps accept integer numbers (normalizing \`-0\` to \`0\`) or trimmed base-10 integer strings (\`timestamp >= 0\`; \`value\` may be negative/zero/positive; floats/booleans/\`null\`/\`""\` rejected). Invalid inputs throw an \`Error\` atomically.

Methods:
- \`ingestBatch(samples)\` -> \`{ ingested, distinctSeries }\` (array of \`{ metric, tags, value, timestamp }\`; atomic across the entire batch!).
- \`querySeries(metric, filterTags = {})\` -> \`{ seriesCount, totalSamples, sum, min, max }\` (aggregates across every series of \`metric\` whose canonical tags contain all \`filterTags\` key-value pairs; when \`totalSamples === 0\`, \`sum: 0, min: null, max: null\`).
- \`dropSeries(metric, exactTags = {})\` -> \`{ dropped }\` (boolean: deletes the single series matching exact canonical \`(metric, exactTags)\`).
- \`catalogStats()\` -> \`{ metrics, series, samples }\` (\`metrics\` = distinct metrics currently holding \`>= 1\` series).`,
    createOracle() {
      const parseMetric = raw => {
        if (typeof raw !== 'string') throw new Error('bad metric');
        const m = raw.trim().toLowerCase();
        if (!/^[a-z0-9._-]+$/.test(m)) throw new Error('bad metric chars');
        return m;
      };
      const parseTagVal = v => {
        if (typeof v === 'number') {
          if (!Number.isInteger(v)) throw new Error('float tag val');
          return String(v === 0 ? 0 : v);
        }
        if (typeof v === 'string') {
          const s = v.trim().toLowerCase();
          if (!s || /[=,\s]/.test(s)) throw new Error('bad tag val');
          return s === '-0' ? '0' : s;
        }
        throw new Error('bad tag val type');
      };
      const parseTags = raw => {
        const pairs = [];
        if (raw === undefined) {
          // empty
        } else if (typeof raw === 'string') {
          if (raw.trim() !== '') {
            for (const part of raw.split(',')) {
              const eq = part.indexOf('=');
              if (eq === -1 || part.indexOf('=', eq + 1) !== -1) throw new Error('bad kv');
              pairs.push([part.slice(0, eq), part.slice(eq + 1)]);
            }
          }
        } else if (Array.isArray(raw)) {
          for (const part of raw) {
            if (typeof part !== 'string') throw new Error('bad arr tag');
            const eq = part.indexOf('=');
            if (eq === -1 || part.indexOf('=', eq + 1) !== -1) throw new Error('bad kv');
            pairs.push([part.slice(0, eq), part.slice(eq + 1)]);
          }
        } else if (raw && typeof raw === 'object') {
          for (const [k, v] of Object.entries(raw)) pairs.push([k, v]);
        } else {
          throw new Error('bad tags');
        }
        const m = new Map();
        for (const [rk, rv] of pairs) {
          const ck = parseTagVal(rk);
          const cv = parseTagVal(rv);
          if (m.has(ck)) throw new Error('dup tag key');
          m.set(ck, cv);
        }
        const sorted = [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
        const key = sorted.map(([k, v]) => `${k}=${v}`).join(',');
        return { map: new Map(sorted), key };
      };

      const series = new Map(); // `${metric}|${tagKey}` -> { metric, tags: Map, count, sum, min, max }

      return {
        ingestBatch(samples) {
          if (!Array.isArray(samples)) throw new Error('bad samples');
          const parsed = samples.map(s => {
            if (!s || typeof s !== 'object') throw new Error('bad sample');
            const metric = parseMetric(s.metric);
            const tags = parseTags(s.tags);
            const value = parseStrictInt(s.value);
            const ts = parseNonNegInt(s.timestamp);
            return { metric, tags, value, ts };
          });
          for (const p of parsed) {
            const id = `${p.metric}|${p.tags.key}`;
            if (!series.has(id)) {
              series.set(id, { metric: p.metric, tags: p.tags.map, count: 1, sum: p.value, min: p.value, max: p.value });
            } else {
              const sr = series.get(id);
              sr.count += 1;
              sr.sum = sr.sum + p.value === 0 ? 0 : sr.sum + p.value;
              sr.min = Math.min(sr.min, p.value);
              sr.max = Math.max(sr.max, p.value);
            }
          }
          return { ingested: parsed.length, distinctSeries: series.size };
        },
        querySeries(metricRaw, filterRaw = {}) {
          const metric = parseMetric(metricRaw);
          const f = parseTags(filterRaw);
          let seriesCount = 0, totalSamples = 0, sum = 0, min = null, max = null;
          for (const sr of series.values()) {
            if (sr.metric !== metric) continue;
            let ok = true;
            for (const [fk, fv] of f.map.entries()) {
              if (sr.tags.get(fk) !== fv) { ok = false; break; }
            }
            if (!ok) continue;
            seriesCount++;
            totalSamples += sr.count;
            sum = sum + sr.sum === 0 ? 0 : sum + sr.sum;
            min = min === null ? sr.min : Math.min(min, sr.min);
            max = max === null ? sr.max : Math.max(max, sr.max);
          }
          return { seriesCount, totalSamples, sum, min, max };
        },
        dropSeries(metricRaw, exactRaw = {}) {
          const metric = parseMetric(metricRaw);
          const t = parseTags(exactRaw);
          return { dropped: series.delete(`${metric}|${t.key}`) };
        },
        catalogStats() {
          const metrics = new Set();
          let samples = 0;
          for (const sr of series.values()) {
            metrics.add(sr.metric);
            samples += sr.count;
          }
          return { metrics: metrics.size, series: series.size, samples };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, catalogStats() { return { metrics: 0, series: 0, samples: -1 }; } };
    },
    steps: [
      s => s.ingestBatch([
        { metric: ' Http.Latency ', tags: ' Env=Prod, host=A ', value: '-0', timestamp: '100' },
        { metric: 'http.latency', tags: { HOST: 'a', env: 'prod' }, value: -25, timestamp: 105 },
        { metric: 'constructor', tags: ['Shard=-0', 'role=toString'], value: '+40', timestamp: 110 },
      ]),
      s => s.ingestBatch([
        { metric: 'http.latency', tags: 'env=prod, ENV=stage', value: 10, timestamp: 120 }, // dup key -> throw!
      ]),
      s => s.ingestBatch([{ metric: 'http.latency', tags: {}, value: true, timestamp: 120 }]), // bool -> throw!
      s => s.querySeries('HTTP.LATENCY', 'host=a'),
      s => s.querySeries('CONSTRUCTOR', { shard: 0 }),
      s => s.dropSeries('http.latency', ['HOST=A', 'env=PROD']),
      s => s.catalogStats(),
    ],
  },

  // 5. route-header-policy
  {
    id: 'route-header-policy',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage an HTTP reverse-proxy route & header policy registry. Paths accept \`"/"\` or \`"\\"\` separators, must start with \`"/"\` or \`"\\"\` after trimming, resolve \`"."\` and \`".."\` segments (throwing if \`".."\` climbs above root), collapse repeated slashes, drop trailing slash (except \`"/"\`), and lowercase segments. Header names trim and lowercase matching \`/^[a-z0-9-]+$/\`. Priorities accept \`undefined\` (default \`0\`), signed integer numbers (normalizing \`-0\` to \`0\`), or trimmed signed base-10 integer strings. Invalid inputs or batch collisions throw an \`Error\` atomically.

Methods:
- \`setRoutePolicy(pathPrefix, opts = {})\` -> \`{ pathPrefix, priority, stripAuth }\` (\`opts.priority\` defaults to \`0\`; \`opts.stripAuth\` must be boolean or \`undefined\` defaulting to \`false\` without clobbering explicit \`false\`; preserves any existing header transforms on \`pathPrefix\` when updating).
- \`setHeaderTransformsBatch(pathPrefix, transforms)\` -> \`{ pathPrefix, headerCount }\` (requires existing \`pathPrefix\`; \`transforms\` array of \`{ header, action, value }\` where \`action\` trimmed lowercased is \`'set'\` requiring string \`value\` trimmed, or \`'remove'\` requiring \`value === undefined || value === null\`; atomically replaces all transforms on \`pathPrefix\`, rejecting duplicate canonical \`header\` names in \`transforms\`).
- \`applyPolicy(requestPath, requestHeaders = {})\` -> \`{ matchedPrefix, headers }\` (selects among registered policies matching \`requestPath\` on segment boundaries by highest \`priority\`, breaking ties by deepest segment count; if none match, returns \`{ matchedPrefix: null, headers: normalizedHeaders }\`; otherwise strips \`"authorization"\` if \`stripAuth === true\` and applies \`pathPrefix\`'s transforms onto \`requestHeaders\`—where incoming \`requestHeaders\` keys are canonicalized lowercase and values must be strings that are trimmed before use. Throw if two keys in \`requestHeaders\` collide case-insensitively like \`{ "X-Id": "1", "x-id": "2" }\`! Returns plain object \`headers\` with sorted keys).
- \`listPolicies()\` -> array of \`{ pathPrefix, priority, headerCount }\` ordered by \`priority DESC\` then \`pathPrefix ASC\`.`,
    createOracle() {
      const parseHdr = raw => {
        if (typeof raw !== 'string') throw new Error('bad header');
        const h = raw.trim().toLowerCase();
        if (!/^[a-z0-9-]+$/.test(h)) throw new Error('bad header chars');
        return h;
      };
      const routes = new Map(); // path -> { path, priority, stripAuth, transforms: Map(hdr -> { action, value }) }

      return {
        setRoutePolicy(pathRaw, opts = {}) {
          if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new Error('bad opts');
          const p = parsePosixPath(pathRaw);
          const priority = opts.priority === undefined ? 0 : parseStrictInt(opts.priority);
          if (opts.stripAuth !== undefined && typeof opts.stripAuth !== 'boolean') throw new Error('bad stripAuth');
          const stripAuth = opts.stripAuth ?? false;
          const prev = routes.get(p);
          routes.set(p, { path: p, priority, stripAuth, transforms: prev ? prev.transforms : new Map() });
          return { pathPrefix: p, priority, stripAuth };
        },
        setHeaderTransformsBatch(pathRaw, transforms) {
          const p = parsePosixPath(pathRaw);
          const r = routes.get(p);
          if (!r || !Array.isArray(transforms)) throw new Error('bad route or batch');
          const next = new Map();
          for (const t of transforms) {
            if (!t || typeof t !== 'object') throw new Error('bad transform');
            const h = parseHdr(t.header);
            if (next.has(h)) throw new Error('dup header in batch');
            const act = typeof t.action === 'string' ? t.action.trim().toLowerCase() : '';
            if (act === 'set') {
              if (typeof t.value !== 'string') throw new Error('set needs string');
              next.set(h, { action: 'set', value: t.value.trim() });
            } else if (act === 'remove') {
              if (t.value !== undefined && t.value !== null) throw new Error('remove takes no value');
              next.set(h, { action: 'remove', value: null });
            } else {
              throw new Error('bad action');
            }
          }
          r.transforms = next;
          return { pathPrefix: p, headerCount: next.size };
        },
        applyPolicy(reqPathRaw, reqHeaders = {}) {
          if (!reqHeaders || typeof reqHeaders !== 'object' || Array.isArray(reqHeaders)) throw new Error('bad headers');
          const rp = parsePosixPath(reqPathRaw);
          const hMap = new Map();
          for (const [k, v] of Object.entries(reqHeaders)) {
            if (typeof v !== 'string') throw new Error('non-string header val');
            const hk = parseHdr(k);
            if (hMap.has(hk)) throw new Error('colliding request header');
            hMap.set(hk, v.trim());
          }
          const segCount = p => (p === '/' ? 0 : p.split('/').filter(Boolean).length);
          let best = null;
          for (const r of routes.values()) {
            const match = r.path === '/' || rp === r.path || rp.startsWith(r.path + '/');
            if (!match) continue;
            if (!best || r.priority > best.priority || (r.priority === best.priority && segCount(r.path) > segCount(best.path))) {
              best = r;
            }
          }
          if (best) {
            if (best.stripAuth) hMap.delete('authorization');
            for (const [hk, tr] of best.transforms.entries()) {
              if (tr.action === 'remove') hMap.delete(hk);
              else hMap.set(hk, tr.value);
            }
          }
          const headers = {};
          for (const k of [...hMap.keys()].sort()) headers[k] = hMap.get(k);
          return { matchedPrefix: best ? best.path : null, headers };
        },
        listPolicies() {
          return [...routes.values()]
            .sort((a, b) => b.priority - a.priority || (a.path < b.path ? -1 : 1))
            .map(r => ({ pathPrefix: r.path, priority: r.priority, headerCount: r.transforms.size }));
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, listPolicies() { return []; } };
    },
    steps: [
      s => s.setRoutePolicy(' \\Api\\V2\\..\\V1\\ ', { priority: '-0', stripAuth: true }),
      s => s.setRoutePolicy('/api', { priority: '-5', stripAuth: false }),
      s => s.setHeaderTransformsBatch('/API/v1/', [
        { header: ' X-Upstream ', action: ' SET ', value: ' core ' },
        { header: 'X-Debug', action: 'remove' },
      ]),
      s => s.setHeaderTransformsBatch('/api/v1', [
        { header: 'x-a', action: 'set', value: '1' },
        { header: ' X-A ', action: 'remove' }, // collision -> throw atomically, keeping prior 2 transforms!
      ]),
      s => s.applyPolicy('/api/v1/users', { Authorization: 'Bearer secret', 'x-debug': '1', 'X-Trace': ' abc ' }),
      s => s.applyPolicy('/api/v1/users', { 'X-Id': '1', 'x-id': '2' }), // colliding request headers -> throw!
      s => s.listPolicies(),
    ],
  },

  // 6. job-lease-checkpoint
  {
    id: 'job-lease-checkpoint',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a distributed stream partition lease and monotonic checkpoint coordinator. Partition IDs and worker IDs are non-empty trimmed lowercased strings without whitespace (\`"constructor"\` valid). Timestamps and offsets accept non-negative integer numbers (normalizing \`-0\` to \`0\`) or trimmed base-10 integer strings; lease TTLs accept positive integer ms or \`"<posInt>[ms|s|m]"\` strings. Initial checkpoint offset of any partition is \`null\` (no offset committed yet; \`0\` is a valid first committed offset!). Invalid inputs, expired/unowned leases, or regressing offsets throw an \`Error\` atomically.

Methods:
- \`acquireLease(partitionId, workerId, nowMs, ttl)\` -> \`{ partitionId, workerId, epoch, expiresAt }\` (succeeds iff \`partitionId\` has no lease, its current lease has \`expiresAt <= nowMs\`, OR \`workerId\` already holds the active lease—renewing \`expiresAt = nowMs + ttlMs\` while incrementing \`epoch\` ONLY when ownership changes or starts after expiry, keeping the same \`epoch\` on same-worker active renewal! \`epoch\` starts at \`1\` per partition).
- \`commitBatch(workerId, nowMs, checkpoints)\` -> \`{ committed }\` (array of \`{ partitionId, offset }\`; requires \`workerId\` to hold an active unexpired lease \`expiresAt > nowMs\` on every partition in \`checkpoints\`, no duplicate canonical \`partitionId\` within \`checkpoints\`, and every \`offset >= currentOffset\` when \`currentOffset !== null\`; commits all or throws atomically!).
- \`releaseLease(partitionId, workerId)\` -> \`{ released }\` (requires \`workerId\` to currently hold \`partitionId\`'s lease—active or expired—clearing current holder; throws if held by another worker or unheld).
- \`partitionView(partitionId, nowMs)\` -> \`{ partitionId, offset, activeHolder, epoch }\` (\`activeHolder\` is \`null\` if unheld or \`expiresAt <= nowMs\`; \`epoch\` is \`0\` if never leased).`,
    createOracle() {
      const parts = new Map(); // pid -> { pid, offset: number|null, holder: string|null, expiresAt: number, epoch: number }
      const ensureP = pid => {
        if (!parts.has(pid)) parts.set(pid, { pid, offset: null, holder: null, expiresAt: 0, epoch: 0 });
        return parts.get(pid);
      };

      return {
        acquireLease(partRaw, workerRaw, nowRaw, ttlRaw) {
          const pid = parseSlug(partRaw);
          const wid = parseSlug(workerRaw);
          const now = parseNonNegInt(nowRaw);
          const ttl = parseDurationMs(ttlRaw);
          const p = ensureP(pid);
          const active = p.holder !== null && p.expiresAt > now;
          if (active && p.holder !== wid) throw new Error('leased by another worker');
          if (!active) {
            p.epoch += 1;
            p.holder = wid;
          }
          p.expiresAt = now + ttl;
          return { partitionId: pid, workerId: wid, epoch: p.epoch, expiresAt: p.expiresAt };
        },
        commitBatch(workerRaw, nowRaw, checkpoints) {
          const wid = parseSlug(workerRaw);
          const now = parseNonNegInt(nowRaw);
          if (!Array.isArray(checkpoints)) throw new Error('bad batch');
          const parsed = [];
          const seen = new Set();
          for (const c of checkpoints) {
            if (!c || typeof c !== 'object') throw new Error('bad item');
            const pid = parseSlug(c.partitionId);
            if (seen.has(pid)) throw new Error('dup partition in batch');
            seen.add(pid);
            const off = parseNonNegInt(c.offset);
            const p = ensureP(pid);
            if (p.holder !== wid || p.expiresAt <= now) throw new Error('no active lease');
            if (p.offset !== null && off < p.offset) throw new Error('offset regression');
            parsed.push({ p, off });
          }
          for (const x of parsed) x.p.offset = x.off;
          return { committed: parsed.length };
        },
        releaseLease(partRaw, workerRaw) {
          const pid = parseSlug(partRaw);
          const wid = parseSlug(workerRaw);
          const p = ensureP(pid);
          if (p.holder !== wid) throw new Error('not lease holder');
          p.holder = null;
          p.expiresAt = 0;
          return { released: true };
        },
        partitionView(partRaw, nowRaw) {
          const pid = parseSlug(partRaw);
          const now = parseNonNegInt(nowRaw);
          const p = parts.get(pid);
          if (!p) return { partitionId: pid, offset: null, activeHolder: null, epoch: 0 };
          const activeHolder = p.holder !== null && p.expiresAt > now ? p.holder : null;
          return { partitionId: pid, offset: p.offset, activeHolder, epoch: p.epoch };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, partitionView(p) { return { partitionId: p, offset: -1, activeHolder: null, epoch: 0 }; } };
    },
    steps: [
      s => s.acquireLease(' Constructor ', ' Worker-1 ', '-0', '10s'),
      s => s.acquireLease('CONSTRUCTOR', 'worker-1', '5000', '10s'), // active same-worker renewal -> epoch stays 1, expiresAt=15000!
      s => s.commitBatch('WORKER-1', 6000, [{ partitionId: ' constructor ', offset: '-0' }]),
      s => s.commitBatch('worker-1', 7000, [
        { partitionId: 'constructor', offset: '10' },
        { partitionId: 'CONSTRUCTOR', offset: '12' }, // dup partition in batch -> throw atomically!
      ]),
      s => s.partitionView('constructor', 7000), // offset must still be 0!
      s => s.acquireLease('constructor', 'worker-2', 15000, '5s'), // expired at 15000 <= 15000 -> worker-2 takes epoch 2!
      s => s.commitBatch('worker-2', 16000, [{ partitionId: 'constructor', offset: 0 }]), // 0 >= 0 is allowed!
      s => s.releaseLease('CONSTRUCTOR', 'WORKER-2'),
      s => s.partitionView('constructor', 16500),
    ],
  },

  // 7. package-channel-registry
  {
    id: 'package-channel-registry',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a scoped package artifact and dist-tag channel registry. Scoped package names normalize \`" @Scope / Pkg_Name "\` -> \`"@scope/pkg_name"\` (trimmed lowercase, starting with \`"@"\`, single \`"/"\` separating non-empty scope and package matching \`/^[a-z0-9._-]+$/\`). Versions trim whitespace and strip an optional leading \`"v"\`/\`"V"\` into exact \`"MAJOR.MINOR.PATCH"\` non-negative decimal integers with no leading zeros on multi-digit numbers (e.g. \`" v1.0.12 "\` -> \`"1.0.12"\`, \`"01.0.0"\` invalid). Checksums strip optional \`"sha256:"\` (case-insensitive) after trimming and lowercase an 8-to-64 char hex string \`/^[0-9a-f]{8,64}$/\`. Channel tags trim and lowercase matching \`/^[a-z0-9_-]+$/\` (\`"constructor"\` valid). Invalid inputs or yanked channel targets throw an \`Error\` atomically.

Methods:
- \`publish(pkgName, version, checksum, opts = {})\` -> \`{ pkg, version, channel }\` (rejects if \`(pkg, version)\` was ever published before—even if yanked; \`opts.channel\` defaults to \`"latest"\` when \`undefined\`, or \`null\` to publish without assigning any channel!).
- \`assignChannelsBatch(pkgName, mappings)\` -> \`{ pkg, assigned }\` (requires existing \`pkg\`; \`mappings\` array of \`{ channel, version }\` where every \`version\` exists on \`pkg\` and is NOT yanked; rejects duplicate canonical \`channel\`s in \`mappings\` atomically).
- \`yank(pkgName, version)\` -> \`{ pkg, version, clearedChannels }\` (marks existing un-yanked \`version\` as yanked and removes any channels currently pointing to \`version\`, returning sorted \`clearedChannels\`).
- \`resolve(pkgName, channelOrVersion = "latest")\` -> \`{ pkg, version, checksum }\` (if \`channelOrVersion\` parses as a valid \`v?MAJOR.MINOR.PATCH\` version, looks up that version directly, else looks up that canonical channel; throws if unknown or yanked).`,
    createOracle() {
      const parsePkg = raw => {
        if (typeof raw !== 'string') throw new Error('bad pkg');
        const t = raw.trim().toLowerCase();
        if (!t.startsWith('@')) throw new Error('missing @');
        const rest = t.slice(1);
        const parts = rest.split('/');
        if (parts.length !== 2) throw new Error('bad slash');
        const scope = parts[0].trim(), name = parts[1].trim();
        if (!/^[a-z0-9._-]+$/.test(scope) || !/^[a-z0-9._-]+$/.test(name)) throw new Error('bad pkg seg');
        return `@${scope}/${name}`;
      };
      const tryParseVer = raw => {
        if (typeof raw !== 'string') return null;
        let t = raw.trim();
        if (t.startsWith('v') || t.startsWith('V')) t = t.slice(1);
        const parts = t.split('.');
        if (parts.length !== 3) return null;
        for (const p of parts) {
          if (!/^(0|[1-9]\d*)$/.test(p)) return null;
        }
        return parts.join('.');
      };
      const parseVer = raw => {
        const v = tryParseVer(raw);
        if (!v) throw new Error('bad version');
        return v;
      };
      const parseSum = raw => {
        if (typeof raw !== 'string') throw new Error('bad checksum');
        let t = raw.trim().toLowerCase();
        if (t.startsWith('sha256:')) t = t.slice(7).trim();
        if (!/^[0-9a-f]{8,64}$/.test(t)) throw new Error('bad hex');
        return t;
      };
      const parseChan = raw => {
        if (typeof raw !== 'string') throw new Error('bad channel');
        const c = raw.trim().toLowerCase();
        if (!/^[a-z0-9_-]+$/.test(c)) throw new Error('bad chan chars');
        return c;
      };

      const pkgs = new Map(); // pkg -> { versions: Map(ver -> { checksum, yanked }), channels: Map(chan -> ver) }

      return {
        publish(pkgRaw, verRaw, sumRaw, opts = {}) {
          if (opts === null || typeof opts !== 'object' || Array.isArray(opts)) throw new Error('bad opts');
          const pkg = parsePkg(pkgRaw);
          const version = parseVer(verRaw);
          const checksum = parseSum(sumRaw);
          const channel = opts.channel === undefined ? 'latest' : opts.channel === null ? null : parseChan(opts.channel);
          const p = pkgs.get(pkg) || { versions: new Map(), channels: new Map() };
          if (p.versions.has(version)) throw new Error('already published');
          p.versions.set(version, { checksum, yanked: false });
          if (channel !== null) p.channels.set(channel, version);
          pkgs.set(pkg, p);
          return { pkg, version, channel };
        },
        assignChannelsBatch(pkgRaw, mappings) {
          const pkg = parsePkg(pkgRaw);
          const p = pkgs.get(pkg);
          if (!p || !Array.isArray(mappings)) throw new Error('unknown pkg or bad batch');
          const parsed = [];
          const seen = new Set();
          for (const m of mappings) {
            if (!m || typeof m !== 'object') throw new Error('bad mapping');
            const ch = parseChan(m.channel);
            const ver = parseVer(m.version);
            if (seen.has(ch)) throw new Error('dup channel');
            seen.add(ch);
            const vRec = p.versions.get(ver);
            if (!vRec || vRec.yanked) throw new Error('missing or yanked version');
            parsed.push({ ch, ver });
          }
          for (const x of parsed) p.channels.set(x.ch, x.ver);
          return { pkg, assigned: parsed.length };
        },
        yank(pkgRaw, verRaw) {
          const pkg = parsePkg(pkgRaw);
          const ver = parseVer(verRaw);
          const p = pkgs.get(pkg);
          const vRec = p?.versions.get(ver);
          if (!vRec || vRec.yanked) throw new Error('unknown or already yanked');
          vRec.yanked = true;
          const cleared = [];
          for (const [ch, target] of [...p.channels.entries()]) {
            if (target === ver) {
              p.channels.delete(ch);
              cleared.push(ch);
            }
          }
          cleared.sort();
          return { pkg, version: ver, clearedChannels: cleared };
        },
        resolve(pkgRaw, refRaw = 'latest') {
          const pkg = parsePkg(pkgRaw);
          const p = pkgs.get(pkg);
          if (!p || typeof refRaw !== 'string') throw new Error('bad resolve');
          const asVer = tryParseVer(refRaw);
          const ver = asVer !== null ? asVer : p.channels.get(parseChan(refRaw));
          if (!ver) throw new Error('not found');
          const vRec = p.versions.get(ver);
          if (!vRec || vRec.yanked) throw new Error('yanked or missing');
          return { pkg, version: ver, checksum: vRec.checksum };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, yank() { throw new Error('broken'); } };
    },
    steps: [
      s => s.publish(' @Acme / Core_Pkg ', ' V1.0.0 ', ' SHA256:ABCDEF0123 ', { channel: ' Constructor ' }),
      s => s.publish('@acme/core_pkg', '1.1.0', '11223344aabb', { channel: null }), // explicit null -> no channel!
      s => s.publish('@acme/core_pkg', '01.2.0', '11223344'), // leading zero -> throw!
      s => s.resolve('@ACME/core_pkg', 'CONSTRUCTOR'),
      s => s.resolve('@acme/core_pkg', ' v1.1.0 '),
      s => s.assignChannelsBatch(' @acme/core_pkg ', [
        { channel: 'latest', version: 'V1.1.0' },
        { channel: 'Beta', version: '1.0.0' },
      ]),
      s => s.yank('@acme/core_pkg', 'v1.0.0'), // clears both 'beta' and 'constructor'!
      s => s.assignChannelsBatch('@acme/core_pkg', [{ channel: 'stable', version: '1.0.0' }]), // yanked -> throw!
      s => s.resolve('@acme/core_pkg'),
    ],
  },

  // 8. double-entry-journal-poster
  {
    id: 'double-entry-journal-poster',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a multi-currency balanced accounting journal ledger in signed integer cents. Account paths separate non-empty segments by \`":"\` or \`"/"\`, trimming whitespace around segments and lowercasing into \`"seg1:seg2"\` form (e.g. \`" Assets / Cash : USD "\` -> \`"assets:cash:usd"\`; empty segments or words with internal spaces invalid; \`"constructor:cash"\` valid). Currency codes trim and uppercase to exact 3-letter ASCII \`/^[A-Z]{3}$/\`. Journal IDs trim and lowercase without whitespace (globally unique across posted and reversal journals). Line amounts accept signed integer cents (normalizing \`-0\` to \`0\`) or trimmed signed base-10 cent strings (\`"+500"\`, \`"-500"\`, \`"-0"\`; floats/booleans/\`null\`/\`""\` rejected). Invalid or unbalanced journals throw an \`Error\` atomically.

Methods:
- \`openAccount(accountPath, currency)\` -> \`{ account, currency }\` (rejects if canonical \`account\` already exists).
- \`postJournal(journalId, currency, lines)\` -> \`{ journalId, activeLines, volumeCents }\` (\`lines\` non-empty array of \`{ account, amount }\`; zero-amount lines \`0\`/\`"-0"\` still validate \`account\` exists with matching \`currency\` and then are skipped; after consolidating any duplicate canonical accounts in \`lines\`, there must be \`>= 2\` non-zero consolidated accounts, every touched account must match \`currency\`, and consolidated amounts must sum to **exact \`0\`**; \`volumeCents\` = sum of positive consolidated amounts).
- \`reverseJournal(originalJournalId, reversalJournalId)\` -> \`{ journalId: reversalJournalId, activeLines, volumeCents }\` (posts a new journal negating the consolidated lines of \`originalJournalId\`; each original journal can be reversed at most once!).
- \`trialBalance(currency)\` -> \`{ currency, accounts, netSum }\` (\`accounts\` plain object mapping sorted canonical accounts of \`currency\` with non-zero balance to their signed cents; \`netSum\` is always \`0\`).`,
    createOracle() {
      const parseAcct = raw => {
        if (typeof raw !== 'string') throw new Error('bad acct');
        const t = raw.trim();
        if (!t) throw new Error('empty acct');
        const segs = t.split(/[:/]/).map(s => s.trim().toLowerCase());
        if (segs.some(s => !s || /\s/.test(s))) throw new Error('bad acct seg');
        return segs.join(':');
      };
      const parseCcy = raw => {
        if (typeof raw !== 'string') throw new Error('bad ccy');
        const c = raw.trim().toUpperCase();
        if (!/^[A-Z]{3}$/.test(c)) throw new Error('bad ccy code');
        return c;
      };
      const accounts = new Map(); // acct -> { ccy, balance }
      const journals = new Map(); // jid -> { ccy, entries: Map(acct -> amt), reversed: boolean }

      return {
        openAccount(acctRaw, ccyRaw) {
          const account = parseAcct(acctRaw);
          const currency = parseCcy(ccyRaw);
          if (accounts.has(account)) throw new Error('dup account');
          accounts.set(account, { ccy: currency, balance: 0 });
          return { account, currency };
        },
        postJournal(jidRaw, ccyRaw, lines) {
          const journalId = parseSlug(jidRaw);
          const ccy = parseCcy(ccyRaw);
          if (journals.has(journalId) || !Array.isArray(lines) || lines.length === 0) throw new Error('bad journal');
          const consolidated = new Map();
          for (const ln of lines) {
            if (!ln || typeof ln !== 'object') throw new Error('bad line');
            const acct = parseAcct(ln.account);
            const accRec = accounts.get(acct);
            if (!accRec || accRec.ccy !== ccy) throw new Error('unknown or wrong-ccy account');
            const amt = parseStrictInt(ln.amount);
            const next = (consolidated.get(acct) || 0) + amt;
            if (next === 0) consolidated.delete(acct);
            else consolidated.set(acct, next);
          }
          if (consolidated.size < 2) throw new Error('need >= 2 non-zero accounts');
          let sum = 0, volumeCents = 0;
          for (const v of consolidated.values()) {
            sum += v;
            if (v > 0) volumeCents += v;
          }
          if (sum !== 0) throw new Error('unbalanced journal');
          for (const [acct, v] of consolidated.entries()) {
            const rec = accounts.get(acct);
            rec.balance = rec.balance + v === 0 ? 0 : rec.balance + v;
          }
          journals.set(journalId, { ccy, entries: consolidated, reversed: false });
          return { journalId, activeLines: consolidated.size, volumeCents };
        },
        reverseJournal(origRaw, revRaw) {
          const origId = parseSlug(origRaw);
          const revId = parseSlug(revRaw);
          const orig = journals.get(origId);
          if (!orig || orig.reversed || journals.has(revId) || origId === revId) throw new Error('bad reversal');
          const revEntries = new Map();
          let volumeCents = 0;
          for (const [acct, v] of orig.entries.entries()) {
            const nv = -v === 0 ? 0 : -v;
            revEntries.set(acct, nv);
            if (nv > 0) volumeCents += nv;
          }
          for (const [acct, nv] of revEntries.entries()) {
            const rec = accounts.get(acct);
            rec.balance = rec.balance + nv === 0 ? 0 : rec.balance + nv;
          }
          orig.reversed = true;
          journals.set(revId, { ccy: orig.ccy, entries: revEntries, reversed: false });
          return { journalId: revId, activeLines: revEntries.size, volumeCents };
        },
        trialBalance(ccyRaw) {
          const currency = parseCcy(ccyRaw);
          const out = {};
          let netSum = 0;
          for (const [acct, rec] of [...accounts.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
            if (rec.ccy === currency && rec.balance !== 0) {
              out[acct] = rec.balance;
              netSum += rec.balance;
            }
          }
          return { currency, accounts: out, netSum: netSum === 0 ? 0 : netSum };
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, trialBalance(c) { return { currency: c, accounts: {}, netSum: -1 }; } };
    },
    steps: [
      s => s.openAccount(' Assets / Cash ', ' usd '),
      s => s.openAccount('Constructor : Revenue', 'USD'),
      s => s.openAccount('assets:eur_cash', 'eur'),
      s => s.postJournal(' J-1 ', ' usd ', [
        { account: 'assets:cash', amount: '+300' },
        { account: ' ASSETS / CASH ', amount: '200' },
        { account: 'constructor/revenue', amount: '-500' },
        { account: 'assets:cash', amount: '-0' },
      ]),
      s => s.postJournal('j-bad', 'USD', [
        { account: 'assets:cash', amount: 100 },
        { account: 'assets:eur_cash', amount: -100 }, // wrong currency -> throw!
      ]),
      s => s.trialBalance('usd'),
      s => s.reverseJournal('J-1', ' J-2 '),
      s => s.reverseJournal('j-1', 'j-3'), // already reversed -> throw!
      s => s.trialBalance('USD'),
    ],
  },

  // 9. typed-config-vault
  {
    id: 'typed-config-vault',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a hierarchical namespace typed configuration store. Namespaces accept \`"/"\` or \`"\\"\` paths starting with \`"/"\` or \`"\\"\` after trimming, resolving \`"."\` and \`".."\` (throwing above root), collapsing slashes, stripping trailing slash (except \`"/"\`), and lowercasing segments. Config key names trim whitespace, collapse internal whitespace or \`"-"\` runs to \`"_"\`, and uppercase matching \`/^[A-Z0-9_]+$/\` (\`"CONSTRUCTOR"\` valid). Schema types (trimmed lowercased) and value parsers are:
- \`'int'\`: integer numbers (normalizing \`-0\` to \`0\`) or trimmed signed base-10 integer strings (floats/booleans/\`null\`/\`""\` rejected).
- \`'bool'\`: booleans \`true\`/\`false\` or trimmed case-insensitive \`"true"\`/\`"false"\`/\`"1"\`/\`"0"\` (numbers \`0\`/\`1\` or other strings rejected!).
- \`'str'\`: strings only (trimmed; numbers/booleans/\`null\` rejected).
Invalid inputs or batch collisions throw an \`Error\` atomically.

Methods:
- \`defineSchemaBatch(defs)\` -> \`{ defined, totalKeys }\` (array of \`{ key, type, defaultValue }\`; validates \`defaultValue\` through \`type\`'s parser; rejects duplicate canonical \`key\`s in \`defs\` atomically).
- \`setOverridesBatch(namespace, entries)\` -> \`{ namespace, updated }\` (array of \`{ key, value }\` where \`key\` exists in schema; if \`value === null\`, deletes the override at \`namespace\`, otherwise parses \`value\` using \`key\`'s schema \`type\`; rejects duplicate canonical \`key\`s in \`entries\` atomically).
- \`getEffective(namespace, key)\` -> \`{ key, value, sourceNamespace }\` (walks \`namespace\` up its ancestor prefixes to \`"/"\`; returns the deepest override found with its \`sourceNamespace\`, or \`{ key, value: schema.defaultValue, sourceNamespace: "default" }\`).
- \`exportEffective(namespace)\` -> plain object mapping every defined schema \`key\` (sorted) to its effective value at \`namespace\`.`,
    createOracle() {
      const parseKey = raw => {
        if (typeof raw !== 'string') throw new Error('bad key');
        const k = raw.trim().replace(/[\s-]+/g, '_').toUpperCase();
        if (!/^[A-Z0-9_]+$/.test(k)) throw new Error('bad key chars');
        return k;
      };
      const parseByType = (type, raw) => {
        if (type === 'int') return parseStrictInt(raw);
        if (type === 'bool') {
          if (typeof raw === 'boolean') return raw;
          if (typeof raw === 'string') {
            const t = raw.trim().toLowerCase();
            if (t === 'true' || t === '1') return true;
            if (t === 'false' || t === '0') return false;
          }
          throw new Error('bad bool');
        }
        if (type === 'str') {
          if (typeof raw !== 'string') throw new Error('bad str');
          return raw.trim();
        }
        throw new Error('bad type');
      };

      const schema = new Map(); // key -> { type, defaultValue }
      const overrides = new Map(); // `${ns}|${key}` -> value

      return {
        defineSchemaBatch(defs) {
          if (!Array.isArray(defs)) throw new Error('bad defs');
          const parsed = [];
          const seen = new Set();
          for (const d of defs) {
            if (!d || typeof d !== 'object') throw new Error('bad def');
            const key = parseKey(d.key);
            if (seen.has(key)) throw new Error('dup key');
            seen.add(key);
            const type = typeof d.type === 'string' ? d.type.trim().toLowerCase() : '';
            if (!['int', 'bool', 'str'].includes(type)) throw new Error('unknown type');
            const defaultValue = parseByType(type, d.defaultValue);
            parsed.push({ key, type, defaultValue });
          }
          for (const p of parsed) schema.set(p.key, { type: p.type, defaultValue: p.defaultValue });
          return { defined: parsed.length, totalKeys: schema.size };
        },
        setOverridesBatch(nsRaw, entries) {
          const ns = parsePosixPath(nsRaw);
          if (!Array.isArray(entries)) throw new Error('bad entries');
          const parsed = [];
          const seen = new Set();
          for (const e of entries) {
            if (!e || typeof e !== 'object') throw new Error('bad entry');
            const key = parseKey(e.key);
            if (seen.has(key) || !schema.has(key)) throw new Error('dup or unknown key');
            seen.add(key);
            const val = e.value === null ? null : parseByType(schema.get(key).type, e.value);
            parsed.push({ key, val });
          }
          for (const p of parsed) {
            const id = `${ns}|${p.key}`;
            if (p.val === null) overrides.delete(id);
            else overrides.set(id, p.val);
          }
          return { namespace: ns, updated: parsed.length };
        },
        getEffective(nsRaw, keyRaw) {
          const ns = parsePosixPath(nsRaw);
          const key = parseKey(keyRaw);
          const sc = schema.get(key);
          if (!sc) throw new Error('unknown key');
          const chain = [];
          if (ns === '/') chain.push('/');
          else {
            const segs = ns.split('/').filter(Boolean);
            for (let i = segs.length; i >= 1; i--) chain.push('/' + segs.slice(0, i).join('/'));
            chain.push('/');
          }
          for (const cand of chain) {
            const id = `${cand}|${key}`;
            if (overrides.has(id)) return { key, value: overrides.get(id), sourceNamespace: cand };
          }
          return { key, value: sc.defaultValue, sourceNamespace: 'default' };
        },
        exportEffective(nsRaw) {
          const ns = parsePosixPath(nsRaw);
          const out = {};
          for (const key of [...schema.keys()].sort()) {
            out[key] = this.getEffective(ns, key).value;
          }
          return out;
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, exportEffective() { return { broken: true }; } };
    },
    steps: [
      s => s.defineSchemaBatch([
        { key: ' max-retries ', type: ' INT ', defaultValue: '3' },
        { key: 'debug mode', type: 'bool', defaultValue: 'TRUE' },
        { key: 'constructor', type: 'str', defaultValue: ' base ' },
      ]),
      s => s.setOverridesBatch(' /Prod//Api/ ', [
        { key: 'MAX_RETRIES', value: '-0' },
        { key: 'debug-mode', value: '0' },
      ]),
      s => s.setOverridesBatch('/prod/api', [{ key: 'debug_mode', value: 0 }]), // numeric 0 invalid for bool -> throw!
      s => s.getEffective(' \\prod\\api\\v1\\ ', 'max retries'), // inherits 0 from /prod/api (must NOT fallback to 3!)
      s => s.getEffective('/prod/api/v1', 'DEBUG-MODE'), // inherits false from /prod/api (must NOT fallback to true!)
      s => s.setOverridesBatch('/prod/api', [{ key: 'max_retries', value: null }]), // deletes override!
      s => s.exportEffective('/prod/api/v1'),
    ],
  },

  // 10. room-booking-rsvp
  {
    id: 'room-booking-rsvp',
    spec: `Implement \`function createService()\` in plain JavaScript.

Manage a meeting room booking and attendee RSVP capacity service. Meeting IDs and room IDs are non-empty trimmed lowercased slugs without whitespace (\`"constructor"\` valid). Emails trim and lowercase requiring exactly one \`"@"\` with non-empty local and domain parts containing no whitespace (e.g. \`" Alice@Example.COM "\` -> \`"alice@example.com"\`). Timestamps \`startMs\`/\`endMs\` and capacities accept non-negative integer numbers (normalizing \`-0\` to \`0\`; \`capacity >= 1\`) or trimmed base-10 integer strings; durations accept positive integer ms or \`"<posInt>[ms|s|m]"\` strings. RSVP statuses normalize case/whitespace aliases \`"yes" | "accepted" -> "accepted"\`, \`"no" | "declined" -> "declined"\`, \`"maybe" | "tentative" -> "tentative"\`. Invalid inputs, room overlaps (\`a.start < b.end && b.start < a.end\`), or capacity overflows throw an \`Error\` atomically.

Methods:
- \`registerRoom(roomId, capacity)\` -> \`{ roomId, capacity }\` (rejects duplicate canonical \`roomId\`).
- \`bookMeeting(meetingId, roomId, organizerEmail, timing, invitees = [])\` -> \`{ meetingId, startMs, endMs, headcount }\` (unique \`meetingId\`, existing \`roomId\`; \`timing\` object provides \`startMs\` and **exactly one** of \`duration\` or \`endMs\` with \`endMs > startMs\`; \`organizerEmail\` starts \`'accepted'\`; \`invitees\` accepts comma-separated string or array of emails—deduplicated canonically, ignoring \`organizerEmail\` if repeated in \`invitees\`, starting \`'tentative'\`; \`headcount\` = count of \`'accepted'\` participants \`<= room.capacity\`).
- \`rsvpBatch(meetingId, responses)\` -> \`{ meetingId, acceptedCount, tentativeCount }\` (array of \`{ email, status }\`; every \`email\` must already be the organizer or an invitee on \`meetingId\`, no duplicate canonical \`email\` in \`responses\`, and final \`acceptedCount <= room.capacity\`—checked atomically across the whole batch so one attendee declining and another accepting in the same batch succeeds at full capacity!).
- \`roomSchedule(roomId)\` -> array of \`{ meetingId, startMs, endMs, acceptedCount }\` ordered by \`startMs ASC\`.`,
    createOracle() {
      const parseEmail = raw => {
        if (typeof raw !== 'string') throw new Error('bad email');
        const e = raw.trim().toLowerCase();
        if (!e || /\s/.test(e)) throw new Error('ws in email');
        const parts = e.split('@');
        if (parts.length !== 2 || !parts[0] || !parts[1] || !parts[1].includes('.')) {
          if (parts.length !== 2 || !parts[0] || !parts[1]) throw new Error('bad @');
        }
        return e;
      };
      const parseStatus = raw => {
        if (typeof raw !== 'string') throw new Error('bad status');
        const t = raw.trim().toLowerCase();
        if (t === 'yes' || t === 'accepted') return 'accepted';
        if (t === 'no' || t === 'declined') return 'declined';
        if (t === 'maybe' || t === 'tentative') return 'tentative';
        throw new Error('unknown status');
      };

      const rooms = new Map(); // rid -> { rid, cap }
      const meetings = new Map(); // mid -> { mid, rid, start, end, rsvps: Map(email -> status) }

      return {
        registerRoom(roomRaw, capRaw) {
          const roomId = parseSlug(roomRaw);
          if (rooms.has(roomId)) throw new Error('dup room');
          const capacity = parsePosInt(capRaw);
          rooms.set(roomId, { rid: roomId, cap: capacity });
          return { roomId, capacity };
        },
        bookMeeting(midRaw, ridRaw, orgRaw, timing, inviteesRaw = []) {
          const meetingId = parseSlug(midRaw);
          const roomId = parseSlug(ridRaw);
          const org = parseEmail(orgRaw);
          if (meetings.has(meetingId) || !rooms.has(roomId) || !timing || typeof timing !== 'object') throw new Error('bad book');
          const startMs = parseNonNegInt(timing.startMs);
          const hasDur = timing.duration !== undefined;
          const hasEnd = timing.endMs !== undefined;
          if (hasDur === hasEnd) throw new Error('provide exactly one of duration or endMs');
          const endMs = hasDur ? startMs + parseDurationMs(timing.duration) : parseNonNegInt(timing.endMs);
          if (endMs <= startMs) throw new Error('endMs <= startMs');

          for (const m of meetings.values()) {
            if (m.rid === roomId && startMs < m.end && m.start < endMs) throw new Error('room overlap');
          }
          let invList;
          if (typeof inviteesRaw === 'string') invList = inviteesRaw.trim() === '' ? [] : inviteesRaw.split(',');
          else if (Array.isArray(inviteesRaw)) invList = inviteesRaw;
          else throw new Error('bad invitees');

          const rsvps = new Map([[org, 'accepted']]);
          for (const inv of invList) {
            const em = parseEmail(inv);
            if (!rsvps.has(em)) rsvps.set(em, 'tentative');
          }
          if (1 > rooms.get(roomId).cap) throw new Error('cap');
          meetings.set(meetingId, { mid: meetingId, rid: roomId, start: startMs, end: endMs, rsvps });
          return { meetingId, startMs, endMs, headcount: 1 };
        },
        rsvpBatch(midRaw, responses) {
          const meetingId = parseSlug(midRaw);
          const m = meetings.get(meetingId);
          if (!m || !Array.isArray(responses)) throw new Error('bad rsvp');
          const sim = new Map(m.rsvps);
          const seen = new Set();
          for (const r of responses) {
            if (!r || typeof r !== 'object') throw new Error('bad resp');
            const em = parseEmail(r.email);
            const st = parseStatus(r.status);
            if (seen.has(em) || !sim.has(em)) throw new Error('dup or uninvited email');
            seen.add(em);
            sim.set(em, st);
          }
          let acceptedCount = 0, tentativeCount = 0;
          for (const st of sim.values()) {
            if (st === 'accepted') acceptedCount++;
            else if (st === 'tentative') tentativeCount++;
          }
          if (acceptedCount > rooms.get(m.rid).cap) throw new Error('room capacity exceeded');
          m.rsvps = sim;
          return { meetingId, acceptedCount, tentativeCount };
        },
        roomSchedule(ridRaw) {
          const roomId = parseSlug(ridRaw);
          if (!rooms.has(roomId)) throw new Error('unknown room');
          return [...meetings.values()]
            .filter(m => m.rid === roomId)
            .sort((a, b) => a.start - b.start)
            .map(m => ({
              meetingId: m.mid,
              startMs: m.start,
              endMs: m.end,
              acceptedCount: [...m.rsvps.values()].filter(v => v === 'accepted').length,
            }));
        },
      };
    },
    createShotgunMutant() {
      const o = this.createOracle();
      return { ...o, roomSchedule() { return [{ broken: true }]; } };
    },
    steps: [
      s => s.registerRoom(' Constructor ', '2'),
      s => s.bookMeeting(' M-1 ', 'CONSTRUCTOR', ' Lead@Acme.IO ', { startMs: '-0', duration: '30m' }, ' dev1@acme.io, Dev2@Acme.io , LEAD@acme.io '),
      s => s.bookMeeting('m-bad', 'constructor', 'a@b.co', { startMs: 0, duration: '10m', endMs: 600000 }), // both -> throw!
      s => s.rsvpBatch('m-1', [{ email: 'DEV1@acme.io', status: ' YES ' }]), // accepted=2/2!
      // Atomic seat handoff inside rsvpBatch: dev2 accepts FIRST in array, lead declines SECOND -> end state accepted=2 <= 2!
      s => s.rsvpBatch('M-1', [
        { email: 'dev2@acme.io', status: 'Accepted' },
        { email: 'lead@acme.io', status: ' no ' },
      ]),
      s => s.rsvpBatch('m-1', [{ email: 'lead@acme.io', status: 'yes' }]), // 3 > 2 -> throw!
      s => s.bookMeeting('m-2', 'constructor', 'x@y.co', { startMs: '1800000', endMs: '2400000' }), // exact touch at 1800000 -> ok!
      s => s.roomSchedule(' constructor '),
    ],
  },
];

for (const svc of SERVICES) {
  svc.grade = createCandidate => runSteps(() => svc.createOracle(), createCandidate, svc.steps);
}

export const SERVICE_BY_ID = new Map(SERVICES.map(s => [s.id, s]));
