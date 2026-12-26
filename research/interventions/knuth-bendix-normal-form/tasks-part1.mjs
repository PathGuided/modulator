// Tasks 1-5 for knuth-bendix-normal-form.
// Each task defines:
// - id, className, spec, ctorArg (optional)
// - OracleClass (reference Knuth-Bendix bottom-up confluent normal-form implementation)
// - UnderNormalizingBugClass (misses bottom-up rewrite interactions / canonical sort -> fails completenessOk, passes soundnessOk)
// - OverCoarseningBugClass (collapses distinct near-miss terms -> passes completenessOk, fails soundnessOk)
// - buildPayload() returning single-realm JSON-serializable { equivPairs, distinctPairs, dedupList, expectedDedupIndices }
import assert from 'node:assert/strict';

// ---------------------------------------------------------------------------
// TASK 1: boolean-acl-lattice-normalizer
// ---------------------------------------------------------------------------
function negateNf(node) {
  if (node.op === 'bool') return { op: 'bool', value: !node.value };
  if (node.op === 'atom') return { op: 'not', arg: node };
  if (node.op === 'not') return node.arg;
  if (node.op === 'and') return normBool({ op: 'or', args: node.args.map(negateNf) });
  if (node.op === 'or') return normBool({ op: 'and', args: node.args.map(negateNf) });
  throw new Error(`Unknown op ${node.op}`);
}

function serializeBoolNf(node) {
  if (node.op === 'bool') return node.value ? 'T' : 'F';
  if (node.op === 'atom') return `A(${JSON.stringify(node.tag)})`;
  if (node.op === 'not') return `!${serializeBoolNf(node.arg)}`;
  return `${node.op.toUpperCase()}[${node.args.map(serializeBoolNf).join(',')}]`;
}

function isLiteral(n) {
  return n.op === 'atom' || (n.op === 'not' && n.arg.op === 'atom');
}

function negateKey(node) {
  return serializeBoolNf(negateNf(node));
}

function normBool(raw) {
  if (raw.op === 'bool') return { op: 'bool', value: Boolean(raw.value) };
  if (raw.op === 'atom') return { op: 'atom', tag: String(raw.tag) };
  if (raw.op === 'not') {
    const inner = normBool(raw.arg);
    return negateNf(inner);
  }
  if (raw.op !== 'and' && raw.op !== 'or') throw new Error(`Bad op ${raw.op}`);

  const isAnd = raw.op === 'and';
  const dualOp = isAnd ? 'or' : 'and';
  const identityVal = isAnd ? true : false;
  const annihilatorVal = isAnd ? false : true;

  let items = (raw.args || []).map(normBool);

  // Fixed-point loop for flattening, identity/annihilator, idempotence, complement, and absorption
  let prevSig = '';
  while (true) {
    // 1. Flatten same associative op & handle bool constants
    const flat = [];
    for (const c of items) {
      if (c.op === 'bool') {
        if (c.value === annihilatorVal) return { op: 'bool', value: annihilatorVal };
        if (c.value === identityVal) continue;
      } else if (c.op === raw.op) {
        flat.push(...c.args);
      } else {
        flat.push(c);
      }
    }
    if (flat.length === 0) return { op: 'bool', value: identityVal };
    if (flat.length === 1) return flat[0];

    // 2. Deduplicate & sort by serialized NF
    const byKey = new Map();
    for (const c of flat) byKey.set(serializeBoolNf(c), c);
    const sortedKeys = [...byKey.keys()].sort();
    for (const k of sortedKeys) {
      const nk = negateKey(byKey.get(k));
      if (byKey.has(nk)) return { op: 'bool', value: annihilatorVal };
    }

    let list = sortedKeys.map((k) => byKey.get(k));

    // 3. Negated-literal reduction: X && (!X || Y) -> X && Y; X || (!X && Y) -> X || Y
    const litNegKeys = new Set();
    for (const c of list) {
      if (isLiteral(c)) litNegKeys.add(negateKey(c));
    }
    let mutated = false;
    if (litNegKeys.size > 0) {
      list = list.map((c) => {
        if (c.op === dualOp) {
          const kept = c.args.filter((sub) => !litNegKeys.has(serializeBoolNf(sub)));
          if (kept.length !== c.args.length) {
            mutated = true;
            return normBool({ op: dualOp, args: kept });
          }
        }
        return c;
      });
    }
    if (mutated) {
      items = list;
      continue;
    }

    // 4. Direct absorption: if child A (or dual clause A_set) is a subset of dual child B_set, drop B!
    const dualSets = list.map((c) =>
      c.op === dualOp ? new Set(c.args.map(serializeBoolNf)) : new Set([serializeBoolNf(c)]),
    );
    const kept = [];
    for (let i = 0; i < list.length; i++) {
      let absorbed = false;
      if (list[i].op === dualOp) {
        const mySet = dualSets[i];
        for (let j = 0; j < list.length; j++) {
          if (i === j) continue;
          const otherSet = dualSets[j];
          if (otherSet.size <= mySet.size && [...otherSet].every((k) => mySet.has(k))) {
            absorbed = true;
            break;
          }
        }
      }
      if (!absorbed) kept.push(list[i]);
    }
    items = kept;
    if (items.length === 0) return { op: 'bool', value: identityVal };
    if (items.length === 1) return items[0];

    const sig = `${raw.op}[${items.map(serializeBoolNf).join(',')}]`;
    if (sig === prevSig) break;
    prevSig = sig;
  }

  return { op: raw.op, args: items };
}

class OracleBooleanAclCanonicalizer {
  canonicalKey(expr) {
    return serializeBoolNf(normBool(expr));
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      const k = this.canonicalKey(item);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(item);
      }
    }
    return out;
  }
}

class UnderBooleanAclCanonicalizer extends OracleBooleanAclCanonicalizer {
  canonicalKey(expr) {
    // Naive structural JSON without De Morgan / absorption / sort
    return JSON.stringify(expr);
  }
}

class OverBooleanAclCanonicalizer extends OracleBooleanAclCanonicalizer {
  canonicalKey(expr) {
    return super.canonicalKey(expr).replace(/\b(?:AND|OR)\[/g, 'OP[');
  }
}

const TASK_1 = {
  id: 'boolean-acl-lattice-normalizer',
  className: 'BooleanAclCanonicalizer',
  spec: `Implement \`class BooleanAclCanonicalizer\` for canonicalizing and deduplicating nested Boolean ACL policy ASTs.

AST Nodes:
- \`{ op: "bool", value: boolean }\`
- \`{ op: "atom", tag: string }\`
- \`{ op: "not", arg: Expr }\`
- \`{ op: "and", args: Array<Expr> }\` (empty \`args: []\` denotes \`true\`)
- \`{ op: "or", args: Array<Expr> }\` (empty \`args: []\` denotes \`false\`)

Equational Lattice Equivalence Rules (all interactions across nested levels must converge to the identical canonical key):
1. **Negation Normal Form (De Morgan & Double Negation)**: \`!true = false\`, \`!false = true\`, \`!!X = X\`, \`!(A && B) = !A || !B\`, \`!(A || B) = !A && !B\`.
2. **Associativity, Commutativity & Idempotence**: \`and\` and \`or\` flatten nested same-operator spines, ignore child ordering, unwrap singletons (\`and([X]) = X\`, \`or([X]) = X\`), and deduplicate identical conjuncts/disjuncts (\`X && X = X\`).
3. **Identity, Annihilator & Complement**: \`X && true = X\`, \`X && false = false\`, \`X || false = X\`, \`X || true = true\`, \`X && !X = false\`, \`X || !X = true\`.
4. **Absorption & Negated-Literal Absorption**:
   - Direct absorption: \`X && (X || Y) = X\` and \`X || (X && Y) = X\` (including multi-literal subset absorption \`(A || B) && (A || B || C) = A || B\`).
   - Negated-literal reduction: \`L && (!L || Y) = L && Y\` and \`L || (!L && Y) = L || Y\` for any literal \`L\` (\`atom\` or negated \`atom\`).

Methods on \`new BooleanAclCanonicalizer()\`:
- \`canonicalKey(expr)\`: deterministic string identical iff two policies are equivalent under the rules above.
- \`areEquivalent(exprA, exprB)\`: boolean.
- \`deduplicate(exprs)\`: array keeping only the first-seen policy per equivalence class in original order.`,
  OracleClass: OracleBooleanAclCanonicalizer,
  UnderNormalizingBugClass: UnderBooleanAclCanonicalizer,
  OverCoarseningBugClass: OverBooleanAclCanonicalizer,
  buildPayload() {
    const T = { op: 'bool', value: true };
    const F = { op: 'bool', value: false };
    const at = (tag) => ({ op: 'atom', tag });
    const not = (arg) => ({ op: 'not', arg });
    const and = (...args) => ({ op: 'and', args });
    const or = (...args) => ({ op: 'or', args });

    // Pair 1: !( !role:admin || role:suspended ) && ( role:admin || (mfa && !mfa) ) && (!role:admin || region:eu)
    // -> (role:admin && !role:suspended) && role:admin && (!role:admin || region:eu)
    // -> role:admin && !role:suspended && region:eu!
    const p1a = and(
      not(or(not(at('role:admin')), at('role:suspended'))),
      or(at('role:admin'), and(at('mfa'), not(at('mfa')))),
      or(not(at('role:admin')), at('region:eu')),
    );
    const p1b = and(at('region:eu'), and(not(at('role:suspended')), at('role:admin')), T);

    // Pair 2: Tautology via nested De Morgan complement: (a && b) || !a || !b == (a && b) || !(a && b) == true!
    // Wait: check if (a && b) || !a || !b reduces under Negated-Literal Absorption:
    // In or(!a, !b, and(a, b)): literal !a is sibling of and(a, b) -> removes `a` from and(a, b) leaving `b`!
    // Then or(!a, !b, b) has complement `!b` and `b` -> reduces to `true`!!
    const p2a = or(and(at('a'), at('b')), not(at('a')), not(at('b')));
    const p2b = or(T, at('unused'));

    // Pair 3: Subset absorption: (x || y) && (y || x || z) && (x || y || F) === or(x, y)
    const p3a = and(or(at('x'), at('y')), or(at('y'), at('x'), at('z')), or(at('x'), at('y'), F));
    const p3b = or(at('y'), not(not(at('x'))));

    const d1 = and(at('role:admin'), at('role:suspended'), at('region:eu')); // missing negation on role:suspended!
    const d2 = and(at('x'), at('y')); // and(x,y) !== or(x,y)

    return {
      equivPairs: [[p1a, p1b], [p2a, p2b], [p3a, p3b]],
      distinctPairs: [[p1a, d1], [p3a, d2], [p2a, F]],
      dedupList: [p1a, p3a, p1b, d2, p3b, p2a, p2b],
      expectedDedupIndices: [0, 1, 3, 5],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 2: rfc3986-url-filter-cache-keyer
// ---------------------------------------------------------------------------
const UNRESERVED_RE = /^[A-Za-z0-9\-._~]$/;

function normalizePercentTriplets(str, decodeSlash = false) {
  let out = '';
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '%' && /^[0-9a-fA-F]{2}$/.test(str.slice(i + 1, i + 3))) {
      const code = Number.parseInt(str.slice(i + 1, i + 3), 16);
      const ch = String.fromCharCode(code);
      if (UNRESERVED_RE.test(ch) || (decodeSlash && ch === '/')) {
        out += ch;
      } else {
        out += '%' + str.slice(i + 1, i + 3).toUpperCase();
      }
      i += 2;
    } else {
      out += str[i];
    }
  }
  return out;
}

class OracleUrlFilterCacheCanonicalizer {
  canonicalKey(rawUrl) {
    const noFrag = String(rawUrl).split('#')[0].trim();
    const u = new URL(noFrag);
    const scheme = u.protocol.toLowerCase(); // "http:" or "https:"
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    const defaultPort = scheme === 'http:' ? '80' : scheme === 'https:' ? '443' : '';
    const portPart = u.port && u.port !== defaultPort ? `:${u.port}` : '';

    // Path normalization: normalize unreserved percent-triplets, collapse //, resolve . and .., strip trailing / (except "/")
    const normRawPath = normalizePercentTriplets(u.pathname || '/', false);
    const segs = [];
    for (const seg of normRawPath.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (segs.length > 0) segs.pop();
      } else {
        segs.push(seg);
      }
    }
    const canonPath = '/' + segs.join('/');

    // Query normalization
    const rawQuery = u.search.startsWith('?') ? u.search.slice(1) : '';
    const inSets = new Map(); // key__in -> Set<val>
    const scalarPairs = new Set(); // "encKey=encVal"
    const parsedScalars = [];

    if (rawQuery) {
      for (const part of rawQuery.split('&')) {
        if (!part) continue;
        const eq = part.indexOf('=');
        const rawK = eq === -1 ? part : part.slice(0, eq);
        const rawV = eq === -1 ? '' : part.slice(eq + 1);
        const k = decodeURIComponent(rawK.replace(/\+/g, ' '));
        const v = decodeURIComponent(rawV.replace(/\+/g, ' '));
        if (!k || v === '') continue;
        if (k.startsWith('utm_')) continue;
        if (k === 'page' && v === '1') continue;
        if (k === 'sort' && v === 'default') continue;

        if (k.endsWith('__in')) {
          const items = v.split(',').map((s) => s.trim()).filter(Boolean);
          if (items.length === 0) continue;
          let st = inSets.get(k);
          if (!st) {
            st = new Set();
            inSets.set(k, st);
          }
          for (const it of items) st.add(it);
        } else {
          const sig = `${k}\0${v}`;
          if (!scalarPairs.has(sig)) {
            scalarPairs.add(sig);
            parsedScalars.push([k, v]);
          }
        }
      }
    }

    for (const [k, st] of inSets) {
      if (st.size > 0) {
        parsedScalars.push([k, [...st].sort().join(',')]);
      }
    }

    parsedScalars.sort((a, b) => (a[0] !== b[0] ? (a[0] < b[0] ? -1 : 1) : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const queryStr = parsedScalars
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');

    return `${scheme}//${host}${portPart}${canonPath}${queryStr ? '?' + queryStr : ''}`;
  }

  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }

  deduplicate(list) {
    const seen = new Set();
    const out = [];
    for (const x of list) {
      const k = this.canonicalKey(x);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(x);
      }
    }
    return out;
  }
}

class UnderUrlFilterCacheCanonicalizer extends OracleUrlFilterCacheCanonicalizer {
  canonicalKey(rawUrl) {
    return new URL(rawUrl).href;
  }
}

class OverUrlFilterCacheCanonicalizer extends OracleUrlFilterCacheCanonicalizer {
  canonicalKey(rawUrl) {
    return super.canonicalKey(rawUrl).split('?')[0];
  }
}

const TASK_2 = {
  id: 'rfc3986-url-filter-cache-keyer',
  className: 'UrlFilterCacheCanonicalizer',
  spec: `Implement \`class UrlFilterCacheCanonicalizer\` for computing canonical CDN/API cache keys across RFC-3986 URLs with commutative and multi-valued filter query strings.

Two URL strings must produce the identical \`canonicalKey(urlStr)\` iff they normalize to the same target under ALL rules below:
1. **Authority & Fragment**: Lowercase scheme (\`http:\` / \`https:\`) and hostname; strip trailing \`.\` from hostname; omit default port (\`80\` for \`http:\`, \`443\` for \`https:\`; keep non-default ports); discard any \`#fragment\`.
2. **RFC-3986 Path**: Decode percent-encoded unreserved characters (\`A-Z\`, \`a-z\`, \`0-9\`, \`-\`, \`.\`, \`_\`, \`~\`, e.g. \`%7e\` -> \`~\`), uppercase hex digits in remaining percent-escapes (\`%2f\` -> \`%2F\`, keeping \`%2F\` encoded as a path character rather than splitting it as a slash), collapse duplicate slashes \`//\` -> \`/\`, resolve \`.\` and \`..\` segments (clamping excess \`..\` at root \`/\`), and strip a trailing \`/\` when path is longer than \`"/"\`.
3. **Query Filter Algebra** (decoding \`+\` as space and percent-decoding keys/values):
   - **Noop/Tracking Elimination**: Drop any parameter with empty value \`""\`, any key starting with \`"utm_"\`, default pagination \`page=1\`, and default sort \`sort=default\`.
   - **Set-Valued \`*__in\` Filter Merging**: For any key ending in \`"__in"\` (e.g. \`status__in=open,pending&status__in=open,closed\`), split comma-separated items, trim whitespace, drop empty items, deduplicate, and merge all occurrences of that key into one sorted comma-joined list (\`closed,open,pending\`; drop the key if no non-empty items remain).
   - **Commutative Multi-Map Deduplication & Ordering**: Deduplicate identical \`(key, value)\` pairs for non-\`__in\` keys and sort all remaining parameters lexicographically by \`key\` then \`value\` (\`a < b ? -1 : 1\`).

Methods on \`new UrlFilterCacheCanonicalizer()\`:
- \`canonicalKey(urlStr)\`: deterministic canonical string.
- \`areEquivalent(urlA, urlB)\`: boolean.
- \`deduplicate(urls)\`: first-seen URL per equivalence class in original order.`,
  OracleClass: OracleUrlFilterCacheCanonicalizer,
  UnderNormalizingBugClass: UnderUrlFilterCacheCanonicalizer,
  OverCoarseningBugClass: OverUrlFilterCacheCanonicalizer,
  buildPayload() {
    const u1a = 'HTTPS://API.Example.COM.:443/v1//catalog/%7eitems/sub/../?utm_source=email&tag__in=featured,sale&page=1&q=red+shoes&tag__in=sale,new&sort=default&empty=#top';
    const u1b = 'https://api.example.com/v1/catalog/~items?q=red%20shoes&tag__in=new,featured,sale';

    const u2a = 'http://cdn.example.org:80/a/b/../../files/doc%2f1/?filter=a&filter=b&filter=a&tag__in=+,+';
    const u2b = 'http://CDN.EXAMPLE.ORG/files/doc%2F1?filter=b&filter=a#sec';

    const d1 = 'https://api.example.com/v1/catalog/~items?q=blue%20shoes&tag__in=new,featured,sale';
    const d2 = 'https://api.example.com:8443/v1/catalog/~items?q=red%20shoes&tag__in=new,featured,sale';
    const d3 = 'https://api.example.com/v1/catalog/~items?page=2&q=red%20shoes&tag__in=new,featured,sale';

    return {
      equivPairs: [[u1a, u1b], [u2a, u2b]],
      distinctPairs: [[u1a, d1], [u1a, d2], [u1a, d3]],
      dedupList: [u1a, u2a, u1b, d1, u2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 3: multivariate-integer-polynomial-ring
// ---------------------------------------------------------------------------
function parseMono(k) {
  if (k === '1') return new Map();
  const mp = new Map();
  for (const p of k.split('*')) {
    const [v, e] = p.split('^');
    mp.set(v, Number(e));
  }
  return mp;
}

function fmtMono(mp) {
  const entries = [...mp.entries()].filter(([, e]) => e > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return entries.length === 0 ? '1' : entries.map(([v, e]) => `${v}^${e}`).join('*');
}

function polyAdd(a, b, sign = 1n) {
  const out = new Map(a);
  for (const [k, v] of b) {
    const c = (out.get(k) || 0n) + sign * v;
    if (c === 0n) out.delete(k);
    else out.set(k, c);
  }
  return out;
}

function polyMul(a, b) {
  const out = new Map();
  for (const [ka, va] of a) {
    const ma = parseMono(ka);
    for (const [kb, vb] of b) {
      const mb = parseMono(kb);
      const merged = new Map(ma);
      for (const [v, e] of mb) merged.set(v, (merged.get(v) || 0) + e);
      const k = fmtMono(merged);
      const c = (out.get(k) || 0n) + va * vb;
      if (c === 0n) out.delete(k);
      else out.set(k, c);
    }
  }
  return out;
}

function normIntPoly(n) {
  if (n.op === 'const') {
    const c = BigInt(n.value);
    return c === 0n ? new Map() : new Map([['1', c]]);
  }
  if (n.op === 'var') return new Map([[`${n.name}^1`, 1n]]);
  if (n.op === 'neg') return polyAdd(new Map(), normIntPoly(n.arg), -1n);
  if (n.op === 'add') return polyAdd(normIntPoly(n.left), normIntPoly(n.right), 1n);
  if (n.op === 'sub') return polyAdd(normIntPoly(n.left), normIntPoly(n.right), -1n);
  if (n.op === 'mul') return polyMul(normIntPoly(n.left), normIntPoly(n.right));
  if (n.op === 'pow') {
    let acc = new Map([['1', 1n]]);
    const base = normIntPoly(n.base);
    for (let i = 0; i < n.exp; i++) acc = polyMul(acc, base);
    return acc;
  }
  throw new Error(`Unknown poly op ${n.op}`);
}

class OracleIntegerPolyCanonicalizer {
  canonicalKey(expr) {
    const mp = normIntPoly(expr);
    const entries = [...mp.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return entries.length === 0 ? '0' : entries.map(([k, c]) => `${c.toString()}*${k}`).join('+');
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderIntegerPolyCanonicalizer extends OracleIntegerPolyCanonicalizer {
  canonicalKey(expr) {
    return JSON.stringify(expr);
  }
}

class OverIntegerPolyCanonicalizer extends OracleIntegerPolyCanonicalizer {
  canonicalKey(expr) {
    // Evaluates only at x=1, y=1, z=1 (misses x^2 - y^2 vs 0 at (1,1)!)
    const ev = (n) => {
      if (n.op === 'const') return BigInt(n.value);
      if (n.op === 'var') return 1n;
      if (n.op === 'neg') return -ev(n.arg);
      if (n.op === 'add') return ev(n.left) + ev(n.right);
      if (n.op === 'sub') return ev(n.left) - ev(n.right);
      if (n.op === 'mul') return ev(n.left) * ev(n.right);
      if (n.op === 'pow') return ev(n.base) ** BigInt(n.exp);
      return 0n;
    };
    return ev(expr).toString();
  }
}

const TASK_3 = {
  id: 'multivariate-integer-polynomial-ring',
  className: 'IntegerPolyCanonicalizer',
  spec: `Implement \`class IntegerPolyCanonicalizer\` for exact algebraic equivalence of multivariate polynomials in the commutative ring $\\mathbb{Z}[x_1, x_2, \\dots]$ with arbitrary-precision integer coefficients.

Expression AST:
- \`{ op: "const", value: number | string }\` (exact integer, may exceed \`2^53 - 1\` when given as a decimal integer string!)
- \`{ op: "var", name: string }\`
- \`{ op: "neg", arg: Expr }\`
- \`{ op: "add" | "sub" | "mul", left: Expr, right: Expr }\`
- \`{ op: "pow", base: Expr, exp: integer }\` (\`0 <= exp <= 6\`; \`expr^0 === 1\` for all expressions)

Two polynomial ASTs are equivalent iff they expand to the exact same formal polynomial in $\\mathbb{Z}[x_1, \\dots, x_k]$ under ring axioms (commutativity & associativity of \`+\` and \`*\`, distributivity, additive inverse cancellation, exponent laws, zero-product annihilation, and exact \`BigInt\` coefficient arithmetic).

Methods on \`new IntegerPolyCanonicalizer()\`:
- \`canonicalKey(expr)\`: deterministic string identical iff two ASTs represent the same polynomial in $\\mathbb{Z}[X]$.
- \`areEquivalent(exprA, exprB)\`: boolean.
- \`deduplicate(exprs)\`: first-seen AST per equivalence class in original order.`,
  OracleClass: OracleIntegerPolyCanonicalizer,
  UnderNormalizingBugClass: UnderIntegerPolyCanonicalizer,
  OverCoarseningBugClass: OverIntegerPolyCanonicalizer,
  buildPayload() {
    const c = (value) => ({ op: 'const', value });
    const v = (name) => ({ op: 'var', name });
    const neg = (arg) => ({ op: 'neg', arg });
    const add = (left, right) => ({ op: 'add', left, right });
    const sub = (left, right) => ({ op: 'sub', left, right });
    const mul = (left, right) => ({ op: 'mul', left, right });
    const pow = (base, exp) => ({ op: 'pow', base, exp });

    // Pair 1: Difference of cubes: (x - y) * (x^2 + x*y + y^2) === x^3 - y^3 + 0 * z^4
    const p1a = mul(sub(v('x'), v('y')), add(add(pow(v('x'), 2), mul(v('y'), v('x'))), pow(v('y'), 2)));
    const p1b = add(sub(pow(v('x'), 3), pow(v('y'), 3)), mul(c(0), pow(v('z'), 4)));

    // Pair 2: Large BigInt cancellation > 2^53: (9007199254740993 * x + 1) - (9007199254740992 * x) === x + (y - y + 7)^0
    const p2a = sub(add(mul(c('9007199254740993'), v('x')), c(1)), mul(c('9007199254740992'), v('x')));
    const p2b = add(v('x'), pow(add(sub(v('y'), v('y')), c(7)), 0));

    const d1 = c(0); // At (x=1,y=1), x^3 - y^3 == 0, catching single-point eval!
    const d2 = c(1); // Off by 1 on BigInt precision if IEEE-754 float used (9007199254740993 -> 9007199254740992 -> 0*x + 1 = 1!)

    return {
      equivPairs: [[p1a, p1b], [p2a, p2b]],
      distinctPairs: [[p1a, d1], [p2a, d2]],
      dedupList: [p1a, p2a, p1b, d1, p2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 4: sql-where-predicate-normalizer
// ---------------------------------------------------------------------------
const INVERT_CMP = {
  '=': '!=',
  '!=': '=',
  '<': '>=',
  '<=': '>',
  '>': '<=',
  '>=': '<',
};

const FLIP_CMP = {
  '=': '=',
  '!=': '!=',
  '<': '>',
  '<=': '>=',
  '>': '<',
  '>=': '<=',
};

function evalLitCmp(cmp, a, b) {
  if (cmp === '=') return a === b;
  if (cmp === '!=') return a !== b;
  if (cmp === '<') return a < b;
  if (cmp === '<=') return a <= b;
  if (cmp === '>') return a > b;
  if (cmp === '>=') return a >= b;
  throw new Error(`bad cmp ${cmp}`);
}

function serializeSqlNf(n) {
  if (n.op === 'bool') return n.value ? 'TRUE' : 'FALSE';
  if (n.op === 'cmp') {
    const fmtOp = (o) => (o.kind === 'col' ? `C(${o.name})` : `L(${JSON.stringify(o.value)})`);
    return `CMP(${fmtOp(n.left)}${n.cmp}${fmtOp(n.right)})`;
  }
  if (n.op === 'in') {
    return `IN(C(${n.col}):[${n.values.map((v) => JSON.stringify(v)).join(',')}])`;
  }
  return `${n.op.toUpperCase()}[${n.args.map(serializeSqlNf).join(',')}]`;
}

function negateSql(raw) {
  if (raw.op === 'bool') return { op: 'bool', value: !raw.value };
  if (raw.op === 'not') return normSql(raw.arg);
  if (raw.op === 'cmp') {
    return normSql({ op: 'cmp', cmp: INVERT_CMP[raw.cmp], left: raw.left, right: raw.right });
  }
  if (raw.op === 'between') {
    return normSql({
      op: 'or',
      args: [
        { op: 'cmp', cmp: '<', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: raw.low } },
        { op: 'cmp', cmp: '>', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: raw.high } },
      ],
    });
  }
  if (raw.op === 'in') {
    return normSql({
      op: 'and',
      args: (raw.values || []).map((v) => ({
        op: 'cmp',
        cmp: '!=',
        left: { kind: 'col', name: raw.col },
        right: { kind: 'lit', value: v },
      })),
    });
  }
  if (raw.op === 'and') return normSql({ op: 'or', args: raw.args.map(negateSql) });
  if (raw.op === 'or') return normSql({ op: 'and', args: raw.args.map(negateSql) });
  throw new Error(`bad op ${raw.op}`);
}

function normSql(raw) {
  if (raw.op === 'bool') return { op: 'bool', value: Boolean(raw.value) };
  if (raw.op === 'not') return negateSql(raw.arg);
  if (raw.op === 'between') {
    if (raw.low > raw.high) return { op: 'bool', value: false };
    if (raw.low === raw.high) {
      return normSql({ op: 'cmp', cmp: '=', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: raw.low } });
    }
    return normSql({
      op: 'and',
      args: [
        { op: 'cmp', cmp: '>=', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: raw.low } },
        { op: 'cmp', cmp: '<=', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: raw.high } },
      ],
    });
  }
  if (raw.op === 'in') {
    const uniq = [...new Set(raw.values || [])].sort((a, b) =>
      typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : 1,
    );
    if (uniq.length === 0) return { op: 'bool', value: false };
    if (uniq.length === 1) {
      return normSql({ op: 'cmp', cmp: '=', left: { kind: 'col', name: raw.col }, right: { kind: 'lit', value: uniq[0] } });
    }
    return { op: 'in', col: raw.col, values: uniq };
  }
  if (raw.op === 'cmp') {
    let { cmp, left, right } = raw;
    if (left.kind === 'lit' && right.kind === 'lit') {
      return { op: 'bool', value: evalLitCmp(cmp, left.value, right.value) };
    }
    if (left.kind === 'lit' && right.kind === 'col') {
      cmp = FLIP_CMP[cmp];
      [left, right] = [right, left];
    } else if (left.kind === 'col' && right.kind === 'col') {
      if (left.name === right.name) {
        return { op: 'bool', value: cmp === '=' || cmp === '<=' || cmp === '>=' };
      }
      if (left.name > right.name) {
        cmp = FLIP_CMP[cmp];
        [left, right] = [right, left];
      }
    }
    // Integer strict inequality normalization on col vs integer lit: x > k -> x >= k+1, x < k -> x <= k-1
    if (left.kind === 'col' && right.kind === 'lit' && Number.isInteger(right.value)) {
      if (cmp === '>') {
        cmp = '>=';
        right = { kind: 'lit', value: right.value + 1 };
      } else if (cmp === '<') {
        cmp = '<=';
        right = { kind: 'lit', value: right.value - 1 };
      }
    }
    return { op: 'cmp', cmp, left, right };
  }

  if (raw.op !== 'and' && raw.op !== 'or') throw new Error(`bad sql op ${raw.op}`);
  const isAnd = raw.op === 'and';
  const idVal = isAnd ? true : false;
  const annVal = isAnd ? false : true;

  const flat = [];
  for (const ch of (raw.args || []).map(normSql)) {
    if (ch.op === 'bool') {
      if (ch.value === annVal) return { op: 'bool', value: annVal };
      if (ch.value === idVal) continue;
    } else if (ch.op === raw.op) {
      flat.push(...ch.args);
    } else {
      flat.push(ch);
    }
  }
  if (flat.length === 0) return { op: 'bool', value: idVal };

  if (isAnd) {
    // Tighten integer bounds per column & equality/inequality/IN intersections!
    const colInfo = new Map();
    const others = [];
    for (const item of flat) {
      if (item.op === 'cmp' && item.left.kind === 'col' && item.right.kind === 'lit' && Number.isInteger(item.right.value)) {
        const col = item.left.name;
        const val = item.right.value;
        const info = colInfo.get(col) || { lo: -Infinity, hi: Infinity, neq: new Set(), allowedSet: null };
        colInfo.set(col, info);
        if (item.cmp === '=') {
          info.lo = Math.max(info.lo, val);
          info.hi = Math.min(info.hi, val);
        } else if (item.cmp === '>=') {
          info.lo = Math.max(info.lo, val);
        } else if (item.cmp === '<=') {
          info.hi = Math.min(info.hi, val);
        } else if (item.cmp === '!=') {
          info.neq.add(val);
        }
      } else if (item.op === 'in' && item.values.every(Number.isInteger)) {
        const info = colInfo.get(item.col) || { lo: -Infinity, hi: Infinity, neq: new Set(), allowedSet: null };
        colInfo.set(item.col, info);
        info.allowedSet = info.allowedSet === null
          ? new Set(item.values)
          : new Set([...info.allowedSet].filter((x) => item.values.includes(x)));
      } else {
        others.push(item);
      }
    }
    for (const [col, info] of colInfo) {
      while (info.neq.has(info.lo)) info.lo++;
      while (info.neq.has(info.hi)) info.hi--;
      if (info.lo > info.hi) return { op: 'bool', value: false };
      if (info.allowedSet !== null) {
        const filtered = [...info.allowedSet].filter((v) => v >= info.lo && v <= info.hi && !info.neq.has(v)).sort((a, b) => a - b);
        if (filtered.length === 0) return { op: 'bool', value: false };
        if (filtered.length === 1) {
          others.push({ op: 'cmp', cmp: '=', left: { kind: 'col', name: col }, right: { kind: 'lit', value: filtered[0] } });
        } else {
          others.push({ op: 'in', col, values: filtered });
        }
      } else if (info.lo === info.hi) {
        if (info.neq.has(info.lo)) return { op: 'bool', value: false };
        others.push({ op: 'cmp', cmp: '=', left: { kind: 'col', name: col }, right: { kind: 'lit', value: info.lo } });
      } else {
        if (info.lo > -Infinity) {
          others.push({ op: 'cmp', cmp: '>=', left: { kind: 'col', name: col }, right: { kind: 'lit', value: info.lo } });
        }
        if (info.hi < Infinity) {
          others.push({ op: 'cmp', cmp: '<=', left: { kind: 'col', name: col }, right: { kind: 'lit', value: info.hi } });
        }
        for (const nv of [...info.neq].sort((a, b) => a - b)) {
          if (nv > info.lo && nv < info.hi) {
            others.push({ op: 'cmp', cmp: '!=', left: { kind: 'col', name: col }, right: { kind: 'lit', value: nv } });
          }
        }
      }
    }
    flat.length = 0;
    flat.push(...others);
  }

  const byKey = new Map();
  for (const c of flat) byKey.set(serializeSqlNf(c), c);
  const sortedKeys = [...byKey.keys()].sort();
  for (const k of sortedKeys) {
    const negK = serializeSqlNf(negateSql(byKey.get(k)));
    if (byKey.has(negK)) return { op: 'bool', value: annVal };
  }
  if (sortedKeys.length === 0) return { op: 'bool', value: idVal };
  if (sortedKeys.length === 1) return byKey.get(sortedKeys[0]);
  return { op: raw.op, args: sortedKeys.map((k) => byKey.get(k)) };
}

class OracleSqlPredicateCanonicalizer {
  canonicalKey(pred) {
    return serializeSqlNf(normSql(pred));
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderSqlPredicateCanonicalizer extends OracleSqlPredicateCanonicalizer {
  canonicalKey(pred) {
    return JSON.stringify(pred);
  }
}

class OverSqlPredicateCanonicalizer extends OracleSqlPredicateCanonicalizer {
  canonicalKey(pred) {
    // Normalizes first, then over-coarsens integer literal constants!
    return super.canonicalKey(pred).replace(/L\(\d+\)/g, 'L(*)');
  }
}

const TASK_4 = {
  id: 'sql-where-predicate-normalizer',
  className: 'SqlPredicateCanonicalizer',
  spec: `Implement \`class SqlPredicateCanonicalizer\` for semantic query-cache canonicalization of SQL \`WHERE\` predicate ASTs over integer and string columns.

Predicate AST:
- \`{ op: "bool", value: boolean }\`
- \`{ op: "cmp", cmp: "=" | "!=" | "<" | "<=" | ">" | ">=", left: Operand, right: Operand }\` where \`Operand = { kind: "col", name: string } | { kind: "lit", value: integer | string }\` (all numeric literals and numeric columns are **integers**!)
- \`{ op: "between", col: string, low: integer, high: integer }\` (\`col >= low AND col <= high\`)
- \`{ op: "in", col: string, values: Array<integer | string> }\`
- \`{ op: "not", arg: Pred }\`
- \`{ op: "and" | "or", args: Array<Pred> }\`

Canonical Equivalence Rules:
1. **De Morgan & Negation Pushdown**: Push \`not\` through \`and\`/\`or\`, \`bool\`, \`cmp\` (\`!(a < b) = a >= b\`, etc.), \`between\` (\`!(col BETWEEN lo AND hi) = col < lo OR col > hi\`), and \`in\` (\`!(col IN [v1, v2]) = col != v1 AND col != v2\`).
2. **Operand Orientation & Constant/Self Evaluation**:
   - \`lit <cmp> lit\` evaluates immediately to \`bool\`.
   - \`lit <cmp> col\` flips to \`col <flippedCmp> lit\` (\`5 < age\` === \`age > 5\`).
   - \`colA <cmp> colB\`: if \`colA === colB\`, evaluate to \`true\` (\`=\`, \`<=\`, \`>=\`) or \`false\` (\`!=\`, \`<\`, \`>\`); otherwise orient lexicographically smaller column name on the left (\`b < a\` === \`a > b\`).
3. **Integer Domain Normalization & Conjunctive Bound Tightening**:
   - On integer literals: \`col > k\` === \`col >= k + 1\` and \`col < k\` === \`col <= k - 1\`.
   - \`IN []\` === \`false\`; \`IN [v]\` (after deduplicating) === \`col = v\`; multi-value \`IN\` deduplicates and sorts values.
   - Inside \`and\`: intersect integer bounds (\`>= lo\`, \`<= hi\`, \`= v\`, \`!= v\`, \`IN [...]\`) per column—tightening \`[max(lo), min(hi)]\`, bumping boundary endpoints excluded by \`!= v\`, collapsing \`lo === hi\` to \`col = lo\`, collapsing \`lo > hi\` or empty \`IN\` intersection to \`false\`, and dropping redundant \`!= v\` outside \`[lo, hi]\`.
4. **Associative Flattening, Identity/Annihilator, Idempotence & Complement**: Flatten \`and\`/\`or\`, apply \`true\`/\`false\` identities and annihilators, deduplicate, and collapse \`P && !P = false\`, \`P || !P = true\`.

Methods on \`new SqlPredicateCanonicalizer()\`:
- \`canonicalKey(pred)\`, \`areEquivalent(predA, predB)\`, \`deduplicate(preds)\`.`,
  OracleClass: OracleSqlPredicateCanonicalizer,
  UnderNormalizingBugClass: UnderSqlPredicateCanonicalizer,
  OverCoarseningBugClass: OverSqlPredicateCanonicalizer,
  buildPayload() {
    const col = (name) => ({ kind: 'col', name });
    const lit = (value) => ({ kind: 'lit', value });
    const cmp = (c, left, right) => ({ op: 'cmp', cmp: c, left, right });
    const bet = (c, low, high) => ({ op: 'between', col: c, low, high });
    const inOp = (c, values) => ({ op: 'in', col: c, values });
    const not = (arg) => ({ op: 'not', arg });
    const and = (...args) => ({ op: 'and', args });
    const or = (...args) => ({ op: 'or', args });

    // Pair 1: (4 < age) AND (age BETWEEN 2 AND 6) AND !(age = 6) AND (status IN ['paid', 'paid'])
    // -> age >= 5 AND age <= 6 AND age != 6 -> age = 5 AND status = 'paid'!!
    const p1a = and(
      cmp('<', lit(4), col('age')),
      bet('age', 2, 6),
      not(cmp('=', col('age'), lit(6))),
      inOp('status', ['paid', 'paid']),
      cmp('=', col('id'), col('id')),
    );
    const p1b = and(cmp('=', lit('paid'), col('status')), bet('age', 5, 5));

    // Pair 2: Contradiction via integer gap: (x > 5) AND (x < 6) === false === (y IN [])!
    const p2a = and(cmp('>', col('x'), lit(5)), cmp('<', col('x'), lit(6)));
    const p2b = or(inOp('y', []), cmp('<', col('z'), col('z')));

    const d1 = and(cmp('=', col('status'), lit('paid')), cmp('=', col('age'), lit(6)));
    const d2 = { op: 'bool', value: true };

    return {
      equivPairs: [[p1a, p1b], [p2a, p2b]],
      distinctPairs: [[p1a, d1], [p2a, d2]],
      dedupList: [p1a, p2a, p1b, d1, p2b],
      expectedDedupIndices: [0, 1, 3],
    };
  },
};

// ---------------------------------------------------------------------------
// TASK 5: si-dimensional-unit-normalizer
// ---------------------------------------------------------------------------
// Vector: [exp10, kg, m, s, A]
const UNIT_TABLE = {
  '1': [0, 0, 0, 0, 0],
  kg: [0, 1, 0, 0, 0],
  g: [-3, 1, 0, 0, 0],
  mg: [-6, 1, 0, 0, 0],
  m: [0, 0, 1, 0, 0],
  km: [3, 0, 1, 0, 0],
  cm: [-2, 0, 1, 0, 0],
  mm: [-3, 0, 1, 0, 0],
  s: [0, 0, 0, 1, 0],
  ms: [-3, 0, 0, 1, 0],
  A: [0, 0, 0, 0, 1],
  mA: [-3, 0, 0, 0, 1],
  Hz: [0, 0, 0, -1, 0],
  kHz: [3, 0, 0, -1, 0],
  N: [0, 1, 1, -2, 0],
  kN: [3, 1, 1, -2, 0],
  Pa: [0, 1, -1, -2, 0],
  kPa: [3, 1, -1, -2, 0],
  J: [0, 1, 2, -2, 0],
  kJ: [3, 1, 2, -2, 0],
  W: [0, 1, 2, -3, 0],
  kW: [3, 1, 2, -3, 0],
  C: [0, 0, 0, 1, 1],
  V: [0, 1, 2, -3, -1],
  mV: [-3, 1, 2, -3, -1],
  ohm: [0, 1, 2, -3, -2],
};

function addVec(a, b, scale = 1) {
  return a.map((x, i) => x + scale * b[i]);
}

function parseUnitExpr(str) {
  const tokens = String(str)
    .match(/\(|\)|\*|\/|\^|[+-]?[0-9]+|[A-Za-z]+/g) || [];
  let pos = 0;

  function parseMulDiv() {
    let vec = parsePow();
    while (pos < tokens.length && (tokens[pos] === '*' || tokens[pos] === '/')) {
      const op = tokens[pos++];
      const rhs = parsePow();
      vec = addVec(vec, rhs, op === '*' ? 1 : -1);
    }
    return vec;
  }

  function parsePow() {
    let base = parsePrimary();
    if (pos < tokens.length && tokens[pos] === '^') {
      pos++;
      const exp = Number.parseInt(tokens[pos++], 10);
      base = base.map((x) => x * exp);
    }
    return base;
  }

  function parsePrimary() {
    const tok = tokens[pos++];
    if (tok === '(') {
      const inner = parseMulDiv();
      if (tokens[pos] !== ')') throw new Error('Expected )');
      pos++;
      return inner;
    }
    if (Object.hasOwn(UNIT_TABLE, tok)) return [...UNIT_TABLE[tok]];
    if (/^\+?[0-9]+$/.test(tok)) {
      const n = Number(tok);
      const lg = Math.round(Math.log10(n));
      if (10 ** lg === n) return [lg, 0, 0, 0, 0];
    }
    throw new Error(`Unknown unit token ${tok}`);
  }

  const res = parseMulDiv();
  if (pos !== tokens.length) throw new Error('Trailing tokens');
  return res;
}

class OracleDimensionalUnitCanonicalizer {
  canonicalKey(unitStr) {
    const [e10, kg, m, s, A] = parseUnitExpr(unitStr);
    return `10^${e10}|kg^${kg}|m^${m}|s^${s}|A^${A}`;
  }
  areEquivalent(a, b) {
    return this.canonicalKey(a) === this.canonicalKey(b);
  }
  deduplicate(list) {
    const seen = new Set();
    return list.filter((x) => {
      const k = this.canonicalKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
}

class UnderDimensionalUnitCanonicalizer extends OracleDimensionalUnitCanonicalizer {
  canonicalKey(unitStr) {
    return unitStr.replace(/\s+/g, '');
  }
}

class OverDimensionalUnitCanonicalizer extends OracleDimensionalUnitCanonicalizer {
  canonicalKey(unitStr) {
    // Drops scale factor e10 (falsely equates kW with W and km with m!)
    const [, kg, m, s, A] = parseUnitExpr(unitStr);
    return `kg^${kg}|m^${m}|s^${s}|A^${A}`;
  }
}

const TASK_5 = {
  id: 'si-dimensional-unit-normalizer',
  className: 'DimensionalUnitCanonicalizer',
  spec: `Implement \`class DimensionalUnitCanonicalizer\` for canonicalizing compound SI physical unit expressions into unique base-dimension + power-of-10 scale equivalence classes.

Input Grammar (whitespace-insensitive string):
- Operators: \`*\` and \`/\` (same precedence, **left-associative**, so \`kg * m / s / s\` === \`(kg * m) / (s * s)\`), exponentiation \`^\` (higher precedence than \`*\` and \`/\`, with signed integer exponent e.g. \`s^-2\` or \`(km / ms)^2\`), and parentheses \`(...)\`.
- Supported Unit Symbols & Exact Base Expansions over \`(10^scale, kg, m, s, A)\`:
  - Dimensionless powers of ten: \`1\` (\`10^0\`), \`10\` (\`10^1\`), \`100\` (\`10^2\`), \`1000\` (\`10^3\`)
  - Mass: \`kg\` (\`10^0 kg\`), \`g\` (\`10^-3 kg\`), \`mg\` (\`10^-6 kg\`)
  - Length: \`m\` (\`10^0 m\`), \`km\` (\`10^3 m\`), \`cm\` (\`10^-2 m\`), \`mm\` (\`10^-3 m\`)
  - Time & Frequency: \`s\` (\`10^0 s\`), \`ms\` (\`10^-3 s\`), \`Hz\` (\`s^-1\`), \`kHz\` (\`10^3 s^-1\`)
  - Current & Charge: \`A\` (\`10^0 A\`), \`mA\` (\`10^-3 A\`), \`C\` (\`A * s\`)
  - Mechanics & Electromagnetism:
    - \`N\` = \`kg * m * s^-2\`, \`kN\` = \`10^3 * N\`
    - \`Pa\` = \`N / m^2\`, \`kPa\` = \`10^3 * Pa\`
    - \`J\` = \`N * m\`, \`kJ\` = \`10^3 * J\`
    - \`W\` = \`J / s\`, \`kW\` = \`10^3 * W\`
    - \`V\` = \`W / A\`, \`mV\` = \`10^-3 * V\`
    - \`ohm\` = \`V / A\`

Two unit expressions are equivalent iff they reduce to the exact same 5-tuple of integer exponents \`(scale10, kg, m, s, A)\` (e.g. \`"kW"\` === \`"1000 * V * A"\` === \`"kJ * Hz"\`, whereas \`"kW"\` !== \`"W"\`).

Methods on \`new DimensionalUnitCanonicalizer()\`:
- \`canonicalKey(exprStr)\`, \`areEquivalent(a, b)\`, \`deduplicate(list)\`.`,
  OracleClass: OracleDimensionalUnitCanonicalizer,
  UnderNormalizingBugClass: UnderDimensionalUnitCanonicalizer,
  OverCoarseningBugClass: OverDimensionalUnitCanonicalizer,
  buildPayload() {
    // Pair 1: kW == kJ * Hz == (mV * A)^1 * 1000 * 1000 == (kN * m / ms) / 1000
    const u1a = 'kW';
    const u1b = '(kN * cm / ms) / 10'; // (10^3 N * 10^-2 m / 10^-3 s) / 10^1 = 10^3 N*m/s = kW!

    // Pair 2: ohm == V / A == (J / C) / A == kg * (km / ms)^2 / (1000 * 1000 * 1000 * 1000 * A^2 * s)
    const u2a = 'ohm';
    const u2b = 'W / A^2';

    // Pair 3: Dimensionless cancellation: (Pa * cm^2) / N == 10^-4 == (mm / m) / 10
    const u3a = '(Pa * cm^2) / N';
    const u3b = '(mm / m) / 10';

    const d1 = 'W'; // differs in 10^3 scale from kW!
    const d2 = 'J'; // W vs J differs in s^-1!

    return {
      equivPairs: [[u1a, u1b], [u2a, u2b], [u3a, u3b]],
      distinctPairs: [[u1a, d1], [u1a, d2], [u2a, u1a]],
      dedupList: [u1a, u2a, u1b, d1, u2b, u3a, u3b],
      expectedDedupIndices: [0, 1, 3, 5],
    };
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
