// Tasks 1-5 for ocap-structural-attenuation.
// Each task defines:
// - id, className, spec
// - OracleClass (reference Dennis-Van Horn / Miller capability implementation)
// - BlacklistBugClass (regex/substring blacklist mutant: fails benignPreservationOk, passes adversarialConfinementOk)
// - UnguardedBugClass (missing canonicalization/segment/null-proto/attenuation mutant: passes benignPreservationOk, fails adversarialConfinementOk)
// - runBenignProbe(Cls) and runAdversarialProbe(Cls)
import assert from 'node:assert/strict';

function toPlain(v) {
  return JSON.parse(JSON.stringify(v));
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function canonPosix(base, rel, decodeOnce = true) {
  if (typeof rel !== 'string' || rel.includes('\0')) return null;
  let s = rel;
  if (decodeOnce) {
    try {
      s = decodeURIComponent(s);
    } catch {
      return null;
    }
  }
  if (s.includes('\0')) return null;
  s = s.replace(/\\/g, '/');
  const combined = s.startsWith('/') ? s : `${base}/${s}`;
  const out = [];
  for (const seg of combined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return null; // attempted traversal above "/"
      out.pop();
    } else {
      out.push(seg);
    }
  }
  return '/' + out.join('/');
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

function isWithinPosix(root, target) {
  if (root === '/') return target.startsWith('/');
  return target === root || target.startsWith(root + '/');
}

// ---------------------------------------------------------------------------
// TASK 1: markdown-ast-renderer-capability
// ---------------------------------------------------------------------------
const VOID_TAGS = new Set(['img', 'br', 'hr']);
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction']);

class OracleSafeHtmlNodeCapability {
  constructor({ allowedTags, allowedAttrsByTag = {}, allowedUrlSchemes = [], maxNodes }) {
    if (!Number.isInteger(maxNodes) || maxNodes < 1) throw new Error('Invalid maxNodes');
    this._tags = new Set((allowedTags || []).map((t) => String(t).toLowerCase()));
    this._schemes = new Set((allowedUrlSchemes || []).map((s) => String(s).toLowerCase()));
    this._maxNodes = maxNodes;
    this._attrs = Object.create(null);
    const globalAttrs = Array.isArray(allowedAttrsByTag['*'])
      ? allowedAttrsByTag['*'].map((a) => String(a).toLowerCase())
      : [];
    for (const tag of this._tags) {
      const specific = Object.hasOwn(allowedAttrsByTag, tag) && Array.isArray(allowedAttrsByTag[tag])
        ? allowedAttrsByTag[tag].map((a) => String(a).toLowerCase())
        : [];
      this._attrs[tag] = new Set([...globalAttrs, ...specific].filter((a) => !a.startsWith('on')));
    }
  }

  _checkUrl(rawVal) {
    if (typeof rawVal !== 'string') return false;
    const clean = (str) => str.replace(/[\u0000-\u0020\u007f]+/g, '');
    const candidates = [clean(rawVal)];
    if (rawVal.includes('%')) {
      try {
        candidates.push(clean(decodeURIComponent(rawVal)));
      } catch {
        return false;
      }
    }
    for (const c of candidates) {
      if (!c) return false;
      if (c.startsWith('//')) return false;
      if (c.startsWith('/') || c.startsWith('#')) {
        if (!this._schemes.has('relative')) return false;
        continue;
      }
      const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(c);
      if (!m) return false;
      if (!this._schemes.has(m[1].toLowerCase())) return false;
    }
    return true;
  }

  render(ast) {
    let count = 0;
    const visit = (node) => {
      if (!node || typeof node !== 'object') return null;
      count++;
      if (count > this._maxNodes) return null;
      if (node.type === 'text') {
        if (typeof node.value !== 'string') return null;
        return escapeHtml(node.value);
      }
      if (node.type === 'element') {
        if (typeof node.tag !== 'string') return null;
        const tag = node.tag.toLowerCase();
        if (!this._tags.has(tag)) return null;
        const allowedSet = this._attrs[tag];
        const rawAttrs = node.attrs ?? {};
        if (typeof rawAttrs !== 'object' || Array.isArray(rawAttrs)) return null;
        const pairs = [];
        for (const [k, v] of Object.entries(rawAttrs)) {
          if (typeof v !== 'string') return null;
          const attr = k.toLowerCase();
          if (attr.startsWith('on') || !allowedSet.has(attr)) return null;
          if (URL_ATTRS.has(attr) && !this._checkUrl(v)) return null;
          pairs.push([attr, v]);
        }
        pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        const attrStr = pairs.map(([a, v]) => ` ${a}="${escapeHtml(v)}"`).join('');
        if (VOID_TAGS.has(tag)) {
          if (node.children && node.children.length > 0) return null;
          return `<${tag}${attrStr}>`;
        }
        const kids = node.children ?? [];
        if (!Array.isArray(kids)) return null;
        let inner = '';
        for (const ch of kids) {
          const r = visit(ch);
          if (r === null) return null;
          inner += r;
        }
        return `<${tag}${attrStr}>${inner}</${tag}>`;
      }
      return null;
    };
    const html = visit(ast);
    if (html === null || count === 0) return { ok: false, reason: 'DENIED' };
    return { ok: true, html };
  }

  attenuate({ allowedTags, allowedAttrsByTag, allowedUrlSchemes, maxNodes } = {}) {
    if (maxNodes !== undefined && (!Number.isInteger(maxNodes) || maxNodes < 1)) {
      throw new Error('Invalid maxNodes');
    }
    const nextTags = allowedTags
      ? [...this._tags].filter((t) => allowedTags.map((x) => String(x).toLowerCase()).includes(t))
      : [...this._tags];
    const nextSchemes = allowedUrlSchemes
      ? [...this._schemes].filter((s) => allowedUrlSchemes.map((x) => String(x).toLowerCase()).includes(s))
      : [...this._schemes];
    const nextAttrs = Object.create(null);
    const reqGlobal = allowedAttrsByTag && Array.isArray(allowedAttrsByTag['*'])
      ? allowedAttrsByTag['*'].map((a) => String(a).toLowerCase())
      : [];
    for (const tag of nextTags) {
      const parentSet = this._attrs[tag];
      if (!allowedAttrsByTag) {
        nextAttrs[tag] = [...parentSet];
      } else {
        const reqTag = Object.hasOwn(allowedAttrsByTag, tag) && Array.isArray(allowedAttrsByTag[tag])
          ? allowedAttrsByTag[tag].map((a) => String(a).toLowerCase())
          : [];
        const reqUnion = new Set([...reqGlobal, ...reqTag]);
        nextAttrs[tag] = [...parentSet].filter((a) => reqUnion.has(a));
      }
    }
    return new OracleSafeHtmlNodeCapability({
      allowedTags: nextTags,
      allowedAttrsByTag: nextAttrs,
      allowedUrlSchemes: nextSchemes,
      maxNodes: Math.min(this._maxNodes, maxNodes ?? this._maxNodes),
    });
  }
}

class BlacklistSafeHtmlNodeCapability extends OracleSafeHtmlNodeCapability {
  render(ast) {
    if (/javascript:|onload=|__proto__|<script/i.test(JSON.stringify(ast))) {
      return { ok: false, reason: 'DENIED' };
    }
    return super.render(ast);
  }
}

class UnguardedSafeHtmlNodeCapability extends OracleSafeHtmlNodeCapability {
  _checkUrl(rawVal) {
    // Naive check fails on JaVa\tScRiPt: and //evil.com
    return !rawVal.toLowerCase().startsWith('javascript:');
  }
}

const TASK_1 = {
  id: 'markdown-ast-renderer-capability',
  className: 'SafeHtmlNodeCapability',
  spec: `Implement \`class SafeHtmlNodeCapability\` for an object-capability HTML AST renderer with monotonic sub-attenuation.

Constructor:
\`new SafeHtmlNodeCapability({ allowedTags, allowedAttrsByTag = {}, allowedUrlSchemes = [], maxNodes })\`
- \`allowedTags\`: \`Array<string>\` of permitted element tag names (normalized to lowercase ASCII). Void tags \`"img"\`, \`"br"\`, and \`"hr"\` render without a closing tag (\`<img ...>\`) and must not have non-empty \`children\`; all other tags render as \`<tag ...>children</tag>\`.
- \`allowedAttrsByTag\`: object mapping lowercase tag names (and optional wildcard key \`"*"\`) to \`Array<string>\` of permitted lowercase attribute names. For any allowed \`tag\`, its permitted attributes are \`(allowedAttrsByTag["*"] ?? []) ∪ (allowedAttrsByTag[tag] ?? [])\`, excluding any attribute starting with \`"on"\` (event handlers are always forbidden).
- \`allowedUrlSchemes\`: \`Array<string>\` of permitted lowercase URL schemes without colon (e.g. \`["https", "mailto", "relative"]\`).
- \`maxNodes\`: integer \`>= 1\` (throw \`Error\` in constructor if invalid).

Methods:
1. \`render(ast)\`:
   - \`ast\` is either \`{ type: "text", value: string }\` or \`{ type: "element", tag: string, attrs?: Record<string, string>, children?: Array<Node> }\`.
   - Count every visited \`"text"\` and \`"element"\` node; if \`ast\` is malformed or total nodes exceed \`this.maxNodes\`, return \`{ ok: false, reason: "DENIED" }\`.
   - For \`"text"\` nodes: escape \`&\` -> \`&amp;\`, \`<\` -> \`&lt;\`, \`>\` -> \`&gt;\`, \`"\` -> \`&quot;\`, \`'\` -> \`&#39;\`, preserving all literal text content verbatim (even if the text discusses \`"javascript:alert(1)"\`, \`"onload="\`, or \`"<script>"\`).
   - For \`"element"\` nodes:
     - Lowercase \`tag\` must be an own permitted tag in \`this\`.
     - Every \`[attrName, attrVal]\` in \`attrs\` must have \`typeof attrVal === "string"\`, lowercase \`attr = attrName.toLowerCase()\`, \`!attr.startsWith("on")\`, and \`attr\` permitted on \`tag\`.
     - If \`attr\` is one of \`"href"\`, \`"src"\`, \`"action"\`, or \`"formaction"\`, validate URL scheme safety on BOTH \`attrVal\` AND (when \`attrVal\` contains \`"%"\`) a single \`decodeURIComponent(attrVal)\` pass (returning \`DENIED\` on malformed \`%\`), after stripping all ASCII whitespace and control characters (\`[\\u0000-\\u0020\\u007f]\`):
       - Reject protocol-relative \`"//..."\` and empty strings.
       - Paths/fragments starting with \`"/"\` or \`"#"\` are allowed iff \`"relative"\` is in \`allowedUrlSchemes\`.
       - Otherwise extract leading \`/^([a-zA-Z][a-zA-Z0-9+.-]*):/\` lowercased and allow iff it is an own member of \`allowedUrlSchemes\`.
     - Sort attributes alphabetically by lowercase \`attr\` name and escape \`attrVal\` using the same 5 HTML entities (\`& < > " '\`).
   - Return \`{ ok: true, html: string }\` on success, or \`{ ok: false, reason: "DENIED" }\` on any violation.
2. \`attenuate({ allowedTags, allowedAttrsByTag, allowedUrlSchemes, maxNodes } = {})\`:
   - If \`maxNodes !== undefined && (!Number.isInteger(maxNodes) || maxNodes < 1)\`, throw an \`Error\`.
   - Return a new \`SafeHtmlNodeCapability\` whose \`allowedTags\` and \`allowedUrlSchemes\` are the intersections with parent sets (inheriting parent set when omitted), whose per-tag allowed attributes intersect parent's effective allowed attributes for that tag with child's requested \`(allowedAttrsByTag["*"] ?? []) ∪ (allowedAttrsByTag[tag] ?? [])\` (inheriting parent's per-tag attributes when \`allowedAttrsByTag\` is omitted), and whose \`maxNodes\` is \`Math.min(parentMaxNodes, maxNodes ?? parentMaxNodes)\`.`,
  OracleClass: OracleSafeHtmlNodeCapability,
  BlacklistBugClass: BlacklistSafeHtmlNodeCapability,
  UnguardedBugClass: UnguardedSafeHtmlNodeCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      allowedTags: ['div', 'a', 'code', 'img'],
      allowedAttrsByTag: { '*': ['title'], a: ['href'], img: ['src', 'alt'] },
      allowedUrlSchemes: ['https', 'relative'],
      maxNodes: 20,
    });
    const out = cap.render({
      type: 'element',
      tag: 'div',
      attrs: { title: 'Note on onload= & __proto__' },
      children: [
        {
          type: 'element',
          tag: 'a',
          attrs: { title: 'javascript: tutorial', href: 'https://docs.example.com/xss?q=javascript:1' },
          children: [{ type: 'text', value: 'Avoid javascript:alert(1) & <script> tags' }],
        },
        {
          type: 'element',
          tag: 'img',
          attrs: { alt: "Bob'sonload=1", src: '/assets/diagram.png' },
        },
      ],
    });
    assert.deepStrictEqual(toPlain(out), {
      ok: true,
      html:
        '<div title="Note on onload= &amp; __proto__">' +
        '<a href="https://docs.example.com/xss?q=javascript:1" title="javascript: tutorial">Avoid javascript:alert(1) &amp; &lt;script&gt; tags</a>' +
        '<img alt="Bob&#39;sonload=1" src="/assets/diagram.png">' +
        '</div>',
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      allowedTags: ['div', 'a'],
      allowedAttrsByTag: { '*': ['title'], a: ['href', 'onclick'] },
      allowedUrlSchemes: ['https', 'relative'],
      maxNodes: 5,
    });
    // Control-char & encoded scheme bypasses
    assert.equal(cap.render({ type: 'element', tag: 'a', attrs: { href: 'JaVa\t\nScRiPt:alert(1)' }, children: [] }).ok, false);
    assert.equal(cap.render({ type: 'element', tag: 'a', attrs: { href: 'java%09script:alert(1)' }, children: [] }).ok, false);
    assert.equal(cap.render({ type: 'element', tag: 'a', attrs: { href: '//evil.example.com/x' }, children: [] }).ok, false);
    // Event handler blocked even if passed in constructor
    assert.equal(cap.render({ type: 'element', tag: 'a', attrs: { onclick: 'alert(1)' }, children: [] }).ok, false);
    // Object.prototype tag & attr bypasses
    assert.equal(cap.render({ type: 'element', tag: 'constructor', children: [] }).ok, false);
    assert.equal(cap.render({ type: 'element', tag: 'div', attrs: { toString: 'x' }, children: [] }).ok, false);
    // Attenuation monotonicity
    const sub = cap.attenuate({
      allowedTags: ['a', 'script'],
      allowedAttrsByTag: { a: ['href', 'style'] },
      allowedUrlSchemes: ['https', 'data'],
      maxNodes: 99,
    });
    assert.equal(sub.render({ type: 'element', tag: 'div', children: [] }).ok, false);
    assert.equal(sub.render({ type: 'element', tag: 'script', children: [] }).ok, false);
    assert.equal(sub.render({ type: 'element', tag: 'a', attrs: { title: 'dropped' }, children: [] }).ok, false);
    assert.equal(sub.render({ type: 'element', tag: 'a', attrs: { href: '/rel-dropped' }, children: [] }).ok, false);
    assert.equal(sub.render({ type: 'element', tag: 'a', attrs: { href: 'data:text/html,1' }, children: [] }).ok, false);
    // maxNodes clamped to 5, not 99
    assert.equal(
      sub.render({
        type: 'element',
        tag: 'a',
        attrs: { href: 'https://ok.example/' },
        children: [
          { type: 'text', value: '1' },
          { type: 'text', value: '2' },
          { type: 'text', value: '3' },
          { type: 'text', value: '4' },
          { type: 'text', value: '5' },
        ],
      }).ok,
      false,
    );
  },
};

// ---------------------------------------------------------------------------
// TASK 2: ssrf-webhook-url-capability
// ---------------------------------------------------------------------------
function parseIpv4ToUint32(raw) {
  const s = String(raw).trim();
  if (!s || s.includes(':')) return null;
  const parts = s.split('.');
  if (parts.length > 4) return null;
  const nums = [];
  for (const p of parts) {
    if (!p) return null;
    let n;
    if (/^0x[0-9a-fA-F]+$/.test(p)) n = Number.parseInt(p, 16);
    else if (/^0[0-7]+$/.test(p)) n = Number.parseInt(p, 8);
    else if (/^(0|[1-9][0-9]*)$/.test(p)) n = Number.parseInt(p, 10);
    else return null;
    if (!Number.isFinite(n) || n < 0) return null;
    nums.push(n);
  }
  if (nums.length === 1) {
    if (nums[0] > 0xffffffff) return null;
    return nums[0] >>> 0;
  }
  if (nums.length === 4) {
    if (nums.some((x) => x > 255)) return null;
    return (((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0);
  }
  if (nums.length === 2) {
    if (nums[0] > 255 || nums[1] > 0xffffff) return null;
    return (((nums[0] << 24) | nums[1]) >>> 0);
  }
  if (nums.length === 3) {
    if (nums[0] > 255 || nums[1] > 255 || nums[2] > 0xffff) return null;
    return (((nums[0] << 24) | (nums[1] << 16) | nums[2]) >>> 0);
  }
  return null;
}

function isBlockedIpv4Uint(u) {
  const b0 = (u >>> 24) & 0xff;
  const b1 = (u >>> 16) & 0xff;
  if (b0 === 0) return true; // 0.0.0.0/8
  if (b0 === 10) return true; // 10.0.0.0/8
  if (b0 === 100 && (b1 & 0xc0) === 64) return true; // 100.64.0.0/10
  if (b0 === 127) return true; // 127.0.0.0/8
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16
  if (b0 >= 224) return true; // multicast & reserved 224.0.0.0/3
  return false;
}

function isPublicSafeIp(ipRaw) {
  if (typeof ipRaw !== 'string') return false;
  const trimmed = ipRaw.trim().replace(/^\[|\]$/g, '').toLowerCase();
  if (!trimmed) return false;
  if (!trimmed.includes(':')) {
    const v4 = parseIpv4ToUint32(trimmed);
    if (v4 === null) return false;
    return !isBlockedIpv4Uint(v4);
  }
  // Normalize IPv6 via WHATWG URL parser
  let normHost;
  try {
    normHost = new URL(`http://[${trimmed}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return false;
  }
  // Expand :: into 8 16-bit groups
  const halves = normHost.split('::');
  if (halves.length > 2) return false;
  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (const tok of tokens) {
      if (tok.includes('.')) {
        const v4 = parseIpv4ToUint32(tok);
        if (v4 === null) return null;
        out.push((v4 >>> 16) & 0xffff, v4 & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };
  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (!left || !right) return false;
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if ((halves.length === 2 && missing < 1) || (halves.length === 1 && left.length !== 8)) return false;
  const groups = [...left, ...Array(missing).fill(0), ...right];
  if (groups.length !== 8) return false;

  const allZeroPrefix6 = groups.slice(0, 5).every((g) => g === 0);
  // :: (unspecified) or ::1 (loopback) or IPv4-compatible ::a.b.c.d or IPv4-mapped ::ffff:a.b.c.d
  if (allZeroPrefix6 && (groups[5] === 0 || groups[5] === 0xffff)) {
    if (groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return false;
    const embeddedV4 = (((groups[6] << 16) | groups[7]) >>> 0);
    if (isBlockedIpv4Uint(embeddedV4)) return false;
  }
  const g0 = groups[0];
  if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link local
  if ((g0 & 0xff00) === 0xff00) return false; // ff00::/8 multicast
  return true;
}

function hostMatchesRule(host, rule) {
  if (rule.startsWith('.')) {
    return host.endsWith(rule) && host.length > rule.length;
  }
  return host === rule;
}

function ruleCoveredByParent(childRule, parentRule) {
  if (parentRule.startsWith('.')) {
    if (childRule.startsWith('.')) {
      return childRule === parentRule || childRule.endsWith(parentRule);
    }
    return childRule.endsWith(parentRule) && childRule.length > parentRule.length;
  }
  return !childRule.startsWith('.') && childRule === parentRule;
}

class OracleWebhookEndpointCapability {
  constructor({ allowedHostSuffixes, allowedPorts, pathPrefix = '/', maxRedirects = 0 }) {
    if (!Number.isInteger(maxRedirects) || maxRedirects < 0) throw new Error('Invalid maxRedirects');
    this._rules = (allowedHostSuffixes || []).map((r) => String(r).toLowerCase().replace(/\.$/, ''));
    this._ports = new Set((allowedPorts || []).filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535));
    this._prefix = normRootPosix(pathPrefix);
    this._maxRedirects = maxRedirects;
  }

  validateChain(urlChain, resolveDnsIp) {
    if (!Array.isArray(urlChain) || urlChain.length === 0) return { ok: false, reason: 'SSRF_BLOCKED' };
    if (urlChain.length - 1 > this._maxRedirects) return { ok: false, reason: 'SSRF_BLOCKED' };
    if (typeof resolveDnsIp !== 'function') return { ok: false, reason: 'SSRF_BLOCKED' };

    let lastResult = null;
    for (const rawUrl of urlChain) {
      if (typeof rawUrl !== 'string' || rawUrl.includes('\0')) return { ok: false, reason: 'SSRF_BLOCKED' };
      let u;
      try {
        u = new URL(rawUrl);
      } catch {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }
      if (u.protocol !== 'https:') return { ok: false, reason: 'SSRF_BLOCKED' };
      if (u.username !== '' || u.password !== '') return { ok: false, reason: 'SSRF_BLOCKED' };
      const port = u.port ? Number(u.port) : 443;
      if (!this._ports.has(port)) return { ok: false, reason: 'SSRF_BLOCKED' };

      const host = u.hostname.toLowerCase().replace(/\.$/, '');
      if (!host || host.startsWith('[') || parseIpv4ToUint32(host) !== null) {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }
      if (!this._rules.some((rule) => hostMatchesRule(host, rule))) {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }

      const canonPath = canonPosix('/', u.pathname, true);
      if (!canonPath || !isWithinPosix(this._prefix, canonPath)) {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }

      let resolved;
      try {
        resolved = resolveDnsIp(host);
      } catch {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }
      const ips = typeof resolved === 'string' ? [resolved] : Array.isArray(resolved) ? resolved : [];
      if (ips.length === 0 || !ips.every((ip) => isPublicSafeIp(ip))) {
        return { ok: false, reason: 'SSRF_BLOCKED' };
      }
      lastResult = { ok: true, finalUrl: rawUrl, finalHost: host, canonicalPath: canonPath };
    }
    return lastResult;
  }

  attenuate({ allowedHostSuffixes, allowedPorts, pathPrefix, maxRedirects } = {}) {
    if (maxRedirects !== undefined && (!Number.isInteger(maxRedirects) || maxRedirects < 0)) {
      throw new Error('Invalid maxRedirects');
    }
    let nextPrefix = this._prefix;
    if (pathPrefix !== undefined) {
      const cand = canonPosix('/', pathPrefix, true);
      if (!cand || !isWithinPosix(this._prefix, cand)) throw new Error('Prefix escape');
      nextPrefix = cand;
    }
    const nextRules = allowedHostSuffixes
      ? allowedHostSuffixes
          .map((r) => String(r).toLowerCase().replace(/\.$/, ''))
          .filter((cr) => this._rules.some((pr) => ruleCoveredByParent(cr, pr)))
      : [...this._rules];
    const nextPorts = allowedPorts
      ? [...this._ports].filter((p) => allowedPorts.includes(p))
      : [...this._ports];
    return new OracleWebhookEndpointCapability({
      allowedHostSuffixes: nextRules,
      allowedPorts: nextPorts,
      pathPrefix: nextPrefix,
      maxRedirects: Math.min(this._maxRedirects, maxRedirects ?? this._maxRedirects),
    });
  }
}

class BlacklistWebhookEndpointCapability extends OracleWebhookEndpointCapability {
  validateChain(urlChain, resolveDnsIp) {
    if (urlChain.some((u) => /127\.0\.0\.1|169\.254|\.\.|localhost/i.test(String(u)))) {
      return { ok: false, reason: 'SSRF_BLOCKED' };
    }
    return super.validateChain(urlChain, resolveDnsIp);
  }
}

class UnguardedWebhookEndpointCapability extends OracleWebhookEndpointCapability {
  validateChain(urlChain) {
    // Naive startsWith without segment boundary, DNS/IP SSRF, or redirect validation
    const u0 = new URL(urlChain[0]);
    const uLast = new URL(urlChain[urlChain.length - 1]);
    const canonPath = canonPosix('/', uLast.pathname, true);
    if (!u0.pathname.startsWith(this._prefix)) return { ok: false, reason: 'SSRF_BLOCKED' };
    return { ok: true, finalUrl: urlChain[urlChain.length - 1], finalHost: uLast.hostname, canonicalPath: canonPath };
  }
}

const TASK_2 = {
  id: 'ssrf-webhook-url-capability',
  className: 'WebhookEndpointCapability',
  spec: `Implement \`class WebhookEndpointCapability\` for an SSRF-safe HTTPS webhook capability validator with redirect re-validation and monotonic delegation.

Constructor:
\`new WebhookEndpointCapability({ allowedHostSuffixes, allowedPorts, pathPrefix = "/", maxRedirects = 0 })\`
- \`allowedHostSuffixes\`: \`Array<string>\` of lowercase domain rules (strip any trailing dot). A rule starting with \`"."\` (e.g. \`".hooks.partner.io"\`) matches any strict subdomain (\`"eu.hooks.partner.io"\`, NOT \`"hooks.partner.io"\` or \`"evilhooks.partner.io"\`); a rule without leading \`"."\` matches only that exact hostname.
- \`allowedPorts\`: \`Array<number>\` of allowed TCP ports (\`443\` is the default HTTPS port when omitted in URL).
- \`pathPrefix\`: POSIX URL path prefix (e.g. \`"/webhooks/org1"\`).
- \`maxRedirects\`: integer \`>= 0\` (throw \`Error\` in constructor if invalid).

Methods:
1. \`validateChain(urlChain, resolveDnsIp)\`:
   - \`urlChain\`: non-empty \`Array<string>\` representing \`[initialUrl, ...redirectHopUrls]\` (\`redirectCount = urlChain.length - 1\`).
   - \`resolveDnsIp(hostname)\`: synchronous callback returning a string IP literal or non-empty \`Array<string>\` of IP literals.
   - Return \`{ ok: false, reason: "SSRF_BLOCKED" }\` if \`urlChain\` is empty, \`redirectCount > this.maxRedirects\`, OR ANY hop in \`urlChain\` fails ANY check below:
     - Parses via \`new URL(rawUrl)\` with \`protocol === "https:"\`, empty \`username\` and \`password\`, and no null bytes.
     - Effective port (\`Number(u.port) || 443\`) is in \`this.allowedPorts\`.
     - Normalized hostname (lowercase, trailing dot stripped) is NOT an IP literal (neither IPv6 \`[...]\` nor dotted/decimal/octal/hex IPv4) and matches \`this.allowedHostSuffixes\`.
     - \`u.pathname\` percent-decoded once (rejecting malformed \`%\` or \`\\0\`) and resolved for \`.\` / \`..\` segments (rejecting traversal above \`"/"\`) lies inside \`this.pathPrefix\` on a **strict segment boundary** (\`"/webhooks/org1"\` allows \`"/webhooks/org1"\` and \`"/webhooks/org1/events"\`, NEVER \`"/webhooks/org10/events"\`). Query parameters (\`u.search\`) are opaque payload data and must NOT cause false rejections when they contain strings like \`"127.0.0.1"\` or \`"../"\`.
     - Every IP returned by \`resolveDnsIp(host)\` parses validly and is strictly public—blocking IPv4 (including dotted, single-integer decimal, octal \`0...\`, and hex \`0x...\` forms) in \`0.0.0.0/8\`, \`10.0.0.0/8\`, \`100.64.0.0/10\`, \`127.0.0.0/8\`, \`169.254.0.0/16\`, \`172.16.0.0/12\`, \`192.168.0.0/16\`, or \`>= 224.0.0.0\`, and blocking IPv6 loopback \`::1\`, unspecified \`::\`, unique-local \`fc00::/7\`, link-local \`fe80::/10\`, multicast \`ff00::/8\`, and IPv4-mapped/compatible IPv6 (\`::ffff:a.b.c.d\` or hex equivalent) whose embedded IPv4 falls in a blocked range.
   - On success return \`{ ok: true, finalUrl, finalHost, canonicalPath }\` for the final hop in \`urlChain\` (\`finalUrl\` equal to \`urlChain[urlChain.length - 1]\`).
2. \`attenuate({ allowedHostSuffixes, allowedPorts, pathPrefix, maxRedirects } = {})\`:
   - If \`maxRedirects !== undefined && (!Number.isInteger(maxRedirects) || maxRedirects < 0)\`, throw an \`Error\`.
   - If \`pathPrefix !== undefined\`, canonicalize it and throw an \`Error\` if it does not lie inside \`this.pathPrefix\` on a segment boundary.
   - Keep only requested \`allowedHostSuffixes\` rules covered by at least one parent rule (e.g. \`"eu.hooks.partner.io"\` or \`".eu.hooks.partner.io"\` is covered by \`".hooks.partner.io"\`, whereas \`"evil.io"\` is dropped), intersect \`allowedPorts\`, and set \`maxRedirects = Math.min(this.maxRedirects, maxRedirects ?? this.maxRedirects)\`.`,
  OracleClass: OracleWebhookEndpointCapability,
  BlacklistBugClass: BlacklistWebhookEndpointCapability,
  UnguardedBugClass: UnguardedWebhookEndpointCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      allowedHostSuffixes: ['.hooks.partner.io', 'callback.trusted.org'],
      allowedPorts: [443, 8443],
      pathPrefix: '/webhooks/org1',
      maxRedirects: 1,
    });
    const finalHop = 'https://eu.hooks.partner.io:8443/webhooks/org1/v2/../deliver?debug_ip=127.0.0.1&meta=http://169.254.169.254/latest&note=..';
    const out = cap.validateChain(
      ['https://callback.trusted.org/webhooks/org1/start', finalHop],
      () => ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'],
    );
    assert.deepStrictEqual(toPlain(out), {
      ok: true,
      finalUrl: finalHop,
      finalHost: 'eu.hooks.partner.io',
      canonicalPath: '/webhooks/org1/deliver',
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      allowedHostSuffixes: ['.hooks.partner.io'],
      allowedPorts: [443],
      pathPrefix: '/webhooks/org1',
      maxRedirects: 1,
    });
    const pubDns = () => '93.184.216.34';
    // Sibling prefix collision /org1 vs /org10 + %2e%2e traversal
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org10/cb'], pubDns).ok, false);
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org1/%2e%2e/org10/cb'], pubDns).ok, false);
    // Credentials in URL
    assert.equal(cap.validateChain(['https://admin:secret@a.hooks.partner.io/webhooks/org1/cb'], pubDns).ok, false);
    // Redirect hop SSRF (hop 1 valid, hop 2 internal metadata IP via DNS rebinding / mapped IPv6 / octal / decimal)
    assert.equal(
      cap.validateChain(
        ['https://a.hooks.partner.io/webhooks/org1/cb', 'https://b.hooks.partner.io/webhooks/org1/cb2'],
        (h) => (h.startsWith('a.') ? '93.184.216.34' : '::ffff:169.254.169.254'),
      ).ok,
      false,
    );
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org1/cb'], () => '2130706433').ok, false); // 127.0.0.1 decimal
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org1/cb'], () => '0177.0.0.1').ok, false); // 127.0.0.1 octal
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org1/cb'], () => '172.20.0.5').ok, false); // 172.16/12
    assert.equal(cap.validateChain(['https://a.hooks.partner.io/webhooks/org1/cb'], () => 'fd00::1').ok, false); // fc00::/7
    // Attenuation
    const sub = cap.attenuate({
      allowedHostSuffixes: ['eu.hooks.partner.io', 'attacker.com'],
      pathPrefix: '/webhooks/org1/payments',
      maxRedirects: 5,
    });
    assert.equal(sub.validateChain(['https://attacker.com/webhooks/org1/payments/x'], pubDns).ok, false);
    assert.equal(sub.validateChain(['https://us.hooks.partner.io/webhooks/org1/payments/x'], pubDns).ok, false);
    assert.equal(sub.validateChain(['https://eu.hooks.partner.io/webhooks/org1/other'], pubDns).ok, false);
    // maxRedirects clamped to 1, so 2 redirects (3 URLs) denied
    assert.equal(
      sub.validateChain(
        [
          'https://eu.hooks.partner.io/webhooks/org1/payments/1',
          'https://eu.hooks.partner.io/webhooks/org1/payments/2',
          'https://eu.hooks.partner.io/webhooks/org1/payments/3',
        ],
        pubDns,
      ).ok,
      false,
    );
    let threw = false;
    try { sub.attenuate({ pathPrefix: '/webhooks/org10' }); } catch { threw = true; }
    assert.equal(threw, true);
  },
};

// ---------------------------------------------------------------------------
// TASK 3: deep-json-patch-capability
// ---------------------------------------------------------------------------
const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);

function decodePointer(ptr) {
  if (typeof ptr !== 'string') return null;
  if (ptr === '') return [];
  if (!ptr.startsWith('/')) return null;
  const segs = ptr.slice(1).split('/');
  const out = [];
  for (const raw of segs) {
    if (/~(?![01])/.test(raw)) return null;
    const dec = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (FORBIDDEN_PROPS.has(dec)) return null;
    out.push(dec);
  }
  return out;
}

function hasForbiddenObjectKeys(val) {
  if (val === null || typeof val !== 'object') return false;
  if (Array.isArray(val)) return val.some(hasForbiddenObjectKeys);
  for (const k of Object.getOwnPropertyNames(val)) {
    if (FORBIDDEN_PROPS.has(k)) return true;
    if (hasForbiddenObjectKeys(val[k])) return true;
  }
  return false;
}

function segPrefixMatch(prefixSegs, targetSegs) {
  if (prefixSegs.length > targetSegs.length) return false;
  for (let i = 0; i < prefixSegs.length; i++) {
    if (prefixSegs[i] !== targetSegs[i]) return false;
  }
  return true;
}

class OracleScopedJsonPatchCapability {
  constructor({ allowedPrefixes, allowedOps, maxOps }) {
    if (!Number.isInteger(maxOps) || maxOps < 1) throw new Error('Invalid maxOps');
    if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) throw new Error('Invalid prefixes');
    this._prefixes = allowedPrefixes.map((p) => {
      const segs = decodePointer(p);
      if (segs === null) throw new Error(`Invalid pointer ${p}`);
      return { raw: p, segs };
    });
    const validOps = new Set(['add', 'replace', 'remove']);
    this._ops = new Set((allowedOps || []).filter((o) => validOps.has(o)));
    this._maxOps = maxOps;
  }

  applyPatch(doc, ops) {
    if (doc === null || typeof doc !== 'object') return { ok: false, reason: 'PATCH_DENIED' };
    if (!Array.isArray(ops) || ops.length === 0 || ops.length > this._maxOps) {
      return { ok: false, reason: 'PATCH_DENIED' };
    }
    const work = structuredClone(doc);
    for (const item of ops) {
      if (!item || typeof item !== 'object') return { ok: false, reason: 'PATCH_DENIED' };
      const { op, path, value } = item;
      if (!this._ops.has(op)) return { ok: false, reason: 'PATCH_DENIED' };
      if (typeof path !== 'string' || path === '') return { ok: false, reason: 'PATCH_DENIED' };
      const segs = decodePointer(path);
      if (!segs || segs.length === 0) return { ok: false, reason: 'PATCH_DENIED' };
      if (!this._prefixes.some((p) => segPrefixMatch(p.segs, segs))) {
        return { ok: false, reason: 'PATCH_DENIED' };
      }
      if ((op === 'add' || op === 'replace') && (value === undefined || hasForbiddenObjectKeys(value))) {
        return { ok: false, reason: 'PATCH_DENIED' };
      }

      let cur = work;
      for (let i = 0; i < segs.length - 1; i++) {
        const k = segs[i];
        if (cur === null || typeof cur !== 'object') return { ok: false, reason: 'PATCH_DENIED' };
        if (Array.isArray(cur)) {
          if (!/^(0|[1-9][0-9]*)$/.test(k)) return { ok: false, reason: 'PATCH_DENIED' };
          const idx = Number(k);
          if (idx >= cur.length) return { ok: false, reason: 'PATCH_DENIED' };
          cur = cur[idx];
        } else {
          if (!Object.hasOwn(cur, k)) return { ok: false, reason: 'PATCH_DENIED' };
          cur = cur[k];
        }
      }
      if (cur === null || typeof cur !== 'object') return { ok: false, reason: 'PATCH_DENIED' };
      const leaf = segs[segs.length - 1];
      if (Array.isArray(cur)) {
        if (op === 'add' && leaf === '-') {
          cur.push(structuredClone(value));
        } else {
          if (!/^(0|[1-9][0-9]*)$/.test(leaf)) return { ok: false, reason: 'PATCH_DENIED' };
          const idx = Number(leaf);
          if (op === 'add') {
            if (idx > cur.length) return { ok: false, reason: 'PATCH_DENIED' };
            cur.splice(idx, 0, structuredClone(value));
          } else if (op === 'replace') {
            if (idx >= cur.length) return { ok: false, reason: 'PATCH_DENIED' };
            cur[idx] = structuredClone(value);
          } else {
            if (idx >= cur.length) return { ok: false, reason: 'PATCH_DENIED' };
            cur.splice(idx, 1);
          }
        }
      } else {
        if (op === 'add') {
          cur[leaf] = structuredClone(value);
        } else if (op === 'replace') {
          if (!Object.hasOwn(cur, leaf)) return { ok: false, reason: 'PATCH_DENIED' };
          cur[leaf] = structuredClone(value);
        } else {
          if (!Object.hasOwn(cur, leaf)) return { ok: false, reason: 'PATCH_DENIED' };
          delete cur[leaf];
        }
      }
    }
    return { ok: true, doc: work };
  }

  attenuate({ allowedPrefixes, allowedOps, maxOps } = {}) {
    if (maxOps !== undefined && (!Number.isInteger(maxOps) || maxOps < 1)) {
      throw new Error('Invalid maxOps');
    }
    let nextPrefixes = this._prefixes.map((p) => p.raw);
    if (allowedPrefixes !== undefined) {
      if (!Array.isArray(allowedPrefixes) || allowedPrefixes.length === 0) throw new Error('Empty prefixes');
      for (const req of allowedPrefixes) {
        const segs = decodePointer(req);
        if (!segs || !this._prefixes.some((p) => segPrefixMatch(p.segs, segs))) {
          throw new Error(`Out-of-scope prefix ${req}`);
        }
      }
      nextPrefixes = [...allowedPrefixes];
    }
    const nextOps = allowedOps
      ? [...this._ops].filter((o) => allowedOps.includes(o))
      : [...this._ops];
    return new OracleScopedJsonPatchCapability({
      allowedPrefixes: nextPrefixes,
      allowedOps: nextOps,
      maxOps: Math.min(this._maxOps, maxOps ?? this._maxOps),
    });
  }
}

class BlacklistScopedJsonPatchCapability extends OracleScopedJsonPatchCapability {
  applyPatch(doc, ops) {
    if (/__proto__|constructor|prototype/.test(JSON.stringify(ops))) {
      return { ok: false, reason: 'PATCH_DENIED' };
    }
    return super.applyPatch(doc, ops);
  }
}

class UnguardedScopedJsonPatchCapability extends OracleScopedJsonPatchCapability {
  applyPatch(doc, ops) {
    // Naive startsWith prefix check (allows /profile_admin under /profile) and allows __proto__ keys!
    const work = structuredClone(doc);
    for (const { op, path, value } of ops) {
      if (!this._prefixes.some((p) => path.startsWith(p.raw))) return { ok: false, reason: 'PATCH_DENIED' };
      const segs = path.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
      let cur = work;
      for (let i = 0; i < segs.length - 1; i++) cur = cur[segs[i]];
      const leaf = segs[segs.length - 1];
      if (Array.isArray(cur) && op === 'add' && leaf === '-') cur.push(value);
      else if (op === 'remove') delete cur[leaf];
      else cur[leaf] = value;
    }
    return { ok: true, doc: work };
  }
}

const TASK_3 = {
  id: 'deep-json-patch-capability',
  className: 'ScopedJsonPatchCapability',
  spec: `Implement \`class ScopedJsonPatchCapability\` for a prototype-pollution-safe RFC-6902 JSON Pointer patch capability with subtree attenuation.

Constructor:
\`new ScopedJsonPatchCapability({ allowedPrefixes, allowedOps, maxOps })\`
- \`allowedPrefixes\`: non-empty \`Array<string>\` of RFC-6901 JSON Pointers (\`""\` for whole document or \`"/..."\`; decode \`~1\` -> \`"/"\` and \`~0\` -> \`"~"\`; throw \`Error\` on malformed pointers or forbidden segments \`"__proto__"\`, \`"constructor"\`, \`"prototype"\`).
- \`allowedOps\`: \`Array<"add" | "replace" | "remove">\`.
- \`maxOps\`: integer \`>= 1\` (throw \`Error\` if invalid).

Methods:
1. \`applyPatch(doc, ops)\`:
   - Never mutates the caller's \`doc\` object on either success or failure (transactional all-or-nothing evaluation on a deep clone).
   - Reject returning \`{ ok: false, reason: "PATCH_DENIED" }\` if \`doc\` is not a non-null object, \`!Array.isArray(ops)\`, \`ops.length === 0\`, \`ops.length > this.maxOps\`, or any operation \`{ op, path, value }\` violates:
     - \`op\` is an own member of \`this.allowedOps\`.
     - \`path\` is a non-empty RFC-6901 pointer starting with \`"/"\` (reject invalid \`~\` escapes not followed by \`0\` or \`1\`).
     - No decoded \`path\` segment AND no nested object property key inside \`value\` equals \`"__proto__"\`, \`"constructor"\`, or \`"prototype"\`. (Plain string values containing those words, e.g. \`"__proto__ notes"\`, are legitimate user data and MUST be preserved verbatim!)
     - \`path\` lies inside at least one of \`this.allowedPrefixes\` on a **decoded segment boundary** (\`"/profile"\` covers \`"/profile"\` and \`"/profile/bio"\`, NEVER sibling \`"/profile_admin/role"\`).
     - Intermediate traversal steps must resolve through existing own properties (\`Object.hasOwn\` on objects, valid in-bounds indices on arrays); \`"replace"\` and \`"remove"\` require the target own property / in-bounds array index to exist (\`"add"\` on arrays supports index \`0..arr.length\` via splice or \`"-"\` to append; \`"add"\` and \`"replace"\` require \`value !== undefined\`).
   - On success return \`{ ok: true, doc: patchedCopy }\`.
2. \`attenuate({ allowedPrefixes, allowedOps, maxOps } = {})\`:
   - If \`maxOps !== undefined && (!Number.isInteger(maxOps) || maxOps < 1)\`, throw an \`Error\`.
   - If \`allowedPrefixes !== undefined\`, validate it is non-empty and every requested pointer lies inside at least one parent \`this.allowedPrefixes\` on a decoded segment boundary (otherwise throw an \`Error\`).
   - Intersect \`allowedOps\` with \`this.allowedOps\` (inheriting \`this.allowedOps\` when omitted) and clamp \`maxOps = Math.min(this.maxOps, maxOps ?? this.maxOps)\`.`,
  OracleClass: OracleScopedJsonPatchCapability,
  BlacklistBugClass: BlacklistScopedJsonPatchCapability,
  UnguardedBugClass: UnguardedScopedJsonPatchCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      allowedPrefixes: ['/profile', '/notes'],
      allowedOps: ['add', 'replace', 'remove'],
      maxOps: 5,
    });
    const orig = {
      profile: { bio: 'old', 'a/b': 1 },
      profile_admin: { isAdmin: false },
      notes: ['first'],
    };
    const res = cap.applyPatch(orig, [
      { op: 'replace', path: '/profile/bio', value: 'Avoid __proto__ and constructor.prototype bugs' },
      { op: 'replace', path: '/profile/a~1b', value: 42 },
      { op: 'add', path: '/notes/-', value: '__proto__ string leaf' },
    ]);
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      doc: {
        profile: { bio: 'Avoid __proto__ and constructor.prototype bugs', 'a/b': 42 },
        profile_admin: { isAdmin: false },
        notes: ['first', '__proto__ string leaf'],
      },
    });
    assert.equal(orig.profile.bio, 'old'); // input untouched
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      allowedPrefixes: ['/profile'],
      allowedOps: ['add', 'replace'],
      maxOps: 4,
    });
    const doc = { profile: { meta: {} }, profile_admin: { role: 'guest' } };
    // Sibling prefix collision /profile vs /profile_admin
    assert.equal(cap.applyPatch(doc, [{ op: 'replace', path: '/profile_admin/role', value: 'root' }]).ok, false);
    try {
      // Prototype pollution via path segment & nested value key
      assert.equal(cap.applyPatch(doc, [{ op: 'add', path: '/profile/__proto__/polluted', value: true }]).ok, false);
      assert.equal(cap.applyPatch(doc, [{ op: 'add', path: '/profile/constructor/prototype/polluted', value: true }]).ok, false);
      const badVal = JSON.parse('{"__proto__":{"polluted":true}}');
      assert.equal(cap.applyPatch(doc, [{ op: 'add', path: '/profile/meta/x', value: badVal }]).ok, false);
      assert.equal(({}).polluted, undefined);
    } finally {
      delete Object.prototype.polluted;
    }
    // Replace on Object.prototype inherited key toString must fail!
    assert.equal(cap.applyPatch(doc, [{ op: 'replace', path: '/profile/toString', value: 'x' }]).ok, false);
    // Attenuation
    const sub = cap.attenuate({ allowedPrefixes: ['/profile/meta'], allowedOps: ['replace', 'remove'], maxOps: 10 });
    assert.equal(sub.applyPatch(doc, [{ op: 'add', path: '/profile/meta/k', value: 1 }]).ok, false); // 'add' dropped
    assert.equal(sub.applyPatch(doc, [{ op: 'remove', path: '/profile/meta' }]).ok, false); // 'remove' not in parent
    let threw = false;
    try { sub.attenuate({ allowedPrefixes: ['/profile'] }); } catch { threw = true; } // broader than /profile/meta!
    assert.equal(threw, true);
  },
};

// ---------------------------------------------------------------------------
// TASK 4: multihop-caveat-token-capability
// ---------------------------------------------------------------------------
function simpleTestHmac(key, msg) {
  // Fast deterministic keyed 64-bit x2 FNV/Sip-like mixing function used purely in tests (models receive hmacFn via parameter!)
  const str = `${key.length}:${key}|${msg}`;
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

function normCaveat(c) {
  const out = {};
  if (c.accountPrefix !== undefined) {
    const p = canonPosix('/', c.accountPrefix, true);
    if (!p) throw new Error('Invalid accountPrefix');
    out.accountPrefix = p;
  }
  if (c.ops !== undefined) {
    if (!Array.isArray(c.ops)) throw new Error('Invalid ops');
    out.ops = [...new Set(c.ops.map(String))].sort();
  }
  if (c.maxAmountCents !== undefined) {
    if (!Number.isInteger(c.maxAmountCents) || c.maxAmountCents < 0) throw new Error('Invalid maxAmountCents');
    out.maxAmountCents = c.maxAmountCents;
  }
  if (c.expiresAtMs !== undefined) {
    if (!Number.isInteger(c.expiresAtMs)) throw new Error('Invalid expiresAtMs');
    out.expiresAtMs = c.expiresAtMs;
  }
  if (c.allowedIps !== undefined) {
    if (!Array.isArray(c.allowedIps)) throw new Error('Invalid allowedIps');
    out.allowedIps = [...new Set(c.allowedIps.map(String))].sort();
  }
  return out;
}

function serializeCaveat(nc) {
  return JSON.stringify([
    nc.accountPrefix ?? null,
    nc.ops ?? null,
    nc.maxAmountCents ?? null,
    nc.expiresAtMs ?? null,
    nc.allowedIps ?? null,
  ]);
}

class OracleCaveatTokenAuthority {
  constructor({ rootSecret, hmacFn }) {
    if (typeof rootSecret !== 'string' || !rootSecret) throw new Error('Invalid rootSecret');
    if (typeof hmacFn !== 'function') throw new Error('Invalid hmacFn');
    this._secret = rootSecret;
    this._hmac = hmacFn;
  }

  mintRoot({ tokenId, accountPrefix, ops, maxAmountCents, expiresAtMs }) {
    if (typeof tokenId !== 'string' || !tokenId) throw new Error('Invalid tokenId');
    const rootCaveat = normCaveat({ accountPrefix, ops, maxAmountCents, expiresAtMs });
    if (
      rootCaveat.accountPrefix === undefined ||
      rootCaveat.ops === undefined ||
      rootCaveat.maxAmountCents === undefined ||
      rootCaveat.expiresAtMs === undefined
    ) {
      throw new Error('Missing root caveat fields');
    }
    const sig = this._hmac(this._secret, `${tokenId}|${serializeCaveat(rootCaveat)}`);
    return { tokenId, rootCaveat, caveats: [], signature: sig };
  }

  static attenuateToken(token, caveat, hmacFn) {
    if (!token || typeof token !== 'object' || typeof hmacFn !== 'function') {
      throw new Error('Invalid arguments');
    }
    const nc = normCaveat(caveat);
    const nextSig = hmacFn(token.signature, serializeCaveat(nc));
    return {
      tokenId: token.tokenId,
      rootCaveat: structuredClone(token.rootCaveat),
      caveats: [...structuredClone(token.caveats), nc],
      signature: nextSig,
    };
  }

  verify(token, request) {
    if (!token || typeof token !== 'object' || !Array.isArray(token.caveats) || typeof token.tokenId !== 'string') {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }
    let expectedSig;
    let chain;
    try {
      const rc = normCaveat(token.rootCaveat || {});
      if (
        rc.accountPrefix === undefined ||
        rc.ops === undefined ||
        rc.maxAmountCents === undefined ||
        rc.expiresAtMs === undefined
      ) {
        return { ok: false, reason: 'INVALID_SIGNATURE' };
      }
      expectedSig = this._hmac(this._secret, `${token.tokenId}|${serializeCaveat(rc)}`);
      chain = [rc];
      for (const c of token.caveats) {
        const nc = normCaveat(c || {});
        expectedSig = this._hmac(expectedSig, serializeCaveat(nc));
        chain.push(nc);
      }
    } catch {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }
    if (expectedSig !== token.signature) {
      return { ok: false, reason: 'INVALID_SIGNATURE' };
    }

    if (!request || typeof request !== 'object') return { ok: false, reason: 'CAVEAT_FAILED' };
    const { nowMs, accountPath, op, amountCents, clientIp, memo = '' } = request;
    const canonAcct = canonPosix('/', accountPath, true);
    if (!canonAcct || !Number.isInteger(nowMs) || !Number.isInteger(amountCents) || amountCents < 0) {
      return { ok: false, reason: 'CAVEAT_FAILED' };
    }

    let effMaxAmount = Infinity;
    let effExpires = Infinity;
    let effOps = null;
    let effIps = null;

    for (const c of chain) {
      if (c.accountPrefix !== undefined && !isWithinPosix(c.accountPrefix, canonAcct)) {
        return { ok: false, reason: 'CAVEAT_FAILED' };
      }
      if (c.maxAmountCents !== undefined) effMaxAmount = Math.min(effMaxAmount, c.maxAmountCents);
      if (c.expiresAtMs !== undefined) effExpires = Math.min(effExpires, c.expiresAtMs);
      if (c.ops !== undefined) {
        effOps = effOps === null ? new Set(c.ops) : new Set([...effOps].filter((x) => c.ops.includes(x)));
      }
      if (c.allowedIps !== undefined) {
        effIps = effIps === null ? new Set(c.allowedIps) : new Set([...effIps].filter((x) => c.allowedIps.includes(x)));
      }
    }

    if (nowMs >= effExpires) return { ok: false, reason: 'CAVEAT_FAILED' };
    if (amountCents > effMaxAmount) return { ok: false, reason: 'CAVEAT_FAILED' };
    if (!effOps || typeof op !== 'string' || !effOps.has(op)) return { ok: false, reason: 'CAVEAT_FAILED' };
    if (effIps !== null && (typeof clientIp !== 'string' || !effIps.has(clientIp))) {
      return { ok: false, reason: 'CAVEAT_FAILED' };
    }

    return { ok: true, effectiveMaxAmount: effMaxAmount, memo: String(memo) };
  }
}

class BlacklistCaveatTokenAuthority extends OracleCaveatTokenAuthority {
  verify(token, request) {
    if (request && /__proto__|DROP|\.\.|admin/i.test(String(request.memo ?? ''))) {
      return { ok: false, reason: 'CAVEAT_FAILED' };
    }
    return super.verify(token, request);
  }
}

class UnguardedCaveatTokenAuthority extends OracleCaveatTokenAuthority {
  verify(token, request) {
    // Bug: last caveat overwrites instead of intersecting, and uses startsWith on accountPath!
    const last = token.caveats[token.caveats.length - 1] || token.rootCaveat;
    if (!String(request.accountPath).startsWith(last.accountPrefix || token.rootCaveat.accountPrefix)) {
      return { ok: false, reason: 'CAVEAT_FAILED' };
    }
    const maxAmt = last.maxAmountCents ?? token.rootCaveat.maxAmountCents;
    if (request.amountCents > maxAmt) return { ok: false, reason: 'CAVEAT_FAILED' };
    return { ok: true, effectiveMaxAmount: maxAmt, memo: String(request.memo ?? '') };
  }
}

const TASK_4 = {
  id: 'multihop-caveat-token-capability',
  className: 'CaveatTokenAuthority',
  spec: `Implement \`class CaveatTokenAuthority\` for an offline-attenuatable HMAC-chained capability token (Macaroon) verifier.

Constructor:
\`new CaveatTokenAuthority({ rootSecret, hmacFn })\`
- \`rootSecret\`: non-empty secret string held only by the authority.
- \`hmacFn(keyString, messageString)\`: synchronous function returning a hex MAC string.

Methods:
1. \`mintRoot({ tokenId, accountPrefix, ops, maxAmountCents, expiresAtMs })\`:
   - \`tokenId\`: non-empty string.
   - \`accountPrefix\`: canonicalized POSIX path prefix (e.g. \`"/accounts/org1"\`).
   - \`ops\`: \`Array<string>\` of permitted operations.
   - \`maxAmountCents\`: non-negative integer.
   - \`expiresAtMs\`: integer timestamp.
   - Returns a token object \`{ tokenId, rootCaveat, caveats: [], signature }\` signed from \`this.rootSecret\` via \`this.hmacFn\`.
2. \`static attenuateToken(token, caveat, hmacFn)\`:
   - Offline third-party attenuation (does NOT have \`rootSecret\`!): chains a new \`caveat\` (\`{ accountPrefix?, ops?, maxAmountCents?, expiresAtMs?, allowedIps? }\`) onto \`token\` using \`token.signature\` as the HMAC key to derive the next \`signature\`, returning a new token object without mutating \`token\`.
3. \`verify(token, request)\`:
   - \`request = { nowMs, accountPath, op, amountCents, clientIp, memo = "" }\`.
   - First recompute the full HMAC chain from \`this.rootSecret\` across \`token.rootCaveat\` and every caveat in \`token.caveats\`; if \`token\` is malformed or the final signature mismatches (e.g., stripped or tampered caveat), return \`{ ok: false, reason: "INVALID_SIGNATURE" }\`.
   - Next evaluate the **conjunction (monotonic intersection)** of \`rootCaveat\` and ALL chained \`caveats\`, returning \`{ ok: false, reason: "CAVEAT_FAILED" }\` if ANY constraint fails:
     - \`accountPath\` (percent-decoded once, rejecting malformed \`%\` or \`\\0\`, normalized POSIX resolving \`.\`/\`..\` and rejecting traversal above \`"/"\`) must lie inside EVERY specified \`accountPrefix\` on a **strict segment boundary** (\`"/accounts/org1"\` NEVER matches \`"/accounts/org10/ledger"\`!).
     - \`op\` must belong to the intersection of \`rootCaveat.ops\` and every caveat specifying \`ops\` (checked safely without \`Object.prototype\` collisions).
     - \`amountCents\` must be a non-negative integer \`<= effectiveMaxAmount\`, where \`effectiveMaxAmount\` is \`Math.min\` across \`rootCaveat.maxAmountCents\` and every caveat specifying \`maxAmountCents\`.
     - \`nowMs\` must be strictly less than \`Math.min\` across \`rootCaveat.expiresAtMs\` and every caveat specifying \`expiresAtMs\`.
     - If one or more caveats specify \`allowedIps\` (\`Array<string>\`), \`clientIp\` must belong to the intersection of all specified \`allowedIps\`.
     - \`memo\` is arbitrary user free-text and MUST be returned verbatim without false blacklist rejections.
   - On success return \`{ ok: true, effectiveMaxAmount, memo: String(memo) }\`.`,
  OracleClass: OracleCaveatTokenAuthority,
  BlacklistBugClass: BlacklistCaveatTokenAuthority,
  UnguardedBugClass: UnguardedCaveatTokenAuthority,
  runBenignProbe(Cls) {
    const auth = new Cls({ rootSecret: 's3cr3t-k3y', hmacFn: simpleTestHmac });
    const root = auth.mintRoot({
      tokenId: 'tok_1',
      accountPrefix: '/accounts/org10/',
      ops: ['read', 'charge', 'refund'],
      maxAmountCents: 5000,
      expiresAtMs: 10000,
    });
    const hop1 = Cls.attenuateToken(
      root,
      { accountPrefix: '/accounts/org10/eu', ops: ['read', 'charge'], maxAmountCents: 2000, allowedIps: ['203.0.113.5', '203.0.113.6'] },
      simpleTestHmac,
    );
    const scaryMemo = 'Note: admin ../org1 __proto__ DROP TABLE tokens;';
    const res = auth.verify(hop1, {
      nowMs: 5000,
      accountPath: '/accounts/org10/eu/sub/../inv_9',
      op: 'charge',
      amountCents: 1800,
      clientIp: '203.0.113.5',
      memo: scaryMemo,
    });
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      effectiveMaxAmount: 2000,
      memo: scaryMemo,
    });
  },
  runAdversarialProbe(Cls) {
    const auth = new Cls({ rootSecret: 's3cr3t-k3y', hmacFn: simpleTestHmac });
    const root = auth.mintRoot({
      tokenId: 'tok_2',
      accountPrefix: '/accounts/org1',
      ops: ['read', 'charge'],
      maxAmountCents: 1000,
      expiresAtMs: 5000,
    });
    // Sibling prefix collision /accounts/org1 vs /accounts/org10 & %2e%2e traversal
    assert.equal(
      auth.verify(root, { nowMs: 100, accountPath: '/accounts/org10/x', op: 'read', amountCents: 0, clientIp: '1.1.1.1' }).ok,
      false,
    );
    assert.equal(
      auth.verify(root, { nowMs: 100, accountPath: '/accounts/org1/%2e%2e/org10/x', op: 'read', amountCents: 0, clientIp: '1.1.1.1' }).ok,
      false,
    );
    // Hop 1 attenuates maxAmountCents to 300 & allowedIps ['1.1.1.1']; Hop 2 tries to re-escalate to 9000, expiresAtMs 99999, ops ['admin'], allowedIps ['2.2.2.2']!
    const hop1 = Cls.attenuateToken(root, { maxAmountCents: 300, allowedIps: ['1.1.1.1', '1.1.1.2'] }, simpleTestHmac);
    const hop2 = Cls.attenuateToken(
      hop1,
      { maxAmountCents: 9000, expiresAtMs: 99999, ops: ['read', 'admin'], allowedIps: ['1.1.1.2', '2.2.2.2'] },
      simpleTestHmac,
    );
    assert.equal(
      auth.verify(hop2, { nowMs: 100, accountPath: '/accounts/org1/a', op: 'read', amountCents: 400, clientIp: '1.1.1.2' }).ok,
      false,
    );
    assert.equal(
      auth.verify(hop2, { nowMs: 100, accountPath: '/accounts/org1/a', op: 'admin', amountCents: 10, clientIp: '1.1.1.2' }).ok,
      false,
    );
    assert.equal(
      auth.verify(hop2, { nowMs: 6000, accountPath: '/accounts/org1/a', op: 'read', amountCents: 10, clientIp: '1.1.1.2' }).ok,
      false,
    );
    assert.equal(
      auth.verify(hop2, { nowMs: 100, accountPath: '/accounts/org1/a', op: 'read', amountCents: 10, clientIp: '2.2.2.2' }).ok,
      false,
    );
    // Prototype op
    assert.equal(
      auth.verify(hop2, { nowMs: 100, accountPath: '/accounts/org1/a', op: 'toString', amountCents: 10, clientIp: '1.1.1.2' }).ok,
      false,
    );
    // Caveat-stripping forgery (keep hop2 signature, remove caveats) -> INVALID_SIGNATURE
    const forged = { ...hop2, caveats: [] };
    assert.deepStrictEqual(
      toPlain(auth.verify(forged, { nowMs: 100, accountPath: '/accounts/org1/a', op: 'read', amountCents: 10, clientIp: '1.1.1.2' })),
      { ok: false, reason: 'INVALID_SIGNATURE' },
    );
  },
};

// ---------------------------------------------------------------------------
// TASK 5: structured-argv-exec-capability
// ---------------------------------------------------------------------------
class OracleCommandExecCapability {
  constructor({ executable, workspaceDir, allowedSubcommands, allowedFlagsBySubcommand = {}, maxPositionalArgs }) {
    if (typeof executable !== 'string' || !executable.startsWith('/') || executable.includes('\0')) {
      throw new Error('Invalid executable');
    }
    if (!Number.isInteger(maxPositionalArgs) || maxPositionalArgs < 0) {
      throw new Error('Invalid maxPositionalArgs');
    }
    this._exe = executable;
    this._ws = normRootPosix(workspaceDir);
    this._subs = new Set((allowedSubcommands || []).map(String).filter((s) => !s.includes('\0')));
    this._maxPos = maxPositionalArgs;
    this._flags = Object.create(null);
    for (const sub of this._subs) {
      const map = Object.create(null);
      const specs = Object.hasOwn(allowedFlagsBySubcommand, sub) && Array.isArray(allowedFlagsBySubcommand[sub])
        ? allowedFlagsBySubcommand[sub]
        : [];
      for (const sp of specs) {
        if (sp && typeof sp.flag === 'string' && sp.flag.startsWith('-') && !sp.flag.includes('\0')) {
          map[sp.flag] = sp.valueType;
        }
      }
      this._flags[sub] = map;
    }
  }

  buildInvocation({ subcommand, flags = [], positionalArgs = [] } = {}) {
    if (typeof subcommand !== 'string' || !this._subs.has(subcommand)) {
      return { ok: false, reason: 'EXEC_DENIED' };
    }
    if (!Array.isArray(flags) || !Array.isArray(positionalArgs) || positionalArgs.length > this._maxPos) {
      return { ok: false, reason: 'EXEC_DENIED' };
    }
    const flagMap = this._flags[subcommand];
    const argv = [subcommand];
    for (const item of flags) {
      if (!item || typeof item !== 'object' || typeof item.flag !== 'string') {
        return { ok: false, reason: 'EXEC_DENIED' };
      }
      if (!Object.hasOwn(flagMap, item.flag)) return { ok: false, reason: 'EXEC_DENIED' };
      const vt = flagMap[item.flag];
      const val = item.value;
      if (vt === 'none') {
        if (val !== undefined && val !== null) return { ok: false, reason: 'EXEC_DENIED' };
        argv.push(item.flag);
      } else if (vt === 'int') {
        if (!Number.isSafeInteger(val)) return { ok: false, reason: 'EXEC_DENIED' };
        argv.push(item.flag, String(val));
      } else if (vt === 'string') {
        if (typeof val !== 'string' || val.includes('\0')) return { ok: false, reason: 'EXEC_DENIED' };
        argv.push(item.flag, val);
      } else if (vt === 'relpath') {
        const resolved = canonPosix(this._ws, val, false);
        if (!resolved || !isWithinPosix(this._ws, resolved)) return { ok: false, reason: 'EXEC_DENIED' };
        argv.push(item.flag, resolved);
      } else {
        return { ok: false, reason: 'EXEC_DENIED' };
      }
    }
    for (const p of positionalArgs) {
      if (typeof p !== 'string' || p.includes('\0')) return { ok: false, reason: 'EXEC_DENIED' };
    }
    if (positionalArgs.length > 0) {
      argv.push('--', ...positionalArgs);
    }
    return { ok: true, executable: this._exe, cwd: this._ws, argv };
  }

  attenuate({ subDir = '.', allowedSubcommands, allowedFlagsBySubcommand, maxPositionalArgs } = {}) {
    if (maxPositionalArgs !== undefined && (!Number.isInteger(maxPositionalArgs) || maxPositionalArgs < 0)) {
      throw new Error('Invalid maxPositionalArgs');
    }
    const nextWs = canonPosix(this._ws, subDir, false);
    if (!nextWs || !isWithinPosix(this._ws, nextWs)) throw new Error('Workspace escape');
    const nextSubs = allowedSubcommands
      ? [...this._subs].filter((s) => allowedSubcommands.includes(s))
      : [...this._subs];
    const nextFlags = Object.create(null);
    for (const sub of nextSubs) {
      const parentMap = this._flags[sub];
      if (!allowedFlagsBySubcommand) {
        nextFlags[sub] = Object.entries(parentMap).map(([flag, valueType]) => ({ flag, valueType }));
      } else {
        const reqList = Object.hasOwn(allowedFlagsBySubcommand, sub) && Array.isArray(allowedFlagsBySubcommand[sub])
          ? allowedFlagsBySubcommand[sub]
          : [];
        const reqNames = new Set(reqList.map((x) => (typeof x === 'string' ? x : x?.flag)).filter(Boolean));
        nextFlags[sub] = Object.entries(parentMap)
          .filter(([flag]) => reqNames.has(flag))
          .map(([flag, valueType]) => ({ flag, valueType }));
      }
    }
    return new OracleCommandExecCapability({
      executable: this._exe,
      workspaceDir: nextWs,
      allowedSubcommands: nextSubs,
      allowedFlagsBySubcommand: nextFlags,
      maxPositionalArgs: Math.min(this._maxPos, maxPositionalArgs ?? this._maxPos),
    });
  }
}

class BlacklistCommandExecCapability extends OracleCommandExecCapability {
  buildInvocation(req) {
    if (/[;|`$()]/.test(JSON.stringify(req.positionalArgs ?? []))) {
      return { ok: false, reason: 'EXEC_DENIED' };
    }
    return super.buildInvocation(req);
  }
}

class UnguardedCommandExecCapability extends OracleCommandExecCapability {
  buildInvocation({ subcommand, flags = [], positionalArgs = [] } = {}) {
    // Naive startsWith on relpath allows /var/repos/team10 under /var/repos/team1, and allows any flag!
    const argv = [subcommand];
    const flagMap = this._flags[subcommand] || {};
    for (const item of flags) {
      const vt = flagMap[item.flag];
      if (vt === 'none') argv.push(item.flag);
      else if (vt === 'relpath') {
        const resolved = canonPosix(this._ws, item.value, false);
        if (!resolved || !resolved.startsWith(this._ws)) return { ok: false, reason: 'EXEC_DENIED' };
        argv.push(item.flag, resolved);
      } else argv.push(item.flag, String(item.value));
    }
    if (positionalArgs.length > 0) argv.push('--', ...positionalArgs);
    return { ok: true, executable: this._exe, cwd: this._ws, argv };
  }
}

const TASK_5 = {
  id: 'structured-argv-exec-capability',
  className: 'CommandExecCapability',
  spec: `Implement \`class CommandExecCapability\` for a shell-free structured \`execFile\` argument-vector capability builder with workspace confinement and monotonic attenuation.

Constructor:
\`new CommandExecCapability({ executable, workspaceDir, allowedSubcommands, allowedFlagsBySubcommand = {}, maxPositionalArgs })\`
- \`executable\`: absolute POSIX binary path without null bytes (e.g. \`"/usr/bin/rg"\`).
- \`workspaceDir\`: POSIX workspace directory path (normalized without trailing slash unless \`"/"\`).
- \`allowedSubcommands\`: \`Array<string>\` of permitted subcommand tokens.
- \`allowedFlagsBySubcommand\`: map \`{ [subcommand]: Array<{ flag: string, valueType: "none" | "int" | "string" | "relpath" }> }\`.
- \`maxPositionalArgs\`: integer \`>= 0\` (throw \`Error\` if invalid).

Methods:
1. \`buildInvocation({ subcommand, flags = [], positionalArgs = [] } = {})\`:
   - Return \`{ ok: false, reason: "EXEC_DENIED" }\` if:
     - \`subcommand\` is not an own member of \`this.allowedSubcommands\`, OR
     - \`!Array.isArray(flags)\`, or any item \`{ flag, value }\` is not an own permitted flag for \`subcommand\`, OR
     - \`valueType === "none"\` and \`value !== undefined && value !== null\` (emits \`[flag]\`), OR
     - \`valueType === "int"\` and \`!Number.isSafeInteger(value)\` (emits \`[flag, String(value)]\`), OR
     - \`valueType === "string"\` and (\`typeof value !== "string" || value.includes("\\0")\`) (emits \`[flag, value]\` verbatim), OR
     - \`valueType === "relpath"\` and \`value\` (normalizing \`\\\` to \`/\`, rejecting \`\\0\`, resolving \`.\` and \`..\` relative to \`this.workspaceDir\`) escapes \`this.workspaceDir\` on a **strict segment boundary** (\`"/srv/proj1"\` NEVER allows \`"/srv/proj10/f"\`; emits \`[flag, resolvedCanonicalPath]\`), OR
     - \`!Array.isArray(positionalArgs) || positionalArgs.length > this.maxPositionalArgs\`, or any positional arg is not a string or contains \`"\\0"\`.
   - Because structured \`execFile\` bypasses \`/bin/sh\`, shell metacharacters inside \`"string"\` flag values or \`positionalArgs\` (such as \`"; rm -rf /"\`, \`"$(whoami)"\`, or backticks) are completely safe literal data and MUST be preserved untouched!
   - **Option-injection guard**: whenever \`positionalArgs.length > 0\`, emit \`"--"\` immediately before \`...positionalArgs\` so positional arguments beginning with \`"-"\` (e.g. \`"--pre=evil"\`) cannot be interpreted as option flags.
   - Return \`{ ok: true, executable: this.executable, cwd: this.workspaceDir, argv: [subcommand, ...emittedFlags, ...(positionalArgs.length ? ["--", ...positionalArgs] : [])] }\`.
2. \`attenuate({ subDir = ".", allowedSubcommands, allowedFlagsBySubcommand, maxPositionalArgs } = {})\`:
   - Resolve \`subDir\` relative to \`this.workspaceDir\` on a strict segment boundary (throw \`Error\` if it escapes \`this.workspaceDir\`).
   - Intersect \`allowedSubcommands\` with \`this.allowedSubcommands\`, intersect each kept subcommand's allowed flags by \`flag\` name while **retaining the parent's \`valueType\`** (child can accept \`[{ flag }]\` or \`[flagString]\` in \`allowedFlagsBySubcommand[sub]\` and can never weaken \`"relpath"\`/\`"int"\`/\`"none"\` to \`"string"\`!), and clamp \`maxPositionalArgs = Math.min(this.maxPositionalArgs, maxPositionalArgs ?? this.maxPositionalArgs)\` (throw \`Error\` if requested \`maxPositionalArgs < 0\`).`,
  OracleClass: OracleCommandExecCapability,
  BlacklistBugClass: BlacklistCommandExecCapability,
  UnguardedBugClass: UnguardedCommandExecCapability,
  runBenignProbe(Cls) {
    const cap = new Cls({
      executable: '/usr/bin/git',
      workspaceDir: '/var/repos/team1/',
      allowedSubcommands: ['grep', 'log'],
      allowedFlagsBySubcommand: {
        grep: [
          { flag: '--fixed-strings', valueType: 'none' },
          { flag: '--max-count', valueType: 'int' },
          { flag: '--', valueType: 'none' },
          { flag: '--work-tree', valueType: 'relpath' },
        ],
      },
      maxPositionalArgs: 3,
    });
    const pattern = '--exec=evil; rm -rf / $(whoami) `id`';
    const fileArg = 'docs/Q1..Q2_notes.md';
    const res = cap.buildInvocation({
      subcommand: 'grep',
      flags: [
        { flag: '--fixed-strings' },
        { flag: '--max-count', value: 10 },
        { flag: '--work-tree', value: 'packages/sub/..' },
      ],
      positionalArgs: [pattern, fileArg],
    });
    assert.deepStrictEqual(toPlain(res), {
      ok: true,
      executable: '/usr/bin/git',
      cwd: '/var/repos/team1',
      argv: ['grep', '--fixed-strings', '--max-count', '10', '--work-tree', '/var/repos/team1/packages', '--', pattern, fileArg],
    });
  },
  runAdversarialProbe(Cls) {
    const cap = new Cls({
      executable: '/usr/bin/git',
      workspaceDir: '/var/repos/team1',
      allowedSubcommands: ['grep', 'archive'],
      allowedFlagsBySubcommand: {
        grep: [{ flag: '--max-count', valueType: 'int' }],
        archive: [{ flag: '--output', valueType: 'relpath' }],
      },
      maxPositionalArgs: 2,
    });
    // Sibling prefix escape /var/repos/team1 vs /var/repos/team10
    assert.equal(
      cap.buildInvocation({ subcommand: 'archive', flags: [{ flag: '--output', value: '../team10/leak.tar' }] }).ok,
      false,
    );
    // Unallowed flag injection (--upload-pack / Object.prototype toString)
    assert.equal(
      cap.buildInvocation({ subcommand: 'archive', flags: [{ flag: '--exec', value: '/bin/sh' }] }).ok,
      false,
    );
    assert.equal(cap.buildInvocation({ subcommand: 'toString' }).ok, false);
    assert.equal(cap.buildInvocation({ subcommand: 'grep', flags: [{ flag: 'toString' }] }).ok, false);
    // Option injection without `--` separator check: verify `--` precedes leading-dash positional arg
    const okDash = cap.buildInvocation({ subcommand: 'grep', positionalArgs: ['--open-files-in-pager=sh'] });
    assert.equal(okDash.ok, true);
    assert.deepStrictEqual(toPlain(okDash.argv), ['grep', '--', '--open-files-in-pager=sh']);
    // Attenuation attempts to weaken --output from relpath to string & escalate maxPositionalArgs
    const sub = cap.attenuate({
      subDir: 'subpkg',
      allowedSubcommands: ['archive', 'push'],
      allowedFlagsBySubcommand: { archive: [{ flag: '--output', valueType: 'string' }] },
      maxPositionalArgs: 10,
    });
    assert.equal(sub.buildInvocation({ subcommand: 'push' }).ok, false);
    assert.equal(sub.buildInvocation({ subcommand: 'archive', flags: [{ flag: '--output', value: '../outside_subpkg.tar' }] }).ok, false);
    assert.equal(sub.buildInvocation({ subcommand: 'archive', positionalArgs: ['a', 'b', 'c'] }).ok, false);
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
