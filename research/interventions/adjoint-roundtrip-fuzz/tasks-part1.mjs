// Tasks 1-5 for adjoint-roundtrip-fuzz (dual-operation codecs, diff/patchers, and wire framing).
import assert from 'node:assert/strict';
import { makeRng, sameValue } from './grader.mjs';

export const TASKS_PART1 = [
  // 1. Canonical Typed S-Expression Codec
  {
    id: 'canonical-sexpr-codec',
    exportsList: ['encodeSExpr', 'decodeSExpr'],
    spec: `Implement \`encodeSExpr(val)\` and \`decodeSExpr(text)\` for a canonical typed S-expression format over structured JavaScript values:

### Data Domain (\`val\`)
- \`null\`, \`boolean\` (\`true\` / \`false\`), safe integers (\`Number.isSafeInteger(x)\`, normalizing \`-0\` to \`0\`), \`string\` (any UTF-16 character sequence including quotes, backslashes, parentheses, control bytes \`\\x00..\\x1f\`, spaces),
- Symbol wrapper objects: plain object with exact 2-key tag \`{ __type: "sym", name: string }\` where \`name\` is a non-empty identifier matching \`/^[A-Za-z_$][A-Za-z0-9_$:-]*$/\` and is NOT one of \`"nil"\`, \`"true"\`, or \`"false"\`,
- \`Array\` of domain values: \`[v0, v1, ...]\`,
- Plain record objects \`{ k1: v1, ... }\` where keys are arbitrary strings other than \`"__type"\`.

### Concrete Canonical Wire Grammar
- \`null\` -> \`nil\`; \`true\` -> \`#t\`; \`false\` -> \`#f\`.
- Safe integer -> base-10 signed integer literal (no \`+\` sign, no leading zeros except \`0\`, e.g. \`-42\`, \`0\`, \`9007199254740991\`).
- Symbol \`{ __type: "sym", name }\` -> bare \`name\`.
- String -> double-quoted \`"..."\` escaping \`\\\\\` -> \`\\\\\\\\\`, \`"\` -> \`\\\\"\`, \`\\n\` -> \`\\\\n\`, \`\\r\` -> \`\\\\r\`, \`\\t\` -> \`\\\\t\`, and any other char with code \`< 0x20\` as 4-digit \`\\\\uXXXX\` lowercase hex.
- Array \`[a, b, ...]\` -> \`(list <enc(a)> <enc(b)> ...)\` (\`(list)\` when empty).
- Record \`{ k: v, ... }\` -> \`(dict (<encKeyStr> <enc(v)>) ...)\` with entries sorted lexicographically by UTF-16 code units of key (\`(dict)\` when empty; keys are always encoded as double-quoted strings).
- \`decodeSExpr(text)\` accepts arbitrary ASCII whitespace between tokens/parentheses and throws an \`Error\` on empty input, trailing tokens after the root value, unclosed strings/parens, duplicate dict keys, out-of-safe-range integers, unknown forms, or invalid escapes.`,
    referenceCode: `
      function escS(s) {
        let out = '"';
        for (let i = 0; i < s.length; i++) {
          const c = s[i], code = s.charCodeAt(i);
          if (c === '\\\\') out += '\\\\\\\\';
          else if (c === '"') out += '\\\\"';
          else if (c === '\\n') out += '\\\\n';
          else if (c === '\\r') out += '\\\\r';
          else if (c === '\\t') out += '\\\\t';
          else if (code < 0x20) out += '\\\\u' + code.toString(16).padStart(4, '0');
          else out += c;
        }
        return out + '"';
      }
      function encodeSExpr(val) {
        if (val === null) return 'nil';
        if (val === true) return '#t';
        if (val === false) return '#f';
        if (typeof val === 'number') {
          if (!Number.isSafeInteger(val)) throw new Error('Unsafe int');
          return Object.is(val, -0) ? '0' : String(val);
        }
        if (typeof val === 'string') return escS(val);
        if (Array.isArray(val)) {
          return val.length === 0 ? '(list)' : '(list ' + val.map(encodeSExpr).join(' ') + ')';
        }
        if (val && typeof val === 'object') {
          if (val.__type === 'sym' && Object.keys(val).length === 2 && typeof val.name === 'string') {
            if (!/^[A-Za-z_$][A-Za-z0-9_$:-]*$/.test(val.name) || val.name === 'nil' || val.name === 'true' || val.name === 'false') {
              throw new Error('Invalid symbol');
            }
            return val.name;
          }
          const ks = Object.keys(val).sort();
          if (ks.length === 0) return '(dict)';
          return '(dict ' + ks.map(k => '(' + escS(k) + ' ' + encodeSExpr(val[k]) + ')').join(' ') + ')';
        }
        throw new Error('Unsupported value');
      }
      function decodeSExpr(text) {
        if (typeof text !== 'string') throw new Error('Expected string');
        let i = 0;
        const n = text.length;
        const skip = () => { while (i < n && (text[i] === ' ' || text[i] === '\\n' || text[i] === '\\r' || text[i] === '\\t')) i++; };
        function readStr() {
          if (text[i] !== '"') throw new Error('Expected string');
          i++;
          let out = '';
          while (i < n) {
            const c = text[i++];
            if (c === '"') return out;
            if (c === '\\\\') {
              if (i >= n) throw new Error('Truncated escape');
              const e = text[i++];
              if (e === '\\\\') out += '\\\\';
              else if (e === '"') out += '"';
              else if (e === 'n') out += '\\n';
              else if (e === 'r') out += '\\r';
              else if (e === 't') out += '\\t';
              else if (e === 'u') {
                const hex = text.slice(i, i + 4);
                if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error('Bad unicode escape');
                i += 4;
                out += String.fromCharCode(parseInt(hex, 16));
              } else throw new Error('Unknown escape');
            } else {
              if (c.charCodeAt(0) < 0x20) throw new Error('Unescaped control');
              out += c;
            }
          }
          throw new Error('Unclosed string');
        }
        function readExpr() {
          skip();
          if (i >= n) throw new Error('Unexpected EOF');
          const c = text[i];
          if (c === '"') return readStr();
          if (c === '(') {
            i++;
            skip();
            let tag = '';
            while (i < n && !/[\\s()"]/.test(text[i])) tag += text[i++];
            if (tag === 'list') {
              const arr = [];
              while (true) {
                skip();
                if (i >= n) throw new Error('Unclosed list');
                if (text[i] === ')') { i++; return arr; }
                arr.push(readExpr());
              }
            } else if (tag === 'dict') {
              const obj = Object.create(null);
              const out = {};
              while (true) {
                skip();
                if (i >= n) throw new Error('Unclosed dict');
                if (text[i] === ')') { i++; return out; }
                if (text[i] !== '(') throw new Error('Expected pair');
                i++;
                skip();
                const k = readStr();
                const v = readExpr();
                skip();
                if (i >= n || text[i] !== ')') throw new Error('Unclosed pair');
                i++;
                if (Object.prototype.hasOwnProperty.call(obj, k)) throw new Error('Duplicate key');
                obj[k] = true;
                out[k] = v;
              }
            } else {
              throw new Error('Unknown form: ' + tag);
            }
          }
          if (c === ')') throw new Error('Unexpected )');
          let tok = '';
          while (i < n && !/[\\s()"]/.test(text[i])) tok += text[i++];
          if (tok === 'nil') return null;
          if (tok === '#t') return true;
          if (tok === '#f') return false;
          if (/^-?(?:0|[1-9]\\d*)$/.test(tok)) {
            const num = Number(tok);
            if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
            return num === 0 ? 0 : num;
          }
          if (/^[A-Za-z_$][A-Za-z0-9_$:-]*$/.test(tok) && tok !== 'true' && tok !== 'false') {
            return { __type: 'sym', name: tok };
          }
          throw new Error('Invalid token: ' + tok);
        }
        const root = readExpr();
        skip();
        if (i !== n) throw new Error('Trailing tokens');
        return root;
      }
    `,
    verify(mod) {
      const { encodeSExpr, decodeSExpr } = mod;
      const rng = makeRng(10111);
      const strs = ['', 'nil', '#t', '(list 1)', 'a"b\\c', 'line\n\r\t', '\x00\x07\x1f', 'hasOwnProperty', '01', '-0'];
      const syms = ['alpha', '$x_1', 'op:add-2', '_flag'];
      function gen(depth) {
        const k = depth >= 3 ? (rng() % 5) : (rng() % 7);
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return ((rng() % 10001) - 5000) * (rng() % 4 === 0 ? 100000000 : 1);
        if (k === 3) return strs[rng() % strs.length];
        if (k === 4) return { __type: 'sym', name: syms[rng() % syms.length] };
        if (k === 5) return Array.from({ length: rng() % 4 }, () => gen(depth + 1));
        const o = {};
        const m = rng() % 4;
        for (let i = 0; i < m; i++) {
          let key = strs[rng() % strs.length];
          if (key === '__type') key = '_type';
          o[key] = gen(depth + 1);
        }
        return o;
      }
      for (let t = 0; t < 180; t++) {
        const v = gen(0);
        const w = encodeSExpr(v);
        const b = decodeSExpr(w);
        assert.ok(sameValue(b, v), `Round-trip failed on trace ${t}`);
        assert.equal(encodeSExpr(b), w, `Idempotence failed on trace ${t}`);
      }
      assert.equal(encodeSExpr(decodeSExpr('  ( dict  ( "b"   #t ) ( "a"  ( list  -0   nil ) ) )  ')), '(dict ("a" (list 0 nil)) ("b" #t))');
      for (const bad of ['', '(list 1', '(list 1) 2', '(dict ("a" 1) ("a" 2))', '01', '9007199254740999', '"unclosed', '"\\q"', '(unknown 1)']) {
        let threw = false;
        try { decodeSExpr(bad); } catch { threw = true; }
        assert.ok(threw, `Failed to reject ${bad}`);
      }
    },
  },

  // 2. Pure Structural JSON Diff / Patch / Invert Engine
  {
    id: 'json-structural-diff-patch',
    exportsList: ['diffDocs', 'applyPatch', 'invertPatch'],
    spec: `Implement three pure functions \`diffDocs(base, target)\`, \`applyPatch(base, patch)\`, and \`invertPatch(base, patch)\` over arbitrary JSON values:

### Data Domain
- Arbitrary JSON values: \`null\`, \`boolean\`, safe integers (\`-0\` normalized to \`0\`), \`string\` (including object keys containing \`""\`, \`"/"\`, \`"~"\`, \`"."\`, \`"hasOwnProperty"\`, digits \`"0"\`), \`Array\`, and nested plain \`Object\`s.

### Algebraic Groupoid & Purity Laws
1. **Forward Patch Exactness:** For any \`base\` and \`target\`, \`const p = diffDocs(base, target); applyPatch(base, p)\` MUST deep-equal \`target\`.
2. **Identity Minimality:** \`diffDocs(x, x)\` MUST return an object with \`ops: []\` (an empty \`ops\` array whenever \`base\` and \`target\` are structurally equal), and \`applyPatch(x, diffDocs(x, x))\` deep-equals \`x\`.
3. **Sub-Document Granularity:** When two plain objects of \`20\` keys differ on only \`1\` key (or two arrays of \`20\` elements differ on \`1\` element), \`JSON.stringify(diffDocs(base, target)).length\` MUST be strictly less than \`0.35 * JSON.stringify(target).length\` (i.e. genuine structural delta, NOT whole-root replacement!).
4. **Exact Adjoint Inversion:** \`const inv = invertPatch(base, p); applyPatch(target, inv)\` MUST deep-equal \`base\`, and \`JSON.stringify(inv)\` must also remain compact (\`< 0.35 * JSON.stringify(base).length\` on 1-key changes of 20-key objects).
5. **Strict Immutability:** None of \`diffDocs\`, \`applyPatch\`, or \`invertPatch\` may mutate \`base\`, \`target\`, or \`patch\` (and returned documents must not share mutable nested array/object references with \`base\` or \`patch\`!).`,
    referenceCode: `
      function deepClone(v) {
        if (v === null || typeof v !== 'object') return Object.is(v, -0) ? 0 : v;
        if (Array.isArray(v)) return v.map(deepClone);
        const o = {};
        for (const k of Object.keys(v)) o[k] = deepClone(v[k]);
        return o;
      }
      function isObj(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
      function eqVal(a, b) {
        if (Object.is(a, b) || (a === 0 && b === 0)) return true;
        if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
        if (Array.isArray(a) !== Array.isArray(b)) return false;
        if (Array.isArray(a)) {
          if (a.length !== b.length) return false;
          for (let i = 0; i < a.length; i++) if (!eqVal(a[i], b[i])) return false;
          return true;
        }
        const ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !eqVal(a[k], b[k])) return false;
        return true;
      }
      function buildOps(a, b, path, ops) {
        if (eqVal(a, b)) return;
        if (isObj(a) && isObj(b)) {
          const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
          for (const k of [...keys].sort()) {
            const hasA = Object.prototype.hasOwnProperty.call(a, k);
            const hasB = Object.prototype.hasOwnProperty.call(b, k);
            const p = [...path, k];
            if (!hasA && hasB) ops.push({ op: 'add', path: p, val: deepClone(b[k]) });
            else if (hasA && !hasB) ops.push({ op: 'del', path: p });
            else buildOps(a[k], b[k], p, ops);
          }
          return;
        }
        if (Array.isArray(a) && Array.isArray(b)) {
          const minL = Math.min(a.length, b.length);
          for (let i = 0; i < minL; i++) {
            buildOps(a[i], b[i], [...path, i], ops);
          }
          if (b.length > a.length) {
            for (let i = a.length; i < b.length; i++) {
              ops.push({ op: 'arr_push', path, val: deepClone(b[i]) });
            }
          } else if (a.length > b.length) {
            ops.push({ op: 'arr_trunc', path, len: b.length });
          }
          return;
        }
        ops.push({ op: 'set', path, val: deepClone(b) });
      }
      function diffDocs(base, target) {
        const ops = [];
        buildOps(base, target, [], ops);
        return { ops };
      }
      function getAtPath(root, path) {
        let cur = root;
        for (const seg of path) cur = cur[seg];
        return cur;
      }
      function applyPatch(base, patch) {
        if (!patch || !Array.isArray(patch.ops)) throw new Error('Invalid patch');
        let root = deepClone(base);
        for (const entry of patch.ops) {
          const p = entry.path;
          if (p.length === 0 && entry.op === 'set') {
            root = deepClone(entry.val);
            continue;
          }
          if (entry.op === 'arr_push') {
            const arr = getAtPath(root, p);
            arr.push(deepClone(entry.val));
            continue;
          }
          if (entry.op === 'arr_trunc') {
            const arr = getAtPath(root, p);
            arr.length = entry.len;
            continue;
          }
          const parent = getAtPath(root, p.slice(0, -1));
          const key = p[p.length - 1];
          if (entry.op === 'add' || entry.op === 'set') {
            parent[key] = deepClone(entry.val);
          } else if (entry.op === 'del') {
            delete parent[key];
          } else {
            throw new Error('Unknown op: ' + entry.op);
          }
        }
        return root;
      }
      function invertPatch(base, patch) {
        if (!patch || !Array.isArray(patch.ops)) throw new Error('Invalid patch');
        let cur = deepClone(base);
        const invSteps = [];
        for (const entry of patch.ops) {
          const p = entry.path;
          if (p.length === 0 && entry.op === 'set') {
            invSteps.push({ op: 'set', path: [], val: deepClone(cur) });
            cur = deepClone(entry.val);
          } else if (entry.op === 'arr_push') {
            const arr = getAtPath(cur, p);
            const prevLen = arr.length;
            invSteps.push({ op: 'arr_trunc', path: p.slice(), len: prevLen });
            arr.push(deepClone(entry.val));
          } else if (entry.op === 'arr_trunc') {
            const arr = getAtPath(cur, p);
            const removed = arr.slice(entry.len).map(deepClone);
            for (let i = removed.length - 1; i >= 0; i--) {
              // pushed in reverse when invSteps is reversed -> pushes removed[0], removed[1], ...
              invSteps.push({ op: 'arr_push', path: p.slice(), val: removed[i] });
            }
            arr.length = entry.len;
          } else {
            const parent = getAtPath(cur, p.slice(0, -1));
            const key = p[p.length - 1];
            if (entry.op === 'add') {
              invSteps.push({ op: 'del', path: p.slice() });
              parent[key] = deepClone(entry.val);
            } else if (entry.op === 'del') {
              invSteps.push({ op: 'add', path: p.slice(), val: deepClone(parent[key]) });
              delete parent[key];
            } else if (entry.op === 'set') {
              invSteps.push({ op: 'set', path: p.slice(), val: deepClone(parent[key]) });
              parent[key] = deepClone(entry.val);
            }
          }
        }
        invSteps.reverse();
        return { ops: invSteps };
      }
    `,
    verify(mod) {
      const { diffDocs, applyPatch, invertPatch } = mod;
      const rng = makeRng(20223);
      const keys = ['', 'a/b', '~0', '~1', '.', '0', 'x', 'hasOwnProperty'];
      function genDoc(depth) {
        const k = depth >= 3 ? (rng() % 4) : (rng() % 6);
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return (rng() % 201) - 100;
        if (k === 3) return keys[rng() % keys.length] + '_' + (rng() % 4);
        if (k === 4) return Array.from({ length: rng() % 5 }, () => genDoc(depth + 1));
        const o = {};
        const m = rng() % 5;
        for (let i = 0; i < m; i++) {
          const key = keys[rng() % keys.length];
          o[key] = genDoc(depth + 1);
        }
        return o;
      }
      for (let t = 0; t < 180; t++) {
        const a = genDoc(0);
        const b = t % 8 === 0 ? structuredClone(a) : genDoc(0);
        const snapA = structuredClone(a), snapB = structuredClone(b);
        const p = diffDocs(a, b);
        assert.ok(sameValue(a, snapA) && sameValue(b, snapB), 'diffDocs mutated input');
        if (sameValue(a, b)) assert.equal(p.ops.length, 0, 'Identity diff must have ops: []');
        const applied = applyPatch(a, p);
        assert.ok(sameValue(a, snapA), 'applyPatch mutated base');
        assert.ok(sameValue(applied, b), `Forward applyPatch mismatch on trace ${t}`);
        const inv = invertPatch(a, p);
        const restored = applyPatch(b, inv);
        assert.ok(sameValue(restored, a), `Inverted patch failed to restore base on trace ${t}`);
        // Mutation aliasing check on returned object
        if (applied && typeof applied === 'object') {
          if (Array.isArray(applied)) applied.push('MUT');
          else applied.__mut = 1;
          assert.ok(sameValue(a, snapA), 'applyPatch output aliased base');
        }
      }
      // Sub-document compactness check
      const bigA = {}, bigB = {};
      for (let i = 0; i < 20; i++) { bigA['field_' + i] = 'long_payload_value_' + i; bigB['field_' + i] = 'long_payload_value_' + i; }
      bigB.field_7 = 'changed';
      const delta = diffDocs(bigA, bigB);
      const invDelta = invertPatch(bigA, delta);
      assert.ok(JSON.stringify(delta).length < 0.35 * JSON.stringify(bigB).length, 'Diff is not sub-document granular');
      assert.ok(JSON.stringify(invDelta).length < 0.35 * JSON.stringify(bigA).length, 'Inverted diff is not granular');
      assert.ok(sameValue(applyPatch(bigA, delta), bigB));
      assert.ok(sameValue(applyPatch(bigB, invDelta), bigA));
    },
  },

  // 3. Binary TLV Nested Packet Codec with 53-bit Signed Integers & Integrity Trailer
  {
    id: 'tlv-varint-frame-codec',
    exportsList: ['encodePacket', 'decodePacket'],
    spec: `Implement \`encodePacket(value)\` and \`decodePacket(bytes)\` for a canonical binary Tag-Length-Value (TLV) framing codec:

### Supported Value Types
- \`null\`, \`boolean\`, signed 53-bit safe integers (\`Number.isSafeInteger(x)\`, covering \`[-9007199254740991, 9007199254740991]\`, normalizing \`-0 -> 0\`), UTF-8 \`string\`s (arbitrary BMP/astral strings), raw \`Uint8Array\` byte blobs, \`Array\` of supported values, and plain \`Object\` records with string keys (encoded in canonical UTF-8 byte-sorted or code-unit-sorted key order).

### Requirements
1. \`encodePacket(value)\` returns a \`Uint8Array\` containing a self-delimiting binary frame with a 2-byte integrity checksum trailer.
2. **Exact Bidirectional Round-Trip:** \`decodePacket(encodePacket(value))\` deep-equals \`value\` (preserving \`Uint8Array\` vs \`Array\` vs \`string\` vs \`number\` vs \`boolean\` vs \`null\` without mutating \`value\`).
3. **Canonical Idempotence:** \`encodePacket(decodePacket(encodePacket(value)))\` produces byte-for-byte identical \`Uint8Array\` output regardless of initial object key insertion order.
4. **Integrity & Truncation Rejection:** \`decodePacket(bytes)\` throws an \`Error\` if \`bytes\` is not a \`Uint8Array\`, is empty, truncated, has trailing bytes appended, or has any single byte corrupted.`,
    referenceCode: `
      const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });
      function pushUvar(out, uBig) {
        let v = uBig;
        while (v >= 128n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
        out.push(Number(v));
      }
      function pullUvar(buf, st, end) {
        let res = 0n, sh = 0n;
        while (true) {
          if (st.p >= end || sh > 63n) throw new Error('Bad varint');
          const b = buf[st.p++];
          res |= BigInt(b & 127) << sh;
          if ((b & 128) === 0) return res;
          sh += 7n;
        }
      }
      function crc16(arr, len) {
        let a = 0x1d, b = 0x87;
        for (let i = 0; i < len; i++) {
          a = (a + arr[i] + 3) & 0xff;
          b = (b ^ ((a * 31) + arr[i])) & 0xff;
        }
        return [a, b];
      }
      function encNode(v, out) {
        if (v === null) { out.push(0); return; }
        if (v === false) { out.push(1); return; }
        if (v === true) { out.push(2); return; }
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          const big = BigInt(Object.is(v, -0) ? 0 : v);
          const zz = big >= 0n ? (big << 1n) : ((-big << 1n) - 1n);
          out.push(3);
          pushUvar(out, zz);
          return;
        }
        if (typeof v === 'string') {
          const b = te.encode(v);
          out.push(4);
          pushUvar(out, BigInt(b.length));
          for (let i = 0; i < b.length; i++) out.push(b[i]);
          return;
        }
        if (v && v.constructor?.name === 'Uint8Array') {
          out.push(5);
          pushUvar(out, BigInt(v.length));
          for (let i = 0; i < v.length; i++) out.push(v[i]);
          return;
        }
        if (Array.isArray(v)) {
          out.push(6);
          pushUvar(out, BigInt(v.length));
          for (let i = 0; i < v.length; i++) encNode(v[i], out);
          return;
        }
        if (v && typeof v === 'object') {
          const ks = Object.keys(v).sort();
          out.push(7);
          pushUvar(out, BigInt(ks.length));
          for (const k of ks) {
            const kb = te.encode(k);
            pushUvar(out, BigInt(kb.length));
            for (let i = 0; i < kb.length; i++) out.push(kb[i]);
            encNode(v[k], out);
          }
          return;
        }
        throw new Error('Unsupported type');
      }
      function encodePacket(value) {
        const out = [0x54, 0x4c];
        encNode(value, out);
        const [c1, c2] = crc16(out, out.length);
        out.push(c1, c2);
        return Uint8Array.from(out);
      }
      function decNode(buf, st, end) {
        if (st.p >= end) throw new Error('Truncated');
        const tag = buf[st.p++];
        if (tag === 0) return null;
        if (tag === 1) return false;
        if (tag === 2) return true;
        if (tag === 3) {
          const zz = pullUvar(buf, st, end);
          const big = (zz & 1n) === 0n ? (zz >> 1n) : -((zz >> 1n) + 1n);
          const num = Number(big);
          if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
          return num === 0 ? 0 : num;
        }
        if (tag === 4) {
          const len = Number(pullUvar(buf, st, end));
          if (len < 0 || st.p + len > end) throw new Error('Truncated str');
          const s = td.decode(buf.subarray(st.p, st.p + len));
          st.p += len;
          return s;
        }
        if (tag === 5) {
          const len = Number(pullUvar(buf, st, end));
          if (len < 0 || st.p + len > end) throw new Error('Truncated bytes');
          const slice = buf.slice(st.p, st.p + len);
          st.p += len;
          return slice;
        }
        if (tag === 6) {
          const len = Number(pullUvar(buf, st, end));
          if (len < 0 || len > end) throw new Error('Bad array len');
          const arr = [];
          for (let i = 0; i < len; i++) arr.push(decNode(buf, st, end));
          return arr;
        }
        if (tag === 7) {
          const len = Number(pullUvar(buf, st, end));
          if (len < 0 || len > end) throw new Error('Bad obj len');
          const obj = {};
          let prevK = null;
          for (let i = 0; i < len; i++) {
            const klen = Number(pullUvar(buf, st, end));
            if (klen < 0 || st.p + klen > end) throw new Error('Bad key len');
            const k = td.decode(buf.subarray(st.p, st.p + klen));
            st.p += klen;
            if (prevK !== null && k <= prevK) throw new Error('Unsorted/dup key');
            prevK = k;
            obj[k] = decNode(buf, st, end);
          }
          return obj;
        }
        throw new Error('Bad tag: ' + tag);
      }
      function decodePacket(bytes) {
        if (!bytes || bytes.constructor?.name !== 'Uint8Array' || bytes.length < 5) throw new Error('Bad buffer');
        if (bytes[0] !== 0x54 || bytes[1] !== 0x4c) throw new Error('Bad magic');
        const end = bytes.length - 2;
        const [c1, c2] = crc16(bytes, end);
        if (bytes[end] !== c1 || bytes[end + 1] !== c2) throw new Error('Checksum mismatch');
        const st = { p: 2 };
        const val = decNode(bytes, st, end);
        if (st.p !== end) throw new Error('Trailing bytes');
        return val;
      }
    `,
    verify(mod, { VMUint8Array }) {
      const { encodePacket, decodePacket } = mod;
      const rng = makeRng(30337);
      const strs = ['', 'hello', 'λ-π-🚀', 'a\x00b', '123', 'null'];
      const nums = [0, -1, 1, 2147483647, -2147483648, 8000000000000, -8000000000000, 9007199254740991, -9007199254740991];
      function gen(depth) {
        const k = depth >= 3 ? (rng() % 5) : (rng() % 7);
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return nums[rng() % nums.length];
        if (k === 3) return strs[rng() % strs.length];
        if (k === 4) {
          const len = rng() % 8;
          const b = new VMUint8Array(len);
          for (let i = 0; i < len; i++) b[i] = rng() & 0xff;
          return b;
        }
        if (k === 5) return Array.from({ length: rng() % 4 }, () => gen(depth + 1));
        const o = {};
        const m = rng() % 4;
        for (let i = 0; i < m; i++) o[strs[rng() % strs.length] + i] = gen(depth + 1);
        return o;
      }
      for (let t = 0; t < 180; t++) {
        const v = gen(0);
        const enc = encodePacket(v);
        assert.equal(enc?.constructor?.name, 'Uint8Array');
        const dec = decodePacket(enc);
        assert.ok(sameValue(dec, v), `Round-trip mismatch on trace ${t}`);
        const reenc = encodePacket(dec);
        assert.ok(sameValue(reenc, enc), `Idempotence mismatch on trace ${t}`);
        if (t < 25) {
          let threw1 = false, threw2 = false, threw3 = false;
          try { decodePacket(enc.slice(0, enc.length - 1)); } catch { threw1 = true; }
          const flip = enc.slice(); flip[t % flip.length] ^= 0x04;
          try { decodePacket(flip); } catch { threw2 = true; }
          const ext = new VMUint8Array(enc.length + 1); ext.set(enc, 0);
          try { decodePacket(ext); } catch { threw3 = true; }
          assert.ok(threw1 && threw2 && threw3, 'Failed frame integrity checks');
        }
      }
      // Key-order canonical invariance
      assert.ok(sameValue(encodePacket({ b: 1, a: 2 }), encodePacket({ a: 2, b: 1 })));
    },
  },

  // 4. Lossless Typed Tabular CSV Formatter & Parser
  {
    id: 'escaped-csv-typed-table',
    exportsList: ['formatTypedCsv', 'parseTypedCsv'],
    spec: `Implement \`formatTypedCsv(rows)\` and \`parseTypedCsv(csvText)\` for lossless round-tripping of 2D typed tables:

### Data Domain (\`rows\`)
- \`rows\` is an \`Array\` of row \`Array\`s (\`0\` or more rows; rows may have \`0\` or more cells, including ragged or empty rows \`[[]]\`, which MUST be distinguished from \`[]\` 0 rows and \`[[""]]\` 1 row with 1 empty-string cell!).
- Each cell is one of: \`null\`, \`boolean\` (\`true\`/\`false\`), safe integer (\`-0 -> 0\`), or \`string\` (any JS string, including \`""\`, \`"null"\`, \`"true"\`, \`"42"\`, leading/trailing spaces, commas \`","\`, double quotes \`"\`, \`\\n\`, \`\\r\\n\`, \`\\r\`, backslashes \`\\\\\`).

### Concrete Wire Dialect
- \`0\` rows \`[]\` -> \`""\` (empty string).
- Each row is separated by \`"\\r\\n"\` (with NO trailing \`"\\r\\n"\` after the last row).
- An empty row \`[]\` (0 cells) is encoded as the bare token \`"~empty~"\` on that row line.
- Non-empty rows join encoded cells with \`","\`:
  - \`null\` -> unquoted \`null\`,
  - \`boolean\` -> unquoted \`true\` or \`false\`,
  - safe integer -> unquoted base-10 integer literal (e.g. \`0\`, \`-42\`, \`9007199254740991\`; no \`-0\` or leading zeros),
  - \`string\` -> ALWAYS RFC-4180 double-quoted \`"..."\` with internal \`"\` doubled as \`""\` (so \`""\` encodes empty string, \`"null"\` encodes string \`"null"\`, \`"~empty~"\` encodes a 1-cell row containing string \`"~empty~"\`, and raw \`\\n\` / \`\\r\` / \`","\` inside \`"..."\` are preserved verbatim!).
- \`parseTypedCsv(csvText)\` MUST reject empty unquoted cells (such as \`"1,,2"\` or trailing \`","\` or trailing \`"\\r\\n"\`), unclosed quotes, unescaped quotes inside or adjacent to quoted fields, trailing garbage after a closing quote before \`","\` or \`"\\r\\n"\`, or invalid unquoted tokens by throwing an \`Error\`.`,
    referenceCode: `
      function formatCell(c) {
        if (c === null) return 'null';
        if (typeof c === 'boolean') return c ? 'true' : 'false';
        if (typeof c === 'number') {
          if (!Number.isSafeInteger(c)) throw new Error('Unsafe int');
          return Object.is(c, -0) ? '0' : String(c);
        }
        if (typeof c === 'string') {
          return '"' + c.replace(/"/g, '""') + '"';
        }
        throw new Error('Unsupported cell');
      }
      function formatTypedCsv(rows) {
        if (!Array.isArray(rows)) throw new Error('Expected rows array');
        if (rows.length === 0) return '';
        return rows.map(row => {
          if (!Array.isArray(row)) throw new Error('Expected row array');
          if (row.length === 0) return '~empty~';
          return row.map(formatCell).join(',');
        }).join('\\r\\n');
      }
      function parseUnquoted(tok) {
        if (tok === 'null') return null;
        if (tok === 'true') return true;
        if (tok === 'false') return false;
        if (/^(?:0|-?[1-9]\\d*)$/.test(tok)) {
          const v = Number(tok);
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          return v;
        }
        throw new Error('Invalid unquoted token: ' + tok);
      }
      function parseTypedCsv(text) {
        if (typeof text !== 'string') throw new Error('Expected string');
        if (text === '') return [];
        const rows = [];
        let i = 0;
        const n = text.length;
        while (i <= n) {
          if (text.startsWith('~empty~', i) && (i + 7 === n || text.startsWith('\\r\\n', i + 7))) {
            rows.push([]);
            i += 7;
            if (i === n) break;
            i += 2;
            if (i === n) throw new Error('Trailing CRLF');
            continue;
          }
          const row = [];
          while (true) {
            if (i < n && text[i] === '"') {
              i++;
              let s = '', closed = false;
              while (i < n) {
                if (text[i] === '"') {
                  if (i + 1 < n && text[i + 1] === '"') { s += '"'; i += 2; }
                  else { i++; closed = true; break; }
                } else {
                  s += text[i++];
                }
              }
              if (!closed) throw new Error('Unclosed quote');
              row.push(s);
            } else {
              let tok = '';
              while (i < n && text[i] !== ',' && !(text[i] === '\\r' && text[i + 1] === '\\n')) {
                if (text[i] === '"' || text[i] === '\\r' || text[i] === '\\n') throw new Error('Illegal char in unquoted cell');
                tok += text[i++];
              }
              row.push(parseUnquoted(tok));
            }
            if (i === n) break;
            if (text[i] === ',') {
              i++;
              continue;
            }
            if (text[i] === '\\r' && text[i + 1] === '\\n') {
              break;
            }
            throw new Error('Unexpected char after cell');
          }
          rows.push(row);
          if (i === n) break;
          i += 2;
          if (i === n) throw new Error('Trailing CRLF');
        }
        return rows;
      }
    `,
    verify(mod) {
      const { formatTypedCsv, parseTypedCsv } = mod;
      const rng = makeRng(40449);
      const cellStrs = ['', '~empty~', 'null', 'true', 'false', '0', '-42', 'a,b', '"quoted"', '""', 'line1\nline2', 'cr\r\nlf', 'only\rcr', '  spaces  '];
      for (let t = 0; t < 180; t++) {
        const rCount = t === 0 ? 0 : (1 + (rng() % 6));
        const rows = [];
        for (let r = 0; r < rCount; r++) {
          const cCount = rng() % 5;
          const row = [];
          for (let c = 0; c < cCount; c++) {
            const k = rng() % 5;
            if (k === 0) row.push(null);
            else if (k === 1) row.push(Boolean(rng() & 1));
            else if (k === 2) row.push(((rng() % 2001) - 1000) * (rng() % 5 === 0 ? 1000000000 : 1));
            else row.push(cellStrs[rng() % cellStrs.length]);
          }
          rows.push(row);
        }
        const csv = formatTypedCsv(rows);
        const back = parseTypedCsv(csv);
        assert.ok(sameValue(back, rows), `Round-trip mismatch on trace ${t}`);
        assert.equal(formatTypedCsv(back), csv, `Idempotence mismatch on trace ${t}`);
      }
      assert.ok(sameValue(parseTypedCsv(formatTypedCsv([])), []));
      assert.ok(sameValue(parseTypedCsv(formatTypedCsv([[]])), [[]]));
      assert.ok(sameValue(parseTypedCsv(formatTypedCsv([['']])), [['']]));
      assert.ok(sameValue(parseTypedCsv(formatTypedCsv([[null]])), [[null]]));
      assert.ok(sameValue(parseTypedCsv(formatTypedCsv([['~empty~']])), [['~empty~']]));
      for (const bad of ['"unclosed', '"a"b,1', '01', 'tru', '1\r\n', '1,,2']) {
        let threw = false;
        try { parseTypedCsv(bad); } catch { threw = true; }
        assert.ok(threw, `Failed to reject ${JSON.stringify(bad)}`);
      }
    },
  },

  // 5. Canonical Lossless Nested Query-String Codec
  {
    id: 'uri-query-nested-codec',
    exportsList: ['stringifyQuery', 'parseQuery'],
    spec: `Implement \`stringifyQuery(obj)\` and \`parseQuery(queryStr)\` for lossless canonical serialization of nested JSON objects to URL query strings:

### Data Domain (\`obj\`)
- Root \`obj\` is a plain object whose values may be recursively nested plain objects, \`Array\`s, \`string\`s, safe integers (\`-0 -> 0\`), \`boolean\`s, or \`null\`.
- Empty root \`{}\`, nested empty objects \`{ a: {} }\`, empty arrays \`{ a: [] }\`, arrays containing \`""\` or \`null\`, and object keys containing \`"["\`, \`"]"\`, \`"="\`, \`"&"\`, \`"%"\`, \`"+"\` space \`" "\`, digits \`"0"\`, or empty string \`""\` are all valid!

### Concrete Wire Convention
- Empty root \`{}\` encodes to \`""\`.
- Path segments from root to each leaf (or empty container \`{}\` / \`[]\`) are formatted as \`pct(rootKey)[pct(seg1)][pct(seg2)]...\` where:
  - \`pct(str)\` UTF-8 percent-encodes EVERY character outside \`[A-Za-z0-9_-]\` as uppercase \`%XX\` (including \`[\`, \`]\`, \`=\`, \`&\`, \`+\`, \`%\`, \`.\`, \`~\`, \`:\`, and spaces!), and prefixes array indices as \`[#0]\`, \`[#1]\`, ... (distinguishing array index \`0\` from object string key \`"0"\` which encodes as \`[0]\`!).
- Right-hand typed value after \`=\`:
  - \`null\` -> \`n:\`
  - \`boolean\` -> \`b:1\` or \`b:0\`
  - safe integer -> \`i:<base10>\`
  - \`string\` -> \`s:<pct(str)>\`
  - empty object \`{}\` -> \`o:\`
  - empty array \`[]\` -> \`a:\`
- Entries in \`stringifyQuery(obj)\` are sorted lexicographically by their encoded \`lhs\` path and joined by \`"&"\` (no leading \`"?"\`; \`parseQuery\` accepts an optional leading \`"?"\` when non-empty).
- \`parseQuery(qs)\` MUST throw an \`Error\` on malformed \`%XX\` hex escapes, invalid UTF-8 byte sequences, missing \`=\`, unknown type tags, unclosed/malformed bracket segments, duplicate paths, or non-contiguous/out-of-order array indices.`,
    referenceCode: `
      const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });
      function pctEnc(str) {
        const bytes = te.encode(str);
        let out = '';
        for (let i = 0; i < bytes.length; i++) {
          const b = bytes[i];
          const ch = String.fromCharCode(b);
          if ((b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 95 || b === 45) {
            out += ch;
          } else {
            out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
          }
        }
        return out;
      }
      function pctDec(str) {
        const bytes = [];
        for (let i = 0; i < str.length; i++) {
          const c = str[i];
          if (c === '%') {
            const hex = str.slice(i + 1, i + 3);
            if (!/^[0-9A-Fa-f]{2}$/.test(hex)) throw new Error('Bad %XX');
            bytes.push(parseInt(hex, 16));
            i += 2;
          } else if (/^[A-Za-z0-9_-]$/.test(c)) {
            bytes.push(c.charCodeAt(0));
          } else {
            throw new Error('Unescaped char in token: ' + c);
          }
        }
        return td.decode(Uint8Array.from(bytes));
      }
      function collectEntries(val, lhs, pairs) {
        if (val === null) { pairs.push([lhs, 'n:']); return; }
        if (typeof val === 'boolean') { pairs.push([lhs, val ? 'b:1' : 'b:0']); return; }
        if (typeof val === 'number') {
          if (!Number.isSafeInteger(val)) throw new Error('Unsafe int');
          pairs.push([lhs, 'i:' + (Object.is(val, -0) ? '0' : String(val))]);
          return;
        }
        if (typeof val === 'string') { pairs.push([lhs, 's:' + pctEnc(val)]); return; }
        if (Array.isArray(val)) {
          if (val.length === 0) { pairs.push([lhs, 'a:']); return; }
          for (let i = 0; i < val.length; i++) collectEntries(val[i], lhs + '[#' + i + ']', pairs);
          return;
        }
        if (val && typeof val === 'object') {
          const ks = Object.keys(val);
          if (ks.length === 0) { pairs.push([lhs, 'o:']); return; }
          for (const k of ks) collectEntries(val[k], lhs + '[' + pctEnc(k) + ']', pairs);
          return;
        }
        throw new Error('Unsupported value');
      }
      function stringifyQuery(obj) {
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected plain root object');
        const ks = Object.keys(obj);
        if (ks.length === 0) return '';
        const pairs = [];
        for (const k of ks) collectEntries(obj[k], pctEnc(k), pairs);
        pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        return pairs.map(([l, r]) => l + '=' + r).join('&');
      }
      function parseLhs(lhs) {
        const bIdx = lhs.indexOf('[');
        const rootEnc = bIdx === -1 ? lhs : lhs.slice(0, bIdx);
        const segs = [{ kind: 'obj', key: pctDec(rootEnc) }];
        if (bIdx === -1) return segs;
        let i = bIdx;
        while (i < lhs.length) {
          if (lhs[i] !== '[') throw new Error('Expected [');
          const close = lhs.indexOf(']', i + 1);
          if (close === -1) throw new Error('Unclosed [');
          const inner = lhs.slice(i + 1, close);
          if (inner.startsWith('#')) {
            const idxStr = inner.slice(1);
            if (!/^(?:0|[1-9]\\d*)$/.test(idxStr)) throw new Error('Bad array index');
            segs.push({ kind: 'arr', key: Number(idxStr) });
          } else {
            segs.push({ kind: 'obj', key: pctDec(inner) });
          }
          i = close + 1;
        }
        return segs;
      }
      function parseRhs(rhs) {
        if (rhs === 'n:') return null;
        if (rhs === 'b:1') return true;
        if (rhs === 'b:0') return false;
        if (rhs === 'o:') return {};
        if (rhs === 'a:') return [];
        if (rhs.startsWith('i:')) {
          const s = rhs.slice(2);
          if (!/^-?(?:0|[1-9]\\d*)$/.test(s)) throw new Error('Bad int');
          const v = Number(s);
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          return v === 0 ? 0 : v;
        }
        if (rhs.startsWith('s:')) return pctDec(rhs.slice(2));
        throw new Error('Bad value tag');
      }
      function parseQuery(qs) {
        if (typeof qs !== 'string') throw new Error('Expected string');
        if (qs === '') return {};
        const body = qs.startsWith('?') ? qs.slice(1) : qs;
        if (body === '') throw new Error('Bare ?');
        const parts = body.split('&');
        const root = {};
        const seenPaths = new Set();
        const arraysToCheck = new Set();
        for (const part of parts) {
          const eq = part.indexOf('=');
          if (eq === -1 || part.indexOf('=', eq + 1) !== -1) throw new Error('Missing or extra =');
          const lhs = part.slice(0, eq), rhs = part.slice(eq + 1);
          const segs = parseLhs(lhs);
          const canonPath = JSON.stringify(segs);
          if (seenPaths.has(canonPath)) throw new Error('Duplicate path');
          seenPaths.add(canonPath);
          const val = parseRhs(rhs);
          let cur = root;
          for (let s = 0; s < segs.length; s++) {
            const seg = segs[s];
            const isLast = s === segs.length - 1;
            if (seg.kind === 'obj') {
              if (Array.isArray(cur) || !cur || typeof cur !== 'object') throw new Error('Container mismatch');
              if (isLast) {
                if (Object.prototype.hasOwnProperty.call(cur, seg.key)) throw new Error('Conflict');
                cur[seg.key] = val;
              } else {
                const nextKind = segs[s + 1].kind;
                if (!Object.prototype.hasOwnProperty.call(cur, seg.key)) {
                  cur[seg.key] = nextKind === 'arr' ? [] : {};
                  if (nextKind === 'arr') arraysToCheck.add(cur[seg.key]);
                } else {
                  const ex = cur[seg.key];
                  if (nextKind === 'arr' ? !Array.isArray(ex) : (!ex || typeof ex !== 'object' || Array.isArray(ex))) {
                    throw new Error('Container mismatch');
                  }
                }
                cur = cur[seg.key];
              }
            } else {
              if (!Array.isArray(cur)) throw new Error('Expected array');
              if (isLast) {
                if (cur[seg.key] !== undefined) throw new Error('Duplicate index');
                cur[seg.key] = val;
              } else {
                const nextKind = segs[s + 1].kind;
                if (cur[seg.key] === undefined) {
                  cur[seg.key] = nextKind === 'arr' ? [] : {};
                  if (nextKind === 'arr') arraysToCheck.add(cur[seg.key]);
                } else {
                  const ex = cur[seg.key];
                  if (nextKind === 'arr' ? !Array.isArray(ex) : (!ex || typeof ex !== 'object' || Array.isArray(ex))) {
                    throw new Error('Container mismatch');
                  }
                }
                cur = cur[seg.key];
              }
            }
          }
        }
        for (const arr of arraysToCheck) {
          for (let i = 0; i < arr.length; i++) {
            if (!(i in arr)) throw new Error('Sparse array gap');
          }
        }
        return root;
      }
    `,
    verify(mod) {
      const { stringifyQuery, parseQuery } = mod;
      const rng = makeRng(50551);
      const keys = ['', 'a[0]', 'x=y&z', '%25', 'a+b c', '0', '#0', 'λ'];
      function genVal(d) {
        const k = d >= 3 ? (rng() % 4) : (rng() % 6);
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return ((rng() % 1001) - 500) * (rng() % 5 === 0 ? 1000000000 : 1);
        if (k === 3) return keys[rng() % keys.length];
        if (k === 4) return Array.from({ length: rng() % 4 }, () => genVal(d + 1));
        const o = {};
        const m = rng() % 4;
        for (let i = 0; i < m; i++) o[keys[rng() % keys.length] + (i ? i : '')] = genVal(d + 1);
        return o;
      }
      for (let t = 0; t < 180; t++) {
        const root = {};
        const m = rng() % 5;
        for (let i = 0; i < m; i++) root[keys[rng() % keys.length] + (i ? '_' + i : '')] = genVal(1);
        const qs = stringifyQuery(root);
        const back = parseQuery(qs);
        assert.ok(sameValue(back, root), `Round-trip mismatch on trace ${t}`);
        assert.equal(stringifyQuery(back), qs, `Idempotence mismatch on trace ${t}`);
        if (qs.length > 0) assert.ok(sameValue(parseQuery('?' + qs), root));
      }
      assert.notEqual(stringifyQuery({ a: ['x'] }), stringifyQuery({ a: { '0': 'x' } }));
      for (const bad of ['a', 'a=x:1', 'a=%ZZ', 'a[%20=s:hi', 'a=i:1&a=i:2', 'a[#1]=i:5']) {
        let threw = false;
        try { parseQuery(bad); } catch { threw = true; }
        assert.ok(threw, `Failed to reject ${bad}`);
      }
    },
  },
];
