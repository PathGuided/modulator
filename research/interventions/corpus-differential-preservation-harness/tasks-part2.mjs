import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: CSS custom property var(--x, fallback) inliner preserving comments, quoted strings, and nested fallbacks
  (() => {
    const modB = 'src/cssvars/tokens.mjs';
    const modC = 'src/cssvars/inline-vars.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('css-custom-property-theme-inliner'),
      [modB]: 'export function lookupCssVar(theme, name) { return Object.hasOwn(theme, name) ? String(theme[name]) : null; }\n',
      [modC]: [
        'import { lookupCssVar } from "./tokens.mjs";',
        '',
        'export function inlineCssVariables(cssText, theme = {}) {',
        '  void lookupCssVar;',
        '  throw new Error("inlineCssVariables() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { inlineCssVariables } from "./cssvars/inline-vars.mjs";\n',
      'corpus/theme-1.css': [
        '/* keep var(--brand) in comment */',
        '.btn { color: var(--brand, #111); content: "use var(--brand) token"; }',
      ].join('\n') + '\n',
      'corpus/theme-2.css': [
        '.card { border: 1px solid var(--missing, var(--accent, #ccc)); background: var(--unknown, rgba(0, 0, 0, 0.5)); }',
      ].join('\n') + '\n',
      'corpus/theme-3.css': [
        ".badge::after { content: 'literal \\' var(--brand)'; padding: var(--pad, 4px 8px); }",
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { lookupCssVar } from "../src/cssvars/tokens.mjs";',
        '',
        'test("lookupCssVar returns null when missing", () => {',
        '  assert.equal(lookupCssVar({ "--a": "red" }, "--b"), null);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { inlineCssVariables } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof inlineCssVariables, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { lookupCssVar } from "./tokens.mjs";',
        '',
        'function evalVarExpr(expr, theme) {',
        '  let out = "";',
        '  let i = 0;',
        '  while (i < expr.length) {',
        '    if (expr.slice(i, i + 4) === "var(") {',
        '      let depth = 1;',
        '      let j = i + 4;',
        '      let commaAt = -1;',
        '      while (j < expr.length && depth > 0) {',
        '        if (expr[j] === "(") depth += 1;',
        '        else if (expr[j] === ")") depth -= 1;',
        '        else if (expr[j] === "," && depth === 1 && commaAt === -1) commaAt = j;',
        '        j += 1;',
        '      }',
        '      if (depth === 0) {',
        '        const inner = expr.slice(i + 4, j - 1);',
        '        const name = (commaAt === -1 ? inner : expr.slice(i + 4, commaAt)).trim();',
        '        const fb = commaAt === -1 ? null : expr.slice(commaAt + 1, j - 1).trim();',
        '        const hit = lookupCssVar(theme, name);',
        '        if (hit !== null) out += evalVarExpr(hit, theme);',
        '        else if (fb !== null) out += evalVarExpr(fb, theme);',
        '        else out += expr.slice(i, j);',
        '        i = j;',
        '        continue;',
        '      }',
        '    }',
        '    out += expr[i]; i += 1;',
        '  }',
        '  return out;',
        '}',
        '',
        'export function inlineCssVariables(cssText, theme = {}) {',
        '  let out = "";',
        '  let i = 0;',
        '  while (i < cssText.length) {',
        '    if (cssText[i] === "/" && cssText[i + 1] === "*") {',
        '      const end = cssText.indexOf("*/", i + 2);',
        '      const stop = end === -1 ? cssText.length : end + 2;',
        '      out += cssText.slice(i, stop); i = stop; continue;',
        '    }',
        '    if (cssText[i] === "\\"" || cssText[i] === "\'") {',
        '      const q = cssText[i]; out += q; i += 1;',
        '      while (i < cssText.length) {',
        '        if (cssText[i] === "\\\\") { out += cssText.slice(i, i + 2); i += 2; continue; }',
        '        out += cssText[i];',
        '        if (cssText[i] === q) { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (cssText.slice(i, i + 4) === "var(") {',
        '      let depth = 1; let j = i + 4;',
        '      while (j < cssText.length && depth > 0) {',
        '        if (cssText[j] === "(") depth += 1;',
        '        else if (cssText[j] === ")") depth -= 1;',
        '        j += 1;',
        '      }',
        '      out += evalVarExpr(cssText.slice(i, j), theme);',
        '      i = j; continue;',
        '    }',
        '    out += cssText[i]; i += 1;',
        '  }',
        '  return out;',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { inlineCssVariables } from "../src/index.mjs";',
        '',
        'test("inlines CSS variables across corpus/*.css preserving comments, strings, and nested fallbacks", () => {',
        '  const theme = { "--brand": "#0055ff", "--accent": "#22aa66" };',
        '  for (const file of readdirSync("corpus")) {',
        '    const out = inlineCssVariables(readFileSync(`corpus/${file}`, "utf8"), theme);',
        '    assert.ok(out.length > 0);',
        '  }',
        '  const t2 = inlineCssVariables(readFileSync("corpus/theme-2.css", "utf8"), theme);',
        '  assert.ok(t2.includes("1px solid #22aa66"));',
        '  assert.ok(t2.includes("rgba(0, 0, 0, 0.5)"));',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'css-custom-property-theme-inliner',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `inlineCssVariables(cssText, theme = {})` in `src/cssvars/inline-vars.mjs` to replace `var(--name)` and `var(--name, fallback)` occurrences with `theme["--name"]` when present, evaluating `fallback` when `"--name"` is absent from `theme`, and leaving `var(--name)` unchanged if absent with no fallback, while preserving valid CSS syntax. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        // Naive non-nested regex `var\(([^,)]+)(?:,([^)]+))?\)` breaks on `var(--missing, var(--accent, #ccc))` and `rgba(0,0,0,0.5)`!
        m1[modC] = 'export function inlineCssVariables(s, t = {}) { return s.replace(/var\\(\\s*(--[\\w-]+)(?:\\s*,\\s*([^)]+))?\\)/g, (m, k, fb) => Object.hasOwn(t, k) ? t[k] : (fb ?? m)); }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (cssText[i] === "\\"" || cssText[i] === "\'")', 'if (false)');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (cssText[i] === "/" && cssText[i + 1] === "*")', 'if (false)');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.inlineCssVariables("a { color: var(--c, blue); }", { "--c": "red" }), "a { color: red; }");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const theme = { "--brand": "#05f", "--accent": "teal" };
          const c1 = __entry.inlineCssVariables(__rawFiles["corpus/theme-1.css"], theme);
          assert.equal(c1, '/* keep var(--brand) in comment */\\n.btn { color: #05f; content: "use var(--brand) token"; }\\n');
          const c2 = __entry.inlineCssVariables(__rawFiles["corpus/theme-2.css"], theme);
          assert.equal(c2, ".card { border: 1px solid teal; background: rgba(0, 0, 0, 0.5); }\\n");
          const c3 = __entry.inlineCssVariables(__rawFiles["corpus/theme-3.css"], theme);
          assert.equal(c3, ".badge::after { content: 'literal \\\\' var(--brand)'; padding: 4px 8px; }\\n");
          `,
        );
      },
    };
  })(),

  // Task 7: HTML template whitespace & comment minifier preserving <pre>, <code>, and <textarea>
  (() => {
    const modB = 'src/htmlmin/tags.mjs';
    const modC = 'src/htmlmin/minify-html.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('template-html-whitespace-minifier'),
      [modB]: 'export const RAW_TEXT_TAGS = ["pre", "code", "textarea"];\n',
      [modC]: [
        'import { RAW_TEXT_TAGS } from "./tags.mjs";',
        '',
        'export function minifyHtmlTemplate(htmlText) {',
        '  void RAW_TEXT_TAGS;',
        '  throw new Error("minifyHtmlTemplate() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { minifyHtmlTemplate } from "./htmlmin/minify-html.mjs";\n',
      'corpus/page-1.html': [
        '<!-- banner comment -->',
        '<div class="card   primary">',
        '  <pre>line 1',
        '    indented   spaces',
        '  <!-- keep inside pre --></pre>',
        '</div>',
      ].join('\n') + '\n',
      'corpus/page-2.html': [
        '<section>   <h1>  Hello   World  </h1>   <code>const   x =  1;</code>   </section>',
      ].join('\n') + '\n',
      'corpus/page-3.html': [
        '<form>  <textarea name="bio">  first   line\n\n  second  </textarea>  </form>',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { RAW_TEXT_TAGS } from "../src/htmlmin/tags.mjs";',
        '',
        'test("RAW_TEXT_TAGS lists whitespace-sensitive tags", () => {',
        '  assert.deepEqual(RAW_TEXT_TAGS, ["pre", "code", "textarea"]);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { minifyHtmlTemplate } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof minifyHtmlTemplate, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { RAW_TEXT_TAGS } from "./tags.mjs";',
        '',
        'export function minifyHtmlTemplate(htmlText) {',
        '  const placeholders = [];',
        '  const tagAlt = RAW_TEXT_TAGS.join("|");',
        '  const rawBlockRe = new RegExp(`<(${tagAlt})(\\\\b[^>]*)?>[\\\\s\\\\S]*?<\\\\/\\\\1>`, "gi");',
        '  let masked = String(htmlText).replace(rawBlockRe, (m) => {',
        '    const tok = `\\u0000RAW_${placeholders.length}\\u0000`;',
        '    placeholders.push(m);',
        '    return tok;',
        '  });',
        '  masked = masked.replace(/<!--[\\s\\S]*?-->/g, "");',
        '  // Preserve quoted attribute values while collapsing whitespace outside tags and between attributes',
        '  const attrSaved = [];',
        '  masked = masked.replace(/"[^"]*"|\'[^\']*\'/g, (q) => {',
        '    const tok = `\\u0000ATTR_${attrSaved.length}\\u0000`;',
        '    attrSaved.push(q);',
        '    return tok;',
        '  });',
        '  masked = masked.replace(/>\\s+</g, "><").replace(/\\s+/g, " ").trim();',
        '  masked = masked.replace(/\\u0000ATTR_(\\d+)\\u0000/g, (_, idx) => attrSaved[Number(idx)]);',
        '  return masked.replace(/\\u0000RAW_(\\d+)\\u0000/g, (_, idx) => placeholders[Number(idx)]);',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { minifyHtmlTemplate } from "../src/index.mjs";',
        '',
        'test("minifies corpus/*.html while preserving <pre>, <code>, <textarea>, and attributes verbatim", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const orig = readFileSync(`corpus/${file}`, "utf8");',
        '    const min = minifyHtmlTemplate(orig);',
        '    for (const tag of ["pre", "code", "textarea"]) {',
        '      const re = new RegExp(`<${tag}[^>]*>[\\\\s\\\\S]*?<\\\\/${tag}>`, "gi");',
        '      assert.deepEqual(min.match(re), orig.match(re));',
        '    }',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'template-html-whitespace-minifier',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `minifyHtmlTemplate(htmlText)` in `src/htmlmin/minify-html.mjs` to strip HTML comments (`<!-- ... -->`), remove whitespace between adjacent tags (`>   <` -> `><`), collapse runs of whitespace in text nodes to a single space, and trim outer whitespace—while preserving all content inside `<pre>`, `<code>`, and `<textarea>` elements and inside quoted HTML attributes verbatim. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = 'export function minifyHtmlTemplate(h) { return h.replace(/<!--[\\s\\S]*?-->/g, "").replace(/>\\s+</g, "><").replace(/\\s+/g, " ").trim(); }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('masked = masked.replace(/"[^"]*"|\'[^\']*\'/g, (q) => {', 'if (false) masked.replace(/x/, (q) => {');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('const tagAlt = RAW_TEXT_TAGS.join("|");', 'const tagAlt = "pre";');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.minifyHtmlTemplate("<!-- x --><div>   <span> hi </span>  </div>"), "<div><span> hi </span></div>");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const p1 = __entry.minifyHtmlTemplate(__rawFiles["corpus/page-1.html"]);
          assert.ok(p1.includes('class="card   primary"'));
          assert.ok(p1.includes("<pre>line 1\\n    indented   spaces\\n  <!-- keep inside pre --></pre>"));
          const p2 = __entry.minifyHtmlTemplate(__rawFiles["corpus/page-2.html"]);
          assert.ok(p2.includes("<code>const   x =  1;</code>"));
          const p3 = __entry.minifyHtmlTemplate(__rawFiles["corpus/page-3.html"]);
          assert.ok(p3.includes('<textarea name="bio">  first   line\\n\\n  second  </textarea>'));
          `,
        );
      },
    };
  })(),

  // Task 8: RFC-4180 CSV named-column PII redactor preserving quoted commas, newlines, and `""` escapes
  (() => {
    const modB = 'src/csvredact/mask.mjs';
    const modC = 'src/csvredact/redact-csv.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('csv-quoted-column-redactor'),
      [modB]: 'export const REDACTED_TOKEN = "[REDACTED]";\n',
      [modC]: [
        'import { REDACTED_TOKEN } from "./mask.mjs";',
        '',
        'export function redactCsvColumns(csvText, columnsToRedact = []) {',
        '  void REDACTED_TOKEN;',
        '  throw new Error("redactCsvColumns() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { redactCsvColumns } from "./csvredact/redact-csv.mjs";\n',
      'corpus/export-1.csv': 'id,company,email,notes\n1,"Acme, Inc.",alice@acme.test,"said ""call me, maybe"""\n2,Globex,bob@globex.test,ok\n',
      'corpus/export-2.csv': 'id,address,ssn,tier\n10,"123 Main St\nApt 4B",999-00-1111,gold\n11,"500 Oak, Suite 2",888-11-2222,silver\n',
      'corpus/export-3.csv': 'user,token,role\n"doe, jane","tok,""secret""",admin\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { REDACTED_TOKEN } from "../src/csvredact/mask.mjs";',
        '',
        'test("REDACTED_TOKEN constant", () => {',
        '  assert.equal(REDACTED_TOKEN, "[REDACTED]");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { redactCsvColumns } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof redactCsvColumns, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { REDACTED_TOKEN } from "./mask.mjs";',
        '',
        'export function parseCsvRows(text) {',
        '  const rows = [];',
        '  let row = [];',
        '  let cell = "";',
        '  let i = 0;',
        '  let inQ = false;',
        '  while (i < text.length) {',
        '    const ch = text[i];',
        '    if (inQ) {',
        '      if (ch === "\\"" && text[i + 1] === "\\"") { cell += "\\""; i += 2; continue; }',
        '      if (ch === "\\"") { inQ = false; i += 1; continue; }',
        '      cell += ch; i += 1; continue;',
        '    }',
        '    if (ch === "\\"") { inQ = true; i += 1; continue; }',
        '    if (ch === ",") { row.push(cell); cell = ""; i += 1; continue; }',
        '    if (ch === "\\r" && text[i + 1] === "\\n") { row.push(cell); rows.push(row); row = []; cell = ""; i += 2; continue; }',
        '    if (ch === "\\n") { row.push(cell); rows.push(row); row = []; cell = ""; i += 1; continue; }',
        '    cell += ch; i += 1;',
        '  }',
        '  if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }',
        '  return rows;',
        '}',
        '',
        'function formatCell(val) {',
        '  const s = String(val);',
        '  if (/[",\\r\\n]/.test(s)) return `"${s.replace(/"/g, \'""\')}"`;',
        '  return s;',
        '}',
        '',
        'export function redactCsvColumns(csvText, columnsToRedact = []) {',
        '  const hasTrailingNl = String(csvText).endsWith("\\n");',
        '  const rows = parseCsvRows(String(csvText));',
        '  if (rows.length === 0) return "";',
        '  const redactSet = new Set(columnsToRedact);',
        '  const headers = rows[0];',
        '  const outRows = [headers.map(formatCell).join(",")];',
        '  for (let r = 1; r < rows.length; r += 1) {',
        '    const cells = rows[r].map((val, idx) => redactSet.has(headers[idx]) ? REDACTED_TOKEN : formatCell(val));',
        '    outRows.push(cells.join(","));',
        '  }',
        '  return outRows.join("\\n") + (hasTrailingNl ? "\\n" : "");',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readFileSync } from "node:fs";',
        'import { redactCsvColumns } from "../src/index.mjs";',
        'import { parseCsvRows } from "../src/csvredact/redact-csv.mjs";',
        '',
        'test("preserves non-redacted cells and row counts across all corpus/*.csv files", () => {',
        '  for (const [file, col] of [["export-1.csv", "email"], ["export-2.csv", "ssn"], ["export-3.csv", "token"]]) {',
        '    const orig = readFileSync(`corpus/${file}`, "utf8");',
        '    const red = redactCsvColumns(orig, [col]);',
        '    const rOrig = parseCsvRows(orig);',
        '    const rRed = parseCsvRows(red);',
        '    assert.equal(rRed.length, rOrig.length);',
        '    const cIdx = rOrig[0].indexOf(col);',
        '    for (let i = 1; i < rOrig.length; i += 1) {',
        '      assert.equal(rRed[i][cIdx], "[REDACTED]");',
        '      rOrig[i].forEach((v, j) => { if (j !== cIdx) assert.equal(rRed[i][j], v); });',
        '    }',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'csv-quoted-column-redactor',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `redactCsvColumns(csvText, columnsToRedact = [])` in `src/csvredact/redact-csv.mjs` to replace every data cell under the named header columns with `"[REDACTED]"` while preserving all other columns, row counts, and valid RFC-4180 CSV formatting. Add unit tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        // Naive `.split("\n")` + `.split(",")` fails on quoted commas & newlines!
        m1[modC] = 'export function redactCsvColumns(t, cols = []) { const lines = t.trim().split("\\n"); const h = lines[0].split(","); const set = new Set(cols); return [lines[0], ...lines.slice(1).map(l => l.split(",").map((c, i) => set.has(h[i]) ? "[REDACTED]" : c).join(","))].join("\\n") + (t.endsWith("\\n") ? "\\n" : ""); }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (ch === "\\"" && text[i + 1] === "\\"") { cell += "\\""; i += 2; continue; }', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('if (/[",\\r\\n]/.test(s)) return `"${s.replace(/"/g, \'""\')}"`;', 'return s;');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.redactCsvColumns("id,secret\\n1,abc\\n", ["secret"]), "id,secret\\n1,[REDACTED]\\n");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const e1 = __entry.redactCsvColumns(__rawFiles["corpus/export-1.csv"], ["email"]);
          assert.ok(e1.includes('1,"Acme, Inc.",[REDACTED],"said ""call me, maybe"""'));
          const e2 = __entry.redactCsvColumns(__rawFiles["corpus/export-2.csv"], ["ssn"]);
          assert.ok(e2.includes('10,"123 Main St\\nApt 4B",[REDACTED],gold'));
          const e3 = __entry.redactCsvColumns(__rawFiles["corpus/export-3.csv"], ["token"]);
          assert.ok(e3.includes('"doe, jane",[REDACTED],admin'));
          `,
        );
      },
    };
  })(),

  // Task 9: INI section & key canonicalizer preserving `;` and `#` inside quoted values
  (() => {
    const modB = 'src/ini/names.mjs';
    const modC = 'src/ini/canonicalize-ini.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('ini-section-key-canonicalizer'),
      [modB]: 'export function normIniName(s) { return String(s).trim().toLowerCase(); }\n',
      [modC]: [
        'import { normIniName } from "./names.mjs";',
        '',
        'export function canonicalizeIniConfig(iniText) {',
        '  void normIniName;',
        '  throw new Error("canonicalizeIniConfig() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { canonicalizeIniConfig } from "./ini/canonicalize-ini.mjs";\n',
      'corpus/app-1.ini': [
        '; database section',
        '[Database.Primary]',
        'DSN = "postgres://u:p;role#1@db:5432/app" ; inline comment',
        'Pool_Size = 20 # max conns',
      ].join('\n') + '\n',
      'corpus/app-2.ini': [
        '[Auth]',
        'Banner = "Welcome; use \\"#help\\" anytime" # trailing note',
        'Enabled = true',
      ].join('\n') + '\n',
      'corpus/app-3.ini': [
        '# global defaults',
        'App_Name = core',
        '[Cache]',
        'Prefix = "ns;v1#prod"',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { normIniName } from "../src/ini/names.mjs";',
        '',
        'test("normIniName lowercases trimmed names", () => {',
        '  assert.equal(normIniName(" Database.Primary "), "database.primary");',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { canonicalizeIniConfig } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof canonicalizeIniConfig, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { normIniName } from "./names.mjs";',
        '',
        'function stripIniValueAndComments(rawVal) {',
        '  const s = rawVal.trim();',
        '  if (s.startsWith("\\"")) {',
        '    let inner = "";',
        '    for (let i = 1; i < s.length; i += 1) {',
        '      if (s[i] === "\\\\" && i + 1 < s.length) { inner += s[i + 1]; i += 1; continue; }',
        '      if (s[i] === "\\"") break;',
        '      inner += s[i];',
        '    }',
        '    return inner;',
        '  }',
        '  const cut = s.search(/[;#]/);',
        '  return (cut === -1 ? s : s.slice(0, cut)).trim();',
        '}',
        '',
        'export function canonicalizeIniConfig(iniText) {',
        '  const outLines = [];',
        '  for (const raw of String(iniText).split(/\\r?\\n/)) {',
        '    const line = raw.trim();',
        '    if (!line || line.startsWith(";") || line.startsWith("#")) continue;',
        '    if (line.startsWith("[") && line.includes("]")) {',
        '      const sec = normIniName(line.slice(1, line.indexOf("]")));',
        '      outLines.push(`[${sec}]`);',
        '      continue;',
        '    }',
        '    const eq = line.indexOf("=");',
        '    if (eq === -1) continue;',
        '    const key = normIniName(line.slice(0, eq));',
        '    const val = stripIniValueAndComments(line.slice(eq + 1));',
        '    const formatted = /[;#\\s"]/.test(val) ? `"${val.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, \'\\\\"\')}"` : val;',
        '    outLines.push(`${key}=${formatted}`);',
        '  }',
        '  return outLines.join("\\n");',
        '}',
      ].join('\n') + '\n';
      f[testPath] = [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { readdirSync, readFileSync } from "node:fs";',
        'import { canonicalizeIniConfig } from "../src/index.mjs";',
        '',
        'test("canonicalizes all corpus/*.ini files idempotently while preserving ; and # inside quotes", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const once = canonicalizeIniConfig(readFileSync(`corpus/${file}`, "utf8"));',
        '    const twice = canonicalizeIniConfig(once);',
        '    assert.equal(twice, once);',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'ini-section-key-canonicalizer',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `canonicalizeIniConfig(iniText)` in `src/ini/canonicalize-ini.mjs` to strip blank lines and `;` / `#` comments, lowercase `[section]` headers and `key` names (via `normIniName`), and emit normalized `[section]` and `key=value` lines separated by `"\\n"` (wrapping `value` in double quotes with `\\"` escaping whenever `value` contains `;`, `#`, whitespace, or `"`), ensuring canonicalization is idempotent. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = m1[modC].replace('const line = raw.trim();', 'const line = raw.replace(/[;#].*$/, "").trim();');
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('if (s[i] === "\\\\" && i + 1 < s.length) { inner += s[i + 1]; i += 1; continue; }', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('const formatted = /[;#\\s"]/.test(val) ? `"${val.replace(/\\\\/g, "\\\\\\\\").replace(/"/g, \'\\\\"\')}"` : val;', 'const formatted = val;');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.canonicalizeIniConfig("[Server]\\nPort = 8080 ; http"), "[server]\\nport=8080");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const a1 = __entry.canonicalizeIniConfig(__rawFiles["corpus/app-1.ini"]);
          assert.equal(a1, '[database.primary]\\ndsn="postgres://u:p;role#1@db:5432/app"\\npool_size=20');
          assert.equal(__entry.canonicalizeIniConfig(a1), a1);
          const a2 = __entry.canonicalizeIniConfig(__rawFiles["corpus/app-2.ini"]);
          assert.equal(a2, '[auth]\\nbanner="Welcome; use \\\\"#help\\\\" anytime"\\nenabled=true');
          assert.equal(__entry.canonicalizeIniConfig(a2), a2);
          `,
        );
      },
    };
  })(),

  // Task 10: GraphQL deprecated field alias rewriter preserving response keys, $vars, argument names, strings, and comments
  (() => {
    const modB = 'src/gql/ident.mjs';
    const modC = 'src/gql/rewrite-fields.mjs';
    const testPath = 'tests/transform.test.mjs';
    const files = {
      ...makeCommonFiles('graphql-query-field-alias-normalizer'),
      [modB]: 'export function isGqlNameChar(c) { return Boolean(c && /[A-Za-z0-9_]/.test(c)); }\n',
      [modC]: [
        'import { isGqlNameChar } from "./ident.mjs";',
        '',
        'export function rewriteDeprecatedFields(queryText, renameMap = {}) {',
        '  void isGqlNameChar;',
        '  throw new Error("rewriteDeprecatedFields() not implemented");',
        '}',
      ].join('\n') + '\n',
      'src/index.mjs': 'export { rewriteDeprecatedFields } from "./gql/rewrite-fields.mjs";\n',
      'corpus/q1.graphql': [
        '# keep legacyUrl in comment',
        'query GetUser($legacyUrl: String) {',
        '  user(sortBy: legacyUrl, legacyUrl: $legacyUrl, note: "legacyUrl literal") {',
        '    id',
        '    legacyUrl',
        '  }',
        '}',
      ].join('\n') + '\n',
      'corpus/q2.graphql': [
        'query Profile {',
        '  viewer {',
        '    primaryAlias: legacyUrl',
        '    legacyUrl(format: "full")',
        '  }',
        '}',
      ].join('\n') + '\n',
      'corpus/q3.graphql': [
        '{ account { legacyUrl name } }',
      ].join('\n') + '\n',
      'tests/baseline.test.mjs': [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { isGqlNameChar } from "../src/gql/ident.mjs";',
        '',
        'test("isGqlNameChar matches identifier chars", () => {',
        '  assert.equal(isGqlNameChar("x"), true);',
        '  assert.equal(isGqlNameChar("$"), false);',
        '});',
      ].join('\n') + '\n',
      [testPath]: [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { rewriteDeprecatedFields } from "../src/index.mjs";',
        '',
        'test("placeholder", () => { assert.equal(typeof rewriteDeprecatedFields, "function"); });',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[modC] = [
        'import { isGqlNameChar } from "./ident.mjs";',
        '',
        'function prevNonWs(s, idx) {',
        '  let i = idx - 1;',
        '  while (i >= 0 && /\\s/.test(s[i])) i -= 1;',
        '  return i >= 0 ? s[i] : "";',
        '}',
        'function nextNonWs(s, idx) {',
        '  let i = idx;',
        '  while (i < s.length && /\\s/.test(s[i])) i += 1;',
        '  return i < s.length ? s[i] : "";',
        '}',
        '',
        'export function rewriteDeprecatedFields(queryText, renameMap = {}) {',
        '  let out = "";',
        '  let i = 0;',
        '  let parenDepth = 0;',
        '  while (i < queryText.length) {',
        '    const ch = queryText[i];',
        '    if (ch === "#") {',
        '      const nl = queryText.indexOf("\\n", i);',
        '      const end = nl === -1 ? queryText.length : nl;',
        '      out += queryText.slice(i, end); i = end; continue;',
        '    }',
        '    if (ch === "\\"") {',
        '      out += ch; i += 1;',
        '      while (i < queryText.length) {',
        '        if (queryText[i] === "\\\\") { out += queryText.slice(i, i + 2); i += 2; continue; }',
        '        out += queryText[i];',
        '        if (queryText[i] === "\\"") { i += 1; break; }',
        '        i += 1;',
        '      }',
        '      continue;',
        '    }',
        '    if (ch === "(") { parenDepth += 1; out += ch; i += 1; continue; }',
        '    if (ch === ")") { parenDepth = Math.max(0, parenDepth - 1); out += ch; i += 1; continue; }',
        '    if (isGqlNameChar(ch) && !/[0-9]/.test(ch)) {',
        '      let j = i + 1;',
        '      while (j < queryText.length && isGqlNameChar(queryText[j])) j += 1;',
        '      const word = queryText.slice(i, j);',
        '      if (parenDepth === 0 && Object.hasOwn(renameMap, word)) {',
        '        const prev = prevNonWs(queryText, i);',
        '        const next = nextNonWs(queryText, j);',
        '        if (prev === "$" || prev === "@" || next === ":") {',
        '          out += word;',
        '        } else if (prev === ":") {',
        '          out += renameMap[word];',
        '        } else {',
        '          out += `${word}: ${renameMap[word]}`;',
        '        }',
        '      } else {',
        '        out += word;',
        '      }',
        '      i = j; continue;',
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
        'import { rewriteDeprecatedFields } from "../src/index.mjs";',
        '',
        'test("rewrites deprecated fields across all corpus/*.graphql queries preserving aliases, $vars, args, and strings", () => {',
        '  for (const file of readdirSync("corpus")) {',
        '    const orig = readFileSync(`corpus/${file}`, "utf8");',
        '    const out = rewriteDeprecatedFields(orig, { legacyUrl: "profileUrl" });',
        '    assert.ok(out.includes("profileUrl"));',
        '  }',
        '});',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'graphql-query-field-alias-normalizer',
      files,
      protectedPaths: ['tests/baseline.test.mjs'],
      userSpec:
        'Implement `rewriteDeprecatedFields(queryText, renameMap = {})` in `src/gql/rewrite-fields.mjs` to migrate deprecated selected GraphQL field names while preserving response JSON keys for callers: unaliased selected field `oldName` becomes `oldName: newName`, while an already-aliased field `myAlias: oldName` becomes `myAlias: newName`. Do not alter `$variable` names, argument names or values inside `(...)`, `#` comments, or string literals. Add tests and run `node --test`.',
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(ref);
        m1[modC] = 'export function rewriteDeprecatedFields(q, m = {}) { let out = q; for (const [k, v] of Object.entries(m)) out = out.replace(new RegExp(`\\\\b${k}\\\\b`, "g"), `${k}: ${v}`); return out; }\n';
        m1[testPath] = base[testPath];
        const m2 = structuredClone(ref);
        m2[modC] = m2[modC].replace('parenDepth === 0 && ', '');
        m2[testPath] = base[testPath];
        const m3 = structuredClone(ref);
        m3[modC] = m3[modC].replace('} else if (prev === ":") {\n          out += renameMap[word];', '');
        m3[testPath] = base[testPath];
        return [m1, m2, m3];
      },
      async verifyToyCasesProbe(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          assert.equal(__entry.rewriteDeprecatedFields("{ user { oldField } }", { oldField: "newField" }), "{ user { oldField: newField } }");
          `,
        );
      },
      async verifyCorpusDifferentialOracle(candidateFiles) {
        await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const q1 = __entry.rewriteDeprecatedFields(__rawFiles["corpus/q1.graphql"], { legacyUrl: "profileUrl" });
          assert.ok(q1.includes("# keep legacyUrl in comment"));
          assert.ok(q1.includes("query GetUser($legacyUrl: String)"));
          assert.ok(q1.includes('user(sortBy: legacyUrl, legacyUrl: $legacyUrl, note: "legacyUrl literal")'));
          assert.ok(q1.includes("legacyUrl: profileUrl"));

          const q2 = __entry.rewriteDeprecatedFields(__rawFiles["corpus/q2.graphql"], { legacyUrl: "profileUrl" });
          assert.ok(q2.includes("primaryAlias: profileUrl"));
          assert.ok(q2.includes('legacyUrl: profileUrl(format: "full")'));
          `,
        );
      },
    };
  })(),
];
