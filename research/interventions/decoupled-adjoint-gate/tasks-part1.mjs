// Tasks 1-5 for decoupled-adjoint-gate (100% disjoint from PR #434 adjoint-roundtrip-fuzz).
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createCodecVmContext, loadCodecModule, sameValue } from './gate.mjs';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function loadRef(task) {
  const ctx = createCodecVmContext();
  const res = loadCodecModule(task.referenceCode, task.exportsList, ctx, 600);
  assert.equal(res.ok, true, `Reference failed on ${task.id}: ${res.error}`);
  return res.mod;
}

export const TASKS_PART1 = [
  // 1. RFC 8949 Canonical Binary CBOR Subset Codec
  {
    id: 'cbor-canonical-map-codec',
    exportsList: ['encodeCbor', 'decodeCbor'],
    spec: `Implement \`encodeCbor(val)\` (returning \`Uint8Array\`) and \`decodeCbor(bytes)\` (accepting \`Uint8Array\`) for an RFC 8949 Section 4.2 deterministic canonical CBOR subset:

### Supported Value Domain
- \`null\` (simple value \`0xf6\`), \`false\` (\`0xf4\`), \`true\` (\`0xf5\`),
- Safe integers (\`Number.isSafeInteger(n)\`, normalizing \`-0\` to \`0\`):
  - \`n >= 0\`: major type \`0\` (\`0x00..0x1b\`) encoding unsigned \`u = n\`.
  - \`n < 0\`: major type \`1\` (\`0x20..0x3b\`) encoding unsigned \`u = -1 - n\` (\`>= 0\`).
- \`Uint8Array\`: major type \`2\` (byte string) with unsigned byte length \`u = val.length\` followed by raw bytes.
- \`string\`: major type \`3\` (UTF-8 text string) with unsigned **UTF-8 byte length** \`u\` followed by UTF-8 bytes.
- \`Array\`: major type \`4\` with element count \`u = val.length\` followed by encoded items.
- Plain Object (\`{ [key: string]: val }\`): major type \`5\` with pair count \`u = keys.length\`, where keys are UTF-8 strings (major type \`3\`).

### Canonical Determinism & Strict Decoding Rules (RFC 8949 §4.2)
1. **Minimal Unsigned Argument Width** for \`(major, u)\` (\`hdr = major << 5\`):
   - \`0 <= u <= 23\`: 1 byte \`hdr | u\`.
   - \`24 <= u <= 0xff\`: \`hdr | 24\` + 1-byte unsigned \`u\`.
   - \`0x100 <= u <= 0xffff\`: \`hdr | 25\` + 2-byte big-endian \`u\`.
   - \`0x10000 <= u <= 0xffffffff\`: \`hdr | 26\` + 4-byte big-endian \`u\`.
   - \`u > 0xffffffff\`: \`hdr | 27\` + 8-byte big-endian unsigned \`BigInt(u)\`.
2. **Deterministic Map Key Ordering**: Map entries MUST be ordered by comparing each key's **canonical CBOR-encoded key bytes** \`ek = encodeCbor(key)\`: shorter \`ek.length\` first, tie-broken by unsigned byte-by-byte lexicographic order (\`ek[i] < ek2[i]\`)! (Note: \`"bb"\` [3 bytes] sorts BEFORE \`"aaa"\` [4 bytes], unlike UTF-16 \`.sort()\`!)
3. \`decodeCbor(bytes)\` must reject (throw \`Error\`) non-\`Uint8Array\` input, truncated payloads, trailing unread bytes, non-minimal argument encodings (e.g. \`24\` followed by \`5\`), integer values outside \`Number.isSafeInteger\`, invalid UTF-8 sequences in major type \`3\`, non-string map keys, or **out-of-order / duplicate map keys** (keys in major type \`5\` must appear in strictly increasing RFC 8949 canonical encoded-key byte order!).`,
    referenceCode: `
      const te = new TextEncoder();
      const td = new TextDecoder('utf-8', { fatal: true });
      function pushHead(out, major, u) {
        const h = major << 5;
        if (u <= 23) out.push(h | u);
        else if (u <= 0xff) out.push(h | 24, u);
        else if (u <= 0xffff) out.push(h | 25, (u >> 8) & 0xff, u & 0xff);
        else if (u <= 0xffffffff) {
          out.push(h | 26, (u >>> 24) & 0xff, (u >>> 16) & 0xff, (u >>> 8) & 0xff, u & 0xff);
        } else {
          const b = BigInt(u);
          out.push(h | 27);
          for (let s = 56n; s >= 0n; s -= 8n) out.push(Number((b >> s) & 0xffn));
        }
      }
      function cmpBytes(a, b) {
        if (a.length !== b.length) return a.length - b.length;
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
        return 0;
      }
      function encInto(val, out) {
        if (val === null) { out.push(0xf6); return; }
        if (val === false) { out.push(0xf4); return; }
        if (val === true) { out.push(0xf5); return; }
        if (typeof val === 'number') {
          if (!Number.isSafeInteger(val)) throw new Error('Unsafe int');
          const n = val === 0 ? 0 : val;
          if (n >= 0) pushHead(out, 0, n);
          else pushHead(out, 1, -1 - n);
          return;
        }
        if (val && val.constructor?.name === 'Uint8Array') {
          pushHead(out, 2, val.length);
          for (let i = 0; i < val.length; i++) out.push(val[i]);
          return;
        }
        if (typeof val === 'string') {
          const b = te.encode(val);
          pushHead(out, 3, b.length);
          for (let i = 0; i < b.length; i++) out.push(b[i]);
          return;
        }
        if (Array.isArray(val)) {
          pushHead(out, 4, val.length);
          for (const item of val) encInto(item, out);
          return;
        }
        if (val && typeof val === 'object') {
          const entries = Object.keys(val).map(k => {
            const kb = [];
            encInto(k, kb);
            return { k, kb, v: val[k] };
          });
          entries.sort((a, b) => cmpBytes(a.kb, b.kb));
          pushHead(out, 5, entries.length);
          for (const e of entries) {
            for (const byte of e.kb) out.push(byte);
            encInto(e.v, out);
          }
          return;
        }
        throw new Error('Unsupported');
      }
      function encodeCbor(val) {
        const out = [];
        encInto(val, out);
        return new Uint8Array(out);
      }
      function decodeCbor(bytes) {
        if (!bytes || bytes.constructor?.name !== 'Uint8Array') throw new Error('Expected Uint8Array');
        let pos = 0;
        function readArg(add) {
          if (add <= 23) return add;
          if (add === 24) {
            if (pos + 1 > bytes.length) throw new Error('EOF');
            const v = bytes[pos++];
            if (v < 24) throw new Error('Non-minimal 1B');
            return v;
          }
          if (add === 25) {
            if (pos + 2 > bytes.length) throw new Error('EOF');
            const v = (bytes[pos] << 8) | bytes[pos + 1];
            pos += 2;
            if (v < 0x100) throw new Error('Non-minimal 2B');
            return v;
          }
          if (add === 26) {
            if (pos + 4 > bytes.length) throw new Error('EOF');
            const v = ((bytes[pos] * 0x1000000) + ((bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3])) >>> 0;
            pos += 4;
            if (v < 0x10000) throw new Error('Non-minimal 4B');
            return v;
          }
          if (add === 27) {
            if (pos + 8 > bytes.length) throw new Error('EOF');
            let b = 0n;
            for (let i = 0; i < 8; i++) b = (b << 8n) | BigInt(bytes[pos++]);
            if (b <= 0xffffffffn) throw new Error('Non-minimal 8B');
            if (b > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe uint64');
            return Number(b);
          }
          throw new Error('Invalid additional info');
        }
        function readItem() {
          if (pos >= bytes.length) throw new Error('EOF');
          const ib = bytes[pos++];
          const major = ib >> 5;
          const add = ib & 0x1f;
          if (major === 7) {
            if (add === 20) return false;
            if (add === 21) return true;
            if (add === 22) return null;
            throw new Error('Unsupported simple');
          }
          const u = readArg(add);
          if (major === 0) return u;
          if (major === 1) {
            const res = -1 - u;
            if (!Number.isSafeInteger(res)) throw new Error('Unsafe neg');
            return res;
          }
          if (major === 2) {
            if (pos + u > bytes.length) throw new Error('EOF bytes');
            const sl = bytes.slice(pos, pos + u);
            pos += u;
            return sl;
          }
          if (major === 3) {
            if (pos + u > bytes.length) throw new Error('EOF str');
            const s = td.decode(bytes.subarray(pos, pos + u));
            pos += u;
            return s;
          }
          if (major === 4) {
            const arr = [];
            for (let i = 0; i < u; i++) arr.push(readItem());
            return arr;
          }
          if (major === 5) {
            const obj = {};
            let prevKeyBytes = null;
            for (let i = 0; i < u; i++) {
              const kStart = pos;
              if (pos >= bytes.length || (bytes[pos] >> 5) !== 3) throw new Error('Map key must be text');
              const k = readItem();
              const kBytes = bytes.subarray(kStart, pos);
              if (prevKeyBytes !== null && cmpBytes(prevKeyBytes, kBytes) >= 0) {
                throw new Error('Non-canonical or duplicate map key order');
              }
              prevKeyBytes = kBytes;
              Object.defineProperty(obj, k, { value: readItem(), enumerable: true, configurable: true, writable: true });
            }
            return obj;
          }
          throw new Error('Bad major');
        }
        const root = readItem();
        if (pos !== bytes.length) throw new Error('Trailing bytes');
        return root;
      }
    `,
    runSmoke(mod) {
      const b = mod.encodeCbor({ z: 1, aa: [true, null, -25] });
      const d = mod.decodeCbor(b);
      assert.equal(d.z, 1);
      assert.equal(d.aa[2], -25);
    },
    verify(mod, { VMUint8Array }) {
      const ref = loadRef(this);
      const rng = mulberry32(301001);
      const keys = ['', 'b', 'aa', '🚀', 'long_key_name_over_24_bytes_xyz', '__proto__'];
      function gen(depth = 0) {
        const p = rng();
        if (depth >= 3 || p < 0.58) {
          const r = rng();
          if (r < 0.14) return null;
          if (r < 0.28) return rng() < 0.5;
          if (r < 0.56) {
            const choices = [0, 23, 24, -1, -24, -25, 255, 256, -257, 65535, 70000, -70000, 5000000000, -5000000000];
            return choices[Math.floor(rng() * choices.length)];
          }
          if (r < 0.80) return keys[Math.floor(rng() * keys.length)] + (rng() < 0.4 ? '🔥' : '');
          return new VMUint8Array([0, 255, Math.floor(rng() * 256)]);
        }
        if (rng() < 0.5) {
          return Array.from({ length: Math.floor(rng() * 4) }, () => gen(depth + 1));
        }
        const obj = {};
        const n = Math.floor(rng() * 4);
        for (let i = 0; i < n; i++) {
          const k = keys[Math.floor(rng() * keys.length)];
          Object.defineProperty(obj, k, { value: gen(depth + 1), enumerable: true, configurable: true, writable: true });
        }
        return obj;
      }
      for (let i = 0; i < 160; i++) {
        const v = gen(0);
        const snap = structuredClone(v);
        const expBytes = ref.encodeCbor(v);
        const gotBytes = mod.encodeCbor(v);
        assert.ok(sameValue(v, snap), 'encodeCbor mutated input');
        assert.ok(sameValue(gotBytes, expBytes), `Canonical CBOR byte mismatch on trace ${i}`);
        const dec = mod.decodeCbor(new VMUint8Array(gotBytes));
        assert.ok(sameValue(dec, snap), `CBOR round-trip mismatch on trace ${i}`);
      }
      // Reject non-minimal int, out-of-order map keys ("aaa" before "bb"), trailing byte, truncated
      const bads = [
        new VMUint8Array([0x18, 0x05]), // non-minimal 5
        new VMUint8Array([0xa2, 0x63, 97, 97, 97, 0x01, 0x62, 98, 98, 0x02]), // length 3 key before length 2 key!
        new VMUint8Array([0xa2, 0x61, 97, 0x01, 0x61, 97, 0x02]), // duplicate key!
        new VMUint8Array([0x01, 0x00]), // trailing byte
        new VMUint8Array([0x63, 97, 98]), // truncated string
      ];
      for (const bad of bads) assert.throws(() => mod.decodeCbor(bad));
    },
  },

  // 2. Markdown-Lite Inline Span AST & Minimal Backtick Fence Codec
  {
    id: 'markdown-inline-span-codec',
    exportsList: ['renderInlineMd', 'parseInlineMd'],
    spec: `Implement \`renderInlineMd(nodes)\` and \`parseInlineMd(md)\` for a bidirectional inline Markdown span AST.

### Canonical AST (\`nodes\` is an Array of inline nodes; \`""\` <-> \`[]\`)
- \`{ type: "text", value }\`: non-empty string \`value\`. Adjacent \`"text"\` nodes in any \`nodes\`/\`children\` array MUST coalesce into a single \`"text"\` node, and empty \`""\` text nodes are omitted!
- \`{ type: "bold", children }\`: \`**...**\`, where \`children\` is a non-empty normalized inline AST array containing NO nested \`"bold"\` ancestor.
- \`{ type: "italic", children }\`: \`_..._\` (single underscore delimiter!), where \`children\` is a non-empty normalized inline AST array containing NO nested \`"italic"\` ancestor.
- \`{ type: "code", code }\`: inline code span over any **non-empty** string \`code\` (\`code.length >= 1\`, including backticks, spaces, \`*\`, \`_\`, \`[\`, \`\\\`; backslashes inside code spans are literal, NOT escapes! Two \`"code"\` nodes may NOT appear immediately adjacent in the same \`nodes\`/\`children\` array because adjacent backtick fences fuse in CommonMark):
  - **Minimal Backtick Fence Rule (CommonMark)**: let \`k >= 1\` be the smallest positive integer such that \`code\` does NOT contain an exact run of \`k\` consecutive backticks.
  - **Space Padding Rule**: surround \`code\` with one space on BOTH sides (\`fence + " " + code + " " + fence\`) **if and only if** \`code.startsWith("\`")\` OR \`code.endsWith("\`")\` OR (\`code.startsWith(" ") && code.endsWith(" ") && /[^ ]/.test(code)\`); otherwise emit \`fence + code + fence\` with NO extra padding! When parsing a \`k\`-backtick code span, empty raw content between fences throws \`Error\`; strip single leading AND single trailing space **iff** the raw content has length \`>= 2\`, starts with \`" "\`, ends with \`" "\`, and is NOT all spaces (\`/[^ ]/.test(raw)\`)!
- \`{ type: "link", children, href }\`: \`[children](href)\` where \`children\` is a non-empty normalized inline AST array (containing no nested \`"link"\`) and \`href\` is any string without raw newlines.

### Escaping & Strict Parsing
- In \`"text"\` nodes, \`renderInlineMd\` backslash-escapes \`\\\\\`, \`\\*\`, \`\\_\`, \`\\\`\`, \`\\[\`, \`\\]\` (and \`parseInlineMd\` accepts \`\\c\` for any ASCII punctuation \`\\\\ * _ \` [ ] ( )\`, throwing on a trailing lone \`\\\`, a lone unescaped single \`*\`, or raw unescaped \`]\` outside a link!).
- Inside \`(href)\`, \`renderInlineMd\` backslash-escapes ONLY \`\\\\\`, \`\\(\`, and \`\\)\` (spaces in \`href\` are allowed literally; raw unescaped \`(\`, unclosed \`)\`, or newline in \`href\` throws!).
- Unclosed \`_\`, \`**\`, code fence, \`[\`, \`(\`, empty \`[]()\`, empty \`__\`, empty \`****\`, or nested same-kind emphasis/link MUST throw \`Error\`.`,
    referenceCode: `
      function normNodes(list, forbid = new Set()) {
        if (!Array.isArray(list)) throw new Error('Expected array');
        const out = [];
        for (const n of list) {
          if (!n || typeof n !== 'object') throw new Error('Bad node');
          if (n.type === 'text') {
            if (typeof n.value !== 'string') throw new Error('Bad text');
            if (!n.value.length) continue;
            if (out.length && out[out.length - 1].type === 'text') {
              out[out.length - 1] = { type: 'text', value: out[out.length - 1].value + n.value };
            } else out.push({ type: 'text', value: n.value });
          } else if (n.type === 'code') {
            if (typeof n.code !== 'string' || !n.code.length) throw new Error('Bad code');
            if (out.length && out[out.length - 1].type === 'code') throw new Error('Adjacent code spans');
            out.push({ type: 'code', code: n.code });
          } else if (n.type === 'bold' || n.type === 'italic') {
            if (forbid.has(n.type)) throw new Error('Nested ' + n.type);
            const nextF = new Set(forbid); nextF.add(n.type);
            const ch = normNodes(n.children, nextF);
            if (!ch.length) throw new Error('Empty emphasis');
            out.push({ type: n.type, children: ch });
          } else if (n.type === 'link') {
            if (forbid.has('link') || typeof n.href !== 'string' || /[\\r\\n]/.test(n.href)) throw new Error('Bad link');
            const nextF = new Set(forbid); nextF.add('link');
            const ch = normNodes(n.children, nextF);
            if (!ch.length) throw new Error('Empty link');
            out.push({ type: 'link', children: ch, href: n.href });
          } else throw new Error('Unknown node ' + n.type);
        }
        return out;
      }
      function renderCode(code) {
        const runs = new Set();
        let i = 0;
        while (i < code.length) {
          if (code[i] === '\`') {
            let j = i;
            while (j < code.length && code[j] === '\`') j++;
            runs.add(j - i);
            i = j;
          } else i++;
        }
        let k = 1;
        while (runs.has(k)) k++;
        const fence = '\`'.repeat(k);
        const pad =
          code.startsWith('\`') ||
          code.endsWith('\`') ||
          (code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code));
        return pad ? fence + ' ' + code + ' ' + fence : fence + code + fence;
      }
      function escText(s) {
        return s.replace(/[\\\\*_\`\\[\\]]/g, m => '\\\\' + m);
      }
      function escHref(s) {
        return s.replace(/[\\\\()]/g, m => '\\\\' + m);
      }
      function renderList(nodes) {
        return nodes.map(n => {
          if (n.type === 'text') return escText(n.value);
          if (n.type === 'code') return renderCode(n.code);
          if (n.type === 'bold') return '**' + renderList(n.children) + '**';
          if (n.type === 'italic') return '_' + renderList(n.children) + '_';
          if (n.type === 'link') return '[' + renderList(n.children) + '](' + escHref(n.href) + ')';
        }).join('');
      }
      function renderInlineMd(nodes) {
        const norm = normNodes(nodes);
        return renderList(norm);
      }
      function parseInlineMd(md) {
        if (typeof md !== 'string') throw new Error('Expected string');
        let pos = 0;
        const PUNCT = new Set(['\\\\', '*', '_', '\`', '[', ']', '(', ')']);
        function parseSeq(stopToken, forbid) {
          const acc = [];
          const pushText = (ch) => {
            if (acc.length && acc[acc.length - 1].type === 'text') acc[acc.length - 1].value += ch;
            else acc.push({ type: 'text', value: ch });
          };
          while (pos < md.length) {
            if (stopToken === ']' && md[pos] === ']') {
              pos++;
              return acc;
            }
            if (stopToken === '**' && md.startsWith('**', pos)) {
              pos += 2;
              return acc;
            }
            if (stopToken === '_' && md[pos] === '_') {
              pos += 1;
              return acc;
            }
            const c = md[pos];
            if (c === '\\\\') {
              if (pos + 1 >= md.length) throw new Error('Trailing escape');
              const nxt = md[pos + 1];
              if (!PUNCT.has(nxt)) throw new Error('Invalid escape');
              pos += 2;
              pushText(nxt);
            } else if (c === '\`') {
              let endF = pos;
              while (endF < md.length && md[endF] === '\`') endF++;
              const k = endF - pos;
              pos = endF;
              let found = -1;
              let scan = pos;
              while (scan < md.length) {
                if (md[scan] === '\`') {
                  let r = scan;
                  while (r < md.length && md[r] === '\`') r++;
                  if (r - scan === k) { found = scan; pos = r; break; }
                  scan = r;
                } else scan++;
              }
              if (found === -1) throw new Error('Unclosed code fence');
              let raw = md.slice(endF, found);
              if (!raw.length) throw new Error('Empty code span');
              if (raw.length >= 2 && raw.startsWith(' ') && raw.endsWith(' ') && /[^ ]/.test(raw)) {
                raw = raw.slice(1, -1);
              }
              acc.push({ type: 'code', code: raw });
            } else if (md.startsWith('**', pos)) {
              if (forbid.has('bold')) throw new Error('Nested bold');
              pos += 2;
              const nf = new Set(forbid); nf.add('bold');
              const ch = parseSeq('**', nf);
              if (!ch.length) throw new Error('Empty bold');
              acc.push({ type: 'bold', children: ch });
            } else if (c === '*') {
              throw new Error('Lone unescaped *');
            } else if (c === '_') {
              if (forbid.has('italic')) throw new Error('Nested italic');
              pos += 1;
              const nf = new Set(forbid); nf.add('italic');
              const ch = parseSeq('_', nf);
              if (!ch.length) throw new Error('Empty italic');
              acc.push({ type: 'italic', children: ch });
            } else if (c === '[') {
              if (forbid.has('link')) throw new Error('Nested link');
              pos += 1;
              const nf = new Set(forbid); nf.add('link');
              const ch = parseSeq(']', nf);
              if (!ch.length || md[pos] !== '(') throw new Error('Malformed link');
              pos += 1;
              let href = '';
              let closed = false;
              while (pos < md.length) {
                const hc = md[pos];
                if (hc === '\\r' || hc === '\\n' || hc === '(') throw new Error('Bad href char');
                if (hc === ')') { pos++; closed = true; break; }
                if (hc === '\\\\') {
                  if (pos + 1 >= md.length) throw new Error('Href escape');
                  const hn = md[pos + 1];
                  if (hn !== '\\\\' && hn !== '(' && hn !== ')') throw new Error('Bad href escape');
                  href += hn;
                  pos += 2;
                } else {
                  href += hc;
                  pos++;
                }
              }
              if (!closed) throw new Error('Unclosed href');
              acc.push({ type: 'link', children: ch, href });
            } else if (c === ']') {
              throw new Error('Unescaped ]');
            } else {
              pos++;
              pushText(c);
            }
          }
          if (stopToken !== null) throw new Error('Unclosed ' + stopToken);
          return acc;
        }
        return parseSeq(null, new Set());
      }
    `,
    runSmoke(mod) {
      const md = mod.renderInlineMd([{ type: 'bold', children: [{ type: 'text', value: 'hi' }] }, { type: 'code', code: 'a`b' }]);
      const ast = mod.parseInlineMd(md);
      assert.equal(ast.length, 2);
      assert.equal(ast[1].code, 'a`b');
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(302002);
      const txtSamples = ['hello ', 'a*b', '[x]', 'c\\d', '`tick', ' plain'];
      const codeSamples = ['x', ' ', '  ', '`', '``', 'a`b', ' `x` ', '  trim  ', 'x\\*y'];
      const hrefSamples = ['https://ex.com/a(1)', '/p\\q', '', 'http://a/b c'];

      function genSeq(depth = 0, forbid = new Set()) {
        const len = depth === 0 && rng() < 0.06 ? 0 : (1 + Math.floor(rng() * 3));
        const raw = [];
        for (let i = 0; i < len; i++) {
          const p = rng();
          const prevType = raw.length ? raw[raw.length - 1].type : null;
          if (p < 0.36 || depth >= 2 || (p < 0.62 && prevType === 'code')) {
            raw.push({ type: 'text', value: txtSamples[Math.floor(rng() * txtSamples.length)] });
          } else if (p < 0.62) {
            raw.push({ type: 'code', code: codeSamples[Math.floor(rng() * codeSamples.length)] });
          } else if (p < 0.76 && !forbid.has('bold')) {
            const nf = new Set(forbid); nf.add('bold');
            raw.push({ type: 'bold', children: genSeq(depth + 1, nf) });
          } else if (p < 0.90 && !forbid.has('italic')) {
            const nf = new Set(forbid); nf.add('italic');
            raw.push({ type: 'italic', children: genSeq(depth + 1, nf) });
          } else if (!forbid.has('link')) {
            const nf = new Set(forbid); nf.add('link');
            raw.push({ type: 'link', children: genSeq(depth + 1, nf), href: hrefSamples[Math.floor(rng() * hrefSamples.length)] });
          } else {
            raw.push({ type: 'text', value: 'ok' });
          }
        }
        // Coalesce adjacent text nodes for canonical comparison
        const out = [];
        for (const n of raw) {
          if (n.type === 'text') {
            if (!n.value) continue;
            if (out.length && out[out.length - 1].type === 'text') {
              out[out.length - 1] = { type: 'text', value: out[out.length - 1].value + n.value };
            } else out.push(n);
          } else out.push(n);
        }
        return out.length ? out : [{ type: 'text', value: 'z' }];
      }

      for (let i = 0; i < 150; i++) {
        const ast = i === 0 ? [] : genSeq(0, new Set());
        const expMd = ref.renderInlineMd(ast);
        const gotMd = mod.renderInlineMd(ast);
        assert.equal(gotMd, expMd, `Markdown wire mismatch on ${i}: got ${gotMd} vs ${expMd}`);
        const parsed = mod.parseInlineMd(gotMd);
        assert.ok(sameValue(parsed, ast), `Markdown round-trip mismatch on ${i}`);
      }
      for (const bad of ['_unclosed', '**bold_', '``one`', 'a]b', '[](http://x)', '[x](unclosed', '[a](b(c))', 'trailing\\', 'lone*star', '__']) {
        assert.throws(() => mod.parseInlineMd(bad), `Should reject ${bad}`);
      }
    },
  },

  // 3. RFC 8941 HTTP Structured Field Dictionary Codec
  {
    id: 'rfc8941-structured-dict-codec',
    exportsList: ['serializeSfDict', 'parseSfDict'],
    spec: `Implement \`serializeSfDict(dict)\` and \`parseSfDict(header)\` for an RFC 8941 HTTP Structured Field Values Dictionary subset.

### Canonical Value Model
- \`dict\` is an Array of \`[dictKey, member]\` pairs with **distinct** keys matching \`/^[a-z*][a-z0-9_.*-]*$/\` (order is preserved!).
- Each \`member\` is either an **Item** \`{ kind: "item", bare, params }\` or an **Inner List** \`{ kind: "list", items, params }\` (where \`items\` is an Array of Item objects \`{ kind: "item", bare, params }\`).
- \`params\` on any Item or Inner List is an Array of \`[paramKey, paramBareVal]\` pairs with distinct \`paramKey\` matching \`/^[a-z*][a-z0-9_.*-]*$/\` (order preserved!).
- Bare Value representations (\`bare\` / \`paramBareVal\`):
  - Boolean: \`true\` <-> \`?1\`, \`false\` <-> \`?0\`.
  - Integer: JS safe integer in \`[-999999999999999, 999999999999999]\` (up to 15 digits, normalizing \`-0\` to \`0\`) <-> base-10 \`-?\\d+\` (no decimal point).
  - Fixed-3 Decimal: \`{ __type: "dec3", milli }\` (safe integer \`milli\` with \`Math.abs(milli) <= 999999999999999\`) <-> \`<intPart>.<fracTrimmed>\` where \`milli = sign * (absInt * 1000 + milliRem)\`, emitting **1 to 3 fractional digits** with trailing fractional zeros stripped EXCEPT keeping at least 1 digit after \`.\` (e.g. \`milli = 1500\` <-> \`1.5\`, \`milli = 0\` <-> \`0.0\`, \`milli = -50\` <-> \`-0.05\`; on parse, \`1..3\` fractional digits are accepted and rounded/scaled exact to integer \`milli\`, >3 fractional digits throws!).
  - String: JS \`string\` containing only printable ASCII \`0x20..0x7e\` <-> \`"..."\` escaping only \`\\\\\` -> \`\\\\\\\\\` and \`"\` -> \`\\\\"\` (reject any other \`\\x\` escape or control/non-ASCII char!).
  - Token: \`{ __type: "tok", value }\` matching \`/^[A-Za-z*][A-Za-z0-9:/!#$%&'*+.^_|\`~-]*$/\` <-> bare token text.

### Canonical Serialization Rules (RFC 8941 §4.1)
- Empty \`dict = []\` serializes to \`""\` (and whitespace-only \`header\` parses to \`[]\`).
- Dictionary members separated by \`", "\` (single space after comma):
  - **Boolean \`true\` shorthand**: if a dictionary member is \`{ kind: "item", bare: true, params }\`, serialize ONLY \`dictKey + serializeParams(params)\` (omitting \`=?1\`! On parse, \`foo;a=1\` parses to \`{ kind: "item", bare: true, params: [["a", 1]] }\`, and explicit \`foo=?1\` is ALSO accepted and canonicalizes to \`foo\`!).
  - Otherwise serialize \`dictKey + "=" + serializeMember(member)\`.
- Inner List: \`"(" + items.map(serializeItem).join(" ") + ")" + serializeParams(params)\`.
- Parameters: each \`[pk, pv]\` appends \`";" + pk\` if \`pv === true\` (omitting \`=?1\`!), else \`";" + pk + "=" + serializeBare(pv)\`.
- On parse, tolerate optional spaces/tabs around \`,\` and inside \`( ... )\`, duplicate \`dictKey\` or duplicate \`paramKey\` on the same owner MUST **throw \`Error\`** (strict validation mode!), and invalid syntax/out-of-range numbers throw \`Error\`.`,
    referenceCode: `
      const KEY_RE = /^[a-z*][a-z0-9_.*-]*$/;
      const TOK_RE = /^[A-Za-z*][A-Za-z0-9:/!#$%&'*+.^_|\`~-]*$/;
      const MAX_I = 999999999999999;

      function serBare(v) {
        if (typeof v === 'boolean') return v ? '?1' : '?0';
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v) || Math.abs(v) > MAX_I) throw new Error('Bad int');
          return String(v === 0 ? 0 : v);
        }
        if (typeof v === 'string') {
          let out = '"';
          for (let i = 0; i < v.length; i++) {
            const c = v.charCodeAt(i);
            if (c < 0x20 || c > 0x7e) throw new Error('Non-ASCII str');
            if (v[i] === '\\\\' || v[i] === '"') out += '\\\\' + v[i];
            else out += v[i];
          }
          return out + '"';
        }
        if (v && typeof v === 'object') {
          if (v.__type === 'tok') {
            if (typeof v.value !== 'string' || !TOK_RE.test(v.value)) throw new Error('Bad tok');
            return v.value;
          }
          if (v.__type === 'dec3') {
            const m = v.milli;
            if (!Number.isSafeInteger(m) || Math.abs(m) > MAX_I) throw new Error('Bad dec3');
            const neg = m < 0;
            const abs = Math.abs(m);
            const ip = Math.floor(abs / 1000);
            let fp = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
            if (!fp.length) fp = '0';
            return (neg ? '-' : '') + ip + '.' + fp;
          }
        }
        throw new Error('Bad bare');
      }
      function serParams(params) {
        if (!Array.isArray(params)) throw new Error('Bad params');
        const seen = new Set();
        let s = '';
        for (const [pk, pv] of params) {
          if (!KEY_RE.test(pk) || seen.has(pk)) throw new Error('Bad param key');
          seen.add(pk);
          s += pv === true ? (';' + pk) : (';' + pk + '=' + serBare(pv));
        }
        return s;
      }
      function serItem(it) {
        if (!it || it.kind !== 'item') throw new Error('Expected item');
        return serBare(it.bare) + serParams(it.params);
      }
      function serializeSfDict(dict) {
        if (!Array.isArray(dict)) throw new Error('Expected array');
        const seen = new Set();
        const parts = [];
        for (const [k, mem] of dict) {
          if (typeof k !== 'string' || !KEY_RE.test(k) || seen.has(k)) throw new Error('Bad dict key');
          seen.add(k);
          if (mem.kind === 'item') {
            if (mem.bare === true) parts.push(k + serParams(mem.params));
            else parts.push(k + '=' + serItem(mem));
          } else if (mem.kind === 'list') {
            parts.push(k + '=(' + mem.items.map(serItem).join(' ') + ')' + serParams(mem.params));
          } else throw new Error('Bad member');
        }
        return parts.join(', ');
      }
      function parseSfDict(header) {
        if (typeof header !== 'string') throw new Error('Expected string');
        let i = 0;
        const n = header.length;
        const skipSp = () => { while (i < n && (header[i] === ' ' || header[i] === '\\t')) i++; };
        function readKey() {
          const st = i;
          if (i >= n || !/[a-z*]/.test(header[i])) throw new Error('Expected key');
          i++;
          while (i < n && /[a-z0-9_.*-]/.test(header[i])) i++;
          return header.slice(st, i);
        }
        function readBare() {
          if (i >= n) throw new Error('EOF bare');
          const c = header[i];
          if (c === '?') {
            i++;
            if (header[i] === '1') { i++; return true; }
            if (header[i] === '0') { i++; return false; }
            throw new Error('Bad bool');
          }
          if (c === '"') {
            i++;
            let out = '';
            while (i < n) {
              const ch = header[i++];
              if (ch === '"') return out;
              if (ch === '\\\\') {
                if (i >= n) throw new Error('EOF str esc');
                const e = header[i++];
                if (e !== '"' && e !== '\\\\') throw new Error('Bad str esc');
                out += e;
              } else {
                const code = ch.charCodeAt(0);
                if (code < 0x20 || code > 0x7e) throw new Error('Bad char');
                out += ch;
              }
            }
            throw new Error('Unclosed str');
          }
          if (/[A-Za-z*]/.test(c)) {
            const st = i++;
            while (i < n && /[A-Za-z0-9:/!#$%&'*+.^_|\`~-]/.test(header[i])) i++;
            return { __type: 'tok', value: header.slice(st, i) };
          }
          if (c === '-' || /[0-9]/.test(c)) {
            let neg = false;
            if (c === '-') { neg = true; i++; }
            if (i >= n || !/[0-9]/.test(header[i])) throw new Error('Bad num');
            const intSt = i;
            while (i < n && /[0-9]/.test(header[i])) i++;
            const intStr = header.slice(intSt, i);
            if (header[i] === '.') {
              i++;
              const fSt = i;
              while (i < n && /[0-9]/.test(header[i])) i++;
              const fStr = header.slice(fSt, i);
              if (fStr.length < 1 || fStr.length > 3 || intStr.length > 12) throw new Error('Bad dec digits');
              const milliAbs = Number(intStr) * 1000 + Number(fStr.padEnd(3, '0'));
              if (milliAbs > MAX_I) throw new Error('Dec overflow');
              const m = neg ? -milliAbs : milliAbs;
              return { __type: 'dec3', milli: m === 0 ? 0 : m };
            }
            if (intStr.length > 15) throw new Error('Int overflow');
            const v = Number(intStr);
            if (v > MAX_I) throw new Error('Int range');
            const res = neg ? -v : v;
            return res === 0 ? 0 : res;
          }
          throw new Error('Unexpected char ' + c);
        }
        function readParams() {
          const params = [];
          const seen = new Set();
          while (i < n && header[i] === ';') {
            i++;
            skipSp();
            const pk = readKey();
            if (seen.has(pk)) throw new Error('Dup param');
            seen.add(pk);
            let pv = true;
            if (header[i] === '=') { i++; pv = readBare(); }
            params.push([pk, pv]);
          }
          return params;
        }
        function readItem() {
          const bare = readBare();
          const params = readParams();
          return { kind: 'item', bare, params };
        }
        skipSp();
        if (i === n) return [];
        const out = [];
        const seenKeys = new Set();
        while (i < n) {
          const k = readKey();
          if (seenKeys.has(k)) throw new Error('Dup dict key');
          seenKeys.add(k);
          let member;
          if (header[i] === '=') {
            i++;
            if (header[i] === '(') {
              i++;
              const items = [];
              while (true) {
                skipSp();
                if (i >= n) throw new Error('Unclosed list');
                if (header[i] === ')') { i++; break; }
                items.push(readItem());
                if (i < n && header[i] !== ')' && header[i] !== ' ' && header[i] !== '\\t') {
                  throw new Error('Missing space in list');
                }
              }
              member = { kind: 'list', items, params: readParams() };
            } else {
              member = readItem();
            }
          } else {
            member = { kind: 'item', bare: true, params: readParams() };
          }
          out.push([k, member]);
          skipSp();
          if (i === n) break;
          if (header[i] !== ',') throw new Error('Expected comma');
          i++;
          skipSp();
          if (i === n) throw new Error('Trailing comma');
        }
        return out;
      }
    `,
    runSmoke(mod) {
      const d = [['a', { kind: 'item', bare: true, params: [['p', 1]] }]];
      const s = mod.serializeSfDict(d);
      assert.equal(s, 'a;p=1');
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.parseSfDict(s))), d);
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(303003);
      const dKeys = ['a', 'cache-control', '*wild', 'k_1.2', 'z9'];
      const pKeys = ['q', 'v', '*p', 'max-age'];
      const genBare = () => {
        const r = rng();
        if (r < 0.20) return rng() < 0.6;
        if (r < 0.42) return Math.floor(rng() * 20001) - 10000;
        if (r < 0.64) return { __type: 'dec3', milli: (Math.floor(rng() * 4001) - 2000) * (rng() < 0.4 ? 10 : 1) };
        if (r < 0.82) return ['hello "world"', 'a\\b;c,d', '', 'plain'][Math.floor(rng() * 4)];
        return { __type: 'tok', value: ['gzip', '*/*', 'v1:a/b', 'tok_1'][Math.floor(rng() * 4)] };
      };
      const genParams = () => {
        const used = new Set();
        const out = [];
        const cnt = Math.floor(rng() * 3);
        for (let i = 0; i < cnt; i++) {
          const pk = pKeys[Math.floor(rng() * pKeys.length)];
          if (used.has(pk)) continue;
          used.add(pk);
          out.push([pk, genBare()]);
        }
        return out;
      };
      for (let t = 0; t < 150; t++) {
        const used = new Set();
        const dict = [];
        const mCnt = t === 0 ? 0 : (1 + Math.floor(rng() * 4));
        for (let j = 0; j < mCnt; j++) {
          const k = dKeys[Math.floor(rng() * dKeys.length)];
          if (used.has(k)) continue;
          used.add(k);
          if (rng() < 0.68) {
            dict.push([k, { kind: 'item', bare: genBare(), params: genParams() }]);
          } else {
            const lCnt = Math.floor(rng() * 3);
            const items = Array.from({ length: lCnt }, () => ({ kind: 'item', bare: genBare(), params: genParams() }));
            dict.push([k, { kind: 'list', items, params: genParams() }]);
          }
        }
        const exp = ref.serializeSfDict(dict);
        const got = mod.serializeSfDict(dict);
        assert.equal(got, exp, `SF serialize mismatch ${t}: ${got} vs ${exp}`);
        const parsed = mod.parseSfDict(got);
        assert.ok(sameValue(parsed, dict), `SF round-trip mismatch ${t}`);
      }
      assert.equal(mod.serializeSfDict(mod.parseSfDict('  a=?1;p=?1 , b=1.500  ')), 'a;p, b=1.5');
      for (const bad of ['Upper=1', 'a=1, a=2', 'a=1;p=1;p=2', 'a=1.2345', 'a="bad\\n"', 'a=(1 2', 'a=1,']) {
        assert.throws(() => mod.parseSfDict(bad), `Should reject ${bad}`);
      }
    },
  },

  // 4. Token-Array Edit-Script Groupoid (diff / apply / invert)
  {
    id: 'myers-token-edit-groupoid',
    exportsList: ['diffTokenSeq', 'applyTokenPatch', 'invertTokenPatch'],
    spec: `Implement \`diffTokenSeq(src, dst)\`, \`applyTokenPatch(src, patch)\`, and \`invertTokenPatch(patch)\` over arrays of arbitrary strings (\`string[]\`).

### Canonical Patch Wire Format (\`patch\`)
- Header line \`"TED1"\` followed by \`"\\n"\` and zero or more line-delimited edit commands (each terminated by \`"\\n"\`):
  - \`"K <count>\\n"\`: keep \`<count>\` (\`>= 1\` base-10 integer) unchanged tokens.
  - \`"- <jsonString>\\n"\`: delete one token equal to \`JSON.parse(<jsonString>)\` (where \`<jsonString>\` is \`JSON.stringify(tok)\`, always single-line!).
  - \`"+ <jsonString>\\n"\`: insert one token equal to \`JSON.parse(<jsonString>)\`.
- **Canonical Hunk & Minimal Edit Distance Rules**:
  1. \`diffTokenSeq(src, dst)\` MUST produce a **minimum-edit-distance (maximum LCS length)** script! When multiple LCS alignments have the exact same maximum number of kept tokens, prefer keeping **earlier tokens in \`src\` / \`dst\`** (specifically: during standard DP tie-break at \`(i, j)\` when \`src[i] !== dst[j]\`, prefer **deleting \`src[i]\` before inserting \`dst[j]\`** when \`lcs[i+1][j] >= lcs[i][j+1]\`!).
  2. **Coalescing & \`-\` before \`+\` Normalization**: Adjacent \`K\` lines MUST be merged into a single \`K <sum>\` line, and within any contiguous non-\`K\` change hunk, ALL \`-\` lines MUST appear BEFORE all \`+\` lines (never \`+\` immediately followed by \`-\` without an intervening \`K\`!).

### Validation & Groupoid Inversion
- \`applyTokenPatch(src, patch)\` (must not mutate \`src\`): validates exact \`"TED1\\n"\` framing, canonical hunk rules (no \`K 0\`, no two adjacent \`K\` lines, no \`+\` line immediately followed by a \`-\` line!), exact precondition match on every \`- <jsonString>\` against \`src[cursor]\`, and exact exhaustion of \`src\` (\`cursor === src.length\` at end of patch), throwing \`Error\` on any violation.
- \`invertTokenPatch(patch)\`: validates \`patch\` under the same canonical wire rules and returns the canonical inverse patch swapping \`-\` and \`+\` within each hunk (putting the new \`-\` lines before the new \`+\` lines!) so \`applyTokenPatch(dst, invertTokenPatch(diffTokenSeq(src, dst)))\` deep-equals \`src\` and \`invertTokenPatch(invertTokenPatch(p)) === p\`.`,
    referenceCode: `
      function parseValidatePatch(patch) {
        if (typeof patch !== 'string' || !patch.startsWith('TED1\\n') || !patch.endsWith('\\n')) {
          throw new Error('Bad header/framing');
        }
        const body = patch.slice(5);
        if (body.length === 0) return [];
        const lines = body.slice(0, -1).split('\\n');
        const ops = [];
        let prevKind = null;
        for (const line of lines) {
          if (line.startsWith('K ')) {
            const numStr = line.slice(2);
            if (!/^[1-9][0-9]*$/.test(numStr)) throw new Error('Bad K count');
            if (prevKind === 'K') throw new Error('Unmerged K');
            ops.push({ kind: 'K', count: Number(numStr) });
            prevKind = 'K';
          } else if (line.startsWith('- ') || line.startsWith('+ ')) {
            const kind = line[0];
            if (prevKind === '+' && kind === '-') throw new Error('Non-canonical + before -');
            const raw = line.slice(2);
            let tok;
            try { tok = JSON.parse(raw); } catch { throw new Error('Bad JSON token'); }
            if (typeof tok !== 'string' || JSON.stringify(tok) !== raw) throw new Error('Non-canonical JSON string');
            ops.push({ kind, tok });
            prevKind = kind;
          } else throw new Error('Unknown op line');
        }
        return ops;
      }
      function formatCanonicalOps(rawOps) {
        let out = 'TED1\\n';
        let i = 0;
        while (i < rawOps.length) {
          if (rawOps[i].kind === 'K') {
            let cnt = 0;
            while (i < rawOps.length && rawOps[i].kind === 'K') { cnt += rawOps[i].count; i++; }
            if (cnt > 0) out += 'K ' + cnt + '\\n';
          } else {
            const dels = [], ins = [];
            while (i < rawOps.length && rawOps[i].kind !== 'K') {
              if (rawOps[i].kind === '-') dels.push(rawOps[i].tok);
              else ins.push(rawOps[i].tok);
              i++;
            }
            for (const d of dels) out += '- ' + JSON.stringify(d) + '\\n';
            for (const a of ins) out += '+ ' + JSON.stringify(a) + '\\n';
          }
        }
        return out;
      }
      function diffTokenSeq(src, dst) {
        if (!Array.isArray(src) || !Array.isArray(dst)) throw new Error('Expected arrays');
        const n = src.length, m = dst.length;
        const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
          for (let j = m - 1; j >= 0; j--) {
            if (src[i] === dst[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
            else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
          }
        }
        const raw = [];
        let i = 0, j = 0;
        while (i < n && j < m) {
          if (src[i] === dst[j]) {
            raw.push({ kind: 'K', count: 1 });
            i++; j++;
          } else if (dp[i + 1][j] >= dp[i][j + 1]) {
            raw.push({ kind: '-', tok: src[i++] });
          } else {
            raw.push({ kind: '+', tok: dst[j++] });
          }
        }
        while (i < n) raw.push({ kind: '-', tok: src[i++] });
        while (j < m) raw.push({ kind: '+', tok: dst[j++] });
        return formatCanonicalOps(raw);
      }
      function applyTokenPatch(src, patch) {
        if (!Array.isArray(src)) throw new Error('Expected array');
        const ops = parseValidatePatch(patch);
        const out = [];
        let cur = 0;
        for (const op of ops) {
          if (op.kind === 'K') {
            if (cur + op.count > src.length) throw new Error('K overrun');
            for (let k = 0; k < op.count; k++) out.push(src[cur++]);
          } else if (op.kind === '-') {
            if (cur >= src.length || src[cur] !== op.tok) throw new Error('Delete precondition mismatch');
            cur++;
          } else {
            out.push(op.tok);
          }
        }
        if (cur !== src.length) throw new Error('Unconsumed src tokens');
        return out;
      }
      function invertTokenPatch(patch) {
        const ops = parseValidatePatch(patch);
        const flipped = ops.map(op =>
          op.kind === 'K' ? op : { kind: op.kind === '-' ? '+' : '-', tok: op.tok }
        );
        return formatCanonicalOps(flipped);
      }
    `,
    runSmoke(mod) {
      const p = mod.diffTokenSeq(['a', 'b'], ['a', 'c']);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.applyTokenPatch(['a', 'b'], p))), ['a', 'c']);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.applyTokenPatch(['a', 'c'], mod.invertTokenPatch(p)))), ['a', 'b']);
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(304004);
      const vocab = ['a', 'b', 'c', '', 'line\nbreak', '+ fake', '- fake', 'K 2', '🚀'];
      const genArr = () => Array.from({ length: Math.floor(rng() * 9) }, () => vocab[Math.floor(rng() * vocab.length)]);
      for (let i = 0; i < 150; i++) {
        const a = genArr(), b = genArr();
        const aSnap = [...a], bSnap = [...b];
        const expP = ref.diffTokenSeq(a, b);
        const gotP = mod.diffTokenSeq(a, b);
        assert.ok(sameValue(a, aSnap) && sameValue(b, bSnap), 'Mutated diff input');
        assert.equal(gotP, expP, `Canonical diff script mismatch on ${i}`);
        const fwd = mod.applyTokenPatch(a, gotP);
        assert.ok(sameValue(fwd, bSnap), `Forward apply mismatch ${i}`);
        const inv = mod.invertTokenPatch(gotP);
        const back = mod.applyTokenPatch(b, inv);
        assert.ok(sameValue(back, aSnap), `Inverse apply mismatch ${i}`);
        assert.equal(mod.invertTokenPatch(inv), gotP, `Double invert mismatch ${i}`);
      }
      for (const bad of ['BAD\n', 'TED1\nK 0\n', 'TED1\nK 1\nK 1\n', 'TED1\n+ "a"\n- "b"\n', 'TED1\n- "x"']) {
        assert.throws(() => mod.applyTokenPatch(['b'], bad));
        assert.throws(() => mod.invertTokenPatch(bad));
      }
      assert.throws(() => mod.applyTokenPatch(['wrong'], 'TED1\n- "expected"\n'));
    },
  },

  // 5. ZigZag Delta-Varint + RLE Binary Time-Series Frame Codec
  {
    id: 'zigzag-timeseries-frame-codec',
    exportsList: ['encodeSeriesFrame', 'decodeSeriesFrame'],
    spec: `Implement \`encodeSeriesFrame(samples)\` (returning \`Uint8Array\`) and \`decodeSeriesFrame(bytes)\` (accepting \`Uint8Array\`) for a binary delta-varint + RLE time-series frame.

### Input Domain (\`samples\`)
- Array of \`{ ts, val, metric }\` objects where \`ts\` is a non-decreasing non-negative safe integer (\`0 <= ts_0 <= ts_1 <= ...\`), \`val\` is a signed safe integer (\`Number.isSafeInteger(val)\`, normalizing \`-0\` to \`0\`), and \`metric\` is any UTF-8 string.

### Canonical Binary Frame Layout (\`Uint8Array\`)
1. **Magic**: 2 bytes \`0x54, 0x53\` (\`"TS"\`).
2. **Unsigned LEB128 (\`uvar(u)\` for \`u >= 0\` BigInt/safe int)**: 7 bits/byte LSB-first with \`0x80\` continuation bit in canonical minimal bytes (no redundant trailing \`0x00\` byte!).
3. **Signed ZigZag LEB128 (\`zvar(s)\` for signed safe int \`s\`)**: map \`b = BigInt(s)\` to unsigned \`z = b >= 0n ? (b << 1n) : ((-b << 1n) - 1n)\`, encoded via minimal \`uvar(z)\`.
4. **Metric String Table**: \`uvar(dict.length)\` where \`dict\` lists distinct \`metric\` strings in **exact order of first appearance** in \`samples\` (empty if \`samples.length === 0\`), each encoded as \`uvar(utf8Bytes.length)\` followed by raw UTF-8 bytes.
5. **Sample Count**: \`uvar(samples.length)\`.
6. **Delta & RLE Stream** (relative to initial state \`prevTs = 0, prevVal = 0\`):
   - Convert each sample \`i\` into step tuple \`(dTs = ts_i - prevTs, dVal = val_i - prevVal, mIdx = dictIndex(metric_i))\` (\`dTs >= 0\`), updating \`prevTs = ts_i, prevVal = val_i\`.
   - Partition the step sequence greedily left-to-right into maximal contiguous runs of identical \`(dTs, dVal, mIdx)\`:
     - If run length \`runLen >= 3\`: emit **RLE record** consisting of tag \`uvar((mIdx << 1) | 1)\`, \`uvar(runLen)\`, \`uvar(dTs)\`, \`zvar(dVal)\`!
     - If run length \`runLen < 3\` (i.e. \`1\` or \`2\`): emit \`runLen\` individual **Single records**, each consisting of tag \`uvar((mIdx << 1) | 0)\`, \`uvar(dTs)\`, \`zvar(dVal)\`!
7. \`decodeSeriesFrame(bytes)\` must reject bad magic, non-minimal LEB128 varints (e.g. multi-byte varint ending in \`0x00\`), invalid UTF-8, duplicate or unused metric table entries, \`mIdx >= dict.length\`, \`runLen < 3\` on an RLE record, total decoded steps \`!== samples.length\`, safe-integer overflow, or trailing unread bytes!`,
    referenceCode: `
      const te = new TextEncoder();
      const td = new TextDecoder('utf-8', { fatal: true });
      function pushUvar(out, uBig) {
        let u = BigInt(uBig);
        if (u < 0n) throw new Error('Neg uvar');
        while (u >= 0x80n) {
          out.push(Number((u & 0x7fn) | 0x80n));
          u >>= 7n;
        }
        out.push(Number(u));
      }
      function pushZvar(out, sNum) {
        const b = BigInt(sNum === 0 ? 0 : sNum);
        const z = b >= 0n ? (b << 1n) : ((-b << 1n) - 1n);
        pushUvar(out, z);
      }
      function encodeSeriesFrame(samples) {
        if (!Array.isArray(samples)) throw new Error('Expected array');
        const out = [0x54, 0x53];
        const dict = [];
        const dictMap = new Map();
        let prevTs = 0, prevVal = 0;
        const steps = [];
        for (const s of samples) {
          if (!s || !Number.isSafeInteger(s.ts) || s.ts < prevTs || !Number.isSafeInteger(s.val) || typeof s.metric !== 'string') {
            throw new Error('Bad sample');
          }
          if (!dictMap.has(s.metric)) {
            dictMap.set(s.metric, dict.length);
            dict.push(s.metric);
          }
          const v = s.val === 0 ? 0 : s.val;
          steps.push({ dTs: s.ts - prevTs, dVal: v - prevVal, mIdx: dictMap.get(s.metric) });
          prevTs = s.ts;
          prevVal = v;
        }
        pushUvar(out, dict.length);
        for (const m of dict) {
          const b = te.encode(m);
          pushUvar(out, b.length);
          for (let i = 0; i < b.length; i++) out.push(b[i]);
        }
        pushUvar(out, samples.length);
        let i = 0;
        while (i < steps.length) {
          let j = i + 1;
          while (
            j < steps.length &&
            steps[j].dTs === steps[i].dTs &&
            steps[j].dVal === steps[i].dVal &&
            steps[j].mIdx === steps[i].mIdx
          ) j++;
          const runLen = j - i;
          const st = steps[i];
          if (runLen >= 3) {
            pushUvar(out, (BigInt(st.mIdx) << 1n) | 1n);
            pushUvar(out, runLen);
            pushUvar(out, st.dTs);
            pushZvar(out, st.dVal);
          } else {
            for (let k = 0; k < runLen; k++) {
              pushUvar(out, BigInt(st.mIdx) << 1n);
              pushUvar(out, st.dTs);
              pushZvar(out, st.dVal);
            }
          }
          i = j;
        }
        return new Uint8Array(out);
      }
      function decodeSeriesFrame(bytes) {
        if (!bytes || bytes.constructor?.name !== 'Uint8Array' || bytes.length < 4 || bytes[0] !== 0x54 || bytes[1] !== 0x53) {
          throw new Error('Bad magic');
        }
        let pos = 2;
        function readUvarBig() {
          let res = 0n, shift = 0n;
          while (true) {
            if (pos >= bytes.length) throw new Error('EOF varint');
            const b = bytes[pos++];
            if (shift > 0n && b === 0) throw new Error('Non-minimal varint');
            if (shift > 63n) throw new Error('Varint too wide');
            res |= BigInt(b & 0x7f) << shift;
            if ((b & 0x80) === 0) return res;
            shift += 7n;
          }
        }
        function readUvarSafe() {
          const b = readUvarBig();
          if (b > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe uvar');
          return Number(b);
        }
        function readZvarSafe() {
          const z = readUvarBig();
          const s = (z & 1n) === 0n ? (z >> 1n) : -((z >> 1n) + 1n);
          if (s < BigInt(Number.MIN_SAFE_INTEGER) || s > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Unsafe zvar');
          return Number(s) || 0;
        }
        const dictLen = readUvarSafe();
        const dict = [];
        const seenM = new Set();
        for (let i = 0; i < dictLen; i++) {
          const bl = readUvarSafe();
          if (pos + bl > bytes.length) throw new Error('EOF dict str');
          const m = td.decode(bytes.subarray(pos, pos + bl));
          pos += bl;
          if (seenM.has(m)) throw new Error('Duplicate dict entry');
          seenM.add(m);
          dict.push(m);
        }
        const total = readUvarSafe();
        const usedMask = new Uint8Array(dictLen);
        let nextExpectedNewIdx = 0;
        const out = [];
        let curTs = 0n, curVal = 0n;
        while (out.length < total) {
          const tag = readUvarSafe();
          const isRle = (tag & 1) === 1;
          const mIdx = tag >>> 1;
          if (mIdx >= dictLen) throw new Error('Bad mIdx');
          if (usedMask[mIdx] === 0) {
            if (mIdx !== nextExpectedNewIdx) throw new Error('Non-first-appearance dict order');
            usedMask[mIdx] = 1;
            nextExpectedNewIdx++;
          }
          const runLen = isRle ? readUvarSafe() : 1;
          if (isRle && runLen < 3) throw new Error('Non-minimal RLE < 3');
          if (out.length + runLen > total) throw new Error('Step count overflow');
          const dTs = BigInt(readUvarSafe());
          const dVal = BigInt(readZvarSafe());
          for (let k = 0; k < runLen; k++) {
            curTs += dTs;
            curVal += dVal;
            if (curTs > BigInt(Number.MAX_SAFE_INTEGER) || curVal < BigInt(Number.MIN_SAFE_INTEGER) || curVal > BigInt(Number.MAX_SAFE_INTEGER)) {
              throw new Error('Sample overflow');
            }
            out.push({ ts: Number(curTs), val: Number(curVal) || 0, metric: dict[mIdx] });
          }
        }
        if (nextExpectedNewIdx !== dictLen) throw new Error('Unused dict entry');
        if (pos !== bytes.length) throw new Error('Trailing bytes');
        return out;
      }
    `,
    runSmoke(mod, { VMUint8Array }) {
      const s = [
        { ts: 10, val: -5, metric: 'cpu' },
        { ts: 20, val: -10, metric: 'cpu' },
        { ts: 30, val: -15, metric: 'cpu' },
        { ts: 40, val: -20, metric: 'cpu' },
      ];
      const b = mod.encodeSeriesFrame(s);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.decodeSeriesFrame(new VMUint8Array(b)))), s);
    },
    verify(mod, { VMUint8Array }) {
      const ref = loadRef(this);
      const rng = mulberry32(305005);
      const metrics = ['cpu.load', 'mem/rss', '🚀', ''];
      for (let t = 0; t < 150; t++) {
        const len = t === 0 ? 0 : (1 + Math.floor(rng() * 14));
        let ts = Math.floor(rng() * 100);
        let val = Math.floor(rng() * 2001) - 1000;
        const samples = [];
        let k = 0;
        while (k < len) {
          const m = metrics[Math.floor(rng() * metrics.length)];
          if (rng() < 0.35 && len - k >= 3) {
            const run = 3 + Math.floor(rng() * Math.min(5, len - k - 2));
            const dt = Math.floor(rng() * 50);
            const dv = Math.floor(rng() * 41) - 20;
            for (let r = 0; r < run; r++) {
              ts += dt; val += dv;
              samples.push({ ts, val, metric: m });
              k++;
            }
          } else {
            ts += Math.floor(rng() * 500);
            val += (rng() < 0.15 ? 3000000000 : (Math.floor(rng() * 201) - 100));
            samples.push({ ts, val, metric: m });
            k++;
          }
        }
        const exp = ref.encodeSeriesFrame(samples);
        const got = mod.encodeSeriesFrame(samples);
        assert.ok(sameValue(got, exp), `TimeSeries wire mismatch ${t}`);
        const dec = mod.decodeSeriesFrame(new VMUint8Array(got));
        assert.ok(sameValue(dec, samples), `TimeSeries round-trip mismatch ${t}`);
      }
      // 40-point constant-stride series must compress under 30 bytes!
      const stride40 = Array.from({ length: 40 }, (_, idx) => ({ ts: 100 + idx * 10, val: -500 + idx * 3, metric: 'm' }));
      const comp40 = mod.encodeSeriesFrame(stride40);
      assert.ok(comp40.length < 30, `Expected RLE compression < 30B, got ${comp40.length}`);
      // Reject non-minimal varint, unused dict, bad RLE < 3, trailing byte
      const bads = [
        new VMUint8Array([0x54, 0x53, 0x80, 0x00, 0x00]), // non-minimal varint
        new VMUint8Array([0x54, 0x53, 0x01, 0x01, 0x61, 0x00]), // unused dict entry on 0 samples
        new VMUint8Array([...comp40, 0x00]), // trailing byte
      ];
      for (const bad of bads) assert.throws(() => mod.decodeSeriesFrame(bad));
    },
  },
];
