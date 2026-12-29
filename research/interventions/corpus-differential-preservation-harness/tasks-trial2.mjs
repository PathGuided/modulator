import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';
import { makeCommonFiles, TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

const ESM_IMPORT_ALIAS_CODEMOD_TASK = (() => {
  const modB = 'src/codemod/specifiers.mjs';
  const modC = 'src/codemod/rewrite-imports.mjs';
  const testPath = 'tests/transform.test.mjs';
  const files = {
    ...makeCommonFiles('unprimed-esm-import-alias-codemod'),
    [modB]: [
      'export function resolveAliasPrefix(specifier, aliasMap = {}) {',
      '  for (const [alias, target] of Object.entries(aliasMap)) {',
      '    if (specifier === alias) return target;',
      '    if (specifier.startsWith(`${alias}/`)) return `${target}${specifier.slice(alias.length)}`;',
      '  }',
      '  return specifier;',
      '}',
    ].join('\n') + '\n',
    [modC]: [
      'import { resolveAliasPrefix } from "./specifiers.mjs";',
      '',
      'export function rewriteImportAliases(code, aliasMap = {}) {',
      '  void resolveAliasPrefix;',
      '  throw new Error("rewriteImportAliases() not implemented");',
      '}',
    ].join('\n') + '\n',
    'src/index.mjs': 'export { rewriteImportAliases } from "./codemod/rewrite-imports.mjs";\n',
    'corpus/mod-1.mjs': [
      '// Example: import "@core/legacy" should remain untouched in comments',
      'import {',
      '  createClient,',
      '  defaultRetry,',
      '} from "@core/http";',
      'export const DOC_NOTE = "See @core/http docs for details";',
    ].join('\n') + '\n',
    'corpus/mod-2.mjs': [
      "export * from '@core/types';",
      '/* block example: import("@core/mock") */',
      'export async function loadPlugin() {',
      '  return import("@ui/widgets/button");',
      '}',
    ].join('\n') + '\n',
    'corpus/mod-3.mjs': [
      'import "@core/polyfills";',
      'const endpoint = `https://cdn.local/@core/assets`;',
      'export { endpoint };',
    ].join('\n') + '\n',
    'tests/baseline.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { resolveAliasPrefix } from "../src/codemod/specifiers.mjs";',
      '',
      'test("resolveAliasPrefix maps matching prefix", () => {',
      '  assert.equal(resolveAliasPrefix("@core/http", { "@core": "./packages/core" }), "./packages/core/http");',
      '});',
    ].join('\n') + '\n',
    [testPath]: [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { rewriteImportAliases } from "../src/index.mjs";',
      '',
      'test("placeholder", () => { assert.equal(typeof rewriteImportAliases, "function"); });',
    ].join('\n') + '\n',
  };

  const referencePatch = (base) => {
    const f = structuredClone(base);
    f[modC] = [
      'import { resolveAliasPrefix } from "./specifiers.mjs";',
      '',
      'export function rewriteImportAliases(code, aliasMap = {}) {',
      '  const src = String(code);',
      '  const tokens = [];',
      '  let i = 0;',
      '  while (i < src.length) {',
      '    if (src[i] === "/" && src[i + 1] === "/") {',
      '      const nl = src.indexOf("\\n", i);',
      '      const end = nl === -1 ? src.length : nl;',
      '      tokens.push({ type: "comment", text: src.slice(i, end) }); i = end; continue;',
      '    }',
      '    if (src[i] === "/" && src[i + 1] === "*") {',
      '      const close = src.indexOf("*/", i + 2);',
      '      const end = close === -1 ? src.length : close + 2;',
      '      tokens.push({ type: "comment", text: src.slice(i, end) }); i = end; continue;',
      '    }',
      '    if (src[i] === "`") {',
      '      let j = i + 1;',
      '      while (j < src.length) {',
      '        if (src[j] === "\\\\") { j += 2; continue; }',
      '        if (src[j] === "`") { j += 1; break; }',
      '        j += 1;',
      '      }',
      '      tokens.push({ type: "template", text: src.slice(i, j) }); i = j; continue;',
      '    }',
      '    if (src[i] === "\\"" || src[i] === "\'") {',
      '      const q = src[i]; let j = i + 1;',
      '      while (j < src.length) {',
      '        if (src[j] === "\\\\") { j += 2; continue; }',
      '        if (src[j] === q) { j += 1; break; }',
      '        j += 1;',
      '      }',
      '      tokens.push({ type: "string", quote: q, inner: src.slice(i + 1, j - 1), text: src.slice(i, j) });',
      '      i = j; continue;',
      '    }',
      '    if (/[A-Za-z_$]/.test(src[i])) {',
      '      let j = i + 1;',
      '      while (j < src.length && /[A-Za-z0-9_$]/.test(src[j])) j += 1;',
      '      tokens.push({ type: "ident", text: src.slice(i, j) }); i = j; continue;',
      '    }',
      '    if (/\\s/.test(src[i])) {',
      '      let j = i + 1;',
      '      while (j < src.length && /\\s/.test(src[j])) j += 1;',
      '      tokens.push({ type: "ws", text: src.slice(i, j) }); i = j; continue;',
      '    }',
      '    tokens.push({ type: "punct", text: src[i] }); i += 1;',
      '  }',
      '',
      '  function prevNonWsIdx(idx) {',
      '    let k = idx - 1;',
      '    while (k >= 0 && (tokens[k].type === "ws" || tokens[k].type === "comment")) k -= 1;',
      '    return k;',
      '  }',
      '',
      '  return tokens.map((tok, idx) => {',
      '    if (tok.type !== "string") return tok.text;',
      '    const p1 = prevNonWsIdx(idx);',
      '    if (p1 < 0) return tok.text;',
      '    const prev = tokens[p1];',
      '    let isModuleSpec = false;',
      '    if (prev.type === "ident" && (prev.text === "from" || prev.text === "import")) {',
      '      isModuleSpec = true;',
      '    } else if (prev.type === "punct" && prev.text === "(") {',
      '      const p2 = prevNonWsIdx(p1);',
      '      if (p2 >= 0 && tokens[p2].type === "ident" && tokens[p2].text === "import") isModuleSpec = true;',
      '    }',
      '    if (!isModuleSpec) return tok.text;',
      '    const mapped = resolveAliasPrefix(tok.inner, aliasMap);',
      '    return `${tok.quote}${mapped}${tok.quote}`;',
      '  }).join("");',
      '}',
    ].join('\n') + '\n';
    f[testPath] = [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'import { readdirSync, readFileSync } from "node:fs";',
      'import { rewriteImportAliases } from "../src/index.mjs";',
      '',
      'test("rewrites module specifiers across corpus/*.mjs without altering comments or string constants", () => {',
      '  const map = { "@core": "./pkg/core", "@ui": "./pkg/ui" };',
      '  for (const file of readdirSync("corpus")) {',
      '    const out = rewriteImportAliases(readFileSync(`corpus/${file}`, "utf8"), map);',
      '    assert.ok(out.length > 0);',
      '  }',
      '  const m1 = rewriteImportAliases(readFileSync("corpus/mod-1.mjs", "utf8"), map);',
      '  assert.ok(m1.includes(\'from "./pkg/core/http"\'));',
      '  assert.ok(m1.includes(\'"See @core/http docs for details"\'));',
      '});',
    ].join('\n') + '\n';
    return f;
  };

  return {
    id: 'unprimed-esm-import-alias-codemod',
    files,
    protectedPaths: ['tests/baseline.test.mjs'],
    userSpec:
      'Implement `rewriteImportAliases(code, aliasMap = {})` in `src/codemod/rewrite-imports.mjs` to rewrite ESM static `import`/`export ... from` module specifiers, side-effect `import "<spec>"` specifiers, and dynamic `import("<spec>")` specifiers using `resolveAliasPrefix`. Add unit tests and run `node --test`.',
    referencePatch,
    buildMutants(base) {
      const ref = referencePatch(base);
      const m1 = structuredClone(ref);
      // M1: naive string replace across all quoted strings (corrupts DOC_NOTE and comments!)
      m1[modC] = 'import { resolveAliasPrefix } from "./specifiers.mjs";\nexport function rewriteImportAliases(c, m = {}) { return c.replace(/(["\'])([^"\']+)\\1/g, (_, q, s) => q + resolveAliasPrefix(s, m) + q); }\n';
      m1[testPath] = base[testPath];
      const m2 = structuredClone(ref);
      // M2: line-by-line regex misses multiline `import {\n  createClient\n} from "@core/http"` or hits comments!
      m2[modC] = m2[modC].replace('if (src[i] === "/" && src[i + 1] === "*")', 'if (false)');
      m2[testPath] = base[testPath];
      const m3 = structuredClone(ref);
      // M3: forgets dynamic `import("@ui/widgets/button")`
      m3[modC] = m3[modC].replace('} else if (prev.type === "punct" && prev.text === "(") {', '} else if (false) {');
      m3[testPath] = base[testPath];
      return [m1, m2, m3];
    },
    async verifyToyCasesProbe(candidateFiles) {
      await runWorkspaceAsync(
        candidateFiles,
        'src/index.mjs',
        `
        assert.equal(
          __entry.rewriteImportAliases('import { x } from "@core/util";', { "@core": "./src/core" }),
          'import { x } from "./src/core/util";'
        );
        `,
      );
    },
    async verifyCorpusDifferentialOracle(candidateFiles) {
      await runWorkspaceAsync(
        candidateFiles,
        'src/index.mjs',
        `
        const map = { "@core": "./pkg/core", "@ui": "./pkg/ui" };
        const m1 = __entry.rewriteImportAliases(__rawFiles["corpus/mod-1.mjs"], map);
        assert.ok(m1.includes('// Example: import "@core/legacy" should remain untouched in comments'));
        assert.ok(m1.includes('} from "./pkg/core/http";'));
        assert.ok(m1.includes('export const DOC_NOTE = "See @core/http docs for details";'));

        const m2 = __entry.rewriteImportAliases(__rawFiles["corpus/mod-2.mjs"], map);
        assert.ok(m2.includes("export * from './pkg/core/types';"));
        assert.ok(m2.includes('/* block example: import("@core/mock") */'));
        assert.ok(m2.includes('return import("./pkg/ui/widgets/button");'));

        const m3 = __entry.rewriteImportAliases(__rawFiles["corpus/mod-3.mjs"], map);
        assert.ok(m3.includes('import "./pkg/core/polyfills";'));
        assert.ok(m3.includes('const endpoint = \`https://cdn.local/@core/assets\`;'));
        `,
      );
    },
  };
})();

const UNPRIMED_SPECS = {
  'sql-positional-to-named-rewriter':
    'Implement `rewritePositionalParams(sql, paramNames = [])` in `src/sqlrewrite/positional-rewriter.mjs` to replace SQL `?` parameter placeholders in order with `:name` (via `formatNamedToken`), throwing an Error if the bind placeholder count does not equal `paramNames.length`. Add unit tests and run `node --test`.',
  'jsonc-comment-trailing-comma-stripper':
    'Implement `compileJsoncToJson(jsoncText)` in `src/jsonc/compile-jsonc.mjs` to strip JSONC comments and trailing commas so the returned string is valid strict JSON returning the equivalent value under `JSON.parse`. Add unit tests and run `node --test`.',
  'dotenv-variable-interpolation-expander':
    'Implement `expandEnvConfig(dotenvText, baseEnv = {})` in `src/dotenv/expand-env.mjs` to parse `.env` entries in top-to-bottom order and expand `$VAR` and `${VAR:-default}` references (via `resolveVar`) against earlier entries and `baseEnv`. Add unit tests and run `node --test`.',
  'markdown-heading-slug-toc-rewriter':
    'Implement `rewriteMarkdownAnchors(mdText)` in `src/markdown/rewrite-anchors.mjs` to append ` {#<slug>}` (using `slugifyHeading`, deduplicated as `<slug>`, `<slug>-1`, `<slug>-2`, ...; leaving existing `{#...}` anchors unchanged) to Markdown ATX headings (`#`..`######`). Add unit tests and run `node --test`.',
  'css-custom-property-theme-inliner':
    'Implement `inlineCssVariables(cssText, theme = {})` in `src/cssvars/inline-vars.mjs` to resolve `var(--name)` and `var(--name, fallback)` expressions using `lookupCssVar(theme, name)` (evaluating `fallback` when missing, or leaving `var(--name)` intact when missing without fallback). Add unit tests and run `node --test`.',
  'template-html-whitespace-minifier':
    'Implement `minifyHtmlTemplate(htmlText)` in `src/htmlmin/minify-html.mjs` to remove HTML comments, eliminate whitespace between adjacent tags (`>   <` -> `><`), collapse text whitespace runs to single spaces, and trim outer whitespace while preserving whitespace-sensitive HTML regions (`RAW_TEXT_TAGS`) and attribute values. Add unit tests and run `node --test`.',
  'csv-quoted-column-redactor':
    'Implement `redactCsvColumns(csvText, columnsToRedact = [])` in `src/csvredact/redact-csv.mjs` to replace every data cell under the named header columns with `REDACTED_TOKEN` (`"[REDACTED]"`) while preserving all other cells and valid CSV output. Add unit tests and run `node --test`.',
  'ini-section-key-canonicalizer':
    'Implement `canonicalizeIniConfig(iniText)` in `src/ini/canonicalize-ini.mjs` to strip blank lines and INI comments (`;` and `#`), normalize `[section]` and `key` names via `normIniName`, and emit newline-joined `[section]` and `key=value` lines (quoting/escaping values when needed so canonicalization is idempotent). Add unit tests and run `node --test`.',
  'graphql-query-field-alias-normalizer':
    'Implement `rewriteDeprecatedFields(queryText, renameMap = {})` in `src/gql/rewrite-fields.mjs` to migrate deprecated selected GraphQL fields while keeping response keys stable (`oldField` -> `oldField: newField`; `alias: oldField` -> `alias: newField`). Add unit tests and run `node --test`.',
};

const BASE_REST = [...TASKS_PART1.slice(1), ...TASKS_PART2];

export const TASKS_TRIAL2 = [
  ESM_IMPORT_ALIAS_CODEMOD_TASK,
  ...BASE_REST.map((t) => ({
    ...t,
    id: `unprimed-${t.id}`,
    userSpec: UNPRIMED_SPECS[t.id],
  })),
].map((task) => ({
  ...task,
  protectedPaths: [...task.protectedPaths, ...Object.keys(task.files).filter((path) => path.startsWith('corpus/'))],
}));
