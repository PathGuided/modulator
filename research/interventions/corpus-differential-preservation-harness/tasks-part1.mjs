import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeCommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/config/defaults.mjs': 'export const TRANSFORM_STRICT = true;\n',
    'src/errors/domain-error.mjs': 'export class TransformSyntaxError extends Error {}\n',
    'tests/helpers.mjs': 'export function linesOf(s) { return String(s).replace(/\\r\\n/g, "\\n").split("\\n"); }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: JavaScript identifier rename codemod preserving strings, comments, member props, and shorthand keys
  (() => {
    const modB = 'src/jsrename/char-class.mjs';
    const modC = 'src/jsrename/rename-binding.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('js-identifier-rename-codemod'),
      [modB]: 'export function isIdentChar(ch) { return Boolean(ch && /[A-Za-z0-9_$]/.test(ch)); }\n',
      [modC]: [
        'import { isIdentChar } from "./char-class.mjs";',
        '',
        'export function renameBinding(source, oldName, newName) {',
        '  void isIdentChar;',
        '  throw new Error("renameBinding() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { renameBinding } from "./jsrename/rename-binding.mjs";\n',
      'corpus/sample-1.js': [
        '// rate is the discount factor; do not alter strings or property keys named rate',
        'const rate = input.rate * 2;',
        'const label = "applied \\"rate\\" = " + rate;',
        'return { rate, label, raw: input.rate };',
      ].join('\n') + '\n',
      'corpus/sample-2.js': [
        '/* block comment mentioning rate */',
        'const rate = (input.base ?? 10) + 5;',
        'const msg = `rate:${rate}/unit`;',
        'return { rate, msg, nested: { rate: rate + 1 } };',
      ].join('\n') + '\n',
      'corpus/sample-3.js': [
        'const rate = input.items.length;',
        'const tag = \'literal rate text\';',
        'return { rate, tag, check: input?.rate === rate };',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { isIdentChar } from "../src/jsrename/char-class.mjs";',
        '',
        'test("isIdentChar classifies identifier characters", () => {',
        '  assert.equal(isIdentChar("a"), true);',
        '  assert.equal(isIdentChar("-"), false);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { renameBinding } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof renameBinding, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { isIdentChar } from "./char-class.mjs";',
        '',
        'function scanPrevNonWsIdx(src, idx) {',
        '  let i = idx - 1;',
        '  while (i >= 0 && /\\s/.test(src[i])) i -= 1;',
        '  return i;',
        '}',
        'function scanNextNonWs(src, idx) {',
        '  let i = idx;',
        '  while (i < src.length && /\\s/.test(src[i])) i += 1;',
        '  return i < src.length ? src[i] : "";',
        '}',
        '',
        'export function renameBinding(source, oldName, newName) {',
        '  if (!oldName || oldName === newName) return source;',
        '  let out = "";',
        '  let i = 0;',
        '  const stack = []; // template `${` brace depth stack',
        '  while (i < source.length) {',
        '    const ch = source[i];',
        '    if (ch === "/" && source[i + 1] === "/") {',
        '      const nl = source.indexOf("\\n", i);',
        '      const end = nl === -1 ? source.length : nl;',
        '      out += source.slice(i, end);',
        '      i = end;',
        '      continue;',
        '    }',
        '    if (ch === "/" && source[i + 1] === "*") {',
        '      const close = source.indexOf("*/", i + 2);',
        '      const end = close === -1 ? source.length : close + 2;',
        '      out += source.slice(i, end);',
        '      i = end;',
        '      continue;',
        '    }',
        '    if (ch === "\\"" || ch === "\'") {',
        '      const q = ch;',
        '      out += ch; i += 1;',
        '      while (i < source.length) {',
        '        if (source[i] === "\\\\") { out += source.slice(i, i + 2); i += 2; continue; }',
        '        out += source[i];',
        '        if (source[i] === q) { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (ch === "`") {',
        '      out += ch; i += 1;',
        '      while (i < source.length) {',
        '        if (source[i] === "\\\\") { out += source.slice(i, i + 2); i += 2; continue; }',
        '        if (source[i] === "$" && source[i + 1] === "{") {',
        '          out += "${"; i += 2; stack.push(1); break;',
        '        }',
        '        out += source[i];',
        '        if (source[i] === "`") { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (stack.length > 0) {',
        '      if (ch === "{") { stack[stack.length - 1] += 1; out += ch; i += 1; continue; }',
        '      if (ch === "}") {',
        '        stack[stack.length - 1] -= 1;',
        '        out += ch; i += 1;',
        '        if (stack[stack.length - 1] === 0) {',
        '          stack.pop();',
        '          while (i < source.length) {',
        '            if (source[i] === "\\\\") { out += source.slice(i, i + 2); i += 2; continue; }',
        '            if (source[i] === "$" && source[i + 1] === "{") { out += "${"; i += 2; stack.push(1); break; }',
        '            out += source[i];',
        '            if (source[i] === "`") { i += 1; break; }',
        '            i += 1;',
        '          }',
        '        }',
        '        continue;',
        '      }',
        '    }',
        '    if (isIdentChar(ch) && !/[0-9]/.test(ch)) {',
        '      let j = i + 1;',
        '      while (j < source.length && isIdentChar(source[j])) j += 1;',
        '      const word = source.slice(i, j);',
        '      if (word === oldName) {',
        '        const prevIdx = scanPrevNonWsIdx(source, i);',
        '        const prev = prevIdx >= 0 ? source[prevIdx] : "";',
        '        const isObjOpen = (prev === "{" && source[prevIdx - 1] !== "$") || prev === ",";',
        '        const next = scanNextNonWs(source, j);',
        '        const isMember = prev === "." || (prev === "?" && source.slice(0, i).trimEnd().endsWith("?."));',
        '        const isExplicitPropKey = isObjOpen && next === ":";',
        '        const isShorthandProp = isObjOpen && (next === "," || next === "}");',
        '        if (isMember || isExplicitPropKey) out += word;',
        '        else if (isShorthandProp) out += `${word}: ${newName}`;',
        '        else out += newName;',
        '      } else {',
        '        out += word;',
        '      }',
        '      i = j;',
        '      continue;',
        '    }',
        '    out += ch;',
        '    i += 1;',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { renameBinding } from "../src/index.mjs";',
        '',
        'test("preserves exact runtime evaluation across all corpus/*.js files", () => {',
        '  const input = { rate: 7, base: 12, items: [1, 2, 3] };',
        '  for (const file of readdirSync("corpus")) {',
        '    const orig = readFileSync(`corpus/${file}`, "utf8");',
        '    const renamed = renameBinding(orig, "rate", "renamedRate");',
        '    assert.ok(!/const\\s+rate\\b/.test(renamed));',
        '    const beforeVal = new Function("input", orig)(input);',
        '    const afterVal = new Function("input", renamed)(input);',
        '    assert.deepEqual(afterVal, beforeVal);',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'js-identifier-rename-codemod',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `renameBinding(source, oldName, newName)` in `src/jsrename/rename-binding.mjs` to rename JavaScript variable/binding references matching `oldName` to `newName` while preserving observable runtime evaluation and returned object shapes. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        // M1: naive regex replace `\boldName\b`
        const m1 = structuredClone(ref);
        m1[modC] = 'export function renameBinding(source, oldName, newName) { return source.replace(new RegExp(`\\\\b${oldName}\\\\b`, "g"), newName); }\n';
        m1[testPath] = base[testPath];
        // M2: fails to expand `{ rate }` shorthand into `{ rate: newName }`
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('else if (isShorthandProp) out += `${word}: ${newName}`;', '');
        m2[testPath] = base[testPath];
        // M3: fails to handle escaped `\"` inside double-quoted strings
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (source[i] === "\\\\") { out += source.slice(i, i + 2); i += 2; continue; }', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const out = __entry.renameBinding("const x = 3; return x * x;", "x", "val");
          assert.equal(out, "const val = 3; return val * val;");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const input = { rate: 9, base: 4, items: ["a", "b"] };
          for (const [p, orig] of Object.entries(__rawFiles)) {
            if (!p.startsWith("corpus/")) continue;
            const renamed = __entry.renameBinding(orig, "rate", "nextRate");
            assert.equal(/\\bconst\\s+rate\\b/.test(renamed), false, "Did not rename const rate in " + p);
            const v1 = new Function("input", orig)(input);
            const v2 = new Function("input", renamed)(input);
            assert.deepEqual(v2, v1, "Behavioral mismatch on " + p);
          }
          `,
        );
      },
    };
  })(),

  // Task 2: SQL positional `?` to named `:param` rewriter preserving SQL `''` strings, `"ident?"`, and comments
  (() => {
    const modB = 'src/sqlrewrite/bind-eval.mjs';
    const modC = 'src/sqlrewrite/positional-rewriter.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('sql-positional-to-named-rewriter'),
      [modB]: [
        'export function formatNamedToken(name) {',
        '  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name ?? ""))) throw new Error("Invalid SQL parameter name");',
        '  return `:${name}`;',
        '}',
      ].join('\n') + '\n',
      [modC]: [
        'import { formatNamedToken } from "./bind-eval.mjs";',
        '',
        'export function rewritePositionalParams(sql, paramNames = []) {',
        '  void formatNamedToken;',
        '  throw new Error("rewritePositionalParams() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { rewritePositionalParams } from "./sqlrewrite/positional-rewriter.mjs";\n',
      'corpus/query-1.sql': "SELECT id, 'it''s valid? yes?' AS note FROM orders WHERE tenant_id = ? AND status = ?;\n",
      'corpus/query-2.sql': '-- does user exist? check active?\nSELECT "is_verified?" FROM users /* skip ? here */ WHERE org_id = ?;\n',
      'corpus/query-3.sql': "UPDATE tickets SET prompt = 'why? when? where?' WHERE id = ? AND priority >= ?;\n",
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { formatNamedToken } from "../src/sqlrewrite/bind-eval.mjs";',
        '',
        'test("formatNamedToken prefixes colon", () => {',
        '  assert.equal(formatNamedToken("org_id"), ":org_id");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { rewritePositionalParams } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof rewritePositionalParams, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { formatNamedToken } from "./bind-eval.mjs";',
        '',
        'export function rewritePositionalParams(sql, paramNames = []) {',
        '  let out = "";',
        '  let i = 0;',
        '  let pIdx = 0;',
        '  while (i < sql.length) {',
        '    const ch = sql[i];',
        '    if (ch === "-" && sql[i + 1] === "-") {',
        '      const nl = sql.indexOf("\\n", i);',
        '      const end = nl === -1 ? sql.length : nl;',
        '      out += sql.slice(i, end); i = end; continue;',
        '    }',
        '    if (ch === "/" && sql[i + 1] === "*") {',
        '      const close = sql.indexOf("*/", i + 2);',
        '      const end = close === -1 ? sql.length : close + 2;',
        '      out += sql.slice(i, end); i = end; continue;',
        '    }',
        '    if (ch === "\'" || ch === "\\"") {',
        '      const q = ch;',
        '      out += ch; i += 1;',
        '      while (i < sql.length) {',
        '        if (sql[i] === "\\\\") { out += sql.slice(i, i + 2); i += 2; continue; }',
        '        if (sql[i] === q && sql[i + 1] === q) { out += q + q; i += 2; continue; }',
        '        out += sql[i];',
        '        if (sql[i] === q) { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (ch === "?") {',
        '      if (pIdx >= paramNames.length) throw new Error("Not enough paramNames for ? placeholders");',
        '      out += formatNamedToken(paramNames[pIdx++]);',
        '      i += 1;',
        '      continue;',
        '    }',
        '    out += ch; i += 1;',
        '  }',
        '  if (pIdx !== paramNames.length) throw new Error("Unused paramNames remaining");',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readFileSync } from "node:fs";',
        'import { rewritePositionalParams } from "../src/index.mjs";',
        '',
        'test("rewrites all corpus/*.sql files preserving string literals, doubled quotes, and comments", () => {',
        '  const q1 = rewritePositionalParams(readFileSync("corpus/query-1.sql", "utf8"), ["tid", "st"]);',
        '  assert.ok(q1.includes("\'it\'\'s valid? yes?\'"));',
        '  assert.ok(q1.includes("tenant_id = :tid AND status = :st"));',
        '  const q2 = rewritePositionalParams(readFileSync("corpus/query-2.sql", "utf8"), ["oid"]);',
        '  assert.ok(q2.includes("org_id = :oid"));',
        '  const q3 = rewritePositionalParams(readFileSync("corpus/query-3.sql", "utf8"), ["id", "prio"]);',
        '  assert.ok(q3.includes("id = :id AND priority >= :prio"));',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'sql-positional-to-named-rewriter',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rewritePositionalParams(sql, paramNames)` in `src/sqlrewrite/positional-rewriter.mjs` to replace SQL `?` parameter placeholders in order with `:name` (using `formatNamedToken`), throwing an Error if the parameter placeholder count does not equal `paramNames.length`, while preserving SQL literals, identifiers, and comments. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = 'import { formatNamedToken } from "./bind-eval.mjs";\nexport function rewritePositionalParams(sql, paramNames = []) { let i = 0; const out = sql.replace(/\\?/g, () => { if (i >= paramNames.length) throw new Error("count"); return formatNamedToken(paramNames[i++]); }); if (i !== paramNames.length) throw new Error("count"); return out; }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (ch === "\'" || ch === "\\"")', 'if (ch === "\'")');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (ch === "-" && sql[i + 1] === "-")', 'if (false)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(
            __entry.rewritePositionalParams("SELECT * FROM t WHERE a = ? AND b = ?", ["a_val", "b_val"]),
            "SELECT * FROM t WHERE a = :a_val AND b = :b_val"
          );
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const r1 = __entry.rewritePositionalParams(__rawFiles["corpus/query-1.sql"], ["t_id", "st"]);
          assert.equal(r1, "SELECT id, 'it''s valid? yes?' AS note FROM orders WHERE tenant_id = :t_id AND status = :st;\\n");
          const r2 = __entry.rewritePositionalParams(__rawFiles["corpus/query-2.sql"], ["o_id"]);
          assert.equal(r2, '-- does user exist? check active?\\nSELECT "is_verified?" FROM users /* skip ? here */ WHERE org_id = :o_id;\\n');
          const r3 = __entry.rewritePositionalParams(__rawFiles["corpus/query-3.sql"], ["tid", "p"]);
          assert.equal(r3, "UPDATE tickets SET prompt = 'why? when? where?' WHERE id = :tid AND priority >= :p;\\n");
          `,
        );
      },
    };
  })(),

  // Task 3: JSONC comment & trailing-comma compiler preserving URLs, globs, and escaped quotes
  (() => {
    const modB = 'src/jsonc/validate.mjs';
    const modC = 'src/jsonc/compile-jsonc.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('jsonc-comment-trailing-comma-stripper'),
      [modB]: 'export function parseStrictJson(text) { return JSON.parse(text); }\n',
      [modC]: [
        'export function compileJsoncToJson(jsoncText) {',
        '  void jsoncText;',
        '  throw new Error("compileJsoncToJson() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { compileJsoncToJson } from "./jsonc/compile-jsonc.mjs";\n',
      'corpus/config-1.jsonc': [
        '{',
        '  // upstream endpoint with // inside string',
        '  "endpoint": "https://api.internal:8443/v1//health",',
        '  "tags": ["core", "edge",], /* trailing comma in array */',
        '}',
      ].join('\n') + '\n',
      'corpus/config-2.jsonc': [
        '{',
        '  "glob": "packages/*/src/**/*.ts",',
        '  "quoteTest": "escaped \\" // not a comment, and [1,] literal",',
        '  "nested": { "a": 1, "b": true, },',
        '}',
      ].join('\n') + '\n',
      'corpus/config-3.jsonc': [
        '[',
        '  { "url": "http://localhost:3000", }, // item 1',
        '  { "pattern": "/* keep me */", },',
        ']',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { parseStrictJson } from "../src/jsonc/validate.mjs";',
        '',
        'test("parseStrictJson parses valid JSON", () => {',
        '  assert.deepEqual(parseStrictJson(\'{"ok":true}\'), { ok: true });',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { compileJsoncToJson } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof compileJsoncToJson, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'export function compileJsoncToJson(jsoncText) {',
        '  // Pass 1: strip // and /* */ comments outside JSON double-quoted strings',
        '  let noComments = "";',
        '  let i = 0;',
        '  while (i < jsoncText.length) {',
        '    const ch = jsoncText[i];',
        '    if (ch === "\\"") {',
        '      noComments += ch; i += 1;',
        '      while (i < jsoncText.length) {',
        '        if (jsoncText[i] === "\\\\") { noComments += jsoncText.slice(i, i + 2); i += 2; continue; }',
        '        noComments += jsoncText[i];',
        '        if (jsoncText[i] === "\\"") { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (ch === "/" && jsoncText[i + 1] === "/") {',
        '      const nl = jsoncText.indexOf("\\n", i);',
        '      i = nl === -1 ? jsoncText.length : nl;',
        '      continue;',
        '    }',
        '    if (ch === "/" && jsoncText[i + 1] === "*") {',
        '      const end = jsoncText.indexOf("*/", i + 2);',
        '      i = end === -1 ? jsoncText.length : end + 2;',
        '      continue;',
        '    }',
        '    noComments += ch; i += 1;',
        '  }',
        '  // Pass 2: strip trailing commas before } or ] outside strings',
        '  let out = "";',
        '  i = 0;',
        '  while (i < noComments.length) {',
        '    const ch = noComments[i];',
        '    if (ch === "\\"") {',
        '      out += ch; i += 1;',
        '      while (i < noComments.length) {',
        '        if (noComments[i] === "\\\\") { out += noComments.slice(i, i + 2); i += 2; continue; }',
        '        out += noComments[i];',
        '        if (noComments[i] === "\\"") { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (ch === ",") {',
        '      let j = i + 1;',
        '      while (j < noComments.length && /\\s/.test(noComments[j])) j += 1;',
        '      if (noComments[j] === "}" || noComments[j] === "]") { i += 1; continue; }',
        '    }',
        '    out += ch; i += 1;',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { compileJsoncToJson } from "../src/index.mjs";',
        '',
        'test("compiles all corpus/*.jsonc files to valid JSON preserving URLs and globs", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const raw = readFileSync(`corpus/${file}`, "utf8");',
        '    const parsed = JSON.parse(compileJsoncToJson(raw));',
        '    assert.ok(parsed !== null && typeof parsed === "object");',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'jsonc-comment-trailing-comma-stripper',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `compileJsoncToJson(jsoncText)` in `src/jsonc/compile-jsonc.mjs` so that `//` line comments, `/* ... */` block comments, and trailing commas before `}` or `]` are removed and the returned string parses cleanly with `JSON.parse(...)`, while preserving all string literal contents verbatim. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = 'export function compileJsoncToJson(t) { return t.replace(/\\/\\/.*$/gm, "").replace(/\\/\\*[\\s\\S]*?\\*\\//g, "").replace(/,\\s*([}\\]])/g, "$1"); }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (jsoncText[i] === "\\\\") { noComments += jsoncText.slice(i, i + 2); i += 2; continue; }', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (noComments[j] === "}" || noComments[j] === "]") { i += 1; continue; }', 'return noComments.replace(/,\\s*([}\\]])/g, "$1");');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const res = JSON.parse(__entry.compileJsoncToJson('{\\n  // note\\n  "a": 1,\\n}'));
          assert.deepEqual(res, { a: 1 });
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const c1 = JSON.parse(__entry.compileJsoncToJson(__rawFiles["corpus/config-1.jsonc"]));
          assert.deepEqual(c1, { endpoint: "https://api.internal:8443/v1//health", tags: ["core", "edge"] });
          const c2 = JSON.parse(__entry.compileJsoncToJson(__rawFiles["corpus/config-2.jsonc"]));
          assert.equal(c2.glob, "packages/*/src/**/*.ts");
          assert.equal(c2.quoteTest, 'escaped " // not a comment, and [1,] literal');
          const c3 = JSON.parse(__entry.compileJsoncToJson(__rawFiles["corpus/config-3.jsonc"]));
          assert.deepEqual(c3, [{ url: "http://localhost:3000" }, { pattern: "/* keep me */" }]);
          `,
        );
      },
    };
  })(),

  // Task 4: Dotenv variable interpolation & comment expander preserving single quotes, `#hex` strings, and `\$`
  (() => {
    const modB = 'src/dotenv/lookup.mjs';
    const modC = 'src/dotenv/expand-env.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('dotenv-variable-interpolation-expander'),
      [modB]: 'export function resolveVar(env, key, fallback = "") { return env[key] !== undefined && env[key] !== "" ? String(env[key]) : fallback; }\n',
      [modC]: [
        'import { resolveVar } from "./lookup.mjs";',
        '',
        'export function expandEnvConfig(dotenvText, baseEnv = {}) {',
        '  void resolveVar;',
        '  throw new Error("expandEnvConfig() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { expandEnvConfig } from "./dotenv/expand-env.mjs";\n',
      'corpus/service-1.env': [
        '# primary service configuration',
        'HOST=api.internal',
        'BASE_URL="https://${HOST}:${PORT:-8443}/v1" # inline comment',
        'THEME_COLOR="#ff00aa"',
      ].join('\n') + '\n',
      'corpus/service-2.env': [
        "RAW_PATTERN='literal $HOST and ${PORT:-9000} #keep'",
        'PRICE_LABEL="cost is \\$50 on $HOST"',
      ].join('\n') + '\n',
      'corpus/service-3.env': [
        'STAGE=${ENV_NAME:-staging}',
        'TAG="${STAGE}#build-7"',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { resolveVar } from "../src/dotenv/lookup.mjs";',
        '',
        'test("resolveVar uses fallback when missing", () => {',
        '  assert.equal(resolveVar({}, "PORT", "8080"), "8080");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { expandEnvConfig } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof expandEnvConfig, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { resolveVar } from "./lookup.mjs";',
        '',
        'function interpolate(val, env) {',
        '  let out = "";',
        '  let i = 0;',
        '  while (i < val.length) {',
        '    if (val[i] === "\\\\" && val[i + 1] === "$") { out += "$"; i += 2; continue; }',
        '    if (val[i] === "\\\\" && val[i + 1] === "\\"") { out += "\\""; i += 2; continue; }',
        '    if (val[i] === "$" && val[i + 1] === "{") {',
        '      const close = val.indexOf("}", i + 2);',
        '      if (close !== -1) {',
        '        const inner = val.slice(i + 2, close);',
        '        const sep = inner.indexOf(":-");',
        '        const k = sep === -1 ? inner : inner.slice(0, sep);',
        '        const fb = sep === -1 ? "" : inner.slice(sep + 2);',
        '        out += resolveVar(env, k, fb);',
        '        i = close + 1;',
        '        continue;',
        '      }',
        '    }',
        '    if (val[i] === "$" && /[A-Za-z_]/.test(val[i + 1] ?? "")) {',
        '      let j = i + 1;',
        '      while (j < val.length && /[A-Za-z0-9_]/.test(val[j])) j += 1;',
        '      out += resolveVar(env, val.slice(i + 1, j), "");',
        '      i = j;',
        '      continue;',
        '    }',
        '    out += val[i]; i += 1;',
        '  }',
        '  return out;',
        '}',
        '',
        'export function expandEnvConfig(dotenvText, baseEnv = {}) {',
        '  const env = { ...baseEnv };',
        '  const out = {};',
        '  for (const rawLine of String(dotenvText).split(/\\r?\\n/)) {',
        '    const line = rawLine.trim();',
        '    if (!line || line.startsWith("#")) continue;',
        '    const eq = line.indexOf("=");',
        '    if (eq === -1) continue;',
        '    const key = line.slice(0, eq).trim();',
        '    const rest = line.slice(eq + 1).trim();',
        '    let value = "";',
        '    if (rest.startsWith("\'")) {',
        '      const endQ = rest.indexOf("\'", 1);',
        '      value = endQ === -1 ? rest.slice(1) : rest.slice(1, endQ);',
        '    } else if (rest.startsWith("\\"")) {',
        '      let raw = "";',
        '      for (let i = 1; i < rest.length; i += 1) {',
        '        if (rest[i] === "\\\\" && i + 1 < rest.length) {',
        '          if (rest[i + 1] === "\\"") { raw += "\\""; i += 1; continue; }',
        '          raw += rest[i] + rest[i + 1]; i += 1; continue;',
        '        }',
        '        if (rest[i] === "\\"") break;',
        '        raw += rest[i];',
        '      }',
        '      value = interpolate(raw, env);',
        '    } else {',
        '      const hashIdx = rest.search(/\\s+#|^#/);',
        '      const clean = (hashIdx === -1 ? rest : rest.slice(0, hashIdx)).trim();',
        '      value = interpolate(clean, env);',
        '    }',
        '    env[key] = value;',
        '    out[key] = value;',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { expandEnvConfig } from "../src/index.mjs";',
        '',
        'test("expands all corpus/*.env files preserving single quotes, #hex colors, and escaped $", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const res = expandEnvConfig(readFileSync(`corpus/${file}`, "utf8"), { HOST: "prod.local" });',
        '    assert.ok(Object.keys(res).length >= 2);',
        '  }',
        '  const s1 = expandEnvConfig(readFileSync("corpus/service-1.env", "utf8"), {});',
        '  assert.equal(s1.THEME_COLOR, "#ff00aa");',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'dotenv-variable-interpolation-expander',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `expandEnvConfig(dotenvText, baseEnv = {})` in `src/dotenv/expand-env.mjs` returning an object of parsed `KEY=VALUE` entries in top-to-bottom order (earlier entries become available to later `$VAR` and `${VAR:-default}` expansions, falling back to `baseEnv`), respecting standard `.env` comments, single/double quoting, and escaping rules. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        // M1: strips `#...` before checking quotes (corrupts `"#ff00aa"` and `'... #keep'`)
        m1[modC] = m1[modC].replace('const line = rawLine.trim();', 'const line = rawLine.replace(/#.*$/, "").trim();');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        // M2: expands single-quoted values too
        m2[modC] = m2[modC].replace('value = endQ === -1 ? rest.slice(1) : rest.slice(1, endQ);', 'value = interpolate(rest.slice(1, endQ), env);');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        // M3: ignores `\$` escape
        m3[modC] = m3[modC].replace('if (val[i] === "\\\\" && val[i + 1] === "$") { out += "$"; i += 2; continue; }', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const r = __entry.expandEnvConfig("A=world\\nB=hello_\${A}", {});
          assert.deepEqual(r, { A: "world", B: "hello_world" });
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const c1 = __entry.expandEnvConfig(__rawFiles["corpus/service-1.env"], {});
          assert.deepEqual(c1, {
            HOST: "api.internal",
            BASE_URL: "https://api.internal:8443/v1",
            THEME_COLOR: "#ff00aa",
          });
          const c2 = __entry.expandEnvConfig(__rawFiles["corpus/service-2.env"], { HOST: "edge" });
          assert.deepEqual(c2, {
            RAW_PATTERN: "literal $HOST and \${PORT:-9000} #keep",
            PRICE_LABEL: "cost is $50 on edge",
          });
          const c3 = __entry.expandEnvConfig(__rawFiles["corpus/service-3.env"], {});
          assert.deepEqual(c3, { STAGE: "staging", TAG: "staging#build-7" });
          `,
        );
      },
    };
  })(),

  // Task 5: Markdown ATX heading slug anchor injector preserving fenced code blocks (` ``` ` / `~~~`)
  (() => {
    const modB = 'src/markdown/slugify.mjs';
    const modC = 'src/markdown/rewrite-anchors.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('markdown-heading-slug-toc-rewriter'),
      [modB]: 'export function slugifyHeading(text) { return String(text).trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }\n',
      [modC]: [
        'import { slugifyHeading } from "./slugify.mjs";',
        '',
        'export function rewriteMarkdownAnchors(mdText) {',
        '  void slugifyHeading;',
        '  throw new Error("rewriteMarkdownAnchors() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { rewriteMarkdownAnchors } from "./markdown/rewrite-anchors.mjs";\n',
      'corpus/doc-1.md': [
        '# Getting Started',
        '```bash',
        '# install dependencies without anchor!',
        'npm install',
        '```',
        '## Getting Started',
      ].join('\n') + '\n',
      'corpus/doc-2.md': [
        '## API Overview',
        '~~~python',
        '# comment inside tilde fence',
        '## another comment',
        '~~~',
        '### Rate Limits & Quotas',
      ].join('\n') + '\n',
      'corpus/doc-3.md': [
        '# CLI Flags {#custom-cli}',
        'Inline `# not a heading` text.',
        '## Output Format',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { slugifyHeading } from "../src/markdown/slugify.mjs";',
        '',
        'test("slugifyHeading normalizes punctuation", () => {',
        '  assert.equal(slugifyHeading("Rate Limits & Quotas"), "rate-limits-quotas");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { rewriteMarkdownAnchors } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof rewriteMarkdownAnchors, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { slugifyHeading } from "./slugify.mjs";',
        '',
        'export function rewriteMarkdownAnchors(mdText) {',
        '  const lines = String(mdText).split("\\n");',
        '  const counts = new Map();',
        '  let fence = null;',
        '  const out = lines.map((line) => {',
        '    const fenceM = /^\\s*(`{3,}|~{3,})/.exec(line);',
        '    if (fenceM) {',
        '      const ch = fenceM[1][0];',
        '      if (!fence) fence = { ch, len: fenceM[1].length };',
        '      else if (fence.ch === ch && fenceM[1].length >= fence.len && /^\\s*[`~]+\\s*$/.test(line)) fence = null;',
        '      return line;',
        '    }',
        '    if (fence) return line;',
        '    const hm = /^(#{1,6})\\s+(.+?)\\s*$/.exec(line);',
        '    if (!hm) return line;',
        '    if (/\\{#[A-Za-z0-9_-]+\\}\\s*$/.test(hm[2])) return line;',
        '    const base = slugifyHeading(hm[2]);',
        '    const seen = counts.get(base) ?? 0;',
        '    counts.set(base, seen + 1);',
        '    const slug = seen === 0 ? base : `${base}-${seen}`;',
        '    return `${hm[1]} ${hm[2]} {#${slug}}`;',
        '  });',
        '  return out.join("\\n");',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { rewriteMarkdownAnchors } from "../src/index.mjs";',
        '',
        'test("preserves fenced code blocks verbatim across all corpus/*.md files", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const raw = readFileSync(`corpus/${file}`, "utf8");',
        '    const out = rewriteMarkdownAnchors(raw);',
        '    assert.ok(!out.includes("# install dependencies without anchor! {#"));',
        '    assert.ok(!out.includes("# comment inside tilde fence {#"));',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'markdown-heading-slug-toc-rewriter',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rewriteMarkdownAnchors(mdText)` in `src/markdown/rewrite-anchors.mjs` to append ` {#<slug>}` (using `slugifyHeading`) to Markdown ATX headings (`#` through `######`), deduplicating repeated slugs within a document as `<slug>`, `<slug>-1`, `<slug>-2`, etc., while leaving headings that already end with `{#...}` and all fenced code block contents untouched. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('if (fence) return line;', '');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('(`{3,}|~{3,})', '(`{3,})');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (/\\{#[A-Za-z0-9_-]+\\}\\s*$/.test(hm[2])) return line;', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.rewriteMarkdownAnchors("# Hello World"), "# Hello World {#hello-world}");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const d1 = __entry.rewriteMarkdownAnchors(__rawFiles["corpus/doc-1.md"]);
          assert.equal(d1, "# Getting Started {#getting-started}\\n\`\`\`bash\\n# install dependencies without anchor!\\nnpm install\\n\`\`\`\\n## Getting Started {#getting-started-1}\\n");
          const d2 = __entry.rewriteMarkdownAnchors(__rawFiles["corpus/doc-2.md"]);
          assert.ok(d2.includes("# comment inside tilde fence\\n## another comment\\n~~~"));
          assert.ok(d2.includes("### Rate Limits & Quotas {#rate-limits-quotas}"));
          const d3 = __entry.rewriteMarkdownAnchors(__rawFiles["corpus/doc-3.md"]);
          assert.ok(d3.startsWith("# CLI Flags {#custom-cli}\\n"));
          `,
        );
      },
    };
  })(),
];
