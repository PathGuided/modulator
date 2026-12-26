// Tasks 6-10 for adjoint-roundtrip-fuzz (LZ77 byte framing, filter DSL AST, serialized text diff/patch, extended Bencode, bidirectional URL router).
import assert from 'node:assert/strict';
import { makeRng, sameValue } from './grader.mjs';

export const TASKS_PART2 = [
  // 6. Sliding-Window LZ77 + Escape-Byte Binary Compressor & Decompressor
  {
    id: 'lz-backref-byte-codec',
    exportsList: ['compressBytes', 'decompressBytes'],
    spec: `Implement \`compressBytes(input)\` and \`decompressBytes(frame)\` over \`Uint8Array\` buffers using the following concrete escape-framed LZ77 wire format:

### Concrete Wire Format
- \`input\` must be a \`Uint8Array\` (0 or more arbitrary bytes \`0x00..0xff\`).
- Every encoded frame begins with 2 magic bytes \`[0x4c, 0x5a]\`, followed by zero or more encoded tokens, followed by a 1-byte rolling checksum trailer \`chk\`:
  - **Literal byte \`b !== 0xff\`:** emitted directly as 1 byte \`[b]\`.
  - **Escaped literal \`0xff\`:** emitted as 2 bytes \`[0xff, 0x00]\`.
  - **Back-reference match (\`len\` in \`4..258\`, backward distance \`dist\` in \`1..4095\` bytes behind the current output position):** emitted as 4 bytes \`[0xff, len - 3, (dist >> 8) & 0x0f, dist & 0xff]\` (note \`len - 3\` is in \`1..255\`, never \`0x00\`). Overlapping run-length matches where \`dist < len\` are valid and copy byte-by-byte from the already-decoded output prefix!
  - **Trailer checksum \`chk\`:** \`let chk = 0x5a; for (let i = 0; i < bodyLen; i++) chk = (Math.imul(chk, 33) ^ frame[i]) & 0xff;\` computed over all preceding frame bytes (including the 2 magic bytes).

### Laws & Compression Requirements
1. **Exact Round-Trip:** \`decompressBytes(compressBytes(u8))\` returns a new \`Uint8Array\` byte-for-byte equal to \`u8\` without mutating \`u8\`.
2. **Deterministic Re-Compression Idempotence:** \`compressBytes(decompressBytes(compressBytes(u8)))\` is byte-for-byte identical to \`compressBytes(u8)\`.
3. **Genuine Compression:** On a 2,000-byte repetitive \`Uint8Array\`, \`compressBytes(u8).length\` MUST be strictly less than \`0.35 * u8.length\`.
4. **Corruption & Bounds Rejection:** \`decompressBytes(frame)\` MUST throw an \`Error\` if \`frame\` is not a \`Uint8Array\`, has length \`< 3\`, bad magic bytes, bad checksum, truncated \`0xff\` token, nonzero high nibble \`(frame[pos + 2] & 0xf0) !== 0\`, \`dist === 0\`, or \`dist > currentDecodedLength\`.`,
    referenceCode: `
      function calcChk(arr, len) {
        let chk = 0x5a;
        for (let i = 0; i < len; i++) chk = (Math.imul(chk, 33) ^ arr[i]) & 0xff;
        return chk;
      }
      function compressBytes(input) {
        if (!input || input.constructor?.name !== 'Uint8Array') throw new Error('Expected Uint8Array');
        const n = input.length;
        const out = [0x4c, 0x5a];
        const head = new Int32Array(65536).fill(-1);
        const prev = new Int32Array(n).fill(-1);
        const hash3 = (p) => ((input[p] << 8) ^ (input[p + 1] << 4) ^ input[p + 2]) & 0xffff;
        let i = 0;
        while (i < n) {
          let bestLen = 0, bestDist = 0;
          if (i + 4 <= n) {
            const h = hash3(i);
            let cand = head[h];
            let steps = 0;
            const maxLen = Math.min(258, n - i);
            while (cand !== -1 && (i - cand) <= 4095 && steps < 48) {
              steps++;
              if (input[cand + bestLen] === input[i + bestLen]) {
                let l = 0;
                while (l < maxLen && input[cand + l] === input[i + l]) l++;
                if (l >= 4 && l > bestLen) {
                  bestLen = l;
                  bestDist = i - cand;
                  if (l === maxLen) break;
                }
              }
              cand = prev[cand];
            }
          }
          if (bestLen >= 4) {
            out.push(0xff, bestLen - 3, (bestDist >> 8) & 0x0f, bestDist & 0xff);
            for (let k = 0; k < bestLen; k++) {
              if (i + k + 3 <= n) {
                const hk = hash3(i + k);
                prev[i + k] = head[hk];
                head[hk] = i + k;
              }
            }
            i += bestLen;
          } else {
            if (i + 3 <= n) {
              const h = hash3(i);
              prev[i] = head[h];
              head[h] = i;
            }
            const b = input[i++];
            if (b === 0xff) out.push(0xff, 0x00);
            else out.push(b);
          }
        }
        out.push(calcChk(out, out.length));
        return Uint8Array.from(out);
      }
      function decompressBytes(frame) {
        if (!frame || frame.constructor?.name !== 'Uint8Array' || frame.length < 3) throw new Error('Invalid frame');
        if (frame[0] !== 0x4c || frame[1] !== 0x5a) throw new Error('Bad magic');
        const end = frame.length - 1;
        if (calcChk(frame, end) !== frame[end]) throw new Error('Bad checksum');
        const out = [];
        let p = 2;
        while (p < end) {
          const b = frame[p++];
          if (b !== 0xff) {
            out.push(b);
          } else {
            if (p >= end) throw new Error('Truncated escape');
            const code = frame[p++];
            if (code === 0x00) {
              out.push(0xff);
            } else {
              if (p + 1 >= end) throw new Error('Truncated backref');
              const hi = frame[p++], lo = frame[p++];
              if ((hi & 0xf0) !== 0) throw new Error('Invalid dist flags');
              const dist = ((hi & 0x0f) << 8) | lo;
              const len = code + 3;
              if (dist === 0 || dist > out.length) throw new Error('Out-of-bounds backref');
              const start = out.length - dist;
              for (let k = 0; k < len; k++) out.push(out[start + k]);
            }
          }
        }
        return Uint8Array.from(out);
      }
    `,
    verify(mod, { VMUint8Array }) {
      const { compressBytes, decompressBytes } = mod;
      const rng = makeRng(60661);
      for (let t = 0; t < 180; t++) {
        const len = t === 0 ? 0 : (rng() % 180);
        const buf = new VMUint8Array(len);
        const mode = t % 4;
        for (let i = 0; i < len; i++) {
          if (mode === 0) buf[i] = (rng() % 5 === 0) ? 0xff : (rng() & 0xff);
          else if (mode === 1) buf[i] = (i % 7 === 0) ? 0xff : (65 + (i % 4));
          else if (mode === 2) buf[i] = (rng() % 3 === 0) ? 0xff : (rng() % 3);
          else buf[i] = i > 8 && (rng() % 2 === 0) ? buf[i - (1 + (rng() % 6))] : (rng() & 0xff);
        }
        const snap = buf.slice();
        const c1 = compressBytes(buf);
        assert.equal(c1?.constructor?.name, 'Uint8Array');
        assert.ok(sameValue(buf, snap), 'compressBytes mutated input');
        const d1 = decompressBytes(c1);
        assert.ok(sameValue(d1, buf), `LZ round-trip mismatch on trace ${t}`);
        const c2 = compressBytes(d1);
        assert.ok(sameValue(c2, c1), `LZ re-compression idempotence failed on trace ${t}`);
      }
      // Explicit overlapping dist < len hand-crafted frame verification:
      // Emit 'A', then backref len=10, dist=1 -> 'AAAAAAAAAAA' (11 'A's), plus literal 0xff
      const handBody = [0x4c, 0x5a, 0x41, 0xff, 10 - 3, 0x00, 0x01, 0xff, 0x00];
      let chk = 0x5a;
      for (const b of handBody) chk = (Math.imul(chk, 33) ^ b) & 0xff;
      const handFrame = new VMUint8Array([...handBody, chk]);
      const handExpected = new VMUint8Array([...Array(11).fill(0x41), 0xff]);
      assert.ok(sameValue(decompressBytes(handFrame), handExpected), 'Failed overlapping dist < len backref decode');

      // Repetitive 2,000-byte compression bound check
      const rep = new VMUint8Array(2000);
      for (let i = 0; i < 2000; i++) rep[i] = i % 19 === 0 ? 0xff : ((i * 7) % 13);
      const repComp = compressBytes(rep);
      assert.ok(repComp.length < 0.35 * rep.length, `Insufficient compression: ${repComp.length} vs ${rep.length}`);
      assert.ok(sameValue(decompressBytes(repComp), rep));

      // Malformed frames rejection
      const badBodies = [
        [0x4c, 0x5a, 0xff], // truncated escape
        [0x4c, 0x5a, 0xff, 2, 0x00, 0x00], // dist === 0
        [0x4c, 0x5a, 0x41, 0xff, 2, 0x00, 0x02], // dist > decoded len
        [0x4c, 0x5a, 0x41, 0xff, 2, 0x10, 0x01], // nonzero high nibble
      ];
      for (const body of badBodies) {
        let c = 0x5a;
        for (const b of body) c = (Math.imul(c, 33) ^ b) & 0xff;
        let threw = false;
        try { decompressBytes(new VMUint8Array([...body, c])); } catch { threw = true; }
        assert.ok(threw, 'Failed to reject malformed LZ frame');
      }
      let badChkThrew = false;
      try { decompressBytes(new VMUint8Array([0x4c, 0x5a, 0x41, 0x00])); } catch { badChkThrew = true; }
      assert.ok(badChkThrew, 'Failed to reject bad checksum');
    },
  },

  // 7. Precedence-Aware Boolean & Comparison Filter DSL Codec
  {
    id: 'filter-query-dsl-codec',
    exportsList: ['formatFilterAst', 'parseFilterAst'],
    spec: `Implement \`formatFilterAst(ast)\` and \`parseFilterAst(expr)\` for a precedence-aware Boolean & comparison query DSL:

### AST Node Domain
1. **Comparison leaf:** \`{ op: "cmp", field: string, cmp: "=" | "!=" | "<" | "<=" | ">" | ">=", value: Scalar }\`
2. **Membership leaf:** \`{ op: "in", field: string, values: Array<Scalar> }\` (\`values\` has \`0\` or more \`Scalar\`s)
3. **Unary negation:** \`{ op: "not", arg: AST }\`
4. **Binary conjunction / disjunction:** \`{ op: "and" | "or", left: AST, right: AST }\`
- \`field\` is any non-empty string (\`field.length >= 1\`).
- \`Scalar\` is \`null\`, \`boolean\`, safe integer (\`Number.isSafeInteger(x)\`, normalizing \`-0 -> 0\`), or \`string\`.

### Concrete Canonical Grammar & Precedence
- **Keywords** (\`AND\`, \`OR\`, \`NOT\`, \`IN\`, \`TRUE\`, \`FALSE\`, \`NULL\`) are parsed case-insensitively when unquoted, and ALWAYS formatted in uppercase.
- **Field identifiers (\`field\`):**
  - Formatted bare iff \`field\` matches \`/^[A-Za-z_][A-Za-z0-9_]*$/\` AND \`field.toUpperCase()\` is NOT one of \`AND\`, \`OR\`, \`NOT\`, \`IN\`, \`TRUE\`, \`FALSE\`, \`NULL\`.
  - Otherwise formatted inside backticks \`\\\`...\\\`\` escaping \`\\\\\` -> \`\\\\\\\\\`, \`\\\`\` -> \`\\\\\\\`\`, \`\\n\` -> \`\\\\n\`, \`\\r\` -> \`\\\\r\`, \`\\t\` -> \`\\\\t\`. (\`parseFilterAst\` accepts backtick-quoted identifiers for ANY non-empty field name, and \`formatFilterAst\` normalizes eligible identifiers to bare form).
- **Scalar literals:**
  - \`null\` -> \`NULL\`; \`true\` -> \`TRUE\`; \`false\` -> \`FALSE\`; safe integer -> base-10 signed integer (no leading zeros except \`0\`);
  - \`string\` -> single-quoted \`'...'\` escaping \`\\\\\` -> \`\\\\\\\\\`, \`'\` -> \`\\\\'\`, \`\\n\` -> \`\\\\n\`, \`\\r\` -> \`\\\\r\`, \`\\t\` -> \`\\\\t\`.
- **Leaf formatting:**
  - \`cmp\`: \`<field> <cmp> <scalar>\` (single spaces around \`<cmp>\`).
  - \`in\`: \`<field> IN (<v0>, <v1>, ...)\` (comma + single space; \`<field> IN ()\` when \`values\` is empty).
- **Operator Precedence & Associativity (highest to lowest):**
  1. Leaf predicates (\`cmp\`, \`in\`) and parenthesized \`(<expr>)\`
  2. Prefix \`NOT <expr>\` (right-associative: \`NOT NOT a = 1\` parses as \`not(not(cmp))\`)
  3. Infix \`<left> AND <right>\` (left-associative: \`a = 1 AND b = 2 AND c = 3\` parses as \`and(and(a, b), c)\`)
  4. Infix \`<left> OR <right>\` (left-associative: \`a = 1 OR b = 2 OR c = 3\` parses as \`or(or(a, b), c)\`)
- **Minimal Canonical Parentheses:** \`formatFilterAst(ast)\` emits parentheses ONLY when required to preserve the exact binary/unary AST structure (for example, right-nested \`and(a, and(b, c))\` MUST format as \`<a> AND (<b> AND <c>)\`, whereas left-nested \`and(and(a, b), c)\` formats without parentheses as \`<a> AND <b> AND <c>\`).
- \`parseFilterAst(expr)\` throws an \`Error\` on empty input, empty backtick field \`\\\`\\\`\`, syntax errors, trailing tokens, unknown operators, or unsafe integers.`,
    referenceCode: `
      const RESERVED = new Set(['AND', 'OR', 'NOT', 'IN', 'TRUE', 'FALSE', 'NULL']);
      function fmtField(f) {
        if (typeof f !== 'string' || f.length === 0) throw new Error('Invalid field');
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(f) && !RESERVED.has(f.toUpperCase())) return f;
        let out = '\`';
        for (let i = 0; i < f.length; i++) {
          const c = f[i];
          if (c === '\\\\') out += '\\\\\\\\';
          else if (c === '\`') out += '\\\\\`';
          else if (c === '\\n') out += '\\\\n';
          else if (c === '\\r') out += '\\\\r';
          else if (c === '\\t') out += '\\\\t';
          else out += c;
        }
        return out + '\`';
      }
      function fmtScalar(v) {
        if (v === null) return 'NULL';
        if (v === true) return 'TRUE';
        if (v === false) return 'FALSE';
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          return Object.is(v, -0) ? '0' : String(v);
        }
        if (typeof v === 'string') {
          let out = "'";
          for (let i = 0; i < v.length; i++) {
            const c = v[i];
            if (c === '\\\\') out += '\\\\\\\\';
            else if (c === "'") out += "\\\\'";
            else if (c === '\\n') out += '\\\\n';
            else if (c === '\\r') out += '\\\\r';
            else if (c === '\\t') out += '\\\\t';
            else out += c;
          }
          return out + "'";
        }
        throw new Error('Invalid scalar');
      }
      function prec(node) {
        if (node.op === 'or') return 1;
        if (node.op === 'and') return 2;
        if (node.op === 'not') return 3;
        if (node.op === 'cmp' || node.op === 'in') return 4;
        throw new Error('Unknown op');
      }
      function formatFilterAst(node) {
        if (!node || typeof node !== 'object') throw new Error('Invalid AST');
        if (node.op === 'cmp') {
          if (!['=', '!=', '<', '<=', '>', '>='].includes(node.cmp)) throw new Error('Bad cmp');
          return fmtField(node.field) + ' ' + node.cmp + ' ' + fmtScalar(node.value);
        }
        if (node.op === 'in') {
          if (!Array.isArray(node.values)) throw new Error('Bad values');
          return fmtField(node.field) + ' IN (' + node.values.map(fmtScalar).join(', ') + ')';
        }
        if (node.op === 'not') {
          const inner = formatFilterAst(node.arg);
          const need = prec(node.arg) < 3;
          return 'NOT ' + (need ? '(' + inner + ')' : inner);
        }
        if (node.op === 'and' || node.op === 'or') {
          const myP = prec(node);
          const lStr = formatFilterAst(node.left);
          const rStr = formatFilterAst(node.right);
          const needL = prec(node.left) < myP;
          const needR = prec(node.right) <= myP;
          return (needL ? '(' + lStr + ')' : lStr) + ' ' + node.op.toUpperCase() + ' ' + (needR ? '(' + rStr + ')' : rStr);
        }
        throw new Error('Unknown AST node');
      }
      function tokenize(src) {
        if (typeof src !== 'string') throw new Error('Expected string');
        const toks = [];
        let i = 0;
        const n = src.length;
        while (i < n) {
          const c = src[i];
          if (c === ' ' || c === '\\t' || c === '\\n' || c === '\\r') { i++; continue; }
          if (c === '(' || c === ')' || c === ',') { toks.push({ t: c }); i++; continue; }
          if (c === '=') { toks.push({ t: 'cmp', v: '=' }); i++; continue; }
          if (c === '!' && src[i + 1] === '=') { toks.push({ t: 'cmp', v: '!=' }); i += 2; continue; }
          if (c === '<') {
            if (src[i + 1] === '=') { toks.push({ t: 'cmp', v: '<=' }); i += 2; }
            else { toks.push({ t: 'cmp', v: '<' }); i++; }
            continue;
          }
          if (c === '>') {
            if (src[i + 1] === '=') { toks.push({ t: 'cmp', v: '>=' }); i += 2; }
            else { toks.push({ t: 'cmp', v: '>' }); i++; }
            continue;
          }
          if (c === '\`' || c === "'") {
            const q = c;
            i++;
            let s = '', closed = false;
            while (i < n) {
              const ch = src[i++];
              if (ch === q) { closed = true; break; }
              if (ch === '\\\\') {
                if (i >= n) throw new Error('Truncated escape');
                const e = src[i++];
                if (e === '\\\\') s += '\\\\';
                else if (e === q) s += q;
                else if (e === 'n') s += '\\n';
                else if (e === 'r') s += '\\r';
                else if (e === 't') s += '\\t';
                else throw new Error('Invalid escape');
              } else {
                s += ch;
              }
            }
            if (!closed) throw new Error('Unclosed quote');
            if (q === '\`') {
              if (s.length === 0) throw new Error('Empty field');
              toks.push({ t: 'ident', v: s });
            } else {
              toks.push({ t: 'str', v: s });
            }
            continue;
          }
          if (c === '-' || (c >= '0' && c <= '9')) {
            let numS = c;
            i++;
            while (i < n && src[i] >= '0' && src[i] <= '9') numS += src[i++];
            if (!/^-?(?:0|[1-9]\\d*)$/.test(numS)) throw new Error('Bad int literal');
            if (i < n && /[A-Za-z_]/.test(src[i])) throw new Error('Trailing ident after int');
            const num = Number(numS);
            if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
            toks.push({ t: 'num', v: num === 0 ? 0 : num });
            continue;
          }
          if (/[A-Za-z_]/.test(c)) {
            let w = c;
            i++;
            while (i < n && /[A-Za-z0-9_]/.test(src[i])) w += src[i++];
            const up = w.toUpperCase();
            if (RESERVED.has(up)) toks.push({ t: 'kw', v: up });
            else toks.push({ t: 'ident', v: w });
            continue;
          }
          throw new Error('Unexpected char: ' + c);
        }
        return toks;
      }
      function parseFilterAst(expr) {
        const toks = tokenize(expr);
        let p = 0;
        const peek = () => toks[p] || null;
        const eat = () => toks[p++];
        function parseScalar() {
          const tk = eat();
          if (!tk) throw new Error('Expected scalar');
          if (tk.t === 'str' || tk.t === 'num') return tk.v;
          if (tk.t === 'kw') {
            if (tk.v === 'NULL') return null;
            if (tk.v === 'TRUE') return true;
            if (tk.v === 'FALSE') return false;
          }
          throw new Error('Invalid scalar token');
        }
        function parsePrimary() {
          const tk = peek();
          if (!tk) throw new Error('Unexpected EOF');
          if (tk.t === '(') {
            eat();
            const inner = parseOr();
            const cl = eat();
            if (!cl || cl.t !== ')') throw new Error('Missing )');
            return inner;
          }
          if (tk.t === 'ident') {
            const field = eat().v;
            const opTk = eat();
            if (!opTk) throw new Error('Missing operator');
            if (opTk.t === 'cmp') {
              return { op: 'cmp', field, cmp: opTk.v, value: parseScalar() };
            }
            if (opTk.t === 'kw' && opTk.v === 'IN') {
              const lp = eat();
              if (!lp || lp.t !== '(') throw new Error('Expected (');
              const values = [];
              if (peek() && peek().t === ')') {
                eat();
              } else {
                while (true) {
                  values.push(parseScalar());
                  const sep = eat();
                  if (!sep) throw new Error('Unclosed IN list');
                  if (sep.t === ')') break;
                  if (sep.t !== ',') throw new Error('Expected ,');
                }
              }
              return { op: 'in', field, values };
            }
            throw new Error('Expected comparison or IN');
          }
          throw new Error('Unexpected token in primary');
        }
        function parseNot() {
          const tk = peek();
          if (tk && tk.t === 'kw' && tk.v === 'NOT') {
            eat();
            return { op: 'not', arg: parseNot() };
          }
          return parsePrimary();
        }
        function parseAnd() {
          let left = parseNot();
          while (peek() && peek().t === 'kw' && peek().v === 'AND') {
            eat();
            left = { op: 'and', left, right: parseNot() };
          }
          return left;
        }
        function parseOr() {
          let left = parseAnd();
          while (peek() && peek().t === 'kw' && peek().v === 'OR') {
            eat();
            left = { op: 'or', left, right: parseAnd() };
          }
          return left;
        }
        const ast = parseOr();
        if (p !== toks.length) throw new Error('Trailing tokens');
        return ast;
      }
    `,
    verify(mod) {
      const { formatFilterAst, parseFilterAst } = mod;
      const rng = makeRng(70777);
      const fields = ['age', 'user_id', 'AND', 'null', 'a.b', 'x`y\\z', 'space name', 'in', 'line\ncol'];
      const cmps = ['=', '!=', '<', '<=', '>', '>='];
      const strs = ['', 'AND', 'OR', 'NULL', "a'b\\c", 'line1\nline2\t\r', '01'];
      function genScalar() {
        const k = rng() % 5;
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return ((rng() % 2001) - 1000) * (rng() % 6 === 0 ? 100000000 : 1);
        return strs[rng() % strs.length];
      }
      function genAst(depth) {
        const k = depth >= 4 ? (rng() % 2) : (rng() % 5);
        if (k === 0) {
          return { op: 'cmp', field: fields[rng() % fields.length], cmp: cmps[rng() % cmps.length], value: genScalar() };
        }
        if (k === 1) {
          return { op: 'in', field: fields[rng() % fields.length], values: Array.from({ length: rng() % 4 }, genScalar) };
        }
        if (k === 2) return { op: 'not', arg: genAst(depth + 1) };
        if (k === 3) return { op: 'and', left: genAst(depth + 1), right: genAst(depth + 1) };
        return { op: 'or', left: genAst(depth + 1), right: genAst(depth + 1) };
      }
      for (let t = 0; t < 180; t++) {
        const ast = genAst(0);
        const text = formatFilterAst(ast);
        const parsed = parseFilterAst(text);
        assert.ok(sameValue(parsed, ast), `AST round-trip mismatch on trace ${t}: ${text}`);
        assert.equal(formatFilterAst(parsed), text, `Canonical idempotence mismatch on trace ${t}`);
      }
      // Associativity & minimal parens checks
      const a = { op: 'cmp', field: 'a', cmp: '=', value: 1 };
      const b = { op: 'cmp', field: 'b', cmp: '=', value: 2 };
      const c = { op: 'cmp', field: 'c', cmp: '=', value: 3 };
      assert.equal(formatFilterAst({ op: 'and', left: { op: 'and', left: a, right: b }, right: c }), 'a = 1 AND b = 2 AND c = 3');
      assert.equal(formatFilterAst({ op: 'and', left: a, right: { op: 'and', left: b, right: c } }), 'a = 1 AND (b = 2 AND c = 3)');
      assert.equal(formatFilterAst(parseFilterAst('`age` = 1 and not (b = true or `AND` in (\'x\'))')), 'age = 1 AND NOT (b = TRUE OR `AND` IN (\'x\'))');
      for (const bad of ['', '`` = 1', 'AND = 1', 'a = 01', 'a = 1 OR', '(a = 1', "a = 'unclosed", 'a == 1']) {
        let threw = false;
        try { parseFilterAst(bad); } catch { threw = true; }
        assert.ok(threw, `Failed to reject ${bad}`);
      }
    },
  },

  // 8. Length-Prefixed Serialized Text Diff / Patch / Invert Codec
  {
    id: 'serialized-text-diff-patch',
    exportsList: ['diffText', 'applyTextPatch', 'invertTextPatch'],
    spec: `Implement \`diffText(src, dst)\`, \`applyTextPatch(src, patchStr)\`, and \`invertTextPatch(patchStr)\` over arbitrary JavaScript strings using the following concrete length-prefixed edit-script format:

### Concrete \`PATCH1\` Wire Format
- Every valid \`patchStr\` starts with the header \`"PATCH1\\n"\`, followed by zero or more canonical edit records, each terminated by \`"\\n"\`:
  - **Keep \`n\` (\`n >= 1\`) matching UTF-16 code units:** \`"=" + n + "\\n"\`
  - **Delete exact \`src\` slice \`s\` (\`s.length >= 1\`):** \`"-" + s.length + ":" + s + "\\n"\`
  - **Insert exact \`dst\` slice \`s\` (\`s.length >= 1\`):** \`"+" + s.length + ":" + s + "\\n"\`
- Note: \`s.length\` is the exact UTF-16 string length of \`s\`, and \`s\` itself may contain arbitrary characters including \`"\\n"\`, \`"\\r\\n"\`, \`":"\`, \`"+"\`, \`"-"\`, and \`"="\`, followed immediately by the record-terminating \`"\\n"\`!
- **Canonical Hunk Ordering & Coalescing:** Consecutive \`"="\` records MUST be merged into one \`"="\` record; within any changed hunk between unchanged regions, there is at most one coalesced \`"-"\` record followed by at most one coalesced \`"+"\` record (\`"-"\` always precedes \`"+"\`).

### Algebraic Groupoid & Granularity Requirements
1. **Exact Forward Application:** \`applyTextPatch(src, diffText(src, dst)) === dst\` for all strings \`src, dst\`.
2. **Exact Source Verification:** \`applyTextPatch(src, patchStr)\` MUST verify that every \`"-"\` record's payload exactly matches \`src\` at the current cursor AND that the cursor reaches \`src.length\` at the end of \`patchStr\` (throwing an \`Error\` on any content mismatch, out-of-bounds keep/delete, malformed header/length/terminator, leading-zero or zero length, or non-canonical adjacent records).
3. **Patch-Only Groupoid Inversion:** \`invertTextPatch(patchStr)\` validates \`patchStr\`, swaps deletions and insertions while preserving canonical \`"-"\`-before-\`"+"\` hunk order, satisfies \`applyTextPatch(dst, invertTextPatch(diffText(src, dst))) === src\`, AND satisfies exact involution \`invertTextPatch(invertTextPatch(p)) === p\` for every canonical patch \`p\`!
4. **Compact Sub-Document Delta:** On a 40-line text (~1,200 chars) where 2 non-adjacent lines are edited, \`diffText(src, dst).length\` MUST be strictly less than \`0.25 * dst.length\`.`,
    referenceCode: `
      function parsePatchRecords(patchStr) {
        if (typeof patchStr !== 'string' || !patchStr.startsWith('PATCH1\\n')) throw new Error('Bad header');
        let i = 7;
        const n = patchStr.length;
        const recs = [];
        let prevKind = null;
        while (i < n) {
          const op = patchStr[i++];
          if (op === '=') {
            if (prevKind === '=') throw new Error('Uncoalesced =');
            const nl = patchStr.indexOf('\\n', i);
            if (nl === -1) throw new Error('Missing newline');
            const numS = patchStr.slice(i, nl);
            if (!/^[1-9]\\d*$/.test(numS)) throw new Error('Bad keep len');
            const count = Number(numS);
            if (!Number.isSafeInteger(count)) throw new Error('Unsafe len');
            recs.push({ op: '=', count });
            prevKind = '=';
            i = nl + 1;
          } else if (op === '-' || op === '+') {
            if (op === '-' && (prevKind === '-' || prevKind === '+')) throw new Error('Non-canonical - order');
            if (op === '+' && prevKind === '+') throw new Error('Uncoalesced +');
            const col = patchStr.indexOf(':', i);
            if (col === -1) throw new Error('Missing :');
            const numS = patchStr.slice(i, col);
            if (!/^[1-9]\\d*$/.test(numS)) throw new Error('Bad payload len');
            const len = Number(numS);
            if (!Number.isSafeInteger(len) || col + 1 + len >= n) throw new Error('Truncated payload');
            const payload = patchStr.slice(col + 1, col + 1 + len);
            if (patchStr[col + 1 + len] !== '\\n') throw new Error('Missing record newline');
            recs.push({ op, payload });
            prevKind = op;
            i = col + 1 + len + 1;
          } else {
            throw new Error('Unknown op: ' + op);
          }
        }
        return recs;
      }
      function serializeCanonical(rawSteps) {
        let out = 'PATCH1\\n';
        let idx = 0;
        while (idx < rawSteps.length) {
          if (rawSteps[idx].op === '=') {
            let total = 0;
            while (idx < rawSteps.length && rawSteps[idx].op === '=') {
              total += rawSteps[idx].count;
              idx++;
            }
            if (total > 0) out += '=' + total + '\\n';
          } else {
            let delS = '', insS = '';
            while (idx < rawSteps.length && rawSteps[idx].op !== '=') {
              if (rawSteps[idx].op === '-') delS += rawSteps[idx].payload;
              else insS += rawSteps[idx].payload;
              idx++;
            }
            if (delS === insS) {
              if (delS.length > 0) throw new Error('Unreduced identical hunk');
            }
            if (delS.length > 0) out += '-' + delS.length + ':' + delS + '\\n';
            if (insS.length > 0) out += '+' + insS.length + ':' + insS + '\\n';
          }
        }
        return out;
      }
      function splitTokens(s) {
        if (s.length === 0) return [];
        const parts = [];
        let start = 0;
        for (let i = 0; i < s.length; i++) {
          if (s[i] === '\\n') {
            parts.push(s.slice(start, i + 1));
            start = i + 1;
          }
        }
        if (start < s.length) parts.push(s.slice(start));
        return parts;
      }
      function diffText(src, dst) {
        if (typeof src !== 'string' || typeof dst !== 'string') throw new Error('Expected strings');
        if (src === dst) return src.length === 0 ? 'PATCH1\\n' : 'PATCH1\\n=' + src.length + '\\n';
        const a = splitTokens(src), b = splitTokens(dst);
        const m = a.length, k = b.length;
        // Line-token LCS with character prefix/suffix refinement inside changed hunks
        const dp = Array.from({ length: m + 1 }, () => new Int32Array(k + 1));
        for (let i = m - 1; i >= 0; i--) {
          for (let j = k - 1; j >= 0; j--) {
            dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
          }
        }
        const steps = [];
        function emitHunk(delS, insS) {
          let pre = 0;
          const minL = Math.min(delS.length, insS.length);
          while (pre < minL && delS[pre] === insS[pre]) pre++;
          let suf = 0;
          while (suf < (minL - pre) && delS[delS.length - 1 - suf] === insS[insS.length - 1 - suf]) suf++;
          if (pre > 0) steps.push({ op: '=', count: pre });
          const dMid = delS.slice(pre, delS.length - suf);
          const iMid = insS.slice(pre, insS.length - suf);
          if (dMid.length > 0) steps.push({ op: '-', payload: dMid });
          if (iMid.length > 0) steps.push({ op: '+', payload: iMid });
          if (suf > 0) steps.push({ op: '=', count: suf });
        }
        let i = 0, j = 0, delBuf = '', insBuf = '';
        while (i < m || j < k) {
          if (i < m && j < k && a[i] === b[j]) {
            if (delBuf.length > 0 || insBuf.length > 0) {
              emitHunk(delBuf, insBuf);
              delBuf = ''; insBuf = '';
            }
            steps.push({ op: '=', count: a[i].length });
            i++; j++;
          } else if (j < k && (i === m || dp[i][j + 1] >= dp[i + 1][j])) {
            insBuf += b[j++];
          } else {
            delBuf += a[i++];
          }
        }
        if (delBuf.length > 0 || insBuf.length > 0) emitHunk(delBuf, insBuf);
        return serializeCanonical(steps);
      }
      function applyTextPatch(src, patchStr) {
        if (typeof src !== 'string') throw new Error('Expected string');
        const recs = parsePatchRecords(patchStr);
        let cur = 0, out = '';
        for (const r of recs) {
          if (r.op === '=') {
            if (cur + r.count > src.length) throw new Error('Keep out of bounds');
            out += src.slice(cur, cur + r.count);
            cur += r.count;
          } else if (r.op === '-') {
            const len = r.payload.length;
            if (cur + len > src.length || src.slice(cur, cur + len) !== r.payload) {
              throw new Error('Delete slice mismatch');
            }
            cur += len;
          } else {
            out += r.payload;
          }
        }
        if (cur !== src.length) throw new Error('Unconsumed source suffix');
        return out;
      }
      function invertTextPatch(patchStr) {
        const recs = parsePatchRecords(patchStr);
        const swapped = recs.map(r => r.op === '=' ? r : { op: r.op === '-' ? '+' : '-', payload: r.payload });
        return serializeCanonical(swapped);
      }
    `,
    verify(mod) {
      const { diffText, applyTextPatch, invertTextPatch } = mod;
      const rng = makeRng(80887);
      const frags = ['', 'alpha\n', 'beta\r\n', '+3:fake\n', '-2:xy\n', '=10\n', 'colon:line\n', 'no-newline-tail'];
      function genText() {
        const len = rng() % 8;
        let s = '';
        for (let i = 0; i < len; i++) s += frags[rng() % frags.length];
        return s;
      }
      for (let t = 0; t < 180; t++) {
        const src = genText();
        const dst = t % 9 === 0 ? src : genText();
        const p = diffText(src, dst);
        assert.ok(p.startsWith('PATCH1\n'));
        assert.equal(applyTextPatch(src, p), dst, `Forward text patch mismatch on trace ${t}`);
        const inv = invertTextPatch(p);
        assert.equal(applyTextPatch(dst, inv), src, `Inverted text patch mismatch on trace ${t}`);
        assert.equal(invertTextPatch(inv), p, `Patch involution failed on trace ${t}`);
      }
      assert.equal(diffText('', ''), 'PATCH1\n');
      assert.equal(diffText('abc', 'abc'), 'PATCH1\n=3\n');

      // 40-line compactness test
      const linesA = Array.from({ length: 40 }, (_, i) => `line_${i}: payload_content_with_colons:and+signs-here_${i}`);
      const linesB = linesA.slice();
      linesB[9] = 'line_9: REPLACED_FIRST';
      linesB[31] = 'line_31: REPLACED_SECOND\nwith_extra_embedded_line';
      const bigA = linesA.join('\n'), bigB = linesB.join('\n');
      const compactP = diffText(bigA, bigB);
      assert.ok(compactP.length < 0.25 * bigB.length, `Text diff not granular: ${compactP.length} vs ${bigB.length}`);
      assert.equal(applyTextPatch(bigA, compactP), bigB);
      assert.equal(applyTextPatch(bigB, invertTextPatch(compactP)), bigA);

      // Rejection tests
      for (const [s, badP] of [
        ['abc', 'BAD\n=3\n'],
        ['abc', 'PATCH1\n=2\n'], // unconsumed suffix
        ['abc', 'PATCH1\n=4\n'], // out of bounds
        ['abc', 'PATCH1\n-3:abd\n'], // content mismatch
        ['abc', 'PATCH1\n=03\n'], // leading zero
        ['abc', 'PATCH1\n=1\n=2\n'], // uncoalesced =
        ['abc', 'PATCH1\n+1:x\n-3:abc\n'], // + before -
      ]) {
        let threw = false;
        try { applyTextPatch(s, badP); } catch { threw = true; }
        assert.ok(threw, `Failed to reject bad patch ${JSON.stringify(badP)}`);
      }
    },
  },

  // 9. Canonical Extended Binary Bencode Serializer & Deserializer
  {
    id: 'bencode-extended-codec',
    exportsList: ['encodeBencodeExt', 'decodeBencodeExt'],
    spec: `Implement \`encodeBencodeExt(val)\` and \`decodeBencodeExt(bytes)\` for a canonical binary Extended-Bencode format over \`Uint8Array\`:

### Supported Data Domain
- \`null\` -> single ASCII byte \`n\` (\`0x6e\`)
- \`boolean\` -> \`t\` (\`0x74\`) for \`true\`, \`f\` (\`0x66\`) for \`false\`
- Safe integers (\`Number.isSafeInteger(x)\`, normalizing \`-0 -> 0\`) -> \`i<base10>e\` (ASCII digits with optional \`-\`; \`decodeBencodeExt\` MUST reject \`i-0e\`, leading zeros like \`i01e\` or \`i-01e\`, empty \`ie\`, and values outside \`Number.isSafeInteger\`)
- Raw binary \`Uint8Array\` -> \`b<byteLength>:<rawBytes>\` (e.g. \`b0:\` for empty \`Uint8Array(0)\`)
- UTF-8 \`string\` -> \`s<utf8ByteLength>:<utf8Bytes>\` (where \`<utf8ByteLength>\` is the exact UTF-8 byte count, NOT UTF-16 \`str.length\`; \`decodeBencodeExt\` MUST reject invalid UTF-8 byte sequences and leading-zero lengths like \`s01:a\`)
- \`Array\` -> \`l<item0><item1>...e\`
- Plain \`Object\` -> \`d<key0><val0><key1><val1>...e\` where each key is encoded as \`s<utf8ByteLength>:<utf8Bytes>\`, and entries are sorted in **strictly ascending unsigned byte order of their UTF-8 key bytes** (\`a[i] < b[i]\` at first differing byte, or shorter byte array first). \`decodeBencodeExt\` MUST reject non-\`s\` keys, duplicate keys, or keys not in strictly ascending UTF-8 byte order, as well as truncated inputs or trailing bytes after the root value!`,
    referenceCode: `
      const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });
      function cmpBytes(a, b) {
        const m = Math.min(a.length, b.length);
        for (let i = 0; i < m; i++) if (a[i] !== b[i]) return a[i] - b[i];
        return a.length - b.length;
      }
      function pushAscii(out, str) {
        for (let i = 0; i < str.length; i++) out.push(str.charCodeAt(i));
      }
      function encVal(v, out) {
        if (v === null) { out.push(0x6e); return; }
        if (v === true) { out.push(0x74); return; }
        if (v === false) { out.push(0x66); return; }
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          pushAscii(out, 'i' + (Object.is(v, -0) ? '0' : String(v)) + 'e');
          return;
        }
        if (v && v.constructor?.name === 'Uint8Array') {
          pushAscii(out, 'b' + v.length + ':');
          for (let i = 0; i < v.length; i++) out.push(v[i]);
          return;
        }
        if (typeof v === 'string') {
          const ub = te.encode(v);
          pushAscii(out, 's' + ub.length + ':');
          for (let i = 0; i < ub.length; i++) out.push(ub[i]);
          return;
        }
        if (Array.isArray(v)) {
          out.push(0x6c);
          for (let i = 0; i < v.length; i++) encVal(v[i], out);
          out.push(0x65);
          return;
        }
        if (v && typeof v === 'object') {
          out.push(0x64);
          const entries = Object.keys(v).map(k => ({ k, kb: te.encode(k) }));
          entries.sort((x, y) => cmpBytes(x.kb, y.kb));
          for (const { k, kb } of entries) {
            pushAscii(out, 's' + kb.length + ':');
            for (let i = 0; i < kb.length; i++) out.push(kb[i]);
            encVal(v[k], out);
          }
          out.push(0x65);
          return;
        }
        throw new Error('Unsupported value');
      }
      function encodeBencodeExt(val) {
        const out = [];
        encVal(val, out);
        return Uint8Array.from(out);
      }
      function readLen(buf, st) {
        const col = buf.indexOf(0x3a, st.p);
        if (col === -1) throw new Error('Missing :');
        let numS = '';
        for (let i = st.p; i < col; i++) numS += String.fromCharCode(buf[i]);
        if (!/^(?:0|[1-9]\\d*)$/.test(numS)) throw new Error('Bad length');
        const len = Number(numS);
        if (!Number.isSafeInteger(len) || col + 1 + len > buf.length) throw new Error('Out-of-bounds length');
        st.p = col + 1;
        return len;
      }
      function decStrBytes(buf, st) {
        if (buf[st.p] !== 0x73) throw new Error('Expected string');
        st.p++;
        const len = readLen(buf, st);
        const slice = buf.subarray(st.p, st.p + len);
        st.p += len;
        const str = td.decode(slice);
        return { str, raw: slice };
      }
      function decVal(buf, st) {
        if (st.p >= buf.length) throw new Error('Unexpected EOF');
        const c = buf[st.p];
        if (c === 0x6e) { st.p++; return null; }
        if (c === 0x74) { st.p++; return true; }
        if (c === 0x66) { st.p++; return false; }
        if (c === 0x69) {
          st.p++;
          const end = buf.indexOf(0x65, st.p);
          if (end === -1) throw new Error('Unclosed int');
          let s = '';
          for (let i = st.p; i < end; i++) s += String.fromCharCode(buf[i]);
          if (!/^-?(?:0|[1-9]\\d*)$/.test(s) || s === '-0') throw new Error('Invalid int syntax');
          const num = Number(s);
          if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
          st.p = end + 1;
          return num === 0 ? 0 : num;
        }
        if (c === 0x62) {
          st.p++;
          const len = readLen(buf, st);
          const slice = buf.slice(st.p, st.p + len);
          st.p += len;
          return slice;
        }
        if (c === 0x73) {
          return decStrBytes(buf, st).str;
        }
        if (c === 0x6c) {
          st.p++;
          const arr = [];
          while (true) {
            if (st.p >= buf.length) throw new Error('Unclosed list');
            if (buf[st.p] === 0x65) { st.p++; return arr; }
            arr.push(decVal(buf, st));
          }
        }
        if (c === 0x64) {
          st.p++;
          const obj = {};
          let prevRaw = null;
          while (true) {
            if (st.p >= buf.length) throw new Error('Unclosed dict');
            if (buf[st.p] === 0x65) { st.p++; return obj; }
            const { str, raw } = decStrBytes(buf, st);
            if (prevRaw !== null && cmpBytes(prevRaw, raw) >= 0) throw new Error('Unsorted or duplicate dict key');
            prevRaw = raw;
            obj[str] = decVal(buf, st);
          }
        }
        throw new Error('Invalid tag byte: ' + c);
      }
      function decodeBencodeExt(bytes) {
        if (!bytes || bytes.constructor?.name !== 'Uint8Array' || bytes.length === 0) throw new Error('Invalid input');
        const st = { p: 0 };
        const val = decVal(bytes, st);
        if (st.p !== bytes.length) throw new Error('Trailing bytes');
        return val;
      }
    `,
    verify(mod, { VMUint8Array }) {
      const { encodeBencodeExt, decodeBencodeExt } = mod;
      const rng = makeRng(90991);
      const strs = ['', 'a', 'λ-π', '🚀🔥', '\uffff', '', '0:e', 'i42e', 'hasOwnProperty'];
      const ints = [0, -1, 1, 42, -999999, 9007199254740991, -9007199254740991];
      function gen(d) {
        const k = d >= 3 ? (rng() % 5) : (rng() % 7);
        if (k === 0) return null;
        if (k === 1) return Boolean(rng() & 1);
        if (k === 2) return ints[rng() % ints.length];
        if (k === 3) return strs[rng() % strs.length];
        if (k === 4) {
          const len = rng() % 7;
          const b = new VMUint8Array(len);
          for (let i = 0; i < len; i++) b[i] = rng() & 0xff;
          return b;
        }
        if (k === 5) return Array.from({ length: rng() % 4 }, () => gen(d + 1));
        const o = {};
        const m = rng() % 4;
        for (let i = 0; i < m; i++) o[strs[rng() % strs.length] + (i || '')] = gen(d + 1);
        return o;
      }
      for (let t = 0; t < 180; t++) {
        const v = gen(0);
        const enc = encodeBencodeExt(v);
        assert.equal(enc?.constructor?.name, 'Uint8Array');
        const dec = decodeBencodeExt(enc);
        assert.ok(sameValue(dec, v), `Extended Bencode round-trip failed on trace ${t}`);
        const re = encodeBencodeExt(dec);
        assert.ok(sameValue(re, enc), `Extended Bencode idempotence failed on trace ${t}`);
      }
      // Check UTF-8 byte order vs UTF-16 order ('\uffff' is EF BF BF < '🚀' F0 9F 9A 80)
      const dictEnc = encodeBencodeExt({ '🚀': 1, '\uffff': 2 });
      assert.ok(sameValue(decodeBencodeExt(dictEnc), { '\uffff': 2, '🚀': 1 }));

      const te = new TextEncoder();
      const badInputs = [
        te.encode('i-0e'),
        te.encode('i01e'),
        te.encode('i-01e'),
        te.encode('ie'),
        te.encode('i9007199254740999e'),
        te.encode('s01:a'),
        te.encode('ds1:bi1es1:ai2ee'), // unsorted keys
        te.encode('ds1:ai1es1:ai2ee'), // duplicate keys
        te.encode('db1:ai1ee'), // non-s key
        te.encode('i1ei2e'), // trailing bytes
        new VMUint8Array([0x73, 0x31, 0x3a, 0xff]), // invalid UTF-8 in s1:\xff
      ];
      for (const bad of badInputs) {
        let threw = false;
        try { decodeBencodeExt(new VMUint8Array(bad)); } catch { threw = true; }
        assert.ok(threw, 'Failed to reject invalid Bencode input');
      }
    },
  },

  // 10. Bidirectional Typed & Wildcard URL Path Template Router Codec
  {
    id: 'path-template-router-codec',
    exportsList: ['compileRoute', 'formatRoute', 'matchRoute'],
    spec: `Implement \`compileRoute(pattern)\`, \`formatRoute(compiled, params)\`, and \`matchRoute(compiled, path)\` for a bidirectional URL path template router:

### Route Pattern Grammar (\`compileRoute(pattern)\`)
- \`pattern\` must be a string starting with \`"/"\`: either root \`"/"\` (0 segments) or \`"/seg1/seg2/..."\` with non-empty segments and NO trailing slash.
- Each segment is one of:
  1. **Literal segment** (does not start with \`":"\` or \`"*"\`, and contains no \`"%"\`): matched literally against the decoded path segment and formatted with segment percent-encoding.
  2. **Required string param \`:name\`** (\`name\` matches \`/^[A-Za-z_][A-Za-z0-9_]*$/\`): binds a **non-empty** \`string\` (\`val.length >= 1\`).
  3. **Safe integer param \`:name(int)\`**: binds a safe integer \`number\` (\`-0 -> 0\`), formatted/matched as canonical base-10 \`/^(?:0|-?[1-9]\\d*)$/\`.
  4. **Optional trailing string param \`:name?\`** (valid ONLY as the final segment): binds either \`null\` (when the trailing segment is omitted; \`formatRoute\` also accepts \`undefined\` and normalizes so \`matchRoute\` returns \`null\`) OR a non-empty \`string\`.
  5. **Wildcard tail \`*name\`** (valid ONLY as the final segment): binds an \`Array\` of \`0\` or more **non-empty** \`string\`s (\`string[]\`), consuming all remaining path segments (\`[]\` when 0 tail segments remain).
- \`compileRoute(pattern)\` MUST throw an \`Error\` on missing leading \`"/"\`, trailing \`"/"\` on non-root patterns, empty \`"//"\` segments, malformed parameter syntax, duplicate parameter names, or \`:name?\` / \`*name\` appearing before the final segment.

### Segment Percent-Encoding & Bidirectional Laws
- **Segment Encoding:** \`formatRoute(compiled, params)\` UTF-8 percent-encodes every character outside \`[A-Za-z0-9._~-]\` within each segment as uppercase \`%XX\` (including \`"/"\`, \`"%"\`, \`":"\`, \`"*"\`, \`"?"\`, \`"#"\`, and spaces!), so a single string parameter containing \`"a/b%25c?d"\` formats into a single path segment \`"a%2Fb%2525c%3Fd"\` without splitting across \`"/"\`!
- \`formatRoute\` throws an \`Error\` if a required parameter is missing, if a string/optional/wildcard segment is \`""\` or wrong type, or if an \`(int)\` param is not a safe integer.
- \`matchRoute(compiled, path)\` splits \`path\` on raw \`"/"\` BEFORE UTF-8 percent-decoding each segment! It returns a plain object \`{ ...params }\` on a valid match, or \`null\` if \`path\` does not match (including missing leading \`"/"\`, trailing \`"/"\` on non-root paths, empty \`"//"\` segments, malformed \`%XX\` hex escapes, invalid UTF-8 bytes, or invalid \`:name(int)\` literals like \`01\` or \`-0\`).`,
    referenceCode: `
      const te = new TextEncoder(), td = new TextDecoder('utf-8', { fatal: true });
      function encSeg(str) {
        const bytes = te.encode(str);
        let out = '';
        for (let i = 0; i < bytes.length; i++) {
          const b = bytes[i];
          const ch = String.fromCharCode(b);
          if (/[A-Za-z0-9._~-]/.test(ch)) out += ch;
          else out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
        }
        return out;
      }
      function decSeg(raw) {
        const bytes = [];
        for (let i = 0; i < raw.length; i++) {
          const c = raw[i];
          if (c === '%') {
            const hex = raw.slice(i + 1, i + 3);
            if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return null;
            bytes.push(parseInt(hex, 16));
            i += 2;
          } else {
            const code = raw.charCodeAt(i);
            if (code >= 0x80) {
              const ub = te.encode(c);
              for (const b of ub) bytes.push(b);
            } else {
              bytes.push(code);
            }
          }
        }
        try {
          return td.decode(Uint8Array.from(bytes));
        } catch {
          return null;
        }
      }
      function compileRoute(pattern) {
        if (typeof pattern !== 'string' || !pattern.startsWith('/')) throw new Error('Must start with /');
        if (pattern === '/') return { segs: [] };
        if (pattern.endsWith('/')) throw new Error('Trailing /');
        const rawSegs = pattern.slice(1).split('/');
        const seen = new Set();
        const segs = [];
        for (let i = 0; i < rawSegs.length; i++) {
          const s = rawSegs[i];
          if (s.length === 0) throw new Error('Empty segment');
          const isLast = i === rawSegs.length - 1;
          if (s.startsWith('*')) {
            if (!isLast) throw new Error('Wildcard must be last');
            const name = s.slice(1);
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || seen.has(name)) throw new Error('Bad wildcard name');
            seen.add(name);
            segs.push({ kind: 'wild', name });
          } else if (s.startsWith(':')) {
            let m;
            if ((m = /^:([A-Za-z_][A-Za-z0-9_]*)\\(int\\)$/.exec(s))) {
              if (seen.has(m[1])) throw new Error('Duplicate param');
              seen.add(m[1]);
              segs.push({ kind: 'int', name: m[1] });
            } else if ((m = /^:([A-Za-z_][A-Za-z0-9_]*)\\?$/.exec(s))) {
              if (!isLast) throw new Error('Optional param must be last');
              if (seen.has(m[1])) throw new Error('Duplicate param');
              seen.add(m[1]);
              segs.push({ kind: 'opt', name: m[1] });
            } else if ((m = /^:([A-Za-z_][A-Za-z0-9_]*)$/.exec(s))) {
              if (seen.has(m[1])) throw new Error('Duplicate param');
              seen.add(m[1]);
              segs.push({ kind: 'str', name: m[1] });
            } else {
              throw new Error('Malformed param segment: ' + s);
            }
          } else {
            if (s.includes('%')) throw new Error('Invalid literal segment');
            segs.push({ kind: 'lit', value: s });
          }
        }
        return { segs };
      }
      function formatRoute(compiled, params = {}) {
        if (!compiled || !Array.isArray(compiled.segs) || !params || typeof params !== 'object') throw new Error('Bad args');
        const out = [];
        for (const seg of compiled.segs) {
          if (seg.kind === 'lit') {
            out.push(encSeg(seg.value));
          } else if (seg.kind === 'str') {
            const v = params[seg.name];
            if (typeof v !== 'string' || v.length === 0) throw new Error('Bad str param');
            out.push(encSeg(v));
          } else if (seg.kind === 'int') {
            const v = params[seg.name];
            if (typeof v !== 'number' || !Number.isSafeInteger(v)) throw new Error('Bad int param');
            out.push(Object.is(v, -0) ? '0' : String(v));
          } else if (seg.kind === 'opt') {
            const v = params[seg.name];
            if (v === null || v === undefined) continue;
            if (typeof v !== 'string' || v.length === 0) throw new Error('Bad opt param');
            out.push(encSeg(v));
          } else if (seg.kind === 'wild') {
            const v = params[seg.name];
            if (!Array.isArray(v)) throw new Error('Bad wild param');
            for (const item of v) {
              if (typeof item !== 'string' || item.length === 0) throw new Error('Bad wild item');
              out.push(encSeg(item));
            }
          }
        }
        return out.length === 0 ? '/' : '/' + out.join('/');
      }
      function matchRoute(compiled, path) {
        if (!compiled || !Array.isArray(compiled.segs) || typeof path !== 'string') throw new Error('Bad args');
        if (!path.startsWith('/')) return null;
        let rawSegs;
        if (path === '/') {
          rawSegs = [];
        } else {
          if (path.endsWith('/')) return null;
          rawSegs = path.slice(1).split('/');
          for (const r of rawSegs) if (r.length === 0) return null;
        }
        const out = {};
        const cSegs = compiled.segs;
        let pIdx = 0;
        for (let i = 0; i < cSegs.length; i++) {
          const seg = cSegs[i];
          if (seg.kind === 'lit') {
            if (pIdx >= rawSegs.length) return null;
            const dec = decSeg(rawSegs[pIdx++]);
            if (dec !== seg.value) return null;
          } else if (seg.kind === 'str') {
            if (pIdx >= rawSegs.length) return null;
            const dec = decSeg(rawSegs[pIdx++]);
            if (dec === null || dec.length === 0) return null;
            out[seg.name] = dec;
          } else if (seg.kind === 'int') {
            if (pIdx >= rawSegs.length) return null;
            const dec = decSeg(rawSegs[pIdx++]);
            if (dec === null || !/^(?:0|-?[1-9]\\d*)$/.test(dec)) return null;
            const num = Number(dec);
            if (!Number.isSafeInteger(num)) return null;
            out[seg.name] = num;
          } else if (seg.kind === 'opt') {
            if (pIdx === rawSegs.length) {
              out[seg.name] = null;
            } else if (pIdx === rawSegs.length - 1) {
              const dec = decSeg(rawSegs[pIdx++]);
              if (dec === null || dec.length === 0) return null;
              out[seg.name] = dec;
            } else {
              return null;
            }
          } else if (seg.kind === 'wild') {
            const rest = [];
            while (pIdx < rawSegs.length) {
              const dec = decSeg(rawSegs[pIdx++]);
              if (dec === null || dec.length === 0) return null;
              rest.push(dec);
            }
            out[seg.name] = rest;
          }
        }
        if (pIdx !== rawSegs.length) return null;
        return out;
      }
    `,
    verify(mod) {
      const { compileRoute, formatRoute, matchRoute } = mod;
      const rng = makeRng(101003);
      const routes = [
        { pat: '/', gen: () => ({}) },
        { pat: '/v1.0/users/:uid(int)/tag/:label?', gen: (s, n) => ({ uid: n, label: rng() % 3 === 0 ? null : s }) },
        { pat: '/org/:org/files/*segments', gen: (s) => ({ org: s, segments: Array.from({ length: rng() % 4 }, (_, i) => s + '_' + i) }) },
        { pat: '/:only?', gen: (s) => ({ only: rng() % 2 === 0 ? null : s }) },
        { pat: '/*all', gen: (s) => ({ all: Array.from({ length: rng() % 4 }, () => s) }) },
      ];
      const trickyStrs = ['simple', 'a/b/c', '%25%2F', ':id(int)', '*wild', 'space ?#&', 'λ-🚀', '-0', '01'];
      const trickyInts = [0, -1, 42, -9007199254740991, 9007199254740991];
      for (let t = 0; t < 180; t++) {
        const spec = routes[t % routes.length];
        const c = compileRoute(spec.pat);
        const s = trickyStrs[rng() % trickyStrs.length];
        const n = trickyInts[rng() % trickyInts.length];
        const params = spec.gen(s, n);
        const path = formatRoute(c, params);
        const matched = matchRoute(c, path);
        assert.ok(sameValue(matched, params), `Router round-trip mismatch on trace ${t} (${spec.pat}): path=${path}`);
        assert.equal(formatRoute(c, matched), path, `Router canonical idempotence mismatch on trace ${t}`);
      }
      // Malformed routes must throw on compileRoute
      for (const badPat of ['users', '/users/', '/a//b', '/:id/:id', '/:opt?/more', '/*rest/more', '/:123']) {
        let threw = false;
        try { compileRoute(badPat); } catch { threw = true; }
        assert.ok(threw, `Failed to reject invalid route pattern ${badPat}`);
      }
      // Invalid paths must return null on matchRoute
      const cInt = compileRoute('/users/:id(int)/:tag?');
      for (const badPath of ['users/1', '/users/1/', '/users//a', '/users/01', '/users/-0', '/users/1/%ZZ', '/users/1/%C0%AF']) {
        assert.equal(matchRoute(cInt, badPath), null, `Expected null match for ${badPath}`);
      }
      // Invalid params must throw on formatRoute
      for (const badParams of [{ id: 1.5 }, { id: 1, tag: '' }, {}]) {
        let threw = false;
        try { formatRoute(cInt, badParams); } catch { threw = true; }
        assert.ok(threw, 'Expected formatRoute to throw on invalid params');
      }
    },
  },
];
