// Tasks 6-10 for decoupled-adjoint-gate (100% disjoint from PR #434 adjoint-roundtrip-fuzz).
import assert from 'node:assert/strict';
import { sameValue } from './gate.mjs';
import { loadRef, mulberry32 } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // 6. Scoped INI / Config Document Codec
  {
    id: 'ini-scoped-config-codec',
    exportsList: ['formatIniConfig', 'parseIniConfig'],
    spec: `Implement \`formatIniConfig(doc)\` and \`parseIniConfig(text)\` for a typed scoped configuration format.

### Document Model (\`doc\`)
- \`{ root: { [key]: val }, sections: { [sectionName]: { [key]: val } } }\`
- \`root\` and each \`sections[sectionName]\` map arbitrary string keys (including \`""\`, keys containing \`=\`, \`;\`, \`#\`, spaces, quotes, \`"__proto__"\`) to **Values**:
  - \`null\`, \`boolean\` (\`true\` / \`false\`), safe integer (\`Number.isSafeInteger\`, normalizing \`-0\` to \`0\`), \`string\` (any UTF-16 string), or 1D \`Array\` of non-array primitive values (\`null | boolean | safeInt | string\`).
- Every section in \`doc.sections\` may have \`0\` or more keys (empty sections like \`[empty]\` ARE preserved!).

### Canonical Formatting Grammar (\`formatIniConfig\`)
- **Identifier vs Quoted Name** (\`fmtName(name)\` for both section names and keys):
  - Emit bare \`name\` **iff** \`/^[A-Za-z0-9_-]+$/\` matches \`name\` AND \`name\` is NOT \`"true"\`, \`"false"\`, or \`"null"\`; otherwise emit double-quoted \`fmtStr(name)\`!
- **Quoted String (\`fmtStr(s)\`)**: \`"..."\` escaping \`\\\\\` -> \`\\\\\\\\\`, \`"\` -> \`\\\\"\`, \`\\n\` -> \`\\\\n\`, \`\\r\` -> \`\\\\r\`, \`\\t\` -> \`\\\\t\`, and any char code \`< 0x20\` as 4-digit lowercase \`\\\\uXXXX\`.
- **Value Formatting (\`fmtVal(v)\`)**: \`null\` -> \`null\`, \`true\` -> \`true\`, \`false\` -> \`false\`, safe int -> base-10 integer (no \`+\`, no leading zeros except \`0\`), \`string\` -> \`fmtStr(v)\`, 1D \`Array\` -> \`"[" + v.map(fmtVal).join(", ") + "]"\` (\`"[]"\` when empty).
- **Document Layout**:
  1. \`root\` keys sorted by ascending UTF-16 code units, each on its own line \`<fmtName(k)> = <fmtVal(v)>\\n\`.
  2. Followed by \`sections\` sorted by ascending UTF-16 \`sectionName\`: if any output was already written above, emit one blank separator line \`"\\n"\`, then \`"[" + fmtName(sectionName) + "]\\n"\`, followed by that section's keys sorted by ascending UTF-16 code units as \`<fmtName(k)> = <fmtVal(v)>\\n\`. (If \`root\` is empty and \`sections\` is empty, return \`""\`.)

### Parsing Rules (\`parseIniConfig\`)
- Accepts \`\\n\` or \`\\r\\n\` line endings, optional spaces/tabs around \`=\`, \`,\`, \`[\`, \`]\`, blank lines, and \`#...\` or \`;...\` comments anywhere **outside** double-quoted strings!
- Rejects (throws \`Error\`) duplicate keys within \`root\` or within the same section, duplicate \`[section]\` headers, nested arrays, trailing junk on a line, unclosed quotes/brackets, or invalid escapes/integers.`,
    referenceCode: `
      const BARE_RE = /^[A-Za-z0-9_-]+$/;
      function fmtStr(s) {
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
      function fmtName(name) {
        if (typeof name !== 'string') throw new Error('Bad name');
        if (BARE_RE.test(name) && name !== 'true' && name !== 'false' && name !== 'null') return name;
        return fmtStr(name);
      }
      function fmtPrim(v) {
        if (v === null) return 'null';
        if (v === true) return 'true';
        if (v === false) return 'false';
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          return String(v === 0 ? 0 : v);
        }
        if (typeof v === 'string') return fmtStr(v);
        throw new Error('Bad primitive');
      }
      function fmtVal(v) {
        if (Array.isArray(v)) return '[' + v.map(fmtPrim).join(', ') + ']';
        return fmtPrim(v);
      }
      function formatIniConfig(doc) {
        if (!doc || typeof doc !== 'object' || !doc.root || !doc.sections) throw new Error('Bad doc');
        let out = '';
        const rKeys = Object.keys(doc.root).sort();
        for (const k of rKeys) out += fmtName(k) + ' = ' + fmtVal(doc.root[k]) + '\\n';
        const sNames = Object.keys(doc.sections).sort();
        for (const sec of sNames) {
          if (out.length > 0) out += '\\n';
          out += '[' + fmtName(sec) + ']\\n';
          const sk = Object.keys(doc.sections[sec]).sort();
          for (const k of sk) out += fmtName(k) + ' = ' + fmtVal(doc.sections[sec][k]) + '\\n';
        }
        return out;
      }
      function parseIniConfig(text) {
        if (typeof text !== 'string') throw new Error('Expected string');
        const root = {};
        const sections = {};
        let curMap = root;
        let curSeenKeys = new Set();
        const seenSecs = new Set();

        const lines = text.split(/\\r?\\n/);
        for (const rawLine of lines) {
          let i = 0;
          const n = rawLine.length;
          const skip = () => { while (i < n && (rawLine[i] === ' ' || rawLine[i] === '\\t')) i++; };
          const atEndOrComment = () => {
            skip();
            return i >= n || rawLine[i] === '#' || rawLine[i] === ';';
          };
          function readQuoted() {
            if (rawLine[i] !== '"') throw new Error('Expected quote');
            i++;
            let s = '';
            while (i < n) {
              const c = rawLine[i++];
              if (c === '"') return s;
              if (c === '\\\\') {
                if (i >= n) throw new Error('EOF esc');
                const e = rawLine[i++];
                if (e === '\\\\') s += '\\\\';
                else if (e === '"') s += '"';
                else if (e === 'n') s += '\\n';
                else if (e === 'r') s += '\\r';
                else if (e === 't') s += '\\t';
                else if (e === 'u') {
                  const h = rawLine.slice(i, i + 4);
                  if (!/^[0-9a-fA-F]{4}$/.test(h)) throw new Error('Bad unicode');
                  i += 4;
                  s += String.fromCharCode(parseInt(h, 16));
                } else throw new Error('Bad esc');
              } else {
                if (c.charCodeAt(0) < 0x20) throw new Error('Control char');
                s += c;
              }
            }
            throw new Error('Unclosed string');
          }
          function readName() {
            skip();
            if (rawLine[i] === '"') return readQuoted();
            const st = i;
            while (i < n && /[A-Za-z0-9_-]/.test(rawLine[i])) i++;
            const tok = rawLine.slice(st, i);
            if (!tok.length) throw new Error('Empty name');
            return tok;
          }
          function readPrim() {
            skip();
            if (rawLine[i] === '"') return readQuoted();
            const st = i;
            while (i < n && !/[\\s,;#\\]]/.test(rawLine[i])) i++;
            const tok = rawLine.slice(st, i);
            if (tok === 'null') return null;
            if (tok === 'true') return true;
            if (tok === 'false') return false;
            if (/^-?(?:0|[1-9][0-9]*)$/.test(tok)) {
              const num = Number(tok);
              if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
              return num === 0 ? 0 : num;
            }
            throw new Error('Bad primitive token: ' + tok);
          }
          function readVal() {
            skip();
            if (rawLine[i] === '[') {
              i++;
              const arr = [];
              skip();
              if (rawLine[i] === ']') { i++; return arr; }
              while (true) {
                if (rawLine[i] === '[') throw new Error('Nested array');
                arr.push(readPrim());
                skip();
                if (rawLine[i] === ']') { i++; return arr; }
                if (rawLine[i] !== ',') throw new Error('Expected comma in array');
                i++;
                skip();
                if (rawLine[i] === ']') throw new Error('Trailing comma');
              }
            }
            return readPrim();
          }

          if (atEndOrComment()) continue;
          if (rawLine[i] === '[') {
            i++;
            const secName = readName();
            skip();
            if (rawLine[i] !== ']') throw new Error('Unclosed section');
            i++;
            if (!atEndOrComment()) throw new Error('Trailing junk after section');
            if (seenSecs.has(secName)) throw new Error('Duplicate section');
            seenSecs.add(secName);
            const secObj = {};
            Object.defineProperty(sections, secName, { value: secObj, enumerable: true, configurable: true, writable: true });
            curMap = secObj;
            curSeenKeys = new Set();
          } else {
            const k = readName();
            skip();
            if (rawLine[i] !== '=') throw new Error('Expected =');
            i++;
            const v = readVal();
            if (!atEndOrComment()) throw new Error('Trailing junk after value');
            if (curSeenKeys.has(k)) throw new Error('Duplicate key');
            curSeenKeys.add(k);
            Object.defineProperty(curMap, k, { value: v, enumerable: true, configurable: true, writable: true });
          }
        }
        return { root, sections };
      }
    `,
    runSmoke(mod) {
      const d = { root: { port: 8080 }, sections: { db: { host: 'localhost', flags: [true, null] } } };
      const s = mod.formatIniConfig(d);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.parseIniConfig(s))), d);
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(306006);
      const names = ['port', 'db_1', 'a.b=c', 'true', '', '#hash;semi', '🚀', '__proto__'];
      const prims = [null, true, false, 0, -42, 9007199254740991, '', 'hi #not;comment', 'line1\nline2\t"q"', '\x07bell'];
      const genVal = () => {
        if (rng() < 0.25) return Array.from({ length: Math.floor(rng() * 4) }, () => prims[Math.floor(rng() * prims.length)]);
        return prims[Math.floor(rng() * prims.length)];
      };
      const genMap = (maxK) => {
        const m = {};
        const n = Math.floor(rng() * (maxK + 1));
        for (let i = 0; i < n; i++) {
          const k = names[Math.floor(rng() * names.length)];
          Object.defineProperty(m, k, { value: genVal(), enumerable: true, configurable: true, writable: true });
        }
        return m;
      };
      for (let t = 0; t < 150; t++) {
        const doc = { root: genMap(3), sections: {} };
        const sc = Math.floor(rng() * 4);
        for (let j = 0; j < sc; j++) {
          const sn = names[Math.floor(rng() * names.length)];
          Object.defineProperty(doc.sections, sn, { value: genMap(3), enumerable: true, configurable: true, writable: true });
        }
        const exp = ref.formatIniConfig(doc);
        const got = mod.formatIniConfig(doc);
        assert.equal(got, exp, `INI format mismatch ${t}`);
        const parsed = mod.parseIniConfig(got);
        assert.ok(sameValue(parsed, doc), `INI round-trip mismatch ${t}`);
      }
      // Comment stripping & non-canonical re-serialization idempotence
      const messy = '  # top\nb = 1 ; inline\na = "keep # ;"\n[z]\n[a] # sec\nx = [ 1 , true ]\n';
      assert.equal(mod.formatIniConfig(mod.parseIniConfig(messy)), ref.formatIniConfig(ref.parseIniConfig(messy)));
      for (const bad of ['a = 1\na = 2\n', '[s]\n[s]\n', 'a = [[1]]\n', 'a = 01\n', '[unclosed\n', 'a = "unclosed\n']) {
        assert.throws(() => mod.parseIniConfig(bad));
      }
    },
  },

  // 7. Cron 5-Field Recurrence Canonicalizer & AST Codec
  {
    id: 'cron-recurrence-canon-codec',
    exportsList: ['formatCronAst', 'parseCronAst'],
    spec: `Implement \`formatCronAst(spec)\` and \`parseCronAst(expr)\` for a 5-field Cron recurrence specification with timezone tag and **exact set-based canonicalization**.

### Domain & Field Bounds
- \`spec\` has exact shape \`{ minute, hour, dom, month, dow, tz }\`:
  - \`minute\`: sorted array of distinct integers in \`0..59\` (non-empty!)
  - \`hour\`: sorted array of distinct integers in \`0..23\` (non-empty!)
  - \`dom\`: sorted array of distinct integers in \`1..31\` (non-empty!)
  - \`month\`: sorted array of distinct integers in \`1..12\` (non-empty!)
  - \`dow\`: sorted array of distinct integers in \`0..6\` (non-empty! Note: \`0\` is Sunday; \`7\` on input in \`parseCronAst\` maps to \`0\`!)
  - \`tz\`: non-empty timezone identifier matching \`/^[A-Za-z0-9_+\\/-]+$/\` (defaults to \`"UTC"\` in \`parseCronAst\` when no \`@tz=...\` token is present!).

### Parsing Grammar (\`parseCronAst(expr)\`)
- Leading/trailing ASCII whitespace allowed; fields separated by \`1+\` spaces/tabs: \`<min> <hour> <dom> <month> <dow>\` optionally followed by \`@tz=<zone>\` (6th token).
- Named aliases (case-insensitive, allowed as single values or range endpoints in their respective field!):
  - \`month\`: \`JAN=1, FEB=2, MAR=3, APR=4, MAY=5, JUN=6, JUL=7, AUG=8, SEP=9, OCT=10, NOV=11, DEC=12\`.
  - \`dow\`: \`SUN=0, MON=1, TUE=2, WED=3, THU=4, FRI=5, SAT=6\` (and numeric \`7\` maps to \`0\`; note \`5-7\` means \`{5, 6, 0}\` -> sorted \`[0, 5, 6]\`, whereas \`6-2\` with \`start > end\` after mapping \`7->0\` EXCEPT \`end === 7\` on \`dow\` is allowed as \`a-7\` meaning \`a..6\` plus \`0\`! Any other \`start > end\`, step \`<= 0\`, out-of-range number, or empty token MUST throw \`Error\`!).
- Each field is a comma-separated list of atoms expanding into a union of integers in \`[minBound, maxBound]\`:
  - \`"*"\` -> \`minBound..maxBound\`; \`"*/step"\` -> \`minBound, minBound+step, <= maxBound\`.
  - \`"v"\` -> \`{v}\` (\`"v/step"\` without \`-\` or \`*\` MUST throw!).
  - \`"a-b"\` -> \`a..b\`; \`"a-b/step"\` -> \`a, a+step, <= b\`.

### Canonical Minimal Field Formatting (\`formatCronAst(spec)\`)
Format each of the 5 integer sets \`S\` (validating bounds, non-empty, sorted distinct) as follows:
1. If \`S\` covers the entire field domain \`minBound..maxBound\`: emit \`"*"\`.
2. Else if \`|S| >= 3\` AND \`S\` equals \`{ minBound + k * step <= maxBound }\` for some \`step >= 2\` (i.e. starts at \`minBound\`, constant difference \`step\`, and \`S.at(-1) + step > maxBound\`!): emit \`"*/" + step\`.
3. Else if \`|S| >= 3\` AND \`S\` is a single arithmetic progression \`a, a + d, ..., b\` with constant difference \`d >= 2\`: emit \`a + "-" + b + "/" + d\`.
4. Otherwise partition \`S\` greedily into maximal contiguous unit-step runs \`[a..b]\`:
   - Length \`1\` (\`a === b\`): \`String(a)\`
   - Length \`2\` (\`b === a + 1\`): \`a + "," + b\` (comma is shorter/cleaner than \`a-b\` for 2 items!)
   - Length \`>= 3\` (\`b >= a + 2\`): \`a + "-" + b\`
   joined by \`","\`!
Join the 5 formatted fields by single spaces, and append \`" @tz=" + spec.tz\` **iff** \`spec.tz !== "UTC"\` (omit \`@tz=UTC\` in canonical output!).`,
    referenceCode: `
      const MONTHS = { JAN:1,FEB:2,MAR:3,APR:4,MAY:5,JUN:6,JUL:7,AUG:8,SEP:9,OCT:10,NOV:11,DEC:12 };
      const DOWS = { SUN:0,MON:1,TUE:2,WED:3,THU:4,FRI:5,SAT:6 };
      const BOUNDS = [
        ['minute', 0, 59, null],
        ['hour', 0, 23, null],
        ['dom', 1, 31, null],
        ['month', 1, 12, MONTHS],
        ['dow', 0, 6, DOWS],
      ];
      const TZ_RE = /^[A-Za-z0-9_+\\/-]+$/;

      function fmtField(arr, lo, hi) {
        if (!Array.isArray(arr) || arr.length === 0) throw new Error('Empty field');
        const s = [...arr];
        for (let i = 0; i < s.length; i++) {
          if (!Number.isInteger(s[i]) || s[i] < lo || s[i] > hi) throw new Error('Out of bounds');
          if (i > 0 && s[i] <= s[i - 1]) throw new Error('Not strictly sorted');
        }
        if (s.length === hi - lo + 1) return '*';
        if (s.length >= 3) {
          const d = s[1] - s[0];
          let isAp = d >= 2;
          for (let i = 2; i < s.length && isAp; i++) if (s[i] - s[i - 1] !== d) isAp = false;
          if (isAp) {
            if (s[0] === lo && s[s.length - 1] + d > hi) return '*/' + d;
            return s[0] + '-' + s[s.length - 1] + '/' + d;
          }
        }
        const parts = [];
        let i = 0;
        while (i < s.length) {
          let j = i;
          while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
          const len = j - i + 1;
          if (len === 1) parts.push(String(s[i]));
          else if (len === 2) parts.push(s[i] + ',' + s[j]);
          else parts.push(s[i] + '-' + s[j]);
          i = j + 1;
        }
        return parts.join(',');
      }

      function formatCronAst(spec) {
        if (!spec || typeof spec !== 'object' || typeof spec.tz !== 'string' || !TZ_RE.test(spec.tz)) {
          throw new Error('Bad spec');
        }
        const fields = BOUNDS.map(([name, lo, hi]) => fmtField(spec[name], lo, hi));
        return fields.join(' ') + (spec.tz === 'UTC' ? '' : ' @tz=' + spec.tz);
      }

      function parseVal(tok, lo, hi, aliases, allowSeven) {
        const up = tok.toUpperCase();
        if (aliases && Object.prototype.hasOwnProperty.call(aliases, up)) return aliases[up];
        if (!/^(?:0|[1-9][0-9]*)$/.test(tok)) throw new Error('Bad atom ' + tok);
        const n = Number(tok);
        if (allowSeven && n === 7) return 7;
        if (n < lo || n > hi) throw new Error('Range ' + tok);
        return n;
      }

      function parseField(raw, lo, hi, aliases, isDow) {
        if (!raw) throw new Error('Empty token');
        const set = new Set();
        for (const part of raw.split(',')) {
          if (!part) throw new Error('Empty list item');
          const slash = part.split('/');
          if (slash.length > 2) throw new Error('Multi slash');
          let step = 1;
          if (slash.length === 2) {
            if (!/^[1-9][0-9]*$/.test(slash[1])) throw new Error('Bad step');
            step = Number(slash[1]);
          }
          const base = slash[0];
          if (base === '*') {
            for (let v = lo; v <= hi; v += step) set.add(v);
          } else if (base.includes('-')) {
            const dash = base.split('-');
            if (dash.length !== 2 || !dash[0] || !dash[1]) throw new Error('Bad range');
            let a = parseVal(dash[0], lo, hi, aliases, isDow);
            const bRaw = parseVal(dash[1], lo, hi, aliases, isDow);
            if (isDow && a === 7) a = 0;
            if (isDow && bRaw === 7) {
              if (a > 7) throw new Error('Bad dow range');
              for (let v = a; v <= 7; v += step) set.add(v === 7 ? 0 : v);
            } else {
              if (a > bRaw) throw new Error('Inverted range');
              for (let v = a; v <= bRaw; v += step) set.add(v);
            }
          } else {
            if (slash.length === 2) throw new Error('Step on scalar');
            let v = parseVal(base, lo, hi, aliases, isDow);
            if (isDow && v === 7) v = 0;
            set.add(v);
          }
        }
        return [...set].sort((a, b) => a - b);
      }

      function parseCronAst(expr) {
        if (typeof expr !== 'string') throw new Error('Expected string');
        const toks = expr.trim().split(/[ \\t]+/).filter(Boolean);
        if (toks.length !== 5 && toks.length !== 6) throw new Error('Expected 5 or 6 tokens');
        let tz = 'UTC';
        if (toks.length === 6) {
          if (!toks[5].startsWith('@tz=')) throw new Error('Bad tz prefix');
          tz = toks[5].slice(4);
          if (!TZ_RE.test(tz)) throw new Error('Bad tz');
        }
        const out = {};
        for (let i = 0; i < 5; i++) {
          const [name, lo, hi, aliases] = BOUNDS[i];
          out[name] = parseField(toks[i], lo, hi, aliases, name === 'dow');
        }
        out.tz = tz;
        return out;
      }
    `,
    runSmoke(mod) {
      const ast = mod.parseCronAst('0-59/15 9-17 * jan-mar mon-fri @tz=America/New_York');
      assert.equal(mod.formatCronAst(ast), '*/15 9-17 * 1-3 1-5 @tz=America/New_York');
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(307007);
      const tzs = ['UTC', 'America/New_York', 'Europe/London', 'Etc/GMT+2'];
      function genSet(lo, hi) {
        const mode = rng();
        if (mode < 0.16) return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
        if (mode < 0.36) {
          const step = 2 + Math.floor(rng() * 7);
          const a = rng() < 0.5 ? lo : (lo + Math.floor(rng() * Math.max(1, hi - lo - step * 2)));
          const out = [];
          for (let v = a; v <= hi; v += step) out.push(v);
          if (out.length) return out;
        }
        const s = new Set();
        const k = 1 + Math.floor(rng() * Math.min(8, hi - lo + 1));
        while (s.size < k) s.add(lo + Math.floor(rng() * (hi - lo + 1)));
        return [...s].sort((a, b) => a - b);
      }
      for (let t = 0; t < 150; t++) {
        const spec = {
          minute: genSet(0, 59),
          hour: genSet(0, 23),
          dom: genSet(1, 31),
          month: genSet(1, 12),
          dow: genSet(0, 6),
          tz: tzs[Math.floor(rng() * tzs.length)],
        };
        const exp = ref.formatCronAst(spec);
        const got = mod.formatCronAst(spec);
        assert.equal(got, exp, `Cron format mismatch ${t}: ${got} vs ${exp}`);
        const parsed = mod.parseCronAst(got);
        assert.ok(sameValue(parsed, spec), `Cron round-trip mismatch ${t}`);
      }
      assert.equal(mod.formatCronAst(mod.parseCronAst('5,3,4 0-23 1-1,2 1-12/4 5-7 @tz=UTC')), '3-5 * 1,2 */4 0,5,6');
      for (const bad of ['* * * *', '* * * * * *', '60 * * * *', '5/2 * * * *', '5-2 * * * *', '* * * * * @tz=bad space', '*/0 * * * *']) {
        assert.throws(() => mod.parseCronAst(bad), `Should reject ${bad}`);
      }
    },
  },

  // 8. Bit-Packed Nullable Schema Row-Page + Fletcher-16 Checksum Codec
  {
    id: 'bitpack-nullable-rowpage-codec',
    exportsList: ['packRowPage', 'unpackRowPage'],
    spec: `Implement \`packRowPage(schema, rows)\` (returning \`Uint8Array\`) and \`unpackRowPage(schema, bytes)\` (accepting \`Uint8Array\`) for a binary bit-packed nullable tuple page with a Fletcher-16 checksum trailer.

### Schema & Row Model
- \`schema\` is a non-empty Array of \`{ name, type }\` columns (\`1 <= schema.length <= 32\`) with distinct \`name\` strings and \`type\` in \`"bool" | "i16" | "i32" | "utf8"\`.
- \`rows\` is an Array of row objects \`{ [colName]: value | null }\` where:
  - \`null\` is allowed for ANY column type.
  - Non-null \`"bool"\`: \`true\` or \`false\`.
  - Non-null \`"i16"\`: safe integer in \`[-32768, 32767]\` (normalizing \`-0\` to \`0\`).
  - Non-null \`"i32"\`: safe integer in \`[-2147483648, 2147483647]\` (normalizing \`-0\` to \`0\`).
  - Non-null \`"utf8"\`: UTF-8 string.

### Canonical Binary Page Format (\`Uint8Array\`)
1. **Header**: 2 bytes \`0x52, 0x50\` (\`"RP"\`), followed by 1-byte \`colCount = schema.length\`, followed by 4-byte big-endian unsigned \`rowCount = rows.length\`.
2. **Per-Row Bit-Packed Header + Fixed/Var Payload** for each row \`r\`:
   - Build a bit stream for row \`r\` across columns \`c = 0 .. colCount - 1\` in schema order:
     - First append **1 nullability bit** per column: \`1\` if \`r[col.name] === null\`, else \`0\`.
     - Immediately after the \`colCount\` nullability bits, for each column with \`col.type === "bool"\` AND \`r[col.name] !== null\`, append **1 boolean value bit** (\`1\` for \`true\`, \`0\` for \`false\`)!
     - Pack this row's bits **MSB-first** into \`Math.ceil(totalBitsForRow / 8)\` bytes (padding unused low bits of the final byte with \`0\`!).
   - Immediately after that row's packed bit bytes, write payloads for **non-null non-\`bool\`** columns in schema order:
     - \`"i16"\`: 2-byte big-endian signed two's-complement.
     - \`"i32"\`: 4-byte big-endian signed two's-complement.
     - \`"utf8"\`: minimal unsigned LEB128 \`utf8ByteLength\` followed by raw UTF-8 bytes.
3. **Fletcher-16 Trailer (2 bytes)**:
   - Over all preceding bytes \`b_0 .. b_{L-1}\` (from \`0x52\` through the last row's last byte): \`s1 = 0, s2 = 0\`; for each byte \`b\`: \`s1 = (s1 + b) % 255; s2 = (s2 + s1) % 255\`. Append \`[s1, s2]\`.
4. \`unpackRowPage(schema, bytes)\` must verify magic, \`colCount === schema.length\`, **non-zero padding bits in a row's bit header MUST throw \`Error\`**, non-minimal LEB128 or invalid UTF-8 MUST throw, exact byte length before trailer, and exact Fletcher-16 \`[s1, s2]\` match!`,
    referenceCode: `
      const te = new TextEncoder();
      const td = new TextDecoder('utf-8', { fatal: true });
      function fletcher16(arr, len) {
        let s1 = 0, s2 = 0;
        for (let i = 0; i < len; i++) {
          s1 = (s1 + arr[i]) % 255;
          s2 = (s2 + s1) % 255;
        }
        return [s1, s2];
      }
      function packRowPage(schema, rows) {
        if (!Array.isArray(schema) || !schema.length || schema.length > 32 || !Array.isArray(rows)) {
          throw new Error('Bad args');
        }
        const out = [
          0x52, 0x50, schema.length,
          (rows.length >>> 24) & 0xff, (rows.length >>> 16) & 0xff, (rows.length >>> 8) & 0xff, rows.length & 0xff,
        ];
        for (const row of rows) {
          const bits = [];
          for (const col of schema) {
            if (!Object.prototype.hasOwnProperty.call(row, col.name)) throw new Error('Missing col ' + col.name);
            bits.push(row[col.name] === null ? 1 : 0);
          }
          for (const col of schema) {
            const v = row[col.name];
            if (col.type === 'bool' && v !== null) {
              if (typeof v !== 'boolean') throw new Error('Bad bool');
              bits.push(v ? 1 : 0);
            }
          }
          const nBytes = Math.ceil(bits.length / 8);
          for (let bIdx = 0; bIdx < nBytes; bIdx++) {
            let byte = 0;
            for (let k = 0; k < 8; k++) {
              const bit = bIdx * 8 + k < bits.length ? bits[bIdx * 8 + k] : 0;
              byte = (byte << 1) | bit;
            }
            out.push(byte);
          }
          for (const col of schema) {
            const v = row[col.name];
            if (v === null || col.type === 'bool') continue;
            if (col.type === 'i16') {
              if (!Number.isInteger(v) || v < -32768 || v > 32767) throw new Error('Bad i16');
              const u = v & 0xffff;
              out.push((u >> 8) & 0xff, u & 0xff);
            } else if (col.type === 'i32') {
              if (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) throw new Error('Bad i32');
              const u = v >>> 0;
              out.push((u >>> 24) & 0xff, (u >>> 16) & 0xff, (u >>> 8) & 0xff, u & 0xff);
            } else if (col.type === 'utf8') {
              if (typeof v !== 'string') throw new Error('Bad utf8');
              const sb = te.encode(v);
              let len = sb.length;
              while (len >= 0x80) { out.push((len & 0x7f) | 0x80); len >>>= 7; }
              out.push(len);
              for (let i = 0; i < sb.length; i++) out.push(sb[i]);
            } else throw new Error('Unknown col type');
          }
        }
        const [s1, s2] = fletcher16(out, out.length);
        out.push(s1, s2);
        return new Uint8Array(out);
      }
      function unpackRowPage(schema, bytes) {
        if (!Array.isArray(schema) || !schema.length || !bytes || bytes.constructor?.name !== 'Uint8Array' || bytes.length < 9) {
          throw new Error('Bad unpack args');
        }
        if (bytes[0] !== 0x52 || bytes[1] !== 0x50 || bytes[2] !== schema.length) throw new Error('Bad header');
        const bodyEnd = bytes.length - 2;
        const [s1, s2] = fletcher16(bytes, bodyEnd);
        if (bytes[bodyEnd] !== s1 || bytes[bodyEnd + 1] !== s2) throw new Error('Checksum mismatch');
        const rowCount = ((bytes[3] * 0x1000000) + ((bytes[4] << 16) | (bytes[5] << 8) | bytes[6])) >>> 0;
        let pos = 7;
        const rows = [];
        for (let r = 0; r < rowCount; r++) {
          // First read enough bytes as we discover non-null bool count!
          // Actually colCount null bits tell us exact nonNullBools count before reading extra bit bytes!
          const nullBytesMin = Math.ceil(schema.length / 8);
          if (pos + nullBytesMin > bodyEnd) throw new Error('EOF bits');
          const getBit = (bitIdx) => {
            const bOff = pos + (bitIdx >> 3);
            if (bOff >= bodyEnd) throw new Error('EOF bit read');
            return (bytes[bOff] >> (7 - (bitIdx & 7))) & 1;
          };
          const isNull = [];
          let nonNullBools = 0;
          for (let c = 0; c < schema.length; c++) {
            const nl = getBit(c) === 1;
            isNull.push(nl);
            if (!nl && schema[c].type === 'bool') nonNullBools++;
          }
          const totalBits = schema.length + nonNullBools;
          const totalBitBytes = Math.ceil(totalBits / 8);
          if (pos + totalBitBytes > bodyEnd) throw new Error('EOF full bits');
          // Verify unused padding bits are 0!
          for (let pad = totalBits; pad < totalBitBytes * 8; pad++) {
            if (getBit(pad) !== 0) throw new Error('Non-zero padding bit');
          }
          const row = {};
          let boolCursor = schema.length;
          for (let c = 0; c < schema.length; c++) {
            if (isNull[c]) row[schema[c].name] = null;
            else if (schema[c].type === 'bool') {
              row[schema[c].name] = getBit(boolCursor++) === 1;
            }
          }
          pos += totalBitBytes;
          for (let c = 0; c < schema.length; c++) {
            if (isNull[c] || schema[c].type === 'bool') continue;
            const tp = schema[c].type;
            if (tp === 'i16') {
              if (pos + 2 > bodyEnd) throw new Error('EOF i16');
              const u = (bytes[pos] << 8) | bytes[pos + 1];
              pos += 2;
              row[schema[c].name] = (u & 0x8000) ? (u - 0x10000) : u;
            } else if (tp === 'i32') {
              if (pos + 4 > bodyEnd) throw new Error('EOF i32');
              const v = (bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
              pos += 4;
              row[schema[c].name] = v | 0;
            } else if (tp === 'utf8') {
              let len = 0, shift = 0;
              while (true) {
                if (pos >= bodyEnd) throw new Error('EOF str len');
                const b = bytes[pos++];
                if (shift > 0 && b === 0) throw new Error('Non-minimal str len');
                if (shift > 28) throw new Error('Str len overflow');
                len |= (b & 0x7f) << shift;
                if ((b & 0x80) === 0) break;
                shift += 7;
              }
              if (pos + len > bodyEnd) throw new Error('EOF str body');
              row[schema[c].name] = td.decode(bytes.subarray(pos, pos + len));
              pos += len;
            }
          }
          rows.push(row);
        }
        if (pos !== bodyEnd) throw new Error('Trailing row bytes');
        return rows;
      }
    `,
    runSmoke(mod, { VMUint8Array }) {
      const sc = [{ name: 'ok', type: 'bool' }, { name: 'n', type: 'i16' }, { name: 's', type: 'utf8' }];
      const rows = [{ ok: true, n: -12, s: 'hi' }, { ok: null, n: 300, s: null }];
      const b = mod.packRowPage(sc, rows);
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.unpackRowPage(sc, new VMUint8Array(b)))), rows);
    },
    verify(mod, { VMUint8Array }) {
      const ref = loadRef(this);
      const rng = mulberry32(308008);
      const types = ['bool', 'i16', 'i32', 'utf8'];
      const strs = ['', 'hello', '🚀🔥', 'x'.repeat(140)];
      for (let t = 0; t < 150; t++) {
        const cCnt = 1 + Math.floor(rng() * 9);
        const schema = Array.from({ length: cCnt }, (_, idx) => ({ name: 'c' + idx, type: types[Math.floor(rng() * 4)] }));
        const rCnt = t === 0 ? 0 : Math.floor(rng() * 8);
        const rows = [];
        for (let r = 0; r < rCnt; r++) {
          const row = {};
          for (const col of schema) {
            if (rng() < 0.28) row[col.name] = null;
            else if (col.type === 'bool') row[col.name] = rng() < 0.5;
            else if (col.type === 'i16') row[col.name] = Math.floor(rng() * 65536) - 32768;
            else if (col.type === 'i32') row[col.name] = Math.floor(rng() * 4294967296) - 2147483648;
            else row[col.name] = strs[Math.floor(rng() * strs.length)];
          }
          rows.push(row);
        }
        const exp = ref.packRowPage(schema, rows);
        const got = mod.packRowPage(schema, rows);
        assert.ok(sameValue(got, exp), `RowPage wire mismatch ${t}`);
        const dec = mod.unpackRowPage(schema, new VMUint8Array(got));
        assert.ok(sameValue(dec, rows), `RowPage round-trip mismatch ${t}`);
        if (got.length > 9) {
          const corrupt = new VMUint8Array(got);
          corrupt[7] ^= 0x01;
          assert.throws(() => mod.unpackRowPage(schema, corrupt), 'Must reject corrupted byte');
        }
      }
    },
  },

  // 9. MicroXML Canonical DOM & Entity Normalization Codec
  {
    id: 'microxml-canonical-dom-codec',
    exportsList: ['serializeMicroXml', 'parseMicroXml'],
    spec: `Implement \`serializeMicroXml(elem)\` and \`parseMicroXml(xml)\` for a canonical MicroXML element tree.

### Canonical Element & Node Model (\`elem\`)
- Root \`elem\` has shape \`{ type: "elem", tag, attrs, children }\`:
  - \`tag\`: valid name matching \`/^[A-Za-z_][A-Za-z0-9_.:-]*$/\`.
  - \`attrs\`: plain object \`{ [attrName]: string }\` where every \`attrName\` matches \`/^[A-Za-z_][A-Za-z0-9_.:-]*$/\`.
  - \`children\`: Array of child nodes, each either an element \`{ type: "elem", tag, attrs, children }\` or a text node \`{ type: "text", value }\` with **non-empty** \`value\` (in canonical form, empty \`""\` text nodes are dropped and adjacent \`"text"\` siblings are coalesced into one \`"text"\` node!).

### Canonical Serialization (\`serializeMicroXml\`)
- Normalize \`children\` recursively (without mutating input!) by dropping empty text nodes and coalescing adjacent text nodes.
- Sort attribute names in ascending UTF-16 order: \` <attrName>="<escapedAttrVal>"\`, escaping \`&\` -> \`&amp;\`, \`<\` -> \`&lt;\`, \`>\` -> \`&gt;\`, \`"\` -> \`&quot;\` (do NOT escape \`'\` as \`&apos;\` in canonical output!).
- In text nodes, escape \`&\` -> \`&amp;\`, \`<\` -> \`&lt;\`, \`>\` -> \`&gt;\` (do NOT escape \`"\` or \`'\` in text nodes!).
- **Self-Closing Rule**: if normalized \`children.length === 0\`, emit \`"<" + tag + attrsStr + "/>"\` (no space before \`/>\`); otherwise emit \`"<" + tag + attrsStr + ">" + childrenStr + "</" + tag + ">"\`.

### Strict Parsing (\`parseMicroXml\`)
- Leading and trailing ASCII whitespace around the single root element is trimmed; whitespace **inside** any element is preserved verbatim as text!
- Both \`<tag .../>\` and \`<tag ...></tag>\` parse to \`children: []\` (and re-serialize canonically to \`<tag .../>\`).
- Decode \`&amp;\`, \`&lt;\`, \`&gt;\`, \`&quot;\`, \`&apos;\`, decimal character references \`&#<digits>;\`, and hex character references \`&#x<hex>;\` (\`String.fromCodePoint(cp)\` for valid Unicode scalar \`0x20 <= cp <= 0x10ffff\` excluding surrogates \`0xd800..0xdfff\` plus \`0x09, 0x0a, 0x0d\`; reject \`&#0;\` or invalid entities!).
- Reject (throw \`Error\`) mismatched \`</close>\` tags, duplicate attributes on the same element, unquoted attribute values, raw \`<\` inside attribute values, raw unescaped \`&\`, \`]]>\` or extra content after the root element!`,
    referenceCode: `
      const NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
      const NAMED_ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

      function escText(s) {
        return s.replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
      }
      function escAttr(s) {
        return s.replace(/[&<>"]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;'));
      }
      function normElem(el) {
        if (!el || el.type !== 'elem' || typeof el.tag !== 'string' || !NAME_RE.test(el.tag) || !el.attrs || typeof el.attrs !== 'object' || !Array.isArray(el.children)) {
          throw new Error('Bad elem');
        }
        const attrs = {};
        for (const k of Object.keys(el.attrs).sort()) {
          if (!NAME_RE.test(k) || typeof el.attrs[k] !== 'string') throw new Error('Bad attr');
          attrs[k] = el.attrs[k];
        }
        const children = [];
        for (const ch of el.children) {
          if (!ch || typeof ch !== 'object') throw new Error('Bad child');
          if (ch.type === 'text') {
            if (typeof ch.value !== 'string') throw new Error('Bad text');
            if (!ch.value.length) continue;
            if (children.length && children[children.length - 1].type === 'text') {
              children[children.length - 1] = { type: 'text', value: children[children.length - 1].value + ch.value };
            } else children.push({ type: 'text', value: ch.value });
          } else if (ch.type === 'elem') {
            children.push(normElem(ch));
          } else throw new Error('Unknown child');
        }
        return { type: 'elem', tag: el.tag, attrs, children };
      }
      function serNorm(el) {
        const aStr = Object.keys(el.attrs).map(k => ' ' + k + '="' + escAttr(el.attrs[k]) + '"').join('');
        if (el.children.length === 0) return '<' + el.tag + aStr + '/>';
        const cStr = el.children.map(ch => ch.type === 'text' ? escText(ch.value) : serNorm(ch)).join('');
        return '<' + el.tag + aStr + '>' + cStr + '</' + el.tag + '>';
      }
      function serializeMicroXml(elem) {
        return serNorm(normElem(elem));
      }
      function decodeEnt(body) {
        if (Object.prototype.hasOwnProperty.call(NAMED_ENT, body)) return NAMED_ENT[body];
        let cp = -1;
        if (body.startsWith('#x') || body.startsWith('#X')) {
          const h = body.slice(2);
          if (!/^[0-9a-fA-F]+$/.test(h)) throw new Error('Bad hex ent');
          cp = parseInt(h, 16);
        } else if (body.startsWith('#')) {
          const d = body.slice(1);
          if (!/^[0-9]+$/.test(d)) throw new Error('Bad dec ent');
          cp = parseInt(d, 10);
        } else throw new Error('Unknown entity ' + body);
        const ok = cp === 0x09 || cp === 0x0a || cp === 0x0d || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0x10ffff);
        if (!ok) throw new Error('Invalid XML scalar ' + cp);
        return String.fromCodePoint(cp);
      }
      function parseMicroXml(xml) {
        if (typeof xml !== 'string') throw new Error('Expected string');
        const s = xml.trim();
        if (!s.startsWith('<')) throw new Error('Expected root <');
        let i = 0;
        const n = s.length;
        const skipWs = () => { while (i < n && /[ \\t\\r\\n]/.test(s[i])) i++; };
        function readName() {
          const st = i;
          if (i >= n || !/[A-Za-z_]/.test(s[i])) throw new Error('Expected name');
          i++;
          while (i < n && /[A-Za-z0-9_.:-]/.test(s[i])) i++;
          return s.slice(st, i);
        }
        function readEntity() {
          const semi = s.indexOf(';', i);
          if (semi === -1) throw new Error('Unclosed entity');
          const body = s.slice(i, semi);
          i = semi + 1;
          return decodeEnt(body);
        }
        function parseElem() {
          if (s[i] !== '<') throw new Error('Expected <');
          i++;
          const tag = readName();
          const attrs = {};
          while (true) {
            const hadWs = i < n && /[ \\t\\r\\n]/.test(s[i]);
            skipWs();
            if (i >= n) throw new Error('EOF in open tag');
            if (s[i] === '/') {
              i++;
              if (s[i] !== '>') throw new Error('Expected />');
              i++;
              const sorted = {};
              for (const k of Object.keys(attrs).sort()) sorted[k] = attrs[k];
              return { type: 'elem', tag, attrs: sorted, children: [] };
            }
            if (s[i] === '>') { i++; break; }
            if (!hadWs) throw new Error('Missing whitespace before attribute');
            const ak = readName();
            if (Object.prototype.hasOwnProperty.call(attrs, ak)) throw new Error('Dup attr');
            skipWs();
            if (s[i] !== '=') throw new Error('Expected =');
            i++;
            skipWs();
            if (s[i] !== '"') throw new Error('Expected " for attr');
            i++;
            let av = '';
            while (i < n && s[i] !== '"') {
              const c = s[i++];
              if (c === '<') throw new Error('< in attr');
              if (c === '&') av += readEntity();
              else av += c;
            }
            if (s[i] !== '"') throw new Error('Unclosed attr');
            i++;
            attrs[ak] = av;
          }
          const sorted = {};
          for (const k of Object.keys(attrs).sort()) sorted[k] = attrs[k];
          const children = [];
          while (i < n) {
            if (s.startsWith('</', i)) {
              i += 2;
              const closeTag = readName();
              skipWs();
              if (closeTag !== tag || s[i] !== '>') throw new Error('Mismatched close tag');
              i++;
              return { type: 'elem', tag, attrs: sorted, children };
            }
            if (s[i] === '<') {
              children.push(parseElem());
            } else {
              let tv = '';
              while (i < n && s[i] !== '<') {
                if (s.startsWith(']]>', i)) throw new Error('Forbidden ]]>');
                const c = s[i++];
                if (c === '&') tv += readEntity();
                else tv += c;
              }
              if (tv.length) {
                if (children.length && children[children.length - 1].type === 'text') {
                  children[children.length - 1].value += tv;
                } else children.push({ type: 'text', value: tv });
              }
            }
          }
          throw new Error('Unclosed element ' + tag);
        }
        const root = parseElem();
        if (i !== n) throw new Error('Trailing content after root');
        return root;
      }
    `,
    runSmoke(mod) {
      const el = { type: 'elem', tag: 'note', attrs: { b: '1', a: 'x&y' }, children: [{ type: 'text', value: 'hi <3' }] };
      const x = mod.serializeMicroXml(el);
      assert.equal(x, '<note a="x&amp;y" b="1">hi &lt;3</note>');
      assert.deepStrictEqual(JSON.parse(JSON.stringify(mod.parseMicroXml(x))), {
        type: 'elem', tag: 'note', attrs: { a: 'x&y', b: '1' }, children: [{ type: 'text', value: 'hi <3' }],
      });
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(309009);
      const tags = ['doc', 'item', 'ns:node', 'sub_1'];
      const aKeys = ['id', 'z', 'a-1', 'data.k'];
      const vals = ['plain', 'a&b<c>"q"\'s', '', '🚀', '  space  '];

      function genElem(depth = 0) {
        const tag = tags[Math.floor(rng() * tags.length)];
        const attrs = {};
        const ac = Math.floor(rng() * 3);
        for (let i = 0; i < ac; i++) attrs[aKeys[Math.floor(rng() * aKeys.length)]] = vals[Math.floor(rng() * vals.length)];
        const sorted = {};
        for (const k of Object.keys(attrs).sort()) sorted[k] = attrs[k];
        const cc = depth >= 2 ? (rng() < 0.5 ? 0 : 1) : Math.floor(rng() * 4);
        const children = [];
        for (let i = 0; i < cc; i++) {
          if (depth < 2 && rng() < 0.45) children.push(genElem(depth + 1));
          else {
            const tv = vals[Math.floor(rng() * vals.length)] || 't';
            if (children.length && children[children.length - 1].type === 'text') {
              children[children.length - 1].value += tv;
            } else children.push({ type: 'text', value: tv });
          }
        }
        return { type: 'elem', tag, attrs: sorted, children };
      }

      for (let t = 0; t < 150; t++) {
        const el = genElem(0);
        const exp = ref.serializeMicroXml(el);
        const got = mod.serializeMicroXml(el);
        assert.equal(got, exp, `XML serialize mismatch ${t}: ${got} vs ${exp}`);
        const parsed = mod.parseMicroXml(got);
        assert.ok(sameValue(parsed, el), `XML round-trip mismatch ${t}`);
      }
      assert.equal(mod.serializeMicroXml(mod.parseMicroXml('  <r z="&#x41;" a="&apos;"><empty ></empty>&#66;</r>  ')), '<r a="\'" z="A"><empty/>B</r>');
      for (const bad of ['<a></b>', '<a k="1" k="2"/>', '<a k=1/>', '<a>raw & bad</a>', '<a/><b/>', '<a>&#0;</a>']) {
        assert.throws(() => mod.parseMicroXml(bad), `Should reject ${bad}`);
      }
    },
  },

  // 10. Canonical SQL WHERE Boolean & Predicate AST Codec
  {
    id: 'sql-where-predicate-codec',
    exportsList: ['formatSqlWhere', 'parseSqlWhere'],
    spec: `Implement \`formatSqlWhere(ast)\` and \`parseSqlWhere(sql)\` for a canonical SQL \`WHERE\` predicate AST with minimal parenthesization and SQL doubled-quote escaping.

### AST Node Shapes
- Identifiers (\`col\`): any non-empty string!
- Literal values (\`lit\`) in \`cmp\` and \`inList\` (\`null\` is tested ONLY via \`isNull\`):
  - \`boolean\`: \`true\` <-> \`TRUE\`, \`false\` <-> \`FALSE\`
  - Safe integer (\`Number.isSafeInteger\`, normalizing \`-0\` to \`0\`) <-> signed base-10 integer \`-?(?:0|[1-9][0-9]*)\`
  - \`string\`: SQL single-quoted literal \`'...' \` escaping \`'\` as \`''\` (SQL doubled single-quote — backslashes \`\\\` inside SQL single-quoted strings are **literal characters, NOT escapes**!).
- Predicate & Boolean AST Nodes:
  1. \`{ type: "cmp", col, op, val }\`: \`op\` in \`"=" | "!=" | "<" | "<=" | ">" | ">="\` (\`"<>"\` on parse normalizes to \`"!="\`!).
  2. \`{ type: "isNull", col, negated }\`: \`<col> IS NULL\` (\`negated: false\`) or \`<col> IS NOT NULL\` (\`negated: true\`).
  3. \`{ type: "inList", col, negated, values }\`: \`<col> IN (v1, v2, ...)\` or \`<col> NOT IN (v1, v2, ...)\` (\`values\` is a non-empty Array of value literals!).
  4. \`{ type: "not", arg }\`: \`NOT <arg>\`.
  5. \`{ type: "and", left, right }\`: \`<left> AND <right>\`.
  6. \`{ type: "or", left, right }\`: \`<left> OR <right>\`.

### Precedence, Associativity & Minimal Canonical Formatting (\`formatSqlWhere\`)
- Precedence (highest to lowest): Atomic predicates (\`cmp, isNull, inList\` = 4) > \`NOT\` (prefix = 3, \`NOT NOT x\` needs no parens!) > \`AND\` (left-associative = 2) > \`OR\` (left-associative = 1).
- **Minimal Parentheses**: emit \`(...)\` ONLY around a child of strictly lower precedence OR the **right** child of a same-precedence left-associative \`AND\` / \`OR\` (e.g. \`a AND (b AND c)\` keeps parens, \`(a AND b) AND c\` formats as \`a AND b AND c\`, \`NOT (a AND b)\` keeps parens, \`NOT a = 1\` means \`NOT (a = 1)\` so \`{ type: "not", arg: { type: "cmp", ... } }\` formats WITHOUT parens as \`NOT a = 1\`!).
- **Canonical Identifier Formatting**:
  - Reserved keywords (case-insensitive): \`AND, OR, NOT, IS, NULL, IN, TRUE, FALSE\`.
  - Emit bare \`col\` **iff** \`/^[a-z_][a-z0-9_]*$/\` (strictly lowercase ASCII + digits + underscore!) matches \`col\` AND \`col.toUpperCase()\` is NOT one of the 8 reserved keywords; otherwise emit SQL double-quoted \`"..."\` escaping \`"\` as \`""\` (backslashes are literal!).
  - Note: on \`parseSqlWhere\`, **unquoted** identifiers are lowercased (\`User_ID = 1\` -> \`col: "user_id"\`), whereas **double-quoted** identifiers \`"User""ID"\` preserve exact case (\`col: 'User"ID'\`), and keywords (\`and, Or, is not null, not in, true, false\`) are case-insensitive and normalize to UPPERCASE!`,
    referenceCode: `
      const RESERVED = new Set(['AND', 'OR', 'NOT', 'IS', 'NULL', 'IN', 'TRUE', 'FALSE']);
      const BARE_COL = /^[a-z_][a-z0-9_]*$/;
      const OPS = new Set(['=', '!=', '<', '<=', '>', '>=']);

      function fmtCol(col) {
        if (typeof col !== 'string' || !col.length) throw new Error('Empty col');
        if (BARE_COL.test(col) && !RESERVED.has(col.toUpperCase())) return col;
        return '"' + col.replace(/"/g, '""') + '"';
      }
      function fmtLit(v) {
        if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
        if (typeof v === 'number') {
          if (!Number.isSafeInteger(v)) throw new Error('Unsafe int');
          return String(v === 0 ? 0 : v);
        }
        if (typeof v === 'string') return "'" + v.replace(/'/g, "''") + "'";
        throw new Error('Bad literal');
      }
      function prec(n) {
        if (!n || typeof n !== 'object') throw new Error('Bad node');
        if (n.type === 'cmp' || n.type === 'isNull' || n.type === 'inList') return 4;
        if (n.type === 'not') return 3;
        if (n.type === 'and') return 2;
        if (n.type === 'or') return 1;
        throw new Error('Unknown type');
      }
      function formatSqlWhere(ast) {
        const p = prec(ast);
        if (ast.type === 'cmp') {
          if (!OPS.has(ast.op)) throw new Error('Bad op');
          return fmtCol(ast.col) + ' ' + ast.op + ' ' + fmtLit(ast.val);
        }
        if (ast.type === 'isNull') {
          return fmtCol(ast.col) + (ast.negated ? ' IS NOT NULL' : ' IS NULL');
        }
        if (ast.type === 'inList') {
          if (!Array.isArray(ast.values) || !ast.values.length) throw new Error('Empty IN');
          return fmtCol(ast.col) + (ast.negated ? ' NOT IN (' : ' IN (') + ast.values.map(fmtLit).join(', ') + ')';
        }
        if (ast.type === 'not') {
          const need = prec(ast.arg) < 3;
          const s = formatSqlWhere(ast.arg);
          return 'NOT ' + (need ? '(' + s + ')' : s);
        }
        const kw = ast.type === 'and' ? ' AND ' : ' OR ';
        const nl = prec(ast.left) < p;
        const nr = prec(ast.right) <= p;
        const l = formatSqlWhere(ast.left), r = formatSqlWhere(ast.right);
        return (nl ? '(' + l + ')' : l) + kw + (nr ? '(' + r + ')' : r);
      }

      function tokenize(sql) {
        if (typeof sql !== 'string') throw new Error('Expected string');
        const toks = [];
        let i = 0;
        const n = sql.length;
        while (i < n) {
          const c = sql[i];
          if (/[ \\t\\r\\n]/.test(c)) { i++; continue; }
          if (c === '(' || c === ')' || c === ',') { toks.push({ t: c }); i++; continue; }
          if (sql.startsWith('<=', i) || sql.startsWith('>=', i) || sql.startsWith('!=', i)) {
            toks.push({ t: 'op', v: sql.slice(i, i + 2) }); i += 2; continue;
          }
          if (sql.startsWith('<>', i)) {
            toks.push({ t: 'op', v: '!=' }); i += 2; continue;
          }
          if (c === '=' || c === '<' || c === '>') {
            toks.push({ t: 'op', v: c }); i++; continue;
          }
          if (c === "'") {
            i++;
            let s = '', closed = false;
            while (i < n) {
              if (sql[i] === "'") {
                if (sql[i + 1] === "'") { s += "'"; i += 2; }
                else { i++; closed = true; break; }
              } else s += sql[i++];
            }
            if (!closed) throw new Error('Unclosed string');
            toks.push({ t: 'str', v: s });
            continue;
          }
          if (c === '"') {
            i++;
            let s = '', closed = false;
            while (i < n) {
              if (sql[i] === '"') {
                if (sql[i + 1] === '"') { s += '"'; i += 2; }
                else { i++; closed = true; break; }
              } else s += sql[i++];
            }
            if (!closed || !s.length) throw new Error('Bad quoted ident');
            toks.push({ t: 'ident', v: s });
            continue;
          }
          if (c === '-' || /[0-9]/.test(c)) {
            const st = i;
            if (c === '-') i++;
            if (i >= n || !/[0-9]/.test(sql[i])) throw new Error('Bad number');
            while (i < n && /[0-9]/.test(sql[i])) i++;
            const numStr = sql.slice(st, i);
            if (!/^-?(?:0|[1-9][0-9]*)$/.test(numStr)) throw new Error('Leading zero');
            const num = Number(numStr);
            if (!Number.isSafeInteger(num)) throw new Error('Unsafe int');
            toks.push({ t: 'num', v: num === 0 ? 0 : num });
            continue;
          }
          if (/[A-Za-z_]/.test(c)) {
            const st = i++;
            while (i < n && /[A-Za-z0-9_]/.test(sql[i])) i++;
            const raw = sql.slice(st, i);
            const up = raw.toUpperCase();
            if (RESERVED.has(up)) toks.push({ t: 'kw', v: up });
            else toks.push({ t: 'ident', v: raw.toLowerCase() });
            continue;
          }
          throw new Error('Bad char ' + c);
        }
        return toks;
      }

      function parseSqlWhere(sql) {
        const toks = tokenize(sql);
        let pos = 0;
        const peek = () => toks[pos] || null;
        const eatKw = (w) => {
          if (peek()?.t === 'kw' && peek().v === w) { pos++; return true; }
          return false;
        };
        function readLit() {
          const tk = peek();
          if (!tk) throw new Error('Expected literal');
          if (tk.t === 'str' || tk.t === 'num') { pos++; return tk.v; }
          if (tk.t === 'kw' && (tk.v === 'TRUE' || tk.v === 'FALSE')) { pos++; return tk.v === 'TRUE'; }
          throw new Error('Bad literal tok');
        }
        function parseOr() {
          let left = parseAnd();
          while (eatKw('OR')) left = { type: 'or', left, right: parseAnd() };
          return left;
        }
        function parseAnd() {
          let left = parseNot();
          while (eatKw('AND')) left = { type: 'and', left, right: parseNot() };
          return left;
        }
        function parseNot() {
          if (eatKw('NOT')) return { type: 'not', arg: parseNot() };
          return parsePrimary();
        }
        function parsePrimary() {
          const tk = peek();
          if (!tk) throw new Error('EOF primary');
          if (tk.t === '(') {
            pos++;
            const inner = parseOr();
            if (peek()?.t !== ')') throw new Error('Expected )');
            pos++;
            return inner;
          }
          if (tk.t !== 'ident') throw new Error('Expected column identifier');
          pos++;
          const col = tk.v;
          if (eatKw('IS')) {
            const neg = eatKw('NOT');
            if (!eatKw('NULL')) throw new Error('Expected NULL');
            return { type: 'isNull', col, negated: neg };
          }
          const negIn = eatKw('NOT');
          if (eatKw('IN')) {
            if (peek()?.t !== '(') throw new Error('Expected ( after IN');
            pos++;
            const values = [readLit()];
            while (peek()?.t === ',') { pos++; values.push(readLit()); }
            if (peek()?.t !== ')') throw new Error('Expected ) after IN list');
            pos++;
            return { type: 'inList', col, negated: negIn, values };
          }
          if (negIn) throw new Error('Expected IN after NOT');
          const opTk = peek();
          if (!opTk || opTk.t !== 'op') throw new Error('Expected comparison op');
          pos++;
          return { type: 'cmp', col, op: opTk.v, val: readLit() };
        }
        const root = parseOr();
        if (pos !== toks.length) throw new Error('Trailing SQL tokens');
        return root;
      }
    `,
    runSmoke(mod) {
      const ast = mod.parseSqlWhere(`User_Id = 42 and (status not in ('a''b', 'c') or "Select" is not null)`);
      assert.equal(mod.formatSqlWhere(ast), `user_id = 42 AND (status NOT IN ('a''b', 'c') OR "Select" IS NOT NULL)`);
    },
    verify(mod) {
      const ref = loadRef(this);
      const rng = mulberry32(310010);
      const cols = ['user_id', 'age', 'MixedCase', 'select', 'and', 'col"quote', 'a b'];
      const ops = ['=', '!=', '<', '<=', '>', '>='];
      const genLit = () => {
        const r = rng();
        if (r < 0.25) return rng() < 0.5;
        if (r < 0.55) return Math.floor(rng() * 1001) - 500;
        return ['', "O'Reilly", 'back\\slash', "''", 'a AND b'][Math.floor(rng() * 5)];
      };
      function genAst(depth = 0) {
        if (depth >= 3 || rng() < 0.42) {
          const col = cols[Math.floor(rng() * cols.length)];
          const r = rng();
          if (r < 0.52) return { type: 'cmp', col, op: ops[Math.floor(rng() * 6)], val: genLit() };
          if (r < 0.76) return { type: 'isNull', col, negated: rng() < 0.5 };
          return { type: 'inList', col, negated: rng() < 0.4, values: Array.from({ length: 1 + Math.floor(rng() * 3) }, genLit) };
        }
        const r = rng();
        if (r < 0.26) return { type: 'not', arg: genAst(depth + 1) };
        if (r < 0.65) return { type: 'and', left: genAst(depth + 1), right: genAst(depth + 1) };
        return { type: 'or', left: genAst(depth + 1), right: genAst(depth + 1) };
      }
      for (let t = 0; t < 150; t++) {
        const ast = genAst(0);
        const exp = ref.formatSqlWhere(ast);
        const got = mod.formatSqlWhere(ast);
        assert.equal(got, exp, `SQL format mismatch ${t}: ${got} vs ${exp}`);
        const parsed = mod.parseSqlWhere(got);
        assert.ok(sameValue(parsed, ast), `SQL round-trip mismatch ${t}`);
      }
      assert.equal(mod.formatSqlWhere(mod.parseSqlWhere('a <> 1 and (b = 2 and c = 3)')), 'a != 1 AND (b = 2 AND c = 3)');
      for (const bad of ['', 'a = NULL', 'a IN ()', 'and = 1', '"" = 1', "a = 'unclosed", 'a = 01', '(a = 1']) {
        assert.throws(() => mod.parseSqlWhere(bad), `Should reject ${bad}`);
      }
    },
  },
];
